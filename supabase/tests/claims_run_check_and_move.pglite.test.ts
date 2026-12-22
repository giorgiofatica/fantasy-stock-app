/**
 * Claims fix themselves, workstream 2 part A (20261224000000_claims_run_check_and_move.sql; build note
 * docs/plans/2026-12-09-claims-run-check-and-move-build-note.md), on the WHOLE migration chain
 * (full_chain.ts), so Supabase's default grants and every live trigger are as db push leaves them.
 *
 * The note's twelve tests, numbered as there:
 *   1. two managers' claims for day D, no run: after D's close all pending with the next trading day,
 *      one claims_moved row, nothing bought, sold or notified; run twice: same state, one row.
 *   2. the next day a holiday; D itself turned into a holiday after the claims were placed.
 *   3. Friday to Monday under `regular` and `extended` (Monday's window opens Sunday 21:00 ET).
 *   4. status unknown: nothing moves, nothing is written.
 *   5. window T open, a claim of an earlier day: to T with no claims_runs row for T (and the run's read
 *      returns it due), to the day after with one.
 *   6. a claim dated T while T is open is never moved.
 *   7. a moved claim can be cancelled until its new window opens, and not after.
 *   8. a move against a commit, a cancel and a reorder: the lock set and order (PGlite is ONE
 *      connection, so the deadlock itself cannot be staged; what decides it is which locks, in which
 *      order, and those are read), and the commit refuses claims_changed and the run reads again.
 *   9. the partly done case: a failure forced mid-way leaves no league half moved.
 *  10. the check: late at 15 minutes and not at 14; one row per league and day; none with a run; the
 *      cron's post fires once; worked set both ways.
 *  11. grants by proacl for every new function (and claims_run_state unchanged), the table and its
 *      sequence.
 *  12. migration_cli_split.test.ts and cron_timeouts.pglite.test.ts: run as their own files (the
 *      commands below); here the two cron rows are read as stored.
 * Plus: the checks SQL reads as documented and its effect block says PASS and rolls back.
 *
 * Run: deno test --allow-read --allow-env supabase/tests/claims_run_check_and_move.pglite.test.ts
 *      deno test --allow-read --allow-env supabase/tests/migration_cli_split.test.ts
 *      deno test --allow-read --allow-env supabase/tests/cron_timeouts.pglite.test.ts
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { PGlite } from 'npm:@electric-sql/pglite@0.2';
import { applyFrom, loadChain } from './full_chain.ts';
import { installVirtualClock } from './virtual_clock.ts';

const VERSION = '20261224000000';
const FILE = `${VERSION}_claims_run_check_and_move.sql`;
const CHECKS_URL = new URL('../../docs/security/2026-12-24-claims-run-check-and-move-checks.sql', import.meta.url);

const A = '00000000-0000-4000-8000-0000000000a1';
const B = '00000000-0000-4000-8000-0000000000b2';
const C = '00000000-0000-4000-8000-0000000000c3';
const LG = (n: number) => `00000000-0000-4000-8000-000000c4a0${String(n).padStart(2, '0')}`;
const [L1, L2, L3, L4] = [LG(1), LG(2), LG(3), LG(4)];

// Instants. February 2027 is EST (UTC-5): 09:30 ET = 14:30Z, 16:00 ET = 21:00Z, 20:00 ET = 01:00Z next day.
const AT = {
  wed0203_1555: '2027-02-03T20:55:00Z',
  wed0203_1605: '2027-02-03T21:05:00Z',
  thu0204_0929: '2027-02-04T14:29:00Z',
  thu0204_0930: '2027-02-04T14:30:00Z',
  fri0205_1630: '2027-02-05T21:30:00Z',
  fri0205_1700: '2027-02-05T22:00:00Z',
  fri0205_2030: '2027-02-06T01:30:00Z',
  sun0207_2130: '2027-02-08T02:30:00Z',
  tue0209_0944: '2027-02-09T14:44:59Z',
  tue0209_0945: '2027-02-09T14:45:00Z',
  tue0209_0946: '2027-02-09T14:46:00Z',
  tue0209_1000: '2027-02-09T15:00:00Z',
  tue0209_1030: '2027-02-09T15:30:00Z',
  tue0209_1605: '2027-02-09T21:05:00Z',
  tue0209_2000: '2027-02-10T01:00:00Z',
  fri0212_1630: '2027-02-12T21:30:00Z',
};

// deno-lint-ignore no-explicit-any
type Row = any;
type Role = 'anon' | 'authenticated' | 'service_role';

Deno.test({
  name: 'claims fix themselves, part A: the move, the check and the log, on the full chain',
  sanitizeResources: false,
  sanitizeOps: false,
  async fn(t) {
    const clock = installVirtualClock(AT.wed0203_1555);
    try {
      await suite(t, clock);
    } finally {
      clock.restore();
    }
  },
});

async function suite(t: Deno.TestContext, clock: ReturnType<typeof installVirtualClock>) {
  const db = new PGlite();
  const q = async (s: string, p: unknown[] = []) => (await db.query<Row>(s, p)).rows;
  const one = async (s: string, p: unknown[] = []) => (await q(s, p))[0];
  async function as<T>(role: Role, sub: string | null, fn: () => Promise<T>): Promise<T> {
    await db.exec(`set role ${role}`);
    await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [sub ?? '']);
    try {
      return await fn();
    } finally {
      await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`).catch(() => {});
    }
  }
  async function refusal(fn: () => Promise<unknown>): Promise<{ code: string; message: string }> {
    try {
      await fn();
    } catch (e) {
      return { code: (e as Row).code, message: (e as Error).message };
    }
    throw new Error('expected a refusal, got an answer');
  }
  const aclOf = (name: string) =>
    one(`select proacl::text acl, prosecdef, provolatile, proconfig::text cfg
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and proname = $1`, [name]);

  // ---- the chain, up to and then through the migration -------------------------------------------
  await loadChain(db, { untilBefore: VERSION });
  await db.exec(`set timezone = 'UTC'`);
  const stateBefore = await aclOf('claims_run_state');
  const stateBodyBefore = (await one(`select prosrc from pg_proc where proname = 'claims_run_state'`)).prosrc as string;
  const applied = await applyFrom(db, VERSION, { untilBefore: `${Number(VERSION) + 1}` });
  assertEquals(applied, [FILE]);

  // ---- the calendar: Jan to Mar 2027, weekdays, Presidents Day (Feb 15) and Good Friday off -------
  async function calendar() {
    await db.exec(`delete from market_calendar; delete from market_calendar_coverage;`);
    await q(`insert into market_calendar_coverage (covered_from, covered_through) values ('2027-01-04', '2027-03-31')`);
    await q(`insert into market_calendar (session_date, open_et, close_et)
             select d::date, '09:30', '16:00' from generate_series('2027-01-04'::date, '2027-03-31'::date, interval '1 day') d
              where extract(isodow from d) between 1 and 5 and d::date not in ('2027-01-18', '2027-02-15', '2027-03-26')`);
  }
  async function setSchedule(name: 'regular' | 'extended') {
    if (name === 'extended') await q(`update trading_schedules set price_ready = true where name = 'extended'`);
    await q(`update trading_schedule_in_force set schedule = $1`, [name]);
    if (name === 'regular') await q(`update trading_schedules set price_ready = false where name = 'extended'`);
  }
  await calendar();

  // ---- leagues, members and claims ---------------------------------------------------------------
  for (const u of [A, B, C]) await q(`insert into auth.users (id, email) values ($1, $2)`, [u, `${u.slice(-2)}@example.test`]);
  let code = 0;
  for (const lg of [L1, L2, L3, L4]) {
    await q(`insert into leagues (id, name, commissioner_id, invite_code, num_participants, league_type, num_weeks, playoff_teams, stake_mode, budget_amount, num_rounds)
             values ($1, 'League', $2, $3, 8, 'matchup', 2, 2, 'budget_cap', 10000, 3)`, [lg, A, `MOVE0${++code}`]);
    await q(`insert into league_members (league_id, user_id, role) values ($1, $2, 'commissioner'), ($1, $3, 'member'), ($1, $4, 'member')`, [lg, A, B, C]);
  }
  /** A pending claim, as the owner (the insert trigger gives it its slot and its place: last). */
  async function claim(lg: string, user: string, sym: string, runDate: string, id?: string) {
    const r = await one(
      `insert into claims (id, league_id, user_id, symbol, funded_by, run_date)
       values (coalesce($1::uuid, gen_random_uuid()), $2, $3, $4, 'cash', $5) returning id::text`,
      [id ?? null, lg, user, sym, runDate],
    );
    return r.id as string;
  }
  const reset = () => db.exec(`delete from claims; delete from claims_runs; delete from repair_log; delete from rate_limit_counters;`);
  const move = async (at: string) => (await one(`select public.claims_move_unrun($1::timestamptz) r`, [at])).r;
  const moveLeague = async (lg: string, at: string) => (await one(`select public.claims_move_unrun_league($1, $2::timestamptz) r`, [lg, at])).r;
  const check = async (at: string) => (await one(`select public.claims_run_check($1::timestamptz) r`, [at])).r as number;
  const claimsOf = (lg: string) =>
    q(`select symbol, run_date::text run_date, status, claim_order, pending_slot, user_id
         from claims where league_id = $1 order by symbol`, [lg]);
  const logRows = () =>
    q(`select kind, league_id::text league_id, trading_day::text as day, worked, detail, to_json(happened_at) #>> '{}' as happened
         from repair_log order by kind, league_id, trading_day`);
  const sideEffects = () =>
    one(`select (select count(*)::int from trades) trades, (select count(*)::int from league_notifications) notices,
                (select count(*)::int from claims_runs) runs`);
  const runState = async (lg: string, day: string) =>
    (await as('service_role', null, () => one(`select public.claims_run_state($1, $2::date) r`, [lg, day]))).r;
  const clearPacing = () => q(`delete from rate_limit_counters where bucket like 'claims-%'`);
  const cancel = async (sub: string, lg: string, sym: string) => {
    await clearPacing();
    return as('authenticated', sub, async () => (await one(`select public.cancel_claim($1, $2) r`, [lg, sym])).r);
  };
  const reorder = async (sub: string, lg: string, syms: string[]) => {
    await clearPacing();
    return as('authenticated', sub, async () => (await one(`select public.set_claim_order($1, $2::text[]) r`, [lg, syms])).r);
  };
  /** A commit plan that fails every due claim (no prices, no steps): enough to exercise the CAS. */
  async function failPlan(lg: string, day: string) {
    const st = await runState(lg, day);
    return {
      claim_ids: st.claims.map((c: Row) => c.id),
      order: st.order,
      claim_orders: Object.fromEntries(st.claims.map((c: Row) => [c.id, c.claim_order])),
      steps: [],
      outcomes: st.claims.map((c: Row) => ({ claim_id: c.id, status: 'failed', reason: 'test_no_price' })),
    };
  }
  const commit = async (lg: string, day: string, plan: unknown) =>
    (await as('service_role', null, () => one(`select public.commit_claims_run($1, $2::date, $3) r`, [lg, day, JSON.stringify(plan)]))).r;

  // ---- 11. grants (first, before anything could change them) ----------------------------------------
  await t.step('11. grants: every new function is the owner\'s only; claims_run_state unchanged; the log closed', async () => {
    const definer = ['_claims_move_league', '_claims_repair_settle', 'claims_move_unrun', 'claims_move_unrun_league', 'claims_run_check'];
    const invoker = ['_claims_move_rule', '_claims_day_after', '_claims_run_late_leagues', '_claims_post_due'];
    for (const name of [...definer, ...invoker]) {
      const f = await aclOf(name);
      assert(f, name);
      assertEquals(f.acl, '{postgres=X/postgres}', `${name}: no PUBLIC, anon, authenticated or service_role`);
      assertEquals([f.prosecdef, f.cfg], [definer.includes(name), '{"search_path=public, pg_temp"}'], name);
    }
    assertEquals((await aclOf('_claims_move_rule')).provolatile, 'i');
    assertEquals((await aclOf('_claims_post_due')).provolatile, 'i');
    for (const role of ['anon', 'authenticated', 'service_role'] as const) {
      for (const call of [`select public.claims_move_unrun()`, `select public.claims_run_check()`,
                          `select public.claims_move_unrun_league('${L1}')`, `select count(*) from public.repair_log`]) {
        assertEquals((await refusal(() => as(role, A, () => q(call)))).code, '42501', `${role}: ${call}`);
      }
    }
    // CREATE OR REPLACE kept claims_run_state's ACL, owner, volatility and pin; only its body grew.
    assertEquals(await aclOf('claims_run_state'), stateBefore);
    assertEquals(stateBefore.acl, '{postgres=X/postgres,service_role=X/postgres}');
    assertEquals(stateBefore.provolatile, 'v');
    const body = (await one(`select prosrc from pg_proc where proname = 'claims_run_state'`)).prosrc as string;
    const added = `  -- 20261224000000: the move for this league FIRST, so the run is never handed a claim of an earlier
  -- day (it would fail it as missed_run). Its locks (claims-run, then the claims) come before
  -- _waiver_order_fill's waiver-order lock, the order commit_claims_run takes them in.
  perform public.claims_move_unrun_league(p_league_id, now());
`;
    assertEquals(body.replace(added, ''), stateBodyBefore, 'the body is the old one plus the move, nothing else');
    const tbl = await one(`select relrowsecurity rls, relacl::text acl,
                                  (select count(*)::int from pg_policies where tablename = 'repair_log') policies,
                                  (select relacl::text from pg_class where relname = 'repair_log_id_seq') seq
                             from pg_class where relname = 'repair_log'`);
    assertEquals([tbl.rls, tbl.policies], [true, 0]);
    for (const acl of [tbl.acl, tbl.seq]) {
      assert(!/(^|[{,])(anon|authenticated|service_role)?=/.test(acl.replace(/postgres=/g, '')), `no API role: ${acl}`);
    }
  });

  // ---- 1. the basic move -------------------------------------------------------------------------
  await t.step('1. after D\'s close: every claim pending with the next day, one row, nothing else; twice = once', async () => {
    await reset();
    await claim(L1, A, 'XA', '2027-02-03');
    await claim(L1, A, 'XB', '2027-02-03');
    await claim(L1, B, 'XC', '2027-02-03');
    await claim(L2, A, 'XA', '2027-02-04'); // already the next day: not touched
    const before = await sideEffects();
    const placesBefore = (await claimsOf(L1)).map((c: Row) => [c.symbol, c.claim_order, c.pending_slot]);

    assertEquals(await move(AT.wed0203_1605), { moved: 3, leagues: 1, failed: [] });
    const after = await claimsOf(L1);
    assertEquals(after.map((c: Row) => [c.symbol, c.run_date, c.status]), [
      ['XA', '2027-02-04', 'pending'], ['XB', '2027-02-04', 'pending'], ['XC', '2027-02-04', 'pending'],
    ]);
    assertEquals(after.map((c: Row) => [c.symbol, c.claim_order, c.pending_slot]), placesBefore, 'each keeps its place');
    assertEquals((await claimsOf(L2)).map((c: Row) => c.run_date), ['2027-02-04']);
    const log1 = await logRows();
    assertEquals(log1.map((r: Row) => [r.kind, r.league_id, r.day, r.worked, r.detail, r.happened]), [
      ['claims_moved', L1, '2027-02-03', true, { to: '2027-02-04', claims: 3 }, '2027-02-03T21:05:00+00:00'],
    ]);
    assertEquals(await sideEffects(), before, 'nothing bought, sold, notified or run');

    assertEquals(await move(AT.wed0203_1605), { moved: 0, leagues: 0, failed: [] });
    assertEquals(await move('2027-02-03T23:00:00Z'), { moved: 0, leagues: 0, failed: [] });
    assertEquals(await claimsOf(L1), after);
    assertEquals(await logRows(), log1);
  });

  // ---- 2. holidays ---------------------------------------------------------------------------------
  await t.step('2. the next day a holiday: Friday\'s claims go to Tuesday', async () => {
    await reset();
    await claim(L1, A, 'XA', '2027-02-12');
    assertEquals((await move(AT.fri0212_1630)).moved, 1);
    assertEquals((await claimsOf(L1)).map((c: Row) => c.run_date), ['2027-02-16']);
  });

  await t.step('2. D itself became a holiday after the claims were placed: they still move (status, not bounds)', async () => {
    await reset();
    await claim(L1, A, 'XA', '2027-02-10');
    await claim(L1, B, 'XB', '2027-02-10');
    await q(`delete from market_calendar where session_date = '2027-02-10'`);
    try {
      const b = await one(`select opens_at from trading_window_bounds('2027-02-10')`);
      assertEquals(b.opens_at, null, 'a day with no window: keyed on its own bounds it would wait for ever');
      // Tuesday evening: closed, the next trading day is Thursday.
      assertEquals((await move(AT.tue0209_2000)).moved, 2);
      assertEquals((await claimsOf(L1)).map((c: Row) => c.run_date), ['2027-02-11', '2027-02-11']);
      assertEquals((await logRows()).map((r: Row) => [r.day, r.detail]), [['2027-02-10', { to: '2027-02-11', claims: 2 }]]);
    } finally {
      await calendar();
    }
  });

  // ---- 3. Friday to Monday on both schedules ------------------------------------------------------
  await t.step('3. regular: a Friday claim with no run goes to Monday at Friday\'s close', async () => {
    await reset();
    await claim(L1, A, 'XA', '2027-02-05');
    assertEquals((await move(AT.fri0205_1630)).moved, 1);
    assertEquals((await claimsOf(L1)).map((c: Row) => c.run_date), ['2027-02-08']);
  });

  await t.step('3. extended: open till 20:00 Friday (untouched), then Monday; Monday opens Sunday 21:00', async () => {
    await reset();
    await setSchedule('extended');
    try {
      await claim(L1, A, 'XA', '2027-02-05');
      await claim(L2, A, 'XA', '2027-02-05');
      // 17:00 Friday is inside Friday's extended window: the claim is the run's.
      assertEquals((await move(AT.fri0205_1700)).moved, 0);
      // 20:30 Friday: closed; L1's claim goes to Monday.
      assertEquals((await moveLeague(L1, AT.fri0205_2030)), 1);
      assertEquals((await claimsOf(L1)).map((c: Row) => c.run_date), ['2027-02-08']);
      // L2: the cron was down all weekend. Sunday 21:30 is Monday's window: the run's read moves it
      // and returns it due on Monday.
      clock.set(AT.sun0207_2130);
      const st = await runState(L2, '2027-02-08');
      assertEquals(st.already_ran, false);
      assertEquals(st.claims.map((c: Row) => [c.symbol, c.run_date]), [['XA', '2027-02-08']]);
      assertEquals((await logRows()).map((r: Row) => [r.league_id, r.day, r.detail.to]), [
        [L1, '2027-02-05', '2027-02-08'], [L2, '2027-02-05', '2027-02-08'],
      ]);
    } finally {
      await setSchedule('regular');
    }
  });

  // ---- 4. unknown ------------------------------------------------------------------------------------
  await t.step('4. status unknown (no coverage, or outside it): nothing moves, nothing is written', async () => {
    await reset();
    await claim(L1, A, 'XA', '2027-02-03');
    await db.exec(`delete from market_calendar_coverage`);
    try {
      assertEquals((await one(`select status from trading_window_status($1::timestamptz)`, [AT.wed0203_1605])).status, 'unknown');
      assertEquals(await move(AT.wed0203_1605), { moved: 0, leagues: 0, failed: [] });
      assertEquals(await moveLeague(L1, AT.wed0203_1605), 0);
      assertEquals(await check(AT.wed0203_1605), 0);
    } finally {
      await calendar();
    }
    assertEquals(await move('2027-04-02T15:00:00Z'), { moved: 0, leagues: 0, failed: [] }, 'past covered_through');
    assertEquals((await claimsOf(L1)).map((c: Row) => c.run_date), ['2027-02-03']);
    assertEquals(await logRows(), []);
  });

  // ---- 5 and 6. an open window -------------------------------------------------------------------
  await t.step('5. window T open: an earlier claim goes to T (the run\'s read moves it and sees it due); with a run for T, to the day after', async () => {
    await reset();
    await claim(L1, A, 'XA', '2027-02-05');
    clock.set(AT.tue0209_1000);
    const st = await runState(L1, '2027-02-09'); // the run's read is the first caller
    assertEquals(st.claims.map((c: Row) => [c.symbol, c.run_date]), [['XA', '2027-02-09']]);
    assertEquals((await logRows()).map((r: Row) => [r.league_id, r.day, r.detail]), [[L1, '2027-02-05', { to: '2027-02-09', claims: 1 }]]);

    await claim(L2, A, 'XA', '2027-02-05');
    await q(`insert into claims_runs (league_id, run_date) values ($1, '2027-02-09')`, [L2]);
    assertEquals((await move(AT.tue0209_1000)).moved, 1);
    assertEquals((await claimsOf(L2)).map((c: Row) => c.run_date), ['2027-02-10']);
    assertEquals((await logRows()).find((r: Row) => r.league_id === L2).detail, { to: '2027-02-10', claims: 1 });
  });

  await t.step('5. the day after T: abutting windows (open at T\'s close: T+1) and gapped ones (closed: next_trading_day)', async () => {
    await reset();
    const dayAfter = async (close: string) => (await one(`select public._claims_day_after($1::timestamptz)::text d`, [close])).d;
    const statusAt = async (at: string) =>
      one(`select status, trading_day::text t, next_trading_day::text n from trading_window_status($1::timestamptz)`, [at]);
    // Tuesday 02-09's close under each schedule; Friday 02-12's close (the next trading day Tuesday).
    const tueClose = { regular: '2027-02-09T21:00:00Z', evening: '2027-02-10T01:00:00Z' };
    const friClose = { regular: '2027-02-12T21:00:00Z', evening: '2027-02-13T01:00:00Z' };

    // GAPPED, regular: closed at the close instant, so the closed branch: next_trading_day.
    assertEquals(await statusAt(tueClose.regular), { status: 'closed', t: null, n: '2027-02-10' });
    assertEquals(await dayAfter(tueClose.regular), '2027-02-10');
    assertEquals(await dayAfter(friClose.regular), '2027-02-16', 'over the weekend and Presidents Day');
    // GAPPED, extended: Tuesday closes 20:00, Wednesday opens 21:00.
    await setSchedule('extended');
    try {
      assertEquals(await statusAt(tueClose.evening), { status: 'closed', t: null, n: '2027-02-10' });
      assertEquals(await dayAfter(tueClose.evening), '2027-02-10');
    } finally {
      await setSchedule('regular');
    }

    // ABUTTING, a made-up schedule: day D's window is D-1 20:00 .. D 20:00, so Tuesday's window ends at
    // the very instant Wednesday's begins. At Tuesday's close the status is OPEN, trading day Wednesday,
    // and next_trading_day is null: only the open branch gives the day after.
    await q(`insert into trading_schedules (name, follows_scored_day, open_prev_day_et, close_et, early_close_et, price_ready)
             values ('abutting', false, '20:00', '20:00', '17:00', true)`);
    await q(`update trading_schedule_in_force set schedule = 'abutting'`);
    try {
      const b = await one(`select (select closes_at from trading_window_bounds('2027-02-09')) = (select opens_at from trading_window_bounds('2027-02-10')) abut`);
      assertEquals(b.abut, true, 'the fixture really abuts');
      assertEquals(await statusAt(tueClose.evening), { status: 'open', t: '2027-02-10', n: null });
      assertEquals(await dayAfter(tueClose.evening), '2027-02-10');
      // Friday's close still has a gap (no Saturday row): closed, to Tuesday past the holiday.
      assertEquals(await dayAfter(friClose.evening), '2027-02-16');
      // End to end: Tuesday 10:00 ET is inside Tuesday's window; a league that ran Tuesday has an older
      // claim, which goes to the day after, Wednesday.
      await claim(L1, A, 'XA', '2027-02-05');
      await q(`insert into claims_runs (league_id, run_date) values ($1, '2027-02-09')`, [L1]);
      assertEquals((await statusAt(AT.tue0209_1000)).t, '2027-02-09');
      assertEquals((await move(AT.tue0209_1000)).moved, 1);
      assertEquals((await claimsOf(L1)).map((c: Row) => c.run_date), ['2027-02-10']);
    } finally {
      await q(`update trading_schedule_in_force set schedule = 'regular'`);
      await q(`delete from trading_schedules where name = 'abutting'`);
    }
  });

  await t.step('6. a claim dated T while T is open is never moved, by either caller, run or not', async () => {
    await reset();
    await claim(L1, A, 'XA', '2027-02-09');
    await claim(L2, A, 'XA', '2027-02-09');
    await q(`insert into claims_runs (league_id, run_date) values ($1, '2027-02-09')`, [L2]);
    for (const at of [AT.tue0209_0945, AT.tue0209_1000, '2027-02-09T20:59:59Z']) {
      assertEquals((await move(at)).moved, 0, at);
      assertEquals(await moveLeague(L1, at), 0, at);
      assertEquals(await moveLeague(L2, at), 0, at);
    }
    clock.set(AT.tue0209_1000);
    assertEquals((await runState(L1, '2027-02-09')).claims.map((c: Row) => c.run_date), ['2027-02-09']);
    assertEquals([...(await claimsOf(L1)), ...(await claimsOf(L2))].map((c: Row) => c.run_date), ['2027-02-09', '2027-02-09']);
    assertEquals(await logRows(), []);
  });

  // ---- 7. the lock follows the new day -------------------------------------------------------------
  await t.step('7. a moved claim can be cancelled and reordered until its NEW window opens, and not after', async () => {
    await reset();
    await claim(L1, A, 'XA', '2027-02-03');
    await claim(L1, A, 'XB', '2027-02-03');
    await claim(L1, B, 'XC', '2027-02-03');
    clock.set(AT.wed0203_1605);
    assertEquals((await cancel(A, L1, 'XA')).reason, 'claim_locked', 'before the move: locked since Wednesday 9:30');
    await move(AT.wed0203_1605);
    clock.set(AT.wed0203_1605);
    assertEquals(await reorder(A, L1, ['XB', 'XA']), { ok: true, order: ['XB', 'XA'] });
    assertEquals(await cancel(A, L1, 'XA'), { ok: true, cancelled: true, pending: 1 }, 'the move freed it');
    clock.set(AT.thu0204_0929);
    assertEquals((await cancel(A, L1, 'XB')).cancelled, true);
    clock.set(AT.thu0204_0930);
    assertEquals(await cancel(B, L1, 'XC'), { ok: false, reason: 'claim_locked', run_date: '2027-02-04' });
  });

  // ---- 8. against the commit, a cancel and a reorder ---------------------------------------------
  await t.step('8. the lock set: the run\'s advisory lock and every pending claim by id; never the seat', async () => {
    await reset();
    await claim(L1, A, 'XA', '2027-02-03');
    await claim(L1, B, 'XB', '2027-02-04'); // not moved (already the next day), still locked
    await claim(L2, A, 'XA', '2027-02-04'); // another league: not locked
    await db.exec('begin');
    try {
      assertEquals(await moveLeague(L1, AT.wed0203_1605), 1);
      const mine = `xmax::text = (pg_current_xact_id()::text::numeric % 4294967296)::text`;
      const locked = await q(`select league_id::text lg, symbol, ${mine} as mine from claims order by league_id, symbol`);
      assertEquals(locked.map((r: Row) => [r.lg, r.symbol, r.mine]), [[L1, 'XA', true], [L1, 'XB', true], [L2, 'XA', false]]);
      const seats = await q(`select bool_or(${mine}) any_mine from league_members where league_id = $1`, [L1]);
      assertEquals(seats[0].any_mine, false, 'the seat is never taken');
      const adv = await q(`select objid from pg_locks where locktype = 'advisory' and granted`);
      const want = await one(`select (hashtextextended('claims-run:' || $1, 0) & 4294967295)::bigint::text k`, [L1]);
      assert(adv.some((r: Row) => String(r.objid) === want.k), `claims-run advisory lock held: ${JSON.stringify(adv)}`);
      const wo = await one(`select (hashtextextended('waiver-order:' || $1, 0) & 4294967295)::bigint::text k`, [L1]);
      assert(!adv.some((r: Row) => String(r.objid) === wo.k), 'the waiver-order lock is not taken by the move');
    } finally {
      await db.exec('rollback');
    }
    // The order inside the code: claims-run, then the claims; claims_run_state moves before the order fill.
    const def = (n: string) => one(`select pg_get_functiondef(p.oid) d from pg_proc p where proname = $1`, [n]).then((r: Row) => r.d as string);
    const ml = await def('_claims_move_league');
    assert(ml.indexOf(`'claims-run:'`) < ml.indexOf('for update'), 'advisory before row locks');
    assert(!/league_members|waiver-order/.test(ml), 'no seat, no order lock');
    const rs = await def('claims_run_state');
    assert(rs.indexOf('claims_move_unrun_league(') < rs.indexOf('_waiver_order_fill('), 'move before the order fill');
  });

  await t.step('8. a commit after the move took its claims refuses claims_changed; the run reads again and finds none', async () => {
    await reset();
    await claim(L1, A, 'XA', '2027-02-03');
    await claim(L1, B, 'XB', '2027-02-03');
    clock.set(AT.wed0203_1555); // the run reads and plans just before the close
    const plan = await failPlan(L1, '2027-02-03');
    assertEquals(plan.claim_ids.length, 2);
    assertEquals((await move(AT.wed0203_1605)).moved, 2); // the close passes; the move takes them
    clock.set(AT.wed0203_1605);
    assertEquals(await commit(L1, '2027-02-03', plan), { ok: false, reason: 'claims_changed' });
    const again = await runState(L1, '2027-02-03');
    assertEquals([again.already_ran, again.claims], [false, []], 'the run stops: nothing pending for that day');
    assertEquals((await claimsOf(L1)).map((c: Row) => [c.status, c.run_date]), [['pending', '2027-02-04'], ['pending', '2027-02-04']]);
    assertEquals((await sideEffects()).runs, 0);
  });

  await t.step('8. a commit before the close wins: the move then finds nothing of that league', async () => {
    await reset();
    await claim(L1, A, 'XA', '2027-02-03');
    clock.set(AT.wed0203_1555);
    const plan = await failPlan(L1, '2027-02-03');
    assertEquals((await commit(L1, '2027-02-03', plan)).ok, true);
    assertEquals(await move(AT.wed0203_1605), { moved: 0, leagues: 0, failed: [] });
    assertEquals(await logRows(), []);
  });

  // ---- 9. never half moved -------------------------------------------------------------------------
  await t.step('9. a failure forced mid-way: the league is rolled back whole, the others still move, the run\'s read raises', async () => {
    await reset();
    // L1: A's claim sorts first by id, B's second: the failure comes after A's row was updated.
    await claim(L1, A, 'XA', '2027-02-03', '00000000-0000-4000-8000-00000000f001');
    await claim(L1, B, 'BOOM', '2027-02-03', '00000000-0000-4000-8000-00000000f002');
    await claim(L1, C, 'XC', '2027-02-03', '00000000-0000-4000-8000-00000000f003');
    await claim(L2, A, 'XA', '2027-02-03');
    await db.exec(`create function public.zz_test_boom() returns trigger language plpgsql as $$
                     begin if new.symbol = 'BOOM' and new.run_date <> old.run_date then raise exception 'forced'; end if; return new; end $$;
                   create trigger zz_boom before update on public.claims for each row execute function public.zz_test_boom();`);
    try {
      const r = await move(AT.wed0203_1605);
      assertEquals([r.moved, r.leagues, r.failed.map((f: Row) => [f.league_id, f.error])], [1, 1, [[L1, 'forced']]]);
      assertEquals((await claimsOf(L1)).map((c: Row) => c.run_date), ['2027-02-03', '2027-02-03', '2027-02-03'], 'no claim of L1 moved');
      assertEquals((await claimsOf(L2)).map((c: Row) => c.run_date), ['2027-02-04']);
      // L1 leaves no claims_moved row, but its failure IS on record, outside the rolled-back part.
      assertEquals((await logRows()).map((r: Row) => [r.kind, r.league_id, r.day, r.worked, r.detail.error]), [
        ['claims_move_failed', L1, '2027-02-04', false, 'forced'],
        ['claims_moved', L2, '2027-02-03', true, undefined],
      ]);
      assertEquals((await move(AT.wed0203_1605)).failed.length, 1, 'fails again next minute');
      assertEquals((await logRows()).length, 2, 'still one failure row per league and cut');
      assertEquals((await refusal(() => moveLeague(L1, AT.wed0203_1605))).message, 'forced');
      clock.set(AT.wed0203_1605);
      assert((await refusal(() => runState(L1, '2027-02-03'))).message.includes('forced'), 'the run\'s read never reads past a failed move');
    } finally {
      await db.exec(`drop trigger zz_boom on public.claims; drop function public.zz_test_boom();`);
    }
    assertEquals((await move(AT.wed0203_1605)).moved, 3, 'healed on the next minute');
  });

  // ---- 10. the check ---------------------------------------------------------------------------------
  await t.step('10. the check: late at 15 minutes, not 14; one row per league and day; never with a run; worked both ways', async () => {
    await reset();
    await claim(L1, A, 'XA', '2027-02-09'); // due, no run: late
    await claim(L2, A, 'XA', '2027-02-09'); // due, ran
    await q(`insert into claims_runs (league_id, run_date) values ($1, '2027-02-09')`, [L2]);
    // L3: no claims at all.
    await claim(L4, B, 'XB', '2027-02-09'); // due, no run, and it never comes
    assertEquals(await check(AT.tue0209_0944), 0);
    assertEquals(await logRows(), []);
    assertEquals(await check(AT.tue0209_0945), 2);
    for (const at of [AT.tue0209_0946, '2027-02-09T14:49:00Z']) assertEquals(await check(at), 0, `${at}: not due a post yet`);
    assertEquals((await logRows()).map((r: Row) => [r.kind, r.league_id, r.day, r.worked, r.happened]), [
      ['claims_run_late', L1, '2027-02-09', null, '2027-02-09T14:45:00+00:00'],
      ['claims_run_late', L4, '2027-02-09', null, '2027-02-09T14:45:00+00:00'],
    ]);
    // L1's run happens: the next minute settles it. (L2's claim, left pending above to show a run row
    // alone keeps a league off the list, is resolved too, as its run would have.)
    await q(`update claims set status = 'failed', reason = 'test', pending_slot = null, resolved_at = now() where league_id in ($1, $2)`, [L1, L2]);
    await q(`insert into claims_runs (league_id, run_date) values ($1, '2027-02-09')`, [L1]);
    // L1 is settled; L4, still late and last posted at 9:45, is due its next post: 1.
    assertEquals(await check('2027-02-09T15:31:00Z'), 1);
    // L4's never does: the move at the close takes its claim on, and the late row is settled false.
    assertEquals((await move(AT.tue0209_1605)).moved, 1);
    assertEquals(await check(AT.tue0209_1605), 0, 'closed: no check');
    assertEquals((await logRows()).map((r: Row) => [r.kind, r.league_id, r.day, r.worked]), [
      ['claims_moved', L4, '2027-02-09', true],
      ['claims_run_late', L1, '2027-02-09', true],
      ['claims_run_late', L4, '2027-02-09', false],
    ]);
  });

  await t.step('10. an earlier day\'s claim counts as due; moving it TO the late day leaves that day\'s row open', async () => {
    await reset();
    // The move cron was down: Friday's claim still carries Friday at Tuesday 9:45. The league is late
    // all the same (the run's own due test is run_date <= the day).
    await claim(L1, A, 'XA', '2027-02-05');
    assertEquals(await check(AT.tue0209_0945), 1);
    // The run's read then moves it to Tuesday: that is not a day passed by, so Tuesday's row stays open.
    clock.set(AT.tue0209_1000);
    assertEquals((await runState(L1, '2027-02-09')).claims.map((c: Row) => c.run_date), ['2027-02-09']);
    assertEquals((await logRows()).map((r: Row) => [r.kind, r.day, r.worked]), [
      ['claims_moved', '2027-02-05', true],
      ['claims_run_late', '2027-02-09', null],
    ]);
  });

  await t.step('10. a late day whose run IS recorded is never settled false by a move, even before the check settles it', async () => {
    await reset();
    // Built by hand (the run resolves every due claim, so this needs a claim left behind): Tuesday is
    // logged late, its run lands, and in the same minute a move takes an older claim past Tuesday.
    await claim(L1, A, 'XA', '2027-02-09');
    assertEquals(await check(AT.tue0209_0945), 1);
    await q(`insert into claims_runs (league_id, run_date) values ($1, '2027-02-09')`, [L1]);
    await q(`update claims set status = 'failed', reason = 'test', pending_slot = null, resolved_at = now() where league_id = $1`, [L1]);
    await claim(L1, B, 'XB', '2027-02-05');
    assertEquals((await move(AT.tue0209_1000)).moved, 1);
    assertEquals((await claimsOf(L1)).find((c: Row) => c.symbol === 'XB').run_date, '2027-02-10', 'ran today: to the day after');
    assertEquals((await logRows()).find((r: Row) => r.kind === 'claims_run_late').worked, null, 'not false: it ran');
    assertEquals(await check(AT.tue0209_1030), 0);
    assertEquals((await logRows()).find((r: Row) => r.kind === 'claims_run_late').worked, true);
  });

  await t.step('10. a late league is due a post in its first minute, then every 5 minutes while still late; never once run or past', async () => {
    await reset();
    const lateRow = async (lg: string, day: string) =>
      one(`select worked, (detail ->> 'posts')::int posts, (detail ->> 'last_post_at')::timestamptz::text last
             from repair_log where kind = 'claims_run_late' and league_id = $1 and trading_day = $2`, [lg, day]);
    const due = async (last: string | null, now: string) =>
      (await one(`select public._claims_post_due($1::timestamptz, $2::timestamptz) d`, [last, now])).d;
    // The rule alone: never posted, or 5 minutes or more since.
    assertEquals(await due(null, '2027-02-09T14:45:00Z'), true);
    assertEquals(await due('2027-02-09T14:45:00Z', '2027-02-09T14:49:59Z'), false);
    assertEquals(await due('2027-02-09T14:45:00Z', '2027-02-09T14:50:00Z'), true);

    await claim(L1, A, 'XA', '2027-02-09');
    assertEquals(await check(AT.tue0209_0945), 1, 'its first late minute');
    assertEquals(await lateRow(L1, '2027-02-09'), { worked: null, posts: 1, last: '2027-02-09 14:45:00+00' });
    for (const m of ['46', '47', '48', '49']) assertEquals(await check(`2027-02-09T14:${m}:00Z`), 0, `9:${m}`);
    assertEquals(await check('2027-02-09T14:50:00Z'), 1, '+5 minutes, still unrun: due again');
    assertEquals(await lateRow(L1, '2027-02-09'), { worked: null, posts: 2, last: '2027-02-09 14:50:00+00' });
    assertEquals(await check('2027-02-09T14:54:00Z'), 0);

    // The run lands: settled worked = true, and 0 from then on, however long after.
    await q(`update claims set status = 'failed', reason = 'test', pending_slot = null, resolved_at = now() where league_id = $1`, [L1]);
    await q(`insert into claims_runs (league_id, run_date) values ($1, '2027-02-09')`, [L1]);
    for (const at of ['2027-02-09T14:55:00Z', AT.tue0209_1030, '2027-02-09T20:55:00Z']) assertEquals(await check(at), 0, at);
    assertEquals(await lateRow(L1, '2027-02-09'), { worked: true, posts: 2, last: '2027-02-09 14:50:00+00' });

    // A PAST day: L2 was late Monday and its claim left by another path (no run, no move), so Monday's
    // row is never settled. L2 is late again on Tuesday: Tuesday's row posts, Monday's never again.
    await claim(L2, A, 'XA', '2027-02-08');
    assertEquals(await check('2027-02-08T14:45:00Z'), 1);
    await q(`update claims set status = 'failed', reason = 'test', pending_slot = null, resolved_at = now() where league_id = $1`, [L2]);
    assertEquals(await check('2027-02-08T14:50:00Z'), 0, 'its claim gone: no longer late');
    await claim(L2, B, 'XB', '2027-02-09');
    assertEquals(await check(AT.tue0209_0945), 1, 'Tuesday\'s row only');
    assertEquals(await check(AT.tue0209_1030), 1, 'Tuesday\'s row only, due again');
    assertEquals(await lateRow(L2, '2027-02-08'), { worked: null, posts: 1, last: '2027-02-08 14:45:00+00' });
    assertEquals(await lateRow(L2, '2027-02-09'), { worked: null, posts: 2, last: '2027-02-09 15:30:00+00' });
    await q(`update claims set status = 'failed', reason = 'test', pending_slot = null, resolved_at = now() where league_id = $1`, [L2]);
    await q(`insert into claims_runs (league_id, run_date) values ($1, '2027-02-09')`, [L2]);
    // ... and a past day whose claims the move took on is settled false and never posted again either.
    await claim(L3, B, 'XB', '2027-02-09');
    assertEquals(await check('2027-02-09T20:55:00Z'), 1);
    assertEquals((await move(AT.tue0209_1605)).moved, 1);
    assertEquals((await claimsOf(L3)).map((c: Row) => c.run_date), ['2027-02-10']);
    assertEquals(await check('2027-02-10T14:44:00Z'), 0, 'Wednesday before its 15 minutes: Tuesday never re-posts');
    assertEquals(await lateRow(L3, '2027-02-09'), { worked: false, posts: 1, last: '2027-02-09 20:55:00+00' });
  });

  await t.step('10. the cron posts to claims-run in the first late minute and every 5 minutes after, with the key from the vault', async () => {
    await reset();
    await db.exec(`create table if not exists pg_temp_posts (url text, headers jsonb, timeout int);
                   delete from pg_temp_posts;
                   create or replace function net.http_post(url text, body jsonb default '{}', params jsonb default '{}',
                     headers jsonb default '{}', timeout_milliseconds int default 5000) returns bigint language plpgsql as $$
                   begin insert into public.pg_temp_posts values (url, headers, timeout_milliseconds); return 1; end $$;
                   insert into vault.secrets (name, secret) values ('cron_apikey', 'test-key-not-a-secret') on conflict (name) do nothing;`);
    const cmd = (await one(`select command from cron.job where jobname = 'claims_run_check'`)).command as string;
    await claim(L1, A, 'XA', '2027-02-09');
    const posts = async () => (await one(`select count(*)::int n from pg_temp_posts`)).n as number;
    // Frozen: the cron reads now(), and the 5 minutes are counted from the first post's own now().
    for (const [at, want] of [[AT.tue0209_0944, 0], [AT.tue0209_0945, 1], [AT.tue0209_0946, 1], ['2027-02-09T14:49:59Z', 1],
                              ['2027-02-09T14:50:00Z', 2], ['2027-02-09T14:51:00Z', 2]] as const) {
      clock.freeze(at);
      await db.exec(cmd);
      assertEquals(await posts(), want, at);
    }
    const p = await one(`select * from pg_temp_posts limit 1`);
    assertEquals([p.url, p.headers.apikey, p.timeout], ['https://haiaaifjcclsvmkfqgmd.supabase.co/functions/v1/claims-run', 'test-key-not-a-secret', 180000]);
    await db.exec(`drop table pg_temp_posts`);

    // A post that RAISES (a missing key, a pg_net error) never takes the late row down with it.
    await db.exec(`create or replace function net.http_post(url text, body jsonb default '{}', params jsonb default '{}',
                     headers jsonb default '{}', timeout_milliseconds int default 5000) returns bigint language plpgsql as $$
                   begin raise exception 'post refused'; end $$;`);
    await claim(L2, A, 'XA', '2027-02-09');
    clock.set(AT.tue0209_1030);
    await db.exec(cmd); // no error reaches the cron
    assertEquals((await logRows()).map((r: Row) => [r.kind, r.league_id]), [['claims_run_late', L1], ['claims_run_late', L2]],
      'L2 logged late although its post failed');
  });

  // ---- 12. the cron rows as stored ------------------------------------------------------------------
  await t.step('12. both crons every minute; the move posts nothing; the check posts with the vault key and 180 s', async () => {
    const jobs = await q(`select jobname, schedule, active, command from cron.job where jobname in ('claims_move_unrun', 'claims_run_check', 'claims_run') order by jobname`);
    assertEquals(jobs.map((j: Row) => [j.jobname, j.schedule, j.active]), [
      ['claims_move_unrun', '* * * * *', true], ['claims_run', '* * * * *', true], ['claims_run_check', '* * * * *', true],
    ]);
    const [mv, , ck] = jobs;
    assert(!/http_post|apikey/.test(mv.command), mv.command);
    assert(/claims_run_check\(\) > 0/.test(ck.command) && /timeout_milliseconds := 180000/.test(ck.command) && /'cron_apikey'/.test(ck.command), ck.command);
  });

  // ---- the checks file --------------------------------------------------------------------------------
  await t.step('the checks SQL reads as documented, and its effect block says PASS and rolls back', async () => {
    await reset();
    clock.set(AT.tue0209_1605); // closed: the next trading day is Wednesday 02-10
    const sql = await Deno.readTextFile(CHECKS_URL);
    const doAt = sql.search(/^do \$effect\$/m);
    assert(doAt > 0);
    const stripComments = (x: string) => x.split('\n').filter((l) => !/^\s*--/.test(l)).join('\n');
    const selects = stripComments(sql.slice(0, doAt)).split(/;\s*\n/).map((x) => x.trim()).filter(Boolean);
    assertEquals(selects.length, 4);
    const grants = await q(selects[0]);
    assertEquals(grants.length, 10);
    for (const g of grants) {
      const want = g.proname === 'claims_run_state' ? ['postgres=X/postgres', 'service_role=X/postgres'] : ['postgres=X/postgres'];
      assertEquals(g.proacl, want, g.proname);
      assertEquals(g.proconfig, ['search_path=public, pg_temp'], g.proname);
    }
    const tbl = await q(selects[1]);
    assertEquals(tbl.map((r: Row) => [r.relname, r.rls, Number(r.policies), Number(r.api_grants)]), [['repair_log', true, 0, 0]]);
    const crons = await q(selects[2]);
    assertEquals(crons.map((r: Row) => [r.jobname, r.posts, r.timeout, r.vault_key, r.no_literal_key]), [
      ['claims_move_unrun', false, false, false, true],
      ['claims_run', true, true, true, true],
      ['claims_run_check', true, true, true, true],
    ]);
    assertEquals(await q(selects[3]), []);

    // A claim the move must take (left by a cron that was down), so E has work and the rollback shows.
    await claim(L1, A, 'XA', '2027-02-05');
    const before = await claimsOf(L1);
    const r = await refusal(() => db.exec(sql.slice(doAt).trim()));
    await db.exec('rollback').catch(() => {});
    // C sees the stranded claim (FAIL) before E moves it; so this run must say FAIL on C only.
    assert(r.message.startsWith('CLAIMS RUN CHECK AND MOVE EFFECT TEST: FAIL'), r.message);
    assert(/C  no pending claim dated before 2027-02-10: FAIL \(1 claims\)/.test(r.message), r.message);
    for (const k of ['A', 'B', 'D', 'E', 'F']) assert(new RegExp(`\\n  ${k}  .*: PASS`).test(r.message), `${k}: ${r.message}`);
    assert(r.message.includes('PASS (moved 1, due a post 0)'), r.message);
    assertEquals(await claimsOf(L1), before, 'rolled back');
    assertEquals(await logRows(), []);

    // With the move caught up (as the cron keeps it), every case passes.
    await move(AT.tue0209_1605);
    await db.exec('delete from repair_log');
    const ok = await refusal(() => db.exec(sql.slice(doAt).trim()));
    await db.exec('rollback').catch(() => {});
    assert(ok.message.startsWith('CLAIMS RUN CHECK AND MOVE EFFECT TEST: PASS'), ok.message);
    assert(ok.message.includes('B  the day after 2027-02-10 is 2027-02-11: PASS'), ok.message);
  });
}

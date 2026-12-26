/**
 * Claims wait for a price, the database part (20270103000000_claims_wait_at_open.sql and
 * 20270103000001_schedule_claims_run_waiting.sql), on the whole migration chain with the run's real resolver.
 * Plan: docs/plans/2026-12-18-claims-wait-at-regular-open-plan.md (revision 9), section 7, tests 23 to 38; the
 * step names carry its numbers.
 *
 * What PGlite cannot test: pg_cron firing, pg_net posting, the vault, and two sessions at once (the lock ORDER is
 * read by commit_claims_run_lock_order.test.ts). The cron job's command is run here by hand against stubs.
 *
 *   deno test --frozen --allow-read --allow-env --allow-sys --allow-run supabase/tests/claims_wait.pglite.test.ts
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { migrationFiles, readMigration } from './full_chain.ts';
import { A, B, C, claimsWaitDb, LG, type Row, VERSION, type Why } from './claims_wait_harness.ts';
import { installVirtualClock } from './virtual_clock.ts';
import { makeRunDeps } from '../functions/claims-run/deps.ts';
import { snapshotHoldings } from '../functions/_shared/snapshot-holdings.ts';
import { instantAtOrBefore, instantBefore } from '../functions/_shared/week-select.ts';
import { buildPricedRows, classifyPositionCoverage } from '../functions/snapshot-week-start/plan.ts';
import { buildCloseWork, classifyCloseCoverage } from '../functions/snapshot-week-end/close.ts';
import { calculateUserScore } from '../functions/process-week-results/user-score.ts';

const FILE = `${VERSION}_claims_wait_at_open.sql`;
const [L1, L2, L3] = [LG(1), LG(2), LG(3)];
const TUE = '2027-02-02', WED = '2027-02-03', THU = '2027-02-04';
/** An instant of Wednesday 2027-02-03, by its Eastern wall clock (EST, UTC-5). */
const et = (hms: string) => new Date(Date.parse(`${WED}T${hms.length === 5 ? `${hms}:00` : hms}Z`) + 5 * 3600e3).toISOString();
const OK = { ok: true, won: 0, lost: 0, failed: 0, missed: 0, void: 0 };

const fnBody = async (file: string, fn: string) => {
  const src = await readMigration(file);
  const i = src.indexOf(`create or replace function public.${fn}(`);
  assert(i >= 0, `${fn} in ${file}`);
  return src.slice(i, src.indexOf('\n$$;', i) + 4);
};

Deno.test(`${FILE}: each re-created body is its newest one with lines added; only the listed lines changed`, async () => {
  const files = (await migrationFiles()).filter((f) => f < FILE);
  // The lines of the source that are not in the new body: each was replaced by a line that also says the new thing.
  const CHANGED: Record<string, [string, string[]]> = {
    claims_before_update: ['20261212300000_claims_order.sql', []],
    commit_claims_run: ['20261225000000_commit_claims_run_league_lock.sql', [
      `if exists (select 1 from public.claims_runs r where r.league_id = p_league_id and r.run_date = p_run_date) then`,
      `or (o ->> 'status') is null or (o ->> 'status') not in ('won', 'lost', 'failed', 'void')`,
      `or nullif(o ->> 'reason', '') is null and (o ->> 'status') <> 'won') then`,
      `'sell_price', v_sell_row.price, 'sell_quantity', v_sell_row.quantity));`,
      `v_claim_detail := coalesce(v_out -> 'detail', '{}'::jsonb) || jsonb_build_object('served', v_won);`,
      `insert into public.claims_runs (league_id, run_date, claims_won, claims_lost, claims_failed, claims_missed, claims_void)`,
      `values (p_league_id, p_run_date, v_won, v_lost, v_failed, v_missed, v_void);`,
    ]],
    claims_run_day: ['20261219000000_claims_on_instants.sql', [
      `select s.status, s.session_open_at, s.trading_day into v_mkt from public.trading_window_status(now()) s;`,
      `return jsonb_build_object('open', false, 'session_date', null, 'session_open_at', null, 'due', '[]'::jsonb);`,
      `return jsonb_build_object('open', true, 'session_date', v_date, 'session_open_at', v_mkt.session_open_at, 'due', v_due);`,
    ]],
    claims_run_state: ['20261224000000_claims_run_check_and_move.sql', [`'claim_order', c.claim_order)`]],
    _claims_move_league: ['20261224000000_claims_run_check_and_move.sql', [`select c.id, c.run_date`, `set run_date = v_to`]],
    claims_run_check: ['20261224000000_claims_run_check_and_move.sql', [`return v_n;`]],
  };
  for (const [fn, [source, changed]] of Object.entries(CHANGED)) {
    const re = new RegExp(`create or replace function (public\\.)?${fn}\\(`, 'i');
    const definers: string[] = [];
    for (const f of files) if (re.test(await readMigration(f))) definers.push(f);
    assertEquals(definers.at(-1), source, `${fn}: the newest definition`);
    const mine = (await fnBody(FILE, fn)).split('\n');
    const missing: string[] = [];
    let at = 0;
    for (const line of (await fnBody(source, fn)).split('\n')) {
      const i = mine.indexOf(line, at);
      if (i < 0) missing.push(line.trim());
      else at = i + 1;
    }
    assertEquals(missing, changed, fn);
  }
});

Deno.test({
  name: `${FILE}: inert for the claims-run in prod (an old-shape plan, before and after)`,
  sanitizeResources: false,
  sanitizeOps: false,
  async fn(t) {
    const clock = installVirtualClock(et('08:00'));
    try {
      const h = await claimsWaitDb(2, { upgrade: true });
      const { q, one } = h;
      /** One league's day: C and B claim XA, B claims XC with a sale, A claims XB, which has no price. */
      const day = async (lg: string) => {
        clock.set(et('08:00'));
        await h.claim(lg, C, 'XA', WED);
        await h.claim(lg, B, 'XA', WED);
        await h.claim(lg, B, 'XC', WED, 'BBB');
        await h.claim(lg, A, 'XB', WED);
        clock.set(et('09:31'));
        const before = await h.runDay();
        const plan = await h.plan(lg, WED, { XA: 50, XC: 60, BBB: 90 });
        // This test stands for the claims-run that was in prod when the migration was pushed. It never made a
        // claim wait: one with no price at the end of the hold failed no_price. Today's resolver says 'wait'.
        plan.outcomes = plan.outcomes.map((o: Row) => (o.status === 'wait' ? { claim_id: o.claim_id, status: 'failed', reason: 'no_price', detail: {} } : o));
        assert(!('pass' in plan), 'an old-shape plan');
        const reply = await h.commit(lg, WED, plan);
        const claims = await q(`select symbol, user_id, status, reason, outcome, pending_slot, claim_order, resolved_at is not null done, buy_trade_id is not null buy,
                                       sell_trade_id is not null sell from claims where league_id = $1 order by symbol, user_id`, [lg]);
        const notices = await q(`select user_id, kind, detail from league_notifications where league_id = $1 and kind = 'claim_won' order by user_id`, [lg]);
        const trades = await q(`select user_id::text u, symbol, action, quantity::text n, price::text p from trades where league_id = $1 order by 1, 2`, [lg]);
        const run = await one(`select claims_won, claims_lost, claims_failed, claims_missed, claims_void from claims_runs where league_id = $1`, [lg]);
        return { reply, claims, notices, trades, run, order: await h.order(lg), hold: await h.hold(lg), before, again: (await h.commit(lg, WED, plan)).reason };
      };
      /** Ids differ between the leagues, and `fill` / `waited_since` are the one thing that shows. */
      const plain = (r: Row) =>
        JSON.parse(JSON.stringify(r, (k, v) => ['claim_id', 'fill', 'waited_since', 'due', 'waiting', 'schedule', 'regular_open_at', 'regular_close_at'].includes(k) ? undefined : v));

      const holdSrc = async () => (await one(`select md5(prosrc) || proacl::text s from pg_proc where proname = 'claims_hold_active'`)).s;
      const holdBefore = await holdSrc();
      const old = await day(L1);
      assertEquals(old.reply, { ok: true, won: 2, lost: 1, failed: 1, missed: 0, void: 0 }, 'the scenario covers won, lost and failed');
      const pushed = await h.applyWait();
      assert(pushed.includes(FILE), pushed.join());
      const now = await day(L2);

      await t.step('27. the reply, the claims, the trades, the order, the notices and the run row are what they were', () => {
        assertEquals(plain(now), plain(old));
        for (const c of now.claims.filter((x: Row) => x.status === 'won')) assertEquals([c.outcome.fill, c.outcome.waited_since], ['open', null]);
        for (const n of now.notices) assertEquals([n.detail.fill, n.detail.waited_since], ['open', null]);
        for (const n of old.notices) assert(!('fill' in n.detail));
      });
      await t.step('27. nothing waits, and the row says so', async () => {
        const r = await h.runRow(L2, WED);
        assertEquals([r.claims_waiting, r.wait_checked_at, r.wait_passes, r.wait_bad_passes, r.wait_bad_since, r.wait_detail], [0, null, 0, 0, null, {}]);
        assertEquals((await q(`select distinct stage, wait_reason, waiting_since from claims`)), [{ stage: 'queued', wait_reason: null, waiting_since: null }]);
        clock.set(et('15:59'));
        assertEquals((await one(`select public.claims_run_check(now()) r`)).r, 0);
        clock.set(et('16:05'));
        await q(`select public.claims_move_unrun(now())`);
        assertEquals((await one(`select count(*)::int n from repair_log`)).n, 0);
      });
      await t.step('27. claims_hold_active, which record-trade calls, is untouched', async () => assertEquals(await holdSrc(), holdBefore));
      await t.step('27. the claims-run in prod reads the new replies as it read the old ones', async () => {
        clock.set(et('10:00'));
        const id = await h.claim(L2, A, 'XD', WED);
        // deno-lint-ignore no-explicit-any
        const admin: any = {
          rpc: async (fn: string, p: Row) => ({
            data: fn === 'claims_run_day' ? await h.runDay() : await h.state(p.p_league_id, p.p_run_date), error: null,
          }),
        };
        const deps = makeRunDeps(admin, '', '');
        // L2 has its row: that run is told of nothing due, though the reply lists the league under waiting. Its
        // reader took open, sessionDate, sessionOpenMs and due from the reply; today's also takes the last two.
        assertEquals(await deps.runDay(), { ok: true, value: {
          open: true, sessionDate: WED, sessionOpenMs: Date.parse(et('09:30')), due: [],
          waiting: [L2], schedule: { schedule: 'regular', regularOpenMs: Date.parse(et('09:30')), regularCloseMs: Date.parse(et('16:00')) },
        } });
        const st = await deps.leagueState(L2, WED);
        assert(st.ok);
        assertEquals([st.value.alreadyRan, st.value.claims.map((c) => c.id)], [true, [id]]);
      });
    } finally {
      clock.restore();
    }
  },
});

Deno.test({
  name: `${FILE}: a claim waits, fills late, or is carried`,
  sanitizeResources: false,
  sanitizeOps: false,
  async fn(t) {
    const clock = installVirtualClock(et('08:00'));
    try {
      const h = await claimsWaitDb(3);
      const { db, q, one, as, claim, claimRow, commit, plan, waitPlan } = h;
      const START = ['bot-1', C, B, A]; // front first: the reverse of the draft order
      async function reset(at: string, schedule: 'regular' | 'extended' = 'regular') {
        await db.exec(`delete from claims; delete from claims_runs; delete from repair_log; delete from league_notifications;
                       delete from trades; delete from rate_limit_counters; delete from waiver_order;`);
        for (const lg of [L1, L2, L3]) {
          await q(`insert into waiver_order (league_id, user_id, position) select $1, u, i::int from unnest($2::text[]) with ordinality t(u, i)`, [lg, START]);
        }
        await h.calendar();
        await h.schedule(schedule);
        clock.set(at);
      }
      /** Run `fn`, then roll everything back. */
      async function trial<T>(fn: () => Promise<T>): Promise<T> {
        await db.exec('begin');
        try {
          return await fn();
        } finally {
          await db.exec('rollback; reset role;');
        }
      }
      const world = () =>
        one(`select (select jsonb_agg(to_jsonb(c) order by id) from claims c) c, (select jsonb_agg(to_jsonb(r) order by league_id, run_date) from claims_runs r) r,
                    (select count(*)::int from trades) t, (select count(*)::int from league_notifications) n,
                    (select jsonb_agg(to_jsonb(w) order by league_id, position) from waiver_order w) w`);
      const waitingOf = (r: Row) => [r.status, r.stage, r.wait_reason, r.since, r.resolved];

      // ---- the partial cases ------------------------------------------------------------------------
      await t.step('23, 24. one claim fills while two others in the league wait; another league has not run yet', async () => {
        await reset(et('08:00'));
        const cA = await claim(L1, C, 'XA', WED);
        const bB = await claim(L1, B, 'XB', WED);
        const aB = await claim(L1, A, 'XB', WED);
        const other = await claim(L2, B, 'XB', WED);
        clock.set(et('09:31'));
        const before = await h.runDay();
        assertEquals([before.due, before.waiting], [[L1, L2], []]);
        assertEquals([await h.hold(L1), await h.hold(L2)], [true, true]);

        const p = await plan(L1, WED, { XA: 50 }, { [bB]: 'price', [aB]: 'claim_ahead' }, { pass: 'open', wait_detail: { no_price: ['XB'] } });
        assertEquals(await commit(L1, WED, p), { ...OK, won: 1 }, 'the reply says what ended; its shape is as before');
        const won = await claimRow(cA);
        assertEquals([won.status, won.stage, won.outcome.fill, won.outcome.waited_since, won.outcome.served], ['won', 'queued', 'open', null, 1]);
        // The waiting claims keep their slot and their place, and are not resolved.
        assertEquals([...waitingOf(await claimRow(bB)), (await claimRow(bB)).pending_slot, (await claimRow(bB)).claim_order], ['pending', 'waiting', 'price', true, false, 1, 1]);
        assertEquals([...waitingOf(await claimRow(aB)), (await claimRow(aB)).pending_slot, (await claimRow(aB)).claim_order], ['pending', 'waiting', 'claim_ahead', true, false, 1, 1]);
        assertEquals((await q(`select symbol, action from trades where league_id = $1`, [L1])), [{ symbol: 'XA', action: 'buy' }], 'a trade for the winner only');
        assertEquals(await h.order(L1), ['bot-1', B, A, C], 'only the winner moves back');
        assertEquals((await q(`select user_id from league_notifications where league_id = $1`, [L1])), [{ user_id: C }]);
        // Counted once, as waiting.
        const r = await h.runRow(L1, WED);
        assertEquals([r.claims_won, r.claims_lost, r.claims_failed, r.claims_missed, r.claims_void, r.claims_waiting], [1, 0, 0, 0, 0, 2]);
        assertEquals([r.wait_checked_at !== null, r.wait_passes, r.wait_detail], [true, 0, { no_price: ['XB'] }]);
        // The league hold is off here and on in the league that has not run.
        assertEquals([await h.hold(L1), await h.hold(L2)], [false, true]);
        const after = await h.runDay();
        assertEquals([after.due, after.waiting], [[L2], [L1]]);
        assertEquals(waitingOf(await claimRow(other)), ['pending', 'queued', null, false, false], 'the other league is untouched');
      });

      await t.step('25. a wait pass: the one ahead fills late, served goes on, the other loses, the league is done', async () => {
        const [bB, aB] = (await q(`select id::text from claims where league_id = $1 and stage = 'waiting' order by user_id desc`, [L1])).map((r: Row) => r.id);
        const since = (await one(`select waiting_since s from claims where id = $1`, [bB])).s;
        // 9:35: still no price, and the reasons are said again. The first moment is kept.
        clock.set(et('09:35'));
        assertEquals(await commit(L1, WED, await waitPlan(L1, WED, {}, { [bB]: 'price', [aB]: 'price' }, true, { fetch_failed: ['XB'] })), OK);
        assertEquals((await claimRow(aB)).wait_reason, 'price', 'the reason is this pass\'s');
        assertEquals((await one(`select waiting_since s from claims where id = $1`, [bB])).s, since, 'waiting_since keeps the first moment');
        assertEquals((await h.state(L1, WED)).wait_detail, { fetch_failed: ['XB'] }, 'the next pass reads what this one could not');
        clock.set(et('09:40'));
        const p = await waitPlan(L1, WED, { XB: 40 });
        for (const o of p.outcomes) o.detail = { ...o.detail, fill: 'open' }; // the plan's word is not taken
        assertEquals(await commit(L1, WED, p), { ...OK, won: 1, lost: 1 });
        const won = await claimRow(bB);
        assertEquals([won.status, won.stage, won.wait_reason, won.since, won.pending_slot], ['won', 'queued', null, false, null], 'the trigger clears the stage');
        assertEquals([won.outcome.fill, won.outcome.served, Date.parse(won.outcome.waited_since)], ['late', 2, new Date(since).getTime()]);
        const lost = await claimRow(aB);
        assertEquals([lost.status, lost.reason, lost.stage, lost.wait_reason], ['lost', 'waiver_order', 'queued', null]);
        assertEquals((await one(`select detail->>'fill' f from league_notifications where league_id = $1 and user_id = $2`, [L1, B])).f, 'late');
        assertEquals(await h.order(L1), ['bot-1', A, C, B]);
        const r = await h.runRow(L1, WED);
        assertEquals([r.claims_won, r.claims_lost, r.claims_failed, r.claims_waiting, r.wait_passes, r.wait_bad_passes, r.wait_bad_since], [2, 1, 0, 0, 2, 1, null]);
        assertEquals((await h.runDay()).waiting, [], 'the league is done');
        // 26.
        assertEquals(await commit(L1, WED, p), { ok: false, reason: 'claims_changed' }, 'the same pass twice');
        assertEquals((await one(`select count(*)::int n from trades where league_id = $1`, [L1])).n, 2, 'nothing filled twice');
        // 35.
        const report = await as('authenticated', A, () => q(`select served, user_id, symbol from public.get_claims_report($1, $2::date)`, [L1, WED]));
        assertEquals(report, [{ served: 1, user_id: C, symbol: 'XA' }, { served: 2, user_id: B, symbol: 'XB' }], 'the late fill comes after the open\'s');
      });

      await t.step('24. a manager\'s first claim fills and their second waits: it moves up to first and keeps its slot', async () => {
        await reset(et('08:00'));
        await claim(L1, B, 'XA', WED);
        const second = await claim(L1, B, 'XB', WED);
        clock.set(et('09:31'));
        assertEquals(await commit(L1, WED, await plan(L1, WED, { XA: 50 }, { [second]: 'price' })), { ...OK, won: 1 });
        const r = await claimRow(second);
        assertEquals([...waitingOf(r), r.pending_slot, r.claim_order], ['pending', 'waiting', 'price', true, false, 2, 1]);
      });

      await t.step('24. a refused trade takes the wait marks back with it', async () => {
        await reset(et('08:00'));
        await claim(L1, C, 'XA', WED);
        const bB = await claim(L1, B, 'XB', WED);
        clock.set(et('09:31'));
        const before = await world();
        const p = await plan(L1, WED, { XA: 50 }, { [bB]: 'price' });
        p.steps[0].seen_draft_ids = [];
        const r = await commit(L1, WED, p);
        assertEquals([r.ok, r.reason], [false, 'step_refused']);
        assertEquals(await world(), before);
      });

      await t.step('29. a queued claim in a league that has its row: listed, and the next pass runs it', async () => {
        await reset(et('08:00'));
        const bB = await claim(L1, B, 'XB', WED);
        clock.set(et('09:31'));
        await commit(L1, WED, await plan(L1, WED, {}, { [bB]: 'price' }));
        const planned = await waitPlan(L1, WED, {}, { [bB]: 'price' });
        const stray = await claim(L1, C, 'XC', WED); // placed before the open, landing after the commit
        await claim(L2, C, 'XC', WED);
        await q(`insert into claims_runs (league_id, run_date) values ($1, $2)`, [L2, WED]); // a league with nothing but a stray one
        assertEquals((await h.runDay()).waiting, [L1, L2]);
        assertEquals((await h.runDay()).due, []);
        assertEquals((await commit(L1, WED, planned)).reason, 'claims_changed', 'a pass that did not see it re-reads');
        assertEquals(await commit(L1, WED, await waitPlan(L1, WED, { XC: 20 }, { [bB]: 'price' })), { ...OK, won: 1 });
        assertEquals((await claimRow(stray)).status, 'won');
        assertEquals(await commit(L1, WED, await waitPlan(L1, WED, {}, { [bB]: 'price' })), OK, 'and the pass after is an ordinary one');
      });

      await t.step('a wait mark left on an old date: blocks nothing, is not a stall, and is an ordinary claim at the next open', async () => {
        await reset(et('08:00'));
        const old = await claim(L1, B, 'XB', TUE, 'BBB');
        await q(`update claims set stage = 'waiting', wait_reason = 'price', waiting_since = '2027-02-02T14:31:00Z' where id = $1`, [old]);
        await q(`insert into claims_runs (league_id, run_date, claims_waiting, wait_checked_at, finished_at) values ($1, $2, 1, '2027-02-02T14:31:00Z', '2027-02-02T14:31:00Z')`, [L1, TUE]);
        clock.set(et('09:31'));
        assertEquals((await h.tradeHold(L1, C, 'XB', null)).waiting, null);
        assertEquals((await h.tradeHold(L1, B, null, 'BBB')).waiting, null);
        assertEquals(await q(`select * from public._claims_wait_stale_leagues(now() + interval '1 hour')`), []);
        assertEquals((await h.runDay()).due, [L1], 'due today');
        const st = await h.state(L1, WED); // the read moves it first
        assertEquals(st.claims.map((c) => [c.id, c.run_date, c.stage, c.wait_reason, c.waiting_since]), [[old, WED, 'queued', null, null]]);
        assertEquals(await commit(L1, WED, await plan(L1, WED, { XB: 40, BBB: 90 })), { ...OK, won: 1 });
        assertEquals((await claimRow(old)).outcome.waited_since, null, 'yesterday\'s wait is not today\'s');
      });

      // ---- what the commit refuses ------------------------------------------------------------------
      await t.step('25. refused, with nothing written: a wait pass with no row, a second open pass, a pass that does not say how its reads went', async () => {
        await reset(et('08:00'));
        const id = await claim(L1, B, 'XB', WED);
        clock.set(et('09:31'));
        const w: Record<string, Why> = { [id]: 'price' };
        const bad = async (p: Row, detail: string, note: string) => {
          const before = await world();
          assertEquals(await commit(L1, WED, p), { ok: false, reason: 'bad_plan', detail }, note);
          assertEquals(await world(), before, `${note}: nothing written`);
        };
        await bad(await waitPlan(L1, WED, {}, w), 'no_run', 'no row yet');
        await bad(await plan(L1, WED, {}, w, { pass: 'Open' }), 'pass', 'an unknown pass');
        await bad(await plan(L1, WED, {}, w, { wait_detail: [] }), 'pass', 'wait_detail is an object');
        assertEquals(await commit(L1, WED, await plan(L1, WED, {}, w)), OK);
        assertEquals((await commit(L1, WED, await plan(L1, WED, {}, w))).reason, 'already_ran');
        assertEquals((await commit(L1, WED, await plan(L1, WED, {}, w, { pass: 'open' }))).reason, 'already_ran');
        await bad(await plan(L1, WED, {}, w, { pass: 'wait', wait_detail: {} }), 'pass', 'bad_pass missing');
        await bad(await plan(L1, WED, {}, w, { pass: 'wait', bad_pass: 'false', wait_detail: {} }), 'pass', 'bad_pass is a boolean');
        await bad(await plan(L1, WED, {}, w, { pass: 'wait', bad_pass: false }), 'pass', 'wait_detail missing');
        // A claim that waits says why, in both passes, and is not taken for a failure without a reason.
        for (const o of [{}, { why: null }, { why: '' }, { why: 'waiver_order' }, { reason: 'price' }]) {
          const p = await waitPlan(L1, WED, {}, w);
          p.outcomes = [{ claim_id: id, status: 'wait', ...o }];
          await bad(p, 'outcomes', JSON.stringify(o));
        }
        const p = await waitPlan(L1, WED, {}, w);
        p.outcomes = [{ claim_id: id, status: 'failed', why: 'price' }];
        await bad(p, 'outcomes', 'a claim that ends still needs its reason');
        for (const why of ['price', 'claim_ahead', 'own_claim'] as Why[]) {
          assertEquals(await commit(L1, WED, await waitPlan(L1, WED, {}, { [id]: why })), OK, why);
          assertEquals((await claimRow(id)).wait_reason, why);
        }
      });

      await t.step('25. steps for a claim that waits are refused', async () => {
        await reset(et('08:00'));
        const id = await claim(L1, B, 'XB', WED);
        clock.set(et('09:31'));
        const p = await plan(L1, WED, { XB: 40 });
        p.outcomes = [{ claim_id: id, status: 'wait', why: 'price' }];
        assertEquals((await commit(L1, WED, p)).detail, 'steps_for_unwon');
      });

      await t.step('30. a wait pass after the close, on another day, or that crosses the close: window_closed, nothing written', async () => {
        await reset(et('08:00'));
        const id = await claim(L1, B, 'XB', WED);
        clock.set(et('09:31'));
        await commit(L1, WED, await plan(L1, WED, {}, { [id]: 'price' }));
        clock.set(et('15:59'));
        const p = await waitPlan(L1, WED, { XB: 40 });
        const before = await world();
        clock.freeze(et('16:00'));
        assertEquals(await commit(L1, WED, p), { ok: false, reason: 'window_closed' });
        assertEquals(await world(), before);
        clock.freeze(et('15:59:59'));
        assertEquals((await trial(() => commit(L1, WED, p))).ok, true, 'one second earlier it fills');
        // Began before the close, got its locks after it: now() is still 15:59:59 in there.
        await trial(async () => {
          await q(`select now()`);
          clock.freeze(et('16:00:01'));
          assertEquals((await one(`select now() < $1::timestamptz early`, [et('16:00')])).early, true);
          assertEquals((await commit(L1, WED, p)).reason, 'window_closed');
        });
        // Thursday's window is open: Wednesday's pass is too late for it.
        clock.freeze('2027-02-04T15:00:00Z');
        assertEquals((await commit(L1, WED, p)).reason, 'window_closed');
        assertEquals(await world(), before);
      });

      // ---- the fill ---------------------------------------------------------------------------------
      await t.step('fill: "open" only for an open pass, at any hour under regular, within 10 minutes of the opening under extended', async () => {
        const fillOf = async (name: 'regular' | 'extended', at: string, pass: 'none' | 'open' | 'wait', breakIt = '') => {
          await reset(name === 'regular' ? et('08:00') : '2027-02-02T12:00:00Z', name);
          const id = await claim(L1, B, 'XB', WED);
          if (pass === 'wait') await q(`insert into claims_runs (league_id, run_date) values ($1, $2)`, [L1, WED]);
          clock.freeze(at);
          const p = await plan(L1, WED, { XB: 40 }, {}, pass === 'none' ? {} : { pass, bad_pass: false, wait_detail: {} });
          return await trial(async () => {
            if (breakIt) await db.exec(breakIt);
            const r = await commit(L1, WED, p);
            assertEquals([r.ok, r.won], [true, 1], `${name} ${at} ${pass}: ${JSON.stringify(r)}`);
            const detail = (await one(`select detail d from league_notifications where league_id = $1`, [L1])).d;
            const out = (await claimRow(id)).outcome;
            assertEquals(detail.fill, out.fill, 'the notice says what the claim says');
            return out.fill;
          });
        };
        // Wednesday's extended window opens Tuesday 9:00 PM ET = 02:00Z.
        for (const [name, at, pass, want] of [
          ['regular', et('09:30'), 'none', 'open'],
          ['regular', et('09:30'), 'open', 'open'],
          ['regular', et('15:59'), 'none', 'open'],
          ['regular', et('09:31'), 'wait', 'late'],
          ['extended', '2027-02-03T02:00:00Z', 'none', 'open'],
          ['extended', '2027-02-03T02:09:59Z', 'none', 'open'],
          ['extended', '2027-02-03T02:09:59Z', 'open', 'open'],
          ['extended', '2027-02-03T02:10:00Z', 'none', 'late'],
          ['extended', '2027-02-03T02:10:00Z', 'open', 'late'],
          ['extended', '2027-02-03T02:05:00Z', 'wait', 'late'],
          ['extended', et('09:31'), 'none', 'late'],
        ] as const) {
          assertEquals(await fillOf(name, at, pass), want, `${name} ${at} ${pass}`);
        }
        const unreadable = { schedule: `delete from trading_schedule_in_force`, opening: `delete from market_calendar where session_date = '${WED}'` };
        for (const [what, sql] of Object.entries(unreadable)) {
          assertEquals(await fillOf('regular', et('09:31'), 'open', sql), 'late', `regular, no ${what}`);
          assertEquals(await fillOf('extended', '2027-02-03T02:05:00Z', 'none', sql), 'late', `extended, no ${what}`);
        }
      });

      // ---- the table --------------------------------------------------------------------------------
      await t.step('28. the table refuses: an ended claim that waits, a wait with no reason or moment, a queued claim with one', async () => {
        await reset(et('08:00'));
        const id = await claim(L1, B, 'XB', WED);
        const set = (s: string) => q(`update claims set ${s} where id = $1`, [id]);
        const no = async (s: string, c: string) => assert((await h.refusal(() => set(s))).message.includes(c), s);
        await no(`stage = 'waiting'`, 'claims_waiting_shape');
        await no(`stage = 'waiting', waiting_since = now()`, 'claims_waiting_shape');
        await no(`stage = 'waiting', wait_reason = 'price'`, 'claims_waiting_shape');
        await no(`wait_reason = 'price'`, 'claims_waiting_shape');
        await no(`waiting_since = now()`, 'claims_waiting_shape');
        await no(`stage = 'waiting', waiting_since = now(), wait_reason = 'other'`, 'claims_wait_reason_check');
        await no(`stage = 'done'`, 'claims_stage_check');
        await set(`stage = 'waiting', waiting_since = now(), wait_reason = 'price'`);
        // Ending it any way clears the wait (the trigger); without the trigger the table refuses.
        await trial(async () => {
          await set(`status = 'cancelled', pending_slot = null, resolved_at = now()`);
          assertEquals(waitingOf(await claimRow(id)), ['cancelled', 'queued', null, false, true]);
        });
        await trial(async () => {
          await db.exec(`alter table claims disable trigger trg_claims_before_update`);
          assert((await h.refusal(() => set(`status = 'cancelled', pending_slot = null, resolved_at = now(), claim_order = null`))).message.includes('claims_waiting_is_pending'));
        });
      });

      await t.step('blind: a manager reads their own claims and stage, never wait_reason, and nothing of another\'s', async () => {
        await reset(et('08:00'));
        const id = await claim(L1, B, 'XB', WED, 'BBB');
        await claim(L1, A, 'XB', WED);
        clock.set(et('09:31'));
        await commit(L1, WED, await plan(L1, WED, {}, { [id]: 'price', [(await q(`select id::text from claims where user_id = $1`, [A]))[0].id]: 'claim_ahead' }));
        const asB = (s: string, p: unknown[] = []) => as('authenticated', B, () => q(s, p));
        // apps/mobile/lib/claims/claimsApi.ts readPendingClaims, filters and order included.
        const app = await readClaimsApi();
        assertEquals(app, { select: 'symbol, sell_symbol, run_date, claim_order', eq: ['league_id', 'status'], order: 'claim_order' });
        assertEquals((await asB(`select ${app.select} from claims where league_id = $1 and status = 'pending' order by ${app.order} asc`, [L1])).map((r: Row) => [r.symbol, r.sell_symbol, r.claim_order]), [['XB', 'BBB', 1]]);
        assertEquals((await asB(`select stage, waiting_since is not null s from claims`)), [{ stage: 'waiting', s: true }], 'their own row only');
        assertEquals(await asB(`select symbol from claims where user_id = $1`, [A]), []);
        for (const s of [`select wait_reason from claims`, `select * from claims`, `select symbol from claims where wait_reason = 'claim_ahead'`,
                         `select symbol from claims order by wait_reason`, `select to_jsonb(c) from claims c`, `select count(c) from claims c`,
                         `update claims set stage = 'queued'`, `insert into claims (symbol) values ('XA')`, `delete from claims`]) {
          assertEquals((await h.refusal(() => asB(s))).code, '42501', s);
        }
        assertEquals((await h.refusal(() => as('anon', null, () => q(`select symbol from claims`)))).code, '42501');
        // draft-order-notify's read, and any other column, as service_role.
        assertEquals((await as('service_role', null, () => q(`select * from claims where league_id = $1`, [L1]))).length, 2);
        // No function a member can call returns a whole claims row.
        const whole = await q(`select p.proname from pg_proc p
                                where p.pronamespace = 'public'::regnamespace
                                  and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute'))
                                  and (p.prorettype = 'public.claims'::regtype or p.prosrc ~ '\\mwait_reason\\M')`);
        assertEquals(whole, []);
      });

      // ---- the carry --------------------------------------------------------------------------------
      /** B's claim waits from 9:31. `passes`: [ET time, bad]. Then the day ends and the move runs at 4:05 PM. */
      const carry = async (passes: Array<[string, boolean]>, reasons: Why = 'price') => {
        await reset(et('08:00'));
        const id = await claim(L1, B, 'XB', WED, 'BBB');
        clock.freeze(et('09:31'));
        assertEquals(await commit(L1, WED, await plan(L1, WED, {}, { [id]: reasons })), OK);
        const p = await waitPlan(L1, WED, {}, { [id]: reasons });
        for (const [at, bad] of passes) {
          clock.freeze(et(at));
          const r = await commit(L1, WED, { ...p, bad_pass: bad });
          assert(r.ok, `${at}: ${JSON.stringify(r)}`);
        }
        clock.freeze(et('16:05'));
        await q(`select public.claims_move_unrun(now())`);
        const log = await q(`select kind, trading_day::text d, worked, detail from repair_log where league_id = $1 order by kind`, [L1]);
        return { id, log, carried: log.find((r: Row) => r.kind === 'claims_carried_no_price') };
      };
      /** A pass every minute, from one ET time to another; `bad`: [from, to) of the bad ones. */
      const every = (from: string, to: string, bad: [string, string] = ['', '']) => {
        const out: Array<[string, boolean]> = [];
        for (let m = Date.parse(et(from)); m <= Date.parse(et(to)); m += 60e3) {
          const s = new Date(m - 5 * 3600e3).toISOString().slice(11, 16);
          out.push([s, bad[0] <= s && s < bad[1]]);
        }
        return out;
      };

      await t.step('31. a whole day with one failed read: carried as an ordinary claim, and it worked', async () => {
        const { id, log, carried } = await carry(every('09:32', '15:59', ['11:00', '11:01']));
        const c = await claimRow(id);
        assertEquals([...waitingOf(c), c.run_date], ['pending', 'queued', null, false, false, THU]);
        assertEquals(log.map((r: Row) => [r.kind, r.d, r.worked]), [['claims_carried_no_price', WED, true], ['claims_moved', WED, true]]);
        const d = carried.detail;
        assertEquals([d.to, d.claims, d.longest_gap, d.longest_bad, d.run.wait_passes, d.run.wait_bad_passes, d.run.claims_waiting],
          [THU, 1, '00:01:00', '00:01:00', 388, 1, 1]);
        assertEquals(d.waiting.map((w: Row) => [w.claim_id, w.symbol, w.sell_symbol, w.wait_reason, Date.parse(w.waiting_since)]),
          [[id, 'XB', 'BBB', 'price', Date.parse(et('09:31'))]]);
        assert(!JSON.stringify(d.run).includes(L1), 'the run without what the row already says');
        // Once: the move runs again and logs nothing more.
        await q(`select public.claims_move_unrun(now())`);
        assertEquals((await one(`select count(*)::int n from repair_log`)).n, 2);
      });

      await t.step('31. worked is false after more than 5 minutes with no pass, or of bad passes, up to the close', async () => {
        const day = every('09:32', '15:59');
        const cut = (from: string, to: string) => day.filter(([at]) => at <= from || at >= to);
        const worked = async (p: Array<[string, boolean]>) => {
          const { carried: { worked: w, detail: d } } = await carry(p);
          return [w, d.longest_gap, d.longest_bad];
        };
        assertEquals(await worked([...every('09:32', '10:00'), ...every('15:50', '15:59')]), [false, '05:50:00', '00:00:00'], 'silent from 10:00 to 3:50, fresh at the end');
        assertEquals(await worked(cut('10:00', '10:05')), [true, '00:05:00', '00:00:00'], 'five minutes is the limit');
        assertEquals(await worked(cut('10:00', '10:06')), [false, '00:06:00', '00:00:00']);
        assertEquals(await worked(day.filter(([at]) => at <= '15:54')), [false, '00:06:00', '00:00:00'], 'the time to the close counts');
        assertEquals(await worked(day.filter(([at]) => at <= '15:55')), [true, '00:05:00', '00:00:00']);
        assertEquals(await worked(day.filter(([at]) => at >= '09:37')), [false, '00:06:00', '00:00:00'], 'and the time from the open pass');
        assertEquals(await worked([]), [false, '06:29:00', '00:00:00'], 'no wait pass at all');
        assertEquals(await worked(every('09:32', '15:59', ['11:00', '11:05'])), [true, '00:01:00', '00:05:00']);
        assertEquals(await worked(every('09:32', '15:59', ['11:00', '11:06'])), [false, '00:01:00', '00:06:00'], 'six minutes of bad passes');
        assertEquals(await worked(every('09:32', '15:59', ['15:54', '16:00'])), [false, '00:01:00', '00:06:00'], 'bad up to the close');
      });

      await t.step('31. a day whose row is gone is not "worked"; a queued claim that moves is not a carry', async () => {
        await reset(et('08:00'));
        const id = await claim(L1, B, 'XB', WED);
        await claim(L2, B, 'XB', WED);
        await q(`update claims set stage = 'waiting', wait_reason = 'price', waiting_since = now() where id = $1`, [id]);
        clock.set(et('16:05'));
        await q(`select public.claims_move_unrun(now())`);
        assertEquals(await q(`select kind, league_id::text l, worked from repair_log order by kind, league_id`), [
          { kind: 'claims_carried_no_price', l: L1, worked: false }, { kind: 'claims_moved', l: L1, worked: true }, { kind: 'claims_moved', l: L2, worked: true },
        ]);
      });

      await t.step('31. extended: waiting at the 8:00 PM close, carried to the window that opens at 9:00 PM, open to changes until then', async () => {
        await reset('2027-02-02T12:00:00Z', 'extended');
        const one1 = await claim(L1, B, 'XB', WED);
        const two = await claim(L1, B, 'XC', WED);
        clock.set('2027-02-03T02:01:00Z');
        assertEquals(await commit(L1, WED, await plan(L1, WED, {}, { [one1]: 'price', [two]: 'price' })), OK);
        const p = await waitPlan(L1, WED, {}, { [one1]: 'price', [two]: 'price' });
        clock.set('2027-02-04T00:59:00Z');
        assertEquals((await trial(() => commit(L1, WED, p))).ok, true, '7:59 PM: still trying');
        clock.set('2027-02-04T01:01:00Z');
        assertEquals((await commit(L1, WED, p)).reason, 'window_closed');
        await q(`select public.claims_move_unrun(now())`);
        for (const id of [one1, two]) assertEquals([(await claimRow(id)).run_date, (await claimRow(id)).stage], [THU, 'queued']);
        const asB = async (s: string, params: unknown[]) => {
          await q(`delete from rate_limit_counters`);
          return (await as('authenticated', B, () => one(s, params))).r;
        };
        const reorder = () => asB(`select public.set_claim_order($1, $2::text[]) r`, [L1, ['XC', 'XB']]);
        const cancel = (s: string) => asB(`select public.cancel_claim($1, $2) r`, [L1, s]);
        assertEquals((await reorder()).ok, true);
        assertEquals((await trial(() => cancel('XB'))).cancelled, true);
        clock.set('2027-02-04T02:00:01Z');
        assertEquals([(await reorder()).reason, (await cancel('XB')).reason], ['claim_locked', 'claim_locked']);
        assertEquals((await h.runDay()).due, [L1], 'and it is due at that opening');
      });

      await t.step('35. a claim that waits cannot be cancelled that day', async () => {
        await reset(et('08:00'));
        const id = await claim(L1, B, 'XB', WED);
        clock.set(et('09:31'));
        await commit(L1, WED, await plan(L1, WED, {}, { [id]: 'price' }));
        assertEquals((await as('authenticated', B, () => one(`select public.cancel_claim($1, 'XB') r`, [L1]))).r.reason, 'claim_locked');
        assertEquals((await claimRow(id)).stage, 'waiting');
      });

      // ---- the check --------------------------------------------------------------------------------
      await t.step('32. the check: no pass for 5 minutes, then bad reads, settled by a clean pass; the second stall reopens the row', async () => {
        await reset(et('08:00'));
        const id = await claim(L1, B, 'XB', WED);
        const other = await claim(L2, B, 'XB', WED);
        await claim(L3, B, 'XB', WED);
        clock.freeze(et('09:31'));
        await commit(L1, WED, await plan(L1, WED, {}, { [id]: 'price' }));
        await commit(L2, WED, await plan(L2, WED, {}, { [other]: 'price' }));
        await q(`insert into claims_runs (league_id, run_date) values ($1, $2)`, [L3, WED]); // only a stray queued claim: never a stall
        const p1 = await waitPlan(L1, WED, {}, { [id]: 'price' });
        const p2 = await waitPlan(L2, WED, {}, { [other]: 'price' });
        const pass = async (at: string, p: Row, bad = false) => {
          clock.freeze(et(at));
          assertEquals((await commit(p === p1 ? L1 : L2, WED, { ...p, bad_pass: bad })).ok, true);
        };
        const check = async (at: string) => {
          clock.freeze(et(at));
          const posts = (await one(`select public.claims_run_check(now()) r`)).r;
          const rows = await q(`select league_id::text l, trading_day::text d, worked, detail from repair_log where kind = 'claims_wait_stale'`);
          assert(rows.length <= 1 && rows.every((r: Row) => r.l === L1 && r.d === WED), JSON.stringify(rows));
          const r = rows[0];
          return r ? [posts, r.worked, r.detail.cause, r.detail.stalls, r.detail.posts] : [posts];
        };
        await pass('09:35', p2);
        assertEquals(await check('09:35:59'), [0], 'fresh enough');
        assertEquals(await check('09:36'), [1, null, 'no_pass', 1, 1], 'claims waiting and no wait pass ever ran');
        await pass('09:37', p1, true);
        await pass('09:37', p2);
        assertEquals(await check('09:38'), [0, null, 'no_pass', 1, 1], 'a pass ran, but a bad one: not over');
        for (const m of ['09:38', '09:39', '09:40', '09:41']) await pass(m, p1, true);
        await pass('09:41', p2);
        assertEquals(await check('09:41:59'), [0, null, 'no_pass', 1, 1]);
        assertEquals(await check('09:42'), [1, null, 'reads_bad', 1, 2], 'five minutes of bad passes');
        await pass('09:43', p1);
        await pass('09:43', p2);
        assertEquals(await check('09:44'), [0, true, 'reads_bad', 1, 2], 'a clean pass ends it');
        await pass('09:47', p2);
        assertEquals(await check('09:48'), [1, null, 'no_pass', 2, 3], 'the same day again: the same row, reopened, counted once');
        assertEquals(await check('09:49'), [0, null, 'no_pass', 2, 3]);
        await pass('09:50', p1);
        await pass('09:50', p2);
        assertEquals(await check('09:51'), [0, true, 'no_pass', 2, 3]);
        assertEquals((await one(`select count(*)::int n from repair_log where kind = 'claims_run_late'`)).n, 0, 'a league with only waiting claims is not late');
        // Closed: nobody is asked for a pass, however old the last one.
        assertEquals(await check('16:00'), [0, true, 'no_pass', 2, 3]);
      });

      /** B's claim waits from 9:31 in L1 and in L2, and at 9:36 the check logs both as stalled. */
      const stalled = async () => {
        await reset(et('08:00'));
        const id = await claim(L1, B, 'XB', WED);
        const other = await claim(L2, B, 'XB', WED);
        clock.freeze(et('09:31'));
        for (const [lg, c] of [[L1, id], [L2, other]]) await commit(lg, WED, await plan(lg, WED, {}, { [c]: 'price' }));
        const check = async (at: string) => {
          clock.freeze(at);
          await q(`select public.claims_run_check($1::timestamptz)`, [at]); // not now(): inside trial() it stands still
          return (await q(`select worked from repair_log where kind = 'claims_wait_stale' and trading_day = $1 order by league_id`, [WED])).map((x: Row) => x.worked);
        };
        assertEquals(await check(et('09:36')), [null, null]);
        return { id, check };
      };

      await t.step('32. a stall still open when its day is over did not work; one still going today stays open', async () => {
        const { check } = await stalled();
        assertEquals(await check(et('15:59')), [null, null], 'claims-run is still down, and the claims still wait');
        await trial(async () => assertEquals(await check(et('16:00')), [false, false], 'closed, whether or not the move has run'));
        // The next morning, had nothing checked in between, with that day's window open.
        await q(`select public.claims_move_unrun($1::timestamptz)`, [et('16:05')]);
        assertEquals(await check('2027-02-04T15:00:00Z'), [false, false]);
        assertEquals(await check('2027-02-04T15:01:00Z'), [false, false], 'and stays settled');
      });

      await t.step('32. extended: the stall is over at its own window\'s close, not at midnight', async () => {
        await reset('2027-02-02T12:00:00Z', 'extended');
        const id = await claim(L1, B, 'XB', WED);
        clock.freeze('2027-02-03T02:01:00Z');
        await commit(L1, WED, await plan(L1, WED, {}, { [id]: 'price' }));
        const check = async (at: string) => {
          clock.freeze(at);
          await q(`select public.claims_run_check($1::timestamptz)`, [at]); // not now(): inside trial() it stands still
          return (await q(`select worked from repair_log where kind = 'claims_wait_stale'`)).map((x: Row) => x.worked);
        };
        assertEquals(await check('2027-02-03T02:06:00Z'), [null]);
        assertEquals(await check('2027-02-03T05:30:00Z'), [null], 'past midnight in New York');
        assertEquals(await check('2027-02-04T00:59:00Z'), [null]);
        assertEquals(await check('2027-02-04T01:00:00Z'), [false]);
      });

      await t.step('32. the last pass ends the last waiting claim: a bad one did not work, a clean one did', async () => {
        for (const [bad, want] of [[true, false], [false, true]]) {
          const { id, check } = await stalled();
          clock.freeze(et('09:37'));
          const p = await waitPlan(L1, WED, {}, { [id]: 'price' }, bad);
          p.outcomes = [{ claim_id: id, status: 'failed', reason: 'symbol_owned' }];
          assertEquals(await commit(L1, WED, p), { ...OK, failed: 1 });
          assertEquals(await check(et('09:38')), [want, null], `bad: ${bad}; the other league is still stalled`);
        }
      });

      await t.step('32. the only waiting claim goes with its account: settled, and the other league stays open', async () => {
        const first = await stalled();
        await q(`delete from claims where id = $1`, [first.id]); // what scrub_deleted_manager does to it
        assertEquals(await first.check(et('09:37')), [false, null]);
        // A queued claim is not a waiting one, and does not hold the stall open.
        const again = await stalled();
        await q(`delete from claims where id = $1`, [again.id]);
        await claim(L1, C, 'XC', WED);
        assertEquals(await again.check(et('09:37')), [false, null]);
      });

      await t.step('32. a malformed checked_at raises nothing and holds nothing up', async () => {
        for (const v of [`"2027-13-45T99:99:99Z"`, `"soon"`, `17`, `null`, `{"a": 1}`, `""`, '(gone)']) {
          const { id, check } = await stalled();
          await claim(L3, C, 'XC', WED);
          if (v === '(gone)') await q(`update repair_log set detail = detail - 'checked_at' where league_id = $1`, [L1]);
          else await q(`update repair_log set detail = jsonb_set(detail, '{checked_at}', '${v}'::jsonb) where league_id = $1`, [L1]);
          await q(`delete from claims where id = $1`, [id]);
          const [mine, other] = await check(et('09:50'));
          assertEquals([mine !== null, other], [true, null], v);
          assertEquals((await one(`select count(*)::int n from repair_log where kind = 'claims_run_late' and league_id = $1`, [L3])).n, 1, `${v}: the late arm ran`);
          assertEquals(await check(et('16:00')), [mine, false], v);
        }
      });

      // ---- the block on live trades -----------------------------------------------------------------
      await t.step('33. claims_trade_hold: who is blocked, by what', async () => {
        await reset(et('08:00'));
        const price = await claim(L1, B, 'XB', WED);
        const fallback = await claim(L1, A, 'XC', WED, 'AAA');
        const saleToo = await claim(L1, C, 'XD', WED, 'CCC');
        assertEquals(await h.tradeHold(L1, C, 'XB', null), { hold: false, waiting: null }, 'before the open: as claims_hold_active');
        clock.set(et('09:31'));
        assertEquals(await h.tradeHold(L1, C, 'XB', null), { hold: true, waiting: null }, 'the open pass has not run: the league hold');
        await commit(L1, WED, await plan(L1, WED, {}, { [price]: 'price', [fallback]: 'own_claim', [saleToo]: 'claim_ahead' }));
        for (const [lg, user, buy, sell, want, note] of [
          [L1, C, 'XB', null, 'buy', 'a buy ahead of a claim waiting for a price'],
          [L1, B, 'XB', null, 'buy', 'the claimant too'],
          [L1, C, ' xb ', null, 'buy', 'however it is written'],
          [L1, C, 'XC', null, null, 'a claim that waits behind the manager\'s own blocks no buy'],
          [L1, B, 'XD', null, null, 'nor one behind another claim'],
          [L1, A, null, 'AAA', 'sale', 'the claimant\'s sale, whatever the claim waits for'],
          [L1, C, null, 'ccc', 'sale', 'the same'],
          [L1, B, null, 'AAA', null, 'another manager\'s sale of it'],
          [L1, B, 'XB', 'CCC', 'buy', 'a swap by someone whose claim does not sell that stock'],
          [L1, C, 'XE', 'CCC', 'sale', 'the sale leg alone'],
          [L1, B, null, 'XB', null, 'selling the stock claimed'],
          [L1, A, 'AAA', null, null, 'buying the stock to be sold'],
          [L1, C, null, null, null, 'neither'],
          [L2, C, 'XB', null, null, 'another league'],
        ] as const) {
          assertEquals(await h.tradeHold(lg, user, buy, sell), { hold: false, waiting: want }, note);
        }
        clock.set(et('16:01'));
        assertEquals(await h.tradeHold(L1, C, 'XB', null), { hold: false, waiting: null }, 'closed: it blocks nothing');
      });

      await t.step('33. blind: a manager whose waiting claim sells K learns nothing by trying to swap K for a stock', async () => {
        await reset(et('08:00'));
        const theirs = await claim(L1, B, 'XB', WED);
        const mine = await claim(L1, C, 'XD', WED, 'CCC');
        clock.set(et('09:31'));
        await commit(L1, WED, await plan(L1, WED, {}, { [theirs]: 'price', [mine]: 'price' }));
        const claimed = await h.tradeHold(L1, C, 'XB', 'CCC');
        assertEquals(claimed, { hold: false, waiting: 'sale' }, 'both are true: the sale');
        assertEquals(await h.tradeHold(L1, C, 'XE', 'CCC'), claimed, 'a stock nobody claimed: the same answer');
        assertEquals(await h.tradeHold(L1, C, 'XD', 'CCC'), claimed, 'their own claimed stock: the same');
      });

      // ---- grants, the day, the cron ----------------------------------------------------------------
      await t.step('34. grants by proacl, security and search_path', async () => {
        const SR = '{postgres=X/postgres,service_role=X/postgres}', OWNER = '{postgres=X/postgres}';
        const rows = await q(`select proname, proacl::text acl, prosecdef, provolatile v, proconfig::text cfg from pg_proc
                               where pronamespace = 'public'::regnamespace and proname = any($1) order by proname collate "C"`,
          [['commit_claims_run', 'claims_run_day', 'claims_run_state', 'claims_trade_hold', 'claims_hold_active', 'claims_run_check',
            '_claims_wait_stale_leagues', '_claims_move_league', 'claims_before_update']]);
        assertEquals(rows.map((r: Row) => [r.proname, r.acl, r.prosecdef, r.v]), [
          ['_claims_move_league', OWNER, true, 'v'], ['_claims_wait_stale_leagues', OWNER, false, 's'], ['claims_before_update', OWNER, true, 'v'],
          ['claims_hold_active', SR, true, 's'], ['claims_run_check', OWNER, true, 'v'], ['claims_run_day', SR, true, 'v'],
          ['claims_run_state', SR, true, 'v'], ['claims_trade_hold', SR, true, 's'], ['commit_claims_run', SR, true, 'v'],
        ]);
        for (const r of rows) assertEquals(r.cfg, '{"search_path=public, pg_temp"}', r.proname);
        for (const role of ['anon', 'authenticated'] as const) {
          assertEquals((await h.refusal(() => as(role, A, () => q(`select public.claims_trade_hold($1, $2, 'XB', null)`, [L1, A])))).code, '42501');
          assertEquals((await h.refusal(() => as(role, A, () => q(`select * from claims_runs`)))).code, '42501');
        }
      });

      await t.step('34. the migration itself refuses to finish with a wrong grant', async () => {
        const src = await readMigration(FILE);
        const guard = src.slice(src.lastIndexOf('do $$'));
        await trial(() => db.exec(guard) as Promise<unknown>);
        for (const [sql, part] of [
          [`grant execute on function claims_trade_hold(uuid, text, text, text) to authenticated`, 'claims_trade_hold'],
          [`grant execute on function _claims_wait_stale_leagues(timestamptz) to public`, '_claims_wait_stale_leagues'],
          [`revoke execute on function claims_hold_active(uuid) from service_role`, 'claims_hold_active'],
          [`grant select on claims to authenticated`, 'SELECT is wrong (wait_reason)'],
          [`revoke select (symbol) on claims from authenticated`, 'SELECT is wrong (symbol)'],
          [`grant select (wait_reason) on claims to authenticated`, 'SELECT is wrong (wait_reason)'],
          [`grant update (stage) on claims to authenticated`, 'a grant to anon, authenticated or service_role'],
          [`grant select (symbol) on claims to anon`, 'a grant to anon, authenticated or service_role'],
          [`revoke select on claims from service_role`, 'a grant to anon, authenticated or service_role'],
        ]) {
          await trial(async () => {
            await db.exec(sql);
            const m = (await h.refusal(() => db.exec(guard))).message;
            assert(m.includes(part), `${sql}: ${m}`);
          });
        }
      });

      await t.step('36. claims_run_day: the schedule and the regular session of the trading day, whatever window is open', async () => {
        await reset(et('10:00'));
        const times = (r: Row) => [r.open, r.schedule, r.session_date, r.regular_open_at && new Date(r.regular_open_at).toISOString(), r.regular_close_at && new Date(r.regular_close_at).toISOString()];
        assertEquals(times(await h.runDay()), [true, 'regular', WED, et('09:30'), et('16:00')]);
        await q(`update market_calendar set close_et = '13:00' where session_date = $1`, [WED]);
        assertEquals(times(await h.runDay())[4], et('13:00'), 'a half day');
        clock.set(et('16:30'));
        assertEquals(times(await h.runDay()), [false, 'regular', null, null, null], 'closed');
        await reset('2027-02-03T03:00:00Z', 'extended'); // Tuesday 10 PM ET: Wednesday's window
        assertEquals(times(await h.runDay()), [true, 'extended', WED, et('09:30'), et('16:00')]);
        await q(`delete from market_calendar where session_date = $1`, [WED]);
        const none = await h.runDay();
        assertEquals([none.regular_open_at, none.regular_close_at, none.waiting], [null, null, []], 'no calendar row');
      });

      await t.step('the cron posts while a league is due or waiting, and not otherwise', async () => {
        await reset(et('08:00'));
        const [job] = await q(`select schedule, command from cron.job where jobname = 'claims_run'`);
        assertEquals(job.schedule, '* * * * *');
        // The job it replaces, with one more reason to post.
        const guard = `jsonb_array_length(d -> 'due') > 0`;
        const was = (await readMigration('20261211000001_schedule_claims_run.sql')).split('$$')[1];
        assertEquals(was.split(guard).length, 2);
        assertEquals(job.command.replace(/\s+/g, ' '), was.replace(guard, `(${guard} or jsonb_array_length(d -> 'waiting') > 0)`).replace(/\s+/g, ' '));
        await db.exec(`create table public.posted (n int, timeout int);
                       create or replace function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds int default 5000)
                       returns bigint language plpgsql as $f$ begin insert into public.posted values (1, timeout_milliseconds); return 1; end $f$;`);
        const posts = async () => {
          await db.exec(`delete from posted; ${job.command}`);
          return (await q(`select timeout from posted`)).map((r: Row) => r.timeout);
        };
        clock.set(et('09:31'));
        assertEquals(await posts(), [], 'nothing to do');
        const id = await claim(L1, B, 'XB', WED);
        assertEquals(await posts(), [180000], 'due');
        await commit(L1, WED, await plan(L1, WED, {}, { [id]: 'price' }));
        assertEquals(await posts(), [180000], 'waiting');
        await commit(L1, WED, await waitPlan(L1, WED, { XB: 40 }));
        assertEquals(await posts(), [], 'done');
        await claim(L1, B, 'XC', WED);
        clock.set(et('16:01'));
        assertEquals(await posts(), [], 'closed');
        await db.exec(`drop table posted`);
      });

      // ---- the scored week --------------------------------------------------------------------------
      await t.step('37. a claim that sells seconds after the week opens: the sale has its starting row and its gain, the buy is mid-week', async () => {
        const [OPEN, CLOSE] = ['2027-02-08T02:00:00.000Z', '2027-02-13T01:00:00.000Z']; // Sun 9 PM ET to Fri 8 PM ET
        await reset('2027-02-07T18:00:00Z', 'extended');
        await claim(L1, A, 'XA', '2027-02-08', 'AAA');
        clock.set('2027-02-08T02:00:05Z');
        assertEquals(await commit(L1, '2027-02-08', await plan(L1, '2027-02-08', { XA: 50, AAA: 110 })), { ...OK, won: 1 });
        const drafts = await q(`select user_id, symbol, quantity::float8 from drafts where league_id = $1`, [L1]);
        const trades = await q(`select user_id::text, symbol, action, quantity::float8, price::float8, to_json(created_at) #>> '{}' created_at from trades where league_id = $1`, [L1]);
        const qty = trades.find((x: Row) => x.symbol === 'XA').quantity;
        const atOpen = new Map([[A, snapshotHoldings(A, drafts, trades.filter((x: Row) => instantBefore(x.created_at, Date.parse(OPEN))))]]);
        assertEquals(atOpen.get(A), [{ symbol: 'AAA', quantity: 1 }], 'held at the open');
        const start = buildPricedRows(L1, 2, atOpen, new Map([['AAA', 100]]));
        assertEquals([start.rows.map((r) => r.symbol), start.missingSymbols, classifyPositionCoverage(atOpen, start.rows)], [['AAA'], [], 'complete']);
        const atClose = new Map([[A, snapshotHoldings(A, drafts, trades.filter((x: Row) => instantAtOrBefore(x.created_at, Date.parse(CLOSE))))]]);
        assertEquals(atClose.get(A), [{ symbol: 'XA', quantity: qty }]);
        const existing = start.rows.map((r) => ({ ...r, id: 'r1', week_end_price: null as number | null }));
        assertEquals(classifyCloseCoverage(atClose, existing), 'incomplete');
        const work = buildCloseWork(L1, 2, atClose, existing, new Map([['AAA', 120], ['XA', 60]]), trades, OPEN);
        assertEquals([work.missingSymbols, work.unbasedPositions, work.updates], [[], [], [{ id: 'r1', week_end_price: 120 }]]);
        assertEquals(work.inserts.map((r) => [r.symbol, r.week_start_price, r.entered_mid_week]), [['XA', 50, true]]);
        const score = calculateUserScore(A, [
          { symbol: 'AAA', quantity: 1, weekStartPrice: 100, weekEndPrice: 120, enteredMidWeek: false },
          ...work.inserts.map((r) => ({ symbol: r.symbol, quantity: r.quantity, weekStartPrice: r.week_start_price, weekEndPrice: r.week_end_price, enteredMidWeek: true })),
        ], trades.map((x: Row) => ({ symbol: x.symbol, action: x.action, quantity: x.quantity, price: x.price, createdAt: new Date(x.created_at) })));
        assertEquals(Math.round(score.dollarGain * 100) / 100, Math.round((10 + qty * 10) * 100) / 100, 'AAA 100 to 110 at the sale, XA 50 to 60');
      });
    } finally {
      clock.restore();
    }
  },
});

/** The one read of `claims` in the app, from its source: the columns, filters and order it asks for. */
async function readClaimsApi() {
  const src = await Deno.readTextFile(new URL('../../apps/mobile/lib/claims/claimsApi.ts', import.meta.url));
  const calls = [...src.matchAll(/from\('claims'\)([^\n]*)/g)].map((m) => m[1]);
  assertEquals(calls.length, 1);
  return {
    select: /\.select\('([^']*)'\)/.exec(calls[0])?.[1],
    eq: [...calls[0].matchAll(/\.eq\('([^']*)'/g)].map((m) => m[1]),
    order: /\.order\('([^']*)'/.exec(calls[0])?.[1],
  };
}

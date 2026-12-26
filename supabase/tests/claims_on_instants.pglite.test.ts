/**
 * The trading-hours switch, pull request 2: claims on instants (20261219000000; build spec
 * docs/plans/2026-12-02-market-hours-switch-build-spec.md section 3), on the WHOLE migration chain
 * (full_chain.ts), so Supabase's default grants and every live privilege are as db push leaves them.
 *
 * What it proves:
 *   - THE DIFF IS ONLY THE DATE AND THE LOCK: each new body is today's body (read from
 *     20261211000000 / 20261212300000) with exactly the documented edits and nothing else.
 *   - SAME ANSWERS UNDER `regular`: today's five bodies, kept as legacy_ref.*, against the new ones,
 *     at every instant of a 13.5-month fixture calendar (PR 1's instants: every open and close +-1 s,
 *     the extended edges +-1 s, midnight, noon and 20:30 of every day; plus the hold's open + 10 min
 *     +-1 s). At each instant ONE statement runs both versions in rolled-back subtransactions (so both
 *     see the same now()): place_claim, claims_run_day, claims_hold_active over four leagues, and
 *     set_claim_order and cancel_claim on claims dated yesterday, today, tomorrow and the placed
 *     claim's own date. Every reply equal everywhere.
 *   - THE `extended` TRUTH TABLE (spec section 3): a Saturday claim gets Monday, is due when Monday's
 *     window opens Sunday 21:00, and the 10-minute hold starts there; a Monday-evening-hour claim gets
 *     Tuesday and locks at Monday 21:00 (not Monday 9:30, not Tuesday 9:30); the evening before a
 *     holiday gets the next trading day; a pending claim survives the switch in BOTH directions (it
 *     runs at the other schedule's next opening with run_date = the run's date, so not missed_run);
 *     a run date with no window keeps the old midnight fallback.
 *   - GRANTS by proacl: the five functions' ACL, SECURITY DEFINER, volatility and search_path pin are
 *     byte-identical before and after the migration (CREATE OR REPLACE keeps them).
 *   - docs/security/2026-12-19-claims-on-instants-checks.sql reads as documented and its effect block
 *     says PASS, rolling back.
 *
 * Run: deno test --allow-read --allow-env supabase/tests/claims_on_instants.pglite.test.ts
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { PGlite } from 'npm:@electric-sql/pglite@0.2';
import { applyFrom, loadChain, readMigration } from './full_chain.ts';
import { installVirtualClock, type VirtualClock } from './virtual_clock.ts';

const VERSION = '20261219000000';
const CHECKS_URL = new URL('../../docs/security/2026-12-19-claims-on-instants-checks.sql', import.meta.url);
const NY = 'America/New_York';
const FNS = ['place_claim', 'cancel_claim', 'set_claim_order', 'claims_run_day', 'claims_hold_active'] as const;
type Fn = (typeof FNS)[number];
const SOURCE: Record<Fn, string> = {
  place_claim: '20261212300000_claims_order.sql',
  cancel_claim: '20261212300000_claims_order.sql',
  set_claim_order: '20261212300000_claims_order.sql',
  claims_run_day: '20261211000000_claims.sql',
  claims_hold_active: '20261211000000_claims.sql',
};

/** The one `create or replace function public.<name>(` ... `$$;` text in a migration. */
function fnText(src: string, name: string): string {
  const head = `create or replace function public.${name}(`;
  const a = src.indexOf(head);
  assert(a >= 0 && src.indexOf(head, a + 1) < 0, `${name}: exactly one definition`);
  return src.slice(a, src.indexOf('\n$$;', src.indexOf('as $$\n', a)) + '\n$$;'.length);
}
function replaceOnce(text: string, from: string, to: string, label: string): string {
  const i = text.indexOf(from);
  assert(i >= 0 && text.indexOf(from, i + 1) < 0, `${label}: exactly one occurrence`);
  return text.slice(0, i) + to + text.slice(i + from.length);
}

// THE DOCUMENTED EDITS, the whole of them. Applied to today's bodies they must give the new bodies.
const LOCK_FROM = `    select (m.session_date + m.open_et) at time zone 'America/New_York' into v_open
      from public.market_calendar m where m.session_date = v_run;
    v_open := coalesce(v_open, v_run::timestamp at time zone 'America/New_York');`;
const LOCK_TO = `    -- 20261219000000: the claim locks when its trading day's window opens, under the schedule in
    -- force (trading_window_bounds, the one copy of the window arithmetic). Null (the day has no
    -- window: no calendar row, outside coverage, no schedule in force) keeps the old fallback, the
    -- run date's Eastern midnight.
    select b.opens_at into v_open from public.trading_window_bounds(v_run) b;
    v_open := coalesce(v_open, v_run::timestamp at time zone 'America/New_York');`;
const RUN_READ_FROM = `  select s.status, s.session_open_at into v_mkt from public.market_session_status(now()) s;
  if v_mkt.status is distinct from 'open' or v_mkt.session_open_at is null then`;
const RUN_READ_TO = `  -- 20261219000000: the day is the open window's TRADING DAY (trading_day), not the Eastern date of
  -- the instant it opened. Under \`regular\` they are the same date.
  select s.status, s.session_open_at, s.trading_day into v_mkt from public.trading_window_status(now()) s;
  if v_mkt.status is distinct from 'open' or v_mkt.session_open_at is null or v_mkt.trading_day is null then`;
const RUN_DATE_FROM = `  v_date := (v_mkt.session_open_at at time zone 'America/New_York')::date;`;
const RUN_DATE_TO = `  v_date := v_mkt.trading_day;`;
const EDITS: Record<Fn, [string, string][]> = {
  place_claim: [
    [`  -- Only while the market is closed, and only toward a session the calendar vouches for.
  select s.status, s.next_open_at into v_mkt from public.market_session_status(now()) s;`,
     `  -- Only while the market is closed, and only toward a session the calendar vouches for.
  -- 20261219000000: run_date is the TRADING DAY of the window that opens next (next_trading_day),
  -- not the Eastern date of the instant it opens. Under \`regular\` they are the same date.
  select s.status, s.next_open_at, s.next_trading_day into v_mkt from public.trading_window_status(now()) s;`],
    [`  if v_mkt.status is distinct from 'closed' or v_mkt.next_open_at is null then`,
     `  if v_mkt.status is distinct from 'closed' or v_mkt.next_open_at is null or v_mkt.next_trading_day is null then`],
    [`  v_run_date := (v_mkt.next_open_at at time zone 'America/New_York')::date;`, `  v_run_date := v_mkt.next_trading_day;`],
  ],
  cancel_claim: [[LOCK_FROM, LOCK_TO]],
  set_claim_order: [[LOCK_FROM, LOCK_TO]],
  claims_run_day: [[RUN_READ_FROM, RUN_READ_TO], [RUN_DATE_FROM, RUN_DATE_TO]],
  claims_hold_active: [[RUN_READ_FROM, RUN_READ_TO], [RUN_DATE_FROM, RUN_DATE_TO]],
};

// ---- the fixture calendar: PR 1's, NYSE-shaped, 2026-10-26 (Mon) .. 2027-12-10 (Fri) -----------
const COVER_FROM = '2026-10-26';
const COVER_THROUGH = '2027-12-10';
const HOLIDAYS = [
  '2026-11-26', '2026-12-25', '2027-01-01', '2027-01-18', '2027-02-15', '2027-03-26', '2027-05-31',
  '2027-06-18', '2027-07-05', '2027-09-06', '2027-11-25',
];
const HALF_DAYS = ['2026-11-27', '2026-12-24', '2027-11-26'];

// deno-lint-ignore no-explicit-any
type Row = any;

const L = '00000000-0000-4000-8000-0000000052a1'; // the drafted league B places in
const LM = '00000000-0000-4000-8000-0000000052a2'; // probe: a claim dated yesterday
const L0 = '00000000-0000-4000-8000-0000000052a3'; // probe: dated today
const LP = '00000000-0000-4000-8000-0000000052a4'; // probe: dated tomorrow
const LR = '00000000-0000-4000-8000-0000000052a5'; // probe: dated yesterday, with today's claims_runs row
const A = '00000000-0000-4000-8000-0000000052b1'; // commissioner
const B = '00000000-0000-4000-8000-0000000052b2'; // places in L
const C = '00000000-0000-4000-8000-0000000052b3'; // holds the probe claims

Deno.test({
  name: 'claims on instants (the trading-hours switch, PR 2) on the full chain',
  sanitizeResources: false,
  sanitizeOps: false,
  async fn(t) {
    const clock = installVirtualClock('2027-02-03T17:00:00Z'); // Wed 2027-02-03 12:00 ET
    try {
      await suite(t, clock);
    } finally {
      clock.restore();
    }
  },
});

async function suite(t: Deno.TestContext, clock: VirtualClock) {
  const db = new PGlite();
  const q = async (s: string, p: unknown[] = []) => (await db.query<Row>(s, p)).rows;
  const one = async (s: string, p: unknown[] = []) => (await q(s, p))[0];
  async function as<T>(role: 'anon' | 'authenticated' | 'service_role', sub: string | null, fn: () => Promise<T>): Promise<T> {
    await db.exec(`set role ${role}`);
    await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [sub ?? '']);
    try {
      return await fn();
    } finally {
      await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`).catch(() => {});
    }
  }
  const fnAcl = async () =>
    Object.fromEntries((await q(`select proname, prosecdef, provolatile, proconfig::text cfg, proacl::text acl, pg_get_function_identity_arguments(p.oid) args
                                   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                                  where n.nspname = 'public'
                                    and proname = any($1::text[])
                                  order by proname`, [[...FNS, 'trading_window_status', 'trading_window_bounds', 'market_session_status']]))
      .map((r: Row) => [r.proname, [r.args, r.prosecdef, r.provolatile, r.cfg, r.acl]]));

  // ---- the chain, with the five functions' privileges captured BEFORE this migration -----------
  await loadChain(db, { untilBefore: VERSION });
  const before = await fnAcl();
  const applied = await applyFrom(db, VERSION);
  assert(applied[0].startsWith(`${VERSION}_`), applied.join(', '));
  const after = await fnAcl();
  const migration = await readMigration(applied[0]);

  // ---- today's bodies, as legacy_ref.* (the reference every `regular` answer is compared against) --
  await db.exec(`create schema legacy_ref;`);
  const legacy: Record<string, string> = {};
  for (const f of FNS) {
    legacy[f] = fnText(await readMigration(SOURCE[f]), f);
    await db.exec(replaceOnce(legacy[f], `create or replace function public.${f}(`, `create function legacy_ref.${f}(`, f));
  }

  // ---- the fixture -------------------------------------------------------------------------------
  async function fixture(through = COVER_THROUGH) {
    await db.exec(`delete from market_calendar; delete from market_calendar_coverage;`);
    await q(`insert into market_calendar_coverage (covered_from, covered_through) values ($1, $2)`, [COVER_FROM, through]);
    await q(`insert into market_calendar (session_date, open_et, close_et)
             select d::date, '09:30', case when d::date = any($4::date[]) then '13:00'::time else '16:00'::time end
               from generate_series($1::date, $2::date, interval '1 day') d
              where extract(isodow from d) between 1 and 5 and not (d::date = any($3::date[]))`,
      [COVER_FROM, through, HOLIDAYS, HALF_DAYS]);
  }
  await fixture();
  async function setSchedule(name: 'regular' | 'extended') {
    if (name === 'extended') await q(`update trading_schedules set price_ready = true where name = 'extended'`);
    await q(`update trading_schedule_in_force set schedule = $1`, [name]);
    if (name === 'regular') await q(`update trading_schedules set price_ready = false where name = 'extended'`);
  }
  const et = async (wall: string): Promise<Date> => (await one(`select ($1::timestamp at time zone '${NY}') t`, [wall])).t;
  // 20270103000000 added these keys to claims_run_day (claims_wait.pglite.test.ts reads them); every key
  // it had before must still answer as it did, which is what this suite compares.
  const ADDED = `array['waiting', 'schedule', 'regular_open_at', 'regular_close_at']`;
  // Frozen: several statements run at each instant, and "one second before" must stay before.
  const at = async (wall: string) => clock.freeze((await et(wall)).toISOString());

  // The leagues: L drafted (A and B), and four probe leagues where C holds one claim each.
  for (const u of [A, B, C]) await q(`insert into auth.users (id, email) values ($1, $2)`, [u, `${u.slice(-2)}@example.test`]);
  for (const s of ['AAA', 'BBB', 'XE', 'S1']) {
    await q(`insert into public.symbols (symbol, name, is_draftable, last_price, last_price_at, gics_industry, market_cap)
             values ($1, $2, true, 100, now(), 'ZZ Technology', 1e9)`, [s, `${s} Inc.`]);
  }
  for (const [lg, code] of [[L, 'INSTANT1'], [LM, 'INSTANT2'], [L0, 'INSTANT3'], [LP, 'INSTANT4'], [LR, 'INSTANT5']]) {
    await q(`insert into leagues (id, name, commissioner_id, invite_code, num_participants, league_type, num_weeks, playoff_teams, stake_mode, budget_amount, num_rounds)
             values ($1, 'League', $2, $3, 8, 'matchup', 2, 2, 'budget_cap', 10000, 3)`, [lg, A, code]);
    await q(`insert into league_members (league_id, user_id, role) values ($1, $2, 'commissioner'), ($1, $3, 'member')`, [lg, A, lg === L ? B : C]);
  }
  await q(`insert into league_draft_order_meta (league_id, state, source) values ($1, 'open', 'manual_seed')`, [L]);
  await q(`insert into league_draft_order (league_id, position, user_id) values ($1, 1, $2), ($1, 2, $3)`, [L, A, B]);
  await q(`update league_draft_order_meta set state = 'locked', finalized_at = now(), locked_at = now() where league_id = $1`, [L]);
  await q(`insert into drafts (league_id, user_id, symbol, entry_price, quantity, round, pick_number) values ($1, $2, 'AAA', 100, 1, 1, 1), ($1, $3, 'BBB', 100, 1, 1, 2)`, [L, A, B]);
  await q(`update leagues set draft_status = 'in_progress' where id = $1`, [L]);
  // The season runs past the whole fixture, so place_claim's season-end refusal never masks a date.
  const matchups = [1, 2].map((w) => ({ week_number: w, team1_user_id: w === 1 ? A : B, team2_user_id: w === 1 ? B : A,
    week_start: `2028-0${w}-03T14:30:00Z`, week_end: `2028-0${w}-07T21:00:00Z` }));
  const fin = await as('service_role', null, () => one(`select public.finalize_league_draft($1, $2, $3, $4, $5) r`,
    [L, [A, B], '2026-10-01T00:00:00Z', '2028-06-01T00:00:00Z', JSON.stringify(matchups)]));
  assertEquals(fin.r.status, 'finalized', JSON.stringify(fin.r));
  assertEquals((await one(`select public._claims_season_end($1) e`, [L])).e, null, 'no season-end cut inside the fixture');

  await t.step('the diff is only the date and the lock: each new body is today\'s with exactly the documented edits', () => {
    for (const f of FNS) {
      let expected = legacy[f];
      for (const [from, to] of EDITS[f]) expected = replaceOnce(expected, from, to, f);
      assertEquals(fnText(migration, f), expected, f);
      assert(!fnText(migration, f).includes('open_et'), `${f}: no open_et left`);
      assert(!fnText(migration, f).includes('market_session_status'), `${f}: reads trading_window_status / _bounds, not the wrapper`);
    }
    // Nothing in the migration but the five functions (no grant statement, no other object).
    const stripped = migration.replace(/^--.*$/gm, '');
    assertEquals((stripped.match(/create or replace function/g) ?? []).length, 5);
    for (const w of ['grant ', 'revoke ', 'alter ', 'drop ', 'create table', 'create function', 'insert ', 'update public.', 'delete ']) {
      const outside = FNS.reduce((s, f) => s.replace(fnText(migration, f), ''), stripped);
      assert(!outside.toLowerCase().includes(w), `nothing outside the five functions: found '${w}'`);
    }
  });

  await t.step('grants: every ACL, definer flag, volatility and search_path pin is byte-identical (proacl)', async () => {
    assertEquals(after, before);
    const pin = '{"search_path=public, pg_temp"}';
    const authOnly = '{postgres=X/postgres,authenticated=X/postgres}';
    const svcOnly = '{postgres=X/postgres,service_role=X/postgres}';
    assertEquals(Object.fromEntries(FNS.map((f) => [f, after[f]])), {
      place_claim: ['p_league_id uuid, p_symbol text, p_sell_symbol text', true, 'v', pin, authOnly],
      cancel_claim: ['p_league_id uuid, p_symbol text', true, 'v', pin, authOnly],
      set_claim_order: ['p_league_id uuid, p_symbols text[]', true, 'v', pin, authOnly],
      claims_run_day: ['', true, 'v', pin, svcOnly],
      claims_hold_active: ['p_league_id uuid', true, 's', pin, svcOnly],
    });
    assertEquals((await one(`select count(*)::int n from pg_proc where pronamespace = 'public'::regnamespace and proname = any($1::text[])`, [[...FNS]])).n, 5, 'one overload each');
    console.log('proacl before == after:\n' + FNS.map((f) => `  ${f}(${before[f][0]}): secdef=${before[f][1]} vol=${before[f][2]} cfg=${before[f][3]} acl=${before[f][4]}`).join('\n'));
    // The callers' view: anon executes none; authenticated only the writes; service_role only the run's reads.
    for (const f of FNS) {
      const sig = `public.${f}(${(await one(`select pg_get_function_identity_arguments('public.${f}'::regproc) a`)).a.replace(/p_\w+ /g, '')})`;
      const r = await one(`select has_function_privilege('anon', $1, 'execute') anon, has_function_privilege('authenticated', $1, 'execute') auth,
                                  has_function_privilege('service_role', $1, 'execute') svc`, [sig]);
      const write = ['place_claim', 'cancel_claim', 'set_claim_order'].includes(f);
      assertEquals(r, { anon: false, auth: write, svc: !write }, sig);
    }
  });

  // ---- SAME ANSWERS UNDER `regular` ---------------------------------------------------------------
  // probe.one(schema): at now(), seeds C's four probe claims (yesterday / today / tomorrow / yesterday
  // with today's claims_runs row), then calls schema's five functions: B places XE in L; the run's day
  // and the hold over all five leagues; C reorders and cancels each probe claim; B cancels the claim
  // just placed (its lock is the placed run_date's). probe.both() runs it for legacy_ref and public in
  // two subtransactions it rolls back (PL/pgSQL keeps the variables), in ONE statement, so both read
  // the same now() and leave nothing behind.
  await db.exec(`
    create schema probe;
    create function probe.one(s text) returns jsonb language plpgsql as $p$
    declare
      d date := (now() at time zone '${NY}')::date;
      r jsonb := '{}'::jsonb;
      v jsonb;
      b boolean;
      lg uuid;
    begin
      insert into public.claims (league_id, user_id, symbol, funded_by, run_date) values
        ('${LM}', '${C}', 'S1', 'cash', d - 1), ('${L0}', '${C}', 'S1', 'cash', d),
        ('${LP}', '${C}', 'S1', 'cash', d + 1), ('${LR}', '${C}', 'S1', 'cash', d - 1);
      insert into public.claims_runs (league_id, run_date) values ('${LR}', d);
      perform set_config('request.jwt.claim.sub', '${B}', true);
      execute format('select %I.place_claim($1, ''XE'', null)', s) using '${L}'::uuid into v;
      r := r || jsonb_build_object('place', v #- '{claim,id}');
      execute format('select %I.claims_run_day()', s) into v;
      r := r || jsonb_build_object('run_day', v - ${ADDED});
      foreach lg in array array['${L}', '${LM}', '${L0}', '${LP}', '${LR}']::uuid[] loop
        execute format('select %I.claims_hold_active($1)', s) using lg into b;
        r := r || jsonb_build_object('hold_' || lg, b);
      end loop;
      perform set_config('request.jwt.claim.sub', '${C}', true);
      foreach lg in array array['${LM}', '${L0}', '${LP}', '${LR}']::uuid[] loop
        execute format('select %I.set_claim_order($1, array[''S1''])', s) using lg into v;
        r := r || jsonb_build_object('order_' || lg, v);
        execute format('select %I.cancel_claim($1, ''S1'')', s) using lg into v;
        r := r || jsonb_build_object('cancel_' || lg, v);
      end loop;
      perform set_config('request.jwt.claim.sub', '${B}', true);
      execute format('select %I.set_claim_order($1, array[''XE''])', s) using '${L}'::uuid into v;
      r := r || jsonb_build_object('order_placed', v);
      execute format('select %I.cancel_claim($1, ''XE'')', s) using '${L}'::uuid into v;
      r := r || jsonb_build_object('cancel_placed', v);
      return r;
    end;
    $p$;
    create function probe.both() returns jsonb language plpgsql as $p$
    declare o jsonb; n jsonb;
    begin
      begin
        o := probe.one('legacy_ref');
        raise exception 'undo' using errcode = 'PRB01';
      exception when sqlstate 'PRB01' then null;
      end;
      begin
        n := probe.one('public');
        raise exception 'undo' using errcode = 'PRB01';
      exception when sqlstate 'PRB01' then null;
      end;
      return jsonb_build_object('old', o, 'new', n);
    end;
    $p$;`);

  // PR 1's instants (every open and close of both schedules +-1 s; midnight, noon and 20:30 of every
  // day from 3 days before coverage to 3 after), plus the hold's edge (regular open + 10 min +-1 s).
  const instants: Date[] = (await q(`
    select distinct ts from (
      select ((d::date + t) at time zone '${NY}') ts
        from generate_series('${COVER_FROM}'::date - 3, '${COVER_THROUGH}'::date + 3, interval '1 day') d,
             unnest(array['00:00', '12:00', '20:30']::time[]) t
      union all
      select ((mc.session_date + x.t) at time zone '${NY}') + o * interval '1 second'
        from market_calendar mc, lateral (values (mc.open_et), (mc.close_et), (time '17:00'), (time '20:00'), (mc.open_et + interval '10 minutes')) x(t),
             unnest(array[-1, 0, 1]) o
      union all
      select (((mc.session_date - 1) + time '21:00') at time zone '${NY}') + o * interval '1 second'
        from market_calendar mc, unnest(array[-1, 0, 1]) o
    ) s order by ts`)).map((r: Row) => r.ts);

  await t.step('same answers under regular: all five functions, every reply, at every instant', async () => {
    assertEquals((await one(`select schedule from trading_schedule_in_force`)).schedule, 'regular');
    const tally = { instants: 0, placed: 0, placeRefused: 0, runOpen: 0, holdTrue: 0, locked: 0, unlocked: 0 };
    const reasons = new Set<string>();
    for (const ts of instants) {
      clock.set(ts.toISOString());
      const r = (await one(`select probe.both() r`)).r;
      assertEquals(r.new, r.old, `${ts.toISOString()}`);
      tally.instants++;
      if (r.new.place.ok) tally.placed++;
      else {
        tally.placeRefused++;
        reasons.add(r.new.place.reason);
      }
      if (r.new.run_day.open) tally.runOpen++;
      for (const [k, v] of Object.entries(r.new)) {
        if (k.startsWith('hold_') && v === true) tally.holdTrue++;
        if (k.startsWith('cancel_') && (v as Row).reason === 'claim_locked') tally.locked++;
        if (k.startsWith('cancel_') && (v as Row).ok === true && (v as Row).cancelled === true) tally.unlocked++;
      }
    }
    // Not vacuous: every branch of every function was reached.
    assert(tally.instants > 5000, JSON.stringify(tally));
    assert(tally.placed > 1000 && tally.runOpen > 1000 && tally.holdTrue > 100 && tally.locked > 1000 && tally.unlocked > 1000, JSON.stringify(tally));
    assertEquals([...reasons].sort(), ['calendar_unavailable', 'claim_market_open']);
    console.log(`regular comparison (claims): ${tally.instants} instants, 0 differ; ${JSON.stringify(tally)}`);
  });

  // ---- the `extended` truth table -----------------------------------------------------------------
  const clearPacing = () => q(`delete from rate_limit_counters where bucket like 'claims-%'`);
  const place = async (sym = 'XE') => {
    await clearPacing();
    return as('authenticated', B, async () => (await one(`select public.place_claim($1, $2, null) r`, [L, sym])).r);
  };
  const legacyPlace = async () => {
    await clearPacing();
    // As the owner (legacy_ref is granted to nobody), with B as the caller; rolled back.
    await q(`begin`);
    try {
      await q(`select set_config('request.jwt.claim.sub', $1, true)`, [B]);
      return (await one(`select legacy_ref.place_claim($1, 'S1', null) r`, [L])).r;
    } finally {
      await q(`rollback`);
    }
  };
  const order = async (syms = ['XE']) => {
    await clearPacing();
    return as('authenticated', B, async () => (await one(`select public.set_claim_order($1, $2) r`, [L, syms])).r);
  };
  const cancel = async (sym = 'XE') => {
    await clearPacing();
    return as('authenticated', B, async () => (await one(`select public.cancel_claim($1, $2) r`, [L, sym])).r);
  };
  const runDay = async () => (await as('service_role', null, () => one(`select public.claims_run_day() - ${ADDED} r`))).r;
  const runState = async (d: string) => (await as('service_role', null, () => one(`select public.claims_run_state($1, $2::date) r`, [L, d]))).r;
  const hold = async () => (await as('service_role', null, () => one(`select public.claims_hold_active($1) h`, [L]))).h;
  const reset = async () => {
    await q(`delete from claims where league_id = $1`, [L]);
    await q(`delete from claims_runs where league_id = $1`, [L]);
    await q(`insert into trading_schedule_in_force (id, schedule) values (true, 'regular') on conflict (id) do nothing`);
    await setSchedule('regular');
  };
  // Each step below starts and ends with no claim in L, regular in force, whatever it asserted.
  const xstep = (name: string, fn: () => Promise<void>) =>
    t.step(name, async () => {
      try {
        await fn();
      } finally {
        await reset();
      }
    });
  const locked = (r: Row, d: string) => assertEquals(r, { ok: false, reason: 'claim_locked', run_date: d });
  const ms = (v: string | null) => (v === null ? null : new Date(v).getTime());

  await xstep('extended: a Saturday claim gets Monday, is due at Sunday 21:00, and the hold starts there', async () => {
    await setSchedule('extended');
    await at('2027-02-06 12:00:00'); // Saturday
    const p = await place();
    assertEquals([p.ok, p.claim.run_date], [true, '2027-02-08'], JSON.stringify(p));
    // Today's body would have dated it Sunday (the opening instant's Eastern date): the bug this fixes.
    assertEquals((await legacyPlace()).claim.run_date, '2027-02-07');

    await at('2027-02-07 20:59:59');
    assertEquals(await runDay(), { open: false, session_date: null, session_open_at: null, due: [] });
    assertEquals(await hold(), false);
    assertEquals(await order(), { ok: true, order: ['XE'] }, 'one second before the window: not locked');

    await at('2027-02-07 21:00:00');
    const rd = await runDay();
    assertEquals([rd.open, rd.session_date, rd.due], [true, '2027-02-08', [L]]);
    assertEquals(ms(rd.session_open_at), (await et('2027-02-07 21:00:00')).getTime(), 'session_open_at is the window\'s opening instant');
    assertEquals(await hold(), true, 'the hold starts when the window opens');
    locked(await order(), '2027-02-08');
    locked(await cancel(), '2027-02-08');
    // The run sees the claim as due (run_date = the run's date), not missed (claims-run: run_date < date).
    const st = await runState(rd.session_date);
    assertEquals(st.claims.map((c: Row) => [c.symbol, c.run_date]), [['XE', '2027-02-08']]);
    assert(st.claims.every((c: Row) => c.run_date >= rd.session_date), 'not missed_run');

    await at('2027-02-07 21:09:59');
    assertEquals(await hold(), true);
    await at('2027-02-07 21:10:00');
    assertEquals(await hold(), false, 'the hold lifts at the window\'s open + 10 minutes');
    await reset();
  });

  await xstep('extended: a claim placed in the Monday evening hour gets Tuesday and locks at Monday 21:00', async () => {
    await setSchedule('extended');
    await at('2027-02-08 20:30:00'); // Monday, the 20:00-21:00 pause
    assertEquals((await one(`select status, reason from public.market_session_status()`)), { status: 'closed', reason: 'after_hours' });
    const p = await place();
    assertEquals([p.ok, p.claim.run_date], [true, '2027-02-09'], JSON.stringify(p));
    // Not locked at Monday 9:30 (already past) ...
    await at('2027-02-08 20:59:59');
    assertEquals(await order(), { ok: true, order: ['XE'] });
    // ... locked at Monday 21:00 (Tuesday's window opens), not at Tuesday 9:30.
    await at('2027-02-08 21:00:00');
    locked(await order(), '2027-02-09');
    locked(await cancel(), '2027-02-09');
    await at('2027-02-09 09:29:59');
    locked(await cancel(), '2027-02-09');
    // The same placement under `regular` locks at Tuesday 9:30, as today.
    await reset();
    await at('2027-02-08 20:30:00');
    assertEquals((await place()).claim.run_date, '2027-02-09');
    await at('2027-02-08 21:00:00');
    assertEquals(await order(), { ok: true, order: ['XE'] });
    await at('2027-02-09 09:29:59');
    assertEquals(await order(), { ok: true, order: ['XE'] });
    await at('2027-02-09 09:30:00');
    locked(await order(), '2027-02-09');
    // A cancel one second before the lock goes through.
    await reset();
    await setSchedule('extended');
    await at('2027-02-08 20:30:00');
    await place();
    await at('2027-02-08 20:59:59');
    assertEquals(await cancel(), { ok: true, cancelled: true, pending: 0 });
    await reset();
  });

  await xstep('extended: the evening before a holiday gets the next trading day', async () => {
    await setSchedule('extended');
    // Wed 2026-11-25 20:30, Thanksgiving Thursday: Friday's (half-day) window opens Thursday 21:00.
    await at('2026-11-25 20:30:00');
    assertEquals((await place()).claim.run_date, '2026-11-27');
    await at('2026-11-26 12:00:00');
    assertEquals(await order(), { ok: true, order: ['XE'] }, 'the holiday itself: not locked');
    await at('2026-11-26 21:00:00');
    locked(await order(), '2026-11-27');
    assertEquals((await runDay()).session_date, '2026-11-27');
    await reset();
    // Thu 2026-12-24 (half day, closes 17:00) 20:30 before Christmas Friday: no Thursday-night window,
    // so the next is Monday's, opening Sunday 21:00.
    await setSchedule('extended');
    await at('2026-12-24 20:30:00');
    assertEquals((await place()).claim.run_date, '2026-12-28');
    await at('2026-12-27 20:59:59');
    assertEquals(await order(), { ok: true, order: ['XE'] });
    await at('2026-12-27 21:00:00');
    locked(await order(), '2026-12-28');
    await reset();
    // Sat 2027-02-13 before Presidents' Day Monday: Tuesday's window opens Monday 21:00.
    await setSchedule('extended');
    await at('2027-02-13 12:00:00');
    assertEquals((await place()).claim.run_date, '2027-02-16');
    await at('2027-02-15 20:59:59');
    assertEquals(await order(), { ok: true, order: ['XE'] });
    await at('2027-02-15 21:00:00');
    locked(await order(), '2027-02-16');
    await reset();
  });

  await xstep('a pending claim survives the switch in BOTH directions', async () => {
    // extended -> regular: placed Saturday under extended (Monday), switched Saturday afternoon.
    await setSchedule('extended');
    await at('2027-02-20 12:00:00');
    assertEquals((await place()).claim.run_date, '2027-02-22');
    await at('2027-02-20 13:00:00');
    await setSchedule('regular');
    await at('2027-02-21 21:30:00'); // Sunday evening: nothing opens under regular
    assertEquals((await runDay()).open, false);
    assertEquals(await order(), { ok: true, order: ['XE'] }, 'under regular it locks at Monday 9:30, not Sunday 21:00');
    await at('2027-02-22 09:30:00');
    let rd = await runDay();
    assertEquals([rd.open, rd.session_date, rd.due], [true, '2027-02-22', [L]]);
    assertEquals(await hold(), true);
    let st = await runState(rd.session_date);
    assertEquals(st.claims.map((c: Row) => c.run_date), ['2027-02-22'], 'due at the run, not missed_run');
    await reset();

    // regular -> extended: placed Saturday under regular (Monday), switched Saturday afternoon.
    await at('2027-02-27 12:00:00');
    assertEquals((await place()).claim.run_date, '2027-03-01');
    await at('2027-02-27 13:00:00');
    await setSchedule('extended');
    await at('2027-02-28 20:59:59');
    assertEquals(await order(), { ok: true, order: ['XE'] });
    await at('2027-02-28 21:00:00');
    rd = await runDay();
    assertEquals([rd.open, rd.session_date, rd.due], [true, '2027-03-01', [L]]);
    assertEquals(await hold(), true);
    locked(await order(), '2027-03-01');
    st = await runState(rd.session_date);
    assertEquals(st.claims.map((c: Row) => c.run_date), ['2027-03-01'], 'due at the run, not missed_run');
    await reset();
  });

  await xstep('a run date with no window keeps the midnight fallback; no schedule in force: no run, locked from midnight', async () => {
    // A claim dated on a day that has no calendar row (it became a holiday after the claim was placed).
    for (const s of ['regular', 'extended'] as const) {
      await setSchedule(s);
      await q(`insert into claims (league_id, user_id, symbol, funded_by, run_date) values ($1, $2, 'XE', 'cash', '2027-03-26')`, [L, B]); // Good Friday
      await at('2027-03-25 23:59:59');
      assertEquals(await order(), { ok: true, order: ['XE'] }, s);
      await at('2027-03-26 00:00:00');
      locked(await order(), '2027-03-26');
      await reset();
    }
    // No in-force row: the status is unknown, so no run starts and the hold is off, and a claim locks
    // at its run date's midnight (never open, never a guessed window).
    await q(`insert into claims (league_id, user_id, symbol, funded_by, run_date) values ($1, $2, 'XE', 'cash', '2027-03-01')`, [L, B]);
    await q(`delete from trading_schedule_in_force`);
    await at('2027-03-01 09:35:00');
    assertEquals(await runDay(), { open: false, session_date: null, session_open_at: null, due: [] });
    assertEquals(await hold(), false);
    locked(await order(), '2027-03-01');
    await at('2027-02-28 23:59:59');
    assertEquals(await order(), { ok: true, order: ['XE'] });
    assertEquals(await place('S1'), { ok: false, reason: 'calendar_unavailable' });
    await q(`insert into trading_schedule_in_force (id, schedule) values (true, 'regular')`);
    await reset();
  });

  await xstep('the null-date guards: a status without its trading day refuses, never a guessed or null date', async () => {
    // PR 1's status function always sets the dates with the status (its own test proves it), so the
    // guards are belt and braces. They are proven here against a FAKE status, swapped in inside a
    // transaction that is rolled back.
    const cols = `status text, reason text, session_open_at timestamptz, session_close_at timestamptz, next_open_at timestamptz,
                  next_open_et text, coverage_through date, as_of timestamptz, schedule text, trading_day date, next_trading_day date`;
    const fake = (row: string) => `create or replace function public.trading_window_status(p_now timestamptz default now())
      returns table (${cols}) language sql stable security invoker set search_path = public, pg_temp as $f$ select ${row} $f$`;
    await at('2027-02-06 12:00:00');
    await q(`insert into claims (league_id, user_id, symbol, funded_by, run_date) values ($1, $2, 'XE', 'cash', '2027-02-08')`, [L, B]);
    await q(`begin`);
    try {
      // Closed with a next opening but no next trading day: place_claim refuses, inserts nothing.
      await q(fake(`'closed', 'weekend', null::timestamptz, null::timestamptz, p_now + interval '1 hour', 'x', date '2027-12-10', p_now, 'regular', null::date, null::date`));
      await clearPacing();
      assertEquals(await as('authenticated', B, async () => (await one(`select public.place_claim($1, 'S1', null) r`, [L])).r), { ok: false, reason: 'calendar_unavailable' });
      // Open with a window but no trading day: no run, no hold (a claim dated on or before ANY day is pending).
      await q(fake(`'open', 'regular_session', p_now - interval '1 minute', p_now + interval '1 hour', null::timestamptz, null::text, date '2027-12-10', p_now, 'regular', null::date, null::date`));
      assertEquals(await as('service_role', null, () => one(`select public.claims_run_day() - ${ADDED} r`)), { r: { open: false, session_date: null, session_open_at: null, due: [] } });
      assertEquals(await hold(), false);
    } finally {
      await q(`rollback`);
    }
    assertEquals((await one(`select count(*)::int n from claims where league_id = $1`, [L])).n, 1);
    assertEquals((await one(`select status from public.trading_window_status()`)).status, 'closed', 'the real status function is back');
  });

  await xstep('the post-push checks read as documented and the effect block says PASS', async () => {
    await at('2027-02-03 12:00:00');
    // A pending claim for the effect block to compare locks on.
    await q(`insert into claims (league_id, user_id, symbol, funded_by, run_date) values ($1, $2, 'XE', 'cash', '2027-02-04')`, [L, B]);
    const checks = await Deno.readTextFile(CHECKS_URL);
    const stmt = (marker: string) => {
      const i = checks.indexOf(marker);
      assert(i >= 0, marker);
      return checks.slice(i, checks.indexOf(';', i) + 1);
    };
    const pin = ['search_path=public, pg_temp'];
    assertEquals((await q(stmt('SELECT proname, pg_get_function_identity_arguments'))).map((r: Row) => [r.proname, r.prosecdef, r.provolatile, r.proconfig, r.proacl]), [
      ['cancel_claim', true, 'v', pin, ['postgres=X/postgres', 'authenticated=X/postgres']],
      ['claims_hold_active', true, 's', pin, ['postgres=X/postgres', 'service_role=X/postgres']],
      ['claims_run_day', true, 'v', pin, ['postgres=X/postgres', 'service_role=X/postgres']],
      ['place_claim', true, 'v', pin, ['postgres=X/postgres', 'authenticated=X/postgres']],
      ['set_claim_order', true, 'v', pin, ['postgres=X/postgres', 'authenticated=X/postgres']],
    ]);
    assertEquals((await q(stmt('SELECT proname, position'))).map((r: Row) => [r.proname, r.reads_window, r.reads_open_et]), [
      ['cancel_claim', true, false],
      ['claims_hold_active', true, false],
      ['claims_run_day', true, true], // 20270103000000: it also returns the regular session's instants
      ['place_claim', true, false],
      ['set_claim_order', true, false],
    ]);
    const start = checks.indexOf('do $$');
    const block = checks.slice(start, checks.indexOf('end $$;', start) + 'end $$;'.length);
    let message = '';
    try {
      await db.exec(block);
    } catch (e) {
      message = (e as Error).message;
    }
    assert(message.startsWith('CLAIMS ON INSTANTS EFFECT TEST: PASS'), message);
    assertEquals((await one(`select count(*)::int n from claims where league_id = $1`, [L])).n, 1, 'rolled back: nothing written');
    console.log(message);
    // ... and it FAILS where the new answers are not today's (the block is not a rubber stamp): under
    // `extended` every window opens the evening before, so dates and locks move.
    await setSchedule('extended');
    try {
      await db.exec(block);
    } catch (e) {
      message = (e as Error).message;
    }
    assert(message.startsWith('CLAIMS ON INSTANTS EFFECT TEST: FAIL'), message);
    await reset();
  });

  await db.close();
}

/**
 * The trading-hours switch, pull request 1 (20261218000000; build spec
 * docs/plans/2026-12-02-market-hours-switch-build-spec.md section 2, tests 2e), on the WHOLE
 * migration chain (full_chain.ts), so Supabase's default grants and every live privilege are in
 * place exactly as db push leaves them.
 *
 * What it proves:
 *   - SAME ANSWERS UNDER `regular`: market_session_status (now a wrapper) against TODAY's body, kept
 *     verbatim below (LEGACY_BODY, asserted equal to 20261005000002's text), over a 13.5-month
 *     fixture calendar (holidays, the two half days, both clock-change weekends, the edges of
 *     coverage) at one second before, at and after every open and close, and midnight, noon and
 *     20:30 of every day: every column equal everywhere EXCEPT exactly at each close instant (2c),
 *     where it is now closed / after_hours toward the next open. And record-trade's gate: the OLD
 *     calendar-reading gate (legacy_market_gate.ts) against the new one-row gate over the same
 *     instants: equal everywhere, the close included (the old edge gate was already exclusive).
 *   - the `extended` truth table (research 12-01 section D): Monday-to-Thursday pause, Sunday 21:00
 *     open, Friday 20:00 close, a mid-week holiday, a Friday holiday (no Thursday night), a Monday
 *     holiday, half days (17:00), both clock-change weekends, the coverage edge (rule 3); no
 *     window spans a clock change and Saturday night is always closed.
 *   - the trading day: at every instant under both schedules, trading_day's window contains the
 *     instant and next_trading_day's window opens at next_open_at; under `regular` both are the
 *     Eastern date of their instant. trading_window_bounds is null for a Saturday, a holiday, a day
 *     outside coverage, a null day, and with no in-force row (then every status is unknown).
 *   - the switch: `extended` cannot be put in force while price_ready is false, the in-force
 *     schedule's price_ready cannot be turned off, the row is single; with price_ready set true here
 *     it can, changed_at moves, and the wrapper, place_claim's gate and claims_hold_active follow it.
 *   - grants by proacl: market_session_status's ACL is byte-identical before and after the
 *     migration; the new functions match it (no anon); the tables' ACL equals market_calendar's,
 *     RLS on, one SELECT policy each for authenticated; anon / authenticated cannot write.
 *   - docs/security/2026-12-18-trading-schedule-switch-checks.sql reads as documented and its effect
 *     block says PASS, rolling back.
 *
 * Run: deno test --allow-read --allow-env supabase/tests/trading_schedule_switch.pglite.test.ts
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { PGlite } from 'npm:@electric-sql/pglite@0.2';
import { applyFrom, loadChain } from './full_chain.ts';
import { installVirtualClock } from './virtual_clock.ts';
import { decideMarketGate, windowRowFromRpc } from '../functions/_shared/market-hours.ts';
import { type CalendarRow, legacyDecideMarketGate } from './legacy_market_gate.ts';

const VERSION = '20261218000000';
const OLD_MIGRATION_URL = new URL('../migrations/20261005000002_market_calendar.sql', import.meta.url);
const CHECKS_URL = new URL('../../docs/security/2026-12-18-trading-schedule-switch-checks.sql', import.meta.url);
const NY = 'America/New_York';

// TODAY'S market_session_status body (20261005000002), verbatim: the reference every `regular`
// answer is compared against. Asserted equal to the migration file's text below, so it cannot drift.
const LEGACY_BODY = `declare
  v_cov         public.market_calendar_coverage%rowtype;
  v_cov_found   boolean;
  v_today_et    date;
  v_today       public.market_calendar%rowtype;
  v_today_found boolean;
  v_open_ts     timestamptz;
  v_close_ts    timestamptz;
  v_next        public.market_calendar%rowtype;
  v_next_open   timestamptz;
  v_dow         int;
begin
  select * into v_cov from public.market_calendar_coverage where id = true;
  v_cov_found := found;

  v_today_et := (p_now at time zone 'America/New_York')::date;

  -- Outside the last refresh's stated window: an explicit 'unknown', never a
  -- guess. This is the branch that keeps a stale Alpaca key or a missed cron
  -- run from ever reading as "closed" (CLAUDE.md "success signals" #1).
  if not v_cov_found or v_today_et < v_cov.covered_from or v_today_et > v_cov.covered_through then
    return query select
      'unknown'::text, 'no_coverage'::text,
      null::timestamptz, null::timestamptz,
      null::timestamptz, null::text,
      v_cov.covered_through, p_now;
    return;
  end if;

  select * into v_today from public.market_calendar where session_date = v_today_et;
  v_today_found := found;

  if v_today_found then
    v_open_ts  := (v_today.session_date + v_today.open_et)  at time zone 'America/New_York';
    v_close_ts := (v_today.session_date + v_today.close_et) at time zone 'America/New_York';

    if p_now >= v_open_ts and p_now <= v_close_ts then
      return query select
        'open'::text, 'regular_session'::text,
        v_open_ts, v_close_ts,
        null::timestamptz, null::text,
        v_cov.covered_through, p_now;
      return;
    end if;
  end if;

  -- Closed: today's own (not-yet-open) session if pre-market, else the
  -- earliest later session_date within the covered window.
  if v_today_found and p_now < v_open_ts then
    v_next_open := v_open_ts;
  else
    -- Bounded by covered_through: a row cannot be reported as a vouched-for
    -- "next open" beyond what THIS refresh actually covers, even if a stray
    -- row somehow existed past the edge of the window (belt-and-suspenders
    -- with apply_market_calendar's own window check above it).
    select * into v_next from public.market_calendar
     where session_date > v_today_et
       and session_date <= v_cov.covered_through
     order by session_date asc
     limit 1;
    if found then
      v_next_open := (v_next.session_date + v_next.open_et) at time zone 'America/New_York';
    else
      -- No later session inside the covered window at all — the window is
      -- either exhausted or genuinely has no more sessions to report yet.
      -- Left null rather than guessing; coverage_through tells the caller
      -- how stale the window is.
      v_next_open := null;
    end if;
  end if;

  v_dow := extract(dow from v_today_et);

  return query select
    'closed'::text,
    case
      when v_today_found and p_now < v_open_ts  then 'pre_market'
      when v_today_found and p_now > v_close_ts then 'after_hours'
      when v_dow in (0, 6)                      then 'weekend'
      else                                            'holiday'
    end,
    null::timestamptz, null::timestamptz,
    v_next_open,
    -- 'Dy' is locale-dependent (this server's locale gives English 3-letter
    -- abbreviations, e.g. 'Mon'); fine for this project's single-locale
    -- deployment, worth re-checking if this is ever ported elsewhere.
    case when v_next_open is not null
      then to_char(v_next_open at time zone 'America/New_York', 'Dy YYYY-MM-DD HH24:MI')
      else null
    end,
    v_cov.covered_through, p_now;
end;`;

const LEGACY_FN = `create schema legacy_ref;
create function legacy_ref.market_session_status(p_now timestamptz default now())
returns table (status text, reason text, session_open_at timestamptz, session_close_at timestamptz,
  next_open_at timestamptz, next_open_et text, coverage_through date, as_of timestamptz)
language plpgsql stable security invoker set search_path = public, pg_temp
as $$
${LEGACY_BODY}
$$;`;

// ---- the fixture calendar: NYSE-shaped, 2026-10-26 (Mon) .. 2027-12-10 (Fri) ------------------
const COVER_FROM = '2026-10-26';
const COVER_THROUGH = '2027-12-10';
const HOLIDAYS = [
  '2026-11-26', // Thanksgiving (a mid-week holiday)
  '2026-12-25', // Christmas (a Friday holiday)
  '2027-01-01', // New Year (Friday)
  '2027-01-18', // MLK (a Monday holiday)
  '2027-02-15', // Presidents' Day (Monday)
  '2027-03-26', // Good Friday
  '2027-05-31', // Memorial Day
  '2027-06-18', // Juneteenth, observed Friday
  '2027-07-05', // Independence Day, observed Monday
  '2027-09-06', // Labor Day
  '2027-11-25', // Thanksgiving
];
const HALF_DAYS = ['2026-11-27', '2026-12-24', '2027-11-26']; // 13:00 closes
// Clock changes inside coverage: 2026-11-01 (fall back), 2027-03-14 (spring forward), 2027-11-07.

// deno-lint-ignore no-explicit-any
type Row = any;

const L = '00000000-0000-4000-8000-0000000051a1';
const A = '00000000-0000-4000-8000-0000000051b1'; // commissioner
const B = '00000000-0000-4000-8000-0000000051b2'; // member

Deno.test({
  name: 'the trading-hours switch on the full chain',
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

async function suite(t: Deno.TestContext, clock: { set(iso: string): void }) {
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
  async function refusal(fn: () => Promise<unknown>): Promise<{ code: string; message: string }> {
    try {
      await fn();
    } catch (e) {
      return { code: (e as Row).code, message: (e as Error).message };
    }
    throw new Error('expected a refusal, got an answer');
  }
  const fnAcl = async () =>
    Object.fromEntries((await q(`select proname, prosecdef, provolatile, proconfig::text cfg, proacl::text acl
                                   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                                  where n.nspname = 'public'
                                    and proname in ('market_session_status', 'trading_window_status', 'trading_window_bounds', 'trading_schedule_in_force_touch')
                                  order by proname`)).map((r: Row) => [r.proname, [r.prosecdef, r.provolatile, r.cfg, r.acl]]));
  const execPriv = async (fn: string) =>
    (await one(`select has_function_privilege('anon', $1, 'execute') anon, has_function_privilege('authenticated', $1, 'execute') auth,
                       has_function_privilege('service_role', $1, 'execute') svc`, [fn]));

  // ---- the chain, with market_session_status's privileges captured BEFORE this migration --------
  await loadChain(db, { untilBefore: VERSION });
  const before = { acl: (await fnAcl()).market_session_status, priv: await execPriv('public.market_session_status(timestamptz)') };
  assertEquals(before.priv, { anon: false, auth: true, svc: true }, 'the starting point: authenticated + service_role, no anon');
  const applied = await applyFrom(db, VERSION);
  assert(applied[0].startsWith(`${VERSION}_`), applied.join(', '));
  await db.exec(LEGACY_FN);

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
  // Every instant compared: midnight, noon and 20:30 of every day from 3 days before coverage to 3
  // after; and one second before, at and after every open and close of BOTH schedules (regular
  // open/close; extended D-1 21:00, D 20:00, D 17:00).
  await db.exec(`create table test_instants as
    select distinct ts from (
      select ((d::date + t) at time zone '${NY}') ts
        from generate_series('${COVER_FROM}'::date - 3, '${COVER_THROUGH}'::date + 3, interval '1 day') d,
             unnest(array['00:00', '12:00', '20:30']::time[]) t
      union all
      select ((mc.session_date + x.t) at time zone '${NY}') + o * interval '1 second'
        from market_calendar mc, lateral (values (mc.open_et), (mc.close_et), (time '17:00'), (time '20:00')) x(t),
             unnest(array[-1, 0, 1]) o
      union all
      select (((mc.session_date - 1) + time '21:00') at time zone '${NY}') + o * interval '1 second'
        from market_calendar mc, unnest(array[-1, 0, 1]) o
    ) s;`);
  const nInstants = (await one(`select count(*)::int n from test_instants`)).n as number;
  const nSessions = (await one(`select count(*)::int n from market_calendar`)).n as number;
  assert(nInstants > 4000, `instants: ${nInstants}`);
  const et = async (wall: string): Promise<Date> => (await one(`select ($1::timestamp at time zone '${NY}') t`, [wall])).t;
  const statusAt = async (wall: string) => (await one(`select row_to_json(w) w from public.trading_window_status($1) w`, [await et(wall)])).w;
  async function setSchedule(name: 'regular' | 'extended') {
    if (name === 'extended') await q(`update trading_schedules set price_ready = true where name = 'extended'`);
    await q(`update trading_schedule_in_force set schedule = $1`, [name]);
    if (name === 'regular') await q(`update trading_schedules set price_ready = false where name = 'extended'`);
  }

  await t.step('the old body in this file is 20261005000002 verbatim', async () => {
    const src = await Deno.readTextFile(OLD_MIGRATION_URL);
    const a = src.indexOf('create or replace function public.market_session_status(');
    const b = src.indexOf('as $$\n', a) + 'as $$\n'.length;
    assertEquals(LEGACY_BODY, src.slice(b, src.indexOf('\n$$;', b)));
  });

  await t.step('grants: market_session_status untouched; new functions match it; tables like market_calendar', async () => {
    const acl = await fnAcl();
    assertEquals(acl.market_session_status, before.acl, 'CREATE OR REPLACE kept the ACL byte for byte');
    assertEquals(await execPriv('public.market_session_status(timestamptz)'), before.priv);
    const pin = '{"search_path=public, pg_temp"}';
    const authSvc = '{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}';
    assertEquals(acl, {
      market_session_status: [false, 's', pin, authSvc],
      trading_schedule_in_force_touch: [false, 'v', pin, '{postgres=X/postgres}'],
      trading_window_bounds: [false, 's', pin, authSvc],
      trading_window_status: [false, 's', pin, authSvc],
    });
    assertEquals(await execPriv('public.trading_window_status(timestamptz)'), { anon: false, auth: true, svc: true });
    assertEquals(await execPriv('public.trading_window_bounds(date)'), { anon: false, auth: true, svc: true });
    assertEquals((await one(`select count(*)::int n from pg_proc where pronamespace = 'public'::regnamespace and proname in ('trading_window_status', 'trading_window_bounds', 'market_session_status')`)).n, 3, 'one overload each');
    // anon is refused by the grant, on every reader.
    for (const call of [`select * from public.trading_window_status()`, `select * from public.trading_window_bounds(current_date)`, `select * from public.market_session_status()`]) {
      assertEquals((await refusal(() => as('anon', null, () => q(call)))).code, '42501', call);
    }
    // Tables: RLS on, the ACL equal to market_calendar's, one SELECT policy for authenticated.
    const tables = await q(`select c.relname, c.relrowsecurity rls, c.relacl::text = (select relacl::text from pg_class where oid = 'public.market_calendar'::regclass) same
                              from pg_class c where c.oid in ('public.trading_schedules'::regclass, 'public.trading_schedule_in_force'::regclass) order by 1`);
    assertEquals(tables, [{ relname: 'trading_schedule_in_force', rls: true, same: true }, { relname: 'trading_schedules', rls: true, same: true }]);
    const pols = await q(`select tablename, policyname, cmd, roles::text, qual from pg_policies
                           where schemaname = 'public' and tablename in ('trading_schedules', 'trading_schedule_in_force') order by 1, 2`);
    assertEquals(pols, [
      { tablename: 'trading_schedule_in_force', policyname: 'trading_schedule_in_force_select_authenticated', cmd: 'SELECT', roles: '{authenticated}', qual: 'true' },
      { tablename: 'trading_schedules', policyname: 'trading_schedules_select_authenticated', cmd: 'SELECT', roles: '{authenticated}', qual: 'true' },
    ]);
    // authenticated reads both and writes neither; anon reads nothing.
    assertEquals((await as('authenticated', A, () => q(`select schedule from trading_schedule_in_force`))), [{ schedule: 'regular' }]);
    assertEquals((await as('authenticated', A, () => q(`select count(*)::int n from trading_schedules`)))[0].n, 2);
    for (const w of [`update trading_schedule_in_force set schedule = 'regular'`, `update trading_schedules set price_ready = true`,
                     `insert into trading_schedules (name, follows_scored_day, price_ready) values ('x', true, true)`, `delete from trading_schedule_in_force`]) {
      assertEquals((await refusal(() => as('authenticated', A, () => q(w)))).code, '42501', w);
    }
    for (const r of [`select * from trading_schedule_in_force`, `select * from trading_schedules`]) {
      assertEquals((await refusal(() => as('anon', null, () => q(r)))).code, '42501', r);
    }
  });

  await t.step('the shipped data: regular in force, extended NOT price-ready', async () => {
    assertEquals(await q(`select schedule, price_ready from trading_schedule_in_force`), [{ schedule: 'regular', price_ready: true }]);
    assertEquals(await q(`select name, follows_scored_day, open_prev_day_et, close_et, early_close_et, price_ready from trading_schedules order by name desc`), [
      { name: 'regular', follows_scored_day: true, open_prev_day_et: null, close_et: null, early_close_et: null, price_ready: true },
      { name: 'extended', follows_scored_day: false, open_prev_day_et: '21:00:00', close_et: '20:00:00', early_close_et: '17:00:00', price_ready: false },
    ]);
  });

  await t.step(`same answers under regular: every column equal except exactly at each close (2c)`, async () => {
    const rows = await q(`select i.ts, row_to_json(o)::text old_j, row_to_json(n)::text new_j, row_to_json(n) n, row_to_json(w) w
                            from test_instants i, lateral legacy_ref.market_session_status(i.ts) o,
                                 lateral public.market_session_status(i.ts) n, lateral public.trading_window_status(i.ts) w
                           order by i.ts`);
    assertEquals(rows.length, nInstants);
    const closes = new Map<number, Date | null>(); // close instant -> the next session's open
    const sess = await q(`select (session_date + close_et) at time zone '${NY}' c,
                                 lead((session_date + open_et) at time zone '${NY}') over (order by session_date) nxt
                            from market_calendar order by session_date`);
    for (const s of sess) closes.set((s.c as Date).getTime(), s.nxt);
    let differ = 0;
    for (const r of rows) {
      // trading_window_status's first eight columns ARE the wrapper's.
      const { schedule, trading_day: _td, next_trading_day: _ntd, ...eight } = r.w;
      assertEquals(eight, r.n);
      assertEquals(schedule, 'regular');
      if (r.old_j === r.new_j) continue;
      differ++;
      const at = (r.ts as Date).getTime();
      assert(closes.has(at), `differs at a non-close instant ${(r.ts as Date).toISOString()}: old ${r.old_j} new ${r.new_j}`);
      const o = JSON.parse(r.old_j);
      assertEquals([o.status, r.n.status, r.n.reason, r.n.session_open_at], ['open', 'closed', 'after_hours', null]);
      const nxt = closes.get(at);
      assertEquals(r.n.next_open_at === null ? null : new Date(r.n.next_open_at).getTime(), nxt ? nxt.getTime() : null);
    }
    assertEquals(differ, nSessions, 'exactly the close instants differ, all of them');
    console.log(`regular comparison: ${nInstants} instants, ${differ} differ (the ${nSessions} close instants), 0 elsewhere`);
  });

  await t.step("record-trade's gate under regular: the old calendar gate and the one-row gate agree at every instant", async () => {
    const sessions: CalendarRow[] = await q(`select session_date::text session_date, open_et::text open_et, close_et::text close_et from market_calendar order by 1`);
    const cov = await one(`select covered_from::text covered_from, covered_through::text covered_through from market_calendar_coverage`);
    // As the edge function reads it: the service role, PostgREST's JSON.
    const rows = await as('service_role', null, () => q(`select i.ts, row_to_json(w) w from test_instants i, lateral public.trading_window_status(i.ts) w order by i.ts`));
    let open = 0;
    for (const r of rows) {
      const now = r.ts as Date;
      const oldGate = legacyDecideMarketGate(now, sessions, cov);
      const newGate = decideMarketGate(now, windowRowFromRpc([r.w]));
      assertEquals(newGate, oldGate, now.toISOString());
      if (newGate.open) open++;
    }
    assert(open > 1000, `open instants compared: ${open}`);
    console.log(`edge gate comparison: ${rows.length} instants, 0 differ (${open} open)`);
  });

  await t.step('the same answers as authenticated and as service_role (RLS and grants admit both)', async () => {
    const agg = `select md5(string_agg(row_to_json(w)::text, '|' order by i.ts)) h from test_instants i, lateral public.trading_window_status(i.ts) w`;
    const owner = (await one(agg)).h;
    assertEquals((await as('authenticated', A, () => one(agg))).h, owner);
    assertEquals((await as('service_role', null, () => one(agg))).h, owner);
  });

  // The trading-day properties at every instant, under the schedule in force.
  async function tradingDayProperties(label: string, regular: boolean) {
    const r = await one(`
      select count(*) filter (where w.status = 'open')::int n_open,
             count(*) filter (where w.status = 'open' and not (b.opens_at <= i.ts and i.ts < b.closes_at))::int bad_open,
             count(*) filter (where (w.status = 'open') <> (w.trading_day is not null))::int bad_td_set,
             count(*) filter (where (w.next_open_at is null) <> (w.next_trading_day is null))::int bad_ntd_set,
             count(*) filter (where w.next_open_at is not null and nb.opens_at is distinct from w.next_open_at)::int bad_next,
             count(*) filter (where w.status = 'open' and w.trading_day <> (i.ts at time zone '${NY}')::date)::int td_not_et_date,
             count(*) filter (where w.next_open_at is not null and w.next_trading_day <> (w.next_open_at at time zone '${NY}')::date)::int ntd_not_et_date,
             count(*) filter (where w.status = 'open' and (w.session_open_at, w.session_close_at) is distinct from (b.opens_at, b.closes_at))::int bad_bounds
        from test_instants i, lateral public.trading_window_status(i.ts) w
        left join lateral public.trading_window_bounds(w.trading_day) b on true
        left join lateral public.trading_window_bounds(w.next_trading_day) nb on true`);
    assert(r.n_open > 1000, `${label}: open instants ${r.n_open}`);
    assertEquals([r.bad_open, r.bad_td_set, r.bad_ntd_set, r.bad_next, r.bad_bounds], [0, 0, 0, 0, 0], `${label}: ${JSON.stringify(r)}`);
    if (regular) {
      assertEquals([r.td_not_et_date, r.ntd_not_et_date], [0, 0], `${label}: under regular each is the Eastern date of its instant`);
    } else {
      assert(r.td_not_et_date > 0 && r.ntd_not_et_date > 0, `${label}: under extended the evening window is the NEXT day's: ${JSON.stringify(r)}`);
    }
    return r;
  }

  await t.step('the trading day under regular', async () => {
    await tradingDayProperties('regular', true);
  });

  await t.step('no window spans a clock change, under either schedule', async () => {
    for (const s of ['regular', 'extended'] as const) {
      await setSchedule(s);
      const r = await one(`select count(*)::int n, count(*) filter (where (b.closes_at - b.opens_at)
                                  <> ((b.closes_at at time zone '${NY}') - (b.opens_at at time zone '${NY}')))::int spans
                             from market_calendar mc, lateral public.trading_window_bounds(mc.session_date) b`);
      assertEquals([r.n, r.spans], [nSessions, 0], s);
    }
    // The Mondays after each clock change: a whole 23 h window (Sunday 21:00 to Monday 20:00).
    for (const d of ['2026-11-02', '2027-03-15', '2027-11-08']) {
      const b = await one(`select (closes_at - opens_at)::text len, (opens_at at time zone '${NY}')::text o from public.trading_window_bounds($1::date)`, [d]);
      assertEquals([b.len, b.o.slice(11)], ['23:00:00', '21:00:00'], d);
    }
    await setSchedule('regular');
  });

  await t.step('the extended truth table (research 12-01, section D)', async () => {
    await setSchedule('extended');
    type Exp = { status: 'open' | 'closed' | 'unknown'; reason: string; open?: string; close?: string; day?: string; next?: string | null; nextDay?: string | null };
    const ms = (v: string | null) => (v === null ? null : new Date(v).getTime());
    async function expectAt(wall: string, e: Exp) {
      const w = await statusAt(wall);
      assertEquals([w.status, w.reason, w.schedule], [e.status, e.reason, 'extended'], `${wall}: ${JSON.stringify(w)}`);
      if (e.status === 'open') {
        assertEquals(w.trading_day, e.day, `${wall}: trading_day`);
        if (e.open) assertEquals(ms(w.session_open_at), (await et(e.open)).getTime(), `${wall}: opens`);
        if (e.close) assertEquals(ms(w.session_close_at), (await et(e.close)).getTime(), `${wall}: closes`);
        assertEquals([w.next_open_at, w.next_trading_day], [null, null], `${wall}: no next while open`);
      } else {
        assertEquals([w.session_open_at, w.session_close_at, w.trading_day], [null, null, null], `${wall}: closed carries no window`);
        if (e.next !== undefined) assertEquals(ms(w.next_open_at), e.next === null ? null : (await et(e.next)).getTime(), `${wall}: next_open_at`);
        if (e.nextDay !== undefined) assertEquals(w.next_trading_day, e.nextDay, `${wall}: next_trading_day`);
      }
    }
    // A normal week (Mon 2027-02-01 .. Fri 2027-02-05): Sunday 21:00 open, the 20:00-21:00 pause, Friday 20:00.
    await expectAt('2027-01-31 20:59:59', { status: 'closed', reason: 'weekend', next: '2027-01-31 21:00', nextDay: '2027-02-01' });
    await expectAt('2027-01-31 21:00:00', { status: 'open', reason: 'regular_session', day: '2027-02-01', open: '2027-01-31 21:00', close: '2027-02-01 20:00' });
    await expectAt('2027-02-01 12:00:00', { status: 'open', reason: 'regular_session', day: '2027-02-01' });
    await expectAt('2027-02-01 19:59:59', { status: 'open', reason: 'regular_session', day: '2027-02-01' });
    await expectAt('2027-02-01 20:00:00', { status: 'closed', reason: 'after_hours', next: '2027-02-01 21:00', nextDay: '2027-02-02' });
    await expectAt('2027-02-01 20:30:00', { status: 'closed', reason: 'after_hours', next: '2027-02-01 21:00', nextDay: '2027-02-02' });
    await expectAt('2027-02-01 20:59:59', { status: 'closed', reason: 'after_hours', next: '2027-02-01 21:00', nextDay: '2027-02-02' });
    await expectAt('2027-02-01 21:00:00', { status: 'open', reason: 'regular_session', day: '2027-02-02', open: '2027-02-01 21:00', close: '2027-02-02 20:00' });
    await expectAt('2027-02-01 23:59:59', { status: 'open', reason: 'regular_session', day: '2027-02-02' });
    await expectAt('2027-02-02 00:00:00', { status: 'open', reason: 'regular_session', day: '2027-02-02' });
    await expectAt('2027-02-04 21:00:00', { status: 'open', reason: 'regular_session', day: '2027-02-05' });
    await expectAt('2027-02-05 19:59:59', { status: 'open', reason: 'regular_session', day: '2027-02-05' });
    await expectAt('2027-02-05 20:00:00', { status: 'closed', reason: 'after_hours', next: '2027-02-07 21:00', nextDay: '2027-02-08' });
    await expectAt('2027-02-05 21:00:00', { status: 'closed', reason: 'after_hours', next: '2027-02-07 21:00', nextDay: '2027-02-08' });
    await expectAt('2027-02-06 12:00:00', { status: 'closed', reason: 'weekend', next: '2027-02-07 21:00', nextDay: '2027-02-08' });
    await expectAt('2027-02-06 22:00:00', { status: 'closed', reason: 'weekend', next: '2027-02-07 21:00', nextDay: '2027-02-08' });
    // A mid-week holiday (Thanksgiving Thu 2026-11-26), then a half day (Fri 17:00).
    await expectAt('2026-11-25 19:59:59', { status: 'open', reason: 'regular_session', day: '2026-11-25' });
    await expectAt('2026-11-25 20:00:00', { status: 'closed', reason: 'after_hours', next: '2026-11-26 21:00', nextDay: '2026-11-27' });
    await expectAt('2026-11-25 21:00:00', { status: 'closed', reason: 'after_hours', next: '2026-11-26 21:00', nextDay: '2026-11-27' });
    await expectAt('2026-11-26 12:00:00', { status: 'closed', reason: 'holiday', next: '2026-11-26 21:00', nextDay: '2026-11-27' });
    await expectAt('2026-11-26 20:59:59', { status: 'closed', reason: 'holiday', next: '2026-11-26 21:00', nextDay: '2026-11-27' });
    await expectAt('2026-11-26 21:00:00', { status: 'open', reason: 'regular_session', day: '2026-11-27', open: '2026-11-26 21:00', close: '2026-11-27 17:00' });
    await expectAt('2026-11-27 16:59:59', { status: 'open', reason: 'regular_session', day: '2026-11-27' });
    await expectAt('2026-11-27 17:00:00', { status: 'closed', reason: 'after_hours', next: '2026-11-29 21:00', nextDay: '2026-11-30' });
    // A Friday holiday (Christmas 2026-12-25; Thursday 12-24 a half day): no Thursday-night window.
    await expectAt('2026-12-23 21:00:00', { status: 'open', reason: 'regular_session', day: '2026-12-24', close: '2026-12-24 17:00' });
    await expectAt('2026-12-24 17:00:00', { status: 'closed', reason: 'after_hours', next: '2026-12-27 21:00', nextDay: '2026-12-28' });
    await expectAt('2026-12-24 21:00:00', { status: 'closed', reason: 'after_hours', next: '2026-12-27 21:00', nextDay: '2026-12-28' });
    await expectAt('2026-12-25 12:00:00', { status: 'closed', reason: 'holiday', next: '2026-12-27 21:00', nextDay: '2026-12-28' });
    await expectAt('2026-12-27 21:00:00', { status: 'open', reason: 'regular_session', day: '2026-12-28' });
    await expectAt('2027-03-25 21:00:00', { status: 'closed', reason: 'after_hours', next: '2027-03-28 21:00', nextDay: '2027-03-29' }); // Good Friday
    // A Monday holiday (MLK 2027-01-18): closed Sunday night, open Monday 21:00 for Tuesday.
    await expectAt('2027-01-17 21:00:00', { status: 'closed', reason: 'weekend', next: '2027-01-18 21:00', nextDay: '2027-01-19' });
    await expectAt('2027-01-18 12:00:00', { status: 'closed', reason: 'holiday', next: '2027-01-18 21:00', nextDay: '2027-01-19' });
    await expectAt('2027-01-18 21:00:00', { status: 'open', reason: 'regular_session', day: '2027-01-19', open: '2027-01-18 21:00', close: '2027-01-19 20:00' });
    // Half day 2027-11-26.
    await expectAt('2027-11-26 16:59:59', { status: 'open', reason: 'regular_session', day: '2027-11-26', close: '2027-11-26 17:00' });
    await expectAt('2027-11-26 17:00:00', { status: 'closed', reason: 'after_hours' });
    // Both clock-change weekends (and 2027's fall back): Friday 20:00 close, Sunday 21:00 open, local.
    await expectAt('2026-10-30 20:00:00', { status: 'closed', reason: 'after_hours', next: '2026-11-01 21:00', nextDay: '2026-11-02' });
    await expectAt('2026-11-01 12:00:00', { status: 'closed', reason: 'weekend', next: '2026-11-01 21:00', nextDay: '2026-11-02' });
    await expectAt('2026-11-01 21:00:00', { status: 'open', reason: 'regular_session', day: '2026-11-02', open: '2026-11-01 21:00', close: '2026-11-02 20:00' });
    await expectAt('2027-03-12 20:00:00', { status: 'closed', reason: 'after_hours', next: '2027-03-14 21:00', nextDay: '2027-03-15' });
    await expectAt('2027-03-14 12:00:00', { status: 'closed', reason: 'weekend' });
    await expectAt('2027-03-14 21:00:00', { status: 'open', reason: 'regular_session', day: '2027-03-15', open: '2027-03-14 21:00', close: '2027-03-15 20:00' });
    await expectAt('2027-11-05 20:00:00', { status: 'closed', reason: 'after_hours', next: '2027-11-07 21:00', nextDay: '2027-11-08' });
    await expectAt('2027-11-07 21:00:00', { status: 'open', reason: 'regular_session', day: '2027-11-08' });
    // Saturday night is always closed: every Saturday instant of the fixture.
    const sat = await one(`select count(*)::int n, count(*) filter (where w.status <> 'closed' or w.reason <> 'weekend')::int bad
                             from test_instants i, lateral public.trading_window_status(i.ts) w
                            where extract(isodow from (i.ts at time zone '${NY}')) = 6
                              and (i.ts at time zone '${NY}')::date between '${COVER_FROM}' and '${COVER_THROUGH}'`);
    assert(sat.n > 100 && sat.bad === 0, JSON.stringify(sat));
    // The coverage edge (rule 3), covered_through Friday 2027-12-10: today's window is judged; once
    // it is over, tomorrow lies past coverage, so whether a window opens tonight is UNKNOWN.
    await expectAt('2027-12-09 21:00:00', { status: 'open', reason: 'regular_session', day: '2027-12-10' });
    await expectAt('2027-12-10 19:59:59', { status: 'open', reason: 'regular_session', day: '2027-12-10' });
    await expectAt('2027-12-10 20:00:00', { status: 'unknown', reason: 'no_coverage' });
    await expectAt('2027-12-10 21:00:00', { status: 'unknown', reason: 'no_coverage' });
    await expectAt('2027-12-11 12:00:00', { status: 'unknown', reason: 'no_coverage' });
    await expectAt('2026-10-25 22:00:00', { status: 'unknown', reason: 'no_coverage' }); // today before covered_from
    // ... and mid-week: coverage through Wednesday 2027-12-08.
    await q(`update market_calendar_coverage set covered_through = '2027-12-08'`);
    await expectAt('2027-12-07 21:00:00', { status: 'open', reason: 'regular_session', day: '2027-12-08' });
    await expectAt('2027-12-08 12:00:00', { status: 'open', reason: 'regular_session', day: '2027-12-08' });
    await expectAt('2027-12-08 20:30:00', { status: 'unknown', reason: 'no_coverage' });
    await expectAt('2027-12-08 21:00:00', { status: 'unknown', reason: 'no_coverage' });
    // Under regular the same instant is today's answer: closed, nothing further vouched for.
    await setSchedule('regular');
    const reg = await statusAt('2027-12-08 20:30:00');
    assertEquals([reg.status, reg.reason, reg.next_open_at], ['closed', 'after_hours', null]);
    await q(`update market_calendar_coverage set covered_through = $1`, [COVER_THROUGH]);
  });

  await t.step('the trading day under extended', async () => {
    await setSchedule('extended');
    await tradingDayProperties('extended', false);
    await setSchedule('regular');
  });

  await t.step('trading_window_bounds: exact windows, and null (never a guess) where a day cannot be judged', async () => {
    const b = async (d: string | null) => {
      const r = await one(`select (opens_at at time zone '${NY}')::text o, (closes_at at time zone '${NY}')::text c from public.trading_window_bounds($1::date)`, [d]);
      return [r.o, r.c];
    };
    assertEquals(await b('2027-02-01'), ['2027-02-01 09:30:00', '2027-02-01 16:00:00']);
    assertEquals(await b('2026-11-27'), ['2026-11-27 09:30:00', '2026-11-27 13:00:00']);
    await setSchedule('extended');
    assertEquals(await b('2027-02-01'), ['2027-01-31 21:00:00', '2027-02-01 20:00:00']);
    assertEquals(await b('2026-11-27'), ['2026-11-26 21:00:00', '2026-11-27 17:00:00']);
    for (const s of ['extended', 'regular'] as const) {
      await setSchedule(s);
      for (const d of ['2027-02-06' /* Saturday */, '2026-11-26' /* holiday */, '2027-12-13' /* past coverage */, '2026-10-23' /* before */, null]) {
        assertEquals(await b(d), [null, null], `${s} ${d}`);
      }
      // A day with a row but outside coverage (a stale row left by an older refresh) is not judged.
      await q(`insert into market_calendar values ('2027-12-13', '09:30', '16:00')`);
      assertEquals(await b('2027-12-13'), [null, null], `${s}: a row past coverage`);
      await q(`delete from market_calendar where session_date = '2027-12-13'`);
    }
    // No in-force row: every bound is null and every answer is unknown, never `regular`, never open.
    await q(`delete from trading_schedule_in_force`);
    assertEquals(await b('2027-02-01'), [null, null]);
    const w = await statusAt('2027-02-01 12:00:00');
    assertEquals([w.status, w.reason, w.schedule, w.session_open_at, w.next_open_at], ['unknown', 'no_coverage', null, null, null]);
    const m = await one(`select status, reason from public.market_session_status($1)`, [await et('2027-02-01 12:00:00')]);
    assertEquals([m.status, m.reason], ['unknown', 'no_coverage']);
    await q(`insert into trading_schedule_in_force (id, schedule) values (true, 'regular')`);
    // No coverage row at all: unknown too.
    await q(`delete from market_calendar_coverage`);
    assertEquals((await statusAt('2027-02-01 12:00:00')).status, 'unknown');
    assertEquals(await b('2027-02-01'), [null, null]);
    await fixture();
  });

  await t.step('the switch: the price condition is structural, the row single, changed_at stamped', async () => {
    assertEquals((await refusal(() => q(`update trading_schedule_in_force set schedule = 'extended'`))).code, '23503', 'extended is not price-ready');
    assertEquals((await refusal(() => q(`update trading_schedules set price_ready = false where name = 'regular'`))).code, '23503', 'the in-force schedule stays price-ready');
    assertEquals((await refusal(() => q(`update trading_schedule_in_force set price_ready = false`))).code, '23514');
    assertEquals((await refusal(() => q(`insert into trading_schedule_in_force (id, schedule) values (false, 'regular')`))).code, '23514', 'one row');
    assertEquals((await refusal(() => q(`insert into trading_schedule_in_force (id, schedule) values (true, 'regular')`))).code, '23505', 'one row');
    assertEquals((await refusal(() => q(`update trading_schedule_in_force set schedule = 'nope'`))).code, '23503');
    assertEquals((await refusal(() => q(`insert into trading_schedules values ('x', false, null, '20:00', '17:00', true)`))).code, '23514', 'times required when not follows_scored_day');
    assertEquals((await refusal(() => q(`insert into trading_schedules values ('y', true, '21:00', null, null, true)`))).code, '23514', 'times forbidden when follows_scored_day');
    assertEquals((await q(`select schedule from trading_schedule_in_force`)), [{ schedule: 'regular' }]);
    // Ready, it switches; changed_at follows the switch without being set.
    clock.set('2027-02-03T18:00:00Z');
    await q(`update trading_schedules set price_ready = true where name = 'extended'`);
    await q(`update trading_schedule_in_force set schedule = 'extended'`);
    const row = await one(`select schedule, changed_at from trading_schedule_in_force`);
    assertEquals(row.schedule, 'extended');
    assert(Math.abs((row.changed_at as Date).getTime() - Date.parse('2027-02-03T18:00:00Z')) < 60_000, `changed_at ${row.changed_at}`);
    // ... and while it is in force its readiness cannot be withdrawn.
    assertEquals((await refusal(() => q(`update trading_schedules set price_ready = false where name = 'extended'`))).code, '23503');
    await setSchedule('regular');
  });

  await t.step('the wrapper, place_claim and claims_hold_active follow the switch', async () => {
    // A minimal drafted league (as the claims suite builds one): A and B, two weeks.
    for (const u of [A, B]) await q(`insert into auth.users (id, email) values ($1, $2)`, [u, `${u.slice(-2)}@example.test`]);
    for (const s of ['AAA', 'BBB', 'XE']) {
      await q(`insert into public.symbols (symbol, name, is_draftable, last_price, last_price_at, gics_industry, market_cap)
               values ($1, $2, true, 100, now(), 'ZZ Technology', 1e9)`, [s, `${s} Inc.`]);
    }
    await q(`insert into leagues (id, name, commissioner_id, invite_code, num_participants, league_type, num_weeks, playoff_teams, stake_mode, budget_amount, num_rounds)
             values ($1, 'League', $2, 'SWITCH01', 8, 'matchup', 2, 2, 'budget_cap', 10000, 3)`, [L, A]);
    await q(`insert into league_members (league_id, user_id, role) values ($1, $2, 'commissioner'), ($1, $3, 'member')`, [L, A, B]);
    await q(`insert into league_draft_order_meta (league_id, state, source) values ($1, 'open', 'manual_seed')`, [L]);
    await q(`insert into league_draft_order (league_id, position, user_id) values ($1, 1, $2), ($1, 2, $3)`, [L, A, B]);
    await q(`update league_draft_order_meta set state = 'locked', finalized_at = now(), locked_at = now() where league_id = $1`, [L]);
    await q(`insert into drafts (league_id, user_id, symbol, entry_price, quantity, round, pick_number) values ($1, $2, 'AAA', 100, 1, 1, 1), ($1, $3, 'BBB', 100, 1, 1, 2)`, [L, A, B]);
    await q(`update leagues set draft_status = 'in_progress' where id = $1`, [L]);
    const matchups = [1, 2].map((w) => ({ week_number: w, team1_user_id: w === 1 ? A : B, team2_user_id: w === 1 ? B : A,
      week_start: new Date(Date.now() + ((w - 1) * 7 - 3) * 864e5).toISOString(), week_end: new Date(Date.now() + ((w - 1) * 7 + 3) * 864e5).toISOString() }));
    const fin = await as('service_role', null, () => one(`select public.finalize_league_draft($1, $2, $3, $4, $5) r`,
      [L, [A, B], new Date(Date.now() - 3 * 864e5).toISOString(), new Date(Date.now() + 30 * 864e5).toISOString(), JSON.stringify(matchups)]));
    assertEquals(fin.r.status, 'finalized', JSON.stringify(fin.r));

    const clearPacing = () => q(`delete from rate_limit_counters where bucket like 'claims-%'`);
    const place = async () => {
      await clearPacing();
      return as('authenticated', B, async () => (await one(`select public.place_claim($1, 'XE', null) r`, [L])).r);
    };
    const hold = async () => (await as('service_role', null, () => one(`select public.claims_hold_active($1) h`, [L]))).h;
    const mkt = async () => (await as('authenticated', B, () => one(`select status, reason from public.market_session_status()`)));

    // Mon 2027-02-01 21:05 ET: regular is closed (after hours); extended's Tuesday window opened 5 minutes ago.
    clock.set('2027-02-02T02:05:00Z');
    // A pending claim dated on or before the day the hold judges (under extended, from 20261219000000,
    // the open window's trading day: Tuesday; Monday's claim is on or before it either way).
    await q(`insert into claims (league_id, user_id, symbol, funded_by, run_date) values ($1, $2, 'XE', 'cash', '2027-02-01')`, [L, A]);

    assertEquals(await mkt(), { status: 'closed', reason: 'after_hours' });
    const placed = await place();
    assertEquals([placed.ok, placed.claim?.run_date], [true, '2027-02-02'], JSON.stringify(placed));
    assertEquals((await as('authenticated', B, async () => (await one(`select public.cancel_claim($1, 'XE') r`, [L])).r)).cancelled, true);
    assertEquals(await hold(), false, 'regular: market closed, no hold');

    await setSchedule('extended');
    assertEquals(await mkt(), { status: 'open', reason: 'regular_session' });
    assertEquals(await place(), { ok: false, reason: 'claim_market_open' });
    assertEquals(await hold(), true, 'extended: the window opened 5 minutes ago, a claim is due: hold');

    await setSchedule('regular');
    assertEquals(await mkt(), { status: 'closed', reason: 'after_hours' });
    assertEquals(await hold(), false);
    await q(`delete from claims where league_id = $1`, [L]);
    clock.set('2027-02-03T17:00:00Z');
  });

  await t.step('the post-push checks read as documented and the effect block says PASS', async () => {
    const checks = await Deno.readTextFile(CHECKS_URL);
    const stmt = (marker: string) => {
      const at = checks.indexOf(marker);
      assert(at >= 0, marker);
      return checks.slice(at, checks.indexOf(';', at) + 1);
    };
    assertEquals(await q(stmt('SELECT c.relname,')), [
      { relname: 'trading_schedules', rls: true, anon_any: false, auth_select: true, auth_write: false, same_acl_as_market_calendar: true },
      { relname: 'trading_schedule_in_force', rls: true, anon_any: false, auth_select: true, auth_write: false, same_acl_as_market_calendar: true },
    ]);
    assertEquals((await q(stmt('SELECT tablename, policyname'))).map((r: Row) => [r.tablename, r.cmd, r.roles, r.qual]), [
      ['trading_schedule_in_force', 'SELECT', ['authenticated'], 'true'],
      ['trading_schedules', 'SELECT', ['authenticated'], 'true'],
    ]);
    const pin = ['search_path=public, pg_temp'];
    const authSvc = ['postgres=X/postgres', 'authenticated=X/postgres', 'service_role=X/postgres'];
    assertEquals((await q(stmt('SELECT proname, prosecdef'))).map((r: Row) => [r.proname, r.prosecdef, r.provolatile, r.proconfig, r.proacl]), [
      ['market_session_status', false, 's', pin, authSvc],
      ['trading_schedule_in_force_touch', false, 'v', pin, ['postgres=X/postgres']],
      ['trading_window_bounds', false, 's', pin, authSvc],
      ['trading_window_status', false, 's', pin, authSvc],
    ]);
    const cons = Object.fromEntries((await q(stmt('SELECT conname'))).map((r: Row) => [r.conname, r.def]));
    assertEquals(cons.trading_schedule_in_force_price_ready_fkey, 'FOREIGN KEY (schedule, price_ready) REFERENCES trading_schedules(name, price_ready)');
    assertEquals(cons.trading_schedule_in_force_price_ready_check, 'CHECK (price_ready)');
    assertEquals(cons.trading_schedule_in_force_id_check, 'CHECK (id)');
    assertEquals(cons.trading_schedules_name_price_ready_key, 'UNIQUE (name, price_ready)');
    assert(String(cons.trading_schedules_times_iff_own_hours).includes('follows_scored_day'));
    assertEquals(Object.keys(cons).length, 7);
    assertEquals((await q(stmt('SELECT schedule, price_ready, changed_at'))).map((r: Row) => r.schedule), ['regular']);
    assertEquals((await q(stmt('SELECT name, follows_scored_day'))).map((r: Row) => [r.name, r.price_ready]), [['regular', true], ['extended', false]]);
    const [f] = await q(stmt('SELECT w.*,'));
    assertEquals([f.schedule, f.same_as_wrapper], ['regular', true]);

    const start = checks.indexOf('do $$');
    const block = checks.slice(start, checks.indexOf('end $$;', start) + 'end $$;'.length);
    assert(block.includes(LEGACY_BODY), 'the effect block compares against the same verbatim old body');
    const r = await refusal(() => db.exec(block));
    assert(r.message.startsWith('TRADING SCHEDULE EFFECT TEST: PASS'), r.message);
    assertEquals((await q(`select schedule from trading_schedule_in_force`)), [{ schedule: 'regular' }], 'rolled back');
    assertEquals((await one(`select count(*)::int n from pg_proc where proname = 'legacy_market_session_status'`)).n, 0, 'no temp function left');
    console.log(r.message);
  });

  await db.close();
}

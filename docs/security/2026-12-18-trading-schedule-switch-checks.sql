-- Post-push checks for 20261218000000_trading_schedule_switch.sql (the trading-hours switch,
-- pull request 1; docs/plans/2026-12-02-market-hours-switch-build-spec.md section 2). Run in the
-- Supabase SQL editor AFTER the real `supabase db push` and BEFORE the record-trade deploy (spec 2f),
-- then section F and G again after the deploy. Submit each statement on its own. All are read-only:
-- the effect block (G) ALWAYS ends in RAISE, so the temporary reference function it creates and the
-- switch it tries roll back. supabase/tests/trading_schedule_switch.pglite.test.ts runs A-G on the
-- full migration chain.

-- A. The two tables: RLS on, authenticated may only read, anon nothing. EXPECT two rows:
--    trading_schedules         | rls t | anon_any f | auth_select t | auth_write f | same_acl_as_market_calendar t
--    trading_schedule_in_force | rls t | anon_any f | auth_select t | auth_write f | same_acl_as_market_calendar t
--  (the ACL equals market_calendar's: {postgres=arwdDxtm/postgres,authenticated=r/postgres,
--  service_role=arwdDxtm/postgres}; service_role keeps Supabase's default ALL as on every table here.)
SELECT c.relname,
       c.relrowsecurity AS rls,
       (has_table_privilege('anon', c.oid, 'SELECT') OR has_table_privilege('anon', c.oid, 'INSERT')
        OR has_table_privilege('anon', c.oid, 'UPDATE') OR has_table_privilege('anon', c.oid, 'DELETE')
        OR has_table_privilege('anon', c.oid, 'TRUNCATE') OR has_table_privilege('anon', c.oid, 'REFERENCES')
        OR has_table_privilege('anon', c.oid, 'TRIGGER')) AS anon_any,
       has_table_privilege('authenticated', c.oid, 'SELECT') AS auth_select,
       (has_table_privilege('authenticated', c.oid, 'INSERT') OR has_table_privilege('authenticated', c.oid, 'UPDATE')
        OR has_table_privilege('authenticated', c.oid, 'DELETE') OR has_table_privilege('authenticated', c.oid, 'TRUNCATE')
        OR has_table_privilege('authenticated', c.oid, 'REFERENCES') OR has_table_privilege('authenticated', c.oid, 'TRIGGER')) AS auth_write,
       c.relacl::text = (SELECT relacl::text FROM pg_class WHERE oid = 'public.market_calendar'::regclass) AS same_acl_as_market_calendar
  FROM pg_class c
 WHERE c.oid IN ('public.trading_schedules'::regclass, 'public.trading_schedule_in_force'::regclass)
 ORDER BY c.relname DESC;

-- B. The policies. EXPECT exactly two rows, both SELECT for {authenticated} using true:
--    trading_schedule_in_force | trading_schedule_in_force_select_authenticated | SELECT | {authenticated} | true
--    trading_schedules         | trading_schedules_select_authenticated         | SELECT | {authenticated} | true
SELECT tablename, policyname, cmd, roles, qual, with_check
  FROM pg_policies
 WHERE schemaname = 'public' AND tablename IN ('trading_schedules', 'trading_schedule_in_force')
 ORDER BY tablename, policyname;

-- C. The functions (CLAUDE.md: proacl, never the migration's word). EXPECT four rows:
--    market_session_status           | f | s | {"search_path=public, pg_temp"} | {postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
--    trading_schedule_in_force_touch | f | v | {"search_path=public, pg_temp"} | {postgres=X/postgres}
--    trading_window_bounds           | f | s | {"search_path=public, pg_temp"} | {postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
--    trading_window_status           | f | s | {"search_path=public, pg_temp"} | {postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}
--  i.e. no anon entry and no PUBLIC entry (one starting "="); market_session_status exactly as before
--  the push (CREATE OR REPLACE keeps its ACL). One overload each.
SELECT proname, prosecdef, provolatile, proconfig, proacl
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public'
   AND proname IN ('market_session_status', 'trading_window_status', 'trading_window_bounds', 'trading_schedule_in_force_touch')
 ORDER BY proname;

-- D. The constraints, the price condition among them. EXPECT:
--    trading_schedule_in_force_id_check          | CHECK (id)
--    trading_schedule_in_force_pkey              | PRIMARY KEY (id)
--    trading_schedule_in_force_price_ready_check | CHECK (price_ready)
--    trading_schedule_in_force_price_ready_fkey  | FOREIGN KEY (schedule, price_ready) REFERENCES trading_schedules(name, price_ready)
--    trading_schedules_name_price_ready_key      | UNIQUE (name, price_ready)
--    trading_schedules_pkey                      | PRIMARY KEY (name)
--    trading_schedules_times_iff_own_hours       | CHECK (...follows_scored_day...)
SELECT conname, pg_get_constraintdef(oid) AS def
  FROM pg_constraint
 WHERE conrelid IN ('public.trading_schedules'::regclass, 'public.trading_schedule_in_force'::regclass)
 ORDER BY conname;

-- E. The data. EXPECT the in-force row naming `regular`, and the two schedules:
--    regular  | t | null  | null  | null  | t
--    extended | f | 21:00 | 20:00 | 17:00 | f      (price_ready FALSE: the switch to it is refused)
SELECT schedule, price_ready, changed_at FROM public.trading_schedule_in_force;
SELECT name, follows_scored_day, open_prev_day_et, close_et, early_close_et, price_ready
  FROM public.trading_schedules ORDER BY follows_scored_day DESC, name;

-- F. The answer now. EXPECT one row: schedule regular, and the first eight columns equal to
--    market_session_status() (same_as_wrapper t). Outside trading hours: status closed.
SELECT w.*, (w.status, w.reason, w.session_open_at, w.session_close_at, w.next_open_at, w.next_open_et, w.coverage_through)
            IS NOT DISTINCT FROM
            (m.status, m.reason, m.session_open_at, m.session_close_at, m.next_open_at, m.next_open_et, m.coverage_through)
            AS same_as_wrapper
  FROM public.trading_window_status() w, public.market_session_status() m;

-- G. EFFECT BLOCK. On prod's own calendar, compares market_session_status against the OLD body
--    (20261005000002, verbatim, as a temporary function) at now() and at every open and close +-1 s,
--    and at midnight and noon of every day from 3 days before coverage to 3 days after. EXPECTS them
--    equal everywhere except exactly at each close instant (build spec 2c: closed now, open before),
--    where the new answer is closed / after_hours. Then tries the switch to `extended` and expects the
--    foreign key to refuse it. The verdict is the error text: 'TRADING SCHEDULE EFFECT TEST: PASS ...'.
do $$
declare
  v_instants int;
  v_closes   int;
  v_diff     int;
  v_bad      int;
  v_now_eq   boolean;
  v_sched    text;
  v_refused  boolean := false;
begin
  create function pg_temp.legacy_market_session_status(p_now timestamptz default now())
  returns table (
    status text, reason text, session_open_at timestamptz, session_close_at timestamptz,
    next_open_at timestamptz, next_open_et text, coverage_through date, as_of timestamptz
  )
  language plpgsql
  stable
  security invoker
  set search_path = public, pg_temp
  as $legacy$
declare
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
end;
$legacy$;

  create temporary table trading_schedule_effect_instants on commit drop as
  select distinct ts from (
    select ((d::date + t) at time zone 'America/New_York') as ts
      from public.market_calendar_coverage c,
           generate_series(c.covered_from - 3, c.covered_through + 3, interval '1 day') d,
           unnest(array[time '00:00', time '12:00']) t
    union all
    select ((mc.session_date + x.t) at time zone 'America/New_York') + o * interval '1 second'
      from public.market_calendar mc,
           lateral (values (mc.open_et), (mc.close_et)) x(t),
           unnest(array[-1, 0, 1]) o
  ) s;
  select count(*) into v_instants from trading_schedule_effect_instants;

  select count(*) into v_closes
    from public.market_calendar mc, public.market_calendar_coverage c
   where mc.session_date between c.covered_from and c.covered_through;

  -- Every differing instant must be a close instant, answered closed / after_hours by the new body.
  select count(*), count(*) filter (where not (
           n.status = 'closed' and n.reason = 'after_hours' and o.status = 'open'
           and exists (select 1 from public.market_calendar mc
                        where ((mc.session_date + mc.close_et) at time zone 'America/New_York') = i.ts)))
    into v_diff, v_bad
    from trading_schedule_effect_instants i,
         lateral pg_temp.legacy_market_session_status(i.ts) o,
         lateral public.market_session_status(i.ts) n
   where row_to_json(o)::text is distinct from row_to_json(n)::text;

  select row_to_json(o)::text is not distinct from row_to_json(n)::text into v_now_eq
    from pg_temp.legacy_market_session_status(now()) o, public.market_session_status(now()) n;

  select w.schedule into v_sched from public.trading_window_status() w;

  begin
    update public.trading_schedule_in_force set schedule = 'extended';
  exception when foreign_key_violation then
    v_refused := true;
  end;

  if v_bad <> 0 or v_diff <> v_closes or not v_now_eq or v_sched is distinct from 'regular' or not v_refused or v_instants < 100 then
    raise exception 'TRADING SCHEDULE EFFECT TEST: FAIL (instants %, closes %, differing %, differing NOT at a close %, now equal %, schedule %, switch to extended refused %)',
      v_instants, v_closes, v_diff, v_bad, v_now_eq, v_sched, v_refused;
  end if;
  raise exception 'TRADING SCHEDULE EFFECT TEST: PASS (% instants compared; % differ, each a close instant, of % closes; now equal; schedule regular; switch to extended refused)',
    v_instants, v_diff, v_closes;
end $$;

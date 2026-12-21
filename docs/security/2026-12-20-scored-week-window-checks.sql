-- ============================================================================
-- SCORED WEEK FOLLOWS THE WINDOW: CHECKS AND EFFECT TEST
-- (supabase/migrations/20261220000000_trading_calendar_windows.sql and
--  20261220000001_weekly_cron_window_firings.sql, branch feat/hours-switch-pr3;
--  build spec docs/plans/2026-12-02-market-hours-switch-build-spec.md section 4)
--
-- Run in the Supabase SQL editor AFTER `db push` of both files. Everything here
-- is read-only: two plain SELECTs, then ONE DO block that changes nothing and
-- ends in a deliberate RAISE EXCEPTION, whose message is the result (the editor
-- shows only that). Never add a `commit`.
--
-- supabase/tests/scored_week_window.pglite.test.ts runs this file on the whole
-- migration chain, so the expected output below is tested, not hoped for.
-- ============================================================================

-- 1. Grants. Expected: exactly one row,
--      proname = trading_calendar_windows, proacl = {postgres=X/postgres,service_role=X/postgres},
--      prosecdef = false, proconfig = {"search_path=public, pg_temp"}.
--    After 20261221500000 is applied the list also ends in authenticated=X/postgres (the app
--    reads the windows). An anon= entry, or a bare =X/postgres (PUBLIC), is a FAIL.
SELECT proname, proacl, prosecdef, proconfig
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public' AND proname = 'trading_calendar_windows';

-- 2. The window cron jobs. Expected: four rows, active = true, schedules
--      process-weekly-matchups-window   45 0,1 * * 6
--      snapshot-week-end-window         25 0,1 * * 6
--      snapshot-week-start-1505z        5 15 * * 1,2
--      snapshot-week-start-window       25 1,2 * * 1,2
--    (the three -window jobs moved 20 minutes later by 20261231000000_price_cron_window_timing.sql,
--     which also added snapshot-week-start-1505z; before it they were 25 0,1 * * 6, 5 0,1 * * 6 and
--     5 1,2 * * 1,2)
--    each command a net.http_post to its function with the apikey read from
--    vault.decrypted_secrets and timeout_milliseconds := 180000.
SELECT jobname, schedule, active, command
  FROM cron.job
 WHERE jobname IN ('snapshot-week-start-window', 'snapshot-week-end-window', 'process-weekly-matchups-window',
                   'snapshot-week-start-1505z')
 ORDER BY jobname;

-- 3. EFFECT TEST. Expected: an ERROR whose message begins
--      SCORED WEEK EFFECT TEST: PASS
--    followed by one line per case, all PASS:
--      A  grants: service_role executes; anon and PUBLIC do not
--      B  anon calling trading_calendar_windows() -> 42501 permission denied
--      C  the schedule in force is `regular`
--      D  under regular, every covered day's window = its own open_et .. close_et (ET)
--      E  no covered day has a null window; one row per market_calendar day
--      F  the four window firings (three moved + 15:05Z): live, active, on schedule, timeout, vault apikey, no key literal
--      G  today's six weekly jobs are untouched (same schedules, still active)
--      H  every row names the schedule in force (`regular`), read in the same statement
do $effect$
declare
  orig    text := current_user;
  out     text := '';
  ok_all  boolean := true;
  n       bigint;
  m       bigint;
  pass    boolean;
  code    text;
  msg     text;
begin
  -- A. Grants.
  pass := has_function_privilege('service_role', 'public.trading_calendar_windows()', 'execute')
      and not has_function_privilege('anon', 'public.trading_calendar_windows()', 'execute')
      and not exists (
        select 1 from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace,
                      aclexplode(p.proacl) a
         where ns.nspname = 'public' and p.proname = 'trading_calendar_windows' and a.grantee = 0);
  out := out || E'\n  A  grants (service_role yes, anon and PUBLIC no): ' || case when pass then 'PASS' else 'FAIL' end;
  ok_all := ok_all and pass;

  -- B. anon is refused by the grant. Role switch outside the inner block, restored after.
  code := null;
  perform set_config('role', 'anon', true);
  begin
    perform count(*) from public.trading_calendar_windows();
  exception when others then
    get stacked diagnostics code = returned_sqlstate, msg = message_text;
  end;
  perform set_config('role', orig, true);
  pass := code = '42501' and coalesce(msg, '') like 'permission denied for function%';
  out := out || E'\n  B  anon refused (42501): ' || case when pass then 'PASS' else 'FAIL (' || coalesce(code, 'no error') || ')' end;
  ok_all := ok_all and pass;

  -- C. The schedule in force.
  pass := (select schedule from public.trading_schedule_in_force) = 'regular';
  out := out || E'\n  C  schedule in force = regular: ' || case when pass then 'PASS' else 'FAIL' end;
  ok_all := ok_all and pass;

  -- D. Under regular a covered day's window is its own session, in New York time.
  select count(*) into n
    from public.trading_calendar_windows() w, public.market_calendar_coverage c
   where w.session_date between c.covered_from and c.covered_through
     and (w.opens_at is distinct from (w.session_date + w.open_et) at time zone 'America/New_York'
       or w.closes_at is distinct from (w.session_date + w.close_et) at time zone 'America/New_York');
  pass := n = 0;
  out := out || E'\n  D  regular window = open_et .. close_et: ' || case when pass then 'PASS' else 'FAIL (' || n || ' days differ)' end;
  ok_all := ok_all and pass;

  -- E. No covered day is unjudgeable, and nothing is lost or doubled in the join.
  select count(*) into n
    from public.trading_calendar_windows() w, public.market_calendar_coverage c
   where w.session_date between c.covered_from and c.covered_through
     and (w.opens_at is null or w.closes_at is null);
  select (select count(*) from public.trading_calendar_windows()) - (select count(*) from public.market_calendar) into m;
  pass := n = 0 and m = 0;
  out := out || E'\n  E  covered days all have a window, one row per day: ' || case when pass then 'PASS' else 'FAIL (' || n || ' null, ' || m || ' row difference)' end;
  ok_all := ok_all and pass;

  -- F. The window firings.
  select count(*) into n
    from cron.job j
    join (values
      ('snapshot-week-start-window', '25 1,2 * * 1,2', '/functions/v1/snapshot-week-start'''),
      ('snapshot-week-end-window', '25 0,1 * * 6', '/functions/v1/snapshot-week-end'''),
      ('process-weekly-matchups-window', '45 0,1 * * 6', '/functions/v1/process-week-results'''),
      ('snapshot-week-start-1505z', '5 15 * * 1,2', '/functions/v1/snapshot-week-start''')
    ) as e(jobname, schedule, url) on e.jobname = j.jobname
   where j.schedule = e.schedule and j.active
     and position(e.url in j.command) > 0
     and j.command like '%timeout_milliseconds := 180000%'
     and j.command like '%vault.decrypted_secrets%'
     and j.command not like '%eyJ%' and j.command not like '%sb_secret_%' and j.command not like '%Bearer%';
  pass := n = 4;
  out := out || E'\n  F  window firings (4): ' || case when pass then 'PASS' else 'FAIL (' || n || ' of 4)' end;
  ok_all := ok_all and pass;

  -- G. Today's weekly jobs, untouched.
  select count(*) into n
    from cron.job j
    join (values
      ('snapshot-week-start', '35 14 * * 1,2'),
      ('snapshot-week-end', '5 21 * * 5'),
      ('snapshot-week-end-heal', '30 15 * * 1,2'),
      ('process-weekly-matchups', '15 21 * * 5'),
      ('process-weekly-matchups-heal-2200z', '0 22 * * 5'),
      ('process-weekly-matchups-heal-sat', '0 15 * * 6')
    ) as e(jobname, schedule) on e.jobname = j.jobname
   where j.schedule = e.schedule and j.active;
  pass := n = 6;
  out := out || E'\n  G  today''s six weekly jobs untouched: ' || case when pass then 'PASS' else 'FAIL (' || n || ' of 6)' end;
  ok_all := ok_all and pass;

  -- H. The schedule's name comes with the windows (the snapshot jobs key the stale-window rule on it).
  select count(*) into n from public.trading_calendar_windows() w
   where w.schedule is distinct from (select schedule from public.trading_schedule_in_force);
  pass := n = 0 and exists (select 1 from public.trading_calendar_windows() w where w.schedule = 'regular');
  out := out || E'\n  H  every row names the schedule in force: ' || case when pass then 'PASS' else 'FAIL (' || n || ' rows differ)' end;
  ok_all := ok_all and pass;

  raise exception 'SCORED WEEK EFFECT TEST: %', (case when ok_all then 'PASS' else 'FAIL' end) || out;
end
$effect$;

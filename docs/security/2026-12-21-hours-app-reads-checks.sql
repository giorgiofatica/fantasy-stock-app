-- ============================================================================
-- THE APP'S TWO MARKET-HOURS READS: CHECKS AND EFFECT TEST
-- (supabase/migrations/20261221500000_hours_app_reads.sql, branch feat/hours-app-ws4)
--
-- Run in the Supabase SQL editor AFTER `db push`. Everything here is read-only:
-- one plain SELECT, then ONE DO block that changes nothing and ends in a
-- deliberate RAISE EXCEPTION, whose message is the result (the editor shows only
-- that). Never add a `commit`.
--
-- supabase/tests/hours_app_reads.pglite.test.ts runs this file on the whole
-- migration chain, so the expected output below is tested, not hoped for.
-- ============================================================================

-- 1. Grants. Expected: exactly two rows,
--      get_claims_report_days    {postgres=X/postgres,authenticated=X/postgres}                       prosecdef = true
--      trading_calendar_windows  {postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres} prosecdef = false
--    An anon= entry, or a bare =X/postgres (PUBLIC), on either is a FAIL; so is a
--    service_role= entry on get_claims_report_days.
SELECT proname, proacl, prosecdef, proconfig
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public' AND proname IN ('trading_calendar_windows', 'get_claims_report_days')
 ORDER BY proname;

-- 2. EFFECT TEST. Expected: an ERROR whose message begins
--      HOURS APP READS EFFECT TEST: PASS
--    followed by one line per case, all PASS.
do $effect$
declare
  orig    text := current_user;
  out     text := '';
  ok_all  boolean := true;
  n       bigint;
  m       bigint;
  pass    boolean;
  code    text;
begin
  -- A. A signed-in player reads one window row per trading day.
  select count(*) into m from public.market_calendar;
  code := null;
  perform set_config('role', 'authenticated', true);
  begin
    select count(*) into n from public.trading_calendar_windows();
  exception when others then
    get stacked diagnostics code = returned_sqlstate;
  end;
  perform set_config('role', orig, true);
  pass := code is null and n = m;
  out := out || E'\n  A  authenticated reads every trading day: '
             || case when pass then 'PASS (' || n || ' rows)' else 'FAIL (' || coalesce(code, n || ' of ' || m) || ')' end;
  ok_all := ok_all and pass;

  -- B. anon is refused both.
  n := 0;
  perform set_config('role', 'anon', true);
  begin
    perform count(*) from public.trading_calendar_windows();
  exception when insufficient_privilege then
    n := n + 1;
  end;
  begin
    perform count(*) from public.get_claims_report_days('00000000-0000-0000-0000-000000000000');
  exception when insufficient_privilege then
    n := n + 1;
  end;
  perform set_config('role', orig, true);
  pass := n = 2;
  out := out || E'\n  B  anon refused both (42501): ' || case when pass then 'PASS' else 'FAIL (' || n || ' of 2)' end;
  ok_all := ok_all and pass;

  -- C. The report days: the new column is there, and a caller with no seat reads nothing.
  code := null;
  perform set_config('role', 'authenticated', true);
  begin
    select count(filled_at) + count(run_date) into n
      from public.get_claims_report_days('00000000-0000-0000-0000-000000000000');
  exception when others then
    get stacked diagnostics code = returned_sqlstate;
  end;
  perform set_config('role', orig, true);
  pass := code is null and n = 0;
  out := out || E'\n  C  report days answer (run_date, filled_at), none without a seat: '
             || case when pass then 'PASS' else 'FAIL (' || coalesce(code, n::text) || ')' end;
  ok_all := ok_all and pass;

  -- D. Every won claim's day carries a fill time (resolved_at is never null on an ended claim).
  select count(*) into n from public.claims where status = 'won' and resolved_at is null;
  pass := n = 0;
  out := out || E'\n  D  no won claim without a fill time: ' || case when pass then 'PASS' else 'FAIL (' || n || ')' end;
  ok_all := ok_all and pass;

  raise exception 'HOURS APP READS EFFECT TEST: %', (case when ok_all then 'PASS' else 'FAIL' end) || out;
end
$effect$;

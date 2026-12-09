-- ============================================================================
-- CLAIMS FIX THEMSELVES, WORKSTREAM 2 PART A: CHECKS AND EFFECT TEST
-- (supabase/migrations/20261224000000_claims_run_check_and_move.sql,
--  branch feat/claims-run-check-and-move)
--
-- Run in the Supabase SQL editor AFTER `db push` (pushed while the market is
-- CLOSED), ONE STATEMENT AT A TIME: the editor shows only the last statement's
-- result, and statement 5 always ends in an error. Statements 1 to 4 are plain SELECTs. Statement 5 is ONE DO block
-- that ends in a deliberate RAISE EXCEPTION, whose message is the result (the
-- editor shows only that); the exception rolls back everything the block did,
-- so it changes nothing. Never add a `commit`.
--
-- supabase/tests/claims_run_check_and_move.pglite.test.ts runs this file on the
-- whole migration chain, so the expected output below is tested, not hoped for.
-- ============================================================================

-- 1. Grants. Expected: exactly ten rows. The nine new functions each
--      proacl = {postgres=X/postgres}       (no anon=, authenticated=, service_role=, no bare =X)
--    and claims_run_state, re-created, still
--      proacl = {postgres=X/postgres,service_role=X/postgres}
--    prosecdef: true for _claims_move_league, _claims_repair_settle, claims_move_unrun,
--    claims_move_unrun_league, claims_run_check, claims_run_state; false for the four pure reads.
--    Every row's proconfig = {"search_path=public, pg_temp"}.
SELECT proname, proacl, prosecdef, provolatile, proconfig
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public'
   AND proname IN ('_claims_move_rule', '_claims_day_after', '_claims_move_league', 'claims_move_unrun',
                   'claims_move_unrun_league', '_claims_run_late_leagues', '_claims_repair_settle',
                   '_claims_post_due', 'claims_run_check', 'claims_run_state')
 ORDER BY proname;

-- 2. The log table. Expected: one row, rls = true, policies = 0, api_grants = 0
--    (no privilege on the table or its sequence for PUBLIC, anon, authenticated or service_role).
--    Read from relacl itself, not information_schema (which hides grants made by another grantor).
SELECT c.relname,
       c.relrowsecurity AS rls,
       (SELECT count(*) FROM pg_policies pp WHERE pp.schemaname = 'public' AND pp.tablename = c.relname) AS policies,
       (SELECT count(*) FROM pg_class x, aclexplode(x.relacl) a
         WHERE x.relnamespace = c.relnamespace AND x.relname IN ('repair_log', 'repair_log_id_seq')
           AND (a.grantee = 0 OR a.grantee IN (SELECT r.oid FROM pg_roles r
                                                WHERE r.rolname IN ('anon', 'authenticated', 'service_role')))) AS api_grants
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'public' AND c.relname = 'repair_log';

-- 3. The crons, by data. Expected: three rows, all schedule '* * * * *', active = true:
--      claims_move_unrun   posts = false  timeout = false  vault_key = false  (database only)
--      claims_run          posts = true   timeout = true   vault_key = true   (unchanged)
--      claims_run_check    posts = true   timeout = true   vault_key = true
--    no_literal_key = true on all three (a 'sb_secret_' or JWT-shaped value is a FAIL: rotate first).
SELECT jobname, schedule, active,
       command ~ 'net\.http_post' AS posts,
       command ~ 'timeout_milliseconds\s*:=\s*180000' AS timeout,
       command ~ 'decrypted_secrets' AND command ~ '''cron_apikey''' AS vault_key,
       command !~ '(sb_secret_|eyJ[A-Za-z0-9_-]{10,})' AS no_literal_key
  FROM cron.job
 WHERE jobname IN ('claims_move_unrun', 'claims_run', 'claims_run_check')
 ORDER BY jobname;

-- 4. The log. Expected right after the push: NO rows (or claims_moved rows only, if a pending claim
--    was already stranded on a past day when the first cron minute ran). Later, one row per repair:
--    a claims_run_late row with worked = true is a late run that then happened; worked = false is
--    a day whose claims were moved on; claims_moved rows are always worked = true. A
--    claims_move_failed row (always worked = false; detail.error says why) is a league the move
--    could not repair: look at it the same day. posts (claims_run_late only): the posts to
--    claims-run, one in the first late minute and one every 5 minutes while still late; more than
--    one per league means the first post did not get the run done.
SELECT kind, trading_day, count(*) AS leagues,
       count(*) FILTER (WHERE worked) AS worked_true,
       count(*) FILTER (WHERE NOT worked) AS worked_false,
       count(*) FILTER (WHERE worked IS NULL) AS worked_unknown,
       sum((detail ->> 'posts')::integer) AS posts
  FROM public.repair_log
 GROUP BY kind, trading_day
 ORDER BY trading_day DESC, kind;

-- 5. EFFECT TEST. RUN IT WHILE THE MARKET IS CLOSED: case E calls the real move and check, which take
--    the claims run's lock and row locks on any league with claims to move until the block ends (all
--    rolled back), and would hold up a run's commit for that long during an open window.
--    Expected: an ERROR whose message begins
--      CLAIMS RUN CHECK AND MOVE EFFECT TEST: PASS
--    followed by one line per case, all PASS. C and D read live data: in the minute right after a
--    close or after open + 15 minutes, the crons may not have run yet; run it again a minute later.
do $effect$
declare
  out     text := '';
  ok_all  boolean := true;
  pass    boolean;
  r       record;
  st      record;
  d1      date := date '2030-01-07';
  d2      date := date '2030-01-08';
  v_day   date;
  v_next  date;
  v_close timestamptz;
  n       bigint;
  j       jsonb;
begin
  -- A. The move's rule, its whole truth table (pure: no data read).
  pass := true;
  for r in
    select * from (values
      ('closed',  null::date, d2,   null::date, false, d2,   d2),    -- closed: to the next trading day
      ('closed',  null::date, null, null::date, false, null, null),  -- closed, no next day: nothing
      ('open',    d1,         null, d2,         false, d1,   d1),    -- open T, not run: to T
      ('open',    d1,         null, d2,         true,  d1,   d2),    -- open T, run: to the day after
      ('open',    d1,         null, null::date, true,  d1,   null),  -- open T, run, no day after: nothing
      ('unknown', null::date, null, null::date, false, null, null),  -- unknown: nothing
      (null,      null::date, null, null::date, false, null, null)   -- unreadable: nothing
    ) t(status, tday, nday, after, ran, want_before, want_to)
  loop
    select m.move_before, m.move_to into st
      from public._claims_move_rule(r.status, r.tday, r.nday, r.after, r.ran) m;
    if st.move_before is distinct from r.want_before or st.move_to is distinct from r.want_to then
      pass := false;
    end if;
  end loop;
  out := out || E'\n  A  the move''s rule (7 cases): ' || case when pass then 'PASS' else 'FAIL' end;
  ok_all := ok_all and pass;

  -- B. The day after a window is the next trading day with a window, read at that window's close.
  select s.status, s.trading_day, s.next_trading_day into st from public.trading_window_status(now()) s;
  v_day := coalesce(st.trading_day, st.next_trading_day);
  select b.closes_at into v_close from public.trading_window_bounds(v_day) b;
  select min(mc.session_date) into v_next
    from public.market_calendar mc, lateral public.trading_window_bounds(mc.session_date) b
   where mc.session_date > v_day and b.opens_at is not null;
  pass := v_day is not null and v_close is not null and public._claims_day_after(v_close) is not distinct from v_next;
  out := out || E'\n  B  the day after ' || coalesce(v_day::text, '?') || ' is ' || coalesce(v_next::text, 'beyond coverage') || ': '
             || case when pass then 'PASS' else 'FAIL (' || coalesce(public._claims_day_after(v_close)::text, 'null') || ')' end;
  ok_all := ok_all and pass;

  -- C. By data: no pending claim waits on a day the move should have taken it from.
  select s.status, s.trading_day, s.next_trading_day into st from public.trading_window_status(now()) s;
  select m.move_before into v_day from public._claims_move_rule(st.status, st.trading_day, st.next_trading_day, null, false) m;
  select count(*) into n from public.claims c where c.status = 'pending' and c.run_date < v_day;
  pass := n = 0;
  out := out || E'\n  C  no pending claim dated before ' || coalesce(v_day::text, '(status ' || coalesce(st.status, 'null') || ')')
             || ': ' || case when pass then 'PASS' else 'FAIL (' || n || ' claims)' end;
  ok_all := ok_all and pass;

  -- D. By data: every league late right now already has its log row.
  select count(*) into n
    from public._claims_run_late_leagues(now()) l
   where not exists (select 1 from public.repair_log g
                      where g.kind = 'claims_run_late' and g.league_id = l.league_id and g.trading_day = l.trading_day);
  pass := n = 0;
  out := out || E'\n  D  every late league is logged: ' || case when pass then 'PASS' else 'FAIL (' || n || ' not logged)' end;
  ok_all := ok_all and pass;

  -- E. Both crons' functions run end to end here (PL/pgSQL resolves names only when a line runs). Any
  --    write they make is rolled back by the RAISE below.
  j := public.claims_move_unrun(now());
  n := public.claims_run_check(now());
  pass := jsonb_typeof(j -> 'failed') = 'array' and jsonb_array_length(j -> 'failed') = 0;
  -- (n, the late leagues due a post this minute, is reported, not judged: D judges lateness.)
  out := out || E'\n  E  the move and the check run, no league failed: '
             || case when pass then 'PASS (moved ' || (j ->> 'moved') || ', due a post ' || n || ')' else 'FAIL (' || j::text || ')' end;
  ok_all := ok_all and pass;

  -- F. The run's read moves its league first (the body names the move before the order fill).
  select strpos(d, 'claims_move_unrun_league(') > 0 and strpos(d, 'claims_move_unrun_league(') < strpos(d, '_waiver_order_fill(')
    into pass
    from (select pg_get_functiondef('public.claims_run_state(uuid, date)'::regprocedure) d) x;
  out := out || E'\n  F  claims_run_state moves its league before it reads: ' || case when pass then 'PASS' else 'FAIL' end;
  ok_all := ok_all and pass;

  raise exception 'CLAIMS RUN CHECK AND MOVE EFFECT TEST: %', (case when ok_all then 'PASS' else 'FAIL' end) || out;
end
$effect$;

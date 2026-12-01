-- Checks for the crests server, 20261216000000 - 20261216000008 (docs/plans/2026-11-25-crests.md, workstream 3).
-- Run in the Supabase SQL editor; submit each statement on its own. The checks only read. The effect block
-- WRITES fixtures (five auth.users rows, their profiles and crests, a league) and ALWAYS ends in RAISE, so
-- all of it rolls back: run it as ONE statement, never edited or split (a client that auto-commits pieces of
-- it would keep the fixtures). Afterwards, EXPECT 0 from:
--   select count(*) from auth.users where raw_user_meta_data ->> 'username' ~ '^fx[pqrsx]2?_';
-- supabase/tests/crests_checks_sql.pglite.test.ts runs this whole file on the migration chain and requires
-- every EXPECT below and the effect block's PASS.

-- ============================================================================================
-- PRE-PUSH (run BEFORE `supabase db push`, on today's schema)
-- ============================================================================================

-- P1. Takeovers whose time would be unknown. A league with more accepted takeover codes than
--     seat_taken_over notices has lost the notice of a takeover (the commissioner who received it
--     deleted their account). The accepted code names only the OLD seat id, so the backfill finds
--     the seat from the record (an account created after the seat's joined_at); if it cannot, every
--     seat that could be it counts only from the day of the push (ruling 1: an unknown time is never
--     "always theirs"), and every other manager is untouched. Each such seat is reported in every run
--     as unattributed_takeover (E3).
--     EXPECT zero rows. Any row: tell the Orchestrator before pushing, with the league; nothing is
--     wrong, but some manager there may lose crests for what happened before the push.
SELECT l.id AS league_id, l.name,
       (SELECT count(*) FROM public.league_invites i
         WHERE i.league_id = l.id AND i.kind = 'takeover' AND i.status = 'accepted') AS accepted_takeovers,
       (SELECT count(*) FROM public.league_notifications n
         WHERE n.league_id = l.id AND n.kind = 'seat_taken_over') AS notices
  FROM public.leagues l
 WHERE (SELECT count(*) FROM public.league_invites i
         WHERE i.league_id = l.id AND i.kind = 'takeover' AND i.status = 'accepted')
     > (SELECT count(DISTINCT lower(n.subject_user_id)) FROM public.league_notifications n
         WHERE n.league_id = l.id AND n.kind = 'seat_taken_over');

-- P0. In /Users/giorgio/fantasy-stock/local/deploy (refreshed to origin/main), `supabase db push --dry-run`.
--     EXPECT exactly the nine 20261216* files, 20261216000000_crests_tables.sql through
--     20261216000008_crests_backfill_and_schedule.sql, and nothing else. Anything else listed: stop.

-- P2. (Information.) Completed seasons the real-season guard will skip: not the league row's own
--     season, or no scored final whose winner is the stored champion. The second report expects the
--     three hand-written seasons of the "Test" league (numbers 0, -1, -2) here, and nothing else.
SELECT s.league_id, s.season_number, l.season_number AS league_season, s.champion_user_id
  FROM public.league_seasons s JOIN public.leagues l ON l.id = s.league_id
 WHERE s.completed_at IS NOT NULL
   AND (s.season_number <> l.season_number
        OR NOT EXISTS (SELECT 1 FROM public.matchups m
                        WHERE m.league_id = s.league_id AND m.is_playoff IS TRUE AND m.bracket_position = 0
                          AND m.team1_gain IS NOT NULL
                          AND lower(m.winner_user_id) = lower(s.champion_user_id)
                          AND m.playoff_round_number = (SELECT max(m2.playoff_round_number) FROM public.matchups m2
                                                         WHERE m2.league_id = s.league_id AND m2.is_playoff IS TRUE)))
 ORDER BY 1, 2;

-- ============================================================================================
-- POST-PUSH (after the real `supabase db push`; then wait for the first sweep, :x4 past the hour)
-- ============================================================================================

-- A. The migrations' files, by the database's record (CLAUDE.md: schema_migrations is deploy truth).
--    EXPECT nine rows, 20261216000000 .. 20261216000008.
SELECT version FROM supabase_migrations.schema_migrations WHERE version LIKE '20261216%' ORDER BY 1;

-- B. Function grants AS AN ASSERTION (proacl, never the migration's word). EXPECT zero rows: each
--    function exists once, is definer (the guard alone is invoker), pins its search_path, and its ACL is
--    exactly the expected one (owner only, or owner + authenticated).
SELECT e.sig, e.want, p.proacl::text AS got, p.prosecdef, p.proconfig
  FROM (VALUES
    ('crests_on_profile_insert()', '{postgres=X/postgres}', true),
    ('crests_on_league_insert()', '{postgres=X/postgres}', true),
    ('crests_on_seat_taken_over()', '{postgres=X/postgres}', true),
    ('crests_enqueue()', '{postgres=X/postgres}', true),
    ('user_profiles_guard_crest_columns()', '{postgres=X/postgres}', false),
    ('league_members_freeze_leaver()', '{postgres=X/postgres}', true),
    ('league_participant_mark(uuid,text)', '{postgres=X/postgres}', true),
    ('league_participant_display_name(uuid,text)', '{postgres=X/postgres}', true),
    ('league_participant_crest(uuid,text)', '{postgres=X/postgres}', true),
    ('_crest_league_unattributed(uuid)', '{postgres=X/postgres}', true),
    ('_crest_lost_takeovers(uuid)', '{postgres=X/postgres}', true),
    ('_crest_lost_takeover_candidates(uuid)', '{postgres=X/postgres}', true),
    ('_crest_resolve_unattributed(uuid,timestamp with time zone)', '{postgres=X/postgres}', true),
    ('_crest_earners(uuid)', '{postgres=X/postgres}', true),
    ('_crest_league_weeks(uuid)', '{postgres=X/postgres}', true),
    ('_crest_rank(uuid,integer)', '{postgres=X/postgres}', true),
    ('_crest_season(uuid)', '{postgres=X/postgres}', true),
    ('_crest_top_seed(uuid)', '{postgres=X/postgres}', true),
    ('award_crests(uuid,boolean)', '{postgres=X/postgres}', true),
    ('crest_award_sweep(integer,interval)', '{postgres=X/postgres}', true),
    ('get_my_crests()', '{postgres=X/postgres,authenticated=X/postgres}', true),
    ('get_unrevealed_crests()', '{postgres=X/postgres,authenticated=X/postgres}', true),
    ('mark_crests_revealed(text[])', '{postgres=X/postgres,authenticated=X/postgres}', true),
    ('set_worn_crest(text)', '{postgres=X/postgres,authenticated=X/postgres}', true),
    ('get_league_display_names(uuid)', '{postgres=X/postgres,authenticated=X/postgres}', true),
    ('get_home_summary()', '{postgres=X/postgres,authenticated=X/postgres}', true),
    ('get_season_result(uuid,uuid)', '{postgres=X/postgres,authenticated=X/postgres}', true),
    ('get_renewal_roster(uuid)', '{postgres=X/postgres,authenticated=X/postgres}', true),
    ('get_league_history(uuid)', '{postgres=X/postgres,authenticated=X/postgres}', true),
    ('get_season_matchups(uuid)', '{postgres=X/postgres,authenticated=X/postgres}', true),
    ('get_home_league(uuid)', '{postgres=X/postgres,authenticated=X/postgres}', true),
    -- SECURITY INVOKER in its source (20261113000000), unchanged: it reads names through the definer read above.
    ('get_portfolio_ledger(uuid)', '{postgres=X/postgres,authenticated=X/postgres}', false)
  ) AS e(sig, want, definer)
  LEFT JOIN pg_proc p ON p.oid = to_regprocedure('public.' || e.sig)
 WHERE p.oid IS NULL
    OR p.proacl::text IS DISTINCT FROM e.want
    OR p.prosecdef IS DISTINCT FROM e.definer
    OR p.proconfig::text IS DISTINCT FROM '{"search_path=public, pg_temp"}';

-- C. No API role (anon, authenticated, service_role) holds any privilege on the six crest tables or the queue's sequence, and RLS is on.
--    EXPECT zero rows.
SELECT t.tbl, r.role, priv
  FROM (VALUES ('crests'), ('crest_holdings'), ('league_seat_takeovers'), ('crest_award_requests'),
               ('crest_league_runs'), ('crest_backfill')) AS t(tbl)
 CROSS JOIN (VALUES ('anon'), ('authenticated'), ('service_role')) AS r(role)
 CROSS JOIN (VALUES ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE')) AS v(priv)
 WHERE has_table_privilege(r.role, 'public.' || t.tbl, v.priv)
UNION ALL
SELECT c.relname, 'rls', 'off' FROM pg_class c
 WHERE c.oid IN ('public.crests'::regclass, 'public.crest_holdings'::regclass, 'public.league_seat_takeovers'::regclass,
                 'public.crest_award_requests'::regclass, 'public.crest_league_runs'::regclass, 'public.crest_backfill'::regclass)
   AND NOT c.relrowsecurity
UNION ALL
SELECT 'crest_award_requests_id_seq', r.role, 'USAGE' FROM (VALUES ('anon'), ('authenticated'), ('service_role')) AS r(role)
 WHERE has_sequence_privilege(r.role, 'public.crest_award_requests_id_seq', 'USAGE');

-- D. The triggers, all enabled (O). EXPECT eight rows, every tgenabled O.
SELECT c.relname, t.tgname, t.tgenabled FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
 WHERE t.tgname IN ('trg_user_profiles_guard_crest_columns', 'trg_crests_on_profile_insert', 'trg_crests_on_league_insert',
                    'trg_crests_on_seat_taken_over', 'trg_crests_enqueue_matchup_scored', 'trg_crests_enqueue_league_status',
                    'trg_crests_enqueue_season_completed', 'trg_crests_enqueue_claim_won')
 ORDER BY 1, 2;

-- E. The backfill, BY DATA (a count against the expected set, CLAUDE.md partial-state).
--    EXPECT one row: missing_standard 0 | wearing_none 0 | wearing_unheld 0 | marker 1.
SELECT (SELECT count(*) FROM public.user_profiles p
         WHERE NOT EXISTS (SELECT 1 FROM public.account_deletions d WHERE d.user_id = p.id)
           AND NOT EXISTS (SELECT 1 FROM public.crest_holdings h WHERE h.user_id = p.id AND h.crest_id = 'standard'))
         AS missing_standard,
       -- A profile in the deletion ledger is left with no crest on purpose (its scrub is pending): not counted.
       (SELECT count(*) FROM public.user_profiles p WHERE p.worn_crest_id IS NULL
           AND NOT EXISTS (SELECT 1 FROM public.account_deletions d WHERE d.user_id = p.id)) AS wearing_none,
       (SELECT count(*) FROM public.user_profiles p WHERE p.worn_crest_id IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM public.account_deletions d WHERE d.user_id = p.id)
           AND NOT EXISTS (SELECT 1 FROM public.crest_holdings h WHERE h.user_id = p.id AND h.crest_id = p.worn_crest_id))
         AS wearing_unheld,
       (SELECT count(*) FROM public.crest_backfill) AS marker;

-- E2. Ruling 6 (one reveal, not a queue), by data. EXPECT zero rows: every account that existed before the
--     push has at most ONE unrevealed crest (the standard one) until something new is earned after it.
SELECT h.user_id, count(*) AS unrevealed
  FROM public.crest_holdings h
 WHERE h.revealed_at IS NULL AND h.earned_at <= (SELECT completed_at FROM public.crest_backfill)
 GROUP BY h.user_id HAVING count(*) > 1;

-- E3. (Information.) What the backfill did, and every league it held back, with why.
SELECT summary FROM public.crest_backfill;
SELECT r.league_id, r.last_report -> 'status' AS status, r.last_report -> 'held_back' AS held_back
  FROM public.crest_league_runs r
 WHERE jsonb_array_length(coalesce(r.last_report -> 'held_back', '[]'::jsonb)) > 0 OR r.last_report ->> 'status' <> 'ok'
 ORDER BY 1;

-- F. The sweep is scheduled, AFTER the backfill, as pure SQL. EXPECT one row:
--    crest_award_sweep | 4,14,24,34,44,54 * * * * |  select public.crest_award_sweep()  | t
SELECT jobname, schedule, command, active FROM cron.job WHERE jobname = 'crest_award_sweep';

-- G. The sweep RAN (wait for the first :x4 after the push). EXPECT: leagues_run_recently > 0 once any
--    league has an event, and leagues_with_error 0. A row in G2 is a league whose award keeps failing.
SELECT (SELECT count(*) FROM public.crest_league_runs WHERE last_run_at > now() - interval '1 hour') AS leagues_run_recently,
       (SELECT count(*) FROM public.crest_league_runs WHERE error_count > 0) AS leagues_with_error,
       (SELECT count(*) FROM public.crest_award_requests) AS still_queued;
SELECT league_id, last_error, last_error_at, error_count FROM public.crest_league_runs WHERE error_count > 0;

-- H. The eight reads that name managers carry the crest (strictly additive for the live app). EXPECT eight
--    rows, has_crest t on every one; the five tables end in their crest column(s); get_renewal_roster,
--    get_home_league and get_portfolio_ledger are jsonb (their keys gained it: get_league_display_names'
--    crest_id beside its display_name, so name and crest come from the same row).
SELECT p.proname,
       position('league_participant_crest' in p.prosrc) > 0 OR position('dn.crest_id' in p.prosrc) > 0 AS has_crest,
       pg_get_function_result(p.oid) AS result
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace AND n.nspname = 'public'
 WHERE p.proname IN ('get_league_display_names', 'get_home_summary', 'get_season_result', 'get_renewal_roster',
                     'get_league_history', 'get_season_matchups', 'get_home_league', 'get_portfolio_ledger')
 ORDER BY 1;

-- EFFECT BLOCK
-- I. EFFECT, as real accounts, everything rolled back. Five fixture accounts made through the real signup
--    trigger: P (commissioner), Q, R, S in one drafted league, and X in none.
--      E1  signup: each holds the standard crest, unrevealed, and wears it
--      E2  P holds started_league (the league insert)
--      E3  award: week 1 complete -> P best week + biggest margin, R worst week; week 2 half scored -> held
--      E4  a second run writes nothing
--      E5  scoring the rest of week 2 enqueues the league; the next run gives Q week 2's best week
--      E6  P cannot wear an unheld crest, nor write worn_crest_id or avatar directly; can change username;
--          wears a held crest through set_worn_crest
--      E7  P reads only P's collection; the holdings table is closed to P
--      E8  Q (shares the league) sees P's worn crest beside P's name
--      E9  X (shares nothing) reads neither names nor crests of that league
--      E10 anon cannot read a collection
--      E11 no API role may execute award_crests or the sweep
--    The verdict is the error text: 'CRESTS EFFECT TEST: PASS (11/11 lines PASS) ...' or '... FAIL ...'.
do $$
declare
  sfx   text := substr(md5(random()::text), 1, 8);
  p_uid uuid := gen_random_uuid();
  q_uid uuid := gen_random_uuid();
  r_uid uuid := gen_random_uuid();
  s_uid uuid := gen_random_uuid();
  x_uid uuid := gen_random_uuid();
  l     uuid := gen_random_uuid();
  m_open uuid;
  rep   jsonb;
  rep2  jsonb;
  got   text;
  n     int;
  out   text := '';
  e     text;
begin
  -- ---- fixtures (as the owner) -------------------------------------------------------------
  insert into auth.users (id, raw_user_meta_data) values
    (p_uid, jsonb_build_object('username', 'fxp_' || sfx)), (q_uid, jsonb_build_object('username', 'fxq_' || sfx)),
    (r_uid, jsonb_build_object('username', 'fxr_' || sfx)), (s_uid, jsonb_build_object('username', 'fxs_' || sfx)),
    (x_uid, jsonb_build_object('username', 'fxx_' || sfx));

  select count(*) into n from public.user_profiles p
    join public.crest_holdings h on h.user_id = p.id and h.crest_id = 'standard' and h.revealed_at is null
   where p.id in (p_uid, q_uid, r_uid, s_uid, x_uid) and p.worn_crest_id = 'standard';
  out := out || format(E'E1  signup: standard held, unrevealed and worn by %s of 5  %s\n', n, case when n = 5 then 'PASS' else 'FAIL' end);

  insert into public.leagues (id, name, commissioner_id, invite_code, num_participants, league_type, num_weeks, playoff_teams)
  values (l, 'Crests check ' || sfx, p_uid::text, upper('CR' || sfx), 4, 'matchup', 2, 2);
  insert into public.league_members (league_id, user_id, role, joined_at) values
    (l, p_uid::text, 'commissioner', now() - interval '4 minutes'), (l, q_uid::text, 'member', now() - interval '3 minutes'),
    (l, r_uid::text, 'member', now() - interval '2 minutes'), (l, s_uid::text, 'member', now() - interval '1 minute');
  update public.leagues set draft_status = 'in_progress', draft_started_at = now() where id = l;
  update public.leagues set draft_status = 'completed', league_start_date = now() - interval '14 days',
                            league_end_date = now() + interval '14 days' where id = l;
  out := out || format(E'E2  started_league held by P: %s  %s\n',
    exists (select 1 from public.crest_holdings where user_id = p_uid and crest_id = 'started_league'),
    case when exists (select 1 from public.crest_holdings where user_id = p_uid and crest_id = 'started_league')
         then 'PASS' else 'FAIL' end);

  insert into public.matchups (league_id, week_number, team1_user_id, team2_user_id, team1_gain, team2_gain, winner_user_id,
                               week_start, week_end, is_playoff, outcome_reason, team1_percent_gain, team2_percent_gain) values
    (l, 1, p_uid::text, q_uid::text, 100, 50, p_uid::text, now() - interval '14 days', now() - interval '9 days', false, 'dollar_gain', 0.1, 0.05),
    (l, 1, r_uid::text, s_uid::text, 10, 20, s_uid::text, now() - interval '14 days', now() - interval '9 days', false, 'dollar_gain', 0.01, 0.02),
    (l, 2, p_uid::text, r_uid::text, 5, 30, r_uid::text, now() - interval '7 days', now() - interval '2 days', false, 'dollar_gain', 0.005, 0.03);
  insert into public.matchups (league_id, week_number, team1_user_id, team2_user_id, week_start, week_end, is_playoff)
  values (l, 2, q_uid::text, s_uid::text, now() - interval '7 days', now() - interval '2 days', false)
  returning id into m_open;

  rep := public.award_crests(l);
  out := out || format(E'E3  award: P best+margin %s/%s, R worst %s, week 2 held %s  %s\n',
    exists (select 1 from public.crest_holdings where user_id = p_uid and crest_id = 'best_week' and week_number = 1),
    exists (select 1 from public.crest_holdings where user_id = p_uid and crest_id = 'biggest_margin'),
    exists (select 1 from public.crest_holdings where user_id = r_uid and crest_id = 'worst_week'),
    exists (select 1 from jsonb_array_elements(rep -> 'held_back') h where h ->> 'reason' = 'week_incomplete' and (h ->> 'week')::int = 2),
    case when exists (select 1 from public.crest_holdings where user_id = p_uid and crest_id = 'best_week' and week_number = 1)
          and exists (select 1 from public.crest_holdings where user_id = p_uid and crest_id = 'biggest_margin')
          and exists (select 1 from public.crest_holdings where user_id = r_uid and crest_id = 'worst_week')
          and not exists (select 1 from public.crest_holdings where crest_id = 'best_week' and league_id = l and week_number = 2)
          and exists (select 1 from jsonb_array_elements(rep -> 'held_back') h
                       where h ->> 'reason' = 'week_incomplete' and (h ->> 'week')::int = 2)
         then 'PASS' else 'FAIL' end);

  rep2 := public.award_crests(l);
  out := out || format(E'E4  a second run gives %s crests  %s\n', jsonb_array_length(rep2 -> 'given'),
    case when jsonb_array_length(rep2 -> 'given') = 0 then 'PASS' else 'FAIL' end);

  update public.matchups set team1_gain = 40, team2_gain = 1, winner_user_id = q_uid::text, outcome_reason = 'dollar_gain',
                             team1_percent_gain = 0.04, team2_percent_gain = 0.001 where id = m_open;
  select count(*) into n from public.crest_award_requests where league_id = l and reason = 'matchups';
  rep := public.award_crests(l);
  out := out || format(E'E5  scoring enqueued %s; Q best week 2: %s  %s\n', n,
    exists (select 1 from public.crest_holdings where user_id = q_uid and crest_id = 'best_week' and week_number = 2),
    case when n >= 1 and exists (select 1 from public.crest_holdings where user_id = q_uid and crest_id = 'best_week'
                                    and week_number = 2) then 'PASS' else 'FAIL' end);

  -- ---- as P ------------------------------------------------------------------------------------
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  got := '';
  begin perform public.set_worn_crest('champion'); got := got || 'unheld-ok ';
  exception when others then got := got || sqlstate || ' '; end;
  begin update public.user_profiles set worn_crest_id = 'best_week' where id = p_uid; got := got || 'direct-ok ';
  exception when others then got := got || sqlstate || ' '; end;
  begin update public.user_profiles set avatar = 'X' where id = p_uid; got := got || 'avatar-ok ';
  exception when others then got := got || sqlstate || ' '; end;
  begin update public.user_profiles set username = 'fxp2_' || sfx where id = p_uid; got := got || 'name-ok ';
  exception when others then got := got || sqlstate || ' '; end;
  begin perform public.set_worn_crest('best_week'); got := got || 'held-ok';
  exception when others then got := got || sqlstate; end;
  out := out || format(E'E6  P writes: %s  %s\n', got,
    case when got = '22023 42501 42501 name-ok held-ok' then 'PASS' else 'FAIL' end);

  begin
    select count(*) into n from public.get_my_crests();
    got := 'mine=' || n;
    begin perform 1 from public.crest_holdings limit 1; got := got || ' table-open';
    exception when others then got := got || ' table-' || sqlstate; end;
  exception when others then got := 'get_my_crests ' || sqlstate;
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  select count(*) into n from public.crest_holdings where user_id = p_uid;
  out := out || format(E'E7  P own collection: %s of %s held  %s\n', got, n,
    case when got = 'mine=' || n || ' table-42501' then 'PASS' else 'FAIL' end);

  -- ---- as Q, X, anon ------------------------------------------------------------------------------
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', q_uid, 'role', 'authenticated')::text, true);
  begin
    select d.crest_id into got from public.get_league_display_names(l) d where d.user_id = p_uid::text;
  exception when others then got := sqlstate;
  end;
  out := out || format(E'E8  Q sees P''s crest: %s  %s\n', got, case when got = 'best_week' then 'PASS' else 'FAIL' end);

  perform set_config('request.jwt.claims', json_build_object('sub', x_uid, 'role', 'authenticated')::text, true);
  begin perform 1 from public.get_league_display_names(l); got := 'names-open';
  exception when others then got := sqlstate; end;
  select count(*) into n from public.get_season_matchups(l);
  out := out || format(E'E9  X: names %s, matchups %s rows  %s\n', got, n,
    case when got = '42501' and n = 0 then 'PASS' else 'FAIL' end);

  perform set_config('role', 'anon', true);
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  begin perform 1 from public.get_my_crests(); got := 'open';
  exception when others then got := sqlstate; end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  out := out || format(E'E10 anon get_my_crests: %s  %s\n', got, case when got = '42501' then 'PASS' else 'FAIL' end);

  out := out || format(E'E11 award/sweep executable by anon/authenticated/service_role: %s  %s\n',
    has_function_privilege('anon', 'public.award_crests(uuid,boolean)', 'execute')
      or has_function_privilege('authenticated', 'public.award_crests(uuid,boolean)', 'execute')
      or has_function_privilege('service_role', 'public.award_crests(uuid,boolean)', 'execute')
      or has_function_privilege('authenticated', 'public.crest_award_sweep(integer,interval)', 'execute')
      or has_function_privilege('service_role', 'public.crest_award_sweep(integer,interval)', 'execute'),
    case when not (has_function_privilege('anon', 'public.award_crests(uuid,boolean)', 'execute')
               or has_function_privilege('authenticated', 'public.award_crests(uuid,boolean)', 'execute')
               or has_function_privilege('service_role', 'public.award_crests(uuid,boolean)', 'execute')
               or has_function_privilege('authenticated', 'public.crest_award_sweep(integer,interval)', 'execute')
               or has_function_privilege('service_role', 'public.crest_award_sweep(integer,interval)', 'execute'))
         then 'PASS' else 'FAIL' end);

  -- Deliberate: rolls back every fixture and shows the result.
  raise exception E'CRESTS EFFECT TEST: % (all rolled back)\n%',
    case when out ~ 'FAIL' then 'FAIL' else 'PASS' end
      || format(' (%s/11 lines PASS)', (select count(*) from regexp_matches(out, 'PASS\n', 'g'))), out;
end;
$$;

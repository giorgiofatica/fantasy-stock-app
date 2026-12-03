-- Checks for personal invites, 20261221000000_personal_invites.sql (docs/plans/2026-12-03-personal-invites-build-spec.md,
-- sections 8 and 9). Run in the Supabase SQL editor; submit each statement on its own. The checks only read, except G
-- (one crest sweep, as the cron runs it; marked). The
-- effect block WRITES fixtures (five auth.users rows, their profiles, a league, codes, a credit) and ALWAYS ends in
-- RAISE, so all of it rolls back: run it as ONE statement, never edited or split (a client that auto-commits pieces
-- of it would keep the fixtures). Afterwards, EXPECT 0 from:
--   select count(*) from auth.users where raw_user_meta_data ->> 'username' ~ '^fxi[pqrfx]_';
-- supabase/tests/personal_invites_checks_sql.pglite.test.ts runs this whole file on the migration chain and requires
-- every EXPECT below and the effect block's PASS.

-- ============================================================================================
-- PRE-PUSH (run BEFORE `supabase db push`, on today's schema)
-- ============================================================================================

-- P0. In /Users/giorgio/fantasy-stock/local/deploy (refreshed to origin/main), `supabase db push --dry-run`.
--     EXPECT exactly one file, 20261221000000_personal_invites.sql, and nothing else. Anything else listed: stop.
--     (supabase/migrations/deferred/20261222000000_recruiter_switch_on.sql must NOT be listed: it is held.)

-- P1. Codes already shared between a league and an invite row (written before the across-tables trigger existed).
--     The trigger never refuses a row for a code it already has, and the resolver answers the league first, as the
--     join did before. EXPECT zero rows. Any row: tell the Orchestrator before pushing (nothing breaks; it is
--     reported so the clash is known, not found later).
SELECT l.id AS league_id, i.id AS invite_id, i.kind
  FROM public.leagues l JOIN public.league_invites i ON i.code = l.invite_code;

-- ============================================================================================
-- POST-PUSH (after the real `supabase db push`)
-- ============================================================================================

-- A. The migration, by the database's record (CLAUDE.md: schema_migrations is deploy truth). EXPECT one row.
SELECT version FROM supabase_migrations.schema_migrations WHERE version = '20261221000000';

-- B. Function grants AS AN ASSERTION (proacl, never the migration's word). EXPECT zero rows: each function exists
--    once, is SECURITY DEFINER, pins its search_path (invite_preview_lookup also its lock_timeout, from its source),
--    and its ACL is exactly the expected one. The re-created ones are as they were before the push:
--      join_league_by_code, take_over_team, invite_preview_lookup   owner + service_role
--      crest_award_sweep, _renewal_invite_code                      owner only
--    and the new ones:
--      my_league_invite, crests_awardable                           owner + authenticated
--      member_invite_resolve                                        owner + service_role
--      _join_code_resolve, _join_code_unique_across                 owner only
--      _join_code_client_reset                                      owner only, and SECURITY INVOKER (it must see the
--                                                                   client as current_user; every other one is DEFINER)
SELECT e.sig, e.want, p.proacl::text AS got, p.prosecdef, p.proconfig
  FROM (VALUES
    ('_join_code_client_reset()', '{postgres=X/postgres}', '{"search_path=public, pg_temp"}'),
    ('_join_code_unique_across()', '{postgres=X/postgres}', '{"search_path=public, pg_temp"}'),
    ('_join_code_resolve(text)', '{postgres=X/postgres}', '{"search_path=public, pg_temp"}'),
    ('_renewal_invite_code()', '{postgres=X/postgres}', '{"search_path=public, pg_temp"}'),
    ('my_league_invite(uuid)', '{postgres=X/postgres,authenticated=X/postgres}', '{"search_path=public, pg_temp"}'),
    ('member_invite_resolve(text)', '{postgres=X/postgres,service_role=X/postgres}', '{"search_path=public, pg_temp"}'),
    ('join_league_by_code(text,text)', '{postgres=X/postgres,service_role=X/postgres}', '{"search_path=public, pg_temp"}'),
    ('take_over_team(text,uuid)', '{postgres=X/postgres,service_role=X/postgres}', '{"search_path=public, pg_temp"}'),
    ('invite_preview_lookup(text,text)', '{postgres=X/postgres,service_role=X/postgres}',
       '{"search_path=public, pg_temp",lock_timeout=1s}'),
    ('crest_award_sweep(integer,interval)', '{postgres=X/postgres}', '{"search_path=public, pg_temp"}'),
    ('crests_awardable()', '{postgres=X/postgres,authenticated=X/postgres}', '{"search_path=public, pg_temp"}')
  ) AS e(sig, want, cfg)
  LEFT JOIN pg_proc p ON p.oid = to_regprocedure('public.' || e.sig)
 WHERE p.oid IS NULL
    OR p.proacl::text IS DISTINCT FROM e.want
    OR p.prosecdef IS DISTINCT FROM (e.sig <> '_join_code_client_reset()')
    OR p.proconfig::text IS DISTINCT FROM e.cfg
UNION ALL
-- one overload each
SELECT proname, 'one overload', count(*)::text, null, null FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public'
   AND proname IN ('_join_code_client_reset', '_join_code_unique_across', '_join_code_resolve', '_renewal_invite_code', 'my_league_invite',
                   'member_invite_resolve', 'join_league_by_code', 'take_over_team', 'invite_preview_lookup', 'crest_award_sweep',
                   'crests_awardable')
 GROUP BY proname HAVING count(*) <> 1;

-- C. The two tables: no API role (anon, authenticated, service_role) holds any privilege on either table or the
--    credits' sequence, RLS is on, and no policy exists. EXPECT zero rows. (relacl itself: the owner only, e.g.
--    {postgres=arwdDxtm/postgres} on Postgres 17, {postgres=arwdDxt/postgres} on 16.)
SELECT t.tbl, r.role, v.priv
  FROM (VALUES ('league_member_invites'), ('league_invite_credits')) AS t(tbl)
 CROSS JOIN (VALUES ('anon'), ('authenticated'), ('service_role')) AS r(role)
 CROSS JOIN (VALUES ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')) AS v(priv)
 WHERE has_table_privilege(r.role, 'public.' || t.tbl, v.priv)
UNION ALL
SELECT c.relname, 'rls', 'off' FROM pg_class c
 WHERE c.oid IN ('public.league_member_invites'::regclass, 'public.league_invite_credits'::regclass) AND NOT c.relrowsecurity
UNION ALL
SELECT p.tablename::text, 'policy', p.policyname::text FROM pg_policies p
 WHERE p.schemaname = 'public' AND p.tablename IN ('league_member_invites', 'league_invite_credits')
UNION ALL
SELECT 'league_invite_credits_id_seq', r.role, 'USAGE' FROM (VALUES ('anon'), ('authenticated'), ('service_role')) AS r(role)
 WHERE has_sequence_privilege(r.role, 'public.league_invite_credits_id_seq', 'USAGE');

-- D. The five code triggers, all enabled (O). EXPECT five rows, every tgenabled O, each BEFORE INSERT OR UPDATE OF
--    its table's code column:
--      the three across-tables ones; those on leagues and league_invites carry
--        WHEN (((CURRENT_USER <> ALL (ARRAY['anon'::name, 'authenticated'::name])) OR (new.<code> IS NULL)))
--        (a client's statement reaches them only with a null code, the fill);
--      the two client resets (leagues, league_invites), whose names sort BEFORE their table's across-tables one
--      (before-row triggers fire in name order: the reset nulls a client's code before the fill).
SELECT c.relname, t.tgname, t.tgenabled, pg_get_triggerdef(t.oid) AS def FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
 WHERE t.tgname IN ('trg_leagues_join_code_unique_across', 'trg_league_invites_join_code_unique_across',
                    'trg_league_member_invites_join_code_unique_across',
                    'trg_leagues_join_code_client_reset', 'trg_league_invites_join_code_client_reset')
 ORDER BY 1, 2;

-- E. The bodies prod HAS (a lockdown or a re-creation is never evidence by its migration alone). EXPECT one row, all t.
SELECT
  (SELECT position('_join_code_resolve' IN prosrc) > 0 AND position('league_invite_credits' IN prosrc) > 0
     FROM pg_proc WHERE oid = 'public.join_league_by_code(text,text)'::regprocedure) AS join_resolves_and_credits,
  (SELECT position('league_invite_credits' IN prosrc) > 0 AND position('i.inviter_id' IN prosrc) > 0
     FROM pg_proc WHERE oid = 'public.take_over_team(text,uuid)'::regprocedure) AS takeover_credits_the_maker,
  (SELECT position('_join_code_resolve' IN prosrc) > 0 AND position('commissioner_id' IN prosrc) = 0
     FROM pg_proc WHERE oid = 'public.invite_preview_lookup(text,text)'::regprocedure) AS page_names_no_commissioner,
  (SELECT position('''recruiter''' IN prosrc) > 0 AND position('league_invite_credits' IN prosrc) > 0
     FROM pg_proc WHERE oid = 'public.crest_award_sweep(integer,interval)'::regprocedure) AS sweep_has_recruiter_step,
  (SELECT position('league_member_invites' IN prosrc) > 0
     FROM pg_proc WHERE oid = 'public._renewal_invite_code()'::regprocedure) AS generator_checks_member_codes;

-- F. By data, right after the push. EXPECT one row:
--    member_codes 0 | credits 0 | recruiter_awardable f | recruiter_listed f | awardable_count 20.
--    (Nothing calls my_league_invite until the app build; Recruiter waits on the held switch, and the app shows it
--    only when crests_awardable() lists friend_joined.)
SELECT (SELECT count(*) FROM public.league_member_invites) AS member_codes,
       (SELECT count(*) FROM public.league_invite_credits) AS credits,
       (SELECT awardable FROM public.crests WHERE id = 'friend_joined') AS recruiter_awardable,
       'friend_joined' = ANY (public.crests_awardable()) AS recruiter_listed,
       cardinality(public.crests_awardable()) AS awardable_count;

-- G. The sweep's Recruiter step. pg_cron keeps only "SELECT 1" for a run (cron.job_run_details), not the sweep's
--    report, so this asks for one sweep by hand: THIS STATEMENT WRITES, exactly as the cron does every ten minutes
--    (it gives nothing twice, and nothing at all for Recruiter while the crest is not awardable). Run it once, after
--    F. EXPECT {"given": 0}; {"error": "<sqlstate>"} means the step failed (the leagues' awards still ran) and is a
--    stop. 'busy' means the cron's own sweep was running: run it again a minute later.
SELECT coalesce(r -> 'recruiter', to_jsonb(r ->> 'status')) AS recruiter FROM (SELECT public.crest_award_sweep() AS r) s;

-- EFFECT BLOCK
-- H. EFFECT, as real accounts, everything rolled back. Five fixture accounts made through the real signup trigger:
--    P (commissioner), Q and R (members) in one league before its draft, F (a friend) and X (in no league).
--      H1  Q gets a code of the shape (10 of A-H J-N P-Z 2-9); asking again returns the same code
--      H2  X (not a member) and Q (for a league that does not exist) get the same refusal, not_member
--      H3  Q cannot read either table directly (42501)
--      H4  F joins through Q's code: one membership and one credit (this league, F, Q, member_code)
--      H5  the no-sign-in page names Q for Q's code, and nobody for the league's own code
--      H6  member_invite_resolve answers {league, Q} for Q's code
--      H7  R's seat is deleted: R's code is invalid_code to the join, not_found to the page, null to the resolver,
--          and nothing is written
--      H8  P, signed in, creates a league and an invite row sending Q's live code, then an unused one: all four
--          succeed and NONE keeps the code sent (the server's own code, every time); P changing the league's
--          code to either is refused the same way (42501); the owner (a definer's write) still cannot store Q's
--          code in a league (23505)
--      H9  no API role may execute the internals; anon/service_role may not call my_league_invite;
--          anon/authenticated may not call member_invite_resolve or the join; crests_awardable is authenticated only
--    The verdict is the error text: 'PERSONAL INVITES EFFECT TEST: PASS (9/9 lines PASS) ...' or '... FAIL ...'.
do $$
declare
  sfx    text := substr(md5(random()::text), 1, 8);
  p_uid  uuid := gen_random_uuid();
  q_uid  uuid := gen_random_uuid();
  r_uid  uuid := gen_random_uuid();
  f_uid  uuid := gen_random_uuid();
  x_uid  uuid := gen_random_uuid();
  l      uuid := gen_random_uuid();
  lcode  text := upper('PI' || sfx);
  q_code text;
  r_code text;
  rep    jsonb;
  rep2   jsonb;
  got    text;
  sent   text;
  stored text;
  n      int;
  m      int;
  out    text := '';
begin
  -- ---- fixtures (as the owner) -------------------------------------------------------------
  insert into auth.users (id, raw_user_meta_data) values
    (p_uid, jsonb_build_object('username', 'fxip_' || sfx)), (q_uid, jsonb_build_object('username', 'fxiq_' || sfx)),
    (r_uid, jsonb_build_object('username', 'fxir_' || sfx)), (f_uid, jsonb_build_object('username', 'fxif_' || sfx)),
    (x_uid, jsonb_build_object('username', 'fxix_' || sfx));
  insert into public.leagues (id, name, commissioner_id, invite_code, num_participants, league_type)
  values (l, 'Invites check ' || sfx, p_uid::text, lcode, 8, 'matchup');
  insert into public.league_members (league_id, user_id, role) values
    (l, p_uid::text, 'commissioner'), (l, q_uid::text, 'member'), (l, r_uid::text, 'member');

  -- ---- as Q, as X ----------------------------------------------------------------------------
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', r_uid, 'role', 'authenticated')::text, true);
  r_code := public.my_league_invite(l) ->> 'code';
  perform set_config('request.jwt.claims', json_build_object('sub', q_uid, 'role', 'authenticated')::text, true);
  rep := public.my_league_invite(l);
  q_code := rep ->> 'code';
  rep2 := public.my_league_invite(l);
  out := out || format(E'H1  Q code shape %s, same again %s, keys %s  %s\n',
    q_code ~ '^[A-HJ-NP-Z2-9]{10}$', rep2 ->> 'code' = q_code, (select string_agg(k, ',' order by k) from jsonb_object_keys(rep) k),
    case when q_code ~ '^[A-HJ-NP-Z2-9]{10}$' and rep2 ->> 'code' = q_code and rep ->> 'status' = 'ok'
              and (select count(*) from jsonb_object_keys(rep)) = 2 and r_code is not null and r_code <> q_code
         then 'PASS' else 'FAIL' end);

  rep2 := public.my_league_invite(gen_random_uuid());
  perform set_config('request.jwt.claims', json_build_object('sub', x_uid, 'role', 'authenticated')::text, true);
  rep := public.my_league_invite(l);
  out := out || format(E'H2  X: %s; Q for no league: %s  %s\n', rep, rep2,
    case when rep = '{"status":"refused","reason":"not_member"}'::jsonb and rep2 = rep then 'PASS' else 'FAIL' end);

  perform set_config('request.jwt.claims', json_build_object('sub', q_uid, 'role', 'authenticated')::text, true);
  got := '';
  begin perform 1 from public.league_member_invites limit 1; got := got || 'codes-open ';
  exception when others then got := got || sqlstate || ' '; end;
  begin perform 1 from public.league_invite_credits limit 1; got := got || 'credits-open';
  exception when others then got := got || sqlstate; end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  out := out || format(E'H3  Q reads the tables: %s  %s\n', got, case when got = '42501 42501' then 'PASS' else 'FAIL' end);

  -- ---- the join, the page, the resolver (as the owner, as the edge functions' service role would) ----
  rep := public.join_league_by_code(q_code, f_uid::text);
  select count(*) into n from public.league_invite_credits
   where league_id = l and joiner_id = f_uid and inviter_id = q_uid and source = 'member_code';
  select count(*) into m from public.league_members where league_id = l and user_id = f_uid::text;
  out := out || format(E'H4  F joins by Q''s code: %s, member %s, credit %s  %s\n', rep ->> 'ok', m, n,
    case when (rep ->> 'ok')::boolean and m = 1 and n = 1 then 'PASS' else 'FAIL' end);

  rep := public.invite_preview_lookup(q_code, '192.0.2.1');
  rep2 := public.invite_preview_lookup(lcode, '192.0.2.1');
  out := out || format(E'H5  page: Q''s code names %s, the league''s code names %s  %s\n', rep ->> 'inviter', coalesce(rep2 ->> 'inviter', 'nobody'),
    case when rep ->> 'inviter' = 'fxiq_' || sfx and rep2 ->> 'status' = 'found' and rep2 ->> 'inviter' is null then 'PASS' else 'FAIL' end);

  rep := public.member_invite_resolve(q_code);
  out := out || format(E'H6  member_invite_resolve: %s  %s\n', rep,
    case when rep = jsonb_build_object('league_id', l, 'owner_id', q_uid) then 'PASS' else 'FAIL' end);

  update public.league_members set deleted_at = now() where league_id = l and user_id = r_uid::text;
  select count(*) into n from public.league_members where league_id = l;
  select count(*) into m from public.league_invite_credits where league_id = l;
  rep := public.join_league_by_code(r_code, x_uid::text);
  rep2 := public.invite_preview_lookup(r_code, '192.0.2.2');
  out := out || format(E'H7  R''s dead code: join %s, page %s, resolver %s, written %s  %s\n', rep ->> 'reason', rep2 ->> 'status',
    coalesce(public.member_invite_resolve(r_code)::text, 'null'),
    (select count(*) from public.league_members where league_id = l) - n + (select count(*) from public.league_invite_credits where league_id = l) - m,
    case when rep = '{"ok":false,"reason":"invalid_code"}'::jsonb and rep2 = '{"status":"not_found"}'::jsonb
              and public.member_invite_resolve(r_code) is null
              and (select count(*) from public.league_members where league_id = l) = n
              and (select count(*) from public.league_invite_credits where league_id = l) = m
         then 'PASS' else 'FAIL' end);

  got := '';
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  foreach sent in array array[q_code, 'UNUSED' || upper(substr(sfx, 1, 4))] loop
    begin
      insert into public.leagues (name, commissioner_id, invite_code, num_participants, league_type)
      values ('clash ' || sfx, p_uid::text, sent, 8, 'matchup') returning invite_code into stored;
      got := got || case when stored <> sent and stored ~ '^[A-HJ-NP-Z2-9]{10}$' then 'L ' else 'L-kept ' end;
    exception when others then got := got || 'L-' || sqlstate || ' '; end;
    begin
      insert into public.league_invites (league_id, inviter_id, invited_identifier, code)
      values (l, p_uid::text, 'x', sent) returning code into stored;
      got := got || case when stored <> sent and stored ~ '^[A-HJ-NP-Z2-9]{10}$' then 'I ' else 'I-kept ' end;
    exception when others then got := got || 'I-' || sqlstate || ' '; end;
    begin
      update public.leagues set invite_code = sent where id = l;
      got := got || 'U-kept ';
    exception when others then got := got || 'U-' || sqlstate || ' '; end;
  end loop;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  begin
    insert into public.leagues (id, name, commissioner_id, invite_code, num_participants, league_type)
    values (gen_random_uuid(), 'clash ' || sfx, p_uid::text, q_code, 8, 'matchup');
    got := got || 'owner-kept';
  exception when others then got := got || 'owner-' || sqlstate; end;
  out := out || format(E'H8  client sends Q''s code / an unused one, then the owner Q''s: %s  %s\n', got,
    case when got = 'L I U-42501 L I U-42501 owner-23505' then 'PASS' else 'FAIL' end);

  got := concat_ws(' ',
    case when has_function_privilege('anon', 'public.my_league_invite(uuid)', 'execute') then 'anon:my' end,
    case when has_function_privilege('service_role', 'public.my_league_invite(uuid)', 'execute') then 'svc:my' end,
    case when not has_function_privilege('authenticated', 'public.my_league_invite(uuid)', 'execute') then 'auth:no-my' end,
    case when has_function_privilege('anon', 'public.crests_awardable()', 'execute') then 'anon:awardable' end,
    case when has_function_privilege('service_role', 'public.crests_awardable()', 'execute') then 'svc:awardable' end,
    case when not has_function_privilege('authenticated', 'public.crests_awardable()', 'execute') then 'auth:no-awardable' end,
    case when has_function_privilege('anon', 'public.member_invite_resolve(text)', 'execute') then 'anon:resolve' end,
    case when has_function_privilege('authenticated', 'public.member_invite_resolve(text)', 'execute') then 'auth:resolve' end,
    case when has_function_privilege('authenticated', 'public.join_league_by_code(text,text)', 'execute') then 'auth:join' end,
    case when has_function_privilege('anon', 'public.join_league_by_code(text,text)', 'execute') then 'anon:join' end,
    case when has_function_privilege('service_role', 'public._join_code_resolve(text)', 'execute')
           or has_function_privilege('authenticated', 'public._join_code_resolve(text)', 'execute')
           or has_function_privilege('anon', 'public._join_code_resolve(text)', 'execute') then 'internal:resolve' end,
    case when has_function_privilege('service_role', 'public._join_code_unique_across()', 'execute')
           or has_function_privilege('authenticated', 'public._join_code_unique_across()', 'execute')
           or has_function_privilege('anon', 'public._join_code_unique_across()', 'execute') then 'internal:trigger' end,
    case when has_function_privilege('service_role', 'public._join_code_client_reset()', 'execute')
           or has_function_privilege('authenticated', 'public._join_code_client_reset()', 'execute')
           or has_function_privilege('anon', 'public._join_code_client_reset()', 'execute') then 'internal:reset' end,
    case when has_function_privilege('service_role', 'public._renewal_invite_code()', 'execute')
           or has_function_privilege('authenticated', 'public._renewal_invite_code()', 'execute')
           or has_function_privilege('anon', 'public._renewal_invite_code()', 'execute') then 'internal:generator' end);
  out := out || format(E'H9  grants out of place: %s  %s\n', coalesce(nullif(got, ''), 'none'), case when got = '' then 'PASS' else 'FAIL' end);

  -- Deliberate: rolls back every fixture and shows the result.
  raise exception E'PERSONAL INVITES EFFECT TEST: % (all rolled back)\n%',
    case when out ~ 'FAIL' then 'FAIL' else 'PASS' end
      || format(' (%s/9 lines PASS)', (select count(*) from regexp_matches(out, 'PASS\n', 'g'))), out;
end;
$$;

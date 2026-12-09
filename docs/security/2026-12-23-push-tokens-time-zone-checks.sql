-- ============================================================================
-- push_tokens.time_zone: CHECKS AND EFFECT TEST
-- (supabase/migrations/20261223000000_push_tokens_time_zone.sql, branch feat/local-time-w2;
--  the stamp is provisional until the Orchestrator re-stamps it, update the name if it moves)
--
-- Run in the Supabase SQL editor AFTER `supabase db push`; submit each statement on its own.
-- A, A2, B and C are read-only. D changes rows inside a DO block that ALWAYS ends in a
-- RAISE EXCEPTION, so everything it writes rolls back. Never add a `commit`.
-- There is no function in this migration, so there is no proacl to check: the constraint is
-- shape-only and inline (an IMMUTABLE check, no tzdata dependency).
-- supabase/tests/push_tokens_time_zone.pglite.test.ts runs this file, so the expected output
-- below is tested, not hoped for.
-- ============================================================================

-- A. The column and the constraint. EXPECT one row each way:
--    column: data_type text, is_nullable YES, column_default NULL.
SELECT column_name, data_type, is_nullable, column_default
  FROM information_schema.columns
 WHERE table_schema = 'public' AND table_name = 'push_tokens' AND column_name = 'time_zone';

--    constraint: contype c, the definition names char_length <= 64 and a regex, and it
--    mentions no function other than char_length (nothing from pg_timezone_names).
SELECT conname, contype, pg_get_constraintdef(oid) AS definition
  FROM pg_constraint
 WHERE conrelid = 'public.push_tokens'::regclass AND conname = 'push_tokens_time_zone_shape';

-- A2. The same as an ASSERTION. EXPECT zero rows.
SELECT 'column missing or not a nullable, default-less text' AS problem
 WHERE NOT EXISTS (
   SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'push_tokens' AND column_name = 'time_zone'
      AND data_type = 'text' AND is_nullable = 'YES' AND column_default IS NULL)
UNION ALL
SELECT 'constraint missing, not a CHECK, or not shape-only'
 WHERE NOT EXISTS (
   SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.push_tokens'::regclass AND conname = 'push_tokens_time_zone_shape'
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%char_length(time_zone) <= 64%'
      AND pg_get_constraintdef(oid) LIKE '%time_zone ~ %'
      AND pg_get_constraintdef(oid) NOT ILIKE '%timezone_names%'
      AND pg_get_constraintdef(oid) NOT ILIKE '%public.%');

-- B. Table ACL (CLAUDE.md: never trust the migration's word). EXPECT zero rows: anon holds
--    no privilege at all on push_tokens, and PUBLIC (a grantee shown as 'PUBLIC') holds none.
SELECT grantee, privilege_type
  FROM information_schema.role_table_grants
 WHERE table_schema = 'public' AND table_name = 'push_tokens'
   AND grantee IN ('anon', 'PUBLIC');

-- B2. RLS is still on and the four owner-only policies are unchanged. EXPECT 4 rows, every
--     one with the owner test auth.uid() = user_id (select/delete in qual, insert in with_check,
--     update in both), roles {authenticated}, and relrowsecurity = true.
SELECT p.polname, p.polcmd, pg_get_expr(p.polqual, p.polrelid) AS qual,
       pg_get_expr(p.polwithcheck, p.polrelid) AS with_check, c.relrowsecurity
  FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
 WHERE p.polrelid = 'public.push_tokens'::regclass
 ORDER BY p.polname;

-- C. The table is not published to Realtime (a zone is coarse location). EXPECT zero rows.
SELECT pubname, tablename
  FROM pg_publication_tables
 WHERE schemaname = 'public' AND tablename = 'push_tokens';

-- D. EFFECT, rolled back. On one existing token row it proves the constraint's behaviour:
--    a real zone is accepted, NULL is accepted, and five malformed strings are each refused
--    23514. It also proves an old build's upsert (no time_zone in the payload) keeps a stored
--    zone. EXPECT an error whose message begins 'PASS: PUSH TOKEN TIME ZONE EFFECT TEST' (or
--    'SKIP: ...' when push_tokens has no row to try it on).
do $effect$
declare
  v_user  uuid;
  v_tok   text;
  v_zone  text;
  v_bad   text;
  v_fail  text := '';
begin
  perform set_config('lock_timeout', '3s', true);
  select user_id, token into v_user, v_tok from public.push_tokens order by user_id limit 1;
  if v_user is null then
    raise exception 'SKIP: PUSH TOKEN TIME ZONE EFFECT TEST: push_tokens has no row to try it on';
  end if;

  update public.push_tokens set time_zone = 'America/Los_Angeles' where user_id = v_user;
  if (select time_zone from public.push_tokens where user_id = v_user) is distinct from 'America/Los_Angeles' then
    v_fail := v_fail || ' [a real zone was not stored]';
  end if;

  -- An old build's token refresh: the payload has no time_zone, so the stored zone survives.
  insert into public.push_tokens (user_id, token, updated_at) values (v_user, v_tok, now())
    on conflict (user_id) do update set token = excluded.token, updated_at = excluded.updated_at;
  select time_zone into v_zone from public.push_tokens where user_id = v_user;
  if v_zone is distinct from 'America/Los_Angeles' then
    v_fail := v_fail || ' [an old build''s upsert wiped the zone]';
  end if;

  update public.push_tokens set time_zone = null where user_id = v_user;
  if (select time_zone from public.push_tokens where user_id = v_user) is not null then
    v_fail := v_fail || ' [null was not stored]';
  end if;

  foreach v_bad in array array['', 'Mars Base', 'America/New_York; drop table x', repeat('A', 65), '/America/New_York'] loop
    begin
      update public.push_tokens set time_zone = v_bad where user_id = v_user;
      v_fail := v_fail || format(' [accepted %L]', left(v_bad, 20));
    exception when check_violation then
      null; -- refused, as it must be
    end;
  end loop;

  if v_fail <> '' then
    raise exception 'FAIL: PUSH TOKEN TIME ZONE EFFECT TEST:%', v_fail;
  end if;
  raise exception 'PASS: PUSH TOKEN TIME ZONE EFFECT TEST (rolled back)';
end
$effect$;

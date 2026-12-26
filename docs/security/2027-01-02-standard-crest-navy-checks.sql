-- ============================================================================
-- STANDARD CREST IN NAVY: POST-PUSH CHECK
-- (supabase/migrations/20270102000000_standard_crest_navy.sql)
--
-- Run in the Supabase SQL editor right AFTER the real `supabase db push`, and BEFORE the app build that
-- offers Navy goes out. ONE read-only query; the result is ONE JSON cell.
-- supabase/tests/crests_standard_navy.pglite.test.ts runs this file on the whole migration chain.
--
-- EXPECT "pass": true, that is:
--   recorded             1
--   crest_rows           standard (kind standard, awardable, sort 1), standard_navy (standard, awardable, sort 2)
--   white_without_navy   0   accounts holding standard but not standard_navy (accounts being deleted left out)
--   profiles_without_navy 0  live profiles (not being deleted) holding no Navy, with or without White
--   navy_unrevealed      0   Navy holdings the reveal would still play
--   worn_navy            0   the migration changes no worn crest, and no app can wear Navy yet. Once the
--                            app that offers it is out, players wearing it make this, and "pass", differ.
--   functions            crests_on_profile_insert and crest_award_sweep: one of each name, security definer,
--                        search_path=public, pg_temp, proacl {postgres=X/postgres} (owner only: revoked from
--                        public, anon, authenticated and service_role by 20261216000002, 20261216000004 and
--                        20261221000000, and create or replace keeps it), new_body true (the body prod holds is
--                        this migration's: a line of its code, looked for with comments taken out)
--
-- IF ONLY white_without_navy and profiles_without_navy are above 0 (usually the same number), someone signed
--   up during the push, before the new signup trigger was in place. The sweep repairs it within 10 minutes:
--   wait and run this again.
--
-- "holders" is for information: after the push the two numbers match, unless an account is being deleted.
-- ============================================================================
WITH expected_crests(id, kind, awardable, sort) AS (
  VALUES ('standard', 'standard', true, 1), ('standard_navy', 'standard', true, 2)
),
expected_functions(name, sig, new_code) AS (
  VALUES ('crests_on_profile_insert', 'public.crests_on_profile_insert()',
          '(new.id, ''standard_navy'', ''signup'', now(), now())'),
         ('crest_award_sweep', 'public.crest_award_sweep(integer,interval)',
          '(''standard_navy'', now())) as s(id, shown_at)')
),
functions AS (
  SELECT e.name,
         (SELECT count(*) FROM pg_proc o JOIN pg_namespace n ON n.oid = o.pronamespace
           WHERE n.nspname = 'public' AND o.proname = e.name) AS overloads,
         p.proacl::text AS proacl, p.prosecdef AS definer, p.proconfig::text AS config,
         coalesce(position(e.new_code IN regexp_replace(p.prosrc, '--[^\n]*', '', 'g')) > 0, false) AS new_body
    FROM expected_functions e
    LEFT JOIN pg_proc p ON p.oid = to_regprocedure(e.sig)
),
facts AS (
  SELECT
    (SELECT count(*) FROM supabase_migrations.schema_migrations WHERE version = '20270102000000') AS recorded,
    (SELECT count(*) FROM public.crests c JOIN expected_crests e
        ON e.id = c.id AND e.kind = c.kind AND e.awardable = c.awardable AND e.sort = c.sort) AS good_crests,
    (SELECT count(*) FROM public.crest_holdings w
      WHERE w.crest_id = 'standard'
        AND NOT EXISTS (SELECT 1 FROM public.account_deletions d WHERE d.user_id = w.user_id)
        AND NOT EXISTS (SELECT 1 FROM public.crest_holdings n
                         WHERE n.user_id = w.user_id AND n.crest_id = 'standard_navy')) AS white_without_navy,
    (SELECT count(*) FROM public.user_profiles p
      WHERE NOT EXISTS (SELECT 1 FROM public.account_deletions d WHERE d.user_id = p.id)
        AND NOT EXISTS (SELECT 1 FROM public.crest_holdings n
                         WHERE n.user_id = p.id AND n.crest_id = 'standard_navy')) AS profiles_without_navy,
    (SELECT count(*) FROM public.crest_holdings
      WHERE crest_id = 'standard_navy' AND revealed_at IS NULL) AS navy_unrevealed,
    (SELECT count(*) FROM public.user_profiles WHERE worn_crest_id = 'standard_navy') AS worn_navy,
    (SELECT count(*) FROM functions
      WHERE overloads = 1 AND definer AND new_body AND proacl = '{postgres=X/postgres}'
        AND config = '{"search_path=public, pg_temp"}') AS good_functions
)
SELECT jsonb_build_object(
  'pass', f.recorded = 1 AND f.good_crests = 2 AND f.white_without_navy = 0 AND f.profiles_without_navy = 0
          AND f.navy_unrevealed = 0
          AND f.worn_navy = 0 AND f.good_functions = 2,
  'recorded', f.recorded,
  'crest_rows', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'kind', c.kind,
                        'awardable', c.awardable, 'sort', c.sort) ORDER BY c.sort), '[]'::jsonb)
                   FROM public.crests c WHERE c.id IN (SELECT id FROM expected_crests)),
  'white_without_navy', f.white_without_navy,
  'profiles_without_navy', f.profiles_without_navy,
  'navy_unrevealed', f.navy_unrevealed,
  'worn_navy', f.worn_navy,
  'holders', (SELECT jsonb_build_object(
                  'standard', count(*) FILTER (WHERE crest_id = 'standard'),
                  'standard_navy', count(*) FILTER (WHERE crest_id = 'standard_navy'))
                FROM public.crest_holdings),
  'functions', (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.name) FROM functions x)
) AS check_result
  FROM facts f;

-- Post-push checks for 20261225000000_commit_claims_run_league_lock.sql (commit_claims_run takes the
-- league row FOR KEY SHARE first, before any other lock). Run in the Supabase SQL editor AFTER the real
-- `supabase db push`; submit each statement on its own. All are read-only.

-- A. The ACL survived the CREATE OR REPLACE (CLAUDE.md: proacl, never the migration's word).
--    EXPECT one row: prosecdef t, proconfig {"search_path=public, pg_temp"},
--    proacl {postgres=X/postgres,service_role=X/postgres}. No anon, no authenticated, no PUBLIC ("=") entry.
SELECT proname, prosecdef, proconfig, proacl
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public' AND proname = 'commit_claims_run';

-- A2. The same, as an assertion. EXPECT zero rows.
SELECT p.proname, p.proacl::text AS got, p.prosecdef, p.proconfig
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public' AND p.proname = 'commit_claims_run'
   AND (p.proacl::text IS DISTINCT FROM '{postgres=X/postgres,service_role=X/postgres}'
        OR p.prosecdef IS NOT TRUE
        OR p.proconfig::text IS DISTINCT FROM '{"search_path=public, pg_temp"}'
        OR (SELECT count(*) FROM pg_proc p2 JOIN pg_namespace n2 ON n2.oid = p2.pronamespace
             WHERE n2.nspname = 'public' AND p2.proname = 'commit_claims_run') <> 1)
UNION ALL
SELECT 'commit_claims_run missing', NULL, NULL, NULL
 WHERE NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                    WHERE n.nspname = 'public' AND p.proname = 'commit_claims_run');

-- B. The live body is the new one, and its locks run in order: the league row FIRST, then the run,
--    the order, then the claims. EXPECT one row: all_found t, in_order t.
--    prosrc KEEPS comments, and the comment above the locks quotes 'waiver-order:'. So every marker here
--    is a whole statement's text, never a bare name a comment could also quote (a bare-name version of
--    this check read in_order = false on the correct prod body, 2026-12-09).
--    supabase/tests/commit_claims_run_lock_checks_sql.pglite.test.ts runs this whole file on the chain.
SELECT position('perform 1 from public.leagues l where l.id = p_league_id for key share' in prosrc) > 0
       AND position('hashtextextended(''claims-run:''' in prosrc) > 0
       AND position('hashtextextended(''waiver-order:''' in prosrc) > 0
       AND position('perform 1 from public.claims c' in prosrc) > 0 AS all_found,
       position('perform 1 from public.leagues l where l.id = p_league_id for key share' in prosrc) < position('hashtextextended(''claims-run:''' in prosrc)
       AND position('hashtextextended(''claims-run:''' in prosrc) < position('hashtextextended(''waiver-order:''' in prosrc)
       AND position('hashtextextended(''waiver-order:''' in prosrc) < position('perform 1 from public.claims c' in prosrc) AS in_order
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public' AND p.proname = 'commit_claims_run';

-- D. _waiver_order_fill and reset_due_waiver_orders (PR #707 review): the league key share comes before
--    'waiver-order:', and the ACLs are unchanged. EXPECT two rows, both league_first t;
--    _waiver_order_fill proacl {postgres=X/postgres}; reset_due_waiver_orders {postgres=X/postgres,service_role=X/postgres}.
--    The league lock is matched as its whole statement (the two functions name the id differently, hence the pattern),
--    so neither a comment nor a FOR UPDATE on leagues can satisfy it.
SELECT proname,
       m.lock IS NOT NULL AND position(m.lock in prosrc) < position('pg_advisory_xact_lock(hashtextextended(''waiver-order:''' in prosrc) AS league_first,
       proacl
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  CROSS JOIN LATERAL (SELECT (regexp_match(p.prosrc, 'perform 1 from public\.leagues l where l\.id = [a-z_.]+ for key share'))[1] AS lock) m
 WHERE n.nspname = 'public' AND proname IN ('_waiver_order_fill', 'reset_due_waiver_orders')
 ORDER BY proname;

-- C. The migration is recorded (schema_migrations is the deploy truth). EXPECT one row.
SELECT version FROM supabase_migrations.schema_migrations WHERE version = '20261225000000';

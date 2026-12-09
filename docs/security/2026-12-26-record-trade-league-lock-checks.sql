-- Post-push checks for 20261226000000_record_trade_league_lock.sql (record_trade_atomic takes the league row
-- FOR KEY SHARE before the advisory lock 'record-trade:'; complete_league_season's lock-order comment corrected).
-- Run in the Supabase SQL editor AFTER the real `supabase db push`; submit each statement on its own. All are read-only.
--
-- prosrc KEEPS comments, and both bodies have comments that quote the locks. So every marker below is a whole
-- statement's text, never a bare name, AND it is searched in the body with its line comments removed
-- (regexp_replace(prosrc, '--[^\n]*', '', 'g'); neither body has '--' inside a string literal). Prose cannot satisfy
-- a check, and neither can a commented-out copy of a statement.
-- supabase/tests/record_trade_lock_checks_sql.pglite.test.ts runs this whole file on the chain, with decoys.

-- A. The ACLs and settings survived the CREATE OR REPLACE (CLAUDE.md: proacl, never the migration's word).
--    EXPECT two rows:
--      complete_league_season  prosecdef t  proconfig {search_path=public}
--      record_trade_atomic     prosecdef f  proconfig {"search_path=public, pg_temp",lock_timeout=5s}
--    both proacl {postgres=X/postgres,service_role=X/postgres}. No anon, no authenticated, no PUBLIC ("=") entry.
SELECT proname, prosecdef, proconfig, proacl
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public' AND proname IN ('record_trade_atomic', 'complete_league_season')
 ORDER BY proname;

-- A2. The same, as an assertion (one overload each, the expected settings). EXPECT zero rows.
SELECT p.proname, p.proacl::text AS got, p.prosecdef, p.proconfig
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public' AND p.proname IN ('record_trade_atomic', 'complete_league_season')
   AND (p.proacl::text IS DISTINCT FROM '{postgres=X/postgres,service_role=X/postgres}'
        OR p.prosecdef IS DISTINCT FROM (p.proname = 'complete_league_season')
        OR p.proconfig::text IS DISTINCT FROM CASE p.proname
             WHEN 'record_trade_atomic' THEN '{"search_path=public, pg_temp",lock_timeout=5s}'
             ELSE '{search_path=public}' END
        OR (SELECT count(*) FROM pg_proc p2 JOIN pg_namespace n2 ON n2.oid = p2.pronamespace
             WHERE n2.nspname = 'public' AND p2.proname = p.proname) <> 1)
UNION ALL
SELECT f || ' missing', NULL, NULL, NULL
  FROM unnest(ARRAY['record_trade_atomic', 'complete_league_season']) f
 WHERE NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                    WHERE n.nspname = 'public' AND p.proname = f);

-- B. record_trade_atomic: the league key share FIRST, then 'record-trade:', then the league read, then the trades
--    insert; and the key share appears exactly once. EXPECT one row: all_found t, in_order t, once t.
--    (in_order is false when the first marker is missing: position() = 0 would otherwise sort first.)
SELECT position(k.share in s.src) > 0 AND position(k.trade in s.src) > 0
       AND position(k.read in s.src) > 0 AND position(k.ins in s.src) > 0 AS all_found,
       position(k.share in s.src) > 0
       AND position(k.share in s.src) < position(k.trade in s.src)
       AND position(k.trade in s.src) < position(k.read in s.src)
       AND position(k.read in s.src) < position(k.ins in s.src) AS in_order,
       (length(s.src) - length(replace(s.src, k.share, ''))) / length(k.share) = 1 AS once
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  CROSS JOIN LATERAL (SELECT regexp_replace(p.prosrc, '--[^\n]*', '', 'g') AS src) s
  CROSS JOIN (SELECT 'perform 1 from public.leagues l where l.id = p_league_id for key share;' AS share,
                     'perform pg_advisory_xact_lock(hashtextextended(''record-trade:'' || p_league_id::text, 0));' AS trade,
                     'select l.draft_status, l.season_status, l.stake_mode, l.budget_amount, l.notional_per_slot,' AS read,
                     'insert into trades (league_id, user_id, symbol, action, quantity, price, total_value, funded_by_trade_id, slot_id)' AS ins) k
 WHERE n.nspname = 'public' AND p.proname = 'record_trade_atomic';

-- C. complete_league_season: the league FOR UPDATE, then 'record-trade:', then the season write (unchanged order);
--    and the old comment ("never waits on the row lock") is gone. EXPECT one row: all_found t, in_order t, comment_fixed t.
SELECT position(k.row_lock in s.src) > 0 AND position(k.trade in s.src) > 0 AND position(k.done in s.src) > 0 AS all_found,
       position(k.row_lock in s.src) > 0
       AND position(k.row_lock in s.src) < position(k.trade in s.src)
       AND position(k.trade in s.src) < position(k.done in s.src) AS in_order,
       position('never waits on the row lock' in p.prosrc) = 0 AS comment_fixed
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  CROSS JOIN LATERAL (SELECT regexp_replace(p.prosrc, '--[^\n]*', '', 'g') AS src) s
  CROSS JOIN (SELECT 'SELECT * INTO v_league FROM leagues WHERE id = p_league_id FOR UPDATE;' AS row_lock,
                     'PERFORM pg_advisory_xact_lock(hashtextextended(''record-trade:'' || p_league_id::text, 0));' AS trade,
                     'SET season_status = ''completed''' AS done) k
 WHERE n.nspname = 'public' AND p.proname = 'complete_league_season';

-- D. Inventory: every public function whose CODE (comments removed) takes the 'record-trade:' advisory lock.
--    EXPECT exactly two rows: complete_league_season, record_trade_atomic. A third is a new holder: check that it takes
--    the league row before the key (supabase/tests/record_trade_atomic_lock_order.test.ts has the same inventory).
SELECT p.proname
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public'
   AND regexp_replace(p.prosrc, '--[^\n]*', '', 'g') ~* 'pg_advisory_xact_lock\(hashtextextended\(''record-trade:'''
 ORDER BY p.proname;

-- E. The migration is recorded (schema_migrations is the deploy truth). EXPECT one row.
SELECT version FROM supabase_migrations.schema_migrations WHERE version = '20261226000000';

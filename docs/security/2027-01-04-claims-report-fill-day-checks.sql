-- ============================================================================
-- THE CLAIMS REPORT BY THE DATE A CLAIM FILLED: POST-PUSH CHECK
-- (supabase/migrations/20270104000000_claims_report_fill_day.sql)
--
-- Run in the Supabase SQL editor right AFTER the real `supabase db push`. ONE read-only query; the result
-- is ONE JSON cell. supabase/tests/claims_report_fill_day.pglite.test.ts runs this file on the whole
-- migration chain, before the migration (it fails) and after it.
--
-- EXPECT "pass": true, that is:
--   recorded            1
--   functions           get_claims_report and get_claims_report_days: overloads 1, returns_as_before true,
--                       definer true, stable true, config search_path=public, pg_temp,
--                       proacl {postgres=X/postgres,authenticated=X/postgres} (no anon, no service_role),
--                       new_body true: prod holds this migration's body (lines of its code, looked for with
--                       comments taken out and spacing evened)
--   resolved_check      true   claims_resolved_shape is there and validated: a won claim has a fill time
--   won_without_time    0      so no fill can drop out of the report
-- For information, not part of "pass":
--   won                 all filled claims
--   filled_another_date those that filled on an Eastern date other than their run date: the only ones the
--                       report moves. 0 is normal under the regular hours.
-- ============================================================================
WITH expected(name, sig, returns, code) AS (
  VALUES
    ('get_claims_report', 'public.get_claims_report(uuid,date)',
      'TABLE(served integer, "position" integer, user_id text, symbol text, quantity numeric, price numeric, sell_symbol text, sell_quantity numeric, sell_price numeric)',
      ARRAY['and (c.resolved_at at time zone ''America/New_York'')::date = p_run_date', 'where c.league_id = p_league_id', 'and c.status = ''won''',
            'and public._is_active_member(p_league_id)', 'order by c.run_date, 1 nulls last, 2 nulls last, c.id;']),
    ('get_claims_report_days', 'public.get_claims_report_days(uuid)',
      'TABLE(run_date date, filled_at timestamp with time zone)',
      ARRAY['select (c.resolved_at at time zone ''America/New_York'')::date, min(c.resolved_at)', 'where c.league_id = p_league_id', 'and c.status = ''won''',
            'and public._is_active_member(p_league_id)', 'group by 1 order by 1 desc;'])
),
functions AS (
  SELECT e.name,
         (SELECT count(*) FROM pg_proc o WHERE o.pronamespace = 'public'::regnamespace AND o.proname = e.name) AS overloads,
         pg_get_function_result(p.oid) = e.returns AS returns_as_before,
         p.prosecdef AS definer, p.provolatile = 's' AS stable, p.proconfig::text AS config, p.proacl::text AS proacl,
         (SELECT bool_and(position(c.line IN regexp_replace(regexp_replace(p.prosrc, '--[^\n]*', '', 'g'), '\s+', ' ', 'g')) > 0)
            FROM unnest(e.code) c(line)) AS new_body
    FROM expected e
    LEFT JOIN pg_proc p ON p.oid = to_regprocedure(e.sig)
),
facts AS (
  SELECT (SELECT count(*) FROM supabase_migrations.schema_migrations WHERE version = '20270104000000') AS recorded,
         EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conrelid = 'public.claims'::regclass AND conname = 'claims_resolved_shape' AND convalidated
                    AND pg_get_constraintdef(oid) = 'CHECK (((status = ''pending''::text) = (resolved_at IS NULL)))') AS resolved_check,
         count(*) FILTER (WHERE resolved_at IS NULL) AS won_without_time,
         count(*) AS won,
         count(*) FILTER (WHERE (resolved_at AT TIME ZONE 'America/New_York')::date <> run_date) AS filled_another_date
    FROM public.claims WHERE status = 'won'
)
SELECT jsonb_build_object(
  -- coalesce: a NULL anywhere is a fail, never a blank.
  'pass', coalesce(f.recorded = 1 AND f.resolved_check AND f.won_without_time = 0
          AND (SELECT count(*) = 2 AND bool_and(coalesce(x.overloads = 1 AND x.returns_as_before AND x.definer AND x.stable
                 AND x.config = '{"search_path=public, pg_temp"}'
                 AND x.proacl = '{postgres=X/postgres,authenticated=X/postgres}' AND x.new_body, false)) FROM functions x), false),
  'recorded', f.recorded,
  'functions', (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.name) FROM functions x),
  'resolved_check', f.resolved_check,
  'won_without_time', f.won_without_time,
  'won', f.won,
  'filled_another_date', f.filled_another_date) AS check_result
  FROM facts f;

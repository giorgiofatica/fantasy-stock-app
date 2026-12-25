-- ============================================================================
-- WEEK-END SECOND CHANCES: POST-PUSH CHECK
-- (supabase/migrations/20270101000000_week_end_second_chances.sql)
--
-- Run in the Supabase SQL editor AFTER the real `supabase db push`. ONE read-only
-- query; the result is ONE JSON cell. It reads the cron commands but returns only
-- yes/no facts about them: no command text and no key is printed.
-- supabase/tests/week_end_second_chances.pglite.test.ts runs this file on the
-- whole migration chain, with decoys.
--
-- EXPECT "pass": true, that is:
--   recorded                1
--   jobs                    two rows, active true, timeout_180000 true, vault_cron_apikey true,
--                           key_literal false, retry_header false:
--                             process-weekly-matchups-heal-mon-tue  50 15 * * 1,2  process-week-results
--                             snapshot-week-end-heal-sat            35 14 * * 6    snapshot-week-end
--   waiting_league_weeks    0 (league-weeks past week_end with no result; above 0 is not a failure of
--                           this push: the next firing of the new jobs works on them)
--
-- AFTER THE NEXT SATURDAY 15:00Z / MONDAY 15:50Z, by EFFECT (success-signals, CLAUDE.md):
--   status_rows lists cron_job_status for both functions over the last 4 days, and
--   waiting_league_weeks must be 0.
-- ============================================================================
WITH expected(jobname, schedule, fn) AS (
  VALUES ('snapshot-week-end-heal-sat', '35 14 * * 6', 'snapshot-week-end'),
         ('process-weekly-matchups-heal-mon-tue', '50 15 * * 1,2', 'process-week-results')
),
jobs AS (
  SELECT j.jobname, j.schedule, j.active,
         substring(j.command from '/functions/v1/([a-z-]+)''') AS posts_to,
         j.command LIKE '%timeout_milliseconds := 180000%' AS timeout_180000,
         j.command LIKE '%vault.decrypted_secrets WHERE name = ''cron_apikey''%' AS vault_cron_apikey,
         j.command ~ '(eyJ[A-Za-z0-9_-]{20,}|sb_secret_|sb_publishable_)' AS key_literal,
         j.command LIKE '%X-Retry-Attempt%' AS retry_header
    FROM cron.job j
   WHERE j.jobname IN (SELECT jobname FROM expected)
),
good AS (
  SELECT count(*) AS n
    FROM jobs j JOIN expected e
      ON e.jobname = j.jobname AND e.schedule = j.schedule AND e.fn = j.posts_to
   WHERE j.active AND j.timeout_180000 AND j.vault_cron_apikey AND NOT j.key_literal AND NOT j.retry_header
),
recorded AS (
  SELECT count(*) AS n FROM supabase_migrations.schema_migrations WHERE version = '20270101000000'
)
SELECT jsonb_build_object(
  'pass', (SELECT n FROM recorded) = 1 AND (SELECT n FROM good) = 2 AND (SELECT count(*) FROM jobs) = 2,
  'recorded', (SELECT n FROM recorded),
  'jobs', (SELECT coalesce(jsonb_agg(to_jsonb(j) ORDER BY j.jobname), '[]'::jsonb) FROM jobs j),
  'waiting_league_weeks', (SELECT count(*) FROM (
      SELECT 1 FROM public.matchups
       WHERE team1_gain IS NULL AND team1_user_id IS NOT NULL AND week_end < now()
       GROUP BY league_id, week_number) w),
  'status_rows', (SELECT coalesce(jsonb_agg(jsonb_build_object(
      'job', s.job_name, 'date', s.run_date, 'status', s.status, 'message', s.error_message)
      ORDER BY s.run_date, s.job_name), '[]'::jsonb)
    FROM public.cron_job_status s
   WHERE s.job_name IN ('snapshot-week-end', 'process-week-results') AND s.run_date >= current_date - 4)
) AS check_result;

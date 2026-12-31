-- ============================================================================
-- MIDWEEK REPAIR OF OPENING PRICES: POST-PUSH CHECK
-- (supabase/migrations/20270105000000_week_start_midweek_repair.sql)
--
-- Run in the Supabase SQL editor AFTER the real `supabase db push`. ONE read-only query; the result
-- is ONE JSON cell. It reads the cron command and the vault entry but returns only yes/no facts about
-- them: no command text and no key is printed.
--
-- EXPECT "pass": true, that is:
--   recorded                1
--   vault_cron_apikey_set   true (the entry exists once and is not empty)
--   jobs                    one row: snapshot-week-start-heal, 5 15 * * 3,4,5, active true, posts_to
--                           snapshot-week-start, same_command_as_sibling true (snapshot-week-start-window,
--                           whitespace aside), timeout_180000 true, vault_cron_apikey true,
--                           key_literal false, retry_header false
--
-- LATER, by EFFECT (not part of "pass"): status_rows lists the job's status for the last 4 days. After a
-- Wednesday 15:05Z there must be a row dated that day; without one the run did not happen.
-- ============================================================================
WITH commands AS (
  -- Every job's command with runs of whitespace collapsed. Never selected into the output.
  SELECT jobname, schedule, active, btrim(regexp_replace(command, '\s+', ' ', 'g')) AS cmd FROM cron.job
),
jobs AS (
  SELECT j.jobname, j.schedule, j.active,
         substring(j.cmd from '/functions/v1/([a-z-]+)''') AS posts_to,
         coalesce(j.cmd = s.cmd, false) AS same_command_as_sibling,
         j.cmd LIKE '%timeout_milliseconds := 180000%' AS timeout_180000,
         j.cmd LIKE '%vault.decrypted_secrets WHERE name = ''cron_apikey''%' AS vault_cron_apikey,
         j.cmd ~ '(eyJ[A-Za-z0-9_-]{20,}|sb_secret_|sb_publishable_)' AS key_literal,
         j.cmd LIKE '%X-Retry-Attempt%' AS retry_header
    FROM commands j
    LEFT JOIN commands s ON s.jobname = 'snapshot-week-start-window'
   WHERE j.jobname = 'snapshot-week-start-heal'
),
good AS (
  SELECT count(*) AS n FROM jobs
   WHERE schedule = '5 15 * * 3,4,5' AND active AND posts_to = 'snapshot-week-start' AND same_command_as_sibling
     AND timeout_180000 AND vault_cron_apikey AND NOT key_literal AND NOT retry_header
),
vault_key AS (
  SELECT count(*) = 1 AND coalesce(bool_and(length(btrim(decrypted_secret)) > 0), false) AS is_set
    FROM vault.decrypted_secrets WHERE name = 'cron_apikey'
),
recorded AS (
  SELECT count(*) AS n FROM supabase_migrations.schema_migrations WHERE version = '20270105000000'
)
SELECT jsonb_build_object(
  'pass', (SELECT n FROM recorded) = 1 AND (SELECT is_set FROM vault_key)
          AND (SELECT n FROM good) = 1 AND (SELECT count(*) FROM jobs) = 1,
  'recorded', (SELECT n FROM recorded),
  'vault_cron_apikey_set', (SELECT is_set FROM vault_key),
  'jobs', (SELECT coalesce(jsonb_agg(to_jsonb(j)), '[]'::jsonb) FROM jobs j),
  'status_rows', (SELECT coalesce(jsonb_agg(jsonb_build_object(
      'job', s.job_name, 'date', s.run_date, 'status', s.status, 'message', s.error_message)
      ORDER BY s.run_date), '[]'::jsonb)
    FROM public.cron_job_status s
   WHERE s.job_name = 'snapshot-week-start' AND s.run_date >= current_date - 4)
) AS check_result;

-- ============================================================================
-- WEEKEND SECOND CHANCES: POST-PUSH CHECK
-- (supabase/migrations/20270101000000_week_end_second_chances.sql)
--
-- Run in the Supabase SQL editor AFTER the real `supabase db push`, and again after
-- the first Sunday 15:00Z. ONE read-only query; the result is ONE JSON cell. It reads
-- the cron commands and the vault entry but returns only yes/no facts about them: no
-- command text and no key is printed.
-- supabase/tests/week_end_second_chances.pglite.test.ts runs this file on the
-- whole migration chain, with decoys.
--
-- BEFORE RUNNING: in the line marked PUSH TIME, put the time of the push (UTC). The
-- database does not record when a migration was applied. Left as it is (the day this
-- file was written), a Sunday between that day and the push reads "no", never "yes".
--
-- EXPECT "pass": true, that is:
--   recorded                1
--   vault_cron_apikey_set   true (the entry exists once and is not empty)
--   jobs                    two rows, active true, same_command_as_sibling true (whitespace
--                           aside: snapshot-week-end-window, process-weekly-matchups-window),
--                           timeout_180000 true, vault_cron_apikey true, key_literal false,
--                           retry_header false:
--                             process-weekly-matchups-heal-sun  0 15 * * 0     process-week-results
--                             snapshot-week-end-heal-weekend    35 14 * * 0,6  snapshot-week-end
--   waiting_league_weeks    0 (league-weeks past week_end with no result; above 0 is not a failure of
--                           this push: the next firing of the new jobs works on them)
--
-- AFTER THE FIRST SUNDAY 15:00Z, by EFFECT (success-signals, CLAUDE.md). Not part of "pass":
--   sunday_run              for each function, "yes" or "no": is there a cron_job_status row dated
--                           that Sunday? "no" means the job did not run or its call was refused,
--                           even when nothing is waiting. "not due yet" before that Sunday.
--   status_rows             the rows of the last 4 days: read their status; "yes" says only that a
--                           run wrote one. waiting_league_weeks must be 0.
-- ============================================================================
WITH clock(now_at, applied_at) AS (
  VALUES (now(), timestamptz '2026-12-24 00:00+00')  -- PUSH TIME: replace with the time of the db push
),
expected(jobname, schedule, fn, sibling) AS (
  VALUES ('snapshot-week-end-heal-weekend', '35 14 * * 0,6', 'snapshot-week-end', 'snapshot-week-end-window'),
         ('process-weekly-matchups-heal-sun', '0 15 * * 0', 'process-week-results', 'process-weekly-matchups-window')
),
commands AS (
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
    FROM expected e
    JOIN commands j ON j.jobname = e.jobname
    LEFT JOIN commands s ON s.jobname = e.sibling
),
good AS (
  SELECT count(*) AS n
    FROM jobs j JOIN expected e
      ON e.jobname = j.jobname AND e.schedule = j.schedule AND e.fn = j.posts_to
   WHERE j.active AND j.same_command_as_sibling AND j.timeout_180000 AND j.vault_cron_apikey
     AND NOT j.key_literal AND NOT j.retry_header
),
vault_key AS (
  SELECT count(*) = 1 AND coalesce(bool_and(length(btrim(decrypted_secret)) > 0), false) AS is_set
    FROM vault.decrypted_secrets WHERE name = 'cron_apikey'
),
recorded AS (
  SELECT count(*) AS n FROM supabase_migrations.schema_migrations WHERE version = '20270101000000'
),
sunday AS (
  -- The latest Sunday (UTC) whose 15:00Z has passed, and whether it came after the push.
  SELECT d.day, ((d.day + time '15:00') AT TIME ZONE 'UTC') > c.applied_at AS due
    FROM clock c
   CROSS JOIN LATERAL (SELECT (c.now_at AT TIME ZONE 'UTC') - interval '15 hours' AS t) u
   CROSS JOIN LATERAL (SELECT u.t::date - extract(dow FROM u.t)::int AS day) d
)
SELECT jsonb_build_object(
  'pass', (SELECT n FROM recorded) = 1 AND (SELECT is_set FROM vault_key)
          AND (SELECT n FROM good) = 2 AND (SELECT count(*) FROM jobs) = 2,
  'recorded', (SELECT n FROM recorded),
  'vault_cron_apikey_set', (SELECT is_set FROM vault_key),
  'jobs', (SELECT coalesce(jsonb_agg(to_jsonb(j) ORDER BY j.jobname), '[]'::jsonb) FROM jobs j),
  'waiting_league_weeks', (SELECT count(*) FROM (
      SELECT 1 FROM public.matchups
       WHERE team1_gain IS NULL AND team1_user_id IS NOT NULL AND week_end < now()
       GROUP BY league_id, week_number) w),
  'sunday_run', (SELECT jsonb_build_object('sunday', s.day) || jsonb_object_agg(e.fn,
        CASE WHEN NOT s.due THEN 'not due yet'
             WHEN (SELECT count(*) FROM public.cron_job_status c WHERE c.job_name = e.fn AND c.run_date = s.day) > 0 THEN 'yes'
             ELSE 'no' END)
      FROM sunday s CROSS JOIN expected e GROUP BY s.day),
  'status_rows', (SELECT coalesce(jsonb_agg(jsonb_build_object(
      'job', s.job_name, 'date', s.run_date, 'status', s.status, 'message', s.error_message)
      ORDER BY s.run_date, s.job_name), '[]'::jsonb)
    FROM public.cron_job_status s
   WHERE s.job_name IN ('snapshot-week-end', 'process-week-results') AND s.run_date >= current_date - 4)
) AS check_result;

-- A midweek repair run for a week's OPENING prices. Sibling of 20270101000000_week_end_second_chances.sql.
--
-- WHY. The opening prices are asked for on Monday and Tuesday only (snapshot-week-start, -1505z, -window, and
--   their two retries). If the price supplier gives none of those runs an answer, nothing asks again until the
--   next Sunday evening or Monday, so the week cannot be closed or scored on its Friday: every game that waits
--   is scored a week late. The league simulator played it (rule W3, 2026-12-30; scenario hanging-opens, which
--   lands in its own pull request): one hang from Monday's open to
--   Tuesday's last retry left 4 of 16 leagues a week late on today's hours, and all 16 on the 23-hour hours.
--   A week that opens on a Tuesday (holiday Monday) has only that one day of runs.
--
-- WHAT IT ADDS (pg_cron runs in GMT). Nothing existing is named, moved or changed.
--
--   job                        schedule         posts to             why then
--   snapshot-week-start-heal   5 15 * * 3,4,5   snapshot-week-start  Wednesday, Thursday and Friday, at the time
--                                                                    of Monday's and Tuesday's last firing. Friday's
--                                                                    is before the week's close in both clock
--                                                                    seasons, on a half day too (18:00Z at the
--                                                                    earliest), so Friday's runs close and score it.
--                                                                    When Friday is a holiday the week closes on
--                                                                    Thursday: Wednesday's and Thursday's are before
--                                                                    the close, and Friday's is still before the
--                                                                    week-end run (21:05Z).
--
--   A league whose opening prices are all saved is left alone: no price is asked for and nothing is written
--   (per-position gate, snapshot-week-start/plan.ts classifyPositionCoverage). A missing one is read from
--   history by the rule Tuesday's run already uses: the opening day's price, or an earlier close when the stock
--   has none that day. Never today's price. No X-Retry-Attempt: each firing is attempt 1.
--
-- KNOWN AND ACCEPTED: a week whose opening prices cannot be read by Friday's last retry (about 15:20Z) is still
--   late. Nothing asks for them again before that Friday's week-end run.
--
-- HOW. cron.schedule(job_name text, schedule text, command text), as every cron migration here. The command is
--   the post of snapshot-week-start-window: apikey read from vault.decrypted_secrets ('cron_apikey'), no key
--   literal, timeout_milliseconds := 180000 (cron_timeouts.pglite.test.ts).
--
-- ONE STATEMENT: a single DO block, so it applies whole or not at all. PRE-FLIGHT aborts, changing nothing,
--   unless snapshot-week-start-1505z is live once, active, on 5 15 * * 1,2, and the new name is free.
--   POST-CHECKS: the new job is live once, active, on schedule, timeout, vault apikey; every other cron.job row
--   is unchanged, except the one-shot '<snapshot-week-start|end>-retry-<n>' jobs.
--
-- HUMAN ACTIONS (Giorgio):
--   1. `supabase db push` (check that `--dry-run` lists this file and nothing unexpected first). No function
--      deploy, no secret, no vault change. TIMING: no rule; safe at any hour.
--   2. After the push: run docs/security/2027-01-05-week-start-midweek-repair-checks.sql (read-only, one JSON
--      cell, expect "pass": true), then re-capture docs/architecture/db-snapshot.json.

DO $mig$
DECLARE
  n int;
  others_before text;
  others_after text;
BEGIN
  -- PRE-FLIGHT 1: the last Monday and Tuesday firing, which this one repeats midweek, is as its migration left it.
  SELECT count(*) INTO n FROM cron.job WHERE jobname = 'snapshot-week-start-1505z';
  IF n <> 1 THEN
    RAISE EXCEPTION 'pre-flight: cron job snapshot-week-start-1505z is live % times, expected once. Aborting before changing anything.', n;
  END IF;
  SELECT count(*) INTO n FROM cron.job
   WHERE jobname = 'snapshot-week-start-1505z' AND schedule = '5 15 * * 1,2' AND active;
  IF n <> 1 THEN
    RAISE EXCEPTION 'pre-flight: cron job snapshot-week-start-1505z is not active on schedule 5 15 * * 1,2. Aborting before changing anything.';
  END IF;

  -- PRE-FLIGHT 2: the new name is free (scheduling an existing name would silently replace that job).
  SELECT count(*) INTO n FROM cron.job WHERE jobname = 'snapshot-week-start-heal';
  IF n > 0 THEN
    RAISE EXCEPTION 'pre-flight: snapshot-week-start-heal is already scheduled; refusing to replace it. Aborting before changing anything.';
  END IF;

  -- What must not change: every other job (unnamed ones included; same jobid), the transient retry jobs aside.
  SELECT md5(coalesce(string_agg(format('%s|%s|%s|%s|%s', jobid, jobname, schedule, active, command), E'\n'
                                 ORDER BY jobname NULLS LAST, jobid), ''))
    INTO others_before
    FROM cron.job
   WHERE (jobname IS NULL OR jobname <> 'snapshot-week-start-heal')
     AND (jobname IS NULL OR jobname !~ '^snapshot-week-(start|end)-retry-[0-9]+$');

  PERFORM cron.schedule(
    'snapshot-week-start-heal',
    '5 15 * * 3,4,5',
    $cmd$
  SELECT net.http_post(
    url := 'https://haiaaifjcclsvmkfqgmd.supabase.co/functions/v1/snapshot-week-start',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'apikey', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'cron_apikey' LIMIT 1)
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 180000
  );
  $cmd$
  );

  -- POST-CHECK 1: live once, active, on schedule, with the timeout and the vault apikey.
  SELECT count(*) INTO n FROM cron.job WHERE jobname = 'snapshot-week-start-heal';
  IF n <> 1 THEN
    RAISE EXCEPTION 'post-check: cron job snapshot-week-start-heal is live % times, expected once', n;
  END IF;
  SELECT count(*) INTO n FROM cron.job
   WHERE jobname = 'snapshot-week-start-heal' AND schedule = '5 15 * * 3,4,5' AND active
     AND command LIKE '%timeout_milliseconds := 180000%'
     AND command LIKE '%vault.decrypted_secrets WHERE name = ''cron_apikey''%';
  IF n <> 1 THEN
    RAISE EXCEPTION 'post-check: cron job snapshot-week-start-heal is not live as expected (schedule 5 15 * * 3,4,5, active, timeout, vault apikey)';
  END IF;

  -- POST-CHECK 2: every other job is exactly as it was.
  SELECT md5(coalesce(string_agg(format('%s|%s|%s|%s|%s', jobid, jobname, schedule, active, command), E'\n'
                                 ORDER BY jobname NULLS LAST, jobid), ''))
    INTO others_after
    FROM cron.job
   WHERE (jobname IS NULL OR jobname <> 'snapshot-week-start-heal')
     AND (jobname IS NULL OR jobname !~ '^snapshot-week-(start|end)-retry-[0-9]+$');
  IF others_after IS DISTINCT FROM others_before THEN
    RAISE EXCEPTION 'post-check: a cron job this file does not name changed';
  END IF;
END
$mig$;

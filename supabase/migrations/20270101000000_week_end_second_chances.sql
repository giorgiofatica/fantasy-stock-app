-- Two second chances for a week the price supplier missed. Sibling of 20261231000000_price_cron_window_timing.sql.
--
-- WHY. Off `regular` (`extended`, built, not switched on) a winter week closes Friday 20:00 ET (Sat 01:00Z).
--   Its closing prices are asked for at Sat 01:25Z, 01:30Z and 01:35Z. If the supplier is down for those
--   minutes, nothing asks again until Monday 15:30Z (snapshot-week-end-heal). The scoring runs at Sat 01:45Z
--   and 15:00Z rightly refuse an unclosed week, and after Monday's repair no scoring run comes until Friday
--   21:15Z: a 20-minute outage leaves the week unscored for a week. An outage lasting all of Saturday ends
--   the same way under `regular`, today's schedule.
--
-- WHAT IT ADDS (pg_cron runs in GMT). Nothing existing is named, moved or changed.
--
--   job                                   schedule      posts to              why then
--   snapshot-week-end-heal-sat            35 14 * * 6   snapshot-week-end     after every week has closed and its
--                                                                             20-minute read wait, in both clock
--                                                                             seasons; its two retries (5 min
--                                                                             apart, each after a run of at most
--                                                                             150 s) end by 14:51:30Z, before the
--                                                                             15:00Z scoring run
--   process-weekly-matchups-heal-mon-tue  50 15 * * 1,2 process-week-results  after snapshot-week-end-heal (15:30Z;
--                                                                             it sends attempt 3, so it has no
--                                                                             retry) and after the 15:05Z
--                                                                             week-start firing's retries
--                                                                             (ended by 15:21:30Z)
--
--   Neither sends X-Retry-Attempt: each firing is attempt 1. A week already closed or scored is left alone
--   (per-participant gate snapshot-week-end/close.ts classifyCloseCoverage; process-week-results selects
--   only matchups with team1_gain NULL).
--
-- WHAT A MONDAY SCORING RUN CAN DO FOR THE FIRST TIME AFTER THE NEXT WEEK HAS OPENED (only for a week that
--   would otherwise wait until Friday; function behaviour, unchanged here):
--     - a playoff bracket seeded then starts at the NEXT trading day's open (its creation is the floor);
--     - a later-round pairing filled then has its starting prices written by Tuesday's week-start firings
--       (one filled on Tuesday at 15:50Z waits for the following Monday's);
--     - the waiver order reset lands after Monday's claims run, so it undoes that run's move-to-the-back;
--     - `regular`, week 1 only: a manager with holdings and NO snapshot row can be scored from the latest
--       price (the fallback allows 72 h after week_end), which on Monday is Monday's price, not Friday's.
--
-- HOW. cron.schedule(job_name text, schedule text, command text), as every cron migration here. Each command
--   is the post of the matching -window job of 20261220000001: apikey read from vault.decrypted_secrets
--   ('cron_apikey'), no key literal, timeout_milliseconds := 180000 (cron_timeouts.pglite.test.ts).
--
-- ONE STATEMENT: a single DO block, so it applies whole or not at all.
--   PRE-FLIGHT aborts, changing nothing, unless the two jobs the new times are chosen around are live once,
--   active, on their schedules (snapshot-week-end-heal 30 15 * * 1,2; process-weekly-matchups-heal-sat
--   0 15 * * 6), and neither new name is already scheduled. POST-CHECKS: (1) the two new jobs live once
--   each, active, on schedule, timeout, vault apikey; (2) every other cron.job row unchanged (jobid, name,
--   schedule, active, command; unnamed rows included), except the one-shot
--   '<snapshot-week-start|end>-retry-<n>' jobs schedule_snapshot_retry creates and drops on its own.
--
-- HUMAN ACTIONS (Giorgio):
--   1. `supabase db push` (check `--dry-run` lists this file and nothing unexpected first). No function
--      deploy, no secret, no vault change.
--   TIMING: no rule; safe at any hour. The first firing after the push scores or closes any week that is
--   then still waiting, so read this before pushing (expected: no rows):
--      SELECT league_id, week_number FROM public.matchups
--       WHERE team1_gain IS NULL AND team1_user_id IS NOT NULL AND week_end < now() GROUP BY 1, 2;
--   2. After the push: run docs/security/2027-01-01-week-end-second-chances-checks.sql (read-only, one JSON
--      cell, expect "pass": true), then re-capture docs/architecture/db-snapshot.json.

DO $mig$
DECLARE
  r record;
  n int;
  others_before text;
  others_after text;
BEGIN
  -- PRE-FLIGHT 1: the jobs the new times are placed around are as their migrations left them.
  FOR r IN SELECT * FROM (VALUES
      ('snapshot-week-end-heal', '30 15 * * 1,2'),
      ('process-weekly-matchups-heal-sat', '0 15 * * 6')
  ) AS t(jobname, schedule)
  LOOP
    SELECT count(*) INTO n FROM cron.job WHERE jobname = r.jobname;
    IF n <> 1 THEN
      RAISE EXCEPTION 'pre-flight: cron job % is live % times, expected once. Aborting before changing anything.', r.jobname, n;
    END IF;
    SELECT count(*) INTO n FROM cron.job WHERE jobname = r.jobname AND schedule = r.schedule AND active;
    IF n <> 1 THEN
      RAISE EXCEPTION 'pre-flight: cron job % is not active on schedule %. Aborting before changing anything.', r.jobname, r.schedule;
    END IF;
  END LOOP;

  -- PRE-FLIGHT 2: the new names are free (scheduling an existing name would silently replace that job).
  SELECT count(*) INTO n FROM cron.job
   WHERE jobname IN ('snapshot-week-end-heal-sat', 'process-weekly-matchups-heal-mon-tue');
  IF n > 0 THEN
    RAISE EXCEPTION 'pre-flight: a new job name is already scheduled; refusing to replace it. Aborting before changing anything.';
  END IF;

  -- What must not change: every other job (unnamed ones included; same jobid), the transient retry jobs aside.
  SELECT md5(coalesce(string_agg(format('%s|%s|%s|%s|%s', jobid, jobname, schedule, active, command), E'\n'
                                 ORDER BY jobname NULLS LAST, jobid), ''))
    INTO others_before
    FROM cron.job
   WHERE (jobname IS NULL OR jobname NOT IN ('snapshot-week-end-heal-sat', 'process-weekly-matchups-heal-mon-tue'))
     AND (jobname IS NULL OR jobname !~ '^snapshot-week-(start|end)-retry-[0-9]+$');

  PERFORM cron.schedule(
    'snapshot-week-end-heal-sat',
    '35 14 * * 6',
    $cmd$
  SELECT net.http_post(
    url := 'https://haiaaifjcclsvmkfqgmd.supabase.co/functions/v1/snapshot-week-end',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'apikey', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'cron_apikey' LIMIT 1)
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 180000
  );
  $cmd$
  );

  PERFORM cron.schedule(
    'process-weekly-matchups-heal-mon-tue',
    '50 15 * * 1,2',
    $cmd$
  SELECT net.http_post(
    url := 'https://haiaaifjcclsvmkfqgmd.supabase.co/functions/v1/process-week-results',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'apikey', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'cron_apikey' LIMIT 1)
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 180000
  );
  $cmd$
  );

  -- POST-CHECK 1: both live once, active, on schedule, with the timeout and the vault apikey.
  FOR r IN SELECT * FROM (VALUES
      ('snapshot-week-end-heal-sat', '35 14 * * 6'),
      ('process-weekly-matchups-heal-mon-tue', '50 15 * * 1,2')
  ) AS t(jobname, schedule)
  LOOP
    SELECT count(*) INTO n FROM cron.job WHERE jobname = r.jobname;
    IF n <> 1 THEN
      RAISE EXCEPTION 'post-check: cron job % is live % times, expected once', r.jobname, n;
    END IF;
    SELECT count(*) INTO n FROM cron.job
     WHERE jobname = r.jobname AND schedule = r.schedule AND active
       AND command LIKE '%timeout_milliseconds := 180000%'
       AND command LIKE '%vault.decrypted_secrets WHERE name = ''cron_apikey''%';
    IF n <> 1 THEN
      RAISE EXCEPTION 'post-check: cron job % is not live as expected (schedule %, active, timeout, vault apikey)', r.jobname, r.schedule;
    END IF;
  END LOOP;

  -- POST-CHECK 2: every other job is exactly as it was.
  SELECT md5(coalesce(string_agg(format('%s|%s|%s|%s|%s', jobid, jobname, schedule, active, command), E'\n'
                                 ORDER BY jobname NULLS LAST, jobid), ''))
    INTO others_after
    FROM cron.job
   WHERE (jobname IS NULL OR jobname NOT IN ('snapshot-week-end-heal-sat', 'process-weekly-matchups-heal-mon-tue'))
     AND (jobname IS NULL OR jobname !~ '^snapshot-week-(start|end)-retry-[0-9]+$');
  IF others_after IS DISTINCT FROM others_before THEN
    RAISE EXCEPTION 'post-check: a cron job this file does not name changed';
  END IF;
END
$mig$;

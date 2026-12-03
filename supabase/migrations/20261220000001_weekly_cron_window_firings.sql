-- The trading-hours switch, pull request 3: the scored week follows the window (part 2 of 2).
-- Spec: docs/plans/2026-12-02-market-hours-switch-build-spec.md section 4b. Ships on TODAY's hours.
--
-- WHAT IT ADDS: three cron jobs, firing shortly after the moments a longer trading window would open
--   and close the week, ALONGSIDE today's jobs (which are not touched). Then either schedule in
--   trading_schedules is served with no cron edit: the switch stays the only thing a person changes.
--
--   job                              schedule (GMT)     posts to               why then
--   snapshot-week-start-window       5 1,2 * * 1,2      snapshot-week-start    `extended` opens the week Sunday
--                                                                              21:00 ET = Mon 01:00Z (EDT) or
--                                                                              02:00Z (EST); a Monday holiday
--                                                                              moves it to Monday 21:00 ET, so
--                                                                              Tuesday too (today's job fires
--                                                                              Mon and Tue for the same reason)
--   snapshot-week-end-window         5 0,1 * * 6        snapshot-week-end      `extended` closes the week Friday
--                                                                              20:00 ET = Sat 00:00Z (EDT) or
--                                                                              01:00Z (EST); a 17:00 half-day
--                                                                              Friday (EST) is 22:00Z, also
--                                                                              before 00:05Z; a Friday holiday
--                                                                              closes Thursday, before today's
--                                                                              Friday 21:05Z job
--   process-weekly-matchups-window   25 0,1 * * 6       process-week-results   after each week-end firing and
--                                                                              its two +5 min retries
--
--   One firing of each pair is always early by an hour (EDT vs EST). That is by design: pg_cron runs in
--   GMT, and the jobs, not the cron, decide whether their moment has come.
--
-- THE JOBS DECIDE, NOT THE CRON. Each firing is an ordinary run of the same function. It computes the
--   week's cut from the trading windows under the schedule in force (_shared/week-window.ts weekCut,
--   20261220000000), and:
--     - before the week's open (week start) or close (week end, scoring) it does nothing and SAYS so:
--       'not yet due' in cron_job_status, a different answer from 'already complete';
--     - "already complete" is judged PER PARTICIPANT by the existing gates (snapshot-week-start/plan.ts
--       classifyCoverage, snapshot-week-end/close.ts classifyCloseCoverage, process-week-results'
--       decideUserScorer / decideMatchupScoring), never by "a row exists". A partial write left by one
--       run is completed by the next, at these moments as at today's;
--     - scoring refuses a week whose close has not come (process-week-results/week-closed.ts).
--   Under `regular` (how this ships) every new firing finds its week not yet due, or already complete,
--   and writes nothing; if an earlier run left a league incomplete, the new firing heals it exactly as
--   today's next firing would (same functions, same per-participant gates; the snapshot session is
--   not "today" in UTC at these hours, so the same past-session price rules apply as to today's heals).
--   A no-op run's 'success' (work=0) never overwrites a same-day row that recorded work or a failure
--   (_shared/job-status.ts).
--
-- Every net.http_post carries timeout_milliseconds := 180000 (CLAUDE.md "Success signals" #8;
--   supabase/tests/cron_timeouts.pglite.test.ts enforces it). The apikey is read from
--   vault.decrypted_secrets, as in every existing cron; no key literal. No X-Retry-Attempt header:
--   each firing is attempt 1, and the functions' own retry chain (schedule_snapshot_retry, keyed on
--   the FUNCTION name) reaches the last attempt exactly as for today's firings
--   (supabase/tests/step5_final_attempts.test.ts).
--
-- ONE STATEMENT: a single DO block, so it applies whole or not at all however the CLI splits the
--   file. A pre-flight aborts, changing nothing, if any of the three names is already scheduled
--   (cron.schedule on an existing name would silently REPLACE that job). A post-check confirms all
--   three are live, active, on their schedules, with the timeout.
--
-- HUMAN ACTIONS (Giorgio): `supabase db push` from the deploy checkout applies 20261220000000 and this
--   file; then the three function deploys; checks in docs/security/2026-12-20-scored-week-window-checks.sql.
--   Read-only verification of this file:
--     SELECT jobname, schedule, active, command FROM cron.job
--      WHERE jobname IN ('snapshot-week-start-window', 'snapshot-week-end-window', 'process-weekly-matchups-window')
--      ORDER BY jobname;

DO $mig$
DECLARE
  r record;
  n int;
BEGIN
  -- Pre-flight: none of the three may exist yet.
  SELECT count(*) INTO n FROM cron.job
   WHERE jobname IN ('snapshot-week-start-window', 'snapshot-week-end-window', 'process-weekly-matchups-window');
  IF n > 0 THEN
    RAISE EXCEPTION 'a window-firing cron job is already scheduled (% of 3); refusing to replace it. Aborting before changing anything.', n;
  END IF;

  PERFORM cron.schedule(
    'snapshot-week-start-window',
    '5 1,2 * * 1,2',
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

  PERFORM cron.schedule(
    'snapshot-week-end-window',
    '5 0,1 * * 6',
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
    'process-weekly-matchups-window',
    '25 0,1 * * 6',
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

  -- Post-condition: all three live, active, on their schedules, each with the timeout.
  FOR r IN SELECT * FROM (VALUES
      ('snapshot-week-start-window', '5 1,2 * * 1,2'),
      ('snapshot-week-end-window', '5 0,1 * * 6'),
      ('process-weekly-matchups-window', '25 0,1 * * 6')
  ) AS t(jobname, schedule)
  LOOP
    SELECT count(*) INTO n FROM cron.job
     WHERE jobname = r.jobname AND schedule = r.schedule AND active
       AND command LIKE '%timeout_milliseconds := 180000%';
    IF n <> 1 THEN
      RAISE EXCEPTION 'post-check: cron job % is not live as expected (% matching rows)', r.jobname, n;
    END IF;
  END LOOP;
END
$mig$;

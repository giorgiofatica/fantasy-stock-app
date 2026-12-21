-- Price work, pull request C (part 1 of 2): the weekly window jobs fire late enough to READ the week's edges.
-- Spec: docs/plans/2026-12-05-prices-in-the-added-hours-spec.md section 7 ("The jobs' times of day must move
--   before `price_ready`"); the jobs it moves: 20261220000001_weekly_cron_window_firings.sql
--   (docs/plans/2026-12-02-market-hours-switch-build-spec.md section 4b). Ships while `regular` is in force.
--
-- WHY. Off `regular` the week's first and last price are real trades read from history no sooner than
--   20 minutes after the window's open or close (_shared/week-edge-price.ts EDGE_READ_DELAY_MS, PR B:
--   free-plan `sip` history is readable once it is 15 minutes old). The window jobs fire 5 minutes after
--   those instants, INSIDE the wait, so under `extended`:
--     - the EST week end (Fri 20:00 EST = Sat 01:00Z) is met only by the 01:05Z firing (+5, refused) and its
--       +5 min retries (+10, +15, refused); the next snapshot-week-end firing is Monday's heal, so no
--       Saturday scoring run sees a closed week and the week is scored a week late;
--     - the EST week start (Sun 21:00 EST = Mon 02:00Z) is met only by 02:05Z (+5, refused); the first read
--       is Monday 14:35Z;
--     - a thin stock with no trade yet waits for its first trade up to the open session's 9:30 ET open plus
--       10 minutes (OPENING_PRINT_GRACE_MS), and that whole search is read only 20 minutes later: 10:00 ET,
--       which is 14:00Z in EDT (14:35Z serves it) but 15:00Z in EST, after the last Monday firing.
--
-- WHAT IT CHANGES (pg_cron runs in GMT; every instant below is checked over a fixture calendar in
--   supabase/tests/price_cron_timing.pglite.test.ts, both clock seasons, holidays and half days):
--
--   job                              was              now              posts to
--   snapshot-week-start-window       5 1,2 * * 1,2    25 1,2 * * 1,2   snapshot-week-start   (moved)
--   snapshot-week-end-window         5 0,1 * * 6      25 0,1 * * 6     snapshot-week-end     (moved)
--   process-weekly-matchups-window   25 0,1 * * 6     45 0,1 * * 6     process-week-results  (moved)
--   snapshot-week-start-1505z        -                5 15 * * 1,2     snapshot-week-start   (new)
--
--   Under `extended` (week = Sun 21:00 ET .. Fri 20:00 ET):
--                          EDT (summer)                          EST (winter)
--   week opens             Mon 01:00Z                            Mon 02:00Z
--   start readable (+20)   Mon 01:20Z -> fired Mon 01:25Z        Mon 02:20Z -> fired Mon 02:25Z
--                          (02:25Z: a second chance)             (01:25Z: not yet due, does nothing)
--   thin-stock search      9:40 ET + 20 = Mon 14:00Z             9:40 ET + 20 = Mon 15:00Z
--     fully read           -> Mon 14:35Z (today's job)           -> Mon 15:05Z (the NEW firing)
--   week closes            Sat 00:00Z                            Sat 01:00Z
--   end readable (+20)     Sat 00:20Z -> fired Sat 00:25Z        Sat 01:20Z -> fired Sat 01:25Z
--                          (01:25Z: a second chance)             (00:25Z: not yet due)
--   end retries (+5, +10)  00:30Z, 00:35Z                        01:30Z, 01:35Z
--   scored                 Sat 00:45Z (+45)                      Sat 01:45Z (+45)
--                          (01:45Z: nothing pending)             (00:45Z: refused, week not closed)
--   A Monday holiday moves the open to Mon 21:00 ET: the same firings on Tuesday. A 17:00 ET half-day Friday
--   closes Fri 21:00Z (EDT) / 22:00Z (EST): Sat 00:25Z reads it. A Friday holiday closes Thursday 20:00 ET:
--   today's Fri 21:05Z job reads it, hours later. Scoring keeps its 20 minutes after the week-end firing (its
--   two +5 min retries done) as in 20261220000001.
--
-- `regular` IS UNTOUCHED. The six firings `regular` relies on are not named here and are byte-identical
--   after this file (post-check 3 below, and the PGlite test compares every other cron.job row before and
--   after): snapshot-week-start 35 14 * * 1,2; snapshot-week-end 5 21 * * 5; process-weekly-matchups
--   15 21 * * 5; process-weekly-matchups-heal-2200z 0 22 * * 5; process-weekly-matchups-heal-sat 0 15 * * 6;
--   snapshot-week-end-heal 30 15 * * 1,2. Under `regular` each moved or new firing does nothing new: every
--   one is either before the week's open/close (the job answers 'not yet due' from the cut alone and writes
--   nothing) or comes AFTER today's firing of the same function for the same cut, whose per-participant
--   gate (snapshot-week-start/plan.ts classifyCoverage, snapshot-week-end/close.ts classifyCloseCoverage,
--   process-week-results' pending query + decideUserScorer / decideMatchupScoring) then reads the week as
--   complete and writes nothing. Only if an earlier run left a league INCOMPLETE does it write, and then it
--   heals exactly as today's next firing would (same function, same gates, same prices); that is how the
--   window firings of 20261220000001 already behave, 20 minutes earlier. The test proves the ordering for
--   every week of the fixture calendar under `regular`.
--
-- HOW. cron.schedule(job_name text, schedule text, command text): the three-argument overload every cron
--   migration here uses (20260727000000 lists pg_cron's two overloads). On an existing name pg_cron updates
--   that job in place. The three moved commands are COPIED VERBATIM from 20261220000001 (only the schedule
--   changes; post-check 2 compares each against the live command read before the change). The new job's
--   command is the same post as snapshot-week-start-window's. Every net.http_post carries
--   timeout_milliseconds := 180000 (supabase/tests/cron_timeouts.pglite.test.ts); the apikey is read from
--   vault.decrypted_secrets ('cron_apikey'); no key literal anywhere; no X-Retry-Attempt header (each
--   firing is attempt 1; the functions' own retry chain continues from it).
--
-- ONE STATEMENT: a single DO block, so it applies whole or not at all however the CLI splits the file.
--   PRE-FLIGHT aborts, changing nothing, unless each of the three window jobs is live exactly once, carries
--   exactly the command 20261220000001 scheduled (whitespace aside), is ACTIVE
--   (a paused job is never silently re-enabled), on its 20261220000001 schedule, with the timeout; and the
--   new name is not yet scheduled. POST-CHECKS: (1) the four jobs live once each, active, on the new
--   schedules, with the timeout; (2) the three moved commands unchanged; (3) every other cron.job row
--   unchanged (jobid, name, schedule, active, command; unnamed rows included), except the one-shot
--   '<snapshot-week-start|end>-retry-<n>' jobs schedule_snapshot_retry creates and drops on its own.
--
-- VERIFY (read-only, after the push; the effect, not the push output):
--   SELECT jobname, schedule, active, command FROM cron.job
--    WHERE jobname IN ('snapshot-week-start-window', 'snapshot-week-end-window',
--                      'process-weekly-matchups-window', 'snapshot-week-start-1505z',
--                      'snapshot-week-start', 'snapshot-week-end', 'process-weekly-matchups',
--                      'process-weekly-matchups-heal-2200z', 'process-weekly-matchups-heal-sat',
--                      'snapshot-week-end-heal')
--    ORDER BY jobname;
--   Expected: the four rows above on their new schedules, active, each command a net.http_post to its
--   function with the vault apikey and timeout_milliseconds := 180000; the six `regular` rows on the
--   schedules listed under "`regular` IS UNTOUCHED", active. Then re-capture docs/architecture/db-snapshot.json
--   (docs/architecture/db-snapshot.sql).

DO $mig$
DECLARE
  r record;
  n int;
  others_before text;
  others_after text;
  start_before text;
  end_before text;
  score_before text;
BEGIN
  -- PRE-FLIGHT 1: the three window jobs exactly as 20261220000001 left them.
  FOR r IN SELECT * FROM (VALUES
      ('snapshot-week-start-window', '5 1,2 * * 1,2'),
      ('snapshot-week-end-window', '5 0,1 * * 6'),
      ('process-weekly-matchups-window', '25 0,1 * * 6')
  ) AS t(jobname, schedule)
  LOOP
    SELECT count(*) INTO n FROM cron.job WHERE jobname = r.jobname;
    IF n <> 1 THEN
      RAISE EXCEPTION 'pre-flight: cron job % is live % times, expected once. Aborting before changing anything.', r.jobname, n;
    END IF;
    SELECT count(*) INTO n FROM cron.job
     WHERE jobname = r.jobname AND schedule = r.schedule AND active
       AND command LIKE '%timeout_milliseconds := 180000%';
    IF n <> 1 THEN
      RAISE EXCEPTION 'pre-flight: cron job % is not live as 20261220000001 left it (schedule %, active, timeout). Aborting before changing anything.', r.jobname, r.schedule;
    END IF;
  END LOOP;

  -- PRE-FLIGHT 1b: each window job's live command is exactly the one 20261220000001 scheduled, compared
  -- by fingerprint (md5 of the command with whitespace runs collapsed and the ends trimmed). A job whose
  -- URL, body or header drifted while keeping its timeout is refused here, never copied forward by the
  -- reschedule below (Copilot, #762). The fingerprints are of 20261220000001's own commands, replayed
  -- over the chain (supabase/tests/price_cron_timing.pglite.test.ts runs this file on that chain).
  FOR r IN SELECT * FROM (VALUES
      ('snapshot-week-start-window', '710285c5eceef018bd85dcc8c6034af8'),
      ('snapshot-week-end-window', 'd17fa3476ba8e905c7ea6fef4f2cb7c6'),
      ('process-weekly-matchups-window', '830b5c2823f7c3ccb393fc224295e631')
  ) AS t(jobname, fingerprint)
  LOOP
    SELECT count(*) INTO n FROM cron.job
     WHERE jobname = r.jobname
       AND md5(btrim(regexp_replace(command, '\s+', ' ', 'g'))) = r.fingerprint;
    IF n <> 1 THEN
      RAISE EXCEPTION 'pre-flight: cron job %''s command differs from the one 20261220000001 scheduled. Aborting before changing anything.', r.jobname;
    END IF;
  END LOOP;

  -- PRE-FLIGHT 2: the new name is free (scheduling an existing name would silently replace that job).
  SELECT count(*) INTO n FROM cron.job WHERE jobname = 'snapshot-week-start-1505z';
  IF n > 0 THEN
    RAISE EXCEPTION 'pre-flight: snapshot-week-start-1505z is already scheduled; refusing to replace it. Aborting before changing anything.';
  END IF;

  -- What must not change: the moved commands, and every other job (unnamed ones included; same jobid,
  -- so none was dropped and re-created), the transient retry jobs aside.
  SELECT command INTO start_before FROM cron.job WHERE jobname = 'snapshot-week-start-window';
  SELECT command INTO end_before FROM cron.job WHERE jobname = 'snapshot-week-end-window';
  SELECT command INTO score_before FROM cron.job WHERE jobname = 'process-weekly-matchups-window';
  SELECT md5(coalesce(string_agg(format('%s|%s|%s|%s|%s', jobid, jobname, schedule, active, command), E'\n'
                                 ORDER BY jobname NULLS LAST, jobid), ''))
    INTO others_before
    FROM cron.job
   WHERE (jobname IS NULL OR jobname NOT IN ('snapshot-week-start-window', 'snapshot-week-end-window',
                                             'process-weekly-matchups-window', 'snapshot-week-start-1505z'))
     -- The one-shot retry jobs schedule_snapshot_retry creates ('<snapshot-week-start|end>-retry-<n>',
     -- 20261108000001) come and go on their own; one appearing or unscheduling itself between the two
     -- reads is not this file's doing and must not abort the push.
     AND (jobname IS NULL OR jobname !~ '^snapshot-week-(start|end)-retry-[0-9]+$');

  PERFORM cron.schedule(
    'snapshot-week-start-window',
    '25 1,2 * * 1,2',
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
    '25 0,1 * * 6',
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
    '45 0,1 * * 6',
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

  PERFORM cron.schedule(
    'snapshot-week-start-1505z',
    '5 15 * * 1,2',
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

  -- POST-CHECK 1: all four live once, active, on their new schedules, each with the timeout.
  FOR r IN SELECT * FROM (VALUES
      ('snapshot-week-start-window', '25 1,2 * * 1,2'),
      ('snapshot-week-end-window', '25 0,1 * * 6'),
      ('process-weekly-matchups-window', '45 0,1 * * 6'),
      ('snapshot-week-start-1505z', '5 15 * * 1,2')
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

  -- POST-CHECK 2: the moved jobs' commands are unchanged (whitespace aside); only the schedule moved.
  IF regexp_replace((SELECT command FROM cron.job WHERE jobname = 'snapshot-week-start-window'), '\s+', ' ', 'g')
       IS DISTINCT FROM regexp_replace(start_before, '\s+', ' ', 'g')
     OR regexp_replace((SELECT command FROM cron.job WHERE jobname = 'snapshot-week-end-window'), '\s+', ' ', 'g')
       IS DISTINCT FROM regexp_replace(end_before, '\s+', ' ', 'g')
     OR regexp_replace((SELECT command FROM cron.job WHERE jobname = 'process-weekly-matchups-window'), '\s+', ' ', 'g')
       IS DISTINCT FROM regexp_replace(score_before, '\s+', ' ', 'g') THEN
    RAISE EXCEPTION 'post-check: a moved window job''s command differs from its live command; only the schedule may change';
  END IF;

  -- POST-CHECK 3: every other job (the six `regular` firings among them) is exactly as it was.
  SELECT md5(coalesce(string_agg(format('%s|%s|%s|%s|%s', jobid, jobname, schedule, active, command), E'\n'
                                 ORDER BY jobname NULLS LAST, jobid), ''))
    INTO others_after
    FROM cron.job
   WHERE (jobname IS NULL OR jobname NOT IN ('snapshot-week-start-window', 'snapshot-week-end-window',
                                             'process-weekly-matchups-window', 'snapshot-week-start-1505z'))
     -- The one-shot retry jobs schedule_snapshot_retry creates ('<snapshot-week-start|end>-retry-<n>',
     -- 20261108000001) come and go on their own; one appearing or unscheduling itself between the two
     -- reads is not this file's doing and must not abort the push.
     AND (jobname IS NULL OR jobname !~ '^snapshot-week-(start|end)-retry-[0-9]+$');
  IF others_after IS DISTINCT FROM others_before THEN
    RAISE EXCEPTION 'post-check: a cron job this file does not name changed';
  END IF;
END
$mig$;

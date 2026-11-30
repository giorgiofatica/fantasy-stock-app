-- Post-push checks for 20261212200000_purge_cron_run_details_sweep_1h.sql
-- (pg_cron's run log: draft_autopick_sweep kept 1 hour, every other job 7 days,
-- purged every 10 minutes at :x8).
-- Run in the Supabase SQL editor AFTER the real `supabase db push`; submit each
-- statement on its own. All are read-only.
-- supabase/tests/purge_cron_run_details_sweep_1h.pglite.test.ts runs every
-- statement here against a stubbed cron schema, so they parse and return the
-- columns named below.

-- A. Right after the push: the job's schedule and command, BY DATA (CLAUDE.md:
--    never trust the push output). EXPECT one row:
--    schedule  8,18,28,38,48,58 * * * *
--    command   the DELETE with BOTH branches: "interval '7 days'" and
--              "jobname = 'draft_autopick_sweep'" ... "interval '1 hour'"
--    active    t
SELECT jobid, schedule, active, command
  FROM cron.job
 WHERE jobname = 'purge_cron_run_details';

-- B. After the next :x8 (wait 10 minutes): the purge ran and deleted rows.
--    EXPECT the newest row status 'succeeded', return_message 'DELETE <n>'
--    (n ~300 a run once steady; the first run can be much larger).
--    'succeeded' only says the DELETE ran; C and D say what it left.
SELECT d.start_time, d.end_time, d.status, d.return_message
  FROM cron.job_run_details d
  JOIN cron.job j ON j.jobid = d.jobid
 WHERE j.jobname = 'purge_cron_run_details'
 ORDER BY d.start_time DESC
 LIMIT 3;

-- C. AN HOUR OR MORE after the push: how old each job's oldest row is.
--    EXPECT draft_autopick_sweep  rows ~1,800-2,100, oldest_age < 01:10:00
--           every other job       oldest_age up to ~7 days (never more than
--                                 7 days 00:10:00); claims_run and
--                                 draft_order_notify have the most rows
--           jobname NULL          a job dropped and re-created; up to 7 days
SELECT j.jobname,
       count(*) AS rows,
       now() - min(coalesce(d.end_time, d.start_time)) AS oldest_age
  FROM cron.job_run_details d
  LEFT JOIN cron.job j ON j.jobid = d.jobid
 GROUP BY j.jobname
 ORDER BY count(*) DESC;

-- D. The same, as four verdicts. EXPECT t | t | t | t.
--    sweep_is_ticking       a draft_autopick_sweep run row from the last minute
--                           exists. WITHOUT this, sweep_within_1h10m is vacuously
--                           t when the sweep was renamed or unscheduled (the
--                           1-hour rule then matches nothing and the bloat
--                           returns): an f here voids the next column.
--    sweep_within_1h10m     no sweep row older than 1 h 10 min
--    others_within_7d10m    no row of any job older than 7 days 10 min
--    others_keep_history    SOME non-sweep row older than 1 h 10 min survives.
--                           "The sweep" is matched by (jobname, username =
--                           current_user), exactly as the migration's lookup is
--                           (pg_cron names jobs per role); another role's
--                           same-named job counts as "other".
--                           Weak: one row of any job (an orphan included)
--                           satisfies it. It cannot show the 1-hour rule spared
--                           each job; check C's per-job oldest_age is that
--                           evidence.
SELECT
  EXISTS (SELECT 1 FROM cron.job_run_details d JOIN cron.job j ON j.jobid = d.jobid
           WHERE j.jobname = 'draft_autopick_sweep' AND j.username = current_user
             AND d.start_time > now() - interval '1 minute')
    AS sweep_is_ticking,
  NOT EXISTS (SELECT 1 FROM cron.job_run_details d JOIN cron.job j ON j.jobid = d.jobid
               WHERE j.jobname = 'draft_autopick_sweep' AND j.username = current_user
                 AND coalesce(d.end_time, d.start_time) < now() - interval '1 hour 10 minutes')
    AS sweep_within_1h10m,
  NOT EXISTS (SELECT 1 FROM cron.job_run_details d
               WHERE coalesce(d.end_time, d.start_time) < now() - interval '7 days 10 minutes')
    AS others_within_7d10m,
  EXISTS (SELECT 1 FROM cron.job_run_details d LEFT JOIN cron.job j ON j.jobid = d.jobid
           WHERE NOT (j.jobname IS NOT DISTINCT FROM 'draft_autopick_sweep' AND j.username IS NOT DISTINCT FROM current_user)
             AND coalesce(d.end_time, d.start_time) < now() - interval '1 hour 10 minutes')
    AS others_keep_history;

-- E. The table's size (after Giorgio's one-off VACUUM FULL, and again a few days
--    later). EXPECT rows ~26,500 once a full 7 days of the other jobs has built
--    up (fewer before that), and total about 45-60 MB, NOT growing day over day.
--    If the sweep was re-scheduled with a NEW jobid (unschedule + schedule), its
--    old-jobid rows count as another job's and stay up to 7 days: C shows them
--    under jobname NULL. Delete those by hand rather than wait.
--    Autovacuum reuses the deleted rows' space; only VACUUM FULL returns it to
--    the OS, so a size that holds steady is the success signal, not a size
--    that falls.
SELECT count(*) AS rows,
       pg_size_pretty(pg_total_relation_size('cron.job_run_details')) AS total
  FROM cron.job_run_details;

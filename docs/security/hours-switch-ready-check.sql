-- ============================================================================
-- THE 23-HOUR SWITCH: IS IT SAFE TO SWITCH RIGHT NOW?
--
-- Run in the Supabase SQL editor just before
--   update public.trading_schedule_in_force set schedule = 'extended';
-- ONE read-only query, ONE JSON cell. It changes nothing.
-- supabase/tests/hours_switch_ready_check.pglite.test.ts runs this file on the whole migration chain.
--
-- EXPECT "ok_to_switch": true and "stop": []. Anything in "stop" means DO NOT SWITCH. Each line says why:
--   hours in force are not regular     already switched, or the in-force row cannot be read
--   extended is not price_ready        the price_ready migration has not been applied
--   the market is open                 under today's hours or the longer ones
--   less than 60 minutes ...           too little time left to check the switch and undo it
--   calendar does not cover ...        refresh-market-calendar has not read far enough ahead
--   a week is not finished with        see "weeks"; the reason this file exists (below)
--   a claim is still being processed   see "claims_unfinished"
--
-- WHY THE WEEKS. The weekly jobs cut every week from the hours in force NOW, and refuse a week whose stored
-- window is not that cut (_shared/week-select.ts storedWindowStale). So a week that has saved rows and no result
-- when the hours change is never closed or scored until a person acts. If "weeks" names one, read its "why":
--   finished, not scored yet     wait: the weekend jobs close it Sat and Sun 14:35Z and score it Sun 15:00Z.
--                                Then run this again. Still there after that: it needs a person.
--   NEEDS A PERSON: ...          waiting will not help. Either it ended over 3 days ago, so every job that could
--                                have scored it has run, or a game has only its first side scored, and scoring
--                                looks only for games with no first side.
--   still being played           come back after its last close.
--   starting prices already saved  the week has not started but has rows: find out why before switching.
--
-- A week counts by BOTH sides' results: a game with one side scored is not finished with. A bye (no second
-- side) and a playoff place nobody holds yet are not waiting for anything.
-- ============================================================================
WITH clock AS (
  SELECT now() AS t, (now() AT TIME ZONE 'America/New_York')::date AS today
),
windows AS (
  -- Every trading day's window under BOTH schedules (the arithmetic of trading_window_bounds, which
  -- answers only for the schedule in force).
  SELECT s.name,
         CASE WHEN s.follows_scored_day THEN (mc.session_date + mc.open_et) AT TIME ZONE 'America/New_York'
              ELSE ((mc.session_date - 1) + s.open_prev_day_et) AT TIME ZONE 'America/New_York' END AS opens_at,
         CASE WHEN s.follows_scored_day THEN (mc.session_date + mc.close_et) AT TIME ZONE 'America/New_York'
              WHEN mc.close_et = time '13:00' THEN (mc.session_date + s.early_close_et) AT TIME ZONE 'America/New_York'
              ELSE (mc.session_date + s.close_et) AT TIME ZONE 'America/New_York' END AS closes_at
    FROM public.trading_schedules s CROSS JOIN public.market_calendar mc
   WHERE s.name IN ('regular', 'extended')
),
hours AS (
  SELECT (SELECT f.schedule FROM public.trading_schedule_in_force f WHERE f.id) AS in_force,
         coalesce((SELECT s.price_ready FROM public.trading_schedules s WHERE s.name = 'extended'), false) AS price_ready,
         EXISTS (SELECT 1 FROM windows w, clock c WHERE c.t >= w.opens_at AND c.t < w.closes_at) AS market_open,
         (SELECT min(w.opens_at) FROM windows w, clock c WHERE w.name = 'extended' AND w.opens_at > c.t) AS next_open,
         (SELECT v.covered_through FROM public.market_calendar_coverage v WHERE v.id) AS covered_through
),
unscored AS (
  SELECT m.league_id, m.week_number, min(m.week_start) AS starts, max(m.week_end) AS ends,
         bool_or(m.team1_gain IS NOT NULL) AS half_scored
    FROM public.matchups m
   WHERE m.team1_user_id IS NOT NULL
     AND (m.team1_gain IS NULL OR (m.team2_user_id IS NOT NULL AND m.team2_gain IS NULL))
   GROUP BY m.league_id, m.week_number
),
weeks AS (
  SELECT l.name AS league, u.week_number AS week, u.ends,
         r.saved, r.unclosed,
         CASE WHEN u.half_scored THEN 'NEEDS A PERSON: only one side of a game is scored'
              WHEN u.ends <= c.t - interval '3 days' THEN 'NEEDS A PERSON: finished over 3 days ago, not scored'
              WHEN u.ends <= c.t THEN 'finished, not scored yet'
              WHEN u.starts <= c.t THEN 'still being played'
              ELSE 'starting prices already saved' END AS why
    FROM unscored u
    CROSS JOIN clock c
    LEFT JOIN public.leagues l ON l.id = u.league_id
    CROSS JOIN LATERAL (
      SELECT count(*) AS saved, count(*) FILTER (WHERE w.week_end_price IS NULL) AS unclosed
        FROM public.week_snapshots w WHERE w.league_id = u.league_id AND w.week_number = u.week_number) r
   WHERE u.starts <= c.t OR r.saved > 0
),
claims_unfinished AS (
  -- Pending claims for the NEXT trading day are normal: they run at its opening under either hours.
  SELECT count(*) AS n FROM public.claims k, clock c
   WHERE k.status = 'pending' AND (k.stage = 'waiting' OR k.run_date <= c.today)
),
stops AS (
  SELECT array_remove(ARRAY[
    CASE WHEN h.in_force IS DISTINCT FROM 'regular' THEN 'hours in force are not regular' END,
    CASE WHEN NOT h.price_ready THEN 'extended is not price_ready' END,
    CASE WHEN h.market_open THEN 'the market is open' END,
    CASE WHEN h.next_open IS NULL OR h.next_open < c.t + interval '60 minutes'
         THEN 'less than 60 minutes to the next opening, or no opening known' END,
    CASE WHEN h.covered_through IS NULL OR h.covered_through < c.today + 8 THEN 'calendar does not cover the next 8 days' END,
    CASE WHEN EXISTS (SELECT 1 FROM weeks) THEN 'a week is not finished with' END,
    CASE WHEN (SELECT n FROM claims_unfinished) > 0 THEN 'a claim is still being processed' END
  ], NULL) AS list
    FROM hours h CROSS JOIN clock c
)
SELECT jsonb_build_object(
  'ok_to_switch', cardinality(s.list) = 0,
  'stop', to_jsonb(s.list),
  'now_pacific', to_char(c.t AT TIME ZONE 'America/Los_Angeles', 'Dy YYYY-MM-DD HH24:MI'),
  'next_open_on_the_longer_hours_pacific', to_char(h.next_open AT TIME ZONE 'America/Los_Angeles', 'Dy YYYY-MM-DD HH24:MI'),
  'in_force', h.in_force,
  'weeks', (SELECT coalesce(jsonb_agg(to_jsonb(w) ORDER BY w.ends, w.league), '[]'::jsonb) FROM weeks w),
  'claims_unfinished', (SELECT n FROM claims_unfinished),
  -- How much this looked at, so an empty "weeks" is not mistaken for an empty table.
  'league_weeks_looked_at', (SELECT count(*) FROM (
      SELECT 1 FROM public.matchups WHERE team1_user_id IS NOT NULL GROUP BY league_id, week_number) x)
) AS check_result
FROM stops s CROSS JOIN hours h CROSS JOIN clock c;

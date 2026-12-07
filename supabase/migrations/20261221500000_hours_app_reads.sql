-- The two reads the app needs for the market-hours change (hours plan, workstream 4, part 1).
--
--   A. public.trading_calendar_windows()       also executable by authenticated.
--   B. public.get_claims_report_days(league)   also returns filled_at.
--
-- A. WHY. The app draws a week's start and end, a claim's fill time and the "Scoring starts" lines
--    from the trading windows. trading_window_bounds (authenticated) answers one day per call; this
--    function (20261220000000) answers every day in one read, and the day, its regular session, its
--    window and the schedule's name come back as one snapshot. It is SECURITY INVOKER and every table
--    it reads (market_calendar, market_calendar_coverage, trading_schedules,
--    trading_schedule_in_force) already lets authenticated SELECT, so the grant shows nothing a
--    signed-in player could not already compute. anon and public stay out; service_role (the three
--    weekly jobs) keeps its grant.
--    NOTE for readers: it answers under the schedule in force NOW, so after a switch it redraws days
--    that are already over. A week already played is read from matchups.week_start / week_end.
--
-- B. WHY. The Claims report named a day by claims.run_date, the trading day the claim was queued for.
--    When a trading day's window opens the evening BEFORE (Sunday 9 PM for Monday), the claim fills on
--    a date the report did not name. filled_at is the first fill of that league's run day
--    (min(resolved_at) over its WON claims), used for the label only: run_date stays the key the app
--    sends back to get_claims_report. Everything else is 20261212500000's: won claims only (a day
--    where nothing filled is never listed), the ACTIVE-seat gate, newest first. An installed build
--    reads run_date by name and ignores the new column.
--
-- GRANTS (CLAUDE.md "Postgres function grants"). A new return column cannot be added with CREATE OR
--   REPLACE, so the function is dropped and created, and a CREATE gives anon, authenticated and
--   service_role EXECUTE by Supabase's default privileges: revoked BY NAME from all of them and from
--   public, then granted to authenticated only, as before.
--
-- HUMAN ACTION: `supabase db push` from the deploy checkout, then
--   docs/security/2026-12-21-hours-app-reads-checks.sql. The app build that reads these (build 18)
--   must not ship before it.

grant execute on function public.trading_calendar_windows() to authenticated;

drop function public.get_claims_report_days(uuid);

create function public.get_claims_report_days(p_league_id uuid)
returns table (run_date date, filled_at timestamptz)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select c.run_date, min(c.resolved_at)
    from public.claims c
   where c.league_id = p_league_id
     and c.status = 'won'
     -- 20261212500000 (E): an ACTIVE seat, not merely a seat row.
     and public._is_active_member(p_league_id)
   group by c.run_date
   order by c.run_date desc;
$$;

revoke all on function public.get_claims_report_days(uuid) from public, anon, authenticated, service_role;
grant execute on function public.get_claims_report_days(uuid) to authenticated;

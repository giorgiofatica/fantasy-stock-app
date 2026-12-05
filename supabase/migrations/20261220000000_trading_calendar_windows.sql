-- The trading-hours switch, pull request 3: the scored week follows the window (part 1 of 2).
-- Spec: docs/plans/2026-12-02-market-hours-switch-build-spec.md section 4 (4a to 4e); plan:
-- docs/plans/2026-12-02-follow-the-markets-hours.md. Approved to build by Giorgio 2026-12-02
-- (PRODUCT_RULES, "The scored week is the trading hours: B" and "Scoring always takes in the whole of
-- the market's hours"). It ships on TODAY's hours: under `regular` nothing a manager sees changes.
--
-- WHAT IT ADDS
--   public.trading_calendar_windows()   every market_calendar row (a trading day, its regular session)
--                                       joined row by row to public.trading_window_bounds(day): the
--                                       day's trading window under the schedule in force, and that
--                                       schedule's name. ONE read, so a day, its window and the name
--                                       of the schedule that drew it are one snapshot. The name is what
--                                       the snapshot jobs key the S12 stale-window rule on
--                                       (_shared/week-select.ts storedWindowStale): a stored window is
--                                       never classified as "nominal" from its timestamps alone, since a
--                                       real cut can carry the same instants (review of #681).
--
-- WHY. Giorgio: "never be a case where our scoring does not take in the totality of the market hours".
--   So scoring has no setting of its own: the scored week opens at the START of its first trading
--   window and closes at the END of its last, and the window is the one the trade gate reads.
--   The three weekly jobs (snapshot-week-start, snapshot-week-end, process-week-results) read the
--   windows through this function (supabase/functions/_shared/trading-calendar.ts) and
--   _shared/week-window.ts weekCut only picks the first start and the last end. There is NO window
--   arithmetic here and none in TypeScript: trading_window_bounds (20261218000000) stays the only copy.
--   Under `regular` a window is the day's own open_et .. close_et, so every cut is what it was
--   (supabase/tests/scored_week_window.pglite.test.ts compares the cut with the old code, and the cut's
--   two ends with trading_window_status's, under regular, extended and a third made-up schedule).
--
-- NULL, NEVER A GUESS. A day outside coverage, or any day while no schedule in force can be read, has
--   null bounds (trading_window_bounds' rule); weekCut then refuses that week ('no_window').
--
-- NOT TOUCHED: market_calendar and refresh-market-calendar (its guard still accepts only a 09:30 open
--   and a 16:00 or 13:00 close; a half day is still recognised by its 13:00 close); no window time is
--   ever written into market_calendar. No price logic: under any schedule but `regular` the day's 1Day
--   bar is not the price at the window's edge, and that is workstream 3, behind `price_ready` (the
--   in-force foreign key of 20261218000000), which is what keeps such a schedule out of force.
--
-- ACCESS (CLAUDE.md "Postgres function grants"). SECURITY INVOKER, STABLE, search_path pinned. Only
--   the service role reads it (the three edge functions). EXECUTE is revoked BY NAME from public, anon
--   AND authenticated: Supabase's default privileges grant anon and authenticated explicitly, and a
--   revoke from public alone leaves those. authenticated loses nothing: it can already read
--   market_calendar and execute trading_window_bounds.
--
-- HUMAN ACTIONS: see 20261220000001 (one push applies both) and
--   docs/security/2026-12-20-scored-week-window-checks.sql.

create function public.trading_calendar_windows()
returns table (
  session_date date,          -- the trading day (market_calendar.session_date)
  open_et      time,          -- its REGULAR session, as market_calendar has it (prices read these)
  close_et     time,
  opens_at     timestamptz,   -- its trading WINDOW under the schedule in force (trading_window_bounds)
  closes_at    timestamptz,   -- exclusive for the trade gate; null when it cannot be judged
  schedule     text           -- the schedule in force (the same on every row; null when none can be read)
)
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select mc.session_date, mc.open_et, mc.close_et, b.opens_at, b.closes_at, f.schedule
    from public.market_calendar mc
    cross join lateral public.trading_window_bounds(mc.session_date) b
    left join public.trading_schedule_in_force f on true
   order by mc.session_date
$$;

comment on function public.trading_calendar_windows() is
  'Every trading day with its regular session, its trading window under the schedule in force '
  '(trading_window_bounds; null when it cannot be judged) and that schedule''s name. The weekly jobs '
  'cut the scored week from it.';

revoke all on function public.trading_calendar_windows() from public, anon, authenticated;
grant execute on function public.trading_calendar_windows() to service_role;

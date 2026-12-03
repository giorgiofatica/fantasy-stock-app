/**
 * TEST-ONLY. Never import this from a function's index.ts or from any module a
 * function deploys (supabase/tests/scored_week_window.pglite.test.ts fails if a
 * non-test file does).
 *
 * The hermetic unit tests of weekCut and the snapshot planners build their
 * calendars by hand as market_calendar rows. weekCut now takes each trading day's
 * WINDOW, which in production comes from public.trading_window_bounds (SQL, the
 * only copy of the window arithmetic). For those tests, `regularWindows` gives the
 * window the `regular` schedule gives: the day's own open_et .. close_et.
 *
 * It is pinned to the SQL: scored_week_window.pglite.test.ts asserts that, for
 * every day of a 13+ month fixture calendar, regularWindows(rows) equals what
 * trading_calendar_windows() answers under `regular`. So it is a fixture builder
 * checked against the one source, not a second source. Other schedules are tested
 * only from SQL's own windows, never from a TypeScript model of them.
 */
import { etWallClockToUtc, type CalendarSession, type TradingWindow } from './week-window.ts';

export function regularWindows(sessions: ReadonlyArray<CalendarSession>): TradingWindow[] {
  return sessions.map((s) => ({
    tradingDay: s.sessionDate,
    opensAt: etWallClockToUtc(s.sessionDate, s.openEt),
    closesAt: etWallClockToUtc(s.sessionDate, s.closeEt),
  }));
}

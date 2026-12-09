// Shared test calendar for the market-hours work (not a test). It mirrors trading_window_bounds (20261218000000), whose SQL is
// proven in supabase/tests: under `regular` a day's window is its own session; under `extended` it runs from 9:00 PM Eastern the
// evening before to 8:00 PM (5:00 PM on a 13:00-close half day). Late October 2026 to late March 2027: both clock changes, two
// holiday Mondays, Thanksgiving, Christmas and the half days.
import { etWallClockToUtcIso, type MarketCalendarSession } from '../lib/time/marketWeek.ts';

export const HOLIDAYS = ['2026-11-26', '2026-12-25', '2027-01-01', '2027-01-18', '2027-02-15', '2027-03-26'];
export const HALF_DAYS = ['2026-11-27', '2026-12-24'];
export const FROM = '2026-10-26';
export const THROUGH = '2027-03-26';
export const ZONES = ['America/Los_Angeles', 'America/New_York', 'Asia/Tokyo'] as const;

export type Schedule = 'regular' | 'extended';

export const dayAfter = (d: string, n = 1) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const weekdayIndex = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay();

export function sessionDates(from = FROM, through = THROUGH): string[] {
  const out: string[] = [];
  for (let d = from; d <= through; d = dayAfter(d)) {
    if (weekdayIndex(d) !== 0 && weekdayIndex(d) !== 6 && !HOLIDAYS.includes(d)) out.push(d);
  }
  return out;
}

export function calendarFor(schedule: Schedule, from = FROM, through = THROUGH): MarketCalendarSession[] {
  return sessionDates(from, through).map((d) => {
    const half = HALF_DAYS.includes(d);
    const openEt = '09:30:00';
    const closeEt = half ? '13:00:00' : '16:00:00';
    const opensAt = schedule === 'regular' ? etWallClockToUtcIso(d, openEt) : etWallClockToUtcIso(dayAfter(d, -1), '21:00:00');
    const closesAt = schedule === 'regular' ? etWallClockToUtcIso(d, closeEt) : etWallClockToUtcIso(d, half ? '17:00:00' : '20:00:00');
    return { sessionDate: d, openEt, closeEt, opensAt, closesAt };
  });
}

/** The same calendar as the app held it before this change: no window columns. */
export const withoutWindows = (cal: MarketCalendarSession[]): MarketCalendarSession[] =>
  cal.map(({ sessionDate, openEt, closeEt }) => ({ sessionDate, openEt, closeEt }));

const etDay = (ms: number) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });

/** trading_window_status's columns at `now`, from the same windows. */
export function marketAt(cal: MarketCalendarSession[], now: Date) {
  const t = now.getTime();
  const open = cal.find((s) => t >= Date.parse(s.opensAt!) && t < Date.parse(s.closesAt!));
  const next = open ? undefined : cal.find((s) => Date.parse(s.opensAt!) > t);
  const today = etDay(t);
  const session = cal.find((s) => s.sessionDate === today);
  const reason = open
    ? 'regular_session'
    : session
      ? t < Date.parse(session.opensAt!) ? 'pre_market' : 'after_hours'
      : weekdayIndex(today) === 0 || weekdayIndex(today) === 6 ? 'weekend' : 'holiday';
  return {
    status: (open ? 'open' : 'closed') as 'open' | 'closed',
    reason,
    session_open_at: open?.opensAt ?? null,
    session_close_at: open?.closesAt ?? null,
    next_open_at: next?.opensAt ?? null,
    trading_day: open?.sessionDate ?? null,
    next_trading_day: next?.sessionDate ?? null,
    as_of: now.toISOString(),
  };
}

/** Instants that matter around every session: a second either side of its open and close, midnight, noon and 8:30 PM Eastern. */
export function instantsAround(cal: MarketCalendarSession[]): Date[] {
  const out: number[] = [];
  for (let d = cal[0].sessionDate; d <= cal[cal.length - 1].sessionDate; d = dayAfter(d)) {
    for (const at of ['00:00:30', '12:00:00', '20:30:00']) out.push(Date.parse(etWallClockToUtcIso(d, at)!));
  }
  for (const s of cal) {
    for (const iso of [s.opensAt!, s.closesAt!]) out.push(Date.parse(iso) - 1000, Date.parse(iso), Date.parse(iso) + 1000);
  }
  return out.sort((a, b) => a - b).map((ms) => new Date(ms));
}

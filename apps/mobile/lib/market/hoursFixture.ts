/**
 * DEV captures only (lib/market/hoursKnob.ts gates it): a stand-in for the server's two market reads, so a simulator can show the
 * longer hours and a screen changing by itself at an open or a close. "schedule@instant": the app's market clock starts at that
 * instant when it launches. Mondays to Fridays, no holidays. "unread@instant" is today's hours with the calendar read failing,
 * for the stills of unknown times. Pure.
 */
import { etWallClockToUtcIso, standardWeekSessions, type MarketCalendarSession } from '../time/marketWeek';

export interface HoursFixture {
  schedule: 'regular' | 'extended';
  atMs: number;
  /** The market row answers; the calendar read fails. */
  calendarFails?: true;
}

export function parseHoursFixture(raw: string | null | undefined): HoursFixture | null {
  const [schedule, instant] = (raw ?? '').split('@');
  const atMs = Date.parse(instant ?? '');
  if (!Number.isFinite(atMs)) return null;
  if (schedule === 'unread') return { schedule: 'regular', atMs, calendarFails: true };
  return schedule === 'regular' || schedule === 'extended' ? { schedule, atMs } : null;
}

const DAY_MS = 86_400_000;
const dayBefore = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) - DAY_MS).toISOString().slice(0, 10);

export function hoursFixtureCalendar(f: HoursFixture): { sessions: MarketCalendarSession[]; schedule: HoursFixture['schedule'] } {
  const sessions = [-14, -7, 0, 7, 14, 21]
    .flatMap((d) => standardWeekSessions(new Date(f.atMs + d * DAY_MS).toISOString()))
    .map((s) => ({
      ...s,
      opensAt: f.schedule === 'regular' ? etWallClockToUtcIso(s.sessionDate, s.openEt) : etWallClockToUtcIso(dayBefore(s.sessionDate), '21:00:00'),
      closesAt: etWallClockToUtcIso(s.sessionDate, f.schedule === 'regular' ? s.closeEt : '20:00:00'),
    }));
  return { sessions: [...new Map(sessions.map((s) => [s.sessionDate, s])).values()], schedule: f.schedule };
}

/** trading_window_status's row `elapsedMs` after launch. */
export function hoursFixtureRow(f: HoursFixture, elapsedMs: number) {
  const t = f.atMs + elapsedMs;
  const { sessions } = hoursFixtureCalendar(f);
  const open = sessions.find((s) => t >= Date.parse(s.opensAt!) && t < Date.parse(s.closesAt!));
  const next = open ? undefined : sessions.find((s) => Date.parse(s.opensAt!) > t);
  const today = new Date(t).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  const todays = sessions.find((s) => s.sessionDate === today);
  const weekend = [0, 6].includes(new Date(`${today}T00:00:00Z`).getUTCDay());
  const reason = open ? 'regular_session' : todays ? (t < Date.parse(todays.opensAt!) ? 'pre_market' : 'after_hours') : weekend ? 'weekend' : 'holiday';
  return {
    status: (open ? 'open' : 'closed') as 'open' | 'closed',
    reason,
    session_open_at: open?.opensAt ?? null,
    session_close_at: open?.closesAt ?? null,
    next_open_at: next?.opensAt ?? null,
    next_open_et: null,
    coverage_through: sessions[sessions.length - 1].sessionDate,
    as_of: new Date(t).toISOString(),
    schedule: f.schedule,
    trading_day: open?.sessionDate ?? null,
    next_trading_day: next?.sessionDate ?? null,
  };
}

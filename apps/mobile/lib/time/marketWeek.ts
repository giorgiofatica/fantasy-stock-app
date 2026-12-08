/**
 * marketWeek: turns a nominal matchup week (schedule.ts's fixed-UTC,
 * nominal-Tuesday-to-Friday convention) into the REAL trading-session
 * bounds a person actually experiences, from the market calendar.
 *
 * B1 (Design Lead, 2026-09-30): matchups.week_start/week_end are fixed UTC
 * timestamps correct only in EST, and week_start is a nominal Tuesday, not
 * the real Monday baseline (_shared/schedule.ts's own documented quirk;
 * the real baseline is Monday's open, per snapshot-week-start). Used
 * directly, they make Home wrong by exactly one hour every summer and by a
 * full trading day every Monday (`started` stays false until Tue 10:30 AM
 * ET). "Don't change the schedule" (Design Lead) -- this module never
 * touches schedule.ts or the stored matchups rows; it only reinterprets
 * which real calendar week a row's own week_end identifies, using
 * public.market_calendar (20261005000002), already granted SELECT to
 * `authenticated`.
 *
 * The single caller, buildHomeViewModel's `matchupRowFor`, overwrites
 * MatchupRow.weekStart/weekEnd with this module's output before the row
 * ever reaches homePhase.ts or homeCopy.ts -- both already compare/format
 * whatever they're handed in ET correctly, so the fix lives entirely at
 * the one seam where a nominal row becomes a MatchupRow, not scattered
 * through the decision logic that reads it.
 *
 * Orchestrator ask (2026-09-30): every date/time extraction here goes
 * through lib/time/etParts.ts, which returns null on any part Intl fails
 * to supply, rather than a silent 0/empty default (the shape that made
 * marketHours.ts:58's `?? '0'` a live "market always reads closed" risk
 * if Hermes ever drops a part). A null here propagates all the way out
 * to resolveWeekWindow returning null -- the caller's existing "fall back
 * to the nominal timestamp" path, never a wrong-but-confident number.
 */
import { etDateParts, etDateTimeParts } from './etParts';

export interface MarketCalendarSession {
  /** YYYY-MM-DD, America/New_York calendar date (market_calendar.session_date). */
  sessionDate: string;
  /** HH:MM:SS, ET wall-clock, no timezone (market_calendar.open_et). */
  openEt: string;
  /** HH:MM:SS, ET wall-clock, no timezone (market_calendar.close_et). */
  closeEt: string;
  /** The day's trading WINDOW under the schedule in force (trading_calendar_windows): the scored week opens at its first
   * day's start and closes at its last day's end. null: the server could not judge this day. Absent only in fixtures and
   * tests, which mean the regular session; the live read always sets both (lib/market/calendarRead.ts). */
  opensAt?: string | null;
  closesAt?: string | null;
}

/** The ET calendar date (YYYY-MM-DD) of an instant, DST-aware -- null if
 * the runtime's Intl couldn't supply year/month/day. */
function etDateOnlyOf(iso: string): string | null {
  const p = etDateParts(new Date(iso));
  if (!p) return null;
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

function addDaysToDateStr(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

/**
 * The Monday (YYYY-MM-DD, America/New_York) of the ISO week containing
 * `dateIso` -- found from the REAL day of week, never by assuming
 * `dateIso` itself is any particular weekday. A matchup row's week_end
 * happens to always land on a Friday under schedule.ts's own convention,
 * but a caller anchoring on some OTHER date within the week (e.g. a
 * league's start date, which can fall on any day) must get the same
 * Monday either way -- an earlier version of this file assumed "Friday
 * minus 4 days" and would have silently mis-anchored on any non-Friday
 * input. Null propagates from etDateOnlyOf (see its doc).
 */
function mondayOfIsoWeek(dateIso: string): string | null {
  const etDate = etDateOnlyOf(dateIso);
  if (!etDate) return null;
  const [y, m, d] = etDate.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=Sun .. 6=Sat
  const daysSinceMonday = (dow + 6) % 7; // Mon->0, Tue->1, ..., Sun->6
  return addDaysToDateStr(etDate, -daysSinceMonday);
}

/**
 * An ET wall-clock date + time (as market_calendar stores them, no
 * timezone of its own) to the UTC instant it names, DST-aware. Same
 * offset-by-round-trip technique as the Postgres side's
 * `(session_date + open_et) at time zone 'America/New_York'` -- Intl
 * reports what the target zone's wall clock reads for a guessed UTC
 * instant, and the difference from the guess IS that zone's offset at that
 * instant, so the guess can be corrected in one step without a timezone
 * library. Exact at every US market hour; never called near the 2 AM DST
 * transition itself, the one moment this technique would need a second
 * pass. Null if the runtime's Intl couldn't supply every date/time part
 * (see this file's top doc) -- never a wrong instant computed from a
 * partially-missing round trip.
 */
export function etWallClockToUtcIso(dateStr: string, timeStr: string): string | null {
  const [y, mo, d] = dateStr.split('-').map(Number);
  const [hh, mm, ss] = timeStr.split(':').map(Number);
  const guessUtcMs = Date.UTC(y, mo - 1, d, hh, mm, ss || 0);
  const p = etDateTimeParts(new Date(guessUtcMs));
  if (!p) return null;
  const asIfUtcMs = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  const offsetMs = asIfUtcMs - guessUtcMs; // America/New_York's offset east of UTC, for this instant
  return new Date(guessUtcMs - offsetMs).toISOString();
}

/**
 * The instant a trading day's WINDOW opens (and, below, closes), or null when the server could not judge it. A session without
 * the field (fixtures, tests) is its regular session; the live read always sets both (lib/market/calendarRead.ts), so real data
 * never falls back from an unknown window to the regular times.
 */
export function windowOpensAt(s: MarketCalendarSession): string | null {
  if (s.opensAt !== undefined) return s.opensAt;
  return /^\d{2}:\d{2}/.test(s.openEt) ? etWallClockToUtcIso(s.sessionDate, s.openEt) : null;
}

export function windowClosesAt(s: MarketCalendarSession): string | null {
  if (s.closesAt !== undefined) return s.closesAt;
  return /^\d{2}:\d{2}/.test(s.closeEt) ? etWallClockToUtcIso(s.sessionDate, s.closeEt) : null;
}

/**
 * The trading days of the ISO week (Mon-Fri, America/New_York) containing `anchorIso`, in order: ANY date within that week, not
 * necessarily a Friday (see mondayOfIsoWeek's doc). For what is about REGULAR sessions (charts, closes, "at Friday's close").
 * Empty when the calendar has none that week.
 */
export function sessionsOfWeek(anchorIso: string, sessions: readonly MarketCalendarSession[]): MarketCalendarSession[] {
  const mondayDate = mondayOfIsoWeek(anchorIso);
  if (!mondayDate) return [];
  const fridayDate = addDaysToDateStr(mondayDate, 4);
  return sessions
    .filter((s) => s.sessionDate >= mondayDate && s.sessionDate <= fridayDate)
    .sort((a, b) => (a.sessionDate < b.sessionDate ? -1 : a.sessionDate > b.sessionDate ? 1 : 0));
}

/**
 * The SCORED week of the ISO week containing `anchorIso`: from its first trading day's window opening to its last day's window
 * close (the same cut the weekly jobs make, 20261220000000). `sessions` need only cover that week. Each end is judged on its own
 * and is null when the server could not judge that day. Null when the calendar has no day that week at all: never a fabricated
 * guess; the caller falls back, the same "unknown, not invented" discipline the market status uses.
 */
export function resolveWeekWindow(
  anchorIso: string,
  sessions: readonly MarketCalendarSession[],
): { weekStart: string | null; weekEnd: string | null } | null {
  const inWeek = sessionsOfWeek(anchorIso, sessions);
  if (inWeek.length === 0) return null;
  return { weekStart: windowOpensAt(inWeek[0]), weekEnd: windowClosesAt(inWeek[inWeek.length - 1]) };
}

/**
 * The first window to open after `now`: when a claim made now would fill. Null past the calendar, and null when a day on the way
 * there could not be judged (never skipped past to a later one).
 */
export function nextOpening(now: Date, sessions: readonly MarketCalendarSession[]): string | null {
  const today = etDateOnlyOf(now.toISOString());
  for (const s of [...sessions].sort((a, b) => (a.sessionDate < b.sessionDate ? -1 : 1))) {
    if (today && s.sessionDate < today) continue;
    const opens = windowOpensAt(s);
    if (!opens) return null;
    if (Date.parse(opens) > now.getTime()) return opens;
  }
  return null;
}

/**
 * The next ORDINARY week that has not opened yet: Monday to Friday all on the calendar, every window judged, no half day. For
 * words about "your week" before a league has a week 1 (an undrafted league), where a holiday or half-day week would name the
 * wrong times. A week with any unreadable day is skipped, never patched. Null when the calendar holds none.
 */
export function nextOrdinaryWeek(now: Date, sessions: readonly MarketCalendarSession[]): { weekStart: string; weekEnd: string } | null {
  const mondays = [...new Set(sessions.map((s) => mondayOfIsoWeek(`${s.sessionDate}T17:00:00Z`)))].filter((m): m is string => !!m).sort();
  for (const monday of mondays) {
    const days = sessionsOfWeek(`${monday}T17:00:00Z`, sessions);
    if (new Set(days.map((s) => s.sessionDate)).size !== 5) continue;
    if (!days.every((s) => windowOpensAt(s) && windowClosesAt(s) && s.closeEt >= '16:00')) continue;
    const weekStart = windowOpensAt(days[0])!;
    if (Date.parse(weekStart) <= now.getTime()) continue;
    return { weekStart, weekEnd: windowClosesAt(days[days.length - 1])! };
  }
  return null;
}

/**
 * The anchor for "the week we are in": `now`, unless the window open right now belongs to another date (Sunday evening's window is
 * Monday's, so it is already the new week).
 */
export function weekAnchor(now: Date, sessions: readonly MarketCalendarSession[]): string {
  const t = now.getTime();
  const open = sessions.find((s) => {
    const from = windowOpensAt(s);
    const to = windowClosesAt(s);
    return !!from && !!to && t >= Date.parse(from) && t < Date.parse(to);
  });
  const iso = now.toISOString();
  if (!open || open.sessionDate === etDateOnlyOf(iso)) return iso;
  return etWallClockToUtcIso(open.sessionDate, '12:00:00') ?? iso;
}

/** The week being scored at `now`, by its trading window: from the opening of its first day, even the evening before. */
export function scoredWeekAt(now: Date, sessions: readonly MarketCalendarSession[]): { weekStart: string | null; weekEnd: string | null } | null {
  return resolveWeekWindow(weekAnchor(now, sessions), sessions);
}

/** Changes only when a week's edges do: what a screen holds a scoredWeekAt answer on (never the date: a week opens inside one). */
export function weekWindowKey(week: { weekStart: string | null; weekEnd: string | null } | null): string {
  return week ? `${week.weekStart}|${week.weekEnd}` : 'none';
}

/**
 * Whether a stored matchups window is the NOMINAL one written at draft completion (_shared/schedule.ts weekWindow: Tuesday 14:30Z
 * to Friday 21:00Z), as the server's storedWindowIsNominal reads it. The instants alone cannot say it was never a cut: see
 * isRegularCut.
 */
export function isNominalWeekWindow(startIso: string, endIso: string): boolean {
  const s = Date.parse(startIso);
  const e = Date.parse(endIso);
  if (!Number.isFinite(s) || !Number.isFinite(e)) return false;
  const start = new Date(s);
  const tuesday1430 = start.getUTCDay() === 2 && start.getUTCHours() === 14 && start.getUTCMinutes() === 30 && s % 60_000 === 0;
  return tuesday1430 && e - s === 3 * 86_400_000 + 6.5 * 3_600_000;
}

/**
 * Whether a stored window is exactly its week's REGULAR sessions, first open to last close. In winter, after a holiday Monday,
 * that is Tuesday 14:30Z to Friday 21:00Z: a real cut with the nominal window's instants. Read from open_et / close_et, which a
 * change of hours never moves.
 */
function isRegularCut(row: { week_start: string; week_end: string }, sessions: readonly MarketCalendarSession[]): boolean {
  const days = sessionsOfWeek(row.week_end, sessions);
  if (days.length === 0) return false;
  const last = days[days.length - 1];
  const open = etWallClockToUtcIso(days[0].sessionDate, days[0].openEt);
  const close = etWallClockToUtcIso(last.sessionDate, last.closeEt);
  return !!open && !!close && Date.parse(open) === Date.parse(row.week_start) && Date.parse(close) === Date.parse(row.week_end);
}

/**
 * A matchups row's week as the app shows it. A week ALREADY OVER keeps the window it was scored on (the stored one, rewritten to
 * the real cut by the weekly jobs), so a change of hours never redraws it; a week being played or still ahead is read from the
 * calendar, and the stored instants remain the fallback where the calendar cannot say.
 */
export function weekWindowOfRow(
  row: { week_start: string; week_end: string },
  sessions: readonly MarketCalendarSession[],
  now: Date,
): { weekStart: string; weekEnd: string } {
  const wasCut = !isNominalWeekWindow(row.week_start, row.week_end) || isRegularCut(row, sessions);
  if (Date.parse(row.week_end) <= now.getTime() && wasCut) {
    return { weekStart: row.week_start, weekEnd: row.week_end };
  }
  const resolved = resolveWeekWindow(row.week_end, sessions);
  return { weekStart: resolved?.weekStart ?? row.week_start, weekEnd: resolved?.weekEnd ?? row.week_end };
}

/**
 * A normal, no-holiday Mon-Fri 9:30-4:00 ET week for the ISO week
 * containing `anchorIso` (any date within it). Used by the dev fixture
 * (never real prod data, which always reads the actual market_calendar)
 * so fixture captures also exercise the real resolveWeekWindow path end-
 * to-end, rather than falling back to the (known-wrong) nominal
 * timestamps for lack of any calendar rows.
 */
export function standardWeekSessions(anchorIso: string): MarketCalendarSession[] {
  const mondayDate = mondayOfIsoWeek(anchorIso);
  if (!mondayDate) return []; // dev-fixture only -- an empty calendar is already resolveWeekWindow's handled "no coverage" case
  const sessions: MarketCalendarSession[] = [];
  for (let i = 0; i <= 4; i++) {
    sessions.push({ sessionDate: addDaysToDateStr(mondayDate, i), openEt: '09:30:00', closeEt: '16:00:00' });
  }
  return sessions;
}

/**
 * The most recent trading session's close at or before `now` — for
 * "…at {weekday}'s close" (R2, Design Lead, 2026-09-30): a mid-week
 * after-hours state (e.g. Tuesday evening) must name the day that JUST
 * closed, not the week's eventual Friday end. Callers used to pass
 * `weekEnd` here, which is always Friday regardless of which day the
 * market is actually closed for right now. Null when no session in
 * `sessions` has already closed by `now` (outside calendar coverage, or
 * `now` is before the week's first close) — never a fabricated guess.
 */
export function lastSessionCloseBefore(now: Date, sessions: MarketCalendarSession[]): string | null {
  const nowMs = now.getTime();
  let best: string | null = null;
  let bestMs = -Infinity;
  for (const s of sessions) {
    const closeIso = etWallClockToUtcIso(s.sessionDate, s.closeEt);
    if (!closeIso) continue;
    const closeMs = new Date(closeIso).getTime();
    if (closeMs <= nowMs && closeMs > bestMs) {
      best = closeIso;
      bestMs = closeMs;
    }
  }
  return best;
}

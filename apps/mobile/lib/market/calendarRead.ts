/**
 * calendarRead: the app's read of public.trading_calendar_windows(), one snapshot of every trading day with its regular session
 * AND its trading window under the schedule in force (hours plan, workstream 4). PURE: the request is LeagueContext's.
 *
 * NEVER A GUESS. A day whose window cannot be judged keeps null bounds, never filled from open_et / close_et, and says nothing
 * about its neighbours. A reply that cannot be shown to be complete (an error, which before the push is "permission denied"; no
 * count; fewer rows than counted) is a FAILED read, so a truncated calendar never reads as a short week.
 *
 * SIZE. market_calendar grows by about 252 rows a year (refresh-market-calendar rewrites only its own window), so the whole
 * table passes PostgREST's 1000-row cap after about four years. The app asks only from CALENDAR_LOOKBACK_DAYS back: that and the
 * 90 days of look-ahead are about 340 rows, and a season is far shorter than the lookback.
 */
import type { MarketCalendarSession } from '../time/marketWeek';

export const CALENDAR_LOOKBACK_DAYS = 400;

export function calendarSince(now: Date): string {
  return new Date(now.getTime() - CALENDAR_LOOKBACK_DAYS * 86_400_000).toISOString().slice(0, 10);
}

export interface CalendarRead {
  sessions: MarketCalendarSession[];
  /** The schedule the windows were drawn under (same statement); null when the server named none. */
  schedule: string | null;
}

interface Row {
  session_date?: unknown;
  open_et?: unknown;
  close_et?: unknown;
  opens_at?: unknown;
  closes_at?: unknown;
  schedule?: unknown;
}

const instant = (v: unknown): string | null => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? v : null);

/** The reply of `rpc('trading_calendar_windows', {}, { count: 'exact' })`, or null when it is a failed read. */
export function parseCalendarReply(reply: { data: unknown; error: unknown; count?: number | null }): CalendarRead | null {
  const { data, error, count } = reply;
  if (error || !Array.isArray(data) || typeof count !== 'number' || data.length < count) return null;
  const sessions: MarketCalendarSession[] = [];
  let schedule: string | null = null;
  for (const [i, r] of (data as Row[]).entries()) {
    if (typeof r.session_date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(r.session_date)) return null;
    if (typeof r.open_et !== 'string' || typeof r.close_et !== 'string') return null;
    const named = typeof r.schedule === 'string' ? r.schedule : null;
    if (i === 0) schedule = named;
    else if (named !== schedule) return null;
    sessions.push({ sessionDate: r.session_date, openEt: r.open_et, closeEt: r.close_et, opensAt: instant(r.opens_at), closesAt: instant(r.closes_at) });
  }
  return { sessions, schedule };
}

/** Does a re-read asked for at epoch `askedAt` still count? Not if it failed, nor if a newer calendar or a sign-out came first. */
export function rereadCounts(read: CalendarRead | null, askedAt: number, heldNow: number): read is CalendarRead {
  return !!read && askedAt === heldNow;
}

/** Does the full league read's calendar, asked for at epoch `askedAt`, still count? Not over one applied while it was in flight. */
export function fullReadCounts(askedAt: number, held: { count: number; epoch: number }): boolean {
  return held.count === 0 || askedAt === held.epoch;
}

/** After a market read: is the calendar in hand worth reading again (it is missing, or the schedule has been switched)? */
export function needsCalendarRead(market: { schedule?: string | null } | null, held: { count: number; schedule: string | null }): boolean {
  if (!market) return false;
  if (held.count === 0) return true;
  return !!market.schedule && market.schedule !== held.schedule;
}

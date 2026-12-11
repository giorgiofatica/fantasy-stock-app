/**
 * sinceClose: Home's "+$96.10 today" and "+$8.40 since the close" (Giorgio, 2026-12-05, board #call-hours-today, "B"; hours plan,
 * workstream 4, part 2). PURE.
 *
 * On the longer hours the market trades past the regular session. "today" is then the regular session's change, FIXED at the official
 * close, and from that close until the next regular open a second figure counts from it. During a regular session, and on today's
 * hours (a window that is the session), there is no second figure and nothing here applies: Home's one "today" is unchanged.
 *
 * The close is the REGULAR session's (the calendar row's open_et / close_et), never the end of the window: every stock has an
 * official close, and a rarely traded stock has no 8:00 PM price. The figures reuse todayChange (the per-position rule, the same one
 * Home's one "today" runs), each over its own stretch.
 */
import { etWallClockToUtcIso, windowClosesAt, windowOpensAt, type MarketCalendarSession } from '../time/marketWeek';
import { todayChange, type TodayChangeResult, type TodayPosition } from './todayChange';
import type { LiveTrade } from './liveWeekScore';
import type { OfficialClose } from '../money/quoteState';

export const sinceCloseLabel = 'since the close'; // Giorgio, 2026-12-05 ("B")

export interface CloseMode {
  /** The instant of the regular close the figures count from. */
  closeAt: string;
  /** That session's ET date: the official close is the daily bar of this date. */
  closeDate: string;
  /** The close before it (the day's own "today" counts from there); null when the calendar has no earlier session. */
  previousCloseAt: string | null;
  previousCloseDate: string | null;
  /** True once the next session's window has opened: the longer hours' trading before the regular open. On a day with no session this is
   * what lets "since the close" show (alone); before it, a no-session day has no figures. */
  windowOpen: boolean;
}

interface Regular {
  date: string;
  openMs: number;
  closeMs: number;
  closeIso: string;
  session: MarketCalendarSession;
}

function regularSessions(sessions: readonly MarketCalendarSession[]): Regular[] {
  const out: Regular[] = [];
  for (const s of sessions) {
    const open = etWallClockToUtcIso(s.sessionDate, s.openEt);
    const close = etWallClockToUtcIso(s.sessionDate, s.closeEt);
    if (!open || !close) continue;
    out.push({ date: s.sessionDate, openMs: Date.parse(open), closeMs: Date.parse(close), closeIso: close, session: s });
  }
  return out.sort((a, b) => a.openMs - b.openMs);
}

/**
 * Whether `now` is after a regular close and before the next regular open, on a calendar whose windows run past the regular
 * session. Null in a regular session, on today's hours, when the server could not judge the window, and when no next open bounds
 * the stretch (never a guessed end).
 */
export function closeMode(now: Date, sessions: readonly MarketCalendarSession[]): CloseMode | null {
  const days = regularSessions(sessions);
  const t = now.getTime();
  let last = -1;
  for (let i = 0; i < days.length; i++) if (days[i].closeMs <= t) last = i;
  if (last < 0) return null;
  const next = days[last + 1];
  if (!next || next.openMs <= t) return null; // the next session has opened: a regular session, or no calendar to bound it
  // Only where the window is longer than the session on at least one side of the stretch.
  const closesAt = windowClosesAt(days[last].session);
  const opensAt = windowOpensAt(next.session);
  if (closesAt === null || opensAt === null) return null;
  const longer = Date.parse(closesAt) > days[last].closeMs || Date.parse(opensAt) < next.openMs;
  if (!longer) return null;
  const before = days[last - 1] ?? null;
  return {
    closeAt: days[last].closeIso,
    closeDate: days[last].date,
    previousCloseAt: before?.closeIso ?? null,
    previousCloseDate: before?.date ?? null,
    windowOpen: Date.parse(opensAt) <= t,
  };
}

/** Each symbol's quantity at `at`: the drafts and every trade at or before that instant. */
export function positionsAt(drafts: readonly { symbol: string; quantity: number }[], trades: readonly LiveTrade[], at: Date): TodayPosition[] {
  const qty = new Map<string, number>();
  for (const d of drafts) qty.set(d.symbol, (qty.get(d.symbol) ?? 0) + d.quantity);
  for (const tr of trades) {
    if (tr.createdAt.getTime() > at.getTime()) continue;
    qty.set(tr.symbol, (qty.get(tr.symbol) ?? 0) + (tr.action === 'buy' ? tr.quantity : -tr.quantity));
  }
  return Array.from(qty.entries()).map(([symbol, quantityBeforeToday]) => ({ symbol, quantityBeforeToday }));
}

/** The official close dated exactly `date` in one symbol's `closes` (the quote's list), or null: never an older close standing in. */
export function officialCloseOn(closes: readonly OfficialClose[], date: string): number | null {
  return closes.find((c) => c.date === date)?.close ?? null;
}

/** The newest official close strictly before `date` in one symbol's `closes`, or null. */
export function officialCloseBefore(closes: readonly OfficialClose[], date: string): number | null {
  let best: OfficialClose | null = null;
  for (const c of closes) if (c.date < date && (best === null || c.date > best.date)) best = c;
  return best?.close ?? null;
}

export interface AfterCloseInput {
  mode: CloseMode;
  drafts: readonly { symbol: string; quantity: number }[];
  trades: readonly LiveTrade[];
  /** The live price, null when unknown. */
  quote: (symbol: string) => number | null;
  /**
   * Whether the server calls this stock `waiting` (price spec, section 3). A waiting stock's `price` is its LAST trade, which can be
   * hours old, so "since the close" never counts it: the stock is named in `unpriced`, like one with no price. Absent: no state is
   * known and every quote counts, as before. "today" is unaffected: it is fixed at the official close and never reads a live price.
   */
  isWaiting?: (symbol: string) => boolean;
  /** The official close of the daily bar dated exactly `date`, or null: never an older bar standing in. */
  closeOn: (symbol: string, date: string) => number | null;
  /** The last official close strictly before `date`, or null. */
  closeBefore: (symbol: string, date: string) => number | null;
}

/**
 * The two figures. `today` is the regular session's change, fixed at the close (the position held before the day, the day's own
 * trades, priced at the close against the close before). `since` is everything after the close, against the close. A symbol with
 * no close or no price is named in `unpriced`, never counted as zero; when nothing could be priced the total is null.
 */
export function afterCloseFigures(input: AfterCloseInput): { today: TodayChangeResult; since: TodayChangeResult } {
  const { mode, drafts, trades, closeOn, closeBefore, isWaiting } = input;
  const quote = isWaiting ? (symbol: string) => (isWaiting(symbol) ? null : input.quote(symbol)) : input.quote;
  const closeMs = Date.parse(mode.closeAt);
  const prevMs = mode.previousCloseAt ? Date.parse(mode.previousCloseAt) : null;

  const today: TodayChangeResult = prevMs === null || mode.previousCloseDate === null
    ? { total: null, unpriced: [] }
    : todayChange(
        positionsAt(drafts, trades, new Date(prevMs)),
        trades.filter((x) => x.createdAt.getTime() > prevMs && x.createdAt.getTime() <= closeMs),
        (s) => closeOn(s, mode.closeDate),
        (s) => closeBefore(s, mode.closeDate),
        true,
      );
  const since = todayChange(
    positionsAt(drafts, trades, new Date(closeMs)),
    trades.filter((x) => x.createdAt.getTime() > closeMs),
    quote,
    (s) => closeOn(s, mode.closeDate),
    true,
  );
  return { today, since };
}

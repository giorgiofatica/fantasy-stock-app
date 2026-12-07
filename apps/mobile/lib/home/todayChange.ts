/**
 * todayChange: Home hero's "+$Z today" segment (D1: "+$343.59 · +2.86%
 * season gain · +$121.26 today"). Per-position rule (Orchestrator ruling,
 * 2026-09-29 — this is the partial-state trap again, handled per
 * position rather than as one aggregate):
 *   held since before today:  qty * (price - prevClose)
 *   bought today:             qty * (price - buyPrice)
 *   sold today:               proceeds - qty * prevClose
 *   a slot sold then rebought the same day: both rules apply, one per
 *     portion of the day's activity on that symbol.
 *
 * This is EXACTLY liveWeekScore's algorithm with "the week" shrunk to "one
 * day": a before-today holding is a week-start lot priced at yesterday's
 * close instead of Monday's open, and today's trades are the week's
 * trades. Reusing liveWeekScore, rather than re-deriving the same FIFO
 * logic, is what makes the same-day-round-trip case fall out for free —
 * a sell consumes the before-today lot first, then a rebuy opens a new
 * "mid-week" (here, mid-day) lot priced against the live price.
 *
 * A missing prevClose for a symbol is reported in `unpriced`, never
 * counted as $0 (CLAUDE.md "success signals": a missing price is not
 * zero). A non-trading day hides the whole segment (`total: null`) rather
 * than showing a stale or fabricated number.
 */

import type { MarketCalendarSession } from '../time/marketWeek';
import type { MarketInfo } from './homePhase';
import { liveWeekScore, type LiveSnapshot, type LiveTrade } from './liveWeekScore';

/**
 * Whether the market's own date today (`todayEt`) holds a trading day, which is what "+$… today" is about. The server's calendar
 * answers it, whatever window happens to be open (Sunday evening's is Monday's: no day today). With no calendar, only what the
 * market row itself proves.
 */
export function todayHasSession(todayEt: string, market: MarketInfo, calendar: readonly MarketCalendarSession[]): boolean {
  if (market.sessionToday !== undefined) return market.sessionToday;
  if (market.status === 'unknown') return false;
  if (calendar.length > 0) return calendar.some((s) => s.sessionDate === todayEt);
  // An open window that names another day proves nothing about today; one that names none is today's.
  if (market.status === 'open') return (market.tradingDay ?? todayEt) === todayEt;
  // Closed before today's window opens, or after it ended.
  return market.nextTradingDay === todayEt || market.reason === 'pre_market' || market.reason === 'after_hours';
}

export interface TodayPosition {
  symbol: string;
  /** Quantity held at the START of today, before any of today's trades —
   * i.e. yesterday's closing position. */
  quantityBeforeToday: number;
}

export interface TodayChangeResult {
  /** Null on a non-trading day (weekend/holiday) or when nothing could be
   * priced at all — the caller hides the "today" segment on null. */
  total: number | null;
  unpriced: string[];
}

export function todayChange(
  positionsBeforeToday: TodayPosition[],
  todaysTrades: LiveTrade[],
  price: (symbol: string) => number | null,
  prevClose: (symbol: string) => number | null,
  isTradingDay: boolean,
): TodayChangeResult {
  if (!isTradingDay) return { total: null, unpriced: [] };

  const snapshots: LiveSnapshot[] = [];
  const unpricedPrevClose: string[] = [];
  const attempted = new Set<string>();
  for (const p of positionsBeforeToday) {
    if (p.quantityBeforeToday <= 0) continue;
    attempted.add(p.symbol.toUpperCase());
    const pc = prevClose(p.symbol);
    if (pc == null) {
      unpricedPrevClose.push(p.symbol);
      continue;
    }
    snapshots.push({ symbol: p.symbol, quantity: p.quantityBeforeToday, weekStartPrice: pc, enteredMidWeek: false });
  }
  for (const trade of todaysTrades) attempted.add(trade.symbol.toUpperCase());

  const result = liveWeekScore(snapshots, todaysTrades, price);
  const unpriced = [...new Set([...unpricedPrevClose, ...result.unpriced])];

  // "Nothing could be priced at all" per the doc above: every symbol this
  // call touched failed to price, so `result.gain` is 0 not because
  // nothing moved but because we could not see any of it. Distinct from
  // `attempted.size === 0` (no positions, no trades) — that 0 is real.
  const nothingPriced = attempted.size > 0 && attempted.size === new Set(unpriced.map((s) => s.toUpperCase())).size;

  return { total: nothingPriced ? null : result.gain, unpriced };
}

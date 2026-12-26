/**
 * claims: the pending claims as pure data and pure rules. No React Native, no network (tests-deno drives it all).
 *
 * THE SERVER (20261211000000 + 20261212300000 + 20261212500000). A pending claim is read straight from `claims`: RLS answers ONLY the
 * caller's rows, so another manager's claim can never reach a screen. `claim_order` (1..5) is the claim's place in the manager's OWN
 * list; `set_claim_order` takes the WHOLE list and writes it in one go. Two claims may name the same sale: the run voids the later one if
 * the earlier one fills, so the app never blocks it. supabase-js does not throw on a Postgres error (CLAUDE.md, success signals #5):
 * every reply is read through a parser, and an `error` or an unreadable answer is a failure, never a success.
 */
import { CLAIM_COPY } from './copy';
import { ordinal } from '../home/ordinal';
import { marketOpensLabel } from '../money/marketOpensLabel';
import { etWallClockToUtcIso, windowOpensAt, type MarketCalendarSession } from '../time/marketWeek';

export const MAX_PENDING_CLAIMS = 5;

export interface PendingClaim {
  symbol: string;
  /** The held stock whose sale pays, or null (paid from the budget / open proceeds). */
  sellSymbol: string | null;
  /** The ET date of the open it fills at (YYYY-MM-DD). */
  runDate: string;
  order: number;
}

/** The `claims` read's rows as pending claims in the manager's order, or null when it is not an array (a failed read, never "none"). */
export function parsePendingClaims(data: unknown): PendingClaim[] | null {
  if (!Array.isArray(data)) return null;
  const out: PendingClaim[] = [];
  for (const raw of data) {
    if (!raw || typeof raw !== 'object') return null;
    const r = raw as { symbol?: unknown; sell_symbol?: unknown; run_date?: unknown; claim_order?: unknown };
    if (typeof r.symbol !== 'string' || r.symbol.trim() === '') return null;
    if (typeof r.run_date !== 'string' || typeof r.claim_order !== 'number') return null;
    out.push({
      symbol: r.symbol.toUpperCase(),
      sellSymbol: typeof r.sell_symbol === 'string' && r.sell_symbol ? r.sell_symbol.toUpperCase() : null,
      runDate: r.run_date,
      order: r.claim_order,
    });
  }
  return out.sort((a, b) => a.order - b.order || a.symbol.localeCompare(b.symbol));
}

/** The caller's claim on a stock, or null. A claimed stock reads "Claimed" and has no "+" (PRODUCT_RULES, 2026-11-23). */
export function claimOn(claims: readonly PendingClaim[], symbol: string): PendingClaim | null {
  const s = symbol.toUpperCase();
  return claims.find((c) => c.symbol === s) ?? null;
}

/** `list` with the item at `from` moved to `to` (both clamped); the same array when nothing moves. */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  const last = list.length - 1;
  if (from < 0 || from > last) return [...list];
  const dest = Math.max(0, Math.min(last, to));
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(dest, 0, item);
  return next;
}

/** The claims re-ordered to `symbols` (the whole list), renumbered 1..n. Null when `symbols` is not exactly the same claims. */
export function applyOrder(claims: readonly PendingClaim[], symbols: readonly string[]): PendingClaim[] | null {
  if (symbols.length !== claims.length || new Set(symbols).size !== symbols.length) return null;
  const out: PendingClaim[] = [];
  for (const [i, symbol] of symbols.entries()) {
    const c = claims.find((x) => x.symbol === symbol);
    if (!c) return null;
    out.push({ ...c, order: i + 1 });
  }
  return out;
}

/** Cancelling a claim closes the gap, as the server's trigger does. */
export function removeClaim(claims: readonly PendingClaim[], symbol: string): PendingClaim[] {
  return claims.filter((c) => c.symbol !== symbol.toUpperCase()).map((c, i) => ({ ...c, order: i + 1 }));
}

/** Where a dragged row lands: its start index plus the rows it has travelled past (half a row counts). */
export function dragTarget(from: number, dy: number, rowHeights: readonly number[]): number {
  let at = from;
  let travelled = 0;
  if (dy > 0) {
    while (at < rowHeights.length - 1 && dy - travelled > rowHeights[at + 1] / 2) {
      travelled += rowHeights[at + 1];
      at += 1;
    }
  } else {
    while (at > 0 && -dy - travelled > rowHeights[at - 1] / 2) {
      travelled += rowHeights[at - 1];
      at -= 1;
    }
  }
  return at;
}

// ── When it fills ───────────────────────────────────────────────────────────────────────

const WEEKDAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** "Monday" for a YYYY-MM-DD date, or null for anything else. */
export function weekdayOfDate(date: string | null | undefined): string | null {
  const m = date ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(date) : null;
  if (!m) return null;
  return WEEKDAYS_LONG[new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay()];
}

/** What the market row says about openings (trading_window_status): which instant, and which TRADING DAY it belongs to. */
export interface ClaimMarket {
  next_open_at: string | null;
  next_trading_day?: string | null;
  session_open_at?: string | null;
  trading_day?: string | null;
}

/**
 * The instant a claim's run starts: the opening of its trading day's window, as the server drew it. `run_date` IS the trading day
 * (20261219000000), which is not always the Eastern date of the opening: Monday's window may open on Sunday evening. So the market
 * row is matched by its trading day, then the calendar's own window for that day. Null when neither names it: never a typed
 * time, never the regular session in place of a window the server could not judge.
 */
export function claimOpensAt(runDate: string, calendar: readonly MarketCalendarSession[], market: ClaimMarket | null | undefined): string | null {
  if (market?.next_trading_day === runDate && market.next_open_at) return market.next_open_at;
  if (market?.trading_day === runDate && market.session_open_at) return market.session_open_at;
  const session = calendar.find((s) => s.sessionDate === runDate);
  return session ? windowOpensAt(session) : null;
}

/** That trading day's REGULAR open (never the window's), or null when the calendar does not hold the day. */
function regularOpensAt(runDate: string, calendar: readonly MarketCalendarSession[]): string | null {
  const s = calendar.find((x) => x.sessionDate === runDate);
  return s && /^\d{2}:\d{2}/.test(s.openEt) ? etWallClockToUtcIso(s.sessionDate, s.openEt) : null;
}

/**
 * The time a claim fills, as it reads at `now` (the SERVER's clock), built from what the server says and never from a typed time
 * (the Planner, 2026-12-02). Before its window opens: that opening, "Mon 6:30 AM PT". From there to the day's regular open (the
 * longer hours only): "by Mon 6:30 AM PT", naming the regular open. From the regular open on, or once a time is not known: null,
 * the line says no time (a claim can wait for a price, 2026-12-25). The WORDS are the phone's own weekday, time and zone (plan
 * 2026-11-10-local-time-zone), so in Tokyo the same open reads "Mon 11:30 PM GMT+9".
 */
export function fillLabel(runDate: string, calendar: readonly MarketCalendarSession[], market: ClaimMarket | null | undefined, zone: string, now: Date): string | null {
  if (!weekdayOfDate(runDate)) return null;
  const regular = regularOpensAt(runDate, calendar);
  if (regular && now.getTime() >= Date.parse(regular)) return null;
  const opens = claimOpensAt(runDate, calendar, market);
  if (!opens) return null;
  if (now.getTime() < Date.parse(opens)) return marketOpensLabel(opens, zone);
  const by = marketOpensLabel(regular, zone);
  return by ? CLAIM_COPY.byTime(by) : null;
}

/**
 * Whether that day's run has started for a claim: its window has opened (`now` on the server's clock). From then the server refuses
 * a cancel and a reorder (claim_locked, the same instant), so the screen stops OFFERING the drag and Cancel. False when the opening
 * is not known: the server decides, and its refusal is shown.
 */
export function claimLocked(claim: PendingClaim, calendar: readonly MarketCalendarSession[], now: Date, market?: ClaimMarket | null): boolean {
  const at = claimOpensAt(claim.runDate, calendar, market);
  return at !== null && now.getTime() >= new Date(at).getTime();
}

/**
 * The next instant (epoch ms) at which a pending claim's words or lock change: its window's opening or its day's regular open,
 * whichever is soonest and still ahead. Null when none is.
 */
export function nextClaimChange(claims: readonly PendingClaim[], calendar: readonly MarketCalendarSession[], market: ClaimMarket | null | undefined, now: Date): number | null {
  const ahead = claims
    .flatMap((c) => [claimOpensAt(c.runDate, calendar, market), regularOpensAt(c.runDate, calendar)])
    .flatMap((at) => (at && Date.parse(at) > now.getTime() ? [Date.parse(at)] : []));
  return ahead.length > 0 ? Math.min(...ahead) : null;
}

/** The line a claimed stock reads in place of its other one: "Claimed · fills Mon 6:30 AM PT" (a cut to "Claimed" when fillLabel names no time). */
export function claimedLine(claim: PendingClaim, calendar: readonly MarketCalendarSession[], market: ClaimMarket | null | undefined, zone: string, now: Date): string {
  const when = fillLabel(claim.runDate, calendar, market, zone, now);
  return when ? CLAIM_COPY.claimedFills(when) : CLAIM_COPY.claimedNoTime;
}

/**
 * When the pending claims fill: one time for the whole list, or each claim's own when their run dates differ (a missed run or a
 * calendar change, 2026-12-12). ALL the dates are compared, never the first alone.
 */
export function claimRunTimes(claims: readonly PendingClaim[], label: (runDate: string) => string | null): { shared: string | null; perRow: boolean } {
  const perRow = claims.some((c) => c.runDate !== claims[0].runDate);
  return { shared: perRow || claims.length === 0 ? null : label(claims[0].runDate), perRow };
}

/** A row's own time: only when the run dates differ; otherwise the card says it for all of them. */
export function rowRunTime(times: { perRow: boolean }, runDate: string, label: (runDate: string) => string | null): string | null {
  return times.perRow ? label(runDate) : null;
}

/** A claim row for VoiceOver: what the row shows, plus "From your budget", which the screen dropped. */
export function claimRowSpoken(number: number, claim: PendingClaim, input: { budgetLeague: boolean; when: string | null }): string {
  const pays = claim.sellSymbol ? CLAIM_COPY.sellLine(claim.sellSymbol) : input.budgetLeague ? CLAIM_COPY.fromBudget : null;
  return [String(number), CLAIM_COPY.pendingTitle(claim.symbol), pays, input.when ? CLAIM_COPY.fillsShort(input.when) : null].filter(Boolean).join(', ');
}

/**
 * The waiver card's two rows, "Fills" and "Waiver order". Both hold their place from the first frame (a null value: not read yet),
 * so a read that lands later never pushes the list down. A row goes (null) only once there is nothing for it to say.
 */
export function waiverCard(input: {
  claimsReady: boolean;
  claimCount: number;
  times: { shared: string | null; perRow: boolean };
  orderRead: boolean;
  mine: { place: number; total: number } | null;
}): { fills: { value: string | null } | null; order: { value: string | null } | null } {
  const { claimsReady, claimCount, times, orderRead, mine } = input;
  return {
    fills: !claimsReady ? { value: null } : claimCount > 0 && times.shared ? { value: times.shared } : null,
    order: !orderRead ? { value: null } : mine ? { value: CLAIM_COPY.waiverPlace(ordinal(mine.place), mine.total) } : null,
  };
}

// ── The waiver order ──────────────────────────────────────────────────────────────

export interface WaiverRow {
  userId: string;
  position: number;
}

/** The `waiver_order` read as places 1..n, or null when it is not an array or a row is malformed. */
export function parseWaiverOrder(data: unknown): WaiverRow[] | null {
  if (!Array.isArray(data)) return null;
  const out: WaiverRow[] = [];
  for (const raw of data) {
    if (!raw || typeof raw !== 'object') return null;
    const r = raw as { user_id?: unknown; position?: unknown };
    if (typeof r.user_id !== 'string' || typeof r.position !== 'number') return null;
    out.push({ userId: r.user_id, position: r.position });
  }
  return out.sort((a, b) => a.position - b.position);
}

/** The caller's place (1-based, by rank in the list) and the league size; null when the caller is not in it (never guessed). */
export function myWaiverPlace(order: readonly WaiverRow[] | null, userId: string | null): { place: number; total: number } | null {
  if (!order || !userId) return null;
  const i = order.findIndex((r) => r.userId === userId);
  return i < 0 ? null : { place: i + 1, total: order.length };
}

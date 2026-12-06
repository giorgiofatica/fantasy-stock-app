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
import { marketOpensLabel } from '../money/marketOpensLabel';
import { etWallClockToUtcIso, type MarketCalendarSession } from '../time/marketWeek';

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

/** The ET calendar date of an instant, read the same way marketOpensLabel reads it. */
export function etDateOfInstant(iso: string): string | null {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value;
  const y = get('year');
  const mo = get('month');
  const d = get('day');
  return y && mo && d ? `${y}-${mo}-${d}` : null;
}

/**
 * The time a claim fills, e.g. "Mon 9:30 AM ET", built from what the SERVER says and never from a typed time (the Planner, 2026-12-02: the app
 * follows the exchanges' hours, which may change on short notice). First the run instant: `next_open_at` on the market row, when it falls on the
 * claim's run date. Otherwise the market calendar's open for that date. Null when neither names it: the line then says no time rather than guess one.
 * The run date and the open are the market's (New York); the WORDS are the phone's own weekday, time and zone ("Mon 6:30 AM PT"; plan
 * 2026-11-10-local-time-zone), so in Tokyo the same open reads "Mon 11:30 PM GMT+9".
 */
export function fillLabel(runDate: string, calendar: readonly MarketCalendarSession[], nextOpenAt: string | null | undefined, zone: string): string | null {
  if (!weekdayOfDate(runDate)) return null;
  if (nextOpenAt && etDateOfInstant(nextOpenAt) === runDate) {
    const next = marketOpensLabel(nextOpenAt, zone);
    if (next) return next;
  }
  const session = calendar.find((s) => s.sessionDate === runDate);
  const openAt = session && /^\d{2}:\d{2}/.test(session.openEt) ? etWallClockToUtcIso(session.sessionDate, session.openEt) : null;
  return openAt ? marketOpensLabel(openAt, zone) : null;
}

/**
 * Whether that day's run has started for a claim: the open of its run date (the market calendar's, in New York) has passed. From then the
 * server refuses a cancel and a reorder (claim_locked), so the screen stops OFFERING the drag and Cancel. False when the calendar cannot
 * name the open: the server decides, and its refusal is shown.
 */
export function claimLocked(claim: PendingClaim, calendar: readonly MarketCalendarSession[], now: Date): boolean {
  const session = calendar.find((s) => s.sessionDate === claim.runDate);
  if (!session) return false;
  const openAt = etWallClockToUtcIso(session.sessionDate, session.openEt);
  return openAt !== null && now.getTime() >= new Date(openAt).getTime();
}

/** The line a claimed stock reads in place of its other one: "Claimed · fills Mon 9:30 AM ET" (a cut to "Claimed" when no time is known). */
export function claimedLine(claim: PendingClaim, calendar: readonly MarketCalendarSession[], nextOpenAt: string | null | undefined, zone: string): string {
  const when = fillLabel(claim.runDate, calendar, nextOpenAt, zone);
  return when ? CLAIM_COPY.claimedFills(when) : CLAIM_COPY.claimedNoTime;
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

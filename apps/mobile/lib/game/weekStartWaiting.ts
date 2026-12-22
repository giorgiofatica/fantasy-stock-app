/**
 * weekStartWaiting: the stocks a manager held at the week's OPEN that have no week-start row yet.
 *
 * Off `regular`, snapshot-week-start writes each stock's week-start row (week_snapshots) when that
 * stock's price arrives (price spec section 7, 2026-12-21). So a manager can have rows for some of
 * the stocks they held at the open and none for a stock that has not traded yet. The live score
 * (liveWeekScore) builds a manager's holdings from those rows, so such a stock is invisible to it: it
 * never reached `unpriced`, its row and slot were missing from the Matchup roster, and the price
 * notice never named it. A sale of it this week was ignored too (no lot to sell from), silently.
 *
 * Giorgio's ruling covers it (docs/PRODUCT_RULES.md, Prices, 2026-11-19: "row has the dash but up top
 * accounts for total without that stock"; 2026-11-18: "A missing number never shows as zero"): the
 * stock keeps its slot with "–", the team's total is the total without it, and the notice names it.
 * Callers merge these symbols into the side's `unpriced` list, which already carries every one of
 * those rules (lineupLedger.pricedTotal, matchupRosterView, priceNotice).
 *
 * "HELD AT THE OPEN" HAS ONE DEFINITION, THE SERVER'S: supabase/functions/_shared/snapshot-holdings.ts
 * snapshotHoldings over the manager's drafts plus their trades STRICTLY BEFORE the week's open (the
 * matchup row's week_start), netted by userNetHoldings (SKIP excluded case-insensitively, a sell
 * subtracts, any other action adds, `Number(q) || 0`, sub-1e-9 residue dropped, symbols upper-cased).
 * This is a manual port (that file is Deno-only and never bundled);
 * tests-deno/week-start-waiting-parity.test.ts runs the real server function on the same rows and
 * holds the two together. A row marked `entered_mid_week` is a purchase, not a starting price, and
 * does not count as one (the server's start-coverage gate reads it the same way).
 *
 * UNKNOWN IS NOT EMPTY: when the holdings at the open cannot be worked out (no readable week start, a
 * trade with no readable time, a quantity that is not a number) the answer is null, never [] — and a
 * caller then marks nothing as waiting (the screen is what it was before this file), rather than
 * guessing which stocks wait.
 *
 * Pure: no React, no network. See tests-deno/week-start-waiting.test.ts.
 */
import type { LiveSnapshot } from '../home/liveWeekScore';
import type { LedgerActivityRow } from '../money/portfolioLedger';

/** A draft pick as the holdings need it (drafts.symbol, drafts.quantity; SKIP rows included or not). */
export interface OpenDraftRow {
  symbol: string | null;
  quantity: unknown;
}

/** A trade as the holdings need it: `at` is its created_at (an ISO instant). */
export interface OpenTradeRow {
  symbol: string | null;
  action: string;
  quantity: unknown;
  at: unknown;
}

export interface OpenRows {
  drafts: OpenDraftRow[];
  trades: OpenTradeRow[];
}

const SKIP_SYMBOL = 'SKIP';

/** The server's start-coverage reading of a quantity: an empty string or a non-number is unknowable. */
function finiteQty(q: unknown): boolean {
  if (typeof q === 'string' && q.trim() === '') return false;
  return Number.isFinite(Number(q ?? 0));
}

/** snapshot-holdings.ts hasSymbol: a NULL or blank symbol is skipped, never thrown on. */
const blank = (s: string) => s.trim() === '';

/**
 * The symbols (upper case, sorted) one manager held at the week's open: their drafts plus their
 * trades strictly before `weekStart`, netted as the server nets them. Null when that cannot be
 * worked out (see the module doc). `rows` must already be this manager's own rows.
 */
export function heldAtOpen(rows: OpenRows, weekStart: string | null): string[] | null {
  const startMs = weekStart ? Date.parse(weekStart) : NaN;
  if (!Number.isFinite(startMs)) return null;
  const net = new Map<string, number>();
  const bump = (symbol: string, delta: number) => {
    const s = symbol.toUpperCase();
    net.set(s, (net.get(s) ?? 0) + delta);
  };
  for (const d of rows.drafts) {
    if (!d.symbol) continue;
    if (!finiteQty(d.quantity)) return null;
    if (blank(d.symbol) || d.symbol.toUpperCase() === SKIP_SYMBOL) continue;
    bump(d.symbol, Number(d.quantity) || 0);
  }
  for (const t of rows.trades) {
    if (!t.symbol) continue;
    const at = typeof t.at === 'string' ? Date.parse(t.at) : NaN;
    if (!Number.isFinite(at)) return null;
    if (!finiteQty(t.quantity)) return null;
    // STRICTLY before the open: a trade at the open itself is the week's, not the open's.
    if (at >= startMs || blank(t.symbol)) continue;
    const q = Number(t.quantity) || 0;
    bump(t.symbol, t.action === 'sell' ? -q : q);
  }
  return [...net]
    .filter(([, q]) => q > 1e-9)
    .map(([s]) => s)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * The stocks held at the open with no week-start row: waiting for their starting price. A row marked
 * `enteredMidWeek` is a purchase price, not a start, so it does not count. `held` null (unknown) gives
 * [] — nothing is marked waiting on a guess.
 */
export function startWaiting(held: readonly string[] | null, snapshots: readonly LiveSnapshot[]): string[] {
  if (!held) return [];
  const started = new Set(snapshots.filter((s) => !s.enteredMidWeek && s.symbol).map((s) => s.symbol.toUpperCase()));
  return held.filter((s) => !started.has(s.toUpperCase()));
}

/** The server compares ids normalised (drafts.user_id is TEXT, trades.user_id is UUID). */
const normId = (id: unknown) => String(id ?? '').trim().toLowerCase();

/** One manager's rows from the league ledger (get_portfolio_ledger: drafts without SKIP, and trades). */
export function openRowsOfActivity(activity: readonly LedgerActivityRow[], userId: string): OpenRows {
  const uid = normId(userId);
  const mine = activity.filter((a) => normId(a.user_id) === uid);
  return {
    drafts: mine.filter((a) => a.kind === 'draft').map((a) => ({ symbol: a.symbol, quantity: a.quantity })),
    trades: mine.filter((a) => a.kind === 'trade').map((a) => ({ symbol: a.symbol, action: a.action, quantity: a.quantity, at: a.occurred_at })),
  };
}

/** The caller's rows from get_home_league's my_ledger (every draft, SKIP included, and every trade). */
export function openRowsOfMyLedger(ledger: {
  drafts: readonly { symbol: string; quantity: unknown }[];
  trades: readonly { symbol: string; action?: string; quantity: unknown; created_at: string }[];
}): OpenRows {
  return {
    drafts: ledger.drafts.map((d) => ({ symbol: d.symbol, quantity: d.quantity })),
    trades: ledger.trades.map((t) => ({ symbol: t.symbol, action: t.action ?? '', quantity: t.quantity, at: t.created_at })),
  };
}

/**
 * The league ledger is a cached read (usePortfolioLedger: loaded once, reloaded only after the
 * caller's own trade). It can say what someone held at the open only if it was read AFTER the open:
 * a ledger read on Friday has not seen a sale made later that Friday, and would mark a stock nobody
 * holds any more as waiting. Trades are never back-dated, so once read after the open, what came
 * before the open is final. Unknown read time or week start: false.
 */
export function ledgerSeesOpen(readAtMs: number | null | undefined, weekStart: string | null): boolean {
  if (readAtMs == null || !Number.isFinite(readAtMs) || !weekStart) return false;
  const startMs = Date.parse(weekStart);
  return Number.isFinite(startMs) && readAtMs >= startMs;
}

/**
 * Whether to re-read a league's ledger because the cached one predates this week's open: once per
 * (league, open) per session, so a device clock that disagrees with the server's can never loop the
 * read. Records the ask in `asked`.
 */
export function firstAskForOpen(asked: Set<string>, leagueId: string, weekStart: string): boolean {
  const key = `${leagueId}|${weekStart}`;
  if (asked.has(key)) return false;
  asked.add(key);
  return true;
}

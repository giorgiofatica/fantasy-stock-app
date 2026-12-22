/**
 * The scorer's per-stock start gate (price spec section 7, second ruling of 2026-12-21).
 *
 * Off `regular`, snapshot-week-start writes each stock's starting-price row when its price
 * arrives (../snapshot-week-start/plan.ts buildStockRows), so a manager can have rows for some
 * of the stocks they held at the week's open and not others (a stock still waiting for its first
 * trade). The per-user guard in ./scoring-eligibility.ts keys on `snapshots.length > 0`, so on its
 * own it would score such a manager on part of their portfolio as if it were the whole: the
 * mid-week purchases defect (CLAUDE.md, the partial-state family).
 *
 * THE RULE: a manager who HAS rows is scored only when EVERY stock they held at the week's open
 * has a starting-price row. "Held at the open" is netted exactly as the two snapshot jobs net it:
 * ../_shared/snapshot-holdings.ts snapshotHoldings over drafts plus trades STRICTLY before
 * week_start (the cut's open, which snapshot-week-start wrote to the matchups row). A row marked
 * `entered_mid_week` is a purchase, not a starting price, and does not count. Rows for stocks not
 * held at the open are ignored. A waiting stock is found by comparing rows against holdings,
 * never by a NULL or a stand-in price.
 *
 * Refused, not skipped silently, and recoverable: nothing is written, team1_gain stays NULL, and
 * once the missing row is written (and the week closed) the next run scores the matchup.
 *
 * A manager with NO rows is not gated here: the existing snapshot-less paths decide them
 * unchanged ('cash_only', 'unscoreable', or under `regular` at week 1 the fallback). So under
 * `regular`, whose writer is all-or-nothing over the league, every manager with rows has all of
 * them and this gate passes everyone it passed before: results are unchanged.
 *
 * FAIL CLOSED: if the holdings at the open cannot be worked out (no week_start, a trade with no
 * readable time, a quantity that is not a number), the answer is `unknown` and the manager is
 * refused like a missing stock. Never scored on a guess.
 *
 * Pure: no DB. See start-coverage.test.ts.
 */
import { snapshotHoldings, type DraftHoldingRow, type TradeHoldingRow } from '../_shared/snapshot-holdings.ts';

export interface StartCoverageSnapshot {
  symbol: string;
  enteredMidWeek: boolean;
}
export interface StartCoverageDraft {
  user_id: unknown;
  symbol: string | null;
  quantity: unknown;
}
export interface StartCoverageTrade {
  user_id: unknown;
  symbol: string | null;
  action: string;
  quantity: unknown;
  created_at: unknown;
}

export type StartCoverage =
  | { complete: true }
  | { complete: false; missingSymbols: string[] }
  | { complete: false; unknown: string };

/** drafts.user_id is TEXT and trades.user_id is UUID: compare normalised (as ./scoring-eligibility.ts does). */
function normId(id: unknown): string {
  return String(id ?? '').trim().toLowerCase();
}

function finiteQty(q: unknown): boolean {
  if (typeof q === 'string' && q.trim() === '') return false;
  return Number.isFinite(Number(q ?? 0));
}

/** Which stocks this user held at the open have no starting-price row. */
export function startCoverage(
  userId: string,
  drafts: ReadonlyArray<StartCoverageDraft>,
  trades: ReadonlyArray<StartCoverageTrade>,
  weekStart: string | null,
  snapshots: ReadonlyArray<StartCoverageSnapshot>,
): StartCoverage {
  const startMs = weekStart ? Date.parse(weekStart) : NaN;
  if (!Number.isFinite(startMs)) return { complete: false, unknown: 'no readable week_start' };
  const uid = normId(userId);

  const picks: DraftHoldingRow[] = [];
  for (const d of drafts) {
    if (normId(d.user_id) !== uid || !d.symbol) continue;
    if (!finiteQty(d.quantity)) return { complete: false, unknown: `draft quantity for ${d.symbol} is not a number` };
    picks.push({ user_id: uid, symbol: d.symbol, quantity: d.quantity as DraftHoldingRow['quantity'] });
  }
  const beforeOpen: TradeHoldingRow[] = [];
  for (const t of trades) {
    if (normId(t.user_id) !== uid || !t.symbol) continue;
    const at = typeof t.created_at === 'string' ? Date.parse(t.created_at) : NaN;
    if (!Number.isFinite(at)) return { complete: false, unknown: `a ${t.symbol} trade has no readable time` };
    if (!finiteQty(t.quantity)) return { complete: false, unknown: `trade quantity for ${t.symbol} is not a number` };
    if (at < startMs) beforeOpen.push({ user_id: uid, symbol: t.symbol, action: t.action, quantity: t.quantity as TradeHoldingRow['quantity'] });
  }

  const started = new Set(
    snapshots.filter((s) => !s.enteredMidWeek && s.symbol).map((s) => s.symbol.toUpperCase()),
  );
  const missingSymbols = snapshotHoldings(uid, picks, beforeOpen)
    .map((h) => h.symbol.toUpperCase())
    .filter((sym) => !started.has(sym));
  return missingSymbols.length === 0 ? { complete: true } : { complete: false, missingSymbols };
}

/**
 * Whether the per-stock start gate refuses this user. Only a user who HAS rows is gated; a
 * snapshot-less user goes to the existing paths unchanged (see the module doc).
 */
export function startGateRefuses(
  hasSnapshot: boolean,
  coverage: StartCoverage,
): coverage is Exclude<StartCoverage, { complete: true }> {
  return hasSnapshot && !coverage.complete;
}

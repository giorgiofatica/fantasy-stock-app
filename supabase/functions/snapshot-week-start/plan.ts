/**
 * Pure snapshot-planning decisions for snapshot-week-start.
 *
 * Extracted from the Deno.serve handler so the ALL-OR-NOTHING and
 * COMPLETE-ONLY-SKIP invariants can be unit-tested with no DB, no Alpaca, and no
 * Deno runtime APIs — the same hermetic pattern as
 * ../process-week-results/grouping.ts and scoring-eligibility.ts. See
 * plan.test.ts for the regression coverage.
 *
 * THE TWO DEFECTS THESE ENCODE AGAINST (both in the old handler):
 *
 *   1. PARTIAL WRITE. Snapshots were built per-holding with `if (!price) continue`,
 *      dropping any holding Alpaca returned no price for, then inserted as one
 *      batch. A user whose only symbol(s) missed ended up with ZERO rows while
 *      other users in the same league-week got theirs — a PARTIAL league-week that
 *      reads as "done".
 *
 *   2. UNHEALABLE SKIP. The league was skipped if week_snapshots had ANY row for
 *      (league_id, week_number). So once a partial write landed, a retry could
 *      never fill the gap, and the partial state read as "complete" both to that
 *      skip-check AND to the downstream process-week-results batch-level
 *      `hasSnapshots`.
 *
 * THE FIX (per-league atomic, self-healing) — and why completeness is PER-USER:
 *   - Writes are all-or-nothing over the users being written (buildPricedRows): if
 *     ANY of their holdings lacks a price, the caller writes NOTHING this run and
 *     retries. So a user is only ever fully snapshotted or not at all — there is no
 *     within-user partial to detect.
 *   - Given that, completeness is measured PER PARTICIPANT, not per (user, symbol):
 *     a league-week is complete once every participant-with-holdings has a
 *     snapshot. This is deliberately drift-immune. snapshot-week-start fires BOTH
 *     Monday and Tuesday (cron '35 14 * * 1,2'); a participant who buys a new
 *     symbol Monday afternoon would make a per-(user,symbol) check read 'incomplete'
 *     on Tuesday and trigger a full re-snapshot at Tuesday's prices — silently
 *     overwriting Monday's week_start_price for everyone and recording a mid-week
 *     buy as a week-start holding. Per-user completeness treats that participant as
 *     already covered, so Tuesday is a no-op and the mid-week buy is left to the
 *     trades table where it belongs.
 *   - Healing writes ONLY the missing participants (selectMissingHoldings), so an
 *     already-correct user's rows are never rebuilt or overwritten.
 *
 * SUPERSEDED IN THE HANDLER (price spec section 7, second ruling of 2026-12-21): the handler now
 * counts coverage PER POSITION (classifyPositionCoverage / selectMissingPositions below), against
 * what each participant held at the week's OPEN, and off `regular` writes each stock's row as
 * its price arrives (buildStockRows). The drift argument above was about holdings read "as of
 * whenever the cron runs"; since the single-cut fix the holdings are netted from trades strictly
 * before the open, so a Monday-afternoon buy is not in them and per position is drift-immune too.
 * Under `regular` the writer is still all-or-nothing over the league (buildPricedRows), so every
 * participant it leaves is fully written or not at all, and per position and per participant
 * give the same answer on every state it produces: `regular` results are unchanged.
 * classifyCoverage / selectMissingHoldings are kept (the per-participant reading, still pinned by
 * tests) but no longer decide anything in the handler.
 *
 * INHERENT LIMIT: a permanently-unpriceable symbol (e.g. delisted) can never be
 * snapshotted, so retries for that league will exhaust and it falls through to the
 * downstream per-user gate (decideUserScorer -> 'unscoreable' in
 * ../process-week-results/scoring-eligibility.ts). That backstop is REQUIRED
 * regardless; this module only makes it fire rarely by never producing a partial.
 *
 * These functions decide ONLY. All logging, DB queries, price fetches, upserts,
 * and retry scheduling stay in index.ts — this module has no side effects and no
 * runtime dependencies, so it is trivially and hermetically testable.
 */

export interface Holding {
  symbol: string;
  quantity: number;
}

/** A row destined for week_snapshots. Shape matches the table columns written. */
export interface SnapshotRow {
  league_id: string;
  user_id: string;
  week_number: number;
  symbol: string;
  quantity: number;
  week_start_price: number;
}

/**
 * Coverage of a league-week's EXPECTED snapshots versus what already exists.
 * Measured per participant-with-holdings (see the module header for why per-user,
 * not per (user, symbol)).
 *
 *  - 'none_expected': no participant holds anything — nothing to do, and NOT an
 *                     error. Left as-is so an empty league never wedges the retry.
 *  - 'complete':      every participant-with-holdings already has a snapshot — skip.
 *  - 'incomplete':    at least one participant-with-holdings has NO snapshot yet.
 */
export type Coverage = 'none_expected' | 'complete' | 'incomplete';

/** A participant "has holdings" when they hold at least one qty>0 position. */
function hasHoldings(holdings: Holding[]): boolean {
  return holdings.length > 0;
}

/**
 * Classify how completely a league-week is snapshotted. This REPLACES the old
 * existence-only skip: 'incomplete' is what makes a zero-row participant healable
 * (the retry re-attempts) instead of the whole league being locked out because
 * "some row exists". A participant holding nothing contributes no expected rows.
 *
 * `coveredUserIds` = the distinct user_ids that already have ≥1 week_snapshots row
 * for this league-week. It may legitimately contain users no longer holding
 * anything; that is harmless (they simply aren't in the expected set).
 */
export function classifyCoverage(
  userHoldings: Map<string, Holding[]>,
  coveredUserIds: ReadonlySet<string>,
): Coverage {
  let expected = 0;
  let covered = 0;
  for (const [userId, holdings] of userHoldings) {
    if (!hasHoldings(holdings)) continue;
    expected++;
    if (coveredUserIds.has(userId)) covered++;
  }
  if (expected === 0) return 'none_expected';
  return covered === expected ? 'complete' : 'incomplete';
}

/**
 * The subset of participants who hold something but have NO snapshot yet — the
 * only users a heal run should write. Returning just these (rather than all
 * participants) is what guarantees an already-correct user's rows are never
 * rebuilt or overwritten with the current run's prices/quantities.
 */
export function selectMissingHoldings(
  userHoldings: Map<string, Holding[]>,
  coveredUserIds: ReadonlySet<string>,
): Map<string, Holding[]> {
  const missing = new Map<string, Holding[]>();
  for (const [userId, holdings] of userHoldings) {
    if (!hasHoldings(holdings)) continue;
    if (!coveredUserIds.has(userId)) missing.set(userId, holdings);
  }
  return missing;
}

/** A week_snapshots row as far as coverage needs it (any kind: a coverage read selects these). */
export interface CoveredRow {
  user_id: string;
  symbol: string | null;
}

/** One (participant, stock) position. Symbols compare upper-cased, as snapshotHoldings writes them. */
function positionKey(userId: string, symbol: string): string {
  return `${String(userId)}\u0000${symbol.toUpperCase()}`;
}

function rowPositions(rows: ReadonlyArray<CoveredRow>): Set<string> {
  const out = new Set<string>();
  for (const r of rows) if (r.symbol) out.add(positionKey(r.user_id, r.symbol));
  return out;
}

/**
 * Coverage PER POSITION: every stock each participant held at the week's OPEN (userHoldings is
 * netted from drafts plus trades strictly before the open) must have a row. A participant with
 * rows for some of those stocks and not others is 'incomplete' (one row is not "covered": the
 * partial-state family, CLAUDE.md). Rows for stocks not held at the open are ignored; they never
 * make a league complete or incomplete. 'none_expected' when nobody held anything at the open.
 */
export function classifyPositionCoverage(
  userHoldings: Map<string, Holding[]>,
  rows: ReadonlyArray<CoveredRow>,
): Coverage {
  const have = rowPositions(rows);
  let expected = 0;
  let covered = 0;
  for (const [userId, holdings] of userHoldings) {
    for (const h of holdings) {
      expected++;
      if (have.has(positionKey(userId, h.symbol))) covered++;
    }
  }
  if (expected === 0) return 'none_expected';
  return covered === expected ? 'complete' : 'incomplete';
}

/**
 * The positions held at the open that have NO row yet, per participant — the only rows a heal
 * writes. A position that already has a row is never in the result, so a heal never rebuilds or
 * re-prices an existing row (only a missing one is written). Participants with nothing missing
 * are omitted.
 */
export function selectMissingPositions(
  userHoldings: Map<string, Holding[]>,
  rows: ReadonlyArray<CoveredRow>,
): Map<string, Holding[]> {
  const have = rowPositions(rows);
  const missing = new Map<string, Holding[]>();
  for (const [userId, holdings] of userHoldings) {
    const todo = holdings.filter((h) => !have.has(positionKey(userId, h.symbol)));
    if (todo.length > 0) missing.set(userId, todo);
  }
  return missing;
}

/**
 * Build the COMPLETE set of snapshot rows for the given users, or report which
 * symbols block it. ALL-OR-NOTHING: `rows` is only safe to write when
 * `missingSymbols` is empty. If any holding lacks a price the caller must write
 * NOTHING and retry — a partial write corrupts both classifyCoverage above and
 * downstream scoring.
 *
 * Callers pass ONLY the users being written (typically selectMissingHoldings'
 * output), so this never rebuilds an already-correct user's rows.
 *
 * A price is "missing" when absent, zero, or non-positive — matching the old
 * handler's `if (!price)` and never snapshotting a $0 start price (which would
 * silently zero out that holding's weekly delta downstream).
 */
export function buildPricedRows(
  leagueId: string,
  weekNumber: number,
  usersToWrite: Map<string, Holding[]>,
  prices: Map<string, number>,
): { rows: SnapshotRow[]; missingSymbols: string[] } {
  const rows: SnapshotRow[] = [];
  const missing = new Set<string>();

  for (const [userId, holdings] of usersToWrite) {
    for (const h of holdings) {
      const price = prices.get(h.symbol);
      if (!price || price <= 0) {
        missing.add(h.symbol);
        continue;
      }
      rows.push({
        league_id: leagueId,
        user_id: userId,
        week_number: weekNumber,
        symbol: h.symbol,
        quantity: h.quantity,
        week_start_price: price,
      });
    }
  }

  return { rows, missingSymbols: [...missing] };
}

/** The one unpriced reason that is WAITING, not failing (../_shared/week-edge-price.ts EdgeUnpricedReason). */
export const WAITING_REASON = 'no_trade_yet';

/** A manager with at least one stock unwritten this run (their priced stocks ARE written). */
export interface HeldManager {
  userId: string;
  /** Their holdings' symbols with no price this run: the stocks left with no row. */
  missingSymbols: string[];
  /**
   * Every one of those symbols is WAITING (`no_trade_yet`: no trade yet and the search up to the
   * deadline not yet read whole). A symbol with any other reason, or none, is a failure.
   */
  waiting: boolean;
}

/**
 * Off `regular` only (price spec section 7, second ruling of 2026-12-21): each stock's row is
 * written when its price arrives. Every priced holding gets its row now; a holding with no price
 * gets NO row (never a NULL, never a stand-in price) and its manager is returned in `held` with
 * the stocks still to come. The next firing's per-position gate (classifyPositionCoverage /
 * selectMissingPositions) finds exactly those stocks missing and writes only them.
 *
 * A manager with some rows and not others is therefore a normal state here, and every reader
 * that decides on it counts per position against the holdings at the open: the week-end
 * baseline gate (../_shared/baseline.ts, per position) refuses to close the week, and the scorer
 * (../process-week-results/start-coverage.ts) refuses the manager, until the last stock is in.
 *
 * `unpriced` is the edge read's reason per symbol; it decides only `waiting`, never a price.
 * Under `regular` the caller keeps buildPricedRows' league-wide hold, unchanged.
 */
export function buildStockRows(
  leagueId: string,
  weekNumber: number,
  usersToWrite: Map<string, Holding[]>,
  prices: Map<string, number>,
  unpriced: ReadonlyMap<string, string>,
): { rows: SnapshotRow[]; held: HeldManager[] } {
  const rows: SnapshotRow[] = [];
  const held: HeldManager[] = [];
  for (const [userId, holdings] of usersToWrite) {
    // The manager's rows through the league-wide builder over ONE manager: the priced ones are
    // written, the unpriced ones are named.
    const one = buildPricedRows(leagueId, weekNumber, new Map([[userId, holdings]]), prices);
    rows.push(...one.rows);
    if (one.missingSymbols.length === 0) continue;
    held.push({
      userId,
      missingSymbols: one.missingSymbols,
      waiting: one.missingSymbols.every((s) => unpriced.get(s) === WAITING_REASON),
    });
  }
  return { rows, held };
}

/**
 * What a league-week's held managers make of the run (off `regular`). PURE.
 *   - 'none':    nobody held.
 *   - 'waiting': every held manager is waiting, and the wait has an end (a finite deadline). Not a
 *                failure: no retry, no `failed`, no server error; a later firing writes them.
 *   - 'failing': anything else (a failed read, the read budget, no deadline): today's retries and
 *                `failed`, unchanged.
 * A deadline that is not finite (the open session missing from the calendar) is never waiting:
 * that stock would wait for good, and "waiting" must always say until when.
 */
export function heldVerdict(held: ReadonlyArray<HeldManager>, deadlineMs: number): 'none' | 'waiting' | 'failing' {
  if (held.length === 0) return 'none';
  return Number.isFinite(deadlineMs) && held.every((h) => h.waiting) ? 'waiting' : 'failing';
}

// ---------------------------------------------------------------------------
// Single-cut week window (fix for the Monday-gap scoring defect —
// docs/audits/2026-09-30-week-window-audit.md). Wraps the shared
// ../_shared/week-window.ts weekCut() with the two decisions specific to
// snapshot-week-start: is this league's week DUE yet (now before this week's
// open means nothing to do, not an error — this REPLACES the old
// Alpaca-calendar holiday check and the Monday/Tuesday day-of-week branch:
// the cron still fires both days, but the decision no longer cares which day
// it is, only whether `now` has reached the week's real open), and should
// matchups.week_start/week_end be REWRITTEN to the canonical cut (only when
// this league-week has NO week_snapshots rows yet — see planWeekWindow's doc).
// ---------------------------------------------------------------------------

import { weekCut, type Coverage as MarketCalendarCoverage, type TradingWindow, type WeekCutRefusal } from '../_shared/week-window.ts';
import { storedWindowMatches } from '../_shared/week-select.ts';
import {
  CLOCK_SKEW_MS, liveWindowFor, prevCloseAllowed, prevCloseRange, type PrevCloseRange, type WeekPriceRequest,
} from '../_shared/week-price.ts';

export type WeekWindowPlan =
  | { action: 'not_due' }
  | { action: 'refuse'; reason: WeekCutRefusal }
  | {
    action: 'proceed';
    open: Date;
    close: Date;
    openSessionDate: string;
    closeSessionDate: string;
    /**
     * Rewrite matchups.week_start/week_end to [open, close] for this
     * league-week. ONLY true when existingSnapshotCount === 0 — once even one
     * week_snapshots row exists, SOME baseline was already taken at SOME
     * instant/price under whatever window was stored at the time, and every
     * other consumer of matchups.week_start/week_end (process-week-results'
     * trade window, get_home_league, mobile) may already be reasoning about
     * that stored window. Rewriting it out from under already-written data
     * would retroactively change what "in-week" means for trades already
     * classified — so a league-week is either rewritten ONCE, before its
     * first snapshot, or never touched again. This protects prod's real
     * week 1 (already fully snapshotted under the OLD nominal window before
     * this fix deploys): it keeps its old window forever, exactly as
     * intended, never re-windowed.
     */
    rewrite: boolean;
  };

/**
 * Decide the window for one league-week. `anchor` is normally
 * matchups.week_start as currently stored (whether still the old nominal
 * value or an already-reconciled cut.open — weekCut is a fixpoint on its own
 * output, so either produces the identical result). `floor` is normally the
 * EARLIEST created_at across this league-week's matchup rows (the
 * draft-completion instant — see week-window.ts's FLOOR doc). `windows` are the
 * trading days' windows under the schedule in force (../_shared/trading-calendar.ts),
 * so "due" is decided from the cut alone: the start of the week's first trading
 * window, whatever the schedule, never a cron's own idea of Monday 9:30.
 */
export function planWeekWindow(
  now: Date,
  anchor: Date,
  floor: Date | null,
  windows: ReadonlyArray<TradingWindow>,
  coverage: MarketCalendarCoverage | null,
  storedWeekStartIso: string,
  storedWeekEndIso: string,
  existingSnapshotCount: number,
): WeekWindowPlan {
  const cut = weekCut(anchor, floor, windows, coverage);
  if (!cut.ok) return { action: 'refuse', reason: cut.reason };

  // Not yet due: this week's real open hasn't happened. Not an error — the
  // Tuesday run of a normal (non-holiday) week hits this every time, and
  // correctly no-ops (the coverage gate below would have healed nothing
  // different anyway, since Monday's run already wrote everyone reachable).
  if (now.getTime() < cut.open.getTime()) return { action: 'not_due' };

  // Compare INSTANTS, not strings: PostgREST returns timestamptz as '+00:00' while
  // toISOString() emits 'Z', so a string compare is never equal and a scored week
  // would be re-windowed on every run (S4).
  const matchesStored = storedWindowMatches(storedWeekStartIso, storedWeekEndIso, cut.open, cut.close);

  return {
    action: 'proceed',
    open: cut.open,
    close: cut.close,
    openSessionDate: cut.openSessionDate,
    closeSessionDate: cut.closeSessionDate,
    rewrite: existingSnapshotCount === 0 && !matchesStored,
  };
}

/**
 * snapshot-week-start's attempts per run day: the 14:35Z cron (attempt 1), then
 * retries at 14:40Z and 14:45Z. The LAST one is where step 5 may run on the open
 * session's own day (prevCloseAllowed), so this number and the retry chain that
 * reaches it are pinned by supabase/tests/step5_final_attempts.test.ts.
 */
export const WEEK_START_MAX_ATTEMPTS = 3;

// ---------------------------------------------------------------------------
// weekStartPriceRequest: the ONE price request snapshot-week-start sends
// (index.ts makes a single call; no price logic lives there). PURE.
//
// The session's 1Day bar OPEN; for a symbol with no bar yet, a trade or a sane
// midpoint from THIS session (open .. now + skew), and only when the session is
// today (../_shared/week-price.ts liveWindowFor). Then, on the LAST attempt or
// for a past session only (prevCloseAllowed), step 5: the most recent real
// close before the open (startCloseRange).
// ---------------------------------------------------------------------------

/**
 * How far back a stock's most recent real close may stand in for its opening price once the
 * open session is PAST, in sessions (about three months). The days before a past open never
 * change, so with the usual PREV_CLOSE_MAX_SESSIONS a stock with no trade on our feed in them
 * was refused by every later run too, and its week was never scored. PRODUCT_RULES (2026-11-17)
 * rules that out: no week stays unscored because a stock has no price. The number is a bound,
 * not a ruling: past it the stock has no opening price, the week waits, and the run says so.
 */
export const OLDER_CLOSE_MAX_SESSIONS = 60;

/** Step 5's range for an opening price: on the open session's own day the usual one, after it the longer one. PURE. */
export function startCloseRange(
  sessions: ReadonlyArray<{ sessionDate: string }>,
  openSessionDate: string,
  now: Date,
): PrevCloseRange | null {
  const past = now.toISOString().slice(0, 10) > openSessionDate;
  return prevCloseRange(sessions, openSessionDate, past ? { maxSessions: OLDER_CLOSE_MAX_SESSIONS } : {});
}

/** The stocks whose close is from before the usual range, with its date: these are named in the run's report. PURE. */
export function olderCloses(
  closeDates: ReadonlyMap<string, string>,
  sessions: ReadonlyArray<{ sessionDate: string }>,
  openSessionDate: string,
): Record<string, string> {
  const usual = prevCloseRange(sessions, openSessionDate);
  return Object.fromEntries([...closeDates].filter(([, date]) => usual === null || date < usual.fromDate).sort());
}

/** The report's words for them, or null when there are none. PURE. */
export function olderCloseNote(closes: Record<string, string>): string | null {
  const named = Object.entries(closes).sort().map(([symbol, date]) => `${symbol} ${date}`);
  return named.length === 0 ? null : `opening price from an older close: ${named.join(', ')}`;
}

export function weekStartPriceRequest(input: {
  symbols: Iterable<string>;
  window: { open: Date; openSessionDate: string };
  sessions: ReadonlyArray<{ sessionDate: string }>;
  attempt: number;
  maxAttempts: number;
  now: Date;
}): WeekPriceRequest {
  const { window, now } = input;
  const live = liveWindowFor(window.openSessionDate, now, window.open.getTime(), now.getTime() + CLOCK_SKEW_MS);
  return {
    symbols: Array.from(input.symbols),
    bar: { sessionDate: window.openSessionDate, field: 'o' },
    live,
    prevClose: prevCloseAllowed(input.attempt, input.maxAttempts, live)
      ? startCloseRange(input.sessions, window.openSessionDate, now)
      : null,
  };
}

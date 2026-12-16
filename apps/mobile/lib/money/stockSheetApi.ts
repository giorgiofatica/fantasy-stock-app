/**
 * stockSheetApi: the public shape of the stock sheet route (3e). Every ticker
 * anywhere opens the sheet through useStockSheet().open(symbol, options), and
 * that includes 3c's lineups. There is no /stock/[symbol] route on purpose
 * (DESIGN_DIRECTION §3: the sheet is a sheet, not a page).
 *
 * open's second argument is backward-compatible: the original origin-ref
 * string still works, and the new options object is optional. A name the
 * opener already has (symbol search, a lineup row) skips the name read.
 */
const SYMBOL_RE = /^[A-Z][A-Z0-9]{0,4}(\.[A-Z])?$/;

/** Uppercased, trimmed ticker, or null for anything that isn't a plausible
 * US symbol (including BRK.B-style share classes). Never a guessed symbol. */
export function normalizeSymbol(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim().toUpperCase();
  return SYMBOL_RE.test(s) ? s : null;
}

export interface OpenOptions {
  /** The company name, when the opener already has it. */
  name?: string | null;
  /** Where the sheet was opened from (a row id), so the caller can restore focus. */
  originRef?: string | null;
  /** "buy": the sheet opens STRAIGHT INTO its buy review (the Stocks list's "+", Planner ruling 2026-11-19), when a buy is
   * allowed; otherwise it opens as a plain sheet with its own reason under a disabled "Review buy". Omitted (a row tap, every
   * other opener): the sheet opens to look. Never a trade without the review. */
  /** "claim": after the close, the Stocks list's rust "+" opens the sheet straight into the claim composer, when a claim is offered. */
  startReview?: 'buy' | 'claim' | null;
  /** M1: the tapped row's measured screen rect (measureInWindow), for the
   * row->header flying tile. Omitted, the sheet just rises with no tile. */
  originRect?: { x: number; y: number; width: number; height: number } | null;
  /** The opener knows this stock cannot be bought in this league (notDraftableHere: the Watching row). The sheet then names it BEFORE the review. */
  notDraftable?: boolean;
}

export interface NormalizedOpenOptions {
  notDraftable: boolean;
  startReview: 'buy' | 'claim' | null;
  name: string | null;
  originRef: string | null;
  originRect: { x: number; y: number; width: number; height: number } | null;
}

/** The second argument of open(): a legacy origin-ref string, an options object, or nothing. */
export function normalizeOpenOptions(arg?: string | null | OpenOptions): NormalizedOpenOptions {
  if (arg == null) return { name: null, originRef: null, originRect: null, startReview: null, notDraftable: false };
  if (typeof arg === 'string') return { name: null, originRef: arg || null, originRect: null, startReview: null, notDraftable: false };
  const name = typeof arg.name === 'string' && arg.name.trim() ? arg.name.trim() : null;
  return { name, originRef: arg.originRef ?? null, originRect: arg.originRect ?? null, startReview: arg.startReview === 'buy' || arg.startReview === 'claim' ? arg.startReview : null, notDraftable: arg.notDraftable === true };
}

/**
 * Whether the sheet starts its buy review by itself (the "+" on the Stocks list). Only when asked (`start === 'buy'`), once the
 * sheet's facts have loaded, and only when a buy is ALLOWED right now: the market gate is open and no rule blocks it (the
 * pre-draft gate, an owned stock, a full roster, the budget). Otherwise the sheet shows its own reason under a disabled
 * "Review buy", as it does for any opener. A row tap never asks, so it never starts a review.
 */
export function shouldStartReview(start: 'buy' | 'claim' | null | undefined, factsReady: boolean, buyEnabled: boolean, gateOpen: boolean): boolean {
  return start === 'buy' && factsReady && buyEnabled && gateOpen;
}

/** The same for the claim composer: asked for with the "+", the facts loaded, and a claim offered right now. */
export function shouldStartClaim(start: 'buy' | 'claim' | null | undefined, factsReady: boolean, claimOffered: boolean): boolean {
  return start === 'claim' && factsReady && claimOffered;
}

/** The "+" claim opener decides only once every fact the composer draws on is in: the sheet's facts, the league's slot mode, the
 * caller's claims (a failed read would hide a claim already made), and the portfolio ledger, whose holdings and roster fullness
 * decide whether a drop is required. A failed read never counts as ready (PR #736 review: no live Claim on facts that never came). */
export function claimFactsReady(i: {
  sheet: 'loading' | 'ready' | 'error';
  mode: 'open' | 'gated' | 'unknown';
  claims: 'idle' | 'loading' | 'ready' | 'failed';
  ledger: 'loading' | 'ready' | 'error';
}): boolean {
  return i.sheet === 'ready' && i.mode !== 'unknown' && i.claims === 'ready' && i.ledger === 'ready';
}

/** The name the sheet shows, and where it came from. A name the opener passed
 * wins; then the league ledger's; then the session cache. Null means a read is needed. */
export function resolveSheetName(s: {
  openerName: string | null;
  ledgerName: string | null;
  cachedName: string | null;
}): { name: string | null; source: 'opener' | 'ledger' | 'cache' | null } {
  if (s.openerName) return { name: s.openerName, source: 'opener' };
  if (s.ledgerName) return { name: s.ledgerName, source: 'ledger' };
  if (s.cachedName) return { name: s.cachedName, source: 'cache' };
  return { name: null, source: null };
}

/**
 * A sheet the Stocks "+" opened shows the CLAIM from its first frame, while its facts load (lean screens, 2026-12-12: "+" opens
 * straight on the claim sheet). It stops once the claim is decided, when the sheet could not load, or when the league's slots
 * were read and failed (nothing could ever decide it): the plain sheet then says what it knows.
 */
export function claimPending(input: { start: 'buy' | 'claim' | null | undefined; decided: boolean; loadFailed: boolean; modeRead: boolean; mode: 'open' | 'gated' | 'unknown' }): boolean {
  return input.start === 'claim' && !input.decided && !input.loadFailed && !(input.modeRead && input.mode === 'unknown');
}

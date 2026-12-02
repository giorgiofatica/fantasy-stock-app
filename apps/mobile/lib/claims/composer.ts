/**
 * composer: what the claim composer offers and when it can be sent. Pure.
 *
 * The composer asks for a DROP only when one is needed and offers nothing beside it ("From your budget" is never a choice): see
 * eligibleSales. WHICH LEAGUES CAN CLAIM: a league whose slots constrain the buy (price tiers, or any slot with a price band or a category)
 * is 'gated': only a sale that frees a slot this stock fits can pay, the app never works that out itself (money/tierContract.ts), and the
 * server's sale_fit answers it. Until those answers are live (SERVER_FIT_LIVE) no "+" or Claim opens the composer there.
 *
 * G1 is closed by the server's sale_fit (SERVER_FIT_LIVE, on). Never offer every holding and let the run reject.
 */
import { MAX_PENDING_CLAIMS } from './claims';

/** A slot's rules as `league_draft_slots` stores them. */
export interface SlotRule {
  priceMin: number | null;
  priceMax: number | null;
  categoryId: string | null;
}

export type ClaimMode = 'open' | 'gated' | 'unknown';

/** 'unknown' (the slots could not be read, or a stake mode the app does not know) offers no claim: nothing is guessed. */
export function claimMode(stakeMode: string | null | undefined, slots: readonly SlotRule[] | null): ClaimMode {
  if (stakeMode === 'price_tiers') return 'gated';
  if (stakeMode !== 'budget_cap' && stakeMode !== 'fixed_notional') return 'unknown';
  if (slots === null) return 'unknown';
  return slots.some((s) => s.priceMin !== null || s.priceMax !== null || s.categoryId !== null) ? 'gated' : 'open';
}

/** One drop: a held stock whose sale pays. `fits` is the server's budget_fit for THAT drop (false = it does not cover the stock); absent = unknown. */
export interface DropChoice {
  kind: 'sale';
  symbol: string;
  quantity: number;
  fits?: boolean;
}

export type ClaimFunding = DropChoice;

/** The key a choice is asked and answered under. */
export function fundingKey(f: ClaimFunding): string {
  return `${f.kind}:${f.symbol}`;
}

/** The key of "no drop at all": the budget question for a claim paid by an open spot. */
export const OPEN_SPOT_KEY = 'budget';

/**
 * What the server says, once it says it (record-trade's single preview with sale_fit and budget_fit, judged at last closes; mapped from
 * the reply in claimFit.ts). Until then nothing supplies it: `null`.
 */
export interface ClaimFit {
  /** Tier and category leagues: per held symbol, "would selling it make room for the stock". Absent = not answered. null = no slots, any sale may pay. */
  saleFits?: Readonly<Record<string, boolean>> | null;
  /** Budget leagues: does the claim fit, by key: OPEN_SPOT_KEY for a claim with no drop, `sale:SYM` for a drop. Absent key = unknown. */
  budgetFits?: Readonly<Record<string, boolean>>;
  /** Tier and category leagues: a free slot the stock fits (the preview's would_fill), so no drop is needed. Absent = not answered. */
  freeSlotFits?: boolean;
}

export interface EligibleInput {
  mode: ClaimMode;
  stakeMode: string | null | undefined;
  /** The caller's holdings. */
  holdings: readonly { symbol: string; quantity: number }[];
  /** A budget league whose every roster spot is held: only a drop can pay. */
  rosterFull: boolean;
  /** Equal stakes (fixed_notional): at least one freed slot is open, so a claim needs no drop and the server pays from the OLDEST. Build 18 has no slot picker. */
  freedSlotOpen: boolean;
  /** The server's answers; null until the preview carries them. */
  fit?: ClaimFit | null;
  /**
   * A budget league: the app's own rule (coverage.ts, which mirrors the server's budgetFit and is held to it by a parity test) for each drop,
   * keyed `sale:SYM`. A drop it says does NOT cover is not offered (Giorgio, #call-claims-short = B); a drop it has no answer for (an unknown
   * last close) is ABSENT here and is still offered, for the server to decide at review.
   */
  coverage?: Readonly<Record<string, boolean>>;
}

export type EligibleResult =
  | { kind: 'unavailable' }
  /**
   * Nothing can pay. `why` picks the words: 'budget' (a spot is open, the stock costs more than the remaining budget, and there is nothing to drop),
   * 'cover' (a budget league: no single drop would cover it), 'room' (a tier or category league: no drop makes room), 'empty' (no words: nothing to show).
   */
  | { kind: 'nothing'; why: 'budget' | 'cover' | 'room' | 'empty' }
  /** No list: the stock and Claim. A budget league's open spot that covers it, a tier league's free slot it fits, an Equal stakes freed slot. Sent with no sale. */
  | { kind: 'direct' }
  /** The drops, and nothing beside them. `note`: 'costs_more' = a spot is open but the stock does not fit the budget, so a drop pays (one plain line above the list). */
  | { kind: 'ready'; options: DropChoice[]; note: 'costs_more' | null };

/**
 * What the composer asks of the manager (Giorgio, 2026-12-01, "yes, C"): a drop ONLY when one is needed, and nothing beside it. "From your
 * budget" is never a choice. Equal stakes is the app's name for fixed_notional.
 *   Budget          full roster: the drops. A spot open and the stock fits (budget_fit yes with no sale): no list. A spot open and it does not
 *                   fit: the drops, with one line above them.
 *   Price tiers     a free slot it fits: no list. None: the drops sale_fit allows.
 *   Equal stakes    full roster: the drops. One OR several freed slots: no list (the oldest pays).
 * Words only when nothing works. A sale another pending claim names STAYS on offer (the run voids the later one). The app never works a
 * fit out itself: `fit` is the server's, and an answer it did not give is UNKNOWN: neither blocking nor "fits".
 *
 * Tier and category leagues ('gated') stay 'unavailable' until `fit` answers (SERVER_FIT_LIVE). Nothing is offered on a guess.
 */
export function eligibleSales(input: EligibleInput, targetSymbol: string): EligibleResult {
  const target = targetSymbol.toUpperCase();
  const held = input.holdings.filter((h) => h.quantity > 0 && h.symbol.toUpperCase() !== target).map((h) => ({ kind: 'sale' as const, symbol: h.symbol.toUpperCase(), quantity: h.quantity }));
  if (input.mode === 'gated') {
    const fit = input.fit;
    if (!fit) return { kind: 'unavailable' };
    if (fit.freeSlotFits === true) return { kind: 'direct' };
    if (fit.saleFits === undefined) return { kind: 'unavailable' };
    const options = fit.saleFits === null ? held : held.filter((h) => fit.saleFits![h.symbol] === true);
    return options.length ? { kind: 'ready', options, note: null } : { kind: 'nothing', why: 'room' };
  }
  if (input.mode !== 'open') return { kind: 'unavailable' };
  if (input.stakeMode === 'fixed_notional') {
    if (input.freedSlotOpen) return { kind: 'direct' };
    return held.length ? { kind: 'ready', options: held, note: null } : { kind: 'nothing', why: 'empty' };
  }
  if (input.stakeMode !== 'budget_cap') return { kind: 'unavailable' };
  const budgetFits = input.fit?.budgetFits ?? {};
  const coverage = input.coverage ?? {};
  const openSpot = !input.rosterFull;
  // A spot is open: if the stock fits (or the server could not say), no list. The run judges the real open.
  if (openSpot && budgetFits[OPEN_SPOT_KEY] !== false) return { kind: 'direct' };
  if (held.length === 0) return { kind: 'nothing', why: openSpot ? 'budget' : 'empty' };
  // Only the drops that would cover it: a drop the app's rule says falls short is not offered, and one it cannot judge (an unknown close) is.
  const covering: DropChoice[] = held
    .filter((h) => coverage[fundingKey(h)] !== false)
    .map((h) => (fundingKey(h) in budgetFits ? { ...h, fits: budgetFits[fundingKey(h)] } : h));
  // None does (or the server says none does): the one line, "Selling any one stock won't cover it".
  if (covering.length === 0 || covering.every((o) => o.fits === false)) return { kind: 'nothing', why: 'cover' };
  return { kind: 'ready', options: covering, note: openSpot ? 'costs_more' : null };
}

/** The slot that pays an Equal stakes claim with no drop: the stock sold out of, and the cash that sale RECORDED (not a last-close figure). */
export interface PayingSlot {
  symbol: string;
  amount: number;
}

/**
 * The ONE slot the run will spend (call 4, #call-equal-open): the preview's sources[0]. record-trade builds `sources` from fixedNotionalFunding
 * (index.ts: `funding.open.map(...)`), and the run's resolveFunding takes `state.open[0]` of the SAME function over the same ledger order
 * (created_at, then id), so the first source IS the oldest open proceeds. Never a choice, and never more than one row even with several freed
 * slots (build 18 has no slot picker). The amount is the sale's recorded proceeds (total_value), not a price worked out from a last close.
 * Null when no slot is open (or the preview could not be read).
 */
export function payingSlot(sources: readonly { symbol: string; amount: number }[] | null | undefined): PayingSlot | null {
  const first = sources?.[0];
  if (!first || !first.symbol || !Number.isFinite(first.amount)) return null;
  return { symbol: first.symbol.toUpperCase(), amount: first.amount };
}

/** What `place_claim`'s p_sell_symbol is: a drop names its stock; "no list" names none (the server pays from the open spot, the free slot, or the oldest freed slot). */
export function sellSymbolOf(f: ClaimFunding | null): string | null {
  return f ? f.symbol : null;
}

/**
 * The drop the composer opens on: only a LONE drop that is not known to fall short (nothing to choose between). With several, NOTHING is
 * preselected: which stock to drop is the manager's, never the app's.
 */
export function defaultFunding(options: readonly ClaimFunding[]): ClaimFunding | null {
  return options.length === 1 && options[0].fits !== false ? options[0] : null;
}

export interface ComposerGate {
  /** The refusal panel above the button, drawn before the tap (the board's 6th claim). */
  panel: 'five_pending' | null;
  canSubmit: boolean;
}

/**
 * The button is on when it can be sent: no list (`direct`), or a drop is picked that is not known to fall short; no write is in flight; and
 * the 6th claim is not being asked for.
 */
export function composerGate(pendingCount: number, state: { direct: boolean; chosen: ClaimFunding | null }, busy: boolean): ComposerGate {
  const full = pendingCount >= MAX_PENDING_CLAIMS;
  const ready = state.direct || (state.chosen !== null && state.chosen.fits !== false);
  return { panel: full ? 'five_pending' : null, canSubmit: !full && ready && !busy };
}

/**
 * The record-trade deploy with sale_fit and budget_fit is LIVE in prod (the Orchestrator, 2026-12-01: deployed from main 0935e417,
 * byte-verified), so this is on: the composer asks the server its fit questions and a tier or category league offers claims. It stays a
 * gate, not a deletion: set false, no fit call is made and those leagues offer no claim (the "+" stays the buy's there).
 */
export const SERVER_FIT_LIVE = true;

/** Whether a league's claims can start at all: an open league always; a gated (tier or category) one only once the server answers sale_fit. */
export function claimsOpenIn(mode: ClaimMode, serverFitLive: boolean = SERVER_FIT_LIVE): boolean {
  return mode === 'open' || (mode === 'gated' && serverFitLive);
}

/**
 * The "+" on the Stocks tab's rows becomes a claim (the rust one) while claiming is possible at all: the market is closed, the draft is
 * done, the season is not over, the league can claim now ('open') and there is a next open to fill at. Otherwise the "+" stays the buy's.
 */
export function isClaimTime(input: { marketClosed: boolean; seasonOver: boolean; preDraft: boolean; mode: ClaimMode; nextOpenAt: string | null | undefined; serverFitLive?: boolean }): boolean {
  return input.marketClosed && !input.seasonOver && !input.preDraft && claimsOpenIn(input.mode, input.serverFitLive) && !!input.nextOpenAt;
}

/**
 * Whether the stock sheet offers Claim where Buy sits: the market is closed (not unknown, not a finished or undrafted season), you
 * could have bought it otherwise (nobody owns it and it is on this league's list), the league can claim now ('open'), and there is a
 * next open to fill at. A stock you already claimed keeps the button, disabled, with the "Claimed" line.
 */
export function offersClaim(input: {
  marketClosed: boolean;
  seasonOver: boolean;
  preDraft: boolean;
  heldByMe: boolean;
  ownedByOther: boolean;
  notDraftable: boolean;
  mode: ClaimMode;
  nextOpenAt: string | null | undefined;
  serverFitLive?: boolean;
}): boolean {
  return (
    input.marketClosed && !input.seasonOver && !input.preDraft && !input.heldByMe && !input.ownedByOther && !input.notDraftable &&
    claimsOpenIn(input.mode, input.serverFitLive) && !!input.nextOpenAt
  );
}

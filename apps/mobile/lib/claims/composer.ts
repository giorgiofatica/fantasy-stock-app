/**
 * composer: what the claim composer offers and when it can be sent. Pure.
 *
 * WHICH LEAGUES CAN CLAIM NOW (G1). A claim names its sale ahead of time. In a league whose slots constrain the buy (price tiers, or any
 * slot with a price band or a category) only a sale that frees a slot this stock fits can pay, and NOTHING on the server answers that yet:
 * place_claim does not check it, the run fails a wrong one silently, and the app never works out a slot fit itself (money/tierContract.ts).
 * So those leagues are 'gated': no "+" or Claim opens the composer there, and the composer's own state says it is not available.
 *
 * TODO(G1): when the server answers "which held stocks' sales free a slot this stock fits", pass that set into `eligibleSales` and let a
 * gated league offer exactly those sales. THIS IS THE ONE FUNCTION THAT CHANGES. Never offer every holding and let the run reject.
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

export type ClaimFunding =
  /** budget_cap: "From your budget", ticked when chosen. Sent with no sell symbol. */
  | { kind: 'budget'; fits?: boolean }
  /** fixed_notional: the ONE freed slot the server will use (the oldest open proceeds, FIFO), "{symbol} slot". Sent with no sell symbol. */
  | { kind: 'freed'; symbol: string; fits?: boolean }
  /** Dropping a held stock. */
  | { kind: 'sale'; symbol: string; quantity: number; fits?: boolean };

export function fundingKey(f: ClaimFunding): string {
  return f.kind === 'sale' || f.kind === 'freed' ? `${f.kind}:${f.symbol}` : f.kind;
}

/**
 * What the server will say about each choice, once it says it (the sale_fit and budget_fit preview fields; the Orchestrator sends their
 * names when that worker hands off, and this shape is mapped from them in ONE place). Until then nothing supplies it: `null`.
 * `saleFits`: tier and category leagues, per held symbol, "would selling it make room for the stock".
 * `budgetFits`: budget leagues, per choice key (fundingKey), "does that choice cover the stock".
 */
export interface ClaimFit {
  /** Absent = not answered (unknown). null = the league has no slots, so any sale may pay. */
  saleFits?: Readonly<Record<string, boolean>> | null;
  budgetFits?: Readonly<Record<string, boolean>>;
}

export interface EligibleInput {
  mode: ClaimMode;
  stakeMode: string | null | undefined;
  /** The caller's holdings. */
  holdings: readonly { symbol: string; quantity: number }[];
  /** budget_cap: every slot is held, so cash has nowhere to go and only a drop can pay (October ruling 13a). */
  rosterFull: boolean;
  /** fixed_notional: the symbol of the ONE freed slot the server will use (preview sources[0], the oldest), or null when none is open or it could not be read. */
  freedSlot: string | null;
  /** The server's per-choice answers; null until the preview carries them. */
  fit?: ClaimFit | null;
}

export type EligibleResult =
  | { kind: 'unavailable' }
  /** Nothing can pay. `why` picks the words: 'budget' (the stock costs more than the budget left), 'room' (no drop makes room), 'empty' (nothing to show: no words). */
  | { kind: 'nothing'; why: 'budget' | 'room' | 'empty' }
  | { kind: 'ready'; options: ClaimFunding[] };

/**
 * What can pay for a claim: the drop choices, from your own holdings. A sale another pending claim already names STAYS on offer
 * (Giorgio, 2026-11-23: "if that first one goes through, obviously the second one can't... But if that first one doesn't go through...
 * it should go through"). The app never works a fit out itself: `fit` is the server's.
 *
 * TODO(G1) is closed here in shape only: a tier or category league ('gated') stays unavailable until `fit.saleFits` arrives, then offers
 * ONLY the sales it allows, and no claim opens the composer there before that (isClaimTime keeps the "+" at the buy's).
 */
export function eligibleSales(input: EligibleInput, targetSymbol: string): EligibleResult {
  const target = targetSymbol.toUpperCase();
  const held = input.holdings.filter((h) => h.quantity > 0 && h.symbol.toUpperCase() !== target).map((h) => ({ kind: 'sale' as const, symbol: h.symbol.toUpperCase(), quantity: h.quantity }));
  if (input.mode === 'gated') {
    const saleFits = input.fit?.saleFits;
    // Not answered (or not yet): nothing is offered on a guess. null: no slots, any drop may pay.
    if (saleFits === undefined) return { kind: 'unavailable' };
    const options = saleFits === null ? held : held.filter((h) => saleFits[h.symbol] === true);
    return options.length ? { kind: 'ready', options } : { kind: 'nothing', why: 'room' };
  }
  if (input.mode !== 'open') return { kind: 'unavailable' };
  const options: ClaimFunding[] = [];
  if (input.stakeMode === 'budget_cap' && !input.rosterFull) options.push({ kind: 'budget' });
  if (input.stakeMode === 'fixed_notional' && input.freedSlot) options.push({ kind: 'freed', symbol: input.freedSlot.toUpperCase() });
  options.push(...held);
  const budgetFits = input.fit?.budgetFits;
  const tagged = budgetFits ? options.map((o) => (fundingKey(o) in budgetFits ? { ...o, fits: budgetFits[fundingKey(o)] } : o)) : options;
  if (tagged.length === 0) return { kind: 'nothing', why: 'empty' };
  // Every choice known NOT to cover the stock: nothing can pay.
  if (budgetFits && tagged.every((o) => o.fits === false)) return { kind: 'nothing', why: 'budget' };
  return { kind: 'ready', options: tagged };
}

/** What `place_claim`'s p_sell_symbol is for a choice: a freed slot and the budget name no stock. */
export function sellSymbolOf(f: ClaimFunding): string | null {
  return f.kind === 'sale' ? f.symbol : null;
}

/**
 * The choice the composer opens on: the budget, else the freed slot (open proceeds are reinvested first); else the only drop. With
 * several drops and nothing else, NOTHING is preselected: which stock to drop is the manager's, never the app's. A choice the server
 * says does not cover the stock is not preselected.
 */
export function defaultFunding(options: readonly ClaimFunding[]): ClaimFunding | null {
  const first = options.find((o) => o.kind !== 'sale' && o.fits !== false);
  if (first) return first;
  return options.length === 1 && options[0].fits !== false ? options[0] : null;
}

export interface ComposerGate {
  /** The refusal panel above the button, drawn before the tap (the board's 6th claim). */
  panel: 'five_pending' | null;
  canSubmit: boolean;
}

/** The button is on when a choice is made, it is not known to fall short, a write is not in flight, and the 6th claim is not being asked for. */
export function composerGate(pendingCount: number, chosen: ClaimFunding | null, busy: boolean): ComposerGate {
  const full = pendingCount >= MAX_PENDING_CLAIMS;
  return { panel: full ? 'five_pending' : null, canSubmit: !full && chosen !== null && chosen.fits !== false && !busy };
}

/** The ADD / DROP section headers (board B). A until he picks: off. One line to flip. */
export const SHOW_ADD_DROP_TAGS = false;

/**
 * Turned on when the Orchestrator confirms the record-trade deploy (feat/preview-sale-fit) is LIVE. While off, the composer makes no fit
 * call and a tier or category league offers no claim (TODO(G1)): the "+" stays the buy's there. ONE line to flip.
 */
export const SERVER_FIT_LIVE = false;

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

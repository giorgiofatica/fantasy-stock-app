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
import { CLAIM_COPY, CLAIM_COPY_PENDING } from './copy';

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
  /** budget_cap: "From your budget". Sent with no sell symbol. */
  | { kind: 'budget' }
  /** fixed_notional: open sale proceeds or an empty slot, no stock named (G4's words). Sent with no sell symbol. */
  | { kind: 'proceeds' }
  /** Selling a held stock. */
  | { kind: 'sale'; symbol: string; quantity: number };

export interface EligibleInput {
  mode: ClaimMode;
  stakeMode: string | null | undefined;
  /** The caller's holdings. */
  holdings: readonly { symbol: string; quantity: number }[];
  /** budget_cap: every slot is held, so cash has nowhere to go and only a sale can pay (October ruling 13a). */
  rosterFull: boolean;
  /** fixed_notional: the server's preview names open sale proceeds or an empty slot. False when it names none OR could not be read. */
  openFunding: boolean;
}

export type EligibleResult =
  | { kind: 'unavailable' }
  | { kind: 'nothing' }
  | { kind: 'ready'; options: ClaimFunding[] };

/**
 * What can pay for a claim. A sale another pending claim already names STAYS on offer (Giorgio, 2026-11-23: "if that first one goes
 * through, obviously the second one can't... But if that first one doesn't go through... it should go through").
 */
export function eligibleSales(input: EligibleInput, targetSymbol: string): EligibleResult {
  if (input.mode !== 'open') return { kind: 'unavailable' };
  const options: ClaimFunding[] = [];
  if (input.stakeMode === 'budget_cap' && !input.rosterFull) options.push({ kind: 'budget' });
  if (input.stakeMode === 'fixed_notional' && input.openFunding) options.push({ kind: 'proceeds' });
  const target = targetSymbol.toUpperCase();
  for (const h of input.holdings) {
    if (h.quantity > 0 && h.symbol.toUpperCase() !== target) options.push({ kind: 'sale', symbol: h.symbol.toUpperCase(), quantity: h.quantity });
  }
  return options.length ? { kind: 'ready', options } : { kind: 'nothing' };
}

/**
 * The composer's Buy line (G3). Budget and price-tier leagues buy ONE share, so "1 AMGN" is exact. A per-slot (fixed-stake) league spends
 * a whole sale's proceeds at the open, at a price nobody knows yet: NO figure worked out from the last close is shown, neither shares nor
 * dollars (the accurate-prices rule). That line is the Design Lead's to draw (PENDING G3). Any other mode: the symbol alone.
 */
export function buyValue(stakeMode: string | null | undefined, symbol: string): { text: string; pending: boolean } {
  if (stakeMode === 'budget_cap' || stakeMode === 'price_tiers') return { text: CLAIM_COPY.buyOne(symbol), pending: false };
  return { text: CLAIM_COPY_PENDING.g3PerSlotBuy(symbol), pending: stakeMode === 'fixed_notional' };
}

export function fundingKey(f: ClaimFunding): string {
  return f.kind === 'sale' ? `sale:${f.symbol}` : f.kind;
}

/** What `place_claim`'s p_sell_symbol is for a choice. */
export function sellSymbolOf(f: ClaimFunding): string | null {
  return f.kind === 'sale' ? f.symbol : null;
}

/**
 * The choice the composer opens on: the budget or the open proceeds when offered; else the only sale. With several sales and no cash,
 * NOTHING is preselected: picking which stock to sell is the manager's, never the app's.
 */
export function defaultFunding(options: readonly ClaimFunding[]): ClaimFunding | null {
  const cash = options.find((o) => o.kind !== 'sale');
  if (cash) return cash;
  return options.length === 1 ? options[0] : null;
}

export interface ComposerGate {
  /** The refusal panel above the button, drawn before the tap (the board's 6th claim). */
  panel: 'five_pending' | null;
  canSubmit: boolean;
}

export function composerGate(pendingCount: number, chosen: ClaimFunding | null, busy: boolean): ComposerGate {
  const full = pendingCount >= MAX_PENDING_CLAIMS;
  return { panel: full ? 'five_pending' : null, canSubmit: !full && chosen !== null && !busy };
}

/**
 * The "+" on the Stocks tab's rows becomes a claim (the rust one) while claiming is possible at all: the market is closed, the draft is
 * done, the season is not over, the league can claim now ('open') and there is a next open to fill at. Otherwise the "+" stays the buy's.
 */
export function isClaimTime(input: { marketClosed: boolean; seasonOver: boolean; preDraft: boolean; mode: ClaimMode; nextOpenAt: string | null | undefined }): boolean {
  return input.marketClosed && !input.seasonOver && !input.preDraft && input.mode === 'open' && !!input.nextOpenAt;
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
}): boolean {
  return (
    input.marketClosed && !input.seasonOver && !input.preDraft && !input.heldByMe && !input.ownedByOther && !input.notDraftable &&
    input.mode === 'open' && !!input.nextOpenAt
  );
}

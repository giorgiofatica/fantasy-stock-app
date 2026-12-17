/**
 * swapPlan: the decisions around "sell one, buy another in one go" (plan 2026-12-17-sell-and-buy-in-one-go, "The app" steps 2, 4, 6, 8). Pure.
 *
 * WHICH holdings are offered is NOT decided here: lib/claims/composer.ts `eligibleSales` stays the one place, given live prices.
 */
import { budgetOver } from './swapStatement';

export type ListDecision = 'no' | 'list' | 'ask';

export interface ListInput {
  stakeMode: string | null | undefined;
  /** The league's slot mode (claimMode): 'gated' when a slot has a price band or a category. */
  mode: 'open' | 'gated' | 'unknown';
  /** Every slot is held (the ledger says so). */
  rosterFull: boolean;
  /** The LIVE price of the stock being added; null = none. */
  price: number | null;
  /** budget_cap: the cap minus cash spent; null elsewhere or unread. */
  budgetLeft: number | null;
  /** Equal stakes: the preview read named no sale proceeds (noProceedsKnown). */
  noProceeds: boolean;
  ownedByOther: boolean;
  held: boolean;
  notDraftable: boolean;
  /** The quote says this stock is waiting for a live price. */
  waiting: boolean;
}

/**
 * What the "+" does on a stock nobody in the league holds, market open: today's buy review ('no'), the list at once ('list'), or the one
 * preview first ('ask': price tiers and category slots need the server's would_fill at the live price before a list is known to be needed).
 * A stock that is owned, held, outside the league's list, unpriced or waiting is checked FIRST and keeps today's behaviour: a list for a stock
 * with no live price would only end in a refusal.
 */
export function listDecision(i: ListInput): ListDecision {
  if (i.ownedByOther || i.held || i.notDraftable || i.waiting) return 'no';
  if (i.price === null || !Number.isFinite(i.price)) return 'no';
  switch (i.stakeMode) {
    case 'fixed_notional':
      return i.noProceeds ? 'list' : 'no';
    case 'budget_cap':
      if (i.rosterFull || budgetOver(i.price, i.budgetLeft)) return 'list';
      return i.mode === 'gated' ? 'ask' : 'no';
    case 'price_tiers':
      return i.rosterFull ? 'list' : 'ask';
    default:
      return 'no';
  }
}

const cents = (v: number) => Math.round(v * 100) / 100;

/**
 * The cash left from the sale after the buy ("Leftover cash"): the sale less the buy, only when it is a cent or more. Never in Equal stakes (the
 * whole sale buys the new stock), and nothing when the buy costs more than the sale.
 */
export function leftoverCash(i: { stakeMode: string | null | undefined; saleAmount: number; buyAmount: number }): number | null {
  if (i.stakeMode === 'fixed_notional') return null;
  const left = cents(i.saleAmount - i.buyAmount);
  return left >= 0.01 ? left : null;
}

export type RefusalLanding = 'list_moved' | 'list_rebuild' | 'confirm';

/**
 * Where a refused swap lands (nothing was sold in any of them). over_budget goes back on the list with fresh prices and the stock just refused
 * left out; no_eligible_slot goes back rebuilt from a new preview; everything else is a line on the confirm step.
 * market_closed (and the clock reaching the close) is NOT here: it turns the sheet into the claim sheet (closeStep).
 */
export function refusalLanding(reason: string): RefusalLanding {
  if (reason === 'over_budget') return 'list_moved';
  if (reason === 'no_eligible_slot') return 'list_rebuild';
  return 'confirm';
}

/** The stock a confirm-step refusal line names: the one the server named for no_price, the stock being SOLD for not_owned, the buy otherwise. */
export function refusalSubject(reason: string, c: { buy: string; sell: string; serverSymbol?: string | null }): string {
  if (reason === 'no_price') return (c.serverSymbol || c.buy).toUpperCase();
  if (reason === 'not_owned') return c.sell.toUpperCase();
  return c.buy.toUpperCase();
}

export type CloseStep = 'stay' | 'wait' | 'to_claim' | 'closed_state';

/**
 * The market closes while the list or the confirm step is open. A swap in flight waits for its answer first. Otherwise the open sheet becomes
 * the claim sheet with the pick kept, where a claim can be made (offersClaim); where it cannot (no next open known, season over), today's closed
 * state stays. A trade that already went through stays done.
 */
export function closeStep(i: { gateOpen: boolean; inFlight: boolean; claimOffered: boolean; done: boolean }): CloseStep {
  if (i.gateOpen || i.done) return 'stay';
  if (i.inFlight) return 'wait';
  return i.claimOffered ? 'to_claim' : 'closed_state';
}

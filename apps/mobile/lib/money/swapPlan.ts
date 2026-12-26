/**
 * swapPlan: the decisions around "sell one, buy another in one go" (plan 2026-12-17-sell-and-buy-in-one-go, "The app" steps 2, 4, 6, 8). Pure.
 *
 * WHICH holdings are offered is NOT decided here: lib/claims/composer.ts `eligibleSales` stays the one place, given live prices.
 */
import type { DropChoice, EligibleResult } from '../claims/composer';
import { usablePrice, type QueuePrice } from '../game/queueRow';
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
  // The slots could not be read: what a sale would free cannot be judged, so today's buy sheet keeps its reason (nothing is guessed).
  if (i.mode === 'unknown') return 'no';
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

export interface FirstFrameInput {
  /** The sheet was opened from a "+" (the buy entry). */
  wantsBuy: boolean;
  claiming: boolean;
  /** The flow already has its state (`swap` is not null). */
  started: boolean;
  /** The sheet has already decided what "+" does (the start effect ran, or the list took over). */
  decided: boolean;
  ledgerReady: boolean;
  rosterFull: boolean;
  /** The league's slot mode has been read and is known. */
  slotsRead: boolean;
  data: 'loading' | 'error' | 'ready';
  list: ListDecision;
}

/**
 * The list drawn from the first frame, when the ledger already says every slot is held (only the amounts arrive):
 *   'show'  drawn now, the stock's facts still loading;
 *   'start' the facts are in and a list is still the answer: start the flow, so Pick and Review act on real state;
 *   'none'  not this path (today's path takes over, or the stock's own failure screen when the read failed).
 * A list drawn before the flow starts has no state to act on, so 'show' must always be followed by 'start' or 'none': never left waiting.
 */
export function firstFrameList(i: FirstFrameInput): 'show' | 'start' | 'none' {
  if (!i.wantsBuy || i.claiming || i.started || i.decided || !i.ledgerReady || !i.rosterFull || !i.slotsRead) return 'none';
  if (i.data === 'loading') return 'show';
  return i.data === 'ready' && i.list === 'list' ? 'start' : 'none';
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

/** The stock a confirm-step refusal line names: the one the server named for no_price and no_live_price, the stock being SOLD for not_owned, the buy otherwise. */
export function refusalSubject(reason: string, c: { buy: string; sell: string; serverSymbol?: string | null }): string {
  if (reason === 'no_price' || reason === 'no_live_price') return (c.serverSymbol || c.buy).toUpperCase();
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

/**
 * The list without the stock the server just refused (over_budget): left out even if the phone's own price says it covers. When none is left the
 * verdict is "nothing" with the league's own words (`why`: cover for a budget league, room for slots).
 */
export function excludeRefused(eligible: EligibleResult, excluded: ReadonlySet<string>, why: 'cover' | 'room'): EligibleResult {
  if (eligible.kind !== 'ready' || excluded.size === 0) return eligible;
  const options = eligible.options.filter((o) => !excluded.has(o.symbol.toUpperCase()));
  return options.length === 0 ? { kind: 'nothing', why } : { ...eligible, options };
}

/** A holding whose price read came back with none: it cannot be sold now ("Selling waits for a live price."). One still loading is not missing. */
export function noLivePrice(quote: QueuePrice | undefined): boolean {
  return !!quote && quote.status === 'ready' && !usablePrice(quote.price);
}

/** The stock the list opens on: only a LONE stock that can be sold (nothing is picked for you otherwise), never one with no live price. */
export function firstPickable(options: readonly DropChoice[], noPrice: ReadonlySet<string>): DropChoice | null {
  const live = options.filter((o) => !noPrice.has(o.symbol.toUpperCase()));
  return live.length === 1 && live[0].fits !== false ? live[0] : null;
}

/**
 * The deal the confirm step draws. A real swap invalidates the ledger, and the fresh ledger no longer has the sold stock, so the LIVE deal is gone
 * at the very moment Done (or a refusal's line) must be drawn. From the submit on, the deal as it was at the submit is shown; before it, the live one.
 */
export function dealToShow<T>(i: { frozen: T | null; live: T | null; stateKind: string }): T | null {
  if (i.stateKind !== 'ready' && i.frozen !== null) return i.frozen;
  return i.live;
}

/**
 * Does the confirm step outlive the stock load's own screens? A real swap reloads the sheet's data (the ledger without the sold stock, quotes), and
 * that reload can be slow or FAIL. From the submit on, the swap's outcome (Done, a refusal's line, "couldn't confirm") is the screen, drawn from the
 * deal as it was: a reload's loading skeleton or load-failure screen never replaces a swap that went through.
 */
export function keepsConfirm(i: { stage: 'list' | 'confirm' | null; stateKind: string; frozen: unknown; dataFailed: boolean }): boolean {
  // A Try again whose reload FAILED is the exception: only a ready reload ends `refreshing`, so keeping the step would spin for ever. The stock
  // load's failure screen takes over, and its own Try again brings the review back.
  if (i.stateKind === 'refreshing' && i.dataFailed) return false;
  return i.stage === 'confirm' && i.stateKind !== 'ready' && i.frozen !== null;
}

export type ConfirmView = 'show' | 'wait' | 'back';

/**
 * What the confirm step does when it has (or cannot make) its two-row estimate. No estimate never falls through to the stock's own page with the
 * swap still set: a price still being read waits, anything else goes back to the list, where a stock with no live price is dimmed.
 */
export function confirmView(i: { hasDeal: boolean; held: boolean; sellQuote: QueuePrice | undefined; buyPrice: number | null; dataReady: boolean }): ConfirmView {
  if (i.hasDeal) return 'show';
  if (!i.held) return 'back';
  if (!i.dataReady || !i.sellQuote || i.sellQuote.status === 'loading') return 'wait';
  if (!usablePrice(i.sellQuote.price) || i.buyPrice === null || !usablePrice(i.buyPrice)) return 'back';
  return 'wait';
}

/**
 * Is the market closed for the claim offer? The server says market_closed before the phone's clock does; its answer counts too, with the next open
 * it sent when the phone has none (offersClaim needs one).
 */
export function marketClosedFacts(i: { phoneClosed: boolean; phoneNextOpen: string | null; serverClosed: boolean; serverNextOpen: string | null }): { marketClosed: boolean; nextOpenAt: string | null } {
  return { marketClosed: i.phoneClosed || i.serverClosed, nextOpenAt: i.phoneNextOpen ?? i.serverNextOpen };
}

/** The words the confirm step draws above its button: every message the presentation returns, in its own tone (plain or warn), nothing once done. */
export function confirmMessage(p: { message: string | null; messageTone: 'text' | 'warn' }, done: boolean): { text: string; tone: 'text' | 'warn' } | null {
  if (done || !p.message) return null;
  return { text: p.message, tone: p.messageTone };
}

/**
 * swapStatement: the ONE statement at the top of the sell-to-buy list (plan 2026-12-17-sell-and-buy-in-one-go, "The app" step 3; board
 * #call-sell-to-buy, approved "yes to all", 2026-12-17). Pure, so every row is tested without React Native.
 *
 * It is ONE line of text in one style: never a title with a line under it, never a heading over the list (Giorgio, said many times). The
 * sentences are returned apart so the screen breaks between them first and leaves no word alone on the last line (keepDots.ts).
 *
 * The first that is true:
 *   the market closed while a stock was picked       "Market closed. Claim {symbol}."
 *   nothing can be sold, no sale covers it (cover)   "No single sale covers {symbol}."
 *   nothing can be sold, tiers or categories (room)  "{symbol} fits none of your slots."
 *   nothing to sell at all (budget)                  "{symbol} costs more than your remaining budget."  (the app's own line, COPY.costsMoreThanBudget;
 *                                                    BUILD 2 of the notes, settled by the Orchestrator: not "No single sale covers")
 *   sent back because the price moved                "Sell another to afford {symbol}."
 *   sent back because the slot no longer fits        "Sell one to make room for {symbol}."  (no_eligible_slot, even with every slot held)
 *   budget, the stock costs more than what is left   "Sell one to afford {symbol}."
 *   tiers or categories, no open slot it fits        "Sell one to make room for {symbol}."
 *   every slot held                                  "Slots full. Sell one to buy {symbol}." (after the close: "... to claim {symbol}.")
 *
 * The budget row comes from the price and the budget left, NOT from eligibleSales' `costs_more` note: that note is null when every slot is held.
 */
import { COPY } from './moneyCopy';

export interface StatementInput {
  symbol: string;
  /** The claim sheet (the market is closed): the last row says "claim", not "buy". */
  afterClose: boolean;
  /** The market closed while a stock was picked on the open sheet, so the trade now waits. */
  closedWhilePicked: boolean;
  /** eligibleSales' `nothing` verdict, or null when something can be sold. 'empty' has no words of its own and falls through. */
  nothing: 'cover' | 'budget' | 'room' | 'empty' | null;
  /** The server refused the pick as over_budget and the list came back without it. */
  movedBack: boolean;
  /** The server refused the pick as no_eligible_slot (the slot no longer fits) and the list came back rebuilt. */
  movedRoom: boolean;
  /** Budget league: the stock's price is over what is left (price > budgetLeft + a cent of slack, the sheet's own comparison). */
  budgetOver: boolean;
  /** Tiers or categories: a slot is open, but none the stock fits. */
  gatedNoFit: boolean;
}

/** The statement as its sentences, in order. */
export function swapStatement(i: StatementInput): string[] {
  const s = i.symbol.trim().toUpperCase();
  if (i.closedWhilePicked) return ['Market closed.', `Claim ${s}.`];
  if (i.nothing === 'cover') return [`No single sale covers ${s}.`];
  if (i.nothing === 'room') return [`${s} fits none of your slots.`];
  if (i.nothing === 'budget') return [COPY.costsMoreThanBudget(s)];
  if (i.movedBack) return [`Sell another to afford ${s}.`];
  if (i.movedRoom) return [`Sell one to make room for ${s}.`];
  if (i.budgetOver) return [`Sell one to afford ${s}.`];
  if (i.gatedNoFit) return [`Sell one to make room for ${s}.`];
  return ['Slots full.', `Sell one to ${i.afterClose ? 'claim' : 'buy'} ${s}.`];
}

/** The same, as one string (the words as the rules write them, and what VoiceOver reads). */
export function statementText(i: StatementInput): string {
  return swapStatement(i).join(' ');
}

/** The price compared with what is left, the sheet's own rule (stockSheetModel: price > budgetLeft + 1e-9). */
export function budgetOver(price: number | null, budgetLeft: number | null): boolean {
  return price !== null && budgetLeft !== null && Number.isFinite(price) && price > budgetLeft + 1e-9;
}

/**
 * Is the statement known yet? (BUILD 2: "Not known yet: keep the statement's row empty at its height. Never show one that then changes.")
 * It reads the server's answers (`waiting`) and, in a budget league, the stock's live price and what is left: with either unknown the budget row
 * would read false and "Slots full." would flip to "Sell one to afford ..." a moment later.
 */
export function statementKnown(i: { waiting: boolean; budgetLeague: boolean; price: number | null; budgetLeft: number | null }): boolean {
  if (i.waiting) return false;
  if (!i.budgetLeague) return true;
  return i.price !== null && Number.isFinite(i.price) && i.budgetLeft !== null && Number.isFinite(i.budgetLeft);
}

/**
 * The sheet has FINISHED reading and the stock has no usable price (the read failed, or the quote had none). That is not "not known yet": the
 * statement says it can't price the stock, rather than staying an empty row for ever. Budget leagues only (the others word their statement without it).
 */
export function priceUnreadable(i: { budgetLeague: boolean; pending: boolean; price: number | null }): boolean {
  return i.budgetLeague && !i.pending && !(i.price !== null && Number.isFinite(i.price) && i.price > 0);
}

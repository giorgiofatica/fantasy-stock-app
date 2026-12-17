/**
 * swapStatement: the ONE statement at the top of the sell-to-buy list (plan 2026-12-17-sell-and-buy-in-one-go, "The app" step 3; board
 * #call-sell-to-buy, approved "yes to all", 2026-12-17). Pure, so every row is tested without React Native.
 *
 * It is ONE line of text in one style: never a title with a line under it, never a heading over the list (Giorgio, said many times). The
 * sentences are returned apart so the screen breaks between them first and leaves no word alone on the last line (keepDots.ts).
 *
 * The first that is true:
 *   the market closed while a stock was picked       "Market closed. Claim {symbol}."
 *   nothing can be sold, budget (cover or budget)    "No single sale covers {symbol}."
 *   nothing can be sold, tiers or categories (room)  "{symbol} fits none of your slots."
 *   sent back because the price moved                "Sell another to afford {symbol}."
 *   budget, the stock costs more than what is left   "Sell one to afford {symbol}."
 *   tiers or categories, no open slot it fits        "Sell one to make room for {symbol}."
 *   every slot held                                  "Slots full. Sell one to buy {symbol}." (after the close: "... to claim {symbol}.")
 *
 * The budget row comes from the price and the budget left, NOT from eligibleSales' `costs_more` note: that note is null when every slot is held.
 */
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
  /** Budget league: the stock's price is over what is left (price > budgetLeft + a cent of slack, the sheet's own comparison). */
  budgetOver: boolean;
  /** Tiers or categories: a slot is open, but none the stock fits. */
  gatedNoFit: boolean;
}

/** The statement as its sentences, in order. */
export function swapStatement(i: StatementInput): string[] {
  const s = i.symbol.trim().toUpperCase();
  if (i.closedWhilePicked) return ['Market closed.', `Claim ${s}.`];
  if (i.nothing === 'cover' || i.nothing === 'budget') return [`No single sale covers ${s}.`];
  if (i.nothing === 'room') return [`${s} fits none of your slots.`];
  if (i.movedBack) return [`Sell another to afford ${s}.`];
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

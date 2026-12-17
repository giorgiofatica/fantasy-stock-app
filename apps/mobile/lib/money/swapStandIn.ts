/**
 * swapStandIn: the development stand-ins answer a trade with a single `trade`; a swap's reply also has a `sale` (the sold half), so the Done step
 * can be captured and its two-row reading path exercised (plan 2026-12-17-sell-and-buy-in-one-go, "The app" step 5). Pure.
 */
import type { RecordTradeOutcome } from './recordTradeOutcome';
/** The part of a trade request this reads (any TradeBody fits; recordTrade.ts imports the client, so its type is not imported here). */
type StandInBody = { action: 'swap'; sell_symbol: string } | { action: 'buy' | 'sell' };

export function withStandInSale(body: StandInBody, outcome: RecordTradeOutcome): RecordTradeOutcome {
  if (body.action !== 'swap' || outcome.kind !== 'ok' || outcome.sale !== undefined) return outcome;
  return { ...outcome, sale: { id: 'standin-sale-not-written', symbol: body.sell_symbol, action: 'sell' } };
}

/** The stock a development stand-in's reply sold: a swap that went through, or one refused as not_owned (the holding is gone either way). */
export function soldByStandIn(body: StandInBody, outcome: RecordTradeOutcome): string | null {
  if (body.action !== 'swap') return null;
  if (outcome.kind === 'ok' || (outcome.kind === 'refused' && outcome.reason === 'not_owned')) return body.sell_symbol.toUpperCase();
  return null;
}

/** A development ledger without the stocks a stand-in swap sold, so the fresh ledger after the swap reads as a real one does: no holding to sell. */
export function withoutSold<L extends { activity: readonly { user_id: string; symbol: string }[] }>(ledger: L, userId: string, sold: ReadonlySet<string>): L {
  if (sold.size === 0) return ledger;
  return { ...ledger, activity: ledger.activity.filter((a) => !(a.user_id === userId && sold.has(a.symbol.toUpperCase()))) };
}

/** What the development seam has "sold" since launch (module state, so it lasts until the app is relaunched). */
export const standInSold = new Set<string>();

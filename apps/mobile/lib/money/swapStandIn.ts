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

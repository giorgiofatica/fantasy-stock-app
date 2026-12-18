/**
 * swapStandIn: the development stand-ins answer a trade with a single `trade`; a swap's reply also has a `sale` (the sold half), so the Done step
 * can be captured and its two-row reading path exercised (plan 2026-12-17-sell-and-buy-in-one-go, "The app" step 5). Pure.
 */
import type { RecordTradeOutcome } from './recordTradeOutcome';
import type { LedgerActivityRow, LedgerMember } from './portfolioLedger';
/** The part of a trade request this reads (any TradeBody fits; recordTrade.ts imports the client, so its type is not imported here). */
type StandInBody = { action: 'swap'; sell_symbol: string; symbol?: string } | { action: 'buy' | 'sell'; symbol?: string };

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

/** The stock a development stand-in's reply refused as symbol_owned: another manager holds it now (the real server would have that row in the ledger). */
export function ownedByStandIn(body: StandInBody, outcome: RecordTradeOutcome): string | null {
  return outcome.kind === 'refused' && outcome.reason === 'symbol_owned' && body.symbol ? body.symbol.toUpperCase() : null;
}

/** A development ledger where another manager (with a name, as the members of a real ledger carry) holds the stocks a stand-in refused as symbol_owned, so the reload after the refusal brings the owner and who they are. */
export function withOwner<L extends { activity: readonly LedgerActivityRow[]; members: readonly LedgerMember[] }>(ledger: L, owner: { user_id: string; display_name: string }, owned: ReadonlySet<string>): L {
  const add = [...owned].filter((sym) => !ledger.activity.some((a) => a.user_id === owner.user_id && a.symbol.toUpperCase() === sym));
  if (add.length === 0) return ledger;
  const rows: LedgerActivityRow[] = add.map((symbol) => ({ kind: 'trade', user_id: owner.user_id, symbol, action: 'buy', quantity: 1, round: null, pick_number: null, occurred_at: '2026-12-01T14:30:00Z', total_value: null, price: null }));
  const named = ledger.members.some((m) => m.user_id === owner.user_id);
  return { ...ledger, activity: [...ledger.activity, ...rows], members: named ? ledger.members : [...ledger.members, { user_id: owner.user_id, display_name: owner.display_name, is_bot: false }] };
}

/** What the development seam has refused as symbol_owned since launch. */
export const standInOwned = new Set<string>();

/** What the development seam has "sold" since launch (module state, so it lasts until the app is relaunched). */
export const standInSold = new Set<string>();

/**
 * The development stand-in's answer to a trade (EXPO_PUBLIC_CAPTURE_REFUSAL): success when unset; "network" (a dropped connection: the trade may or
 * may not have been written), "unavailable" (a 503), "market_closed@<ISO time>" (the server's close, with the next open it sends), or any other
 * word as that refusal.
 */
export function standInOutcome(knob: string | null): RecordTradeOutcome {
  if (!knob) return { kind: 'ok', trade: { id: 'seam-trade-not-written' } };
  if (knob === 'network') return { kind: 'network' };
  if (knob === 'unavailable') return { kind: 'unavailable' };
  const [reason, at] = knob.split('@');
  return at ? { kind: 'refused', reason, nextOpenAt: at } : { kind: 'refused', reason };
}

/**
 * The server's fit answers for a tier or budget league in a development capture (EXPO_PUBLIC_SWAP_FIXTURE; nothing without it):
 *   room     an open slot the stock misses, and two of the held stocks make room (the list's "Sell one to make room for ...")
 *   noslot   no held stock makes room ("... fits none of your slots.")
 *   nocover  no sale covers the stock's price ("No single sale covers ...")
 * Merged into the stand-in's preview reply.
 */
export function swapFitAnswer(
  fixture: string | null,
  body: { sale_fit?: true; budget_fit?: true; symbol?: string; price?: number; sell_symbol?: string; sell_price?: number },
  held: readonly string[],
): { saleFit?: { symbol: string; fits: boolean }[]; budgetFit?: boolean; wouldFill?: null; openSlots?: { slot_id: string; slot_index: number; slot_count: number; price_min: number | null; price_max: number | null; category_id: string | null }[] } {
  const on = new Set((fixture ?? '').split(',').map((s) => s.trim().toLowerCase()));
  const out: ReturnType<typeof swapFitAnswer> = {};
  if (body.sale_fit && on.has('room')) out.saleFit = held.map((symbol, i) => ({ symbol, fits: i < 2 }));
  if (body.sale_fit && on.has('noslot')) out.saleFit = held.map((symbol) => ({ symbol, fits: false }));
  if (body.budget_fit && on.has('nocover')) out.budgetFit = false;
  // The server answers the open slot in the same reply as the sale fit (would_fill beside sale_fit): a stock no open slot takes.
  if (body.price != null && !body.budget_fit && (on.has('room') || on.has('noslot'))) {
    out.wouldFill = null;
    out.openSlots = on.has('room') ? [{ slot_id: 'seam-open', slot_index: 0, slot_count: 1, price_min: 100, price_max: 200, category_id: null }] : [];
  }
  return out;
}

/** How many open slots a development league has beyond what it holds: "room" leaves one (an open slot the stock misses), so the list says "make room", not "slots full". */
export function openSlotsFor(fixture: string | null): number {
  return (fixture ?? '').split(',').some((s) => s.trim().toLowerCase() === 'room') ? 1 : 0;
}

/** Capture only (EXPO_PUBLIC_SWAP_FIXTURE=reloadfail): the ledger reload AFTER a swap that went through fails, so Done must survive it. */
export function reloadFailsAfterSwap(fixture: string | null, soldCount: number): boolean {
  return soldCount > 0 && (fixture ?? '').split(',').some((s) => s.trim().toLowerCase() === 'reloadfail');
}

/**
 * The market the development seam's Stocks list reads (its "+" colour): the SAME one the stock sheet reads, never the real clock. Closed when the
 * `marketclosed` knob is on, when the Home fixture is after its close, or when the stand-in server has just refused a trade as market_closed
 * (the sheet says the market closed, so the list behind it must read closed too). Open otherwise.
 */
export function seamMarketClosed(i: { knob: boolean; homeFixture: string | null; closedByRefusal: boolean }): boolean {
  return i.knob || i.homeFixture === 'live_closed' || i.closedByRefusal;
}

/** Set once a stand-in trade is refused as market_closed; the list re-reads it through the subscription (useSyncExternalStore). */
let closedByRefusal = false;
const closedSubs = new Set<() => void>();
export const standInClosed = {
  get: () => closedByRefusal,
  set: (v: boolean) => {
    if (closedByRefusal === v) return;
    closedByRefusal = v;
    closedSubs.forEach((f) => f());
  },
  subscribe: (f: () => void) => {
    closedSubs.add(f);
    return () => {
      closedSubs.delete(f);
    };
  },
};

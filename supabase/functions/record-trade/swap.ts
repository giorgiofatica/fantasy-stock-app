// The swap: sell one holding and buy another stock on one confirm, while the market is open
// (docs/plans/2026-12-17-sell-and-buy-in-one-go.md; Giorgio, 2026-12-17). Both happen or neither does.
//
//   { action: 'swap', league_id, symbol, sell_symbol }   symbol = the stock to buy
//   -> { ok: true, trade, sale, slot? }                  trade = the buy, sale = the sale
//   or the refusal of whichever half was refused, in that half's own words.
//
// NO RULE OF ITS OWN. Each half is decided by decideTrade (commit.ts), the code every trade and claim
// uses, paired as the claims run pairs them (claims-run/plan.ts; swap.test.ts pins the parity): the
// sale first, then the buy on the ledger with that sale in it, naming that sale as its proceeds. Only
// equal stakes (fixed_notional) uses the name; in the other modes the sale's cash or slot is simply free.
//
// ATOMIC IN SQL. Both rows are written by one call, public.record_swap (20261227000000), which runs
// record_trade_atomic twice in one transaction and undoes the sale if the buy is refused. The retry on
// a moved ledger is commit.ts's commitWithRetry, unchanged: its plan is the buy's, and the sale's
// quantity from the same decision is kept beside it.
//
// Private to record-trade on purpose: commit.ts, gate.ts, preview-gate.ts and _shared/ are imported by
// other functions, so a change there would need those deployed too.
//
// Pure: no supabase-js, no Deno.env. index.ts wires the real reads, prices and rpc in.
import {
  commitWithRetry,
  decideTrade,
  type Expectation,
  type LedgerState,
  type Reply,
  type RpcError,
  type SlotRow,
  type Step,
  type TradePlan,
  unhandled,
} from './commit.ts';
import { atWritePrice, type FillPriceOk, guardedRun, PriceRefused } from './live-price.ts';
import type { PriceRead, PriceState } from '../_shared/price-state.ts';

/** Stands for the sale's row id until the database gives it one. */
export const SALE_REF = 'ref:sale';

const cents = (n: number) => Math.round(n * 100) / 100;

/** The two stocks a swap names, or null (a 400): both strings, neither empty, not the same stock. */
export function parseSwap(body: Record<string, unknown>): { symbol: string; sellSymbol: string } | null {
  const read = (v: unknown) => (typeof v === 'string' ? v.trim().toUpperCase() : '');
  const symbol = read(body.symbol);
  const sellSymbol = read(body.sell_symbol);
  return symbol && sellSymbol && symbol !== sellSymbol ? { symbol, sellSymbol } : null;
}

export interface SwapRequest {
  leagueId: string;
  userId: string;
  /** The stock to buy. */
  symbol: string;
  sellSymbol: string;
  /** Both already rounded to cents (index.ts PRICE ROUNDING note). */
  buyPrice: number;
  sellPrice: number;
  /** symbols.is_draftable of the stock to buy (false when the row is missing). */
  isDraftable: boolean;
}

export interface SwapPlan {
  saleQuantity: number;
  /** fundedByTradeId is SALE_REF in equal stakes, else null. */
  buy: TradePlan;
}

/** The sale half alone: the whole position, or not_owned. */
function decideSale(r: Pick<SwapRequest, 'userId' | 'sellSymbol'>, price: number, state: LedgerState): Step<TradePlan> {
  return decideTrade({ action: 'sell', userId: r.userId, symbol: r.sellSymbol, price, isDraftable: true }, state);
}

/** The sale, then the buy on the ledger as it would stand after it. */
export function decideSwap(r: SwapRequest, state: LedgerState, nowIso: string): Step<SwapPlan> {
  const sale = decideSale(r, r.sellPrice, state);
  if (!sale.ok) return sale;
  const quantity = sale.value.quantity;
  const after: LedgerState = {
    ...state,
    trades: [...state.trades, {
      id: SALE_REF, user_id: r.userId, symbol: r.sellSymbol, action: 'sell', quantity, price: r.sellPrice,
      total_value: cents(r.sellPrice * quantity), created_at: nowIso, funded_by_trade_id: null, slot_id: null,
    }],
  };
  const buy = decideTrade({
    action: 'buy', userId: r.userId, symbol: r.symbol, price: r.buyPrice,
    isDraftable: r.isDraftable, soldTradeId: SALE_REF,
  }, after);
  if (!buy.ok) return buy;
  return { ok: true, value: { saleQuantity: quantity, buy: buy.value } };
}

/** public.record_swap's arguments, by name. No "funded by" among them: the database names the sale it
 * just wrote, when the league's stake mode (p_rules, compared with the live row) is fixed_notional. */
export interface SwapRpcArgs {
  p_league_id: string;
  p_user_id: string;
  p_sell_symbol: string;
  p_sell_quantity: number;
  p_sell_price: number;
  p_sell_total_value: number;
  p_buy_symbol: string;
  p_buy_quantity: number;
  p_buy_price: number;
  p_buy_total_value: number;
  p_buy_slot_id: string | null;
  p_seen_trade_ids: string[];
  p_seen_draft_ids: string[];
  p_rules: Record<string, unknown> | null;
  p_slots: SlotRow[] | null;
}

function rpcArgs(r: SwapRequest, saleQuantity: number, buy: TradePlan, expect: Expectation): SwapRpcArgs {
  return {
    p_league_id: r.leagueId,
    p_user_id: r.userId,
    p_sell_symbol: r.sellSymbol,
    p_sell_quantity: saleQuantity,
    p_sell_price: r.sellPrice,
    p_sell_total_value: cents(r.sellPrice * saleQuantity),
    p_buy_symbol: r.symbol,
    p_buy_quantity: buy.quantity,
    p_buy_price: r.buyPrice,
    p_buy_total_value: cents(r.buyPrice * buy.quantity),
    p_buy_slot_id: buy.slotId,
    p_seen_trade_ids: expect.seenTradeIds,
    p_seen_draft_ids: expect.seenDraftIds,
    p_rules: expect.rules,
    p_slots: expect.slots,
  };
}

export interface SwapDeps {
  /** The ledger read up front, WITH the slots and the bought stock's eligibility. */
  firstState: LedgerState;
  /** The same read again, after the ledger moved. */
  readState(): Promise<Step<LedgerState>>;
  /** The price by its state (_shared/price-state.ts). Its error detail is logged here, never returned. A `waiting`
   * (or not tradable) side refuses with no_live_price; without a state the price is taken as before. */
  fetchPrice(symbol: string): Promise<{ price: number | null; error?: unknown; state?: PriceState; asOf?: string | null; tradable?: boolean; source?: string }>;
  /** Both stocks' states read again right before EACH write (live-price.ts atWritePrice): the swap fills at
   * THOSE prices, decided again at them; not tradable = refused, nothing written. Absent or null: no re-read
   * (`regular` in force), and the first prices are written as before. */
  reread?: ((symbol: string) => Promise<PriceRead>) | null;
  /** Set when the stock to buy has a claim waiting for a price (claims-hold.ts): answered in place of the write,
   * once everything else has passed. Called at that moment: its reason follows the price rule then. */
  claimedBuy?: (() => Reply) | null;
  /** is_draftable of the stock to buy; ok: false = the read failed. */
  readDraftable(): Promise<{ ok: true; isDraftable: boolean } | { ok: false }>;
  /** Market-hours re-check right before each write; a reply = closed. */
  marketRecheck(): Reply | null;
  /** public.record_swap. supabase-js resolves (never throws) on a Postgres error. */
  commit(args: SwapRpcArgs): PromiseLike<{ data: unknown; error: RpcError | null }>;
  nowIso(): string;
  log(msg: string, detail?: unknown): void;
}

/** Everything after the gates a buy passes (index.ts): ownership, both prices, the decision, the write. */
export async function runSwap(
  who: Pick<SwapRequest, 'leagueId' | 'userId' | 'symbol' | 'sellSymbol'>,
  deps: SwapDeps,
): Promise<Reply> {
  // Ownership before the vendor calls, as for a sale. (The price plays no part in it.)
  const held = decideSale(who, 0, deps.firstState);
  if (!held.ok) return held.reply;

  const [buyFill, sellFill] = await Promise.all([deps.fetchPrice(who.symbol), deps.fetchPrice(who.sellSymbol)]);
  const buyPrice = cents(buyFill.price ?? 0);
  const sellPrice = cents(sellFill.price ?? 0);
  for (const [symbol, price, fill] of [[who.symbol, buyPrice, buyFill], [who.sellSymbol, sellPrice, sellFill]] as const) {
    if (!(price > 0)) {
      deps.log(`no_price ${symbol}`, fill.error);
      return { status: 200, body: { ok: false, reason: 'no_price', symbol } };
    }
    // Price spec section 5: a waiting stock is neither bought nor sold; the refusal names it.
    if (fill.state === 'waiting' || fill.tradable === false) {
      return { status: 200, body: { ok: false, reason: 'no_live_price', symbol, last_trade_at: fill.asOf ?? null } };
    }
  }

  const draftable = await deps.readDraftable();
  if (!draftable.ok) return unhandled();

  const request: SwapRequest = { ...who, buyPrice, sellPrice, isDraftable: draftable.isDraftable };
  const fill = (price: number, f: typeof buyFill): FillPriceOk =>
    ({ price, source: f.source ?? '', state: f.state ?? 'live_trade', asOf: f.asOf ?? null });
  const at = (fills: FillPriceOk[]): SwapRequest => ({ ...request, buyPrice: fills[0].price, sellPrice: fills[1].price });
  let saleQuantity = 0; // the sale of the decision being committed; decide() always runs right before commit()
  let sale: unknown = null;
  // Both legs at the price read right before EACH write (live-price.ts atWritePrice), unless `regular` is in force.
  const priced = atWritePrice({
    symbols: [who.symbol, who.sellSymbol],
    first: [fill(buyPrice, buyFill), fill(sellPrice, sellFill)],
    reread: deps.reread ?? null,
    marketRecheck: () => deps.marketRecheck(),
    log: (msg, detail) => deps.log(`swap: ${msg}`, detail),
    decide: (fills, state) => {
      const d = decideSwap(at(fills), state, deps.nowIso());
      if (!d.ok) return d;
      saleQuantity = d.value.saleQuantity;
      return { ok: true, value: d.value.buy };
    },
  });
  const reply = await guardedRun(() => commitWithRetry({
    readState: () => deps.readState(),
    decide: priced.decide,
    marketRecheck: () => deps.marketRecheck(),
    commit: priced.commit(async (buy: TradePlan, expect: Expectation, fills) => {
      if (deps.claimedBuy) throw new PriceRefused(deps.claimedBuy());
      const res = await deps.commit(rpcArgs(at(fills), saleQuantity, buy, expect));
      const data = res.data as { ok?: unknown; sale?: unknown } | null;
      // Both rows or no success: an answer with one of them is not one record_swap can give.
      if (!res.error && data?.ok === true && !data.sale) return { data: null, error: null };
      sale = data?.sale ?? null;
      return res;
    }),
    log: (msg, detail) => deps.log(`swap: ${msg}`, detail),
  }, { firstState: deps.firstState }));

  if (reply.body.ok !== true) return reply;
  return { status: reply.status, body: { ...priced.finish(reply.body, (p) => p.slotId), sale } };
}

// Hermetic tests for record-trade's price by state (live-price.ts; price spec section 5): a waiting stock is
// refused with no_live_price and NOTHING is written; the state is read again right before each write; under
// `regular` (no re-read) the path is today's. The commit loop is the real commitWithRetry (commit.ts).
//   deno test supabase/functions/record-trade/live-price.test.ts
import { assert, assertEquals } from 'jsr:@std/assert';
import { commitWithRetry, type LedgerState, type Reply, type TradePlan } from './commit.ts';
import { fillAtState, tradePriceStep } from './live-price.ts';
import type { PriceAnswer, PriceRead } from '../_shared/price-state.ts';

const AT = '2026-12-14T17:58:00.000Z';
const live = (price: number, state: 'live_trade' | 'from_quotes' = 'from_quotes'): PriceRead => ({
  ok: true, value: { price, source: state === 'live_trade' ? 'trade.p' : 'overnight.quote.mid', state, asOf: AT, tradable: true, rule: state === 'live_trade' ? 'regular' : 'data' },
});
const waiting = (price = 70.5): PriceRead => ({
  ok: true, value: { price, source: 'iex.trade.p', state: 'waiting', asOf: AT, tradable: false, rule: 'data' },
});

Deno.test('tradePriceStep: live fills at the cents price; waiting is no_live_price with symbol + last_trade_at; no price is no_price', () => {
  assertEquals(tradePriceStep('AAPL', live(351.015)), { ok: true, value: { price: 351.02, source: 'overnight.quote.mid', state: 'from_quotes', asOf: AT } });
  assertEquals(tradePriceStep('WDFC', waiting()), { ok: false, reply: { status: 200, body: { ok: false, reason: 'no_live_price', symbol: 'WDFC', last_trade_at: AT } } });
  assertEquals(tradePriceStep('X', { ok: false, error: { step: 'trade', status: 500 } }), { ok: false, reply: { status: 200, body: { ok: false, reason: 'no_price', symbol: 'X' } } });
  assertEquals(tradePriceStep('X', live(0.004)), { ok: false, reply: { status: 200, body: { ok: false, reason: 'no_price', symbol: 'X' } } });
});

Deno.test('tradePriceStep: a waiting answer is refused even if it claims tradable; a non-tradable one is refused whatever its state', () => {
  const lying: PriceRead = { ok: true, value: { ...(waiting() as { ok: true; value: PriceAnswer }).value, tradable: true } };
  assertEquals((tradePriceStep('W', lying) as { ok: false; reply: Reply }).reply.body.reason, 'no_live_price');
  const held: PriceRead = { ok: true, value: { ...(live(5) as { ok: true; value: PriceAnswer }).value, tradable: false } };
  assertEquals((tradePriceStep('W', held) as { ok: false; reply: Reply }).reply.body.reason, 'no_live_price');
});

// A stand-in ledger: commitWithRetry only hands it to decide/expectationFor.
const STATE = { league: { stake_mode: 'budget_cap' }, picks: [], trades: [], slots: null, eligibleCategories: new Set() } as unknown as LedgerState;

/** The index.ts write, with the real commit loop and a counting rpc. */
function harness(reads: PriceRead[], opts: { recheck: boolean; ledgerChanges?: number }) {
  const spy = { reads: 0, rereads: 0, rpc: 0, writeCalled: false, order: [] as string[], logs: [] as string[] };
  let changes = opts.ledgerChanges ?? 0;
  const next = () => reads[Math.min(spy.reads + spy.rereads - 1, reads.length - 1)];
  const run = () => fillAtState('AAPL', {
    readPrice: () => { spy.reads++; spy.order.push('read'); return Promise.resolve(next()); },
    reread: opts.recheck ? () => { spy.rereads++; spy.order.push('reread'); return Promise.resolve(next()); } : null,
    onNoPrice: () => spy.logs.push('no_price'),
    log: (m) => spy.logs.push(m),
  }, async (fill, guard) => {
    spy.writeCalled = true;
    const r = await commitWithRetry({
      readState: () => Promise.resolve({ ok: true, value: STATE }),
      decide: () => ({ ok: true, value: { quantity: 1, fundedByTradeId: null, slotId: null } as TradePlan }),
      marketRecheck: () => { spy.order.push('market'); return null; },
      commit: guard((_plan: TradePlan): Promise<{ data: unknown; error: null }> => {
        spy.rpc++;
        spy.order.push('rpc');
        if (changes > 0) {
          changes--;
          return Promise.resolve({ data: { ok: false, reason: 'ledger_changed', changed: 'trades' }, error: null });
        }
        return Promise.resolve({ data: { ok: true, trade: { price: fill.price } }, error: null });
      }),
    }, { firstState: STATE });
    return r.body.ok === true ? { status: r.status, body: { ...r.body, price_source: fill.source } } : r;
  });
  return { spy, run };
}

Deno.test('record-trade: WAITING at the first read -> 200 no_live_price, the write is never reached, no rpc', async () => {
  const { spy, run } = harness([waiting()], { recheck: true });
  assertEquals(await run(), { status: 200, body: { ok: false, reason: 'no_live_price', symbol: 'AAPL', last_trade_at: AT } });
  assertEquals([spy.writeCalled, spy.rpc], [false, 0]);
});

Deno.test('record-trade: the state is read AGAIN right before the write: live then waiting -> no_live_price, nothing written', async () => {
  const { spy, run } = harness([live(351.02), waiting()], { recheck: true });
  assertEquals(await run(), { status: 200, body: { ok: false, reason: 'no_live_price', symbol: 'AAPL', last_trade_at: AT } });
  assertEquals(spy.rpc, 0);
  assertEquals(spy.order, ['read', 'market', 'reread']);
});

Deno.test('record-trade: the re-read failing outright is no_price, never a fill at the first price', async () => {
  const { spy, run } = harness([live(351.02), { ok: false, error: { step: 'trade', status: 500 } }], { recheck: true });
  assertEquals(await run(), { status: 200, body: { ok: false, reason: 'no_price', symbol: 'AAPL' } });
  assertEquals(spy.rpc, 0);
});

Deno.test('record-trade: live at both reads writes once, at the first read\'s cents price, recording the state\'s source', async () => {
  const { spy, run } = harness([live(351.015), live(351.2)], { recheck: true });
  assertEquals(await run(), { status: 200, body: { ok: true, trade: { price: 351.02 }, price_source: 'overnight.quote.mid' } });
  assertEquals(spy.order, ['read', 'market', 'reread', 'rpc']);
});

Deno.test('record-trade: a lost race re-reads the state before EACH write attempt', async () => {
  const { spy, run } = harness([live(10)], { recheck: true, ledgerChanges: 1 });
  assertEquals((await run()).body.ok, true);
  assertEquals([spy.rereads, spy.rpc], [2, 2]);
});

Deno.test('record-trade: under `regular` (no re-read) the path is today\'s: one read, then the write', async () => {
  const { spy, run } = harness([live(351.0, 'live_trade')], { recheck: false });
  assertEquals(await run(), { status: 200, body: { ok: true, trade: { price: 351 }, price_source: 'trade.p' } });
  assertEquals(spy.order, ['read', 'market', 'rpc']);
  assert(!spy.logs.includes('no_price'));
});

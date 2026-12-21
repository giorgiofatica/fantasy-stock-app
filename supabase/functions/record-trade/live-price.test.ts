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

// A stand-in ledger: commitWithRetry only hands it to decide/expectationFor. Two slots, split at $200.
const LO = { id: 's-lo', slot_index: 0, slot_count: 1, price_min: 0, price_max: 200, category_id: null };
const HI = { id: 's-hi', slot_index: 1, slot_count: 1, price_min: 200, price_max: null, category_id: null };
const STATE = { league: { stake_mode: 'budget_cap' }, picks: [], trades: [], slots: [LO, HI], eligibleCategories: new Set() } as unknown as LedgerState;
/** The stand-in validator: a $200+ price takes the $200+ slot; past $1,000 it does not fit. */
const SLOT_LO = { slot_id: 's-lo', slot_index: 0, slot_count: 1, price_min: 0, price_max: 200, category_id: null };
const SLOT_HI = { slot_id: 's-hi', slot_index: 1, slot_count: 1, price_min: 200, price_max: null, category_id: null };
const decideAt = (price: number): { ok: true; value: TradePlan } | { ok: false; reply: Reply } =>
  price > 1000
    ? { ok: false, reply: { status: 200, body: { ok: false, reason: 'over_budget' } } }
    : { ok: true, value: { quantity: 1, fundedByTradeId: null, slotId: price >= 200 ? 's-hi' : 's-lo' } as TradePlan };

/** The index.ts write, with the real commit loop and a counting rpc. */
function harness(reads: PriceRead[], opts: { recheck: boolean; ledgerChanges?: number }) {
  const spy = { reads: 0, rereads: 0, rpc: 0, writeCalled: false, order: [] as string[], logs: [] as string[], written: [] as Array<[number, string | null]> };
  let changes = opts.ledgerChanges ?? 0;
  const next = () => reads[Math.min(spy.reads + spy.rereads - 1, reads.length - 1)];
  const run = () => fillAtState('AAPL', {
    readPrice: () => { spy.reads++; spy.order.push('read'); return Promise.resolve(next()); },
    reread: opts.recheck ? () => { spy.rereads++; spy.order.push('reread'); return Promise.resolve(next()); } : null,
    onNoPrice: () => spy.logs.push('no_price'),
    log: (m) => spy.logs.push(m),
  }, async (_fill, atWrite) => {
    spy.writeCalled = true;
    const priced = atWrite((f, _state) => decideAt(f.price));
    const r = await commitWithRetry({
      readState: () => Promise.resolve({ ok: true, value: STATE }),
      decide: priced.decide,
      marketRecheck: () => { spy.order.push('market'); return null; },
      commit: priced.commit((plan: TradePlan, _expect: unknown, fills): Promise<{ data: unknown; error: null }> => {
        spy.rpc++;
        spy.order.push('rpc');
        spy.written.push([fills[0].price, plan.slotId]);
        if (changes > 0) {
          changes--;
          return Promise.resolve({ data: { ok: false, reason: 'ledger_changed', changed: 'trades' }, error: null });
        }
        return Promise.resolve({ data: { ok: true, trade: { price: fills[0].price } }, error: null });
      }),
    }, { firstState: STATE });
    return r.body.ok === true ? { status: r.status, body: { ...priced.finish(r.body, (p) => p.slotId), price_source: priced.fills()[0].source } } : r;
  });
  return { spy, run };
}
const reread = (price: number): PriceRead => ({
  ok: true, value: { price, source: 'iex.quote.mid', state: 'from_quotes', asOf: AT, tradable: true, rule: 'data' },
});

Deno.test('record-trade: WAITING at the first read -> 200 no_live_price, the write is never reached, no rpc', async () => {
  const { spy, run } = harness([waiting()], { recheck: true });
  assertEquals(await run(), { status: 200, body: { ok: false, reason: 'no_live_price', symbol: 'AAPL', last_trade_at: AT } });
  assertEquals([spy.writeCalled, spy.rpc], [false, 0]);
});

Deno.test('record-trade: the state is read AGAIN right before the write: live then waiting -> no_live_price, nothing written', async () => {
  const { spy, run } = harness([live(151.02), waiting()], { recheck: true });
  assertEquals(await run(), { status: 200, body: { ok: false, reason: 'no_live_price', symbol: 'AAPL', last_trade_at: AT } });
  assertEquals(spy.rpc, 0);
  assertEquals(spy.order, ['read', 'market', 'reread']);
});

Deno.test('record-trade: the re-read failing outright is no_price, never a fill at the first price', async () => {
  const { spy, run } = harness([live(151.02), { ok: false, error: { step: 'trade', status: 500 } }], { recheck: true });
  assertEquals(await run(), { status: 200, body: { ok: false, reason: 'no_price', symbol: 'AAPL' } });
  assertEquals(spy.rpc, 0);
});

Deno.test('record-trade: live at both reads writes once, at the RE-READ\'s cents price and source (security F1), never the first', async () => {
  const { spy, run } = harness([live(151.015), reread(151.234)], { recheck: true });
  assertEquals(await run(), { status: 200, body: { ok: true, trade: { price: 151.23 }, slot: SLOT_LO, price_source: 'iex.quote.mid' } });
  assertEquals(spy.written, [[151.23, 's-lo']]);
  assertEquals(spy.order, ['read', 'market', 'reread', 'rpc']);
});

Deno.test('record-trade: the plan is decided AGAIN at the re-read price: its slot is the re-read\'s, and the reply names it', async () => {
  const { spy, run } = harness([live(190), reread(210)], { recheck: true });
  const r = await run();
  assertEquals(spy.written, [[210, 's-hi']]);
  assertEquals(r.body.slot, SLOT_HI);
  // ... and a re-read price the validator refuses is that refusal, with nothing written.
  const over = harness([live(190), reread(1200)], { recheck: true });
  assertEquals(await over.run(), { status: 200, body: { ok: false, reason: 'over_budget' } });
  assertEquals(over.spy.rpc, 0);
});

Deno.test('record-trade: a lost race re-reads before EACH write attempt, and the retry fills at the NEWER price', async () => {
  const { spy, run } = harness([live(10), reread(10.5), reread(11.25)], { recheck: true, ledgerChanges: 1 });
  const r = await run();
  assertEquals(r.body, { ok: true, trade: { price: 11.25 }, slot: SLOT_LO, price_source: 'iex.quote.mid' });
  assertEquals([spy.rereads, spy.rpc], [2, 2]);
  assertEquals(spy.written.map((w) => w[0]), [10.5, 11.25]);
});

Deno.test('record-trade: under `regular` (no re-read) the path is today\'s: one read, then the write at that price, reply unchanged', async () => {
  const { spy, run } = harness([live(351.0, 'live_trade')], { recheck: false });
  assertEquals(await run(), { status: 200, body: { ok: true, trade: { price: 351 }, slot: SLOT_HI, price_source: 'trade.p' } });
  assertEquals(spy.order, ['read', 'market', 'rpc']);
  assertEquals(spy.written, [[351, 's-hi']]);
  assert(!spy.logs.includes('no_price'));
});

Deno.test('record-trade: the market CLOSES during the re-read -> that closed reply, the write is never sent (Copilot, #759)', async () => {
  let rpc = 0;
  let marketCalls = 0;
  const closedReply: Reply = { status: 403, body: { ok: false, reason: 'market_closed' } };
  const r = await fillAtState('AAPL', {
    readPrice: () => Promise.resolve(live(150)),
    reread: () => Promise.resolve(reread(151)),
    // Open for commitWithRetry's own check (before the re-read), closed for the one after it.
    marketRecheck: () => (++marketCalls === 1 ? null : closedReply),
    onNoPrice: () => {},
    log: () => {},
  }, async (_fill, atWrite) => {
    const priced = atWrite((f, _state) => decideAt(f.price));
    return await commitWithRetry({
      readState: () => Promise.resolve({ ok: true, value: STATE }),
      decide: priced.decide,
      marketRecheck: () => (++marketCalls === 1 ? null : closedReply),
      commit: priced.commit((): Promise<{ data: unknown; error: null }> => {
        rpc++;
        return Promise.resolve({ data: { ok: true }, error: null });
      }),
    }, { firstState: STATE });
  });
  assertEquals(r, closedReply);
  assertEquals(rpc, 0);
});

Deno.test('record-trade: under `regular` (no re-read) the after-re-read market check is never consulted', async () => {
  let afterChecks = 0;
  let rpc = 0;
  const r = await fillAtState('AAPL', {
    readPrice: () => Promise.resolve(live(150, 'live_trade')),
    reread: null,
    marketRecheck: () => { afterChecks++; return { status: 403, body: { ok: false, reason: 'market_closed' } }; },
    onNoPrice: () => {},
    log: () => {},
  }, async (_fill, atWrite) => {
    const priced = atWrite((f, _state) => decideAt(f.price));
    return await commitWithRetry({
      readState: () => Promise.resolve({ ok: true, value: STATE }),
      decide: priced.decide,
      marketRecheck: () => null,
      commit: priced.commit((): Promise<{ data: unknown; error: null }> => {
        rpc++;
        return Promise.resolve({ data: { ok: true, trade: {} }, error: null });
      }),
    }, { firstState: STATE });
  });
  assertEquals(afterChecks, 0);
  assertEquals(rpc, 1);
  assertEquals(r.body.ok, true);
});

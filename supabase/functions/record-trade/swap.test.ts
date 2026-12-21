// Hermetic tests for the swap (swap.ts): sell one holding and buy another stock on one confirm.
//   * parseSwap: what the request must name;
//   * decideSwap: the sale, then the buy on the ledger as it would stand after it, in each kind of
//     league, with each half's own refusal; PARITY with the claims run (claims-run/plan.ts planLeague):
//     the same pair, ledger and prices give the same quantities, slot, funding or refusal;
//   * runSwap: ownership before any price, both prices at once, no_price naming its stock, every read
//     error failing closed, the market re-check before each write, the retry on a moved ledger, and
//     what the database call is given. The database side: supabase/tests/record_swap.pglite.test.ts.
//   deno test supabase/functions/record-trade/swap.test.ts
import { assert, assertEquals } from 'jsr:@std/assert';
import type { DraftRow, LeagueRow, LedgerState, SlotRow } from './commit.ts';
import type { TradeRow } from '../_shared/draft-validation.ts';
import { planLeague } from '../claims-run/plan.ts';
import { decideSwap, parseSwap, runSwap, SALE_REF, type SwapDeps, type SwapRequest } from './swap.ts';
import type { PriceRead } from '../_shared/price-state.ts';

const A = 'aaaaaaaa-0000-4000-8000-000000000001';
const B = 'bbbbbbbb-0000-4000-8000-000000000002';
const L = '11111111-0000-4000-8000-000000000001';
const NOW = '2026-12-14T15:30:30.000Z';
const TECH = 'cccccccc-0000-4000-8000-00000000000c';

const league = (over: Partial<LeagueRow> = {}): LeagueRow => ({
  draft_status: 'completed', season_status: 'active', stake_mode: 'budget_cap',
  budget_amount: 300, notional_per_slot: null, num_rounds: 2, allow_undraftable: false, ...over,
});
const pick = (id: string, user: string, symbol: string, price: number, qty = 1, slotId: string | null = null): DraftRow => ({
  id, user_id: user, symbol, entry_price: price, quantity: qty, pick_number: Number(id.slice(1)), slot_id: slotId,
});
const trade = (id: string, user: string, symbol: string, action: 'buy' | 'sell', qty: number, price: number, over: Partial<TradeRow> = {}): TradeRow => ({
  id, user_id: user, symbol, action, quantity: qty, price, total_value: Math.round(qty * price * 100) / 100,
  created_at: '2026-12-10T15:00:00Z', funded_by_trade_id: null, slot_id: null, ...over,
});
const LO: SlotRow = { id: 's-lo', slot_index: 0, slot_count: 1, price_min: 0, price_max: 200, category_id: null };
const HI: SlotRow = { id: 's-hi', slot_index: 1, slot_count: 1, price_min: 200, price_max: null, category_id: null };
const CAT: SlotRow = { id: 's-cat', slot_index: 0, slot_count: 1, price_min: null, price_max: null, category_id: TECH };

/** Budget league: A holds AAA and BBB (full), $200 of $300 spent. B holds ZZZ. */
const budget = (over: Partial<LedgerState> = {}): LedgerState => ({
  league: league(),
  picks: [pick('d1', A, 'AAA', 100), pick('d2', A, 'BBB', 100), pick('d3', B, 'ZZZ', 50)],
  trades: [], slots: [], eligibleCategories: new Set(), ...over,
});
/** Equal stakes: A holds AAA x10 and BBB x10 (full). */
const equal = (over: Partial<LedgerState> = {}): LedgerState => ({
  league: league({ stake_mode: 'fixed_notional', budget_amount: null, notional_per_slot: 1000 }),
  picks: [pick('d1', A, 'AAA', 100, 10), pick('d2', A, 'BBB', 100, 10), pick('d3', B, 'ZZZ', 50, 20)],
  trades: [], slots: [], eligibleCategories: new Set(), ...over,
});
/** Price tiers: A holds AAA in the $0-$200 slot and BBB in the $200+ slot (full). */
const tiers = (over: Partial<LedgerState> = {}): LedgerState => ({
  league: league({ stake_mode: 'price_tiers', budget_amount: null }),
  picks: [pick('d1', A, 'AAA', 100, 1, 's-lo'), pick('d2', A, 'BBB', 300, 1, 's-hi'), pick('d3', B, 'ZZZ', 50, 1, 's-lo')],
  trades: [], slots: [LO, HI], eligibleCategories: new Set(), ...over,
});
const req = (over: Partial<SwapRequest> = {}): SwapRequest => ({
  leagueId: L, userId: A, symbol: 'NEW', sellSymbol: 'AAA', buyPrice: 80, sellPrice: 120, isDraftable: true, ...over,
});

// ---- parseSwap -------------------------------------------------------------------------------
Deno.test('parseSwap: two different stocks, trimmed and upper-cased', () => {
  assertEquals(parseSwap({ symbol: ' new ', sell_symbol: 'aaa' }), { symbol: 'NEW', sellSymbol: 'AAA' });
});
Deno.test('parseSwap: a missing, empty, non-string or repeated stock is refused', () => {
  for (const b of [
    {}, { symbol: 'NEW' }, { sell_symbol: 'AAA' }, { symbol: '', sell_symbol: 'AAA' }, { symbol: 'NEW', sell_symbol: '  ' },
    { symbol: 'NEW', sell_symbol: 'NEW' }, { symbol: 'NEW', sell_symbol: ' new' }, { symbol: ['NEW'], sell_symbol: 'AAA' },
    { symbol: 'NEW', sell_symbol: { a: 1 } }, { symbol: 'NEW', sell_symbol: null }, { symbol: 1, sell_symbol: 2 },
  ]) assertEquals(parseSwap(b as Record<string, unknown>), null, JSON.stringify(b));
});

// ---- decideSwap ------------------------------------------------------------------------------
Deno.test('decideSwap, budget: the sale is the whole position; its cash pays; the buy names no sale', () => {
  // $100 left + $120 from the sale: $210 fits only because of the sale.
  const d = decideSwap(req({ buyPrice: 210 }), budget(), NOW);
  assertEquals(d, { ok: true, value: { saleQuantity: 1, buy: { quantity: 1, fundedByTradeId: null, slotId: null } } });
});
Deno.test('decideSwap, budget: the sale no longer covers the stock: over_budget', () => {
  const d = decideSwap(req({ buyPrice: 220.01 }), budget(), NOW);
  assertEquals(d, { ok: false, reply: { status: 200, body: { ok: false, reason: 'over_budget' } } });
});
Deno.test('decideSwap, equal stakes: the whole of THIS sale pays, never an older open one', () => {
  // BBB was sold earlier for $500 and not reinvested: the oldest open sale. It must not be the payer.
  const s = equal({ trades: [trade('t-old', A, 'BBB', 'sell', 10, 50)] });
  const d = decideSwap(req({ sellPrice: 120, buyPrice: 80 }), s, NOW);
  assertEquals(d, { ok: true, value: { saleQuantity: 10, buy: { quantity: 15, fundedByTradeId: SALE_REF, slotId: null } } });
});
Deno.test('decideSwap, price tiers: the sale frees its slot and the buy takes it', () => {
  const d = decideSwap(req({ buyPrice: 150 }), tiers(), NOW);
  assertEquals(d, { ok: true, value: { saleQuantity: 1, buy: { quantity: 1, fundedByTradeId: null, slotId: 's-lo' } } });
});
Deno.test('decideSwap, price tiers: the stock left the freed slot\'s range: no_eligible_slot, with the price and the freed slot', () => {
  const d = decideSwap(req({ buyPrice: 250 }), tiers(), NOW);
  assert(!d.ok);
  assertEquals(d.reply, { status: 200, body: {
    ok: false, reason: 'no_eligible_slot', price: 250,
    open_slots: [{ slot_id: 's-lo', slot_index: 0, slot_count: 1, price_min: 0, price_max: 200, category_id: null }],
  } });
});
Deno.test('decideSwap: each half\'s own refusal (not_owned, symbol_owned, not_draftable)', () => {
  const reason = (r: SwapRequest, s = budget()) => {
    const d = decideSwap(r, s, NOW);
    return d.ok ? 'ok' : d.reply.body.reason;
  };
  assertEquals(reason(req({ sellSymbol: 'ZZZ' })), 'not_owned', 'another manager holds it');
  assertEquals(reason(req({ sellSymbol: 'NONE' })), 'not_owned');
  assertEquals(reason(req({ symbol: 'ZZZ' })), 'symbol_owned');
  assertEquals(reason(req({ symbol: 'BBB' })), 'symbol_owned', 'the caller\'s own other holding');
  assertEquals(reason(req({ isDraftable: false })), 'not_draftable');
  assertEquals(reason(req({ isDraftable: false }), budget({ league: league({ allow_undraftable: true }) })), 'ok');
});
Deno.test('decideSwap does not change the ledger it was given', () => {
  const s = budget();
  const before = JSON.stringify(s);
  decideSwap(req(), s, NOW);
  assertEquals(JSON.stringify(s), before);
});

// ---- parity with the claims run --------------------------------------------------------------
Deno.test('PARITY: a swap and a claim with the same pair, ledger and prices decide the same quantities, slot, funding and refusal', () => {
  const overHeld = tiers({ picks: [pick('d1', A, 'AAA', 100, 1, 's-lo'), pick('d2', A, 'BBB', 300, 1, 's-hi')], trades: [] });
  const category: LedgerState = {
    league: league({ stake_mode: 'price_tiers', budget_amount: null }),
    picks: [pick('d1', A, 'AAA', 100, 1, 's-cat'), pick('d2', A, 'BBB', 300, 1, 's-flex')],
    trades: [], slots: [CAT, { ...HI, id: 's-flex', price_min: null }], eligibleCategories: new Set([TECH]),
  };
  const legacy: LedgerState = { // a trade-bought holding with no recorded slot: derived from its entry price
    ...tiers(), picks: [pick('d2', A, 'BBB', 300, 1, 's-hi')], trades: [trade('t1', A, 'AAA', 'buy', 1, 90)],
  };
  const states: Array<[string, LedgerState]> = [
    ['budget', budget()], ['equal', equal()], ['tiers', tiers()], ['tiers, no rivals', overHeld], ['category', category],
    ['category, wrong industry', { ...category, eligibleCategories: new Set() }], ['legacy slot', legacy],
    ['equal, an older open sale', equal({ trades: [trade('t-old', A, 'BBB', 'sell', 10, 50)] })],
    ['equal, with slots', { ...equal(), slots: [LO, HI], picks: [pick('d1', A, 'AAA', 100, 10, 's-lo'), pick('d2', A, 'BBB', 300, 3.333333, 's-hi')] }],
  ];
  let filled = 0;
  let refused = 0;
  for (const [name, s] of states) {
    for (const [sellSymbol, symbol] of [['AAA', 'NEW'], ['BBB', 'NEW'], ['AAA', 'ZZZ'], ['ZZZ', 'NEW'], ['NONE', 'NEW']]) {
      for (const [buyPrice, sellPrice] of [[80, 120], [150.37, 99.99], [210, 120], [220.01, 120], [333.33, 310.1], [0.37, 1234.56]]) {
        for (const isDraftable of [true, false]) {
          const at = `${name}: ${sellSymbol}@${sellPrice} -> ${symbol}@${buyPrice} draftable=${isDraftable}`;
          const mine = decideSwap(req({ symbol, sellSymbol, buyPrice, sellPrice, isDraftable }), s, NOW);
          const r = planLeague({
            runDate: '2026-12-14', sessionOpenMs: Date.parse('2026-12-14T14:30:00Z'), nowMs: Date.parse(NOW),
            league: s.league, seasonEnd: null, picks: s.picks, trades: s.trades, slots: s.slots ?? [],
            claims: [{
              id: '00000000-0000-4000-8000-000000000099', user_id: A, symbol, sell_symbol: sellSymbol,
              funded_by: 'sale', run_date: '2026-12-14', placed_at: '2026-12-12T22:00:00Z', claim_order: 1,
            }],
            order: [{ user_id: A, position: 1 }, { user_id: B, position: 2 }],
            prices: new Map([[symbol, buyPrice], [sellSymbol, sellPrice]]),
            draftable: new Set(isDraftable ? [symbol] : []),
            eligibility: new Map([[symbol, s.eligibleCategories]]),
          });
          assert(r.kind === 'plan', at);
          const outcome = r.plan.outcomes[0];
          if (mine.ok) {
            filled++;
            assertEquals(outcome.status, 'won', at);
            const [sale, buy] = r.plan.steps;
            assertEquals([sale.action, sale.quantity, sale.price, sale.funded_by], ['sell', mine.value.saleQuantity, sellPrice, null], at);
            assertEquals([buy.action, buy.quantity, buy.price, buy.slot_id], ['buy', mine.value.buy.quantity, buyPrice, mine.value.buy.slotId], at);
            assertEquals(buy.funded_by === sale.ref, mine.value.buy.fundedByTradeId === SALE_REF, at);
            assertEquals(buy.funded_by === null, mine.value.buy.fundedByTradeId === null, at);
          } else {
            refused++;
            assertEquals([outcome.status, outcome.reason], ['failed', mine.reply.body.reason as string], at);
          }
        }
      }
    }
  }
  assert(filled > 40 && refused > 40, `both answers are exercised: ${filled} filled, ${refused} refused`);
});

// ---- runSwap ---------------------------------------------------------------------------------
interface Spy { prices: string[]; commits: Record<string, unknown>[]; reads: number; logs: string[]; order: string[] }
function harness(over: Partial<SwapDeps> = {}, quotes: Record<string, number | null> = { NEW: 80, AAA: 120 }) {
  const spy: Spy = { prices: [], commits: [], reads: 0, logs: [], order: [] };
  const deps: SwapDeps = {
    firstState: budget(),
    readState: () => { spy.reads++; spy.order.push('read'); return Promise.resolve({ ok: true, value: budget() }); },
    fetchPrice: (s) => { spy.prices.push(s); return Promise.resolve({ price: quotes[s] ?? null, source: 'trade.p', error: { step: 'close', status: 403 } }); },
    readDraftable: () => Promise.resolve({ ok: true, isDraftable: true }),
    marketRecheck: () => { spy.order.push('market'); return null; },
    commit: (args) => {
      spy.order.push('commit');
      spy.commits.push(args as unknown as Record<string, unknown>);
      return Promise.resolve({ data: { ok: true, trade: { id: 'buy' }, sale: { id: 'sale' } }, error: null });
    },
    nowIso: () => NOW,
    log: (m) => { spy.logs.push(m); },
    ...over,
  };
  return { spy, run: () => runSwap({ leagueId: L, userId: A, symbol: 'NEW', sellSymbol: 'AAA' }, deps) };
}

Deno.test('runSwap: answers both rows (trade = the buy) and sends one database call with both halves', async () => {
  const { spy, run } = harness({ firstState: budget({ trades: [trade('t0', B, 'YYY', 'buy', 1, 5)] }) });
  assertEquals(await run(), { status: 200, body: { ok: true, trade: { id: 'buy' }, sale: { id: 'sale' } } });
  assertEquals(spy.commits, [{
    p_league_id: L, p_user_id: A,
    p_sell_symbol: 'AAA', p_sell_quantity: 1, p_sell_price: 120, p_sell_total_value: 120,
    p_buy_symbol: 'NEW', p_buy_quantity: 1, p_buy_price: 80, p_buy_total_value: 80, p_buy_slot_id: null,
    p_seen_trade_ids: ['t0'], p_seen_draft_ids: ['d1', 'd2', 'd3'],
    p_rules: { stake_mode: 'budget_cap', budget_amount: 300, notional_per_slot: null, num_rounds: 2, allow_undraftable: false },
    p_slots: [],
  }]);
});
Deno.test('runSwap: a slotted league also answers the slot the buy took', async () => {
  const { run } = harness({ firstState: tiers() });
  const r = await run();
  assertEquals((r.body.slot as Record<string, unknown>).slot_id, 's-lo');
  assertEquals(r.body.sale, { id: 'sale' });
});
Deno.test('runSwap: both prices are rounded to cents before anything is sized', async () => {
  const { spy, run } = harness({ firstState: equal() }, { NEW: 80.006, AAA: 119.994 });
  await run();
  const c = spy.commits[0];
  assertEquals([c.p_sell_price, c.p_sell_quantity, c.p_sell_total_value], [119.99, 10, 1199.9]);
  assertEquals([c.p_buy_price, c.p_buy_quantity, c.p_buy_total_value], [80.01, 14.996875, 1199.9]);
});
Deno.test('runSwap: a stock the caller does not hold is refused before any price is fetched', async () => {
  const { spy, run } = harness({ firstState: budget({ picks: [pick('d3', B, 'AAA', 50)] }) });
  assertEquals(await run(), { status: 200, body: { ok: false, reason: 'not_owned' } });
  assertEquals([spy.prices, spy.commits], [[], []]);
});
Deno.test('runSwap: a missing price on either side is no_price, naming its stock, with no vendor detail; nothing is written', async () => {
  for (const [quotes, symbol] of [[{ NEW: null, AAA: 120 }, 'NEW'], [{ NEW: 80, AAA: null }, 'AAA'], [{ NEW: 0.004, AAA: 120 }, 'NEW']] as const) {
    const { spy, run } = harness({}, quotes);
    assertEquals(await run(), { status: 200, body: { ok: false, reason: 'no_price', symbol } });
    assertEquals(spy.prices.sort(), ['AAA', 'NEW'], 'both are asked for at once');
    assertEquals(spy.commits, []);
    assert(spy.logs.some((l) => l.includes('no_price')), 'the vendor detail goes to the log');
  }
});
Deno.test('runSwap: a failed draftable read fails closed (500), never a guess', async () => {
  const { spy, run } = harness({ readDraftable: () => Promise.resolve({ ok: false }) });
  assertEquals(await run(), { status: 500, body: { ok: false, reason: 'unhandled' } });
  assertEquals(spy.commits, []);
});
Deno.test('runSwap: a stock the league does not allow is refused as a buy of it is', async () => {
  const { spy, run } = harness({ readDraftable: () => Promise.resolve({ ok: true, isDraftable: false }) });
  assertEquals(await run(), { status: 200, body: { ok: false, reason: 'not_draftable' } });
  assertEquals(spy.commits, []);
});
Deno.test('runSwap: the market closed before the write: nothing is sent', async () => {
  const closed = { status: 200, body: { ok: false, reason: 'market_closed' } };
  const { spy, run } = harness({ marketRecheck: () => closed });
  assertEquals(await run(), closed);
  assertEquals(spy.commits, []);
});
Deno.test('runSwap: a moved ledger is re-read and re-decided, with the market re-checked before each write', async () => {
  let n = 0;
  const sent: string[][] = [];
  const { spy, run } = harness({
    commit: (args) => {
      spy.order.push('commit');
      sent.push(args.p_seen_trade_ids);
      return Promise.resolve({ data: ++n < 3 ? { ok: false, reason: 'ledger_changed', changed: 'trades' } : { ok: true, trade: { id: 'b' }, sale: { id: 's' } }, error: null });
    },
    readState: () => {
      spy.order.push('read');
      return Promise.resolve({ ok: true, value: budget({ trades: [trade(`t${n}`, B, 'YYY', 'buy', 1, 5)] }) });
    },
  });
  assertEquals((await run()).body.ok, true);
  assertEquals(spy.order, ['market', 'commit', 'read', 'market', 'commit', 'read', 'market', 'commit']);
  assertEquals(sent, [[], ['t1'], ['t2']]);
});
Deno.test('runSwap: the stock went to someone else between the two attempts: symbol_owned', async () => {
  const { run } = harness({
    commit: () => Promise.resolve({ data: { ok: false, reason: 'ledger_changed', changed: 'trades' }, error: null }),
    readState: () => Promise.resolve({ ok: true, value: budget({ trades: [trade('t9', B, 'NEW', 'buy', 1, 80)] }) }),
  });
  assertEquals(await run(), { status: 200, body: { ok: false, reason: 'symbol_owned' } });
});
Deno.test('runSwap: a ledger that never holds still is trade_conflict after three attempts', async () => {
  let n = 0;
  const { run } = harness({ commit: () => { n++; return Promise.resolve({ data: { ok: false, reason: 'ledger_changed' }, error: null }); } });
  assertEquals([await run(), n], [{ status: 200, body: { ok: false, reason: 'trade_conflict' } }, 3]);
});
Deno.test('runSwap: a resolved database error is a 500 that says nothing of it, never a success', async () => {
  const { run } = harness({ commit: () => Promise.resolve({ data: null, error: { code: '55P03', message: 'canceling statement due to lock timeout' } }) });
  assertEquals(await run(), { status: 500, body: { ok: false, reason: 'unhandled' } });
});
Deno.test('runSwap: a success without its sale row is not reported as a success', async () => {
  const { run } = harness({ commit: () => Promise.resolve({ data: { ok: true, trade: { id: 'b' } }, error: null }) });
  assertEquals(await run(), { status: 500, body: { ok: false, reason: 'unhandled' } });
});
Deno.test('runSwap: a failed re-read ends it with that reply', async () => {
  const { run } = harness({
    commit: () => Promise.resolve({ data: { ok: false, reason: 'ledger_changed' }, error: null }),
    readState: () => Promise.resolve({ ok: false, reply: { status: 500, body: { ok: false, reason: 'unhandled' } } }),
  });
  assertEquals((await run()).status, 500);
});

// ---- runSwap and the price state (price spec section 5; live-price.ts) -------------------------
Deno.test('runSwap: a WAITING side (either one) is no_live_price naming it, with its last trade time; nothing is written', async () => {
  for (const waitingSym of ['NEW', 'AAA']) {
    const { spy, run } = harness({
      fetchPrice: (s) => {
        spy.prices.push(s);
        return Promise.resolve(s === waitingSym
          ? { price: 70.5, state: 'waiting' as const, asOf: '2026-12-14T17:58:00.000Z', tradable: false }
          : { price: s === 'NEW' ? 80 : 120, state: 'from_quotes' as const, asOf: NOW, tradable: true });
      },
    });
    assertEquals(await run(), { status: 200, body: { ok: false, reason: 'no_live_price', symbol: waitingSym, last_trade_at: '2026-12-14T17:58:00.000Z' } });
    assertEquals(spy.commits, []);
  }
});
// Security review F1 (2026-12-18): with a re-read (any schedule but `regular`) each write fills at the price
// read RIGHT BEFORE it, both legs, decided again at those prices; a lost race reads again.
const quoted = (price: number, state: 'from_quotes' | 'waiting' = 'from_quotes'): PriceRead => ({
  ok: true,
  value: { price, source: 'overnight.quote.mid', state, asOf: NOW, tradable: state !== 'waiting', rule: 'data' },
});
/** A re-read answering each symbol's prices in turn (the last repeats). */
function rereads(seq: Record<string, PriceRead[]>, log: string[] = []) {
  const n: Record<string, number> = {};
  return (s: string) => {
    log.push(`reread ${s}`);
    const i = n[s] = (n[s] ?? 0) + 1;
    const list = seq[s];
    return Promise.resolve(list[Math.min(i - 1, list.length - 1)]);
  };
}
Deno.test('runSwap: re-read right before the write: BOTH legs fill at the RE-READ prices, never the first ones', async () => {
  const order: string[] = [];
  const { spy, run } = harness({
    reread: rereads({ NEW: [quoted(81.234)], AAA: [quoted(119)] }, order),
    marketRecheck: () => { order.push('market'); return null; },
  });
  assertEquals((await run()).body.ok, true);
  assertEquals(spy.commits.length, 1);
  const c = spy.commits[0];
  assertEquals([c.p_buy_price, c.p_buy_total_value, c.p_sell_price, c.p_sell_total_value], [81.23, 81.23, 119, 119]);
  // Market hours are checked again AFTER the re-reads, right before the write (Copilot, #759).
  assertEquals(order, ['market', 'reread NEW', 'reread AAA', 'market']);
});
Deno.test('runSwap: a side gone WAITING at the re-read refuses (no_live_price), nothing written', async () => {
  for (const sym of ['NEW', 'AAA']) {
    const { spy, run } = harness({
      reread: rereads({ NEW: [sym === 'NEW' ? quoted(70, 'waiting') : quoted(80)], AAA: [sym === 'AAA' ? quoted(70, 'waiting') : quoted(120)] }),
    });
    assertEquals(await run(), { status: 200, body: { ok: false, reason: 'no_live_price', symbol: sym, last_trade_at: NOW } });
    assertEquals(spy.commits, []);
  }
});
Deno.test('runSwap: the swap is decided AGAIN at the re-read prices: a price that no longer fits is that refusal, unwritten', async () => {
  // Price tiers: selling AAA frees the $0-$200 slot; NEW at $150 fits it, at $250 it needs the held $200+ slot.
  const { spy, run } = harness({ firstState: tiers(), reread: rereads({ NEW: [quoted(250)], AAA: [quoted(100)] }) }, { NEW: 150, AAA: 100 });
  const want = decideSwap(req({ buyPrice: 250, sellPrice: 100 }), tiers(), NOW);
  assert(!want.ok && decideSwap(req({ buyPrice: 150, sellPrice: 100 }), tiers(), NOW).ok, 'the fixture: fits at 150, not at 250');
  assertEquals(await run(), want.reply);
  assertEquals(spy.commits, []);
});
Deno.test('runSwap: a lost race reads BOTH prices again before the next write, which fills at the newest', async () => {
  let n = 0;
  const { spy, run } = harness({
    reread: rereads({ NEW: [quoted(81), quoted(82)], AAA: [quoted(121), quoted(122)] }),
    commit: (args) => {
      spy.commits.push(args as unknown as Record<string, unknown>);
      return Promise.resolve({ data: ++n < 2 ? { ok: false, reason: 'ledger_changed', changed: 'trades' } : { ok: true, trade: { id: 'b' }, sale: { id: 's' } }, error: null });
    },
  });
  assertEquals((await run()).body.ok, true);
  assertEquals(spy.commits.map((c) => [c.p_buy_price, c.p_sell_price]), [[81, 121], [82, 122]]);
});
Deno.test('runSwap: under `regular` (no re-read) both legs fill at the first prices, as before', async () => {
  const { spy, run } = harness({ reread: null });
  assertEquals((await run()).body.ok, true);
  assertEquals([spy.commits[0].p_buy_price, spy.commits[0].p_sell_price], [80, 120]);
});

/**
 * The trading checks on small, hand-made ledgers (no database, so the default `deno test supabase/` runs
 * it). Every correct ledger must pass, and every broken one must fail for its own rule and no other.
 */
import { assertEquals } from 'jsr:@std/assert';
import { Rubric } from './rubric_checks.ts';
import { SYMBOLS, type World } from './world.ts';
import { PriceWorld } from './price_world.ts';
import { TIERS, TRADERS } from './scenario_trading.ts';
import { robustFits } from '../../functions/_shared/draft-feasibility.ts';
import { checkTrading, type Ledger, type LedgerRow, readLedger, slotTakes, type Tape, type TradeCall } from './trading_checks.ts';

const H = 3_600_000;
const DRAFT = Date.parse('2027-01-03T15:00:00Z'); // a Sunday: a draft has no trading hours
const WED = Date.parse('2027-01-06T16:00:00Z');   // 11:00 AM ET
const NIGHT = Date.parse('2027-01-07T02:00:00Z');
const PRICE: Record<string, number> = { A: 50, B: 80, C: 150, X: 60, Y: 125, Z: 180 };
const tape: Tape = { priceAt: (s) => PRICE[s], hasPrice: (s) => s !== 'NEVER', marketOpen: (t) => t !== NIGHT && t !== DRAFT };

const pick = (symbol: string, over: Partial<LedgerRow> = {}): LedgerRow => ({ id: `p${symbol}`, t: DRAFT, user: 'u1', symbol, kind: 'pick', qty: 1, price: PRICE[symbol], slot: null, ...over });
const trade = (kind: 'buy' | 'sell', symbol: string, over: Partial<LedgerRow> = {}): LedgerRow => {
  const row = { id: `${kind}${symbol}`, t: WED, user: 'u1', symbol, kind, qty: 1, price: PRICE[symbol], slot: null, ...over };
  return { total: Math.round(row.qty * row.price * 100) / 100, ...row };
};
const league = (rows: LedgerRow[], over: Partial<Ledger> = {}): Ledger => ({ leagueId: 'L', mode: 'budget_cap', rounds: 3, budget: 400, slots: [], rows, ...over });
const found = (L: Ledger, calls: TradeCall[] = []) => {
  const r = new Rubric();
  checkTrading(r, L, calls, tape);
  return r.violations.map((v) => `${v.rule}: ${v.expected} | ${v.found}`);
};
const PICKS = [pick('A'), pick('B'), pick('C')];

// ── equal stakes ───────────────────────────────────────────────────────────────────────────────
const stakes = (rows: LedgerRow[]) => league(rows, { mode: 'fixed_notional', budget: null });
const STAKE = [pick('A', { qty: 20 }), pick('B', { qty: 12.5 }), pick('C', { qty: 6.666667 })];
const SOLD = trade('sell', 'A', { qty: 20 }); // brings in $1,000.00
const spend = (over: Partial<LedgerRow> = {}) => trade('buy', 'X', { qty: 16.666667, fundedBy: 'sellA', total: 1000, ...over });

Deno.test('equal stakes: a sale and the buy it pays for hold every rule', () => {
  assertEquals(found(stakes([...STAKE, SOLD, spend()])), []);
});
Deno.test('O2 fails on a part of a position, and on a stock never held', () => {
  assertEquals(found(stakes([...STAKE, trade('sell', 'A', { qty: 5 })])), ['O2: 20 shares | 5 shares']);
  assertEquals(found(stakes([...STAKE, trade('sell', 'X')])), ['O2: a sale of a stock they hold | sold 1, held none']);
  assertEquals(found(stakes([...STAKE, trade('sell', 'A', { user: 'u2', qty: 20 })])), ['O2: a sale of a stock they hold | sold 20, held none']);
});
Deno.test('O3, equal stakes: a buy a cent off, unpaid, paid twice, or paid by someone else fails', () => {
  assertEquals(found(stakes([...STAKE, SOLD, spend({ total: 1000.01 })])), ['O3: $1000.00 | $1000.00 (stored total $1000.01)']);
  assertEquals(found(stakes([...STAKE, SOLD, spend({ qty: 16.5, total: 990 })])), ['O3: $1000.00 | $990.00 (stored total $990.00)']);
  assertEquals(found(stakes([...STAKE, SOLD, spend({ fundedBy: null })])), ["O3: an earlier sale by the same manager | no sale named"]);
  assertEquals(found(stakes([...STAKE, SOLD, trade('sell', 'B', { qty: 12.5 }), spend(), trade('buy', 'Y', { qty: 8, total: 1000, fundedBy: 'sellA' })])),
    ['O3: each sale spent once | the sale of A again']);
  assertEquals(found(stakes([...STAKE, SOLD, spend({ user: 'u2' })])), ['O3: an earlier sale by the same manager | sellA']);
});

// ── a budget ───────────────────────────────────────────────────────────────────────────────────
Deno.test('a budget league: one share, and a sale frees its cash', () => {
  // $280 of $400 spent; C sold (+150); Z at $180 makes $310
  assertEquals(found(league([...PICKS, trade('sell', 'C'), trade('buy', 'Z')])), []);
});
Deno.test('O3, budget: two shares, or a cent over the budget, fails', () => {
  assertEquals(found(league([...PICKS, trade('sell', 'C'), trade('buy', 'X', { qty: 2 })])), ['O3: 1 share | 2 shares']);
  assertEquals(found(league([...PICKS, trade('sell', 'C'), trade('buy', 'Z')], { budget: 310 })), []);
  assertEquals(found(league([...PICKS, trade('sell', 'C'), trade('buy', 'Z')], { budget: 309.99 })), ['O3: at most $309.99 spent | $310.00 spent']);
});

// ── price tiers ────────────────────────────────────────────────────────────────────────────────
const SLOTS = [{ id: 'low', count: 1, min: null, max: 70 }, { id: 'mid', count: 1, min: 70, max: 140 }, { id: 'high', count: 1, min: 140, max: null }];
const tiers = (rows: LedgerRow[]) => league(rows, { mode: 'price_tiers', budget: null, slots: SLOTS });
const TIERED = [pick('A', { slot: 'low' }), pick('B', { slot: 'mid' }), pick('C', { slot: 'high' })];

Deno.test('price tiers: a buy takes the slot its sale freed', () => {
  assertEquals(found(tiers([...TIERED, trade('sell', 'A'), trade('buy', 'X', { slot: 'low' })])), []);
});
Deno.test('O3, price tiers: the wrong price, a taken slot, or no slot fails', () => {
  assertEquals(found(tiers([...TIERED, trade('sell', 'A'), trade('buy', 'Y', { slot: 'low' })])), ['O3: any price to $70.00 | $125.00']);
  assertEquals(found(tiers([...TIERED, trade('sell', 'A'), trade('buy', 'Y', { slot: 'mid' })])), ['O3: a free place in the slot (it has 1) | it already held B']);
  assertEquals(found(tiers([...TIERED, trade('sell', 'A'), trade('buy', 'X')])), ["O3: one of the league's slots | none"]);
});

// ── the price, the hours, the roster ───────────────────────────────────────────────────────────
Deno.test('O5 fails on a fill a cent off the price; a claim\'s fill is not asked', () => {
  const off = [...PICKS, trade('sell', 'C'), trade('buy', 'X', { price: 60.01 })];
  assertEquals(found(league(off)), ['O5: $60.00 | $60.01']);
  assertEquals(found(league(off.map((x) => ({ ...x, claim: x.kind !== 'pick' })))), []);
});
Deno.test('O4 and O6 fail on a trade with no price, and on one at night', () => {
  assertEquals(found(league([...PICKS, trade('sell', 'C'), trade('buy', 'NEVER', { price: 10 })])), ['O4: the trade is refused | filled at $10.00']);
  assertEquals(found(league([...PICKS, trade('sell', 'C', { t: NIGHT })])), ['O6: no trade outside the trading hours | written at 2027-01-07T02:00:00.000Z']);
});
Deno.test('O8 fails the moment a roster holds one stock too many, even if one is sold right after', () => {
  assertEquals(found(league([...PICKS, trade('buy', 'X'), trade('sell', 'A', { t: WED + H })])), ['O8: at most 3 | 4: A, B, C, X']);
});

Deno.test('O8 counts the smaller of the rounds and the slots', () => {
  const X = trade('buy', 'X', { slot: 'low' });
  const two = SLOTS.slice(0, 2), four = [...SLOTS, { id: 'any', count: 1, min: null, max: null }];
  const held = [pick('A', { slot: 'any' }), pick('B', { slot: 'mid' })];
  const at = (rounds: number, slots: Ledger['slots']) => found(league([...held, X], { mode: 'price_tiers', budget: null, rounds, slots }));
  assertEquals(at(6, two), ['O8: at most 2 | 3: A, B, X'], 'six rounds, two places');
  assertEquals(at(2, four), ['O8: at most 2 | 3: A, B, X'], 'two rounds, four places');
  assertEquals(at(3, four), []);
});
Deno.test('a slot takes both ends of its range, so an edge price fits two tiers', () => {
  assertEquals(SLOTS.map((s) => slotTakes(s, 70)), [true, true, false]);
  assertEquals(SLOTS.map((s) => slotTakes(s, 70.01)), [false, true, false]);
  assertEquals(SLOTS.map((s) => slotTakes(s, 140)), [false, true, true]);
});
Deno.test('a forfeited draft turn (SKIP, quantity 0) is not a stock anyone holds', async () => {
  const row = (symbol: string, quantity: string, entry_price: string) => ({ id: symbol, t: '2027-01-03T15:00:00Z', user_id: 'u1', symbol, quantity, entry_price, slot_id: null });
  const w = { sqlOwner: { query: (sql: string) => Promise.resolve({ rows: /from leagues/.test(sql) ? [{ stake_mode: 'budget_cap', num_rounds: 1, budget_amount: '400' }]
    : /from drafts/.test(sql) ? [row('SKIP', '0', '0'), row('A', '1', '50')] : [] }) } } as unknown as World;
  const L = await readLedger(w, 'L');
  assertEquals(L.rows.map((e) => e.symbol), ['A']);
  assertEquals(found(L), [], 'one round, one stock');
});

// ── what was asked and refused ─────────────────────────────────────────────────────────────────
const call = (over: Partial<TradeCall>): TradeCall => ({ at: WED, user: 'u1', action: 'buy', symbol: 'X', status: 200, ok: false, ...over });
Deno.test('O6: at night a request is refused as closed; any other answer fails', () => {
  assertEquals(found(league(PICKS), [call({ at: NIGHT, reason: 'market_closed' })]), []);
  assertEquals(found(league(PICKS), [call({ at: NIGHT, reason: 'roster_full' })]), ['O6: refused: market_closed | refused: roster_full']);
  assertEquals(found(league(PICKS), [call({ at: NIGHT, ok: true })]), ['O6: refused: market_closed | it went through']);
});
Deno.test('O4: a stock with no price is refused for that reason, on either side of a swap', () => {
  const want = 'O4: refused: the stock has no live price | ';
  assertEquals(found(league(PICKS), [call({ symbol: 'NEVER', reason: 'no_price' }), call({ symbol: 'NEVER', reason: 'no_live_price' })]), []);
  assertEquals(found(league(PICKS), [call({ symbol: 'NEVER', reason: 'over_budget' })]), [`${want}refused: over_budget`]);
  assertEquals(found(league(PICKS), [call({ action: 'swap', sellSymbol: 'NEVER', ok: true })]), [`${want}it went through`]);
  assertEquals(found(league(PICKS), [call({ symbol: 'NEVER', status: 500 })]), [`${want}refused: HTTP 500`]);
  assertEquals(found(league(PICKS), [call({ reason: 'over_budget' })]), []);
});

Deno.test('every seed has stocks enough for a draft in each price range, by the app\'s own count', () => {
  // the app wants a tenth more stocks than places, each at least 10% inside its range
  const need = Math.ceil(TRADERS.length * 1.1);
  const short = (spread: boolean) => Array.from({ length: 50 }, (_, i) => i + 1).filter((seed) => {
    const p = new PriceWorld(seed, () => 0);
    if (spread) p.spreadPrices(SYMBOLS);
    return TIERS.some((t) => SYMBOLS.filter((s) => robustFits({ id: '', slotIndex: 0, slotCount: 1, priceMin: t.price_min, priceMax: t.price_max, categoryId: null }, p.priceAt(s, Date.parse('2027-01-03T13:30:00Z')), new Set())).length < need);
  });
  assertEquals(short(false), [48]); // left to chance
  assertEquals(short(true), []);
});

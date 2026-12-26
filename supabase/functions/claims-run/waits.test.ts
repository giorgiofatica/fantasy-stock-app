// Claims that wait (plan.ts, own-claims.ts): who waits and why, what ends a claim that has no price, and
// what the next passes do with the ones left. Leagues are played pass by pass: a pass's fills are in the
// next one's ledger, its ended claims are gone, its winners are at the back of the order.
//   deno test supabase/functions/claims-run/waits.test.ts
import { assert, assertEquals } from 'jsr:@std/assert';
import type { DraftRow, LeagueRow, SlotRow } from '../record-trade/commit.ts';
import type { TradeRow } from '../_shared/draft-validation.ts';
import type { PriceFact } from './current-price.ts';
import { leavesTheSame } from './own-claims.ts';
import { type ClaimRow, type CommitPlan, type OrderRow, type PlanInput, planLeague, PRICE_WAIT_MS, simulateClaim } from './plan.ts';
import { randomLeague, rng, roomyLeague } from './random_leagues.ts';

const OPEN = Date.parse('2026-12-14T14:30:00Z');
const DAY = '2026-12-14';
type Who = 'A' | 'B' | 'C';

const budget = (budget_amount: number, num_rounds = 6): LeagueRow => ({
  draft_status: 'completed', season_status: 'active', stake_mode: 'budget_cap', budget_amount, notional_per_slot: null, num_rounds, allow_undraftable: false,
});
const equalStakes = (num_rounds = 6): LeagueRow => ({ ...budget(0, num_rounds), stake_mode: 'fixed_notional', budget_amount: null, notional_per_slot: 1000 });
const tiers = (num_rounds: number): LeagueRow => ({ ...budget(0, num_rounds), stake_mode: 'price_tiers', budget_amount: null });
const slot = (i: number, range: [number, number] | null, category: string | null = null, count = 1): SlotRow =>
  ({ id: `s${i}`, slot_index: i, slot_count: count, price_min: range?.[0] ?? null, price_max: range?.[1] ?? null, category_id: category });

class League {
  picks: DraftRow[] = [];
  trades: TradeRow[] = [];
  claims: ClaimRow[] = [];
  order: OrderRow[];
  notDraftable = new Set<string>();
  eligibility = new Map<string, Set<string>>();
  last!: CommitPlan;
  saved: Record<string, number> = {};
  private n = 0;
  constructor(public league: LeagueRow, public slots: SlotRow[] = [], order: Who[] = ['A', 'B', 'C']) {
    this.order = order.map((user_id, i) => ({ user_id, position: i + 1 }));
  }
  holds(user: Who, symbol: string, price: number, slot_id: string | null = null) {
    const quantity = this.league.stake_mode === 'fixed_notional' ? Math.round((1000 / price) * 1e6) / 1e6 : 1;
    this.picks.push({ id: `d${this.picks.length}`, user_id: user, symbol, entry_price: price, quantity, pick_number: this.picks.length + 1, slot_id });
    return this;
  }
  /** A place left empty at the draft (Equal stakes: it still has its stake). */
  skipped(user: Who) {
    this.picks.push({ id: `d${this.picks.length}`, user_id: user, symbol: 'SKIP', entry_price: 0, quantity: 0, pick_number: this.picks.length + 1 });
    return this;
  }
  trade(user: Who, action: 'buy' | 'sell', symbol: string, price: number, quantity = 1, extra: Partial<TradeRow> = {}) {
    const id = `t${this.trades.length}`;
    this.trades.push({
      id, user_id: user, symbol, action, quantity, price, total_value: Math.round(price * quantity * 100) / 100,
      created_at: new Date(OPEN - 1e8 + this.trades.length * 1000).toISOString(), funded_by_trade_id: null, slot_id: null, ...extra,
    });
    return this;
  }
  /** symbols.last_price. */
  lastSeen(prices: Record<string, number>) {
    this.saved = prices;
    return this;
  }
  claim(user: Who, symbol: string, sell: string | null = null) {
    const claim_order = this.claims.filter((c) => c.user_id === user).length + 1;
    this.claims.push({
      id: `00000000-0000-4000-8000-${String(++this.n).padStart(12, '0')}`, user_id: user, symbol, sell_symbol: sell, funded_by: sell ? 'sale' : 'cash',
      run_date: DAY, placed_at: new Date(OPEN - 1e7 + this.n * 1000).toISOString(), claim_order,
    });
    return this;
  }
  input(prices: Record<string, number>, over: Partial<PlanInput> = {}): PlanInput {
    const all = [...new Set(this.claims.map((c) => c.symbol))];
    return {
      runDate: DAY, pass: 'wait', rule: 'today', sessionOpenMs: OPEN, nowMs: OPEN + 30 * 60_000, league: this.league, seasonEnd: null, picks: this.picks,
      trades: this.trades, slots: this.slots, claims: this.claims, order: this.order, prices: new Map(Object.entries(prices)),
      draftable: new Set(all.filter((s) => !this.notDraftable.has(s))), eligibility: this.eligibility, heldEligibility: this.eligibility, ...over,
    };
  }
  /** One pass, committed. What became of each claim, in claim order: 'A:IX' -> 'won' | 'wait price' | 'failed over_budget' | ... */
  pass(prices: Record<string, number>, over: Partial<PlanInput> = {}): Record<string, string> {
    const r = planLeague(this.input(prices, { savedPrices: new Map(Object.entries(this.saved)), ...over }));
    assert(r.kind === 'plan', JSON.stringify(r));
    this.last = r.plan;
    assertEquals(r.plan.outcomes.map((o) => o.claim_id).sort(), r.plan.claim_ids, 'one outcome for every claim');
    const real = (id: string | null) => (id?.startsWith('ref:') ? `${id}@${this.trades.length}` : id);
    const rows = r.plan.steps.map((s) => {
      const c = this.claims.find((x) => x.id === s.claim_id)!;
      return {
        id: real(s.ref)!, user_id: c.user_id, symbol: s.action === 'buy' ? c.symbol : c.sell_symbol!, action: s.action, quantity: s.quantity, price: s.price,
        total_value: s.total_value, created_at: new Date(OPEN + this.trades.length * 1000).toISOString(), funded_by_trade_id: real(s.funded_by), slot_id: s.slot_id,
      } as TradeRow;
    });
    this.trades = [...this.trades, ...rows];
    const got: Record<string, string> = {};
    for (const c of this.claims) {
      const o = r.plan.outcomes.find((x) => x.claim_id === c.id)!;
      got[`${c.user_id}:${c.symbol}`] = [o.status, o.why ?? o.reason].filter(Boolean).join(' ');
    }
    const users = this.order.map((o) => o.user_id);
    for (const o of r.plan.outcomes.filter((x) => x.status === 'won')) {
      const u = this.claims.find((c) => c.id === o.claim_id)!.user_id;
      users.push(...users.splice(users.indexOf(u), 1));
    }
    this.order = users.map((user_id, i) => ({ user_id, position: i + 1 }));
    this.claims = this.claims.filter((c) => got[`${c.user_id}:${c.symbol}`].startsWith('wait')).map((c) => ({ ...c, stage: 'waiting' as const }));
    return got;
  }
  outcome(symbol: string, user: Who = 'A') {
    return this.last.outcomes.find((o) => o.claim_id === this.all.get(`${user}:${symbol}`))!;
  }
  private get all() {
    return new Map(this.claimsEver.map((c) => [`${c.user_id}:${c.symbol}`, c.id]));
  }
  claimsEver: ClaimRow[] = [];
  /** Call after placing the claims, to look one up when it has ended. */
  placed() {
    this.claimsEver = [...this.claims];
    return this;
  }
}

// ---- 1 to 4: one claim waits, the rest go on -------------------------------------------------------

Deno.test('a claim with no price after the opening wait WAITS, never no_price', () => {
  const l = new League(budget(10_000)).claim('A', 'IX').placed();
  const opening: Partial<PlanInput> = { pass: 'open', rule: 'opening_print', nowMs: OPEN + PRICE_WAIT_MS };
  assertEquals(l.pass({}, opening), { 'A:IX': 'wait price' });
  assertEquals([l.last.steps, l.outcome('IX')?.why], [[], 'price']);
  assertEquals(l.pass({ IX: 32.7 }), { 'A:IX': 'won' });
  assertEquals(l.last.steps[0].price, 32.7);
});

Deno.test('a price of zero, or under half a cent, is no price', () => {
  for (const p of [0, -1, 0.004, NaN]) assertEquals(new League(budget(10_000)).claim('A', 'IX').pass({ IX: p }), { 'A:IX': 'wait price' });
});

Deno.test('one claim fills and one waits in the same league; only the winner moves back', () => {
  const l = new League(budget(10_000)).claim('A', 'IX').claim('B', 'TCOM');
  assertEquals(l.pass({ TCOM: 70 }), { 'A:IX': 'wait price', 'B:TCOM': 'won' });
  assertEquals(l.order.map((o) => o.user_id), ['A', 'C', 'B']);
});

Deno.test('two waiting claims, one gets a price: that one fills, the other still waits', () => {
  const l = new League(budget(10_000)).claim('A', 'IX').claim('B', 'TCOM');
  assertEquals(l.pass({}), { 'A:IX': 'wait price', 'B:TCOM': 'wait price' });
  assertEquals(l.pass({ TCOM: 70 }), { 'A:IX': 'wait price', 'B:TCOM': 'won' });
});

Deno.test('two managers waiting on one stock: the one ahead when the price appears wins, the other loses waiver_order', () => {
  const l = new League(budget(10_000)).claim('B', 'IX').claim('A', 'IX').placed();
  assertEquals(l.pass({}), { 'B:IX': 'wait claim_ahead', 'A:IX': 'wait price' });
  l.order = [{ user_id: 'B', position: 1 }, { user_id: 'A', position: 2 }, { user_id: 'C', position: 3 }]; // the weekly reset
  assertEquals(l.pass({ IX: 32 }), { 'B:IX': 'won', 'A:IX': 'lost waiver_order' });
  assertEquals(l.outcome('IX').detail, { winner_user_id: 'B', position: 1 });
});

// ---- 5: the first choice comes first ---------------------------------------------------------------

/** What becomes of the last claim while the ones before it wait for a price. */
const later = (l: League, prices: Record<string, number>) => Object.values(l.pass(prices)).at(-1);

Deno.test('a swap with a different sale into the slot its sale left: runs while the first waits', () => {
  const l = new League(equalStakes(2), [slot(0, null, 'tech'), slot(1, null)]).holds('A', 'K', 50, 's0').holds('A', 'J', 50, 's1').claim('A', 'IX', 'K').claim('A', 'TCOM', 'J');
  assertEquals(l.pass({ TCOM: 70, J: 55, K: 40 }), { 'A:IX': 'wait price', 'A:TCOM': 'won' });
  assertEquals(l.last.steps.map((s) => [s.action, s.slot_id]), [['sell', null], ['buy', 's1']]);
});

Deno.test('the same sale: waits as own_claim', () => {
  for (const league of [equalStakes(), budget(10_000), tiers(6)]) {
    const l = new League(league).holds('A', 'K', 50).claim('A', 'IX', 'K').claim('A', 'TCOM', 'K');
    assertEquals(later(l, { TCOM: 40, K: 60 }), 'wait own_claim');
  }
});

Deno.test('a claim with no sale behind a waiting first choice that has no sale: one open place: waits; budget for one: waits', () => {
  assertEquals(later(new League(budget(10_000, 2)).holds('A', 'K', 50).claim('A', 'IX').claim('A', 'TCOM'), { TCOM: 70 }), 'wait own_claim');
  assertEquals(later(new League(budget(100)).claim('A', 'IX').claim('A', 'TCOM'), { TCOM: 70 }), 'wait own_claim');
});

Deno.test('budget, $100 left, first choice last seen at $100, a later swap that nets -$5: waits', () => {
  const l = new League(budget(150)).holds('A', 'J', 50).claim('A', 'IX').claim('A', 'TCOM', 'J');
  assertEquals(later(l, { TCOM: 65, J: 60 }), 'wait own_claim');
});

Deno.test('budget, a swap that costs no more than its sale brings in: runs', () => {
  const l = (buy: number) => later(new League(budget(150)).holds('A', 'J', 50).claim('A', 'IX').claim('A', 'TCOM', 'J'), { TCOM: buy, J: 60 });
  assertEquals([l(59.99), l(60), l(60.01)], ['won', 'won', 'wait own_claim']);
});

Deno.test('price tiers $0-95, $95.01-105, $105.01-200: a swap whose buy lands in another slot than its sale left: waits', () => {
  const l = (buy: number) => later(
    new League(tiers(3), [slot(0, [0, 95]), slot(1, [95.01, 105]), slot(2, [105.01, 200])]).holds('A', 'J', 50, 's0').claim('A', 'IX').claim('A', 'TCOM', 'J'),
    { TCOM: buy, J: 60 },
  );
  assertEquals([l(80), l(100), l(150)], ['won', 'wait own_claim', 'wait own_claim']);
});

Deno.test('category slots: a swap whose buy takes the flex slot and leaves a category slot: waits', () => {
  const l = new League(equalStakes(2), [slot(0, null, 'tech'), slot(1, null)]).holds('A', 'J', 50, 's0').skipped('A').claim('A', 'IX').claim('A', 'TCOM', 'J');
  assertEquals(later(l, { TCOM: 70, J: 55 }), 'wait own_claim');
});

Deno.test('a stock held with no recorded slot can move when a sale frees one: the later claim waits', () => {
  const at = (recorded: string | null) => {
    const l = new League(equalStakes(4), [slot(0, null, 'tech'), slot(1, null), slot(2, null, 'tech'), slot(3, null)]);
    l.eligibility = new Map([['J', new Set(['tech'])], ['TCOM', new Set(['tech'])], ['Y', new Set(['tech'])]]);
    return l.holds('A', 'K', 50, 's0').holds('A', 'J', 50, 's2').holds('A', 'Y', 50, recorded).claim('A', 'IX', 'K').claim('A', 'TCOM', 'J');
  };
  assertEquals([later(at('s1'), { TCOM: 70, J: 55 }), later(at(null), { TCOM: 70, J: 55 })], ['won', 'wait own_claim']);
});

Deno.test('IX $50 selling K waits, TCOM $290 selling K, AMD $80 cash: AMD waits', () => {
  const l = new League(budget(300)).holds('A', 'K', 200).claim('A', 'IX', 'K').claim('A', 'TCOM', 'K').claim('A', 'AMD');
  assertEquals(l.pass({ TCOM: 290, K: 200, AMD: 80 }), { 'A:IX': 'wait price', 'A:TCOM': 'wait own_claim', 'A:AMD': 'wait own_claim' });
});

Deno.test('$50 left, IX $32 selling K at $300 waits, TCOM $200 cash: TCOM waits, and fills in the pass after IX fills', () => {
  const l = new League(budget(350)).holds('A', 'K', 300).claim('A', 'IX', 'K').claim('A', 'TCOM');
  assertEquals(l.pass({ K: 300, TCOM: 200 }), { 'A:IX': 'wait price', 'A:TCOM': 'wait own_claim' });
  assertEquals(l.pass({ IX: 32, K: 300, TCOM: 200 }), { 'A:IX': 'won', 'A:TCOM': 'won' });
});

Deno.test("a swap that fits only the slot the first choice's sale frees: waits, then fills", () => {
  const l = new League(tiers(2), [slot(0, [0, 100]), slot(1, [100.01, 500])]).holds('A', 'K', 50, 's0').holds('A', 'J', 200, 's1').claim('A', 'IX', 'K').claim('A', 'TCOM', 'J');
  assertEquals(l.pass({ K: 60, J: 210, TCOM: 70 }), { 'A:IX': 'wait price', 'A:TCOM': 'wait own_claim' });
  assertEquals(l.pass({ IX: 150, K: 60, J: 210, TCOM: 70 }), { 'A:IX': 'failed no_eligible_slot', 'A:TCOM': 'failed no_eligible_slot' }, 'IX found no room, so K kept its slot');
  const m = new League(tiers(3), [slot(0, [0, 100]), slot(1, [100.01, 500]), slot(2, [100.01, 500])]).holds('A', 'K', 50, 's0').holds('A', 'J', 200, 's1').claim('A', 'IX', 'K').claim('A', 'TCOM', 'J');
  assertEquals(m.pass({ K: 60, J: 210, TCOM: 70 }), { 'A:IX': 'wait price', 'A:TCOM': 'wait own_claim' });
  assertEquals(m.pass({ IX: 150, K: 60, J: 210, TCOM: 70 }), { 'A:IX': 'won', 'A:TCOM': 'won' });
});

Deno.test('Equal stakes, one unspent sale, two cash claims: the second waits', () => {
  const l = new League(equalStakes()).holds('A', 'OLD', 100).trade('A', 'sell', 'OLD', 120, 10).claim('A', 'IX').claim('A', 'TCOM');
  assertEquals(later(l, { TCOM: 70 }), 'wait own_claim');
});

Deno.test('Equal stakes, unspent sales of $1,200 (older) and $800, two cash claims: the second waits; the first is funded by the $1,200', () => {
  const l = new League(equalStakes()).holds('A', 'O1', 100).holds('A', 'O2', 100).trade('A', 'sell', 'O1', 120, 10).trade('A', 'sell', 'O2', 80, 10).claim('A', 'IX').claim('A', 'TCOM');
  assertEquals(later(l, { TCOM: 70 }), 'wait own_claim');
  assertEquals(l.pass({ IX: 100, TCOM: 100 }), { 'A:IX': 'won', 'A:TCOM': 'won' });
  assertEquals(l.last.steps.map((s) => [s.total_value, s.funded_by]), [[1200, 't0'], [800, 't1']]);
});

// "Clearly room for all of them."

Deno.test("clearly room, budget: two open places and cash for twice the first choice's saved price after the later claim: runs", () => {
  const l = (amount: number, saved: Record<string, number>) => later(new League(budget(amount, 2)).claim('A', 'IX').claim('A', 'TCOM').lastSeen(saved), { TCOM: 70 });
  assertEquals(l(134, { IX: 32 }), 'won');
  assertEquals(l(133.99, { IX: 32 }), 'wait own_claim', 'a cent short of twice');
});

Deno.test('budget: cash for 1.9 times the saved price: waits', () => {
  assertEquals(later(new League(budget(70 + 190)).claim('A', 'IX').claim('A', 'TCOM').lastSeen({ IX: 100 }), { TCOM: 70 }), 'wait own_claim');
});

Deno.test('budget: no saved price for the first choice: waits', () => {
  for (const saved of [{}, { TCOM: 70 }, { IX: 0 }] as Array<Record<string, number>>) {
    assertEquals(later(new League(budget(10_000)).claim('A', 'IX').claim('A', 'TCOM').lastSeen(saved), { TCOM: 70 }), 'wait own_claim');
  }
});

Deno.test('budget: two earlier waiting claims: the saved prices are added, and no money is counted from their sales', () => {
  // $50 is spent on K; after TCOM at $70 the cash left is the budget less $120.
  const l = (left: number) => later(new League(budget(120 + left)).holds('A', 'K', 50).claim('A', 'IX', 'K').claim('A', 'AMD').claim('A', 'TCOM').lastSeen({ IX: 30, AMD: 40 }), { K: 5_000, TCOM: 70 });
  assertEquals([l(140), l(139.99)], ['won', 'wait own_claim']);
});

Deno.test('clearly room, but not a place for every earlier claim with no sale: waits', () => {
  const l = (rounds: number) => later(new League(budget(10_000, rounds)).claim('A', 'IX').claim('A', 'AMD').claim('A', 'TCOM').lastSeen({ IX: 30, AMD: 40 }), { TCOM: 70 });
  assertEquals([l(3), l(2)], ['won', 'wait own_claim']);
});

Deno.test('clearly room, slots: two open any-price slots, two claims with no sale: the second runs', () => {
  const l = (slots: SlotRow[]) => later(new League(equalStakes(2), slots).skipped('A').skipped('A').claim('A', 'IX').claim('A', 'TCOM'), { TCOM: 70 });
  assertEquals(l([slot(0, null), slot(1, null)]), 'won');
});

Deno.test('an any-slot with capacity two counts as two', () => {
  const l = (count: number, rounds: number) => {
    const x = new League(equalStakes(rounds), [slot(0, null, null, count)]);
    for (let i = 0; i < 3; i++) x.skipped('A');
    return later(x.claim('A', 'IX').claim('A', 'AMD').claim('A', 'TCOM'), { TCOM: 70 });
  };
  assertEquals([l(3, 3), l(2, 3)], ['won', 'wait own_claim']);
});

Deno.test('slots: the open slot left for the first choice has a price range: waits', () => {
  for (const range of [slot(1, [0, 10_000]), { ...slot(1, null), price_min: 1 }, { ...slot(1, null), price_max: 10_000 }]) {
    assertEquals(later(new League(equalStakes(2), [slot(0, null), range]).skipped('A').skipped('A').claim('A', 'IX').claim('A', 'TCOM'), { TCOM: 70 }), 'wait own_claim');
  }
});

Deno.test('price tiers: never runs by step 3', () => {
  const l = new League(tiers(6), [slot(0, [0, 100], null, 3), slot(1, [100.01, 500], null, 3)]).claim('A', 'IX').claim('A', 'TCOM').lastSeen({ IX: 32 });
  assertEquals(later(l, { TCOM: 70 }), 'wait own_claim');
  assertEquals(later(new League(tiers(6), [slot(0, null, null, 6)]).claim('A', 'IX').claim('A', 'TCOM').lastSeen({ IX: 32 }), { TCOM: 70 }), 'wait own_claim', 'nor when no slot has a range');
});

Deno.test('category slots: an open slot of another category does not count', () => {
  const l = new League(equalStakes(2), [slot(0, null), slot(1, null, 'energy')]).skipped('A').skipped('A').claim('A', 'IX').claim('A', 'TCOM');
  assertEquals(later(l, { TCOM: 70 }), 'wait own_claim');
});

Deno.test('slots: the first choice is a swap out of an any-price, any-category slot: it needs no open slot', () => {
  const l = (own: SlotRow) => later(new League(equalStakes(2), [own, slot(1, null)]).holds('A', 'K', 50, 's0').skipped('A').claim('A', 'IX', 'K').claim('A', 'TCOM'), { TCOM: 70 });
  assertEquals([l(slot(0, null)), l(slot(0, null, 'tech'))], ['won', 'wait own_claim']);
});

Deno.test('slots Health (0), any (1), Tech (2, holding X); first choice sells X for a Tech stock, second choice a Health stock with no sale; a later Health claim with no sale: WAITS', () => {
  const l = new League(equalStakes(3), [slot(0, null, 'health'), slot(1, null), slot(2, null, 'tech')]).holds('A', 'X', 50, 's2').skipped('A').skipped('A').claim('A', 'T1', 'X').claim('A', 'H1').claim('A', 'H2');
  l.eligibility = new Map([['T1', new Set(['tech'])], ['H1', new Set(['health'])], ['H2', new Set(['health'])], ['X', new Set(['tech'])]]);
  assertEquals(l.pass({ H2: 70 }), { 'A:T1': 'wait price', 'A:H1': 'wait own_claim', 'A:H2': 'wait own_claim' });
  // Why: the first choice's stock lands in the any-slot (1), and Health (0) is the only one left for the second.
  assertEquals(l.pass({ T1: 40, X: 60, H1: 50, H2: 70 }), { 'A:T1': 'won', 'A:H1': 'won', 'A:H2': 'failed no_eligible_slot' });
});

Deno.test('a held stock whose slot is derived, not recorded: step 3 waits', () => {
  const l = (recorded: string | null) => later(new League(equalStakes(3), [slot(0, null, null, 3)]).holds('A', 'Y', 50, recorded).skipped('A').skipped('A').claim('A', 'IX').claim('A', 'TCOM'), { TCOM: 70 });
  assertEquals([l('s0'), l(null)], ['won', 'wait own_claim']);
});

Deno.test('Equal stakes: two never-filled slots, two claims with no sale: the second runs and each is given one stake', () => {
  const l = new League(equalStakes()).skipped('A').skipped('A').claim('A', 'IX').claim('A', 'TCOM');
  assertEquals(l.pass({ TCOM: 100 }), { 'A:IX': 'wait price', 'A:TCOM': 'won' });
  assertEquals(l.last.steps[0].total_value, 1000);
  l.pass({ IX: 50 });
  assertEquals(l.last.steps[0].total_value, 1000);
  assertEquals(later(new League(equalStakes()).skipped('A').claim('A', 'IX').claim('A', 'TCOM'), { TCOM: 100 }), 'wait own_claim', 'one stake for two claims');
});

Deno.test("Equal stakes: a later swap takes no money from the line, so one stake is enough for the first choice; whichever slot its sale is in", () => {
  for (const own of ['s0', 's1']) {
    const l = new League(equalStakes(2), [slot(0, null), slot(1, null)]).holds('A', 'KO', 50, own).skipped('A').claim('A', 'IX').claim('A', 'TCOM', 'KO');
    assertEquals(l.pass({ TCOM: 70, KO: 60 }), { 'A:IX': 'wait price', 'A:TCOM': 'won' }, own);
    assertEquals([l.pass({ IX: 40 }), l.last.steps[0].total_value], [{ 'A:IX': 'won' }, 1000], own);
  }
  // Two first choices with no sale and one stake: still not clear.
  const two = new League(equalStakes(3), [slot(0, null), slot(1, null), slot(2, null)]).holds('A', 'KO', 50, 's1').skipped('A').claim('A', 'IX').claim('A', 'ARM').claim('A', 'TCOM', 'KO');
  assertEquals(two.pass({ TCOM: 70, KO: 60 })['A:TCOM'], 'wait own_claim');
});

Deno.test('Equal stakes, two unspent sales of the same amount, two cash claims: the second runs', () => {
  const l = new League(equalStakes()).holds('A', 'O1', 100).holds('A', 'O2', 100).trade('A', 'sell', 'O1', 120, 10).trade('A', 'sell', 'O2', 120, 10).claim('A', 'IX').claim('A', 'TCOM');
  assertEquals(later(l, { TCOM: 70 }), 'won');
  const mixed = new League(equalStakes()).holds('A', 'O1', 100).skipped('A').trade('A', 'sell', 'O1', 120, 10).claim('A', 'IX').claim('A', 'TCOM');
  assertEquals(later(mixed, { TCOM: 70 }), 'wait own_claim', 'a $1,200 sale, then a $1,000 stake');
});

Deno.test('the same sale never runs, however much room', () => {
  const l = new League(budget(1e6)).holds('A', 'K', 50).claim('A', 'IX', 'K').claim('A', 'TCOM', 'K').lastSeen({ IX: 1, TCOM: 1 });
  assertEquals(later(l, { TCOM: 70, K: 50 }), 'wait own_claim');
});

Deno.test('the saved price is never written to a step, an outcome or a fill', () => {
  const l = new League(budget(10_000)).claim('A', 'IX').claim('A', 'TCOM').lastSeen({ IX: 31.4159, TCOM: 27.1828 });
  l.pass({ TCOM: 70 });
  assertEquals(l.last.steps.map((s) => s.price), [70]);
  assert(!/31\.4|27\.1/.test(JSON.stringify(l.last)));
});

Deno.test("the first choice waits only for its sale's price: the same answers", () => {
  const swap = () => new League(equalStakes()).holds('A', 'K', 50).holds('A', 'J', 50).claim('A', 'IX', 'K');
  assertEquals(swap().claim('A', 'TCOM', 'J').pass({ IX: 32, TCOM: 70, J: 55 }), { 'A:IX': 'wait price', 'A:TCOM': 'won' });
  assertEquals(swap().claim('A', 'TCOM', 'K').pass({ IX: 32, TCOM: 70 }), { 'A:IX': 'wait price', 'A:TCOM': 'wait own_claim' });
  assertEquals(swap().claim('A', 'TCOM').pass({ IX: 32, TCOM: 70 }), { 'A:IX': 'wait price', 'A:TCOM': 'wait own_claim' });
});

Deno.test('the first choice waits as claim_ahead: the same answers', () => {
  const l = (sell: string | null) => {
    const x = new League(equalStakes(), [], ['B', 'A', 'C']).holds('A', 'K', 50).holds('A', 'J', 50).holds('B', 'Q', 50).claim('B', 'IX', 'Q').claim('A', 'IX', 'K').claim('A', 'TCOM', sell);
    return x.pass({ IX: 32, K: 50, J: 55, TCOM: 70 });
  };
  assertEquals(l('J'), { 'B:IX': 'wait price', 'A:IX': 'wait claim_ahead', 'A:TCOM': 'won' });
  assertEquals(l('K'), { 'B:IX': 'wait price', 'A:IX': 'wait claim_ahead', 'A:TCOM': 'wait own_claim' });
  assertEquals(l(null), { 'B:IX': 'wait price', 'A:IX': 'wait claim_ahead', 'A:TCOM': 'wait own_claim' });
});

Deno.test('a later claim with no price is stored own_claim, not price; it becomes price at the pass after its first choice ends', () => {
  const l = new League(equalStakes()).holds('A', 'K', 50).holds('A', 'J', 50).claim('A', 'IX', 'K').claim('A', 'TCOM', 'J');
  assertEquals(l.pass({ TCOM: 70 }), { 'A:IX': 'wait price', 'A:TCOM': 'wait own_claim' });
  l.notDraftable.add('IX');
  l.pass({});
  assertEquals(l.pass({ TCOM: 70 }), { 'A:TCOM': 'wait price' });
});

Deno.test('a stock two reasons fit: own_claim before claim_ahead, claim_ahead before price', () => {
  const l = new League(equalStakes(), [], ['B', 'A', 'C']).skipped('A').skipped('C').holds('B', 'Q', 50).claim('B', 'TCOM', 'Q').claim('A', 'IX').claim('A', 'TCOM').claim('C', 'TCOM');
  assertEquals(l.pass({}), { 'B:TCOM': 'wait price', 'A:IX': 'wait price', 'A:TCOM': 'wait own_claim', 'C:TCOM': 'wait claim_ahead' });
});

Deno.test('when the first fills, the same-sale claim is void', () => {
  const l = new League(equalStakes()).holds('A', 'K', 50).claim('A', 'IX', 'K').claim('A', 'TCOM', 'K');
  l.pass({ K: 50, TCOM: 70 });
  assertEquals(l.pass({ K: 50, TCOM: 70, IX: 32 }), { 'A:IX': 'won', 'A:TCOM': 'void sale_used' });
});

Deno.test('when the first fails, it runs', () => {
  const l = new League(budget(60)).holds('A', 'K', 50).claim('A', 'IX', 'K').claim('A', 'TCOM', 'K');
  l.pass({ K: 50, TCOM: 55 });
  assertEquals(l.pass({ K: 50, TCOM: 55, IX: 500 }), { 'A:IX': 'failed over_budget', 'A:TCOM': 'won' });
});

Deno.test("a later claim refused at this moment waits; once no earlier claim waits it ends with the buy path's reason", () => {
  const l = new League(budget(100)).claim('A', 'IX').claim('A', 'TCOM');
  assertEquals(l.pass({ TCOM: 700 }), { 'A:IX': 'wait price', 'A:TCOM': 'wait own_claim' });
  assertEquals(l.pass({ TCOM: 700, IX: 32 }), { 'A:IX': 'won', 'A:TCOM': 'failed over_budget' });
});

Deno.test('a manager behind does not wait behind a fallback', () => {
  const l = new League(equalStakes()).holds('A', 'K', 50).holds('B', 'J', 50).claim('A', 'IX', 'K').claim('A', 'TCOM', 'K').claim('B', 'TCOM', 'J').placed();
  assertEquals(l.pass({ TCOM: 70, K: 50, J: 50 }), { 'A:IX': 'wait price', 'A:TCOM': 'lost waiver_order', 'B:TCOM': 'won' });
  assertEquals([l.outcome('TCOM').detail, 'why' in l.outcome('TCOM')], [{ winner_user_id: 'B', position: 1 }, false], 'the fallback left waiting a moment before has lost it, now');
});

Deno.test('a first choice whose stock left the list, with no price, ends not_draftable at the next pass, and the later claim then runs', () => {
  const l = new League(equalStakes()).holds('A', 'K', 50).claim('A', 'IX', 'K').claim('A', 'TCOM', 'K').placed();
  assertEquals(l.pass({ K: 50, TCOM: 70 }), { 'A:IX': 'wait price', 'A:TCOM': 'wait own_claim' });
  l.notDraftable.add('IX');
  assertEquals(l.pass({ K: 50, TCOM: 70 }), { 'A:IX': 'failed not_draftable', 'A:TCOM': 'won' });
  assertEquals(l.outcome('IX').detail, {}, 'no price is named: it had none');
});

Deno.test('not_owned and symbol_owned end a claim with no price too, and behind a waiting claim', () => {
  const l = new League(equalStakes()).holds('A', 'K', 50).holds('A', 'J', 50).holds('B', 'TAKEN', 50)
    .claim('A', 'IX', 'K').claim('A', 'TAKEN', 'J').claim('A', 'TCOM', 'GONE').claim('B', 'AMD', 'GONE');
  assertEquals(l.pass({}), { 'A:IX': 'wait price', 'A:TAKEN': 'failed symbol_owned', 'A:TCOM': 'failed not_owned', 'B:AMD': 'failed not_owned' });
});

Deno.test('a stand-in answer of over_budget or no_eligible_slot ends nothing', () => {
  const cases: Array<[string, League]> = [
    ['over_budget', new League(budget(50)).holds('A', 'K', 50).claim('A', 'IX')],
    ['no_eligible_slot', new League(tiers(2), [slot(0, [100, 200], null, 2)]).claim('A', 'IX')],
  ];
  for (const [what, l] of cases) {
    assertEquals(l.pass({}), { 'A:IX': 'wait price' }, what);
    assertEquals(l.pass({ IX: what === 'no_eligible_slot' ? 1 : 100 }), { 'A:IX': `failed ${what}` });
  }
});

Deno.test('a fallback whose stock was won earlier in the pass ends lost, not waiting', () => {
  const l = new League(equalStakes(), [], ['B', 'A', 'C']).holds('A', 'K', 50).skipped('B').claim('B', 'TCOM').claim('A', 'IX', 'K').claim('A', 'TCOM', 'K');
  assertEquals(l.pass({ TCOM: 70, K: 50 }), { 'B:TCOM': 'won', 'A:IX': 'wait price', 'A:TCOM': 'lost waiver_order' });
});

Deno.test("A's first claim waits, A's second fills: B is no longer claim_ahead behind A", () => {
  const l = () => new League(equalStakes()).holds('A', 'K', 50).holds('A', 'J', 50).holds('B', 'Q', 50).claim('A', 'IX', 'K').claim('B', 'IX', 'Q');
  assertEquals(l().pass({ IX: 32, Q: 50 }), { 'A:IX': 'wait price', 'B:IX': 'wait claim_ahead' });
  const m = l();
  m.claim('A', 'TCOM', 'J');
  assertEquals(m.pass({ IX: 32, Q: 50, TCOM: 70, J: 50 }), { 'A:IX': 'lost waiver_order', 'B:IX': 'won', 'A:TCOM': 'won' });
});

/** Busy X, paid for by quiet Z. Z's slot takes up to $100, X costs $150, and the $100+ slot is taken by Y. */
const busyPaidByQuiet = (league: LeagueRow, slots: SlotRow[]) =>
  new League(league, slots).holds('A', 'Z', 50, slots.length ? 's0' : null).holds('A', 'Y', 200, slots.length ? 's1' : null);
const TWO_TIERS = [slot(0, [0, 100]), slot(1, [100.01, 500])];

Deno.test('one open place, the first choice fills it, the second has no sale and no price: ends failed roster_full in that pass, and its stock can be bought live', () => {
  const l = new League(budget(10_000, 2)).holds('A', 'K', 50).claim('A', 'AMD').claim('A', 'IX').claim('B', 'IX').placed();
  assertEquals(l.pass({ AMD: 150 }), { 'A:AMD': 'won', 'A:IX': 'failed roster_full', 'B:IX': 'wait price' }, 'no longer behind A');
  assertEquals(l.outcome('IX').detail, {}, 'the stand-in price is written nowhere');
  const alone = new League(budget(10_000, 1)).holds('A', 'K', 50).claim('A', 'IX');
  assertEquals(alone.pass({}), { 'A:IX': 'failed roster_full' }, 'nothing waits for IX, so nothing blocks it');
});

Deno.test('Equal stakes, no unspent proceeds and no never-filled slot, a claim with no sale and no price: ends failed no_proceeds', () => {
  const l = new League(equalStakes()).claim('A', 'IX').placed();
  assertEquals([l.pass({}), l.outcome('IX').detail], [{ 'A:IX': 'failed no_proceeds' }, {}]);
  assertEquals(new League(equalStakes()).skipped('A').claim('A', 'IX').pass({}), { 'A:IX': 'wait price' }, 'with a stake in line it waits');
});

Deno.test('roster_full or no_proceeds with an earlier claim of that manager waiting: waits as own_claim', () => {
  const full = new League(budget(10_000, 1)).holds('A', 'K', 50).claim('A', 'AMD', 'K').claim('A', 'IX');
  const broke = new League(equalStakes()).holds('A', 'K', 50).claim('A', 'AMD', 'K').claim('A', 'IX');
  for (const l of [full, broke]) {
    assertEquals(l.pass({}), { 'A:AMD': 'wait price', 'A:IX': 'wait own_claim' });
    assertEquals(l.pass({ IX: 20 }), { 'A:AMD': 'wait price', 'A:IX': 'wait own_claim' }, 'priced or not');
  }
});

Deno.test('a swap with no price never ends as roster_full or no_proceeds: its own sale makes the room and the money', () => {
  for (const league of [budget(10_000, 1), equalStakes(1)]) {
    assertEquals(new League(league).holds('A', 'K', 50).claim('A', 'IX', 'K').pass({}), { 'A:IX': 'wait price' });
  }
  // More stocks than places cannot come from the draft or a buy. These endings are for a claim with no sale only.
  assertEquals(new League(budget(10_000, 1)).holds('A', 'K', 50).holds('A', 'J', 50).claim('A', 'IX', 'K').pass({}), { 'A:IX': 'wait price' });
});

Deno.test('Equal stakes with price ranges, no money in line, no sale, the stock unpriced: no_eligible_slot at the stand-in price comes before no_proceeds and is ignored, so the claim WAITS', () => {
  // On purpose. The slot is judged first, and an unpriced stock's slot cannot be judged. Once it has a price it ends.
  const l = () => new League(equalStakes(2), [slot(0, [100, 200], null, 2)]).claim('A', 'IX');
  assertEquals(l().pass({}), { 'A:IX': 'wait price' });
  assertEquals([l().pass({ IX: 150 }), l().pass({ IX: 20 })], [{ 'A:IX': 'failed no_proceeds' }, { 'A:IX': 'failed no_eligible_slot' }]);
  assertEquals(new League(equalStakes(2), [slot(0, null, null, 2)]).claim('A', 'IX').pass({}), { 'A:IX': 'failed no_proceeds' }, 'with an any-price slot the money is reached');
});

/** Equal stakes with these slots. X is a tech stock, and has no price. */
const techBuy = (slots: SlotRow[]) => {
  const l = new League(equalStakes(3), slots);
  l.eligibility = new Map([['X', new Set(['tech'])], ['K', new Set(['health'])], ['AMD', new Set(['tech'])]]);
  return l;
};

Deno.test('an unpriced buy whose category no free slot takes: ends failed no_eligible_slot, with no sale and with one, and names no price', () => {
  const none = techBuy([slot(0, null, 'health'), slot(1, [5, 100], 'energy')]).skipped('A').skipped('A').claim('A', 'X').claim('B', 'X').placed();
  none.skipped('B').skipped('B');
  assertEquals(none.pass({}), { 'A:X': 'failed no_eligible_slot', 'B:X': 'failed no_eligible_slot' }, 'nothing waits for X, so nothing blocks it');
  const { open_slots, ...rest } = none.outcome('X').detail as { open_slots: Array<{ slot_id: string }> };
  assertEquals([open_slots.map((s) => s.slot_id), rest], [['s0', 's1'], {}], 'the stand-in price is not in it');
  // With a sale: the slot K leaves is free in the try, and is of another category too.
  const sale = () => techBuy([slot(0, null, 'health'), slot(1, null, 'energy')]).holds('A', 'K', 50, 's0').skipped('A').claim('A', 'X', 'K').placed();
  for (const prices of [{}, { K: 60 }] as Array<Record<string, number>>) {
    const l = sale();
    assertEquals([l.pass(prices), 'price' in l.outcome('X').detail], [{ 'A:X': 'failed no_eligible_slot' }, false]);
  }
});

Deno.test('an unpriced buy waits while one free slot could take it: its category at another price, or any category', () => {
  for (const could of [slot(1, [100, 200], 'tech'), slot(1, [100, 200]), slot(1, null, 'tech')]) {
    const l = techBuy([slot(0, null, 'health'), could]).skipped('A').skipped('A').claim('A', 'X');
    assertEquals(l.pass({}), { 'A:X': 'wait price' }, JSON.stringify(could));
  }
  const freed = techBuy([slot(0, [100, 200], 'tech'), slot(1, null, 'health')]).holds('A', 'K', 150, 's0').skipped('A').claim('A', 'X', 'K');
  assertEquals(freed.pass({}), { 'A:X': 'wait price' }, 'the slot its own sale frees');
});

Deno.test('an unpriced buy of the wrong category behind an earlier waiting claim of that manager: waits as own_claim', () => {
  const l = techBuy([slot(0, null, 'health'), slot(1, [100, 200], 'tech')]).skipped('A').holds('A', 'K', 150, 's1').claim('A', 'AMD', 'K').claim('A', 'X');
  assertEquals(l.pass({}), { 'A:AMD': 'wait price', 'A:X': 'wait own_claim' });
});

Deno.test('a stock whose categories were not read (not an empty set: no entry) is not judged by them: it waits', () => {
  const l = techBuy([slot(0, [100, 200], 'health')]).skipped('A').claim('A', 'NEW');
  assertEquals(l.pass({}), { 'A:NEW': 'wait price' });
  l.eligibility.set('NEW', new Set());
  assertEquals(l.pass({}), { 'A:NEW': 'failed no_eligible_slot' }, 'read, and it has none');
});

Deno.test('PROPERTY: an unpriced buy ends as no_eligible_slot exactly when no price, of it or of its sale, could give it a slot', () => {
  let ended = 0, withSale = 0, left = 0;
  for (let i = 0; i < 30_000; i++) {
    const seed = 71_000_000 + i, r = rng(seed ^ 0x1f123bb5);
    const { input } = i % 2 ? roomyLeague(seed) : randomLeague(seed);
    if (!input.slots.length || !input.claims.length) continue;
    const prices = new Map([...input.prices].filter(() => r() < 0.5));
    const res = planLeague({ ...input, pass: 'wait', rule: 'today', prices });
    assert(res.kind === 'plan');
    const grid = [...new Set([0.01, 1, 20, 75, 150, 400, 9_999, 50_000, ...input.slots.flatMap((s) => [s.price_min, s.price_max]).filter((p) => Number(p) > 0).map(Number)])];
    const won = new Set(res.plan.outcomes.filter((o) => o.status === 'won').map((o) => o.claim_id));
    for (const o of res.plan.outcomes) {
      const c = input.claims.find((x) => x.id === o.claim_id)!;
      const ends = o.status === 'failed' && o.reason === 'no_eligible_slot';
      if (prices.has(c.symbol) || !(ends || o.why === 'price')) continue;
      // The manager's position as the walk reached this claim: their claims are taken in their own order.
      let trades = input.trades, n = 1000;
      const ctx = { ...input, createdAt: new Date(input.nowMs).toISOString() };
      for (const e of input.claims.filter((x) => x.user_id === c.user_id && won.has(x.id) && x.claim_order < c.claim_order).sort((a, b) => a.claim_order - b.claim_order)) {
        const s = simulateClaim(ctx, e, trades, prices, n);
        assert(s.ok);
        trades = s.trades;
        n += 2;
      }
      const answers = grid.flatMap((p) => (c.sell_symbol ? [0.01, 100, 5_000] : [1]).map((q) => {
        const s = simulateClaim(ctx, c, trades, new Map([[c.symbol, p], ...(c.sell_symbol ? [[c.sell_symbol, q] as const] : [])]), n);
        return s.ok ? 'fills' : s.reason;
      }));
      const never = answers.every((a) => a === 'no_eligible_slot');
      assertEquals(ends, never, `seed ${seed}: ${JSON.stringify({ c, answers: [...new Set(answers)], slots: input.slots, mine: [...input.eligibility.get(c.symbol)!] })}`);
      if (!ends) left++;
      else {
        assert(!('price' in o.detail), 'no stand-in price');
        ended++;
        if (c.sell_symbol) withSale++;
      }
    }
  }
  console.log(`unpriced buys in leagues with slots: ${ended} ended (${withSale} with a sale), ${left} wait for the price`);
  assert(withSale > 100 && ended - withSale > 100 && left > 1000);
});

Deno.test('busy X paid by quiet Z, X fits no slot even with Z sold: ends failed no_eligible_slot at once, and X can be bought live', () => {
  const l = busyPaidByQuiet(tiers(2), TWO_TIERS).claim('A', 'X', 'Z').claim('B', 'X').placed();
  assertEquals(l.pass({ X: 150 }), { 'A:X': 'failed no_eligible_slot', 'B:X': 'won' }, 'nothing is left waiting for X, so nothing blocks it');
  assertEquals([l.outcome('X').detail.price, l.last.steps.length], [150, 1]);
});

Deno.test('the same with an earlier claim of that manager waiting: waits', () => {
  const l = busyPaidByQuiet(tiers(2), TWO_TIERS).claim('A', 'IX', 'Y').claim('A', 'X', 'Z');
  assertEquals(l.pass({ X: 150 }), { 'A:IX': 'wait price', 'A:X': 'wait own_claim' });
  assertEquals(l.pass({ X: 150, IX: 20, Y: 210 }), { 'A:IX': 'failed no_eligible_slot', 'A:X': 'failed no_eligible_slot' }, 'then it ends');
});

Deno.test('the same in a budget league where only the money is short: waits', () => {
  assertEquals(busyPaidByQuiet(budget(300), []).claim('A', 'X', 'Z').pass({ X: 150 }), { 'A:X': 'wait price' });
});

Deno.test('X has no price and fits no slot at the stand-in: waits', () => {
  const l = new League(tiers(2), [slot(0, [100, 200]), slot(1, [100, 200])]).holds('A', 'Z', 150, 's0');
  assertEquals(l.claim('A', 'X', 'Z').pass({ Z: 160 }), { 'A:X': 'wait price' });
});

Deno.test('a first choice lost to another manager no longer holds back the claims after it', () => {
  // A budget with no saved price for IX: while IX waited, AMD (no sale) would have to wait too.
  const l = new League(budget(1000)).holds('A', 'K', 50).holds('A', 'J', 50).holds('B', 'Q', 50).claim('A', 'IX', 'K').claim('A', 'TCOM', 'J').claim('A', 'AMD').claim('B', 'IX', 'Q');
  assertEquals(l.pass({ IX: 32, Q: 50, TCOM: 65, J: 70, AMD: 80 }), { 'A:IX': 'lost waiver_order', 'A:TCOM': 'won', 'A:AMD': 'won', 'B:IX': 'won' });
});

Deno.test("the five, on their own: one more stock held, or an older sale's money spent, is not the same position", () => {
  const plain = new League(tiers(6)).holds('A', 'K', 50).claim('A', 'IX').claim('A', 'TCOM');
  assertEquals(later(plain, { TCOM: 70 }), 'wait own_claim', 'no slots and no money to compare: the roster alone says it');
  // A swap whose buy does not name its sale takes the OLDEST unspent sale's money.
  const l = new League(equalStakes()).holds('A', 'OLD', 50).holds('A', 'J', 50).trade('A', 'sell', 'OLD', 60, 20).claim('A', 'TCOM', 'J');
  const before = l.input({}), swapped = (funded_by_trade_id: string | null) =>
    ({ ...before, trades: [...new League(equalStakes()).trade('A', 'sell', 'OLD', 60, 20).trade('A', 'sell', 'J', 55, 20).trade('A', 'buy', 'TCOM', 70, 10, { funded_by_trade_id }).trades] });
  assertEquals([leavesTheSame(l.claims[0], before, swapped('t1')), leavesTheSame(l.claims[0], before, swapped(null))], [true, false]);
});

Deno.test('the $1.00 stand-in is never written to a step, an outcome or a fill', () => {
  let waits = 0, ended = 0;
  for (let seed = 0; seed < 3000; seed++) {
    const { input } = randomLeague(seed);
    const prices = new Map([...input.prices].filter((_, i) => (seed + i) % 3 !== 0));
    const facts = new Map([...prices.keys()].map((s) => [s, { source: 'last_trade', atMs: OPEN } as PriceFact]));
    const r = planLeague({ ...input, pass: 'wait', rule: 'today', prices, facts });
    assert(r.kind === 'plan');
    const priceOf = (s: string) => Math.round(prices.get(s)! * 100) / 100;
    const claim = (id: string) => input.claims.find((c) => c.id === id)!;
    for (const s of r.plan.steps) assertEquals(s.price, priceOf(s.action === 'buy' ? claim(s.claim_id).symbol : claim(s.claim_id).sell_symbol!), `seed ${seed}`);
    for (const o of r.plan.outcomes) {
      if (o.status === 'wait') { waits++; assertEquals(o.detail, {}); }
      if ('price' in o.detail) assertEquals(o.detail.price, priceOf(claim(o.claim_id).symbol), `seed ${seed}`);
      if (o.status === 'failed' && !prices.has(claim(o.claim_id).symbol)) { ended++; assert(!('price' in o.detail), `seed ${seed}: ${JSON.stringify(o)}`); }
    }
  }
  assert(waits > 1000 && ended > 200, `${waits} waited, ${ended} ended with no price`);
});

// ---- 6 to 10, 15 -----------------------------------------------------------------------------------

Deno.test('a cash claim behind a claim waiting on its sale price waits as claim_ahead; it runs once the claim ahead fails', () => {
  const l = new League(budget(100)).holds('A', 'K', 50).claim('A', 'IX', 'K').claim('B', 'IX');
  assertEquals(l.pass({ IX: 90 }), { 'A:IX': 'wait price', 'B:IX': 'wait claim_ahead' });
  assertEquals(l.pass({ IX: 90, K: 10 }), { 'A:IX': 'failed over_budget', 'B:IX': 'won' });
});

Deno.test('a carried claim is an ordinary claim at the next opening: the waiver order at that run decides, either way round', () => {
  for (const [order, winner] of [[['A', 'B'], 'A'], [['B', 'A'], 'B']] as const) {
    const l = new League(budget(10_000)).claim('A', 'IX');
    assertEquals(l.pass({}), { 'A:IX': 'wait price' });
    l.claims = l.claims.map((c) => ({ ...c, stage: 'queued', waiting_since: null })); // the carry
    l.claim('B', 'IX');
    l.order = order.map((user_id, i) => ({ user_id, position: i + 1 }));
    const got = l.pass({ IX: 32 }, { pass: 'open', rule: 'opening_print' });
    assertEquals(got[`${winner}:IX`], 'won');
  }
});

Deno.test("wait pass: the sale is no longer held -> the claim fails with the buy path's reason, not stuck waiting", () => {
  const l = new League(budget(10_000)).holds('A', 'K', 50).claim('A', 'IX', 'K');
  l.pass({});
  l.trade('A', 'sell', 'K', 55);
  assertEquals(l.pass({ IX: 32, K: 55 }), { 'A:IX': 'failed not_owned' });
});

Deno.test('the evening open pass does not hold the league: a busy claim fills in the pass that leaves a quiet one waiting', () => {
  const l = new League(budget(10_000)).claim('A', 'IX').claim('B', 'NVDA');
  const evening: Partial<PlanInput> = { pass: 'open', rule: 'night', nowMs: OPEN + 1_000 };
  assertEquals(l.pass({ NVDA: 187.2 }, evening), { 'A:IX': 'wait price', 'B:NVDA': 'won' });
  assertEquals(new League(budget(10_000)).claim('A', 'IX').pass({}, { ...evening, fetchFailed: new Set(['IX']) }), { 'A:IX': 'wait price' });
});

Deno.test('a fill records where its prices came from, and when', () => {
  const l = new League(budget(10_000)).holds('A', 'K', 50).claim('A', 'IX', 'K').claim('B', 'NVDA').placed();
  l.pass({ IX: 32, K: 50, NVDA: 180 }, {
    facts: new Map<string, PriceFact>([['IX', { source: 'sip_bar_close', atMs: OPEN }], ['K', { source: 'midpoint', atMs: null }], ['NVDA', { source: 'bar_open', atMs: OPEN }]]),
  });
  const { position: _p, ...mine } = l.outcome('IX').detail;
  assertEquals(mine, { price_source: 'sip_bar_close', priced_at: '2026-12-14T14:30:00.000Z', sell_price_source: 'midpoint', sell_priced_at: null });
  assertEquals(Object.keys(l.outcome('NVDA', 'B').detail).sort(), ['position', 'price_source', 'priced_at']);
});

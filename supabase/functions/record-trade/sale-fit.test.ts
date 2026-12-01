// Hermetic tests for the preview's sale fit (sale-fit.ts): the answer per held stock in price-tier,
// category (incl. a legacy unattributed holding and a stock in two categories), slotted per-slot
// (fixed_notional) and slot-less leagues; and, for EVERY case, the cross-check that makes this one
// source of truth: the claims run itself (claims-run/plan.ts planLeague), given a claim on the
// named stock paid by that sale at that price, fills exactly when `fits` is true and otherwise
// fails no_eligible_slot.
//   deno test supabase/functions/record-trade/sale-fit.test.ts
import { assert, assertEquals } from 'jsr:@std/assert';
import type { DraftRow, LeagueRow, LedgerState, SlotRow } from './commit.ts';
import type { TradeRow } from '../_shared/draft-validation.ts';
import { saleFit } from './sale-fit.ts';
import { planLeague } from '../claims-run/plan.ts';

const A = 'aaaaaaaa-0000-4000-8000-000000000001';
const B = 'bbbbbbbb-0000-4000-8000-000000000002';
const TECH = 'cat-tech';
const ENERGY = 'cat-energy';
const NOW = '2026-12-14T14:30:30Z';

const league = (over: Partial<LeagueRow> = {}): LeagueRow => ({
  draft_status: 'completed', season_status: 'active', stake_mode: 'budget_cap',
  budget_amount: 1_000_000, notional_per_slot: null, num_rounds: 3, allow_undraftable: false, ...over,
});
const slot = (id: string, i: number, min: number | null, max: number | null, cat: string | null = null, count = 1): SlotRow => ({
  id, slot_index: i, slot_count: count, price_min: min, price_max: max, category_id: cat,
});
const pick = (id: string, user: string, symbol: string, price: number, slotId: string | null, n = 1): DraftRow => ({
  id, user_id: user, symbol, entry_price: price, quantity: 1, pick_number: n, slot_id: slotId,
});

const TIERS = [slot('lo', 0, 0, 200), slot('mid', 1, 200, 500), slot('hi', 2, 500, null)];
const tierPicks = [
  pick('d1', A, 'AAA', 100, 'lo', 1),
  pick('d2', A, 'BBB', 300, 'mid', 2),
  pick('d3', A, 'CCC', 900, 'hi', 3),
  pick('d4', B, 'ZZZ', 120, 'lo', 4), // someone else's: never A's answer
];

function state(over: Partial<LedgerState> = {}): LedgerState {
  return {
    league: league(), picks: tierPicks, trades: [], slots: TIERS,
    eligibleCategories: new Set(), ...over,
  };
}

/** The claims run, asked about one claim: A claims `target` at `price`, paid by selling `sell`. */
function runJudges(s: LedgerState, target: string, price: number, sell: string): { status: string; reason: string | null } {
  const r = planLeague({
    runDate: '2026-12-14', sessionOpenMs: Date.parse('2026-12-14T14:30:00Z'), nowMs: Date.parse(NOW),
    league: s.league, seasonEnd: null, picks: s.picks, trades: s.trades, slots: s.slots ?? [],
    claims: [{
      id: '00000000-0000-4000-8000-000000000099', user_id: A, symbol: target, sell_symbol: sell,
      funded_by: 'sale', run_date: '2026-12-14', placed_at: '2026-12-12T22:00:00Z', claim_order: 1,
    }],
    order: [{ user_id: A, position: 1 }, { user_id: B, position: 2 }],
    // The sale's price is arbitrary on purpose: it cannot move a slot.
    prices: new Map([[target, price], [sell, 37.5]]),
    draftable: new Set([target]),
    eligibility: new Map([[target, s.eligibleCategories]]),
    heldEligibility: s.heldEligibility,
  });
  assert(r.kind === 'plan');
  const o = r.plan.outcomes[0];
  return { status: o.status, reason: o.reason };
}

/** saleFit's answer, checked held stock by held stock against the run. Returns the answer. */
function fitsCheckedAgainstRun(s: LedgerState, target: string, price: number) {
  const answer = saleFit(s, A, price, NOW);
  assert(answer !== null);
  for (const { symbol, fits } of answer) {
    const run = runJudges(s, target, price, symbol);
    if (fits) assertEquals(run, { status: 'won', reason: null }, `${symbol}: fits, so the run must fill`);
    else assertEquals(run, { status: 'failed', reason: 'no_eligible_slot' }, `${symbol}: no fit, so the run must refuse the slot`);
  }
  return Object.fromEntries(answer.map((e) => [e.symbol, e.fits]));
}

Deno.test('price tiers, every slot full: only the sale in the named stock\'s tier makes room', () => {
  assertEquals(fitsCheckedAgainstRun(state(), 'NEW', 250), { AAA: false, BBB: true, CCC: false });
  assertEquals(fitsCheckedAgainstRun(state(), 'NEW', 50), { AAA: true, BBB: false, CCC: false });
  assertEquals(fitsCheckedAgainstRun(state(), 'NEW', 5000), { AAA: false, BBB: false, CCC: true });
});

Deno.test('price tiers: one entry per HELD stock, sorted, only the caller\'s, never a sold one', () => {
  const trades: TradeRow[] = [
    { id: 't1', user_id: A, symbol: 'AAA', action: 'sell', quantity: 1, price: 110, created_at: '2026-12-01T15:00:00Z' },
    { id: 't2', user_id: A, symbol: 'DDD', action: 'buy', quantity: 1, price: 150, created_at: '2026-12-01T15:01:00Z', slot_id: 'lo' },
  ];
  const answer = saleFit(state({ trades }), A, 50, NOW);
  assertEquals(answer?.map((e) => e.symbol), ['BBB', 'CCC', 'DDD']);
  assertEquals(fitsCheckedAgainstRun(state({ trades }), 'NEW', 50), { BBB: false, CCC: false, DDD: true });
});

Deno.test('price tiers, a free slot already takes it: every sale "makes room" (the run fills either way)', () => {
  const picks = tierPicks.filter((p) => p.id !== 'd2'); // the $200–$500 slot is free
  assertEquals(fitsCheckedAgainstRun(state({ picks }), 'NEW', 250), { AAA: true, CCC: true });
});

Deno.test('the price is rounded to cents once, as the run rounds its fill', () => {
  // 200.004 rounds to 200.00, the boundary both $0–$200 and $200–$500 accept (inclusive). Unrounded,
  // it would be over $200 and selling AAA would not make room; the run says it does, and so does this.
  assertEquals(fitsCheckedAgainstRun(state(), 'NEW', 200.004), { AAA: true, BBB: true, CCC: false });
});

Deno.test('category league: the category slot\'s holder fits only for a stock in that category; flex always', () => {
  const slots = [slot('tech', 0, null, null, TECH), slot('energy', 1, null, null, ENERGY), slot('flex', 2, null, null, null)];
  const picks = [pick('d1', A, 'MSFT', 400, 'tech', 1), pick('d2', A, 'XOM', 110, 'energy', 2), pick('d3', A, 'KO', 60, 'flex', 3)];
  const tech = state({ slots, picks, eligibleCategories: new Set([TECH]) });
  assertEquals(fitsCheckedAgainstRun(tech, 'AAPL', 190), { KO: true, MSFT: true, XOM: false });
  const unclassified = state({ slots, picks, eligibleCategories: new Set() });
  assertEquals(fitsCheckedAgainstRun(unclassified, 'ODD', 12), { KO: true, MSFT: false, XOM: false });
  // A stock eligible for two categories fits both of their slots (and flex).
  const both = state({ slots, picks, eligibleCategories: new Set([TECH, ENERGY]) });
  assertEquals(fitsCheckedAgainstRun(both, 'DUAL', 75), { KO: true, MSFT: true, XOM: true });
});

Deno.test('category league: a LEGACY (unattributed) holding is placed by heldEligibility, as the buy and the run place it', () => {
  const slots = [slot('tech', 0, null, null, TECH), slot('energy', 1, null, null, ENERGY)];
  // No slot_id on either: placed at read time by entry price + category.
  const picks = [pick('d1', A, 'MSFT', 400, null, 1), pick('d2', A, 'XOM', 110, null, 2)];
  const heldEligibility = new Map([['MSFT', new Set([TECH])], ['XOM', new Set([ENERGY])]]);
  const s = state({ slots, picks, heldEligibility, eligibleCategories: new Set([ENERGY]) });
  assertEquals(fitsCheckedAgainstRun(s, 'CVX', 150), { MSFT: false, XOM: true });
});

Deno.test('a held stock no slot accepts (a legacy overflow) frees nothing when sold', () => {
  // Two stocks attributed to the one $0–$200 slot (overflow): selling either leaves it full.
  const slots = [slot('lo', 0, 0, 200), slot('hi', 1, 200, null)];
  const picks = [pick('d1', A, 'AAA', 100, 'lo', 1), pick('d2', A, 'BBB', 150, 'lo', 2), pick('d3', A, 'CCC', 900, 'hi', 3)];
  assertEquals(fitsCheckedAgainstRun(state({ slots, picks }), 'NEW', 50), { AAA: false, BBB: false, CCC: false });
});

Deno.test('per-slot (fixed_notional) league with tier slots: computed, and the run reinvests that sale', () => {
  const s = state({ league: league({ stake_mode: 'fixed_notional', budget_amount: null, notional_per_slot: 1000 }) });
  assertEquals(fitsCheckedAgainstRun(s, 'NEW', 250), { AAA: false, BBB: true, CCC: false });
});

Deno.test('per-slot: a fractional residual (a position that rounds to 0 at 6 dp) cannot pay; one that leaves 4e-7 keeps its slot', () => {
  const pl = league({ stake_mode: 'fixed_notional', budget_amount: null, notional_per_slot: 1000 });
  // AAA: 1.0000004 bought, 1 sold earlier -> 4e-7 left: held (> 1e-9) but the drop refuses it (rounds to 0).
  const picks = [pick('d1', A, 'AAA', 100, 'lo', 1), pick('d2', A, 'BBB', 300, 'mid', 2), pick('d3', A, 'CCC', 900, 'hi', 3)];
  const trades: TradeRow[] = [
    { id: 't1', user_id: A, symbol: 'AAA', action: 'buy', quantity: 0.0000004, price: 100, created_at: '2026-12-01T15:00:00Z', slot_id: 'lo' },
  ];
  const s = state({ league: pl, picks: picks.map((p) => p.id === 'd1' ? { ...p, quantity: 1 } : p), trades: [
    ...trades,
    { id: 't0', user_id: A, symbol: 'AAA', action: 'sell', quantity: 1, price: 110, created_at: '2026-11-30T15:00:00Z' },
  ] });
  const answer = saleFit(s, A, 50, NOW);
  assertEquals(answer?.find((e) => e.symbol === 'AAA'), { symbol: 'AAA', fits: false });
  assertEquals(runJudges(s, 'NEW', 50, 'AAA'), { status: 'failed', reason: 'not_owned' });
  // 1.0000004 held: the drop sells 1 (6 dp), and the 4e-7 left is still held: it keeps its slot AND its
  // roster place, so the run refuses (roster_full, checked before the slot) and this says it cannot pay.
  const keep = state({ league: pl, picks: picks.map((p) => p.id === 'd1' ? { ...p, quantity: 1.0000004 } : p) });
  assertEquals(saleFit(keep, A, 50, NOW)?.find((e) => e.symbol === 'AAA'), { symbol: 'AAA', fits: false });
  assertEquals(runJudges(keep, 'NEW', 50, 'AAA').status, 'failed');
});

Deno.test('no slots: null (budget/cash and slot-less per-slot leagues), whatever is held', () => {
  assertEquals(saleFit(state({ slots: [] }), A, 250, NOW), null);
  assertEquals(saleFit(state({ slots: null }), A, 250, NOW), null);
  const perSlot = state({ slots: [], league: league({ stake_mode: 'fixed_notional', notional_per_slot: 1000 }) });
  assertEquals(saleFit(perSlot, A, 250, NOW), null);
});

Deno.test('nothing held: an empty list, not null (the league has slots)', () => {
  assertEquals(saleFit(state({ picks: tierPicks.filter((p) => p.user_id !== A) }), A, 250, NOW), []);
});

Deno.test('pure: the ledger it was given is not changed', () => {
  const s = state();
  const before = JSON.stringify(s.trades);
  saleFit(s, A, 250, NOW);
  assertEquals(JSON.stringify(s.trades), before);
});

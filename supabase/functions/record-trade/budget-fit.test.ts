// Hermetic tests for the preview's budget fit (budget-fit.ts), each answer cross-checked against the
// claims run itself (claims-run/plan.ts planLeague): a claim, at the same two prices, fills exactly
// when budget_fit is true and fails over_budget exactly when it is false. Cash-paid and sale-paid, at
// and around the limit, with rounding, in a budget league with and without tier slots.
//   deno test supabase/functions/record-trade/budget-fit.test.ts
import { assert, assertEquals } from 'jsr:@std/assert';
import type { DraftRow, LeagueRow, LedgerState, SlotRow } from './commit.ts';
import { budgetFit } from './budget-fit.ts';
import { planLeague } from '../claims-run/plan.ts';

const A = 'aaaaaaaa-0000-4000-8000-000000000001';
const B = 'bbbbbbbb-0000-4000-8000-000000000002';
const NOW = '2026-12-14T14:30:30Z';

const league = (over: Partial<LeagueRow> = {}): LeagueRow => ({
  draft_status: 'completed', season_status: 'active', stake_mode: 'budget_cap',
  budget_amount: 300, notional_per_slot: null, num_rounds: 3, allow_undraftable: false, ...over,
});
const pick = (id: string, user: string, symbol: string, price: number, slotId: string | null = null, n = 1): DraftRow => ({
  id, user_id: user, symbol, entry_price: price, quantity: 1, pick_number: n, slot_id: slotId,
});
// A holds AAA ($100) and BBB ($100): $200 of a $300 budget spent, one roster place free.
const picks = [pick('d1', A, 'AAA', 100, null, 1), pick('d2', A, 'BBB', 100, null, 2), pick('d3', B, 'ZZZ', 50, null, 3)];
const state = (over: Partial<LedgerState> = {}): LedgerState => ({
  league: league(), picks, trades: [], slots: [], eligibleCategories: new Set(), ...over,
});

function runJudges(s: LedgerState, price: number, sell: { symbol: string; price: number } | null) {
  const r = planLeague({
    runDate: '2026-12-14', sessionOpenMs: Date.parse('2026-12-14T14:30:00Z'), nowMs: Date.parse(NOW),
    league: s.league, seasonEnd: null, picks: s.picks, trades: s.trades, slots: s.slots ?? [],
    claims: [{
      id: '00000000-0000-4000-8000-000000000099', user_id: A, symbol: 'NEW', sell_symbol: sell?.symbol ?? null,
      funded_by: sell ? 'sale' : 'cash', run_date: '2026-12-14', placed_at: '2026-12-12T22:00:00Z', claim_order: 1,
    }],
    order: [{ user_id: A, position: 1 }, { user_id: B, position: 2 }],
    prices: new Map([['NEW', price], ...(sell ? [[sell.symbol, sell.price] as [string, number]] : [])]),
    draftable: new Set(['NEW']),
    eligibility: new Map([['NEW', new Set<string>()]]),
  });
  assert(r.kind === 'plan');
  return { status: r.plan.outcomes[0].status, reason: r.plan.outcomes[0].reason };
}

/** budgetFit's answer, checked against the run. */
function checked(s: LedgerState, price: number, sell: { symbol: string; price: number } | null): boolean {
  const a = budgetFit(s, A, 'NEW', price, sell, NOW);
  assert(a.ok && a.fits !== null, JSON.stringify(a));
  const run = runJudges(s, price, sell);
  if (a.fits) assertEquals(run, { status: 'won', reason: null }, `fits at ${price}, so the run must fill`);
  else assertEquals(run, { status: 'failed', reason: 'over_budget' }, `no fit at ${price}, so the run must refuse over_budget`);
  return a.fits;
}

Deno.test('fits', () => {
  assertEquals(checked(state(), 40, null), true);
  assertEquals(checked(state(), 210, { symbol: 'AAA', price: 110 }), true);
});

Deno.test('over', () => {
  assertEquals(checked(state(), 100.01, null), false); // a cent over
  assertEquals(checked(state(), 500, { symbol: 'AAA', price: 110 }), false);
});

Deno.test('exactly at the limit', () => {
  assertEquals(checked(state(), 100, null), true); // 200 + 100 = 300: exactly the budget
  assertEquals(checked(state(), 210, { symbol: 'AAA', price: 110 }), true); // 200 - 110 + 210 = 300
});

Deno.test('sale-paid: the sale\'s proceeds at its price are credited back, as the run credits them', () => {
  // Selling AAA at $110: spent 200 - 110 = 90, so up to $210 fits.
  assertEquals(checked(state(), 210, { symbol: 'AAA', price: 110 }), true);
  assertEquals(checked(state(), 210.01, { symbol: 'AAA', price: 110 }), false);
  // A sale at a loss credits less: at $60, up to $160.
  assertEquals(checked(state(), 160, { symbol: 'BBB', price: 60 }), true);
  assertEquals(checked(state(), 160.01, { symbol: 'BBB', price: 60 }), false);
});

Deno.test('both prices are rounded to cents once, as the run rounds its fills', () => {
  // 109.996 -> 110.00 and 210.004 -> 210.00: fits (unrounded it would be 0.008 over).
  assertEquals(checked(state(), 210.004, { symbol: 'AAA', price: 109.996 }), true);
});

Deno.test('a budget league WITH tier slots: the money rule is judged the same way (the slot fits here)', () => {
  const slots: SlotRow[] = [{ id: 'lo', slot_index: 0, slot_count: 3, price_min: 0, price_max: 1000, category_id: null }];
  const tiered = state({ slots, picks: [pick('d1', A, 'AAA', 100, 'lo', 1), pick('d2', A, 'BBB', 100, 'lo', 2)] });
  assertEquals(checked(tiered, 210, { symbol: 'AAA', price: 110 }), true);
  assertEquals(checked(tiered, 210.01, { symbol: 'AAA', price: 110 }), false);
});

Deno.test('money only: a claim that fits the budget is true even where the run refuses for another reason', () => {
  // Roster full (num_rounds 2) and cash-paid: the budget fits; the run refuses roster_full, not over_budget.
  const full = state({ league: league({ num_rounds: 2 }) });
  assertEquals(budgetFit(full, A, 'NEW', 50, null, NOW), { ok: true, fits: true });
  assertEquals(runJudges(full, 50, null).reason, 'roster_full');
});

Deno.test('not a budget league → null (price tiers, per-slot, legacy), and ONLY there', () => {
  for (const stake_mode of ['price_tiers', 'fixed_notional', null]) {
    assertEquals(budgetFit(state({ league: league({ stake_mode }) }), A, 'NEW', 100, null, NOW), { ok: true, fits: null });
  }
  // In a budget league every answer is a boolean or a refusal, never null: across the limit, cash and sale.
  for (const price of [0.01, 99.99, 100, 100.01, 1e9]) {
    for (const sell of [null, { symbol: 'AAA', price: 110 }, { symbol: 'ZZZ', price: 1 }]) {
      const a = budgetFit(state(), A, 'NEW', price, sell, NOW);
      assert(!(a.ok && a.fits === null), `null in a budget league at ${price} / ${JSON.stringify(sell)}`);
    }
  }
});

Deno.test('the isolated ledger answers only money: a stock another manager holds gets a budget answer, and a negative spend is exact', () => {
  // ZZZ is B's: the buy would refuse symbol_owned, which would describe B's holdings. Money only here.
  assertEquals(budgetFit(state(), A, 'ZZZ', 100, null, NOW), { ok: true, fits: true });
  assertEquals(budgetFit(state(), A, 'ZZZ', 100.01, null, NOW), { ok: true, fits: false });
  // A spend that is negative (sales above cost) is carried exactly too.
  const profit = state({ trades: [{ id: 't1', user_id: A, symbol: 'AAA', action: 'sell', quantity: 1, price: 400, created_at: '2026-12-01T15:00:00Z' }] });
  // spent 200 - 400 = -200, so a buy up to $500 fits ($300 budget) and a cent more does not.
  assertEquals(checked(profit, 500, null), true);
  assertEquals(checked(profit, 500.01, null), false);
});

Deno.test('a sale of a stock the caller does not hold: the sell\'s own refusal, as the run fails it', () => {
  assertEquals(budgetFit(state(), A, 'NEW', 100, { symbol: 'ZZZ', price: 50 }, NOW), { ok: false, reason: 'not_owned' });
  assertEquals(runJudges(state(), 100, { symbol: 'ZZZ', price: 50 }), { status: 'failed', reason: 'not_owned' });
});

Deno.test('pure: the ledger it was given is not changed', () => {
  const s = state();
  const before = JSON.stringify(s.trades);
  budgetFit(s, A, 'NEW', 100, { symbol: 'AAA', price: 110 }, NOW);
  assertEquals(JSON.stringify(s.trades), before);
});

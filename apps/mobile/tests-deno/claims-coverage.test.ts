/**
 * PARITY: the app's covering-drops rule (lib/claims/coverage.ts) against the SERVER's budgetFit()
 * (supabase/functions/record-trade/budget-fit.ts), the rule record-trade's budget_fit answers at review.
 *
 *   cd apps/mobile/tests-deno && deno test .
 *
 * Giorgio picked B (2026-12-01): a budget league lists ONLY the drops that would cover the claim. The list is the app's own arithmetic; the
 * review asks the server. They are one rule, and THIS TEST FAILS THE BUILD if they ever differ: every case runs the SAME ledger through the
 * app's path (the portfolio ledger -> raw cash spent and net holdings -> dropsThatCover) and through budgetFit(), and demands the same yes or
 * no for every drop. The grid covers cents rounding at both prices, fractional positions, the limit to the cent, a $0 cap, losses and gains.
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { budgetFit } from '../../../supabase/functions/record-trade/budget-fit.ts';
import type { DraftRow, LeagueRow, LedgerState } from '../../../supabase/functions/record-trade/commit.ts';
import { userCashSpent, userNetHoldings } from '../../../supabase/functions/_shared/draft-validation.ts';
import { dropsThatCover, usableClose } from '../lib/claims/coverage.ts';
import { eligibleSales, fundingKey, type EligibleInput } from '../lib/claims/composer.ts';
import { effectiveBudgetCap, userCashSpentRawFromLedger } from '../lib/money/budgetFigures.ts';
import { myHoldingsFromLedger } from '../lib/money/portfolioModel.ts';
import type { LedgerActivityRow, PortfolioLedger } from '../lib/money/portfolioLedger.ts';

const ME = 'aaaaaaaa-0000-4000-8000-000000000001';
const OTHER = 'bbbbbbbb-0000-4000-8000-000000000002';
const NOW = '2026-12-14T14:30:30Z';

interface Row { kind: 'draft' | 'buy' | 'sell'; symbol: string; price: number; quantity: number; user?: string }

const league = (budget: number | null): LeagueRow => ({
  draft_status: 'completed', season_status: 'active', stake_mode: 'budget_cap',
  budget_amount: budget, notional_per_slot: null, num_rounds: 8, allow_undraftable: false,
});

/** The same rows, as the server holds them and as the app's portfolio ledger holds them. */
function build(rows: readonly Row[], budget: number | null): { state: LedgerState; ledger: PortfolioLedger } {
  const picks: DraftRow[] = [];
  const trades: LedgerState['trades'] = [];
  const activity: LedgerActivityRow[] = [];
  rows.forEach((r, i) => {
    const user = r.user ?? ME;
    const at = `2026-11-0${(i % 8) + 1}T15:00:00Z`;
    if (r.kind === 'draft') {
      picks.push({ id: `d${i}`, user_id: user, symbol: r.symbol, entry_price: r.price, quantity: r.quantity, pick_number: i + 1, slot_id: null });
      activity.push({ kind: 'draft', user_id: user, symbol: r.symbol, action: 'draft', quantity: r.quantity, round: i + 1, pick_number: i + 1, occurred_at: at, total_value: r.price * r.quantity, price: r.price });
    } else {
      trades.push({ id: `t${i}`, user_id: user, symbol: r.symbol, action: r.kind, quantity: r.quantity, price: r.price, total_value: r.price * r.quantity, created_at: at, funded_by_trade_id: null, slot_id: null });
      activity.push({ kind: 'trade', user_id: user, symbol: r.symbol, action: r.kind, quantity: r.quantity, round: null, pick_number: null, occurred_at: at, total_value: r.price * r.quantity, price: r.price });
    }
  });
  return {
    state: { league: league(budget), picks, trades, slots: [], eligibleCategories: new Set() },
    ledger: { activity, symbol_names: {}, members: [{ user_id: ME, display_name: 'Me', is_bot: false }, { user_id: OTHER, display_name: 'Other', is_bot: false }] },
  };
}

/** The app's list for one case, and the server's answer for every drop, asked as the review asks it. */
function compare(rows: readonly Row[], budget: number | null, claimedPrice: number, closes: Record<string, number>) {
  const { state, ledger } = build(rows, budget);
  const cap = effectiveBudgetCap('budget_cap', budget);
  assert(cap !== null);
  // The app's raw cash spent IS the server's userCashSpent over the same rows (not cents-rounded).
  const serverSpent = userCashSpent(ME, state.picks, state.trades);
  const appSpent = userCashSpentRawFromLedger(ledger, ME);
  assertEquals(appSpent, serverSpent, 'cash spent: the app and the server read the same sum');
  const held = myHoldingsFromLedger(ledger, ME);
  // The held stocks are the server's net holdings too (the drop the server can sell).
  const serverHeld = userNetHoldings(ME, state.picks, state.trades);
  for (const h of held) assert((serverHeld.get(h.symbol) ?? 0) > 0, `${h.symbol} is held on both sides`);
  const local = dropsThatCover({ cap, spent: appSpent, claimedPrice, drops: held.map((h) => ({ symbol: h.symbol, quantity: h.quantity, price: closes[h.symbol] })) });
  let compared = 0;
  for (const h of held) {
    const key = fundingKey({ kind: 'sale', symbol: h.symbol, quantity: h.quantity });
    const server = budgetFit(state, ME, 'NEW', claimedPrice, { symbol: h.symbol, price: closes[h.symbol] }, NOW);
    assert(server.ok && server.fits !== null, `the server answers ${h.symbol}: ${JSON.stringify(server)}`);
    assertEquals(local[key], server.fits, `${h.symbol} at ${closes[h.symbol]} for NEW at ${claimedPrice}, cap ${cap}, spent ${appSpent}: the list and budget_fit disagree`);
    compared++;
  }
  return compared;
}

// A deterministic pseudo-random grid, so a failure is reproducible.
function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}

Deno.test('parity, hand-built edges: to the cent, rounded prices, fractional positions, a $0 cap, a loss and a gain', () => {
  const two = [{ kind: 'draft', symbol: 'AAA', price: 100, quantity: 1 }, { kind: 'draft', symbol: 'BBB', price: 100, quantity: 1 }] as const;
  let n = 0;
  // 200 spent of 300: selling AAA at 110 leaves 90, so up to 210 fits, 210.01 does not.
  for (const claimed of [210, 210.01, 209.99, 40, 500]) n += compare(two, 300, claimed, { AAA: 110, BBB: 60 });
  // Rounding: 109.996 -> 110.00 and 210.004 -> 210.00 (unrounded it would be 0.008 over).
  n += compare(two, 300, 210.004, { AAA: 109.996, BBB: 109.996 });
  n += compare(two, 300, 210.005, { AAA: 109.995, BBB: 109.995 });
  // A fractional position (2.5 shares), and a position rounded to six decimals.
  const frac = [{ kind: 'draft', symbol: 'AAA', price: 40.1, quantity: 2.5 }, { kind: 'draft', symbol: 'BBB', price: 33.33, quantity: 1.2345678 }] as const;
  for (const claimed of [10, 99.99, 100, 100.01, 150]) n += compare(frac, 150, claimed, { AAA: 41.37, BBB: 29.999 });
  // A position with more than six decimals is dropped at its 6 dp rounding (validateTradeDrop): a cap set exactly at that limit fits on the
  // server, and must fit in the list too (1.2345678 sh x $100 credits 123.4568, not 123.45678).
  n += compare([{ kind: 'draft', symbol: 'AAA', price: 100, quantity: 1.2345678 }], 49.99998, 50, { AAA: 100 });
  n += compare([{ kind: 'draft', symbol: 'AAA', price: 100, quantity: 1.2345678 }], 49.99997, 50, { AAA: 100 });
  // A $0 cap (a NULL budget_amount is $0 at the server): nothing covers it, on both sides.
  n += compare(two, null, 1, { AAA: 1000, BBB: 1000 });
  n += compare(two, 0, 1, { AAA: 0.5, BBB: 2 });
  // A buy and a partial history: a sold stock is not a drop; a re-bought one is.
  const hist = [...two, { kind: 'buy', symbol: 'CCC', price: 20, quantity: 1 }, { kind: 'sell', symbol: 'BBB', price: 90, quantity: 1 }, { kind: 'buy', symbol: 'BBB', price: 95, quantity: 1 }] as const;
  for (const claimed of [50, 150, 195, 210, 300]) n += compare(hist, 400, claimed, { AAA: 120, BBB: 70, CCC: 15 });
  // Another manager's rows never count.
  n += compare([...two, { kind: 'draft', symbol: 'ZZZ', price: 50, quantity: 1, user: OTHER }], 300, 205, { AAA: 100, BBB: 100 });
  assert(n > 40, `compared ${n} cases`);
});

Deno.test('parity, 600 random cases: the app\'s list and the server\'s budget_fit never disagree', () => {
  const rand = rng(20261201);
  const price = () => Math.round((0.01 + rand() * 400) * 1000) / 1000; // up to three decimals, so rounding to cents bites
  let compared = 0;
  for (let c = 0; c < 600; c++) {
    const count = 1 + Math.floor(rand() * 5);
    const rows: Row[] = [];
    const closes: Record<string, number> = {};
    for (let i = 0; i < count; i++) {
      const symbol = `S${i}`;
      rows.push({ kind: 'draft', symbol, price: price(), quantity: rand() < 0.3 ? Math.round((0.1 + rand() * 4) * 1e6) / 1e6 : 1 });
      closes[symbol] = price();
    }
    if (rand() < 0.4) rows.push({ kind: 'buy', symbol: 'EXTRA', price: price(), quantity: 1 });
    if (rand() < 0.3) rows.push({ kind: 'sell', symbol: 'S0', price: price(), quantity: 0.5 });
    const spent = rows.reduce((t, r) => t + (r.kind === 'sell' ? -1 : 1) * r.price * r.quantity, 0);
    const cap = rand() < 0.1 ? null : Math.round((spent * (0.6 + rand() * 0.9)) * 100) / 100;
    if (rows.some((r) => r.symbol === 'EXTRA')) closes.EXTRA = price();
    // Claimed price near the edge half the time, anywhere the rest.
    const claimed = rand() < 0.5 ? Math.max(0.01, Math.round(((cap ?? 0) - spent + closes.S0 * (rows[0].quantity)) * 1000) / 1000 + (rand() - 0.5) * 0.02) : price();
    compared += compare(rows, cap, Math.max(0.01, claimed), closes);
  }
  assert(compared > 600, `compared ${compared} drops`);
});

Deno.test('unknown is never "does not cover" and never hidden: a held stock with no last close is still offered, and the server decides at review', () => {
  const { ledger } = build([{ kind: 'draft', symbol: 'AAA', price: 100, quantity: 1 }, { kind: 'draft', symbol: 'BBB', price: 100, quantity: 1 }], 300);
  const held = myHoldingsFromLedger(ledger, ME);
  const spent = userCashSpentRawFromLedger(ledger, ME);
  // BBB's close is unknown; AAA's is known and too small to cover a $500 stock.
  const local = dropsThatCover({ cap: 300, spent, claimedPrice: 500, drops: held.map((h) => ({ symbol: h.symbol, quantity: h.quantity, price: h.symbol === 'AAA' ? 110 : null })) });
  assertEquals(local, { 'sale:AAA': false }, 'AAA is known short; BBB is simply absent: unknown');
  const input: EligibleInput = { mode: 'open', stakeMode: 'budget_cap', holdings: held.map((h) => ({ symbol: h.symbol, quantity: h.quantity })), rosterFull: true, freedSlotOpen: false, coverage: local };
  const r = eligibleSales(input, 'NEW');
  assertEquals(r.kind === 'ready' && r.options.map((o) => o.symbol), ['BBB'], 'the short drop is hidden; the unknown one is offered');
  // No claimed price (the sheet has none): nothing is judged, nothing is hidden.
  assertEquals(dropsThatCover({ cap: 300, spent, claimedPrice: null, drops: held.map((h) => ({ symbol: h.symbol, quantity: h.quantity, price: 110 })) }), {});
  for (const bad of [0, 0.009, -5, Number.NaN, Infinity, null, undefined]) assert(!usableClose(bad as number | null | undefined), String(bad));
  assert(usableClose(0.01));
});

Deno.test('the list and the review: a drop the list offers can still be refused by the server (an unknown close), and the fallback line then shows under it', () => {
  const held = [{ symbol: 'BBB', quantity: 1 }];
  const input: EligibleInput = { mode: 'open', stakeMode: 'budget_cap', holdings: held, rosterFull: true, freedSlotOpen: false, fit: { budgetFits: { 'sale:BBB': false } } };
  // Only one drop and the server says it falls short: the one line, "Selling any one stock won't cover it".
  assertEquals(eligibleSales(input, 'NEW'), { kind: 'nothing', why: 'cover' });
  const two: EligibleInput = { ...input, holdings: [...held, { symbol: 'CCC', quantity: 1 }] };
  const r = eligibleSales(two, 'NEW');
  assertEquals(r.kind === 'ready' && r.options.map((o) => [o.symbol, o.fits]), [['BBB', false], ['CCC', undefined]], 'the failing drop stays, marked: the words sit under it when it is picked');
});

/**
 * Which holdings the live swap list offers, judged at LIVE prices (plan 2026-12-17, "Done means": the same holdings, a different price, a
 * different list; in each kind of league). The rule is eligibleSales + dropsThatCover, fed the live quotes instead of last closes.
 */
import { assertEquals } from 'jsr:@std/assert';
import { eligibleSales, type EligibleInput } from '../lib/claims/composer.ts';
import { dropsThatCover } from '../lib/claims/coverage.ts';

const held = [{ symbol: 'AAA', quantity: 1 }, { symbol: 'BBB', quantity: 2 }];
const offered = (r: ReturnType<typeof eligibleSales>) => (r.kind === 'ready' ? r.options.map((o) => o.symbol) : r.kind === 'nothing' ? `nothing:${r.why}` : r.kind);
// Budget $300, $300 spent: every slot held. The new stock costs $150, so a sale must bring in at least $150.
const cover = (prices: Record<string, number>, claimed = 150) =>
  dropsThatCover({ cap: 300, spent: 300, claimedPrice: claimed, drops: held.map((h) => ({ symbol: h.symbol, quantity: h.quantity, price: prices[h.symbol] })) });
const budgetInput = (coverage: Record<string, boolean>): EligibleInput =>
  ({ mode: 'open', stakeMode: 'budget_cap', holdings: held, rosterFull: true, freedSlotOpen: false, coverage });

Deno.test('budget league: a holding that fell short at its last close is offered once its live price covers the stock, and the other way round', () => {
  // Last close: AAA $100 (short), BBB $60 x2 = $120 (short). Live: AAA $160 covers; BBB $60 still does not.
  assertEquals(offered(eligibleSales(budgetInput(cover({ AAA: 100, BBB: 60 })), 'NEW')), 'nothing:cover');
  assertEquals(offered(eligibleSales(budgetInput(cover({ AAA: 160, BBB: 60 })), 'NEW')), ['AAA']);
  // And a holding that covered at its last close stops being offered when its live price drops.
  assertEquals(offered(eligibleSales(budgetInput(cover({ AAA: 160, BBB: 80 })), 'NEW')), ['AAA', 'BBB']);
  assertEquals(offered(eligibleSales(budgetInput(cover({ AAA: 140, BBB: 80 })), 'NEW')), ['BBB']);
});

Deno.test('budget league: the stock\'s own live price moves the bar (a dearer stock needs a bigger sale)', () => {
  const prices = { AAA: 160, BBB: 60 };
  assertEquals(offered(eligibleSales(budgetInput(cover(prices, 150)), 'NEW')), ['AAA']);
  assertEquals(offered(eligibleSales(budgetInput(cover(prices, 170)), 'NEW')), 'nothing:cover');
});

Deno.test('budget league: a holding with no live price yet is not hidden and not judged (the server decides at the swap)', () => {
  assertEquals(cover({ AAA: 160 }), { 'sale:AAA': true }, 'BBB has no price: absent, not false');
  assertEquals(offered(eligibleSales(budgetInput(cover({ AAA: 100 })), 'NEW')), ['BBB']);
});

Deno.test('equal stakes: every holding is offered (the whole sale buys the stock), whatever the prices say', () => {
  const input: EligibleInput = { mode: 'open', stakeMode: 'fixed_notional', holdings: held, rosterFull: true, freedSlotOpen: false };
  assertEquals(offered(eligibleSales(input, 'NEW')), ['AAA', 'BBB']);
});

Deno.test('price tiers: the offered holdings are those whose freed slot the stock fits at its live price (sale_fit), and none means "room"', () => {
  const gated = (saleFits: Record<string, boolean>): EligibleInput =>
    ({ mode: 'gated', stakeMode: 'price_tiers', holdings: held, rosterFull: true, freedSlotOpen: false, fit: { freeSlotFits: false, saleFits } });
  assertEquals(offered(eligibleSales(gated({ AAA: true, BBB: false }), 'NEW')), ['AAA']);
  assertEquals(offered(eligibleSales(gated({ AAA: false, BBB: false }), 'NEW')), 'nothing:room');
  assertEquals(offered(eligibleSales(gated({ AAA: true, BBB: true }), 'NEW')), ['AAA', 'BBB']);
});

Deno.test('budget league with price or category slots: a holding must make room AND cover, both judged at live prices', () => {
  const fit = { freeSlotFits: false, saleFits: { AAA: true, BBB: true } };
  const slotted = (coverage: Record<string, boolean>): EligibleInput =>
    ({ mode: 'gated', stakeMode: 'budget_cap', holdings: held, rosterFull: true, freedSlotOpen: false, fit, coverage });
  // Both make room; only AAA covers at its live price.
  assertEquals(offered(eligibleSales(slotted(cover({ AAA: 160, BBB: 60 })), 'NEW')), ['AAA']);
  // BBB covers but the slot answer says it does not make room: it is not offered.
  const noRoomForB: EligibleInput = { ...slotted(cover({ AAA: 100, BBB: 100 })), fit: { freeSlotFits: false, saleFits: { AAA: true, BBB: false } } };
  assertEquals(offered(eligibleSales(noRoomForB, 'NEW')), 'nothing:cover', 'AAA makes room but is short; BBB covers but has no room');
});

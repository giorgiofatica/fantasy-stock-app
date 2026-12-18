/**
 * The confirm step's two rows and Done (plan 2026-12-17, step 4; board #call-sell-to-buy frames 04 to 08, 12, 13).
 * Run with: cd apps/mobile/tests-deno && deno test .
 */
import { assertEquals } from 'jsr:@std/assert';
import { estimateDeal, settleDeal } from '../lib/money/swapDeal.ts';

Deno.test('Equal stakes: the whole sale buys the new stock in fractions of a share; no leftover, ever', () => {
  // TEM 11.079 sh at $53.53 = $593.06; $593.06 / $11.27 = 52.6229 sh.
  const d = estimateDeal({ stakeMode: 'fixed_notional', buy: { symbol: 'TEO', price: 11.27 }, sell: { symbol: 'TEM', quantity: 11.079, price: 53.53 } });
  assertEquals(d?.sell, { symbol: 'TEM', sub: '11.079 sh at $53.53', amount: '$593.06' });
  assertEquals(d?.buy, { symbol: 'TEO', sub: '≈ 52.6229 sh at $11.27', amount: '$593.06' }); // the count can still move: "≈", and only here
  assertEquals(d?.leftover, null);
});

Deno.test('Budget: one share is bought; what the sale brings in above it is left over', () => {
  const d = estimateDeal({ stakeMode: 'budget_cap', buy: { symbol: 'AMD', price: 160 }, sell: { symbol: 'AMZN', quantity: 1, price: 239.38 } });
  assertEquals(d?.buy, { symbol: 'AMD', sub: '1 sh', amount: '$160.00' });
  assertEquals(d?.sell.amount, '$239.38');
  assertEquals(d?.leftover, '$79.38');
});

Deno.test('Budget: the buy costs more than the sale, so the budget pays the rest and no leftover line shows', () => {
  const d = estimateDeal({ stakeMode: 'budget_cap', buy: { symbol: 'AMD', price: 160 }, sell: { symbol: 'ORCL', quantity: 1, price: 148.1 } });
  assertEquals(d?.leftover, null);
});

Deno.test('Price tiers: one share; leftover cash at a cent or more', () => {
  const d = estimateDeal({ stakeMode: 'price_tiers', buy: { symbol: 'TEO', price: 11.27 }, sell: { symbol: 'KEP', quantity: 1, price: 16.33 } });
  assertEquals(d?.leftover, '$5.06');
  const even = estimateDeal({ stakeMode: 'price_tiers', buy: { symbol: 'TEO', price: 11.27 }, sell: { symbol: 'KEP', quantity: 1, price: 11.27 } });
  assertEquals(even?.leftover, null);
});

Deno.test('a sale is the whole holding, so its row says the holding\'s real share count (never "1 sh" for a bigger one)', () => {
  const d = estimateDeal({ stakeMode: 'budget_cap', buy: { symbol: 'AMD', price: 160 }, sell: { symbol: 'AMZN', quantity: 2.5, price: 100 } });
  assertEquals(d?.sell.sub, '2.5 sh at $100.00');
  assertEquals(d?.sell.amount, '$250.00');
});

Deno.test('no usable price on either side: no deal (nothing is ever invented)', () => {
  assertEquals(estimateDeal({ stakeMode: 'budget_cap', buy: { symbol: 'AMD', price: NaN }, sell: { symbol: 'X', quantity: 1, price: 5 } }), null);
  assertEquals(estimateDeal({ stakeMode: 'budget_cap', buy: { symbol: 'AMD', price: 5 }, sell: { symbol: 'X', quantity: 1, price: 0 } }), null);
  assertEquals(estimateDeal({ stakeMode: 'budget_cap', buy: { symbol: 'AMD', price: 5 }, sell: { symbol: 'X', quantity: 0, price: 5 } }), null);
});

Deno.test('Done: the figures come from BOTH rows of the reply (trade is the buy, sale is the sale)', () => {
  const est = estimateDeal({ stakeMode: 'fixed_notional', buy: { symbol: 'TEO', price: 11.27 }, sell: { symbol: 'TEM', quantity: 11.079, price: 53.53 } })!;
  const trade = { quantity: 52.62, price: 11.3, total_value: 594.6 };
  const sale = { quantity: 11.079, price: 53.6, total_value: 593.85 };
  const done = settleDeal(est, 'fixed_notional', trade, sale);
  assertEquals(done.buy, { symbol: 'TEO', sub: '52.62 sh at $11.30', amount: '$594.60' });
  assertEquals(done.sell, { symbol: 'TEM', sub: '11.079 sh at $53.60', amount: '$593.85' });
  assertEquals(done.leftover, null);
});

Deno.test('Done, a budget league: leftover is the sale\'s stored dollars less the buy\'s', () => {
  const est = estimateDeal({ stakeMode: 'budget_cap', buy: { symbol: 'AMD', price: 160 }, sell: { symbol: 'AMZN', quantity: 1, price: 239.38 } })!;
  const done = settleDeal(est, 'budget_cap', { quantity: 1, price: 161, total_value: 161 }, { quantity: 1, price: 240, total_value: 240 });
  assertEquals(done.leftover, '$79.00');
});

Deno.test('Done with no usable sale in the reply: still done, the estimates for that half (no invented number)', () => {
  const est = estimateDeal({ stakeMode: 'fixed_notional', buy: { symbol: 'TEO', price: 11.27 }, sell: { symbol: 'TEM', quantity: 11.079, price: 53.53 } })!;
  const done = settleDeal(est, 'fixed_notional', { quantity: 52.62, price: 11.3, total_value: 594.6 }, undefined);
  assertEquals(done.sell, est.sell);
  assertEquals(done.buy.amount, '$594.60');
  assertEquals(settleDeal(est, 'fixed_notional', undefined, undefined), est);
});

Deno.test('one share is exact: "1 sh" with no "≈" (board 04); the sale reads "1 sh" when exactly one share is held outside Equal stakes', () => {
  const d = estimateDeal({ stakeMode: 'budget_cap', buy: { symbol: 'AMD', price: 160 }, sell: { symbol: 'AMZN', quantity: 1, price: 239.38 } });
  assertEquals(d?.buy.sub, '1 sh');
  assertEquals(d?.sell.sub, '1 sh');
  const tiers = estimateDeal({ stakeMode: 'price_tiers', buy: { symbol: 'AMD', price: 160 }, sell: { symbol: 'AMZN', quantity: 1, price: 239.38 } });
  assertEquals(tiers?.sell.sub, '1 sh');
});

Deno.test('a sale of another count keeps its figure; Equal stakes keeps the price even for one share', () => {
  const d = estimateDeal({ stakeMode: 'budget_cap', buy: { symbol: 'AMD', price: 160 }, sell: { symbol: 'TEM', quantity: 7.622, price: 271.35 } });
  assertEquals(d?.sell.sub, '7.622 sh at $271.35');
  const eq = estimateDeal({ stakeMode: 'fixed_notional', buy: { symbol: 'TEO', price: 11.27 }, sell: { symbol: 'TEM', quantity: 1, price: 53.53 } });
  assertEquals(eq?.sell.sub, '1 sh at $53.53');
});

Deno.test('Done: a one-share sale reads "1 sh" outside Equal stakes, and a settled Equal-stakes buy has no "≈"', () => {
  const est = estimateDeal({ stakeMode: 'budget_cap', buy: { symbol: 'AMD', price: 160 }, sell: { symbol: 'AMZN', quantity: 1, price: 239.38 } })!;
  const done = settleDeal(est, 'budget_cap', { quantity: 1, price: 160.5, total_value: 160.5 }, { quantity: 1, price: 239.9, total_value: 239.9 });
  assertEquals(done.sell, { symbol: 'AMZN', sub: '1 sh', amount: '$239.90' });
  assertEquals(done.buy.sub, '1 sh');
  const eqEst = estimateDeal({ stakeMode: 'fixed_notional', buy: { symbol: 'TEO', price: 11.27 }, sell: { symbol: 'TEM', quantity: 11.079, price: 53.53 } })!;
  const eqDone = settleDeal(eqEst, 'fixed_notional', { quantity: 52.62, price: 11.3, total_value: 594.6 }, { quantity: 11.079, price: 53.6, total_value: 593.85 });
  assertEquals(eqDone.buy.sub, '52.62 sh at $11.30');
});

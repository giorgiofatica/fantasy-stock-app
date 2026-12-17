/**
 * The swap's request, its reply and its place in the history (plan 2026-12-17-sell-and-buy-in-one-go, "The app" steps 5 and 10).
 * Run with: cd apps/mobile/tests-deno && deno test .
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { swapBody, type SwapBody } from '../lib/money/tradeBodies.ts';
import { readRecordTradeOutcome } from '../lib/money/recordTradeOutcome.ts';
import { historyItems } from '../lib/money/tradeHistory.ts';
import { readTradeFill } from '../lib/money/tradeFill.ts';

Deno.test('swap body: exactly four keys, no price, no quantity, no user id', () => {
  const body: SwapBody = swapBody('L1', ' teo ', ' tem ');
  assertEquals(Object.keys(body).sort(), ['action', 'league_id', 'sell_symbol', 'symbol']);
  assertEquals(body, { action: 'swap', league_id: 'L1', symbol: 'TEO', sell_symbol: 'TEM' });
});

const TRADE = { id: 'b1', symbol: 'TEO', action: 'buy', quantity: 52.6229, price: 11.27, total_value: 593.06 };
const SALE = { id: 's1', symbol: 'TEM', action: 'sell', quantity: 11.079, price: 53.53, total_value: 593.06 };

Deno.test('a swap reply keeps BOTH rows: trade is the buy, sale is the sale', async () => {
  const out = await readRecordTradeOutcome({ data: { ok: true, trade: TRADE, sale: SALE }, error: null });
  assertEquals(out.kind, 'ok');
  if (out.kind !== 'ok') return;
  assertEquals(out.trade, TRADE);
  assertEquals(out.sale, SALE);
  assertEquals(readTradeFill(out.trade)?.quantity, 52.6229);
  assertEquals(readTradeFill(out.sale)?.total, 593.06);
});

Deno.test('a swap reply with no usable sale still counts as done (estimates are shown, nothing is invented)', async () => {
  const out = await readRecordTradeOutcome({ data: { ok: true, trade: TRADE }, error: null });
  assertEquals(out.kind, 'ok');
  if (out.kind === 'ok') assertEquals(out.sale, undefined);
  const junk = await readRecordTradeOutcome({ data: { ok: true, trade: TRADE, sale: 'nope' }, error: null });
  assertEquals(junk.kind, 'ok');
  if (junk.kind === 'ok') assertEquals(readTradeFill(junk.sale), null);
});

Deno.test('a plain buy reply is unchanged: no sale key at all', async () => {
  const out = await readRecordTradeOutcome({ data: { ok: true, trade: TRADE }, error: null });
  assertEquals('sale' in out, false);
});

Deno.test('no_price keeps the symbol the server named (either stock of a swap can be the one)', async () => {
  const out = await readRecordTradeOutcome({ data: { ok: false, reason: 'no_price', symbol: 'TEM' }, error: null });
  assertEquals(out, { kind: 'refused', reason: 'no_price', symbol: 'TEM' });
  const none = await readRecordTradeOutcome({ data: { ok: false, reason: 'no_price' }, error: null });
  assertEquals(none, { kind: 'refused', reason: 'no_price' });
});

Deno.test('a symbol on any other refusal is not kept (nothing else reads it)', async () => {
  const out = await readRecordTradeOutcome({ data: { ok: false, reason: 'symbol_owned', symbol: 'TEO' }, error: null });
  assertEquals(out, { kind: 'refused', reason: 'symbol_owned' });
});

Deno.test('trade history: a sale and its buy at the same instant list the buy ABOVE the sale, whatever order the rows arrive in', () => {
  const at = '2026-12-17T18:00:00.000Z';
  const row = (action: 'buy' | 'sell', symbol: string) => ({ user_id: 'u1', kind: 'trade', action, symbol, quantity: 1, price: 10, total_value: 10, occurred_at: at });
  for (const rows of [[row('sell', 'TEM'), row('buy', 'TEO')], [row('buy', 'TEO'), row('sell', 'TEM')]]) {
    // deno-lint-ignore no-explicit-any
    const items = historyItems(rows as any, 'u1', 'all', 'America/New_York');
    assertEquals(items.map((i) => i.action), ['buy', 'sell']);
  }
});

Deno.test('trade history: a later row still sits above an earlier one (the tie-break only decides ties)', () => {
  const row = (action: 'buy' | 'sell', at: string) => ({ user_id: 'u1', kind: 'trade', action, symbol: 'X', quantity: 1, price: 10, total_value: 10, occurred_at: at });
  // deno-lint-ignore no-explicit-any
  const items = historyItems([row('buy', '2026-12-17T17:00:00.000Z'), row('sell', '2026-12-17T18:00:00.000Z')] as any, 'u1', 'all', 'America/New_York');
  assertEquals(items.map((i) => i.action), ['sell', 'buy']);
  assert(items[0].occurredAt > items[1].occurredAt);
});

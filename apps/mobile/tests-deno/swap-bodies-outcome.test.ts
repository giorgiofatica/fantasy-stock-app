/**
 * The swap's request, its reply and its place in the history (plan 2026-12-17-sell-and-buy-in-one-go, "The app" steps 5 and 10).
 * Run with: cd apps/mobile/tests-deno && deno test .
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { SOURCES } from './sourceManifest.generated.ts';
import { buyBody, swapBody, type SwapBody } from '../lib/money/tradeBodies.ts';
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

// A live sheet reads prices again (plan step 1): the store reuses a read for 60 s, so a price that moved needs a way to ask NOW.
import { createPriceStore } from '../lib/game/queuePriceStore.ts';

Deno.test('price store: refresh() makes the next request ask again even inside the 60 s window, and keeps the old price on screen until the new one lands', async () => {
  let now = 1_000;
  let price = 10;
  const calls: string[][] = [];
  const store = createPriceStore(async (symbols) => {
    calls.push([...symbols]);
    return Object.fromEntries(symbols.map((s) => [s, { ok: true as const, price }]));
  }, () => now);
  const tick = () => new Promise((r) => setTimeout(r, 0));
  store.request(['TEM'], () => {});
  await tick();
  assertEquals(store.peek('TEM'), { status: 'ready', price: 10 });
  now += 5_000;
  store.request(['TEM'], () => {});
  await tick();
  assertEquals(calls.length, 1, 'fresh: no second call');
  price = 12;
  store.refresh(['TEM']);
  assertEquals(store.peek('TEM'), { status: 'ready', price: 10 }, 'the old price stays until the new read lands');
  store.request(['TEM'], () => {});
  await tick();
  assertEquals(calls.length, 2);
  assertEquals(store.peek('TEM'), { status: 'ready', price: 12 });
});

import { withStandInSale } from '../lib/money/swapStandIn.ts';

Deno.test('development stand-ins: a swap\'s fake success carries a sale beside the buy, so Done can be captured; nothing else changes', () => {
  const body = swapBody('L1', 'TEO', 'TEM');
  const ok = withStandInSale(body, { kind: 'ok', trade: { id: 'fixture-trade-not-written' } });
  assertEquals(ok, { kind: 'ok', trade: { id: 'fixture-trade-not-written' }, sale: { id: 'standin-sale-not-written', symbol: 'TEM', action: 'sell' } });
  // A plain buy, a sell and any refusal pass through untouched.
  const plain = { kind: 'ok' as const, trade: { id: 't' } };
  assertEquals(withStandInSale(buyBody('L1', 'TEO'), plain), plain);
  const refused = { kind: 'refused' as const, reason: 'symbol_owned' };
  assertEquals(withStandInSale(body, refused), refused);
  // A reply that already has a sale keeps it.
  const has = { kind: 'ok' as const, trade: {}, sale: { id: 'x' } };
  assertEquals(withStandInSale(body, has), has);
});

// ── The stand-in's swap changes the (seam) ledger like a real one: a capture can then catch a Done that vanishes with the sold stock ──────
import { soldByStandIn, withoutSold } from '../lib/money/swapStandIn.ts';

Deno.test('soldByStandIn: a swap that went through, or was refused as not_owned, leaves the sold stock out of the ledger; nothing else does', () => {
  const body = swapBody('L1', 'TEO', 'TEM');
  assertEquals(soldByStandIn(body, { kind: 'ok', trade: {} }), 'TEM');
  assertEquals(soldByStandIn(body, { kind: 'refused', reason: 'not_owned' }), 'TEM');
  assertEquals(soldByStandIn(body, { kind: 'refused', reason: 'symbol_owned' }), null);
  assertEquals(soldByStandIn(body, { kind: 'refused', reason: 'over_budget' }), null);
  assertEquals(soldByStandIn(buyBody('L1', 'TEO'), { kind: 'ok', trade: {} }), null, 'a plain buy sells nothing');
  assertEquals(soldByStandIn(body, { kind: 'network' }), null);
});

Deno.test('withoutSold: the caller\'s rows for a sold stock leave the ledger; everyone else\'s, and the caller\'s other stocks, stay', () => {
  const ledger = { activity: [
    { user_id: 'me', symbol: 'TEM', kind: 'draft' }, { user_id: 'me', symbol: 'AMD', kind: 'draft' }, { user_id: 'opp', symbol: 'TEM', kind: 'draft' },
  ], other: 1 };
  const out = withoutSold(ledger, 'me', new Set(['TEM']));
  assertEquals(out.activity, [{ user_id: 'me', symbol: 'AMD', kind: 'draft' }, { user_id: 'opp', symbol: 'TEM', kind: 'draft' }]);
  assertEquals(out.other, 1);
  assertEquals(withoutSold(ledger, 'me', new Set()), ledger, 'nothing sold: the same ledger back');
});

// ── Dev stand-in knobs the swap captures need: more outcomes, and the server's fit answers for a tier league and a budget one ──────────────
import { standInOutcome, swapFitAnswer } from '../lib/money/swapStandIn.ts';

Deno.test('standInOutcome: success by default; a dropped connection, a 503, the server\'s close with its next open, or any refusal by name', () => {
  assertEquals(standInOutcome(null), { kind: 'ok', trade: { id: 'seam-trade-not-written' } });
  assertEquals(standInOutcome('network'), { kind: 'network' });
  assertEquals(standInOutcome('unavailable'), { kind: 'unavailable' });
  assertEquals(standInOutcome('market_closed@2026-12-18T14:30:00Z'), { kind: 'refused', reason: 'market_closed', nextOpenAt: '2026-12-18T14:30:00Z' });
  assertEquals(standInOutcome('market_closed'), { kind: 'refused', reason: 'market_closed' });
  assertEquals(standInOutcome('symbol_owned'), { kind: 'refused', reason: 'symbol_owned' });
});

Deno.test('swapFitAnswer: nothing without the knob; "room" = an open slot the stock misses (two sales make room), "noslot" = none does, "nocover" = no sale covers', () => {
  const held = ['DNUT', 'HIMS', 'KEP', 'TEM'];
  const sale = { sale_fit: true as const, symbol: 'TEO', price: 11.27 };
  assertEquals(swapFitAnswer(null, sale, held), {});
  assertEquals(swapFitAnswer('room', sale, held).saleFit, [{ symbol: 'DNUT', fits: true }, { symbol: 'HIMS', fits: true }, { symbol: 'KEP', fits: false }, { symbol: 'TEM', fits: false }]);
  assertEquals(swapFitAnswer('room', { symbol: 'TEO', price: 11.27 }, held), { wouldFill: null, openSlots: [{ slot_id: 'seam-open', slot_index: 0, slot_count: 1, price_min: 100, price_max: 200, category_id: null }] });
  // the sale fit rides on the same reply as would_fill: with the sale fit asked, the free slot still does not take the stock
  assertEquals(swapFitAnswer('room', sale, held).wouldFill, null);
  assertEquals(swapFitAnswer('noslot', sale, held).wouldFill, null);
  assertEquals(swapFitAnswer('noslot', sale, held).saleFit, held.map((symbol) => ({ symbol, fits: false })));
  assertEquals(swapFitAnswer('nocover', { budget_fit: true as const, symbol: 'MSFT', price: 441.2, sell_symbol: 'DNUT', sell_price: 3.14 }, held), { budgetFit: false });
  assertEquals(swapFitAnswer('nocover', sale, held), {});
});

import { openSlotsFor } from '../lib/money/swapStandIn.ts';

Deno.test('openSlotsFor: "room" gives the seam league one slot more than it holds (an open slot the stock misses); nothing else changes the league', () => {
  assertEquals(openSlotsFor('room'), 1);
  assertEquals(openSlotsFor('room,nocover'), 1);
  for (const k of [null, '', 'noslot', 'nocover']) assertEquals(openSlotsFor(k), 0, String(k));
});

import { reloadFailsAfterSwap } from '../lib/money/swapStandIn.ts';

Deno.test('reloadFailsAfterSwap: only the "reloadfail" capture knob, and only once a swap has gone through (the reload after it fails)', () => {
  assertEquals(reloadFailsAfterSwap('reloadfail', 1), true);
  assertEquals(reloadFailsAfterSwap('room,reloadfail', 2), true);
  assertEquals(reloadFailsAfterSwap('reloadfail', 0), false, 'the first load, before any swap, is unaffected');
  for (const k of [null, '', 'room', 'noslot']) assertEquals(reloadFailsAfterSwap(k, 3), false, String(k));
});

import { ownedByStandIn, withOwner } from '../lib/money/swapStandIn.ts';

Deno.test('ownedByStandIn: a swap or buy the stand-in refuses as symbol_owned means somebody else now holds the stock it asked for', () => {
  const owned = { kind: 'refused', reason: 'symbol_owned' } as never;
  assertEquals(ownedByStandIn({ action: 'swap', symbol: 'msft', sell_symbol: 'CRM' }, owned), 'MSFT');
  assertEquals(ownedByStandIn({ action: 'buy', symbol: 'msft' }, owned), 'MSFT');
  assertEquals(ownedByStandIn({ action: 'swap', symbol: 'msft', sell_symbol: 'CRM' }, { kind: 'refused', reason: 'not_owned' } as never), null);
  assertEquals(ownedByStandIn({ action: 'swap', symbol: 'msft', sell_symbol: 'CRM' }, { kind: 'ok', trade: { id: 'x' } } as never), null);
});

Deno.test('withOwner: the fresh ledger after symbol_owned has the stock held by another manager (so the reload brings the owner, as the real one does); once', () => {
  const ledger = { members: [] as { user_id: string; display_name: string; is_bot: boolean }[], activity: [{ kind: 'trade' as const, user_id: 'me', symbol: 'CRM', action: 'buy', quantity: 1, round: null, pick_number: null, occurred_at: '2026-12-01T00:00:00Z', total_value: null, price: null }] };
  const out = withOwner(ledger, { user_id: 'paolo', display_name: 'Paolo M.' }, new Set(['MSFT']));
  const rows = out.activity.filter((a) => a.symbol === 'MSFT');
  assertEquals(rows.length, 1);
  assertEquals([rows[0].user_id, rows[0].action, rows[0].kind, rows[0].quantity > 0], ['paolo', 'buy', 'trade', true]);
  assertEquals(out.members.filter((m: { user_id: string }) => m.user_id === 'paolo').length, 1, 'the owner has a name row, so the reload can say who it is');
  assertEquals(withOwner(out, { user_id: 'paolo', display_name: 'Paolo M.' }, new Set(['MSFT'])).members.length, out.members.length, 'the member is not added twice');
  assertEquals(withOwner(out, { user_id: 'paolo', display_name: 'Paolo M.' }, new Set(['MSFT'])).activity.length, out.activity.length, 'not added twice');
  assertEquals(withOwner(ledger, { user_id: 'paolo', display_name: 'Paolo M.' }, new Set()), ledger, 'nothing owned, nothing changed');
});

import { seamMarketClosed } from '../lib/money/swapStandIn.ts';

Deno.test('seamMarketClosed: the seam list reads the SAME market the sheet does (never the real clock), and a market_closed refusal closes it', () => {
  assertEquals(seamMarketClosed({ knob: false, homeFixture: null, closedByRefusal: false }), false, 'open by default: buy-coloured "+"');
  assertEquals(seamMarketClosed({ knob: true, homeFixture: null, closedByRefusal: false }), true, 'EXPO_PUBLIC_STOCKS_FIXTURE=marketclosed');
  assertEquals(seamMarketClosed({ knob: false, homeFixture: 'live_closed', closedByRefusal: false }), true, 'the Home fixture after the close, as the sheet reads it');
  assertEquals(seamMarketClosed({ knob: false, homeFixture: null, closedByRefusal: true }), true, 'the server said the market closed while the sheet was open');
});

Deno.test('seam catalogue: MSFT has ONE price everywhere (the matchup fixture\'s live price) and the claim rows read the seam market (source guards)', () => {
  const strip = (t: string) => t.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  assert(strip(SOURCES['lib/stocks/seamStocks.ts']).includes("['MSFT', 'Microsoft', 'cat-tech', MSFT_BUY.live]"));
  const rows = strip(SOURCES['lib/claims/useClaimRows.ts']);
  assert(rows.includes('SEAM_ON ? seamMarketClosed('), 'the seam list never reads the real clock');
});

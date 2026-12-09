// quote-state-hours (hours plan, workstream 4, part 2, item 1): the app's side of the price contract
// (docs/plans/2026-12-05-prices-in-the-added-hours-spec.md, sections 3 and 5). The server does not send these fields yet; the app is
// built and tested against the agreed format, and shows the new lines ONLY when a reply carries them. A reply without them is
// shown exactly as today.
import { assert, assertEquals } from 'jsr:@std/assert';

import { COPY } from '../lib/money/moneyCopy.ts';
import { lastTradeLine, parseQuoteFields, waitLine } from '../lib/money/quoteState.ts';
import { readRecordTradeOutcome } from '../lib/money/recordTradeOutcome.ts';
import { refusalCopy } from '../lib/money/refusals.ts';
import { stockSheetModel, type StockSheetInput } from '../lib/money/stockSheetModel.ts';

const CLOSES = [{ date: '2026-12-08', close: 211.4 }, { date: '2026-12-07', close: 208.1 }];
const reply = (over: Record<string, unknown> = {}) => ({ symbol: 'WDFC', price: 241.3, source: 'delayed_sip', state: 'waiting', as_of: '2026-12-08T20:58:00Z', closes: CLOSES, tradable: false, ...over });

Deno.test('a reply without the new fields is read as today: no state, nothing inferred from a price', () => {
  assertEquals(parseQuoteFields({ symbol: 'AAPL', price: 190, prevClose: 188, todayOpen: 189, changePercent: 1 }), null);
  assertEquals(parseQuoteFields(null), null);
  assertEquals(parseQuoteFields('waiting'), null);
  assertEquals(parseQuoteFields({ price: 12 }), null, 'a price alone says nothing about its state');
});

Deno.test('the three states are read as the contract names them, and nothing else is a state', () => {
  for (const state of ['live_trade', 'from_quotes', 'waiting'] as const) assertEquals(parseQuoteFields(reply({ state }))?.state, state);
  for (const state of ['LIVE_TRADE', 'live', 'stale', '', 7, null, undefined]) assertEquals(parseQuoteFields(reply({ state })), null, `${String(state)}`);
});

Deno.test('waiting is never tradable, whatever tradable says; the others are tradable unless the server says not', () => {
  assertEquals(parseQuoteFields(reply({ state: 'waiting', tradable: true }))?.tradable, false, 'a waiting stock that claims tradable is still waiting');
  assertEquals(parseQuoteFields(reply({ state: 'waiting', tradable: undefined }))?.tradable, false);
  assertEquals(parseQuoteFields(reply({ state: 'live_trade', tradable: true }))?.tradable, true);
  assertEquals(parseQuoteFields(reply({ state: 'from_quotes', tradable: true }))?.tradable, true);
  assertEquals(parseQuoteFields(reply({ state: 'from_quotes', tradable: false }))?.tradable, false, 'the server may hold a stock back');
  assertEquals(parseQuoteFields(reply({ state: 'live_trade', tradable: undefined }))?.tradable, true);
});

Deno.test('as_of must be an instant; closes are read newest first, whole or not at all', () => {
  assertEquals(parseQuoteFields(reply())?.asOf, '2026-12-08T20:58:00Z');
  assertEquals(parseQuoteFields(reply({ as_of: 'yesterday' }))?.asOf, null);
  assertEquals(parseQuoteFields(reply({ as_of: undefined }))?.asOf, null);
  assertEquals(parseQuoteFields(reply())?.closes, CLOSES);
  assertEquals(parseQuoteFields(reply({ closes: [CLOSES[0]] }))?.closes, [CLOSES[0]], 'a stock with one close has one');
  assertEquals(parseQuoteFields(reply({ closes: [] }))?.closes, []);
  // A half-read list is never used: it would fix a figure on a guess.
  assertEquals(parseQuoteFields(reply({ closes: [CLOSES[0], { date: '2026-12-07', close: 0 }] }))?.closes, []);
  assertEquals(parseQuoteFields(reply({ closes: [CLOSES[0], { date: 'Mon', close: 208.1 }] }))?.closes, []);
  assertEquals(parseQuoteFields(reply({ closes: [CLOSES[1], CLOSES[0]] }))?.closes, [], 'oldest first is not the contract');
  assertEquals(parseQuoteFields(reply({ closes: 'x' }))?.closes, []);
  assertEquals(parseQuoteFields(reply({ closes: undefined }))?.closes, []);
});

Deno.test('"Last trade 12:58 PM PT": only a waiting stock, only with a readable time, in the phone zone', () => {
  const waiting = parseQuoteFields(reply({ as_of: '2026-12-08T20:58:00Z' }));
  assertEquals(lastTradeLine(waiting, 'America/Los_Angeles'), 'Last trade 12:58 PM PT');
  assertEquals(lastTradeLine(waiting, 'Europe/London'), 'Last trade 8:58 PM GMT');
  assertEquals(lastTradeLine(parseQuoteFields(reply({ state: 'from_quotes' })), 'America/Los_Angeles'), null, 'a price from quotes gets no label');
  assertEquals(lastTradeLine(parseQuoteFields(reply({ state: 'live_trade' })), 'America/Los_Angeles'), null);
  assertEquals(lastTradeLine(parseQuoteFields(reply({ as_of: 'soon' })), 'America/Los_Angeles'), null, 'no time, no line: never a typed one');
  assertEquals(lastTradeLine(null, 'America/Los_Angeles'), null, 'a reply without the fields draws none');
});

Deno.test('the approved words, to the letter', () => {
  assertEquals(waitLine('buy'), 'Buying waits for a live price.');
  assertEquals(waitLine('sell'), 'Selling waits for a live price.');
  assertEquals(COPY.noLivePrice('WDFC'), 'WDFC has no live price right now.');
  assertEquals(COPY.lastTrade('12:58 PM PT'), 'Last trade 12:58 PM PT');
});

const BASE: StockSheetInput = {
  symbol: 'WDFC', companyName: 'WD-40', price: 241.3, prevClose: null, held: null, owner: null, draft: null,
  gate: { open: true }, leagueName: 'L', lastCloseLabel: null,
};

Deno.test('the sheet: a waiting stock greys Review buy under "Buying waits for a live price."; a held one greys Review sell the same way', () => {
  const buy = stockSheetModel({ ...BASE, waiting: true });
  assertEquals(buy.buy.enabled, false);
  assertEquals(buy.buy.reason, 'Buying waits for a live price.');
  assertEquals(buy.buy.blockedBy, 'waiting');
  const sell = stockSheetModel({ ...BASE, waiting: true, held: { quantity: 2 } });
  assertEquals(sell.sell.enabled, false);
  assertEquals(sell.sell.reason, 'Selling waits for a live price.');
  assert(sell.sell.summary !== null, 'the sale still sums at the last trade');
  // Not waiting, or a reply that never said: today's sheet, unchanged.
  assertEquals(stockSheetModel({ ...BASE, waiting: false }).buy.enabled, true);
  assertEquals(stockSheetModel({ ...BASE }).buy.enabled, true);
});

Deno.test('the sheet: the market\'s own closed line, a finished season and the draft all outrank the waiting line', () => {
  assertEquals(stockSheetModel({ ...BASE, waiting: true, gate: { open: false, opensLabel: 'Sun 6:00 PM PT' } }).buy.reason, "Market's closed. Opens Sun 6:00 PM PT.");
  assertEquals(stockSheetModel({ ...BASE, waiting: true, gate: { open: true, preDraft: true } }).buy.reason, COPY.draftNotCompleted);
  assertEquals(stockSheetModel({ ...BASE, waiting: true, gate: { open: false, seasonOver: true } }).buy.reason, null);
});

Deno.test('the sheet: who owns it, a full roster and the budget still come first, as for any stock', () => {
  const owned = stockSheetModel({ ...BASE, waiting: true, owner: { kind: 'other', name: 'Ana', isBot: false } });
  assertEquals(owned.buy.blockedBy, 'owned');
});

Deno.test('the refusal: "{SYMBOL} has no live price right now." in the refusal\'s own place, retryable', () => {
  const c = refusalCopy('no_live_price', { symbol: 'WDFC' });
  assertEquals(c.message, 'WDFC has no live price right now.');
  assertEquals(c.retryable, true);
  assertEquals(refusalCopy('no_live_price', {}).message, COPY.noPrice, 'no symbol: the existing line, never a typed ticker');
});

Deno.test('the refusal arrives as a 200 { ok: false, reason: "no_live_price" } and reaches the review as a refusal, never a trade', async () => {
  const out = await readRecordTradeOutcome({ data: { ok: false, reason: 'no_live_price', symbol: 'WDFC', last_trade_at: '2026-12-08T20:58:00Z' }, error: null });
  assertEquals(out, { kind: 'refused', reason: 'no_live_price' });
});

Deno.test('wiring: the sheet reads the fields from ticker-quotes and draws the lines only from them', () => {
  const src = (f: string) => Deno.readTextFileSync(new URL(`../${f}`, import.meta.url));
  const data = src('lib/money/useStockSheetData.ts');
  assert(data.includes('parseQuoteFields(data)'), 'the single quote reply is parsed once, here');
  const body = src('components/money/StockSheetBody.tsx');
  assert(body.includes('waiting: data.quote?.state === \'waiting\''), 'the model is told only what the reply said');
  assert(body.includes('lastTradeLine(data.quote, zone)'), 'the time is the reply\'s, in the phone zone');
  assert(!/Last trade \d/.test(body), 'no typed time');
});

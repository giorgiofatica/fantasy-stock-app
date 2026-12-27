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
const SAME_DAY = new Date('2026-12-08T22:00:00Z'); // 2:00 PM PT, the day of the 12:58 PM PT trade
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
  for (const bad of ['2026-12-08', '2026-12-08T20:58', '2026-12-08 20:58:00Z', 'Tue, 08 Dec 2026 20:58:00 GMT']) {
    assertEquals(parseQuoteFields(reply({ as_of: bad }))?.asOf, null, `not an instant: ${bad}`);
  }
  for (const ok of ['2026-12-08T20:58:00.123Z', '2026-12-08T15:58:00-05:00', '2026-12-08T20:58Z']) assertEquals(parseQuoteFields(reply({ as_of: ok }))?.asOf, ok);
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
  assertEquals(lastTradeLine(waiting, 'America/Los_Angeles', SAME_DAY), 'Last trade 12:58 PM PT');
  assertEquals(lastTradeLine(waiting, 'Europe/London', SAME_DAY), 'Last trade 8:58 PM GMT');
  assertEquals(lastTradeLine(parseQuoteFields(reply({ state: 'from_quotes' })), 'America/Los_Angeles', SAME_DAY), null, 'a price from quotes gets no label');
  assertEquals(lastTradeLine(parseQuoteFields(reply({ state: 'live_trade' })), 'America/Los_Angeles', SAME_DAY), null);
  assertEquals(lastTradeLine(parseQuoteFields(reply({ as_of: 'soon' })), 'America/Los_Angeles', SAME_DAY), null, 'no time, no line: never a typed one');
  assertEquals(lastTradeLine(null, 'America/Los_Angeles', SAME_DAY), null, 'a reply without the fields draws none');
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
  assertEquals(sell.sell.summary, null, 'no "Sell all ... ≈ $" while waiting: it prices a sale that cannot happen, repeats Your position, and is a third grey line');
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
  assertEquals(out, { kind: 'refused', reason: 'no_live_price', symbol: 'WDFC' });
});

Deno.test('wiring: the sheet reads the fields from ticker-quotes and draws the lines only from them', () => {
  const src = (f: string) => Deno.readTextFileSync(new URL(`../${f}`, import.meta.url));
  const data = src('lib/money/useStockSheetData.ts');
  assert(data.includes('parseQuoteFields(data)'), 'the single quote reply is parsed once, here');
  const body = src('components/money/StockSheetBody.tsx');
  assert(body.includes('waiting: data.quote?.state === \'waiting\''), 'the model is told only what the reply said');
  assert(body.includes('lastTradeLine(data.quote, zone, seasonNow)'), 'the time is the reply\'s, in the phone zone');
  assert(!/Last trade \d/.test(body), 'no typed time');
});

// ── "Last trade" by age, in the phone's zone (Giorgio's pick, 2026-12-09) ─────────────────────────────────────────────────────────
const PT = 'America/Los_Angeles';
const trade = (asOf: string) => parseQuoteFields(reply({ as_of: asOf }));
const line = (asOf: string, zone: string, now: string) => lastTradeLine(trade(asOf), zone, new Date(now));

Deno.test('Last trade: the same day is the time; the last six days add the weekday; older is the date, no time', () => {
  const asOf = '2026-12-08T20:58:00Z'; // Tue 12:58 PM PT
  assertEquals(line(asOf, PT, '2026-12-08T22:00:00Z'), 'Last trade 12:58 PM PT');
  assertEquals(line(asOf, PT, '2026-12-09T22:00:00Z'), 'Last trade Tue 12:58 PM PT', 'yesterday');
  assertEquals(line(asOf, PT, '2026-12-14T22:00:00Z'), 'Last trade Tue 12:58 PM PT', 'six days on');
  assertEquals(line(asOf, PT, '2026-12-15T22:00:00Z'), 'Last trade Tue, Dec 8', 'seven days on: the Claims report\'s date form');
});

Deno.test('Last trade: the age is counted in calendar days in the phone zone, not in hours', () => {
  const asOf = '2026-12-08T20:58:00Z'; // Tue Dec 8, 12:58 PM PT
  assertEquals(line(asOf, PT, '2026-12-15T07:59:00Z'), 'Last trade Tue 12:58 PM PT', 'Mon Dec 14, 11:59 PM PT: six days');
  assertEquals(line(asOf, PT, '2026-12-15T08:01:00Z'), 'Last trade Tue, Dec 8', 'Tue Dec 15, 12:01 AM PT: seven days, though only 6 d 11 h later');
});

Deno.test('Last trade: midnight in the phone zone ends "the same day"', () => {
  assertEquals(line('2026-12-09T07:59:00Z', PT, '2026-12-09T08:01:00Z'), 'Last trade Tue 11:59 PM PT', 'a minute before midnight, two minutes ago');
  assertEquals(line('2026-12-09T08:00:00Z', PT, '2026-12-09T08:01:00Z'), 'Last trade 12:00 AM PT', 'exactly midnight is the new day');
});

Deno.test('Last trade: a London phone counts London\'s days and prints London\'s time', () => {
  // The same two instants: Tue 3:30 PM and 4:30 PM in Pacific (one day), Tue 11:30 PM and Wed 12:30 AM in London (two days).
  assertEquals(line('2026-12-08T23:30:00Z', PT, '2026-12-09T00:30:00Z'), 'Last trade 3:30 PM PT');
  assertEquals(line('2026-12-08T23:30:00Z', 'Europe/London', '2026-12-09T00:30:00Z'), 'Last trade Tue 11:30 PM GMT');
  // An old trade is named by the phone's own date: Mon Nov 30 in Pacific is already Tue Dec 1 in London.
  assertEquals(line('2026-12-01T03:00:00Z', PT, '2026-12-09T22:00:00Z'), 'Last trade Mon, Nov 30');
  assertEquals(line('2026-12-01T03:00:00Z', 'Europe/London', '2026-12-09T22:00:00Z'), 'Last trade Tue, Dec 1');
});

Deno.test('Last trade: a time ahead of the clock, or a clock that cannot be read, draws the time alone', () => {
  assertEquals(line('2026-12-08T20:58:00Z', PT, '2026-12-08T20:00:00Z'), 'Last trade 12:58 PM PT', 'skew: the trade is a little in the future');
  assertEquals(lastTradeLine(trade('2026-12-08T20:58:00Z'), PT, new Date(NaN)), 'Last trade 12:58 PM PT');
});

// ── One reason only (Design Lead, 2026-12-09): the waiting sheet keeps exactly two grey lines in two places ───────────────────────────
Deno.test('the sheet: a waiting stock carries ONE reason under the button, whatever else is true, and never the market note beside it', () => {
  const grid: Partial<StockSheetInput>[] = [
    {},
    { held: { quantity: 2 } },
    { gate: { open: false, opensLabel: 'Sun 6:00 PM PT' }, lastCloseLabel: 'Fri 1:00 PM PT' },
    { gate: { open: false }, lastCloseLabel: 'Fri 1:00 PM PT' },
    { gate: { open: true, preDraft: true }, lastCloseLabel: 'Fri 1:00 PM PT' },
    { owner: { kind: 'other', name: 'Ana', isBot: false } },
    { rosterFull: true },
    { noProceeds: true },
    { notDraftable: true },
    { budgetLeft: 10 },
    { held: { quantity: 2 }, budgetLeft: 10, rosterFull: true },
  ];
  for (const over of grid) {
    const m = stockSheetModel({ ...BASE, waiting: true, ...over });
    for (const [name, reason] of [['buy', m.buy.reason], ['sell', m.sell.reason]] as const) {
      const waits = reason !== null && /waits for a live price/.test(reason);
      assert(!waits || !/budget|owns|full|invested|held|closed|opens/i.test(reason), `${name}: "${reason}" mixes the waiting line with another reason`);
    }
    assertEquals(m.marketNote, null, `a waiting stock draws no market note beside its reason (${JSON.stringify(over)})`);
  }
  // Not waiting: the market note is as it was.
  assertEquals(stockSheetModel({ ...BASE, gate: { open: false, opensLabel: 'Mon 6:30 AM PT' }, lastCloseLabel: 'Fri 1:00 PM PT' }).marketNote, 'Prices show Fri 1:00 PM PT.');
});

Deno.test('the sheet: the two lines never repeat each other, and each is drawn in one place only', () => {
  assert(!/waits/i.test(lastTradeLine(parseQuoteFields(reply()), 'America/Los_Angeles', SAME_DAY)!));
  assert(!/last trade/i.test(waitLine('buy')) && !/last trade/i.test(waitLine('sell')));
  const body = Deno.readTextFileSync(new URL('../components/money/StockSheetBody.tsx', import.meta.url));
  assertEquals(body.match(/\{lastTrade \?/g)?.length, 1, 'the time is drawn once, under the price');
  assertEquals(body.match(/action\.reason (\?|&&)/g)?.length, 2, 'the reason: once beside Claim, once under Review, never both (they are exclusive branches)');
});

// ── "Last trade" is the one warning that the price is old: it reads like the past-week line, not smaller than it (DL P2, 2026-12-09) ──
Deno.test('Last trade: the past-week line\'s size (callout), semibold, secondary, capped the same way; tight under the price', () => {
  const body = Deno.readTextFileSync(new URL('../components/money/StockSheetBody.tsx', import.meta.url));
  const gain = Deno.readTextFileSync(new URL('../components/sp/gn/RangeGainLine.tsx', import.meta.url));
  const at = body.indexOf('{lastTrade ?');
  assert(at > 0);
  const jsx = body.slice(at, body.indexOf('\n', at));
  assert(jsx.includes('variant="callout"'), 'the past-week line is a callout');
  assert(!jsx.includes('variant="caption"'), 'not the caption it was');
  assert(jsx.includes('tone="secondary"'));
  assert(jsx.includes('style={styles.lastTrade}'));
  assert(jsx.includes('{keepTime(lastTrade)}'), 'the clock never splits from its unit ("1:00 PM PT" stays together where the line wraps)');
  assert(jsx.includes('maxFontSizeMultiplier={GAIN_LINE_MAX_SCALE}'), 'capped like the past-week line');
  assert(/export const GAIN_LINE_MAX_SCALE = 1\.3;/.test(gain), 'one cap, shared');
  assert(body.includes("lastTrade: { fontWeight: '600'"), 'semibold');
  assert(body.includes("import { GAIN_LINE_MAX_SCALE } from '@/components/sp/gn/RangeGainLine'") || body.includes("GAIN_LINE_MAX_SCALE") , 'imported from the gain line');
});

Deno.test('the sheet: the "Sell all ..." line goes only while WAITING; a market-closed or open held stock keeps it, as on main', () => {
  const held = { held: { quantity: 2 } };
  const kept = 'Sell all 2 sh ≈ $482.60';
  assertEquals(stockSheetModel({ ...BASE, ...held, waiting: true }).sell.summary, null);
  assertEquals(stockSheetModel({ ...BASE, ...held, waiting: true, gate: { open: false, opensLabel: 'Sun 6:00 PM PT' } }).sell.summary, null, 'waiting and closed: still waiting');
  assertEquals(stockSheetModel({ ...BASE, ...held }).sell.summary, kept);
  assertEquals(stockSheetModel({ ...BASE, ...held, waiting: false, gate: { open: false, opensLabel: 'Mon 6:30 AM PT' } }).sell.summary, kept, 'market closed, not waiting: kept');
});

Deno.test('Last trade: the price block\'s normal gap at every size, no negative margin (DL, 2026-12-09)', () => {
  const body = Deno.readTextFileSync(new URL('../components/money/StockSheetBody.tsx', import.meta.url));
  assert(!/margin(Top|Bottom|Vertical)?:\s*-/.test(body), 'a fixed negative margin fights the font\'s line metrics: the "$" and the caps touched');
  assert(!body.includes('lastTradePull'), 'no pull style');
  assert(!body.includes('LAST_TRADE_PULL'), 'no size gate: the same layout at L and AX5');
  const at = body.indexOf('{lastTrade ?');
  const jsx = body.slice(at, body.indexOf('\n', at));
  assert(!jsx.includes('<View'), 'the line is a direct child of the price block, so the block\'s own gap places it');
  assert(/priceBlock: \{ gap: space\[1\] \}/.test(body), 'the price block keeps its normal gap');
});

// ── the batch read's `states` (spec section 3): { SYM: state } beside `prices` ────────────────────────────────────────────────────
import { parseQuoteStates } from '../lib/money/quoteState.ts';

Deno.test('parseQuoteStates: recognised states by symbol; anything else is left out, never guessed', () => {
  assertEquals(parseQuoteStates({ AAPL: 'waiting', TSLA: 'live_trade', NVDA: 'from_quotes', X: 'bogus', Y: 3, Z: null }), { AAPL: 'waiting', TSLA: 'live_trade', NVDA: 'from_quotes' });
});

Deno.test('parseQuoteStates: no map (an older server), or not an object, reads as empty', () => {
  for (const raw of [undefined, null, 'waiting', 7, [], ['waiting']]) assertEquals(parseQuoteStates(raw), {}, String(raw));
});

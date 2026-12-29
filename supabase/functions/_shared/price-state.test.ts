/**
 * Hermetic tests for the price state (price-state.ts; price spec sections 3, 4, 10). No network: every
 * request goes to a fake HttpGet that answers from a table and records the URLs.
 *
 * Run: deno test --allow-read supabase/functions/_shared/price-state.test.ts
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import {
  CLOSES_MAX_URL_LENGTH,
  CLOSES_SOURCE,
  closesBatchUrl,
  closesChunks,
  classifyHistory,
  classifyLatest,
  decideData,
  decidePriceRule,
  etDate,
  fetchCloses,
  fetchClosesMany,
  fetchDataPrice,
  fetchPriceState,
  type Fetched,
  type HttpAnswer,
  type HttpGet,
  judgeQuote,
  latestCompletedSession,
  needsRecheck,
  newestTrade,
  officialCloses,
  type PriceContext,
  Q_AGE_MS,
  Q_MIN_USD,
  Q_SPREAD,
  quoteDeepEnough,
  readPriceContext,
  type TradeRead,
  WINDOW_READ_ATTEMPTS,
  type WindowRow,
} from './price-state.ts';

// Wed 2026-12-02 20:36:00 ET (the measured run 2 of 2026-12-02): outside the regular hours.
const NOW = new Date('2026-12-03T01:36:00Z');
const NOW_MS = NOW.getTime();
const ago = (ms: number) => new Date(NOW_MS - ms).toISOString();

// AAPL's measured overnight quote at 20:35:51 ET: 350.90 x 351.13.
const liveQuote = (over: Record<string, unknown> = {}) => ({ bp: 350.9, bs: 100, ap: 351.13, as: 200, t: ago(9_000), ...over });

// ── judgeQuote: each of the four tests ─────────────────────────────────────────────────────────

Deno.test('judgeQuote: a fresh, tight, two-sided quote is live at its midpoint and its own time', () => {
  const v = judgeQuote(liveQuote(), NOW_MS);
  assert(v.live);
  if (v.live) {
    assertEquals(v.price, (350.9 + 351.13) / 2);
    assertEquals(v.asOfMs, NOW_MS - 9_000);
  }
});

Deno.test('judgeQuote: one-sided (a lone bid, a lone ask, a side with no size) is never live', () => {
  assertEquals(judgeQuote(liveQuote({ ap: 0, as: 0 }), NOW_MS), { live: false, why: 'one_sided' });
  assertEquals(judgeQuote(liveQuote({ bp: 0 }), NOW_MS), { live: false, why: 'one_sided' });
  assertEquals(judgeQuote(liveQuote({ bs: 0 }), NOW_MS), { live: false, why: 'one_sided' });
  assertEquals(judgeQuote(liveQuote({ as: undefined }), NOW_MS), { live: false, why: 'one_sided' });
  assertEquals(judgeQuote({ bp: 0, ap: 0 }, NOW_MS), { live: false, why: 'none' });
  assertEquals(judgeQuote(null, NOW_MS), { live: false, why: 'none' });
});

Deno.test('judgeQuote: crossed is never live; locked (bid = ask) is not crossed', () => {
  assertEquals(judgeQuote(liveQuote({ bp: 351.2, ap: 351.1 }), NOW_MS), { live: false, why: 'crossed' });
  assert(judgeQuote(liveQuote({ bp: 351, ap: 351 }), NOW_MS).live);
});

Deno.test('judgeQuote: OLD — past Q_AGE is not live; exactly Q_AGE is', () => {
  assertEquals(Q_AGE_MS, 60_000);
  assert(judgeQuote(liveQuote({ t: ago(Q_AGE_MS) }), NOW_MS).live);
  assertEquals(judgeQuote(liveQuote({ t: ago(Q_AGE_MS + 1) }), NOW_MS), { live: false, why: 'old' });
  // 12-07: the overnight feed's last quote of its session, tight but hours old (AAPL 0.5%): the age test refuses it.
  assertEquals(judgeQuote(liveQuote({ t: ago(3.7 * 3_600_000) }), NOW_MS), { live: false, why: 'old' });
});

Deno.test('judgeQuote: undated or far ahead of the clock is not live', () => {
  assertEquals(judgeQuote(liveQuote({ t: undefined }), NOW_MS), { live: false, why: 'undated' });
  assertEquals(judgeQuote(liveQuote({ t: 'yesterday' }), NOW_MS), { live: false, why: 'undated' });
  assertEquals(judgeQuote(liveQuote({ t: new Date(NOW_MS + 60_000).toISOString() }), NOW_MS), { live: false, why: 'future' });
  assert(judgeQuote(liveQuote({ t: new Date(NOW_MS + 2_000).toISOString() }), NOW_MS).live, 'small clock skew is allowed');
});

Deno.test('judgeQuote: WIDE — a spread past Q_SPREAD of the midpoint is not live; at it, is', () => {
  assertEquals(Q_SPREAD, 0.01);
  // mid 100, spread exactly 1.00 = 1%
  assert(judgeQuote(liveQuote({ bp: 99.5, ap: 100.5 }), NOW_MS).live);
  assertEquals(judgeQuote(liveQuote({ bp: 99.4, ap: 100.6 }), NOW_MS), { live: false, why: 'wide' });
  // a thin stock's measured overnight quote, 30% apart
  assertEquals(judgeQuote(liveQuote({ bp: 60, ap: 80 }), NOW_MS), { live: false, why: 'wide' });
});

Deno.test('judgeQuote: THIN — a side worth under $1,000 is not live; at it, is (security review F2)', () => {
  assertEquals(Q_MIN_USD, 1_000);
  const THIN = { live: false, why: 'thin' } as const;
  assert(judgeQuote(liveQuote({ bp: 25, ap: 25, bs: 40, as: 40 }), NOW_MS).live, 'exactly $1,000 on both sides');
  assertEquals(judgeQuote(liveQuote({ bp: 25, ap: 25, bs: 39, as: 40 }), NOW_MS), THIN, 'the bid alone is short');
  assertEquals(judgeQuote(liveQuote({ bp: 25, ap: 25, bs: 40, as: 39 }), NOW_MS), THIN, 'the ask alone is short');
  // what the night of 2026-12-28 showed: the busiest stocks quote well under 100 shares, worth $13,000 and more
  assert(judgeQuote(liveQuote({ bp: 343, ap: 343.4, bs: 40, as: 71 }), NOW_MS).live, '40 shares at $343');
  assertEquals(judgeQuote(liveQuote({ bp: 350, ap: 350.4, bs: 1, as: 1 }), NOW_MS), THIN, 'one share at $350');
  // accepted (the Planner, 2026-12-28): under $10, one round lot is not enough, and the stock waits
  assertEquals(judgeQuote(liveQuote({ bp: 9.99, ap: 9.99, bs: 100, as: 100 }), NOW_MS), THIN, '100 shares at $9.99');
  assert(judgeQuote(liveQuote({ bp: 5, ap: 5.01, bs: 200, as: 200 }), NOW_MS).live, '200 shares at $5');
});

Deno.test('quoteDeepEnough: each side is worth its size at ITS OWN price, not at the midpoint or the other side\'s', () => {
  // 100 shares: $1,000 at the ask, $999 at the bid. The midpoint would say $999.50, the ask's price $1,000.
  assertEquals(quoteDeepEnough(9.99, 10, 100, 100), false, 'the bid is $999');
  assertEquals(quoteDeepEnough(9.99, 10, 101, 100), true, 'the ask is exactly $1,000');
  assertEquals(quoteDeepEnough(10, 10.05, 100, 99), false, 'the ask is $994.95');
  assertEquals(quoteDeepEnough(10, 10.05, 100, 99.51), true, 'the ask is over $1,000 at its own price, under it at the bid\'s');
});

// ── classify ───────────────────────────────────────────────────────────────────────────────────

Deno.test('classify: 404 on a LATEST endpoint is "none"; other refusals and status 0 fail', () => {
  assertEquals(classifyLatest({ ok: false, status: 404, text: 'no trade found for UTMD' }), { kind: 'none' });
  assertEquals(classifyLatest({ ok: false, status: 500, text: '' }), { kind: 'failed', status: 500 });
  assertEquals(classifyLatest({ ok: false, status: 0, text: '' }), { kind: 'failed', status: 0 });
  assertEquals(classifyLatest({ ok: false, status: 403, text: 'subscription does not permit querying BOATS data' }), { kind: 'failed', status: 403 });
});

Deno.test('classify: the recent-SIP 403 on history is "not available yet" (none); any other 403 fails', () => {
  assertEquals(classifyHistory({ ok: false, status: 403, text: '{"message":"subscription does not permit querying recent SIP data"}' }), { kind: 'none' });
  assertEquals(classifyHistory({ ok: false, status: 403, text: 'forbidden' }), { kind: 'failed', status: 403 });
  assertEquals(classifyHistory({ ok: false, status: 400, text: 'invalid feed: delayed_sip' }), { kind: 'failed', status: 400 });
  assertEquals(classifyHistory({ ok: false, status: 404, text: '' }), { kind: 'failed', status: 404 });
});

// ── decideData: the second bullet of section 4, and failures at each step ──────────────────────

const ok = (body: Record<string, unknown>): Fetched => ({ kind: 'ok', body });
const NONE: Fetched = { kind: 'none' };
const FAIL = (status = 500): Fetched => ({ kind: 'failed', status });
const latestTrade = (feed: string, read: Fetched): TradeRead => ({ feed, kind: 'latest', read });
const sipTrades = (read: Fetched): TradeRead => ({ feed: 'sip', kind: 'history', read });
const trade = (p: number, msAgo: number) => ({ trade: { p, t: ago(msAgo), s: 100 } });

Deno.test('decideData: the first live quote prices from_quotes, tradable, with its time; overnight before iex', () => {
  const r = decideData({ nowMs: NOW_MS, quotes: [{ feed: 'overnight', read: ok({ quote: liveQuote() }) }] });
  assertEquals(r, {
    ok: true,
    value: { price: (350.9 + 351.13) / 2, source: 'overnight.quote.mid', state: 'from_quotes', asOf: ago(9_000), tradable: true, rule: 'data' },
  });
  const viaIex = decideData({
    nowMs: NOW_MS,
    quotes: [{ feed: 'overnight', read: ok({ quote: liveQuote({ t: ago(3_600_000) }) }) }, { feed: 'iex', read: ok({ quote: liveQuote({ bp: 10, ap: 10.02 }) }) }],
  });
  assert(viaIex.ok && viaIex.value.source === 'iex.quote.mid' && viaIex.value.price === 10.01);
});

Deno.test('decideData: no live quote -> waiting at the NEWEST real trade across overnight, iex and sip, never tradable', () => {
  const r = decideData({
    nowMs: NOW_MS,
    quotes: [{ feed: 'overnight', read: ok({ quote: liveQuote({ t: ago(3_600_000) }) }) }, { feed: 'iex', read: NONE }],
    trades: [
      latestTrade('overnight', ok(trade(350.82, 26 * 60_000))),
      latestTrade('iex', ok(trade(351.0, 4.4 * 3_600_000))),
      sipTrades(ok({ trades: [{ p: 350.7, t: ago(17 * 60_000) }] })),
    ],
  });
  assertEquals(r, {
    ok: true,
    value: { price: 350.7, source: 'sip.trade.p', state: 'waiting', asOf: ago(17 * 60_000), tradable: false, rule: 'data' },
  });
});

Deno.test('decideData: a failed QUOTE read is waiting only because the trade reads succeeded', () => {
  const r = decideData({
    nowMs: NOW_MS,
    quotes: [{ feed: 'overnight', read: FAIL(500) }, { feed: 'iex', read: FAIL(0) }],
    trades: [latestTrade('overnight', NONE), latestTrade('iex', ok(trade(70.5, 4.7 * 3_600_000))), sipTrades(NONE)],
  });
  assert(r.ok && r.value.state === 'waiting' && r.value.price === 70.5 && r.value.tradable === false);
});

Deno.test('decideData: quote AND trade reads failed -> the existing error, never a price', () => {
  const r = decideData({
    nowMs: NOW_MS,
    quotes: [{ feed: 'overnight', read: FAIL(500) }, { feed: 'iex', read: FAIL(500) }],
    trades: [latestTrade('overnight', FAIL(500)), latestTrade('iex', FAIL(503)), sipTrades(FAIL(500))],
  });
  assertEquals(r.ok, false);
  // ... even when a daily close could be had: both reads failing is the spec's error, not a waiting price.
  const withClose = decideData({
    nowMs: NOW_MS,
    quotes: [{ feed: 'overnight', read: FAIL(500) }, { feed: 'iex', read: FAIL(500) }],
    trades: [latestTrade('overnight', FAIL(500)), latestTrade('iex', FAIL(503)), sipTrades(FAIL(500))],
    close: ok({ bars: [{ t: '2026-12-01T05:00:00Z', c: 12.3 }] }),
  });
  assertEquals(withClose.ok, false);
});

Deno.test('decideData: a failed trade read is skipped, never a price; the newest trade among the reads that answered prices it', () => {
  const good = [
    latestTrade('overnight', ok(trade(350.82, 26 * 60_000))),
    latestTrade('iex', ok(trade(351.0, 4.4 * 3_600_000))),
    sipTrades(ok({ trades: [{ p: 350.7, t: ago(17 * 60_000) }] })),
  ];
  const expected = ['sip.trade.p', 'sip.trade.p', 'overnight.trade.p']; // the newest is sip's (17 min) unless sip failed
  for (const failing of [0, 1, 2]) {
    const reads = good.map((r, i) => (i === failing ? { ...r, read: FAIL(502) } : r));
    const r = decideData({ nowMs: NOW_MS, quotes: [{ feed: 'overnight', read: NONE }, { feed: 'iex', read: NONE }], trades: reads });
    assert(r.ok && r.value.state === 'waiting', `trade read ${failing} failed`);
    if (r.ok) assertEquals(r.value.source, expected[failing]);
  }
});

Deno.test('decideData: every trade read failed but a quote read answered -> the next source, the daily close', () => {
  const r = decideData({
    nowMs: NOW_MS,
    quotes: [{ feed: 'overnight', read: NONE }, { feed: 'iex', read: FAIL(500) }],
    trades: [latestTrade('overnight', FAIL(500)), latestTrade('iex', FAIL(0)), sipTrades(FAIL(500))],
    close: ok({ bars: [{ t: '2026-12-01T05:00:00Z', c: 12.3 }] }),
  });
  assert(r.ok && r.value.state === 'waiting' && r.value.price === 12.3 && r.value.asOf === '2026-12-01T05:00:00.000Z');
});

Deno.test('decideData: no trade anywhere -> waiting at the last daily close with its time; a failed close read is an error; none at all is no_price', () => {
  const noTrades = [latestTrade('overnight', NONE), latestTrade('iex', NONE), sipTrades(ok({ trades: [] }))];
  const quotes = [{ feed: 'overnight', read: NONE }, { feed: 'iex', read: NONE }];
  const closed = decideData({
    nowMs: NOW_MS, quotes, trades: noTrades,
    close: ok({ bars: [{ t: '2026-12-01T05:00:00Z', c: 12.3 }, { t: '2026-11-30T05:00:00Z', c: 12.0 }] }),
  });
  assertEquals(closed, {
    ok: true,
    value: { price: 12.3, source: `${CLOSES_SOURCE.feed}.bar1d.c`, state: 'waiting', asOf: '2026-12-01T05:00:00.000Z', tradable: false, rule: 'data' },
  });
  assertEquals(decideData({ nowMs: NOW_MS, quotes, trades: noTrades, close: FAIL(500) }), { ok: false, error: { step: 'close', status: 500 } });
  assertEquals(decideData({ nowMs: NOW_MS, quotes, trades: noTrades, close: NONE }), { ok: false, error: null });
  assertEquals(decideData({ nowMs: NOW_MS, quotes, trades: noTrades, close: ok({ bars: [] }) }), { ok: false, error: null });
});

Deno.test('decideData: a trade without a price or a time is not a real trade', () => {
  const r = newestTrade([
    latestTrade('overnight', ok({ trade: { p: 0, t: ago(1) } })),
    latestTrade('iex', ok({ trade: { p: 10 } })),
    sipTrades(ok({ trades: [{ p: 9, t: 'nope' }] })),
  ]);
  assertEquals(r, { kind: 'none', failure: null });
});

Deno.test('decideData: EVERY answer with a price under the data rule carries as_of (a waiting stock always says when)', () => {
  const cases = [
    decideData({ nowMs: NOW_MS, quotes: [{ feed: 'overnight', read: ok({ quote: liveQuote() }) }] }),
    decideData({ nowMs: NOW_MS, quotes: [{ feed: 'overnight', read: NONE }], trades: [latestTrade('iex', ok(trade(5, 1000)))] }),
    decideData({ nowMs: NOW_MS, quotes: [{ feed: 'overnight', read: NONE }], trades: [latestTrade('iex', NONE)], close: ok({ bars: [{ t: '2026-12-01T05:00:00Z', c: 5 }] }) }),
  ];
  for (const r of cases) assert(r.ok && typeof r.value.asOf === 'string' && r.value.price > 0);
});

// ── decidePriceRule ────────────────────────────────────────────────────────────────────────────

const row = (over: Partial<WindowRow>): WindowRow => ({
  status: 'open', reason: 'regular_session', session_open_at: null, session_close_at: null, next_open_at: null, trading_day: null,
  schedule: 'extended', ...over,
});
const CAL = [
  { date: '2026-12-01', openEt: '09:30', closeEt: '16:00' },
  { date: '2026-12-02', openEt: '09:30', closeEt: '16:00' },
  { date: '2026-12-03', openEt: '09:30', closeEt: '16:00' },
  { date: '2026-12-04', openEt: '09:30', closeEt: '13:00' },
];

Deno.test('decidePriceRule: `regular` in force is today\'s method at any hour', () => {
  assertEquals(decidePriceRule(NOW, { row: row({ schedule: 'regular', status: 'closed' }), calendar: null }), 'regular');
  assertEquals(needsRecheck({ row: row({ schedule: 'regular' }), calendar: null }), false);
});

Deno.test('decidePriceRule: another schedule: inside the trading day\'s regular hours is today\'s method, outside is the data rule', () => {
  const ctx = (tradingDay: string): PriceContext => ({ row: row({ trading_day: tradingDay }), calendar: CAL });
  assertEquals(decidePriceRule(new Date('2026-12-02T15:00:00Z'), ctx('2026-12-02')), 'regular'); // 10:00 ET
  assertEquals(decidePriceRule(new Date('2026-12-02T14:29:59Z'), ctx('2026-12-02')), 'data'); // 9:29:59 ET
  assertEquals(decidePriceRule(new Date('2026-12-02T21:00:00Z'), ctx('2026-12-02')), 'data'); // 16:00 ET, exclusive
  assertEquals(decidePriceRule(NOW, ctx('2026-12-03')), 'data'); // the overnight before Thursday
  assertEquals(decidePriceRule(new Date('2026-12-04T18:30:00Z'), ctx('2026-12-04')), 'data'); // 13:30 ET on a half day
  assertEquals(needsRecheck(ctx('2026-12-02')), true);
});

Deno.test('decidePriceRule: an unreadable row or calendar, or a closed window, is the data rule (never an old price shown as live)', () => {
  const at10 = new Date('2026-12-02T15:00:00Z');
  assertEquals(decidePriceRule(at10, { row: null, calendar: CAL }), 'data');
  assertEquals(decidePriceRule(at10, { row: row({ trading_day: '2026-12-02' }), calendar: null }), 'data');
  assertEquals(decidePriceRule(at10, { row: row({ status: 'closed', trading_day: null }), calendar: CAL }), 'data');
  assertEquals(decidePriceRule(at10, { row: row({ schedule: null, status: 'unknown' }), calendar: CAL }), 'data');
});

// ── officialCloses ─────────────────────────────────────────────────────────────────────────────

const dbar = (date: string, c: number) => ({ t: `${date}T05:00:00Z`, o: c, h: c, l: c, c, v: 1 });

Deno.test('officialCloses: the two newest closed sessions, newest first, by DATE whatever the order', () => {
  const bars = [dbar('2026-12-01', 349.46), dbar('2026-12-02', 351.07), dbar('2026-11-30', 340)];
  assertEquals(officialCloses(bars, CAL, NOW), [{ date: '2026-12-02', close: 351.07 }, { date: '2026-12-01', close: 349.46 }]);
});

Deno.test('officialCloses: today\'s bar is NOT a close until its close + 16 minutes', () => {
  const bars = [dbar('2026-12-01', 349.46), dbar('2026-12-02', 351.07)];
  // 3:00 PM ET on 12-02: the 12-02 bar is unfinished.
  assertEquals(officialCloses(bars, CAL, new Date('2026-12-02T20:00:00Z')), [{ date: '2026-12-01', close: 349.46 }]);
  // 4:15 PM ET: still within the sip delay.
  assertEquals(officialCloses(bars, CAL, new Date('2026-12-02T21:15:00Z'))[0].date, '2026-12-01');
  // 4:16 PM ET: final.
  assertEquals(officialCloses(bars, CAL, new Date('2026-12-02T21:16:00Z'))[0], { date: '2026-12-02', close: 351.07 });
  // a half day closes at 13:00: final from 13:16.
  const half = [dbar('2026-12-03', 1), dbar('2026-12-04', 2)];
  assertEquals(officialCloses(half, CAL, new Date('2026-12-04T18:16:00Z'))[0], { date: '2026-12-04', close: 2 });
});

Deno.test('officialCloses: a bar on a date that is not a trading day, or with no close, is skipped; fewer than two when there are fewer', () => {
  assertEquals(officialCloses([dbar('2026-11-29', 5), dbar('2026-12-01', 0), dbar('2026-12-02', 7)], CAL, NOW), [{ date: '2026-12-02', close: 7 }]);
  assertEquals(officialCloses([], CAL, NOW), []);
  assertEquals(officialCloses({ not: 'a list' }, CAL, NOW), []);
});

Deno.test('etDate: midnight-ET daily bars land on their own date in both seasons', () => {
  assertEquals(etDate(Date.parse('2026-12-02T05:00:00Z')), '2026-12-02');
  assertEquals(etDate(Date.parse('2026-07-02T04:00:00Z')), '2026-07-02');
  assertEquals(etDate(Date.parse('2026-12-03T01:36:00Z')), '2026-12-02');
});

// ── The fetch layer, with a fake supplier ──────────────────────────────────────────────────────

type Route = string;
/** A fake HttpGet: the first route whose key the URL contains answers; anything unexpected FAILS the test. */
function fakeGet(routes: Record<Route, HttpAnswer | Record<string, unknown>>) {
  const urls: string[] = [];
  const get: HttpGet = (url: string) => {
    urls.push(url);
    for (const [k, v] of Object.entries(routes)) {
      if (url.includes(k)) {
        if ('ok' in v && typeof v.ok === 'boolean' && 'status' in v) return Promise.resolve(v as HttpAnswer);
        return Promise.resolve({ ok: true, status: 200, body: v as Record<string, unknown> });
      }
    }
    throw new Error(`unexpected url ${url}`);
  };
  return { get, urls };
}
const fail = (status: number, text = ''): HttpAnswer => ({ ok: false, status, text });

Deno.test('fetchDataPrice: a live overnight quote stops there: no iex quote and no trade is asked', async () => {
  const { get, urls } = fakeGet({ 'quotes/latest?feed=overnight': { quote: liveQuote() } });
  const r = await fetchDataPrice('AAPL', NOW, get);
  assert(r.ok && r.value.state === 'from_quotes');
  assertEquals(urls.length, 1);
});

Deno.test('fetchDataPrice: no live quote -> both latest trades and the sip history at once; the close only when no trade', async () => {
  const { get, urls } = fakeGet({
    'quotes/latest?feed=overnight': { quote: liveQuote({ t: ago(4 * 3_600_000) }) },
    'quotes/latest?feed=iex': { quote: liveQuote({ ap: 0 }) },
    'trades/latest?feed=overnight': fail(404, 'no trade found for UTMD'),
    'trades/latest?feed=iex': trade(70.5, 4.7 * 3_600_000),
    'trades?feed=sip': fail(403, 'subscription does not permit querying recent SIP data'),
  });
  const r = await fetchDataPrice('UTMD', NOW, get);
  assert(r.ok && r.value.state === 'waiting' && r.value.price === 70.5 && r.value.source === 'iex.trade.p');
  assertEquals(urls.length, 5);
  assert(!urls.some((u) => u.includes('/bars')), 'no close read when a trade was found');
});

Deno.test('fetchDataPrice: never a sip or boats LATEST endpoint; sip history ends at least 16 minutes back', async () => {
  const { get, urls } = fakeGet({
    'quotes/latest': { quote: null },
    'trades/latest': fail(404),
    'trades?feed=sip': { trades: [] },
    '/bars?feed=sip': { bars: [dbar('2026-12-01', 12)] },
  });
  const r = await fetchDataPrice('PSCU', NOW, get);
  assert(r.ok && r.value.state === 'waiting' && r.value.price === 12);
  for (const u of urls) {
    assert(!/\/latest\?feed=(sip|boats|delayed_sip)/.test(u), u);
    assert(!u.includes('delayed_sip'), u);
  }
  const hist = urls.find((u) => u.includes('trades?feed=sip'))!;
  const end = Date.parse(decodeURIComponent(new URL(hist).searchParams.get('end')!));
  assert(NOW_MS - end >= 15 * 60_000, 'end is at least 15 minutes old');
});

Deno.test('fetchDataPrice: the FIRST source fails and a later one has the price: the lookup moves on, never stops', async () => {
  // the overnight quote read fails (timeout), the iex quote is live -> from_quotes
  {
    const { get, urls } = fakeGet({ 'quotes/latest?feed=overnight': fail(0), 'quotes/latest?feed=iex': { quote: liveQuote() } });
    const r = await fetchDataPrice('AAPL', NOW, get);
    assert(r.ok && r.value.state === 'from_quotes' && r.value.source === 'iex.quote.mid');
    assertEquals(urls.length, 2);
  }
  // both quotes fail, the overnight trade fails, the iex trade answers -> waiting at the iex trade
  {
    const { get } = fakeGet({
      'quotes/latest': fail(500), 'trades/latest?feed=overnight': fail(503), 'trades/latest?feed=iex': trade(70.5, 3_600_000),
      'trades?feed=sip': fail(403, 'subscription does not permit querying recent SIP data'),
    });
    const r = await fetchDataPrice('UTMD', NOW, get);
    assert(r.ok && r.value.state === 'waiting' && r.value.price === 70.5);
  }
  // the quotes answer with nothing live, every trade read fails, the daily close has it
  {
    const { get, urls } = fakeGet({
      'quotes/latest': { quote: liveQuote({ t: ago(3_600_000) }) }, 'trades': fail(500), '/bars?feed=sip': { bars: [dbar('2026-12-01', 12)] },
    });
    const r = await fetchDataPrice('X', NOW, get);
    assert(r.ok && r.value.state === 'waiting' && r.value.price === 12);
    assert(urls.some((u) => u.includes('/bars?feed=sip')), 'the close was tried');
  }
});

Deno.test('fetchDataPrice: a THIN overnight quote is passed over for the iex quote; both thin -> waiting at the last trade', async () => {
  {
    const { get } = fakeGet({ 'quotes/latest?feed=overnight': { quote: liveQuote({ bs: 1, as: 1 }) }, 'quotes/latest?feed=iex': { quote: liveQuote() } });
    const r = await fetchDataPrice('AAPL', NOW, get);
    assert(r.ok && r.value.state === 'from_quotes' && r.value.source === 'iex.quote.mid');
  }
  {
    const { get } = fakeGet({
      'quotes/latest': { quote: liveQuote({ bs: 2, as: 300 }) },
      'trades/latest?feed=iex': trade(350.5, 600_000), 'trades/latest?feed=overnight': fail(404), 'trades?feed=sip': { trades: [] },
    });
    const r = await fetchDataPrice('AAPL', NOW, get);
    assert(r.ok && r.value.state === 'waiting' && r.value.tradable === false && r.value.price === 350.5);
  }
});

Deno.test('fetchDataPrice: a network failure at EACH step', async () => {
  // quote reads fail, trades answer -> waiting
  {
    const { get } = fakeGet({ 'quotes/latest': fail(0), 'trades/latest?feed=overnight': trade(1, 1000), 'trades/latest?feed=iex': fail(404), 'trades?feed=sip': { trades: [] } });
    const r = await fetchDataPrice('X', NOW, get);
    assert(r.ok && r.value.state === 'waiting' && r.value.price === 1);
  }
  // quote and trade reads fail -> error
  {
    const { get } = fakeGet({ 'quotes/latest': fail(0), 'trades': fail(0), '/bars': { bars: [dbar('2026-12-01', 12)] } });
    const r = await fetchDataPrice('X', NOW, get);
    assertEquals(r.ok, false);
  }
  // no trade, the close read fails -> error, never a price
  {
    const { get } = fakeGet({ 'quotes/latest': fail(404), 'trades/latest': fail(404), 'trades?feed=sip': { trades: [] }, '/bars': fail(500) });
    const r = await fetchDataPrice('X', NOW, get);
    assertEquals(r, { ok: false, error: { step: 'close', status: 500 } });
  }
});

Deno.test('fetchPriceState: routes by the rule: `regular` asks only the iex chain', async () => {
  const { get, urls } = fakeGet({ 'trades/latest?feed=iex': trade(351, 4 * 3_600_000) });
  const r = await fetchPriceState('AAPL', { row: row({ schedule: 'regular', status: 'closed' }), calendar: null }, NOW, get);
  assertEquals(r, { ok: true, value: { price: 351, source: 'trade.p', state: 'live_trade', asOf: ago(4 * 3_600_000), tradable: true, rule: 'regular' } });
  assertEquals(urls.length, 1);
});

Deno.test('fetchCloses: null when the calendar or the bars cannot be read, or sip says not yet; a list otherwise', async () => {
  const many = (bars: unknown[]) => ({ bars: { A: bars }, next_page_token: null });
  const good = fakeGet({ '/stocks/bars?symbols=A&feed=sip': many([dbar('2026-12-01', 1), dbar('2026-12-02', 2)]) });
  assertEquals(await fetchCloses('A', NOW, CAL, good.get), [{ date: '2026-12-02', close: 2 }, { date: '2026-12-01', close: 1 }]);
  const url = new URL(good.urls[0]);
  assertEquals(url.searchParams.get('feed'), 'sip');
  assertEquals(url.searchParams.get('timeframe'), '1Day');
  assert(NOW_MS - Date.parse(url.searchParams.get('end')!) >= 15 * 60_000);
  assertEquals(await fetchCloses('A', NOW, null, good.get), null);
  assertEquals(await fetchCloses('A', NOW, CAL, fakeGet({ '/bars': fail(500) }).get), null);
  assertEquals(await fetchCloses('A', NOW, CAL, fakeGet({ '/bars': fail(403, 'subscription does not permit querying recent SIP data') }).get), null);
  // a complete answer with no bar for the symbol, or only one close: fewer than two, so not carried
  // (a long halt would otherwise read as "no close" or one close; Copilot, #759)
  assertEquals(await fetchCloses('A', NOW, CAL, fakeGet({ '/stocks/bars?symbols=A': { bars: {}, next_page_token: null } }).get), null);
  assertEquals(await fetchCloses('A', NOW, CAL, fakeGet({ '/stocks/bars?symbols=A': many([dbar('2026-12-02', 2)]) }).get), null);
});

Deno.test('fetchClosesMany: one request per URL-length chunk; pages followed; a chunk unfinished after the page cap has NO closes', async () => {
  const syms = Array.from({ length: 400 }, (_, i) => `S${String(i).padStart(4, '0')}`.replace(/\d/g, (d) => 'ABCDEFGHIJ'[Number(d)]));
  const chunks = closesChunks(syms, NOW);
  assert(chunks.length > 1, 'cut by URL length');
  for (const c of chunks) assert(closesBatchUrl(c, NOW, 'x'.repeat(150)).length <= CLOSES_MAX_URL_LENGTH);
  assertEquals(chunks.flat(), syms, 'every symbol once, in order');
  // pages: page 1 has A, page 2 has B; both closes come through
  const urls: string[] = [];
  const paged: HttpGet = (u) => {
    urls.push(u);
    const page2 = u.includes('page_token=p2');
    return Promise.resolve({ ok: true, status: 200, body: page2 ? { bars: { B: [dbar('2026-12-01', 3), dbar('2026-12-02', 5)] }, next_page_token: null } : { bars: { A: [dbar('2026-12-01', 2), dbar('2026-12-02', 4)] }, next_page_token: 'p2' } });
  };
  const got = await fetchClosesMany(['A', 'B'], NOW, CAL, paged);
  assertEquals([got.get('A'), got.get('B')], [[{ date: '2026-12-02', close: 4 }, { date: '2026-12-01', close: 2 }], [{ date: '2026-12-02', close: 5 }, { date: '2026-12-01', close: 3 }]]);
  assertEquals(urls.length, 2);
  // never-ending pages: no closes for the chunk (never a partial list read as complete)
  const endless: HttpGet = () => Promise.resolve({ ok: true, status: 200, body: { bars: { A: [dbar('2026-12-02', 4)] }, next_page_token: 'more' } });
  const capped = await fetchClosesMany(['A'], NOW, CAL, endless);
  assertEquals(capped.get('A'), null);
  // a later page failing: the chunk has no closes
  let n = 0;
  const failSecond: HttpGet = () => Promise.resolve(++n === 1 ? { ok: true, status: 200, body: { bars: { A: [] }, next_page_token: 'p2' } } : { ok: false, status: 500, text: '' });
  assertEquals((await fetchClosesMany(['A'], NOW, CAL, failSecond)).get('A'), null);
});

Deno.test('latestCompletedSession: the newest day whose close + 16 minutes has passed', () => {
  assertEquals(latestCompletedSession(CAL, NOW), '2026-12-02');
  assertEquals(latestCompletedSession(CAL, new Date('2026-12-02T21:15:00Z')), '2026-12-01'); // 16:15 ET on 12-02
  assertEquals(latestCompletedSession(CAL, new Date('2026-12-02T21:16:00Z')), '2026-12-02');
});

// ── readPriceContext ───────────────────────────────────────────────────────────────────────────

function fakeAdmin(opts: { rpc?: { data: unknown; error: unknown }; calendar?: { data: unknown; error: unknown } }) {
  const calls: string[] = [];
  const admin = {
    rpc: (fn: string) => {
      calls.push(`rpc:${fn}`);
      return Promise.resolve(opts.rpc ?? { data: [row({ schedule: 'regular' })], error: null });
    },
    from: (t: string) => {
      calls.push(`from:${t}`);
      const q = {
        select: () => q, gte: () => q, lte: () => q,
        order: () => Promise.resolve(opts.calendar ?? { data: [{ session_date: '2026-12-02', open_et: '09:30:00', close_et: '16:00:00' }], error: null }),
      };
      return q;
    },
  };
  return { admin, calls };
}

Deno.test('readPriceContext: under `regular`, with the row given and no closes wanted (record-trade), nothing is read', async () => {
  const { admin, calls } = fakeAdmin({});
  const ctx = await readPriceContext(admin, NOW, { windowRow: row({ schedule: 'regular' }), withCloses: false });
  assertEquals(calls, []);
  assertEquals(ctx.calendar, null);
});

Deno.test('readPriceContext: a failed window read is asked ONCE more before falling to the data rule', async () => {
  let n = 0;
  const calls: string[] = [];
  const admin = {
    rpc: (fn: string) => {
      calls.push(`rpc:${fn}`);
      return Promise.resolve(++n === 1 ? { data: null, error: { code: 'XX000' } } : { data: [row({ schedule: 'regular' })], error: null });
    },
    from: (t: string) => {
      calls.push(`from:${t}`);
      const q = { select: () => q, gte: () => q, lte: () => q, order: () => Promise.resolve({ data: [], error: null }) };
      return q;
    },
  };
  const ctx = await readPriceContext(admin, NOW, { withCloses: true });
  assertEquals(decidePriceRule(NOW, ctx), 'regular');
  assertEquals(calls.filter((c) => c.startsWith('rpc:')).length, WINDOW_READ_ATTEMPTS);
});

Deno.test('readPriceContext: a resolved rpc error or calendar error is null (destructured, never thrown or guessed)', async () => {
  const a = fakeAdmin({ rpc: { data: null, error: { code: 'XX000' } }, calendar: { data: null, error: { code: '42501' } } });
  const ctx = await readPriceContext(a.admin, NOW, { withCloses: true });
  assertEquals(ctx, { row: null, calendar: null });
  assertEquals(decidePriceRule(NOW, ctx), 'data');
  const b = fakeAdmin({});
  const ok2 = await readPriceContext(b.admin, NOW, { withCloses: true });
  assertEquals(ok2.calendar, [{ date: '2026-12-02', openEt: '09:30', closeEt: '16:00' }]);
  assertEquals(b.calls, ['rpc:trading_window_status', 'from:market_calendar']);
});

Deno.test('fetchDataPrice: a quote fresh when asked but past Q_AGE when its reply lands is NOT from_quotes (Copilot, #759)', async () => {
  // 59 s old at NOW; the reply takes 2 s, so it is 61 s old when judged.
  const { get } = fakeGet({
    'quotes/latest?feed=overnight': { quote: liveQuote({ t: ago(59_000) }) },
    'quotes/latest?feed=iex': { quote: liveQuote({ t: ago(59_000) }) },
    'trades/latest?feed=overnight': fail(404, 'no trade found'),
    'trades/latest?feed=iex': trade(351, 60_000),
    'trades?feed=sip': fail(403, 'subscription does not permit querying recent SIP data'),
  });
  let elapsed = 0;
  const slow: typeof get = async (u) => { const r = await get(u); elapsed += 2_000; return r; };
  const r = await fetchDataPrice('AAPL', NOW, slow, () => elapsed);
  assert(!(r.ok && r.value.state === 'from_quotes'), 'judged at the reply, not at the request');
  // The same quote with an instant reply is live.
  const fast = await fetchDataPrice('AAPL', NOW, get, () => 0);
  assert(fast.ok && fast.value.state === 'from_quotes');
});

Deno.test('fetchClosesMany: fewer than two official closes in the look-back (a long halt) -> no closes, never a one-item list (Copilot, #759)', async () => {
  const one: HttpGet = () => Promise.resolve({ ok: true, status: 200, body: { bars: { HALT: [dbar('2026-12-01', 9)] }, next_page_token: null } });
  assertEquals((await fetchClosesMany(['HALT'], NOW, CAL, one)).get('HALT'), null);
});

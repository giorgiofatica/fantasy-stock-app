/**
 * Field tests for the replies of `quote` (single and batch) and `ticker-quotes` (quote-answer.ts;
 * price spec section 3): the four added fields, the batch maps, per-symbol handling of a MIXED batch,
 * and Giorgio's 2026-12-18 rule that a waiting stock always carries a price and its time.
 *
 * Run: deno test --allow-read supabase/functions/_shared/quote-answer.test.ts
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import type { HttpAnswer, HttpGet, PriceContext, WindowRow } from './price-state.ts';
import {
  batchQuote,
  ClosesCache,
  closesFor,
  contextCache,
  type LegacyGet,
  type QuoteCache,
  type QuoteDeps,
  singleQuote,
} from './quote-answer.ts';

const NOW = new Date('2026-12-03T01:36:00Z'); // Wed 20:36 ET
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();

const EXTENDED: PriceContext = {
  row: { status: 'open', reason: 'regular_session', session_open_at: null, session_close_at: null, next_open_at: null, trading_day: '2026-12-03', schedule: 'extended' } as WindowRow,
  calendar: [
    { date: '2026-12-01', openEt: '09:30', closeEt: '16:00' },
    { date: '2026-12-02', openEt: '09:30', closeEt: '16:00' },
    { date: '2026-12-03', openEt: '09:30', closeEt: '16:00' },
  ],
};
const dbar = (date: string, c: number) => ({ t: `${date}T05:00:00Z`, o: c, h: c, l: c, c, v: 1 });
const CLOSES = { bars: [dbar('2026-12-01', 349.46), dbar('2026-12-02', 351.07)] };
const fail = (status: number, text = ''): HttpAnswer => ({ ok: false, status, text });

/**
 * Per-symbol supplier: `${SYM}|${pattern}` keys. Unmatched -> 404. The BATCHED closes read
 * (`/stocks/bars?symbols=A,B`) answers each listed symbol from its `SYM|closes` route, else its
 * `SYM|/bars?feed=sip` route; any listed symbol's failure fails the whole request (as one request does).
 */
function supplier(routes: Record<string, HttpAnswer | Record<string, unknown>>, calls: string[] = []): HttpGet {
  return (url: string) => {
    calls.push(url);
    const many = url.match(/\/stocks\/bars\?symbols=([^&]+)/);
    if (many) {
      const bars: Record<string, unknown[]> = {};
      for (const sym of decodeURIComponent(many[1]).split(',')) {
        const v = routes[`${sym}|closes`] ?? routes[`${sym}|/bars?feed=sip`];
        if (!v) continue;
        if ('ok' in v && 'status' in v && typeof v.ok === 'boolean') {
          if (!v.ok) return Promise.resolve(v as HttpAnswer);
          continue;
        }
        const list = (v as { bars?: unknown[] }).bars;
        if (Array.isArray(list) && list.length) bars[sym] = list;
      }
      return Promise.resolve({ ok: true, status: 200, body: { bars, next_page_token: null } });
    }
    const sym = url.match(/\/stocks\/([^/]+)\//)?.[1] ?? '';
    for (const [k, v] of Object.entries(routes)) {
      const [s, pat] = k.split('|');
      if (s === sym && url.includes(pat)) {
        if ('ok' in v && 'status' in v && typeof v.ok === 'boolean') return Promise.resolve(v as HttpAnswer);
        return Promise.resolve({ ok: true, status: 200, body: v as Record<string, unknown> });
      }
    }
    return Promise.resolve(fail(404, 'not found'));
  };
}
const legacy: LegacyGet = (url) =>
  Promise.resolve(url.includes('/snapshot') ? { ok: true, status: 200, body: { prevDailyBar: { c: 100 }, dailyBar: { o: 101 } } } : { ok: false, status: 404, preview: '' });

function memCache(): QuoteCache & { map: Map<string, unknown> } {
  const map = new Map<string, unknown>();
  return { map, get: (s) => map.get(s) ?? null, set: (s, d) => void map.set(s, d) };
}
const deps = (get: HttpGet, ctx: PriceContext = EXTENDED, cache: QuoteCache = memCache(), closesCache = new ClosesCache()): QuoteDeps => ({
  context: () => Promise.resolve(ctx), now: () => NOW, get, legacyGet: legacy, cache, closesCache,
});

const live = { quote: { bp: 350.9, bs: 100, ap: 351.13, as: 200, t: ago(9_000) } };
const stale = { quote: { bp: 350.9, bs: 100, ap: 351.13, as: 200, t: ago(4 * 3_600_000) } };

// ── single ─────────────────────────────────────────────────────────────────────────────────────

Deno.test('single: from_quotes carries state, as_of, tradable true and closes, beside every old field', async () => {
  const r = await singleQuote('AAPL', deps(supplier({ 'AAPL|quotes/latest?feed=overnight': live, 'AAPL|/bars?feed=sip': CLOSES })));
  assertEquals(r.status, 200);
  assertEquals(r.body, {
    symbol: 'AAPL', price: 351.015, source: 'overnight.quote.mid', prevClose: 100, todayOpen: 101, changePercent: 251.015,
    state: 'from_quotes', as_of: ago(9_000), tradable: true,
    closes: [{ date: '2026-12-02', close: 351.07 }, { date: '2026-12-01', close: 349.46 }],
  });
});

Deno.test('single: a WAITING stock always has a price (its last real trade) and as_of, and is not tradable', async () => {
  const r = await singleQuote('UTMD', deps(supplier({
    'UTMD|quotes/latest?feed=overnight': stale,
    'UTMD|trades/latest?feed=iex': { trade: { p: 70.5, t: ago(4.7 * 3_600_000) } },
    'UTMD|trades?feed=sip': fail(403, 'subscription does not permit querying recent SIP data'),
    'UTMD|/bars?feed=sip': CLOSES,
  })));
  assertEquals(r.status, 200);
  assertEquals(r.body.state, 'waiting');
  assertEquals(r.body.price, 70.5);
  assertEquals(r.body.as_of, ago(4.7 * 3_600_000));
  assertEquals(r.body.tradable, false);
});

Deno.test('single: a waiting stock with no trade at all is priced at its last daily close, with that close\'s time', async () => {
  const r = await singleQuote('PSCU', deps(supplier({ 'PSCU|trades?feed=sip': { trades: [] }, 'PSCU|/bars?feed=sip': CLOSES })));
  assertEquals([r.body.state, r.body.price, r.body.as_of, r.body.tradable], ['waiting', 351.07, '2026-12-02T05:00:00.000Z', false]);
});

Deno.test('single: no trade and no close at all is no_price (404) as today, with no state', async () => {
  const r = await singleQuote('NONE', deps(supplier({ 'NONE|trades?feed=sip': { trades: [] }, 'NONE|/bars?feed=sip': { bars: [] } })));
  assertEquals(r.status, 404);
  assertEquals(r.body.error, 'no_price');
  assert(!('state' in r.body));
});

Deno.test('single: closes that cannot be judged are NOT carried (the app then does as today); never a guessed list', async () => {
  const r = await singleQuote('AAPL', deps(supplier({ 'AAPL|quotes/latest?feed=overnight': live, 'AAPL|/bars?feed=sip': fail(500) })));
  assertEquals(r.status, 200);
  assert(!('closes' in r.body));
  const noCal = await singleQuote('AAPL', deps(supplier({ 'AAPL|quotes/latest?feed=overnight': live, 'AAPL|/bars?feed=sip': CLOSES }), { ...EXTENDED, calendar: null }));
  assert(!('closes' in noCal.body));
});

Deno.test('single: closes come from the daily bars BY DATE, never from the snapshot\'s prevDailyBar', async () => {
  // legacy snapshot says prevDailyBar 100; the official closes are the bars'.
  const r = await singleQuote('AAPL', deps(supplier({
    'AAPL|quotes/latest?feed=overnight': live,
    'AAPL|/bars?feed=sip': { bars: [dbar('2026-12-02', 351.07), dbar('2026-11-30', 340), dbar('2026-12-01', 349.46)] },
  })));
  assertEquals(r.body.closes, [{ date: '2026-12-02', close: 351.07 }, { date: '2026-12-01', close: 349.46 }]);
  assertEquals(r.body.prevClose, 100, 'the old field is untouched');
});

// ── batch ──────────────────────────────────────────────────────────────────────────────────────

Deno.test('batch: a MIXED batch is decided per symbol: live, waiting, waiting-at-close, no_price; closes from one batched read', async () => {
  const get = supplier({
    'LIVE|quotes/latest?feed=overnight': live,
    'LIVE|/bars?feed=sip': CLOSES,
    'WAIT|quotes/latest?feed=overnight': stale,
    'WAIT|trades/latest?feed=overnight': { trade: { p: 90.5, t: ago(30 * 60_000) } },
    'WAIT|trades?feed=sip': { trades: [{ p: 90.4, t: ago(20 * 60_000) }] },
    'WAIT|/bars?feed=sip': { bars: [] },
    'CLOSE|trades?feed=sip': { trades: [] },
    'CLOSE|/bars?feed=sip': { bars: [dbar('2026-12-01', 12)] },
    'GONE|trades?feed=sip': fail(500),
    'GONE|quotes/latest': fail(500),
    'GONE|trades/latest': fail(500),
  });
  const body = await batchQuote(['LIVE', 'WAIT', 'CLOSE', 'GONE'], [], deps(get));
  assertEquals(body.prices, { LIVE: 351.015, WAIT: 90.4, CLOSE: 12 });
  assertEquals(body.states, { LIVE: 'from_quotes', WAIT: 'waiting', CLOSE: 'waiting' });
  assertEquals(body.as_of, { LIVE: ago(9_000), WAIT: ago(20 * 60_000), CLOSE: '2026-12-01T05:00:00.000Z' });
  // closes per symbol, picked from ONE batched read: LIVE two, CLOSE one, WAIT none (an empty list: no bar).
  // GONE's closes read answers too (its route list is empty): only its price failed.
  assertEquals(body.closes, {
    LIVE: [{ date: '2026-12-02', close: 351.07 }, { date: '2026-12-01', close: 349.46 }],
    WAIT: [],
    CLOSE: [{ date: '2026-12-01', close: 12 }],
    GONE: [],
  });
  assertEquals(Object.keys(body.errors as Record<string, unknown>), ['GONE']);
});

Deno.test('batch: EVERY waiting symbol has a price and an as_of (Giorgio 2026-12-18: never a stock without a price)', async () => {
  const get = supplier({
    'A|trades/latest?feed=iex': { trade: { p: 1.5, t: ago(3_600_000) } },
    'B|trades?feed=sip': { trades: [] },
    'B|/bars?feed=sip': { bars: [dbar('2026-11-30', 2.5)] },
    'C|quotes/latest?feed=iex': live,
  });
  const body = await batchQuote(['A', 'B', 'C'], [], deps(get));
  const states = body.states as Record<string, string>;
  const prices = body.prices as Record<string, number>;
  const asOf = body.as_of as Record<string, string>;
  const waiting = Object.keys(states).filter((s) => states[s] === 'waiting');
  assertEquals(waiting.sort(), ['A', 'B']);
  for (const s of Object.keys(states)) {
    assert(prices[s] > 0, `${s} has a price`);
    assert(typeof asOf[s] === 'string', `${s} has as_of`);
  }
});

Deno.test('batch: a cached symbol keeps its state, as_of and closes; the context is not read when everything is cached', async () => {
  const cache = memCache();
  await batchQuote(['LIVE'], [], deps(supplier({ 'LIVE|quotes/latest?feed=overnight': live, 'LIVE|/bars?feed=sip': CLOSES }), EXTENDED, cache));
  let ctxReads = 0;
  const body = await batchQuote(['LIVE'], [], {
    context: () => { ctxReads++; return Promise.resolve(EXTENDED); }, now: () => NOW,
    get: () => { throw new Error('no fetch expected'); }, legacyGet: legacy, cache, closesCache: new ClosesCache(),
  });
  assertEquals(ctxReads, 0);
  assertEquals(body.states, { LIVE: 'from_quotes' });
  assertEquals(body.as_of, { LIVE: ago(9_000) });
  assertEquals((body.closes as Record<string, unknown>).LIVE, [{ date: '2026-12-02', close: 351.07 }, { date: '2026-12-01', close: 349.46 }]);
});

Deno.test('batch: under `regular` every priced symbol is live_trade', async () => {
  const REG: PriceContext = { ...EXTENDED, row: { ...EXTENDED.row!, schedule: 'regular' } as WindowRow };
  const body = await batchQuote(['X', 'Y'], [], deps(supplier({
    'X|trades/latest?feed=iex': { trade: { p: 5, t: ago(4 * 3_600_000) } },
    'Y|trades/latest?feed=iex': { trade: { p: 6, t: ago(4 * 3_600_000) } },
  }), REG));
  assertEquals(body.states, { X: 'live_trade', Y: 'live_trade' });
  assertEquals(body.prices, { X: 5, Y: 6 });
});

// ── load: closes batched and cached, degraded answers never cached (2026-12-18 reviews) ────────────

const REGULAR: PriceContext = { ...EXTENDED, row: { ...EXTENDED.row!, schedule: 'regular' } as WindowRow };
const iexTrades = (syms: string[]) => Object.fromEntries(syms.map((s, i) => [`${s}|trades/latest?feed=iex`, { trade: { p: 10 + i, t: ago(3_600_000) } }]));

Deno.test('batch closes: ONE supplier request for every symbol\'s closes (per chunk), never one per symbol', async () => {
  const syms = ['AA', 'BB', 'CC', 'DD', 'EE', 'FF', 'GG'];
  const calls: string[] = [];
  const routes: Record<string, HttpAnswer | Record<string, unknown>> = { ...iexTrades(syms) };
  for (const s of syms) routes[`${s}|closes`] = CLOSES;
  const body = await batchQuote(syms, [], deps(supplier(routes, calls), REGULAR));
  assertEquals(Object.keys(body.closes as Record<string, unknown>).sort(), syms);
  const closesCalls = calls.filter((u) => u.includes('/stocks/bars?symbols='));
  assertEquals(closesCalls.length, 1);
  // Under `regular`: one price request (the iex trade) per symbol plus that ONE closes request.
  assertEquals(calls.length, syms.length + 1);
  const u = new URL(closesCalls[0]);
  assertEquals([u.searchParams.get('feed'), u.searchParams.get('timeframe')], ['sip', '1Day']);
  assert(NOW.getTime() - Date.parse(u.searchParams.get('end')!) >= 15 * 60_000);
});

Deno.test('batch closes: a failed closes read omits closes for its symbols and never touches their prices', async () => {
  const routes: Record<string, HttpAnswer | Record<string, unknown>> = { ...iexTrades(['AA', 'BB']), 'AA|closes': fail(500), 'BB|closes': CLOSES };
  const body = await batchQuote(['AA', 'BB'], [], deps(supplier(routes), REGULAR));
  assertEquals(body.prices, { AA: 10, BB: 11 });
  assertEquals(body.closes, {});
});

Deno.test('closes cache: hours per symbol, keyed by the newest completed session; a second request reads nothing', async () => {
  const cc = new ClosesCache();
  const calls: string[] = [];
  const get = supplier({ 'AA|closes': CLOSES, 'BB|closes': CLOSES }, calls);
  const first = await closesFor(['AA', 'BB'], NOW, EXTENDED.calendar, get, cc);
  assertEquals(first.get('AA'), [{ date: '2026-12-02', close: 351.07 }, { date: '2026-12-01', close: 349.46 }]);
  assertEquals(calls.length, 1);
  const again = await closesFor(['AA', 'BB'], new Date(NOW.getTime() + 3 * 3_600_000), EXTENDED.calendar, get, cc);
  assertEquals(again.get('BB'), first.get('BB'));
  assertEquals(calls.length, 1, 'served from the cache');
  // The next session completes: a new key, so it is read again.
  const nextDay = new Date('2026-12-03T21:20:00Z'); // 16:20 ET on 12-03, its close + 20 min
  await closesFor(['AA'], nextDay, EXTENDED.calendar, get, cc);
  assertEquals(calls.length, 2);
});

Deno.test('closes cache: a list whose newest close is NOT the newest completed session is not cached (never a day behind)', async () => {
  const cc = new ClosesCache();
  const calls: string[] = [];
  const get = supplier({ 'AA|closes': { bars: [dbar('2026-12-01', 349.46)] } }, calls);
  await closesFor(['AA'], NOW, EXTENDED.calendar, get, cc);
  await closesFor(['AA'], NOW, EXTENDED.calendar, get, cc);
  assertEquals(calls.length, 2);
  assertEquals(cc.size, 0);
});

Deno.test('degraded context: an answer judged with the window row (or calendar) unreadable is NOT cached', async () => {
  for (const ctx of [{ ...EXTENDED, row: null }, { ...REGULAR, calendar: null }] as PriceContext[]) {
    const cache = memCache();
    const get = supplier({ 'AAPL|quotes/latest?feed=overnight': live, 'AAPL|trades/latest?feed=iex': { trade: { p: 5, t: ago(1000) } }, 'AAPL|closes': CLOSES });
    const single = await singleQuote('AAPL', deps(get, ctx, cache));
    assertEquals(single.status, 200);
    await batchQuote(['AAPL'], [], deps(get, ctx, cache));
    assertEquals(cache.map.size, 0, 'nothing cached');
  }
  // ... and a readable context is cached, as before.
  const cache = memCache();
  await singleQuote('AAPL', deps(supplier({ 'AAPL|trades/latest?feed=iex': { trade: { p: 5, t: ago(1000) } }, 'AAPL|closes': CLOSES }), REGULAR, cache));
  assertEquals(cache.map.size, 1);
});

Deno.test('context cache: reused for its TTL; a degraded context is never kept', async () => {
  const cached = contextCache(5_000);
  let reads = 0;
  const ok = () => { reads++; return Promise.resolve(REGULAR); };
  await cached(1_000, ok);
  await cached(5_999, ok);
  assertEquals(reads, 1);
  await cached(6_000, ok);
  assertEquals(reads, 2);
  const deg = contextCache(5_000);
  let degReads = 0;
  const bad = () => { degReads++; return Promise.resolve({ row: null, calendar: null } as PriceContext); };
  await deg(1_000, bad);
  await deg(1_001, bad);
  assertEquals(degReads, 2);
});

Deno.test('single under `regular`: supplier calls per symbol are today\'s (price + snapshot) once its closes are cached', async () => {
  const calls: string[] = [];
  const legacyCalls: string[] = [];
  const get = supplier({ 'AAPL|trades/latest?feed=iex': { trade: { p: 5, t: ago(1000) } }, 'AAPL|closes': CLOSES }, calls);
  const countingLegacy: LegacyGet = (u) => { legacyCalls.push(u); return legacy(u); };
  const cc = new ClosesCache();
  const d = (): QuoteDeps => ({ ...deps(get, REGULAR, memCache(), cc), legacyGet: countingLegacy });
  await singleQuote('AAPL', d()); // first: price, snapshot, and the closes (a miss)
  assertEquals([calls.length, legacyCalls.length], [2, 1]);
  await singleQuote('AAPL', d()); // the quote cache expired (a fresh one): price and snapshot only, closes cached
  assertEquals([calls.length, legacyCalls.length], [3, 2]);
  assertEquals(calls.filter((u) => u.includes('/stocks/bars?symbols=')).length, 1);
});

Deno.test('cache: a from_quotes entry past Q_AGE is a MISS (single and batch), never served as tradable (Copilot, #759)', async () => {
  const cache = memCache();
  // Cached at NOW with a quote 9 s old: fresh.
  await singleQuote('AAPL', deps(supplier({ 'AAPL|quotes/latest?feed=overnight': live, 'AAPL|/bars?feed=sip': CLOSES }), EXTENDED, cache));
  const later = new Date(NOW.getTime() + 55_000); // the quote is now 64 s old
  const calls: string[] = [];
  const again = { quote: { bp: 352, bs: 100, ap: 352.2, as: 100, t: later.toISOString() } };
  const d = { ...deps(supplier({ 'AAPL|quotes/latest?feed=overnight': again, 'AAPL|/bars?feed=sip': CLOSES }, calls), EXTENDED, cache), now: () => later };
  const r = await singleQuote('AAPL', d);
  assert(r.body.cached !== true, 'an expired from_quotes entry is not served');
  assertEquals(r.body.price, 352.1);
  assert(calls.some((u) => u.includes('quotes/latest')), 'read again');

  // Batch path: the same expiry rule.
  const cache2 = memCache();
  await batchQuote(['LIVE'], [], deps(supplier({ 'LIVE|quotes/latest?feed=overnight': live, 'LIVE|/bars?feed=sip': CLOSES }), EXTENDED, cache2));
  const calls2: string[] = [];
  await batchQuote(['LIVE'], [], {
    ...deps(supplier({ 'LIVE|quotes/latest?feed=overnight': again, 'LIVE|/bars?feed=sip': CLOSES }, calls2), EXTENDED, cache2), now: () => later,
  });
  assert(calls2.some((u) => u.includes('quotes/latest')), 'batch reads an expired entry again');
});

Deno.test('cache: a from_quotes entry still within Q_AGE, and a live_trade entry of any age, are served from the cache', async () => {
  const cache = memCache();
  await singleQuote('AAPL', deps(supplier({ 'AAPL|quotes/latest?feed=overnight': live, 'AAPL|/bars?feed=sip': CLOSES }), EXTENDED, cache));
  const soon = new Date(NOW.getTime() + 30_000); // quote 39 s old
  const r = await singleQuote('AAPL', { ...deps(() => { throw new Error('no fetch expected'); }, EXTENDED, cache), now: () => soon });
  assertEquals(r.body.cached, true);
  cache.set('REG', { symbol: 'REG', price: 10, source: 'trade.p', state: 'live_trade', as_of: ago(3_600_000), tradable: true });
  const r2 = await singleQuote('REG', deps(() => { throw new Error('no fetch expected'); }, EXTENDED, cache));
  assertEquals(r2.body.cached, true);
});

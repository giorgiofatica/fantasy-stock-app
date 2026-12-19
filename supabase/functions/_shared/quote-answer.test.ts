/**
 * Field tests for the replies of `quote` (single and batch) and `ticker-quotes` (quote-answer.ts;
 * price spec section 3): the four added fields, the batch maps, per-symbol handling of a MIXED batch,
 * and Giorgio's 2026-12-18 rule that a waiting stock always carries a price and its time.
 *
 * Run: deno test --allow-read supabase/functions/_shared/quote-answer.test.ts
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import type { HttpAnswer, HttpGet, PriceContext, WindowRow } from './price-state.ts';
import { batchQuote, type LegacyGet, type QuoteCache, type QuoteDeps, singleQuote } from './quote-answer.ts';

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

/** Per-symbol supplier: `${SYM}|${pattern}` keys. Unmatched -> 404. */
function supplier(routes: Record<string, HttpAnswer | Record<string, unknown>>): HttpGet {
  return (url: string) => {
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
const deps = (get: HttpGet, ctx: PriceContext = EXTENDED, cache: QuoteCache = memCache()): QuoteDeps => ({
  context: () => Promise.resolve(ctx), now: () => NOW, get, legacyGet: legacy, cache,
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

Deno.test('batch: a MIXED batch is decided per symbol: live, waiting, waiting-at-close, no_price, closes failing for one', async () => {
  const get = supplier({
    'LIVE|quotes/latest?feed=overnight': live,
    'LIVE|/bars?feed=sip': CLOSES,
    'WAIT|quotes/latest?feed=overnight': stale,
    'WAIT|trades/latest?feed=overnight': { trade: { p: 90.5, t: ago(30 * 60_000) } },
    'WAIT|trades?feed=sip': { trades: [{ p: 90.4, t: ago(20 * 60_000) }] },
    'WAIT|/bars?feed=sip': fail(503),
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
  // closes per symbol: WAIT's read failed so it is absent; CLOSE has one; LIVE two; never decided for the batch.
  assertEquals(body.closes, {
    LIVE: [{ date: '2026-12-02', close: 351.07 }, { date: '2026-12-01', close: 349.46 }],
    CLOSE: [{ date: '2026-12-01', close: 12 }],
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
    get: () => { throw new Error('no fetch expected'); }, legacyGet: legacy, cache,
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

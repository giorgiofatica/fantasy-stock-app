/**
 * THE `regular` PARITY PROOF (price spec section 10, first bullet): with `regular` in force every
 * function's answers equal today's over a recorded set of supplier replies, the new fields aside.
 *
 * Two oracles, both TODAY'S CODE:
 *   1. the price chain: `fetchFillPrice` from alpaca-price.ts itself (unchanged by this PR), run on a
 *      faked global fetch, against price-state.ts `fetchRegularPrice` on the SAME replies: equal price,
 *      source and error, and the SAME requests in the SAME order;
 *   2. the quote replies: the single and batch handler bodies of quote/index.ts and ticker-quotes/
 *      index.ts as they were on origin/main @ 3c2421d6, copied below VERBATIM apart from taking their
 *      fetch from the table (oldSingle / oldBatch), against quote-answer.ts `singleQuote` / `batchQuote`.
 *
 * The replies are shaped on what the measuring runs recorded (local/price-age-1202-run2-2035ET.txt and
 * the 12-07 runs: AAPL 351.00 iex trade, one-sided TSLA/AMZN iex quotes, UTMD's 404 "no trade found",
 * wide 4:00 PM iex quotes), plus every failure shape (HTTP 4xx/5xx, a network error).
 *
 * Run: deno test --allow-read supabase/functions/_shared/price-state-parity.test.ts
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { fetchFillPrice } from './alpaca-price.ts';
import { alpacaGetter, fetchRegularPrice, judgeQuote, type PriceContext, Q_AGE_MS } from './price-state.ts';
import { batchQuote, ClosesCache, legacyAlpacaGetter, type QuoteCache, singleQuote } from './quote-answer.ts';
import type { WindowRow } from './price-state.ts';

const NOW = new Date('2026-12-03T01:36:00Z'); // Wed 20:36 ET: AFTER hours, so `regular` is the only reason the chain is today's
const T = (hhmmss: string) => `2026-12-02T${hhmmss}.123456789Z`;

type Answer = Record<string, unknown> | { status: number; body?: string } | Error;
type Table = Array<[RegExp, Answer]>;

function respond(a: Answer): Promise<Response> {
  if (a instanceof Error) return Promise.reject(a);
  if (typeof (a as { status?: unknown }).status === 'number' && Object.keys(a).every((k) => k === 'status' || k === 'body')) {
    const f = a as { status: number; body?: string };
    return Promise.resolve(new Response(f.body ?? 'vendor error', { status: f.status }));
  }
  return Promise.resolve(new Response(JSON.stringify(a), { status: 200 }));
}

/** A fake fetch over a table; unmatched URLs answer 404 like Alpaca's "not found". Records URLs. */
function fakeFetch(table: Table) {
  const urls: string[] = [];
  const f = ((input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    urls.push(url);
    for (const [re, a] of table) if (re.test(url)) return respond(a);
    return respond({ status: 404, body: '{"message":"not found"}' });
  }) as typeof fetch;
  return { f, urls };
}

async function withGlobalFetch<T>(f: typeof fetch, run: () => Promise<T>): Promise<T> {
  const real = globalThis.fetch;
  globalThis.fetch = f;
  try {
    return await run();
  } finally {
    globalThis.fetch = real;
  }
}

const daily = (...bars: Array<[string, number, number]>) => ({ bars: bars.map(([d, o, c]) => ({ t: `${d}T05:00:00Z`, o, h: c, l: o, c, v: 1 })) });

/** The recorded set: one table per stock/scenario. */
const SCENARIOS: Record<string, Table> = {
  'AAPL trade (measured 12-02)': [
    [/trades\/latest\?feed=iex/, { symbol: 'AAPL', trade: { t: T('21:10:09'), p: 351.0, s: 150, x: 'V' } }],
    [/\/snapshot\?feed=iex/, { prevDailyBar: { c: 349.46, o: 347 }, dailyBar: { o: 349.9, c: 351.07 } }],
  ],
  'UTMD no trade (404) -> latest bar': [
    [/trades\/latest/, { status: 404, body: '{"message":"no trade found for UTMD"}' }],
    [/bars\/latest\?feed=iex/, { bar: { t: T('20:52:00'), c: 70.5, o: 70.4 } }],
    [/\/snapshot\?feed=iex/, { status: 500 }],
    [/\/bars\?timeframe=1Day&limit=5&feed=iex/, daily(['2026-11-30', 69, 69.5], ['2026-12-01', 69.6, 70.1], ['2026-12-02', 70.2, 70.5])],
  ],
  'trade 500, bar 500 -> sane midpoint': [
    [/trades\/latest/, { status: 500 }],
    [/bars\/latest/, { status: 500 }],
    [/quotes\/latest\?feed=iex/, { quote: { t: T('20:59:00'), bp: 738.84, bs: 1, ap: 738.91, as: 2 } }],
    [/\/snapshot/, { prevDailyBar: null, dailyBar: { o: 737 } }],
    [/\/bars\?timeframe=1Day&limit=5/, { bars: { SPY: [{ c: 735, o: 734 }, { c: 738.85, o: 736 }] } }],
  ],
  'TSLA one-sided quote (measured) -> daily close': [
    [/trades\/latest/, { trade: { p: 0 } }],
    [/bars\/latest/, { bar: null }],
    [/quotes\/latest/, { quote: { t: T('21:00:02'), bp: 399, bs: 1, ap: 0, as: 0 } }],
    [/\/bars\?feed=iex&timeframe=1Day&start=/, daily(['2026-11-28', 420, 421], ['2026-12-02', 424, 424.63])],
    [/\/snapshot/, { prevDailyBar: { c: 421 } }],
  ],
  'wide 4:00 PM quote (measured 6-10%) -> daily close': [
    [/trades\/latest/, new Error('connection reset')],
    [/bars\/latest/, { bar: { c: 'x' } }],
    [/quotes\/latest/, { quote: { t: T('21:00:00'), bp: 451.9, bs: 1, ap: 501.17, as: 1 } }],
    [/\/bars\?feed=iex&timeframe=1Day&start=/, daily(['2026-12-02', 470, 476.65], ['2026-12-01', 460, 466])],
    [/\/snapshot/, { status: 403 }],
    [/\/bars\?timeframe=1Day&limit=5/, { bars: [] }],
  ],
  'every stage fails': [
    [/trades\/latest/, { status: 401 }],
    [/bars\/latest/, new Error('timeout')],
    [/quotes\/latest/, { status: 429 }],
    [/\/bars\?feed=iex&timeframe=1Day&start=/, { status: 500 }],
  ],
  'every stage answers empty': [
    [/trades\/latest/, {}],
    [/bars\/latest/, {}],
    [/quotes\/latest/, {}],
    [/\/bars\?feed=iex&timeframe=1Day&start=/, { bars: [] }],
  ],
  'a daily close older than the look-back is not a price': [
    [/trades\/latest/, { status: 404 }],
    [/bars\/latest/, { status: 404 }],
    [/quotes\/latest/, { status: 404 }],
    [/\/bars\?feed=iex&timeframe=1Day&start=/, daily(['2026-10-23', 101, 102.05])],
  ],
};

// ── 1. The chain: fetchFillPrice (today) vs fetchRegularPrice (new) ────────────────────────────

for (const [name, table] of Object.entries(SCENARIOS)) {
  Deno.test(`parity (chain): ${name}`, async () => {
    const before = fakeFetch(table);
    const old = await withGlobalFetch(before.f, () => fetchFillPrice('SYM', 'k', 's', NOW));
    const after = fakeFetch(table);
    const neu = await fetchRegularPrice('SYM', NOW, alpacaGetter('k', 's', after.f));
    if (old.price == null) {
      assertEquals(neu, { ok: false, error: old.error ?? null });
    } else {
      assert(neu.ok);
      if (neu.ok) {
        assertEquals({ price: neu.value.price, source: neu.value.source }, { price: old.price, source: old.source });
        assertEquals(neu.value.state, 'live_trade');
        assertEquals(neu.value.tradable, true);
      }
    }
    assertEquals(after.urls, before.urls, 'the same requests in the same order');
  });
}

// The data rule's quote tests (Q_AGE, Q_SPREAD) are NEVER read under `regular`: two quotes that each fail one of
// them, and the regular chain, like today's, prices both at the midpoint (its own limit on the gap is 2%). Pinned
// here so a change that lets either test reach the regular path fails a named test.
for (const [why, quote] of [
  ['old', { t: new Date(NOW.getTime() - Q_AGE_MS - 1).toISOString(), bp: 738.84, bs: 1, ap: 738.91, as: 2 }],
  ['wide', { t: NOW.toISOString(), bp: 99.25, bs: 100, ap: 100.75, as: 100 }], // 1.5%
] as const) {
  Deno.test(`parity: a quote too ${why} for the data rule is still a price under \`regular\``, async () => {
    assertEquals(judgeQuote(quote, NOW.getTime()), { live: false, why });
    const table: Table = [[/trades\/latest/, { status: 500 }], [/bars\/latest/, { status: 500 }], [/quotes\/latest\?feed=iex/, { quote }]];
    const old = await withGlobalFetch(fakeFetch(table).f, () => fetchFillPrice('SYM', 'k', 's', NOW));
    const neu = await fetchRegularPrice('SYM', NOW, alpacaGetter('k', 's', fakeFetch(table).f));
    assert(neu.ok && neu.value.source === 'quote.mid' && neu.value.state === 'live_trade');
    assertEquals(neu.value.price, old.price, 'the same price as today');
  });
}

// ── 2. The replies: today's handler bodies (verbatim) vs quote-answer.ts ───────────────────────

const BASE = 'https://data.alpaca.markets/v2';

// ---- VERBATIM from quote/index.ts @ 3c2421d6 (alpacaGet; the single path after the cache check) ----
// deno-lint-ignore no-explicit-any
async function alpacaGet(url: string, key: string, secret: string): Promise<any> {
  const res = await fetch(url, {
    headers: {
      'APCA-API-KEY-ID': key,
      'APCA-API-SECRET-KEY': secret,
      'Accept': 'application/json',
    },
  });
  const text = await res.text().catch(() => '');
  if (!res.ok) {
    return { ok: false as const, status: res.status, preview: text.slice(0, 400) };
  }
  // deno-lint-ignore no-explicit-any
  let body: any = null;
  try { body = JSON.parse(text); } catch { body = {}; }
  return { ok: true as const, status: res.status, body };
}

async function oldSingle(symbol: string, key: string, secret: string): Promise<{ status: number; body: Record<string, unknown> }> {
    const feedQS = `?feed=iex`;

    const { price, source, error: lastErr } = await fetchFillPrice(symbol, key, secret, NOW);

    if (price == null) return { status: 404, body: { error: 'no_price', symbol, lastErr } };

    let prevClose: number | null = null;
    let todayOpen: number | null = null;
    {
      const snapshotUrl = `${BASE}/stocks/${encodeURIComponent(symbol)}/snapshot${feedQS}`;
      const snapR = await alpacaGet(snapshotUrl, key, secret);

      if (snapR.ok && snapR.body) {
        const prevBar = snapR.body?.prevDailyBar;
        const dailyBar = snapR.body?.dailyBar;

        if (prevBar) {
          const c = Number(prevBar?.c);
          if (Number.isFinite(c) && c > 0) prevClose = c;
        }

        if (dailyBar) {
          const o = Number(dailyBar?.o);
          if (Number.isFinite(o) && o > 0) todayOpen = o;
        }
      }

      if (prevClose == null) {
        const url = `${BASE}/stocks/${encodeURIComponent(symbol)}/bars?timeframe=1Day&limit=5${feedQS.replace('?', '&')}`;
        const r = await alpacaGet(url, key, secret);

        // deno-lint-ignore no-explicit-any
        let barsArray: any[] = [];
        if (r.ok && r.body?.bars) {
          if (Array.isArray(r.body.bars)) {
            barsArray = r.body.bars;
          } else if (r.body.bars[symbol] && Array.isArray(r.body.bars[symbol])) {
            barsArray = r.body.bars[symbol];
          }
        }

        if (barsArray.length >= 2) {
          const prevBar = barsArray[barsArray.length - 2];
          const c = Number(prevBar?.c);
          if (Number.isFinite(c) && c > 0) prevClose = c;

          if (todayOpen == null) {
            const todayBar = barsArray[barsArray.length - 1];
            const o = Number(todayBar?.o);
            if (Number.isFinite(o) && o > 0) todayOpen = o;
          }
        }
      }
    }

    let changePercent: number | null = null;
    if (prevClose != null && price != null && prevClose > 0) {
      changePercent = ((price - prevClose) / prevClose) * 100;
    } else if (todayOpen != null && price != null && todayOpen > 0) {
      changePercent = ((price - todayOpen) / todayOpen) * 100;
    }

    const result = { symbol, price, source, prevClose, todayOpen, changePercent };
    return { status: 200, body: result };
}

// ---- VERBATIM from quote/index.ts @ 3c2421d6 (handleMultipleSymbols, with no cache) ----
async function oldBatch(symbols: string[], truncatedSymbols: string[], key: string, secret: string) {
  const prices: Record<string, number> = {};
  // deno-lint-ignore no-explicit-any
  const errors: Record<string, any> = {};
  const uncachedSymbols = [...symbols];
  const BATCH_SIZE = 5;
  for (let i = 0; i < uncachedSymbols.length; i += BATCH_SIZE) {
    const batch = uncachedSymbols.slice(i, i + BATCH_SIZE);
    const results = await Promise.all(
      batch.map(sym => fetchFillPrice(sym, key, secret, NOW).then(r => ({ sym, ...r })))
    );
    for (const { sym, price, error } of results) {
      if (price != null) {
        prices[sym] = price;
      } else if (error) {
        errors[sym] = error;
      }
    }
  }
  return {
    prices,
    errors: Object.keys(errors).length > 0 ? errors : undefined,
    truncatedSymbols: truncatedSymbols.length > 0 ? truncatedSymbols : undefined,
  };
}
// ---- end of the verbatim copies ----

const REGULAR: PriceContext = {
  row: { status: 'closed', reason: 'after_hours', session_open_at: null, session_close_at: null, next_open_at: null, trading_day: null, schedule: 'regular' } as WindowRow,
  calendar: [{ date: '2026-12-01', openEt: '09:30', closeEt: '16:00' }, { date: '2026-12-02', openEt: '09:30', closeEt: '16:00' }],
};
const noCache = (): QuoteCache => ({ get: () => null, set: () => {} });

/** The same table, with the new `closes` read answered (it is the only request the new code adds). */
const withCloses = (table: Table): Table => [
  [/\/stocks\/bars\?symbols=SYM&feed=sip&timeframe=1Day/, { bars: { SYM: daily(['2026-12-01', 1, 2], ['2026-12-02', 3, 4]).bars }, next_page_token: null }],
  ...table,
];

const LEGACY = ['symbol', 'price', 'source', 'prevClose', 'todayOpen', 'changePercent'] as const;

for (const [name, table] of Object.entries(SCENARIOS)) {
  Deno.test(`parity (single quote / ticker-quotes reply): ${name}`, async () => {
    // A network error escapes the old body (into the handler's 500); compare those by "both threw".
    const before = fakeFetch(table);
    let old: { status: number; body: Record<string, unknown> } | 'threw';
    try {
      old = await withGlobalFetch(before.f, () => oldSingle('SYM', 'k', 's'));
    } catch {
      old = 'threw';
    }
    const after = fakeFetch(withCloses(table));
    let neu: { status: number; body: Record<string, unknown> } | 'threw';
    try {
      neu = await singleQuote('SYM', {
        context: () => Promise.resolve(REGULAR),
        now: () => NOW,
        get: alpacaGetter('k', 's', after.f),
        legacyGet: legacyAlpacaGetter('k', 's', after.f),
        cache: noCache(),
        closesCache: new ClosesCache(),
      });
    } catch {
      neu = 'threw';
    }
    if (old === 'threw' || neu === 'threw') {
      assertEquals(neu, old);
      return;
    }
    assertEquals(neu.status, old.status);
    if (old.status !== 200) {
      assertEquals(neu.body, old.body);
      return;
    }
    // Every old field, equal; then only the four added ones.
    for (const k of LEGACY) assertEquals(neu.body[k], old.body[k], k);
    assertEquals(Object.keys(neu.body).filter((k) => !(LEGACY as readonly string[]).includes(k)).sort(), ['as_of', 'closes', 'state', 'tradable']);
    assertEquals(neu.body.state, 'live_trade');
    assertEquals(neu.body.tradable, true);
  });
}

Deno.test('parity (batch quote reply): prices and errors equal today\'s over the whole recorded set; only states/as_of/closes added', async () => {
  // One fake supplier answering each scenario under its own symbol.
  const syms = Object.keys(SCENARIOS).map((_, i) => `S${i}`);
  const table: Table = [];
  Object.values(SCENARIOS).forEach((t, i) => {
    for (const [re, a] of t) table.push([new RegExp(`/stocks/S${i}/` + re.source.replace(/^\\\//, '')), a]);
  });
  const before = fakeFetch(table);
  const old = await withGlobalFetch(before.f, () => oldBatch(syms, ['TOO_MANY'], 'k', 's'));
  const after = fakeFetch(table);
  const neu = await batchQuote(syms, ['TOO_MANY'], {
    context: () => Promise.resolve(REGULAR),
    now: () => NOW,
    get: alpacaGetter('k', 's', after.f),
    legacyGet: legacyAlpacaGetter('k', 's', after.f),
    cache: noCache(),
    closesCache: new ClosesCache(),
  });
  assert(Object.keys(old.prices).length >= 4, 'the recorded set prices several symbols');
  assertEquals(neu.prices, old.prices);
  assertEquals(neu.errors, old.errors);
  assertEquals(neu.truncatedSymbols, old.truncatedSymbols);
  for (const sym of Object.keys(old.prices)) assertEquals((neu.states as Record<string, string>)[sym], 'live_trade');
  assertEquals(Object.keys(neu).sort(), ['as_of', 'closes', 'errors', 'prices', 'states', 'truncatedSymbols']);
});

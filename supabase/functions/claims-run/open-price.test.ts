/**
 * Hermetic tests for claims-run's fill price (./open-price.ts): the open of the session's first
 * 1Min bar at or after 9:30 ET; the in-session live price ONLY after a successful empty answer; a
 * failed read means wait (fetchFailed), never a guess. Alpaca is a fake fetch; no network, no env.
 *
 *   deno test supabase/functions/claims-run/open-price.test.ts
 */

import { assert, assertEquals } from 'jsr:@std/assert';
import type { FetchFn } from '../_shared/week-price.ts';
import { makeRunDeps } from './deps.ts';
import { FALLBACK_AFTER_MS, fetchSessionOpenPrices, firstBarOpen, MAX_OPEN_BAR_PAGES, OPEN_BAR_WINDOW_MS } from './open-price.ts';

// Mon 2026-12-07, the first session after overnight trading starts: 9:30 ET = 14:30Z.
const OPEN = Date.parse('2026-12-07T14:30:00Z');
const MIN = 60_000;
const at = (ms: number) => new Date(ms).toISOString();
const bar = (ms: number, o: number) => ({ t: at(ms), o, h: o + 1, l: o - 1, c: o, v: 100 });

type Route = (u: URL) => Response | Promise<Response>;

/** A fake Alpaca. `minute` answers /stocks/bars (1Min); `trades`/`quotes` answer the latest endpoints. */
function fake(opts: {
  minute?: Route;
  trades?: Record<string, unknown>;
  quotes?: Record<string, unknown>;
  failTrades?: boolean;
}): { fetchFn: FetchFn; calls: URL[] } {
  const calls: URL[] = [];
  const pick = (u: URL, src: Record<string, unknown> | undefined) => {
    const out: Record<string, unknown> = {};
    for (const s of (u.searchParams.get('symbols') ?? '').split(',')) if (src && s in src) out[s] = src[s];
    return out;
  };
  const fetchFn: FetchFn = async (url) => {
    const u = new URL(url);
    calls.push(u);
    if (u.pathname.endsWith('/stocks/bars')) {
      if (u.searchParams.get('timeframe') !== '1Min') return new Response('only 1Min here', { status: 418 });
      return opts.minute ? await opts.minute(u) : Response.json({ bars: {}, next_page_token: null });
    }
    if (u.pathname.endsWith('/stocks/trades/latest')) {
      if (opts.failTrades) return new Response('down', { status: 503 });
      return Response.json({ trades: pick(u, opts.trades) });
    }
    if (u.pathname.endsWith('/stocks/quotes/latest')) return Response.json({ quotes: pick(u, opts.quotes) });
    return new Response('unexpected', { status: 404 });
  };
  return { fetchFn, calls };
}

/** A 1Min route that answers from a fixed symbol -> bars table (only the symbols asked for). */
const table = (bars: Record<string, unknown>): Route => (u) => {
  const out: Record<string, unknown> = {};
  for (const s of (u.searchParams.get('symbols') ?? '').split(',')) if (s in bars) out[s] = bars[s];
  return Response.json({ bars: out, next_page_token: null });
};

const run = (fetchFn: FetchFn, symbols: string[], nowMs = OPEN + 3 * MIN) =>
  fetchSessionOpenPrices({ symbols, sessionOpenMs: OPEN, nowMs }, 'k', 's', fetchFn);

const barCalls = (calls: URL[]) => calls.filter((u) => u.pathname.endsWith('/stocks/bars'));
const liveCalls = (calls: URL[]) => calls.filter((u) => u.pathname.includes('/latest'));

// ── pure ────────────────────────────────────────────────────────────────────

Deno.test('firstBarOpen: the earliest in-window bar, whatever the order; none; malformed', () => {
  const to = OPEN + 10 * MIN;
  assertEquals(firstBarOpen([bar(OPEN + MIN, 11), bar(OPEN, 10)], OPEN, to), 10);
  assertEquals(firstBarOpen([bar(OPEN - MIN, 9), bar(OPEN + 2 * MIN, 12)], OPEN, to), 12);
  assertEquals(firstBarOpen([], OPEN, to), 'none');
  assertEquals(firstBarOpen([bar(OPEN - 5 * MIN, 9)], OPEN, to), 'none');
  assertEquals(firstBarOpen([bar(to + MIN, 13)], OPEN, to), 'none');
  assertEquals(firstBarOpen('nope', OPEN, to), 'malformed');
  assertEquals(firstBarOpen([{ t: 'not a time', o: 10 }], OPEN, to), 'malformed');
  assertEquals(firstBarOpen([{ t: at(OPEN), o: 0 }], OPEN, to), 'malformed');
  assertEquals(firstBarOpen([{ t: at(OPEN) }], OPEN, to), 'malformed');
});

// ── step 1: the first minute bar ────────────────────────────────────────────

Deno.test('the fill price is the OPEN of the first 1Min bar at or after 9:30, and nothing else is asked', async () => {
  const { fetchFn, calls } = fake({ minute: table({ AAA: [bar(OPEN + MIN, 101), bar(OPEN, 100)] }) });
  const p = await run(fetchFn, ['aaa']);
  assertEquals(p.prices.get('AAA'), 100);
  assertEquals(p.sources.get('AAA'), 'session_open_bar');
  assertEquals(p.fetchFailed.size, 0);
  assertEquals(liveCalls(calls).length, 0);
  assertEquals(barCalls(calls).length, 1);
});

Deno.test('a pre-market or overnight bar is never the open, even when Alpaca returns one', async () => {
  const { fetchFn } = fake({
    minute: table({ AAA: [bar(Date.parse('2026-12-07T02:10:00Z'), 90), bar(OPEN - MIN, 95), bar(OPEN + 2 * MIN, 100)] }),
  });
  const p = await run(fetchFn, ['AAA']);
  assertEquals(p.prices.get('AAA'), 100);
  assertEquals(p.sources.get('AAA'), 'session_open_bar');
});

Deno.test('the request window: 1Min, feed=iex, from the open to now, never past open + 10 minutes', async () => {
  const early = fake({});
  await run(early.fetchFn, ['AAA'], OPEN + 3 * MIN);
  const u1 = barCalls(early.calls)[0];
  assertEquals(u1.searchParams.get('timeframe'), '1Min');
  assertEquals(u1.searchParams.get('feed'), 'iex');
  assertEquals(u1.searchParams.get('start'), at(OPEN));
  assertEquals(u1.searchParams.get('end'), at(OPEN + 3 * MIN));

  // A late run (hours after the open) still reads the opening minutes, not the latest ones.
  const late = fake({ minute: table({ AAA: [bar(OPEN + 4 * MIN, 104), bar(OPEN + 11 * MIN, 111)] }) });
  const p = await run(late.fetchFn, ['AAA'], OPEN + 3 * 60 * MIN);
  assertEquals(barCalls(late.calls)[0].searchParams.get('end'), at(OPEN + OPEN_BAR_WINDOW_MS));
  assertEquals(p.prices.get('AAA'), 104);
});

Deno.test('before the open: no request, no price, nothing failed (the league waits)', async () => {
  const { fetchFn, calls } = fake({ minute: table({ AAA: [bar(OPEN, 100)] }) });
  const p = await run(fetchFn, ['AAA'], OPEN);
  assertEquals(calls.length, 0);
  assertEquals(p.prices.size, 0);
  assertEquals(p.fetchFailed.size, 0);
});

// ── a failed read means wait ────────────────────────────────────────────────

Deno.test('a failed bar request: every symbol fetchFailed, no price, and NO live fallback', async () => {
  for (const minute of [
    () => new Response('boom', { status: 500 }),
    () => new Response('slow down', { status: 429 }),
    () => { throw new TypeError('network down'); },
    () => new Response('not json', { status: 200 }),
    () => Response.json({ bars: [] }), // bars must be an object keyed by symbol
    () => Response.json(['nope']),
  ] as Route[]) {
    const { fetchFn, calls } = fake({ minute, trades: { AAA: { p: 100, t: at(OPEN + MIN) } } });
    const p = await run(fetchFn, ['AAA', 'BBB']);
    assertEquals(p.prices.size, 0);
    assertEquals([...p.fetchFailed].sort(), ['AAA', 'BBB']);
    assertEquals(liveCalls(calls).length, 0, 'a failed read must never fall back to a live price');
    assert(p.errors.length > 0);
  }
});

Deno.test('one unreadable bar fails THAT symbol only; the others keep their open', async () => {
  const { fetchFn, calls } = fake({
    minute: table({ AAA: [bar(OPEN, 100)], BBB: [{ t: at(OPEN), o: 'x' }], CCC: 'not a list' }),
    trades: { BBB: { p: 50, t: at(OPEN + MIN) }, CCC: { p: 60, t: at(OPEN + MIN) } },
  });
  const p = await run(fetchFn, ['AAA', 'BBB', 'CCC']);
  assertEquals(p.prices.get('AAA'), 100);
  assertEquals([...p.fetchFailed].sort(), ['BBB', 'CCC']);
  assertEquals(liveCalls(calls).length, 0);
});

Deno.test('pagination: bars split across pages are joined; the page cap FAILS the chunk', async () => {
  let n = 0;
  const paged = fake({
    minute: () => (++n === 1
      ? Response.json({ bars: { AAA: [] }, next_page_token: 'p2' })
      : Response.json({ bars: { AAA: [bar(OPEN + MIN, 101)] }, next_page_token: null })),
  });
  const p1 = await run(paged.fetchFn, ['AAA']);
  assertEquals(p1.prices.get('AAA'), 101);
  assertEquals(barCalls(paged.calls)[1].searchParams.get('page_token'), 'p2');

  const endless = fake({ minute: () => Response.json({ bars: { AAA: [bar(OPEN, 100)] }, next_page_token: 'again' }) });
  const p2 = await run(endless.fetchFn, ['AAA']);
  assertEquals(barCalls(endless.calls).length, MAX_OPEN_BAR_PAGES);
  assertEquals(p2.prices.size, 0, 'an unfinished read is not a price, even with a bar in hand');
  assertEquals([...p2.fetchFailed], ['AAA']);
  assertEquals(liveCalls(endless.calls).length, 0);
});

Deno.test('a failed page AFTER a good one still fails the chunk', async () => {
  let n = 0;
  const { fetchFn } = fake({
    minute: () => (++n === 1
      ? Response.json({ bars: { AAA: [bar(OPEN, 100)] }, next_page_token: 'p2' })
      : new Response('boom', { status: 502 })),
  });
  const p = await run(fetchFn, ['AAA']);
  assertEquals(p.prices.size, 0);
  assertEquals([...p.fetchFailed], ['AAA']);
});

// ── step 2: the in-session fallback, only after a clean empty answer ────────

Deno.test('no minute bar yet: an in-session trade prices it (and only the empty symbols are asked)', async () => {
  const { fetchFn, calls } = fake({
    minute: table({ AAA: [bar(OPEN, 100)] }),
    trades: { AAA: { p: 999, t: at(OPEN + MIN) }, BBB: { p: 50.25, t: at(OPEN + 20_000) } },
  });
  const p = await run(fetchFn, ['AAA', 'BBB']);
  assertEquals(p.prices.get('AAA'), 100);
  assertEquals(p.prices.get('BBB'), 50.25);
  assertEquals(p.sources.get('BBB'), 'last_trade');
  const asked = liveCalls(calls).map((u) => u.searchParams.get('symbols'));
  assertEquals(asked[0], 'BBB');
});

Deno.test('a pre-open trade is never the fill price: no price, not failed (the league waits, then no_price)', async () => {
  const { fetchFn } = fake({ trades: { AAA: { p: 97.5, t: at(OPEN - 30 * MIN) } } });
  const p = await run(fetchFn, ['AAA']);
  assertEquals(p.prices.size, 0);
  assertEquals(p.fetchFailed.size, 0);
});

Deno.test('the fallback read failing is fetchFailed too', async () => {
  const { fetchFn } = fake({ failTrades: true });
  const p = await run(fetchFn, ['AAA']);
  assertEquals(p.prices.size, 0);
  assertEquals([...p.fetchFailed], ['AAA']);
});

Deno.test('chunking: 150 symbols take two bar requests of at most 100', async () => {
  const symbols = Array.from({ length: 150 }, (_, i) => `S${String(i).padStart(3, '0')}`);
  const bars: Record<string, unknown> = {};
  for (const [i, s] of symbols.entries()) bars[s] = [bar(OPEN, 10 + i)];
  const { fetchFn, calls } = fake({ minute: table(bars) });
  const p = await run(fetchFn, symbols);
  const sizes = barCalls(calls).map((u) => (u.searchParams.get('symbols') ?? '').split(',').length);
  assertEquals(sizes, [100, 50]);
  assertEquals(p.prices.size, 150);
  assertEquals(p.prices.get('S149'), 159);
});

// ── review round 1 (supabase-reviewer): timing, response shapes, partial chunks ──

Deno.test('the first tick (9:30:xx): no bar published yet means WAIT, never the last trade', async () => {
  const { fetchFn, calls } = fake({ trades: { AAA: { p: 101.37, t: at(OPEN + 15_000) } } });
  const p = await run(fetchFn, ['AAA'], OPEN + 40_000);
  assertEquals(p.prices.size, 0);
  assertEquals(p.fetchFailed.size, 0, 'not published yet is not a failure: the league waits a tick');
  assertEquals(liveCalls(calls).length, 0);

  // At the boundary the fallback opens.
  const later = fake({ trades: { AAA: { p: 101.37, t: at(OPEN + 15_000) } } });
  const p2 = await run(later.fetchFn, ['AAA'], OPEN + FALLBACK_AFTER_MS);
  assertEquals(p2.prices.get('AAA'), 101.37);
});

Deno.test('a late run: the fallback window ends where the bar window does (no fill from long after the open)', async () => {
  const { fetchFn } = fake({
    trades: { AAA: { p: 120, t: at(OPEN + 90 * MIN) } },
    quotes: { AAA: { bp: 119.9, bs: 1, ap: 120.1, as: 1, t: at(OPEN + 90 * MIN) } },
  });
  const p = await run(fetchFn, ['AAA'], OPEN + 91 * MIN);
  assertEquals(p.prices.size, 0);
  assertEquals(p.fetchFailed.size, 0);
});

Deno.test('a pre-open quote is never the fill price either', async () => {
  const { fetchFn } = fake({ quotes: { AAA: { bp: 97.4, bs: 1, ap: 97.6, as: 1, t: at(OPEN - 5 * MIN) } } });
  const p = await run(fetchFn, ['AAA']);
  assertEquals(p.prices.size, 0);
  assertEquals(p.fetchFailed.size, 0);
});

Deno.test('a bar stamped exactly at open + 10 min is in; one a millisecond later is not', async () => {
  const edge = OPEN + OPEN_BAR_WINDOW_MS;
  assertEquals(firstBarOpen([bar(edge, 110)], OPEN, edge), 110);
  assertEquals(firstBarOpen([bar(edge + 1, 111)], OPEN, edge), 'none');
  assertEquals(firstBarOpen([bar(OPEN - 1, 99), bar(OPEN, 100)], OPEN, edge), 100);
  // An unreadable TIME anywhere makes the order unknowable: fail, never guess. A bad price on a bar
  // the window excludes cannot change which in-window bar is first, so it is ignored.
  assertEquals(firstBarOpen([{ t: 'when?', o: 99 }, bar(OPEN, 100)], OPEN, edge), 'malformed');
  assertEquals(firstBarOpen([{ t: at(OPEN - MIN), o: 'x' }, bar(OPEN, 100)], OPEN, edge), 100);
});

Deno.test('response shapes: a body without `bars` or with a non-string page token is a failed read', async () => {
  for (const minute of [
    () => Response.json({}),
    () => Response.json({ message: 'something' }),
    () => Response.json({ bars: { AAA: [bar(OPEN, 100)] }, next_page_token: 42 }),
    () => Response.json({ bars: { AAA: [bar(OPEN, 100)] }, next_page_token: { p: 1 } }),
  ] as Route[]) {
    const { fetchFn, calls } = fake({ minute, trades: { AAA: { p: 100, t: at(OPEN + MIN) } } });
    const p = await run(fetchFn, ['AAA']);
    assertEquals(p.prices.size, 0);
    assertEquals([...p.fetchFailed], ['AAA']);
    assertEquals(liveCalls(calls).length, 0);
  }
  // `bars: null` is Alpaca's "nothing matched": a clean empty answer, so the fallback may run.
  const empty = fake({ minute: () => Response.json({ bars: null, next_page_token: null }), trades: { AAA: { p: 100.5, t: at(OPEN + MIN) } } });
  const p = await run(empty.fetchFn, ['AAA']);
  assertEquals(p.prices.get('AAA'), 100.5);
  assertEquals(p.fetchFailed.size, 0);
});

Deno.test('a good bar on page 1 and an unreadable list for the same symbol on page 2 fails that symbol', async () => {
  let n = 0;
  const { fetchFn } = fake({
    minute: () => (++n === 1
      ? Response.json({ bars: { AAA: [bar(OPEN, 100)], BBB: [bar(OPEN, 50)] }, next_page_token: 'p2' })
      : Response.json({ bars: { AAA: 'garbled' }, next_page_token: null })),
  });
  const p = await run(fetchFn, ['AAA', 'BBB']);
  assertEquals(p.prices.has('AAA'), false);
  assertEquals([...p.fetchFailed], ['AAA']);
  assertEquals(p.prices.get('BBB'), 50);
});

Deno.test('chunks are independent: chunk 1 keeps its prices when chunk 2 fails', async () => {
  const symbols = Array.from({ length: 150 }, (_, i) => `S${String(i).padStart(3, '0')}`);
  const { fetchFn } = fake({
    minute: (u) => {
      const asked = (u.searchParams.get('symbols') ?? '').split(',');
      if (asked.includes('S100')) return new Response('boom', { status: 500 });
      const out: Record<string, unknown> = {};
      for (const s of asked) out[s] = [bar(OPEN, 10)];
      return Response.json({ bars: out, next_page_token: null });
    },
  });
  const p = await run(fetchFn, symbols);
  assertEquals(p.prices.size, 100);
  assertEquals(p.fetchFailed.size, 50);
  assert(p.prices.has('S099') && !p.prices.has('S100'));
  assert(p.fetchFailed.has('S149') && !p.fetchFailed.has('S000'));
});

// ── deps.ts wiring ──────────────────────────────────────────────────────────

Deno.test('makeRunDeps.prices reads the opening minute bar, never the 1Day bar', async () => {
  const { fetchFn, calls } = fake({
    minute: table({ AAA: [bar(OPEN, 100)] }),
    trades: { BBB: { p: 50, t: at(OPEN + MIN) } },
  });
  const deps = makeRunDeps(null, 'k', 's', () => new Date(OPEN + 3 * MIN), fetchFn);
  const r = await deps.prices(['AAA', 'BBB', 'CCC'], '2026-12-07', OPEN);
  assert(r.ok);
  assertEquals(r.value.prices.get('AAA'), 100);
  assertEquals(r.value.prices.get('BBB'), 50);
  assertEquals(r.value.prices.has('CCC'), false);
  assertEquals(r.value.fetchFailed.size, 0);
  assert(barCalls(calls).every((u) => u.searchParams.get('timeframe') === '1Min'));
});

Deno.test('makeRunDeps.prices: a failed read reaches run.ts as fetchFailed', async () => {
  const { fetchFn } = fake({ minute: () => new Response('boom', { status: 500 }) });
  const deps = makeRunDeps(null, 'k', 's', () => new Date(OPEN + 3 * MIN), fetchFn);
  const r = await deps.prices(['AAA'], '2026-12-07', OPEN);
  assert(r.ok);
  assertEquals(r.value.prices.size, 0);
  assertEquals([...r.value.fetchFailed], ['AAA']);
});

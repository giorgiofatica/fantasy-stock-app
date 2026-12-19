/**
 * Hermetic tests for the week's first and last price under a schedule other than
 * `regular` (./week-edge-price.ts; price spec section 7). Alpaca is a fake fetch that
 * keeps the supplier's measured history rules (2026-12-18): `sip` history is readable
 * once 15 minutes old, an `end` newer than that answers 403 "subscription does not
 * permit querying recent SIP data", and `delayed_sip` answers 400 on history. No
 * network, no env, no secrets.
 *
 *   deno test supabase/functions/_shared/week-edge-price.test.ts
 */

import { assert, assertEquals } from 'jsr:@std/assert';
import {
  EDGE_READ_DELAY_MS,
  HISTORY_FEED_BY_STRETCH,
  OPENING_PRINT_GRACE_MS,
  describeWeekEdgePrices,
  edgeSearchPlan,
  feedSegments,
  fetchWeekEdgePrices,
  isRecentDataRefusal,
  parseEdgeTradeReply,
  searchEdgeTrade,
  usesDailyBar,
  weekEndEdgeRequest,
  weekStartEdgeRequest,
  type EdgeReadCache,
  type WeekEdgePrices,
} from './week-edge-price.ts';
import type { FetchFn } from './week-price.ts';
import type { CalendarSession } from './week-window.ts';
import { buildPricedRows, classifyCoverage, selectMissingHoldings, type Holding } from '../snapshot-week-start/plan.ts';
import { buildCloseWork, classifyCloseCoverage, type ExistingSnapshot } from '../snapshot-week-end/close.ts';
import { firstTradesOnly, planRepriceRows } from '../snapshot-week-start/reprice.ts';

// ── the week: `extended`, EST ───────────────────────────────────────────────
// Opens Sunday 2026-12-13 21:00 ET (Mon 02:00Z), closes Friday 2026-12-18 20:00 ET
// (Sat 01:00Z). The open session is Monday 2026-12-14; its regular open is 14:30Z.
const MIN = 60_000;
const OPEN = new Date('2026-12-14T02:00:00Z');
const CLOSE = new Date('2026-12-19T01:00:00Z');
const REG_OPEN_MS = Date.parse('2026-12-14T14:30:00Z');
const DEADLINE_MS = REG_OPEN_MS + OPENING_PRINT_GRACE_MS; // 14:40Z
const iso = (ms: number) => new Date(ms).toISOString();

function weekdays(from: string, to: string): CalendarSession[] {
  const out: CalendarSession[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86_400_000) {
    const d = new Date(t);
    if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue;
    out.push({ sessionDate: d.toISOString().slice(0, 10), openEt: '09:30', closeEt: '16:00' });
  }
  return out;
}
const SESSIONS = weekdays('2026-11-30', '2026-12-31');
const WINDOW = { open: OPEN, close: CLOSE, openSessionDate: '2026-12-14', closeSessionDate: '2026-12-18' };

// ── recorded replies, as the history endpoint sends them ─────────────────────
// AAPL: busy all night. A print one second BEFORE the open (never the week's first
//   price), the first print at the open, and at the close a print just before it and
//   two after it (never the week's last price).
// IX:   thin. No overnight print; its first `sip` print is 9:30:01 ET (as on 2026-12-18).
// DEAD: no print all week (a halted name). Its last daily close is Friday 2026-12-11.
type Trade = { t: string; p: number; s: number; x: string; c: string[]; i: number; z: string };
const tr = (t: string, p: number): Trade => ({ t, p, s: 100, x: 'V', c: ['@'], i: 1, z: 'C' });
const TRADES: Record<string, Trade[]> = {
  AAPL: [
    tr('2026-12-14T01:59:59.000000001Z', 249.0),
    tr('2026-12-14T02:00:00.012345678Z', 250.1),
    tr('2026-12-14T02:00:03.5Z', 250.2),
    tr('2026-12-16T15:00:00Z', 251.0),
    tr('2026-12-19T00:59:59.900000000Z', 251.5),
    tr('2026-12-19T01:00:00.500000000Z', 252.0),
    tr('2026-12-19T01:30:00Z', 252.4),
  ],
  IX: [
    tr('2026-12-14T14:30:01.204Z', 32.55),
    tr('2026-12-18T20:59:00Z', 33.1),
  ],
  DEAD: [],
};
const DAILY_BARS: Record<string, unknown[]> = {
  DEAD: [
    { t: '2026-12-10T05:00:00Z', o: 10.2, h: 10.6, l: 10.1, c: 10.4, v: 900 },
    { t: '2026-12-11T05:00:00Z', o: 10.4, h: 10.7, l: 10.3, c: 10.5, v: 800 },
  ],
};

interface FakeOpts {
  /** The supplier's clock: an `end` newer than now - 15 min is refused (the measured rule). */
  nowMs: number;
  trades?: Record<string, Trade[]>;
  /** Symbols whose history read answers this status (and body). */
  fail?: Record<string, { status: number; body: string }>;
}

function fakeAlpaca(o: FakeOpts): { fetchFn: FetchFn; calls: string[] } {
  const calls: string[] = [];
  const data = o.trades ?? TRADES;
  const json = (b: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } }));
  const fetchFn: FetchFn = (url) => {
    calls.push(url);
    const u = new URL(url);
    const m = /^\/v2\/stocks\/([^/]+)\/trades$/.exec(u.pathname);
    if (m) {
      const sym = decodeURIComponent(m[1]);
      const feed = u.searchParams.get('feed');
      if (feed !== 'sip' && feed !== 'boats') return json({ message: `invalid feed: ${feed}` }, 400);
      if (o.fail?.[sym]) return Promise.resolve(new Response(o.fail[sym].body, { status: o.fail[sym].status }));
      const start = Date.parse(u.searchParams.get('start')!);
      const end = Date.parse(u.searchParams.get('end')!);
      if (!(end <= o.nowMs - 15 * MIN)) return json({ message: 'subscription does not permit querying recent SIP data' }, 403);
      const inRange = (data[sym] ?? []).filter((t) => Date.parse(t.t) >= start && Date.parse(t.t) <= end);
      const sorted = u.searchParams.get('sort') === 'desc' ? [...inRange].reverse() : inRange;
      const limit = Number(u.searchParams.get('limit') ?? '1000');
      const page = sorted.slice(0, limit);
      return json({ trades: page.length ? page : null, symbol: sym, next_page_token: null });
    }
    if (u.pathname === '/v2/stocks/bars') {
      const syms = (u.searchParams.get('symbols') ?? '').split(',');
      const bars: Record<string, unknown[]> = {};
      for (const s of syms) if (DAILY_BARS[s]) bars[s] = DAILY_BARS[s];
      return json({ bars, next_page_token: null });
    }
    return json({ message: `unexpected ${u.pathname}` }, 404);
  };
  return { fetchFn, calls };
}

const startReq = (symbols: string[], nowMs: number) =>
  weekStartEdgeRequest({ symbols, window: WINDOW, sessions: SESSIONS, now: new Date(nowMs) });
const endReq = (symbols: string[], nowMs: number) => weekEndEdgeRequest({ symbols, window: WINDOW, now: new Date(nowMs) });
const historyCalls = (calls: string[]) => calls.filter((c) => /\/v2\/stocks\/[^/]+\/trades\?/.test(c));

// ── which path ──────────────────────────────────────────────────────────────

Deno.test('usesDailyBar: only `regular` keeps the daily bar; every other schedule (and none) reads trades', () => {
  assertEquals(usesDailyBar('regular'), true);
  for (const s of ['extended', 'Regular', 'regular ', '', null, undefined, 'made_up']) assertEquals(usesDailyBar(s), false, String(s));
});

Deno.test('the measured constants: 20 minutes, and ONE place naming the history feed per stretch (default sip everywhere)', () => {
  assertEquals(EDGE_READ_DELAY_MS, 20 * MIN);
  assertEquals({ ...HISTORY_FEED_BY_STRETCH }, { overnight: 'sip', day: 'sip' });
  assert(Object.isFrozen(HISTORY_FEED_BY_STRETCH));
});

// ── feeds by stretch ────────────────────────────────────────────────────────

Deno.test('feedSegments: one feed for every stretch is one request over the whole range', () => {
  assertEquals(feedSegments(OPEN.getTime(), CLOSE.getTime()), [{ fromMs: OPEN.getTime(), toMs: CLOSE.getTime(), feed: 'sip' }]);
});

Deno.test('feedSegments: the spec alternative (boats 8 PM to 4 AM ET) splits at 4:00 and 8:00 PM ET, boundaries shared', () => {
  const alt = { overnight: 'boats', day: 'sip' } as const;
  // Sunday 21:00 ET .. Monday 9:40 ET: boats until 4:00 ET (09:00Z), then sip.
  assertEquals(feedSegments(OPEN.getTime(), DEADLINE_MS, alt), [
    { fromMs: OPEN.getTime(), toMs: Date.parse('2026-12-14T09:00:00Z'), feed: 'boats' },
    { fromMs: Date.parse('2026-12-14T09:00:00Z'), toMs: DEADLINE_MS, feed: 'sip' },
  ]);
  // Thursday 3 PM ET .. Friday 20:00 ET (the close): sip, boats 20:00..04:00, sip.
  const from = Date.parse('2026-12-17T20:00:00Z');
  assertEquals(feedSegments(from, CLOSE.getTime(), alt), [
    { fromMs: from, toMs: Date.parse('2026-12-18T01:00:00Z'), feed: 'sip' },
    { fromMs: Date.parse('2026-12-18T01:00:00Z'), toMs: Date.parse('2026-12-18T09:00:00Z'), feed: 'boats' },
    { fromMs: Date.parse('2026-12-18T09:00:00Z'), toMs: CLOSE.getTime(), feed: 'sip' },
  ]);
  // Every part is inside the range and they tile it.
  assertEquals(feedSegments(5, 4, alt), []);
});

Deno.test('searchEdgeTrade: a start walks oldest first, an end newest first; not-yet or failed stops the walk', async () => {
  const segs = [{ fromMs: 0, toMs: 10, feed: 'boats' as const }, { fromMs: 10, toMs: 20, feed: 'sip' as const }];
  const seen: string[] = [];
  const none = () => Promise.resolve({ kind: 'none' as const });
  await searchEdgeTrade(segs, 'asc', (s) => { seen.push(`a${s.fromMs}`); return none(); });
  await searchEdgeTrade(segs, 'desc', (s) => { seen.push(`d${s.fromMs}`); return none(); });
  assertEquals(seen, ['a0', 'a10', 'd10', 'd0']);
  const r = await searchEdgeTrade(segs, 'desc', (s) => Promise.resolve(s.fromMs === 10 ? { kind: 'not_yet' as const } : { kind: 'trade' as const, price: 1, tMs: 5 }));
  assertEquals(r, { kind: 'not_yet' }, 'an older part never stands in for one that could not be read');
});

// ── when the edge may be read ───────────────────────────────────────────────

Deno.test('edgeSearchPlan: a start is refused before open + 20 min, then reads [open, min(now - 20 min, deadline)]', () => {
  const req = startReq(['AAPL'], 0);
  assertEquals(req.boundMs, DEADLINE_MS, 'the deadline: the open session\'s 9:30 open + the grace');
  const at = (nowMs: number) => edgeSearchPlan({ ...req, nowMs });
  assertEquals(at(OPEN.getTime() + 20 * MIN - 1), { readable: false, readableAtMs: OPEN.getTime() + 20 * MIN });
  assertEquals(at(OPEN.getTime() + 20 * MIN), { readable: true, fromMs: OPEN.getTime(), toMs: OPEN.getTime(), order: 'asc', complete: false });
  assertEquals(at(OPEN.getTime() + 65 * MIN), { readable: true, fromMs: OPEN.getTime(), toMs: OPEN.getTime() + 45 * MIN, order: 'asc', complete: false });
  assertEquals(at(DEADLINE_MS + 20 * MIN - 1), { readable: true, fromMs: OPEN.getTime(), toMs: DEADLINE_MS - 1, order: 'asc', complete: false });
  assertEquals(at(DEADLINE_MS + 20 * MIN), { readable: true, fromMs: OPEN.getTime(), toMs: DEADLINE_MS, order: 'asc', complete: true });
  assertEquals(at(DEADLINE_MS + 86_400_000), { readable: true, fromMs: OPEN.getTime(), toMs: DEADLINE_MS, order: 'asc', complete: true }, 'a later heal reads up to the deadline, never past it');
});

Deno.test('edgeSearchPlan: an end is refused before close + 20 min, then reads [week open, close], newest first', () => {
  const req = endReq(['AAPL'], 0);
  const at = (nowMs: number) => edgeSearchPlan({ ...req, nowMs });
  assertEquals(at(CLOSE.getTime() + 20 * MIN - 1), { readable: false, readableAtMs: CLOSE.getTime() + 20 * MIN });
  assertEquals(at(CLOSE.getTime() + 20 * MIN), { readable: true, fromMs: OPEN.getTime(), toMs: CLOSE.getTime(), order: 'desc', complete: true });
});

Deno.test('weekStartEdgeRequest: no calendar row for the open session gives no deadline (the stock waits, never an early old close)', () => {
  const req = weekStartEdgeRequest({ symbols: ['IX'], window: WINDOW, sessions: [], now: new Date(DEADLINE_MS + 86_400_000) });
  assertEquals(req.boundMs, Number.POSITIVE_INFINITY);
  const plan = edgeSearchPlan(req);
  assert(plan.readable && !plan.complete);
});

// ── week start: the first trade at or after the open ───────────────────────

Deno.test('week start: the FIRST trade at or after the open (never the print a second before it), from sip history, one trade per request', async () => {
  const now = OPEN.getTime() + 65 * MIN; // the EDT-style +65 min firing
  const { fetchFn, calls } = fakeAlpaca({ nowMs: now });
  const p = await fetchWeekEdgePrices(startReq(['aapl'], now), 'k', 's', fetchFn);
  assertEquals(p.prices.get('AAPL'), 250.1);
  assertEquals(p.sources.get('AAPL'), 'edge_first_trade');
  assertEquals(calls.length, 1);
  const u = new URL(calls[0]);
  assertEquals(u.pathname, '/v2/stocks/AAPL/trades');
  assertEquals(u.searchParams.get('start'), OPEN.toISOString());
  assertEquals(u.searchParams.get('end'), iso(now - 20 * MIN), 'never newer than now - 20 min');
  assertEquals(u.searchParams.get('sort'), 'asc');
  assertEquals(u.searchParams.get('limit'), '1');
  assertEquals(u.searchParams.get('feed'), 'sip');
  assertEquals(p.errors, []);
});

Deno.test('week start: a thin stock with no trade yet waits (no_trade_yet) and gets NO previous close before the deadline is read', async () => {
  for (const now of [OPEN.getTime() + 65 * MIN, Date.parse('2026-12-14T14:35:00Z'), DEADLINE_MS + 20 * MIN - 1]) {
    const { fetchFn, calls } = fakeAlpaca({ nowMs: now, trades: { ...TRADES, IX: [] } });
    const p = await fetchWeekEdgePrices(startReq(['IX', 'DEAD'], now), 'k', 's', fetchFn);
    assertEquals(p.prices.size, 0, iso(now));
    assertEquals(p.unpriced.get('IX'), 'no_trade_yet');
    assertEquals(p.unpriced.get('DEAD'), 'no_trade_yet');
    assert(!calls.some((c) => c.includes('/stocks/bars')), 'no previous-close request before the deadline');
  }
});

Deno.test('week start: the thin stock takes its first trade when it comes (9:30:01), on the next run that can read it', async () => {
  const sunday = OPEN.getTime() + 65 * MIN;
  const a = await fetchWeekEdgePrices(startReq(['IX'], sunday), 'k', 's', fakeAlpaca({ nowMs: sunday }).fetchFn);
  assertEquals(a.unpriced.get('IX'), 'no_trade_yet');
  const monday = Date.parse('2026-12-14T14:51:00Z'); // reads up to 14:31Z: the 9:30:01 print is in, the deadline not yet
  const b = await fetchWeekEdgePrices(startReq(['IX'], monday), 'k', 's', fakeAlpaca({ nowMs: monday }).fetchFn);
  assertEquals(b.prices.get('IX'), 32.55);
  assertEquals(b.sources.get('IX'), 'edge_first_trade');
});

Deno.test('week start: no trade at all by the deadline falls to the EXISTING previous-close step (the daily close before the open session)', async () => {
  const now = DEADLINE_MS + 20 * MIN;
  const { fetchFn, calls } = fakeAlpaca({ nowMs: now });
  const p = await fetchWeekEdgePrices(startReq(['DEAD', 'IX'], now), 'k', 's', fetchFn);
  assertEquals(p.prices.get('DEAD'), 10.5);
  assertEquals(p.sources.get('DEAD'), 'prev_close');
  assertEquals(p.closeDates.get('DEAD'), '2026-12-11');
  assertEquals(p.prices.get('IX'), 32.55, 'a stock that printed by the deadline is never given an old close');
  const bars = calls.filter((c) => c.includes('/stocks/bars'));
  assertEquals(bars.length, 1);
  assertEquals(new URL(bars[0]).searchParams.get('symbols'), 'DEAD', 'step 5 is asked only about the stock with no trade');
  assertEquals(new URL(bars[0]).searchParams.get('end'), '2026-12-11', 'never a close from the open session or later');
  assert(describeWeekEdgePrices(p).includes('DEAD=prev_close@10.5(2026-12-11)'));
});

// ── week end: the last trade at or before the close ────────────────────────

Deno.test('week end: the LAST trade at or before the close (never the prints after it), over the whole week, newest first', async () => {
  const now = CLOSE.getTime() + 25 * MIN;
  const { fetchFn, calls } = fakeAlpaca({ nowMs: now });
  const p = await fetchWeekEdgePrices(endReq(['AAPL', 'IX'], now), 'k', 's', fetchFn);
  assertEquals(p.prices.get('AAPL'), 251.5);
  assertEquals(p.sources.get('AAPL'), 'edge_last_trade');
  assertEquals(p.prices.get('IX'), 33.1, 'a thin stock\'s last print of the week, hours before the close, is its close');
  const u = new URL(calls[0]);
  assertEquals(u.searchParams.get('end'), CLOSE.toISOString());
  assertEquals(u.searchParams.get('start'), OPEN.toISOString(), 'never a print from before the week');
  assertEquals(u.searchParams.get('sort'), 'desc');
});

Deno.test('week end: refused before close + 20 min: no request at all, every symbol not yet', async () => {
  const now = CLOSE.getTime() + 20 * MIN - 1;
  const { fetchFn, calls } = fakeAlpaca({ nowMs: now });
  const p = await fetchWeekEdgePrices(endReq(['AAPL', 'IX'], now), 'k', 's', fetchFn);
  assertEquals(calls, []);
  assertEquals(p.prices.size, 0);
  assertEquals([...p.unpriced.values()], ['edge_not_yet', 'edge_not_yet']);
  assertEquals(p.readableAtMs, CLOSE.getTime() + 20 * MIN);
  assertEquals(p.errors, []);
});

Deno.test('week end: at close + 20 min every request is older than the supplier\'s 15 minutes (no 403 is ever provoked)', async () => {
  const now = CLOSE.getTime() + 20 * MIN;
  const { fetchFn } = fakeAlpaca({ nowMs: now });
  const p = await fetchWeekEdgePrices(endReq(['AAPL'], now), 'k', 's', fetchFn);
  assertEquals(p.prices.get('AAPL'), 251.5);
});

Deno.test('week end: no trade all week is no price (no_trade_in_week), never a close from before the week', async () => {
  const now = CLOSE.getTime() + 25 * MIN;
  const { fetchFn, calls } = fakeAlpaca({ nowMs: now });
  const p = await fetchWeekEdgePrices(endReq(['DEAD'], now), 'k', 's', fetchFn);
  assertEquals(p.unpriced.get('DEAD'), 'no_trade_in_week');
  assert(!calls.some((c) => c.includes('/stocks/bars')));
});

// ── the recent-SIP 403 and failures ─────────────────────────────────────────

Deno.test('the recent-SIP 403 reads as NOT YET: never a price, never a failure, never a later step', async () => {
  const body = JSON.stringify({ message: 'subscription does not permit querying recent SIP data' });
  assertEquals(isRecentDataRefusal(403, body), true);
  for (const req of [startReq(['AAPL', 'DEAD'], DEADLINE_MS + 30 * MIN), endReq(['AAPL', 'DEAD'], CLOSE.getTime() + 30 * MIN)]) {
    const { fetchFn, calls } = fakeAlpaca({ nowMs: req.nowMs, fail: { AAPL: { status: 403, body }, DEAD: { status: 403, body } } });
    const p = await fetchWeekEdgePrices(req, 'k', 's', fetchFn);
    assertEquals(p.prices.size, 0);
    assertEquals(p.unpriced.get('AAPL'), 'edge_not_yet');
    assertEquals(p.unpriced.get('DEAD'), 'edge_not_yet', 'not yet is not "no trade": no previous close');
    assertEquals(p.errors, [], 'not a failed read');
    assert(!calls.some((c) => c.includes('/stocks/bars')));
  }
});

Deno.test('any other 403, a 429, a 500, a throw or a malformed reply is a FAILED read: no price, no later step', async () => {
  const now = DEADLINE_MS + 30 * MIN;
  const { fetchFn, calls } = fakeAlpaca({
    nowMs: now,
    fail: {
      DEAD: { status: 403, body: '{"message":"subscription does not permit querying SIP data"}' },
      IX: { status: 429, body: 'too many requests' },
      AAPL: { status: 500, body: 'oops' },
    },
  });
  const p = await fetchWeekEdgePrices(startReq(['DEAD', 'IX', 'AAPL'], now), 'k', 's', fetchFn);
  assertEquals([...p.unpriced.values()], ['edge_fetch_failed', 'edge_fetch_failed', 'edge_fetch_failed']);
  assertEquals(p.errors.length, 3);
  assert(!calls.some((c) => c.includes('/stocks/bars')), 'a failed read never reaches the previous close');
  const thrown = await fetchWeekEdgePrices(startReq(['AAPL'], now), 'k', 's', () => Promise.reject(new Error('net')));
  assertEquals(thrown.unpriced.get('AAPL'), 'edge_fetch_failed');
});

Deno.test('parseEdgeTradeReply: a trade outside the asked range (after the close, before the open) is a failed read, never a price', () => {
  const seg = { fromMs: OPEN.getTime(), toMs: CLOSE.getTime() };
  assertEquals(parseEdgeTradeReply({ trades: [tr('2026-12-19T01:00:00.5Z', 252)] }, seg, 'desc').kind, 'failed');
  assertEquals(parseEdgeTradeReply({ trades: [tr('2026-12-14T01:59:59Z', 249)] }, seg, 'asc').kind, 'failed');
  assertEquals(parseEdgeTradeReply({ trades: [tr(CLOSE.toISOString(), 251.9)] }, seg, 'desc'), { kind: 'trade', price: 251.9, tMs: CLOSE.getTime() }, 'AT the close counts');
  assertEquals(parseEdgeTradeReply({ trades: [tr(OPEN.toISOString(), 250)] }, seg, 'asc'), { kind: 'trade', price: 250, tMs: OPEN.getTime() }, 'AT the open counts');
  assertEquals(parseEdgeTradeReply({ trades: null, symbol: 'X' }, seg, 'asc'), { kind: 'none' });
  assertEquals(parseEdgeTradeReply({ symbol: 'X' }, seg, 'asc'), { kind: 'none' });
  assertEquals(parseEdgeTradeReply({ trades: [] }, seg, 'asc'), { kind: 'none' });
  for (const bad of [[], 'x', { trades: {} }, { trades: [{ t: OPEN.toISOString(), p: '1' }] }, { trades: [{ t: 'x', p: 1 }] }, { trades: [{ t: OPEN.toISOString(), p: 0 }] }, { trades: [null] }]) {
    assertEquals(parseEdgeTradeReply(bad, seg, 'asc').kind, 'failed', JSON.stringify(bad));
  }
});

Deno.test('the edge path never calls a latest endpoint, never delayed_sip, and reads trades only from the stretch feed', async () => {
  const urls: string[] = [];
  for (const req of [startReq(['AAPL', 'IX', 'DEAD'], DEADLINE_MS + 20 * MIN), endReq(['AAPL', 'IX', 'DEAD'], CLOSE.getTime() + 20 * MIN)]) {
    const { fetchFn, calls } = fakeAlpaca({ nowMs: req.nowMs });
    await fetchWeekEdgePrices(req, 'k', 's', fetchFn);
    urls.push(...calls);
  }
  assert(urls.length > 0);
  assert(!urls.some((u) => u.includes('/latest')), urls.join('\n'));
  assert(!urls.some((u) => u.includes('delayed_sip')));
  for (const u of historyCalls(urls)) assertEquals(new URL(u).searchParams.get('feed'), 'sip');
});

Deno.test('one run reads a symbol once for all its leagues (the cache keeps clean answers only)', async () => {
  const now = CLOSE.getTime() + 25 * MIN;
  const cache: EdgeReadCache = new Map();
  const { fetchFn, calls } = fakeAlpaca({ nowMs: now });
  await fetchWeekEdgePrices(endReq(['AAPL', 'IX'], now), 'k', 's', fetchFn, cache);
  const second = await fetchWeekEdgePrices(endReq(['IX', 'AAPL'], now), 'k', 's', fetchFn, cache);
  assertEquals(historyCalls(calls).length, 2);
  assertEquals(second.prices.get('AAPL'), 251.5);
  const failing = fakeAlpaca({ nowMs: now, fail: { AAPL: { status: 500, body: 'x' } } });
  const c2: EdgeReadCache = new Map();
  await fetchWeekEdgePrices(endReq(['AAPL'], now), 'k', 's', failing.fetchFn, c2);
  assertEquals(c2.size, 0, 'a failed read is never remembered');
});

// ── the completeness gates are unchanged: a partial set heals per participant ──

const U1 = 'u1', U2 = 'u2', U3 = 'u3';

Deno.test('week start, partial set: only the participant with no row is written, at the first trade; a thin holding makes the league wait, then heal', async () => {
  const holdings = new Map<string, Holding[]>([
    [U1, [{ symbol: 'AAPL', quantity: 3 }]],
    [U2, [{ symbol: 'AAPL', quantity: 1 }]],
  ]);
  const covered = new Set([U2]); // U2's row was written by an earlier run
  assertEquals(classifyCoverage(holdings, covered), 'incomplete');
  const toWrite = selectMissingHoldings(holdings, covered);
  assertEquals([...toWrite.keys()], [U1]);
  const now = OPEN.getTime() + 65 * MIN;
  const p = await fetchWeekEdgePrices(startReq(['AAPL'], now), 'k', 's', fakeAlpaca({ nowMs: now }).fetchFn);
  const built = buildPricedRows('L', 1, toWrite, p.prices);
  assertEquals(built.missingSymbols, []);
  assertEquals(built.rows.map((r) => [r.user_id, r.symbol, r.week_start_price]), [[U1, 'AAPL', 250.1]]);

  // U3 joins holding the thin stock: Sunday night the league writes NOTHING (all or nothing)...
  holdings.set(U3, [{ symbol: 'IX', quantity: 10 }]);
  const covered2 = new Set([U1, U2]);
  const missing = selectMissingHoldings(holdings, covered2);
  const sun = await fetchWeekEdgePrices(startReq(['IX'], now), 'k', 's', fakeAlpaca({ nowMs: now }).fetchFn);
  const blocked = buildPricedRows('L', 1, missing, sun.prices);
  assertEquals(blocked.missingSymbols, ['IX']);
  assertEquals(classifyCoverage(holdings, covered2), 'incomplete', 'still incomplete, so the next run heals it');
  // ...and the next run that can read the 9:30:01 print writes U3 at it.
  const mon = Date.parse('2026-12-14T14:51:00Z');
  const later = await fetchWeekEdgePrices(startReq(['IX'], mon), 'k', 's', fakeAlpaca({ nowMs: mon }).fetchFn);
  const healed = buildPricedRows('L', 1, missing, later.prices);
  assertEquals(healed.missingSymbols, []);
  assertEquals(healed.rows.map((r) => [r.user_id, r.symbol, r.week_start_price]), [[U3, 'IX', 32.55]]);
});

Deno.test('week end, partial set: the already-closed row is left alone, the open one and the mid-week buy close at the last trade', async () => {
  const holdings = new Map<string, Holding[]>([
    [U1, [{ symbol: 'AAPL', quantity: 3 }, { symbol: 'IX', quantity: 2 }]],
    [U2, [{ symbol: 'AAPL', quantity: 1 }]],
  ]);
  const existing: ExistingSnapshot[] = [
    { id: 'r1', user_id: U1, symbol: 'AAPL', quantity: 3, week_start_price: 250.1, week_end_price: null },
    { id: 'r2', user_id: U2, symbol: 'AAPL', quantity: 1, week_start_price: 250.1, week_end_price: 251.5 },
  ];
  assertEquals(classifyCloseCoverage(holdings, existing), 'incomplete');
  const trades = [{ user_id: U1, symbol: 'IX', action: 'buy', quantity: 2, price: 32.7, created_at: '2026-12-15T15:00:00Z' }];
  // Too early: nothing priced, so nothing written; still incomplete for the next run.
  const early = await fetchWeekEdgePrices(endReq(['AAPL', 'IX'], CLOSE.getTime() + 5 * MIN), 'k', 's', fakeAlpaca({ nowMs: CLOSE.getTime() + 5 * MIN }).fetchFn);
  const none = buildCloseWork('L', 1, holdings, existing, early.prices, trades, OPEN.toISOString());
  assertEquals([none.updates, none.inserts], [[], []]);
  assertEquals(none.missingSymbols.sort(), ['AAPL', 'IX']);
  // Readable: r1 closes at 251.5, the mid-week IX buy is inserted at 33.1; r2 is not touched.
  const now = CLOSE.getTime() + 25 * MIN;
  const p = await fetchWeekEdgePrices(endReq(['AAPL', 'IX'], now), 'k', 's', fakeAlpaca({ nowMs: now }).fetchFn);
  const work = buildCloseWork('L', 1, holdings, existing, p.prices, trades, OPEN.toISOString());
  assertEquals(work.updates, [{ id: 'r1', week_end_price: 251.5 }]);
  assertEquals(work.inserts.map((r) => [r.user_id, r.symbol, r.week_start_price, r.week_end_price, r.entered_mid_week]), [[U1, 'IX', 32.7, 33.1, true]]);
});

// ── re-price mode under a non-regular schedule ─────────────────────────────

Deno.test('reprice: firstTradesOnly keeps first trades only (never a previous close) and labels the repair edge_first_trade', () => {
  const p: WeekEdgePrices = {
    prices: new Map([['AAPL', 250.1], ['DEAD', 10.5]]),
    sources: new Map([['AAPL', 'edge_first_trade'], ['DEAD', 'prev_close']]),
    unpriced: new Map(), closeDates: new Map([['DEAD', '2026-12-11']]), readableAtMs: null, errors: [],
  };
  const opens = firstTradesOnly(p);
  assertEquals([...opens], [['AAPL', 250.1]]);
  const row = (symbol: string) => ({
    id: symbol, league_id: 'L', user_id: U1, symbol, week_number: 1, week_start_price: '249.0000', entered_mid_week: false, week_end_price: null,
  });
  const items = planRepriceRows([row('AAPL'), row('DEAD')], opens, 'edge_first_trade');
  assertEquals(items.map((i) => [i.symbol, i.action, i.new_price, i.source]), [['AAPL', 'reprice', 250.1, 'edge_first_trade'], ['DEAD', 'no_bar', null, null]]);
});

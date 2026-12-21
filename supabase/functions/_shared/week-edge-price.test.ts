/**
 * Hermetic tests for the week's first and last price under a schedule other than
 * `regular` (./week-edge-price.ts; price spec section 7). The edges are read from `sip`
 * ONE-MINUTE BARS: the open of the first bar at or after the window's open, and the
 * close of the last bar that starts before its close.
 *
 * Alpaca is a fake fetch that keeps the supplier's measured history rules (2026-12-18):
 * `sip` history is readable once 15 minutes old, an `end` newer than that answers 403
 * "subscription does not permit querying recent SIP data", and `delayed_sip` answers 400
 * on history. It builds its 1-minute bars from a recorded trade tape, every trade of the
 * minute counted, the added-hours trades (sale condition "T") included, as the supplier
 * serves pre-market, after-hours and overnight minute bars. No network, no env, no secrets.
 *
 *   deno test supabase/functions/_shared/week-edge-price.test.ts
 */

import { assert, assertEquals } from 'jsr:@std/assert';
import {
  EDGE_READ_DELAY_MS,
  HISTORY_BAR_FEED_BY_STRETCH,
  OPENING_PRINT_GRACE_MS,
  describeWeekEdgePrices,
  edgeSearchPlan,
  feedSegments,
  fetchWeekEdgePrices,
  isRecentDataRefusal,
  parseEdgeBarReply,
  searchEdgeBar,
  usesDailyBar,
  weekEndEdgeRequest,
  weekStartEdgeRequest,
  type EdgeReadCache,
  type EdgeSearchPlan,
  type WeekEdgePrices,
} from './week-edge-price.ts';
import type { FetchFn } from './week-price.ts';
import type { CalendarSession } from './week-window.ts';
import { buildPricedRows, classifyCoverage, selectMissingHoldings, type Holding } from '../snapshot-week-start/plan.ts';
import { buildCloseWork, classifyCloseCoverage, type ExistingSnapshot } from '../snapshot-week-end/close.ts';
import { edgeOpensOnly, planRepriceRows } from '../snapshot-week-start/reprice.ts';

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

// ── the recorded trade tape (the fake supplier builds its minute bars from it) ──
// AAPL: busy all night. A print in the minute BEFORE the open (never the week's first
//   price); the 21:00 ET minute opens at 250.10 and closes at 250.60; the 19:59 ET minute
//   before the close opens at 251.30 and closes at 251.50; two prints after the close
//   (never the week's last price). Every added-hours print carries condition "T".
// IX:   thin. No overnight print; its first `sip` print is 9:30:01 ET (as on 2026-12-18),
//   regular-hours conditions.
// SUN:  trades ONLY in the added hours, every print "T" (its whole week is form-T prints).
// DEAD: no print all week (a halted name). Its last daily close is Friday 2026-12-11.
type Trade = { t: string; p: number; s: number; x: string; c: string[] };
const tr = (t: string, p: number, c: string[] = ['@', 'T']): Trade => ({ t, p, s: 100, x: 'V', c });
const REG = [' '];
const TAPE: Record<string, Trade[]> = {
  AAPL: [
    tr('2026-12-14T01:59:59.000000001Z', 249.0),
    tr('2026-12-14T02:00:00.012345678Z', 250.1),
    tr('2026-12-14T02:00:03.5Z', 250.2),
    tr('2026-12-14T02:00:40Z', 250.6),
    tr('2026-12-16T15:00:00Z', 251.0, REG),
    tr('2026-12-19T00:59:10Z', 251.3),
    tr('2026-12-19T00:59:59.900000000Z', 251.5),
    tr('2026-12-19T01:00:00.500000000Z', 252.0),
    tr('2026-12-19T01:30:00Z', 252.4),
  ],
  IX: [
    tr('2026-12-14T14:30:01.204Z', 32.55, REG),
    tr('2026-12-14T14:30:20Z', 32.6, REG),
    tr('2026-12-18T20:59:00Z', 33.0, REG),
    tr('2026-12-18T20:59:30Z', 33.1, REG),
  ],
  SUN: [
    tr('2026-12-14T02:00:05Z', 15.2, ['T']),
    tr('2026-12-14T02:00:50Z', 15.4, ['T']),
    tr('2026-12-19T00:59:30Z', 15.9, ['@', 'T']),
  ],
  DEAD: [],
};
const DAILY_BARS: Record<string, unknown[]> = {
  DEAD: [
    { t: '2026-12-10T05:00:00Z', o: 10.2, h: 10.6, l: 10.1, c: 10.4, v: 900 },
    { t: '2026-12-11T05:00:00Z', o: 10.4, h: 10.7, l: 10.3, c: 10.5, v: 800 },
  ],
};

/** The tape as 1-minute bars: each minute's first and last print are its open and close. */
function minuteBars(trades: Trade[]): Array<{ t: string; o: number; h: number; l: number; c: number; v: number; n: number; vw: number }> {
  const by = new Map<number, Trade[]>();
  for (const x of trades) {
    const m = Math.floor(Date.parse(x.t) / MIN) * MIN;
    by.set(m, [...(by.get(m) ?? []), x]);
  }
  return [...by.entries()].sort((a, b) => a[0] - b[0]).map(([m, xs]) => {
    const ps = xs.map((x) => x.p);
    return { t: iso(m).replace('.000Z', 'Z'), o: ps[0], h: Math.max(...ps), l: Math.min(...ps), c: ps[ps.length - 1], v: xs.length * 100, n: xs.length, vw: ps[0] };
  });
}

interface FakeOpts {
  /** The supplier's clock: an `end` newer than now - 15 min is refused (the measured rule). */
  nowMs: number;
  tape?: Record<string, Trade[]>;
  /** Symbols whose history read answers this status (and body). */
  fail?: Record<string, { status: number; body: string }>;
  /** Replace the reply body for these symbols (malformed-reply cases). */
  raw?: Record<string, unknown>;
}

function fakeAlpaca(o: FakeOpts): { fetchFn: FetchFn; calls: string[] } {
  const calls: string[] = [];
  const tape = o.tape ?? TAPE;
  const json = (b: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } }));
  const fetchFn: FetchFn = (url) => {
    calls.push(url);
    const u = new URL(url);
    const m = /^\/v2\/stocks\/([^/]+)\/bars$/.exec(u.pathname);
    if (m) {
      const sym = decodeURIComponent(m[1]);
      const feed = u.searchParams.get('feed');
      if (feed !== 'sip' && feed !== 'boats') return json({ message: `invalid feed: ${feed}` }, 400);
      if (u.searchParams.get('timeframe') !== '1Min') return json({ message: 'unexpected timeframe' }, 422);
      if (o.fail?.[sym]) return Promise.resolve(new Response(o.fail[sym].body, { status: o.fail[sym].status }));
      const start = Date.parse(u.searchParams.get('start')!);
      const end = Date.parse(u.searchParams.get('end')!);
      if (!(end <= o.nowMs - 15 * MIN)) return json({ message: 'subscription does not permit querying recent SIP data' }, 403);
      if (o.raw && sym in o.raw) return json(o.raw[sym]);
      const inRange = minuteBars(tape[sym] ?? []).filter((b) => Date.parse(b.t) >= start && Date.parse(b.t) <= end);
      const sorted = u.searchParams.get('sort') === 'desc' ? [...inRange].reverse() : inRange;
      const page = sorted.slice(0, Number(u.searchParams.get('limit') ?? '1000'));
      return json({ bars: page.length ? page : null, symbol: sym, next_page_token: null });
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
const historyCalls = (calls: string[]) => calls.filter((c) => /\/v2\/stocks\/[^/]+\/bars\?/.test(c));
const CLOSE_MINUS_1 = CLOSE.getTime() - 1;

// ── which path ──────────────────────────────────────────────────────────────

Deno.test('usesDailyBar: only `regular` keeps the daily bar; every other schedule (and none) reads minute bars', () => {
  assertEquals(usesDailyBar('regular'), true);
  for (const s of ['extended', 'Regular', 'regular ', '', null, undefined, 'made_up']) assertEquals(usesDailyBar(s), false, String(s));
});

Deno.test('the measured constants: 20 minutes, and ONE place naming the bar history feed per stretch (default sip everywhere)', () => {
  assertEquals(EDGE_READ_DELAY_MS, 20 * MIN);
  assertEquals({ ...HISTORY_BAR_FEED_BY_STRETCH }, { overnight: 'sip', day: 'sip' });
  assert(Object.isFrozen(HISTORY_BAR_FEED_BY_STRETCH));
});

// ── feeds by stretch ────────────────────────────────────────────────────────

Deno.test('feedSegments: one feed for every stretch is one request over the whole range', () => {
  assertEquals(feedSegments(OPEN.getTime(), CLOSE_MINUS_1), [{ fromMs: OPEN.getTime(), toMs: CLOSE_MINUS_1, feed: 'sip' }]);
});

Deno.test('feedSegments: the spec alternative (boats 8 PM to 4 AM ET) splits at 4:00 and 8:00 PM ET; a bar AT a boundary is the later stretch\'s', () => {
  const alt = { overnight: 'boats', day: 'sip' } as const;
  const four = Date.parse('2026-12-14T09:00:00Z');
  // Sunday 21:00 ET .. Monday 9:40 ET: boats until 4:00 ET (09:00Z), then sip.
  assertEquals(feedSegments(OPEN.getTime(), DEADLINE_MS, alt), [
    { fromMs: OPEN.getTime(), toMs: four - 1, feed: 'boats' },
    { fromMs: four, toMs: DEADLINE_MS, feed: 'sip' },
  ]);
  // Wednesday 3 PM ET .. the bar before Friday 20:00 ET: sip, boats 20:00..04:00, sip.
  const from = Date.parse('2026-12-17T20:00:00Z');
  assertEquals(feedSegments(from, CLOSE_MINUS_1, alt), [
    { fromMs: from, toMs: Date.parse('2026-12-18T01:00:00Z') - 1, feed: 'sip' },
    { fromMs: Date.parse('2026-12-18T01:00:00Z'), toMs: Date.parse('2026-12-18T09:00:00Z') - 1, feed: 'boats' },
    { fromMs: Date.parse('2026-12-18T09:00:00Z'), toMs: CLOSE_MINUS_1, feed: 'sip' },
  ]);
  assertEquals(feedSegments(5, 4, alt), []);
});

Deno.test('searchEdgeBar: a start walks oldest first, an end newest first; not-yet or failed stops the walk', async () => {
  const segs = [{ fromMs: 0, toMs: 9, feed: 'boats' as const }, { fromMs: 10, toMs: 20, feed: 'sip' as const }];
  const seen: string[] = [];
  const none = () => Promise.resolve({ kind: 'none' as const });
  await searchEdgeBar(segs, 'asc', (s) => { seen.push(`a${s.fromMs}`); return none(); });
  await searchEdgeBar(segs, 'desc', (s) => { seen.push(`d${s.fromMs}`); return none(); });
  assertEquals(seen, ['a0', 'a10', 'd10', 'd0']);
  const r = await searchEdgeBar(segs, 'desc', (s) => Promise.resolve(s.fromMs === 10 ? { kind: 'not_yet' as const } : { kind: 'bar' as const, price: 1, tMs: 5 }));
  assertEquals(r, { kind: 'not_yet' }, 'an older part never stands in for one that could not be read');
});

// ── when the edge may be read ───────────────────────────────────────────────

Deno.test('edgeSearchPlan: a start is refused before open + 20 min, then reads bars in [open, min(now - 20 min, deadline)], first bar\'s OPEN', () => {
  const req = startReq(['AAPL'], 0);
  assertEquals(req.boundMs, DEADLINE_MS, 'the deadline: the open session\'s 9:30 open + the grace');
  const at = (nowMs: number) => edgeSearchPlan({ ...req, nowMs });
  const p = (toMs: number, complete: boolean): EdgeSearchPlan => ({ readable: true, fromMs: OPEN.getTime(), toMs, order: 'asc', field: 'o', complete });
  assertEquals(at(OPEN.getTime() + 20 * MIN - 1), { readable: false, readableAtMs: OPEN.getTime() + 20 * MIN });
  assertEquals(at(OPEN.getTime() + 20 * MIN), p(OPEN.getTime(), false));
  assertEquals(at(OPEN.getTime() + 65 * MIN), p(OPEN.getTime() + 45 * MIN, false));
  assertEquals(at(DEADLINE_MS + 20 * MIN - 1), p(DEADLINE_MS - 1, false));
  assertEquals(at(DEADLINE_MS + 20 * MIN), p(DEADLINE_MS, true));
  assertEquals(at(DEADLINE_MS + 86_400_000), p(DEADLINE_MS, true), 'a later heal reads up to the deadline, never past it');
});

Deno.test('edgeSearchPlan: an end is refused before close + 20 min, then reads bars STARTING in [week open, close), newest first, last bar\'s CLOSE', () => {
  const req = endReq(['AAPL'], 0);
  const at = (nowMs: number) => edgeSearchPlan({ ...req, nowMs });
  assertEquals(at(CLOSE.getTime() + 20 * MIN - 1), { readable: false, readableAtMs: CLOSE.getTime() + 20 * MIN });
  assertEquals(at(CLOSE.getTime() + 20 * MIN), { readable: true, fromMs: OPEN.getTime(), toMs: CLOSE_MINUS_1, order: 'desc', field: 'c', complete: true });
});

Deno.test('weekStartEdgeRequest: no calendar row for the open session gives no deadline (the stock waits, never an early old close)', () => {
  const req = weekStartEdgeRequest({ symbols: ['IX'], window: WINDOW, sessions: [], now: new Date(DEADLINE_MS + 86_400_000) });
  assertEquals(req.boundMs, Number.POSITIVE_INFINITY);
  const plan = edgeSearchPlan(req);
  assert(plan.readable && !plan.complete);
});

// ── week start: the first minute bar's open ─────────────────────────────────

Deno.test('week start: the OPEN of the first 1Min bar at or after the open (never the minute before it, never that bar\'s close), sip history, one bar per request', async () => {
  const now = OPEN.getTime() + 65 * MIN; // the EDT-style +65 min firing
  const { fetchFn, calls } = fakeAlpaca({ nowMs: now });
  const p = await fetchWeekEdgePrices(startReq(['aapl'], now), 'k', 's', fetchFn);
  assertEquals(p.prices.get('AAPL'), 250.1, 'the 21:00 ET bar opens at 250.10 (its close is 250.60; the 20:59 bar is 249)');
  assertEquals(p.sources.get('AAPL'), 'edge_open_bar');
  assertEquals(calls.length, 1);
  const u = new URL(calls[0]);
  assertEquals(u.pathname, '/v2/stocks/AAPL/bars');
  assertEquals(u.searchParams.get('timeframe'), '1Min');
  assertEquals(u.searchParams.get('start'), OPEN.toISOString());
  assertEquals(u.searchParams.get('end'), iso(now - 20 * MIN), 'never newer than now - 20 min');
  assertEquals(u.searchParams.get('sort'), 'asc');
  assertEquals(u.searchParams.get('limit'), '1');
  assertEquals(u.searchParams.get('feed'), 'sip');
  assertEquals(p.errors, []);
});

Deno.test('the added hours count: a stock whose every edge print is condition "T" is priced at both edges from the bars those prints make', async () => {
  for (const c of TAPE.SUN) assert(c.c.includes('T'), 'the fixture: every SUN print is form T');
  const s = await fetchWeekEdgePrices(startReq(['SUN'], OPEN.getTime() + 65 * MIN), 'k', 's', fakeAlpaca({ nowMs: OPEN.getTime() + 65 * MIN }).fetchFn);
  assertEquals(s.prices.get('SUN'), 15.2);
  assertEquals(s.sources.get('SUN'), 'edge_open_bar');
  const now = CLOSE.getTime() + 25 * MIN;
  const e = await fetchWeekEdgePrices(endReq(['SUN', 'AAPL'], now), 'k', 's', fakeAlpaca({ nowMs: now }).fetchFn);
  assertEquals(e.prices.get('SUN'), 15.9);
  assertEquals(e.prices.get('AAPL'), 251.5, 'the 19:59 ET minute, all form-T prints, is the week\'s close');
  // Nothing in a bar's reply about trade conditions is read: extra fields never refuse a bar.
  assertEquals(
    parseEdgeBarReply({ bars: [{ t: OPEN.toISOString(), o: 15.2, h: 15.4, l: 15.2, c: 15.4, v: 200, n: 2, vw: 15.3, x: { c: ['T'] } }] }, { fromMs: OPEN.getTime(), toMs: CLOSE_MINUS_1 }, 'asc', 'o'),
    { kind: 'bar', price: 15.2, tMs: OPEN.getTime() },
  );
});

Deno.test('week start: a thin stock with no trade yet waits (no_trade_yet) and gets NO previous close before the deadline is read', async () => {
  for (const now of [OPEN.getTime() + 65 * MIN, Date.parse('2026-12-14T14:35:00Z'), DEADLINE_MS + 20 * MIN - 1]) {
    const { fetchFn, calls } = fakeAlpaca({ nowMs: now, tape: { ...TAPE, IX: [] } });
    const p = await fetchWeekEdgePrices(startReq(['IX', 'DEAD'], now), 'k', 's', fetchFn);
    assertEquals(p.prices.size, 0, iso(now));
    assertEquals(p.unpriced.get('IX'), 'no_trade_yet');
    assertEquals(p.unpriced.get('DEAD'), 'no_trade_yet');
    assert(!calls.some((c) => c.includes('/stocks/bars?symbols')), 'no previous-close request before the deadline');
  }
});

Deno.test('week start: the thin stock takes its first trade when it comes (the 9:30 ET bar), on the next run that can read it', async () => {
  const sunday = OPEN.getTime() + 65 * MIN;
  const a = await fetchWeekEdgePrices(startReq(['IX'], sunday), 'k', 's', fakeAlpaca({ nowMs: sunday }).fetchFn);
  assertEquals(a.unpriced.get('IX'), 'no_trade_yet');
  const monday = Date.parse('2026-12-14T14:51:00Z'); // reads up to 14:31Z: the 9:30 bar is in, the deadline not yet
  const b = await fetchWeekEdgePrices(startReq(['IX'], monday), 'k', 's', fakeAlpaca({ nowMs: monday }).fetchFn);
  assertEquals(b.prices.get('IX'), 32.55, 'the 9:30 bar\'s open (its close is 32.60)');
  assertEquals(b.sources.get('IX'), 'edge_open_bar');
});

Deno.test('week start: no trade at all by the deadline falls to the EXISTING previous-close step (the daily close before the open session)', async () => {
  const now = DEADLINE_MS + 20 * MIN;
  const { fetchFn, calls } = fakeAlpaca({ nowMs: now });
  const p = await fetchWeekEdgePrices(startReq(['DEAD', 'IX'], now), 'k', 's', fetchFn);
  assertEquals(p.prices.get('DEAD'), 10.5);
  assertEquals(p.sources.get('DEAD'), 'prev_close');
  assertEquals(p.closeDates.get('DEAD'), '2026-12-11');
  assertEquals(p.prices.get('IX'), 32.55, 'a stock that printed by the deadline is never given an old close');
  const bars = calls.filter((c) => c.includes('/stocks/bars?symbols'));
  assertEquals(bars.length, 1);
  assertEquals(new URL(bars[0]).searchParams.get('symbols'), 'DEAD', 'step 5 is asked only about the stock with no trade');
  assertEquals(new URL(bars[0]).searchParams.get('end'), '2026-12-11', 'never a close from the open session or later');
  assert(describeWeekEdgePrices(p).includes('DEAD=prev_close@10.5(2026-12-11)'));
});

// ── week end: the last minute bar's close ───────────────────────────────────

Deno.test('week end: the CLOSE of the last 1Min bar starting before the close (never the bar at or after it, never that bar\'s open), over the whole week', async () => {
  const now = CLOSE.getTime() + 25 * MIN;
  const { fetchFn, calls } = fakeAlpaca({ nowMs: now });
  const p = await fetchWeekEdgePrices(endReq(['AAPL', 'IX'], now), 'k', 's', fetchFn);
  assertEquals(p.prices.get('AAPL'), 251.5, 'the 19:59 ET bar closes at 251.50 (opens at 251.30; the 20:00 bar is 252)');
  assertEquals(p.sources.get('AAPL'), 'edge_close_bar');
  assertEquals(p.prices.get('IX'), 33.1, 'a thin stock\'s last bar of the week, hours before the close, is its close');
  const u = new URL(calls[0]);
  assertEquals(u.searchParams.get('end'), iso(CLOSE_MINUS_1), 'a bar stamped AT the close starts after it');
  assertEquals(u.searchParams.get('start'), OPEN.toISOString(), 'never a bar from before the week');
  assertEquals(u.searchParams.get('sort'), 'desc');
  assertEquals(u.searchParams.get('timeframe'), '1Min');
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

Deno.test('week end: no bar all week is no price (no_trade_in_week), never a close from before the week', async () => {
  const now = CLOSE.getTime() + 25 * MIN;
  const { fetchFn, calls } = fakeAlpaca({ nowMs: now });
  const p = await fetchWeekEdgePrices(endReq(['DEAD'], now), 'k', 's', fetchFn);
  assertEquals(p.unpriced.get('DEAD'), 'no_trade_in_week');
  assert(!calls.some((c) => c.includes('/stocks/bars?symbols')));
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
    assert(!calls.some((c) => c.includes('/stocks/bars?symbols')));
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
    raw: { SUN: { bars: { SUN: [] } } },
  });
  const p = await fetchWeekEdgePrices(startReq(['DEAD', 'IX', 'AAPL', 'SUN'], now), 'k', 's', fetchFn);
  assertEquals([...p.unpriced.values()], ['edge_fetch_failed', 'edge_fetch_failed', 'edge_fetch_failed', 'edge_fetch_failed']);
  assertEquals(p.errors.length, 4);
  assert(!calls.some((c) => c.includes('/stocks/bars?symbols')), 'a failed read never reaches the previous close');
  const thrown = await fetchWeekEdgePrices(startReq(['AAPL'], now), 'k', 's', () => Promise.reject(new Error('net')));
  assertEquals(thrown.unpriced.get('AAPL'), 'edge_fetch_failed');
});

Deno.test('parseEdgeBarReply: a bar outside the asked range (at/after the close, before the open) is a failed read, never a price', () => {
  const seg = { fromMs: OPEN.getTime(), toMs: CLOSE_MINUS_1 };
  const bar = (t: string, o: number, c: number) => ({ t, o, h: Math.max(o, c), l: Math.min(o, c), c, v: 100, n: 1, vw: o });
  assertEquals(parseEdgeBarReply({ bars: [bar(CLOSE.toISOString(), 252, 252.1)] }, seg, 'desc', 'c').kind, 'failed', 'the bar stamped AT the close');
  assertEquals(parseEdgeBarReply({ bars: [bar('2026-12-14T01:59:00Z', 249, 249)] }, seg, 'asc', 'o').kind, 'failed');
  assertEquals(parseEdgeBarReply({ bars: [bar('2026-12-19T00:59:00Z', 251.3, 251.5)] }, seg, 'desc', 'c'), { kind: 'bar', price: 251.5, tMs: Date.parse('2026-12-19T00:59:00Z') });
  assertEquals(parseEdgeBarReply({ bars: [bar(OPEN.toISOString(), 250.1, 250.6)] }, seg, 'asc', 'o'), { kind: 'bar', price: 250.1, tMs: OPEN.getTime() }, 'AT the open counts');
  assertEquals(parseEdgeBarReply({ bars: null, symbol: 'X' }, seg, 'asc', 'o'), { kind: 'none' });
  assertEquals(parseEdgeBarReply({ symbol: 'X' }, seg, 'asc', 'o'), { kind: 'none' });
  assertEquals(parseEdgeBarReply({ bars: [] }, seg, 'asc', 'o'), { kind: 'none' });
  for (const bad of [[], 'x', { bars: {} }, { bars: [{ t: OPEN.toISOString(), o: '1', c: 1 }] }, { bars: [{ t: OPEN.toISOString(), o: 1, c: 0 }] }, { bars: [{ t: 'x', o: 1, c: 1 }] }, { bars: [null] }]) {
    assertEquals(parseEdgeBarReply(bad, seg, 'asc', 'o').kind, 'failed', JSON.stringify(bad));
  }
});

Deno.test('the edge path never calls a latest endpoint, never delayed_sip, and reads 1Min bars only from the stretch feed', async () => {
  const urls: string[] = [];
  for (const req of [startReq(['AAPL', 'IX', 'DEAD'], DEADLINE_MS + 20 * MIN), endReq(['AAPL', 'IX', 'DEAD'], CLOSE.getTime() + 20 * MIN)]) {
    const { fetchFn, calls } = fakeAlpaca({ nowMs: req.nowMs });
    await fetchWeekEdgePrices(req, 'k', 's', fetchFn);
    urls.push(...calls);
  }
  assert(urls.length > 0);
  assert(!urls.some((u) => u.includes('/latest')), urls.join('\n'));
  assert(!urls.some((u) => u.includes('delayed_sip')));
  assert(!urls.some((u) => /\/trades\?/.test(u)), 'no raw trades: the bar applies the supplier\'s rule');
  for (const u of historyCalls(urls)) assertEquals([new URL(u).searchParams.get('feed'), new URL(u).searchParams.get('timeframe')], ['sip', '1Min']);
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

Deno.test('week start, partial set: only the participant with no row is written, at the edge; a thin holding makes the league wait, then heal', async () => {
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
  // ...and the next run that can read the 9:30 bar writes U3 at its open.
  const mon = Date.parse('2026-12-14T14:51:00Z');
  const later = await fetchWeekEdgePrices(startReq(['IX'], mon), 'k', 's', fakeAlpaca({ nowMs: mon }).fetchFn);
  const healed = buildPricedRows('L', 1, missing, later.prices);
  assertEquals(healed.missingSymbols, []);
  assertEquals(healed.rows.map((r) => [r.user_id, r.symbol, r.week_start_price]), [[U3, 'IX', 32.55]]);
});

Deno.test('week end, partial set: the already-closed row is left alone, the open one and the mid-week buy close at the last bar', async () => {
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

Deno.test('reprice: edgeOpensOnly keeps edge bar opens only (never a previous close) and labels the repair edge_open_bar', () => {
  const p: WeekEdgePrices = {
    prices: new Map([['AAPL', 250.1], ['DEAD', 10.5]]),
    sources: new Map([['AAPL', 'edge_open_bar'], ['DEAD', 'prev_close']]),
    unpriced: new Map(), closeDates: new Map([['DEAD', '2026-12-11']]), readableAtMs: null, errors: [],
  };
  const opens = edgeOpensOnly(p);
  assertEquals([...opens], [['AAPL', 250.1]]);
  const row = (symbol: string) => ({
    id: symbol, league_id: 'L', user_id: U1, symbol, week_number: 1, week_start_price: '249.0000', entered_mid_week: false, week_end_price: null,
  });
  const items = planRepriceRows([row('AAPL'), row('DEAD')], opens, 'edge_open_bar');
  assertEquals(items.map((i) => [i.symbol, i.action, i.new_price, i.source]), [['AAPL', 'reprice', 250.1, 'edge_open_bar'], ['DEAD', 'no_bar', null, null]]);
});

// ── one clock per run (Copilot, #760) ───────────────────────────────────────

Deno.test('week start before the deadline: leagues read on ONE clock share the read; a clock per league reads the symbol again', async () => {
  const now = OPEN.getTime() + 25 * MIN; // the search ends at now - 20 min, well before the 14:40Z deadline
  const shared = fakeAlpaca({ nowMs: now });
  const cache: EdgeReadCache = new Map();
  await fetchWeekEdgePrices(startReq(['AAPL'], now), 'k', 's', shared.fetchFn, cache);
  await fetchWeekEdgePrices(startReq(['AAPL'], now), 'k', 's', shared.fetchFn, cache);
  assertEquals(historyCalls(shared.calls).length, 1, 'one run clock: one read for both leagues');
  const drifting = fakeAlpaca({ nowMs: now + 5 });
  const c2: EdgeReadCache = new Map();
  await fetchWeekEdgePrices(startReq(['AAPL'], now), 'k', 's', drifting.fetchFn, c2);
  await fetchWeekEdgePrices(startReq(['AAPL'], now + 5), 'k', 's', drifting.fetchFn, c2);
  assertEquals(historyCalls(drifting.calls).length, 2, 'why the handlers must not take new Date() per league');
});

Deno.test('the handlers give every edge read the run\'s one clock, never a per-league new Date()', async () => {
  for (const [fn, n] of [['snapshot-week-start', 2], ['snapshot-week-end', 1]] as const) {
    const src = await Deno.readTextFile(new URL(`../${fn}/index.ts`, import.meta.url));
    const calls = [...src.matchAll(/week(?:Start|End)EdgeRequest\(\{[\s\S]*?\}\)/g)].map((m) => m[0]);
    assertEquals(calls.length, n, `${fn}: edge request call sites`);
    for (const c of calls) {
      assert(/now: edgeNow\b/.test(c), `${fn}: an edge request takes the run clock: ${c.slice(0, 80)}`);
      assert(!c.includes('new Date()'), `${fn}: no per-league clock in an edge request`);
    }
  }
});

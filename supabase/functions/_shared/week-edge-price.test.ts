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
  EDGE_RUN_READ_BY_MS,
  EDGE_RUN_START_BY_MS,
  EDGE_BATCH_PAGE_LIMIT,
  EDGE_BATCH_WINDOW_MS,
  EDGE_READ_BUDGET,
  EDGE_READ_DELAY_MS,
  HISTORY_BAR_FEED_BY_STRETCH,
  OPENING_PRINT_GRACE_MS,
  describeEdgeBudget,
  describeWeekEdgePrices,
  edgeBatchWindow,
  edgeBudgetBound,
  edgeBudgetNote,
  edgeDistrustNote,
  edgeRunMayStartLeague,
  edgeSearchPlan,
  firingOffset,
  firingRotation,
  feedSegments,
  fetchWeekEdgePrices,
  isRecentDataRefusal,
  newEdgeReadBudget,
  parseEdgeBarReply,
  parseEdgeBatchPage,
  searchEdgeBar,
  usesDailyBar,
  weekEndEdgeRequest,
  weekStartEdgeDeadlineMs,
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
/** `bar: false`: a print the supplier's bar rule does NOT let set a minute bar (an odd lot, say). It never moves a bar. */
type Trade = { t: string; p: number; s: number; x: string; c: string[]; bar?: false };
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

/**
 * The tape as 1-minute bars, by the supplier's rule: each minute's first and last BAR-SETTING print
 * are its open and close; a print with `bar: false` sets nothing, and a minute with only such prints
 * has no bar. Both edge paths (the batch and the single read) read these bars, never raw trades.
 */
function minuteBars(trades: Trade[]): Array<{ t: string; o: number; h: number; l: number; c: number; v: number; n: number; vw: number }> {
  const by = new Map<number, Trade[]>();
  for (const x of trades) {
    if (x.bar === false) continue;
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
  /** The multi-symbol 1Min read: bars per page at most this (the supplier "may return less"). */
  pageSize?: number;
  /** The multi-symbol 1Min read: page N (0-based) answers this status and body. */
  batchFail?: { page: number; status: number; body: string };
  /** The multi-symbol 1Min read: replace page N's body. */
  batchRaw?: { page: number; body: unknown };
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
    if (u.pathname === '/v2/stocks/bars' && u.searchParams.get('timeframe') === '1Min') {
      // The multi-symbol history read, as documented: the limit counts bars across symbols,
      // "sorted by symbol first, then by bar timestamp", next_page_token until the end.
      const feed = u.searchParams.get('feed');
      if (feed !== 'sip' && feed !== 'boats') return json({ message: `invalid feed: ${feed}` }, 400);
      const page = Number(u.searchParams.get('page_token') ?? '0');
      if (o.batchFail && o.batchFail.page === page) return Promise.resolve(new Response(o.batchFail.body, { status: o.batchFail.status }));
      const start = Date.parse(u.searchParams.get('start')!);
      const end = Date.parse(u.searchParams.get('end')!);
      if (!(end <= o.nowMs - 15 * MIN)) return json({ message: 'subscription does not permit querying recent SIP data' }, 403);
      if (u.searchParams.get('sort') !== 'asc') return json({ message: 'the fake serves the documented asc order only' }, 422);
      if (o.batchRaw && o.batchRaw.page === page) return json(o.batchRaw.body);
      const syms = [...new Set((u.searchParams.get('symbols') ?? '').split(',').filter(Boolean))].sort();
      const flat = syms.flatMap((sym) =>
        minuteBars(tape[sym] ?? []).filter((b) => Date.parse(b.t) >= start && Date.parse(b.t) <= end).map((b) => [sym, b] as const));
      const size = Math.min(Number(u.searchParams.get('limit') ?? '1000'), o.pageSize ?? Infinity);
      const offset = page * size;
      const slice = flat.slice(offset, offset + size);
      // Pages come in symbol order; the keys INSIDE one page come in no promised order (seen live 2026-12-28:
      // AMZN after SPY in a one-page reply). Served backwards here, so nothing can lean on it.
      const bars: Record<string, unknown[]> = {};
      for (const sym of [...new Set(slice.map(([sym]) => sym))].reverse()) bars[sym] = slice.filter(([k]) => k === sym).map(([, b]) => b);
      return json({ bars, next_page_token: offset + size < flat.length ? String(page + 1) : null });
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
/** The single read only (as before the batch read existed): the rules of the fallback reader itself. */
const SINGLE = { batch: false } as const;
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
  const p = await fetchWeekEdgePrices(startReq(['aapl'], now), 'k', 's', fetchFn, undefined, SINGLE);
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
    const p = await fetchWeekEdgePrices(startReq(['IX', 'DEAD'], now), 'k', 's', fetchFn, undefined, SINGLE);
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

Deno.test('the last Monday firing (snapshot-week-start-1505z, as scheduled in the migration) always reads the week start whole, winter and summer', async () => {
  // A stock is `no_trade_yet` until the deadline has been READ (deadline + EDGE_READ_DELAY_MS). The 15:05Z
  // firing is the last on Monday (and on Tuesday after a Monday holiday), so it must never be able to wait.
  const sql = await Deno.readTextFile(new URL('../../migrations/20261231000000_price_cron_window_timing.sql', import.meta.url));
  const m = /'snapshot-week-start-1505z',\s*'(\d+) (\d+) \* \* ([\d,]+)'/.exec(sql);
  assert(m, 'the 1505z job and its schedule are in the migration');
  const [minute, hour] = [Number(m[1]), Number(m[2])];
  assertEquals(m[3], '1,2');
  const sessions = weekdays('2026-01-01', '2028-12-31');
  let checked = 0;
  for (const s of sessions) {
    const day = new Date(`${s.sessionDate}T00:00:00Z`).getUTCDay();
    if (day !== 1 && day !== 2) continue;
    const firing = Date.parse(`${s.sessionDate}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00Z`);
    const deadline = weekStartEdgeDeadlineMs({ open: new Date(firing - 18 * 3_600_000), openSessionDate: s.sessionDate }, sessions);
    assert(firing >= deadline + EDGE_READ_DELAY_MS, `${s.sessionDate}: the ${m[2]}:${m[1].padStart(2, "0")}Z firing is before ${iso(deadline + EDGE_READ_DELAY_MS)}`);
    checked++;
  }
  assert(checked > 300, 'two years of Mondays and Tuesdays, both sides of every clock change');
  // And through the read itself, in winter (the tighter season: the regular open is 14:30Z, not 13:30Z).
  const now = Date.parse('2026-12-14T15:05:00Z');
  const p = await fetchWeekEdgePrices(startReq(['DEAD', 'IX'], now), 'k', 's', fakeAlpaca({ nowMs: now }).fetchFn, undefined, SINGLE);
  assertEquals([...p.unpriced.values()].filter((r) => r === 'no_trade_yet'), [], 'nothing can be waiting at 15:05Z');
  assertEquals(p.sources.get('DEAD'), 'prev_close');
});

Deno.test('week start: no trade at all by the deadline falls to the EXISTING previous-close step (the daily close before the open session)', async () => {
  const now = DEADLINE_MS + 20 * MIN;
  const { fetchFn, calls } = fakeAlpaca({ nowMs: now });
  const p = await fetchWeekEdgePrices(startReq(['DEAD', 'IX'], now), 'k', 's', fetchFn, undefined, SINGLE);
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
  const p = await fetchWeekEdgePrices(endReq(['AAPL', 'IX'], now), 'k', 's', fetchFn, undefined, SINGLE);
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
  const p = await fetchWeekEdgePrices(endReq(['DEAD'], now), 'k', 's', fetchFn, undefined, SINGLE);
  assertEquals(p.unpriced.get('DEAD'), 'no_trade_in_week');
  assert(!calls.some((c) => c.includes('/stocks/bars?symbols')));
});

// ── the recent-SIP 403 and failures ─────────────────────────────────────────

Deno.test('the recent-SIP 403 reads as NOT YET: never a price, never a failure, never a later step', async () => {
  const body = JSON.stringify({ message: 'subscription does not permit querying recent SIP data' });
  assertEquals(isRecentDataRefusal(403, body), true);
  for (const req of [startReq(['AAPL', 'DEAD'], DEADLINE_MS + 30 * MIN), endReq(['AAPL', 'DEAD'], CLOSE.getTime() + 30 * MIN)]) {
    const { fetchFn, calls } = fakeAlpaca({ nowMs: req.nowMs, fail: { AAPL: { status: 403, body }, DEAD: { status: 403, body } } });
    const p = await fetchWeekEdgePrices(req, 'k', 's', fetchFn, undefined, SINGLE);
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
  const p = await fetchWeekEdgePrices(startReq(['DEAD', 'IX', 'AAPL', 'SUN'], now), 'k', 's', fetchFn, undefined, SINGLE);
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
  await fetchWeekEdgePrices(endReq(['AAPL', 'IX'], now), 'k', 's', fetchFn, cache, SINGLE);
  const second = await fetchWeekEdgePrices(endReq(['IX', 'AAPL'], now), 'k', 's', fetchFn, cache, SINGLE);
  assertEquals(historyCalls(calls).length, 2);
  assertEquals(second.prices.get('AAPL'), 251.5);
  const failing = fakeAlpaca({ nowMs: now, fail: { AAPL: { status: 500, body: 'x' } } });
  const c2: EdgeReadCache = new Map();
  await fetchWeekEdgePrices(endReq(['AAPL'], now), 'k', 's', failing.fetchFn, c2, SINGLE);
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
    unpriced: new Map(), closeDates: new Map([['DEAD', '2026-12-11']]), readableAtMs: null, errors: [], requests: 0, distrustedBatches: 0,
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
  await fetchWeekEdgePrices(startReq(['AAPL'], now), 'k', 's', shared.fetchFn, cache, SINGLE);
  await fetchWeekEdgePrices(startReq(['AAPL'], now), 'k', 's', shared.fetchFn, cache, SINGLE);
  assertEquals(historyCalls(shared.calls).length, 1, 'one run clock: one read for both leagues');
  const drifting = fakeAlpaca({ nowMs: now + 5 });
  const c2: EdgeReadCache = new Map();
  await fetchWeekEdgePrices(startReq(['AAPL'], now), 'k', 's', drifting.fetchFn, c2, SINGLE);
  await fetchWeekEdgePrices(startReq(['AAPL'], now + 5), 'k', 's', drifting.fetchFn, c2, SINGLE);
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

// ── the one multi-symbol read at the edge (spec section 7: "the edge reads must fit one run") ──
//
// The tape gains stocks placed at the batch window's own edges, and a busy one that spans pages.
// EDGE59 first trades in the 60th minute after the open (inside the window), EDGE60 in the 61st
// (outside: the single read finds it). LATE60's last trade is in the minute 60 before the close
// (inside), LATE61's in the minute 61 before (outside). MANY trades every minute of the first and
// last two hours. Its opens rise from 40 and its closes fall from 60 so a wrong minute shows.
const plus = (ms: number, min: number, sec = 5) => iso(ms + min * MIN + sec * 1000);
const BUSY: Trade[] = [];
for (let m = 0; m < 120; m++) {
  BUSY.push(tr(plus(OPEN.getTime(), m, 1), 40 + m), tr(plus(OPEN.getTime(), m, 50), 60 - m / 10));
  BUSY.push(tr(plus(CLOSE.getTime(), -120 + m, 1), 40 + m), tr(plus(CLOSE.getTime(), -120 + m, 50), 60 - m / 10));
}
const WIDE: Record<string, Trade[]> = {
  ...TAPE,
  EDGE59: [tr(plus(OPEN.getTime(), 59, 30), 59.5), tr(plus(CLOSE.getTime(), -200), 59.9)],
  EDGE60: [tr(plus(OPEN.getTime(), 60, 10), 60.5), tr(plus(CLOSE.getTime(), -300), 60.9)],
  LATE60: [tr(plus(OPEN.getTime(), 5), 70.1), tr(plus(CLOSE.getTime(), -60), 70.6)],
  LATE61: [tr(plus(OPEN.getTime(), 5), 71.1), tr(plus(CLOSE.getTime(), -61), 71.6)],
  MANY: BUSY,
};
const WIDE_SYMBOLS = Object.keys(WIDE);
const BATCH = /\/v2\/stocks\/bars\?symbols=.*timeframe=1Min/;
const batchCalls = (calls: string[]) => calls.filter((c) => BATCH.test(c));
const singleSymbols = (calls: string[]) => historyCalls(calls).map((c) => decodeURIComponent(/\/stocks\/([^/]+)\/bars/.exec(c)![1]));
const outcomeOf = (p: WeekEdgePrices) => ({
  prices: Object.fromEntries([...p.prices].sort()),
  sources: Object.fromEntries([...p.sources].sort()),
  unpriced: Object.fromEntries([...p.unpriced].sort()),
  closeDates: Object.fromEntries([...p.closeDates].sort()),
  readableAtMs: p.readableAtMs,
});

Deno.test('batch window: a start reads the first 60 minutes of the oldest part, an end the last 60 minutes of the newest part, never across a feed', () => {
  assertEquals(EDGE_BATCH_WINDOW_MS, 60 * MIN);
  assertEquals(EDGE_BATCH_PAGE_LIMIT, 10_000);
  assert(100 * (EDGE_BATCH_WINDOW_MS / MIN) <= EDGE_BATCH_PAGE_LIMIT, 'a chunk of 100 stocks fits one page');
  const one = feedSegments(OPEN.getTime(), DEADLINE_MS);
  assertEquals(edgeBatchWindow(one, 'asc'), { fromMs: OPEN.getTime(), toMs: OPEN.getTime() + 60 * MIN - 1, feed: 'sip' });
  const end = feedSegments(OPEN.getTime(), CLOSE_MINUS_1);
  assertEquals(edgeBatchWindow(end, 'desc'), { fromMs: CLOSE.getTime() - 60 * MIN, toMs: CLOSE_MINUS_1, feed: 'sip' });
  const short = feedSegments(OPEN.getTime(), OPEN.getTime() + 5 * MIN);
  assertEquals(edgeBatchWindow(short, 'asc'), short[0], 'a search shorter than the window is read whole');
  const alt = feedSegments(Date.parse('2026-12-14T08:30:00Z'), DEADLINE_MS, { overnight: 'boats', day: 'sip' });
  assertEquals(edgeBatchWindow(alt, 'asc'), { fromMs: alt[0].fromMs, toMs: alt[0].toMs, feed: 'boats' }, 'cut at the 4:00 ET boundary');
  assertEquals(edgeBatchWindow(alt, 'desc')!.feed, 'sip');
  assertEquals(edgeBatchWindow([], 'asc'), null);
});

Deno.test('batch vs single on ONE tape: every stock gets the same bar, price, source and reason, at every firing, every page size', async () => {
  const starts = [OPEN.getTime() + 20 * MIN, OPEN.getTime() + 25 * MIN, OPEN.getTime() + 65 * MIN, OPEN.getTime() + 3 * 60 * MIN,
    Date.parse('2026-12-14T14:51:00Z'), DEADLINE_MS + 20 * MIN, DEADLINE_MS + 86_400_000];
  const ends = [CLOSE.getTime() + 20 * MIN, CLOSE.getTime() + 25 * MIN, CLOSE.getTime() + 86_400_000];
  const reqs = [...starts.map((n) => startReq(WIDE_SYMBOLS, n)), ...ends.map((n) => endReq(WIDE_SYMBOLS, n))];
  let priced = 0;
  for (const req of reqs) {
    const single = fakeAlpaca({ nowMs: req.nowMs, tape: WIDE });
    const want = outcomeOf(await fetchWeekEdgePrices(req, 'k', 's', single.fetchFn, undefined, SINGLE));
    priced += Object.keys(want.prices).length;
    for (const pageSize of [undefined, 1, 2, 7, 61]) {
      const batched = fakeAlpaca({ nowMs: req.nowMs, tape: WIDE, pageSize });
      const got = await fetchWeekEdgePrices(req, 'k', 's', batched.fetchFn);
      assertEquals(outcomeOf(got), want, `${req.edge} now=${iso(req.nowMs)} pageSize=${pageSize}`);
      assertEquals(got.errors, []);
      assert(batched.calls.length <= single.calls.length || pageSize !== undefined, `the batch never costs more at the max page: ${iso(req.nowMs)}`);
    }
  }
  assert(priced > 30, 'the tape prices most stocks at most firings (the comparison is not vacuous)');
  // The window edges themselves, at a firing where every one is readable.
  const s = await fetchWeekEdgePrices(startReq(['EDGE59', 'EDGE60', 'MANY'], OPEN.getTime() + 3 * 60 * MIN), 'k', 's',
    fakeAlpaca({ nowMs: OPEN.getTime() + 3 * 60 * MIN, tape: WIDE }).fetchFn);
  assertEquals([s.prices.get('EDGE59'), s.prices.get('EDGE60'), s.prices.get('MANY')], [59.5, 60.5, 40]);
  const e = await fetchWeekEdgePrices(endReq(['LATE60', 'LATE61', 'MANY'], CLOSE.getTime() + 25 * MIN), 'k', 's',
    fakeAlpaca({ nowMs: CLOSE.getTime() + 25 * MIN, tape: WIDE }).fetchFn);
  assertEquals([e.prices.get('LATE60'), e.prices.get('LATE61'), e.prices.get('MANY')], [70.6, 71.6, 60 - 119 / 10]);
});

Deno.test('batch: ONE request prices a 96-stock league at either edge (96 single requests before)', async () => {
  const tape: Record<string, Trade[]> = {};
  const syms = Array.from({ length: 96 }, (_, i) => `S${String(i).padStart(2, '0')}`);
  for (const [i, sym] of syms.entries()) {
    tape[sym] = [tr(plus(OPEN.getTime(), 0, 1), 10 + i), tr(plus(CLOSE.getTime(), -1, 30), 20 + i)];
  }
  for (const req of [startReq(syms, OPEN.getTime() + 65 * MIN), endReq(syms, CLOSE.getTime() + 25 * MIN)]) {
    const single = fakeAlpaca({ nowMs: req.nowMs, tape });
    const a = await fetchWeekEdgePrices(req, 'k', 's', single.fetchFn, undefined, SINGLE);
    const batched = fakeAlpaca({ nowMs: req.nowMs, tape });
    const b = await fetchWeekEdgePrices(req, 'k', 's', batched.fetchFn);
    assertEquals(single.calls.length, 96);
    assertEquals(batched.calls.length, 1);
    assertEquals(b.requests, 1);
    assertEquals(b.prices.size, 96);
    assertEquals(outcomeOf(b), outcomeOf(a));
    const u = new URL(batched.calls[0]);
    assertEquals([u.pathname, u.searchParams.get('timeframe'), u.searchParams.get('sort'), u.searchParams.get('limit'), u.searchParams.get('feed')],
      ['/v2/stocks/bars', '1Min', 'asc', '10000', 'sip']);
    assertEquals(u.searchParams.get('symbols')!.split(',').length, 96);
  }
});

Deno.test('thin stocks fall to single reads: only the stocks with no bar in the window are read one by one, under the existing rules', async () => {
  const now = OPEN.getTime() + 3 * 60 * MIN;
  const { fetchFn, calls } = fakeAlpaca({ nowMs: now, tape: WIDE });
  const p = await fetchWeekEdgePrices(startReq(['AAPL', 'IX', 'EDGE60', 'SUN', 'DEAD'], now), 'k', 's', fetchFn);
  assertEquals(batchCalls(calls).length, 1);
  assertEquals(singleSymbols(calls).sort(), ['DEAD', 'EDGE60', 'IX'], 'AAPL and SUN were priced by the batch');
  assertEquals([p.prices.get('AAPL'), p.prices.get('SUN'), p.prices.get('EDGE60')], [250.1, 15.2, 60.5]);
  assertEquals([p.unpriced.get('IX'), p.unpriced.get('DEAD')], ['no_trade_yet', 'no_trade_yet'], 'the single read\'s own answer');
  // At the deadline + 20 min, DEAD (no print at all) still reaches the previous-close step via its single read.
  const late = fakeAlpaca({ nowMs: DEADLINE_MS + 20 * MIN, tape: WIDE });
  const q = await fetchWeekEdgePrices(startReq(['AAPL', 'DEAD', 'IX'], DEADLINE_MS + 20 * MIN), 'k', 's', late.fetchFn);
  assertEquals([q.prices.get('DEAD'), q.sources.get('DEAD'), q.prices.get('IX')], [10.5, 'prev_close', 32.55]);
  // When the window IS the whole search (soon after the open), the batch's "no bar" is the answer: no single read.
  const early = fakeAlpaca({ nowMs: OPEN.getTime() + 25 * MIN, tape: WIDE });
  const r = await fetchWeekEdgePrices(startReq(['AAPL', 'IX', 'DEAD'], OPEN.getTime() + 25 * MIN), 'k', 's', early.fetchFn);
  assertEquals(early.calls.length, 1);
  assertEquals([r.prices.get('AAPL'), r.unpriced.get('IX'), r.unpriced.get('DEAD')], [250.1, 'no_trade_yet', 'no_trade_yet']);
});

Deno.test('a batch page failing mid-way prices only the stocks it fully covered; the rest fall to single reads, same result', async () => {
  const now = OPEN.getTime() + 3 * 60 * MIN;
  const syms = ['AAPL', 'EDGE59', 'MANY', 'SUN'];
  const want = outcomeOf(await fetchWeekEdgePrices(startReq(syms, now), 'k', 's', fakeAlpaca({ nowMs: now, tape: WIDE }).fetchFn, undefined, SINGLE));
  // Two bars a page: page 0 = AAPL's bar, EDGE59's bar. AAPL is complete (EDGE59 followed it);
  // EDGE59 is the last key of a page with more due, so it is NOT complete. Page 1 fails.
  for (const fail of [
    { batchFail: { page: 1, status: 500, body: 'oops' } },
    { batchFail: { page: 1, status: 429, body: 'too many requests' } },
  ]) {
    const { fetchFn, calls } = fakeAlpaca({ nowMs: now, tape: WIDE, pageSize: 2, ...fail });
    const p = await fetchWeekEdgePrices(startReq(syms, now), 'k', 's', fetchFn);
    assertEquals(batchCalls(calls).length, 2);
    assertEquals(singleSymbols(calls).sort(), ['EDGE59', 'MANY', 'SUN'], 'never AAPL: its block was complete');
    assertEquals(outcomeOf(p), want);
    assert(p.errors.some((e) => e.startsWith(`edge batch ${fail.batchFail.status}`)), p.errors.join(' | '));
  }
  // The page cap is a partial read too: the stocks past it are read singly.
  const capped = fakeAlpaca({ nowMs: now, tape: WIDE, pageSize: 1 });
  const c = await fetchWeekEdgePrices(startReq(syms, now), 'k', 's', capped.fetchFn);
  assertEquals(batchCalls(capped.calls).length, 3);
  assertEquals(singleSymbols(capped.calls).sort(), ['MANY', 'SUN'], 'AAPL and EDGE59 closed within three pages');
  assertEquals(outcomeOf(c), want);
});

Deno.test('the order of the stocks INSIDE a page means nothing: the batch is used, and the stock that may go on to the next page is the last by name', async () => {
  const now = OPEN.getTime() + 3 * 60 * MIN;
  const bar = (t: string, o: number) => ({ t, o, h: o, l: o, c: o, v: 100 });
  const at = (m: number) => iso(OPEN.getTime() + m * MIN);
  // The live reply of 2026-12-28: one page, SPY before AMZN. Every stock is priced from it, none read again.
  const one = fakeAlpaca({ nowMs: now, tape: {}, batchRaw: { page: 0, body: { bars: { SPY: [bar(at(0), 5)], AMZN: [bar(at(0), 6)], KO: [bar(at(1), 7)] }, next_page_token: null } } });
  const p = await fetchWeekEdgePrices(startReq(['SPY', 'KO', 'AMZN'], now), 'k', 's', one.fetchFn);
  assertEquals([p.prices.get('SPY'), p.prices.get('AMZN'), p.prices.get('KO')], [5, 6, 7]);
  assertEquals([singleSymbols(one.calls).length, p.distrustedBatches, p.errors.length], [0, 0, 0]);
  assertEquals(new URL(one.calls[0]).searchParams.get('symbols'), 'AMZN,KO,SPY', 'asked for by name order');
  // More to come, and the next page fails. For a week's END the last bar seen of a stock is its closing one only if no
  // later page goes on with it, and that page never came: neither is taken from here, not even AMZN, which SPY followed.
  const end = CLOSE.getTime() + 25 * MIN;
  const late = (m: number) => iso(CLOSE.getTime() - m * MIN);
  const cut = fakeAlpaca({
    nowMs: end, tape: { SPY: [tr(iso(CLOSE.getTime() - 30_000), 9)], AMZN: [tr(iso(CLOSE.getTime() - 30_000), 8)] },
    batchRaw: { page: 0, body: { bars: { SPY: [bar(late(30), 1)], AMZN: [bar(late(2), 2)] }, next_page_token: '1' } },
    batchFail: { page: 1, status: 500, body: 'oops' },
  });
  const q = await fetchWeekEdgePrices(endReq(['SPY', 'AMZN'], end), 'k', 's', cut.fetchFn);
  assertEquals(singleSymbols(cut.calls).sort(), ['AMZN', 'SPY']);
  assertEquals([q.prices.get('AMZN'), q.prices.get('SPY')], [8, 9]);
  // The next page does come, and only the third fails: it confirms AMZN (it goes on after it), and nothing more.
  const three = fakeAlpaca({ nowMs: end, tape: { SPY: [tr(iso(CLOSE.getTime() - 30_000), 9)], KO: [tr(iso(CLOSE.getTime() - 30_000), 7)] } });
  const pages = [
    { bars: { KO: [bar(late(30), 1)], AMZN: [bar(late(2), 2)] }, next_page_token: '1' },
    { bars: { SPY: [bar(late(30), 1)], KO: [bar(late(20), 1)] }, next_page_token: '2' },
  ];
  const r = await fetchWeekEdgePrices(endReq(['SPY', 'KO', 'AMZN'], end), 'k', 's', (url, init) => {
    if (!BATCH.test(url)) return three.fetchFn(url, init);
    const page = pages[Number(new URL(url).searchParams.get('page_token') ?? '0')];
    return Promise.resolve(new Response(JSON.stringify(page ?? 'oops'), { status: page ? 200 : 500 }));
  });
  assertEquals(singleSymbols(three.calls).sort(), ['KO', 'SPY']);
  assertEquals([r.prices.get('AMZN'), r.prices.get('KO'), r.prices.get('SPY')], [2, 7, 9]);
});

Deno.test('a malformed batch page, a symbol not asked for, a bar outside the window, or PAGES out of symbol order: NOTHING from the batch is used', async () => {
  const now = OPEN.getTime() + 3 * 60 * MIN;
  const syms = ['AAPL', 'EDGE59', 'MANY', 'SUN'];
  const want = outcomeOf(await fetchWeekEdgePrices(startReq(syms, now), 'k', 's', fakeAlpaca({ nowMs: now, tape: WIDE }).fetchFn, undefined, SINGLE));
  const bar = (t: string, o: number) => ({ t, o, h: o, l: o, c: o, v: 100 });
  const pages = [
    { bars: { AAPL: [bar(OPEN.toISOString(), 1)], ZZZ: [bar(OPEN.toISOString(), 2)] }, next_page_token: null },
    { bars: { AAPL: [bar('2026-12-14T01:59:00Z', 1)] }, next_page_token: null },
    { bars: { AAPL: [bar(iso(OPEN.getTime() + 60 * MIN), 1)] }, next_page_token: null },
    { bars: { AAPL: [bar(iso(OPEN.getTime() + 2 * MIN), 1), bar(OPEN.toISOString(), 2)] }, next_page_token: null },
    { bars: { AAPL: [{ t: OPEN.toISOString(), o: 1, c: '2' }] }, next_page_token: null },
    { bars: [], next_page_token: null },
    { bars: {}, next_page_token: 7 },
  ];
  for (const body of pages) {
    const { fetchFn, calls } = fakeAlpaca({ nowMs: now, tape: WIDE, batchRaw: { page: 0, body } });
    const p = await fetchWeekEdgePrices(startReq(syms, now), 'k', 's', fetchFn);
    assertEquals(singleSymbols(calls).sort(), [...syms].sort(), JSON.stringify(body));
    assertEquals(outcomeOf(p), want, JSON.stringify(body));
    assert(p.errors.some((e) => e.startsWith('edge batch')), JSON.stringify(body));
  }
  // A malformed LATER page makes the earlier pages untrusted too (unlike a failed request): AAPL,
  // complete on page 0, is read singly all the same.
  const late = fakeAlpaca({ nowMs: now, tape: WIDE, pageSize: 2, batchRaw: { page: 1, body: { bars: [], next_page_token: null } } });
  const lp = await fetchWeekEdgePrices(startReq(syms, now), 'k', 's', late.fetchFn);
  assertEquals(batchCalls(late.calls).length, 2);
  assertEquals(singleSymbols(late.calls).sort(), [...syms].sort());
  assertEquals(outcomeOf(lp), want);
  // A symbol's bars out of time order ACROSS pages (it continues on page 1 from before its page-0
  // bar) distrusts the chunk too: every stock read singly, same outcome, counted as distrusted.
  const scripted = [
    { bars: { AAPL: [bar(iso(OPEN.getTime() + 5 * MIN), 9)] }, next_page_token: '1' },
    { bars: { AAPL: [bar(OPEN.toISOString(), 1)] }, next_page_token: null },
  ];
  const base = fakeAlpaca({ nowMs: now, tape: WIDE });
  const crossCalls: string[] = [];
  const cross = await fetchWeekEdgePrices(startReq(syms, now), 'k', 's', (url, init) => {
    if (!BATCH.test(url)) return base.fetchFn(url, init);
    crossCalls.push(url);
    const body = scripted[Number(new URL(url).searchParams.get('page_token') ?? '0')];
    return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }));
  });
  assertEquals(crossCalls.length, 2);
  assertEquals(singleSymbols(base.calls).sort(), [...syms].sort());
  assertEquals(outcomeOf(cross), want);
  assertEquals(cross.distrustedBatches, 1);
  assert(cross.errors.some((e) => e.includes('out of the documented time order')));
  // A page that goes BACK to an earlier symbol breaks the order the supplier does document.
  scripted.splice(0, 2,
    { bars: { SUN: [bar(OPEN.toISOString(), 1)] }, next_page_token: '1' } as never,
    { bars: { AAPL: [bar(OPEN.toISOString(), 2)] }, next_page_token: null } as never);
  const back = await fetchWeekEdgePrices(startReq(syms, now), 'k', 's', (url, init) =>
    BATCH.test(url)
      ? Promise.resolve(new Response(JSON.stringify(scripted[Number(new URL(url).searchParams.get('page_token') ?? '0')]), { status: 200 }))
      : base.fetchFn(url, init));
  assertEquals(outcomeOf(back), want);
  assertEquals(back.distrustedBatches, 1);
  assert(back.errors.some((e) => e.includes('pages out of the documented symbol order')));
  // The documented order, read across pages: SUN on page 1 after MANY ended page 0 is fine...
  const ok = parseEdgeBatchPage({ bars: { MANY: [bar(OPEN.toISOString(), 3)] }, next_page_token: 'x' }, { fromMs: OPEN.getTime(), toMs: OPEN.getTime() + 60 * MIN - 1 }, new Set(syms));
  assert(ok.ok && ok.next === 'x' && ok.keys[0] === 'MANY');
  // ...an empty page is an empty answer, not a failure.
  const empty = parseEdgeBatchPage({ bars: null, next_page_token: null }, { fromMs: 0, toMs: 1 }, new Set(syms));
  assert(empty.ok && empty.keys.length === 0);
});

Deno.test('the recent-SIP 403 on the batch is NOT YET for every stock it did not price: no single read, no failure, no later step', async () => {
  const body = JSON.stringify({ message: 'subscription does not permit querying recent SIP data' });
  const now = DEADLINE_MS + 30 * MIN;
  const { fetchFn, calls } = fakeAlpaca({ nowMs: now, tape: WIDE, batchFail: { page: 0, status: 403, body } });
  const p = await fetchWeekEdgePrices(startReq(['AAPL', 'DEAD'], now), 'k', 's', fetchFn);
  assertEquals(calls.length, 1);
  assertEquals(outcomeOf(p).unpriced, { AAPL: 'edge_not_yet', DEAD: 'edge_not_yet' });
  assertEquals(p.errors, []);
});

// ── the per-run budget ──────────────────────────────────────────────────────

Deno.test('budget: binds BETWEEN leagues; a league that starts finishes; cached stocks are still priced; the unread are edge_budget and counted', async () => {
  assertEquals(EDGE_READ_BUDGET, 120);
  const now = OPEN.getTime() + 3 * 60 * MIN;
  const { fetchFn, calls } = fakeAlpaca({ nowMs: now, tape: WIDE });
  const cache: EdgeReadCache = new Map();
  const budget = newEdgeReadBudget({ limit: 1 });
  // League A starts under the budget (0 < 1) and finishes: 1 batch + 2 single reads, past the budget.
  const a = await fetchWeekEdgePrices(startReq(['AAPL', 'EDGE60', 'IX'], now), 'k', 's', fetchFn, cache, { budget });
  assertEquals([a.prices.get('AAPL'), a.prices.get('EDGE60'), a.unpriced.get('IX')], [250.1, 60.5, 'no_trade_yet']);
  assertEquals([a.requests, budget.spent], [3, 3]);
  assertEquals(edgeBudgetBound(budget), false, 'nothing left unread yet');
  // League B: over the budget, it starts no read. Its AAPL comes from the run's cache; the rest are unread.
  const before = calls.length;
  const b = await fetchWeekEdgePrices(startReq(['AAPL', 'SUN', 'EDGE59'], now), 'k', 's', fetchFn, cache, { budget });
  assertEquals(calls.length, before, 'no request');
  assertEquals(b.prices.get('AAPL'), 250.1);
  assertEquals([b.unpriced.get('SUN'), b.unpriced.get('EDGE59')], ['edge_budget', 'edge_budget']);
  assertEquals(edgeBudgetBound(budget), true);
  assertEquals(describeEdgeBudget(budget), { limit: 1, spent: 3, rateLimited: false, timeBound: false, unreadSymbols: 2, leaguesNotStarted: 0, distrustedBatches: 0 });
  assertEquals(edgeBudgetNote(budget), 'edge read budget bound: 2 symbol(s) left unread for the next firing (3 of 1 requests)');
  // No budget given: no limit (the re-price tool's and the tests' default).
  const free = await fetchWeekEdgePrices(startReq(['SUN'], now), 'k', 's', fetchFn);
  assertEquals(free.prices.get('SUN'), 15.2);
  assertEquals(edgeBudgetNote(newEdgeReadBudget()), null);
});

Deno.test('budget: a 429 stops every further read of the run; the stock it answered is a failed read, the rest are edge_budget', async () => {
  const now = OPEN.getTime() + 3 * 60 * MIN;
  // On the batch: nothing priced from it, no single read after it.
  const batch429 = fakeAlpaca({ nowMs: now, tape: WIDE, batchFail: { page: 0, status: 429, body: 'too many requests' } });
  const budget = newEdgeReadBudget();
  const p = await fetchWeekEdgePrices(startReq(['AAPL', 'SUN'], now), 'k', 's', batch429.fetchFn, undefined, { budget });
  assertEquals(batch429.calls.length, 1);
  assertEquals(outcomeOf(p).unpriced, { AAPL: 'edge_budget', SUN: 'edge_budget' });
  assertEquals(budget.rateLimited, true);
  const after = await fetchWeekEdgePrices(endReq(['AAPL'], CLOSE.getTime() + 25 * MIN), 'k', 's', batch429.fetchFn, undefined, { budget });
  assertEquals([batch429.calls.length, after.unpriced.get('AAPL')], [1, 'edge_budget'], 'the next league reads nothing');
  assert(edgeBudgetNote(budget)!.includes('stopped by a 429'));
  // On a single read: that stock failed (as before), the ones after it are unread.
  const single429 = fakeAlpaca({ nowMs: now, tape: WIDE, fail: { EDGE60: { status: 429, body: 'too many requests' } } });
  const b2 = newEdgeReadBudget();
  const q = await fetchWeekEdgePrices(startReq(['AAPL', 'EDGE60', 'IX'], now), 'k', 's', single429.fetchFn, undefined, { budget: b2 });
  assertEquals(outcomeOf(q).unpriced, { EDGE60: 'edge_fetch_failed', IX: 'edge_budget' });
  assertEquals(q.prices.get('AAPL'), 250.1);
  assertEquals(singleSymbols(single429.calls), ['EDGE60']);
});

Deno.test('budget: the previous-close step stops too: after a 429 or past the read deadline no later chunk is asked; those stocks are edge_budget', async () => {
  // 250 stocks with no trade by the deadline reach the previous-close step: three chunks of WEEK_PRICE_CHUNK.
  const now = DEADLINE_MS + 20 * MIN;
  const syms = Array.from({ length: 250 }, (_, i) => `Z${String(i).padStart(3, '0')}`);
  const isPrevClose = (url: string) => {
    const u = new URL(url);
    return u.pathname === '/v2/stocks/bars' && u.searchParams.get('timeframe') !== '1Min';
  };
  const chunkOf = (url: string) => new URL(url).searchParams.get('symbols')!.split(',');

  // A 429 on the first previous-close chunk: that chunk is a failed close (as before), the two after it are never asked.
  const base = fakeAlpaca({ nowMs: now, tape: WIDE });
  const fetch429: FetchFn = (url, init) =>
    isPrevClose(url) ? Promise.resolve(new Response('too many requests', { status: 429 })) : base.fetchFn(url, init);
  const budget = newEdgeReadBudget();
  const prevCalls: string[] = [];
  const p = await fetchWeekEdgePrices(startReq(syms, now), 'k', 's', (url, init) => {
    if (isPrevClose(url)) prevCalls.push(url);
    return fetch429(url, init);
  }, undefined, { budget });
  assertEquals(prevCalls.length, 1, 'no previous-close request after the 429');
  const first = new Set(chunkOf(prevCalls[0]));
  assertEquals(first.size, 100);
  for (const s of syms) assertEquals(p.unpriced.get(s), first.has(s) ? 'prev_close_fetch_failed' : 'edge_budget', s);
  assertEquals(budget.unread.size, 150);
  assert(edgeBudgetNote(budget)!.includes('stopped by a 429'));

  // Past the read deadline after the first chunk: the later chunks are never asked; the first keeps its answer.
  let t = 0;
  const timed = newEdgeReadBudget({ clock: () => t });
  const base2 = fakeAlpaca({ nowMs: now, tape: WIDE });
  const prevCalls2: string[] = [];
  const q = await fetchWeekEdgePrices(startReq(syms, now), 'k', 's', (url, init) => {
    if (isPrevClose(url)) {
      prevCalls2.push(url);
      t = EDGE_RUN_READ_BY_MS; // the run's read deadline passes while this chunk is answered
    }
    return base2.fetchFn(url, init);
  }, undefined, { budget: timed });
  assertEquals(prevCalls2.length, 1, 'no previous-close request past the read deadline');
  const firstQ = new Set(chunkOf(prevCalls2[0]));
  for (const s of syms) assertEquals(q.unpriced.get(s), firstQ.has(s) ? 'no_recent_close' : 'edge_budget', s);
  assertEquals(timed.timeBound, true);

  // Past the read deadline BETWEEN the pages of one chunk: the next page is never asked, and the
  // chunk's partial pages price nothing; its stocks are edge_budget, not a failed close.
  let t3 = 0;
  const paged = newEdgeReadBudget({ clock: () => t3 });
  const base3 = fakeAlpaca({ nowMs: now, tape: WIDE });
  const prevCalls3: string[] = [];
  const few = syms.slice(0, 3);
  const r = await fetchWeekEdgePrices(startReq(few, now), 'k', 's', (url, init) => {
    if (!isPrevClose(url)) return base3.fetchFn(url, init);
    prevCalls3.push(url);
    t3 = EDGE_RUN_READ_BY_MS;
    return Promise.resolve(new Response(JSON.stringify({ bars: {}, next_page_token: 'p2' }), { status: 200, headers: { 'content-type': 'application/json' } }));
  }, undefined, { budget: paged });
  assertEquals(prevCalls3.length, 1, 'the second page is never asked past the deadline');
  for (const s of few) assertEquals(r.unpriced.get(s), 'edge_budget', s);
});

// ── one price both ways (Planner, 2026-12-21) ───────────────────────────────
//
// BOTH paths read the supplier's 1-MINUTE BARS (the single read: /v2/stocks/{symbol}/bars, limit 1;
// the batch: /v2/stocks/bars?symbols=...), never raw trades. So which prints count is the supplier's
// own bar rule on both, and a print that does not set a bar moves neither path. ODD's first print
// of the opening minute (98.00) does not set a bar, so that minute opens at its first bar-setting
// print (100.00). ODDMIN's only print in the opening minute does not set a bar, so its first bar is
// two minutes later (101.00). At the end, ODD's last print before the close (105.00) does not set
// a bar, so its last bar closes at the print before it (104.00).
const ODD_TAPE: Record<string, Trade[]> = {
  ...TAPE,
  ODD: [
    { ...tr(plus(OPEN.getTime(), 0, 1), 98.0, ['@', 'I']), bar: false },
    tr(plus(OPEN.getTime(), 0, 20), 100.0),
    tr(plus(OPEN.getTime(), 0, 40), 100.5),
    tr(plus(CLOSE.getTime(), -1, 10), 104.0),
    { ...tr(plus(CLOSE.getTime(), -1, 50), 105.0, ['@', 'I']), bar: false },
  ],
  ODDMIN: [
    { ...tr(plus(OPEN.getTime(), 0, 3), 99.0, ['@', 'I']), bar: false },
    tr(plus(OPEN.getTime(), 2, 3), 101.0),
    tr(plus(CLOSE.getTime(), -30), 102.0),
  ],
};

Deno.test('one price both ways: the batch and the single read give each stock the SAME number, a print that sets no bar included (both read bars, never trades)', async () => {
  const cases: Array<[ReturnType<typeof startReq>, Record<string, number>]> = [
    [startReq(['ODD', 'ODDMIN', 'AAPL'], OPEN.getTime() + 65 * MIN), { ODD: 100.0, ODDMIN: 101.0, AAPL: 250.1 }],
    [endReq(['ODD', 'ODDMIN', 'AAPL'], CLOSE.getTime() + 25 * MIN), { ODD: 104.0, ODDMIN: 102.0, AAPL: 251.5 }],
  ];
  for (const [req, want] of cases) {
    const single = fakeAlpaca({ nowMs: req.nowMs, tape: ODD_TAPE });
    const a = await fetchWeekEdgePrices(req, 'k', 's', single.fetchFn, undefined, SINGLE);
    const batched = fakeAlpaca({ nowMs: req.nowMs, tape: ODD_TAPE });
    const b = await fetchWeekEdgePrices(req, 'k', 's', batched.fetchFn);
    assertEquals(Object.fromEntries([...a.prices].sort()), want, `${req.edge}: the single read`);
    assertEquals(Object.fromEntries([...b.prices].sort()), want, `${req.edge}: the batch`);
    assertEquals(outcomeOf(b), outcomeOf(a));
    assertEquals(batchCalls(batched.calls).length, 1);
    assertEquals(singleSymbols(batched.calls), [], `${req.edge}: every stock priced by the batch itself`);
    for (const u of [...single.calls, ...batched.calls]) {
      assert(!/\/trades/.test(u), `never raw trades: ${u}`);
      assertEquals(new URL(u).searchParams.get('timeframe'), '1Min');
    }
  }
});

// ── the firing's league order (Planner, 2026-12-21) ─────────────────────────

Deno.test('firingRotation: stateless, keeps the cyclic order, and every league gets to go first at the cron\'s and the retries\' cadences', () => {
  assertEquals(firingRotation(['a', 'b', 'c'], 0).length, 3);
  for (const n of [1, 2, 3, 4, 5, 7, 8, 12]) {
    const items = Array.from({ length: n }, (_, i) => i);
    for (const step of [1, 5, 60, 24 * 60, 7 * 24 * 60]) { // every minute, the +5 min retries, hourly, daily, weekly firings
      const seen = new Set<number>();
      for (let k = 0; k < 40 * n; k++) {
        const now = Date.parse('2026-12-14T01:05:00Z') + k * step * MIN;
        const r = firingRotation(items, now);
        assertEquals(r, [...items.slice(r[0]), ...items.slice(0, r[0])], 'a rotation, never a reshuffle');
        assertEquals(firingOffset(now, n), r[0]);
        assertEquals(firingOffset(now + 59_999 - (now % MIN), n), r[0], 'one offset per minute: stateless');
        seen.add(r[0]);
      }
      assertEquals(seen.size, n, `n=${n} step=${step}min: every start reached`);
    }
  }
  assertEquals(firingRotation([], 123), []);
});

// ── the wall clock (Planner, 2026-12-21) ────────────────────────────────────

Deno.test('time budget: no league starts after 90 s, no read is made after 115 s (a league in progress stops; the rest are edge_budget)', async () => {
  assertEquals([EDGE_RUN_START_BY_MS, EDGE_RUN_READ_BY_MS], [90_000, 115_000]);
  const now = OPEN.getTime() + 3 * 60 * MIN;
  let t = 0;
  const clock = () => t;
  // A league starting at 89.999 s reads; the next one at 90 s does not.
  const b = newEdgeReadBudget({ startedMs: 0, clock });
  t = EDGE_RUN_START_BY_MS - 1;
  assertEquals(edgeRunMayStartLeague(b), true);
  const f1 = fakeAlpaca({ nowMs: now, tape: WIDE });
  const p = await fetchWeekEdgePrices(startReq(['AAPL'], now), 'k', 's', f1.fetchFn, undefined, { budget: b });
  assertEquals(p.prices.get('AAPL'), 250.1);
  t = EDGE_RUN_START_BY_MS;
  assertEquals(edgeRunMayStartLeague(b), false);
  assertEquals(b.timeBound, true);
  const before = f1.calls.length;
  const q = await fetchWeekEdgePrices(startReq(['SUN'], now), 'k', 's', f1.fetchFn, undefined, { budget: b });
  assertEquals([f1.calls.length, q.unpriced.get('SUN')], [before, 'edge_budget']);
  // A league that started in time but runs into 115 s: the reads after it are not made.
  let calls = 0;
  const c = newEdgeReadBudget({ startedMs: 0, clock: () => (calls >= 2 ? EDGE_RUN_READ_BY_MS : 1_000) });
  const f2 = fakeAlpaca({ nowMs: now, tape: WIDE });
  const counted: typeof f2.fetchFn = (u, i) => { calls++; return f2.fetchFn(u, i); };
  const r = await fetchWeekEdgePrices(startReq(['AAPL', 'EDGE60', 'IX', 'DEAD'], now), 'k', 's', counted, undefined, { budget: c });
  assertEquals(calls, 2, 'the batch, then one single read; then the clock is past 115 s');
  assertEquals(outcomeOf(r).unpriced, { DEAD: 'edge_budget', IX: 'edge_budget' });
  assertEquals(r.prices.get('EDGE60'), 60.5);
  assertEquals(c.timeBound, true);
  assert(edgeBudgetNote(c)!.includes('run time budget'), edgeBudgetNote(c)!);
  // The handler's count of league-weeks it did not start is part of the bound.
  const d = newEdgeReadBudget({ startedMs: 0, clock: () => 0 });
  d.leaguesNotStarted = 2;
  assertEquals(edgeBudgetNote(d), 'edge read budget bound: 2 league-week(s) not started for the next firing (0 of 120 requests)');
});

// ── a distrusted batch is said, not silent (Planner, 2026-12-21) ────────────

Deno.test('a batch that distrusts itself is counted and named (the run reports it even when single reads then price everything)', async () => {
  const now = OPEN.getTime() + 3 * 60 * MIN;
  const budget = newEdgeReadBudget();
  const bar = (t: string, o: number) => ({ t, o, h: o, l: o, c: o, v: 100 });
  const { fetchFn } = fakeAlpaca({ nowMs: now, tape: WIDE, batchRaw: { page: 0, body: { bars: { SUN: [bar(OPEN.toISOString(), 1)], NOTASKED: [bar(OPEN.toISOString(), 2)] }, next_page_token: null } } });
  const p = await fetchWeekEdgePrices(startReq(['AAPL', 'SUN'], now), 'k', 's', fetchFn, undefined, { budget });
  assertEquals([p.prices.get('AAPL'), p.prices.get('SUN')], [250.1, 15.2], 'priced by single reads');
  assertEquals([p.distrustedBatches, budget.distrustedBatches], [1, 1]);
  assertEquals(edgeBudgetBound(budget), false, 'not a bound: nothing was left undone');
  assertEquals(edgeDistrustNote(budget), 'edge batch read distrusted 1 time(s), read singly instead (see logs)');
  assertEquals(describeEdgeBudget(budget).distrustedBatches, 1);
  assert(describeWeekEdgePrices(p).includes('"distrustedBatches":1'));
  // A failed REQUEST is not distrust (it is an error, in the log): only a reply the batch could not believe.
  const b2 = newEdgeReadBudget();
  const failing = fakeAlpaca({ nowMs: now, tape: WIDE, batchFail: { page: 0, status: 500, body: 'x' } });
  await fetchWeekEdgePrices(startReq(['AAPL'], now), 'k', 's', failing.fetchFn, undefined, { budget: b2 });
  assertEquals([b2.distrustedBatches, edgeDistrustNote(b2)], [0, null]);
});

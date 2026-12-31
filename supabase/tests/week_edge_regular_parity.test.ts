/**
 * With `regular` in force NOTHING changes (price spec section 7): the week's first and
 * last price are still ./_shared/week-price.ts step 1, the session's daily bar, with
 * its live and previous-close steps exactly as before.
 *
 * Two halves:
 *   1. GOLDEN (recorded supplier replies). The two price requests the snapshot jobs
 *      send under `regular` (weekStartPriceRequest, weekEndPriceRequest), run over a
 *      recorded set of Alpaca replies at every attempt and run instant the crons use.
 *      Every URL requested and every price, source and reason is compared with GOLDEN,
 *      which was produced by running this same file against origin/main @ 3c2421d6
 *      (before the week-edge work). This half imports only modules main has, so it
 *      runs unchanged on main: `deno test --allow-read supabase/tests/week_edge_regular_parity.test.ts --filter golden`.
 *   2. SOURCE. The two handlers send exactly those requests when usesDailyBar(schedule)
 *      is true (`regular` and only `regular`), and the week-edge read only otherwise.
 *
 * Hermetic: no database, no network, no env.
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { fetchWeekPrices, type FetchFn, type WeekPriceRequest } from '../functions/_shared/week-price.ts';
import { WEEK_START_MAX_ATTEMPTS, weekStartPriceRequest } from '../functions/snapshot-week-start/plan.ts';
import { WEEK_END_MAX_ATTEMPTS, weekEndPriceRequest } from '../functions/snapshot-week-end/close.ts';
import type { CalendarSession } from '../functions/_shared/week-window.ts';

const ROOT = new URL('../../', import.meta.url);

// ── recorded replies: the week of Mon 2026-11-16 (EST), as Alpaca sent its shapes ──
// Monday: AAPL has its daily bar; TM only an ask (the 2026-11-16 case); KB traded since
// the open; BCH has a sane two-sided quote and a Friday trade; AVAL has nothing today
// and a close last week. Friday: AAPL and KB have the daily bar; TM traded at 15:58 ET;
// AVAL's only close this week is Wednesday's.
const MON = '2026-11-16', FRI = '2026-11-20';
const DAILY: Record<string, Record<string, unknown[]>> = {
  [MON]: { AAPL: [{ t: '2026-11-16T05:00:00Z', o: 228.1, h: 230, l: 227.5, c: 229, v: 51234, n: 800, vw: 228.9 }] },
  [FRI]: {
    AAPL: [{ t: '2026-11-20T05:00:00Z', o: 230.5, h: 233, l: 230, c: 232.25, v: 61234, n: 900, vw: 231.7 }],
    KB: [{ t: '2026-11-20T05:00:00Z', o: 105.1, h: 106, l: 104.9, c: 105.8, v: 1200, n: 40, vw: 105.5 }],
  },
};
const HISTORY: Record<string, unknown[]> = {
  AVAL: [
    { t: '2026-11-12T05:00:00Z', o: 4.61, h: 4.7, l: 4.6, c: 4.66, v: 300 },
    { t: '2026-11-13T05:00:00Z', o: 4.66, h: 4.7, l: 4.6, c: 4.68, v: 310 },
    { t: '2026-11-18T05:00:00Z', o: 4.7, h: 4.8, l: 4.7, c: 4.75, v: 200 },
  ],
  TM: [{ t: '2026-11-13T05:00:00Z', o: 211, h: 213, l: 210, c: 212.4, v: 900 }],
};
const LATEST_TRADES: Record<string, Record<string, unknown>> = {
  [MON]: {
    KB: { t: '2026-11-16T14:33:10.123456789Z', x: 'V', p: 104.2, s: 50, c: ['@', 'I'], i: 52983525029461, z: 'A' },
    BCH: { t: '2026-11-13T20:59:58Z', x: 'V', p: 38.0, s: 10, c: ['@'], i: 2, z: 'A' },
  },
  [FRI]: { TM: { t: '2026-11-20T20:58:00.5Z', x: 'V', p: 214.9, s: 5, c: ['@'], i: 3, z: 'A' } },
};
const LATEST_QUOTES: Record<string, Record<string, unknown>> = {
  [MON]: {
    TM: { t: '2026-11-16T14:34:00Z', ax: 'V', ap: 247.75, as: 1, bx: 'V', bp: 0, bs: 0, c: ['R'], z: 'A' },
    BCH: { t: '2026-11-16T14:34:30Z', ax: 'V', ap: 39.2, as: 2, bx: 'V', bp: 39.1, bs: 2, c: ['R'], z: 'A' },
  },
  [FRI]: {},
};

function recorded(day: string): { fetchFn: FetchFn; calls: string[] } {
  const calls: string[] = [];
  const pick = (u: URL, src: Record<string, unknown>) =>
    Object.fromEntries((u.searchParams.get('symbols') ?? '').split(',').filter((s) => s in src).map((s) => [s, src[s]]));
  const fetchFn: FetchFn = (url) => {
    calls.push(url);
    const u = new URL(url);
    if (u.pathname === '/v2/stocks/bars') {
      const start = u.searchParams.get('start')!, end = u.searchParams.get('end')!;
      const bars: Record<string, unknown[]> = {};
      for (const s of (u.searchParams.get('symbols') ?? '').split(',')) {
        const all = [...(DAILY[start === end ? start : ''] ?? {})[s] ?? [], ...(start === end ? [] : HISTORY[s] ?? [])];
        const inRange = all.filter((b) => {
          const d = String((b as { t: string }).t).slice(0, 10);
          return d >= start && d <= end;
        });
        if (inRange.length) bars[s] = inRange;
      }
      return Promise.resolve(Response.json({ bars, next_page_token: null }));
    }
    if (u.pathname === '/v2/stocks/trades/latest') return Promise.resolve(Response.json({ trades: pick(u, LATEST_TRADES[day]) }));
    if (u.pathname === '/v2/stocks/quotes/latest') return Promise.resolve(Response.json({ quotes: pick(u, LATEST_QUOTES[day]) }));
    return Promise.resolve(new Response('unexpected', { status: 404 }));
  };
  return { fetchFn, calls };
}

function sessions(): CalendarSession[] {
  const out: CalendarSession[] = [];
  for (let t = Date.parse('2026-11-02T00:00:00Z'); t <= Date.parse('2026-11-30T00:00:00Z'); t += 86_400_000) {
    const d = new Date(t);
    if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue;
    out.push({ sessionDate: d.toISOString().slice(0, 10), openEt: '09:30', closeEt: '16:00' });
  }
  return out;
}

const SYMBOLS = ['AAPL', 'TM', 'KB', 'BCH', 'AVAL'];
const WINDOW = {
  open: new Date('2026-11-16T14:30:00Z'), close: new Date('2026-11-20T21:00:00Z'),
  openSessionDate: MON, closeSessionDate: FRI,
};

/** Every run the crons make under `regular`: [label, day, attempt, now]. */
const RUNS: Array<[string, 'start' | 'end', number, string]> = [
  ['start Mon 14:35Z attempt 1', 'start', 1, '2026-11-16T14:35:04Z'],
  ['start Mon 14:40Z attempt 2', 'start', 2, '2026-11-16T14:40:04Z'],
  ['start Mon 14:45Z attempt 3', 'start', 3, '2026-11-16T14:45:04Z'],
  ['start Tue 14:35Z heal attempt 1', 'start', 1, '2026-11-17T14:35:04Z'],
  ['end Fri 21:05Z attempt 1', 'end', 1, '2026-11-20T21:05:04Z'],
  ['end Fri 21:15Z attempt 3', 'end', 3, '2026-11-20T21:15:04Z'],
  ['end Mon 15:30Z heal attempt 3', 'end', 3, '2026-11-23T15:30:00Z'],
];

async function outcome(edge: 'start' | 'end', attempt: number, nowIso: string) {
  const now = new Date(nowIso);
  const req: WeekPriceRequest = edge === 'start'
    ? weekStartPriceRequest({ symbols: SYMBOLS, window: WINDOW, sessions: sessions(), attempt, maxAttempts: WEEK_START_MAX_ATTEMPTS, now })
    : weekEndPriceRequest({ symbols: SYMBOLS, window: WINDOW, sessions: sessions(), attempt, maxAttempts: WEEK_END_MAX_ATTEMPTS, now });
  const { fetchFn, calls } = recorded(edge === 'start' ? MON : FRI);
  const p = await fetchWeekPrices(req, 'k', 's', fetchFn);
  return {
    calls,
    prices: Object.fromEntries([...p.prices].sort()),
    sources: Object.fromEntries([...p.sources].sort()),
    unpriced: Object.fromEntries([...p.unpriced].sort()),
    closeDates: Object.fromEntries([...p.closeDates].sort()),
  };
}

// Produced on origin/main @ 3c2421d6 by this file (PRINT_GOLDEN=1), then frozen here. One change since, on
// purpose (2026-12-30): the Tuesday heal's previous-close request reaches further back (startCloseRange; the
// recorded calendar ends at 11-02). Its prices, sources and dates are the frozen ones.
const GOLDEN: Record<string, unknown> = JSON.parse(Deno.readTextFileSync(new URL('./week_edge_regular_parity.golden.json', import.meta.url)));

for (const [label, edge, attempt, now] of RUNS) {
  Deno.test(`golden (regular, recorded replies): ${label}`, async () => {
    const got = await outcome(edge, attempt, now);
    if (Deno.env.get('PRINT_GOLDEN') === '1') console.log(JSON.stringify({ [label]: got }));
    assertEquals(got, GOLDEN[label]);
  });
}

Deno.test('golden: the recorded set exercises every step (bar, trade, midpoint, refusal, previous close)', () => {
  const all = Object.values(GOLDEN) as Array<{ sources: Record<string, string>; unpriced: Record<string, string> }>;
  const seen = new Set(all.flatMap((o) => [...Object.values(o.sources), ...Object.values(o.unpriced)]));
  for (const s of ['bar_open', 'bar_close', 'last_trade', 'midpoint', 'prev_close', 'ask_only', 'no_data', 'no_recent_close']) assert(seen.has(s), s);
});

// ── source: the handlers take that path under `regular`, and only under it ────

for (const [fn, builder, edgeBuilder] of [
  ['snapshot-week-start', 'weekStartPriceRequest', 'weekStartEdgeRequest'],
  ['snapshot-week-end', 'weekEndPriceRequest', 'weekEndEdgeRequest'],
] as const) {
  Deno.test(`source: ${fn}/index.ts prices with ${builder} exactly when usesDailyBar(scheduleInForce), with ${edgeBuilder} only otherwise`, async () => {
    const src = await Deno.readTextFile(new URL(`supabase/functions/${fn}/index.ts`, ROOT));
    const daily = src.indexOf(`await fetchWeekPrices(${builder}({`);
    // The week start spreads its edge request, to replace only the previous-close range (startCloseRange).
    const edgeCall = fn === 'snapshot-week-start' ? `fetchWeekEdgePrices({\n          ...${edgeBuilder}(` : `fetchWeekEdgePrices(${edgeBuilder}(`;
    const edge = src.indexOf(`await ${edgeCall}{`);
    assert(daily > 0 && edge > daily, 'one daily-bar call, then one edge call');
    assertEquals(src.split(`${builder}(`).length - 1, 1);
    assertEquals(src.split(edgeCall).length - 1, 1);
    // The daily-bar call sits in the branch guarded by usesDailyBar(scheduleInForce); the
    // edge call in the `else` of that same branch.
    const guard = src.lastIndexOf('if (', daily);
    assert(src.slice(guard, daily).includes('&& usesDailyBar(scheduleInForce)) {'), src.slice(guard, daily));
    const between = src.slice(daily, edge);
    assertEquals((between.match(/} else if \(/g) ?? []).length, 1);
    assert(!between.includes('usesDailyBar'), 'the edge branch is the plain else of the daily-bar branch');
  });
}

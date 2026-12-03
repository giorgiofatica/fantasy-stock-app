/**
 * Unit tests for ./trading-calendar.ts: the weekly jobs' one calendar read fails CLOSED.
 * Its SQL source and the parity with trading_window_bounds are tested on the migration
 * chain in supabase/tests/scored_week_window.pglite.test.ts.
 *   deno test supabase/functions/_shared/trading-calendar.test.ts
 */
import { assert, assertEquals, assertThrows } from 'jsr:@std/assert';
import { fetchTradingCalendar, parseTradingCalendarRows, type TradingCalendarRow } from './trading-calendar.ts';

const ROWS: TradingCalendarRow[] = [
  { session_date: '2027-02-01', open_et: '09:30:00', close_et: '16:00:00', opens_at: '2027-02-01T02:00:00+00:00', closes_at: '2027-02-02T01:00:00+00:00', schedule: 'extended' },
  { session_date: '2027-02-02', open_et: '09:30:00', close_et: '13:00:00', opens_at: null, closes_at: null, schedule: 'extended' },
];

Deno.test('parse: sessions keep the REGULAR session (HH:MM); windows keep SQL\'s instants; null stays null', () => {
  const { sessions, windows, schedule } = parseTradingCalendarRows(ROWS);
  assertEquals(schedule, 'extended');
  assertEquals(sessions, [
    { sessionDate: '2027-02-01', openEt: '09:30', closeEt: '16:00' },
    { sessionDate: '2027-02-02', openEt: '09:30', closeEt: '13:00' },
  ]);
  assertEquals(windows.map((w) => [w.tradingDay, w.opensAt?.toISOString() ?? null, w.closesAt?.toISOString() ?? null]), [
    ['2027-02-01', '2027-02-01T02:00:00.000Z', '2027-02-02T01:00:00.000Z'],
    ['2027-02-02', null, null],
  ]);
});

Deno.test('parse: a malformed row throws (never a missing day)', () => {
  assertThrows(() => parseTradingCalendarRows([{ ...ROWS[0], session_date: '2027-2-1' }]));
  assertThrows(() => parseTradingCalendarRows([{ ...ROWS[0], opens_at: 'not a time' }]));
  assertThrows(() => parseTradingCalendarRows([{ ...ROWS[0], close_et: null as unknown as string }]));
  // One statement reads one in-force row: rows naming different schedules are not one snapshot.
  assertThrows(() => parseTradingCalendarRows([ROWS[0], { ...ROWS[1], schedule: 'regular' }]));
  assertThrows(() => parseTradingCalendarRows([ROWS[0], { ...ROWS[1], schedule: null }]));
  // No schedule in force: null on every row is read as null (and every window is null too, in SQL).
  assertEquals(parseTradingCalendarRows(ROWS.map((r) => ({ ...r, schedule: null }))).schedule, null);
  assertEquals(parseTradingCalendarRows([]).schedule, null);
});

// deno-lint-ignore no-explicit-any
function client(rpc: any, coverage: any, calls: string[] = []) {
  return {
    rpc: (name: string, args: unknown, opts: unknown) => {
      calls.push(`rpc:${name}:${JSON.stringify(args)}:${JSON.stringify(opts)}`);
      return typeof rpc === 'function' ? rpc() : Promise.resolve(rpc);
    },
    from: (t: string) => ({
      select: (cols: string) => ({
        maybeSingle: () => {
          calls.push(`from:${t}:${cols}`);
          return Promise.resolve(coverage);
        },
      }),
    }),
  };
}
const COVER = { data: { covered_from: '2026-10-26', covered_through: '2027-12-10' }, error: null };

Deno.test('fetch: one rpc (count exact) + the coverage row', async () => {
  const calls: string[] = [];
  const r = await fetchTradingCalendar(client({ data: ROWS, error: null, count: 2 }, COVER, calls));
  assertEquals(r.error, null);
  assertEquals(r.windows.length, 2);
  assertEquals(r.coverage, { from: '2026-10-26', through: '2027-12-10' });
  assertEquals(r.schedule, 'extended');
  assertEquals(calls, ['rpc:trading_calendar_windows:{}:{"count":"exact"}', 'from:market_calendar_coverage:covered_from, covered_through']);
});

Deno.test('fetch: every failure is an error with an empty calendar, never "no trading days"', async () => {
  const bad = [
    ['resolved rpc error', client({ data: null, error: { message: 'permission denied' } }, COVER)],
    // An error is an error even when a body came with it (never trust the rows beside one).
    ['resolved rpc error beside rows', client({ data: ROWS, error: { message: 'statement timeout' }, count: 2 }, COVER)],
    ['resolved coverage error', client({ data: ROWS, error: null, count: 2 }, { data: null, error: { message: 'x' } })],
    ['null body', client({ data: null, error: null }, COVER)],
    ['truncated (max-rows)', client({ data: ROWS.slice(0, 1), error: null, count: 2 }, COVER)],
    ['malformed row', client({ data: [{ ...ROWS[0], closes_at: 'x' }], error: null, count: 1 }, COVER)],
    ['thrown transport error', client(() => Promise.reject(new Error('fetch failed')), COVER)],
  ] as const;
  for (const [what, c] of bad) {
    const r = await fetchTradingCalendar(c);
    assert(r.error, `${what}: no error`);
    assertEquals([r.sessions, r.windows, r.coverage, r.schedule], [[], [], null, null], what);
  }
});

Deno.test('fetch: no coverage row is coverage null (weekCut then refuses), not an error', async () => {
  const r = await fetchTradingCalendar(client({ data: ROWS, error: null, count: 2 }, { data: null, error: null }));
  assertEquals(r.error, null);
  assertEquals(r.coverage, null);
});

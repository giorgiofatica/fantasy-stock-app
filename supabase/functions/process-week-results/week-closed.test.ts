/**
 * Unit tests for ./week-closed.ts: weekly scoring never runs before the week's close.
 * The windows here are written out as literal instants (an `extended`-shaped week and a
 * regular one); the windows SQL really gives are tested on the migration chain in
 * supabase/tests/scored_week_window.pglite.test.ts.
 *   deno test supabase/functions/process-week-results/week-closed.test.ts
 */
import { assertEquals } from 'jsr:@std/assert';
import { decideWeekClosed } from './week-closed.ts';
import type { TradingWindow } from '../_shared/week-window.ts';

const COVERAGE = { from: '2027-01-25', through: '2027-02-12' };
// Week of Mon 2027-02-01 (EST) under a window opening 21:00 ET the evening before and closing 20:00 ET.
const EXT: TradingWindow[] = ['01', '02', '03', '04', '05'].map((d, i) => ({
  tradingDay: `2027-02-${d}`,
  opensAt: new Date(Date.UTC(2027, 1, 1 + i, 2)), // previous day 21:00 EST
  closesAt: new Date(Date.UTC(2027, 1, 2 + i, 1)), // 20:00 EST
}));
const NOMINAL_START = '2027-02-02T14:30:00+00:00';

Deno.test('extended: Friday 21:15Z (16:15 EST) is before the 20:00 close: not scored; at the close it is', () => {
  const cal = { windows: EXT, coverage: COVERAGE };
  assertEquals(decideWeekClosed(new Date('2027-02-05T21:15:00Z'), NOMINAL_START, cal),
    { closed: false, reason: 'week_not_closed', closeAt: '2027-02-06T01:00:00.000Z' });
  assertEquals(decideWeekClosed(new Date('2027-02-06T00:59:59Z'), NOMINAL_START, cal).closed, false);
  assertEquals(decideWeekClosed(new Date('2027-02-06T01:00:00Z'), NOMINAL_START, cal), { closed: true, basis: 'cut' });
  // The anchor can be the stored (rewritten) open itself, Sunday evening: same week.
  assertEquals(decideWeekClosed(new Date('2027-02-06T01:00:00Z'), '2027-02-01T02:00:00+00:00', cal), { closed: true, basis: 'cut' });
});

Deno.test('regular-shaped windows: closed from Friday 16:00 EST (21:00Z), as the stored nominal week_end', () => {
  const reg: TradingWindow[] = ['01', '02', '03', '04', '05'].map((d, i) => ({
    tradingDay: `2027-02-${d}`,
    opensAt: new Date(Date.UTC(2027, 1, 1 + i, 14, 30)),
    closesAt: new Date(Date.UTC(2027, 1, 1 + i, 21)),
  }));
  const cal = { windows: reg, coverage: COVERAGE };
  assertEquals(decideWeekClosed(new Date('2027-02-05T20:59:59Z'), NOMINAL_START, cal).closed, false);
  assertEquals(decideWeekClosed(new Date('2027-02-05T21:00:00Z'), NOMINAL_START, cal), { closed: true, basis: 'cut' });
});

Deno.test('no calendar, or a week it cannot cut: scored only once the week is certainly over (Saturday 00:00 ET)', () => {
  for (const cal of [null, { windows: EXT, coverage: null }, { windows: EXT.map((w) => ({ ...w, closesAt: null })), coverage: COVERAGE }]) {
    const before = decideWeekClosed(new Date('2027-02-06T04:59:59Z'), NOMINAL_START, cal);
    assertEquals(before.closed, false);
    assertEquals(before.closed === false && before.reason, 'week_window_unknown');
    assertEquals(decideWeekClosed(new Date('2027-02-06T05:00:00Z'), NOMINAL_START, cal), { closed: true, basis: 'surely_over' });
  }
});

Deno.test('an unreadable week_start is never scored', () => {
  for (const ws of [null, undefined, '', 'not a time']) {
    const d = decideWeekClosed(new Date('2030-01-01T00:00:00Z'), ws, { windows: EXT, coverage: COVERAGE });
    assertEquals(d.closed, false);
    assertEquals(d.closed === false && d.reason, 'week_window_unknown');
  }
});

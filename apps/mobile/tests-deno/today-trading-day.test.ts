// today-trading-day (hours plan, workstream 4, item 5): "+$… today" on Home's hero shows when the MARKET's own date today holds a
// trading day on the server's calendar, no longer by a list of closed reasons. Under `regular` the answer is the same at every
// instant; under `extended`, Sunday evening (open, for Monday) has no "today".
import { assertEquals } from 'jsr:@std/assert';

import { buildHomeViewModel } from '../lib/home/buildHomeViewModel.ts';
import type { MarketInfo } from '../lib/home/homePhase.ts';
import { todayHasSession } from '../lib/home/todayChange.ts';
import { playoffRoundLabelForWeek } from '../lib/playoffs.ts';
import { etWallClockToUtcIso, type MarketCalendarSession } from '../lib/time/marketWeek.ts';
import { calendarFor, instantsAround, marketAt } from './hours-fixtures.ts';

const regular = calendarFor('regular');
const extended = calendarFor('extended');
const etDay = (now: Date) => now.toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
const at = (d: string, t: string) => new Date(etWallClockToUtcIso(d, `${t}:00`)!);
const info = (calendar: MarketCalendarSession[], now: Date): MarketInfo => {
  const r = marketAt(calendar, now);
  return { status: r.status, reason: r.reason, nextOpenAt: r.next_open_at, tradingDay: r.trading_day, nextTradingDay: r.next_trading_day };
};
const shows = (calendar: MarketCalendarSession[], now: Date, held = calendar) => todayHasSession(etDay(now), info(calendar, now), held);
/** The rule the app shipped with. */
const before = (reason: string) => !['weekend', 'holiday', 'no_coverage'].includes(reason);

Deno.test('regular hours: the same answer as before at every instant, holidays, half days and a failed calendar read included', () => {
  const instants = instantsAround(regular);
  for (const now of instants) {
    const old = before(info(regular, now).reason);
    assertEquals(shows(regular, now), old, now.toISOString());
    assertEquals(shows(regular, now, []), old, `${now.toISOString()} without a calendar`);
  }
});

Deno.test('extended hours: "today" follows the Eastern date, not the window that happens to be open', () => {
  assertEquals(info(extended, at('2026-12-06', '21:30')).reason, 'regular_session', 'the old rule would have shown it');
  assertEquals(shows(extended, at('2026-12-06', '21:30')), false, 'Sunday evening: Monday\'s window, no day today');
  assertEquals(shows(extended, at('2026-12-07', '12:00')), true);
  assertEquals(shows(extended, at('2026-12-07', '20:30')), true, 'the evening pause');
  assertEquals(shows(extended, at('2026-12-07', '21:30')), true, 'Monday evening, Tuesday\'s window: Monday\'s day still stands');
  assertEquals(shows(extended, at('2027-01-18', '21:30')), false, 'a holiday Monday evening');
  assertEquals(shows(extended, at('2026-12-05', '12:00')), false, 'Saturday');
});

Deno.test('extended with no calendar: only what the market row itself proves', () => {
  assertEquals(shows(extended, at('2026-12-07', '12:00'), []), true);
  assertEquals(shows(extended, at('2026-12-06', '21:30'), []), false);
  assertEquals(shows(extended, at('2026-12-07', '21:30'), []), false, 'an open window for another day proves nothing about today');
  assertEquals(shows(extended, at('2026-12-07', '20:30'), []), true);
});

Deno.test('an unknown market shows nothing, whatever the calendar says; a capture can say today holds no session', () => {
  const unknown: MarketInfo = { status: 'unknown', reason: 'no_coverage', nextOpenAt: null };
  assertEquals(todayHasSession('2026-12-07', unknown, regular), false);
  assertEquals(todayHasSession('2026-12-07', { status: 'closed', reason: 'weekend', nextOpenAt: null, sessionToday: false }, regular), false);
});

Deno.test('end to end: the hero\'s "today" is a figure on Monday and absent on Sunday evening under the longer hours', () => {
  const vm = (now: Date, calendar: MarketCalendarSession[]) => buildHomeViewModel({
    now,
    meta: { myUserId: 'me', draftStatus: 'completed', leagueStartDate: '2026-11-03T14:30:00Z', seasonStatus: 'regular', currentWeek: 6, numWeeks: 14, playoffTeams: 4, draftOrderWaiting: false },
    market: info(calendar, now),
    data: {
      my_ledger: { drafts: [{ symbol: 'AAA', entry_price: 100, quantity: 10, created_at: '2026-11-01T00:00:00Z' }], trades: [] },
      current_week: { week_number: 6, my_snapshots: [], my_trades: [], opponent_snapshots: [], opponent_trades: [] },
      matchups: [{ week_number: 6, week_start: '2026-12-08T14:30:00Z', week_end: '2026-12-11T21:00:00Z', is_playoff: false, team1_user_id: 'me', team2_user_id: 'you', team1_gain: null, team2_gain: null }],
      standings: [],
    },
    quote: () => 110,
    bars: { AAA: [{ date: '2026-12-04', close: 105 }] },
    playoffRoundLabelForWeek,
    marketCalendar: calendar,
  } as unknown as Parameters<typeof buildHomeViewModel>[0]);
  assertEquals(vm(at('2026-12-07', '12:00'), regular).hero?.today, 50);
  assertEquals(vm(at('2026-12-07', '12:00'), extended).hero?.today, 50);
  assertEquals(vm(at('2026-12-06', '21:30'), extended).hero?.today, null);
});

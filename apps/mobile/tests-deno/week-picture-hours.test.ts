// week-picture-hours (hours plan, workstream 4, part 2, item 2): the Matchup walkthrough's week picture draws one column per day, from the
// first day the week line prints to the last, in the PHONE's zone (the Design Lead's final rule). Mon to Fri are full width, Sat and Sun
// 0.7 of that, all sharing the picture's whole width. A day between is drawn even if the market is shut that day. Times that cannot be
// read draw Mon to Fri. ONE calculation: the picture reads the window the line reads, never a rule of its own.
import { assert, assertEquals } from 'jsr:@std/assert';

import { matchupWeekLine } from '../lib/game/weekLine.ts';
import { weekPictureDays, WEEKEND_WEIGHT } from '../lib/game/weekPicture.ts';
import { etWallClockToUtcIso, type MarketCalendarSession } from '../lib/time/marketWeek.ts';
import { calendarFor } from './hours-fixtures.ts';

const regular = calendarFor('regular');
const extended = calendarFor('extended');
const PT = 'America/Los_Angeles';
const LONDON = 'Europe/London';
const SYDNEY = 'Australia/Sydney';
const at = (d: string, t: string) => new Date(etWallClockToUtcIso(d, `${t}:00`)!);

/** What the screen draws for an undrafted league on the ordinary week after `now`. */
const days = (calendar: MarketCalendarSession[], zone: string, now = at('2026-12-02', '12:00'), anchor: string | null = null) => {
  const line = matchupWeekLine({ anchor, calendar, now, zone, loading: false });
  return weekPictureDays(line.window, zone).map((d) => `${d.label}${d.weight === 1 ? '' : '*'}`).join(' ');
};

Deno.test('Pacific, today\'s hours: Mon to Fri, five full columns', () => {
  assertEquals(days(regular, PT), 'Mon Tue Wed Thu Fri');
});

Deno.test('Pacific, the longer hours: a short Sun, then Mon to Fri', () => {
  assertEquals(days(extended, PT), 'Sun* Mon Tue Wed Thu Fri');
});

Deno.test('London, the longer hours: Mon to Fri, then a short Sat (the week ends 1 AM Saturday there)', () => {
  assertEquals(days(extended, LONDON), 'Mon Tue Wed Thu Fri Sat*');
});

Deno.test('Sydney, today\'s hours: Tue to Fri, then a short Sat', () => {
  assertEquals(days(regular, SYDNEY), 'Tue Wed Thu Fri Sat*');
});

Deno.test('a drafted league in a holiday-Monday week, Pacific, today\'s hours: Tue to Fri', () => {
  // Monday 2027-01-18 is a market holiday; the week opens Tuesday. The anchor is any instant inside the week on screen.
  assertEquals(days(regular, PT, at('2027-01-12', '12:00'), '2027-01-20T18:00:00Z'), 'Tue Wed Thu Fri');
});

Deno.test('days between the first and last are drawn even when the market is shut (a Wednesday holiday)', () => {
  // A drafted league's week is one window, Monday's opening to Friday's close, whatever sessions sit between: nothing is dropped.
  const noWednesday = regular.filter((s) => s.sessionDate !== '2026-12-09');
  assertEquals(days(noWednesday, PT, at('2026-12-02', '12:00'), '2026-12-10T18:00:00Z'), 'Mon Tue Wed Thu Fri');
});

Deno.test('times that cannot be read draw Mon to Fri, in every zone', () => {
  for (const zone of [PT, LONDON, SYDNEY]) {
    assertEquals(weekPictureDays(null, zone).map((d) => d.label).join(' '), 'Mon Tue Wed Thu Fri', zone);
    assertEquals(weekPictureDays({ weekStart: 'not a time', weekEnd: 'nor this' }, zone).map((d) => d.label).join(' '), 'Mon Tue Wed Thu Fri', zone);
    // An empty calendar gives no window (the line is then no span at all).
    assertEquals(matchupWeekLine({ anchor: null, calendar: [], now: at('2026-12-02', '12:00'), zone, loading: false }).window, null);
  }
});

Deno.test('a window that ends before it starts, or runs past a week, is unreadable, not a long strip', () => {
  assertEquals(weekPictureDays({ weekStart: '2026-12-11T21:00:00Z', weekEnd: '2026-12-07T14:30:00Z' }, PT).length, 5);
  assertEquals(weekPictureDays({ weekStart: '2026-12-01T21:00:00Z', weekEnd: '2026-12-20T14:30:00Z' }, PT).length, 5);
});

Deno.test('weights: Mon to Fri are 1, Sat and Sun 0.7, and they are the numbers the columns are sized by', () => {
  assertEquals(WEEKEND_WEIGHT, 0.7);
  const week = weekPictureDays({ weekStart: '2026-12-06T18:00:00Z', weekEnd: '2026-12-12T02:00:00Z' }, 'UTC'); // Sun 18:00 to Sat 02:00
  assertEquals(week.map((d) => [d.label, d.weight]), [['Sun', 0.7], ['Mon', 1], ['Tue', 1], ['Wed', 1], ['Thu', 1], ['Fri', 1], ['Sat', 0.7]]);
});

Deno.test('the zone decides the days: the same window is Sun to Fri in Pacific and Mon to Sat in Auckland', () => {
  const week = { weekStart: '2026-12-07T02:00:00Z', weekEnd: '2026-12-12T01:00:00Z' }; // Sun 6 PM PT to Fri 5 PM PT
  assertEquals(weekPictureDays(week, PT).map((d) => d.label).join(' '), 'Sun Mon Tue Wed Thu Fri');
  assertEquals(weekPictureDays(week, 'Pacific/Auckland').map((d) => d.label).join(' '), 'Mon Tue Wed Thu Fri Sat');
});

Deno.test('the picture draws the window the week line prints, and holds still while the line is held', () => {
  const src = (f: string) => Deno.readTextFileSync(new URL(`../${f}`, import.meta.url));
  const visuals = src('components/game/WalkthroughVisuals.tsx');
  assert(visuals.includes('weekPictureDays(weekWindow, zone)'), 'the picture asks the helper');
  assert(!/\['Mon', 'Tue', 'Wed', 'Thu', 'Fri'\]/.test(visuals), 'no typed day list in the picture');
  assert(visuals.includes('numberOfLines={1}'), 'a day label stays on one line at 1.4x');
  const popup = src('components/game/InfoPopup.tsx');
  assert(popup.includes('<WalkthroughPicture picture={w.picture} weekWindow={week?.window ?? null}'), 'the popup hands the picture the line\'s window');
  const line = matchupWeekLine({ anchor: null, calendar: extended, now: at('2026-12-02', '12:00'), zone: PT, loading: true });
  assertEquals(line.window, null, 'while the line is held there is no window to draw');
});

Deno.test('the edge of "a week": seven calendar days are drawn, eight are unreadable (Mon to Fri)', () => {
  assertEquals(weekPictureDays({ weekStart: '2026-12-06T21:00:00Z', weekEnd: '2026-12-12T21:00:00Z' }, PT).length, 7);
  const eight = weekPictureDays({ weekStart: '2026-12-06T21:00:00Z', weekEnd: '2026-12-13T21:00:00Z' }, PT);
  assertEquals(eight.length, 5);
  assertEquals(eight.map((d) => d.label), ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']);
});

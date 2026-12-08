// week-edges-hours (hours plan, workstream 4, item 7): the SCORED week is the trading window (first day's opening to last day's
// close); charts and "at Friday's close" stay the regular session. Under `regular` nothing moves.
import { assert, assertEquals } from 'jsr:@std/assert';

import { weekOneRealStart } from '../lib/game/draftComplete.ts';
import { stockWeek } from '../lib/game/playerCardModel.ts';
import { etWallClockToUtcIso, isNominalWeekWindow, resolveWeekWindow, scoredWeekAt, sessionsOfWeek, weekAnchor, weekWindowKey, weekWindowOfRow } from '../lib/time/marketWeek.ts';
import { seasonStartInstant } from '../lib/weekStatus.ts';
import { calendarFor, dayAfter, instantsAround, sessionDates, weekdayIndex, withoutWindows } from './hours-fixtures.ts';

const regular = calendarFor('regular');
const extended = calendarFor('extended');
const at = (d: string, t: string) => etWallClockToUtcIso(d, `${t}:00`)!;
const mondays = (() => {
  const out: string[] = [];
  for (let d = '2026-10-26'; d <= '2027-03-22'; d = dayAfter(d, 7)) out.push(d);
  return out;
})();

Deno.test('regular hours: every week\'s window is the one the app drew before, holidays and half days included', () => {
  const before = withoutWindows(regular);
  for (const m of mondays) {
    const anchor = `${dayAfter(m, 4)}T21:00:00Z`;
    const days = sessionDates().filter((d) => d >= m && d <= dayAfter(m, 4));
    const first = before.find((s) => s.sessionDate === days[0])!;
    const last = before.find((s) => s.sessionDate === days[days.length - 1])!;
    const old = { weekStart: etWallClockToUtcIso(first.sessionDate, first.openEt), weekEnd: etWallClockToUtcIso(last.sessionDate, last.closeEt) };
    assertEquals(resolveWeekWindow(anchor, regular), old, m);
    assertEquals(resolveWeekWindow(anchor, before), old, m);
    assertEquals(sessionsOfWeek(anchor, regular).map((s) => s.sessionDate), days, m);
  }
});

Deno.test('extended hours: a week opens the evening before its first day and closes at its last window\'s end', () => {
  const week = (d: string) => resolveWeekWindow(`${d}T21:00:00Z`, extended);
  assertEquals(week('2026-12-11'), { weekStart: at('2026-12-06', '21:00'), weekEnd: at('2026-12-11', '20:00') });
  assertEquals(week('2027-01-22'), { weekStart: at('2027-01-18', '21:00'), weekEnd: at('2027-01-22', '20:00') }); // holiday Monday
  assertEquals(week('2026-11-27'), { weekStart: at('2026-11-22', '21:00'), weekEnd: at('2026-11-27', '17:00') }); // Thursday off, half Friday
  assertEquals(week('2027-03-19'), { weekStart: '2027-03-15T01:00:00.000Z', weekEnd: '2027-03-20T00:00:00.000Z' }); // clocks forward
  assertEquals(week('2026-11-06'), { weekStart: '2026-11-02T02:00:00.000Z', weekEnd: '2026-11-07T01:00:00.000Z' }); // clocks back
  // The chart's days are the same five whatever the window is.
  assertEquals(sessionsOfWeek('2026-12-11T21:00:00Z', extended), sessionsOfWeek('2026-12-11T21:00:00Z', extended));
  assertEquals(sessionsOfWeek('2026-12-11T21:00:00Z', extended).map((s) => s.sessionDate), ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11']);
});

Deno.test('an unknown end is unknown on its own: the other end stands, and the regular time never fills it', () => {
  const blind = regular.map((s) => (s.sessionDate === '2026-12-07' ? { ...s, opensAt: null } : s));
  assertEquals(resolveWeekWindow('2026-12-11T21:00:00Z', blind), { weekStart: null, weekEnd: at('2026-12-11', '16:00') });
  assertEquals(sessionsOfWeek('2026-12-11T21:00:00Z', blind).length, 5, 'the sessions are still known');
  assertEquals(resolveWeekWindow('2026-12-11T21:00:00Z', []), null);
  assertEquals(sessionsOfWeek('2026-12-11T21:00:00Z', []), []);
});

Deno.test('"now" belongs to the week whose window is open: Sunday evening is Monday\'s week', () => {
  const sunday = new Date(at('2026-12-06', '21:30'));
  assertEquals(weekAnchor(sunday, extended), '2026-12-07T17:00:00.000Z');
  assertEquals(resolveWeekWindow(weekAnchor(sunday, extended), extended)!.weekStart, at('2026-12-06', '21:00'));
  // Under regular hours the anchor is only ever `now` or a time on the same Eastern date.
  for (const now of instantsAround(regular)) {
    assertEquals(resolveWeekWindow(weekAnchor(now, regular), regular), resolveWeekWindow(now.toISOString(), regular), now.toISOString());
  }
});

Deno.test('week 1\'s start: from the nominal Tuesday, or from a stored Sunday-evening cut, the SAME week', () => {
  assertEquals(weekOneRealStart('2026-12-08T14:30:00Z', regular), at('2026-12-07', '09:30'));
  assertEquals(weekOneRealStart('2026-12-08T14:30:00Z', extended), at('2026-12-06', '21:00'));
  assertEquals(weekOneRealStart(at('2026-12-06', '21:00'), extended), at('2026-12-06', '21:00'), 'a Sunday must not read as the week before');
  assertEquals(weekOneRealStart('2026-12-08T14:30:00Z', []), null);
});

Deno.test('the season starts at week 1\'s window', () => {
  // deno-lint-ignore no-explicit-any
  const league = { league_start_date: '2026-12-08T14:30:00Z' } as any;
  assertEquals(seasonStartInstant(league, regular)!.toISOString(), at('2026-12-07', '09:30'));
  assertEquals(seasonStartInstant(league, extended)!.toISOString(), at('2026-12-06', '21:00'));
});

Deno.test('the nominal window is Tuesday 14:30Z to Friday 21:00Z, as the schedule writes it', () => {
  assert(isNominalWeekWindow('2026-12-08T14:30:00Z', '2026-12-11T21:00:00Z'));
  assert(isNominalWeekWindow('2026-12-08T14:30:00+00:00', '2026-12-11T21:00:00+00:00'));
  for (const [s, e] of [['2026-12-07T14:30:00Z', '2026-12-11T21:00:00Z'], ['2026-12-08T13:30:00Z', '2026-12-11T21:00:00Z'], ['2026-12-08T14:30:00Z', '2026-12-11T20:00:00Z'], ['x', 'y']]) {
    assert(!isNominalWeekWindow(s, e), `${s} ${e}`);
  }
  for (let d = '2026-10-27'; d <= '2027-03-23'; d = dayAfter(d, 7)) assertEquals(weekdayIndex(d), 2);
});

Deno.test('a switch in the middle of a season: a week already played keeps the window it was scored on', () => {
  // Weeks 1 and 2 were cut under regular hours; the switch to extended came on the Saturday after week 2.
  const played = { week_start: at('2026-12-07', '09:30'), week_end: at('2026-12-11', '16:00') };
  const now = new Date(at('2026-12-19', '12:00'));
  assertEquals(weekWindowOfRow(played, extended, now), { weekStart: played.week_start, weekEnd: played.week_end });
  // A week still ahead follows the hours in force.
  const ahead = { week_start: '2026-12-22T14:30:00Z', week_end: '2026-12-25T21:00:00Z' };
  assertEquals(weekWindowOfRow(ahead, extended, now), { weekStart: at('2026-12-20', '21:00'), weekEnd: at('2026-12-24', '17:00') });
  // A played week still carrying the nominal instants was never cut: the calendar draws it.
  const nominal = { week_start: '2026-12-01T14:30:00Z', week_end: '2026-12-04T21:00:00Z' };
  assertEquals(weekWindowOfRow(nominal, regular, now), { weekStart: at('2026-11-30', '09:30'), weekEnd: at('2026-12-04', '16:00') });
  // The week being played is drawn from the calendar, as before.
  const live = { week_start: '2026-12-15T14:30:00Z', week_end: '2026-12-18T21:00:00Z' };
  assertEquals(weekWindowOfRow(live, regular, new Date(at('2026-12-16', '12:00'))), { weekStart: at('2026-12-14', '09:30'), weekEnd: at('2026-12-18', '16:00') });
  // No calendar: the stored instants, as before.
  assertEquals(weekWindowOfRow(live, [], now), { weekStart: live.week_start, weekEnd: live.week_end });
});

// Copilot on #701: in winter, after a holiday Monday, the REAL regular-hours cut is Tuesday 14:30Z to Friday 21:00Z, the very
// instants the schedule writes as nominal. Read as "never cut", that played week was redrawn under the hours in force.
Deno.test('a switch: a played holiday-Monday week keeps its cut, though its instants look nominal', () => {
  const now = new Date(at('2027-03-06', '12:00'));
  for (const tuesday of ['2027-01-19', '2027-02-16']) {
    const row = { week_start: at(tuesday, '09:30'), week_end: at(dayAfter(tuesday, 3), '16:00') };
    assert(isNominalWeekWindow(row.week_start, row.week_end), 'the instants alone cannot tell');
    assertEquals(weekWindowOfRow(row, extended, now), { weekStart: row.week_start, weekEnd: row.week_end }, tuesday);
    assertEquals(weekWindowOfRow(row, regular, now), { weekStart: row.week_start, weekEnd: row.week_end }, tuesday);
  }
  // A full week, and a holiday-Monday week still ahead, are drawn from the calendar as before.
  const full = { week_start: '2027-02-09T14:30:00Z', week_end: '2027-02-12T21:00:00Z' };
  assertEquals(weekWindowOfRow(full, extended, now), { weekStart: at('2027-02-07', '21:00'), weekEnd: at('2027-02-12', '20:00') });
  const ahead = { week_start: at('2027-02-16', '09:30'), week_end: at('2027-02-19', '16:00') };
  assertEquals(weekWindowOfRow(ahead, extended, new Date(at('2027-02-10', '12:00'))), { weekStart: at('2027-02-15', '21:00'), weekEnd: at('2027-02-19', '20:00') });
  // A holiday Monday and an early Friday close: the nominal 21:00Z is not that Friday's close, so it was never a cut.
  const early = extended.filter((s) => s.sessionDate !== '2027-02-19').concat({ ...extended.find((s) => s.sessionDate === '2027-02-19')!, closeEt: '13:00:00' });
  assert(weekWindowOfRow(ahead, early, now).weekStart !== ahead.week_start);
});

Deno.test('who reads which: week edges take the window, charts and closes take the sessions', () => {
  const source = (p: string) => Deno.readTextFileSync(new URL(`../${p}`, import.meta.url));
  for (const f of ['app/matchup-week.tsx', 'components/game/MatchupRoster.tsx', 'components/money/PortfolioScreen.tsx', 'components/money/StockSheetBody.tsx', 'components/money/PlayerPortfolioScreen.tsx']) {
    assert(source(f).includes('sessionsOfWeek('), f);
    assert(!source(f).includes('weekSessions('), `${f} cuts its chart days out of a window`);
  }
  const team = source('components/money/PlayerPortfolioScreen.tsx');
  assert(team.includes('const snapshots = weekUnknown ? [] : memberSnapshots(snaps.rows);'), 'an unjudgeable week is a dash');
  assert(source('lib/home/buildHomeViewModel.ts').includes('weekWindowOfRow(m, marketCalendar, now)'));
});

Deno.test('a week with no snapshot rows and no trades reads unknown, never zero', () => {
  assertEquals(stockWeek('NVDA', [], [], 100), { gain: null, pct: null });
});

// A screen left open across the week's opening. On the longer hours that is Sunday 9 PM Eastern: the Eastern DATE does not
// change until midnight and the calendar is the same object, so a memo held on those two kept last week's window.
Deno.test('the scored week turns at the opening itself, with the Eastern date and the calendar unchanged', () => {
  const key = (t: string, cal = extended) => weekWindowKey(scoredWeekAt(new Date(t), cal));
  const before = at('2026-12-13', '20:59');
  const after = at('2026-12-13', '21:01'); // both Sunday in New York
  assertEquals(scoredWeekAt(new Date(before), extended), { weekStart: at('2026-12-06', '21:00'), weekEnd: at('2026-12-11', '20:00') });
  assertEquals(scoredWeekAt(new Date(after), extended), { weekStart: at('2026-12-13', '21:00'), weekEnd: at('2026-12-18', '20:00') });
  assert(key(before) !== key(after));
  // Today's hours: nothing turns on Sunday evening.
  assertEquals(key(before, regular), key(after, regular));
});

Deno.test('the key holds still while the week does, and tells no week from an unjudged one', () => {
  const inWeek = [at('2026-12-13', '21:01'), at('2026-12-14', '12:00'), at('2026-12-16', '23:00'), at('2026-12-19', '12:00')];
  assertEquals(new Set(inWeek.map((t) => weekWindowKey(scoredWeekAt(new Date(t), extended)))).size, 1);
  assert(weekWindowKey(null) !== weekWindowKey({ weekStart: null, weekEnd: null }));
  // Either edge alone changes it: a start that could not be judged and then can, with the same close, is a new answer.
  const week = { weekStart: at('2026-12-13', '21:00'), weekEnd: at('2026-12-18', '20:00') };
  assert(weekWindowKey(week) !== weekWindowKey({ ...week, weekStart: null }));
  assert(weekWindowKey(week) !== weekWindowKey({ ...week, weekEnd: null }));
});

Deno.test('wiring: the team view judges its week on every render, on the server\'s clock, and holds it only by its edges', () => {
  const team = Deno.readTextFileSync(new URL('../components/money/PlayerPortfolioScreen.tsx', import.meta.url));
  // A seam's raw.now is already on the server's clock: the offset is never added to it.
  assert(team.includes('const weekNow = SEAM_ON && raw ? raw.now : serverNow(market);'));
  assert(team.includes('const judgedWeek = scoredWeekAt(weekNow, calendar);'));
  assert(team.includes('const scoredWeek = useMemo(() => judgedWeek, [weekWindowKey(judgedWeek)]);'));
});

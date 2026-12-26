// claims-hours (hours plan, workstream 4, item 2): a claim fills, and locks, at the OPENING OF ITS TRADING DAY'S WINDOW as the
// server drew it. Under `regular` nothing a player reads changes; under `extended` Monday's window opens Sunday evening.
import { assert, assertEquals } from 'jsr:@std/assert';

import { dayLabel, readReportDaysReply, reportDateLabel } from '../lib/activity/activity.ts';
import { claimedLine, claimLocked, claimOpensAt, fillLabel, type PendingClaim } from '../lib/claims/claims.ts';
import { marketOpensLabel } from '../lib/money/marketOpensLabel.ts';
import { etWallClockToUtcIso, type MarketCalendarSession } from '../lib/time/marketWeek.ts';
import { calendarFor, instantsAround, marketAt, sessionDates, ZONES } from './hours-fixtures.ts';

const claim = (runDate: string): PendingClaim => ({ symbol: 'AMGN', sellSymbol: null, runDate, order: 1 });
const regular = calendarFor('regular');
const extended = calendarFor('extended');

// What the app did before this change, kept as the reference.
const oldOpen = (cal: MarketCalendarSession[], d: string) => {
  const s = cal.find((x) => x.sessionDate === d);
  return s ? etWallClockToUtcIso(s.sessionDate, s.openEt) : null;
};
const etDay = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
const oldLabel = (d: string, cal: MarketCalendarSession[], nextOpenAt: string | null, zone: string) => {
  if (nextOpenAt && etDay(nextOpenAt) === d) return marketOpensLabel(nextOpenAt, zone);
  const at = oldOpen(cal, d);
  return at ? marketOpensLabel(at, zone) : null;
};

Deno.test('regular hours: the fill label and the lock are what they were, at every instant, holidays and half days included', () => {
  const days = sessionDates();
  let compared = 0;
  for (const now of instantsAround(regular)) {
    const market = marketAt(regular, now);
    // The claims a player can hold now: today's run, the next one, and one still waiting from before.
    const i = days.findIndex((d) => d >= etDay(now.toISOString()));
    for (const d of days.slice(Math.max(0, i - 1), i + 3)) {
      const at = oldOpen(regular, d)!;
      // Up to the open the label is what it was; from the open on it names no time (2026-12-25).
      const was = now.getTime() < Date.parse(at) ? oldLabel(d, regular, market.next_open_at, 'America/Los_Angeles') : null;
      assertEquals(fillLabel(d, regular, market, 'America/Los_Angeles', now), was, `${d} at ${now.toISOString()}`);
      assertEquals(claimLocked(claim(d), regular, now, market), now.getTime() >= Date.parse(at), `${d} at ${now.toISOString()}`);
      compared += 1;
    }
  }
  assert(compared > 2000, String(compared));
});

Deno.test('extended hours: Monday\'s claim fills when Sunday evening\'s window opens, in each phone\'s zone', () => {
  const saturday = new Date('2026-12-05T18:00:00Z');
  const market = marketAt(extended, saturday);
  assertEquals([market.next_trading_day, market.next_open_at], ['2026-12-07', etWallClockToUtcIso('2026-12-06', '21:00:00')]);
  const labels = ZONES.map((z) => fillLabel('2026-12-07', extended, market, z, saturday));
  assertEquals(labels, ['Sun 6:00 PM PT', 'Sun 9:00 PM ET', 'Mon 11:00 AM GMT+9']);
  // The same answer from the calendar alone, when the market row is about another day.
  assertEquals(fillLabel('2026-12-07', extended, null, 'America/Los_Angeles', saturday), 'Sun 6:00 PM PT');
});

Deno.test('extended hours: Cancel stops at that opening, not at 9:30 the next morning', () => {
  const opens = Date.parse(etWallClockToUtcIso('2026-12-06', '21:00:00')!);
  for (const [ms, locked] of [[opens - 1000, false], [opens, true]] as const) {
    const now = new Date(ms);
    assertEquals(claimLocked(claim('2026-12-07'), extended, now, marketAt(extended, now)), locked);
    assertEquals(claimLocked(claim('2026-12-07'), extended, now, null), locked, 'from the calendar alone');
  }
});

Deno.test('extended hours: the 8 to 9 PM pause belongs to no day; the next claim is tomorrow\'s, at 9 PM', () => {
  const pause = new Date(etWallClockToUtcIso('2026-12-08', '20:30:00')!);
  const market = marketAt(extended, pause);
  assertEquals([market.status, market.next_trading_day], ['closed', '2026-12-09']);
  assertEquals(fillLabel('2026-12-09', extended, market, 'America/New_York', pause), 'Tue 9:00 PM ET');
  assert(!claimLocked(claim('2026-12-09'), extended, pause, market));
  assert(claimLocked(claim('2026-12-08'), extended, pause, market), 'today\'s run has started');
});

Deno.test('extended hours: a holiday Monday, a half day and both clock changes', () => {
  // MLK Monday: Tuesday's window opens Monday evening.
  const before = new Date('2027-01-16T18:00:00Z');
  assertEquals(fillLabel('2027-01-19', extended, marketAt(extended, before), 'America/Los_Angeles', before), 'Mon 6:00 PM PT');
  const EARLY = new Date('2026-10-01T00:00:00Z');
  // The half day after Thanksgiving still opens the evening before.
  assertEquals(fillLabel('2026-11-27', extended, null, 'America/New_York', EARLY), 'Thu 9:00 PM ET');
  // The Sunday the clocks go forward and the one they go back (the fixture starts after the autumn change, so name it).
  assertEquals(fillLabel('2027-03-15', extended, null, 'America/Los_Angeles', EARLY), 'Sun 6:00 PM PT');
  assertEquals(fillLabel('2027-03-15', extended, null, 'Asia/Tokyo', EARLY), 'Mon 10:00 AM GMT+9');
  assertEquals(fillLabel('2026-11-02', extended, null, 'America/Los_Angeles', EARLY), 'Sun 6:00 PM PT');
  assertEquals(claimOpensAt('2026-11-02', extended, null), '2026-11-02T02:00:00.000Z');
});

Deno.test('an opening the server does not know: no time, Cancel stays, and the regular 9:30 is never used instead', () => {
  const blind = regular.map((s) => (s.sessionDate === '2026-12-07' ? { ...s, opensAt: null, closesAt: null } : s));
  const later = new Date('2026-12-07T20:00:00Z');
  const market = { next_open_at: null, next_trading_day: null, session_open_at: null, trading_day: null };
  assertEquals(claimOpensAt('2026-12-07', blind, market), null);
  assertEquals(fillLabel('2026-12-07', blind, market, 'America/New_York', later), null);
  assertEquals(claimedLine(claim('2026-12-07'), blind, market, 'America/New_York', later), 'Claimed');
  assertEquals(claimLocked(claim('2026-12-07'), blind, later, market), false);
  // A day the calendar does not hold, and a calendar that failed.
  assertEquals(claimLocked(claim('2026-12-25'), regular, later, market), false);
  assertEquals(fillLabel('2026-12-07', [], null, 'America/New_York', later), null);
});

Deno.test('the market row names the day it speaks of: an opening is never borrowed by another claim', () => {
  const market = { next_open_at: '2026-12-08T02:00:00Z', next_trading_day: '2026-12-08', session_open_at: null, trading_day: null };
  assertEquals(claimOpensAt('2026-12-07', [], market), null, 'its Eastern date is Dec 7, but it opens Dec 8\'s window');
  assertEquals(claimOpensAt('2026-12-08', [], market), '2026-12-08T02:00:00Z');
  assertEquals(claimOpensAt('2026-12-07', [], { next_open_at: null, next_trading_day: null, session_open_at: '2026-12-07T14:30:00Z', trading_day: '2026-12-07' }), '2026-12-07T14:30:00Z');
});

// ── Item 3: the Claims report names the day a claim FILLED (the market's day), keyed on the server's run_date ──────────────

Deno.test('report days, regular hours: every day reads as it did (a claim fills during its own run date)', () => {
  const rows = sessionDates().map((d) => ({ run_date: d, filled_at: new Date(Date.parse(etWallClockToUtcIso(d, '09:30:00')!) + 20_000).toISOString() }));
  const read = readReportDaysReply({ data: rows, error: null })!;
  assertEquals(read.days, rows.map((r) => r.run_date));
  for (const d of read.days) assertEquals(reportDateLabel(read.filledOn, d), dayLabel(d), d);
});

Deno.test('report days, extended hours: Monday\'s fills read Sunday, on the market\'s day in every zone', () => {
  const read = readReportDaysReply({ data: [{ run_date: '2026-12-07', filled_at: '2026-12-07T02:00:20+00:00' }], error: null })!;
  assertEquals(read.days, ['2026-12-07'], 'run_date stays the key the report is asked for');
  assertEquals(reportDateLabel(read.filledOn, '2026-12-07'), 'Sun, Dec 6');
});

Deno.test('report days: no filled_at, or one that cannot be read, labels from run_date as before', () => {
  for (const filled_at of [undefined, null, '', 'soon', 7]) {
    const read = readReportDaysReply({ data: [{ run_date: '2026-12-07', filled_at }], error: null })!;
    assertEquals(read.days, ['2026-12-07'], String(filled_at));
    assertEquals(reportDateLabel(read.filledOn, '2026-12-07'), 'Mon, Dec 7', String(filled_at));
  }
  assertEquals(readReportDaysReply({ data: null, error: { message: 'x' } }), null);
  assertEquals(readReportDaysReply({ data: [{ run_date: 'yesterday' }], error: null }), null);
});

Deno.test('the report screen labels every date through the fill day and asks for a day by run_date', () => {
  const screen = Deno.readTextFileSync(new URL('../components/game/ClaimsReportScreen.tsx', import.meta.url));
  assert(!/dayLabel\(/.test(screen), 'no date is labelled from its key alone');
  assert(screen.includes('{reportDateLabel(filledOn, d)}'));
  assert(screen.includes('readReport(leagueId, day)'));
});

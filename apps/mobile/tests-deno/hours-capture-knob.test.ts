// hours-capture-knob: the DEV stand-in for the market read (EXPO_PUBLIC_HOURS_FIXTURE) so a simulator can show the longer hours,
// and a screen changing by itself at the open and the close. It stands in for the SERVER, behind the real watch.
import { assert, assertEquals } from 'jsr:@std/assert';

import { parseClaimsKnob, seamClaimsRpc, SEAM_RUN_DATE } from '../lib/claims/seamClaims.ts';
import { hoursFixtureCalendar, hoursFixtureRow, parseHoursFixture } from '../lib/market/hoursFixture.ts';
import { createMarketWatch, serverNow, type ClockRow, type WatchedRow } from '../lib/market/marketWatch.ts';
import { etWallClockToUtcIso, resolveWeekWindow } from '../lib/time/marketWeek.ts';

const at = (d: string, t: string) => etWallClockToUtcIso(d, `${t}:00`)!;

Deno.test('the knob reads "schedule@instant", and nothing else', () => {
  assertEquals(parseHoursFixture('extended@2026-09-20T20:59:00-04:00'), { schedule: 'extended', atMs: Date.parse('2026-09-21T00:59:00Z') });
  for (const bad of [undefined, '', 'extended', 'night@2026-09-20T20:59:00Z', 'regular@soon']) assertEquals(parseHoursFixture(bad), null, String(bad));
});

Deno.test('"unread@instant": today\'s hours with a calendar read that FAILS, so the stills can show unknown times', () => {
  const unread = parseHoursFixture('unread@2026-09-23T12:00:00-04:00')!;
  assertEquals(unread, { schedule: 'regular', atMs: Date.parse('2026-09-23T16:00:00Z'), calendarFails: true });
  assertEquals(hoursFixtureRow(unread, 0).status, 'open', 'the market row still answers');
  const knob = Deno.readTextFileSync(new URL('../lib/market/hoursKnob.ts', import.meta.url));
  // A failed read is null, the shape parseCalendarReply gives: no half calendar, nothing forced in a screen.
  assert(knob.includes('calendar: fixture.calendarFails ? null : hoursFixtureCalendar(fixture),'));
});

Deno.test('its calendar and row: Sunday evening opens Monday under the longer hours, 9:30 under today\'s', () => {
  const extended = parseHoursFixture('extended@2026-09-20T20:59:00-04:00')!;
  const read = hoursFixtureCalendar(extended);
  assertEquals(read.schedule, 'extended');
  assertEquals(resolveWeekWindow('2026-09-25T21:00:00Z', read.sessions), { weekStart: at('2026-09-20', '21:00'), weekEnd: at('2026-09-25', '20:00') });
  const before = hoursFixtureRow(extended, 0);
  assertEquals([before.status, before.reason, before.next_open_at, before.next_trading_day], ['closed', 'weekend', at('2026-09-20', '21:00'), '2026-09-21']);
  const after = hoursFixtureRow(extended, 61_000);
  assertEquals([after.status, after.trading_day, after.session_close_at], ['open', '2026-09-21', at('2026-09-21', '20:00')]);
  const regular = parseHoursFixture('regular@2026-09-24T15:59:00-04:00')!;
  assertEquals(hoursFixtureRow(regular, 0).status, 'open');
  assertEquals(hoursFixtureRow(regular, 61_000).status, 'closed');
});

Deno.test('behind the real watch, the row flips by itself and the app\'s clock is the knob\'s', async () => {
  const knob = parseHoursFixture('regular@2026-09-24T09:29:00-04:00')!;
  const launched = 1_000_000;
  let phone = launched;
  const timers: { fn: () => void; at: number }[] = [];
  const seen: WatchedRow<ClockRow>[] = [];
  const watch = createMarketWatch<ClockRow>({
    read: () => Promise.resolve(hoursFixtureRow(knob, phone - launched)),
    publish: (row) => { if (row) seen.push(row); },
    now: () => phone,
    setTimer: (fn, ms) => timers.push({ fn, at: phone + ms }),
    clearTimer: () => { timers.length = 0; },
  });
  await watch.reread();
  assertEquals(seen.at(-1)!.status, 'closed');
  assertEquals(serverNow(seen.at(-1), new Date(phone)).getTime(), knob.atMs);
  const next = timers.at(-1)!;
  phone = next.at;
  next.fn();
  await new Promise((r) => setTimeout(r, 0));
  assertEquals(seen.at(-1)!.status, 'open', 'nobody touched anything');
});

Deno.test('the claims knob "sunday": the newest report filled on Sunday evening', () => {
  const days = (raw: string) => (seamClaimsRpc('get_claims_report_days', {}, parseClaimsKnob(raw), 'me')!.data as { run_date: string; filled_at?: string }[]);
  assertEquals(days('')[0], { run_date: SEAM_RUN_DATE });
  assertEquals(days('sunday')[0], { run_date: SEAM_RUN_DATE, filled_at: at('2026-11-22', '21:00') });
});

Deno.test('a release build never reads the knob, and it stands in only for the read', () => {
  const src = (f: string) => Deno.readTextFileSync(new URL(`../${f}`, import.meta.url));
  assert(src('lib/market/hoursKnob.ts').includes('const raw = __DEV__ ? process.env.EXPO_PUBLIC_HOURS_FIXTURE : undefined;'));
  const context = src('lib/LeagueContext.tsx');
  assert(context.includes('read: HOURS_KNOB ? HOURS_KNOB.read : readMarketRow,'));
  assert(context.includes('applyCalendar(HOURS_KNOB.calendar);'));
  assert(src('lib/home/useHomeLeague.ts').includes('HOURS_KNOB ? { market: toMarketInfo(market), now: serverNow(market), marketCalendar }'));
});

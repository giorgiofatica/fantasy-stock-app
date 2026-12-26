/**
 * Local times (plan docs/plans/2026-11-10-local-time-zone.md, W1; Giorgio 2026-11-10 and 2026-12-05 "A": build 18):
 * every time a player READS is in the phone's own zone and always labelled. Market and scoring logic stay on New York.
 *
 *   cd apps/mobile/tests-deno && deno test local-time.test.ts
 *
 *   A. the label table (ET/CT/MT/PT/AKT/HT, else a GMT offset FROM THE INSTANT)
 *   B. the formatter across New York, Chicago, Denver, Phoenix, Los Angeles, Anchorage, Honolulu, London, Kolkata
 *   C. both US daylight-saving changeover weeks, and the weeks the US and Europe change on different dates
 *   D. midnight crossings: the day follows the PHONE's date (8:00 PM ET is tomorrow in London)
 *   E. Hermes: parts are validated (a hour tagged "literal" is refused, never read as 0)
 *   F. keepTime keeps every label, "GMT+5:30" included, with its time
 *   G. the picker floor and its line, in every zone; no refusal says ET
 *   H. every converted display call site, end to end for Pacific / Eastern / London / Kolkata
 *   I. source guards: no display file prints ET or reads New York; every display file takes the phone's zone
 *   J. the device-zone choice
 */
import { assert, assertEquals, assertNotEquals } from 'jsr:@std/assert';
import {
  MARKET_ZONE, displayZone, formatLocalDate, formatLocalTime, formatLocalWhen, gmtOffsetLabel, localDayDiff, localDayWord, localIsoDate,
  zoneLabel, zoneOffsetMinutes, zonedParts,
} from '../lib/time/localTime.ts';
import { pickDeviceZone } from '../lib/time/deviceZone.ts';
import { NBSP, WORD_JOINER, keepDots, keepTime } from '../lib/game/keepDots.ts';
import {
  DRAFT_TIME_STEP_MINUTES, countdownCopy, dayWord, deadlineCopy, deadlineLabel, draftTimeRefusal, earliestDraftMs, leagueCountdownCopy,
  onDraftGrid, pickerLine, timeLabel, whenLabel,
} from '../lib/game/autoStart.ts';
import { draftTimeSheet, shownDraftTime } from '../lib/game/draftTimeSheet.ts';
import { endsAtLabel, marketClosedAt, marketResumesAt, nextWeekStartsLabel, preSeasonStartsLabel } from '../lib/home/homeCopy.ts';
import { shortWeekdayEt } from '../lib/stocks/rowQuotes.ts';
import { draftDateTimeLabel } from '../lib/home/draftCountdown.ts';
import { marketOpensLabel } from '../lib/money/marketOpensLabel.ts';
import { orderAtLabel } from '../lib/game/leaveLeague.ts';
import { askedLine, nudgeWindow, nudgedLine } from '../lib/game/renewal.ts';
import { chipLabelFor, type SheetLeague } from '../lib/shell/leagueSheet.ts';
import { fillLabel, claimedLine, type PendingClaim } from '../lib/claims/claims.ts';
import { groupActivity, type ActivityRow } from '../lib/activity/activity.ts';
import { historyItems, groupHistory } from '../lib/money/tradeHistory.ts';
import { SOURCES } from './sourceManifest.generated.ts';

const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\/|(^|[^:])\/\/.*$/gm, '$1');

const NY = 'America/New_York';
const CHI = 'America/Chicago';
const DEN = 'America/Denver';
const PHX = 'America/Phoenix';
const LA = 'America/Los_Angeles';
const ANC = 'America/Anchorage';
const HNL = 'Pacific/Honolulu';
const LON = 'Europe/London';
const KOL = 'Asia/Kolkata';
const ALL = [NY, CHI, DEN, PHX, LA, ANC, HNL, LON, KOL];

// ── A. the label ───────────────────────────────────────────────────────────

// The third argument is the market row (trading_window_status); under regular hours its trading day is the opening's Eastern date.
const EARLY = new Date(0); // before every opening
const nx = (iso: string) => ({ next_open_at: iso, next_trading_day: new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }) });

Deno.test('A. a US zone reads ET / CT / MT / PT / AKT / HT, in winter and in summer (never EST, EDT, PST ...)', () => {
  const winter = '2026-01-15T17:00:00Z';
  const summer = '2026-07-15T17:00:00Z';
  const want: [string, string][] = [[NY, 'ET'], [CHI, 'CT'], [DEN, 'MT'], [PHX, 'MT'], [LA, 'PT'], [ANC, 'AKT'], [HNL, 'HT']];
  for (const [zone, label] of want) {
    assertEquals(zoneLabel(zone, winter), label, `${zone} in winter`);
    assertEquals(zoneLabel(zone, summer), label, `${zone} in summer`);
  }
});

Deno.test('A. Arizona and the Indiana zones are in the table (Arizona is Mountain, the Indiana zones follow their clock)', () => {
  assertEquals(zoneLabel('America/Phoenix', '2026-07-15T17:00:00Z'), 'MT');
  assertEquals(zoneLabel('US/Arizona', '2026-07-15T17:00:00Z'), 'MT');
  assertEquals(zoneLabel('America/Indiana/Indianapolis', '2026-07-15T17:00:00Z'), 'ET');
  assertEquals(zoneLabel('America/Indianapolis', '2026-07-15T17:00:00Z'), 'ET');
  assertEquals(zoneLabel('America/Indiana/Knox', '2026-07-15T17:00:00Z'), 'CT');
  assertEquals(zoneLabel('America/Kentucky/Louisville', '2026-07-15T17:00:00Z'), 'ET');
  assertEquals(zoneLabel('America/Boise', '2026-07-15T17:00:00Z'), 'MT');
  assertEquals(zoneLabel('America/Adak', '2026-07-15T17:00:00Z'), 'HT');
  assertEquals(zoneLabel('US/Pacific', '2026-07-15T17:00:00Z'), 'PT');
});

Deno.test('A. elsewhere the label is the GMT offset AT THAT INSTANT: London GMT in winter, GMT+1 in summer; Kolkata GMT+5:30', () => {
  assertEquals(zoneLabel(LON, '2026-01-15T17:00:00Z'), 'GMT');
  assertEquals(zoneLabel(LON, '2026-07-15T17:00:00Z'), 'GMT+1');
  assertEquals(zoneLabel(KOL, '2026-01-15T17:00:00Z'), 'GMT+5:30');
  assertEquals(zoneLabel(KOL, '2026-07-15T17:00:00Z'), 'GMT+5:30');
  assertEquals(zoneLabel('Asia/Kathmandu', '2026-07-15T17:00:00Z'), 'GMT+5:45');
  assertEquals(zoneLabel('America/Sao_Paulo', '2026-07-15T17:00:00Z'), 'GMT-3');
  assertEquals(zoneLabel('Asia/Tokyo', '2026-07-15T17:00:00Z'), 'GMT+9');
  assertEquals(zoneLabel('America/St_Johns', '2026-01-15T17:00:00Z'), 'GMT-3:30');
  assertEquals(zoneLabel('UTC', '2026-01-15T17:00:00Z'), 'GMT');
});

Deno.test('A. gmtOffsetLabel', () => {
  assertEquals(gmtOffsetLabel(0), 'GMT');
  assertEquals(gmtOffsetLabel(60), 'GMT+1');
  assertEquals(gmtOffsetLabel(-180), 'GMT-3');
  assertEquals(gmtOffsetLabel(330), 'GMT+5:30');
  assertEquals(gmtOffsetLabel(-210), 'GMT-3:30');
  assertEquals(gmtOffsetLabel(765), 'GMT+12:45');
});

Deno.test('A. an unknown or empty zone falls back to New York, labelled ET: never a throw, never a guessed zone', () => {
  assertEquals(zoneLabel('Not/AZone', '2026-01-15T17:00:00Z'), 'ET');
  assertEquals(formatLocalTime('2026-01-15T17:00:00Z', 'Not/AZone'), '12:00 PM ET');
  assertEquals(formatLocalTime('2026-01-15T17:00:00Z', ''), '12:00 PM ET');
  assertEquals(displayZone(undefined), MARKET_ZONE);
  assertEquals(displayZone(null), MARKET_ZONE);
  assertEquals(displayZone('Not/AZone'), MARKET_ZONE);
  assertEquals(displayZone(LA), LA);
});

// ── B. the formatter across the zones ──────────────────────────────────────

Deno.test('B. Sat Oct 3 7:00 PM ET (23:00Z) in every zone, with its label', () => {
  const t = '2026-10-03T23:00:00Z';
  assertEquals(formatLocalWhen(t, NY), 'Sat, Oct 3 · 7:00 PM ET');
  assertEquals(formatLocalWhen(t, CHI), 'Sat, Oct 3 · 6:00 PM CT');
  assertEquals(formatLocalWhen(t, DEN), 'Sat, Oct 3 · 5:00 PM MT');
  assertEquals(formatLocalWhen(t, PHX), 'Sat, Oct 3 · 4:00 PM MT');
  assertEquals(formatLocalWhen(t, LA), 'Sat, Oct 3 · 4:00 PM PT');
  assertEquals(formatLocalWhen(t, ANC), 'Sat, Oct 3 · 3:00 PM AKT');
  assertEquals(formatLocalWhen(t, HNL), 'Sat, Oct 3 · 1:00 PM HT');
  assertEquals(formatLocalWhen(t, LON), 'Sun, Oct 4 · 12:00 AM GMT+1');
  assertEquals(formatLocalWhen(t, KOL), 'Sun, Oct 4 · 4:30 AM GMT+5:30');
});

Deno.test('B. the word forms: weekday on request, midnight and noon read 12, minutes are padded', () => {
  assertEquals(formatLocalTime('2026-10-05T13:30:00Z', LA, { weekday: true }), 'Mon 6:30 AM PT');
  assertEquals(formatLocalTime('2026-10-05T13:30:00Z', NY, { weekday: true }), 'Mon 9:30 AM ET');
  assertEquals(formatLocalTime('2026-10-04T04:00:00Z', NY), '12:00 AM ET');
  assertEquals(formatLocalTime('2026-10-03T16:00:00Z', NY), '12:00 PM ET');
  assertEquals(formatLocalTime('2026-10-03T23:05:00Z', NY), '7:05 PM ET');
  assertEquals(formatLocalDate('2026-10-03T23:00:00Z', NY), 'Sat, Oct 3');
  assertEquals(formatLocalDate('2026-10-03T23:00:00Z', NY, { weekday: 'none' }), 'Oct 3');
  assertEquals(formatLocalDate('2026-10-03T23:00:00Z', NY, { monthDay: false }), 'Sat');
  assertEquals(formatLocalDate('2026-10-03T23:00:00Z', NY, { weekday: 'long', monthDay: false }), 'Saturday');
});

Deno.test('B. the output uses plain spaces (Hermes writes them; Deno ICU\'s narrow no-break space never reaches the copy)', () => {
  for (const z of ALL) {
    const s = formatLocalWhen('2026-10-03T23:00:00Z', z)!;
    assert(!/[  ]/.test(s), `${z}: ${JSON.stringify(s)}`);
  }
});

Deno.test('B. an unreadable instant is null, never "Invalid Date" or a guessed time', () => {
  assertEquals(formatLocalTime('not-a-date', LA), null);
  assertEquals(formatLocalTime(NaN, LA), null);
  assertEquals(formatLocalWhen('', LA), null);
  assertEquals(formatLocalDate('garbage', LA), null);
  assertEquals(draftDateTimeLabel(null, LA), null);
  assertEquals(draftDateTimeLabel('nope', LA), null);
  assertEquals(marketOpensLabel(null, LA), null);
  assertEquals(marketOpensLabel('nope', LA), null);
  assertEquals(marketOpensLabel(undefined, LA), null);
});

Deno.test('B. the offset reads minutes east of UTC for that instant', () => {
  assertEquals(zoneOffsetMinutes(NY, '2026-01-15T17:00:00Z'), -300);
  assertEquals(zoneOffsetMinutes(NY, '2026-07-15T17:00:00Z'), -240);
  assertEquals(zoneOffsetMinutes(KOL, '2026-07-15T17:00:00Z'), 330);
  assertEquals(zoneOffsetMinutes(LON, '2026-07-15T17:00:00Z'), 60);
  assertEquals(zoneOffsetMinutes(PHX, '2026-07-15T17:00:00Z'), -420);
});

// ── C. daylight saving ─────────────────────────────────────────────────────

Deno.test('C. US spring forward (Sun 2026-03-08): each instant converts on its own, in New York and in Phoenix', () => {
  // Fri Mar 6 (EST) and Mon Mar 9 (EDT): the SAME 9:30 AM ET open is 14:30Z, then 13:30Z.
  assertEquals(formatLocalTime('2026-03-06T14:30:00Z', NY, { weekday: true }), 'Fri 9:30 AM ET');
  assertEquals(formatLocalTime('2026-03-09T13:30:00Z', NY, { weekday: true }), 'Mon 9:30 AM ET');
  // Phoenix never changes: its open moves from 7:30 AM to 6:30 AM across the changeover.
  assertEquals(formatLocalTime('2026-03-06T14:30:00Z', PHX, { weekday: true }), 'Fri 7:30 AM MT');
  assertEquals(formatLocalTime('2026-03-09T13:30:00Z', PHX, { weekday: true }), 'Mon 6:30 AM MT');
  // Honolulu never changes either.
  assertEquals(formatLocalTime('2026-03-06T14:30:00Z', HNL, { weekday: true }), 'Fri 4:30 AM HT');
  assertEquals(formatLocalTime('2026-03-09T13:30:00Z', HNL, { weekday: true }), 'Mon 3:30 AM HT');
  // Los Angeles changes the same day as New York: the open is 6:30 AM PT both weeks.
  assertEquals(formatLocalTime('2026-03-06T14:30:00Z', LA, { weekday: true }), 'Fri 6:30 AM PT');
  assertEquals(formatLocalTime('2026-03-09T13:30:00Z', LA, { weekday: true }), 'Mon 6:30 AM PT');
  // The changeover minute itself: 1:59 AM then 3:00 AM Eastern.
  assertEquals(formatLocalTime('2026-03-08T06:59:00Z', NY), '1:59 AM ET');
  assertEquals(formatLocalTime('2026-03-08T07:00:00Z', NY), '3:00 AM ET');
});

Deno.test('C. US fall back (Sun 2026-11-01)', () => {
  assertEquals(formatLocalTime('2026-10-30T13:30:00Z', NY, { weekday: true }), 'Fri 9:30 AM ET'); // EDT
  assertEquals(formatLocalTime('2026-11-02T14:30:00Z', NY, { weekday: true }), 'Mon 9:30 AM ET'); // EST
  assertEquals(formatLocalTime('2026-10-30T13:30:00Z', PHX, { weekday: true }), 'Fri 6:30 AM MT');
  assertEquals(formatLocalTime('2026-11-02T14:30:00Z', PHX, { weekday: true }), 'Mon 7:30 AM MT');
  assertEquals(formatLocalTime('2026-10-30T13:30:00Z', LA, { weekday: true }), 'Fri 6:30 AM PT');
  assertEquals(formatLocalTime('2026-11-02T14:30:00Z', LA, { weekday: true }), 'Mon 6:30 AM PT');
});

Deno.test('C. the weeks the US and Europe change on different dates: London reads GMT, then GMT+1, then (in autumn) back', () => {
  // The market opens at 9:30 AM New York time every Monday. London's own change comes Mar 29 and Oct 25, 2026.
  assertEquals(formatLocalTime('2026-03-23T13:30:00Z', LON, { weekday: true }), 'Mon 1:30 PM GMT'); // US on EDT since Mar 8, London still GMT
  assertEquals(formatLocalTime('2026-03-30T13:30:00Z', LON, { weekday: true }), 'Mon 2:30 PM GMT+1'); // both summer
  assertEquals(formatLocalTime('2026-10-26T14:30:00Z', LON, { weekday: true }), 'Mon 2:30 PM GMT'); // London back, US still EDT? no: US EDT to Nov 1
  assertEquals(formatLocalTime('2026-10-19T13:30:00Z', LON, { weekday: true }), 'Mon 2:30 PM GMT+1'); // both summer
  assertEquals(formatLocalTime('2026-11-02T14:30:00Z', LON, { weekday: true }), 'Mon 2:30 PM GMT'); // both winter
});

Deno.test('C. a half-hour zone across the year (Kolkata has no daylight saving)', () => {
  assertEquals(formatLocalTime('2026-01-12T14:30:00Z', KOL, { weekday: true }), 'Mon 8:00 PM GMT+5:30');
  assertEquals(formatLocalTime('2026-07-13T13:30:00Z', KOL, { weekday: true }), 'Mon 7:00 PM GMT+5:30');
});

// ── D. midnight crossings ──────────────────────────────────────────────────

Deno.test('D. 8:00 PM ET on Monday is Tuesday in London; the day word follows the PHONE\'s date, not New York\'s', () => {
  const eightPm = '2026-11-17T01:00:00Z'; // Mon Nov 16, 8:00 PM ET (EST)
  const nowMonNoon = Date.parse('2026-11-16T17:00:00Z'); // Mon noon ET, Mon 5:00 PM in London
  assertEquals(formatLocalWhen(eightPm, NY), 'Mon, Nov 16 · 8:00 PM ET');
  assertEquals(formatLocalWhen(eightPm, LON), 'Tue, Nov 17 · 1:00 AM GMT');
  assertEquals(localDayWord(eightPm, nowMonNoon, NY), 'Today');
  assertEquals(localDayWord(eightPm, nowMonNoon, LON), 'Tomorrow', 'London is already on Tuesday at that moment');
  assertEquals(localDayDiff(eightPm, nowMonNoon, NY), 0);
  assertEquals(localDayDiff(eightPm, nowMonNoon, LON), 1);
  assertEquals(localIsoDate(eightPm, NY), '2026-11-16');
  assertEquals(localIsoDate(eightPm, LON), '2026-11-17');
  assertEquals(localIsoDate(eightPm, KOL), '2026-11-17');
});

Deno.test('D. a day further out is named by its date, and a time earlier today is "Today" (the day diff is on the local calendar)', () => {
  const now = Date.parse('2026-11-16T17:00:00Z');
  assertEquals(localDayWord('2026-11-20T23:00:00Z', now, NY), 'Fri, Nov 20');
  assertEquals(localDayWord('2026-11-16T14:00:00Z', now, NY), 'Today');
  assertEquals(localDayDiff('2026-11-15T23:00:00Z', now, NY), -1);
});

Deno.test('D. Today follows the phone: 9:00 PM Pacific on the 16th is the 17th Eastern, but "Today" in Los Angeles', () => {
  const t = '2026-11-17T05:00:00Z'; // Mon Nov 16 9:00 PM PT = Tue Nov 17 12:00 AM ET
  const now = Date.parse('2026-11-17T01:00:00Z'); // Mon Nov 16 5:00 PM PT = 8:00 PM ET
  assertEquals(localDayWord(t, now, LA), 'Today');
  assertEquals(localDayWord(t, now, NY), 'Tomorrow');
});

Deno.test('D. activity rows group under the day on the phone\'s calendar, with the phone\'s time and label', () => {
  const rows: ActivityRow[] = [
    { id: 'a', userId: 'u1', symbol: 'AAPL', action: 'buy', price: 1, createdAt: '2026-11-24T03:30:00Z' }, // Mon 10:30 PM ET, Mon 7:30 PM PT, Tue 3:30 AM London
  ];
  const ny = groupActivity(rows, NY);
  assertEquals([ny[0].date, ny[0].label, ny[0].cards[0].time], ['2026-11-23', 'MON, NOV 23', '10:30 PM ET']);
  const la = groupActivity(rows, LA);
  assertEquals([la[0].date, la[0].label, la[0].cards[0].time], ['2026-11-23', 'MON, NOV 23', '7:30 PM PT']);
  const lon = groupActivity(rows, LON);
  assertEquals([lon[0].date, lon[0].label, lon[0].cards[0].time], ['2026-11-24', 'TUE, NOV 24', '3:30 AM GMT']);
  const kol = groupActivity(rows, KOL);
  assertEquals(kol[0].cards[0].time, '9:00 AM GMT+5:30');
});

Deno.test('D. the Draft section of Trade history names the draft\'s day on the phone\'s calendar; weeks stay the market\'s', () => {
  const ledger = [
    { user_id: 'u1', kind: 'draft', action: 'buy', symbol: 'AAPL', quantity: 1, price: 10, total_value: 10, occurred_at: '2026-11-02T01:30:00Z' }, // Sun Nov 1 8:30 PM ET
    { user_id: 'u1', kind: 'trade', action: 'buy', symbol: 'MSFT', quantity: 1, price: 10, total_value: 10, occurred_at: '2026-11-04T15:00:00Z' },
  ] as never;
  const ny = groupHistory(historyItems(ledger, 'u1', 'all', NY), '2026-11-04', NY);
  const lon = groupHistory(historyItems(ledger, 'u1', 'all', LON), '2026-11-04', LON);
  assertEquals(ny.find((s) => s.key === 'draft')!.title, 'Draft · Nov 1');
  assertEquals(lon.find((s) => s.key === 'draft')!.title, 'Draft · Nov 2', 'London reads the next day');
  // The week the trade belongs to is the market's: the same section key in both zones.
  assertEquals(ny.filter((s) => s.key.startsWith('week:')).map((s) => s.key), lon.filter((s) => s.key.startsWith('week:')).map((s) => s.key));
  const item = historyItems(ledger, 'u1', 'buys', LA).find((i) => i.kind === 'trade')!;
  assertEquals(item.timeLabel, 'Wed 7:00 AM PT');
});

Deno.test('D. "now" is on the PHONE\'s date too: London on Tuesday 1:00 AM (Monday 8:00 PM in New York) still calls a 9:00 AM draft that morning "Today"', () => {
  const now = Date.parse('2026-12-08T01:00:00Z'); // Tue Dec 8 1:00 AM London = Mon Dec 7 8:00 PM ET
  const draft = Date.parse('2026-12-08T09:00:00Z'); // Tue Dec 8 9:00 AM London = 4:00 AM ET
  assertEquals(localDayDiff(draft, now, LON), 0, 'both instants are Tuesday in London; only NEW YORK still has Monday for "now"');
  assertEquals(localDayWord(draft, now, LON), 'Today');
  assertEquals(deadlineLabel(draft, now, LON), '9:00 AM GMT today');
  assertEquals(pickerLine(draft, now, LON).value, 'Today · 9:00 AM GMT');
  // New York reads the same two instants a day apart: that is NY's calendar, not the phone's.
  assertEquals(localDayDiff(draft, now, NY), 1);
});

Deno.test('D. far west: Honolulu on Monday 10:00 PM (New York is already Tuesday 3:00 AM) keeps "Today" and "Tomorrow" on Honolulu\'s dates', () => {
  const now = Date.parse('2026-12-08T08:00:00Z'); // Mon Dec 7 10:00 PM HST = Tue Dec 8 3:00 AM ET
  const lateTonight = Date.parse('2026-12-08T09:30:00Z'); // Mon Dec 7 11:30 PM HST
  const tomorrowMorning = Date.parse('2026-12-08T18:00:00Z'); // Tue Dec 8 8:00 AM HST
  assertEquals(localDayDiff(lateTonight, now, HNL), 0);
  assertEquals(localDayWord(lateTonight, now, HNL), 'Today');
  assertEquals(deadlineLabel(lateTonight, now, HNL), '11:30 PM HT today');
  assertEquals(pickerLine(lateTonight, now, HNL).value, 'Today · 11:30 PM HT');
  assertEquals(localDayDiff(tomorrowMorning, now, HNL), 1);
  assertEquals(localDayWord(tomorrowMorning, now, HNL), 'Tomorrow');
  assertEquals(deadlineLabel(tomorrowMorning, now, HNL), '8:00 AM HT tomorrow');
  // New York is already on Tuesday at `now`, so it would put Honolulu's "tomorrow morning" on the same day as now.
  assertEquals(localDayDiff(tomorrowMorning, now, NY), 0);
});

// ── E. Hermes ──────────────────────────────────────────────────────────────

Deno.test('E. a runtime that tags the hour or minute as "literal" (the Hermes gap) is refused, never read as 0', () => {
  const Real = Intl.DateTimeFormat;
  const broken = (drop: string) => {
    // deno-lint-ignore no-explicit-any
    (Intl as any).DateTimeFormat = class {
      // deno-lint-ignore no-unused-vars
      constructor(_l?: unknown, _o?: unknown) {}
      formatToParts() {
        return [
          { type: 'month', value: '10' }, { type: 'literal', value: '/' }, { type: 'day', value: '03' }, { type: 'literal', value: '/' },
          { type: 'year', value: '2026' },
          { type: drop === 'hour' ? 'literal' : 'hour', value: '07' }, { type: drop === 'minute' ? 'literal' : 'minute', value: '00' },
        ];
      }
      format() { return ''; }
    };
  };
  try {
    broken('hour');
    assertEquals(zonedParts('2026-10-03T23:00:00Z', 'Hermes/NoHour'), null);
    assertEquals(formatLocalTime('2026-10-03T23:00:00Z', 'Hermes/NoHour'), null, 'no time at all, never "12:00 AM"');
    broken('minute');
    assertEquals(zonedParts('2026-10-03T23:00:00Z', 'Hermes/NoMinute'), null);
  } finally {
    Intl.DateTimeFormat = Real;
  }
  assertEquals(zonedParts('2026-10-03T23:00:00Z', NY)?.hour, 19);
});

Deno.test('E. an engine that writes midnight as hour "24" under h23 is read as 0, not 24', () => {
  const Real = Intl.DateTimeFormat;
  try {
    // deno-lint-ignore no-explicit-any
    (Intl as any).DateTimeFormat = class {
      // deno-lint-ignore no-unused-vars
      constructor(_l?: unknown, _o?: unknown) {}
      formatToParts() {
        return [{ type: 'month', value: '10' }, { type: 'day', value: '03' }, { type: 'year', value: '2026' }, { type: 'hour', value: '24' }, { type: 'minute', value: '05' }];
      }
    };
    assertEquals(zonedParts('2026-10-03T04:05:00Z', 'Hermes/Midnight24')?.hour, 0);
    assertEquals(formatLocalTime('2026-10-03T04:05:00Z', 'Hermes/Midnight24'), '12:05 AM GMT-4', 'hour 0 reads 12 AM, with the offset label of an unlisted zone');
  } finally {
    Intl.DateTimeFormat = Real;
  }
});

Deno.test('E. a part that is not a number, or out of range, is refused', () => {
  const Real = Intl.DateTimeFormat;
  try {
    // deno-lint-ignore no-explicit-any
    (Intl as any).DateTimeFormat = class {
      // deno-lint-ignore no-unused-vars
      constructor(_l?: unknown, _o?: unknown) {}
      formatToParts() {
        return [{ type: 'month', value: '10' }, { type: 'day', value: '03' }, { type: 'year', value: '2026' }, { type: 'hour', value: 'PM' }, { type: 'minute', value: '00' }];
      }
    };
    assertEquals(zonedParts('2026-10-03T23:00:00Z', 'Hermes/BadHour'), null);
    // deno-lint-ignore no-explicit-any
    (Intl as any).DateTimeFormat = class {
      // deno-lint-ignore no-unused-vars
      constructor(_l?: unknown, _o?: unknown) {}
      formatToParts() {
        return [{ type: 'month', value: '13' }, { type: 'day', value: '03' }, { type: 'year', value: '2026' }, { type: 'hour', value: '07' }, { type: 'minute', value: '00' }];
      }
    };
    assertEquals(zonedParts('2026-10-03T23:00:00Z', 'Hermes/BadMonth'), null);
  } finally {
    Intl.DateTimeFormat = Real;
  }
});

Deno.test('E. the formatter pins the h23 hour cycle (source guard: an unpinned hour is the Hermes bug)', () => {
  const src = SOURCES['lib/time/localTime.ts'];
  assert(src.includes("hourCycle: 'h23'"));
  assert(!/hour12/.test(src.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')), 'no hour12 (it maps to h12/h24 differently per engine)');
  assert(!/shortGeneric/.test(src.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')), 'the label is a table, never timeZoneName');
  assert(!/timeZoneName/.test(src.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')));
});

// ── F. keepTime ────────────────────────────────────────────────────────────

/** Greedy wrap, breaking only at a plain space (a no-break space or a word joiner never breaks). */
function wrap(text: string, width: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(' ')) {
    const next = line ? `${line} ${word}` : word;
    if (line && next.length > width) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

/** Does any wrap leave a zone label (or part of one) on a line away from its time? */
function splitsZone(text: string): boolean {
  const plain = (s: string) => s.replace(new RegExp(WORD_JOINER, 'g'), '');
  for (let width = 3; width <= 80; width++) {
    const lines = wrap(text, width);
    for (let i = 0; i < lines.length; i++) {
      const l = plain(lines[i]);
      const next = lines[i + 1] === undefined ? '' : plain(lines[i + 1]);
      if (/\d{1,2}:\d{2}$/.test(l) && /^(AM|PM)\b/.test(next)) return true; // "9:30" / "AM"
      if (/\b(AM|PM)$/.test(l) && /^(ET|CT|MT|PT|AKT|HT|GMT)/.test(next)) return true; // "9:30 AM" / "PT"
      if (/GMT$/.test(l) && /^[+-]\d/.test(next)) return true; // "GMT" / "+5:30"
      if (/GMT[+-]\d{1,2}$/.test(l) && /^:\d{2}/.test(next)) return true; // "GMT+5" / ":30"
    }
  }
  return false;
}

Deno.test('F. keepTime keeps the time, its AM/PM and EVERY label together: ET, CT, MT, PT, AKT, HT, GMT, GMT+1, GMT-3, GMT+5:30', () => {
  const labels = ['ET', 'CT', 'MT', 'PT', 'AKT', 'HT', 'GMT', 'GMT+1', 'GMT-3', 'GMT+5:30', 'GMT+5:45', 'GMT-3:30', 'GMT+12'];
  for (const label of labels) {
    const line = `Week 7 starts Mon 9:30 AM ${label}`;
    assert(splitsZone(line), `negative control: the unjoined "${label}" line DOES split`);
    assert(!splitsZone(keepTime(line)), `"${label}" must not split from its time`);
    assertEquals(keepTime(line).replace(new RegExp(WORD_JOINER, 'g'), '').replace(new RegExp(NBSP, 'g'), ' '), line, 'display only: the words are the same');
  }
});

Deno.test('F. keepTime does not touch a longer word that starts like a label, and is idempotent for GMT offsets', () => {
  assertEquals(keepTime('9:30 AM PTO'), `9:30${NBSP}AM PTO`);
  assertEquals(keepTime('9:30 AM ETF'), `9:30${NBSP}AM ETF`);
  assertEquals(keepTime('9:30 AM GMT+5:30x'), `9:30${NBSP}AM GMT+5:30x`, 'a glued-on letter is not a label, and an offset is never matched by its prefix');
  assertEquals(keepTime('9:30 AM GMT+5:305'), `9:30${NBSP}AM GMT+5:305`);
  for (const t of ['Mon 4:30 AM GMT+5:30', 'Sat, Oct 3 · 12:00 AM GMT+1', 'Mon 9:30 AM PT']) {
    const once = keepTime(t);
    assertEquals(keepTime(once), once);
  }
});

Deno.test('F. a GMT offset reads as one run: a word joiner between every glyph, so no line breaks at its sign or colon', () => {
  const s = keepTime('Mon 4:30 AM GMT+5:30');
  assert(s.includes(['G', 'M', 'T', '+', '5', ':', '3', '0'].join(WORD_JOINER)));
  assertEquals(s.replace(new RegExp(WORD_JOINER, 'g'), ''), `Mon 4:30${NBSP}AM${NBSP}GMT+5:30`);
});

Deno.test('F. the dot rule and the time rule compose on a local draft line ("Sat, Oct 3 · 4:00 PM PT", and in Kolkata)', () => {
  for (const z of ALL) {
    const line = keepDots(keepTime(`Draft · ${formatLocalWhen('2026-10-03T23:00:00Z', z)!}`));
    assert(!splitsZone(line), z);
  }
});

// ── G. the picker's floor ──────────────────────────────────────────────────

Deno.test('G. the earliest time is an hour out on a quarter hour: an INSTANT, the same moment in every zone', () => {
  const now = Date.parse('2026-12-05T18:07:30Z');
  const earliest = earliestDraftMs(now);
  assertEquals(new Date(earliest).toISOString(), '2026-12-05T19:15:00.000Z');
  assert(earliest - now >= 3_600_000);
  assert(earliest - now < 3_600_000 + DRAFT_TIME_STEP_MINUTES * 60_000);
  for (const z of ALL) assert(onDraftGrid(earliest), z);
});

Deno.test('G. the wheel\'s local quarter hour is a UTC quarter hour in every zone (the grid holds in Kolkata, :30, and Kathmandu, :45)', () => {
  const t = Date.parse('2026-12-05T19:15:00Z');
  for (const z of [...ALL, 'Asia/Kathmandu', 'Australia/Adelaide', 'America/St_Johns']) {
    const p = zonedParts(t, z)!;
    assert(p.minute % 15 === 0, `${z} minute ${p.minute}`);
    assert(onDraftGrid(t));
  }
});

Deno.test('G. the picker line names the phone\'s day and zone, and says whether it is the earliest', () => {
  const now = Date.parse('2026-12-05T18:07:30Z'); // 10:07 AM PT, 1:07 PM ET
  const earliest = earliestDraftMs(now);
  assertEquals(pickerLine(earliest, now, LA), { value: 'Today · 11:15 AM PT', earliest: true });
  assertEquals(pickerLine(earliest, now, NY), { value: 'Today · 2:15 PM ET', earliest: true });
  assertEquals(pickerLine(earliest, now, KOL), { value: 'Tomorrow · 12:45 AM GMT+5:30', earliest: true }, 'Kolkata is already on the next day');
  assertEquals(pickerLine(earliest + 15 * 60_000, now, LA), { value: 'Today · 11:30 AM PT', earliest: false });
  assertEquals(pickerLine(earliest + 24 * 3_600_000, now, LA), { value: 'Tomorrow · 11:15 AM PT', earliest: false });
  assertEquals(pickerLine(earliest + 48 * 3_600_000, now, LA), { value: 'Mon, Dec 7 · 11:15 AM PT', earliest: false });
});

Deno.test('G. a time below the floor is lifted to the floor on the instant, whatever zone the wheel is in', () => {
  const now = Date.parse('2026-12-05T18:07:30Z');
  const earliest = earliestDraftMs(now);
  // The wheel (in any zone) hands back an instant. One a quarter hour too early is shown, and saved, as the earliest.
  assertEquals(shownDraftTime(new Date(earliest - 15 * 60_000), now).getTime(), earliest);
  assertEquals(shownDraftTime(new Date(earliest), now).getTime(), earliest);
  assertEquals(shownDraftTime(new Date(earliest + 15 * 60_000), now).getTime(), earliest + 15 * 60_000);
  const step = draftTimeSheet(new Date(earliest - 60_000), { type: 'confirm', nowMs: now });
  assertEquals(step.write.kind === 'time' && step.write.date.getTime(), earliest);
});

Deno.test('G. no refusal copy says ET (the server\'s three draft-time refusals, and the sheet\'s own words)', () => {
  for (const m of ['draft_time_locked', 'draft_time_too_soon', 'draft_time_invalid']) {
    const line = draftTimeRefusal({ message: m });
    assert(line !== null && !/\bET\b|\bEST\b|\bEDT\b|Eastern/.test(line), `${m}: ${line}`);
  }
  assertEquals(draftTimeRefusal({ message: 'draft_time_too_soon' }), 'Pick a time at least an hour from now.');
  const sheet = SOURCES['components/game/DraftDateSheet.tsx'];
  assert(!/America\/New_York|\bET\b/.test(sheet.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')), 'the sheet no longer names ET or New York');
  assert(!stripComments(sheet).includes('timeZoneName'), 'the wheel works in the device zone natively: no re-projection');
});

// ── H. every converted call site ───────────────────────────────────────────

const STARTS = '2026-10-03T23:00:00Z'; // Sat Oct 3, 7:00 PM ET

Deno.test('H. draft time: the card, the countdown, the tag, the deadline, the postponed line, the lobby, join and create (Pacific / Eastern / London / Kolkata)', () => {
  const tMs = Date.parse(STARTS);
  const now = tMs - 3 * 3_600_000;
  assertEquals(timeLabel(tMs, LA), '4:00 PM PT');
  assertEquals(whenLabel(tMs, LA), 'Sat, Oct 3 · 4:00 PM PT');
  assertEquals(whenLabel(tMs, NY), 'Sat, Oct 3 · 7:00 PM ET');
  assertEquals(whenLabel(tMs, LON), 'Sun, Oct 4 · 12:00 AM GMT+1');
  assertEquals(whenLabel(tMs, KOL), 'Sun, Oct 4 · 4:30 AM GMT+5:30');
  assertEquals(dayWord(tMs, now, LA), 'Today');
  assertEquals(countdownCopy('scheduled', STARTS, now, LA).lines, ['Sat, Oct 3 · 4:00 PM PT']);
  assertEquals(countdownCopy('room_open', STARTS, now, KOL).lines, ['Sun, Oct 4 · 4:30 AM GMT+5:30']);
  assertEquals(leagueCountdownCopy('scheduled', STARTS, now, LA).tag, 'Draft · Sat, Oct 3 · 4:00 PM PT');
  assertEquals(leagueCountdownCopy('room_open', STARTS, now, LA).tag, 'Draft room open · 4:00 PM PT');
  assertEquals(deadlineCopy(STARTS, now, LA).line, 'The draft starts at 4:00 PM PT.');
  assertEquals(draftDateTimeLabel(STARTS, LA), 'Sat, Oct 3 · 4:00 PM PT');
  assertEquals(draftDateTimeLabel(STARTS, NY), 'Sat, Oct 3 · 7:00 PM ET');
  assertEquals(orderAtLabel(tMs - 3_600_000, LA), 'Sat 3:00 PM PT');
  assertEquals(orderAtLabel(tMs - 3_600_000, NY), 'Sat 6:00 PM ET');
  assertEquals(orderAtLabel(tMs - 3_600_000, KOL), 'Sun 3:30 AM GMT+5:30');
});

Deno.test('H. the deadline names its day, today included (Giorgio 2026-11-11, board #403 (b) B), by the phone\'s date and zone', () => {
  const at = Date.parse('2026-11-16T23:30:00Z'); // Mon 6:30 PM ET, 3:30 PM PT
  assertEquals(deadlineLabel(at, Date.parse('2026-11-16T15:00:00Z'), NY), '6:30 PM ET today');
  assertEquals(deadlineLabel(at, Date.parse('2026-11-15T15:00:00Z'), NY), '6:30 PM ET tomorrow');
  assertEquals(deadlineLabel(at, Date.parse('2026-11-10T15:00:00Z'), NY), '6:30 PM ET on Mon, Nov 16');
  assertEquals(deadlineLabel(at, Date.parse('2026-11-16T15:00:00Z'), LA), '3:30 PM PT today');
  // London is already on Tuesday at that moment: "tomorrow" there, "today" in New York.
  assertEquals(deadlineLabel(Date.parse('2026-11-17T01:00:00Z'), Date.parse('2026-11-16T15:00:00Z'), LON), '1:00 AM GMT tomorrow');
  assertEquals(deadlineLabel(Date.parse('2026-11-17T01:00:00Z'), Date.parse('2026-11-16T15:00:00Z'), NY), '8:00 PM ET today');
});

Deno.test('H. the market\'s own times, in the phone\'s zone: ends, resumes, week starts, season starts, next open', () => {
  const fri = '2026-11-20T21:00:00Z'; // Fri 4:00 PM ET
  const mon = '2026-11-23T14:30:00Z'; // Mon 9:30 AM ET (EST)
  assertEquals(endsAtLabel(fri, NY), 'Ends Fri 4:00 PM ET');
  assertEquals(endsAtLabel(fri, LA), 'Ends Fri 1:00 PM PT');
  assertEquals(endsAtLabel(fri, HNL), 'Ends Fri 11:00 AM HT');
  assertEquals(endsAtLabel(fri, KOL), 'Ends Sat 2:30 AM GMT+5:30', 'Saturday in Kolkata: the weekday follows the phone');
  assertEquals(marketResumesAt(mon, NY), 'Resumes Mon 9:30 AM ET');
  assertEquals(marketResumesAt(mon, LA), 'Resumes Mon 6:30 AM PT');
  assertEquals(marketResumesAt(null, LA), '');
  assertEquals(marketResumesAt('x', LA), '');
  assertEquals(nextWeekStartsLabel(7, mon, LA), 'Week 7 starts Mon 6:30 AM PT');
  assertEquals(nextWeekStartsLabel(7, null, LA), 'Week 7 starts soon');
  assertEquals(preSeasonStartsLabel(mon, DEN), 'Season starts Mon 7:30 AM MT');
  assertEquals(preSeasonStartsLabel(null, DEN), 'Season starts soon');
  assertEquals(marketOpensLabel(mon, LA), 'Mon 6:30 AM PT');
  assertEquals(marketOpensLabel(mon, NY), 'Mon 9:30 AM ET');
  assertEquals(marketOpensLabel(mon, LON), 'Mon 2:30 PM GMT');
});

Deno.test('H. an Eastern phone reads every market word exactly as before (nothing changed for New York)', () => {
  assertEquals(marketOpensLabel('2026-10-05T13:30:00Z', NY), 'Mon 9:30 AM ET');
  assertEquals(endsAtLabel('2026-09-25T20:00:00Z', NY), 'Ends Fri 4:00 PM ET');
  assertEquals(nextWeekStartsLabel(1, '2026-09-28T13:30:00Z', NY), 'Week 1 starts Mon 9:30 AM ET');
  assertEquals(whenLabel(Date.parse('2026-10-03T23:00:00Z'), NY), 'Sat, Oct 3 · 7:00 PM ET');
});

Deno.test('H. claims: "fills Mon 6:30 AM PT" from the run instant, or the calendar open, in the phone\'s zone', () => {
  const cal = [{ sessionDate: '2026-11-23', openEt: '09:30:00', closeEt: '16:00:00' }] as never;
  assertEquals(fillLabel('2026-11-23', cal, null, NY, EARLY), 'Mon 9:30 AM ET');
  assertEquals(fillLabel('2026-11-23', cal, null, LA, EARLY), 'Mon 6:30 AM PT');
  assertEquals(fillLabel('2026-11-23', cal, null, KOL, EARLY), 'Mon 8:00 PM GMT+5:30');
  assertEquals(fillLabel('2026-11-23', [], nx('2026-11-23T14:30:00Z'), LA, EARLY), 'Mon 6:30 AM PT');
  assertEquals(fillLabel('2026-11-23', [], nx('2026-11-24T14:30:00Z'), LA, EARLY), null, 'a next open on another run date is not this claim\'s');
  assertEquals(fillLabel('2026-11-23', [], null, LA, EARLY), null);
  assertEquals(fillLabel('garbage', cal, null, LA, EARLY), null);
  const claim = { symbol: 'AMGN', sellSymbol: null, runDate: '2026-11-23' } as unknown as PendingClaim;
  assertEquals(claimedLine(claim, cal, null, LA, EARLY), 'Claimed · fills Mon 6:30 AM PT');
  assertEquals(claimedLine(claim, [], null, LA, EARLY), 'Claimed');
});

Deno.test('H. the league sheet chip: "Draft Sat 4:00 PM PT" (no ET suffix glued on)', () => {
  const l = { id: 'L', name: 'N', seasonPhase: 'pre_draft', marketOpen: false, rank: null, rankCount: null, wins: 0, losses: 0, ties: 0, currentWeek: 0, numWeeks: 14, playoffTeams: 4, isChampion: false, draftDate: STARTS, leagueType: 'season' } as unknown as SheetLeague;
  assertEquals(chipLabelFor(l, NY), 'Draft Sat 7:00 PM ET');
  assertEquals(chipLabelFor(l, LA), 'Draft Sat 4:00 PM PT');
  assertEquals(chipLabelFor(l, LON), 'Draft Sun 12:00 AM GMT+1');
});

Deno.test('H. renewal: the nudge unlock time and the asked/nudged dates, in the phone\'s zone', () => {
  const last = '2026-11-16T03:00:00Z'; // Sun Nov 15, 10:00 PM ET
  const now = new Date('2026-11-16T15:00:00Z');
  assertEquals(nudgeWindow({ lastNudgedAt: last, now, zone: NY }).unlocksLine, 'You can nudge again tomorrow at 10:00 PM ET.');
  assertEquals(nudgeWindow({ lastNudgedAt: last, now, zone: LA }).unlocksLine, 'You can nudge again tomorrow at 7:00 PM PT.');
  assertEquals(nudgeWindow({ lastNudgedAt: null, now, zone: LA }), { enabled: true, unlocksLine: null });
  assertEquals(askedLine(last, NY), 'Asked Sun, Nov 15.');
  assertEquals(askedLine(last, LON), 'Asked Mon, Nov 16.');
  assertEquals(nudgedLine(last, LA), 'Nudged Sun, Nov 15.');
});

// ── I. source guards ───────────────────────────────────────────────────────


/** The files that print or build a time a player reads: each must take the phone's zone and never name New York or ET. */
const DISPLAY_FILES = [
  'lib/game/autoStart.ts', 'lib/game/leaveLeague.ts', 'lib/game/renewal.ts', 'lib/game/draftComplete.ts', 'lib/game/useDraftAutoStart.ts',
  'lib/home/homeCopy.ts', 'lib/home/draftCountdown.ts', 'lib/money/marketOpensLabel.ts', 'lib/money/tradeHistory.ts', 'lib/money/preDraftPortfolio.ts',
  'lib/shell/leagueSheet.ts', 'lib/claims/claims.ts', 'lib/activity/activity.ts', 'lib/join/joinPreview.ts', 'components/game/DraftDateSheet.tsx',
];

Deno.test('I. no display file reads New York or prints a literal ET / EST / EDT: the zone comes from the phone', () => {
  for (const f of DISPLAY_FILES) {
    const code = stripComments(SOURCES[f]);
    // homeCopy.ts keeps marketClosedAt: "at Friday's close" names the market's SESSION day (a trading day, not a clock time).
    const allowNy = f === 'lib/home/homeCopy.ts' ? code.replace(/export function marketClosedAt[\s\S]*?\n}\n/, '') : code;
    assert(!/America\/New_York/.test(allowNy), `${f} names New York`);
    assert(!/[`'"] ?ET[`'" .,)]|\bET\}|\bET`|[ `]ET\.`/.test(code.replace(/ETF/g, '')), `${f} prints a literal ET`);
    assert(!/\bE[SD]T\b/.test(code), `${f} prints EST/EDT`);
  }
});

Deno.test('I. every screen that prints a time reads the phone\'s zone (useDeviceTimeZone) or is handed it', () => {
  const READS = [
    'app/(tabs)/index.tsx', 'app/(tabs)/matchup.tsx', 'app/create-league.tsx', 'app/league-settings.tsx', 'app/join-league.tsx',
    'components/game/ActivityList.tsx', 'components/game/DraftLobby.tsx', 'components/game/MatchupRoster.tsx', 'components/game/RenewalRoster.tsx',
    'components/game/DraftRoom.tsx', 'components/game/DraftDateSheet.tsx', 'components/money/PortfolioScreen.tsx', 'components/money/PlayerPortfolioScreen.tsx',
    'components/money/StockSheetBody.tsx', 'components/money/TradeHistoryScreen.tsx', 'components/stocks/ClaimsList.tsx', 'components/shell/LeagueSheetRow.tsx',
    'components/crests/CrestSheet.tsx', 'lib/game/useDraftAutoStart.ts', 'lib/claims/useClaimRows.ts',
  ];
  for (const f of READS) {
    const code = stripComments(SOURCES[f]);
    assert(/useDeviceTimeZone\(\)/.test(code), `${f} does not read the phone's zone`);
  }
  assert(/readDeviceTimeZone\(\)/.test(stripComments(SOURCES['lib/money/useTradeSubmit.ts'])), 'the trade review reads the zone at the outcome');
});

Deno.test('I. the call sites pass the zone through (the words each screen prints)', () => {
  const has = (f: string, needle: string) => assert(stripComments(SOURCES[f]).includes(needle), `${f}: ${needle}`);
  has('app/(tabs)/index.tsx', 'endsAtLabel(phase.weekEnd, zone)');
  has('app/(tabs)/index.tsx', 'marketResumesAt(phase.resumesAt, zone)');
  has('app/(tabs)/index.tsx', 'nextWeekStartsLabel(week + 1, phase.nextStart, zone)');
  has('app/(tabs)/index.tsx', 'preSeasonStartsLabel(phase.seasonStartsAt, zone)');
  has('app/(tabs)/matchup.tsx', 'weekOpensTime(startsAt, zone)');
  has('app/(tabs)/matchup.tsx', 'preSeasonStartsLabel(startsAt, zone)');
  has('app/(tabs)/league.tsx', 'deadlineCopy(ds.startsAt, serverNow, zone)');
  has('app/(tabs)/league.tsx', 'leagueCountdownCopy(view.countdown, ds.startsAt, serverNow, zone)');
  has('components/home/PreDraftCard.tsx', 'whenLabel(new Date(startsAt).getTime(), zone)');
  has('components/home/PreDraftCard.tsx', 'countdownCopy(view.countdown, startsAt, serverNow, zone)');
  has('components/game/DraftDateSheet.tsx', 'pickerLine(shown, nowMs, zone)');
  has('components/money/TradeHistoryScreen.tsx', 'historyItems(ledger.ledger.activity, callerId, filter, zone)');
  has('components/stocks/ClaimsList.tsx', 'fillLabel(runDate, marketCalendar, rows.market, zone, rows.now)');
  has('components/shell/LeagueSheetRow.tsx', 'chipLabelFor(league, zone)');
  has('components/game/ActivityList.tsx', 'groupActivity(activity.rows, zone)');
  has('lib/game/useDraftAutoStart.ts', 'deadlineLabel(roomOpensAtMs(ds.startsAt), serverNow, zone)');
  has('lib/money/reviewMachine.ts', 'marketOpensLabel(o.nextOpenAt ?? null, event.zone)');
});

Deno.test('I. the logic stays on New York: marketHours, marketWeek and etParts are untouched by the formatter', () => {
  for (const f of ['lib/marketHours.ts', 'lib/time/marketWeek.ts', 'lib/time/etParts.ts']) {
    assert(/America\/New_York/.test(SOURCES[f]), `${f} still computes in New York`);
    assert(!/localTime|useDeviceTimeZone/.test(SOURCES[f]), `${f} must not read the phone's zone`);
  }
  for (const f of ['lib/time/localTime.ts', 'lib/time/deviceZone.ts']) {
    assert(!/marketHours|marketWeek/.test(stripComments(SOURCES[f])), `${f} is display only`);
  }
});

Deno.test('I. only the hook reads the device; the formatter takes the zone in', () => {
  const fmt = stripComments(SOURCES['lib/time/localTime.ts']);
  assert(!/resolvedOptions|expo-localization|useDeviceTimeZone|AppState/.test(fmt), 'localTime.ts never reads the device');
  const hook = stripComments(SOURCES['lib/time/useDeviceTimeZone.ts']);
  assert(/getCalendars\(\)/.test(hook) && /resolvedOptions\(\)\.timeZone/.test(hook), 'calendar zone first, Intl as the cross-check');
  assert(/AppState\.addEventListener\('change'/.test(hook) && /s === 'active'/.test(hook), 're-read when the app returns to the foreground');
});

Deno.test('I. a session\'s day name stays the MARKET\'s day in every zone (Giorgio, 2026-12-06: "keep the market\'s day")', () => {
  // 8:30 PM ET Friday is already Saturday in UTC, London and Tokyo; the lines still say Friday.
  assertEquals(marketClosedAt('2026-11-21T01:30:00Z'), "at Friday's close");
  assertEquals(shortWeekdayEt('2026-11-21T01:30:00Z'), 'Fri');
  const home = stripComments(SOURCES['lib/home/homeCopy.ts']).match(/export function marketClosedAt[\s\S]*?\n}\n/)?.[0] ?? '';
  const row = stripComments(SOURCES['lib/stocks/rowQuotes.ts']).match(/export function shortWeekdayEt[\s\S]*?\n}\n/)?.[0] ?? '';
  for (const [name, body] of [['marketClosedAt', home], ['shortWeekdayEt', row]]) {
    assert(body.length > 0, `${name} found`);
    assert(/timeZone: 'America\/New_York'/.test(body), `${name} names the weekday in New York`);
    assert(!/zone|useDeviceTimeZone|formatLocal/.test(body.replace(/timeZone: 'America\/New_York'/, '')), `${name} takes no zone and never reads the phone's`);
  }
});

// ── J. the device zone ─────────────────────────────────────────────────────

Deno.test('J. the calendar zone wins; Intl is the cross-check and the fallback; neither gives the market zone', () => {
  assertEquals(pickDeviceZone(LA, LA), { zone: LA, source: 'calendar', disagree: false });
  assertEquals(pickDeviceZone(LA, NY), { zone: LA, source: 'calendar', disagree: true });
  assertEquals(pickDeviceZone(null, LON), { zone: LON, source: 'intl', disagree: false });
  assertEquals(pickDeviceZone('Not/AZone', KOL), { zone: KOL, source: 'intl', disagree: false });
  assertEquals(pickDeviceZone(undefined, undefined), { zone: NY, source: 'fallback', disagree: false });
  assertEquals(pickDeviceZone('', 'Bad/Zone'), { zone: NY, source: 'fallback', disagree: false });
  assertNotEquals(pickDeviceZone(LA, NY).zone, NY);
});

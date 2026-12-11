// claim-picture-hours (hours plan, workstream 4, item 8): the Stocks walkthrough's claim picture says when a claim would fill:
// the next opening on the server's calendar, in the phone's zone. It typed "fills Mon 9:30 AM ET".
import { assert, assertEquals } from 'jsr:@std/assert';

import { marketOpensLabel } from '../lib/money/marketOpensLabel.ts';
import { etWallClockToUtcIso, nextOpening } from '../lib/time/marketWeek.ts';
import { calendarFor, instantsAround, marketAt } from './hours-fixtures.ts';

const regular = calendarFor('regular');
const extended = calendarFor('extended');
const at = (d: string, t: string) => new Date(etWallClockToUtcIso(d, `${t}:00`)!);

Deno.test('the next opening is the one the server\'s market row names, whenever the market is closed', () => {
  for (const calendar of [regular, extended]) {
    for (const now of instantsAround(calendar)) {
      const row = marketAt(calendar, now);
      if (row.status === 'closed') assertEquals(nextOpening(now, calendar), row.next_open_at, now.toISOString());
    }
  }
});

Deno.test('what the picture reads, in three zones, today and on the longer hours', () => {
  const friday = at('2026-12-04', '20:30');
  const read = (calendar: typeof regular, zone: string, now = friday) => marketOpensLabel(nextOpening(now, calendar), zone);
  assertEquals(read(regular, 'America/Los_Angeles'), 'Mon 6:30 AM PT');
  assertEquals(read(regular, 'America/New_York'), 'Mon 9:30 AM ET', 'the old typed words, now only where they are true');
  assertEquals(read(extended, 'America/Los_Angeles'), 'Sun 6:00 PM PT');
  assertEquals(read(extended, 'Asia/Tokyo'), 'Mon 11:00 AM GMT+9');
  assertEquals(read(regular, 'America/Los_Angeles', at('2027-01-15', '17:00')), 'Tue 6:30 AM PT', 'a holiday Monday');
});

Deno.test('an unknown next day is unknown: never skipped past to a later one', () => {
  const now = at('2026-12-04', '20:30');
  const blind = regular.map((s) => (s.sessionDate === '2026-12-07' ? { ...s, opensAt: null } : s));
  assertEquals(nextOpening(now, blind), null);
  const oldGap = regular.map((s) => (s.sessionDate === '2026-12-01' ? { ...s, opensAt: null } : s));
  assertEquals(nextOpening(now, oldGap), etWallClockToUtcIso('2026-12-07', '09:30:00'), 'a day already past blocks nothing');
  assertEquals(nextOpening(now, []), null);
  assertEquals(nextOpening(at('2027-03-26', '12:00'), regular), null, 'past the calendar');
});

Deno.test('wiring: the picture reads the calendar and types no time; unknown leaves the row without one', () => {
  const src = Deno.readTextFileSync(new URL('../components/game/WalkthroughVisuals.tsx', import.meta.url));
  assert(src.includes('marketOpensLabel(nextOpening(serverNow(market), marketCalendar), zone)'));
  assert(src.includes('if (!opens) return null;'));
  assertEquals((src.match(/right=\{<ClaimFills \/>\}/g) ?? []).length, 1, 'the one row every claim is drawn with');
  assert(!/\d{1,2}:\d{2} [AP]M/.test(src), 'no typed clock time');
});

// Design Lead, 2026-12-08: the picture drew the claim's "+" in the warning tone, from before the app had a claim colour.
Deno.test('the picture\'s "+" is the claim colour, as the "+" on the Stocks list is (claim and drop pictures share it)', () => {
  const src = Deno.readTextFileSync(new URL('../components/game/WalkthroughVisuals.tsx', import.meta.url));
  assert(src.includes('const claimPlus = <Dot bg={colors.claim} ink={colors.onClaim} glyph="+" />;'));
  assert(!src.includes('warnText'), 'no stand-in tone left');
  assertEquals((src.match(/lead=\{claimPlus\}/g) ?? []).length, 3, 'the claim rows and the two drop pictures\' add');
});

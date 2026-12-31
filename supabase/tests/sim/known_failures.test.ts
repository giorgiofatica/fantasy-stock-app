/** The known list names those failures and nothing near them; the simulated calendar's odd days. */
import { assertEquals } from 'jsr:@std/assert';
import { type Known, KNOWN, markKnown } from './known_failures.ts';
import type { Violation } from './rubric_checks.ts';
import { closeEt, isSession, useRealCalendar } from './market_days.ts';
import { sessionBounds } from './price_world.ts';

const OPEN = Date.parse('2027-01-06T02:00:00Z'), MIN = 60_000;
const tape = { sessionAt: (t: number) => (t >= OPEN && t < OPEN + 23 * 60 * MIN ? { open: OPEN } : null) };
const v = (rule: string, found: string, at?: number, what = 'x', expected = 'y'): Violation => ({ rule, what, expected, found, at });
const marks = (list: Known[], ...vs: Violation[]) => { markKnown(vs, tape, list); return vs.map((x) => x.known); };

Deno.test('known failures: a game that waited for its opening prices and was scored with the next week, and nothing near it', () => {
  const end = Date.parse('2027-01-08T21:00:00Z'), late = "Week 1's matchup was scored a week late.";
  const one = (over: Partial<Violation> = {}): Violation => ({ ...v('W3', 'scored at 2027-01-15T21:15:00.000Z', end, late), league: 'L', week: 1, ...over });
  const is = (x: Violation, openedLate = true) => { markKnown([x], { ...tape, openedLate: (l, w) => openedLate && l === 'L' && w === 1 }); return x.known; };
  assertEquals(is(one()), 'W3-opening-prices');
  assertEquals([is(one(), false), is(one({ week: 2 })), is(one({ league: 'M' })), is(one({ found: 'never scored' })), is(one({ found: 'scored at 2027-01-22T21:15:00.000Z' })),
    is(one({ what: "Week 1's closing prices were not saved by the first week-end run that could read them." })), is(one({ rule: 'W1' }))], Array(7).fill(undefined));
});

Deno.test('known failures: a claim that ends for want of a price would be news again', () => {
  assertEquals(marks(KNOWN, v('C6', 'failed: no_price', OPEN + 3 * MIN), v('O4', 'refused: claims_processing', OPEN + 5 * MIN)), [undefined, undefined]);
});

Deno.test('known failures: an entry names what it describes and nothing near it', () => {
  const entry: Known = { id: 'x', name: 'x', is: (f, t) => f.rule === 'C6' && f.at !== undefined && t.sessionAt(f.at) !== null };
  assertEquals(marks([entry], v('C6', 'y', OPEN), v('C6', 'y', OPEN - MIN), v('C2', 'y', OPEN), v('C6', 'y')), ['x', undefined, undefined, undefined]);
});

Deno.test('market days: every weekday trades in full, until a play puts the real calendar in force', () => {
  const days = ['2027-02-15', '2027-03-26', '2027-11-25', '2027-11-26', '2027-11-27'];
  assertEquals(days.map(isSession), [true, true, true, true, false]);
  try {
    useRealCalendar(true);
    assertEquals(days.map(isSession), [false, false, false, true, false]);
    assertEquals(closeEt('2027-11-26'), '13:00');
    assertEquals(new Date(sessionBounds('2027-11-26').lastMinute).toISOString(), '2027-11-26T17:59:00.000Z');
  } finally { useRealCalendar(false); }
  assertEquals(closeEt('2027-11-26'), '16:00');
});

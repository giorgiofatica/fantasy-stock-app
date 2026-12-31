/** The known list of the 23-hour day names those failures and nothing near them; the simulated calendar's odd days. */
import { assertEquals } from 'jsr:@std/assert';
import { type Known, KNOWN, markKnown } from './known_failures.ts';
import type { Violation } from './rubric_checks.ts';
import { closeEt, isSession, useRealCalendar } from './market_days.ts';
import { sessionBounds } from './price_world.ts';

const OPEN = Date.parse('2027-01-06T02:00:00Z'), MIN = 60_000;
const tape = { sessionAt: (t: number) => (t >= OPEN && t < OPEN + 23 * 60 * MIN ? { open: OPEN } : null) };
const v = (rule: string, found: string, at?: number, what = 'x', expected = 'y'): Violation => ({ rule, what, expected, found, at });
const marks = (list: Known[], ...vs: Violation[]) => { markKnown(vs, tape, list); return vs.map((x) => x.known); };

Deno.test('known failures: none today, so a claim that ends for want of a price would be news again', () => {
  assertEquals(KNOWN, []);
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

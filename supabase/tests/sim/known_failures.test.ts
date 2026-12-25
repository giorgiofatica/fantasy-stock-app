/** The known list of the 23-hour day names those failures and nothing near them; the simulated calendar's odd days. */
import { assertEquals } from 'jsr:@std/assert';
import { markKnown } from './known_failures.ts';
import type { Violation } from './rubric_checks.ts';
import { closeEt, isSession, useRealCalendar } from './market_days.ts';
import { sessionBounds } from './price_world.ts';

const OPEN = Date.parse('2027-01-06T02:00:00Z'), MIN = 60_000;
const tape = { sessionAt: (t: number) => (t >= OPEN && t < OPEN + 23 * 60 * MIN ? { open: OPEN } : null), regularPrice: () => 151.2 };
const v = (rule: string, found: string, at?: number, what = 'x', expected = 'y'): Violation => ({ rule, what, expected, found, at });
const marks = (...vs: Violation[]) => { markKnown(vs, tape); return vs.map((x) => x.known); };

Deno.test('known failures: each is matched on its rule, its moment and its figures', () => {
  const late = '2 claims were processed long after the opening.';
  assertEquals(marks(v('C6', 'failed: no_price', OPEN + 3 * MIN), v('C6', 'failed: no_price', OPEN + 90 * MIN), v('C6', 'failed: over_budget', OPEN + 3 * MIN), v('C6', 'failed: no_price')),
    ['claims-9pm', undefined, undefined, undefined]);
  assertEquals(marks(v('C2', '3 minutes', OPEN + 3 * MIN, late), v('C2', '9 minutes', OPEN + 9 * MIN, late)), ['claims-9pm', undefined]);
  assertEquals(marks(v('O4', 'refused: claims_processing', OPEN + 5 * MIN), v('O4', 'refused: claims_processing', OPEN + 11 * MIN), v('O4', 'it went through', OPEN + 5 * MIN)), ['hold-reason', undefined, undefined]);
  const pick = "L: the auto-pick of SAA (pick 3) is not at the stock's price at that moment.";
  assertEquals(marks(v('D4', '$151.20', OPEN, pick), v('D4', '$151.21', OPEN, pick), v('D4', '$151.20', OPEN, 'L: SAA was picked twice')), ['draft-price', undefined, undefined]);
  const outage = "Week 2's matchup was scored a week late.", close = 'scored in the days after 2027-01-16T01:00:00.000Z';
  assertEquals(marks(v('W3', 'scored at 2027-01-22T21:15:00.000Z', undefined, outage, close), v('W3', 'never scored', undefined, outage, close), v('W3', 'scored at 2027-01-22T21:15:00.000Z', undefined, outage, 'scored in the days after 2027-01-09T01:00:00.000Z')), ['friday-outage', undefined, undefined]);
});

Deno.test('known failures: a situation the claims play never met is known only when claims failed for want of a price', () => {
  const never = () => v('RUN', 'it did not happen', undefined, 'This season never had a claim that ended won, which it is built to bring about.');
  assertEquals(marks(never()), [undefined]);
  assertEquals(marks(never(), v('C6', 'failed: no_price', OPEN + MIN)), ['claims-9pm', 'claims-9pm']);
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

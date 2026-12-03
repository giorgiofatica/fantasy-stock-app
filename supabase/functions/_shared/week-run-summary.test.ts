/**
 * Unit tests for ./week-run-summary.ts: a clean weekly snapshot run says what it found,
 * and 'not yet due' is a different answer from 'already complete'.
 *   deno test supabase/functions/_shared/week-run-summary.test.ts
 */
import { assertEquals, assertNotEquals, assertStrictEquals } from 'jsr:@std/assert';
import { countNotDue, newWeekRunTally, weekRunSummary } from './week-run-summary.ts';

Deno.test('countNotDue counts only not_due plans and hands the plan back unchanged', () => {
  const t = newWeekRunTally();
  const plans = [{ action: 'not_due' }, { action: 'proceed', x: 1 }, { action: 'refuse' }, { action: 'not_due' }];
  for (const p of plans) assertStrictEquals(countNotDue(t, p), p);
  assertEquals(t, { notDue: 2, complete: 0, nothingExpected: 0, scoredPast: 0 });
});

Deno.test('weekRunSummary names every count, zeros included, and the moment that was not due', () => {
  assertEquals(weekRunSummary('open', newWeekRunTally()),
    "not yet due (before the week's open): 0 league-weeks; already complete: 0 league-weeks; nothing to snapshot: 0 league-weeks; scored past weeks skipped: 0 league-weeks");
  assertEquals(weekRunSummary('close', { notDue: 1, complete: 2, nothingExpected: 1, scoredPast: 3 }),
    "not yet due (before the week's close): 1 league-week; already complete: 2 league-weeks; nothing to snapshot: 1 league-week; scored past weeks skipped: 3 league-weeks");
});

Deno.test('not yet due and already complete never read the same', () => {
  const notDue = weekRunSummary('open', { notDue: 1, complete: 0, nothingExpected: 0, scoredPast: 0 });
  const complete = weekRunSummary('open', { notDue: 0, complete: 1, nothingExpected: 0, scoredPast: 0 });
  assertNotEquals(notDue, complete);
});

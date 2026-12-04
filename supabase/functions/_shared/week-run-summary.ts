/**
 * What one firing of a weekly snapshot job found, said in its status message.
 *
 * Trading-hours switch, pull request 3 (build spec section 4b): the weekly crons
 * gain firings after the moments a longer trading window would open and close the
 * week, alongside today's, so either schedule is served with no cron edit. Most
 * firings therefore find nothing to do. "Nothing due" must be SAID, and it must be
 * a different answer from "already complete":
 *   - not yet due      the cut alone says the week's open (week start) or close
 *                      (week end) has not come. Decided from the cut, before any
 *                      ledger or snapshot read.
 *   - already complete the moment HAS come and the per-participant gate
 *                      (snapshot-week-start/plan.ts classifyCoverage,
 *                      snapshot-week-end/close.ts classifyCloseCoverage) found
 *                      every holder covered. Never "a row exists".
 *   - nothing to snapshot  due, and the gate found no holder at all.
 *   - scored past week a wholly scored week whose window no longer resolves.
 * A league-week written to, or refused, is counted by the run's own work and
 * incomplete paths, not here.
 *
 * Pure: no DB. See week-run-summary.test.ts.
 */

export interface WeekRunTally {
  notDue: number;
  complete: number;
  nothingExpected: number;
  scoredPast: number;
}

export function newWeekRunTally(): WeekRunTally {
  return { notDue: 0, complete: 0, nothingExpected: 0, scoredPast: 0 };
}

/**
 * Count a window plan's 'not_due' and hand the plan back unchanged, so it can wrap
 * the callback selectTargetWeeks already takes. Only the action is read.
 */
export function countNotDue<P extends { action: string }>(tally: WeekRunTally, plan: P): P {
  if (plan.action === 'not_due') tally.notDue++;
  return plan;
}

/**
 * The status detail for a run that ended clean. `moment` names what "due" means
 * for the job ("open" for week start, "close" for week end). Always names every
 * count, zeros included, so a reader never has to infer "not due" from silence.
 */
export function weekRunSummary(moment: 'open' | 'close', t: WeekRunTally): string {
  const lw = (n: number) => `${n} league-week${n === 1 ? '' : 's'}`;
  return [
    `not yet due (before the week's ${moment}): ${lw(t.notDue)}`,
    `already complete: ${lw(t.complete)}`,
    `nothing to snapshot: ${lw(t.nothingExpected)}`,
    `scored past weeks skipped: ${lw(t.scoredPast)}`,
  ].join('; ');
}

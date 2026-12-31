/**
 * Failures that are known and not fixed yet (not a test). Naming one hides nothing: it stays in the
 * report, its season still failed and the run still ends with an error. It only lets the report say which failures are
 * NEW. Each is matched as narrowly as it can be, on the rule, the moment and the figures; take an entry out in the
 * change that fixes it.
 */
import type { Violation } from './rubric_checks.ts';

export interface KnownTape {
  sessionAt(ms: number): { open: number } | null;
  /** Were a manager's opening prices of this league's week saved only after the week was over? */
  openedLate?(league: string, week: number): boolean;
}
export interface Known { id: string; name: string; is(v: Violation, t: KnownTape, all: Violation[]): boolean }

const DAY = 86_400_000;
export const KNOWN: Known[] = [{
  // RUBRIC.md, "W3, a week that waited for its opening prices": no job asks for them between Tuesday and Sunday evening. Only a game scored
  // with the next week is this one: one never scored, or later still, is news.
  id: 'W3-opening-prices', name: "a week whose opening prices were saved after it was over is scored with the next one",
  is: (v, t) => {
    const at = Date.parse(/^scored at (\S+)$/.exec(v.found)?.[1] ?? '');
    return v.rule === 'W3' && v.what.endsWith('was scored a week late.') && v.at !== undefined && at - v.at < 8 * DAY && !!v.league && !!v.week && t.openedLate?.(v.league, v.week) === true;
  },
}];

/** Mark the failures of a season that are known. */
export function markKnown(vs: Violation[], t: KnownTape, list = KNOWN) {
  for (const v of vs) { const k = list.find((x) => x.is(v, t, vs)); if (k) v.known = k.id; }
}

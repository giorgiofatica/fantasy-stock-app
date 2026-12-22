/**
 * "Waiting is not failing" (price spec section 7, 2026-12-21; rubric J2/J5).
 *
 * Off `regular`, a week start's stock with no trade yet has no week-start price until the
 * deadline (the open session's regular 9:30 open plus 10 minutes, ../_shared/week-edge-price.ts
 * weekStartEdgeDeadlineMs): nothing was missed. That stock gets no row (its manager's other
 * stocks are written: ./plan.ts buildStockRows) and is written by a later firing. A run whose
 * ONLY unwritten stocks are such waiting stocks is a FINISHED run: status `success` (with its real work
 * count), HTTP 200, no retry scheduled. Its status message says how many managers and
 * league-weeks wait, and until when.
 *
 * Not `retrying`: that status means "a retry is scheduled" (../_shared/job-status.ts), and none
 * is. Not `failed`: nothing failed. A failed read (`edge_fetch_failed`), the read budget
 * (`edge_budget`) or any other reason is NOT waiting and keeps today's retries and `failed`; a
 * run with both keeps them too, and its message also names what waits.
 *
 * The same-day status rule is unchanged: a waiting run that wrote nothing is a work=0 success
 * (written only over a trivial row), and the heal that writes the waiting stocks is a work>0
 * success, which is always written.
 *
 * Pure: no DB. See waiting.test.ts.
 */

import { EDGE_READ_DELAY_MS } from '../_shared/week-edge-price.ts';

export interface WaitingTally {
  /** Managers whose only unwritten stocks have no trade yet (their other stocks are written). */
  managers: number;
  /** League-weeks with at least one such manager (a league-week may also hold a failing one: then the run fails). */
  leagueWeeks: number;
  /** The latest deadline among them (ms); -Infinity while nothing waits. */
  untilMs: number;
}

export function newWaitingTally(): WaitingTally {
  return { managers: 0, leagueWeeks: 0, untilMs: Number.NEGATIVE_INFINITY };
}

const iso = (ms: number) => new Date(ms).toISOString();

/** The status-message clause for what waits, or null when nothing does (always null under `regular`). */
export function waitingNote(t: WaitingTally): string | null {
  if (t.managers === 0) return null;
  return `waiting for a first trade (not a failure, no retry): ${t.managers} manager(s) in ${t.leagueWeeks} league-week(s), ` +
    `until ${iso(t.untilMs)} (the open session's regular open + 10 min; read whole from ${iso(t.untilMs + EDGE_READ_DELAY_MS)})`;
}

/** The response-body field for what waits: absent when nothing does, so `regular`'s body is unchanged. */
export function waitingBody(t: WaitingTally): Record<string, unknown> {
  if (t.managers === 0) return {};
  return {
    waiting: {
      managers: t.managers,
      leagueWeeks: t.leagueWeeks,
      until: iso(t.untilMs),
      readWholeFrom: iso(t.untilMs + EDGE_READ_DELAY_MS),
    },
  };
}

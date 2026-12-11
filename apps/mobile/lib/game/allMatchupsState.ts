/**
 * All matchups: what the hook keeps between visits, and what the list shows (pure, for tests-deno).
 *
 * The hook re-fetches on every switch to the All segment. Last visit's rows are still in hand while it does, so the list
 * keeps showing them and the skeleton is only for a first load (nothing to show yet). Rows are kept ONLY for the same
 * league + week + user they were read for: a league or week switch must never show another league's games while the new
 * ones load.
 */
import type { AllMatchupRow } from './allMatchups';

export type AllMatchupsStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface AllMatchupsState {
  status: AllMatchupsStatus;
  rows: AllMatchupRow[];
  /** What `rows` were read for (allMatchupsKey); null before any read. */
  key: string | null;
}

export const EMPTY_ALL_MATCHUPS: AllMatchupsState = { status: 'idle', rows: [], key: null };

/** The identity a set of rows belongs to. */
export function allMatchupsKey(leagueId: string, week: number, userId: string): string {
  return `${leagueId}:${week}:${userId}`;
}

/** A fetch starts: the status goes to loading and the rows stay, if (and only if) they are for this same key. */
export function beginAllMatchupsLoad(prev: AllMatchupsState, key: string): AllMatchupsState {
  return { status: 'loading', rows: prev.key === key ? prev.rows : [], key };
}

/** A fetch finished. */
export function finishAllMatchupsLoad(rows: AllMatchupRow[], key: string): AllMatchupsState {
  return { status: 'ready', rows, key };
}

/** A fetch failed: the error path shows, and no stale rows are kept behind it. */
export function failAllMatchupsLoad(key: string): AllMatchupsState {
  return { status: 'error', rows: [], key };
}

/** What the caller sees for the current key: state kept for another league / week / user is not shown at all. */
export function visibleAllMatchups(state: AllMatchupsState, currentKey: string | null): AllMatchupsState {
  return currentKey !== null && state.key === currentKey ? state : EMPTY_ALL_MATCHUPS;
}

export type AllMatchupsPane = 'skeleton' | 'error' | 'rows';

/** What the list draws. The skeleton only when there are no rows to show yet; a refresh keeps the kept rows. */
export function allMatchupsPane(state: { status: AllMatchupsStatus; rows: readonly unknown[] }): AllMatchupsPane {
  if (state.status === 'error') return 'error';
  if ((state.status === 'loading' || state.status === 'idle') && state.rows.length === 0) return 'skeleton';
  return 'rows';
}

/**
 * All matchups refresh (2026-12-11): the hook re-fetches on every switch to the All segment, and the list showed the
 * skeleton whenever status was 'loading' or 'idle', even with last visit's rows in hand. Now the kept rows stay on screen
 * while it refreshes; the skeleton is only for "no rows yet"; the error path is unchanged; and rows are kept only for the
 * same league + week + user.
 * Run: `cd apps/mobile/tests-deno && deno test .`
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import {
  EMPTY_ALL_MATCHUPS,
  allMatchupsKey,
  allMatchupsPane,
  beginAllMatchupsLoad,
  failAllMatchupsLoad,
  finishAllMatchupsLoad,
  visibleAllMatchups,
} from '../lib/game/allMatchupsState.ts';
import type { AllMatchupRow } from '../lib/game/allMatchups.ts';
import { SOURCES } from './sourceManifest.generated.ts';

const ROWS = [{ mine: true }, { mine: false }] as unknown as AllMatchupRow[];
const K1 = allMatchupsKey('league-1', 6, 'me');

Deno.test('a first load (no rows yet) shows the skeleton, idle or loading', () => {
  assertEquals(allMatchupsPane(EMPTY_ALL_MATCHUPS), 'skeleton');
  assertEquals(allMatchupsPane(beginAllMatchupsLoad(EMPTY_ALL_MATCHUPS, K1)), 'skeleton');
});

Deno.test('a refresh keeps last visit\'s rows and the list keeps showing them', () => {
  const visited = finishAllMatchupsLoad(ROWS, K1);
  const refreshing = beginAllMatchupsLoad(visited, K1);
  assertEquals(refreshing.status, 'loading');
  assertEquals(refreshing.rows, ROWS);
  assertEquals(allMatchupsPane(refreshing), 'rows');
  assertEquals(allMatchupsPane(visibleAllMatchups(refreshing, K1)), 'rows');
});

Deno.test('the segment is switched away (hook disabled): the rows stay visible for the same key, so the next switch shows them at once', () => {
  const visited = finishAllMatchupsLoad(ROWS, K1);
  assertEquals(allMatchupsPane(visibleAllMatchups(visited, K1)), 'rows');
});

Deno.test('rows from another league, week or user are never shown: skeleton, and the refresh starts empty', () => {
  const visited = finishAllMatchupsLoad(ROWS, K1);
  for (const other of [allMatchupsKey('league-2', 6, 'me'), allMatchupsKey('league-1', 7, 'me'), allMatchupsKey('league-1', 6, 'you')]) {
    assertEquals(allMatchupsPane(visibleAllMatchups(visited, other)), 'skeleton', other);
    assertEquals(beginAllMatchupsLoad(visited, other).rows, []);
    assertEquals(allMatchupsPane(beginAllMatchupsLoad(visited, other)), 'skeleton');
  }
  assertEquals(visibleAllMatchups(visited, null), EMPTY_ALL_MATCHUPS);
});

Deno.test('a failed refresh shows the error path (Try again), with no stale rows behind it', () => {
  const failed = failAllMatchupsLoad(K1);
  assertEquals(allMatchupsPane(failed), 'error');
  assertEquals(failed.rows, []);
  // Even if rows were somehow carried, an error status is the error pane.
  assertEquals(allMatchupsPane({ status: 'error', rows: ROWS }), 'error');
});

Deno.test('a finished load with no games is rows (an honest empty list), not a skeleton', () => {
  assertEquals(allMatchupsPane(finishAllMatchupsLoad([], K1)), 'rows');
});

Deno.test('wiring: the list asks allMatchupsPane, and the hook keeps rows through begin/finish/fail', () => {
  const screen = SOURCES['app/(tabs)/matchup.tsx'];
  assert(screen.includes('allMatchupsPane(state)'));
  assert(!screen.includes("state.status === 'loading' || state.status === 'idle'"));
  const hook = SOURCES['lib/game/useAllMatchups.ts'];
  assert(hook.includes('beginAllMatchupsLoad(s, fetchKey)'));
  assert(hook.includes('finishAllMatchupsLoad(rows, fetchKey)'));
  assert(hook.includes('failAllMatchupsLoad(fetchKey)'));
  assert(!hook.includes("rows: s.rows"));
});

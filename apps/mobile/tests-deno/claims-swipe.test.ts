/**
 * Claims › swipe left to delete (board #call-claims-swipe, Giorgio 2026-12-09, build 18): the row's pure rules, the refusal path through
 * the real store, and the wiring of ClaimsList read from its source.
 *
 *   cd apps/mobile/tests-deno && deno test --frozen --allow-read --allow-env --allow-sys --allow-run claims-swipe.test.ts
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import {
  afterDelete,
  canSwipeDelete,
  deleteBlockWidth,
  deleteGroupTopPad,
  DELETE_OPEN_WIDTH,
  isFullSwipe,
  PEEK_WIDTH,
  rowActions,
  rowNumbers,
  peekRowIndex,
  shouldPeek,
  showGrip,
} from '../lib/claims/claimRow.ts';
import { createClaimsStore, type ClaimsIo } from '../lib/claims/claimsStore.ts';
import { CLAIM_COPY } from '../lib/claims/copy.ts';
import { COPY } from '../lib/money/moneyCopy.ts';
import { SOURCES } from './sourceManifest.generated.ts';

Deno.test('the grip (and the hold-to-drag) only with two or more pending claims, never on a locked one', () => {
  assertEquals(showGrip(0, false), false);
  assertEquals(showGrip(1, false), false);
  assertEquals(showGrip(2, false), true);
  assertEquals(showGrip(5, false), true);
  assertEquals(showGrip(2, true), false);
  assertEquals(showGrip(1, true), false);
});

Deno.test('a row swipes only when its claim is not locked and no write is in flight', () => {
  assertEquals(canSwipeDelete(false, false), true);
  assertEquals(canSwipeDelete(true, false), false, 'locked: the run has started, the server would refuse');
  assertEquals(canSwipeDelete(false, true), false, 'one write at a time');
  assertEquals(canSwipeDelete(true, true), false);
});

Deno.test('VoiceOver: "Delete" on every unlocked row, "Move up" / "Move down" only with something to reorder', () => {
  assertEquals(rowActions(1, false), ['delete']);
  assertEquals(rowActions(2, false), ['delete', 'moveUp', 'moveDown']);
  assertEquals(rowActions(3, true), []);
  assertEquals(rowActions(1, true), []);
});

Deno.test('a delete renumbers the rows after it at once; the row leaving keeps its number', () => {
  const n = (order: string[], removing: string | null) => Object.fromEntries(rowNumbers(order, removing));
  assertEquals(n(['A', 'B', 'C'], null), { A: 1, B: 2, C: 3 });
  assertEquals(n(['A', 'B', 'C'], 'A'), { A: 1, B: 1, C: 2 });
  assertEquals(n(['A', 'B', 'C'], 'B'), { A: 1, B: 2, C: 2 });
  assertEquals(n(['A', 'B', 'C'], 'C'), { A: 1, B: 2, C: 3 });
  assertEquals(n(['A'], 'A'), { A: 1 });
  assertEquals(n(['A', 'B'], 'Z'), { A: 1, B: 2 }, 'a symbol not in the list changes nothing');
});

Deno.test('the peek plays once: only on a flag READ as unseen, a swipeable first row, and not under Reduce Motion', () => {
  assertEquals(shouldPeek(false, 1, false, false), true);
  assertEquals(shouldPeek(false, 3, false, false), true);
  assertEquals(shouldPeek(true, 1, false, false), false, 'seen once on this phone: never again');
  assertEquals(shouldPeek(null, 1, false, false), false, 'the flag not read yet: never play on a guess');
  assertEquals(shouldPeek(false, 0, false, false), false, 'no claim, no row');
  assertEquals(shouldPeek(false, 1, true, false), false, 'a locked row does not move');
  assertEquals(shouldPeek(false, 1, false, true), false, 'Reduce Motion');
});

Deno.test('the peek goes to the FIRST swipeable row: a locked first claim hands it to the next unlocked one; all locked, none', () => {
  assertEquals(peekRowIndex([false, false]), 0);
  assertEquals(peekRowIndex([true, false, false]), 1, 'the first claim is locked: the second peeks');
  assertEquals(peekRowIndex([true, true]), -1, 'every claim locked: no peek');
  assertEquals(peekRowIndex([]), -1);
});

Deno.test('ClaimsList picks the peek row with peekRowIndex over every claim, never claims[0] by position', () => {
  const src = SOURCES['components/stocks/ClaimsList.tsx'];
  assert(src.includes('peekRowIndex(claims.map(lockedOf))'), 'the peek row comes from peekRowIndex');
  assert(!/shouldPeek\([^)]*claims\[0\]/.test(src), 'no hard-coded first row');
});

Deno.test('a full swipe is past half the row; the red block is exactly as wide as the row has moved, never wider than the row', () => {
  assertEquals(isFullSwipe(-DELETE_OPEN_WIDTH, 343), false);
  assertEquals(isFullSwipe(-171, 343), false);
  assertEquals(isFullSwipe(-172, 343), true);
  assertEquals(isFullSwipe(-400, 0), false, 'unmeasured row: never a delete');
  assertEquals(deleteBlockWidth(0, 0, 343), 0);
  assertEquals(deleteBlockWidth(-PEEK_WIDTH, 0, 343), PEEK_WIDTH);
  assertEquals(deleteBlockWidth(-DELETE_OPEN_WIDTH, 0, 343), DELETE_OPEN_WIDTH);
  assertEquals(deleteBlockWidth(-DELETE_OPEN_WIDTH, 0.5, 343), DELETE_OPEN_WIDTH + 171.5);
  assertEquals(deleteBlockWidth(-DELETE_OPEN_WIDTH, 1, 343), 343, 'slid all the way out: the whole row, no more');
  assertEquals(deleteBlockWidth(12, 0, 343), 0, 'a nudge the other way shows nothing');
});

// ── The refusal path, through the real store ───────────────────────────────────────

/** A server holding A, B, C; `cancel` answers, and a cancel answered ok closes the gap as the server's trigger does. */
function io(cancel: ClaimsIo['cancel']): ClaimsIo {
  let server = ['A', 'B', 'C'];
  return {
    read: () => Promise.resolve({ data: server.map((symbol, i) => ({ symbol, sell_symbol: null, run_date: '2026-12-14', claim_order: i + 1 })), error: null }),
    place: () => Promise.resolve({ data: { ok: true }, error: null }),
    cancel: async (l, s) => {
      const reply = await cancel(l, s);
      if ((reply.data as { ok?: unknown } | null)?.ok === true) server = server.filter((x) => x !== s);
      return reply;
    },
    setOrder: () => Promise.resolve({ data: { ok: true }, error: null }),
  };
}
const listed = (s: ReturnType<typeof createClaimsStore>) => s.peek('L').claims.map((c) => `${c.order}${c.symbol}`).join(',');

Deno.test('a delete the server takes is gone, and the rest renumber', async () => {
  const store = createClaimsStore(io(() => Promise.resolve({ data: { ok: true, cancelled: true }, error: null })));
  await store.load('L');
  assertEquals(afterDelete(await store.cancel('L', 'A')), 'gone');
  assertEquals(listed(store), '1B,2C');
});

Deno.test('a delete that raced the run is refused: the row comes back and the panel says why (never a silent vanish)', async () => {
  const store = createClaimsStore(io(() => Promise.resolve({ data: { ok: false, reason: 'claim_locked' }, error: null })));
  await store.load('L');
  assertEquals(afterDelete(await store.cancel('L', 'A')), 'restore');
  assertEquals(listed(store), '1A,2B,3C');
  assertEquals(store.peek('L').notice, CLAIM_COPY.claimsProcessing);
});

Deno.test('a Postgres error (supabase-js resolves it, never throws) or a dropped connection also brings the row back, with the line', async () => {
  for (const cancel of [
    () => Promise.resolve({ data: null, error: { message: 'boom' } }),
    () => Promise.reject(new Error('offline')),
  ] as ClaimsIo['cancel'][]) {
    const store = createClaimsStore(io(cancel));
    await store.load('L');
    assertEquals(afterDelete(await store.cancel('L', 'A')), 'restore');
    assertEquals(listed(store), '1A,2B,3C');
    assertEquals(store.peek('L').notice, COPY.cantReach);
  }
});

Deno.test('a delete while another write is in flight is never sent, and the row comes back', async () => {
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  const store = createClaimsStore(io(async () => { await held; return { data: { ok: true }, error: null }; }));
  await store.load('L');
  const first = store.cancel('L', 'A');
  assertEquals(afterDelete(await store.cancel('L', 'B')), 'restore');
  release();
  await first;
});

Deno.test('the red block\'s group is padded so the trash and the word read as centred, more at a larger text size, never past the cap', () => {
  assertEquals(deleteGroupTopPad(1, 1.3), 2.8);
  assert(deleteGroupTopPad(1.3, 1.3) > deleteGroupTopPad(1, 1.3), 'a larger word has more empty space under it');
  assertEquals(deleteGroupTopPad(3.1, 1.3), deleteGroupTopPad(1.3, 1.3), 'the word is capped, so the padding stops where it stops');
  assertEquals(deleteGroupTopPad(0.8, 1.3), deleteGroupTopPad(1, 1.3), 'a smaller text size is never padded below the base size');
});

// ── The wiring ─────────────────────────────────────────────────────────────

Deno.test('ClaimsList: no Cancel button, the swipe is gesture-handler\'s ReanimatedSwipeable, and every rule above is the one it reads', () => {
  const src = SOURCES['components/stocks/ClaimsList.tsx'];
  const code = src.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  assert(!code.includes('CLAIM_COPY.cancel'), 'no Cancel button');
  assert(!code.includes('claim-cancel-'), 'no Cancel button');
  assert(code.includes("from 'react-native-gesture-handler/ReanimatedSwipeable'"), 'the installed library, no new one');
  for (const rule of ['showGrip(', 'canSwipeDelete(', 'rowActions(', 'rowNumbers(', 'shouldPeek(', 'afterDelete(', 'isFullSwipe(', 'deleteBlockWidth(']) {
    assert(code.includes(rule), `ClaimsList reads ${rule}`);
  }
  assert(code.includes('CLAIM_COPY.delete'), 'the word is "Delete", from the copy file');
  assertEquals(CLAIM_COPY.delete, 'Delete');
  assert(code.includes("name=\"trash\""), 'the trash mark');
  assert(code.includes('deleteGroupTopPad('), 'the block\'s group is optically centred');
  assert(code.includes('<DeleteBlock width={peekWidth} rowWidth={rowWidth} />'), 'the one-time peek draws the same block as the swipe: trash mark and "Delete"');
  assert(!code.includes('word={false}'), 'the peek has no word-less variant');
  // The row stays under the thumb: the swipe's activation distance (which iOS takes off the row's travel) is small and shared with the lift's give-up.
  assert(/SWIPE_TAKES_OVER_PT = 5\b/.test(code), 'a small shared activation distance');
  assert(code.includes('dragOffsetFromLeftEdge={SWIPE_TAKES_OVER_PT}') && code.includes('dragOffsetFromRightEdge={SWIPE_TAKES_OVER_PT}'), 'the swipe activates at that distance');
});

Deno.test('ClaimsList: the press-and-hold waits for its hold on iOS (a distance no finger reaches), and a sideways move fails it to the swipe', () => {
  const code = SOURCES['components/stocks/ClaimsList.tsx'].replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  // Without an activation criterion UIKit's own pan begins after ~10 pt and the lift never waits for its hold: a swipe lifted the row.
  assert(code.includes('.activateAfterLongPress(holdMs).minDistance(HOLD_ONLY_DISTANCE).failOffsetX('), 'hold + unreachable distance + sideways fail');
  assert(/HOLD_ONLY_DISTANCE = 10_?000/.test(code));
  // The grip is a handle: it lifts at once, and never fails to a sideways move.
  assert(code.includes('pan.minDistance(0)'));
});

// ── The capture seam's states (so each recording state is reachable without a server) ────

import { parseClaimsKnob, resetSeamClaims, seamClaimsRpc, seamPendingClaims } from '../lib/claims/seamClaims.ts';

Deno.test('capture knobs: `one` seeds a single claim, `lockedrow` and `peekreset` are screen switches, and a seam delete renumbers', () => {
  resetSeamClaims();
  const symbols = (raw: string) => (seamPendingClaims(parseClaimsKnob(raw)).data as { symbol: string }[]).map((c) => c.symbol);
  assertEquals(symbols('one'), ['AMGN']);
  resetSeamClaims();
  assertEquals(symbols(''), ['AMGN', 'SHOP', 'LOW']);
  assertEquals(parseClaimsKnob('lockedrow,peekreset').lockedRow, true);
  assertEquals(parseClaimsKnob('lockedrow,peekreset').peekReset, true);
  assertEquals(parseClaimsKnob('').lockedRow, false);
  assertEquals(parseClaimsKnob('').peekReset, false);
  assertEquals(parseClaimsKnob('holdslow').holdSlow, true);
  assertEquals(parseClaimsKnob('').holdSlow, false);
  const knob = parseClaimsKnob('');
  assertEquals(seamClaimsRpc('cancel_claim', { p_symbol: 'AMGN' }, knob, 'me')?.data, { ok: true, cancelled: true, pending: 2 });
  assertEquals((seamPendingClaims(knob).data as { symbol: string; claim_order: number }[]).map((c) => `${c.claim_order}${c.symbol}`), ['1SHOP', '2LOW']);
  // `locked` is the SERVER's refusal (a delete that raced the run): the row must come back.
  resetSeamClaims();
  assertEquals((seamClaimsRpc('cancel_claim', { p_symbol: 'AMGN' }, parseClaimsKnob('locked'), 'me')?.data as { reason: string }).reason, 'claim_locked');
  resetSeamClaims();
});

Deno.test('ClaimsList reads the lockedrow and peekreset seam knobs only through the seam exports', () => {
  const code = SOURCES['components/stocks/ClaimsList.tsx'].replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  assert(code.includes('SEAM_CLAIM_LOCKED_ROW') && code.includes('SEAM_CLAIM_PEEK_RESET'));
  assert(!code.includes('process.env'), 'no env read in the screen');
});

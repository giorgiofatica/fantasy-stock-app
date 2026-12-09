/**
 * claimRow: the rules of one row in Stocks › Claims, pure (tests-deno drives them). Board `#call-claims-swipe`, approved by Giorgio
 * 2026-12-09 ("yes, put it in build 18"; PRODUCT_RULES, "The swipe as drawn, in build 18"):
 *
 *   - No "Cancel" button. A swipe to the left shows a red block with a trash mark and "Delete"; a tap on it, or a full swipe, removes
 *     the claim at once, and the rows below close up and renumber. No undo.
 *   - The grip, and the press-and-hold drag, only with TWO OR MORE pending claims.
 *   - A locked claim (its run's open has passed: the server refuses a cancel) does not move when swiped, and has no grip.
 *   - The first time a claim is in the list, the row peeks once (the block as the swipe shows it), remembered on the phone.
 *   - VoiceOver: "Delete" beside "Move up" / "Move down".
 *
 * The geometry helpers are worklets (they run on the UI thread inside the swipe); the 'worklet' directive is a plain string to Deno.
 */

/** How far a swiped row settles open: the red block's width at rest (the board's 88 pt). */
export const DELETE_OPEN_WIDTH = 88;
/** How far the one-time peek slides the row (the board's 64 pt). */
export const PEEK_WIDTH = 64;
/** The phone remembers the peek played under this key (AsyncStorage), for every league and every person on it. */
export const PEEK_SEEN_KEY = 'claims:swipe-peek-seen:v1';

/** "Delete" is 12 pt (the board's size) before the phone's text size scales it. */
export const DELETE_TEXT_PT = 12;
/**
 * Top padding for the red block's trash-and-word group, so the group READS as centred. The word has no descender, so its ink ends at the
 * baseline while its line box runs on below it (about 0.115 of the text size): the group's ink sits half that above the block's middle
 * (measured on the recordings: 1.0 pt at the large size, 2.0 pt at the largest accessibility size). Padding the top by twice that moves
 * the middle back. `fontScale` is the phone's text scale, `maxScale` the cap the word is held to.
 */
export function deleteGroupTopPad(fontScale: number, maxScale: number): number {
  const scale = Math.min(Math.max(fontScale, 1), maxScale);
  return Math.round(2 * 0.115 * DELETE_TEXT_PT * scale * 10) / 10;
}

/** The grip shows, and the row can be held and dragged, only with two or more pending claims, and never on a locked one. */
export function showGrip(pendingCount: number, locked: boolean): boolean {
  return pendingCount >= 2 && !locked;
}

/** The row moves when swiped only when its claim is not locked and no other write is in flight (one write at a time, claimsStore). */
export function canSwipeDelete(locked: boolean, busy: boolean): boolean {
  return !locked && !busy;
}

export type RowAction = 'delete' | 'moveUp' | 'moveDown';

/** VoiceOver's actions on a row: "Delete", plus "Move up" / "Move down" when there is something to reorder. None on a locked claim. */
export function rowActions(pendingCount: number, locked: boolean): RowAction[] {
  if (locked) return [];
  return showGrip(pendingCount, locked) ? ['delete', 'moveUp', 'moveDown'] : ['delete'];
}

/**
 * The number each row shows. `order` is the list as drawn (the drag preview, or the claims' own order); `removing` is the claim being
 * deleted (or null). The rows after it renumber at once, as the server's trigger will; the removed row keeps its number while it
 * slides away, so nothing on it changes mid-move.
 */
export function rowNumbers(order: readonly string[], removing: string | null): Map<string, number> {
  const out = new Map<string, number>();
  let n = 0;
  for (const symbol of order) {
    if (symbol === removing) {
      out.set(symbol, n + 1);
      continue;
    }
    n += 1;
    out.set(symbol, n);
  }
  return out;
}

/**
 * Whether the one-time peek plays now. `seen` is the phone's stored flag (null until it has been read: never play on an unread flag).
 * It plays only on a row that can actually be swiped, and not under Reduce Motion (the row would only jump).
 */
export function shouldPeek(seen: boolean | null, pendingCount: number, firstLocked: boolean, reducedMotion: boolean): boolean {
  return seen === false && pendingCount >= 1 && !firstLocked && !reducedMotion;
}

/**
 * Which row peeks: the FIRST row that can be swiped (PR #708 review). A locked claim never moves, so when the first claim is
 * locked and a later one is not, the later one peeks; none when every claim is locked. Returns its index, or -1.
 */
export function peekRowIndex(locked: readonly boolean[]): number {
  return locked.findIndex((l) => !l);
}

/** What a finished delete leaves: 'gone' (the server took it), or 'restore' (refused, failed, or never sent): the row comes back. */
export function afterDelete(result: boolean | null): 'gone' | 'restore' {
  return result === true ? 'gone' : 'restore';
}

/** A swipe that has carried the row past half its width deletes on release. */
export function isFullSwipe(translationX: number, rowWidth: number): boolean {
  'worklet';
  return rowWidth > 0 && -translationX > rowWidth / 2;
}

/**
 * The red block's width: exactly as far as the row has moved left (it grows from the right edge; never a fixed panel uncovered).
 * `translationX` is the swipe's (≤ 0 when open), `removeProgress` 0..1 slides the row the rest of the way out on a delete, and
 * the block never exceeds the row.
 */
export function deleteBlockWidth(translationX: number, removeProgress: number, rowWidth: number): number {
  'worklet';
  const w = -translationX + removeProgress * rowWidth;
  return Math.max(0, Math.min(rowWidth > 0 ? rowWidth : w, w));
}

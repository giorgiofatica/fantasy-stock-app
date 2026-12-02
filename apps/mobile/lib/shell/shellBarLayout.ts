/**
 * The top bar's numbers (Giorgio, 2026-12-01, "info C": an "i" just left of the manager's mark, on the tabs that have a
 * walkthrough). ONE source for the bar's geometry, so the rule "the manager's mark sits in the same place on every tab,
 * whether the bar has an 'i' or not" is a sum a test can check, not a hope:
 *
 *   [ league pill: takes what is left, shrinks first ] [ trailing: the 'i' when there is one, then the mark, always last ]
 *
 * The trailing cluster never shrinks and is the last thing in the row, so the mark's left edge is
 * `width - sidePadding - MARK_SIZE` however wide the cluster is. The "i" is a 36 pt box (the mark's own height, so the bar is
 * exactly as tall with or without it) with a 4 pt hit slop on every side, which makes the 44 pt target.
 */
import { space } from '../../constants/tokens/space';

export const BAR_SIDE_PADDING = space[5];
export const BAR_GAP = space[4];
/** The manager's mark (the avatar that opens Profile). */
export const MARK_SIZE = 36;
/** The "i": the same height as the mark, so the bar's height does not depend on it. */
export const INFO_SIZE = 36;
/** Slop on each side of the "i": 36 + 2 × 4 = the 44 pt target. */
export const INFO_HIT_SLOP = 4;
/** The gap between the "i" and the mark inside the trailing cluster. */
export const TRAILING_GAP = space[3];

/** The trailing cluster's width: the mark alone, or the "i", the gap and the mark. */
export function trailingWidth(hasInfo: boolean): number {
  return hasInfo ? INFO_SIZE + TRAILING_GAP + MARK_SIZE : MARK_SIZE;
}

/** The mark's left edge from the screen's left edge, on a bar `barWidth` wide. The same with or without the "i". */
export function markLeft(barWidth: number, _hasInfo: boolean): number {
  void _hasInfo; // the mark is last in the row: its place never depends on what sits to its left
  return barWidth - BAR_SIDE_PADDING - MARK_SIZE;
}

/** The "i"'s left edge, or null when the bar has none. */
export function infoLeft(barWidth: number, hasInfo: boolean): number | null {
  return hasInfo ? markLeft(barWidth, true) - TRAILING_GAP - INFO_SIZE : null;
}

/** The most the league pill can be: what the row leaves after the sides, the gap and the cluster. The "i" costs the pill this much and nothing else. */
export function pillRoom(barWidth: number, hasInfo: boolean): number {
  return barWidth - BAR_SIDE_PADDING * 2 - BAR_GAP - trailingWidth(hasInfo);
}

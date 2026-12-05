/**
 * Crests: the first name under each crest on the pre-draft Home's Members row (PRODUCT_RULES, 2026-11-25, "Where a mark has no
 * name beside it: B, with names": "each crest has the manager's first name under it"). Pure, for tests-deno.
 *
 * The name is the manager's own, never new words: "Roberto B." gives "Roberto", "roberto_b" (a username, one word) is kept
 * whole. The label's cell is 52pt wide at the default size and grows with Dynamic Type up to the same 1.3x the board caps its
 * text at (docs/design/screens/crest-nameless-1125.jsx), so the name fits its cell at every size and ends in an ellipsis,
 * never a clipped glyph.
 */

/** The text before the first space (or the whole name when it has none). */
export function memberFirstName(displayName: string): string {
  const t = displayName.trim();
  const i = t.indexOf(' ');
  return i === -1 ? t : t.slice(0, i);
}

/** The label's Dynamic Type ceiling, and its cell's width at the default size. */
export const MEMBER_LABEL_MAX_SCALE = 1.3;
export const MEMBER_LABEL_BASE_WIDTH = 52;

/** The cell's width at the system text scale `fontScale`. */
export function memberLabelWidth(fontScale: number): number {
  const s = Number.isFinite(fontScale) && fontScale > 0 ? Math.min(fontScale, MEMBER_LABEL_MAX_SCALE) : 1;
  return Math.round(MEMBER_LABEL_BASE_WIDTH * s);
}

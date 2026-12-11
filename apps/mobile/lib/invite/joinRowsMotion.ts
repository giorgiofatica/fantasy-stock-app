// "You're in" (the DL's P2 (b) on WS2, 2026-12-09): the Managers / Stakes / Season rows arrive after the card is up (the league
// list is read after the join), and "Go to the league" used to jump ~136pt when they did, under a thumb that may be heading for
// it. The rows now come in with a short height-and-fade, and the button below glides down with them. The layout is unchanged.
//
// Reduce Motion: no animation at all; the rows simply appear (and the button is where it ends up).

/** The rows' fade-in and the button's glide, together. */
export const JOINED_ROWS_MS = 250;

export interface JoinedRowsMotion {
  /** The rows fade in over this long. */
  enterMs: number;
  /** The button (and anything below the rows) glides to its place over this long. */
  glideMs: number;
}

export function joinedRowsMotion(reduced: boolean): JoinedRowsMotion | null {
  return reduced ? null : { enterMs: JOINED_ROWS_MS, glideMs: JOINED_ROWS_MS };
}

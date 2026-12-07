/**
 * First-time tips (onboarding W4; plan 2026-10-14, Decisions row 13), now FOLDED INTO the first-visit walkthroughs
 * (plan 2026-12-01, "The two tips fold in"): the week line is page 1 of Matchup's walkthrough and the out-of-time line is
 * page 2 of the draft room's. They no longer show as lines on Home or in the draft room, so nothing is explained twice.
 *
 * What stays here is the words (Giorgio's, existing copy; PRODUCT_RULES "Generic scoring copy": "best performance wins") and
 * the rule for a stored "seen" flag, which the walkthroughs reuse (lib/game/walkthroughs.ts): shown only when the flag was
 * read and is empty. Pure (no storage), so tests-deno pins the rules; lib/game/useWalkthrough.ts holds the stored flags.
 */

/** Matchup's walkthrough, page 1, when the week's times cannot be read. */
export const BEST_PERFORMANCE_WINS = 'Best performance wins.';

/** Matchup's walkthrough, page 1 (Giorgio, 2026-12-05, "A"): `span` is the week's first opening to its last close in the phone's
 * zone ("Mon 6:30 AM to Fri 1:00 PM PT"), from the server's calendar (lib/game/weekLine.ts). Never typed here. */
export function weekWindowLine(span: string | null): string {
  return span ? `Your week runs ${span}. ${BEST_PERFORMANCE_WINS}` : BEST_PERFORMANCE_WINS;
}

/** The tips' words, by id. */
export const TIPS = {
  /** The draft room's walkthrough, page 2. */
  outOfTime: {
    text: "Out of time? We pick for you: your queue first, then the best stock that fits your league's rules.",
  },
} as const;

/** What a read of the stored flag means. `undefined` = not read yet; `'error'` = the read failed. */
export type TipStored = string | null | undefined | 'error';

/**
 * Whether it shows. Not read yet: no (never flash what is about to disappear). Dismissed ('1'): no. A failed read: no (never
 * nag because storage failed). Never seen (null): yes.
 */
export function tipVisible(stored: TipStored): boolean {
  return stored === null;
}

// Phase 3b-1 — the onboarding cards' demo data, taken from the board's canonical sample league
// (docs/design/screens/data.js + inventory.jsx "Onboarding"). Illustrative only: never a real user's
// league or money. Pure (no React), so the tests read it directly.
//
// 2026-12-09: the three October scenes (a roster filling, a lead change, the final scoreboard) are replaced by
// ONE line through all three cards ("One line", build 18; introSceneLogic.ts), so only the cards' lines and the
// scene's three sample names remain.

export const ONBOARDING_CARDS = [
  'Fantasy football, but with stocks.',
  'Draft real stocks. Face one friend each week.',
  "Best performance by Friday's close wins.",
] as const;

/** The scene's sample data: the stock the line is on card 1, then you and your friend. */
export const INTRO = {
  ticker: 'NVDA',
  you: 'Roberto B.',
  friend: 'Gianluigi B.',
} as const;

// Stockpile — the Scoreboard's two totals (beside each crest, #call-score-sides-c) under the NUMBER FIT rule (numberFit.ts; Giorgio, 2026-12-11, #call-number-fit "B").
// A game's two totals are ONE group (a week's whole list of games is one group in All matchups): the same size, the widest one's; the cents all or none; and a NEAR TIE keeps its cents (a
// game's totals are compared, so dropping them must never hide who leads). Pure, for tests-deno. The same card draws Matchup's
// scoreboard (hero), All matchups' games and the recap's (compact), and Home's This week's (ThisWeekCard has its own digits).
import { NUMBER_GAP, fitGroup, ownSize, type FitResult } from './numberFit';
import { estimateNameWidth } from './gameNight';

export type ScoreboardSize = 'hero' | 'compact';

/** The totals (#call-score-sides-c, Giorgio 2026-12-11): score.lg 28pt / 30 on both boards (Matchup's hero and All matchups' compact),
 *  ExtraBold, capped at 1.2× (tokens/type.ts). */
export const TOTAL_PT: Record<ScoreboardSize, number> = { hero: 28, compact: 28 };
export const TOTAL_LINE: Record<ScoreboardSize, number> = { hero: 30, compact: 30 };
export const TOTAL_MAX_SCALE = 1.2;
/** A half's padding a side (the board's 12: above the rule's 8pt floor). */
export const HALF_PAD = 12;
/** Row 1 of a half is the crest and the total: the crest's size (hero 32, compact 24), its ring's footprint on each side
 *  (Avatar's AVATAR_RING + AVATAR_RING_GAP = 4; the opponent keeps the same footprint so both totals sit on one line), and the gap
 *  between crest and total. A near tie that cannot fit at 11pt closes that gap by TIE_GAP_GIVE (8pt down to 4pt). */
export const CREST: Record<ScoreboardSize, number> = { hero: 32, compact: 24 };
export const CREST_RING_FOOTPRINT = 4;
export const CREST_GAP = 8;
export const TIE_GAP_GIVE = 4;
export const crestFootprint = (size: ScoreboardSize): number => CREST[size] + 2 * CREST_RING_FOOTPRINT;

export interface TotalsFit {
  /** Each side's amount to print, in order; null where that side prints no amount (the dash, a bye's missing side). */
  texts: (string | null)[];
  fontPt: number;
  lineHeight: number;
  step: FitResult['step'];
  /** A near-tie pair closed the crest-to-total gap (8 to 4pt) to keep its cents. */
  gapGivesWay: boolean;
}

/**
 * `sides`: each side's amount in FULL form (formatMoney, sign always), or null when it draws no amount. `halfWidth` is one half's
 * measured width (0 / unknown until laid out: the amounts keep their own size, never shrunk on a guess).
 *
 * One card is a group of two. A week's LIST of games is ONE group (the Design Lead's ruling, 2026-12-11: a column is the group, not a
 * row): pass every card's two sides in order, with `pairs` = each card's [first, second] slot, so only a card's own two totals can hide a
 * leader. The caller picks its own slots out of `texts`.
 */
export function scoreboardTotalsFit(opts: { size: ScoreboardSize; fontScale: number; halfWidth: number; sides: readonly (string | null)[]; pairs?: readonly (readonly [number, number])[] }): TotalsFit {
  const { size, fontScale, halfWidth, sides, pairs } = opts;
  const own = ownSize(TOTAL_PT[size], fontScale, TOTAL_MAX_SCALE);
  // The room for the letters: the half less its two paddings, the crest's footprint and the gap after it.
  const room = halfWidth > 0 ? halfWidth - 2 * Math.max(HALF_PAD, NUMBER_GAP) - crestFootprint(size) - CREST_GAP : null;
  const fit = fitGroup({ texts: sides, room, ownPt: own, face: 'ExtraBold', compare: true, tieSlack: TIE_GAP_GIVE, pairs: pairs ?? (sides.length === 2 ? [[0, 1]] : undefined) });
  return {
    texts: fit.texts,
    fontPt: fit.fontPt,
    lineHeight: Math.round(ownSize(TOTAL_LINE[size], fontScale, TOTAL_MAX_SCALE) * (fit.fontPt / own)),
    step: fit.step,
    gapGivesWay: fit.gapGivesWay === true,
  };
}

/** A list of games' sides as ONE group: every card's two slots in order, and each card's pair of slots. */
export function gamesTotalsGroup(games: readonly (readonly [string | null, string | null])[]): { sides: (string | null)[]; pairs: [number, number][] } {
  return { sides: games.flatMap((g) => [g[0], g[1]]), pairs: games.map((_, i) => [2 * i, 2 * i + 1] as [number, number]) };
}

// ── The team name, row 2 of a half: shrinks to fit down to 11pt, never "…" ───────────────────────────────────────────────────


/** The smallest a name is drawn (the app's floor). */
export const NAME_FLOOR_PT = 11;

/** How wide a name draws at a size: the estimate, or the face's own advances (nameWidth.heavyNameWidth). */
export type NameWidth = (name: string, fontPt: number) => number;

/**
 * The name sits on its own line across the half, on its outer edge, and shrinks to fit that line down to 11pt. Only a name still
 * too wide at 11pt (a 20-letter all-capitals one) goes onto TWO even lines. `inner` is the half less its two paddings; unknown
 * (0): one line. The width estimate over-estimates a little (gameNight.estimateNameWidth), so a name splits only when it must.
 */
export function nameNeedsTwoLines(name: string, inner: number, widthOf: NameWidth = estimateNameWidth): boolean {
  return inner > 0 && widthOf(name, NAME_FLOOR_PT) > inner;
}

/** The gap between a name and its W / L / T badge. */
const BADGE_GAP = 8;
/** A badged name takes no shrink-to-fit from iOS (see the Scoreboard): the fit keeps this much in hand for layout rounding. */
const BADGED_NAME_MARGIN = 0.97;

/** The width a half's name is fitted into (nameFit). `badgeW`: the badge beside it, or null. */
export function nameRoom(halfWidth: number, badgeW: number | null): number {
  const inner = halfWidth - 2 * HALF_PAD;
  return badgeW === null ? inner : (inner - badgeW - BADGE_GAP) * BADGED_NAME_MARGIN;
}

/** Two even lines, so no lone letter is left on the second ("MAMMOTHWOMB / ATWARLORD", not "MAMMOTHWOMBATWARLOR / D"). */
export function splitNameEvenly(name: string): string {
  const letters = Array.from(name);
  const half = Math.ceil(letters.length / 2);
  return `${letters.slice(0, half).join('')}\n${letters.slice(half).join('')}`;
}

/**
 * The name's drawn size, worked out here and not left to RN's `adjustsFontSizeToFit`: on iOS that shrink does not act at all on a
 * Dynamic-Type-scaled, capped Text (at AX5 "FearlessMongoose999" stayed at its full 19.5pt and was cut at the card's edge, even with the
 * floor lowered), so the name gets an explicit size, the amounts' way. Its own size when it fits; otherwise the size that fits `inner`,
 * never under 11pt; a name still too wide at 11pt goes on two even lines and is sized to its longer line. The width estimate runs a
 * little wide (gameNight.estimateNameWidth), so the name can come out a touch smaller than it had to, never cut.
 */
export function nameFit(name: string, ownPt: number, inner: number, widthOf: NameWidth = estimateNameWidth): { fontPt: number; twoLines: boolean } {
  if (!(inner > 0)) return { fontPt: ownPt, twoLines: false };
  const twoLines = nameNeedsTwoLines(name, inner, widthOf);
  const lines = twoLines ? splitNameEvenly(name).split('\n') : [name];
  const widest = Math.max(...lines.map((l) => widthOf(l, ownPt)));
  if (widest <= inner) return { fontPt: ownPt, twoLines };
  return { fontPt: Math.min(ownPt, Math.max(NAME_FLOOR_PT, Math.floor((ownPt * inner) / widest * 10) / 10)), twoLines };
}

// ── A finished game's W / L / T badge, beside a name ─────────────────────────
export const RESULT_BADGE_PT = 11;
export const RESULT_BADGE_PAD = 8;
export const RESULT_BADGE_H = 20;
/** The badge letters at weight 800, in ems. */
const BADGE_LETTER_EM: Record<'W' | 'L' | 'T', number> = { W: 1, L: 0.6, T: 0.68 };

/** The badge's width at a text scale: the letter and 8pt either side. The name's room gives it up (with the 8pt gap). */
export function resultBadgeWidth(result: 'W' | 'L' | 'T', scale: number): number {
  return Math.ceil(BADGE_LETTER_EM[result] * RESULT_BADGE_PT * scale) + 2 * RESULT_BADGE_PAD;
}

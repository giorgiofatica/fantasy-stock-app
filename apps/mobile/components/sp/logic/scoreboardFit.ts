// Stockpile — the Scoreboard's two totals under the NUMBER FIT rule (numberFit.ts; Giorgio, 2026-12-11, #call-number-fit "B").
// A game's two totals are ONE group: the same size, the widest one's; the cents all or none; and a NEAR TIE keeps its cents (a
// game's totals are compared, so dropping them must never hide who leads). Pure, for tests-deno. The same card draws Matchup's
// scoreboard (hero), All matchups' games and the recap's (compact), and Home's This week's (ThisWeekCard has its own digits).
import { NUMBER_GAP, fitAmounts, ownSize, type FitResult } from './numberFit';

export type ScoreboardSize = 'hero' | 'compact';

/** The totals: score.xl 32pt / 36 (hero), score.lg 28pt / 30 (compact), both ExtraBold, both capped at 1.2× (tokens/type.ts). */
export const TOTAL_PT: Record<ScoreboardSize, number> = { hero: 32, compact: 28 };
export const TOTAL_LINE: Record<ScoreboardSize, number> = { hero: 36, compact: 30 };
export const TOTAL_MAX_SCALE = 1.2;
/** A half's padding a side (a card keeps its 16: above the rule's 8pt floor). */
export const HALF_PAD = 16;

export interface TotalsFit {
  /** Each side's amount to print, in order; null where that side prints no amount (the dash, a bye's missing side). */
  texts: (string | null)[];
  fontPt: number;
  lineHeight: number;
  step: FitResult['step'];
}

/**
 * `sides`: each side's amount in FULL form (formatMoney, sign always), or null when it draws no amount. `halfWidth` is one half's
 * measured width (0 / unknown until laid out: the amounts keep their own size, never shrunk on a guess).
 */
export function scoreboardTotalsFit(opts: { size: ScoreboardSize; fontScale: number; halfWidth: number; sides: readonly (string | null)[] }): TotalsFit {
  const { size, fontScale, halfWidth, sides } = opts;
  const own = ownSize(TOTAL_PT[size], fontScale, TOTAL_MAX_SCALE);
  const amounts = sides.filter((s): s is string => s !== null);
  const room = halfWidth > 0 ? halfWidth - 2 * Math.max(HALF_PAD, NUMBER_GAP) : null;
  const fit = fitAmounts({ texts: amounts, room, ownPt: own, face: 'ExtraBold', compare: amounts.length > 1 });
  let next = 0;
  return {
    texts: sides.map((s) => (s === null ? null : fit.texts[next++])),
    fontPt: fit.fontPt,
    lineHeight: Math.round(ownSize(TOTAL_LINE[size], fontScale, TOTAL_MAX_SCALE) * (fit.fontPt / own)),
    step: fit.step,
  };
}

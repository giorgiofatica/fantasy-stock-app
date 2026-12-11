// Stockpile — the season-over card's two money tiles (Season gain, Best week) under the NUMBER FIT rule (components/sp/logic/numberFit.ts;
// Giorgio, 2026-12-11, #call-number-fit "B"). The two tiles are ONE group, like the boxes of any tile grid: the same size, the cents
// all or none. <Money> used to shrink to fit (adjustsFontSizeToFit, floor 0.7) and then CLIP, so a seven-figure amount at the
// largest text sizes lost its trailing digits (Copilot, PR #730). The room is known only after layout (a tile's width), so it is
// measured and passed in; until measured, the amounts keep their own size.
// Pure, for tests-deno.
import { formatMoney } from '../../components/sp/logic/money';
import { faceOfFamily, fitAmounts, ownSize, type FitStep } from '../../components/sp/logic/numberFit';
import { type as typeTokens } from '../../constants/tokens/type';

const HEADLINE = typeTokens.headline;

export interface SeasonTilesMeasure {
  /** The Season gain tile's width (the room for its letters; the tile has no padding of its own). */
  seasonW: number | null;
  /** The Best week tile's width. Its row wraps: when "Week N · " and the amount do not fit side by side, the amount takes its own line
   *  and the whole tile width, so the room is the tile's, never the tile less the prefix (which would crush the amount in a narrow tile). */
  bestW: number | null;
}

/** The room for the group: the narrowest tile shown. null until every shown tile is measured. */
export function seasonTilesRoom({ seasonW, bestW }: SeasonTilesMeasure, hasBest: boolean): number | null {
  if (seasonW === null) return null;
  if (!hasBest) return seasonW;
  return bestW === null ? null : Math.min(seasonW, bestW);
}

export interface SeasonTilesFit {
  /** What to print: [season gain, best-week gain or null when there is no best week]. */
  texts: [string, string | null];
  /** The ONE size, in points: already includes the phone's text scale and the headline cap. */
  fontPt: number;
  lineHeight: number;
  step: FitStep;
}

export function seasonTilesFit(opts: { gain: number; bestGain: number | null; fontScale: number } & SeasonTilesMeasure): SeasonTilesFit {
  const { gain, bestGain, fontScale } = opts;
  const full = [formatMoney(gain, { sign: 'always' }), ...(bestGain === null ? [] : [formatMoney(bestGain, { sign: 'always' })])];
  const own = ownSize(HEADLINE.fontSize, fontScale, HEADLINE.maxScale ?? 1);
  const fit = fitAmounts({
    texts: full,
    room: seasonTilesRoom(opts, bestGain !== null),
    ownPt: own,
    face: faceOfFamily(HEADLINE.fontFamily),
    letterSpacing: HEADLINE.letterSpacing,
  });
  const ownLine = ownSize(HEADLINE.lineHeight, fontScale, HEADLINE.maxScale ?? 1);
  return {
    texts: [fit.texts[0], bestGain === null ? null : fit.texts[1]],
    fontPt: fit.fontPt,
    lineHeight: Math.round(ownLine * (fit.fontPt / own)),
    step: fit.step,
  };
}

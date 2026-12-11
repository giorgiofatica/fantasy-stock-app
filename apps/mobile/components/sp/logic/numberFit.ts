// Stockpile — the NUMBER FIT rule (Giorgio, 2026-12-11, #call-number-fit, his pick "B"; his words, build 18 notes: "the numbers
// in the weekly results need to be resized ... if the number is big like one that is 5 digits and then a +/-, the number is
// too close to the border and is weird. there should be a set formatting rule for the app about how much distance there is
// between a number or text inside of a card/box and the border"). Pure, for tests-deno; docs/design/screens/number-fit-1211.jsx
// is the board (its `fit()` is this file's ladder, measured in the page instead of from the font).
//
// THE RULE
// - Nothing inside a box (card, tile, row, pill, chip, a scoreboard half) comes closer than NUMBER_GAP (8pt) to the box's edge,
//   measured from the LETTERS. Cards keep their 16pt; this is the floor for everything inside one.
// - Amounts side by side in like boxes (the season tiles; a game's two totals) are drawn at ONE size: the widest one's.
// - Money is one line, never wraps, and is never cut with "…". The ladder for an amount that does not fit, in order:
//     1. its own size;
//     2. smaller, down to 80% of its size (never under 11pt);
//     3. still too wide: the cents drop, rounded to the dollar ("−$12,793.32" -> "−$12,793"), and it is fitted again (1-2).
//   The box never grows. VoiceOver and the week's own screen keep the full amount with cents.
// - Within a group the cents are ALL or NONE: if one amount drops them, the whole group does.
// - A near tie keeps its cents: where two totals are compared (a game's two sides), if dropping the cents would make them
//   read the same while they differ (−$12,128.10 / −$12,128.40: who leads?), the whole group KEEPS its cents at the smaller
//   size (step 2 continues below 80%, never under 11pt).
//
// WHY MEASURED FROM THE FONT, NOT BY iOS: `adjustsFontSizeToFit` on a frame iOS has not laid out yet shrinks the text to ~40%
// (holdingFit.ts, RosterRow.tsx), and it cannot drop cents or give a group one size. So the size is computed here, from
// Archivo's real tabular advance widths, and handed to the Text as an explicit size.
import { wholeDollarMoney } from './money';

/** The least distance, in points, from any letter to the edge of the box it sits in. */
export const NUMBER_GAP = 8;
/** The app's smallest text: an amount never shrinks under it. */
export const FIT_FLOOR_PT = 11;
/** Step 2's floor: an amount shrinks to this share of its own size before its cents drop. */
export const FIT_SHRINK = 0.8;

export type MoneyFace = 'Regular' | 'Medium' | 'SemiBold' | 'Bold' | 'ExtraBold';

/**
 * Archivo's TABULAR advance widths in em (unitsPerEm 1000) for the glyphs an amount holds, read from
 * assets/fonts/archivo/Archivo-<Face>.ttf (fontTools: cmap, the `tnum` GSUB substitution, hmtx). Every digit is the same width
 * (asserted at generation), so a figure's width is digits x `digit` and the rest. The sp variants that carry numbers all set
 * tabular-nums (constants/tokens/type.ts).
 */
export const MONEY_EM: Readonly<Record<MoneyFace, Readonly<Record<string, number>>>> = {
  Regular: { digit: 0.568, ',': 0.277, '.': 0.277, $: 0.51, '+': 0.625, '−': 0.625, '-': 0.333, '%': 0.95, ' ': 0.209 },
  Medium: { digit: 0.573, ',': 0.288, '.': 0.288, $: 0.524, '+': 0.63, '−': 0.63, '-': 0.333, '%': 0.958, ' ': 0.205 },
  SemiBold: { digit: 0.579, ',': 0.3, '.': 0.3, $: 0.541, '+': 0.636, '−': 0.636, '-': 0.333, '%': 0.966, ' ': 0.2 },
  Bold: { digit: 0.598, ',': 0.307, '.': 0.307, $: 0.556, '+': 0.641, '−': 0.641, '-': 0.333, '%': 0.973, ' ': 0.196 },
  ExtraBold: { digit: 0.627, ',': 0.318, '.': 0.318, $: 0.579, '+': 0.649, '−': 0.649, '-': 0.333, '%': 0.984, ' ': 0.189 },
};
/** A glyph not in the table is wider than a digit: it can only make the fit a little cautious, never let a number clip. */
const FALLBACK_EM = 0.7;

/** The face a type token's `fontFamily` ("Archivo-ExtraBold") draws; an unknown family is the widest face. */
export function faceOfFamily(family: string): MoneyFace {
  const m = /Archivo-(Regular|Medium|SemiBold|Bold|ExtraBold)$/.exec(family);
  return (m ? m[1] : 'ExtraBold') as MoneyFace;
}

/** The face a CSS-style weight draws (resolveFontFamily's map: components/sp/logic/fontWeight.ts). */
export function faceOfWeight(weight: string | number | undefined, fallback: MoneyFace): MoneyFace {
  switch (String(weight)) {
    case '400': case 'normal': return 'Regular';
    case '500': return 'Medium';
    case '600': return 'SemiBold';
    case '700': case 'bold': return 'Bold';
    case '800': case '900': return 'ExtraBold';
    default: return fallback;
  }
}

/** A string's width in em (letter-spacing excluded) in `face`. */
export function amountEm(text: string, face: MoneyFace): number {
  const t = MONEY_EM[face];
  let em = 0;
  for (const ch of text) em += /\d/.test(ch) ? t.digit : t[ch] ?? FALLBACK_EM;
  return em;
}

/** A string's width in points at `fontPt`, with `letterSpacing` (points, constant: iOS does not scale it) after every glyph. */
export function amountWidth(text: string, face: MoneyFace, fontPt: number, letterSpacing = 0): number {
  return amountEm(text, face) * fontPt + letterSpacing * Array.from(text).length;
}

/** The largest size at which `text` fits `room`, in points (before any cap on the size). */
function sizeToFit(text: string, face: MoneyFace, room: number, letterSpacing: number): number {
  const n = Array.from(text).length;
  return (room - letterSpacing * n) / (amountEm(text, face) || 1);
}

export interface FitInput {
  /** The group's amounts, each in its FULL form (with cents), as the screen would print them. */
  texts: readonly string[];
  /** The room for the letters, in points: the box's width less its padding (>= NUMBER_GAP a side). null: not laid out yet. */
  room: number | null;
  /** The amounts' own size in points, Dynamic Type and the variant's cap already applied. */
  ownPt: number;
  face: MoneyFace;
  letterSpacing?: number;
  /** The amounts are COMPARED (a game's two totals): a near tie keeps its cents. */
  compare?: boolean;
  /** Step 3 is allowed (money). false: an amount with no cents to drop (a percent) only shrinks, to the 11pt floor. */
  dropCents?: boolean;
  /** The last step of a near tie (the Design Lead's note, 2026-12-11): points of room the box's inner gap can give back (8pt down
   *  to 4pt) when a near-tie pair still does not fit at 11pt with its cents. 0 / absent: the gap never gives way. */
  tieSlack?: number;
  /** WHICH amounts are compared, as index pairs into `texts` (a list of games: each game's two totals, never a total against another
   *  game's). Absent with `compare`: every pair. */
  pairs?: readonly (readonly [number, number])[];
}

export type FitStep = 'own' | 'shrunk' | 'dollars' | 'unmeasured';

export interface FitResult {
  /** The ONE size for the whole group, in points. */
  fontPt: number;
  /** What to print, in the same order: full amounts, or every amount in whole dollars. */
  texts: string[];
  step: FitStep;
  /** A near-tie pair needed the box's inner gap to give way (`tieSlack`): the caller closes that gap by that much. */
  gapGivesWay?: boolean;
}

/** Two amounts that differ but read the same once rounded to the dollar: dropping the cents would hide who leads. */
export function hidesLeader(full: readonly string[], dollars: readonly string[], pairs?: readonly (readonly [number, number])[]): boolean {
  if (pairs) return pairs.some(([i, j]) => full[i] !== undefined && full[j] !== undefined && full[i] !== full[j] && dollars[i] === dollars[j]);
  for (let i = 0; i < full.length; i++) {
    for (let j = i + 1; j < full.length; j++) {
      if (full[i] !== full[j] && dollars[i] === dollars[j]) return true;
    }
  }
  return false;
}

/** The ladder, for one group of amounts that share a size. */
export function fitAmounts({ texts, room, ownPt, face, letterSpacing = 0, compare = false, dropCents = true, tieSlack = 0, pairs }: FitInput): FitResult {
  const full = [...texts];
  if (room == null || !(room > 0) || full.length === 0) return { fontPt: ownPt, texts: full, step: 'unmeasured' };
  const need = (ts: readonly string[]) => Math.min(ownPt, ...ts.map((s) => sizeToFit(s, face, room, letterSpacing)));
  const floorPt = Math.min(ownPt, FIT_FLOOR_PT);
  const shrinkFloor = Math.min(ownPt, Math.max(FIT_FLOOR_PT, FIT_SHRINK * ownPt));

  // Steps 1-2: own size, then smaller down to 80% of it (never under 11pt).
  const size = need(full);
  if (size >= shrinkFloor) return { fontPt: size, texts: full, step: size >= ownPt ? 'own' : 'shrunk' };

  // Past 80%: a percent (nothing to drop) only keeps shrinking, to the floor.
  if (!dropCents) return { fontPt: Math.max(size, floorPt), texts: full, step: 'shrunk' };

  // Step 3: every amount in the group drops its cents (all or none), then the group is fitted again.
  const dollars = full.map(wholeDollarMoney);
  // A near tie keeps its cents, at the smaller size, down to 11pt; still too wide there, the box's inner gap gives way (8 to 4pt):
  // the amount is never cut and never wraps.
  if (compare && hidesLeader(full, dollars, pairs)) {
    if (size >= floorPt || !(tieSlack > 0)) return { fontPt: Math.max(size, floorPt), texts: full, step: 'shrunk' };
    const wide = Math.min(ownPt, ...full.map((s) => sizeToFit(s, face, room + tieSlack, letterSpacing)));
    return { fontPt: Math.max(wide, floorPt), texts: full, step: 'shrunk', gapGivesWay: true };
  }
  return { fontPt: Math.max(need(dollars), floorPt), texts: dollars, step: 'dollars' };
}

export interface GroupFit extends Omit<FitResult, 'texts'> {
  /** What each slot prints, in the order given: its form (full, or whole dollars), or null for a slot that draws no amount. */
  texts: (string | null)[];
}

/**
 * One group of amounts that share ONE size and ONE cents choice, spread over slots that may draw nothing (a dash, a bye, an unknown
 * week: null, which leaves the group). A column of stock rows, or every total in a week's list of games, is such a group (the Design
 * Lead's ruling, 2026-12-11: a COLUMN is the group, not a row). `pairs` index the SLOTS (before nulls leave): the totals of one game,
 * so only those can hide a leader.
 */
export function fitGroup(input: Omit<FitInput, 'texts' | 'pairs'> & { texts: readonly (string | null)[]; pairs?: readonly (readonly [number, number])[] }): GroupFit {
  const { texts, pairs, ...rest } = input;
  const slotToAmount = new Map<number, number>();
  const amounts: string[] = [];
  texts.forEach((t, i) => {
    if (t === null) return;
    slotToAmount.set(i, amounts.length);
    amounts.push(t);
  });
  const mapped = pairs
    ?.map(([a, b]) => [slotToAmount.get(a), slotToAmount.get(b)] as const)
    .filter((p): p is readonly [number, number] => p[0] !== undefined && p[1] !== undefined);
  const fit = fitAmounts({ ...rest, texts: amounts, compare: rest.compare && (pairs ? (mapped?.length ?? 0) > 0 : amounts.length > 1), pairs: mapped });
  return { ...fit, texts: texts.map((t, i) => (t === null ? null : fit.texts[slotToAmount.get(i)!])) };
}

/** The size a Text draws at: its base size at the phone's text scale, the variant's cap applied (RN's maxFontSizeMultiplier). */
export function ownSize(basePt: number, fontScale: number, cap: number | undefined): number {
  const scale = Number.isFinite(fontScale) && fontScale > 0 ? fontScale : 1;
  return basePt * (cap === undefined ? scale : Math.min(scale, cap));
}

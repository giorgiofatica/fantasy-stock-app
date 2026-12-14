/**
 * yourSeason: the tiles of Home's "Your season" strip (Design Lead build spec, 2026-11-03;
 * PRODUCT_RULES "No chart on Home"). Pure, so the rules are tested under Deno
 * (tests-deno/home-your-season.test.ts).
 *
 * One tile per week that has a row for YOU in the same matchup rows League › Schedule reads.
 * A week with no row is not drawn: a playoff week before the bracket names your opponent,
 * and the weeks after you are eliminated or missed the playoffs.
 *
 * The result of a played week is NEVER derived here from two gains (a tie would read as a
 * loss): it comes from the view model's `weeklyResults`, the one list that decides W / L / T.
 * A past week with no gain yet is `unscored`: a dash, never a W, an L or a Bye (the partial
 * state: the guards here were keyed on "scored or not scored", and a half-posted week read
 * as a bye).
 */

import { formatMoney } from '../../components/sp/logic/money';
import { NUMBER_GAP, fitAmounts, ownSize, type FitResult } from '../../components/sp/logic/numberFit';
import { type as typeTokens } from '../../constants/tokens/type';
import { seasonTileWeekLabel, LIVE_CHIP, SEASON_TILE_BYE, SEASON_TILE_CLOSED, SEASON_TILE_SCORING, SEASON_TILE_UNSCORED } from './homeCopy';
import type { PhaseResult } from './homePhase';
import type { WeekResult } from '../game/weekResult';

/** The one result type (lib/game/weekResult), under the strip's name. */
export type SeasonResult = WeekResult;

/** A result row, as `buildHomeViewModel.weeklyResults` carries it. */
export interface SeasonWeeklyResult {
  week: number;
  gain: number;
  result: SeasonResult | 'BYE';
}

/** The raw matchup rows `get_home_league` returns. */
export interface SeasonMatchupRow {
  week_number: number;
  is_playoff: boolean;
  team1_user_id: string | null;
  team2_user_id: string | null;
  team1_gain: number | null;
  team2_gain: number | null;
}

/** What the THIS WEEK tile shows in its middle: the live dot, the hollow ring (market closed,
 * scoring, a playoff opponent not named yet), the result letter, or "Bye". Never a score. */
export type ThisWeekMiddle = 'live' | 'ring' | 'result' | 'bye';

/** `round`: a playoff week's tile is named after its round ("Wild card", "Semifinals", "Final") in place of "Wk N" (Giorgio,
 * 2026-12-12, Home without the small lines). Absent or null: a regular week. */
export type SeasonTile = { round?: string | null } & (
  | { kind: 'played'; week: number; result: SeasonResult; gain: number }
  | { kind: 'unscored'; week: number }
  | { kind: 'bye'; week: number }
  /** `gain`: your amount, only once the week is final (null / absent while it runs, is closed or is being scored). */
  | { kind: 'this'; week: number; middle: ThisWeekMiddle; result: SeasonResult | null; gain?: number | null; reason: 'live' | 'closed' | 'scoring' | 'pending' | 'scored' | 'bye'; showLive: boolean }
  | { kind: 'upcoming'; week: number; opponent: string; opponentCrestId?: string | null }
);

type ThisTile = Extract<SeasonTile, { kind: 'this' }>;

/** The word under this week's marker: the state the card's chip used to say. Nothing under a final letter (the amount is there),
 * a bye, or a playoff opponent not named yet. */
export function tileBottomWord(tile: ThisTile): string | null {
  switch (tile.reason) {
    case 'live': return LIVE_CHIP;
    case 'closed': return SEASON_TILE_CLOSED;
    case 'scoring': return SEASON_TILE_SCORING;
    default: return null;
  }
}

/** The week the This week card is about, or null when Home has no this-week tile. A playoff
 * bye's own `week` names the LATER round (homePhase's laterPlayoffWeek), so the week you sit
 * out is the league's current week. */
export function thisWeekNumber(phase: PhaseResult, currentWeek: number): number | null {
  switch (phase.kind) {
    case 'live_open':
    case 'live_closed':
    case 'scoring':
    case 'scored':
    case 'bye':
    case 'playoff_pending':
      return phase.week;
    case 'playoff_bye':
      return currentWeek;
    default:
      return null;
  }
}

/** Whether the strip shows at all: in-season Home phases only. */
export function seasonStripShown(phaseKind: PhaseResult['kind']): boolean {
  return !['pre_draft', 'drafting', 'pre_season', 'complete'].includes(phaseKind);
}

function thisTile(phase: PhaseResult, week: number, r: SeasonWeeklyResult | undefined): SeasonTile {
  switch (phase.kind) {
    case 'live_open':
      return { kind: 'this', week, middle: 'live', result: null, gain: null, reason: 'live', showLive: true };
    case 'live_closed':
      return { kind: 'this', week, middle: 'ring', result: null, gain: null, reason: 'closed', showLive: false };
    case 'scoring':
      return { kind: 'this', week, middle: 'ring', result: null, gain: null, reason: 'scoring', showLive: false };
    case 'playoff_pending':
      return { kind: 'this', week, middle: 'ring', result: null, gain: null, reason: 'pending', showLive: false };
    case 'bye':
    case 'playoff_bye':
      return { kind: 'this', week, middle: 'bye', result: null, gain: null, reason: 'bye', showLive: false };
    case 'scored':
      // A scored week with nobody across was a bye; one with a result shows its letter.
      if (r && r.result === 'BYE') return { kind: 'this', week, middle: 'bye', result: null, gain: null, reason: 'bye', showLive: false };
      if (r) return { kind: 'this', week, middle: 'result', result: r.result as SeasonResult, gain: r.gain, reason: 'scored', showLive: false };
      // Scored per the phase but no result in the list: never a guessed letter.
      return { kind: 'this', week, middle: 'ring', result: null, gain: null, reason: 'scoring', showLive: false };
    default:
      return { kind: 'this', week, middle: 'ring', result: null, gain: null, reason: 'scoring', showLive: false };
  }
}

export function buildSeasonTiles(args: {
  myUserId: string;
  phase: PhaseResult;
  currentWeek: number;
  matchups: SeasonMatchupRow[];
  weeklyResults: SeasonWeeklyResult[];
  nameOf: (userId: string) => string;
  /** The opponent's worn crest, from the same standings row as the name. */
  crestOf?: (userId: string) => string | null;
  /** A playoff week's round name (playoffRoundLabelForWeek for this league), or null. */
  roundOf?: (week: number) => string | null;
}): SeasonTile[] {
  const { myUserId, phase, currentWeek, matchups, weeklyResults, nameOf, crestOf, roundOf } = args;
  const thisWeek = thisWeekNumber(phase, currentWeek);
  const resultOf = new Map(weeklyResults.map((r) => [r.week, r]));

  const mine = matchups
    .filter((m) => m.team1_user_id === myUserId || m.team2_user_id === myUserId)
    .sort((a, b) => a.week_number - b.week_number);

  const tiles: SeasonTile[] = [];
  const seen = new Set<number>();
  for (const m of mine) {
    if (seen.has(m.week_number)) continue;
    seen.add(m.week_number);
    const week = m.week_number;
    const isMe1 = m.team1_user_id === myUserId;
    const opponentId = isMe1 ? m.team2_user_id : m.team1_user_id;
    // A regular-season row with nobody across is a bye; a PLAYOFF row with nobody across is
    // a bracket slot not named yet, which is not a bye and is not drawn until it is named.
    const noOpponent = opponentId === null;
    const bye = noOpponent && !m.is_playoff;
    const r = resultOf.get(week);
    const named = (tile: SeasonTile): SeasonTile => (m.is_playoff && roundOf ? { ...tile, round: roundOf(week) } : tile);

    if (thisWeek !== null && week === thisWeek) {
      tiles.push(named(thisTile(phase, week, r)));
      continue;
    }
    if (thisWeek !== null && week > thisWeek) {
      if (bye) tiles.push({ kind: 'bye', week });
      else if (!noOpponent) tiles.push(named({ kind: 'upcoming', week, opponent: nameOf(opponentId), opponentCrestId: crestOf ? crestOf(opponentId) : null }));
      continue;
    }
    // A past week.
    if (bye) tiles.push({ kind: 'bye', week });
    else if (noOpponent) continue;
    else if (r && r.result !== 'BYE') tiles.push(named({ kind: 'played', week, result: r.result, gain: r.gain }));
    else tiles.push(named({ kind: 'unscored', week }));
  }

  // The week you sit out in the playoffs has no row of your own: its tile is the league's
  // current week, drawn from the phase alone, in its place among the others. (Any other phase
  // that names a week has a row for it: with none, nothing is invented.)
  if (phase.kind === 'playoff_bye' && thisWeek !== null && !tiles.some((t) => t.week === thisWeek)) {
    const at = tiles.findIndex((t) => t.week > thisWeek);
    // Named after the week you SIT OUT, not the later round `phase.round` names.
    const tile: SeasonTile = { ...thisTile(phase, thisWeek, undefined), round: roundOf ? roundOf(thisWeek) : null };
    if (at === -1) tiles.push(tile);
    else tiles.splice(at, 0, tile);
  }
  return tiles;
}

// ── Look ───────────────────────────────────────────────────────────────────
/** The tile, at Large text. 72 wide (was 54): with NUMBER_GAP (8) of padding a side the week's amount keeps 56pt for its letters,
 * which holds "−$793.32" at 12pt with its cents (number fit, 2026-12-11). */
export const TILE_WIDTH = 72;
/** The tile's padding a side: the rule's 8pt from the box's edge to the letters (was 2). */
export const TILE_PAD = NUMBER_GAP;
export const TILE_MIN_HEIGHT = 76;
export const TILE_RADIUS = 12;
export const TILE_GAP = 6;
/** The row's leading inset: Wk 1 lines up with the content. */
export const ROW_LEAD = 20;
/** Tiles scale with the text size to this factor; the W / L / T glyph caps at 2.0x. */
export const TILE_MAX_SCALE = 2.1;
export const GLYPH_MAX_SCALE = 2.0;
/** In a tile the label never outranks the value: glyph (2.0x) > score (SCORE_MAX_SCALE, fits to a
 * 0.7x floor) >= "Wk N" / "Live" (this cap). The chip's own cap, `type.tag.maxScale`, not a hand-typed number (Design Lead
 * gate, 2026-11-03: at AX5 "Wk 4" read loudest and "+$72.10" quietest). "Bye" or a dash in the
 * GLYPH slot is the tile's state, not a label, so it keeps GLYPH_MAX_SCALE. */
export const LABEL_MAX_SCALE = typeTokens.tag.maxScale as number;
/** The score's own cap is the same token's: `score.sm` alone caps at 1.3x, which left a score a
 * hair SHORTER than its label at AX5 (measured: digits 33px vs "Wk 4" 35px at 3x). It never caps
 * below the label's, so score >= label, and the ExtraBold weight keeps it the louder of the two. */
export const SCORE_MAX_SCALE = LABEL_MAX_SCALE;
export const SCORE_MIN_FONT_SCALE = 0.7;

/** The tile's score: 12pt in the Bold face (the style's fontWeight 700, YourSeason.tsx), one line, capped at SCORE_MAX_SCALE. */
export const SCORE_PT = 12;
export const SCORE_LINE = 16;

export function tileScale(fontScale: number): number {
  return Number.isFinite(fontScale) ? Math.min(Math.max(fontScale, 1), TILE_MAX_SCALE) : 1;
}
export function tileWidth(fontScale: number): number {
  return TILE_WIDTH * tileScale(fontScale);
}
export function tileMinHeight(fontScale: number): number {
  return TILE_MIN_HEIGHT * tileScale(fontScale);
}

// A tile's top line is `caption` (Archivo Medium 12). The round names' widths in em, from the font's advance widths (the closed
// set playoffs.ts names). A name outside it is taken as wider than any of them per letter, so a tile can only be too wide.
const ROUND_EM: Readonly<Record<string, number>> = { 'Wild card': 4.205, Semifinals: 4.738, Final: 2.21, Quarterfinals: 5.874, 'Round of 16': 5.437 };
const FALLBACK_LETTER_EM = 0.62;

/** Each tile's width: the common one, or wider where a playoff round's name needs it (the name keeps its size and 8pt a side). */
export function tileWidths(tiles: readonly SeasonTile[], fontScale: number): number[] {
  const common = tileWidth(fontScale);
  const scale = Number.isFinite(fontScale) ? Math.min(fontScale, LABEL_MAX_SCALE) : 1;
  const pt = typeTokens.caption.fontSize * scale;
  return tiles.map((t) => {
    if (!t.round) return common;
    const em = ROUND_EM[t.round] ?? t.round.length * FALLBACK_LETTER_EM;
    return Math.max(common, Math.ceil(em * pt) + 2 * TILE_PAD + 2);
  });
}

/** The amounts the strip prints, in tile order: every played week, and this week once it is final. ONE number-fit group. */
export function stripGains(tiles: readonly SeasonTile[]): number[] {
  return tiles.flatMap((t) => (t.kind === 'played' ? [t.gain] : t.kind === 'this' && t.gain != null ? [t.gain] : []));
}

/**
 * The strip's scores, fitted as ONE group (number fit): every played tile's amount in the same size, the widest one's, and the
 * cents all or none. `amounts` are the played tiles' gains in order. Pure: the room is known (a tile's width less its padding),
 * so nothing is measured.
 */
export function seasonScoreFit(gains: readonly number[], fontScale: number): FitResult {
  return fitAmounts({
    texts: gains.map((g) => formatMoney(g, { sign: 'always' })),
    room: tileWidth(fontScale) - 2 * TILE_PAD,
    ownPt: ownSize(SCORE_PT, fontScale, SCORE_MAX_SCALE),
    face: 'Bold',
  });
}

/** Once the row opens scrolled (k >= 1), the leading tile sits this far from the screen's edge: the
 * gap, so the tile BEFORE it ends exactly at the edge and no fragment of it shows. With the 20pt
 * gutter instead, 14pt of the previous tile (its score's last digits) would show there: a money
 * fragment reads as a glyph (Design Lead gate, 2026-11-03). At k = 0 Wk 1 sits on the 20pt gutter. */
export const SCROLLED_LEAD = TILE_GAP;

/**
 * Where the row opens: a WHOLE number of tiles, k × (tile + gap) plus the (ROW_LEAD − SCROLLED_LEAD)
 * that parks tile k+1 at SCROLLED_LEAD, so no tile is ever cut at the left edge. k is the smallest
 * that shows the anchor tile (this week's, else the last drawn) in full, so the row stays as far
 * left as it can: 0 while it all fits (weeks 1 to 6 at Large on a 390pt screen), with Wk 1 on
 * the gutter. The next tile peeks at the right when there is room, a partial tile there being the
 * sign that the row scrolls. Only the OPENING position is rounded; scrolling is free. Computed,
 * never persisted; the row is remounted on a league switch and a font-scale change.
 *
 * `trailing` is the row's padding after its last tile: ROW_LEAD, or more when the opening would
 * otherwise pass the end of the content (an anchor at or near the last tile, as an eliminated
 * player's strip is), so that opening is reachable.
 */
export function openingLayout(args: { tileCount: number; anchorIndex: number; fontScale: number; viewportWidth: number; widths?: readonly number[] }): { offset: number; trailing: number } {
  const { tileCount, anchorIndex, viewportWidth } = args;
  if (tileCount <= 0 || anchorIndex < 0 || !(viewportWidth > 0)) return { offset: 0, trailing: ROW_LEAD };
  const widths = args.widths ?? Array.from({ length: tileCount }, () => tileWidth(args.fontScale));
  /** Tile `i`'s left edge in the row's content. */
  const leftOf = (i: number) => ROW_LEAD + widths.slice(0, i).reduce((s, w) => s + w, 0) + i * TILE_GAP;
  const anchorRight = leftOf(anchorIndex) + widths[anchorIndex];
  // The smallest whole k with the anchor's right edge inside the screen (a tiny epsilon: an exact fit counts). Never past the anchor.
  const offsetAt = (k: number) => (k === 0 ? 0 : leftOf(k) - SCROLLED_LEAD);
  let k = 0;
  while (k < anchorIndex && anchorRight - offsetAt(k) > viewportWidth + 1e-9) k++;
  const offset = offsetAt(k);
  const base = leftOf(tileCount) - TILE_GAP;
  return { offset, trailing: Math.max(ROW_LEAD, offset + viewportWidth - base) };
}

export function initialOffset(args: { tileCount: number; anchorIndex: number; fontScale: number; viewportWidth: number }): number {
  return openingLayout(args).offset;
}

/** The tile the row opens on: this week's, else the last drawn. */
export function anchorIndex(tiles: SeasonTile[]): number {
  const i = tiles.findIndex((t) => t.kind === 'this');
  return i >= 0 ? i : tiles.length - 1;
}

// ── Taps ───────────────────────────────────────────────────────────────────
export const OPENS_SCHEDULE_HINT = 'Opens League schedule';
export const OPENS_THIS_WEEK_HINT = "Opens this week's matchup";

/** This week opens Matchup; every other tile opens League › Schedule (interim, until a
 * past-week matchup screen exists). */
export function tileTargetsMatchup(tile: SeasonTile): boolean {
  return tile.kind === 'this';
}
export function tileHint(tile: SeasonTile): string {
  return tileTargetsMatchup(tile) ? OPENS_THIS_WEEK_HINT : OPENS_SCHEDULE_HINT;
}

// ── VoiceOver ──────────────────────────────────────────────────────────────
const WORD: Record<SeasonResult, string> = { W: 'won', L: 'lost', T: 'tied' };
const THIS_WEEK_WORDS: Record<Extract<SeasonTile, { kind: 'this' }>['reason'], string> = {
  live: 'live',
  closed: 'market closed',
  scoring: 'scoring',
  pending: 'opponent not set yet',
  scored: '',
  bye: 'bye',
};

/** "Week 3, lost, −$96.40" · "Week 5, bye" · "Week 6, this week, live" · "Week 7, against Paolo M." ·
 * "Week 3, not scored yet". The money is the on-screen amount, read as written. */
export function tileLabel(tile: SeasonTile): string {
  const head = `Week ${tile.week}`;
  const round = tile.round ? `, ${tile.round}` : '';
  switch (tile.kind) {
    case 'played':
      return `${head}${round}, ${WORD[tile.result]}, ${formatMoney(tile.gain, { sign: 'always' })}`;
    case 'unscored':
      return `${head}${round}, not scored yet`;
    case 'bye':
      return `${head}, bye`;
    case 'upcoming':
      return `${head}${round}, against ${tile.opponent}`;
    case 'this':
      return tile.reason === 'scored' && tile.result
        ? `${head}${round}, this week, ${WORD[tile.result]}${tile.gain != null ? `, ${formatMoney(tile.gain, { sign: 'always' })}` : ''}`
        : `${head}${round}, this week, ${THIS_WEEK_WORDS[tile.reason]}`;
  }
}

/** The tile's top line: "Wk N", or the round's name in the playoffs. */
export function tileWeekText(tile: SeasonTile): string {
  return tile.round ?? seasonTileWeekLabel(tile.week);
}
export { SEASON_TILE_BYE, SEASON_TILE_UNSCORED };

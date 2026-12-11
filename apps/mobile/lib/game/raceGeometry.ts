/**
 * The Matchup walkthrough's first picture: the week as a race (Giorgio, 2026-12-10, on the day bars: "i dont get why the matchup
 * card is the bars like that"; the redrawn board, approved: docs/design/screens/walkthrough-fill-1210.jsx, kind 'week'). Both
 * lines start together at the week's first opening and run to a chequered line at its last close; yours finishes higher and
 * wins. No bars, nothing that reads as data.
 *
 * Pure geometry in the picture's own points, so it fills whatever room the card leaves it. The DAYS under the lines are not
 * typed here: they come from weekPictureDays, the same week the line over the picture prints (a holiday week starts on
 * Tuesday; on the longer hours a week can start on Sunday).
 */
import type { WeekPictureDay } from './weekPicture';

/** Where both lines (and the first day) start. */
export const TRACK_START = 4;
/** The room right of the finish line, for the discs and the W. */
export const FINISH_ROOM = 24;
/** The race is never drawn shorter than this (a large text size, where the picture keeps its natural height). */
export const RACE_MIN_HEIGHT = 130;
/** The initials in the discs and the W: the app's 11 pt floor (the board's 10 pt is under it). */
export const MARK_FONT = 11;

const DISC_R = 13;
const BADGE_R = 9;
const FLAG_W = 4;
const FLAG_H = 8;

/** The board's curves, drawn on a 296 x 152 pitch: x is measured from the start, y from the top. */
const PITCH_W = 296;
const PITCH_H = 152;
const START_Y = 84;
/** [control 1, control 2, end] then two smooth segments of [control 2, end], as in the board's path. */
const YOU = [[40, 80], [60, 102], [100, 90], [160, 54], [200, 58], [256, 32], [296, 26]] as const;
const OPP = [[40, 90], [70, 70], [110, 78], [170, 106], [210, 100], [266, 114], [296, 118]] as const;

export interface Point {
  x: number;
  y: number;
}

export interface RaceGeometry {
  start: Point;
  finishX: number;
  /** SVG path data. */
  you: string;
  opp: string;
  youEnd: Point;
  oppEnd: Point;
  discR: number;
  badge: Point & { r: number };
  /** The chequered line's dark squares. */
  flags: { x: number; y: number; w: number; h: number }[];
}

const round = (n: number) => Math.round(n * 10) / 10;

export function raceGeometry(width: number, height: number): RaceGeometry {
  const finishX = width - FINISH_ROOM;
  const sx = (finishX - TRACK_START) / PITCH_W;
  const sy = height / PITCH_H;
  const map = ([x, y]: readonly [number, number]): Point => ({ x: round(TRACK_START + x * sx), y: round(y * sy) });
  const start: Point = { x: TRACK_START, y: round(START_Y * sy) };
  const path = (points: readonly (readonly [number, number])[]) => {
    const [a, b, c, d, e, f, g] = points.map(map);
    const t = (p: Point) => `${p.x} ${p.y}`;
    return `M${t(start)} C ${t(a)}, ${t(b)}, ${t(c)} S ${t(d)}, ${t(e)} S ${t(f)}, ${t(g)}`;
  };
  const youEnd: Point = { x: finishX, y: map(YOU[6]).y };
  const oppEnd: Point = { x: finishX, y: map(OPP[6]).y };
  const flags: RaceGeometry['flags'] = [];
  for (let r = 0; (r + 1) * FLAG_H <= height; r++) {
    // One dark square a row, alternating sides: two columns of a chequered line.
    flags.push({ x: finishX - FLAG_W + (r % 2) * FLAG_W, y: r * FLAG_H, w: FLAG_W, h: FLAG_H });
  }
  return {
    start,
    finishX,
    you: path(YOU),
    opp: path(OPP),
    youEnd,
    oppEnd,
    discR: DISC_R,
    // Clamped so the W is never clipped at the top of a short panel (at RACE_MIN_HEIGHT the end sits near y 22).
    badge: { x: finishX + 14, y: Math.max(BADGE_R, youEnd.y - 14), r: BADGE_R },
    flags,
  };
}

/** The day columns under the lines: they share the track from the start to the finish line, a weekend day narrower. */
export function raceColumns(days: readonly WeekPictureDay[], width: number): { label: string; x: number; width: number }[] {
  const track = width - FINISH_ROOM - TRACK_START;
  const total = days.reduce((sum, d) => sum + d.weight, 0);
  let x = TRACK_START;
  return days.map((d) => {
    const w = (track * d.weight) / total;
    const col = { label: d.label, x, width: w };
    x += w;
    return col;
  });
}

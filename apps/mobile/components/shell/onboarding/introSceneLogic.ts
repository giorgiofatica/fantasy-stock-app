// The three intro cards' one scene, "One line" (Giorgio, 2026-12-09: "B, put it in build 18"; board
// #call-intro-cards, B, build notes in its file header). ONE chart line runs through all three cards across a
// pitch three screens wide: card 1 it draws, card 2 it splits into you and a friend, card 3 the two race to
// Friday's chequered close and yours gets the "W". Pure (no React): every number, table and rule the scene
// uses is here, so the tests read them directly and the component (IntroScene.tsx) only draws them.
//
// Nothing here is a timer on the phone: the pan follows the pager (a swipe drags it, Next runs it), and the
// lines start drawing when a card LANDS. Reduce Motion never plays any of it: each card is its finished frame.

// ── The scene's own coordinates (the board's) ───────────────────────────────────────────────────────────────
export const SCENE_W = 393;
export const SCENE_H = 470;
/** The pitch is this many screens wide: it pans one screen per card. */
export const CARDS = 3;
export const PITCH_W = SCENE_W * CARDS;
export const PITCH_BANDS = 15;
/** The pitch's top and bottom margin inside the scene. */
export const PITCH_PAD = 28;
/** The chequered line at Friday's close. */
export const FINISH_X = 1104;
export const FINISH_HALF = 8;
export const CHECK = 8;

/** The room between the scene and the title under it. */
export const SCENE_TITLE_GAP = 22;
/** The room kept between the card line's last line and the dots under it (at the largest text size the line used to touch them). */
export const SCENE_FOOTER_GAP = 16;
/** Never smaller than this, however long the title is (the title gets the room before the scene does). */
export const SCENE_MIN_H = 240;

/** The line YOU run, and the FRIEND's, which leaves YOU at x 460 (where YOU stands at the end of card 1). */
export const YOU_PATH = 'M 0 318 C 40 306, 70 334, 110 304 S 170 262, 214 280 S 290 226, 340 214 S 410 196, 460 204 S 560 156, 620 168 S 690 138, 730 146 S 830 112, 910 118 S 1030 82, 1104 88';
export const FRIEND_PATH = 'M 460 204 C 520 228, 566 252, 620 244 S 692 272, 730 262 S 830 300, 910 288 S 1030 312, 1104 302';

/** How much of each line is drawn at the end of each card (share of its length). */
export const YOU_SHARE = [0.3, 0.64, 1] as const;
export const FRIEND_SHARE = [0, 0.4, 1] as const;

// ── Timing (ms), after a card lands ─────────────────────────────────────────────────────────────────────────
/** Next runs the pan over this long on this curve; a swipe is the finger's. Never a timer. */
export const PAN_MS = 750;
export const PAN_EASE = [0.3, 0.7, 0.2, 1] as const;
/** The lines draw on after the card has settled: a beat, then this long. */
export const DRAW_DELAY_MS = 400;
export const DRAW_MS = 1900;
export const CHIP_IN_DELAY_MS = 500;
export const CHIP_MS = 300;
export const DISC_MS = 350;
export const FRIEND_IN_DELAY_MS = 200;
export const FRIEND_IN_MS = 200;
/** Card 3: the finish. The ring bursts, the W pops (overshoot), the friend dims, right after the lines land. */
export const RING_MS = 1000;
export const RING_SCALE = 2.6;
export const RING_ALPHA = 0.55;
export const W_POP_MS = 500;
export const W_FROM = 0.3;
export const W_OVERSHOOT = 1.15;
export const DIM_MS = 500;
export const DIM_TO = 0.4;
/** The title slides this far in with its page. */
export const TITLE_SLIDE_PT = 44;
/** A title is gone once its page is this far (in pages) from centre. */
export const TITLE_FADE_AT = 0.55;

// ── The finished frame of each card (Reduce Motion; going back; also where every play ends) ─────────────────
export interface IntroFrame {
  /** Share of YOUR line drawn, 0…1. */
  you: number;
  /** Share of the FRIEND's line drawn, 0…1. */
  friend: number;
  /** 1 = the "NVDA" chip rides YOUR line's tip (card 1), 0 = your initials do. */
  chip: number;
  /** 1 = your initials disc is shown. */
  disc: number;
  /** 1 = the friend's head is shown. */
  friendHead: number;
  /** The finish ring's progress: 0 = hidden (not started), (0, 1) = bursting, 1 = gone. */
  ring: number;
  /** The "W" badge's scale: W_FROM = hidden, 1 = settled. */
  w: number;
  /** The friend's head opacity (dimmed once yours has won). */
  dim: number;
}

export const EMPTY_FRAME: IntroFrame = { you: 0, friend: 0, chip: 0, disc: 0, friendHead: 0, ring: 0, w: W_FROM, dim: 1 };

export function clampCard(card: number): number {
  return Math.min(CARDS - 1, Math.max(0, Math.round(card)));
}

export function restFrame(card: number): IntroFrame {
  const c = clampCard(card);
  return {
    you: YOU_SHARE[c],
    friend: FRIEND_SHARE[c],
    chip: c === 0 ? 1 : 0,
    disc: c === 0 ? 0 : 1,
    friendHead: c === 0 ? 0 : 1,
    ring: 0,
    w: c === CARDS - 1 ? 1 : W_FROM,
    dim: c === CARDS - 1 ? DIM_TO : 1,
  };
}

/** How far the pitch has panned, in the scene's own points, for a pager position in pages (0…2). */
export function panOffset(pages: number): number {
  'worklet';
  const p = Math.min(CARDS - 1, Math.max(0, pages));
  return p * SCENE_W;
}

// ── What plays when a card lands ────────────────────────────────────────────────────────────────────────────
export interface Cue {
  prop: keyof IntroFrame;
  to: number;
  delay: number;
  duration: number;
  /** A pop: it goes past `to` to here first, then settles (the W). */
  overshoot?: number;
}

export type Transition =
  | { kind: 'rest'; frame: IntroFrame }
  | { kind: 'play'; start: IntroFrame; cues: Cue[] };

/**
 * What the scene does when `to` becomes the settled card, coming from `from` (null = the first time it is shown).
 * Only forward moves play, and never under Reduce Motion: going back, a first show on a later card (a capture)
 * and Reduce Motion all show the card's finished frame at once ("going back shows that card's finished frame,
 * no replay").
 */
export function planTransition(from: number | null, to: number, reduced: boolean): Transition {
  const end = restFrame(to);
  const target = clampCard(to);
  if (reduced) return { kind: 'rest', frame: end };
  if (from === null ? target !== 0 : clampCard(from) >= target) return { kind: 'rest', frame: end };

  const start = from === null ? EMPTY_FRAME : restFrame(from);
  const cues: Cue[] = [];
  const add = (cue: Cue) => {
    if (start[cue.prop] !== cue.to) cues.push(cue);
  };

  add({ prop: 'you', to: end.you, delay: DRAW_DELAY_MS, duration: DRAW_MS });
  add({ prop: 'friend', to: end.friend, delay: DRAW_DELAY_MS, duration: DRAW_MS });
  if (target === 0) {
    add({ prop: 'chip', to: 1, delay: CHIP_IN_DELAY_MS, duration: CHIP_MS });
  } else {
    // The stock is the player on card 1; on card 2 the chip becomes your initials and the friend joins.
    add({ prop: 'chip', to: 0, delay: 0, duration: CHIP_MS });
    add({ prop: 'disc', to: 1, delay: 0, duration: DISC_MS });
    add({ prop: 'friendHead', to: 1, delay: FRIEND_IN_DELAY_MS, duration: FRIEND_IN_MS });
  }
  if (target === CARDS - 1) {
    // Both heads reach the chequered line, then yours bursts, the W pops and the friend dims.
    const finish = DRAW_DELAY_MS + DRAW_MS;
    add({ prop: 'ring', to: 1, delay: finish, duration: RING_MS });
    add({ prop: 'w', to: 1, delay: finish, duration: W_POP_MS, overshoot: W_OVERSHOOT });
    add({ prop: 'dim', to: DIM_TO, delay: finish, duration: DIM_MS });
  }
  return { kind: 'play', start, cues };
}

/** The ring's look at a progress: hidden at 0 (not started), then it grows and fades to nothing at 1. */
export function ringLook(progress: number): { scale: number; opacity: number } {
  'worklet';
  if (progress <= 0) return { scale: 1, opacity: 0 };
  const p = Math.min(1, progress);
  return { scale: 1 + (RING_SCALE - 1) * p, opacity: RING_ALPHA * (1 - p) };
}

/** The W's opacity from its scale (it fades in over the first part of the pop). */
export function wOpacity(scale: number): number {
  'worklet';
  return Math.min(1, Math.max(0, (scale - W_FROM) / 0.4));
}

// ── The title's move with its page ───────────────────────────────────────────────────────────────────────────
/** `d` = how far the page is from centre, in pages (negative = still arriving from the right). */
export function titleLook(d: number): { opacity: number; translateX: number } {
  'worklet';
  const a = Math.abs(d);
  const opacity = a >= TITLE_FADE_AT ? 0 : 1 - a / TITLE_FADE_AT;
  const c = Math.min(1, Math.max(-1, d));
  return { opacity, translateX: -TITLE_SLIDE_PT * c };
}

// ── Fitting the scene above the title ───────────────────────────────────────────────────────────────────────
/**
 * The scene's height: as tall as the board's 470 when the title and the footer leave the room (an 874pt phone at the
 * default text size), shrinking toward the 330 the board shows at the largest accessibility size, and never below
 * SCENE_MIN_H: the title takes the room first, so it never truncates or clips.
 */
export function fitSceneHeight(bodyHeight: number, titleHeight: number): number {
  if (!(bodyHeight > 0) || !(titleHeight > 0)) return SCENE_H;
  const room = bodyHeight - titleHeight - SCENE_TITLE_GAP - SCENE_FOOTER_GAP;
  return Math.round(Math.min(SCENE_H, Math.max(SCENE_MIN_H, room)));
}

export function sceneScale(height: number): number {
  return height / SCENE_H;
}

// ── The line tables: where a head is, from how much of its line is drawn ────────────────────────────────────
// A head rides the tip of its line, so it needs the point at an arc-length share of the path. The scene never
// measures a path at runtime: the tables are built once here from the path strings, and a head just reads one.

export interface LineTable {
  /** `n` points evenly spaced along the path's length. */
  x: number[];
  y: number[];
  /** The path's total length, in scene points (the dash length that draws it). */
  length: number;
}

type Pt = [number, number];
type Cubic = [Pt, Pt, Pt, Pt];

/** The paths use absolute M, C and S only; anything else is a mistake in the path, not a case to guess at. */
export function parsePath(d: string): Cubic[] {
  const tokens = d.match(/[MCS]|-?\d+(?:\.\d+)?/g);
  if (!tokens) throw new Error('empty path');
  const segs: Cubic[] = [];
  let i = 0;
  let cur: Pt = [0, 0];
  let lastC2: Pt | null = null;
  const num = (): number => {
    const v = Number(tokens[i++]);
    if (!Number.isFinite(v)) throw new Error(`bad path number in "${d}"`);
    return v;
  };
  const pt = (): Pt => [num(), num()];
  while (i < tokens.length) {
    const cmd = tokens[i++];
    if (cmd === 'M') {
      cur = pt();
      lastC2 = null;
    } else if (cmd === 'C' || cmd === 'S') {
      // A command's numbers repeat until the next letter.
      while (i < tokens.length && !/^[A-Z]$/.test(tokens[i])) {
        let c1: Pt;
        if (cmd === 'C') c1 = pt();
        else c1 = lastC2 ? [2 * cur[0] - lastC2[0], 2 * cur[1] - lastC2[1]] : cur;
        const c2 = pt();
        const end = pt();
        segs.push([cur, c1, c2, end]);
        cur = end;
        lastC2 = c2;
      }
    } else {
      throw new Error(`unsupported path command ${cmd}`);
    }
  }
  return segs;
}

function cubicAt(s: Cubic, t: number): Pt {
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const c = 3 * u * t * t;
  const e = t * t * t;
  return [a * s[0][0] + b * s[1][0] + c * s[2][0] + e * s[3][0], a * s[0][1] + b * s[1][1] + c * s[2][1] + e * s[3][1]];
}

/** `n` points evenly spaced by arc length along the path (n ≥ 2). */
export function buildLineTable(d: string, n = 129, stepsPerSegment = 48): LineTable {
  const segs = parsePath(d);
  const dense: Pt[] = [segs[0][0]];
  for (const s of segs) for (let k = 1; k <= stepsPerSegment; k++) dense.push(cubicAt(s, k / stepsPerSegment));
  const cum: number[] = [0];
  for (let k = 1; k < dense.length; k++) cum.push(cum[k - 1] + Math.hypot(dense[k][0] - dense[k - 1][0], dense[k][1] - dense[k - 1][1]));
  const length = cum[cum.length - 1];
  const x: number[] = [];
  const y: number[] = [];
  let k = 0;
  for (let j = 0; j < n; j++) {
    const target = (length * j) / (n - 1);
    while (k < cum.length - 2 && cum[k + 1] < target) k++;
    const span = cum[k + 1] - cum[k];
    const f = span > 0 ? (target - cum[k]) / span : 0;
    x.push(dense[k][0] + (dense[k + 1][0] - dense[k][0]) * f);
    y.push(dense[k][1] + (dense[k + 1][1] - dense[k][1]) * f);
  }
  return { x, y, length };
}

/** The head's point for a share (0…1) of the line drawn. Runs on the UI thread. */
export function pointAt(table: LineTable, share: number): [number, number] {
  'worklet';
  const last = table.x.length - 1;
  const t = Math.min(1, Math.max(0, share)) * last;
  const i = Math.min(last - 1, Math.floor(t));
  const f = t - i;
  return [table.x[i] + (table.x[i + 1] - table.x[i]) * f, table.y[i] + (table.y[i + 1] - table.y[i]) * f];
}

export const YOU_TABLE: LineTable = buildLineTable(YOU_PATH);
export const FRIEND_TABLE: LineTable = buildLineTable(FRIEND_PATH);

// ── The pitch's drawing: mown stripes, hash marks, the chequered finish ─────────────────────────────────────
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function pitchBands(): (Rect & { shaded: boolean })[] {
  const bw = PITCH_W / PITCH_BANDS;
  return Array.from({ length: PITCH_BANDS }, (_, i) => ({ x: i * bw, y: PITCH_PAD, w: bw, h: SCENE_H - 2 * PITCH_PAD, shaded: i % 2 === 1 }));
}

/** The 3 x 12pt marks at every band edge, top and bottom. */
export function hashMarks(): Rect[] {
  const bw = PITCH_W / PITCH_BANDS;
  const marks: Rect[] = [];
  for (let i = 0; i < PITCH_BANDS; i++) {
    marks.push({ x: i * bw - 1, y: PITCH_PAD, w: 3, h: 12 });
    marks.push({ x: i * bw - 1, y: SCENE_H - PITCH_PAD - 12, w: 3, h: 12 });
  }
  return marks;
}

/** The dark squares of the chequered line: two columns of 8pt squares, alternating (the top row's dark one is on the right). */
export function finishSquares(): Rect[] {
  const left = FINISH_X - FINISH_HALF;
  const rows = Math.ceil((SCENE_H - 2 * PITCH_PAD) / CHECK);
  const out: Rect[] = [];
  for (let r = 0; r < rows; r++) {
    const col = r % 2 === 0 ? 1 : 0;
    const y = PITCH_PAD + r * CHECK;
    out.push({ x: left + col * CHECK, y, w: CHECK, h: Math.min(CHECK, SCENE_H - PITCH_PAD - y) });
  }
  return out;
}

/** "Roberto B." → "RB": the initials the heads show. */
export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase())
    .join('')
    .slice(0, 2);
}

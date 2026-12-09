// The three intro cards' one scene, "One line" (Giorgio, 2026-12-09: "B, put it in build 18"; board
// #call-intro-cards, B, build notes in its file header). ONE chart line runs through all three cards across a
// pitch three screens wide: card 1 it draws, card 2 it splits into you and a friend, card 3 the two race to
// Friday's chequered close and yours gets the "W". Pure (no React): every number, table and rule the scene
// uses is here, so the tests read them directly and the component (IntroScene.tsx) only draws them.
//
// The scene is a function of ONE number, the pager position s (0 = card 1, 1 = card 2, 2 = card 3): how much of YOUR line is
// drawn, where the camera is (it keeps your head at its end-of-card-1 screen x, so ONE line is followed, never left behind),
// and the friend's appearance at the split and its line peeling away. A swipe scrubs s with the finger, Next runs it over
// 0.75 s, going back runs it back, so a card always shows its finished frame. Only card 1's first arrival draws on a timer,
// and the finish (ring, W, friend dims) plays when s lands on card 3. Reduce Motion never plays any of it.
// (DL gate 2026-12-09: the first build panned one screen per card, which carried your head off the left at every page turn.)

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

// ── Timing (ms) ─────────────────────────────────────────────────────────────────────────────────────────────
/** Next runs the pager (and so the scene) over this long on this curve; a swipe is the finger's. Never a timer. */
export const PAN_MS = 750;
export const PAN_EASE = [0.3, 0.7, 0.2, 1] as const;
/** Card 1's first arrival, the only thing on a timer: a beat, then your line draws 0 -> 30 % over this long. */
export const DRAW_DELAY_MS = 400;
export const DRAW_MS = 1900;
export const CHIP_IN_DELAY_MS = 500;
export const CHIP_MS = 300;
/** In pager pages: the stock chip turns into your initials over the first part of the turn to card 2. */
export const CHIP_SWAP_S = 0.4;
/** In pager pages: the friend's disc scales in over this much of the turn, starting AT the split. */
export const FRIEND_APPEAR_S = 0.08;
/** Card 3: the finish plays this long after s lands on it. The ring bursts, the W pops (overshoot), the friend dims. */
export const FINISH_DELAY_MS = 100;
/** The finish shows only when the pager is this close to card 3 (so a swipe back clears it with the finger). */
export const FINISH_AT_S = 1.98;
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

// ── The timed parts, and the finished frame of each card (Reduce Motion; going back; where every play ends) ──
// Everything else (your line, the camera, the friend, the chip's turn into your initials) is a function of the pager
// position s, below.
export interface IntroFrame {
  /** Card 1's first arrival: how much of YOUR line is drawn on its own, 0 -> YOU_SHARE[0] (share of the line's length). */
  arrive: number;
  /** 1 = the "NVDA" chip has popped in on card 1's line tip. */
  chip: number;
  /** The finish ring's progress: 0 = hidden (not started), (0, 1) = bursting, 1 = gone. */
  ring: number;
  /** The "W" badge's scale: W_FROM = hidden, 1 = settled. */
  w: number;
  /** The friend's head opacity (dimmed once yours has won). */
  dim: number;
}

export const EMPTY_FRAME: IntroFrame = { arrive: 0, chip: 0, ring: 0, w: W_FROM, dim: 1 };

export function clampCard(card: number): number {
  return Math.min(CARDS - 1, Math.max(0, Math.round(card)));
}

export function restFrame(card: number): IntroFrame {
  const c = clampCard(card);
  return {
    arrive: YOU_SHARE[0],
    chip: 1,
    ring: 0,
    w: c === CARDS - 1 ? 1 : W_FROM,
    dim: c === CARDS - 1 ? DIM_TO : 1,
  };
}

// ── What plays ────────────────────────────────────────────────────────────────────────────────────────────────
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
 * Two things play, both only forward and never under Reduce Motion: card 1's first arrival (your line draws, the chip
 * pops in) and the finish when the pager lands on card 3. Going back, a first show on a later card (a capture) and
 * Reduce Motion show the card's finished frame at once ("going back shows that card's finished frame, no replay").
 */
export function planTransition(from: number | null, to: number, reduced: boolean): Transition {
  const end = restFrame(to);
  const target = clampCard(to);
  if (reduced) return { kind: 'rest', frame: end };
  if (from === null) {
    if (target !== 0) return { kind: 'rest', frame: end };
    return {
      kind: 'play',
      start: EMPTY_FRAME,
      cues: [
        { prop: 'arrive', to: YOU_SHARE[0], delay: DRAW_DELAY_MS, duration: DRAW_MS },
        { prop: 'chip', to: 1, delay: CHIP_IN_DELAY_MS, duration: CHIP_MS },
      ],
    };
  }
  if (target === CARDS - 1 && clampCard(from) < target) {
    return {
      kind: 'play',
      start: restFrame(from),
      cues: [
        { prop: 'ring', to: 1, delay: FINISH_DELAY_MS, duration: RING_MS },
        { prop: 'w', to: 1, delay: FINISH_DELAY_MS, duration: W_POP_MS, overshoot: W_OVERSHOOT },
        { prop: 'dim', to: DIM_TO, delay: FINISH_DELAY_MS, duration: DIM_MS },
      ],
    };
  }
  return { kind: 'rest', frame: end };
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

/**
 * The pager shows only once EVERY card line has reported a height: one measured line must not reveal a scene sized for the
 * others' unmeasured 0s (it would jump when the tallest line reports). A laid-out line is never 0 pt tall.
 */
export function allLinesMeasured(heights: readonly number[], count: number): boolean {
  if (heights.length !== count) return false;
  for (let i = 0; i < count; i++) if (!(heights[i] > 0)) return false;
  return true;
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

// ── The scene as a function of the pager position s (pages: 0 = card 1, 1 = card 2, 2 = card 3) ─────────────────
function shareAtX(table: LineTable, x: number): number {
  for (let i = 1; i < table.x.length; i++) {
    if (table.x[i] >= x) {
      const f = (x - table.x[i - 1]) / (table.x[i] - table.x[i - 1]);
      return (i - 1 + f) / (table.x.length - 1);
    }
  }
  return 1;
}

/** Where YOUR line stands as the friend's leaves it (x 460): the share of your line, and the pager position it is reached at. */
export const SPLIT_SHARE = shareAtX(YOU_TABLE, 460);
export const SPLIT_S = (SPLIT_SHARE - YOU_SHARE[0]) / (YOU_SHARE[1] - YOU_SHARE[0]);
/** Your head's screen x at the end of card 1: the camera keeps it there for the whole scene. */
export const HOME_X = pointAt(YOU_TABLE, YOU_SHARE[0])[0];

/** YOUR line's drawn share at pager position s: 30 % -> 64 % -> 100 %, straight between the cards (on path length). */
export function youShare(s: number): number {
  'worklet';
  const p = Math.min(CARDS - 1, Math.max(0, s));
  if (p <= 1) return YOU_SHARE[0] + (YOU_SHARE[1] - YOU_SHARE[0]) * p;
  return YOU_SHARE[1] + (YOU_SHARE[2] - YOU_SHARE[1]) * (p - 1);
}

/** What is actually drawn: the pager's share, less whatever of card 1's first arrival has not drawn yet. */
export function youDrawn(s: number, arrive: number): number {
  'worklet';
  return Math.min(1, Math.max(0, arrive + youShare(s) - YOU_SHARE[0]));
}

/** How far the camera has moved, in scene points: it keeps YOUR head at its end-of-card-1 screen x. */
export function cameraX(s: number): number {
  'worklet';
  return pointAt(YOU_TABLE, youShare(s))[0] - HOME_X;
}

/** The friend: hidden until YOUR head passes the split, then its disc scales in AT the split and its line peels away. */
export function friendLook(s: number): { share: number; appear: number } {
  'worklet';
  const p = Math.min(CARDS - 1, Math.max(0, s));
  let share = 0;
  if (p > SPLIT_S) {
    share =
      p <= 1
        ? (FRIEND_SHARE[1] * (p - SPLIT_S)) / (1 - SPLIT_S)
        : FRIEND_SHARE[1] + (FRIEND_SHARE[2] - FRIEND_SHARE[1]) * (p - 1);
  }
  return { share, appear: Math.min(1, Math.max(0, (p - SPLIT_S) / FRIEND_APPEAR_S)) };
}

/** The head's two shapes, outer size in points (the inner fill is 8 smaller): the "NVDA" chip, then your initials disc. */
export const CHIP_SIZE = { w: 84, h: 46 } as const;
export const DISC_SIZE = { w: 56, h: 56 } as const;
/** Inside the swap span (0 -> 1): the chip's label fades out over the first part, the shape reaches the disc's size by here... */
export const SWAP_SHAPE_DONE = 0.6;
/** ...and the label is gone by here, strictly before the initials start to fade in (at SWAP_SHAPE_DONE), so they never overlap. */
export const SWAP_LABEL_GONE = 0.4;

/**
 * The stock chip on card 1 becomes your initials disc over the first CHIP_SWAP_S of a page (a function of s, so a scrub
 * runs it both ways): the chip shrinks to the disc's size while its "NVDA" fades out, THEN the initials fade in. The two
 * labels are never on screen together.
 */
export function chipLook(s: number): { w: number; h: number; label: number; initials: number } {
  'worklet';
  const u = Math.min(1, Math.max(0, s / CHIP_SWAP_S));
  const shape = Math.min(1, u / SWAP_SHAPE_DONE);
  return {
    w: CHIP_SIZE.w + (DISC_SIZE.w - CHIP_SIZE.w) * shape,
    h: CHIP_SIZE.h + (DISC_SIZE.h - CHIP_SIZE.h) * shape,
    label: 1 - Math.min(1, u / SWAP_LABEL_GONE),
    initials: Math.min(1, Math.max(0, (u - SWAP_SHAPE_DONE) / (1 - SWAP_SHAPE_DONE))),
  };
}

/** The finish (ring, W, the friend's dim) shows only at card 3, so a swipe back clears it with the finger. */
export function finishShown(s: number): boolean {
  'worklet';
  return s >= FINISH_AT_S;
}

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

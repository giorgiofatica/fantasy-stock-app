/**
 * Crests: the reveal's timeline as plain numbers (his pick "1, the tick turns over"; the Design Lead's rulings of 2026-12-04).
 * Pure, for tests-deno; components/crests/CrestReveal.tsx plays it.
 *
 * Every segment eases with ONE curve, Easing.bezier(0.2, 0.8, 0.2, 1) (no linear segment anywhere), and each segment is its own
 * progress value, so a segment never borrows another's easing. Seconds of the 1.4 s run.
 */
export const REVEAL_BEZIER = [0.2, 0.8, 0.2, 1] as const;

export const REVEAL_END = 1.4;

export type RevealSegment = 'tickIn' | 'turnOut' | 'turnIn' | 'swell' | 'settle' | 'ring';

/** [start, end] in seconds. The tick eases in 0-0.25 and holds to 0.35; it turns edge-on by 0.6; the crest turns in from 0.601 to
 * 0.9, swells to 1.1 by 1.0 and settles by 1.15; the ring (earned crests only) leaves from 0.9 to 1.4. */
export const REVEAL_SEGMENTS: Record<RevealSegment, readonly [number, number]> = {
  tickIn: [0, 0.25],
  turnOut: [0.35, 0.6],
  turnIn: [0.601, 0.9],
  swell: [0.9, 1.0],
  settle: [1.0, 1.15],
  ring: [0.9, 1.4],
};

/** Where the tick is already on screen (the join screen's own pop): the run starts here. */
export const REVEAL_FROM_TICK = 0.35;
/** The crest lands (the Medium haptic). */
export const REVEAL_LAND = 0.9;

/** The dim: a black copy of each face over it, 0 to 0.45 as the face turns edge-on, back to 0 as the crest's face turns in. */
export const REVEAL_DIM = 0.45;

/** Delay before `segment` starts, for a run that begins at `from` (never negative). */
export function segmentDelayMs(segment: RevealSegment, from = 0): number {
  return Math.max(REVEAL_SEGMENTS[segment][0] - from, 0) * 1000;
}

/** How long `segment` runs. A segment that ended before `from` is already complete (0). */
export function segmentDurationMs(segment: RevealSegment, from = 0): number {
  const [a, b] = REVEAL_SEGMENTS[segment];
  if (b <= from) return 0;
  return (b - Math.max(a, from)) * 1000;
}

/** True for a segment already finished when the run starts at `from` (the tick's own pop, when the tick is on screen). */
export function segmentDoneAtStart(segment: RevealSegment, from = 0): boolean {
  return REVEAL_SEGMENTS[segment][1] <= from;
}

/** Only an earned crest has the ring; the standard crest has none at all. */
export function revealHasRing(kind: string): boolean {
  return kind !== 'standard';
}

/**
 * Failures of the 23-hour day that are known and not fixed yet (not a test). Naming one hides nothing: it stays in the
 * report, its season still failed and the run still ends with an error. It only lets the report say which failures are
 * NEW. Each is matched as narrowly as it can be, on the rule, the moment and the figures; take an entry out in the
 * change that fixes it.
 */
import type { Violation } from './rubric_checks.ts';

export interface KnownTape { sessionAt(ms: number): { open: number } | null }
export interface Known { id: string; name: string; is(v: Violation, t: KnownTape, all: Violation[]): boolean }

/** Nothing today. The two that were here went with the claims that wait: claims no longer end for want of a price at 9 PM, and the rule about
 * the refusal of a trade was wrong, not the app (O4: a refusal names what truly stopped the trade). */
export const KNOWN: Known[] = [];

/** Mark the failures of a 23-hour season that are known. */
export function markKnown(vs: Violation[], t: KnownTape, list = KNOWN) {
  for (const v of vs) { const k = list.find((x) => x.is(v, t, vs)); if (k) v.known = k.id; }
}

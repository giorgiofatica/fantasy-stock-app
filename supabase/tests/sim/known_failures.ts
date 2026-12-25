/**
 * Failures of the 23-hour day that are known and not fixed yet (not a test). Naming one hides nothing: it stays in the
 * report, its season still failed and the run still ends with an error. It only lets the report say which failures are
 * NEW. Each is matched as narrowly as it can be, on the rule, the moment and the figures; take an entry out in the
 * change that fixes it.
 */
import type { Violation } from './rubric_checks.ts';

export interface KnownTape { sessionAt(ms: number): { open: number } | null }
interface Known { id: string; name: string; is(v: Violation, t: KnownTape, all: Violation[]): boolean }

const MIN = 60_000;
/** Minutes since the window opened. */
const since = (v: Violation, t: KnownTape) => { const s = v.at === undefined ? null : t.sessionAt(v.at); return s ? (v.at! - s.open) / MIN : Infinity; };
const noPrice = (v: Violation) => v.rule === 'C6' && v.found === 'failed: no_price';

export const KNOWN: Known[] = [
  { id: 'claims-9pm', name: 'Every claim fails at the 9 PM opening: the app reads a feed that is silent then (price spec, section 6, not built)',
    is: (v, t, all) => (noPrice(v) && since(v, t) <= 25) // 20 minutes late in the season where claims cannot be saved at first
      // …and what follows from it: the claims end when the app stops waiting, three minutes after the opening, and none is ever won
      || (v.rule === 'C2' && /processed long after the opening/.test(v.what) && since(v, t) <= 4)
      || (v.rule === 'RUN' && all.some(noPrice) && /never had (a claim that ended (won|lost|void)|a second claim on one free place that found the roster full \(\w+: no_price\)),/.test(v.what)) },
  { id: 'hold-reason', name: 'While claims are being settled after 9 PM, a trade in a stock with no live price is refused as claims_processing (goes with the claims work)',
    is: (v, t) => v.rule === 'O4' && v.found === 'refused: claims_processing' && since(v, t) <= 10 },
];

/** Mark the failures of a 23-hour season that are known. */
export function markKnown(vs: Violation[], t: KnownTape) {
  for (const v of vs) { const k = KNOWN.find((x) => x.is(v, t, vs)); if (k) v.known = k.id; }
}

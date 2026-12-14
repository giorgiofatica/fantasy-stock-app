/**
 * The W / L / T badge beside each name on a finished game (Giorgio, 2026-12-12, "Matchup without the small lines": it replaces the
 * winner band and the "won by" sentence). Pure. The result is lib/game/weekResult's, the server's verdict, never the two totals
 * compared here.
 */
import { byResult, weekResult, type ServerVerdict, type WeekResult } from './weekResult';

/** The two sides' results, left first, or null while the game isn't scored. `verdict` is the server's, from the left side. */
export function sideResults(leftGain: number | null, rightGain: number | null, verdict: ServerVerdict | undefined): [WeekResult, WeekResult] | null {
  const left = weekResult({ myGain: leftGain, oppGain: rightGain, verdict });
  return left === null ? null : [left, byResult<WeekResult>(left, { W: 'L', L: 'W', T: 'T' })];
}

export interface ResultBadgeLook {
  letter: WeekResult;
  /** Only a winner is filled: your blue for your own win (his "stays blue", 2026-11-20), ink otherwise. A loss and a tie are
   * outlines, so the difference is a fill and not only a colour (it reads in grey). */
  fill: 'you' | 'text' | null;
  spoken: string;
}

export function resultBadge(result: WeekResult, yours: boolean): ResultBadgeLook {
  return byResult<ResultBadgeLook>(result, {
    W: { letter: 'W', fill: yours ? 'you' : 'text', spoken: 'Win' },
    L: { letter: 'L', fill: null, spoken: 'Loss' },
    T: { letter: 'T', fill: null, spoken: 'Tie' },
  });
}

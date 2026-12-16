/**
 * ThisWeekCard's two totals (Design Lead final check follow-up, 2026-10-07): at $1M+ gains, yours and the
 * opponent's ran into each other mid-row, because a flex item's minimum width is its content's unless told
 * otherwise. Since 2026-12-12 the card's halves are Matchup's, so the protection is the Scoreboard's: each half
 * is `flex: 1, minWidth: 0`, and the totals are fitted as one group by the number rule.
 * Run: cd apps/mobile/tests-deno && deno test .
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import thisWeekCardSrc from '../components/home/ThisWeekCard.tsx' with { type: 'text' };
import boardSrc from '../components/sp/gn/Scoreboard.tsx' with { type: 'text' };

Deno.test('wiring: each half is a 50/50 flex item that cannot grow past its share', () => {
  assert(thisWeekCardSrc.includes('<Scoreboard'), 'the card draws the shared halves');
  assertEquals(/half:\s*\{\s*flex: 1,\s*minWidth: 0,/.test(boardSrc), true);
});

Deno.test('wiring: the totals are one fitted group, and the rolling digits take that fitted size', () => {
  assert(boardSrc.includes('const groupFit = scoreboardTotalsFit('));
  assert(boardSrc.includes('<ScoreDigits text={printed} variant="score.lg" fit={total}'));
});

Deno.test('wiring: the opponent\'s half hugs its own (right) edge, not the shared middle', () => {
  assertEquals(/halfRight:\s*\{\s*alignItems:\s*'flex-end'/.test(boardSrc), true);
});

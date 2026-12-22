/**
 * "Level means level as shown" (docs/PRODUCT_RULES.md; docs/testing/RUBRIC.md W6): the percent
 * the server compares is the percent the app prints. The tiebreak line prints the STORED
 * matchups.team1/team2_percent_gain through formatPercent, so this runs the real server decision
 * and the real app line on the same figures.
 *
 * Run: `cd apps/mobile/tests-deno && deno test .`
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { formatMoney, formatPercent } from '../components/sp/logic/money.ts';
import { finalLine, recordedOutcome } from '../lib/game/outcomeLine.ts';
import { decideMatchupOutcome, percentHundredthsAsShown, roundToCents } from '../../../supabase/functions/process-week-results/playoff-progression.ts';
import { recordOutcome } from '../../../supabase/functions/process-week-results/outcome-record.ts';

/** What formatPercent printed, back as signed hundredths: "−1.76%" -> -176. */
function printedHundredths(percent: number): number {
  const text = formatPercent(percent, { sign: 'always' });
  const m = /^([+−]?)(\d+)\.(\d{2})%$/.exec(text);
  assert(m, `unexpected percent text ${text}`);
  const n = Number(m[2]) * 100 + Number(m[3]);
  return m[1] === '−' ? -n : n;
}

// Negatives, exact halves (0.125, 1.375), halves that are not exact in binary (1.005, 1.255, 8.575),
// signs that round to zero, and large values.
const EDGES = [0, 0.004, -0.004, 0.005, -0.005, 0.125, -0.125, 1.005, -1.005, 1.255, 1.375, -1.375, 8.575, -8.575, 1.76, -1.76, 99.995, 1234.565, -100];

Deno.test('the percent the server compares is the percent the app prints, at every edge and across a sweep', () => {
  for (const p of EDGES) assertEquals(percentHundredthsAsShown(p), printedHundredths(p), `at ${p}`);
  for (let i = -20_000; i <= 20_000; i++) {
    const p = i / 1000 + i / 7e6; // near every half of a hundredth, and just off it
    assertEquals(percentHundredthsAsShown(p), printedHundredths(p), `at ${p}`);
    assertEquals(percentHundredthsAsShown(i / 1000), printedHundredths(i / 1000), `at ${i / 1000}`);
  }
});

const M = { team1UserId: 'me', team2UserId: 'opp', team1Seed: 2, team2Seed: 1, isPlayoff: false, playoffRound: null };
const side = (percentGain: number) => ({ dollarGain: 100, percentGain, hasPositions: true });

/** Decide on the server, store the row, print it in the app. */
function played(p1: number, p2: number, isPlayoff = false) {
  const m = { ...M, isPlayoff };
  const outcome = decideMatchupOutcome(m, side(p1), side(p2));
  const row = { team1_user_id: 'me', team2_user_id: 'opp', ...recordOutcome(m, outcome, side(p1), side(p2)) };
  const verdict = outcome.winnerId === 'me' ? 'me' as const : outcome.winnerId === 'opp' ? 'opponent' as const : 'nobody' as const;
  const { line } = finalLine({ name: 'Ana', gain: 100 }, { name: 'Ben', gain: 100 }, verdict, recordedOutcome(row, 'me'));
  return { reason: outcome.reason, line };
}

Deno.test('level on dollars, both print the same percent: a tie, or the higher seed in a playoff', () => {
  assertEquals(formatPercent(1.7551), formatPercent(1.7649)); // both 1.76%
  assertEquals(played(1.7551, 1.7649), { reason: 'regular_season_true_tie', line: 'Dead even' });
  assertEquals(played(-1.7551, -1.7649), { reason: 'regular_season_true_tie', line: 'Dead even' });
  assertEquals(played(0.004, -0.004), { reason: 'regular_season_true_tie', line: 'Dead even' });
  assertEquals(played(1.7649, 1.7551, true), { reason: 'playoff_seed_tiebreak', line: 'Tied. Ben advances as the higher seed' });
});

Deno.test('one printed hundredth apart: the tiebreak line always names two different percents, higher first', () => {
  assertEquals(played(1.7649, 1.7651), { reason: 'percent_tiebreak', line: 'Ben won the tiebreak, +1.77% to +1.76%' });
  assertEquals(played(-1.7649, -1.7651), { reason: 'percent_tiebreak', line: 'Ana won the tiebreak, −1.76% to −1.77%' });
});

/** What formatMoney printed, back as signed cents: "−$1,234.56" -> -123456. */
function printedCents(dollars: number): number {
  const text = formatMoney(dollars, { sign: 'always' });
  const m = /^([+−]?)\$([\d,]+)\.(\d{2})$/.exec(text);
  assert(m, `unexpected money text ${text}`);
  const n = Number(m[2].replace(/,/g, '')) * 100 + Number(m[3]);
  return m[1] === '−' ? -n : n;
}

Deno.test('the dollars the server compares and stores are the dollars the app prints, live or final', () => {
  const edges = [0, 0.004, -0.004, 0.005, -0.005, 0.125, -0.125, 1.005, -1.005, 1.015, 2.675, -2.675, 100.005, 1234.565, -9999.995, 0.1 + 0.2];
  const cents = (d: number) => Math.round(roundToCents(d) * 100);
  for (const d of edges) assertEquals(cents(d), printedCents(d), `at ${d}`);
  for (let i = -200_000; i <= 200_000; i += 7) {
    const d = i / 1000 + i / 3e8; // near every half cent, and just off it
    assertEquals(cents(d), printedCents(d), `at ${d}`);
    assertEquals(cents(i / 1000), printedCents(i / 1000), `at ${i / 1000}`);
  }
  // The stored figure prints as itself: a finished week shows the cents it was decided on.
  for (const d of edges) assertEquals(printedCents(roundToCents(d)), printedCents(d), `stored ${d}`);
});

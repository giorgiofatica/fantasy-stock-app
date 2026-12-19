/**
 * Guard 3c (./scoring-eligibility.ts decideUserScorerUnderSchedule): the
 * snapshot-less fallback scorer (calculatePortfolio over a one-exchange LATEST
 * price) is reachable under `regular` only.
 *
 * Price spec docs/plans/2026-12-05-prices-in-the-added-hours-spec.md section 7,
 * "Also before price_ready": under any schedule but `regular` the fallback is
 * either unreachable or moved to the edge rule. It is made UNREACHABLE: a week is
 * never scored with a missing edge; a snapshot-less participant is refused per
 * participant, recoverably (nothing written, the next run re-reads).
 *
 * What is pinned here:
 *   - PARITY under `regular`: for EVERY input (the whole space, ledger states
 *     included), the guarded decision equals decideUserScorer's. Nothing that
 *     scores today stops scoring, nothing refused today starts scoring.
 *   - OFF `regular` (extended, a made-up schedule, an unreadable one, and near
 *     misses of the name): 'fallback' is never returned; it becomes
 *     'unscoreable', and every OTHER kind passes through unchanged, so no
 *     completeness gate is weakened.
 *   - The matchup composition: the refused participant refuses the matchup with
 *     the existing reason (no new reason value, no response shape change).
 *
 * The handler wiring (the price read skipped, the PATCH not written) is in
 * supabase/tests/fallback_scorer_schedule_handler.test.ts.
 *
 * Hermetic. Run from repo root:
 *   deno test supabase/functions/process-week-results/scoring-eligibility-schedule.test.ts
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import {
  decideMatchupScoring,
  decideUserScorer,
  decideUserScorerUnderSchedule,
  fallbackRefusedBySchedule,
  latestPriceFallbackAllowed,
  LATEST_PRICE_FALLBACK_SCHEDULE,
  MATCHUP_REFUSAL_REASON,
  type LedgerState,
  type MatchupRefusalReason,
  type ScorerKind,
  type UserScorerInputs,
} from './scoring-eligibility.ts';

const LEDGERS: Array<LedgerState | undefined> = [undefined];
for (const heldAtWeekStart of [false, true]) {
  for (const heldAtWeekEnd of [false, true]) {
    for (const hasLedgerHistory of [false, true]) LEDGERS.push({ heldAtWeekStart, heldAtWeekEnd, hasLedgerHistory });
  }
}

/** Every input decideUserScorer distinguishes: snapshot x end price x week (1, 2, 9) x ledger. */
function allInputs(): UserScorerInputs[] {
  const out: UserScorerInputs[] = [];
  for (const hasSnapshot of [false, true]) {
    for (const hasWeekEndPrices of [false, true]) {
      for (const weekNumber of [1, 2, 9]) {
        for (const ledger of LEDGERS) out.push({ hasSnapshot, hasWeekEndPrices, weekNumber, ledger });
      }
    }
  }
  return out;
}

const OFF_REGULAR: Array<string | null | undefined> = [
  'extended', 'madeup', null, undefined, '', 'Regular', 'REGULAR', ' regular', 'regular ',
];

Deno.test('the one schedule the latest-price fallback may run under is `regular`', () => {
  assertEquals(LATEST_PRICE_FALLBACK_SCHEDULE, 'regular');
  assertEquals(latestPriceFallbackAllowed('regular'), true);
  for (const s of OFF_REGULAR) assertEquals(latestPriceFallbackAllowed(s), false, JSON.stringify(s));
});

Deno.test('PARITY: under `regular`, the guarded decision equals decideUserScorer for every input', () => {
  const inputs = allInputs();
  const kinds = new Set<ScorerKind>();
  for (const i of inputs) {
    const today = decideUserScorer(i);
    kinds.add(today);
    assertEquals(decideUserScorerUnderSchedule(i, 'regular'), today, JSON.stringify(i));
  }
  // The walk reaches every kind, the fallback included, so the parity is not vacuous.
  assertEquals([...kinds].sort(), ['cash_only', 'close_incomplete', 'fallback', 'full', 'unscoreable']);
  assertEquals(inputs.length, 2 * 2 * 3 * 9);
});

Deno.test('OFF `regular`: the fallback is UNREACHABLE (it becomes unscoreable); every other kind is unchanged', () => {
  let fallbacksRefused = 0;
  for (const s of OFF_REGULAR) {
    for (const i of allInputs()) {
      const today = decideUserScorer(i);
      const guarded = decideUserScorerUnderSchedule(i, s);
      assert(guarded !== 'fallback', `fallback reached under ${JSON.stringify(s)}: ${JSON.stringify(i)}`);
      if (today === 'fallback') {
        assertEquals(guarded, 'unscoreable', `${JSON.stringify(s)} ${JSON.stringify(i)}`);
        fallbacksRefused++;
      } else {
        // No completeness gate weakened, none tightened: full / close_incomplete /
        // cash_only / unscoreable mean exactly what they meant.
        assertEquals(guarded, today, `${JSON.stringify(s)} ${JSON.stringify(i)}`);
      }
    }
  }
  assert(fallbacksRefused > 0, 'the walk must contain fallback inputs');
});

Deno.test('the exact case: week 1, no snapshot, holdings in the ledger -> fallback under regular, refused under extended', () => {
  const held: LedgerState = { heldAtWeekStart: true, heldAtWeekEnd: true, hasLedgerHistory: true };
  const i = { hasSnapshot: false, hasWeekEndPrices: false, weekNumber: 1, ledger: held };
  assertEquals(decideUserScorerUnderSchedule(i, 'regular'), 'fallback');
  assertEquals(decideUserScorerUnderSchedule(i, 'extended'), 'unscoreable');
  // An unreadable schedule (a failed calendar read) fails closed.
  assertEquals(decideUserScorerUnderSchedule(i, null), 'unscoreable');
  // A provably all-cash user is NOT a missing edge: scored from trades, under any schedule.
  const cash: LedgerState = { heldAtWeekStart: false, heldAtWeekEnd: false, hasLedgerHistory: true };
  assertEquals(decideUserScorerUnderSchedule({ ...i, ledger: cash }, 'extended'), 'cash_only');
  // A snapshotted user is untouched off regular: full, or refused as close_incomplete.
  assertEquals(decideUserScorerUnderSchedule({ ...i, hasSnapshot: true, hasWeekEndPrices: true }, 'extended'), 'full');
  assertEquals(decideUserScorerUnderSchedule({ ...i, hasSnapshot: true }, 'extended'), 'close_incomplete');
});

Deno.test('matchup composition off `regular`: the refused participant refuses ONLY their matchup, with the existing reason', () => {
  const held: LedgerState = { heldAtWeekStart: true, heldAtWeekEnd: true, hasLedgerHistory: true };
  // Week 1, extended: carol has no snapshot (her week-start write failed); alice and bob are snapshotted.
  const users = {
    alice: { hasSnapshot: true, hasWeekEndPrices: true, weekNumber: 1, ledger: held },
    bob: { hasSnapshot: true, hasWeekEndPrices: true, weekNumber: 1, ledger: held },
    carol: { hasSnapshot: false, hasWeekEndPrices: false, weekNumber: 1, ledger: held },
    dave: { hasSnapshot: true, hasWeekEndPrices: true, weekNumber: 1, ledger: held },
  };
  const unscoreable = new Map<string, MatchupRefusalReason>();
  for (const [u, i] of Object.entries(users)) {
    if (decideUserScorerUnderSchedule(i, 'extended') === 'unscoreable') {
      unscoreable.set(u, MATCHUP_REFUSAL_REASON.UNSCOREABLE_PARTICIPANT_NO_SNAPSHOT);
    }
  }
  assertEquals([...unscoreable.keys()], ['carol']);
  assertEquals(decideMatchupScoring('alice', 'bob', unscoreable), { action: 'proceed' });
  assertEquals(decideMatchupScoring('carol', 'dave', unscoreable), {
    action: 'refuse', reason: MATCHUP_REFUSAL_REASON.UNSCOREABLE_PARTICIPANT_NO_SNAPSHOT,
  });
  // Under regular the same week scores carol from the fallback, as today.
  assertEquals(decideUserScorerUnderSchedule(users.carol, 'regular'), 'fallback');
});

Deno.test('fallbackRefusedBySchedule: true EXACTLY when Guard 3c turned a fallback into a refusal', () => {
  for (const s of ['regular', ...OFF_REGULAR]) {
    for (const i of allInputs()) {
      const expected = decideUserScorer(i) === 'fallback' && s !== 'regular';
      assertEquals(fallbackRefusedBySchedule(i, s), expected, `${JSON.stringify(s)} ${JSON.stringify(i)}`);
      // It never claims a refusal the guarded decision did not make.
      if (expected) assertEquals(decideUserScorerUnderSchedule(i, s), 'unscoreable');
    }
  }
});

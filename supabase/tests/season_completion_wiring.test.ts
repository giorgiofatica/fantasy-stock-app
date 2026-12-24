/**
 * Structural guard for the F-B season-completion heal (see CLAUDE.md "Success
 * signals" #5, F-B instance, and process-week-results/season-completion.ts).
 *
 * The decision/rpc logic is unit-tested without a DB in
 * process-week-results/season-completion.test.ts and against real Postgres in
 * season_completion_heal.pglite.test.ts. Neither of those imports index.ts, so
 * neither would notice if index.ts stopped CALLING healUncompletedSeasons, or
 * if the old fire-and-forget completeSeasonFromPlayoffs (logs `{ error }`,
 * never checks it — the exact bug) came back. This file reads index.ts as
 * TEXT and checks the wiring itself:
 *   1. healUncompletedSeasons is called BEFORE the pending-matchup query, so
 *      it also runs on the "no pending matchups" early return -- the path a
 *      stranded league (final scored, season never completed) takes every
 *      week thereafter;
 *   2. the in-loop finals-completion call site uses completeLeagueSeason
 *      (which checks `{ error }`), not the old completeSeasonFromPlayoffs.
 *      Since fix/pwr-unchecked-advance-read that call site lives in
 *      week-advance.ts (advanceAfterBatch), which index.ts hands
 *      completeLeagueSeason as a dependency; both halves are checked here;
 *   3. healMissedWeekAdvances (the heal that makes a refused week advance
 *      recoverable) also runs before the pending-matchup query.
 *
 * Reads files only (no network, no DB), same pattern and same reason as
 * draft_insert_sites.test.ts: keeping this OUT of supabase/functions/ is what
 * keeps `deno test supabase/functions/` hermetic with no --allow-* flags
 * (CLAUDE.md, supabase/tests/README.md). Run with:
 *   deno test --allow-read supabase/tests/season_completion_wiring.test.ts
 */
import { assert } from 'jsr:@std/assert';

const INDEX = new URL('../functions/process-week-results/index.ts', import.meta.url);
const ADVANCE = new URL('../functions/process-week-results/week-advance.ts', import.meta.url);

Deno.test('index.ts: the season-completion heal runs before the pending-matchup query, and the old fire-and-forget call site is gone', async () => {
  const src = await Deno.readTextFile(INDEX);
  const adv = await Deno.readTextFile(ADVANCE);

  const healCall = src.indexOf('healUncompletedSeasons(supabase, leagueIdFilter, onHealed, (id) => standings.problem(id))');
  assert(healCall >= 0, 'healUncompletedSeasons is not called with onHealed and the standings check in index.ts');

  const pendingQuery = src.indexOf(".from('matchups')\n      .select(`\n        id,");
  assert(pendingQuery >= 0, 'could not locate the pending-matchup query (index.ts restructured?)');

  assert(
    healCall < pendingQuery,
    'healUncompletedSeasons must run BEFORE the pending-matchup query, so it also runs on the ' +
      '"no pending matchups" early return -- the exact path a stranded league takes every week',
  );

  const weekHeal = src.indexOf('healMissedWeekAdvances(supabase, leagueIdFilter');
  assert(weekHeal >= 0, 'healMissedWeekAdvances is not called in index.ts');
  assert(
    /healMissedWeekAdvances\(supabase, leagueIdFilter,\s*\(p\) => \(isValidPlayoffTeams\(p\) \? playoffShape\(p\)\.weeks : null\), onHealed\)/.test(src),
    'healMissedWeekAdvances is not called with the playoff weeks and onHealed',
  );
  assert(
    weekHeal < pendingQuery,
    'healMissedWeekAdvances must run BEFORE the pending-matchup query: a scored week is never ' +
      're-selected, so a refused advance is only ever retried from here',
  );

  // The in-loop advance (and with it the finals completion) runs in
  // week-advance.ts; index.ts must hand it the real completeLeagueSeason.
  assert(
    /advanceAfterBatch\(supabase,[\s\S]*?\{\s*transitionAfterRegularSeason,\s*completeLeagueSeason\s*\}\)/.test(src),
    'index.ts does not pass completeLeagueSeason to advanceAfterBatch',
  );

  assert(
    !src.includes('completeSeasonFromPlayoffs') && !adv.includes('completeSeasonFromPlayoffs'),
    'the old fire-and-forget completeSeasonFromPlayoffs (logs { error }, never checks it) has come back',
  );

  // The completion outcome must be CHECKED, not just called: an `await
  // completeLeagueSeason(...)` with nothing reading its result would silently
  // recreate the bug one line down from the fix.
  assert(
    /const\s+completion\s*=\s*await deps\.completeLeagueSeason\(/.test(adv) && /if \(completion\.ok\)/.test(adv),
    'completeLeagueSeason\'s result is not captured and checked in week-advance.ts -- its { ok, reason } must be checked, not discarded',
  );
});

import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { groupMatchupsByLeagueWeek } from './grouping.ts';
import { recordOutcome } from './outcome-record.ts';
import { resetDueWaiverOrders, waiverResetNote } from './waiver-reset.ts';
import {
  decideMatchupOutcome,
  willAdvanceWinner,
  planAdvance,
  isScoreableNow,
  findMissedAdvances,
  roundToCents,
  type PlayoffRound,
  type PlayoffRowState,
} from './playoff-progression.ts';
import { isValidPlayoffTeams, playoffShape } from '../_shared/playoff-bracket.ts';
import {
  decideBatchScoring,
  decideUserScorerUnderSchedule,
  decideMatchupScoring,
  fallbackRefusedBySchedule,
  ledgerPositionState,
  userWeekEndPricesComplete,
  BATCH_SKIP_REASON,
  MATCHUP_REFUSAL_REASON,
  type LedgerState,
  type MatchupRefusalReason,
} from './scoring-eligibility.ts';
import { startCoverage, startGateRefuses } from './start-coverage.ts';
import { readLeagueTrades, readWeekSnapshots } from './trades-read.ts';
import {
  calculatePortfolio,
  calculateUserScore,
  scoreCashOnlyUser,
  type WeekSnapshot,
  type MidWeekTrade,
  type UserScore,
} from './user-score.ts';
import { SKIP_SYMBOL } from '../_shared/draft-validation.ts';
import { noPendingMessage, scheduleMissingSuffix, scheduleReadSuffix, scoredMessage, standingsSuffix, unsavedSuffix } from './job-status.ts';
import { writeJobStatus, type JobStatusRwClient } from '../_shared/job-status-io.ts';
import { runJob, type JobRun } from '../_shared/run-job.ts';
import { completeLeagueSeason, healUncompletedSeasons } from './season-completion.ts';
import { healStandings, syncLeagueStandings, type StandingsState } from './standings-sync.ts';
import { advanceAfterBatch, healMissedWeekAdvances, isMatchupScored } from './week-advance.ts';
import { describeWeekPrices, fetchWeekPrices, scoringPriceRequest } from '../_shared/week-price.ts';
import {
  buildPlayoffBracket,
  decidePlayoffSeeds,
  needsRegularSeasonTransition,
  readPlayoffStart,
  type RpcResult,
  type TransitionLeague,
} from './season-transition.ts';
import { fetchTradingCalendar } from '../_shared/trading-calendar.ts';
import { decideWeekClosed } from './week-closed.ts';

/**
 * Process Weekly Matchup Results
 *
 * This function runs automatically at market close on Fridays (4 PM ET / 21:00 UTC)
 * to calculate matchup results and update standings.
 *
 * For each matchup league:
 * 1. Find matchups where week has ended (week_end < now) and results not yet calculated
 * 2. Calculate each player's portfolio gain for the week
 * 3. Determine winner (higher gain wins)
 * 4. Update matchups table with results
 * 5. Bring league_standings up to the scored games (derived totals, ./standings-sync.ts)
 * 6. Advance current_week if all matchups for that week are done
 */

function env(k: string) { return Deno.env.get(k) ?? ''; }


// Max age of an ENDED week that may still be scored WITHOUT week_snapshots,
// using current prices. Beyond this we refuse rather than fabricate results.
// ~3 days covers a normal week_end -> cron run plus a retry.
const FALLBACK_MAX_AGE_HOURS = 72;

// Once a run is this old it asks for no more latest prices, so a supplier that hangs (up to about 30 s a
// league) cannot keep it going until the platform stops it at 150 s, before its ending status. The
// managers left without a price are refused and stay pending; leagues with stored prices are scored.
const LATEST_PRICE_READ_BY_MS = 90_000;

// Simple response helper
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), {
    status: s,
    headers: { 'Content-Type': 'application/json' }
  });

// ── apikey auth (Phase 2b-2; pattern proven in 2b-1 snapshot-week-end) ────────
// Constant-time compare to avoid leaking the expected key via timing.
function constantTimeEqual(a: string, b: string): boolean {
  const aBytes = new TextEncoder().encode(a);
  const bBytes = new TextEncoder().encode(b);
  if (aBytes.length !== bBytes.length) return false;
  let result = 0;
  for (let i = 0; i < aBytes.length; i++) {
    result |= aBytes[i] ^ bBytes[i];
  }
  return result === 0;
}

const unauthorized = () => json({ error: 'Unauthorized' }, 401);

function isAuthorized(req: Request): boolean {
  const expectedKey = Deno.env.get('SB_SECRET_KEY_CRON');
  if (!expectedKey || expectedKey.length === 0) {
    console.error('SB_SECRET_KEY_CRON not configured — rejecting all requests');
    return false;                       // fail closed
  }
  const providedKey = req.headers.get('apikey') ?? '';
  return constantTimeEqual(providedKey, expectedKey);
}

// fetchPrices (latest quote, `quote.ap || quote.bp`: the ASK first) was REPLACED
// by ../_shared/week-price.ts (2026-11-17). These prices feed ONLY the
// snapshot-less fallback scorer (calculatePortfolio), which wants the price now:
// so no bar, the last trade, else a sane two-sided midpoint, both from the week
// onward, else the week's most recent real close (step 5), else no price.

// calculateWeeklyGainLegacy (scored a snapshotted-but-unclosed user from LIVE
// prices, ignoring every mid-week trade) was REMOVED here — it wrote an
// irreversible team1_gain for a week that was never actually closed, and the
// number depended on exactly when it ran relative to snapshot-week-end's
// retry chain (S7, docs/audits/2026-09-30-week-window-audit.md). Such a user
// is now 'close_incomplete' (see ./scoring-eligibility.ts) and the matchup is
// refused — recoverable, because the heal crons re-run process-week-results
// after snapshot-week-end's Friday retries finish.

type TransitionOutcome = { ok: true } | { ok: false; reason: string };

/**
 * End a league's regular season: seed the playoffs, or complete the season when
 * the league has none.
 *
 * Ranking comes ONLY from public.league_standings_ranked (20261011000000) — the
 * same order the standings screens show. The rpc result is validated in
 * ./season-transition.ts and a bad read REFUSES before anything is written, so
 * the league stays 'active' at its last regular week and the heal pass at the
 * top of the handler retries it next run. Never an unranked fallback.
 */
async function transitionAfterRegularSeason(
  supabase: any,
  leagueId: string,
  numWeeks: number,
  playoffTeams: number | null,
  expectedWeek: number
): Promise<TransitionOutcome> {
  // Every matchup league has playoffs: P is 2..managers (Giorgio, 2026-09-29)
  // and required on matchup leagues (20261012000000). There is no "no playoffs"
  // path any more, and no `playoff_teams || 4` default: an invalid P refuses
  // here (decidePlayoffSeeds) and is surfaced in skipped[].
  const rankRes: RpcResult = await supabase.rpc('league_standings_ranked', { p_league_id: leagueId });
  const seeding = decidePlayoffSeeds(rankRes, playoffTeams);
  if (!seeding.ok) return seeding;

  // Playoffs start the Tuesday after the last regular-season week ends.
  const { data: lastMatchup, error: lastErr } = await supabase
    .from('matchups')
    .select('week_end')
    .eq('league_id', leagueId)
    .eq('is_playoff', false)
    .order('week_end', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (lastErr) {
    return { ok: false, reason: `last regular week read failed: ${lastErr.message ?? JSON.stringify(lastErr)}` };
  }
  // Refuse rather than date the bracket from "now": the heal pass only runs
  // with regular matchups present, so a missing week_end is a data problem.
  if (!lastMatchup?.week_end) {
    return { ok: false, reason: 'no regular-season week_end to schedule playoffs from' };
  }
  const playoffStartDate = new Date(lastMatchup.week_end);
  // Any P: byes are not rows (the bye seeds sit in their round-2 slots), and
  // every row carries its (round, position) address. See _shared/playoff-bracket.ts.
  const bracket = buildPlayoffBracket(seeding.seeds, playoffStartDate, numWeeks + 1);

  // ONE atomic call claims the league ('active' -> 'playoffs', current_week =
  // num_weeks + 1) and inserts the bracket, or does neither (20261011000003,
  // validation 20261012000001: the exact shape for this league's P). A
  // concurrent or repeated run gets already_transitioned and writes nothing, so
  // a double bracket or a half-written one is impossible.
  const started = readPlayoffStart(await supabase.rpc('start_league_playoffs', {
    p_league_id: leagueId,
    p_expected_week: expectedWeek, // compare-and-swap on the week this run read
    p_bracket: bracket,
  }));
  if (!started.ok) return started;
  console.log(
    started.claimed
      ? `League ${leagueId} transitioning to playoffs: ${bracket.length} bracket matchups created`
      : `League ${leagueId} already transitioned to playoffs by another run; nothing written`,
  );
  return { ok: true };
}

/**
 * Advance a playoff winner into its next-round slot, BY ADDRESS: the winner of
 * (round r, position p) plays in (r+1, floor(p/2)), slot team1 if p is even,
 * else team2 (planAdvance / nextSlot). Replaces the old "first empty slot of
 * any next-round row" fill, which made the bracket depend on processing order
 * (DEFECT 3 in playoff-progression.ts).
 *
 * The write is conditional on the slot still being NULL, so a retry (the
 * missed-advance heal) is idempotent: if the slot already holds this winner
 * that is success; if it holds someone else that is a conflict and nothing is
 * overwritten. Every { error } is checked (CLAUDE.md "Success signals" #5: the
 * old version discarded both update results and logged success regardless).
 */
async function advancePlayoffWinner(
  supabase: any,
  leagueId: string,
  row: { roundNumber: number; position: number; team1UserId: string; team2UserId: string | null;
    team1Seed: number | null; team2Seed: number | null },
  winnerId: string,
  weeks: number,
): Promise<TransitionOutcome> {
  let plan;
  try {
    plan = planAdvance(row, winnerId, weeks);
  } catch (e) {
    return { ok: false, reason: `playoff_advance_bad_address: ${(e as Error).message}` };
  }
  if (plan.kind === 'final') return { ok: true };

  const userCol = plan.slot === 'team1' ? 'team1_user_id' : 'team2_user_id';
  const seedCol = plan.slot === 'team1' ? 'team1_seed' : 'team2_seed';
  const { data: written, error: writeErr } = await supabase
    .from('matchups')
    .update({ [userCol]: winnerId, [seedCol]: plan.seed })
    .eq('league_id', leagueId)
    .eq('is_playoff', true)
    .eq('playoff_round_number', plan.round)
    .eq('bracket_position', plan.position)
    .is(userCol, null)
    .select('id');
  if (writeErr) {
    return { ok: false, reason: `playoff_advance_failed: ${writeErr.message ?? JSON.stringify(writeErr)}` };
  }
  if (Array.isArray(written) && written.length === 1) {
    console.log(`Advanced ${winnerId} (seed ${plan.seed}) to round ${plan.round} position ${plan.position} ${plan.slot}`);
    return { ok: true };
  }

  // Nothing written: the slot is already filled, or the row does not exist.
  const { data: target, error: readErr } = await supabase
    .from('matchups')
    .select(`id, ${userCol}`)
    .eq('league_id', leagueId)
    .eq('is_playoff', true)
    .eq('playoff_round_number', plan.round)
    .eq('bracket_position', plan.position)
    .maybeSingle();
  if (readErr) {
    return { ok: false, reason: `playoff_advance_recheck_failed: ${readErr.message ?? JSON.stringify(readErr)}` };
  }
  if (!target) {
    return { ok: false, reason: `playoff_target_missing: round ${plan.round} position ${plan.position}` };
  }
  if (target[userCol] === winnerId) return { ok: true }; // already advanced (a retry)
  return { ok: false, reason: `playoff_slot_taken: round ${plan.round} position ${plan.position} ${plan.slot}` };
}

/**
 * Heal pass for playoff advancement. A game is never re-selected once scored,
 * so a winner whose advance failed would never reach the next round and that
 * game could never be played. For every league in 'playoffs', re-apply any
 * missed advance (findMissedAdvances decides, per game) and report conflicts.
 * Runs before the pending-matchup query, so a healed slot is scoreable in the
 * same run. Never throws: whatever it cannot do is reported and retried.
 */
async function healMissedAdvances(supabase: any, leagueIdFilter: string | null, onHealed: () => void): Promise<any[]> {
  const refusals: any[] = [];
  try {
    let lq = supabase
      .from('leagues')
      .select('id, playoff_teams')
      .eq('league_type', 'matchup')
      .eq('season_status', 'playoffs');
    if (leagueIdFilter) lq = lq.eq('id', leagueIdFilter);
    const { data: leagues, error: leaguesErr } = await lq;
    if (leaguesErr) {
      console.error('Advance heal: failed to read leagues (skipping this run):', leaguesErr);
      refusals.push({ reason: `playoff_advance_heal_leagues_read_failed: ${leaguesErr.message ?? JSON.stringify(leaguesErr)}` });
      return refusals;
    }
    for (const league of leagues ?? []) {
      if (!isValidPlayoffTeams(league.playoff_teams)) {
        refusals.push({ league_id: league.id, reason: `invalid_playoff_teams: ${String(league.playoff_teams)}` });
        continue;
      }
      const weeks = playoffShape(league.playoff_teams).weeks;
      const { data: rows, error: rowsErr } = await supabase
        .from('matchups')
        .select('id, week_number, playoff_round_number, bracket_position, team1_user_id, team2_user_id, team1_seed, team2_seed, team1_gain, winner_user_id')
        .eq('league_id', league.id)
        .eq('is_playoff', true);
      if (rowsErr) {
        console.error(`Advance heal: failed to read playoff rows for league ${league.id} (skipping):`, rowsErr);
        refusals.push({ league_id: league.id, reason: `playoff_advance_heal_matchups_read_failed: ${rowsErr.message ?? JSON.stringify(rowsErr)}` });
        continue;
      }
      const state: PlayoffRowState[] = (rows ?? []).map((r: any) => ({
        id: r.id,
        roundNumber: r.playoff_round_number,
        position: r.bracket_position,
        team1UserId: r.team1_user_id,
        team2UserId: r.team2_user_id,
        team1Seed: r.team1_seed,
        team2Seed: r.team2_seed,
        scored: r.team1_gain !== null,
        winnerUserId: r.winner_user_id,
      }));
      const { advances, conflicts } = findMissedAdvances(state, weeks);
      for (const c of conflicts) {
        console.error(`Advance heal: league ${league.id} row ${c.fromId}: ${c.reason}`);
        refusals.push({ league_id: league.id, matchup_id: c.fromId, reason: c.reason });
      }
      for (const a of advances) {
        const from = state.find((r) => r.id === a.fromId)!;
        console.log(`Advance heal: league ${league.id} re-advancing ${a.plan.userId} from row ${a.fromId}`);
        const res = await advancePlayoffWinner(supabase, league.id, { ...from, team1UserId: from.team1UserId! }, a.plan.userId, weeks);
        if (res.ok) onHealed();
        else refusals.push({ league_id: league.id, matchup_id: a.fromId, reason: res.reason });
      }
    }
  } catch (e) {
    console.error('Advance heal threw (skipping this run):', e);
    refusals.push({ reason: `playoff_advance_heal_threw: ${String(e)}` });
  }
  return refusals;
}

/**
 * Heal pass: retry season transitions that an earlier run refused.
 *
 * The in-loop transition only runs inside a batch of PENDING matchups for the
 * league's current week. After the final regular week is scored there are none,
 * so a refused transition would never be re-entered. transitionAfterRegularSeason
 * refuses before writing anything, which leaves exactly the state
 * needsRegularSeasonTransition detects: 'active', past the last week, every
 * regular matchup scored, no playoff rows. Runs before the pending-matchup query
 * so it also runs on weeks with nothing to score.
 *
 * Refuses while the league's standings could not be brought up to its scored
 * games (`standings`): the seeds come from them.
 *
 * Returns the refusals (skipped[] entries). A failed read, or even a throw, is a
 * refusal too, so a run that could not check is never reported clean. It never
 * throws: the heal pass must not block this run's scoring, and whatever it could
 * not do is retried next run.
 */
async function healRefusedTransitions(supabase: any, leagueIdFilter: string | null, standings: StandingsState, onHealed: () => void): Promise<any[]> {
  const refusals: any[] = [];
  try {
    await healRefusedTransitionsInner(supabase, leagueIdFilter, standings, onHealed, refusals);
  } catch (e) {
    console.error('Heal pass threw (skipping heal this run):', e);
    refusals.push({ reason: `season_transition_heal_threw: ${String(e)}` });
  }
  return refusals;
}

async function healRefusedTransitionsInner(
  supabase: any, leagueIdFilter: string | null, standings: StandingsState, onHealed: () => void, refusals: any[],
): Promise<void> {
  let lq = supabase
    .from('leagues')
    .select('id, league_type, season_status, draft_status, current_week, num_weeks, playoff_teams')
    .eq('league_type', 'matchup')
    .eq('season_status', 'active')
    .eq('draft_status', 'completed');
  if (leagueIdFilter) lq = lq.eq('id', leagueIdFilter);
  const { data: leagues, error: leaguesErr } = await lq;
  if (leaguesErr) {
    console.error('Heal pass: failed to read leagues (skipping heal this run):', leaguesErr);
    refusals.push({ reason: `season_transition_heal_leagues_read_failed: ${leaguesErr.message ?? JSON.stringify(leaguesErr)}` });
    return;
  }

  for (const league of (leagues ?? []) as Array<TransitionLeague & { id: string; playoff_teams: number | null }>) {
    if (league.current_week == null || !league.num_weeks || league.current_week < league.num_weeks) continue;

    const { data: rows, error: rowsErr } = await supabase
      .from('matchups')
      .select('id, is_playoff, team1_gain, team2_user_id, team2_gain')
      .eq('league_id', league.id);
    if (rowsErr) {
      console.error(`Heal pass: failed to read matchups for league ${league.id} (skipping):`, rowsErr);
      refusals.push({ league_id: league.id, reason: `season_transition_heal_matchups_read_failed: ${rowsErr.message ?? JSON.stringify(rowsErr)}` });
      continue;
    }
    const regular = (rows ?? []).filter((m: any) => m.is_playoff !== true);
    const counts = {
      regularTotal: regular.length,
      // Both halves (isMatchupScored): a half-written non-bye game is unscored.
      regularUnscored: regular.filter((m: any) => !isMatchupScored(m)).length,
      playoffTotal: (rows ?? []).length - regular.length,
    };
    if (!needsRegularSeasonTransition(league, counts)) continue;

    console.log(`Heal pass: league ${league.id} finished its regular season without transitioning; retrying`);
    // playoff_teams as stored: no default (see transitionAfterRegularSeason).
    const behind = standings.problem(league.id);
    const outcome: TransitionOutcome = behind !== null
      ? { ok: false, reason: `playoffs_not_started_standings_behind: ${behind}` }
      : await transitionAfterRegularSeason(
        supabase, league.id, league.num_weeks, league.playoff_teams, league.current_week,
      );
    if (outcome.ok) {
      onHealed();
    } else {
      console.error(`REFUSED season transition for league ${league.id} (heal pass): ${outcome.reason}`);
      refusals.push({ league_id: league.id, week_number: league.num_weeks, reason: outcome.reason });
    }
  }
}

Deno.serve(async (req) => {
  // SECURITY: validate the apikey before anything else — before body parse,
  // DB connection, or business logic. This function runs with verify_jwt=false,
  // so this guard is the only thing protecting it.
  if (!isAuthorized(req)) {
    return unauthorized();
  }

  const JOB_NAME = 'process-week-results';
  // This can be triggered by cron or manually
  console.log('Processing weekly matchup results...');

  const SUPABASE_URL = env('SUPABASE_URL');
  const SECRET_KEY = env('SB_SECRET_KEY_INTERNAL');
  const ALPACA_KEY = env('ALPACA_API_KEY');
  const ALPACA_SECRET = env('ALPACA_API_SECRET');

  if (!SUPABASE_URL || !SECRET_KEY) {
    return json({ error: 'Missing Supabase configuration' }, 500);
  }

  // Optional: scope processing to a single league (used by simulation tests)
  let leagueIdFilter: string | null = null;
  try {
    const body = await req.json();
    if (body?.league_id) {
      leagueIdFilter = body.league_id;
      console.log(`Scoped to league: ${leagueIdFilter}`);
    }
  } catch {
    // No body or invalid JSON — process all leagues (normal cron behavior)
  }

  const supabase = createClient(SUPABASE_URL, SECRET_KEY);
  const now = new Date();

  // INVARIANT: every run is bracketed by exactly one 'running' write and exactly
  // one terminal write ('success' | 'failed'), and runJob (../_shared/run-job.ts)
  // is the only place either happens. The body below cannot return a response
  // without an `outcome`, so a new early return cannot strand today's row at
  // 'running' — which is byte-identical whether the run hung, crashed, or finished
  // with nothing to do (CLAUDE.md "Success signals" #6). The writes go through
  // the same-day overwrite rule: this job runs three times a week against ONE row
  // (the 21:15Z run plus the 22:00Z / Saturday heals), and a no-op heal must not
  // overwrite the earlier run's "processed N" or its 'failed'. Status writes never
  // throw, so they cannot change the HTTP response.
  //
  // The body keeps its original indentation so this diff stays confined to the
  // exits; only the return statements and the catch block changed.
  return await runJob<Response>({
    attempt: 1,
    write: async (status, attempt, message, work) => {
      // Cast: structurally checking the full supabase-js client against the
      // writer's narrow slice trips TS2589 (excessively deep). The writer's own
      // tests pin the slice against a stub.
      await writeJobStatus(supabase as unknown as JobStatusRwClient, JOB_NAME, status, attempt, { message, work });
    },
    onThrow: async (e): Promise<JobRun<Response>> => {
      console.error('Unhandled error:', e);
      return {
        outcome: { status: 'failed', attempt: 1, message: String(e) },
        // The detail is in the log and in cron_job_status.error_message (service-role only),
        // not in a body returned to the caller.
        response: json({ error: 'Unhandled error', message: 'internal error; see function logs' }, 500),
      };
    },
    body: async (): Promise<JobRun<Response>> => {
    // 0. Retry season transitions refused on an earlier run (see
    //    healRefusedTransitions). Before the pending query so it runs on quiet weeks.
    //    Then re-apply playoff advances an earlier run failed to write, so a
    //    healed next-round game is scoreable in this same run. Then retry any
    //    season completion whose rpc call failed on an earlier run: a scored
    //    final is never re-selected (team1_gain IS NOT NULL), so without this
    //    heal a failed completeLeagueSeason call would strand the league at
    //    season_status='playoffs' forever (F-B: the "all-or-nothing guard,
    //    unrecoverable partial state" family — see season-completion.ts).
    //    First of all, advance any league stranded at a week that is fully
    //    scored (healMissedWeekAdvances): the in-loop advance below refuses on a
    //    failed read, and a scored week is never re-selected, so without this
    //    heal the refusal would be permanent. Running it first lets a league
    //    that catches up to its last regular week transition in this same run.
    // A step that goes through here counts as WORK for the status row. The run that finishes one usually
    // has nothing to score, and a success with no work may not replace the 'failed' the refused step left
    // earlier the same day (../_shared/job-status.ts), which would then stand after the step was done.
    let stepsHealed = 0;
    const onHealed = () => { stepsHealed++; };
    // Before every one of them, bring league_standings up to the scored games (./standings-sync.ts):
    // the playoffs are seeded from it and a finished season keeps it, so neither step may run on a
    // table an earlier run failed to write.
    const { refusals: standingsRefusals, state: standings } = await healStandings(supabase, leagueIdFilter, onHealed);
    let standingsBehind = standingsRefusals.length;
    const transitionRefusals = [
      ...(await healMissedWeekAdvances(supabase, leagueIdFilter,
        (p) => (isValidPlayoffTeams(p) ? playoffShape(p).weeks : null), onHealed)),
      ...(await healRefusedTransitions(supabase, leagueIdFilter, standings, onHealed)),
      ...(await healMissedAdvances(supabase, leagueIdFilter, onHealed)),
      ...(await healUncompletedSeasons(supabase, leagueIdFilter, onHealed, (id) => standings.problem(id))),
    ];
    let transitionsRefused = transitionRefusals.length;
    const healRefusals = [...standingsRefusals, ...transitionRefusals];

    // 1. Find matchups that need processing (week_end has passed, no results yet)
    let query = supabase
      .from('matchups')
      .select(`
        id,
        league_id,
        week_number,
        team1_user_id,
        team2_user_id,
        team1_gain,
        team1_seed,
        team2_seed,
        week_start,
        week_end,
        is_playoff,
        playoff_round,
        playoff_round_number,
        bracket_position,
        leagues!inner(id, league_type, season_status, current_week, num_weeks, playoff_teams)
      `)
      .eq('leagues.league_type', 'matchup')
      .is('team1_gain', null)  // Results not yet calculated
      .not('team1_user_id', 'is', null) // Skip placeholder matchups (waiting for winners)
      .lt('week_end', now.toISOString());

    if (leagueIdFilter) {
      query = query.eq('league_id', leagueIdFilter);
    }

    const { data: pendingRows, error: matchupErr } = await query;

    if (matchupErr) {
      console.error('Error fetching matchups:', matchupErr);
      return {
        outcome: {
          status: 'failed', attempt: 1,
          message: `Failed to fetch matchups: ${matchupErr.message ?? JSON.stringify(matchupErr)}`,
        },
        response: json({ error: 'Failed to fetch matchups', message: 'internal error; see function logs' }, 500),
      };
    }

    // A playoff row with an empty slot is still awaiting its feeder's winner,
    // never a walkover (isScoreableNow, DEFECT 4). The query cannot express
    // "team2 required only on playoff rows" as simply, so it is filtered here.
    const pendingMatchups: any[] = ((pendingRows ?? []) as any[]).filter(isScoreableNow);
    const awaiting = ((pendingRows ?? []) as any[]).length - pendingMatchups.length;
    if (awaiting > 0) console.log(`${awaiting} playoff matchup(s) still await a feeder winner; not scored yet`);

    if (pendingMatchups.length === 0) {
      console.log('No pending matchups to process');
      // The waiver order's weekly reset (waiver-reset.ts): retried on every run, quiet
      // ones included, so a reset an earlier run failed to write is healed here.
      const waiver = waiverResetNote(await resetDueWaiverOrders(supabase));
      const said = `${noPendingMessage(transitionsRefused, stepsHealed)}${standingsSuffix(standingsBehind)}${waiver.note}`;
      if (waiver.failed) {
        console.error(`process-week-results${waiver.note}`);
        return {
          outcome: { status: 'failed', attempt: 1, message: said, work: stepsHealed + waiver.reset },
          response: json({
            message: 'No pending matchups',
            processed: 0,
            skipped: healRefusals,
            skipped_count: healRefusals.length,
            waiver_reset: 'failed',
          }),
        };
      }
      // Terminal success: the common weekly path. The schema has no distinct
      // "nothing to do" status, so the message carries it, and work: 0 (no season step
      // finished and no waiver order reset either) lets the same-day rule keep an earlier run's evidence (a no-op
      // heal never replaces it).
      // Standings still behind, or a season step that was due and refused again, is work left undone: 'failed' (rule J2, below).
      return {
        outcome: { status: healRefusals.length > 0 ? 'failed' : 'success', attempt: 1, message: said, work: stepsHealed + waiver.reset },
        response: json({
          message: 'No pending matchups',
          processed: 0,
          skipped: healRefusals,
          skipped_count: healRefusals.length,
        }),
      };
    }

    console.log(`Found ${pendingMatchups.length} matchups to process`);

    // Group pending matchups into one batch per (league_id, week_number),
    // ordered (leagueId, weekNumber ASC). Grouping by league alone was a bug and
    // the ordering is load-bearing for week-advancement — both are documented and
    // unit-tested in ./grouping.ts (see grouping.test.ts for the regression).
    const orderedBatches = groupMatchupsByLeagueWeek(pendingMatchups);

    let processedCount = 0;
    const results: any[] = [];
    const skipped: any[] = [...healRefusals];
    let resultsUnsaved = 0; // matchups decided whose result could not be written

    // The trading calendar, once per run, for the "week not closed" guard below
    // (./week-closed.ts; trading-hours switch, pull request 3). A failed read is
    // logged and NOT read as "no trading days": decideWeekClosed then scores only
    // weeks that are certainly over and refuses the rest, the run ends 'failed', and
    // the next firing retries.
    const tradingCalendar = await fetchTradingCalendar(supabase);
    if (tradingCalendar.error) {
      console.error('Trading calendar read failed; only weeks certainly over can be scored this run:', tradingCalendar.error);
    }
    // The schedule in force, read in the same statement as the windows. It gates the
    // snapshot-less latest-price fallback (Guard 3c, ./scoring-eligibility.ts
    // decideUserScorerUnderSchedule): `regular` only. A failed read is null, which is
    // not `regular`, so the fallback fails closed to a refusal.
    const scheduleInForce: string | null = tradingCalendar.error ? null : tradingCalendar.schedule;
    // Snapshot-less managers refused ONLY because the schedule could not be read
    // (scheduleInForce null). Non-zero ends the run 'failed' with a non-2xx answer
    // naming the schedule read (see the end of the run).
    let fallbacksRefusedScheduleUnread = 0;
    let weeksNotClosed = 0; // the cut says the close has not come
    let weeksCloseUnknown = 0; // the close could not be read (and the week is not certainly over)

    // Process each (league, week) batch. weekStart / weekEnd come off the batch,
    // not leagueMatchups[0] — every matchup in the batch shares the same window.
    for (const { leagueId, weekNumber, weekStart, weekEnd, matchups: leagueMatchups } of orderedBatches) {
      console.log(`Processing league ${leagueId} week ${weekNumber} with ${leagueMatchups.length} matchups`);

      // Never score a week before its close under the schedule in force, whatever
      // the stored week_end says (./week-closed.ts). Refused, not skipped silently:
      // nothing is written, the matchups stay pending, the next firing retries.
      // week_end anchors the same week when week_start is missing (a nullable column).
      const weekClosed = decideWeekClosed(now, weekStart ?? weekEnd, tradingCalendar.error ? null : tradingCalendar);
      if (!weekClosed.closed) {
        if (weekClosed.reason === 'week_not_closed') weeksNotClosed++;
        else weeksCloseUnknown++;
        console.log(
          `SKIP league ${leagueId} week ${weekNumber}: ${weekClosed.reason} ` +
          `(${weekClosed.reason === 'week_not_closed' ? `closes ${weekClosed.closeAt}` : weekClosed.detail}) — not scored, left pending.`,
        );
        skipped.push({
          league_id: leagueId,
          week_number: weekNumber,
          matchups: leagueMatchups.length,
          reason: weekClosed.reason,
          ...(weekClosed.reason === 'week_not_closed' ? { closes_at: weekClosed.closeAt } : { detail: weekClosed.detail }),
        });
        continue;
      }

      // Get all user IDs for this batch (skip null for bye weeks)
      const userIds = new Set<string>();
      for (const m of leagueMatchups) {
        if (m.team1_user_id) userIds.add(m.team1_user_id);
        if (m.team2_user_id) userIds.add(m.team2_user_id);
      }

      // Fetch week snapshots for this league/week (including week_end_price)
      // PAGED and count-checked (./trades-read.ts readWeekSnapshots): the per-stock start gate
      // trusts this read, so a short or count-less one is an error and the batch is skipped as
      // scoring_inputs_fetch_failed (pending, retried), never read as "these are all the rows".
      const { data: snapshotData, error: snapshotErr } = await readWeekSnapshots(supabase, leagueId, weekNumber);

      // Build snapshots map by user
      const userSnapshots = new Map<string, WeekSnapshot[]>();
      const snapshotSymbols = new Set<string>();
      // LOGGING ONLY — "does ANY row in this league-week batch have a close
      // price yet". NEVER feed this into a scoring decision: a genuine
      // partial write from snapshot-week-end's non-atomic per-row update loop
      // (see userWeekEndPricesComplete's doc in ./scoring-eligibility.ts) can
      // make this true while one specific user's own rows are still NULL.
      // Each user's OWN completeness is computed per-user below, in the loop,
      // from that user's own `snapshots` via userWeekEndPricesComplete.
      const batchHasAnyWeekEndPrice = snapshotData?.some(s => s.week_end_price != null) ?? false;

      if (snapshotData && snapshotData.length > 0) {
        for (const s of snapshotData) {
          if (!userSnapshots.has(s.user_id)) {
            userSnapshots.set(s.user_id, []);
          }
          userSnapshots.get(s.user_id)!.push({
            symbol: s.symbol,
            quantity: Number(s.quantity),
            weekStartPrice: s.week_start_price != null ? Number(s.week_start_price) : null,
            enteredMidWeek: s.entered_mid_week === true,
            weekEndPrice: s.week_end_price != null ? Number(s.week_end_price) : null,
          });
          snapshotSymbols.add(s.symbol);
        }
        console.log(`Found ${snapshotData.length} week snapshots for week ${weekNumber}, batchHasAnyWeekEndPrice: ${batchHasAnyWeekEndPrice}`);
      } else {
        console.log(`No week snapshots found for week ${weekNumber}, using fallback calculation`);
      }

      // weekStart/weekEnd (from the batch, ultimately matchups.week_start/
      // week_end) are the single-cut fix's canonical instants once
      // snapshot-week-start has rewritten them (see
      // _shared/week-window.ts's weekCut and snapshot-week-start/plan.ts's
      // planWeekWindow) — this function needed NO logic change for that fix:
      // it already read the window off the matchups row rather than
      // computing its own, so the P1-P4 defects (docs/audits/2026-09-30-week-
      // window-audit.md) were entirely upstream, in snapshot-week-start and
      // snapshot-week-end computing DIFFERENT instants than the ones stored
      // here. A league-week scored before its first snapshot-week-start run
      // (impossible in practice — nothing to score without a baseline) would
      // still see the OLD nominal Tuesday/Friday values; every real week is
      // scored well after its baseline exists, so this always sees the real
      // instants by the time it matters.
      let midWeekTradesData: any[] = [];
      // Stays null when the query is NOT attempted (a null week bound). That is
      // "not attempted", not "succeeded" — safe here only because
      // ledgerPositionState fails closed to HELD on a null bound, so no user can
      // reach cash_only off the empty list.
      let midWeekTradesErr: unknown = null;
      if (weekStart && weekEnd) {
        // PAGED (./trades-read.ts): this read feeds the scores themselves, so a short read would
        // mis-score silently. A failed, short or count-less read is an error here, so the batch is
        // skipped as scoring_inputs_fetch_failed (nothing written, pending, retried next run).
        const { data: tradesDuringWeek, error } = await readLeagueTrades(supabase, leagueId, { from: weekStart, through: weekEnd });

        midWeekTradesErr = error;
        midWeekTradesData = tradesDuringWeek || [];
        console.log(`Found ${midWeekTradesData.length} mid-week trades`);
      }

      // Build mid-week trades map by user
      const userMidWeekTrades = new Map<string, MidWeekTrade[]>();
      for (const t of midWeekTradesData) {
        if (!userMidWeekTrades.has(t.user_id)) {
          userMidWeekTrades.set(t.user_id, []);
        }
        userMidWeekTrades.get(t.user_id)!.push({
          symbol: t.symbol,
          action: t.action as 'buy' | 'sell',
          quantity: Number(t.quantity),
          price: Number(t.price),
          createdAt: new Date(t.created_at),
        });
      }

      // Fetch drafts for this league (needed for fallback if no snapshots, and for
      // the all-cash ledger proof below)
      const { data: drafts, error: draftsErr } = await supabase
        .from('drafts')
        .select('user_id, symbol, entry_price, quantity')
        .eq('league_id', leagueId);

      // Fetch trades for this league (needed for fallback if no snapshots).
      // Bound to week_end so fallback holdings reflect state AS OF week_end, not
      // NOW. Without this, a user who held positions DURING the week but SOLD them
      // after week_end shows empty holdings -> hasPositions=false -> auto-loss,
      // flipping a legitimate win to a loss. (This only fixes WHICH trades count
      // toward holdings; calculatePortfolio is still cumulative-from-entry at
      // current prices — not a weekly delta.) weekEnd is normally truthy inside the
      // loop; guard anyway so a null bound never corrupts the query.
      // PAGED (./trades-read.ts): a league's ledger passes PostgREST's 1000-row cap in a
      // long season, and one unpaged read returned an arbitrary subset. The ledger proof
      // and the per-stock start gate both read this. A short or failed read is an error
      // here, so the batch is skipped as scoring_inputs_fetch_failed (pending, retried).
      const { data: trades, error: tradesErr } = await readLeagueTrades(supabase, leagueId, { through: weekEnd ?? null });

      // ---- The all-cash ledger proof (THE ALL-CASH RULE in ./scoring-eligibility.ts)
      // A snapshot-less user is not necessarily a broken snapshot: snapshot-week-start
      // only snapshots HELD symbols, so a user sitting in cash correctly has no row.
      // They may be scored as all-cash ONLY when drafts + trades prove them flat at
      // BOTH week_start and week_end. Computed before the batch guard because a
      // batch whose participants are ALL cash is complete, not broken.
      const ledgerStates = new Map<string, LedgerState>();
      for (const userId of userIds) {
        ledgerStates.set(
          userId,
          ledgerPositionState(userId, drafts || [], trades || [], weekStart, weekEnd),
        );
      }
      const allParticipantsCashOnly = userIds.size > 0 && [...userIds].every((userId) =>
        decideUserScorerUnderSchedule({
          hasSnapshot: (userSnapshots.get(userId)?.length ?? 0) > 0,
          // Per-user, like the main loop below (userWeekEndPricesComplete's
          // doc) — though for THIS check it can never change the outcome: a
          // user reaching 'cash_only' has hasSnapshot=false, and
          // hasWeekEndPrices only matters when hasSnapshot is true. Computed
          // the same way regardless, so there is one source of truth.
          hasWeekEndPrices: userWeekEndPricesComplete(userSnapshots.get(userId) || []),
          weekNumber,
          ledger: ledgerStates.get(userId),
        }, scheduleInForce) === 'cash_only'
      );
      // supabase-js resolves `{ data, error }` rather than throwing. A failed query's
      // null data would read, via the `|| []` above, as "no rows" — no snapshots,
      // no holdings, everyone FLAT. Never score off that: refuse the batch.
      const scoringInputsFetchFailed =
        !!snapshotErr || !!draftsErr || !!tradesErr || !!midWeekTradesErr;
      // -------------------------------------------------------------------------

      // weekStart / weekEnd are destructured from the batch above (the whole batch
      // is one (league, week), so the window is shared) and drive the mid-week
      // trade query and the stale-week guard below.

      // ---- GUARDS 1 & 2: never fabricate results from the snapshot-less path ---
      // The snapshot-less fallback (calculatePortfolio) values holdings at TODAY's
      // market and returns CUMULATIVE gain from draft entry — not this week's
      // delta. Scoring off it fabricates results, and because a scored matchup is
      // never selected again, a re-run cannot undo it. Two batch-level
      // refusals (decision extracted + unit-tested in ./scoring-eligibility.ts —
      // see scoring-eligibility.test.ts):
      //   'stale_no_snapshots'     — snapshot-less week ended > FALLBACK_MAX_AGE_HOURS
      //                              ago (e.g. an Alpaca outage silently skipped
      //                              snapshots days back); every such week would
      //                              score the same cumulative number.
      //   'no_snapshots_week_gt_1' — snapshot-less week past week 1; even inside the
      //                              freshness window, cumulative-from-entry is
      //                              all-time P/L, not a weekly delta.
      // Either way: skip the whole batch, leave team1_gain NULL so the week stays
      // visible as pending work and becomes scoreable once snapshots are backfilled.
      const hasSnapshots = (snapshotData?.length ?? 0) > 0;
      const weekAgeHours = weekEnd
        ? (now.getTime() - new Date(weekEnd).getTime()) / 3_600_000
        : Number.POSITIVE_INFINITY;

      const batchDecision = decideBatchScoring({
        hasSnapshots,
        weekAgeHours,
        weekNumber,
        fallbackMaxAgeHours: FALLBACK_MAX_AGE_HOURS,
        scoringInputsFetchFailed,
        allParticipantsCashOnly,
      });
      if (batchDecision.action === 'skip') {
        // Distinct log + skipped[] shape per reason (the stale skip additionally
        // records week_age_hours) — the DECISION is single-sourced in the module,
        // the PRESENTATION stays here.
        if (batchDecision.reason === BATCH_SKIP_REASON.SCORING_INPUTS_FETCH_FAILED) {
          console.error(
            `SKIP league ${leagueId} week ${weekNumber}: a scoring-input query failed ` +
            `(snapshots: ${JSON.stringify(snapshotErr)}, drafts: ${JSON.stringify(draftsErr)}, ` +
            `trades: ${JSON.stringify(tradesErr)}, mid-week trades: ${JSON.stringify(midWeekTradesErr)}) ` +
            `— refusing to read a failed query as "no rows".`
          );
          skipped.push({
            league_id: leagueId,
            week_number: weekNumber,
            matchups: leagueMatchups.length,
            reason: batchDecision.reason,
          });
        } else if (batchDecision.reason === BATCH_SKIP_REASON.STALE_NO_SNAPSHOTS) {
          console.error(
            `SKIP league ${leagueId} week ${weekNumber}: no week_snapshots and week ` +
            `ended ${weekAgeHours.toFixed(1)}h ago (> ${FALLBACK_MAX_AGE_HOURS}h) — ` +
            `refusing to back-score with current prices.`
          );
          skipped.push({
            league_id: leagueId,
            week_number: weekNumber,
            matchups: leagueMatchups.length,
            week_age_hours: Math.round(weekAgeHours),
            reason: batchDecision.reason,
          });
        } else {
          console.error(
            `SKIP league ${leagueId} week ${weekNumber}: no week_snapshots and ` +
            `week_number > 1 — refusing cumulative-from-entry fallback (it is ` +
            `all-time P/L, not a weekly delta).`
          );
          skipped.push({
            league_id: leagueId,
            week_number: weekNumber,
            matchups: leagueMatchups.length,
            reason: batchDecision.reason,
          });
        }
        continue; // no matchup write, so nothing for the standings
      }
      // -------------------------------------------------------------------------

      // Get all symbols (from snapshots or drafts/trades)
      const symbols = new Set<string>(snapshotSymbols);
      if (snapshotSymbols.size === 0) {
        for (const d of drafts || []) {
          // A SKIP row is a forfeited pick, not a ticker to quote.
          if (d.symbol && d.symbol.toUpperCase() !== SKIP_SYMBOL) symbols.add(d.symbol.toUpperCase());
        }
        for (const t of trades || []) {
          if (t.symbol) symbols.add(t.symbol.toUpperCase());
        }
      }

      // Fetch current prices
      let prices = new Map<string, number>();
      // These prices feed ONLY the fallback scorer, so they are read only when a manager here
      // reaches it (week 1, no snapshot, and `regular` only: Guard 3c). Every other league is scored
      // from stored prices and waits for no supplier: one that hangs costs 10 s a league, and a run
      // of many leagues was stopped by the platform before its ending status (2026-12-30).
      const needsLatestPrice = [...userIds].some((userId) =>
        decideUserScorerUnderSchedule({
          hasSnapshot: (userSnapshots.get(userId)?.length ?? 0) > 0,
          hasWeekEndPrices: userWeekEndPricesComplete(userSnapshots.get(userId) || []),
          weekNumber,
          ledger: ledgerStates.get(userId),
        }, scheduleInForce) === 'fallback'
      );
      const priceReadTooLate = needsLatestPrice && Date.now() - now.getTime() >= LATEST_PRICE_READ_BY_MS;
      if (priceReadTooLate) {
        console.error(`League ${leagueId} week ${weekNumber}: no latest price asked for, the run is past ${LATEST_PRICE_READ_BY_MS / 1000}s; left for the next run`);
      }
      if (ALPACA_KEY && ALPACA_SECRET && symbols.size > 0 && needsLatestPrice && !priceReadTooLate) {
        // A trade or sane midpoint from this week onward, else step 5: the most
        // recent real close from this week's sessions (never one from before it).
        // All in ../_shared/week-price.ts scoringPriceRequest (pure, tested).
        const priced = await fetchWeekPrices(scoringPriceRequest(symbols, weekStart, new Date()), ALPACA_KEY, ALPACA_SECRET);
        prices = priced.prices;
        console.log(`League ${leagueId} week ${weekNumber} current prices: ${describeWeekPrices(priced)}`);
      }

      // ---- GUARD 3a: per-user gate — the residual of the cumulative-vs-delta bug
      // The batch guards above key off hasSnapshots, which is true if ANYONE in
      // this league-week has a snapshot. But the scorer is chosen per-user here, so
      // in a PARTIALLY-snapshotted week>1 (some users snapshotted, one not — e.g.
      // Alpaca returned no price for that user's only symbol) a snapshot-less user
      // would still reach the cumulative-from-entry fallback (all-time P/L, not a
      // weekly delta). decideUserScorer marks such a user 'unscoreable'; the matchup
      // loop below refuses any matchup they're in rather than fabricating a score.
      // A snapshotted-but-unclosed user (S7) is the other unscoreable kind,
      // 'close_incomplete' — see ./scoring-eligibility.ts.
      // unscoreableUsers maps userId -> WHY (the specific MatchupRefusalReason),
      // not just THAT, so decideMatchupScoring and the skipped[] payload can tell
      // "never snapshotted" apart from "close never completed".
      const userScores = new Map<string, UserScore>();
      const unscoreableUsers = new Map<string, MatchupRefusalReason>();
      // Users refused by Guard 3c (a fallback the schedule forbids, or a schedule that
      // could not be read), so their matchup's skipped[] entry can say which schedule
      // refused it: the reason code stays UNSCOREABLE_PARTICIPANT_NO_SNAPSHOT.
      const scheduleRefusedUsers = new Set<string>();
      // Fallback managers refused for an unpriced holding -> the stocks, for skipped[].
      const unpricedByUser = new Map<string, string[]>();
      for (const userId of userIds) {
        const snapshots = userSnapshots.get(userId) || [];
        const midWeekTrades = userMidWeekTrades.get(userId) || [];

        const ledger = ledgerStates.get(userId);
        // PER-STOCK START GATE (./start-coverage.ts): a manager WITH rows is scored only when
        // every stock they held at the week's open has a starting-price row. Off `regular` a
        // stock still waiting for its first trade has no row yet while the manager's other
        // stocks do; scoring those rows would score part of the portfolio as the whole.
        // Refused per participant and recoverable (the heal writes the row, the close follows,
        // the next run scores). Snapshot-less managers go on to the existing paths unchanged.
        if (snapshots.length > 0) {
          const start = startCoverage(userId, drafts || [], trades || [], weekStart, snapshots);
          if (startGateRefuses(true, start)) {
            unscoreableUsers.set(userId, MATCHUP_REFUSAL_REASON.UNSCOREABLE_PARTICIPANT_NO_START_PRICE);
            console.error(
              `UNSCOREABLE (start incomplete) user ${userId} in league ${leagueId} week ${weekNumber}: ` +
              ('unknown' in start
                ? `holdings at the open cannot be worked out (${start.unknown})`
                : `no starting price for [${start.missingSymbols.join(', ')}] held at the open`) +
              ` — refusing to score part of the portfolio. Matchup left pending; a week-start run writes the missing row.`
            );
            continue;
          }
        }
        // THIS USER's OWN rows, all priced — not "some row in the batch has a
        // price". See userWeekEndPricesComplete's doc: a batch-level flag here
        // let a genuine partial write from snapshot-week-end's non-atomic
        // per-row update loop silently drop one user's unpriced position
        // instead of refusing it (found in review of this very fix).
        const hasWeekEndPrices = userWeekEndPricesComplete(snapshots);
        // Guard 3c: under any schedule but `regular` the 'fallback' kind (a latest
        // price) is never returned; such a user is 'unscoreable' and refused below.
        const scorerKind = decideUserScorerUnderSchedule({
          hasSnapshot: snapshots.length > 0,
          hasWeekEndPrices,
          weekNumber,
          ledger,
        }, scheduleInForce);

        if (scorerKind === 'full') {
          // Use new scoring system with week_start_price, week_end_price, and mid-week trades
          const score = calculateUserScore(userId, snapshots, midWeekTrades);
          userScores.set(userId, score);
          console.log(`User ${userId}: Dollar gain: $${score.dollarGain.toFixed(2)}, Percent: ${score.percentGain.toFixed(2)}%`);
        } else if (scorerKind === 'close_incomplete') {
          // This user has a week_snapshots row, but at least one of THEIR OWN
          // rows has no week_end_price yet. week_end has already passed (the
          // top-level query), so this only ever means snapshot-week-end hasn't
          // finished closing this user's rows — never score from live prices
          // (S7), and never assume another user's closed row means THIS user
          // is closed too. Refuse; enforced at the matchup level below. The
          // heal crons (22:00Z Friday, Saturday) re-run this once this user's
          // own close actually finishes.
          unscoreableUsers.set(userId, MATCHUP_REFUSAL_REASON.UNSCOREABLE_PARTICIPANT_NO_CLOSE_PRICE);
          console.error(
            `UNSCOREABLE (close incomplete) user ${userId} in league ${leagueId} week ${weekNumber}: ` +
            `has a week_snapshot but no week_end_price — snapshot-week-end has not finished closing ` +
            `this week. Refusing to score from live prices. Matchup will be left pending for the heal crons.`
          );
        } else if (scorerKind === 'cash_only') {
          // No snapshot, and the ledger proves nothing was held at week_start OR at
          // week_end — so no snapshot row was ever expected, and every in-week lot
          // is a closed round trip priced from trades alone. Not a fallback: no
          // current prices, no cumulative-from-entry.
          const score = scoreCashOnlyUser(userId, midWeekTrades, ledger!.hasLedgerHistory);
          userScores.set(userId, score);
          console.log(
            `User ${userId}: scored as ALL-CASH (ledger flat at week_start and week_end, ` +
            `no week_snapshot expected). Dollar gain: $${score.dollarGain.toFixed(2)}, ` +
            `Percent: ${score.percentGain.toFixed(2)}%, hasPositions: ${score.hasPositions}`
          );
        } else if (scorerKind === 'unscoreable') {
          // Snapshot-less user AFTER week 1, or at any week off `regular` (Guard 3c):
          // refuse rather than write a fabricated score. Recorded here, enforced at
          // the matchup level below.
          unscoreableUsers.set(userId, MATCHUP_REFUSAL_REASON.UNSCOREABLE_PARTICIPANT_NO_SNAPSHOT);
          if (fallbackRefusedBySchedule({
            hasSnapshot: snapshots.length > 0, hasWeekEndPrices, weekNumber, ledger,
          }, scheduleInForce)) {
            scheduleRefusedUsers.add(userId);
            if (scheduleInForce === null) fallbacksRefusedScheduleUnread++;
          }
          console.error(
            `UNSCOREABLE user ${userId} in league ${leagueId} week ${weekNumber}: ` +
            `no week_snapshot, ledger shows holdings at week_start or week_end, and ` +
            (weekNumber > 1
              ? `week_number > 1 — refusing cumulative-from-entry ` +
                `fallback (all-time P/L, not a weekly delta).`
              : `the schedule in force is ${JSON.stringify(scheduleInForce)}, not 'regular' — ` +
                `refusing the latest-price fallback (a week is never scored with a missing edge).`) +
            ` Matchup will be left pending.`
          );
        } else {
          // scorerKind === 'fallback' — week 1 only, and `regular` only (Guard 3c):
          // draft entry ~= week-1 start price, so cumulative-from-entry is an
          // acceptable proxy.
          const portfolio = calculatePortfolio(userId, drafts || [], trades || [], prices);
          // Every stock held must have a price; one without is refused, never scored at cost.
          if (portfolio.unpriced.length > 0) {
            unscoreableUsers.set(userId, MATCHUP_REFUSAL_REASON.UNSCOREABLE_PARTICIPANT_NO_CURRENT_PRICE);
            unpricedByUser.set(userId, portfolio.unpriced);
            console.error(
              `UNSCOREABLE (no price) user ${userId} in league ${leagueId} week ${weekNumber}: ` +
              `no week_snapshot, and no latest price for [${portfolio.unpriced.join(', ')}] — refusing to ` +
              `score an unpriced holding at its cost. Matchup left pending; the next run with prices scores it.`
            );
            continue;
          }
          userScores.set(userId, {
            dollarGain: portfolio.gain,
            percentGain: portfolio.totalCost > 0 ? (portfolio.gain / portfolio.totalCost) * 100 : 0,
            hasPositions: portfolio.holdings.length > 0
          });
        }
      }
      // -------------------------------------------------------------------------

      // Process each matchup
      for (const matchup of leagueMatchups) {
        // ---- GUARD 3b: matchup-level semantics for the per-user gate above -------
        // If EITHER participant is unscoreable (every MATCHUP_REFUSAL_REASON), refuse
        // the whole matchup: leave team1_gain NULL so it stays visible as pending
        // work and becomes scoreable once that reason has healed. The re-run
        // is idempotent — the top-level `.is('team1_gain', null)` re-selects only
        // still-NULL matchups; already-scored ones drop out, so no double count.
        // A one-sided/fabricated result written here would never be looked at
        // again, and the standings follow the results. Bye weeks have team2_user_id NULL, so only team1 gates.
        // Decision extracted + unit-tested in ./scoring-eligibility.ts (this is the
        // composition point pinned by the partially-snapshotted-week regression).
        const matchupDecision = decideMatchupScoring(
          matchup.team1_user_id,
          matchup.team2_user_id,
          unscoreableUsers,
        );
        if (matchupDecision.action === 'refuse') {
          console.error(
            `SKIP matchup ${matchup.id} (league ${leagueId} week ${matchup.week_number}): ` +
            `${matchupDecision.reason} — leaving team1_gain NULL (pending). The UNSCOREABLE ` +
            `line above for the participant says why and what heals it.`
          );
          // Guard 3c's refusal says which schedule refused it, so the body tells it apart
          // from a genuine missing snapshot: `schedule` when the schedule was read (not
          // `regular`), `schedule_read: 'failed'` when it could not be read.
          const byScheduleGuard = matchupDecision.reason === MATCHUP_REFUSAL_REASON.UNSCOREABLE_PARTICIPANT_NO_SNAPSHOT &&
            (scheduleRefusedUsers.has(matchup.team1_user_id as string) ||
              (matchup.team2_user_id != null && scheduleRefusedUsers.has(matchup.team2_user_id as string)));
          const unpricedSymbols = [...new Set([matchup.team1_user_id, matchup.team2_user_id]
            .flatMap((id) => unpricedByUser.get(id as string) ?? []))].sort();
          skipped.push({
            league_id: leagueId,
            week_number: matchup.week_number,
            matchup_id: matchup.id,
            reason: matchupDecision.reason,
            ...(unpricedSymbols.length > 0 ? { unpriced_symbols: unpricedSymbols } : {}),
            ...(byScheduleGuard ? (scheduleInForce === null ? { schedule_read: 'failed' } : { schedule: scheduleInForce }) : {}),
          });
          continue; // no matchup write, so nothing for the standings
        }
        // -------------------------------------------------------------------------

        // Check for bye week (team2_user_id is null) - only in regular season
        const isByeWeek = !matchup.team2_user_id && !matchup.is_playoff;
        const isPlayoff = matchup.is_playoff === true;

        const team1Score = userScores.get(matchup.team1_user_id) ?? { dollarGain: 0, percentGain: 0, hasPositions: false };
        // In cents, as compared and as numeric(12,2) stores it (./playoff-progression.ts roundToCents).
        const team1Gain = roundToCents(team1Score.dollarGain);

        // On a bye there is no opponent, so team2 keeps the zero default and
        // team2Gain stays 0 — identical to the previous `let` initialisation.
        const team2Score: UserScore = isByeWeek
          ? { dollarGain: 0, percentGain: 0, hasPositions: false }
          : (userScores.get(matchup.team2_user_id) ?? { dollarGain: 0, percentGain: 0, hasPositions: false });
        const team2Gain = isByeWeek ? 0 : roundToCents(team2Score.dollarGain);

        // Winner determination is decided in ./playoff-progression.ts — pure and
        // unit-tested. Both former defects are fixed there: a both-empty PLAYOFF
        // matchup now resolves by seed (so the finals placeholder gets filled),
        // and the advancing seed is derived from the actual winner.
        // See playoff-progression.test.ts.
        // Casts, not conversions — erased at runtime, so behaviour is unaffected.
        // grouping.ts's MatchupRow types every column it does not itself read as
        // `unknown` (an index signature), so these fields arrive untyped. The old
        // inline code hid that by assigning them into pre-declared `let`s; the
        // module's typed parameter surfaces it at the boundary instead. Narrowing
        // here is the smallest honest fix — widening MatchupRow would change a
        // tested module's contract for a purely local need.
        const progressionMatchup = {
          team1UserId: matchup.team1_user_id as string,
          team2UserId: matchup.team2_user_id as string | null,
          team1Seed: matchup.team1_seed as number | null,
          team2Seed: matchup.team2_seed as number | null,
          isPlayoff,
          playoffRound: matchup.playoff_round as PlayoffRound | null,
        };
        const outcome = decideMatchupOutcome(progressionMatchup, team1Score, team2Score);
        const { winnerId, isTie, team1Won, team2Won } = outcome;

        // Logging stays here, keyed off outcome.reason, so the operational log
        // surface is byte-identical to the inline version. The module decides;
        // index.ts presents — same split as grouping.ts / scoring-eligibility.ts.
        switch (outcome.reason) {
          case 'bye_no_result':
            console.log(`Processing bye week for user ${matchup.team1_user_id} (no result)`);
            break;
          case 'both_empty_tie':
            console.log(`Both teams have empty portfolios - tie`);
            break;
          case 'both_empty_playoff_seed_tiebreak':
            console.log(
              `Both teams have empty portfolios in a PLAYOFF - seed tiebreaker: ` +
              `seed ${matchup.team1_seed || 999} vs ${matchup.team2_seed || 999}, winner: ${winnerId}`
            );
            break;
          case 'playoff_no_opponent':
            console.log(`Playoff matchup has no opponent (unfilled slot) - ${winnerId} advances`);
            break;
          case 'team1_empty_auto_loss':
            console.log(`Team 1 has empty portfolio - automatic loss`);
            break;
          case 'team2_empty_auto_loss':
            console.log(`Team 2 has empty portfolio - automatic loss`);
            break;
          case 'percent_tiebreak':
            console.log(
              `Dollar tie ($${team1Gain.toFixed(2)}), Team ${team1Won ? 1 : 2} wins on percent ` +
              `(${(team1Won ? team1Score : team2Score).percentGain.toFixed(2)}% vs ` +
              `${(team1Won ? team2Score : team1Score).percentGain.toFixed(2)}%)`
            );
            break;
          case 'playoff_seed_tiebreak':
            console.log(
              `Playoff double-tie, seed tiebreaker: seed ${matchup.team1_seed || 999} vs ` +
              `${matchup.team2_seed || 999}, winner: ${winnerId}`
            );
            break;
          case 'regular_season_true_tie':
            console.log(
              `True tie - both dollar ($${team1Gain.toFixed(2)}) and percent ` +
              `(${team1Score.percentGain.toFixed(2)}%) are equal`
            );
            break;
          // 'dollar_gain' logged nothing before; it still logs nothing.
        }
        // Why it came out this way, and each side's percent (./outcome-record.ts):
        // stored in the SAME update as the winner, so the two are written
        // together or not at all (docs/plans/2026-11-19-matchup-outcome-reason.md).
        // A seed reason is stored only when both seeds were present and differed;
        // who advances is unchanged.
        const record = recordOutcome(progressionMatchup, outcome, team1Score, isByeWeek ? null : team2Score);
        if (record.outcome_reason !== outcome.reason) {
          console.error(
            `Matchup ${matchup.id}: ${outcome.reason} decided on seeds ${matchup.team1_seed} vs ` +
            `${matchup.team2_seed} (missing or equal); stored as ${record.outcome_reason}`
          );
        }
        // Update matchup with results
        const { error: updateErr } = await supabase
          .from('matchups')
          .update({
            team1_gain: team1Gain,
            team2_gain: isByeWeek ? null : team2Gain, // null for bye weeks
            winner_user_id: winnerId,
            is_tie: isTie,
            ...record,
          })
          .eq('id', matchup.id);

        if (updateErr) {
          // Still pending, so the next run scores it: work that was due and was not done.
          console.error(`Failed to update matchup ${matchup.id}:`, updateErr);
          skipped.push({
            league_id: leagueId, week_number: weekNumber, matchup_id: matchup.id,
            reason: `matchup_result_write_failed: ${updateErr.message ?? JSON.stringify(updateErr)}`,
          });
          resultsUnsaved++;
          continue;
        }

        // For playoff matchups, advance winner to next round.
        // willAdvanceWinner is `isPlayoff && !!winnerId` — the same gate as before,
        // and the one DEFECT 1 trips when a playoff matchup ends both-empty.
        if (willAdvanceWinner(progressionMatchup, outcome)) {
          // deno-lint-ignore no-explicit-any
          const pm = matchup as any; // batch rows are untyped supabase rows
          const playoffTeams = pm.leagues?.playoff_teams;
          const advanced = isValidPlayoffTeams(playoffTeams)
            ? await advancePlayoffWinner(supabase, leagueId, {
                roundNumber: pm.playoff_round_number,
                position: pm.bracket_position,
                team1UserId: pm.team1_user_id,
                team2UserId: pm.team2_user_id,
                team1Seed: pm.team1_seed,
                team2Seed: pm.team2_seed,
              }, winnerId!, playoffShape(playoffTeams).weeks)
            : { ok: false as const, reason: `invalid_playoff_teams: ${String(playoffTeams)}` };
          if (!advanced.ok) {
            // The game IS scored; only the advance failed. Reported now and
            // retried by healMissedAdvances on the next run.
            console.error(`Playoff advance failed for matchup ${matchup.id}: ${advanced.reason}`);
            skipped.push({ league_id: leagueId, week_number: weekNumber, matchup_id: matchup.id, reason: advanced.reason });
            transitionsRefused++; // a season step, not a matchup the guards refused
          }
        }

        processedCount++;
        results.push({
          matchupId: matchup.id,
          week: matchup.week_number,
          team1: matchup.team1_user_id,
          team2: matchup.team2_user_id,
          team1Gain,
          team2Gain: isByeWeek ? null : team2Gain,
          winner: winnerId,
          isByeWeek,
          isPlayoff,
          playoffRound: matchup.playoff_round,
        });
      }

      // The standings, from the games now scored (./standings-sync.ts), before the
      // advance below can seed the playoffs or finish the season from them. A
      // failure is reported here and repaired by healStandings on the next run.
      // A completed season keeps its table: no heal, and no step reads it again.
      // deno-lint-ignore no-explicit-any
      const batchLeague = (leagueMatchups[0] as any)?.leagues; // batch rows are untyped supabase rows
      if (batchLeague?.season_status !== 'completed') {
        const synced = await syncLeagueStandings(supabase, leagueId);
        standings.set(leagueId, synced);
        if (!synced.ok) {
          console.error(`Standings behind for league ${leagueId} after week ${weekNumber}: ${synced.reason}`);
          skipped.push({ league_id: leagueId, week_number: weekNumber, reason: synced.reason });
          standingsBehind++;
        }
      }

      // Check if all matchups for this batch's week are done, and advance if so.
      // One batch == one (league, week), so this runs at most once per week —
      // the same cardinality as the previous per-league loop over unique weeks.
      // Multi-week catch-up still works because batches are sorted week-ascending
      // and current_week is re-read from the DB here on every batch.
      const numWeeks = batchLeague?.num_weeks || 0;
      const playoffTeams: number | null = batchLeague?.playoff_teams ?? null;

      // Advance / transition / complete (week-advance.ts). Every read and write
      // there checks its { error } (CLAUDE.md "Success signals" #5) and "scored"
      // is both halves. A refusal writes nothing and is reported like a refused
      // season transition (skipped[] + transitionsRefused), so the run is never a
      // clean success; healMissedWeekAdvances and the other heals retry it.
      const advanceRefusals = await advanceAfterBatch(supabase, {
        leagueId,
        weekNumber,
        numWeeks,
        playoffTeams,
        batch: leagueMatchups,
        winnerOf: (id) => results.find(r => r.matchupId === id)?.winner,
        playoffWeeksFor: (p) => (isValidPlayoffTeams(p) ? playoffShape(p).weeks : null),
        standingsProblem: standings.problem(leagueId),
      }, { transitionAfterRegularSeason, completeLeagueSeason });
      for (const r of advanceRefusals) {
        skipped.push(r);
        transitionsRefused++;
      }

    }

    console.log(`Processed ${processedCount} matchups`);

    // The waiver order's weekly reset (waiver-reset.ts), AFTER every scoring and
    // standings write above, so the order is the reverse of the standings this run
    // produced. A failure turns the run 'failed' (with the scored count kept in the
    // message) and the next run retries it.
    const waiver = waiverResetNote(await resetDueWaiverOrders(supabase));
    // The schedule is unreadable when the calendar read failed OR the read named no schedule in force
    // (scheduleInForce null either way). Every path below fails the run, answers 503 and carries
    // schedule_read: 'failed' then, whether or not a snapshot-less manager was refused (review of #762).
    const scheduleReadFailed = scheduleInForce === null;
    const scheduleNote = scheduleReadSuffix(fallbacksRefusedScheduleUnread, tradingCalendar.error != null) +
      scheduleMissingSuffix(scheduleReadFailed, tradingCalendar.error != null, fallbacksRefusedScheduleUnread);
    const scheduleBody = scheduleReadFailed
      ? { schedule_read: 'failed', fallback_refused_schedule_unread: fallbacksRefusedScheduleUnread }
      : {};
    // What every exit below says it did. work is the matchups scored, the season steps finished by the heals
    // above and the waiver orders reset: each can be the one thing an earlier run of the day failed to do.
    const refused = skipped.length - transitionsRefused - weeksNotClosed - weeksCloseUnknown - standingsBehind - resultsUnsaved;
    const said = `${scoredMessage(processedCount, refused, transitionsRefused, weeksNotClosed, weeksCloseUnknown, tradingCalendar.error != null, stepsHealed)}${unsavedSuffix(resultsUnsaved)}${standingsSuffix(standingsBehind)}${scheduleNote}${waiver.note}`;
    const work = processedCount + stepsHealed + waiver.reset;
    if (waiver.failed) {
      console.error(`process-week-results${waiver.note}`);
      return {
        outcome: {
          status: 'failed', attempt: 1,
          message: said,
          work,
        },
        response: json({
          message: 'Processing complete',
          processed: processedCount,
          results,
          skipped,
          skipped_count: skipped.length,
          waiver_reset: 'failed',
          ...(tradingCalendar.error ? { trading_calendar: 'failed' } : {}),
          ...scheduleBody,
        }, scheduleReadFailed ? 503 : 200),
      };
    }

    // Snapshot-less managers refused because the schedule could not be read (Guard 3c).
    // That refusal is a failed READ, not the rule working, so the run must not look
    // like a normal week with refusals (CLAUDE.md "Success signals" #4, #6): it ends
    // 'failed', answers 503, and its message names the schedule read. Nothing else in
    // the run changes: every other matchup was scored or refused exactly as without
    // this check. The next run with a working read scores the refused matchups.
    if (fallbacksRefusedScheduleUnread > 0) {
      console.error(`process-week-results${scheduleNote}`);
      return {
        outcome: {
          status: 'failed', attempt: 1,
          message: said,
          work,
        },
        response: json({
          message: 'Processing complete',
          processed: processedCount,
          results,
          skipped,
          skipped_count: skipped.length,
          ...(tradingCalendar.error ? { trading_calendar: 'failed' } : {}),
          ...scheduleBody,
        }, 503),
      };
    }

    // A trading calendar that could not be read, or a week whose close could not be read
    // (left pending), is not "nothing due": the run is 'failed' (the scored count kept in
    // the message) and the next firing retries. Even when every pending week was scored
    // because it was certainly over, a failed calendar read still fails the run, so the
    // calendar problem is visible rather than hidden behind a clean success (review of #681).
    // A failed calendar read is also a failed SCHEDULE read (the schedule in force comes from the same
    // rpc), so it answers 503 even when no snapshot-less manager was refused (Copilot, #762).
    if (weeksCloseUnknown > 0 || scheduleReadFailed) {
      return {
        outcome: {
          status: 'failed', attempt: 1,
          message: said,
          work,
        },
        response: json({
          message: 'Processing complete',
          processed: processedCount,
          results,
          skipped,
          skipped_count: skipped.length,
          ...(tradingCalendar.error ? { trading_calendar: 'failed' } : {}),
          ...scheduleBody,
        }, scheduleReadFailed ? 503 : 200),
      };
    }

    // Terminal status. Always with a summary — never NULL — so the message
    // column is never a scored-vs-nothing-to-do discriminator.
    // Anything refused in a CLOSED week, a result or standings that could not be saved, or a season step that was due and refused, makes the run 'failed',
    // even when others were scored (simulator rule J2; CLAUDE.md "Success signals" #4): it is work that was
    // due and was not done, and an alert reads the status, not the message. 'failed' is always written, so
    // a refusal is never hidden behind an earlier success of the same day, and a later run that scores the
    // rest writes 'success' over it.
    // Waiting is not refusing: a week that has not closed is not counted. The other wait the rules name, a
    // stock still inside its week-start price deadline (the first session's open plus 10 minutes), is always
    // over once the week has closed, so no refusal here can be one.
    // The HTTP answer stays 200: the run itself worked and nothing retries on its code.
    return {
      outcome: {
        status: refused + transitionsRefused + standingsBehind + resultsUnsaved > 0 ? 'failed' : 'success', attempt: 1,
        message: said,
        work,
      },
      response: json({
        message: 'Processing complete',
        processed: processedCount,
        results,
        skipped,
        skipped_count: skipped.length,
      }),
    };

    },
  });
});

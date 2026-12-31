import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'jsr:@supabase/supabase-js@2';
import {
  classifyCloseCoverage, buildCloseWork, planCloseWindow, weekEndPriceRequest, WEEK_END_MAX_ATTEMPTS, type Holding,
} from './close.ts';
import { retryAttemptFrom } from '../_shared/retry-attempt.ts';
import { checkSnapshotReads, matchupParticipants, snapshotHoldings } from '../_shared/snapshot-holdings.ts';
import { fetchTradingCalendar } from '../_shared/trading-calendar.ts';
import { countNotDue, newWeekRunTally, weekRunSummary } from '../_shared/week-run-summary.ts';
import { describeWeekPrices, fetchWeekPrices } from '../_shared/week-price.ts';
import {
  describeEdgeBudget, describeWeekEdgePrices, edgeBudgetNote, edgeDistrustNote, edgeRunClock, edgeRunMayStartLeague,
  fetchWeekEdgePrices, firingRotation, newEdgeReadBudget, usesDailyBar, weekEndEdgeRequest, type EdgeReadCache,
} from '../_shared/week-edge-price.ts';
import { IN_SEASON_STATUSES, SNAPSHOT_DRAFT_STATUS, isInSeasonLeague } from '../_shared/snapshot-league-scope.ts';
import {
  instantAtOrBefore, instantBefore, instantMs, isScoredWeek, selectTargetWeeks, storedWindowStale, type WeekMatchupRow,
} from '../_shared/week-select.ts';
import { writeJobStatus, type JobStatusRwClient } from '../_shared/job-status-io.ts';
import { runJob, type JobOutcome, type JobRun } from '../_shared/run-job.ts';
import { weekEndBaselineGate } from '../_shared/baseline.ts';

/**
 * Snapshot Week End Prices
 *
 * Runs on a fixed cron (Friday 21:05Z) to capture each league's week-end
 * close, but — same as snapshot-week-start — the cron schedule no longer
 * decides which prices get used or which trades count. ./close.ts's
 * planCloseWindow (built on the single-cut fix, ../_shared/week-window.ts,
 * docs/audits/2026-09-30-week-window-audit.md) computes each league-week's
 * REAL close instant from market_calendar and checks whether `now` has
 * reached it yet ('not_due' if not — this REPLACES having no due check at
 * all, which meant a week could in principle be closed before its real
 * window ended; see planCloseWindow's doc). Rewriting
 * matchups.week_start/week_end is snapshot-week-start's job, done before the
 * week's first snapshot. The one exception (review of #681): a league-week with
 * NO snapshot row whose stored window is not the cut. No week-start run got past
 * the open, or the cut moved after an all-cash week was rewritten, and nothing has
 * been written against the stored window, so this function rewrites it to the cut
 * by the same rule before closing (S12 below).
 *
 * For each active matchup league:
 * 1. Compute this week's real cut; skip leagues not yet due, retry leagues
 *    the calendar can't answer for yet.
 * 2. Find existing week snapshots (from Monday)
 * 3. Fetch current prices for all symbols, for the cut's own close session
 *    date — not "today" (a delayed retry used to re-price at whatever day it
 *    happened to run, not the week's real close day).
 * 4. Update snapshots with week_end_price
 * 5. Create new snapshots for stocks bought mid-week (only week_end_price),
 *    with drafts/trades bounded to this week's real [open, close] — not "all
 *    trades as of whenever this run happens" (S1/S7 in the audit).
 *
 * Includes retry logic: up to 3 retries with 5-minute intervals
 */

function env(k: string) { return Deno.env.get(k) ?? ''; }

const MAX_RETRIES = WEEK_END_MAX_ATTEMPTS;

const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), {
    status: s,
    headers: { 'Content-Type': 'application/json' }
  });

// Constant-time string comparison. Avoids the early-exit timing leak of ===/!==.
// Equal-length check first, then a full XOR-accumulate over every byte.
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

// Generic 401. No detail about why (missing vs wrong vs malformed) to avoid leakage.
const unauthorized = () => json({ error: 'Unauthorized' }, 401);

// Validate the incoming apikey header against SB_SECRET_KEY_CRON.
// Fails closed: if the expected key is unset/empty, ALL requests are rejected.
// This is the only guard once verify_jwt = false exposes the function publicly.
function isAuthorized(req: Request): boolean {
  const expectedKey = Deno.env.get('SB_SECRET_KEY_CRON');
  if (!expectedKey || expectedKey.length === 0) {
    console.error('SB_SECRET_KEY_CRON not configured — rejecting all requests');
    return false;
  }
  const providedKey = req.headers.get('apikey') ?? '';
  return constantTimeEqual(providedKey, expectedKey);
}

// The calendar (every trading day, its regular session and its trading window
// under the schedule in force) and coverage are read ONCE per invocation through
// ../_shared/trading-calendar.ts (fetchTradingCalendar): one statement over
// public.trading_calendar_windows(), so the week's cut follows the same window
// the trade gate reads (trading-hours switch, pull request 3).

// Schedule a retry via the database function
// Returns true only if the retry was actually scheduled.
//
// The try/catch below is NOT what makes a failure here visible — supabase-js
// resolves `.rpc()` to { data, error } and does NOT throw on a Postgres error, so
// the catch only ever sees transport failures. This function previously discarded
// the result entirely and then logged "Scheduled retry N for X" unconditionally.
// For the whole life of the schedule_snapshot_retry timestamptz bug that log line
// asserted success on every single call while nothing was ever scheduled — a
// fabricated positive, which is worse than silence. Check `error` explicitly.
async function scheduleRetry(supabase: any, jobName: string, attemptNumber: number): Promise<boolean> {
  try {
    const { error } = await supabase.rpc('schedule_snapshot_retry', {
      p_job_name: jobName,
      p_attempt: attemptNumber
    });
    if (error) {
      console.error(
        `FAILED to schedule retry ${attemptNumber} for ${jobName} — this run will NOT be re-attempted:`,
        error.message ?? error
      );
      return false;
    }
    console.log(`Scheduled retry ${attemptNumber} for ${jobName}`);
    return true;
  } catch (e) {
    console.error(`FAILED to schedule retry ${attemptNumber} for ${jobName} (transport):`, e);
    return false;
  }
}

// fetchClosePrices was REPLACED by ../_shared/week-price.ts (2026-11-17). Its
// quote fallback took `quote.ap || quote.bp` (the ASK first) as the week's close
// for any symbol with no IEX bar. The shared rule is bar close, else a trade
// inside the close session, else a sane two-sided midpoint, else no price (the
// league aborts and the retry / Monday-Tuesday heal prices it from the bar).

// sessionOpenMs moved to ./close.ts with weekEndPriceRequest (both tested there).

// Holdings come from ../_shared/snapshot-holdings.ts (shared with
// snapshot-week-start). The local copy this replaced coerced the SKIP sentinel's
// quantity 0 to a 1-share 'SKIP' holding (`quantity || 1`), which no close price
// could satisfy, so it aborted the whole league's week-end write on every retry.
// midWeekEntryPrice moved to ./close.ts so it is covered by the hermetic
// tests in close.test.ts. Keeping a second copy here would let the tested
// and untested implementations drift.

/**
 * A league's trade ledger grows across the whole season, so one read would hit
 * PostgREST's 1000-row default. The exact-count guard would then refuse every run,
 * permanently. Pages by primary key until every counted row is read.
 */
const TRADE_PAGE_ROWS = 1000;
/**
 * A league's trades up to a window cut. The cut is applied SERVER-side, so trades
 * created after it are never in the set. Paging is keyset on id, not offset, so an
 * insert cannot shift a page and duplicate or skip a row. Each page is its own
 * statement, so the set is not one transaction. Two checks fail the read instead of
 * trusting it: the loop runs to an EMPTY page (no tail is dropped), and the rows read
 * must equal the first page's exact count (a set that grew or shrank mid-read is
 * refused and retried, never silently partial).
 */
async function readAllTrades(
  supabase: any,
  leagueId: string,
  cols: string,
  cutIso: string,
  inclusive: boolean,
): Promise<{ data: any[] | null; error: unknown; count: number | null }> {
  const rows: any[] = [];
  let total: number | null = null;
  let lastId: string | null = null;
  for (;;) {
    // The exact count is only needed on the first page (the expected total).
    const countOpt: any = lastId === null ? { count: 'exact' } : {};
    let q: any = supabase
      .from('trades')
      .select(`${cols}, id`, countOpt)
      .eq('league_id', leagueId);
    q = inclusive ? q.lte('created_at', cutIso) : q.lt('created_at', cutIso);
    if (lastId !== null) q = q.gt('id', lastId);
    const { data, error, count } = await q.order('id').limit(TRADE_PAGE_ROWS);
    if (error) return { data: null, error, count: total };
    if (lastId === null) total = count ?? null;
    const page = data ?? [];
    rows.push(...page);
    if (page.length === 0) break;
    lastId = String(page[page.length - 1].id);
  }
  if (total != null && rows.length !== total) {
    return { data: null, error: new Error(`trade set changed during read: ${rows.length} read, ${total} counted`), count: total };
  }
  return { data: rows, error: null, count: total };
}

/**
 * S2: one league's matchups, ALL weeks. Read per league, never one .in() across
 * leagues, because PostgREST caps a read at max-rows and a truncated read would
 * silently drop weeks from selection. The exact count below refuses any truncation.
 */
const MATCHUP_READ_CAP = 1000;
async function readLeagueMatchupRows(supabase: any, leagueId: string): Promise<WeekMatchupRow[]> {
  const { data, error, count } = await supabase
    .from('matchups')
    .select('league_id, week_number, team1_user_id, team1_gain, week_start, week_end, created_at', { count: 'exact' })
    .eq('league_id', leagueId);
  if (error) throw new Error(`Failed to read matchups for league ${leagueId}: ${error.message ?? error}`);
  const rows = (data ?? []) as WeekMatchupRow[];
  // S2: a league's matchup rows are bounded far below PostgREST's 1000-row default.
  // Reaching it means the design assumption broke, so refuse rather than read a
  // partial set. The exact-count comparison below also refuses any truncation.
  if (typeof count === 'number' && count >= MATCHUP_READ_CAP) {
    throw new Error(`league ${leagueId}: ${count} matchups rows is at the 1000-row read budget; paginate before reading`);
  }
  if (typeof count === 'number' && rows.length < count) {
    throw new Error(`league ${leagueId}: matchups read truncated (${rows.length} of ${count} rows); refusing a partial week selection`);
  }
  return rows;
}

Deno.serve(async (req) => {
  // SECURITY: apikey validation must be the first thing we do — before reading
  // the body, before any DB connection, before any business logic. With
  // verify_jwt = false this function is publicly invocable, so this check is
  // the only authentication guard.
  if (!isAuthorized(req)) {
    return unauthorized();
  }
  // The run's start, for its time budget off `regular` (../_shared/week-edge-price.ts EDGE_RUN_START_BY_MS).
  const runStartedMs = edgeRunClock.now();

  const JOB_NAME = 'snapshot-week-end';
  console.log('Snapshotting week end prices...');

  const SUPABASE_URL = env('SUPABASE_URL');
  const SECRET_KEY = env('SB_SECRET_KEY_INTERNAL');
  const ALPACA_KEY = env('ALPACA_API_KEY');
  const ALPACA_SECRET = env('ALPACA_API_SECRET');

  if (!SUPABASE_URL || !SECRET_KEY) {
    return json({ error: 'Missing Supabase configuration' }, 500);
  }

  const supabase = createClient(SUPABASE_URL, SECRET_KEY);

  // Get retry attempt from header (set by retry mechanism)
  const retryAttempt = retryAttemptFrom(req.headers.get('X-Retry-Attempt'));

  // INVARIANT: every run is bracketed by exactly one 'running' write and exactly
  // one terminal write, and runJob (../_shared/run-job.ts) is the only place either
  // happens. The body cannot return a response without an `outcome`, so a new
  // early return cannot strand today's row at 'running' (CLAUDE.md "Success
  // signals" #6). The retry scheduling that used to sit in the catch block lives in
  // onThrow, unchanged: it still runs BEFORE the status write, because the status
  // depends on whether the retry was actually scheduled.
  //
  // The body keeps its original indentation so the diff stays confined to the
  // exits; only the return statements and the catch block changed.
  return await runJob<Response>({
    attempt: retryAttempt,
    // Cast: structurally checking the full supabase-js client against the writer's
    // narrow slice trips TS2589; job-status-io.test.ts pins the slice. The same-day
    // overwrite rule (_shared/job-status.ts) is applied inside writeJobStatus.
    write: async (status, attempt, message, work) => {
      await writeJobStatus(supabase as unknown as JobStatusRwClient, JOB_NAME, status, attempt, { message, work });
    },
    onThrow: async (e): Promise<JobRun<Response>> => {
      console.error('Unhandled error:', e);
      const errorMessage = String(e);

      // Handle retries
      if (retryAttempt < MAX_RETRIES) {
        console.log(`Attempt ${retryAttempt} failed, scheduling retry ${retryAttempt + 1}`);
        const scheduled = await scheduleRetry(supabase, JOB_NAME, retryAttempt + 1);
        return {
          outcome: { status: scheduled ? 'retrying' : 'failed', attempt: retryAttempt, message: scheduled ? errorMessage : 'retry could not be scheduled' },
          response: json({ error: 'Failed, retry scheduled', attempt: retryAttempt, message: 'internal error; see function logs' }, 500),
        };
      }
      // Max retries reached, mark as failed
      console.error(`Max retries (${MAX_RETRIES}) reached, giving up`);
      return {
        outcome: { status: 'failed', attempt: retryAttempt, message: String(e) },
        response: json({ error: 'Failed after max retries', attempts: retryAttempt, message: 'internal error; see function logs' }, 500),
      };
    },
    body: async (): Promise<JobRun<Response>> => {
    // 0. Read the market calendar ONCE for this whole run — see
    //    snapshot-week-start's identical step for the full rationale.
    const { sessions: marketCalendarSessions, windows: marketCalendarWindows, coverage: marketCalendarCoverage, schedule: scheduleInForce, error: calendarErr } =
      await fetchTradingCalendar(supabase);
    if (calendarErr) {
      console.error('Failed to read the trading calendar:', calendarErr);
      throw new Error(`Failed to read the trading calendar: ${(calendarErr as any).message ?? calendarErr}`);
    }

    // 1. Find all active matchup leagues and their current week
    // Scope: IN-SEASON leagues only (see ../_shared/snapshot-league-scope.ts).
    // A finished league's old week predates calendar coverage and would refuse
    // 'no_coverage' forever — the 2026-10-05 snapshot-week-start failure.
    const { data: leaguesRaw, error: leaguesErr } = await supabase
      .from('leagues')
      .select('id, current_week, num_weeks, season_status, draft_status')
      .eq('league_type', 'matchup')
      .in('season_status', [...IN_SEASON_STATUSES])
      .eq('draft_status', SNAPSHOT_DRAFT_STATUS)
      .not('current_week', 'is', null);

    if (leaguesErr) {
      console.error('Error fetching leagues:', leaguesErr);
      throw new Error(`Failed to fetch leagues: ${leaguesErr.message ?? leaguesErr}`);
    }

    const leagues = (leaguesRaw ?? []).filter((l: any) => isInSeasonLeague(l));

    if (!leagues || leagues.length === 0) {
      console.log('No active matchup leagues found');
      return {
        outcome: { status: 'success', attempt: retryAttempt, work: 0 },
        response: json({ message: 'No active matchup leagues', updates: 0 }),
      };
    }

    console.log(`Found ${leagues.length} active matchup leagues`);

    // Set by any league that could not be fully closed this run (unpriceable
    // symbol, a failed read, or a failed write). Forces terminal status 'retrying' instead of
    // 'success', so a partial run never reports clean — CLAUDE.md silent-failure.
    let anyIncomplete = false;

    let totalUpdates = 0;
    let totalNewSnapshots = 0;
    const results: any[] = [];
    // Week-edge history reads (non-regular schedules only), shared by every league
    // this run: the leagues' edges are the same instants, so a symbol is read once.
    const edgeReads: EdgeReadCache = new Map();
    // ONE clock for every league's edge read in this run: the read horizon (now - 20 min) is part of the
    // cache key, so a per-league new Date() missed the cache for a symbol shared by two leagues and gave
    // it two cutoffs in one run (Copilot, #760).
    const edgeNow = new Date(edgeRunClock.now());
    // The run's edge read budget (../_shared/week-edge-price.ts EDGE_READ_BUDGET). It binds BETWEEN
    // leagues: a league that starts reading finishes, and writes as soon as all its own stocks are
    // priced, so a run cut short by the budget still leaves less for the next firing (whose
    // per-participant gate skips the leagues closed here before any read). It carries the run's
    // time budget too (EDGE_RUN_START_BY_MS / EDGE_RUN_READ_BY_MS), from the handler's entry.
    const edgeBudget = newEdgeReadBudget({ startedMs: runStartedMs });

    // S8: target weeks come from each league's matchups and their CLOSE windows,
    // NOT from leagues.current_week. Read PER LEAGUE (S2, see readLeagueMatchupRows).
    const planNow = new Date();
    // What this firing found, for its status message: "not yet due" (from the cut
    // alone) is a different answer from "already complete" (the per-participant gate).
    const tally = newWeekRunTally();
    const targets: Array<{ leagueId: string; week: number }> = [];
    for (const league of leagues) {
      let rows: WeekMatchupRow[];
      try {
        rows = await readLeagueMatchupRows(supabase, league.id);
      } catch (e) {
        // One league's failed or truncated read must not abort every other league.
        console.error(`ABORT league ${league.id}: ${String(e)} — will retry`);
        anyIncomplete = true;
        results.push({ leagueId: league.id, incomplete: true, failedReads: ['matchups'] });
        continue;
      }
      for (const week of selectTargetWeeks(rows, (anchor, floor) =>
        countNotDue(tally, planCloseWindow(planNow, anchor, floor, marketCalendarWindows, marketCalendarCoverage)))) {
        targets.push({ leagueId: league.id, week });
      }
    }

    // The firing's league order rotates, statelessly, from the firing's minute (firingRotation), so a
    // league that fails every firing cannot keep the ones behind it out of the run's budget for good.
    const ordered = firingRotation(targets, edgeRunClock.now());
    for (const { leagueId, week: currentWeek } of ordered) {
      // No new league-week starts once the run's time budget is spent, so the run always reaches its
      // ending status write and its retry (a run killed by the platform's limit leaves cron_job_status
      // at 'running' and schedules none). The league is left for the next firing. Under every schedule:
      // on `regular` too each league waits for its own price request, so a supplier that hangs costs
      // 10 s a league (simulator rule J1, 2026-12-30: 16 leagues at the close, scores 3.5 hours late).
      if (!edgeRunMayStartLeague(edgeBudget)) {
        anyIncomplete = true;
        edgeBudget.leaguesNotStarted++;
        results.push({ leagueId, week: currentWeek, updated: 0, newSnapshots: 0, incomplete: true, skipped: 'run_time_budget' });
        continue;
      }

      // 2. Read matchups first — also the window anchor/floor inputs (single-
      //    cut fix). Extended with week_start/week_end/created_at.
      const matchupsRead = checkSnapshotReads({
        matchups: await supabase
          .from('matchups')
          .select('team1_user_id, team2_user_id, team1_gain, week_start, week_end, created_at', { count: 'exact' })
          .eq('league_id', leagueId)
          .eq('week_number', currentWeek),
      });
      if (!matchupsRead.ok) {
        anyIncomplete = true;
        console.error(
          `ABORT league ${leagueId} week ${currentWeek}: matchups read failed — ` +
          matchupsRead.failed.map((f) => `${f.read}: ${f.message}`).join('; ') + ` — will retry.`
        );
        results.push({ leagueId, week: currentWeek, updated: 0, newSnapshots: 0, incomplete: true, failedReads: ['matchups'] });
        continue;
      }
      const { matchups } = matchupsRead.rows;
      if (matchups.length === 0) {
        console.log(`No matchups found for league ${leagueId} week ${currentWeek}`);
        continue;
      }

      // ── Single-cut week window (S1-S7) and week selection (S8) ───────────────
      // The target week came from ../_shared/week-select.ts (its CLOSE window
      // has passed), not from leagues.current_week. planCloseWindow still
      // decides the cut; the not_due check below stays as a defence.
      // The rewrite is snapshot-week-start's, except the no-row case at S12 below.
      const windowAnchor = new Date(matchups[0].week_start);
      // Floor over REAL matchups only: a placeholder playoff row must not move the floor.
      const floorMs = Math.min(...matchups.filter((m: any) => m.team1_user_id).map((m: any) => instantMs(m.created_at)));
      const windowFloor = Number.isFinite(floorMs) ? new Date(floorMs) : null;
      const windowPlan = planCloseWindow(new Date(), windowAnchor, windowFloor, marketCalendarWindows, marketCalendarCoverage);
      if (windowPlan.action === 'not_due') {
        console.log(`League ${leagueId} week ${currentWeek}: not due yet (this week hasn't really closed), skipping`);
        tally.notDue++;
        continue;
      }
      if (windowPlan.action === 'refuse') {
        // B1c: a refused window on a fully SCORED week is history, not a gap. Skip it.
        if (isScoredWeek(matchups)) {
          console.log(`League ${leagueId} week ${currentWeek}: scored past week, window refused (${windowPlan.reason}) — skipping`);
          tally.scoredPast++;
          results.push({ leagueId, week: currentWeek, updated: 0, newSnapshots: 0, skipped: 'scored_past_window' });
          continue;
        }
        // An IN-SCOPE league whose week cannot be windowed is a real gap: refuse loudly.
        anyIncomplete = true;
        console.error(
          `ABORT league ${leagueId} week ${currentWeek}: week window refused (${windowPlan.reason}) — will retry.`
        );
        results.push({ leagueId, week: currentWeek, updated: 0, newSnapshots: 0, incomplete: true, windowRefused: windowPlan.reason });
        continue;
      }
      // windowPlan.action === 'proceed' from here.
      // ─────────────────────────────────────────────────────────────────────

      // 3–4. Read everything coverage depends on: this week's existing snapshots
      //      (KIND 1), and drafts + trades (holdings and KIND 2). ALL must
      //      succeed before coverage is classified — see checkSnapshotReads in
      //      ../_shared/snapshot-holdings.ts. A failed drafts/trades read used
      //      to default to [] and read as "nothing held": Monday rows closed,
      //      mid-week buys silently dropped, and the league then classified
      //      'complete' forever. A failed snapshots read used to `continue`
      //      with no retry and a 'success' status. `price`/`created_at` on
      //      trades are needed for a real, time-bounded mid-week entry price
      //      (see the entered_mid_week migration and close.ts's
      //      midWeekEntryPrice); week_start_price is read for cost basis in
      //      the UI, so a placeholder is never acceptable.
      const inputs = checkSnapshotReads({
        existingSnapshots: await supabase
          .from('week_snapshots')
          .select('id, user_id, symbol, quantity, week_start_price, week_end_price', { count: 'exact' })
          .eq('league_id', leagueId)
          .eq('week_number', currentWeek),
        drafts: await supabase
          .from('drafts')
          .select('user_id, symbol, quantity', { count: 'exact' })
          .eq('league_id', leagueId),
        trades: await readAllTrades(supabase, leagueId, 'user_id, symbol, action, quantity, price, created_at', windowPlan.close.toISOString(), true),
      });
      if (!inputs.ok) {
        // ABORT this league for this run, exactly like an unpriceable symbol:
        // write nothing, flag the run so the existing retry path re-runs it.
        anyIncomplete = true;
        console.error(
          `ABORT league ${leagueId} week ${currentWeek}: read failed — ` +
          inputs.failed.map((f) => `${f.read}: ${f.message}`).join('; ') +
          ` — refusing to classify coverage on missing inputs, will retry.`
        );
        results.push({ leagueId, week: currentWeek, updated: 0, newSnapshots: 0, incomplete: true, failedReads: inputs.failed.map((f) => f.read) });
        continue;
      }
      const { existingSnapshots, drafts, trades } = inputs.rows;

      // NOTE: the completeness gate is NOT here. It cannot run yet — coverage
      // depends on current holdings (KIND 2, mid-week buys), which are computed
      // below. The old existence-only check `existingSnapshots.some(s =>
      // s.week_end_price != null)` ran at this point and skipped the league on a
      // SINGLE priced row, which is exactly what made a partial week-end write
      // unhealable. See close.ts for the two kinds of "missing".

      // Collect all participant IDs (null team2 = bye week). Bots are INCLUDED:
      // excluding them left every bot matchup unscoreable from week 2 on.
      const userIds = matchupParticipants(matchups);

      // Trades bounded to THIS week's real close (single-cut fix, P5): "as of
      // the real close", not "as of whenever this cron happens to run" — a
      // trade placed after close but before a delayed retry must not be read
      // as having been held at close (or, conversely, a position sold in that
      // gap must not vanish from what WAS held at close).
      const cutCloseMs = windowPlan.close.getTime();
      const tradesThroughClose = trades.filter((t: any) => instantAtOrBefore(t.created_at, cutCloseMs));

      // Calculate current holdings for each user, AS OF the real close.
      const userHoldings = new Map<string, Holding[]>();
      const allSymbols = new Set<string>();

      for (const userId of userIds) {
        const holdings = snapshotHoldings(userId, drafts, tradesThroughClose);
        userHoldings.set(userId, holdings);
        for (const h of holdings) {
          allSymbols.add(h.symbol);
        }
      }

      // Also add symbols from existing snapshots
      for (const snap of existingSnapshots) {
        if (snap.symbol) allSymbols.add(snap.symbol.toUpperCase());
      }

      // 5. COVERAGE GATE — replaces the old existence-only `alreadyProcessed`.
      //    Runs BEFORE the Alpaca call so a complete league costs no quota.
      const coverage = classifyCloseCoverage(userHoldings, existingSnapshots);
      // S9 (../_shared/baseline.ts), ROWS ONLY: every holder at the OPEN cut must have
      // a baseline row, or the close would score a partial portfolio. The holders are
      // derived from the ledger (trades before the open, plus drafts), so "nothing
      // held at the open" needs no marker: zero open holders means nothing to
      // baseline. It runs BEFORE the window-complete skip, because that skip checks
      // holders at the CLOSE and would otherwise pass a holder who sold out.
      const cutOpenMs = windowPlan.open.getTime();
      const tradesBeforeOpen = trades.filter((t: any) => instantBefore(t.created_at, cutOpenMs));
      // Per POSITION (holder, symbol), not per holder: a holder with rows for some
      // open-cut symbols but not others is still a partial baseline (reviewer).
      const openPositions: Array<[string, string]> = [];
      for (const u of userIds) {
        for (const h of snapshotHoldings(u, drafts, tradesBeforeOpen)) openPositions.push([u, h.symbol.toUpperCase()]);
      }
      const rowPositions = new Set(existingSnapshots.map((r: any) => `${String(r.user_id)}:${String(r.symbol ?? '').toUpperCase()}`));
      const openHolderCount = new Set(openPositions.map(([u]) => u)).size;
      const openPositionsMissingRows = openPositions.filter(([u, sym]) => !rowPositions.has(`${u}:${sym}`)).length;
      const baselineGate = weekEndBaselineGate({ openHolderCount, openPositionsMissingRows });
      if (baselineGate !== 'proceed') {
        anyIncomplete = true;
        console.error(`ABORT league ${leagueId} week ${currentWeek}: ${openPositionsMissingRows} position(s) held at the open have no baseline row; refusing to close a partial portfolio. A week-start heal will baseline them.`);
        results.push({ leagueId, week: currentWeek, updated: 0, newSnapshots: 0, incomplete: true, baselineRefused: baselineGate });
        continue;
      }

      if (coverage === 'complete') {
        console.log(`League ${leagueId} week ${currentWeek}: already fully closed, skipping`);
        tally.complete++;
        continue;
      }

      if (coverage === 'none_expected') {
        console.log(`League ${leagueId} week ${currentWeek}: nothing held and no rows — nothing to close`);
        tally.nothingExpected++;
        continue;
      }
      // 'incomplete' falls through — INCLUDING the partial state the old guard
      // misread as done. Healing writes only what is missing.

      // S12 (audit): never close a league-week against a cut that is not its stored
      // window. snapshot-week-start rewrites the stored window to the cut before the
      // week's first snapshot, so they differ only if the cut moved afterwards (the
      // schedule in force changed under this week, or the calendar was corrected).
      // Closing at THIS cut while process-week-results scores the stored window would
      // measure one week two ways. Refused loudly (retry, then 'failed'), never silent.
      // Under `regular` a stored window with the nominal instants is healed as main heals
      // it; under any other schedule it is refused too (../_shared/week-select.ts
      // storedWindowStale has why the schedule, not the instants, decides).
      //
      // EXCEPT while this league-week has NO snapshot row (review of #681): then nothing has ever
      // been written against the stored window, so it is not "moved under written rows" but simply
      // never canonicalized. That happens when no week-start run got past the open while the week
      // was live (a Monday and Tuesday closure: every week-start firing finds the week not yet due),
      // or when a calendar correction moved the cut after week-start rewrote an all-cash week.
      // Refusing it would strand every mid-week buy of the week for good (no later run could ever
      // write a row), so week-end canonicalizes the window first, by the SAME rule week-start uses
      // (planWeekWindow: rewrite only while no week_snapshots row exists), then closes against it.
      // Under `regular` the nominal window is not stale, so this never fires there (main's behaviour).
      // Not once any matchup of the week is scored: process-week-results scores matchup by matchup
      // and reads the STORED window (an all-cash pair needs no snapshot row), so a partly scored week
      // has already been measured on it. Moving it then would measure one week two ways; that stays
      // the loud refusal below.
      const windowStale = storedWindowStale(matchups[0].week_start, matchups[0].week_end, windowPlan.open, windowPlan.close, scheduleInForce);
      const anyMatchupScored = matchups.some((m: any) => m.team1_user_id && m.team1_gain != null);
      if (windowStale && existingSnapshots.length === 0 && !anyMatchupScored) {
        const { error: rewriteErr } = await supabase
          .from('matchups')
          .update({ week_start: windowPlan.open.toISOString(), week_end: windowPlan.close.toISOString() })
          .eq('league_id', leagueId)
          .eq('week_number', currentWeek);
        if (rewriteErr) {
          // Never close against a window the stored columns do not yet carry: this run's own rows
          // would then make every later run see "rows exist" and refuse the week as stale for good.
          anyIncomplete = true;
          console.error(`ABORT league ${leagueId} week ${currentWeek}: failed to rewrite matchups window:`, rewriteErr);
          results.push({ leagueId, week: currentWeek, updated: 0, newSnapshots: 0, incomplete: true, windowRewriteFailed: true });
          continue;
        }
        console.log(
          `League ${leagueId} week ${currentWeek}: no snapshot row yet, rewrote matchups window ` +
          `${matchups[0].week_start} .. ${matchups[0].week_end} -> ${windowPlan.open.toISOString()} .. ${windowPlan.close.toISOString()}`,
        );
      } else if (windowStale) {
        anyIncomplete = true;
        console.error(
          `ABORT league ${leagueId} week ${currentWeek}: stored window ${matchups[0].week_start} .. ${matchups[0].week_end} ` +
          `is not the cut ${windowPlan.open.toISOString()} .. ${windowPlan.close.toISOString()} — refusing to close ` +
          `against a stale window; a person must decide (the schedule or calendar changed under this week).`,
        );
        results.push({ leagueId, week: currentWeek, updated: 0, newSnapshots: 0, incomplete: true, windowRefused: 'stored_window_stale' });
        continue;
      }

      // 6. Fetch official closing prices for all symbols
      let prices = new Map<string, number>();
      if (ALPACA_KEY && ALPACA_SECRET && allSymbols.size > 0 && usesDailyBar(scheduleInForce)) {
        // `regular` (unchanged): the close bar, a live trade or midpoint from the
        // close session, then step 5 (this week's sessions only, never last week's
        // close) on the last attempt or for a past session: all in ./close.ts
        // weekEndPriceRequest (pure, tested). Never an ask or a bid alone.
        const priced = await fetchWeekPrices(weekEndPriceRequest({
          symbols: allSymbols,
          window: windowPlan,
          sessions: marketCalendarSessions,
          attempt: retryAttempt,
          maxAttempts: MAX_RETRIES,
          now: new Date(),
        }), ALPACA_KEY, ALPACA_SECRET);
        prices = priced.prices;
        console.log(`League ${leagueId} week ${currentWeek} close prices: ${describeWeekPrices(priced)}`);
      } else if (ALPACA_KEY && ALPACA_SECRET && allSymbols.size > 0) {
        // Any other schedule: the close of the last sip 1-minute bar that starts
        // before the window's close (never a bar after it, never one before the week's
        // open), read from history at least 20 minutes after the close.
        // ../_shared/week-edge-price.ts.
        const priced = await fetchWeekEdgePrices(weekEndEdgeRequest({
          symbols: allSymbols,
          window: windowPlan,
          now: edgeNow,
        }), ALPACA_KEY, ALPACA_SECRET, fetch, edgeReads, { budget: edgeBudget });
        prices = priced.prices;
        console.log(`League ${leagueId} week ${currentWeek} close prices: ${describeWeekEdgePrices(priced)}`);
      }

      // 7. Build ALL the writes for this league, all-or-nothing.
      //    entered_mid_week rows keep the basis fix from cc26857: week_start_price
      //    carries the real weighted entry price, never a NULL or a placeholder —
      //    and, since the single-cut fix, never blended with a stale prior-week
      //    buy of the same symbol either (windowPlan.open bounds it).
      const work = buildCloseWork(
        leagueId,
        currentWeek,
        userHoldings,
        existingSnapshots,
        prices,
        tradesThroughClose,
        windowPlan.open.toISOString(),
      );

      // Positions priced but with no derivable entry price. NOT retryable — no
      // amount of re-running invents a trade record — so they are reported and
      // skipped rather than blocking the league forever.
      // Not retryable, but NOT silent either: a holder left out of the write is a
      // partial league-week, so write NOTHING for this league and flag the run.
      // Reporting 'success' over it is the verdict-scope defect (CLAUDE.md).
      if (work.unbasedPositions.length > 0) {
        for (const p of work.unbasedPositions) {
          console.error(`No entry price derivable for mid-week position ${p.userId}/${p.symbol} in league ${leagueId}.`);
        }
        anyIncomplete = true;
        results.push({ leagueId, week: currentWeek, updated: 0, newSnapshots: 0, incomplete: true, unbasedPositions: work.unbasedPositions.length });
        continue;
      }

      // ABORT: any unpriceable symbol means we write NOTHING for this league this
      // run. Writing "the ones we could" is precisely what produced the
      // unhealable partial the old code left behind.
      if (work.missingSymbols.length > 0) {
        anyIncomplete = true;
        console.error(
          `League ${leagueId} week ${currentWeek}: no close price for ` +
          `${work.missingSymbols.join(', ')} — refusing partial week-end write, will retry`
        );
        continue;
      }

      // 8. Apply the writes. Both paths are idempotent on the
      //    (league_id, user_id, week_number, symbol) unique constraint, so an
      //    overlapping retry re-converges instead of duplicating or failing.
      //    ORDER MATTERS: the mid-week buys' rows go in FIRST, in one all-or-nothing
      //    statement, and nothing is closed until every buy has its row. process-week-results
      //    judges each manager by the rows that exist, so a manager whose buy has no row
      //    must not have all their other rows closed: they would look finished and be
      //    scored without the buy. Closing first left exactly that if this run stopped here.
      const newSnapshots = work.inserts;
      if (newSnapshots.length > 0) {
        const { error: upsertErr } = await supabase
          .from('week_snapshots')
          .upsert(newSnapshots, { onConflict: 'league_id,user_id,week_number,symbol' });

        if (upsertErr) {
          console.error(`Failed to write mid-week snapshots for league ${leagueId}; closing nothing this run:`, upsertErr);
          anyIncomplete = true;
          results.push({ leagueId, week: currentWeek, updated: 0, newSnapshots: 0, incomplete: true, midWeekWriteFailed: true });
          continue;
        }
        console.log(`Created ${newSnapshots.length} new snapshots for mid-week purchases in league ${leagueId}`);
        totalNewSnapshots += newSnapshots.length;
      }

      let updatesForLeague = 0;
      for (const u of work.updates) {
        const { error: updateErr } = await supabase
          .from('week_snapshots')
          .update({ week_end_price: u.week_end_price })
          .eq('id', u.id);

        if (updateErr) {
          console.error(`Failed to close snapshot ${u.id}:`, updateErr);
          anyIncomplete = true;
        } else {
          updatesForLeague++;
        }
      }

      totalUpdates += updatesForLeague;
      results.push({
        leagueId,
        week: currentWeek,
        updated: updatesForLeague,
        newSnapshots: newSnapshots.length,
      });

      console.log(`League ${leagueId} week ${currentWeek}: Updated ${updatesForLeague} snapshots, created ${newSnapshots.length} new`);
    }

    console.log(`Total updates: ${totalUpdates}, Total new snapshots: ${totalNewSnapshots}`);

    // The run's budget bound: stocks were left unread or leagues not started, so work remains. Never a clean
    // success (the leagues holding them already aborted above; this also says so by name).
    const budgetNote = edgeBudgetNote(edgeBudget);
    if (budgetNote) {
      anyIncomplete = true;
      console.error(`snapshot-week-end: ${budgetNote}`);
    }
    // A batch read that distrusted itself fell to single reads: not a failure, but said in the
    // status (on success too), so a reply shape that is distrusted on every run is seen.
    const distrustNote = usesDailyBar(scheduleInForce) ? null : edgeDistrustNote(edgeBudget);
    if (distrustNote) console.warn(`snapshot-week-end: ${distrustNote}`);
    const budgetSuffix = [budgetNote, distrustNote].filter(Boolean).map((n) => `; ${n}`).join('');

    // Terminal status must reflect whether every league actually closed. The retry
    // is scheduled BEFORE the status is chosen: the status depends on whether it was.
    let outcome: JobOutcome;
    if (anyIncomplete) {
      if (retryAttempt < MAX_RETRIES) {
        const scheduled = await scheduleRetry(supabase, JOB_NAME, retryAttempt + 1);
        outcome = {
          status: scheduled ? 'retrying' : 'failed', attempt: retryAttempt,
          message: 'One or more leagues incomplete (unpriced symbols or failed write)' + budgetSuffix,
        };
      } else {
        outcome = {
          status: 'failed', attempt: retryAttempt,
          message: 'One or more leagues still incomplete after max retries' + budgetSuffix,
        };
      }
    } else {
      outcome = { status: 'success', attempt: retryAttempt, work: totalUpdates + totalNewSnapshots, message: weekRunSummary('close', tally) + budgetSuffix };
    }

    return {
      outcome,
      response: json({
        message: anyIncomplete ? 'Week end snapshot INCOMPLETE' : 'Week end snapshot complete',
        incomplete: anyIncomplete,
        totalUpdates,
        totalNewSnapshots,
        results,
        // Under `regular` the body is exactly as before; otherwise it carries the run's edge read budget.
        ...(usesDailyBar(scheduleInForce) ? {} : { edgeReadBudget: describeEdgeBudget(edgeBudget) }),
      }),
    };

    },
  });
});

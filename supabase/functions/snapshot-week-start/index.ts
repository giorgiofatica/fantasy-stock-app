import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'jsr:@supabase/supabase-js@2';
import {
  classifyPositionCoverage,
  selectMissingPositions,
  buildPricedRows,
  buildStockRows,
  heldVerdict,
  planWeekWindow,
  olderCloseNote,
  olderCloses,
  startCloseRange,
  weekStartPriceRequest,
  WEEK_START_MAX_ATTEMPTS,
  type Holding,
  type HeldManager,
  type SnapshotRow,
} from './plan.ts';
import { retryAttemptFrom } from '../_shared/retry-attempt.ts';
import { checkSnapshotReads, matchupParticipants, snapshotHoldings } from '../_shared/snapshot-holdings.ts';
import { fetchTradingCalendar } from '../_shared/trading-calendar.ts';
import { countNotDue, newWeekRunTally, weekRunSummary } from '../_shared/week-run-summary.ts';
import { IN_SEASON_STATUSES, SNAPSHOT_DRAFT_STATUS, isInSeasonLeague } from '../_shared/snapshot-league-scope.ts';
import { classifyCloseCoverage } from '../snapshot-week-end/close.ts';
import {
  instantAtOrBefore, instantBefore, instantMs, isScoredWeek, selectTargetWeeks, storedWindowStale, type WeekMatchupRow,
} from '../_shared/week-select.ts';
import { writeJobStatus, type JobStatusRwClient } from '../_shared/job-status-io.ts';
import { runJob, type JobOutcome, type JobRun } from '../_shared/run-job.ts';
import { describeWeekPrices, fetchWeekPrices } from '../_shared/week-price.ts';
import {
  describeEdgeBudget, describeWeekEdgePrices, edgeBudgetNote, edgeDistrustNote, edgeRunClock, edgeRunMayStartLeague,
  fetchWeekEdgePrices, firingRotation, newEdgeReadBudget, usesDailyBar, weekStartEdgeDeadlineMs, weekStartEdgeRequest,
  type EdgeReadCache,
} from '../_shared/week-edge-price.ts';
import { newWaitingTally, waitingBody, waitingNote } from './waiting.ts';
import {
  applyReprice,
  barOpensOnly,
  edgeOpensOnly,
  gateLeagueWeek,
  parseRepriceBody,
  planRepriceRows,
  type ParsedRepriceBody,
  type RepriceItem,
  type RepriceRequest,
  type SnapshotPriceRow,
} from './reprice.ts';

/**
 * Snapshot Week Start Prices
 *
 * Runs on a fixed cron ('35 14 * * 1,2' — Monday and Tuesday, both ~9:35 AM
 * ET in EST) to capture each league's week-start baseline, but the cron
 * schedule is no longer what decides which day's prices get used or which
 * trades count. That decision is ./plan.ts's planWeekWindow, built on the
 * single-cut fix (../_shared/week-window.ts,
 * docs/audits/2026-09-30-week-window-audit.md): each league-week has ONE
 * real market-open instant (this week's first trading-day open, from
 * market_calendar) and the cron just checks per-league whether `now` has
 * reached it yet ('not_due' only before the open. A Tuesday run of a normal week PROCEEDS
 * and no-ops through the per-week coverage gates, since Monday's run already
 * baselined the week; the marker paths below record that). This REPLACES the old Alpaca-/v2/calendar holiday check and
 * the Monday/Tuesday day-of-week branch entirely: a stale Alpaca key
 * returning a 401 used to read as "market closed" (CLAUDE.md "success
 * signals" #1) and silently skip every Monday; the calendar table is now the
 * only source of "is this a trading day."
 *
 * For each active matchup league:
 * 1. Compute this week's real cut (planWeekWindow) from market_calendar;
 *    skip leagues not yet due, retry leagues the calendar can't answer for yet.
 * 2. The FIRST run for a league-week (zero existing week_snapshots) rewrites
 *    matchups.week_start/week_end to the real cut, so every other consumer
 *    (process-week-results' trade window, get_home_league, mobile) sees the
 *    same real instants. A league already snapshotted under the OLD nominal
 *    window is NEVER re-windowed (see planWeekWindow's `rewrite` doc).
 * 3. Get all users' holdings from drafts + trades with created_at STRICTLY
 *    BEFORE the cut's open instant — not "all trades as of whenever this
 *    cron happens to run" (the Monday-gap defect, S1/S2/S3/S4 in the audit).
 * 4. Fetch official opening prices for the cut's own session date — not
 *    "today" (a Tuesday heal run used to re-price everyone at TUESDAY's
 *    open; it now uses the SAME date Monday's run would have).
 * 5. Insert snapshots into week_snapshots table
 *
 * Includes retry logic: up to 3 retries with 5-minute intervals.
 *
 * Coverage is counted PER POSITION, against what each participant held at the week's open
 * (./plan.ts classifyPositionCoverage): a participant with some rows is not "covered" until every
 * stock they held at the open has one, and a heal writes only the missing positions.
 *
 * Off `regular` only (price spec section 7, second ruling of 2026-12-21): each stock's row is
 * written when its price arrives (./plan.ts buildStockRows), and a run whose only unwritten stocks
 * are WAITING for a first trade (`no_trade_yet`, before the deadline) is a finished run, not a
 * failure: no retry, no `failed`, no 5xx (./waiting.ts).
 */

function env(k: string) { return Deno.env.get(k) ?? ''; }

const MAX_RETRIES = WEEK_START_MAX_ATTEMPTS;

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

// Holding is defined in ./plan.ts (the pure planner) and imported above so the
// handler and the unit-tested decisions share one shape.

// isMarketOpenToday (Alpaca /v2/calendar) was REMOVED here — it decided the
// Monday-holiday skip from a LIVE Alpaca call, and a 401 from a stale key
// read as "market closed" (CLAUDE.md "success signals" #1), silently
// skipping every Monday. planWeekWindow's 'not_due' check (market_calendar,
// fetched once below as marketCalendarSessions/marketCalendarCoverage)
// replaces it for every league.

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

// fetchOpenPrices was REPLACED by ../_shared/week-price.ts (2026-11-17). Its
// quote fallback took `quote.ap || quote.bp` — the ASK first — and stored it as
// the week's open for any symbol with no IEX bar at 14:35Z (TM +16.6%, AVAL
// +14.6% on 2026-11-16). The shared rule is bar open, else a trade inside this
// session, else a sane two-sided midpoint, else no price (the league aborts and
// retries, and Tuesday's run prices it from Monday's completed bar).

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

/**
 * The re-price mode (./reprice.ts has the why and every safety property).
 * Reached only past the cron-key gate and only for `mode: "reprice_week_start"`.
 * Never writes cron_job_status. Dry run unless `dry_run` is the boolean false.
 */
async function handleReprice(
  supabase: any,
  request: RepriceRequest,
  alpacaKey: string,
  alpacaSecret: string,
  runStartedMs: number = edgeRunClock.now(),
): Promise<Response> {
  if (!alpacaKey || !alpacaSecret) return json({ error: 'Alpaca credentials not configured' }, 500);
  const { sessions, windows, coverage, schedule: scheduleInForce, error: calendarErr } = await fetchTradingCalendar(supabase);
  if (calendarErr) return json({ error: 'market_calendar read failed' }, 500);

  let leaguesQuery = supabase
    .from('leagues')
    .select('id, name, current_week, num_weeks, season_status, draft_status')
    .eq('league_type', 'matchup')
    .in('season_status', [...IN_SEASON_STATUSES])
    .eq('draft_status', SNAPSHOT_DRAFT_STATUS)
    .not('current_week', 'is', null);
  if (request.leagueIds) leaguesQuery = leaguesQuery.in('id', request.leagueIds);
  const { data: leaguesRaw, error: leaguesErr } = await leaguesQuery;
  if (leaguesErr) return json({ error: 'leagues read failed' }, 500);
  const leagues = (leaguesRaw ?? []).filter((l: any) => isInSeasonLeague(l));

  // The run clock (../_shared/week-edge-price.ts edgeRunClock: Date.now() in production).
  const now = new Date(edgeRunClock.now());
  const leagueWeeks: any[] = [];
  const eligible: Array<{ leagueId: string; name: string; week: number; open: Date; rows: SnapshotPriceRow[] }> = [];

  for (const league of leagues) {
    let rows: WeekMatchupRow[];
    try {
      rows = await readLeagueMatchupRows(supabase, league.id);
    } catch (e) {
      leagueWeeks.push({ league_id: league.id, name: league.name, status: 'read_failed', detail: String(e).slice(0, 200) });
      continue;
    }
    const weeks = selectTargetWeeks(rows, (anchor, floor, storedStart, storedEnd) =>
      planWeekWindow(now, anchor, floor, windows, coverage, storedStart, storedEnd, 0));
    for (const week of weeks) {
      const weekRows = rows.filter((r) => r.week_number === week && r.team1_user_id);
      if (weekRows.length === 0) continue;
      const floorMs = Math.min(...weekRows.map((r) => instantMs(r.created_at)));
      const plan = planWeekWindow(
        now, new Date(instantMs(weekRows[0].week_start)), Number.isFinite(floorMs) ? new Date(floorMs) : null,
        windows, coverage, weekRows[0].week_start, weekRows[0].week_end, 1,
      );
      if (plan.action !== 'proceed') {
        leagueWeeks.push({ league_id: league.id, name: league.name, week, status: `window_${plan.action}` });
        continue;
      }
      // Only the week that OPENED on the requested session. Any other week is
      // reported and left alone.
      if (plan.openSessionDate !== request.sessionDate) {
        leagueWeeks.push({ league_id: league.id, name: league.name, week, status: 'other_session', open_session: plan.openSessionDate });
        continue;
      }
      if (now.getTime() >= plan.close.getTime()) {
        leagueWeeks.push({ league_id: league.id, name: league.name, week, status: 'week_closed' });
        continue;
      }
      // S12, as in the run: never re-price a week whose stored window is no longer the cut.
      if (storedWindowStale(weekRows[0].week_start, weekRows[0].week_end, plan.open, plan.close, scheduleInForce)) {
        leagueWeeks.push({ league_id: league.id, name: league.name, week, status: 'stored_window_stale' });
        continue;
      }
      const { data: snapRows, error: snapErr, count } = await supabase
        .from('week_snapshots')
        .select('id, league_id, user_id, symbol, week_number, week_start_price, entered_mid_week, week_end_price', { count: 'exact' })
        .eq('league_id', league.id)
        .eq('week_number', week);
      if (snapErr || (typeof count === 'number' && (snapRows ?? []).length < count)) {
        leagueWeeks.push({ league_id: league.id, name: league.name, week, status: 'read_failed', detail: snapErr ? String(snapErr.message ?? snapErr).slice(0, 200) : 'truncated' });
        continue;
      }
      const gate = gateLeagueWeek(snapRows ?? []);
      if (!gate.ok) {
        leagueWeeks.push({ league_id: league.id, name: league.name, week, status: gate.reason });
        continue;
      }
      eligible.push({ leagueId: league.id, name: league.name, week, open: plan.open, rows: snapRows ?? [] });
    }
  }

  // `regular`: ONE bar fetch for every symbol, bar OPEN only (`live: null`: never
  // a trade or a quote), so every new price is the session's official IEX open.
  // Any other schedule: each league-week's start EDGE (the open of the first sip
  // 1-minute bar at or after its window's open, from history, never a previous
  // close), ./reprice.ts.
  const dailyBar = usesDailyBar(scheduleInForce);
  const symbols = new Set<string>();
  for (const e of eligible) for (const r of e.rows) if (r.entered_mid_week !== true) symbols.add(String(r.symbol).toUpperCase());
  const priced = dailyBar && symbols.size > 0
    ? await fetchWeekPrices({ symbols: [...symbols], bar: { sessionDate: request.sessionDate, field: 'o' }, live: null }, alpacaKey, alpacaSecret)
    : null;
  const opens = priced ? barOpensOnly(priced) : new Map<string, number>();
  const edgeReads: EdgeReadCache = new Map();
  // ONE clock for every league's edge read in this run: the read horizon (now - 20 min) is part of the
  // cache key, so a per-league new Date() missed the cache for a symbol shared by two leagues and gave
  // it two cutoffs in one run (Copilot, #760).
  const edgeNow = new Date(edgeRunClock.now());
  // The run's edge read budget (../_shared/week-edge-price.ts EDGE_READ_BUDGET): binds between leagues,
  // with the run's time budget. Re-price has no gate that skips a league already repaired (a row is
  // only known to be right once read), so a league left for the budget is NAMED in `left_for_budget`
  // and written nothing; re-running with `league_ids` set to that list finishes the repair.
  const edgeBudget = newEdgeReadBudget({ startedMs: runStartedMs });
  const leftForBudget: string[] = [];
  const priceErrors: string[] = [...(priced?.errors ?? [])];

  const items: Array<RepriceItem & { name: string; result?: string }> = [];
  for (const e of (dailyBar ? eligible : firingRotation(eligible, edgeRunClock.now()))) {
    let planned: RepriceItem[];
    if (dailyBar) {
      planned = planRepriceRows(e.rows, opens);
    } else {
      const weekSymbols = new Set<string>();
      for (const r of e.rows) if (r.entered_mid_week !== true) weekSymbols.add(String(r.symbol).toUpperCase());
      const edge = await fetchWeekEdgePrices(
        { ...weekStartEdgeRequest({ symbols: weekSymbols, window: { open: e.open, openSessionDate: request.sessionDate }, sessions, now: edgeNow }), prevClose: null },
        alpacaKey, alpacaSecret, fetch, edgeReads, { budget: edgeBudget },
      );
      priceErrors.push(...edge.errors);
      if ([...edge.unpriced.values()].includes('edge_budget')) {
        leftForBudget.push(e.leagueId);
        leagueWeeks.push({ league_id: e.leagueId, name: e.name, week: e.week, status: 'edge_budget' });
        continue;
      }
      planned = planRepriceRows(e.rows, edgeOpensOnly(edge), 'edge_open_bar');
    }
    const counts = { reprice: 0, unchanged: 0, no_bar: 0 };
    for (const it of planned) counts[it.action]++;
    let results = new Map<string, string>();
    if (!request.dryRun) {
      results = await applyReprice(planned, async (it) => {
        // Guarded on the row still being what was planned from: same old price,
        // still a Monday row, still no end price. 0 rows back = it changed.
        const { data, error } = await supabase
          .from('week_snapshots')
          .update({ week_start_price: it.new_price })
          .eq('id', it.id)
          .eq('entered_mid_week', false)
          .is('week_end_price', null)
          .eq('week_start_price', it.old_price)
          .select('id');
        if (error) return 'write_error';
        return (data ?? []).length === 1 ? 'repriced' : 'conflict';
      });
    }
    leagueWeeks.push({ league_id: e.leagueId, name: e.name, week: e.week, status: 'eligible', ...counts });
    for (const it of planned) {
      if (it.action === 'unchanged') continue;
      items.push({ ...it, name: e.name, ...(results.has(it.id) ? { result: results.get(it.id) } : {}) });
    }
  }

  const totals = { reprice: 0, no_bar: 0, repriced: 0, conflict: 0, write_error: 0 };
  for (const it of items) {
    if (it.action === 'reprice') totals.reprice++;
    if (it.action === 'no_bar') totals.no_bar++;
    if (it.result === 'repriced' || it.result === 'conflict' || it.result === 'write_error') totals[it.result]++;
  }
  const body = {
    mode: 'reprice_week_start',
    session_date: request.sessionDate,
    dry_run: request.dryRun,
    totals,
    price_errors: priceErrors,
    ...(dailyBar ? {} : { edge_read_budget: describeEdgeBudget(edgeBudget), left_for_budget: leftForBudget }),
    league_weeks: leagueWeeks,
    rows: items.map((it) => ({
      league: it.name, week: it.week_number, user_id: it.user_id, symbol: it.symbol,
      old: it.old_price, new: it.new_price, ratio: it.new_price ? Math.round((it.old_price / it.new_price) * 1000) / 1000 : null,
      action: it.action, source: it.source, ...(it.result ? { result: it.result } : {}), id: it.id,
    })),
  };
  console.log(`reprice_week_start ${JSON.stringify({ session_date: request.sessionDate, dry_run: request.dryRun, totals })}`);
  return json(body);
}

// Holdings come from ../_shared/snapshot-holdings.ts (shared with
// snapshot-week-end). The local copy this replaced coerced the SKIP sentinel's
// quantity 0 to a 1-share 'SKIP' holding (`quantity || 1`), which no price could
// satisfy, so it aborted the whole league's snapshot on every retry.

Deno.serve(async (req) => {
  // SECURITY: validate the apikey before anything else — before DB connection or
  // business logic. This function runs with verify_jwt=false, so this guard is the
  // only thing protecting it.
  if (!isAuthorized(req)) {
    return unauthorized();
  }
  // The run's start, for its time budget off `regular` (../_shared/week-edge-price.ts EDGE_RUN_START_BY_MS).
  const runStartedMs = edgeRunClock.now();

  const JOB_NAME = 'snapshot-week-start';
  console.log('Snapshotting week start prices...');

  const SUPABASE_URL = env('SUPABASE_URL');
  const SECRET_KEY = env('SB_SECRET_KEY_INTERNAL');
  const ALPACA_KEY = env('ALPACA_API_KEY');
  const ALPACA_SECRET = env('ALPACA_API_SECRET');

  if (!SUPABASE_URL || !SECRET_KEY) {
    return json({ error: 'Missing Supabase configuration' }, 500);
  }

  const supabase = createClient(SUPABASE_URL, SECRET_KEY);

  // Re-price mode (./reprice.ts). The cron and its retries post `{}`, which
  // parses to 'none' and runs the normal job below. Any other body that is not a
  // valid re-price request is refused (400), never run as the normal job. Read
  // AFTER the cron-key gate above.
  const parsedBody: ParsedRepriceBody = parseRepriceBody(req.method === 'POST' ? await req.text().catch(() => '') : '');
  if (parsedBody.kind === 'invalid') return json({ error: parsedBody.error }, 400);
  if (parsedBody.kind === 'reprice') return await handleReprice(supabase, parsedBody.request, ALPACA_KEY, ALPACA_SECRET, runStartedMs);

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
    // 0. Read the market calendar ONCE for this whole run (not league-specific).
    //    A failed read or a stale coverage window means every league whose week
    //    needs the calendar aborts this run and retries — never silently
    //    default to "no trading days" (CLAUDE.md "success signals" #1), which
    //    is exactly what the OLD Alpaca-/v2/calendar check risked on a 401.
    const { sessions: marketCalendarSessions, windows: marketCalendarWindows, coverage: marketCalendarCoverage, schedule: scheduleInForce, error: calendarErr } =
      await fetchTradingCalendar(supabase);
    if (calendarErr) {
      console.error('Failed to read the trading calendar:', calendarErr);
      throw new Error(`Failed to read the trading calendar: ${(calendarErr as any).message ?? calendarErr}`);
    }

    // 1. Find all active matchup leagues and their current week
    // Scope: IN-SEASON leagues only (see ../_shared/snapshot-league-scope.ts).
    // A finished league must never be snapshotted — its old week can predate
    // market_calendar coverage and refuse forever. Filtered in the query AND
    // re-checked in code, so dropping one filter cannot silently widen scope.
    const { data: leaguesRaw, error: leaguesErr } = await supabase
      .from('leagues')
      .select('id, current_week, num_weeks, season_status, draft_status')
      .eq('league_type', 'matchup')
      .in('season_status', [...IN_SEASON_STATUSES])
      .eq('draft_status', SNAPSHOT_DRAFT_STATUS)
      .not('current_week', 'is', null);

    if (leaguesErr) {
      // Throw into the catch below so this run gets a terminal status and a
      // retry. Returning 500 here used to leave cron_job_status stranded at
      // 'running' with no retry scheduled.
      console.error('Error fetching leagues:', leaguesErr);
      throw new Error(`Failed to fetch leagues: ${leaguesErr.message ?? leaguesErr}`);
    }

    const leagues = (leaguesRaw ?? []).filter((l: any) => isInSeasonLeague(l));

    if (!leagues || leagues.length === 0) {
      console.log('No active matchup leagues found');
      // Terminal status is written here too: a 'running' row stranded on this
      // path is the success-signals #6 pattern (CLAUDE.md). Common off-season.
      return {
        outcome: { status: 'success', attempt: retryAttempt, work: 0 },
        response: json({ message: 'No active matchup leagues', snapshots: 0 }),
      };
    }

    console.log(`Found ${leagues.length} active matchup leagues`);

    let totalSnapshots = 0;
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
    // per-participant gate skips the leagues written here before any read). It carries the run's
    // time budget too (EDGE_RUN_START_BY_MS / EDGE_RUN_READ_BY_MS), from the handler's entry.
    const edgeBudget = newEdgeReadBudget({ startedMs: runStartedMs });
    // Set when a league is ABORTED this run — a missing price (per-league
    // all-or-nothing) or a failed read. Drives a single post-loop retry so the
    // gap self-heals, without throwing (which would abort the leagues that DID
    // snapshot).
    let anyIncomplete = false;
    // Off `regular` only: managers held back this run because every stock they lack has had no
    // trade yet (`no_trade_yet`) before the week start's deadline. WAITING, not failing: they
    // alone never set anyIncomplete, so they schedule no retry and never end `failed` or 5xx
    // (price spec section 7, 2026-12-21). Always empty under `regular`.
    const waiting = newWaitingTally();

    // A failed read ABORTS the league for this run, exactly like a missing price:
    // never fall through to coverage with defaulted empty arrays (see
    // checkSnapshotReads in ../_shared/snapshot-holdings.ts).
    const abortOnFailedReads = (
      leagueId: string,
      week: number,
      failed: Array<{ read: string; message: string }>,
    ) => {
      anyIncomplete = true;
      console.error(
        `ABORT league ${leagueId} week ${week}: read failed — ` +
        failed.map((f) => `${f.read}: ${f.message}`).join('; ') +
        ` — refusing to classify coverage on missing inputs, will retry.`
      );
      results.push({ leagueId, week, snapshots: 0, incomplete: true, failedReads: failed.map((f) => f.read) });
    };

    // S8: the target weeks come from each league's matchups and their windows,
    // NOT from leagues.current_week. Read PER LEAGUE (S2, see readLeagueMatchupRows).
    const planNow = new Date();
    // What this firing found, for its status message: "not yet due" (from the cut
    // alone) is a different answer from "already complete" (the per-participant gate).
    const tally = newWeekRunTally();
    const olderWritten: Record<string, string> = {}; // symbol -> the date of the older close its opening price is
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
      for (const week of selectTargetWeeks(rows, (anchor, floor, storedStart, storedEnd) =>
        countNotDue(tally, planWeekWindow(planNow, anchor, floor, marketCalendarWindows, marketCalendarCoverage, storedStart, storedEnd, 0)))) {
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
        results.push({ leagueId, week: currentWeek, incomplete: true, skipped: 'run_time_budget' });
        continue;
      }

      // NOTE: the "already snapshotted?" skip moved DOWN to the coverage gate
      // below (after holdings are known). It must test whether EVERY participant
      // with holdings has a snapshot — not merely that ANY row exists. The old
      // existence-only check made a partial write (a user whose only symbol lacked
      // a price ended up with zero rows) read as "done" and become permanently
      // unhealable: the retry skipped the league and the gap never filled. See
      // ./plan.ts.

      // 2. Get all matchups for current week to find all users. Extended with
      //    week_start/week_end/created_at — the inputs to planWeekWindow
      //    (single-cut fix) below.
      const matchupsRead = checkSnapshotReads({
        matchups: await supabase
          .from('matchups')
          .select('team1_user_id, team2_user_id, team1_gain, week_start, week_end, created_at', { count: 'exact' })
          .eq('league_id', leagueId)
          .eq('week_number', currentWeek),
      });
      if (!matchupsRead.ok) {
        abortOnFailedReads(leagueId, currentWeek, matchupsRead.failed);
        continue;
      }
      const { matchups } = matchupsRead.rows;

      if (matchups.length === 0) {
        console.log(`No matchups found for league ${leagueId} week ${currentWeek}`);
        continue;
      }

      // ── Single-cut week window (S1-S4 fix) ──────────────────────────────────
      // Every matchup row for one (league, week) shares the same window, so
      // any row's week_start/week_end anchors the cut. `floor` is the EARLIEST
      // created_at across this league-week's rows (normally identical — all
      // inserted atomically by finalize_league_draft — but min() defensively
      // in case that ever isn't true). See ./plan.ts's planWeekWindow doc.
      const windowAnchor = new Date(matchups[0].week_start);
      // Floor over REAL matchups only: a placeholder playoff row must not move the floor.
      const floorMs = Math.min(...matchups.filter((m: any) => m.team1_user_id).map((m: any) => instantMs(m.created_at)));
      const windowFloor = Number.isFinite(floorMs) ? new Date(floorMs) : null;
      const storedWeekStartIso = matchups[0].week_start;
      const storedWeekEndIso = matchups[0].week_end;

      // Cheap check BEFORE any further reads: 'not_due' and 'refuse' don't
      // depend on existingSnapshotCount (only the `rewrite` flag inside a
      // 'proceed' result does — recomputed below once that count is known).
      // This is what makes the common case (a Tuesday run of a normal,
      // already-Monday-snapshotted week) cost zero drafts/trades/snapshots
      // reads, mirroring the existing "no Alpaca call for a complete league"
      // discipline one step earlier.
      const earlyWindowPlan = planWeekWindow(
        new Date(), windowAnchor, windowFloor, marketCalendarWindows, marketCalendarCoverage,
        storedWeekStartIso, storedWeekEndIso, 0,
      );
      if (earlyWindowPlan.action === 'not_due') {
        console.log(`League ${leagueId} week ${currentWeek}: not due yet (this week's real open hasn't happened), skipping`);
        tally.notDue++;
        results.push({ leagueId, week: currentWeek, skipped: 'not_due' });
        continue;
      }
      if (earlyWindowPlan.action === 'refuse') {
        // B1c: a refused window on a fully SCORED week is history, not a gap. Skip it.
        if (isScoredWeek(matchups)) {
          console.log(`League ${leagueId} week ${currentWeek}: scored past week, window refused (${earlyWindowPlan.reason}) — skipping`);
          tally.scoredPast++;
          results.push({ leagueId, week: currentWeek, skipped: 'scored_past_window' });
          continue;
        }
        // An IN-SCOPE league whose week cannot be windowed is a real gap (a
        // stalled or mis-calendared season), so it stays a loud refusal.
        anyIncomplete = true;
        console.error(
          `ABORT league ${leagueId} week ${currentWeek}: week window refused (${earlyWindowPlan.reason}) — ` +
          `will retry.`
        );
        results.push({ leagueId, week: currentWeek, incomplete: true, windowRefused: earlyWindowPlan.reason });
        continue;
      }
      // ─────────────────────────────────────────────────────────────────────

      // Collect all participant IDs (null team2 = bye week). Bots are INCLUDED:
      // excluding them left every bot matchup unscoreable from week 2 on.
      const userIds = matchupParticipants(matchups);

      // 3–4. Fetch drafts + trades (holdings) and this week's existing snapshots
      //      (coverage). ALL must succeed before coverage is classified: a failed
      //      drafts/trades read would make everyone look empty ('none_expected',
      //      permanently skipped), and a failed snapshots read would make
      //      everyone look uncovered (re-upserting Monday's rows at today's price).
      // The trades read is cut at the open of the week being PROCEEDED with: the early
      // plan (the same anchors as windowPlan below, which re-derives the identical open).
      if (earlyWindowPlan.action !== 'proceed') throw new Error('window not proceed at read time');
      const inputs = checkSnapshotReads({
        drafts: await supabase
          .from('drafts')
          .select('user_id, symbol, quantity', { count: 'exact' })
          .eq('league_id', leagueId),
        // created_at is needed for the single-cut baseline filter below
        // (created_at < this week's real open) — the fix for the Monday-gap
        // defect (S1/S2/S3/S4): the OLD code read every trade with no time
        // bound at all, netting the ledger "as of whenever this cron happens
        // to run" instead of as of one fixed instant.
        trades: await readAllTrades(supabase, leagueId, 'user_id, symbol, action, quantity, created_at', earlyWindowPlan.open.toISOString(), false),
        existingSnapshots: await supabase
          .from('week_snapshots')
          .select('user_id, symbol, week_end_price', { count: 'exact' })
          .eq('league_id', leagueId)
          .eq('week_number', currentWeek),
      });
      if (!inputs.ok) {
        abortOnFailedReads(leagueId, currentWeek, inputs.failed);
        continue;
      }
      const { drafts, trades, existingSnapshots } = inputs.rows;

      // ── Re-derive the window now that existingSnapshots.length is known ────
      // (the cheap earlyWindowPlan above used a placeholder of 0 to decide
      // ONLY 'not_due'/'refuse' before this read; `rewrite` needs the real
      // count.) `now` moving forward between the two calls cannot flip
      // action away from 'proceed' — 'not_due' only ever gets LESS true as
      // time passes — but handled defensively rather than assumed.
      const windowPlan = planWeekWindow(
        new Date(), windowAnchor, windowFloor, marketCalendarWindows, marketCalendarCoverage,
        storedWeekStartIso, storedWeekEndIso, existingSnapshots.length,
      );
      if (windowPlan.action !== 'proceed') {
        console.log(`League ${leagueId} week ${currentWeek}: window plan changed to ${windowPlan.action} between reads, skipping this run`);
        results.push({ leagueId, week: currentWeek, skipped: windowPlan.action });
        continue;
      }

      // Rewrite matchups.week_start/week_end to the real cut — ONLY the
      // first time this league-week is ever snapshotted (windowPlan.rewrite
      // is false once ANY week_snapshots row exists; see planWeekWindow's
      // doc). Every OTHER consumer of these columns (process-week-results'
      // trade window, get_home_league, mobile) then sees the real instants
      // with no code change of its own.
      if (windowPlan.rewrite) {
        const oldStart = storedWeekStartIso, oldEnd = storedWeekEndIso;
        const { error: rewriteErr } = await supabase
          .from('matchups')
          .update({ week_start: windowPlan.open.toISOString(), week_end: windowPlan.close.toISOString() })
          .eq('league_id', leagueId)
          .eq('week_number', currentWeek);
        if (rewriteErr) {
          // Abort rather than snapshot against a canonical window the stored
          // columns don't yet reflect — a later retry would otherwise see
          // existingSnapshots.length > 0 (from THIS run's own write, if we
          // pressed on) and skip the rewrite forever, permanently stuck on
          // the stale window while prices reflect the canonical one.
          anyIncomplete = true;
          console.error(`ABORT league ${leagueId} week ${currentWeek}: failed to rewrite matchups window:`, rewriteErr);
          results.push({ leagueId, week: currentWeek, incomplete: true, windowRewriteFailed: true });
          continue;
        }
        console.log(
          `League ${leagueId} week ${currentWeek}: rewrote matchups window ` +
          `${oldStart} .. ${oldEnd} -> ${windowPlan.open.toISOString()} .. ${windowPlan.close.toISOString()}`
        );
      }
      // ─────────────────────────────────────────────────────────────────────

      // 5. Calculate holdings for each user. Trades are filtered to STRICTLY
      //    BEFORE the window's real open — the single cut every consumer of
      //    "this week" now shares (in-week trades start at this same instant
      //    in process-week-results, which reads it off the matchups row this
      //    function just rewrote).
      const cutOpenMs = windowPlan.open.getTime();
      const tradesBeforeOpen = trades.filter((t: any) => instantBefore(t.created_at, cutOpenMs));
      const userHoldings = new Map<string, Holding[]>();
      for (const userId of userIds) {
        userHoldings.set(userId, snapshotHoldings(userId, drafts, tradesBeforeOpen));
      }

      // ── Coverage gate (replaces the old existence-only skip) ────────────────
      // Skip ONLY when the league is PROVABLY complete. Completeness is PER POSITION
      // (./plan.ts classifyPositionCoverage): every stock each participant held at the
      // open must have a row. A participant with zero rows, or with rows for some of their
      // stocks and not others (a stock still waiting for its first trade, off `regular`),
      // reports 'incomplete' and is healed below rather than being locked out. The holdings
      // are as of the open, so a Monday-complete league is a no-op on Tuesday even if
      // someone traded in between. Done BEFORE the Alpaca fetch so a complete league costs
      // no price call. (existingSnapshots was read — and error-checked — with drafts/trades above.)
      const coveredUserIds = new Set<string>(
        existingSnapshots.map((r: any) => r.user_id)
      );

      // Guard: if ANY row already carries a Friday close, snapshot-week-end has run
      // and this week may already be scored — re-snapshotting week-START prices now
      // would pair a fresh start price with an old end price. Treat as complete.
      // Mirrors snapshot-week-end's own `alreadyProcessed` guard.
      // S-ENDPRICED: per-participant, not existence-only. A week with ANY end price
      // is closed. Skip ONLY when the close is complete for every participant (the
      // same gate week-end uses). A partly-closed week is refused loudly: a
      // baseline can never be re-taken after a close.
      // EXCEPT a position held at the open with NO row at all (a starting price that was
      // never written: a stock still waiting when the rest closed, or an old fault). Writing
      // that one row is not a re-baseline: no existing row is touched (the heal below writes
      // only positions with no row, selectMissingPositions), and the week's own open is read
      // from history. Without this, week-end refuses to close (its per-position baseline
      // gate) and the scorer refuses the manager, and nothing ever moves: a permanent refusal.
      if (existingSnapshots.some((r: any) => r.week_end_price != null)) {
        if (classifyCloseCoverage(userHoldings, existingSnapshots) === 'complete') {
          console.log(`League ${leagueId} week ${currentWeek}: already fully closed, skipping week-start snapshot`);
          tally.complete++;
          results.push({ leagueId, week: currentWeek, users: userIds.size, snapshots: coveredUserIds.size, skipped: 'already_end_priced' });
          continue;
        }
        const missingStarts = selectMissingPositions(userHoldings, existingSnapshots);
        if (missingStarts.size > 0) {
          const n = [...missingStarts.values()].reduce((k, hs) => k + hs.length, 0);
          console.warn(
            `League ${leagueId} week ${currentWeek}: partly end-priced, and ${n} position(s) held at the open have NO row — ` +
            `writing only those starting prices beside the existing rows (never re-baselining a row that exists).`,
          );
        } else {
          anyIncomplete = true;
          console.error(`ABORT league ${leagueId} week ${currentWeek}: partly end-priced but not fully closed — refusing to re-baseline a closed week, will retry the close.`);
          results.push({ leagueId, week: currentWeek, incomplete: true, windowRefused: 'end_priced_incomplete' });
          continue;
        }
      }

      const coverage = classifyPositionCoverage(userHoldings, existingSnapshots);
      // Nothing held at the open is a COMPLETE baseline with zero rows, and the
      // marker says so (S9: zero rows alone cannot tell this apart from "never ran").
      if (coverage === 'none_expected') {
        console.log(`No holdings to snapshot for league ${leagueId} week ${currentWeek}, skipping`);
        tally.nothingExpected++;
        results.push({ leagueId, week: currentWeek, users: userIds.size, snapshots: 0, skipped: 'no_holdings' });
        continue;
      }
      if (coverage === 'complete') {
        console.log(`Snapshots already COMPLETE for league ${leagueId} week ${currentWeek} (${coveredUserIds.size} participants), skipping`);
        tally.complete++;
        results.push({ leagueId, week: currentWeek, users: userIds.size, snapshots: coveredUserIds.size, skipped: 'already_complete' });
        continue;
      }

      // S12 (audit): never heal into a league-week whose stored window is not the
      // cut. Rows already exist (so the window was not rewritten this run) and the
      // cut has moved since they were written: the schedule in force changed under
      // this week, or the calendar was corrected. Writing the missing participants
      // at THIS cut's open would pair them with a different week than the stored one
      // every other reader uses. Refused loudly (retry, then 'failed'), never silent.
      // Under `regular` a stored window with the nominal instants is healed as main heals
      // it; under any other schedule it is refused too (../_shared/week-select.ts
      // storedWindowStale has why the schedule, not the instants, decides).
      if (existingSnapshots.length > 0 && storedWindowStale(storedWeekStartIso, storedWeekEndIso, windowPlan.open, windowPlan.close, scheduleInForce)) {
        anyIncomplete = true;
        console.error(
          `ABORT league ${leagueId} week ${currentWeek}: stored window ${storedWeekStartIso} .. ${storedWeekEndIso} ` +
          `is not the cut ${windowPlan.open.toISOString()} .. ${windowPlan.close.toISOString()} and rows already exist — ` +
          `refusing to heal against a stale window; a person must decide (the schedule or calendar changed under this week).`,
        );
        results.push({ leagueId, week: currentWeek, incomplete: true, windowRefused: 'stored_window_stale' });
        continue;
      }

      // Heal: write ONLY the positions held at the open that have no row yet, leaving
      // every existing row untouched (never rebuilt or re-priced with this run's prices).
      const usersToWrite = selectMissingPositions(userHoldings, existingSnapshots);
      if (coveredUserIds.size > 0) {
        const missingPositions = [...usersToWrite.values()].reduce((n, hs) => n + hs.length, 0);
        console.warn(`Incomplete prior snapshot for league ${leagueId} week ${currentWeek}: ${coveredUserIds.size} participant(s) present, ${usersToWrite.size} still missing ${missingPositions} position(s) — healing the missing only.`);
      }
      // ────────────────────────────────────────────────────────────────────────

      // 6. Fetch official opening prices — only for the symbols we're about to
      //    write (the missing positions). A heal run doesn't re-price a stock that
      //    already has a row; a first (Monday) run writes everyone, so this is the
      //    full set then.
      const symbolsToPrice = new Set<string>();
      for (const holdings of usersToWrite.values()) {
        for (const h of holdings) symbolsToPrice.add(h.symbol);
      }

      let prices = new Map<string, number>();
      // Off `regular`: why each symbol has no edge price (only `no_trade_yet` is waiting).
      let edgeUnpriced: ReadonlyMap<string, string> = new Map();
      // Stocks whose opening price is a close from before the usual look-back (./plan.ts), with its date.
      let older: Record<string, string> = {};
      if (ALPACA_KEY && ALPACA_SECRET && symbolsToPrice.size > 0 && usesDailyBar(scheduleInForce)) {
        // `regular` (unchanged): the open bar, a live trade or midpoint from this
        // session, then step 5 on the last attempt or for a past session: all in
        // ./plan.ts weekStartPriceRequest (pure, tested). Never an ask or a bid alone.
        const priced = await fetchWeekPrices(weekStartPriceRequest({
          symbols: symbolsToPrice,
          window: windowPlan,
          sessions: marketCalendarSessions,
          attempt: retryAttempt,
          maxAttempts: MAX_RETRIES,
          now: new Date(),
        }), ALPACA_KEY, ALPACA_SECRET);
        prices = priced.prices;
        older = olderCloses(priced.closeDates, marketCalendarSessions, windowPlan.openSessionDate);
        console.log(`League ${leagueId} week ${currentWeek} open prices: ${describeWeekPrices(priced)}`);
      } else if (ALPACA_KEY && ALPACA_SECRET && symbolsToPrice.size > 0) {
        // Any other schedule: the open of the first sip 1-minute bar at or after the
        // window's open, read from history at least 20 minutes after it; a thin stock
        // waits for its first trade (only that stock gets no row until then; its manager's
        // other stocks and the rest of the league are written) and falls to its previous
        // close only after the open session's 9:30 open + 10 min, further back once that
        // session is past (./plan.ts startCloseRange).
        // ../_shared/week-edge-price.ts.
        const priced = await fetchWeekEdgePrices({
          ...weekStartEdgeRequest({
            symbols: symbolsToPrice,
            window: windowPlan,
            sessions: marketCalendarSessions,
            now: edgeNow,
          }),
          prevClose: startCloseRange(marketCalendarSessions, windowPlan.openSessionDate, edgeNow),
        }, ALPACA_KEY, ALPACA_SECRET, fetch, edgeReads, { budget: edgeBudget });
        prices = priced.prices;
        edgeUnpriced = priced.unpriced;
        older = olderCloses(priced.closeDates, marketCalendarSessions, windowPlan.openSessionDate);
        console.log(`League ${leagueId} week ${currentWeek} open prices: ${describeWeekEdgePrices(priced)}`);
      }

      // 7. Build the snapshot rows for the missing positions.
      //    `regular` (unchanged): all-or-nothing over the LEAGUE (see ./plan.ts). A per-symbol
      //    price gap must NOT produce a partial write: that would read as "complete" to the
      //    coverage gate above AND to the downstream process-week-results batch-level
      //    `hasSnapshots`, silently corrupting scoring. So if ANY holding here is unpriced we
      //    write NOTHING for this league this run and let the retry re-attempt.
      //    Any other schedule: each STOCK is written when its price arrives (./plan.ts
      //    buildStockRows). Every priced position is written now; an unpriced one gets no row
      //    (never a NULL, never a stand-in) and is written by a later run, which finds it
      //    missing per position (above) and never rebuilds a row already written. A manager
      //    with some rows is not complete: the week-end baseline gate and the scorer both count
      //    per position against the holdings at the open, so neither closes nor scores them
      //    until the last stock is in.
      let snapshots: SnapshotRow[];
      let held: HeldManager[] = [];
      if (usesDailyBar(scheduleInForce)) {
        const built = buildPricedRows(leagueId, currentWeek, usersToWrite, prices);
        if (built.missingSymbols.length > 0) {
          // ABORT this league — write nothing; flag the run for a post-loop retry.
          // Other leagues this run are unaffected. A permanently-unpriceable symbol
          // (e.g. delisted) will exhaust retries and fall through to the downstream
          // per-user gate — the required backstop; this just makes it fire rarely.
          anyIncomplete = true;
          console.error(
            `ABORT league ${leagueId} week ${currentWeek}: no price for ` +
            `${built.missingSymbols.length} symbol(s) [${built.missingSymbols.join(', ')}] — ` +
            `refusing partial snapshot, will retry.`
          );
          results.push({
            leagueId,
            week: currentWeek,
            users: userIds.size,
            snapshots: 0,
            incomplete: true,
            missingSymbols: built.missingSymbols,
          });
          continue;
        }
        snapshots = built.rows;
      } else {
        const built = buildStockRows(leagueId, currentWeek, usersToWrite, prices, edgeUnpriced);
        snapshots = built.rows;
        held = built.held;
      }

      // 8. Write the rows built above, INSERT-ONLY (ON CONFLICT DO NOTHING on the unique
      //    (league_id, user_id, week_number, symbol)). Every path here writes only positions
      //    with no row yet, so outside a race this is a plain insert. In a race (a firing
      //    overlapping a retry, both reading a position as missing) the FIRST writer's price
      //    stands and a later one never overwrites it (e.g. a later bar replacing the first
      //    trade): a heal never rewrites an existing row. (Under `regular` there is always a
      //    row here; off it, every stock may be waiting, and then nothing is written.)
      if (snapshots.length > 0) {
        const { error: upsertErr } = await supabase
          .from('week_snapshots')
          .upsert(snapshots, { onConflict: 'league_id,user_id,week_number,symbol', ignoreDuplicates: true });

        if (upsertErr) {
          // A failed write leaves the league incomplete — treat like an abort so the
          // retry re-attempts rather than reporting a false success.
          anyIncomplete = true;
          console.error(`Failed to upsert snapshots for league ${leagueId}:`, upsertErr);
          results.push({ leagueId, week: currentWeek, users: userIds.size, snapshots: 0, writeError: true });
          continue;
        }
        totalSnapshots += snapshots.length;
        // Named in this run's report only once written. A later run the same day can replace the
        // status row (../_shared/job-status.ts); the log line stays.
        for (const s of snapshots) if (older[s.symbol]) olderWritten[s.symbol] = older[s.symbol];
      }

      // Off `regular`: managers with a stock still unwritten. The league-week's baseline is NOT
      // complete, so it is never reported as written in full; the next firing's per-position gate
      // finds exactly those stocks still without rows and writes only them.
      const deadlineMs = weekStartEdgeDeadlineMs(windowPlan, marketCalendarSessions);
      const verdict = heldVerdict(held, deadlineMs);
      if (verdict !== 'none') {
        const heldSymbols = [...new Set(held.flatMap((h) => h.missingSymbols))];
        // Managers waiting on a first trade are counted (and named in the status) whatever the
        // league's verdict; only the verdict decides whether the run is failing.
        const waitingHere = Number.isFinite(deadlineMs) ? held.filter((h) => h.waiting).length : 0;
        if (waitingHere > 0) {
          waiting.managers += waitingHere;
          waiting.leagueWeeks++;
          waiting.untilMs = Math.max(waiting.untilMs, deadlineMs);
        }
        if (verdict === 'waiting') {
          console.log(
            `League ${leagueId} week ${currentWeek}: ${snapshots.length} row(s) written; ` +
            `${held.length} manager(s) have stock(s) WAITING for a first trade [${heldSymbols.join(', ')}] — no row for those yet, ` +
            `not a failure, a later run writes them.`
          );
        } else {
          anyIncomplete = true;
          console.error(
            `INCOMPLETE league ${leagueId} week ${currentWeek}: ${snapshots.length} row(s) written; ` +
            `${held.length} manager(s) with no price for [${heldSymbols.join(', ')}] ` +
            `(${heldSymbols.map((sym) => `${sym}:${edgeUnpriced.get(sym) ?? 'unpriced'}`).join(', ')}) — will retry.`
          );
        }
        results.push({
          leagueId,
          week: currentWeek,
          users: userIds.size,
          snapshots: snapshots.length,
          incomplete: true,
          ...(verdict === 'waiting' ? { waiting: true } : {}),
          heldUsers: held.length,
          missingSymbols: heldSymbols,
        });
        continue;
      }

      // The baseline is now complete for every position held at the open: usersToWrite was
      // every missing position, and every one of them was written (under `regular`
      // buildPricedRows' league-wide hold; off it, the held branch above `continue`s while ANY
      // stock is unwritten). The only "baseline complete" mark is this point, and the rows
      // themselves (S9 rows-only: no marker column; week-end gates on the rows per position,
      // ../_shared/baseline.ts). So the complete result below is reached only when every
      // position is written.

      console.log(`Snapshotted ${snapshots.length} rows for ${usersToWrite.size} participant(s) in league ${leagueId} week ${currentWeek}`);
      results.push({ leagueId, week: currentWeek, users: userIds.size, snapshots: snapshots.length });
    }

    console.log(`Total snapshots created: ${totalSnapshots}`);

    // The run's budget bound: stocks were left unread or leagues not started, so work remains. Never a clean
    // success (the leagues holding them already aborted above; this also says so by name).
    const budgetNote = edgeBudgetNote(edgeBudget);
    if (budgetNote) {
      anyIncomplete = true;
      console.error(`snapshot-week-start: ${budgetNote}`);
    }
    // A batch read that distrusted itself fell to single reads: not a failure, but said in the
    // status (on success too), so a reply shape that is distrusted on every run is seen.
    const distrustNote = usesDailyBar(scheduleInForce) ? null : edgeDistrustNote(edgeBudget);
    if (distrustNote) console.warn(`snapshot-week-start: ${distrustNote}`);
    // Off `regular`, what waits for a first trade is named on every ending (null under `regular`).
    const waitNote = waitingNote(waiting);
    const olderNote = olderCloseNote(olderWritten);
    if (olderNote) console.warn(`snapshot-week-start: ${olderNote}`);
    const readNotes = [budgetNote, distrustNote, olderNote].filter(Boolean).map((n) => `; ${n}`).join('');
    const runNotes = readNotes + (waitNote ? `; ${waitNote}` : '');
    // Under `regular` the body is exactly as before; otherwise it carries the run's edge read budget.
    const budgetBody = usesDailyBar(scheduleInForce) ? {} : { edgeReadBudget: describeEdgeBudget(edgeBudget) };

    // If any league was ABORTED for a missing price, schedule a retry (self-heal)
    // instead of reporting success. Same retry path the catch block uses, but
    // reached WITHOUT throwing — so leagues that snapshotted this run are
    // preserved and only the incomplete ones are re-attempted (the coverage gate
    // skips the complete ones on the next pass).
    if (anyIncomplete) {
      if (retryAttempt < MAX_RETRIES) {
        console.log(`One or more leagues incomplete (missing prices or failed reads); scheduling retry ${retryAttempt + 1}`);
        const scheduled = await scheduleRetry(supabase, JOB_NAME, retryAttempt + 1);
        return {
          outcome: {
            status: scheduled ? 'retrying' : 'failed', attempt: retryAttempt,
            message: (scheduled ? 'Incomplete: missing prices or failed reads for some leagues' : 'retry could not be scheduled') + runNotes,
          },
          response: json({
            message: 'Snapshot incomplete — retry scheduled',
            totalSnapshots,
            results,
            retryScheduled: true,
            attempt: retryAttempt,
            ...budgetBody,
            ...waitingBody(waiting),
          }),
        };
      }
      // Retries exhausted with leagues still incomplete — almost certainly a
      // permanently-unpriceable (e.g. delisted) symbol. Give up on those leagues;
      // the downstream per-user gate is the backstop. Report failed for ops
      // visibility, but do NOT throw (the leagues that snapshotted are valid).
      console.error(`Max retries (${MAX_RETRIES}) reached; some leagues still incomplete (likely unpriceable/delisted symbols).`);
      return {
        outcome: { status: 'failed', attempt: retryAttempt, message: 'Incomplete: league-weeks still refused or incomplete after this run; see results' + runNotes },
        response: json({
          message: 'Snapshot incomplete after max retries',
          totalSnapshots,
          results,
          incomplete: true,
          ...budgetBody,
          ...waitingBody(waiting),
        }, 500),
      };
    }

    // Off `regular`: nothing failed, but managers WAIT for a first trade before the deadline.
    // A finished run (./waiting.ts): `success` with its real work count, HTTP 200, NO retry
    // scheduled (a later firing writes them: the coverage gate finds them still without rows).
    // Never `retrying` (no retry is scheduled) and never `failed` (nothing failed).
    if (waitNote) {
      console.log(`snapshot-week-start: ${waitNote}`);
      return {
        outcome: { status: 'success', attempt: retryAttempt, work: totalSnapshots, message: `${waitNote}; ${weekRunSummary('open', tally)}${readNotes}` },
        response: json({
          message: 'Snapshot written for every manager not waiting; the rest wait for a first trade',
          totalSnapshots,
          results,
          ...budgetBody,
          ...waitingBody(waiting),
        }),
      };
    }

    // Terminal success. work = snapshots written; a run that wrote none is a no-op
    // the same-day rule will not let overwrite an earlier run's evidence.
    return {
      outcome: { status: 'success', attempt: retryAttempt, work: totalSnapshots, message: weekRunSummary('open', tally) + runNotes },
      response: json({
        message: 'Snapshot complete',
        totalSnapshots,
        results,
        ...budgetBody,
      }),
    };

    },
  });
});

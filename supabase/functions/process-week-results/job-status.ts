/**
 * cron_job_status messages for process-week-results, and the re-export of its
 * writer primitive (now in ../_shared/job-status-io.ts), so the write's failure
 * handling stays pinned by hermetic tests (see job-status.test.ts). No Deno APIs;
 * the client is passed in, so a stub stands in for supabase-js.
 *
 * Two contracts, both learned the hard way (CLAUDE.md "Success signals"):
 *
 * 1. supabase-js resolves `.upsert()` to { data, error } and does NOT throw on
 *    a Postgres error (#5). The previous writer awaited the upsert and
 *    discarded the result, so a rejected write (e.g. a status value outside
 *    the CHECK constraint) was invisible. We destructure and check `error`;
 *    the try/catch only covers transport failures.
 *
 * 2. The status write is ops telemetry, not part of the scoring result. It
 *    NEVER throws — a failed write is logged and reported via the boolean
 *    return, and the caller's HTTP response is unchanged. A throw here would
 *    have turned the no-pending 200 into the catch block's 500, or recursed
 *    into a second failed status write.
 */

// The raw upsert primitive and its types live in _shared/job-status-io.ts (shared
// with the other cron handlers); re-exported so this module's tests, which pin the
// writer's failure handling, keep importing from here. The handler itself writes
// through writeJobStatus + runJob (index.ts), which add the same-day overwrite rule.
//
// There is no distinct "nothing to do" status in the CHECK constraint; the
// no-pending path writes 'success' and says so in the message (see
// noPendingMessage / scoredMessage).
export { updateJobStatus } from '../_shared/job-status-io.ts';
export type { JobStatus, JobStatusClient } from '../_shared/job-status-io.ts';

/**
 * Suffix for season transitions (playoff start / non-playoff completion) that
 * were refused. Every refusal writes nothing, so the heal pass retries it next
 * run. Empty when there were none, so a clean run's message is unchanged. The run
 * ends 'failed' when there were any (index.ts, rule J2).
 */
function transitionsSuffix(transitionsRefused: number): string {
  return transitionsRefused > 0
    ? `; ${transitionsRefused} season transitions refused (see skipped[]; retried next run)`
    : '';
}

/** Suffix for season steps an earlier run was refused and this run finished. Empty when there were none. */
function healedSuffix(stepsHealed: number): string {
  return stepsHealed > 0 ? `; ${stepsHealed} season steps finished that an earlier run could not` : '';
}

/**
 * Suffix for league-weeks refused because the week has not closed under the
 * schedule in force (./week-closed.ts). Said apart from the eligibility refusals:
 * "not yet due" is a different answer from "could not be scored". Empty when
 * there were none, so a run's message is unchanged.
 */
function notClosedSuffix(weeksNotClosed: number, weeksCloseUnknown: number, calendarReadFailed: boolean): string {
  return (calendarReadFailed
    ? '; trading calendar read FAILED: only weeks certainly over could be scored, retried next run'
    : '') + (weeksNotClosed > 0
    ? `; ${weeksNotClosed} league-weeks not scored: the week has not closed, retried next run`
    : '') + (weeksCloseUnknown > 0
    ? `; ${weeksCloseUnknown} league-weeks not scored: the week's close could not be read, retried next run`
    : '');
}

/**
 * Suffix for leagues whose league_standings could not be brought up to their scored games
 * (./standings-sync.ts). The run ends 'failed' when there were any, and the next run repairs them.
 */
export function standingsSuffix(standingsBehind: number): string {
  return standingsBehind > 0
    ? `; standings NOT up to date, ${standingsBehind} failed (see skipped[]; repaired next run)`
    : '';
}

/** Suffix for matchups decided whose result could not be written. They stay pending; the run ends 'failed'. */
export function unsavedSuffix(resultsUnsaved: number): string {
  return resultsUnsaved > 0
    ? `; ${resultsUnsaved} matchup results could not be saved (left pending, retried next run)`
    : '';
}

/** Summary for the common weekly path: the run completed with nothing to score. */
export function noPendingMessage(transitionsRefused = 0, stepsHealed = 0): string {
  return 'processed 0 matchups: no pending matchups' + healedSuffix(stepsHealed) + transitionsSuffix(transitionsRefused);
}

/**
 * Summary for a run that reached scoring. `refusedCount` is the number of
 * eligibility refusals in the handler's skipped[] — whole league-weeks (batch guards) and single matchups
 * (per-matchup guard) refused by the eligibility guards, left pending. A run
 * with a nonzero refused count ends 'failed' (index.ts), with both counts here
 * (CLAUDE.md "Success signals" #4).
 */
export function scoredMessage(
  processedCount: number, refusedCount: number, transitionsRefused = 0,
  weeksNotClosed = 0, weeksCloseUnknown = 0, calendarReadFailed = false, stepsHealed = 0,
): string {
  return `processed ${processedCount} matchups; ${refusedCount} refused by eligibility guards (batches or matchups, left pending)` +
    healedSuffix(stepsHealed) + transitionsSuffix(transitionsRefused) + notClosedSuffix(weeksNotClosed, weeksCloseUnknown, calendarReadFailed);
}

/**
 * Suffix for snapshot-less managers refused because the schedule in force could
 * not be read (Guard 3c, ./scoring-eligibility.ts fallbackRefusedBySchedule). The
 * scorer learns the schedule from public.trading_calendar_windows() (the `schedule`
 * column, read with market_calendar_coverage in ../_shared/trading-calendar.ts
 * fetchTradingCalendar). Without it the code cannot know whether the latest-price
 * fallback is allowed, so those managers are refused, never scored; the run is
 * 'failed' and the next run with a working read scores them. Empty when none.
 */
/**
 * The schedule could not be read (the calendar read failed, or it named no schedule in force) but no
 * snapshot-less manager was refused for it, so scheduleReadSuffix says nothing. The run still fails:
 * an unreadable schedule is never a clean success (review of #762). A failed calendar read is already
 * named by scoredMessage; this names a calendar that was read but carried no schedule.
 */
export function scheduleMissingSuffix(scheduleMissing: boolean, readFailed: boolean, refusedManagers: number): string {
  if (!scheduleMissing || readFailed || refusedManagers > 0) return '';
  return '; schedule read FAILED (public.trading_calendar_windows: no schedule in force)';
}

export function scheduleReadSuffix(refusedManagers: number, readFailed: boolean): string {
  if (refusedManagers <= 0) return '';
  const why = readFailed ? 'the read failed' : 'no schedule in force';
  return `; schedule read FAILED (public.trading_calendar_windows: ${why}): ${refusedManagers} snapshot-less ` +
    `manager(s) refused, not scored from a latest price; their matchups stay pending and the next run with a working read scores them`;
}

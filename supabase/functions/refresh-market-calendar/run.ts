/**
 * refresh-market-calendar run.ts — the handler's decision logic with its I/O
 * injected, so every exit path can be tested hermetically (run.test.ts) instead of
 * only by reading index.ts as text. No Deno APIs, no network, no DB.
 *
 * Every path returns a JobRun: an HTTP result AND the terminal cron_job_status
 * outcome, which _shared/run-job.ts writes exactly once. There is no path that
 * produces a response without one.
 *
 * Why this job gets a status row at all: the snapshot jobs abort every league whose
 * week needs the calendar when coverage is stale (week-window.ts), so a refresh
 * that silently stops is a scoring outage a week later. Its cadence is daily, so
 * the one-row-per-day table fits it (unlike enrich-symbols' 144 runs a day).
 *
 * The outcome message is the reason code the response already carries, so a
 * monitoring query on cron_job_status reads the same word as net._http_response.
 */

import { planCalendarUpdate, REFUSED_LIST_CAP } from './plan.ts';
import type { JobRun } from '../_shared/run-job.ts';
import type { CalendarSession, PriorState } from './plan.ts';

export type FetchCalendarResult =
  | { ok: true; raw: unknown }
  | { ok: false; reason: 'alpaca_fetch_failed'; status: number }
  | { ok: false; reason: 'alpaca_fetch_error' };

/**
 * What the calendar holds BEFORE this run writes. A failed read is its own result,
 * never an empty `existingDates`: "I could not look" must not read as "nothing is
 * there to lose".
 */
/** Why a read was refused, so the status row alone says which check fired. */
export type ExistingReadCause =
  | 'calendar_error' | 'calendar_shape' | 'calendar_limit' | 'calendar_count' | 'calendar_row'
  | 'coverage_error' | 'coverage_rows' | 'coverage_value' | 'coverage_missing';

export type ReadExistingResult =
  | ({ ok: true } & Pick<PriorState, 'existingDates' | 'coverage'>)
  | { ok: false; reason: 'existing_read_failed'; cause: ExistingReadCause };

/**
 * Explicit page size for the existing-rows read. The window holds ~150 sessions in 210
 * days, so this sits far above it: a read that comes back with this many rows has been
 * CUT OFF and is a failure, never a smaller set.
 */
export const EXISTING_READ_LIMIT = 1000;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The shape of a supabase-js select result: it resolves { data, error, count }, it does not throw. */
export interface RawRead {
  data: unknown;
  error: unknown;
  count?: number | null;
}

/**
 * Turns the two raw reads into a ReadExistingResult, or a FAILED read. The guards compare
 * the response against what exists, so a SHORT read would make session_removed fail OPEN
 * (a day that is really there looks absent from the set) and session_added fail closed.
 * Hence every way a read can be short or wrong is a failure that applies nothing:
 *  - an error (supabase-js returns data:null with it, so check both);
 *  - a body that is not an array, or a row without a real session_date;
 *  - as many rows as the explicit limit (cut off);
 *  - a count (count:'exact') that is missing or differs from the rows returned, which also
 *    catches a server-side max-rows below our limit;
 *  - a coverage read that errors, is not an array, holds more than one row (the table is
 *    one constant-TRUE-id row) or holds non-date values. NO coverage row AND no stored
 *    rows on a CLEAN read is a first-ever run; a coverage read error is never that, and
 *    stored rows with no coverage row is refused (coverage_missing).
 */
export function interpretExistingRead(
  cal: RawRead,
  cov: RawRead,
  limit: number = EXISTING_READ_LIMIT,
): ReadExistingResult {
  const fail = (cause: ExistingReadCause): ReadExistingResult => ({ ok: false, reason: 'existing_read_failed', cause });
  if (cal.error) return fail('calendar_error');
  if (!Array.isArray(cal.data)) return fail('calendar_shape');
  if (cal.data.length >= limit) return fail('calendar_limit');
  // Strict: a null or missing count (no proof of completeness) never equals a length.
  if (cal.count !== cal.data.length) return fail('calendar_count');
  const existingDates: string[] = [];
  for (const r of cal.data as Array<{ session_date?: unknown }>) {
    if (typeof r?.session_date !== 'string' || !ISO_DATE.test(r.session_date)) return fail('calendar_row');
    existingDates.push(r.session_date);
  }
  if (cov.error) return fail('coverage_error');
  if (!Array.isArray(cov.data) || cov.data.length > 1) return fail('coverage_rows');
  if (cov.data.length === 0) {
    // A first-ever run has NO rows either. Stored rows with no coverage row is an
    // inconsistent calendar (someone deleted the coverage row alone): reading it as
    // "first-ever" would make every day "newly covered" and silently switch off
    // session_added and the gap guard across the whole lookback. Recovery is a
    // deliberate human step: empty the in-window rows too (then it IS first-ever).
    if (existingDates.length > 0) return fail('coverage_missing');
    return { ok: true, existingDates, coverage: null };
  }
  const row = cov.data[0] as { covered_from?: unknown; covered_through?: unknown };
  if (
    typeof row?.covered_from !== 'string' || !ISO_DATE.test(row.covered_from) ||
    typeof row?.covered_through !== 'string' || !ISO_DATE.test(row.covered_through)
  ) return fail('coverage_value');
  return { ok: true, existingDates, coverage: { from: row.covered_from, through: row.covered_through } };
}

export interface CalendarRunDeps {
  fetchCalendar(fromIso: string, throughIso: string): Promise<FetchCalendarResult>;
  /** supabase-js resolves a select to { data, error }; the caller checks error and row caps. */
  readExisting(fromIso: string, throughIso: string): Promise<ReadExistingResult>;
  /** supabase-js resolves an rpc to { error }; it does not throw on a Postgres error. */
  applyCalendar(
    fromIso: string,
    throughIso: string,
    sessions: CalendarSession[],
  ): Promise<{ error: { message?: string } | null }>;
}

export interface HttpResult {
  status: number;
  body: Record<string, unknown>;
}

const ATTEMPT = 1;
/** Closed weekdays named in the success message; the rest are counted. */
const CLOSED_ADDED_NAMED = 10;
/** Refused dates named in the failed status message; the rest are counted. */
const REFUSED_NAMED = 10;

function failed(reason: string, http: HttpResult): JobRun<HttpResult> {
  return { outcome: { status: 'failed', attempt: ATTEMPT, message: reason }, response: http };
}

export async function runCalendarRefresh(
  deps: CalendarRunDeps,
  fromIso: string,
  throughIso: string,
): Promise<JobRun<HttpResult>> {
  const fetched = await deps.fetchCalendar(fromIso, throughIso);
  if (!fetched.ok) {
    // A fetch failure is NOT "the calendar has no sessions" (CLAUDE.md "success
    // signals" #1): it must never reach planCalendarUpdate as an empty array.
    return fetched.reason === 'alpaca_fetch_failed'
      ? failed(`alpaca_fetch_failed status=${fetched.status}`, {
        status: 502,
        body: { ok: false, reason: 'alpaca_fetch_failed', status: fetched.status },
      })
      : failed('alpaca_fetch_error', { status: 502, body: { ok: false, reason: 'alpaca_fetch_error' } });
  }

  const prior = await deps.readExisting(fromIso, throughIso);
  if (!prior.ok) {
    // NEVER fall through with an empty set: a failed read would turn every guard
    // that compares against what exists into a no-op.
    console.error('Calendar existing-rows read failed; applying nothing');
    return failed(`existing_read_failed:${prior.cause}`, {
      status: 500,
      body: { ok: false, reason: 'existing_read_failed', cause: prior.cause },
    });
  }

  const plan = planCalendarUpdate(fetched.raw, fromIso, throughIso, {
    existingDates: prior.existingDates,
    coverage: prior.coverage,
  });
  if (!plan.ok) {
    if (plan.refused && plan.refused.length > 0) {
      // A refused batch (not a regular session, a weekend row, a removed or
      // missing day). LOUD by construction: every refused
      // day is logged, the terminal status is 'failed' (never 'success' with a
      // refusal tucked in a field), and applyCalendar is never reached — so every
      // existing market_calendar row and the coverage row stay untouched. See the
      // "WHY THE WHOLE BATCH" note in plan.ts.
      const shape = (r: { date: string; open?: string; close?: string }) =>
        r.open !== undefined ? `${r.date} ${r.open}-${r.close}` : r.date;
      for (const r of plan.refused.slice(0, REFUSED_LIST_CAP)) {
        console.error(`Calendar REFUSED (${plan.reason}): ${shape(r)}`);
      }
      if (plan.refused.length > REFUSED_LIST_CAP) {
        console.error(`Calendar REFUSED (${plan.reason}) ${plan.refused.length - REFUSED_LIST_CAP} more days (${plan.refused.length} in all)`);
      }
      const first = plan.refused[0];
      // Acting on a refusal means naming every date, and the status row outlives the
      // response and the logs, so the first REFUSED_NAMED dates ride in the message.
      const dates = plan.refused.length > 1
        ? ` dates=${plan.refused.slice(0, REFUSED_NAMED).map((r) => r.date).join(',')}` +
          (plan.refused.length > REFUSED_NAMED ? ` (+${plan.refused.length - REFUSED_NAMED} more)` : '')
        : '';
      return failed(
        `${plan.reason} days=${plan.refused.length} first=${first.open !== undefined ? shape(first) : first.date}${dates}`,
        {
          status: 502,
          body: {
            ok: false,
            reason: plan.reason,
            refused_count: plan.refused.length,
            refused: plan.refused.slice(0, REFUSED_LIST_CAP),
          },
        },
      );
    }
    console.error(`Calendar plan rejected: ${plan.reason}`);
    return failed(plan.reason, { status: 502, body: { ok: false, reason: plan.reason } });
  }

  const { error } = await deps.applyCalendar(fromIso, throughIso, plan.sessions);
  if (error) {
    console.error('apply_market_calendar failed:', error);
    return failed('apply_failed', {
      status: 500,
      body: { ok: false, reason: 'apply_failed' }, // error text stays in the log, not the body
    });
  }

  // A newly covered weekday with no session was accepted as the supplier's holiday.
  // It is NAMED, so a person reading the status row can see what just became a
  // closed day; with none, the message is exactly what it always was.
  const added = plan.closedWeekdaysAdded;
  const note = added.length === 0
    ? ''
    : `; closed weekdays added: ${added.slice(0, CLOSED_ADDED_NAMED).join(', ')}` +
      (added.length > CLOSED_ADDED_NAMED ? ` (+${added.length - CLOSED_ADDED_NAMED} more)` : '');
  return {
    outcome: {
      status: 'success',
      attempt: ATTEMPT,
      work: plan.sessions.length,
      message: `sessions ${fromIso}..${throughIso}${note}`,
    },
    response: {
      status: 200,
      body: {
        ok: true, from: fromIso, through: throughIso, sessions: plan.sessions.length,
        closed_weekdays_added: added,
      },
    },
  };
}

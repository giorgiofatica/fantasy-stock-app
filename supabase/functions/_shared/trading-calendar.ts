/**
 * The ONE read of the trading calendar for the weekly jobs (snapshot-week-start,
 * snapshot-week-end, process-week-results): every trading day with its regular
 * session AND its trading window under the schedule in force, plus coverage.
 *
 * Trading-hours switch, pull request 3 (build spec
 * docs/plans/2026-12-02-market-hours-switch-build-spec.md section 4a). The window
 * comes from public.trading_calendar_windows() (20261220000000), which is
 * market_calendar joined row by row to public.trading_window_bounds(day): the same
 * function the trade gate's trading_window_status is built on. So the scored week
 * and the trade gate read one window, and there is no TypeScript copy of the
 * schedule to fall out of step with it. One statement, so the sessions and their
 * windows are one consistent snapshot (a calendar refresh between two reads cannot
 * pair a day with another read's window).
 *
 * Fail closed (CLAUDE.md "success signals"): a resolved `{ error }`, a null body,
 * a truncated read (PostgREST max-rows), or an unparseable row is an ERROR, never
 * "no trading days". A day whose window SQL could not judge comes back with null
 * bounds and stays null here: weekCut refuses that week ('no_window').
 */
import type { CalendarSession, Coverage, TradingWindow } from './week-window.ts';

export interface TradingCalendar {
  sessions: CalendarSession[];
  windows: TradingWindow[];
  coverage: Coverage | null;
  /** The schedule in force when the windows were drawn (same statement); null when none could be read. */
  schedule: string | null;
}

/** One row of public.trading_calendar_windows(), as PostgREST returns it. */
export interface TradingCalendarRow {
  session_date: string;
  open_et: string;
  close_et: string;
  opens_at: string | null;
  closes_at: string | null;
  schedule: string | null;
}

function parseInstant(v: string | null, what: string): Date | null {
  if (v === null || v === undefined) return null;
  const ms = Date.parse(v);
  if (!Number.isFinite(ms)) throw new Error(`trading_calendar_windows: unparseable ${what} ${JSON.stringify(v)}`);
  return new Date(ms);
}

/**
 * Rows → sessions + windows. PURE. Throws on a malformed row (the caller turns it
 * into the read's error), so a bad row can never read as a missing day.
 */
export function parseTradingCalendarRows(rows: ReadonlyArray<TradingCalendarRow>): {
  sessions: CalendarSession[];
  windows: TradingWindow[];
  schedule: string | null;
} {
  const sessions: CalendarSession[] = [];
  const windows: TradingWindow[] = [];
  const schedule = rows.length > 0 ? rows[0].schedule ?? null : null;
  for (const r of rows) {
    // One statement reads one in-force row, so every row names the same schedule.
    if ((r.schedule ?? null) !== schedule) {
      throw new Error(`trading_calendar_windows: rows name different schedules (${JSON.stringify(schedule)}, ${JSON.stringify(r.schedule)})`);
    }
    if (schedule !== null && typeof schedule !== 'string') {
      throw new Error(`trading_calendar_windows: bad schedule ${JSON.stringify(schedule)}`);
    }
    if (typeof r.session_date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(r.session_date)) {
      throw new Error(`trading_calendar_windows: bad session_date ${JSON.stringify(r.session_date)}`);
    }
    if (typeof r.open_et !== 'string' || typeof r.close_et !== 'string') {
      throw new Error(`trading_calendar_windows: bad session times on ${r.session_date}`);
    }
    sessions.push({
      sessionDate: r.session_date,
      openEt: r.open_et.slice(0, 5), // Postgres TIME 'HH:MM:SS' -> 'HH:MM'
      closeEt: r.close_et.slice(0, 5),
    });
    windows.push({
      tradingDay: r.session_date,
      opensAt: parseInstant(r.opens_at, `opens_at on ${r.session_date}`),
      closesAt: parseInstant(r.closes_at, `closes_at on ${r.session_date}`),
    });
  }
  return { sessions, windows, schedule };
}

// deno-lint-ignore no-explicit-any
type Client = any;

/**
 * Read the calendar once per run. Never throws: the error comes back in `error`,
 * and with it sessions/windows are empty and coverage null.
 */
export async function fetchTradingCalendar(
  supabase: Client,
): Promise<TradingCalendar & { error: unknown }> {
  const empty = { sessions: [], windows: [], coverage: null, schedule: null };
  try {
    const [rowsRes, coverageRes] = await Promise.all([
      supabase.rpc('trading_calendar_windows', {}, { count: 'exact' }),
      supabase.from('market_calendar_coverage').select('covered_from, covered_through').maybeSingle(),
    ]);
    if (rowsRes.error || coverageRes.error) {
      return { ...empty, error: rowsRes.error ?? coverageRes.error };
    }
    if (!Array.isArray(rowsRes.data)) {
      return { ...empty, error: new Error('trading_calendar_windows returned no rows array') };
    }
    // A truncated calendar would silently mis-cut the week (PostgREST max-rows): refuse.
    if (typeof rowsRes.count === 'number' && rowsRes.data.length < rowsRes.count) {
      return { ...empty, error: new Error(`trading_calendar_windows read truncated: ${rowsRes.data.length} of ${rowsRes.count}`) };
    }
    const { sessions, windows, schedule } = parseTradingCalendarRows(rowsRes.data as TradingCalendarRow[]);
    const coverage: Coverage | null = coverageRes.data
      ? { from: coverageRes.data.covered_from, through: coverageRes.data.covered_through }
      : null;
    return { sessions, windows, coverage, schedule, error: null };
  } catch (e) {
    return { ...empty, error: e };
  }
}

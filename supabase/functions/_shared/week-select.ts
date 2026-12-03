/**
 * Pure week selection and instant comparison for the snapshot jobs
 * (snapshot-week-start / snapshot-week-end).
 *
 * S8 — THE DEFECT: both jobs keyed their work on leagues.current_week. current_week
 * advances only when EVERY matchup in the week is scored (process-week-results).
 * So one refused matchup in week N meant the next Monday snapshotted week N again
 * (already end-priced, skipped), and week N+1 never got a baseline. The fix:
 * choose the week from the matchups' own windows and the calendar, independent of
 * current_week. A week is a target when its window has opened (week-start) or
 * closed (week-end) — the window functions decide; this module only filters and
 * orders. A refused or unscored week N no longer blocks week N+1.
 *
 * Placeholder rows (playoff rounds whose team slots are not yet filled) carry a
 * NULL team1_user_id and are never a target. A round whose window has not opened
 * is 'not_due' and is excluded.
 *
 * Also here: instant comparisons. created_at arrives from PostgREST as a
 * timestamptz string whose text form varies ('+00:00' vs 'Z', trailing-zero-trimmed
 * fractions). Comparing those as strings against toISOString() is only correct when
 * the formats happen to line up, so these compare parsed epoch milliseconds, and
 * an unparseable instant THROWS (fail closed) rather than being silently excluded.
 *
 * Pure: no DB, no network. See week-select.test.ts.
 */

import { weekWindow } from './schedule.ts';

export interface WeekMatchupRow {
  league_id?: string;
  week_number: number;
  team1_user_id: string | null;
  /** Set by process-week-results when the matchup is scored. Null = unscored. */
  team1_gain?: number | string | null;
  week_start: string;
  week_end: string;
  created_at: string;
}

/**
 * A league-week is WHOLLY SCORED when every real (non-placeholder) matchup in it has a
 * team1_gain. A wholly scored week is history: the snapshot jobs skip it. A PARTLY
 * scored week stays a target, so its unscored matchups can still be healed. Revisiting it is what made old
 * weeks refuse 'no_coverage' forever once calendar coverage moved on (B1).
 */
export function isScoredWeek(rows: ReadonlyArray<Pick<WeekMatchupRow, 'team1_user_id' | 'team1_gain'>>): boolean {
  const real = rows.filter((r) => r.team1_user_id);
  return real.length > 0 && real.every((r) => r.team1_gain != null);
}

export type WindowPlanAction = 'not_due' | 'refuse' | 'proceed';

/**
 * Parse an instant or throw. Used for every created_at / window comparison so an
 * unreadable value fails the run instead of silently changing which trades count.
 */
export function instantMs(iso: string): number {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) throw new Error(`unparseable instant: ${JSON.stringify(iso)}`);
  return ms;
}

/**
 * The league-week's STORED window (matchups.week_start / week_end) is the cut, by
 * instant. An unparseable stored value is NOT a match (fail closed).
 *
 * Why it matters (trading-hours switch, pull request 3; audit S12): the stored
 * window is rewritten to the cut only before a league-week's first snapshot
 * (snapshot-week-start/plan.ts `rewrite`). If the cut moves after that (the schedule
 * in force changed under a snapshotted week, or the calendar was corrected), every
 * reader of the stored window (process-week-results' in-week trades,
 * get_home_league, the app) would measure the week one way while a snapshot job
 * writing NOW would measure it another. The snapshot jobs therefore refuse to WRITE
 * into a league-week whose stored window is not the cut, loudly, so a person
 * decides; a league-week that is already complete is left alone (nothing to write).
 */
export function storedWindowMatches(storedStartIso: string, storedEndIso: string, open: Date, close: Date): boolean {
  const s = Date.parse(storedStartIso), e = Date.parse(storedEndIso);
  return Number.isFinite(s) && Number.isFinite(e) && s === open.getTime() && e === close.getTime();
}

/**
 * The stored window is the NOMINAL one written at draft completion and by the
 * season transition (_shared/schedule.ts weekWindow: Tuesday 14:30Z .. Friday
 * 21:00Z). It was never a cut, so it cannot have "moved": a nominal window with
 * rows under it is a week snapshotted before the single-cut fix, or one whose week
 * start never ran (only the week end wrote rows). main heals those, and so do we.
 */
export function storedWindowIsNominal(storedStartIso: string, storedEndIso: string): boolean {
  const s = Date.parse(storedStartIso), e = Date.parse(storedEndIso);
  if (!Number.isFinite(s) || !Number.isFinite(e)) return false;
  // weekWindow(base, 1) is the first Tuesday STRICTLY after base's UTC day, so the
  // day before the stored start gives back the stored start's own week.
  const w = weekWindow(new Date(s - 86_400_000), 1);
  return w.start.getTime() === s && w.end.getTime() === e;
}

/**
 * S12: a snapshot job must not write into this league-week. True when the stored
 * window is not the cut (storedWindowMatches), unless the schedule in force is
 * `regular` AND the stored window has the nominal instants (storedWindowIsNominal).
 *
 * WHY THE SCHEDULE, NOT THE TIMESTAMPS ALONE (review of #681): the nominal instants
 * can also be a REAL cut. A league drafted on a winter Monday after the open has the
 * regular cut Tuesday 09:30 EST .. Friday 16:00 EST = Tuesday 14:30Z .. Friday
 * 21:00Z, exactly the nominal window. So "nominal" cannot be read off the stored
 * instants. What can be known is the schedule in force (read in the same statement
 * as the windows, trading-calendar.ts). Under `regular`, a stored window with the
 * nominal instants is either the regular cut itself (then it matches) or a window
 * never rewritten, which main heals at the regular cut; while the regular cut is the
 * one the week was snapshotted under, both readings lead to the same action, so the
 * exemption reproduces main exactly. (One case it does not cover, unchanged from main:
 * under `regular`, a calendar correction that moves the cut of a week whose stored
 * real cut equals the nominal instants is healed at the new cut, not refused.) Under any other schedule
 * there is no exemption: every stored window that is not the cut is refused, so a
 * schedule change under a live week refuses loudly rather than splitting the week
 * (the snapshot jobs closing at the new cut while scoring reads the stored one).
 * `scheduleInForce` null (unreadable) gets no exemption either.
 */
export function storedWindowStale(
  storedStartIso: string, storedEndIso: string, open: Date, close: Date, scheduleInForce: string | null,
): boolean {
  if (storedWindowMatches(storedStartIso, storedEndIso, open, close)) return false;
  return !(scheduleInForce === 'regular' && storedWindowIsNominal(storedStartIso, storedEndIso));
}

/** created_at is strictly before the cut instant (epoch ms). */
export function instantBefore(iso: string, cutMs: number): boolean {
  return instantMs(iso) < cutMs;
}

/** created_at is at or before the cut instant (epoch ms). */
export function instantAtOrBefore(iso: string, cutMs: number): boolean {
  return instantMs(iso) <= cutMs;
}

/**
 * The week numbers to process for ONE league, ascending. `plan` is the job's own
 * window decision (planWeekWindow for week-start, planCloseWindow for week-end),
 * called once per week with that week's anchor, floor and stored window. Weeks
 * the window says are not yet due are dropped; 'proceed' and 'refuse' are kept,
 * so a refusal is still visible in the run's results rather than hidden.
 */
export function selectTargetWeeks(
  rows: ReadonlyArray<WeekMatchupRow>,
  plan: (anchor: Date, floor: Date | null, storedStart: string, storedEnd: string) => { action: WindowPlanAction },
): number[] {
  const byWeek = new Map<number, WeekMatchupRow[]>();
  for (const r of rows) {
    if (!r.team1_user_id) continue; // placeholder: round not yet populated
    const list = byWeek.get(r.week_number) ?? [];
    list.push(r);
    byWeek.set(r.week_number, list);
  }
  const targets: number[] = [];
  for (const week of [...byWeek.keys()].sort((a, b) => a - b)) {
    const weekRows = byWeek.get(week)!;
    // B1: a scored week is never a target, however old its window is.
    if (isScoredWeek(weekRows)) continue;
    const first = weekRows[0];
    const floorMs = Math.min(...weekRows.map((r) => instantMs(r.created_at)));
    const result = plan(
      new Date(instantMs(first.week_start)),
      Number.isFinite(floorMs) ? new Date(floorMs) : null,
      first.week_start,
      first.week_end,
    );
    if (result.action !== 'not_due') targets.push(week);
  }
  return targets;
}

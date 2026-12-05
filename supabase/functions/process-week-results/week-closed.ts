/**
 * Weekly scoring never runs before the week's close under the schedule in force.
 *
 * Trading-hours switch, pull request 3 (build spec section 4b). The scorer selects
 * matchups whose STORED week_end has passed. snapshot-week-start rewrites week_end
 * to the cut's close before a week's first snapshot, so normally the stored value
 * IS the close. But a stored window can be nominal (written at draft completion as
 * a fixed Friday 21:00Z; season-transition writes the same for playoffs) when the
 * week-start rewrite has not happened, and a fixed 21:00Z is BEFORE the week's
 * close under a schedule that closes Friday 20:00 ET (01:00Z in winter). A week-1
 * batch with no snapshots would then reach the snapshot-less fallback and score
 * early. So the scorer decides from the cut, not from the stored instant:
 *
 *   closed                 now >= the cut's close (weekCut over the windows
 *                          trading_window_bounds gives, anchored on week_start;
 *                          the floor does not move a close, so none is passed).
 *   week_not_closed        the cut says the close has not come. REFUSED: nothing
 *                          is written, the matchups stay pending, and the next
 *                          firing scores them once the close has passed.
 *   week_window_unknown    the cut cannot be read (no calendar, a refused week)
 *                          and the week is not CERTAINLY over (weekSurelyOverAt:
 *                          Saturday 00:00 ET after its Friday, which no window
 *                          can end after). Refused the same way. An old week past
 *                          calendar coverage is certainly over, so it is still
 *                          scored as it was before this guard existed.
 *
 * Under `regular` this guard never refuses a pending matchup: every stored
 * week_end is either the cut's close or the nominal Friday 21:00Z, which is at or
 * after any regular close of that week (16:00 ET is 21:00Z in winter and 20:00Z in
 * summer; a half day or a Friday holiday closes earlier). The PGlite test checks
 * that over every week of its fixture calendar.
 *
 * Pure: no DB. See week-closed.test.ts and supabase/tests/scored_week_window.pglite.test.ts.
 */
import { weekCut, weekSurelyOverAt, type Coverage, type TradingWindow } from '../_shared/week-window.ts';

export type WeekClosedDecision =
  | { closed: true; basis: 'cut' | 'surely_over' }
  | { closed: false; reason: 'week_not_closed'; closeAt: string }
  | { closed: false; reason: 'week_window_unknown'; detail: string };

export function decideWeekClosed(
  now: Date,
  weekStartIso: string | null | undefined,
  calendar: { windows: ReadonlyArray<TradingWindow>; coverage: Coverage | null } | null,
): WeekClosedDecision {
  const anchorMs = weekStartIso ? Date.parse(weekStartIso) : NaN;
  if (!Number.isFinite(anchorMs)) {
    return { closed: false, reason: 'week_window_unknown', detail: `unreadable week_start ${JSON.stringify(weekStartIso)}` };
  }
  const anchor = new Date(anchorMs);
  let detail = 'no trading calendar';
  if (calendar) {
    const cut = weekCut(anchor, null, calendar.windows, calendar.coverage);
    if (cut.ok) {
      return now.getTime() >= cut.close.getTime()
        ? { closed: true, basis: 'cut' }
        : { closed: false, reason: 'week_not_closed', closeAt: cut.close.toISOString() };
    }
    detail = `week window refused: ${cut.reason}`;
  }
  try {
    if (now.getTime() >= weekSurelyOverAt(anchor).getTime()) return { closed: true, basis: 'surely_over' };
  } catch (e) {
    detail = `${detail}; ${String(e)}`;
  }
  return { closed: false, reason: 'week_window_unknown', detail };
}

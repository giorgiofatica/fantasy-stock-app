/**
 * Which week Matchup's walkthrough page 1 talks about (hours plan, workstream 4, item 4): the week on screen (before the season,
 * week 1); before the draft there is no week 1, so the next ordinary week on the server's calendar. Pure.
 */
import { weekWindowLine } from '../shell/firstTimeTipPolicy';
import { formatLocalSpan } from '../time/localTime';
import { nextOrdinaryWeek, resolveWeekWindow, type MarketCalendarSession } from '../time/marketWeek';

/** A line, and whether it is only holding its place (drawn unseen) while the times are still being read. */
export interface HeldLine {
  text: string;
  held: boolean;
  /** The window the line prints, for the picture beside it (one calculation); null while held, or when the times cannot be read. */
  window: { weekStart: string; weekEnd: string } | null;
}

export function matchupWeekLine(input: {
  /** Any instant inside the week on screen; null before the draft. */
  anchor: string | null;
  calendar: readonly MarketCalendarSession[];
  now: Date;
  zone: string;
  loading: boolean;
}): HeldLine {
  const { anchor, calendar, now, zone, loading } = input;
  // Any two instants give a line of the same shape, so nothing jumps when the real one lands.
  if (loading) return { text: weekWindowLine(formatLocalSpan(now, now, zone)), held: true, window: null };
  const week = anchor ? resolveWeekWindow(anchor, calendar) : nextOrdinaryWeek(now, calendar);
  const start = week?.weekStart ?? null;
  const end = week?.weekEnd ?? null;
  const span = start && end ? formatLocalSpan(start, end, zone) : null;
  return { text: weekWindowLine(span), held: false, window: span && start && end ? { weekStart: start, weekEnd: end } : null };
}

/** A held line keeps its height and is neither seen nor spoken: the Text props that say so. */
export function heldLineProps(held: boolean) {
  return held
    ? { style: { opacity: 0 }, accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' as const }
    : { style: undefined, accessibilityElementsHidden: false, importantForAccessibility: 'auto' as const };
}

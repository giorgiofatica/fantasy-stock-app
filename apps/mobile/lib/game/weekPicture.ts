/**
 * The Matchup walkthrough's week picture (hours plan, workstream 4, part 2): one column per day, from the first day the week line
 * prints to the last, read in the PHONE's zone (the Design Lead's final rule). Mon to Fri are full width, Sat and Sun 0.7 of that,
 * and the columns share the picture's whole width. A day in between is drawn even when the market is shut that day. Times that
 * cannot be read draw Mon to Fri. Pure: ONE calculation over the window the line already prints, no rule of its own.
 */
import { localIsoDate } from '../time/localTime';

/** A Saturday or Sunday column is this fraction of a weekday's. */
export const WEEKEND_WEIGHT = 0.7;

export interface WeekPictureDay {
  /** "Sun" to "Sat": the day names the picture always used. */
  label: string;
  /** The column's share of the width, relative to a weekday's 1. */
  weight: number;
}

const NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const DAY_MS = 24 * 60 * 60 * 1000;

const dayOf = (weekday: number): WeekPictureDay => ({ label: NAMES[weekday], weight: weekday === 0 || weekday === 6 ? WEEKEND_WEIGHT : 1 });

/** Mon to Fri: the picture when the week's times cannot be read. */
const FALLBACK: readonly WeekPictureDay[] = [1, 2, 3, 4, 5].map(dayOf);

/** The calendar day `iso` (YYYY-MM-DD) as a UTC midnight: pure date arithmetic, so a clock change never moves a day. */
function dayStart(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

export function weekPictureDays(window: { weekStart: string; weekEnd: string } | null, zone: string): readonly WeekPictureDay[] {
  if (!window) return FALLBACK;
  const first = localIsoDate(window.weekStart, zone);
  const last = localIsoDate(window.weekEnd, zone);
  if (!first || !last) return FALLBACK;
  const span = Math.round((dayStart(last) - dayStart(first)) / DAY_MS);
  // A window that ends before it starts, or runs past one week, is not a week: unreadable.
  if (span < 0 || span > 6) return FALLBACK;
  return Array.from({ length: span + 1 }, (_, i) => dayOf(new Date(dayStart(first) + i * DAY_MS).getUTCDay()));
}

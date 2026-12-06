/**
 * draftCountdown: pure date/time formatting for the pre-draft card (Design
 * Lead ruling, 2026-09-30, B4) -- the board's "Sat, Oct 3 · 7:00 PM ET"
 * date line, the "3d 04h 12m" countdown, and "Draft order set Sat 6:00 PM
 * ET, an hour before the draft". All three are ALWAYS-ET, weekday-aware
 * formatting off a real ISO timestamp (league.draft_date /
 * DraftOrderInfo.finalizeAt) -- never a hardcoded string, the same
 * discipline homeCopy.ts's endsAtLabel/marketResumesAt already follow.
 *
 * No market-calendar involvement here (unlike marketWeek.ts): a draft date
 * is a specific instant a commissioner picked, not a trading-session
 * boundary, so there's nothing to resolve against a calendar -- just
 * format it (since build 18, in the phone's own zone, labelled).
 */

import { formatLocalWhen } from '../time/localTime';

/** "Sat, Oct 3 · 7:00 PM ET" (board) from a real ISO timestamp, in the PHONE's zone ("Sat, Oct 3 · 4:00 PM PT"; plan
 * 2026-11-10-local-time-zone). Built by lib/time/localTime.ts from validated h23 parts (the Hermes formatToParts gap: an
 * unpinned hour cycle tags hour/minute as "literal"; the pinned, validated read is safe and proved on the simulator). */
export function draftDateTimeLabel(iso: string | null, zone: string): string | null {
  if (!iso) return null;
  return formatLocalWhen(iso, zone); // board
}


/** "3d 04h 12m" (board) -- the largest non-zero unit leads unpadded,
 * smaller units that follow are always 2-digit. Rounds DOWN to the
 * minute (spec: "updates each minute, no animation" -- a ticking-seconds
 * countdown was explicitly not asked for). Null once `targetIso` has
 * passed or is missing -- the caller falls back to OrderWaiting/no line,
 * never a negative countdown. */
export function countdownLabel(now: Date, targetIso: string | null): string | null {
  if (!targetIso) return null;
  const target = new Date(targetIso);
  if (Number.isNaN(target.getTime())) return null;
  const totalMs = target.getTime() - now.getTime();
  if (totalMs <= 0) return null;
  const totalMinutes = Math.floor(totalMs / 60000);
  const days = Math.floor(totalMinutes / (24 * 60));
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
  const minutes = totalMinutes % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (days > 0) return `${days}d ${pad(hours)}h ${pad(minutes)}m`;
  if (hours > 0) return `${hours}h ${pad(minutes)}m`;
  return `${minutes}m`;
}

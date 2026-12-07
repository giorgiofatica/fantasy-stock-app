/**
 * marketOpensLabel: "Mon 6:30 AM PT" for a next-open instant, in the PHONE's zone and labelled (plan 2026-11-10-local-time-zone:
 * "yes, market times should be local too"). Built by lib/time/localTime.ts from validated h23 parts. The open itself is the
 * market's (America/New_York); only the words follow the phone. Null on any missing or unparseable input: never a guessed time.
 */
import { formatLocalTime } from '../time/localTime';

export function marketOpensLabel(iso: string | null | undefined, zone: string): string | null {
  if (!iso) return null;
  return formatLocalTime(iso, zone, { weekday: true });
}

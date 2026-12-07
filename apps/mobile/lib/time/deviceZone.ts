/**
 * Which zone the phone is in, decided from what the platform reports (plan docs/plans/2026-11-10-local-time-zone.md, decision 1:
 * the phone's CURRENT zone, read when the screen draws; no setting). Pure, so tests-deno pins it; the reading itself lives in
 * useDeviceTimeZone.ts.
 *
 * expo-localization's calendar time zone is first (it is the OS calendar's own zone, and it follows a change while the app
 * runs). `Intl.DateTimeFormat().resolvedOptions().timeZone` is the cross-check and the fallback (a build without the native
 * module, or an empty answer). A name the runtime cannot format in is skipped. With neither, the market's zone: the app then
 * reads exactly as it did before local times ("ET"), never a guessed zone.
 */
import { MARKET_ZONE, isKnownZone } from './localTime';

export interface DeviceZoneRead {
  zone: string;
  /** Where the zone came from. 'fallback' = neither source gave a usable zone. */
  source: 'calendar' | 'intl' | 'fallback';
  /** Both sources answered and named different zones (logged in development, so a stale Hermes zone is visible). */
  disagree: boolean;
}

export function pickDeviceZone(calendarZone: string | null | undefined, intlZone: string | null | undefined): DeviceZoneRead {
  const cal = isKnownZone(calendarZone) ? calendarZone : null;
  const intl = isKnownZone(intlZone) ? intlZone : null;
  const disagree = cal !== null && intl !== null && cal !== intl;
  if (cal) return { zone: cal, source: 'calendar', disagree };
  if (intl) return { zone: intl, source: 'intl', disagree };
  return { zone: MARKET_ZONE, source: 'fallback', disagree };
}

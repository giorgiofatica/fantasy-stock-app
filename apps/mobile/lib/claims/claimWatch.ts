/**
 * claimWatch: the clock and the foreground, for claims that are waiting. Pure (AppState and the timers are passed in).
 *
 * A waiting claim is filled at any minute, or moved to the next day just after the close, and nothing tells the phone: while one
 * is past its opening the list is read again each minute. Its words and its lock also change at an opening, with no read at all:
 * the screen is drawn again then.
 */
import { nextClaimChange, type ClaimMarket, type PendingClaim } from './claims';
import type { MarketCalendarSession } from '../time/marketWeek';

export const REREAD_MS = 60_000;
/** A long setTimeout overflows, and a sleeping phone stops it: never longer than this before looking again. */
export const REDRAW_CAP_MS = 3_600_000;

export interface AppStateLike {
  currentState: string;
  addEventListener(type: 'change', listener: (state: string) => void): { remove: () => void };
}

export interface Timers {
  setInterval: (fn: () => void, ms: number) => unknown;
  clearInterval: (id: unknown) => void;
}

const realTimers: Timers = { setInterval: (fn, ms) => setInterval(fn, ms), clearInterval: (id) => clearInterval(id as ReturnType<typeof setInterval>) };

/** `run` each time the app comes back from the background (not from a mere 'inactive', as LeagueContext's watch). Returns the undo. */
export function onForeground(appState: AppStateLike, run: () => void): () => void {
  let away = false;
  const sub = appState.addEventListener('change', (state) => {
    if (state === 'background') away = true;
    else if (state === 'active' && away) {
      away = false;
      run();
    }
  });
  return () => sub.remove();
}

/** While `waiting` (a claim is past its opening): `reread` once a minute, only with the app in front. Otherwise no timer at all. */
export function rereadWhileWaiting(waiting: boolean, appState: AppStateLike, reread: () => void, timers: Timers = realTimers): (() => void) | undefined {
  if (!waiting) return undefined;
  const id = timers.setInterval(() => {
    if (appState.currentState === 'active') reread();
  }, REREAD_MS);
  return () => timers.clearInterval(id);
}

/** How long until the screen must be drawn again for a pending claim, or null when no opening is ahead. */
export function redrawDelay(claims: readonly PendingClaim[], calendar: readonly MarketCalendarSession[], market: ClaimMarket | null | undefined, now: Date): number | null {
  const at = nextClaimChange(claims, calendar, market, now);
  return at === null ? null : Math.min(REDRAW_CAP_MS, at - now.getTime());
}

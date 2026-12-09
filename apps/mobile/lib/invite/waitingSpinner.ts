// Home, header only, while an invite waits to be joined (the DL's P2 (f) on WS2, 2026-12-09): a short wait is the header alone
// (nothing flashes), but a wait that lasts longer than this shows the app's centred spinner, no words, so the screen never looks
// dead. It goes the moment the invite sheet or "You're in" takes over (the header-only state ends and the spinner with it).
//
// Pure: the rule is one function of how long the state has lasted; the screen only schedules a re-render for the moment it flips.

/** The header alone for this long; after it, the spinner. */
export const WAITING_SPINNER_AFTER_MS = 1000;

/** Whether the spinner shows, `elapsedMs` after the header-only state began (null = the state is not on). */
export function waitingSpinnerShown(elapsedMs: number | null): boolean {
  return elapsedMs !== null && elapsedMs >= WAITING_SPINNER_AFTER_MS;
}

/** How long to wait before the spinner appears: null = never (the state is off), 0 = it shows now. */
export function waitingSpinnerDelayMs(elapsedMs: number | null): number | null {
  if (elapsedMs === null) return null;
  return Math.max(0, WAITING_SPINNER_AFTER_MS - Math.max(0, elapsedMs));
}

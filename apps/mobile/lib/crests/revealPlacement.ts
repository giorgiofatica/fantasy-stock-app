/**
 * Crests: WHERE the tab host may play a reveal. Pure, for tests-deno.
 *
 * RULED (Giorgio "yes", 2026-12-03, planner/crests-in-build-18 @ a3594b80):
 *   - HOLD while the draft room, ANY sheet, or a trade or claim flow is up;
 *   - PLAY ONLY on Home, League or Profile, with nothing open over it. Matchup, Portfolio, Stocks (and every other screen) keep
 *     holding; the crest waits in the host's queue and plays once, on the next visit to one of the three, and is marked shown
 *     only after it has been shown.
 *
 * Two inputs decide it:
 *   - a HOLD, taken while something is on screen that a route cannot name: the live draft room (a phase of the League tab, so
 *     its pathname is the League tab's), any sp/Sheet (the stock sheet with its buy/sell review, the claim and trade sheets, the
 *     player card, the crest sheet), any InfoPopup, the shell's league sheet; and
 *   - the ROUTE, a whitelist (PLAY_ROUTES): anything not on it holds, so a new screen holds by default.
 */
let holds = 0;
const listeners = new Set<() => void>();

function emit(): void {
  listeners.forEach((l) => l());
}

/** True while at least one sheet, popup, flow or the draft room is on screen. */
export function revealHeld(): boolean {
  return holds > 0;
}

export function subscribeRevealHolds(l: () => void): () => void {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

/** Takes a suppression hold. Returns the release, safe to call twice. */
export function holdRevealSuppression(): () => void {
  holds += 1;
  emit();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holds -= 1;
    emit();
  };
}

/** The ONLY screens a reveal plays on: Home (the tabs' index), League and Profile. As expo-router's pathname names them. */
export const PLAY_ROUTES: readonly string[] = ['/', '/league', '/profile'];

export function routePlaysReveal(pathname: string | null | undefined): boolean {
  if (pathname == null) return false;
  const p = pathname.replace(/\/+$/, '') || '/';
  return PLAY_ROUTES.includes(p);
}

/** May the host play a reveal now? Only on Home, League or Profile, and only while nothing holds. */
export function crestRevealAllowed(pathname: string | null | undefined, held: boolean): boolean {
  return !held && routePlaysReveal(pathname);
}

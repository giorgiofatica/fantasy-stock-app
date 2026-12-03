/**
 * Crests: WHERE the tab host may play a reveal (the Design Lead's ruling, until Giorgio rules on placement). Pure, for tests-deno.
 *
 * The host suppresses a reveal in the draft room and while any sheet or modal is open. It HOLDS the crest (the host keeps its queue)
 * and plays it when the manager is next on a screen where it is allowed. Two things suppress:
 *   - a hold, taken while something is on screen that a route cannot name: the live draft room (it is a phase of the League tab, so
 *     its pathname is the League tab's), any sp/Sheet, any InfoPopup; and
 *   - a route that is a modal or a full-screen flow of its own (MODAL_ROUTES).
 */
let holds = 0;
const listeners = new Set<() => void>();

function emit(): void {
  listeners.forEach((l) => l());
}

/** True while at least one sheet, popup or the draft room is on screen. */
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

/** The routes that are modals or full-screen flows (app/_layout.tsx): a reveal never plays over them. */
export const MODAL_ROUTES: readonly string[] = [
  '/league-settings',
  '/player-portfolio',
  '/trade-history',
  '/takeover',
  '/create-league',
  '/join-league',
  '/notifications-ask',
];

export function routeSuppressesReveal(pathname: string | null | undefined): boolean {
  const p = (pathname ?? '').replace(/\/+$/, '');
  return MODAL_ROUTES.some((r) => p === r || p.startsWith(`${r}/`));
}

/** May the host play a reveal now? Not on a modal route, and not while anything holds (the draft room, a sheet, a popup). */
export function crestRevealAllowed(pathname: string | null | undefined, held: boolean): boolean {
  return !held && !routeSuppressesReveal(pathname);
}

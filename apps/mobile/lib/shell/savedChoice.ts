// Onboarding finish-and-feel, workstream 2 (plan 2026-11-25, Part 1 item 3): a cold install remembers what the person chose.
//
// "Create a league" / "Join with a code" on Get started was held in memory only (lib/shell/pendingRoute.ts). A person who
// then left the app for the confirmation email had it killed, came back to a new process, and landed on "No leagues yet".
// The pending invite does not have this fault (it is saved on the phone); the choice is saved the same way.
//
// ONLY the two Get-started choices are saved, never an arbitrary link: a deep link recorded while signed out stays memory-only,
// as before. A saved choice older than SAVED_CHOICE_TTL_MS is dropped on read (a choice tapped and forgotten must not send a
// stray later sign-in to Create league), and anything malformed or foreign reads as "no choice".
//
// Pure (no React Native imports); lib/shell/savedChoiceStore.ts binds AsyncStorage.

export const SAVED_CHOICE_KEY = 'sp.shell.choice.v1';
/** A confirmation email's link is good for a day; a choice older than that is a different, abandoned attempt. */
export const SAVED_CHOICE_TTL_MS = 24 * 60 * 60 * 1000;

export type ChoiceRoute = '/create-league' | '/join-league';

export function isChoiceRoute(route: unknown): route is ChoiceRoute {
  return route === '/create-league' || route === '/join-league';
}

export function serializeChoice(route: ChoiceRoute, now: number): string {
  return JSON.stringify({ v: 1, route, savedAt: now });
}

/** What a stored string means now: the route to resume, or null (absent, malformed, foreign route, expired, from the future). */
export function parseSavedChoice(raw: string | null, now: number): ChoiceRoute | null {
  if (!raw) return null;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  if (o.v !== 1 || !isChoiceRoute(o.route)) return null;
  const savedAt = typeof o.savedAt === 'number' && Number.isFinite(o.savedAt) ? o.savedAt : null;
  if (savedAt === null) return null;
  if (now - savedAt > SAVED_CHOICE_TTL_MS) return null;
  if (savedAt - now > 60 * 60 * 1000) return null; // a clock set far back since: not trusted
  return o.route;
}

/** Where a saved choice is written and removed. Fire-and-forget: a failed write only costs the survival of the choice. */
export interface ChoicePersistence {
  save(route: ChoiceRoute): void;
  clear(): void;
}

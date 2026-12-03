/**
 * Crests: the caller's OWN collection, held once for the whole app (their worn crest is drawn on every tab's header and on
 * Profile; the Crests screen reads the rest). A module store, like lib/account/deletedLabelStore.ts: no provider, no props.
 *
 * Keyed by the signed-in user id: a different user (sign out, sign in as someone else) starts from nothing, so one person's
 * crests are never drawn for the next. The store holds what the server said and nothing it made up: a failed read leaves
 * the last good answer in place and the next call asks again.
 */
import { useCallback, useEffect, useSyncExternalStore } from 'react';

import { useSession } from '../SessionProvider';
import { fetchMyCrests, fetchRecruiterAwardable, wearCrest } from './crestApi';
import { NO_CRESTS, type MyCrests } from './holdings';
import type { CrestId } from './catalog';

interface State {
  userId: string | null;
  mine: MyCrests;
  /** True once a read for this user has answered. */
  loaded: boolean;
  /** The server said Recruiter can be earned (`crests_awardable`): show it and count 21. False unless it said so. */
  recruiter: boolean;
}

let state: State = { userId: null, mine: NO_CRESTS, loaded: false, recruiter: false };
let inflight: { userId: string; promise: Promise<void> } | null = null;
const listeners = new Set<() => void>();

function set(next: State): void {
  state = next;
  listeners.forEach((l) => l());
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

/** Reads the collection for `userId`. Concurrent calls for the same user share one request. */
export function loadMyCrests(userId: string): Promise<void> {
  if (state.userId !== userId) set({ userId, mine: NO_CRESTS, loaded: false, recruiter: false });
  if (inflight && inflight.userId === userId) return inflight.promise;
  const promise = (async () => {
    const [mine, recruiter] = await Promise.all([fetchMyCrests(), fetchRecruiterAwardable()]);
    // The person may have changed while the read was out: never write one user's answer under another.
    if (state.userId !== userId) return;
    // A failed collection read keeps the last good answer; Recruiter's answer always replaces the last (an error means hidden).
    if (mine) set({ userId, mine, loaded: true, recruiter });
    else if (state.recruiter !== recruiter) set({ ...state, recruiter });
  })().finally(() => {
    if (inflight && inflight.userId === userId) inflight = null;
  });
  inflight = { userId, promise };
  return promise;
}

/** Forget everything (sign-out). */
export function clearMyCrests(): void {
  inflight = null;
  set({ userId: null, mine: NO_CRESTS, loaded: false, recruiter: false });
}

/** The store as it is right now, for code that must read it after an await (the reveal host). */
export function myCrestsSnapshot(): { mine: MyCrests; recruiter: boolean } {
  return { mine: state.mine, recruiter: state.recruiter };
}

/**
 * Marks these crests as shown in the held copy, after the server accepted it FOR `userId` (the person who was signed in when the
 * mark was sent). A mark that resolves after a sign-out or a switch to someone else is ignored, so it never stamps the next
 * person's crests (wear does the same).
 */
export function markRevealedLocally(ids: readonly CrestId[], userId: string): void {
  if (state.userId !== userId) return;
  const stamp = new Date().toISOString();
  set({
    ...state,
    mine: { ...state.mine, held: state.mine.held.map((h) => (ids.includes(h.id) && h.revealedAt === null ? { ...h, revealedAt: stamp } : h)) },
  });
}

export interface MyCrestsApi {
  mine: MyCrests;
  loaded: boolean;
  /** Show Recruiter (locked or held) and count 21: only when the server said it can be earned. */
  showRecruiter: boolean;
  /** Reads again (a reveal just ended, the app came back to the front). */
  refresh: () => Promise<void>;
  /** Wears a held crest; true only if the server accepted it. The worn crest changes here only then. */
  wear: (id: CrestId) => Promise<boolean>;
}

/** The caller's collection, live. Starts the read for the signed-in user; signed out it is empty. */
export function useMyCrests(): MyCrestsApi {
  const { user } = useSession();
  const userId = user?.id ?? null;
  const snapshot = useSyncExternalStore(subscribe, () => state);

  useEffect(() => {
    if (userId) void loadMyCrests(userId);
    else if (state.userId !== null) clearMyCrests();
  }, [userId]);

  const refresh = useCallback(async () => {
    if (userId) await loadMyCrests(userId);
  }, [userId]);

  const wear = useCallback(
    async (id: CrestId) => {
      if (!userId) return false;
      const ok = await wearCrest(id);
      if (ok && state.userId === userId) set({ ...state, mine: { ...state.mine, worn: id } });
      return ok;
    },
    [userId],
  );

  // A store for another user (the instant before the effect resets it) is never handed out.
  const own = snapshot.userId === userId;
  return { mine: own ? snapshot.mine : NO_CRESTS, loaded: own && snapshot.loaded, showRecruiter: own && snapshot.recruiter, refresh, wear };
}

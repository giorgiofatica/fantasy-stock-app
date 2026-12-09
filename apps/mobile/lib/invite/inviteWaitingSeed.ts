/**
 * DEV-ONLY (captures): seeds a stored, UNTRIED invite so the "an invite is waiting" state can be shot
 * (EXPO_PUBLIC_INVITE_WAITING=1, parsed by lib/shell/captureKnobs.ts; bound in lib/invite/pendingInviteStore.ts only when the
 * knob is on, so a release bundle never builds any of it). Paired with EXPO_PUBLIC_SHELL_FIXTURE=no-leagues it renders Home
 * signed in with no leagues while an invite waits: the header alone, never "No leagues yet" (lib/invite/autoJoin.ts
 * inviteWaitingToJoin; plan 2026-11-25, "Settled during the build" 2).
 *
 * Three things keep the state stable for a capture:
 *   - the invite is PRE-LOADED from an in-memory storage, so it is there in the very snapshot that says "loaded" (no frame
 *     where the store is read but empty);
 *   - its preview fetch never resolves, so the invite stays pending and nothing moves on;
 *   - the root layout is told it already opened the join screen for it (markAutoOpened), so no join screen slides over Home.
 * Nothing is written to the phone's storage (it is memory only) and nothing is fetched from a server.
 *
 * Pure: no React Native imports.
 */
import type { InviteStorage, PendingInviteStore } from './pendingInvite';
import { INVITE_STORAGE_KEY } from './pendingInvite';
import type { InvitePreview } from './invitePreview';

export { INVITE_STORAGE_KEY };

/** A well-formed code that no league has; the fixture never asks a server about it. */
export const WAITING_INVITE_CODE = 'FXWAIT1';

/** The stored form of an untried invite, as lib/invite/pendingInvite.ts persists it (parsePersisted accepts it). */
export function waitingInviteRecord(now: number): string {
  return JSON.stringify({
    v: 1,
    code: WAITING_INVITE_CODE,
    capturedAt: now,
    leagueName: null,
    triedJoin: false,
    ownerUserId: null,
    origin: 'scheme',
    signedInAtArrival: false,
  });
}

/** Storage that holds the seeded invite in memory; a write replaces it, a removal empties it. Nothing touches the disk. */
export function memoryInviteStorage(seed: string | null): InviteStorage {
  let held = seed;
  return {
    get: () => Promise.resolve(held),
    set: (v) => {
      held = v;
      return Promise.resolve();
    },
    remove: () => {
      held = null;
      return Promise.resolve();
    },
  };
}

/** A preview request that is never answered: the invite stays pending and the screens behind it stay as they are. */
export function neverAnsweredPreview(): Promise<InvitePreview> {
  return new Promise<InvitePreview>(() => {});
}

/** Once the seeded invite is read, tell the layout it already opened a join screen for it (so none slides over Home). */
export function holdSeededInvite(store: Pick<PendingInviteStore, 'load' | 'markAutoOpened'>): void {
  void store.load().then(() => store.markAutoOpened(WAITING_INVITE_CODE));
}

/**
 * Dev-only knob EXPO_PUBLIC_INVITE_WAITING=1: seeds a stored, untried invite so the design gate can see Home signed in, with no
 * leagues, while an invite waits (the header alone, never "No leagues yet"). Same safety model as JOIN_FIXTURE: inert in a release.
 *
 *   cd apps/mobile/tests-deno && deno test invite-waiting-seed.test.ts
 */
import { assert, assertEquals, assertFalse } from 'jsr:@std/assert';
import { inviteWaitingToJoin, shouldAutoOpenInvite } from '../lib/invite/autoJoin.ts';
import { holdSeededInvite, memoryInviteStorage, neverAnsweredPreview, WAITING_INVITE_CODE, waitingInviteRecord } from '../lib/invite/inviteWaitingSeed.ts';
import { createPendingInvite, parsePersisted } from '../lib/invite/pendingInvite.ts';
import { NO_KNOBS, parseCaptureKnobs } from '../lib/shell/captureKnobs.ts';
import { SOURCES } from './sourceManifest.generated.ts';

const NOW = 1_800_000_000_000;

function seededStore() {
  const storage = memoryInviteStorage(waitingInviteRecord(NOW));
  const store = createPendingInvite({ storage, fetchPreview: neverAnsweredPreview, now: () => NOW, warn: () => {} });
  return { store, storage };
}

Deno.test('knob: inert in a release (isDev false), whatever the value', () => {
  assertEquals(parseCaptureKnobs(false, { inviteWaiting: '1' }), NO_KNOBS);
  assertFalse(parseCaptureKnobs(false, { inviteWaiting: '1' }).inviteWaiting);
});

Deno.test('knob: in a dev build only the exact value 1 turns it on', () => {
  assert(parseCaptureKnobs(true, { inviteWaiting: '1' }).inviteWaiting);
  for (const v of [undefined, '', '0', 'true', 'yes', '2']) assertFalse(parseCaptureKnobs(true, { inviteWaiting: v }).inviteWaiting, String(v));
});

Deno.test('the seeded record is one the real store accepts: an untried invite, no owner, a well-formed code', () => {
  const p = parsePersisted(waitingInviteRecord(NOW), NOW);
  assert(p);
  assertEquals(p!.code, WAITING_INVITE_CODE);
  assertFalse(p!.triedJoin);
  assertEquals(p!.ownerUserId, null);
});

Deno.test('after load the invite is WAITING in the very snapshot that says loaded (no frame where it is read but empty)', async () => {
  const { store } = seededStore();
  await store.load();
  const s = store.getSnapshot();
  assert(s.loaded);
  assertEquals(s.code, WAITING_INVITE_CODE);
  assert(inviteWaitingToJoin(s), 'so Home draws the header alone');
});

Deno.test('its preview never resolves: it stays pending and the screens behind it stay as they are', async () => {
  const { store } = seededStore();
  await store.load();
  await new Promise((r) => setTimeout(r, 20));
  const s = store.getSnapshot();
  assertEquals(s.code, WAITING_INVITE_CODE);
  assertEquals(s.preview.kind, 'loading');
});

Deno.test('the layout is told it already opened the join for it, so no join screen slides over Home', async () => {
  const { store } = seededStore();
  holdSeededInvite(store);
  await store.load();
  await new Promise((r) => setTimeout(r, 0));
  const s = store.getSnapshot();
  assertEquals(s.autoOpenedCode, WAITING_INVITE_CODE);
  assertFalse(shouldAutoOpenInvite({ phase: 'ready', code: s.code, autoOpenedCode: s.autoOpenedCode, recoveryHold: false, ownerAction: 'none', arrivalSettled: true }));
  assert(inviteWaitingToJoin(s), 'and it is still waiting');
});

Deno.test('the seed lives in memory: nothing reaches the phone\'s storage, and a clear empties it', async () => {
  const { store, storage } = seededStore();
  await store.load();
  await store.clear();
  assertEquals(await storage.get(), null);
  assertFalse(inviteWaitingToJoin(store.getSnapshot()));
});

Deno.test('wiring: the store seeds ONLY under the knob (CAPTURE.inviteWaiting), else the real storage and the real preview call', () => {
  const strip = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const s = strip(SOURCES['lib/invite/pendingInviteStore.ts']);
  assert(s.includes('const SEEDED = CAPTURE.inviteWaiting;'));
  assert(/storage: SEEDED\s*\?\s*memoryInviteStorage\(/.test(s));
  assert(s.includes('fetchPreview: SEEDED ? neverAnsweredPreview : fetchInvitePreview'));
  assert(s.includes('if (SEEDED) holdSeededInvite(pendingInvite);'));
  assert(s.includes('AsyncStorage.getItem(INVITE_STORAGE_KEY)'), 'the real binding is still there for every other run');
  // the env var is read in exactly one place, gated by __DEV__ through parseCaptureKnobs
  const dev = SOURCES['lib/shell/captureDev.ts'];
  assert(dev.includes('inviteWaiting: process.env.EXPO_PUBLIC_INVITE_WAITING'));
  assertFalse(s.includes('EXPO_PUBLIC_INVITE_WAITING'));
  assertFalse(strip(SOURCES['lib/invite/inviteWaitingSeed.ts']).includes('process.env'));
});

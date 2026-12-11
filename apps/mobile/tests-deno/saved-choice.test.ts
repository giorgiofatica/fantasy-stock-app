/**
 * Onboarding finish-and-feel, workstream 2 (plan 2026-11-25, Part 1 item 3): a cold install remembers what the person chose.
 * lib/shell/savedChoice.ts decides what is stored and when it is too old; lib/shell/pendingRoute.ts decides when it is replayed
 * and when it ends. The end-to-end case is the plan's "Done means" 2: choose Create a league, leave for the confirmation email
 * with the app closed, come back, and land on Create league.
 *
 *   cd apps/mobile/tests-deno && deno test saved-choice.test.ts
 */
import { assert, assertEquals, assertFalse } from 'jsr:@std/assert';
import { clearLeaverState } from '../lib/account/leaverStateCore.ts';
import { createPendingRoute } from '../lib/shell/pendingRoute.ts';
import { parseSavedChoice, SAVED_CHOICE_TTL_MS, serializeChoice, type ChoicePersistence } from '../lib/shell/savedChoice.ts';
import { SOURCES } from './sourceManifest.generated.ts';

const NOW = 1_800_000_000_000;

/** An in-memory stand-in for AsyncStorage, shaped like the real binding (lib/shell/savedChoiceStore.ts). */
function disk() {
  const cell = { raw: null as string | null, writes: 0, removes: 0 };
  const persistence: ChoicePersistence = {
    save: (route) => {
      cell.raw = serializeChoice(route, NOW);
      cell.writes++;
    },
    clear: () => {
      cell.raw = null;
      cell.removes++;
    },
  };
  return { cell, persistence };
}

/** A new app process: a fresh pendingRoute over the same disk, the saved choice read back before any phase is reported. */
function relaunch(d: ReturnType<typeof disk>, now = NOW) {
  const route = createPendingRoute(d.persistence);
  const saved = parseSavedChoice(d.cell.raw, now);
  if (saved) route.restoreChoice(saved);
  return route;
}

// ── savedChoice: what is stored ──────────────────────────────────────────

Deno.test('saved choice: the two Get-started routes round-trip', () => {
  for (const r of ['/create-league', '/join-league'] as const) assertEquals(parseSavedChoice(serializeChoice(r, NOW), NOW + 1000), r);
});

Deno.test('saved choice: nothing, garbage, a foreign route, a wrong version and a non-object all read as no choice', () => {
  assertEquals(parseSavedChoice(null, NOW), null);
  assertEquals(parseSavedChoice('', NOW), null);
  assertEquals(parseSavedChoice('{nope', NOW), null);
  assertEquals(parseSavedChoice('[]', NOW), null);
  assertEquals(parseSavedChoice('"/create-league"', NOW), null);
  assertEquals(parseSavedChoice(JSON.stringify({ v: 1, route: '/trade-history', savedAt: NOW }), NOW), null);
  assertEquals(parseSavedChoice(JSON.stringify({ v: 1, route: '/login', savedAt: NOW }), NOW), null);
  assertEquals(parseSavedChoice(JSON.stringify({ v: 2, route: '/create-league', savedAt: NOW }), NOW), null);
  assertEquals(parseSavedChoice(JSON.stringify({ v: 1, route: '/create-league' }), NOW), null);
  assertEquals(parseSavedChoice(JSON.stringify({ v: 1, route: '/create-league', savedAt: 'now' }), NOW), null);
});

Deno.test('saved choice: kept up to the TTL (the confirmation link\'s own day), gone one millisecond after', () => {
  const raw = serializeChoice('/join-league', NOW);
  assertEquals(parseSavedChoice(raw, NOW + SAVED_CHOICE_TTL_MS), '/join-league');
  assertEquals(parseSavedChoice(raw, NOW + SAVED_CHOICE_TTL_MS + 1), null);
});

Deno.test('saved choice: one stamped well in the future (a clock set back since) is not trusted', () => {
  assertEquals(parseSavedChoice(serializeChoice('/join-league', NOW + 3 * 60 * 60 * 1000), NOW), null);
});

// ── pendingRoute: the choice ─────────────────────────────────────────────

Deno.test('recordChoice: kept in memory AND saved; only the two choices are accepted', () => {
  const d = disk();
  const r = createPendingRoute(d.persistence);
  r.recordChoice('/create-league');
  assertEquals(r.peek(), '/create-league');
  assertEquals(parseSavedChoice(d.cell.raw, NOW), '/create-league');
  for (const other of ['/trade-history', '/login', '/matchup', '', 'create-league']) {
    const r2 = createPendingRoute(disk().persistence);
    r2.recordChoice(other);
    assertEquals(r2.peek(), null, `refused: ${other}`);
  }
});

Deno.test('an ordinary deep link is still memory-only (only the choice is saved)', () => {
  const d = disk();
  const r = createPendingRoute(d.persistence);
  r.record('fantasystockapp:///trade-history');
  assertEquals(r.peek(), '/trade-history');
  assertEquals(d.cell.writes, 0);
  assertEquals(d.cell.raw, null);
});

Deno.test('the plan\'s done-means 2: choose Create a league, close the app for the email, come back confirmed, land on Create league', () => {
  const d = disk();
  // Process 1: Get started -> Create a league -> Create account -> "Check your email" -> the app is closed.
  const first = createPendingRoute(d.persistence);
  first.authChanged('signedOut');
  first.recordChoice('/create-league');
  // Process 2 (cold start from the email link): the choice is read back BEFORE the first phase is reported.
  const second = relaunch(d);
  assertEquals(second.peek(), '/create-league');
  assertEquals(second.authChanged('signedOut'), null); // the link is being exchanged
  assertEquals(second.authChanged('gated'), null); // "Email confirmed" -> Pick a username
  assertEquals(second.authChanged('ready'), '/create-league'); // Keep -> the league they chose
  assertEquals(d.cell.raw, null); // consumed: it cannot replay on the next launch
});

Deno.test('the same for Join with a code', () => {
  const d = disk();
  createPendingRoute(d.persistence).recordChoice('/join-league');
  const second = relaunch(d);
  second.authChanged('gated');
  assertEquals(second.authChanged('ready'), '/join-league');
});

Deno.test('without the saved choice the old behaviour stands: a relaunch has nothing to resume (the fault the plan names)', () => {
  const d = disk();
  createPendingRoute().recordChoice('/create-league'); // no persistence attached: memory only
  const second = relaunch(d);
  second.authChanged('gated');
  assertEquals(second.authChanged('ready'), null);
});

Deno.test('a restored choice never overrides a link recorded since launch (the newer one wins)', () => {
  const d = disk();
  createPendingRoute(d.persistence).recordChoice('/create-league');
  const second = createPendingRoute(d.persistence);
  second.record('fantasystockapp:///trade-history'); // +native-intent ran first
  second.restoreChoice('/create-league');
  assertEquals(second.peek(), '/trade-history');
});

Deno.test('a restored choice is ignored once signed in, and restoring does not save again', () => {
  const d = disk();
  const r = createPendingRoute(d.persistence);
  r.authChanged('ready');
  r.restoreChoice('/create-league');
  r.recordChoice('/create-league');
  assertEquals(r.peek(), null);
  assertEquals(d.cell.writes, 0);
  const d2 = disk();
  const r2 = createPendingRoute(d2.persistence);
  r2.restoreChoice('/join-league');
  assertEquals(d2.cell.writes, 0);
});

Deno.test('reaching the app ends the choice even when it is not replayed (an already-signed-in launch discards a stale one)', () => {
  const d = disk();
  createPendingRoute(d.persistence).recordChoice('/create-league');
  const second = relaunch(d);
  assertEquals(second.authChanged('ready'), null); // cold start while signed in: the router owns that case
  assertEquals(d.cell.raw, null);
  assertEquals(second.peek(), null);
});

Deno.test('a launch that is still signed out keeps the saved choice for the next one', () => {
  const d = disk();
  createPendingRoute(d.persistence).recordChoice('/create-league');
  const second = relaunch(d);
  second.authChanged('signedOut');
  assertEquals(parseSavedChoice(d.cell.raw, NOW), '/create-league');
});

Deno.test('signing out ends the choice (the next person on this phone must not inherit it)', () => {
  const d = disk();
  const r = createPendingRoute(d.persistence);
  r.authChanged('signedOut');
  r.recordChoice('/create-league');
  r.authChanged('ready'); // (replayed and cleared)
  assertEquals(d.cell.raw, null);
  // A choice saved after being "ready" is refused, so a sign-out has nothing left to clear; forget() is the deliberate path:
  const d2 = disk();
  const r2 = createPendingRoute(d2.persistence);
  r2.recordChoice('/join-league');
  r2.forget();
  assertEquals(d2.cell.raw, null);
  assertEquals(r2.peek(), null);
});

Deno.test('"Sign in" on Get started drops a choice left from an earlier try, but not another link', () => {
  const d = disk();
  const r = createPendingRoute(d.persistence);
  r.recordChoice('/create-league');
  r.discardChoice();
  assertEquals(r.peek(), null);
  assertEquals(d.cell.raw, null);
  const r2 = createPendingRoute(disk().persistence);
  r2.record('fantasystockapp:///trade-history');
  r2.discardChoice();
  assertEquals(r2.peek(), '/trade-history');
});

Deno.test('a storage that throws never breaks the flow', () => {
  const boom: ChoicePersistence = {
    save: () => {
      throw new Error('disk full');
    },
    clear: () => {
      throw new Error('disk full');
    },
  };
  const r = createPendingRoute(boom);
  r.recordChoice('/create-league');
  assertEquals(r.peek(), '/create-league'); // still in memory
  assertEquals(r.authChanged('ready'), null);
  r.forget();
  r.discardChoice();
});

// ── sign-out with each pending, and with both ────────────────────────────

/** The real wiring (lib/account/leaverState.ts) drops pendingRoute.forget() into clearLeaverState; this does the same over a fake invite. */
async function signOutWith(opts: { invite: boolean; choice: boolean }) {
  const d = disk();
  const route = createPendingRoute(d.persistence);
  if (opts.choice) route.recordChoice('/create-league');
  let invite = opts.invite ? 'ABC123' : null;
  await clearLeaverState({
    clearPendingTakeover: () => Promise.resolve(),
    clearPendingInvite: () => {
      invite = null;
      return Promise.resolve();
    },
    clearPendingRoute: () => route.forget(),
  });
  return { choiceOnDisk: d.cell.raw, choiceInMemory: route.peek(), invite };
}

Deno.test('sign-out clears the saved choice alone, the invite alone, and both together, so neither outlives the other', async () => {
  for (const opts of [{ invite: false, choice: true }, { invite: true, choice: false }, { invite: true, choice: true }]) {
    const out = await signOutWith(opts);
    assertEquals(out, { choiceOnDisk: null, choiceInMemory: null, invite: null }, JSON.stringify(opts));
  }
});

// ── wiring ───────────────────────────────────────────────────────────────

const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
const src = (p: string) => strip(SOURCES[p]);

Deno.test('wiring: Get started saves the two choices and "Sign in" discards one', () => {
  const s = src('app/get-started.tsx');
  assert(s.includes('pendingRoute.recordChoice(resume)'));
  assert(s.includes('pendingRoute.discardChoice()'));
  assertFalse(s.includes('pendingRoute.record('), 'the plain record() would keep the choice in memory only');
});

Deno.test('wiring: the root layout holds the splash AND the first phase report until the saved choice is read back', () => {
  const s = src('app/_layout.tsx');
  assert(/phaseKnown = [^;]*choiceLoaded/.test(s), 'the splash waits for the saved choice');
  assert(/if \(!choiceLoaded\) return;[\s\S]{0,200}pendingRoute\.authChanged\(/.test(s), 'the phase is reported only after it is back');
});

Deno.test('wiring: the store binds AsyncStorage to pendingRoute and reads the choice once at load', () => {
  const s = src('lib/shell/savedChoiceStore.ts');
  assert(s.includes('pendingRoute.attachPersistence('));
  assert(s.includes('parseSavedChoice(raw, Date.now())'));
  assert(s.includes('pendingRoute.restoreChoice(route)'));
});

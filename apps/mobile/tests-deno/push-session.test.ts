/**
 * lib/pushSession.ts (local time W2, PR #703 review): a setup or zone re-save still in flight at sign-out must never put the
 * push token back after the delete, nor leave a watch re-saving it for an account that is gone; a hung save must never keep
 * the person signed in; a zone change during the first save is not lost; saves never overtake each other. Every effect is a
 * fake whose promise the test resolves by hand, so each interleaving is driven exactly.
 * Run: `cd apps/mobile/tests-deno && deno test .`
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { createPushSession, SIGN_OUT_SAVE_WAIT_MS } from '../lib/pushSession.ts';

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}
const tick = async (n = 3) => { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0)); };

function rig(signOutWaitMs = 1000) {
  const log: string[] = [];
  const registers: Array<ReturnType<typeof deferred<string | null>>> = [];
  const saves: Array<ReturnType<typeof deferred<boolean>>> = [];
  const resaves: Array<() => void> = [];
  let watching = 0;
  let zone = 'America/New_York';
  const s = createPushSession({
    register: (prompt) => { log.push(`register:${prompt}`); const d = deferred<string | null>(); registers.push(d); return d.promise; },
    // The real save reads the zone at call time (notifications.ts savePushToken -> readDeviceZoneRead()).
    save: (u, t) => { log.push(`save:${u}:${t}:${zone}`); const d = deferred<boolean>(); saves.push(d); return d.promise.then((v) => { log.push(`saved:${u}`); return v; }); },
    remove: async (u) => { log.push(`remove:${u}`); return true; },
    watch: (resave) => { watching++; resaves.push(resave); log.push(`watch:${zone}`); return () => { watching--; log.push('unwatch'); }; },
    signOutWaitMs,
  });
  return { s, log, registers, saves, resaves, watching: () => watching, setZone: (z: string) => { zone = z; } };
}

/** Run setup to completion: token T1, first save succeeds. */
async function signedIn(r: ReturnType<typeof rig>, user = 'u1') {
  const p = r.s.setup(user, true);
  r.registers.at(-1)!.resolve('T1'); await tick();
  r.saves.at(-1)!.resolve(true); await p;
}

Deno.test('setup registers, starts the watch, then saves (the watch baseline and the save read the same zone)', async () => {
  const r = rig();
  await signedIn(r);
  assertEquals(r.log, ['register:true', 'watch:America/New_York', 'save:u1:T1:America/New_York', 'saved:u1']);
  assertEquals(r.watching(), 1);
});

Deno.test('a zone change WHILE the first save is in flight queues a re-save behind it, with the new zone', async () => {
  const r = rig();
  const p = r.s.setup('u1', true);
  r.registers[0].resolve('T1'); await tick();
  r.setZone('Europe/London');
  r.resaves[0](); // the watch saw the change
  r.registers[1].resolve('T1'); await tick();
  assertEquals(r.saves.length, 1, 'the re-save waits for the first save');
  r.saves[0].resolve(true); await p; await tick();
  assertEquals(r.saves.length, 2);
  assertEquals(r.log.filter((l) => l.startsWith('save:')), ['save:u1:T1:America/New_York', 'save:u1:T1:Europe/London']);
});

Deno.test('saves never overtake each other: the second is sent only after the first settles, even if the first fails', async () => {
  const r = rig();
  await signedIn(r);
  r.resaves[0](); r.registers[1].resolve('T1'); await tick();
  r.resaves[0](); r.registers[2].resolve('T1'); await tick();
  assertEquals(r.saves.length, 2, 'one in flight, one queued');
  r.saves[1].resolve(false); await tick();
  assertEquals(r.saves.length, 3);
});

Deno.test('sign-out while setup still awaits the token: no save and no watch, ever', async () => {
  const r = rig();
  const p = r.s.setup('u1', true);
  await r.s.signOut('u1');
  r.registers[0].resolve('T1'); await p;
  assertEquals(r.log, ['register:true', 'remove:u1']);
  assertEquals(r.watching(), 0);
});

Deno.test('sign-out while the setup save is in flight: the delete waits for it and is the last word; the watch stops', async () => {
  const r = rig();
  const p = r.s.setup('u1', true);
  r.registers[0].resolve('T1'); await tick();
  const out = r.s.signOut('u1');
  await tick();
  assertEquals(r.log.includes('remove:u1'), false, 'the delete has not run while the save is outstanding');
  r.saves[0].resolve(true); await out; await p;
  assertEquals(r.log.slice(-2), ['saved:u1', 'remove:u1']);
  assertEquals(r.watching(), 0);
});

Deno.test('a re-save queued behind an in-flight save at sign-out is never sent', async () => {
  const r = rig();
  await signedIn(r);
  r.resaves[0](); r.registers[1].resolve('T1'); await tick(); // save #2 in flight
  r.resaves[0](); r.registers[2].resolve('T1'); await tick(); // save #3 queued
  const out = r.s.signOut('u1');
  r.saves[1].resolve(true); await out; await tick();
  assertEquals(r.saves.length, 2, 'the queued save was dropped');
  assertEquals(r.log.at(-1), 'remove:u1');
});

Deno.test('a HUNG save never keeps the person signed in: the delete runs after the bounded wait', async () => {
  const r = rig(20);
  const p = r.s.setup('u1', true);
  r.registers[0].resolve('T1'); await tick();
  const t0 = Date.now();
  await r.s.signOut('u1'); // saves[0] never resolves
  assert(Date.now() - t0 < 1000);
  assertEquals(r.log.at(-1), 'remove:u1');
  void p;
});

Deno.test('the default wait is bounded', () => {
  assert(SIGN_OUT_SAVE_WAIT_MS > 0 && SIGN_OUT_SAVE_WAIT_MS <= 10_000);
});

Deno.test('a zone re-save whose token arrives after sign-out is never sent', async () => {
  const r = rig();
  await signedIn(r);
  r.resaves[0]();
  await r.s.signOut('u1');
  r.registers[1].resolve('T1'); await tick();
  assertEquals(r.saves.length, 1);
  assertEquals(r.log.at(-1), 'remove:u1');
});

Deno.test('a re-save fired by a stale watch after sign-out does nothing', async () => {
  const r = rig();
  await signedIn(r);
  const stale = r.resaves[0];
  await r.s.signOut('u1');
  stale(); await tick();
  assertEquals(r.registers.length, 1);
});

Deno.test('end (account deleted): the watch stops, unsent saves are dropped, and nothing is deleted (the server scrubbed it)', async () => {
  const r = rig();
  await signedIn(r);
  r.resaves[0](); r.registers[1].resolve('T1'); await tick(); // save #2 in flight
  r.resaves[0](); r.registers[2].resolve('T1'); await tick(); // save #3 queued
  r.s.end();
  assertEquals(r.watching(), 0);
  r.saves[1].resolve(true); await tick();
  assertEquals(r.saves.length, 2, 'the queued save is never sent');
  assertEquals(r.log.some((l) => l.startsWith('remove:')), false);
  r.resaves[0](); await tick();
  assertEquals(r.registers.length, 3, 'a stale watch callback does nothing');
});

Deno.test('the next sign-in works normally after a sign-out or an end', async () => {
  for (const how of ['signOut', 'end'] as const) {
    const r = rig();
    if (how === 'signOut') await r.s.signOut('u1'); else r.s.end();
    await signedIn(r, 'u2');
    assert(r.log.includes('save:u2:T1:America/New_York'), how);
    r.resaves[0](); r.registers[1].resolve('T1'); await tick();
    assertEquals(r.saves.length, 2, `${how}: the new session re-saves on a zone change`);
  }
});

Deno.test('a second setup replaces the watch: one watch at a time', async () => {
  const r = rig();
  await signedIn(r);
  await signedIn(r);
  assertEquals(r.watching(), 1);
});

Deno.test('no token (permission not given): no save, no watch', async () => {
  const r = rig();
  const p = r.s.setup('u1', false);
  r.registers[0].resolve(null); await p;
  assertEquals(r.log, ['register:false']);
  assertEquals(r.watching(), 0);
});

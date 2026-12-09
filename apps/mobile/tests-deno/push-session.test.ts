/**
 * lib/pushSession.ts (local time W2, PR #703 review): a setup or zone re-save still in flight at sign-out must never put the
 * push token back after the delete, nor leave a watch re-saving it for an account that is gone. Every effect is a fake whose
 * promise the test resolves by hand, so each interleaving is driven exactly.
 * Run: `cd apps/mobile/tests-deno && deno test .`
 */
import { assertEquals } from 'jsr:@std/assert';
import { createPushSession } from '../lib/pushSession.ts';

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

function rig() {
  const log: string[] = [];
  const registers: Array<ReturnType<typeof deferred<string | null>>> = [];
  const saves: Array<ReturnType<typeof deferred<boolean>>> = [];
  const resaves: Array<() => void> = [];
  let watching = 0;
  const s = createPushSession({
    register: (prompt) => { log.push(`register:${prompt}`); const d = deferred<string | null>(); registers.push(d); return d.promise; },
    save: (u, t) => { log.push(`save:${u}:${t}`); const d = deferred<boolean>(); saves.push(d); return d.promise.then((v) => { log.push(`saved:${u}`); return v; }); },
    remove: async (u) => { log.push(`remove:${u}`); return true; },
    watch: (resave) => { watching++; resaves.push(resave); log.push('watch'); return () => { watching--; log.push('unwatch'); }; },
  });
  return { s, log, registers, saves, resaves, watching: () => watching };
}

Deno.test('setup registers, saves, then watches', async () => {
  const r = rig();
  const p = r.s.setup('u1', true);
  r.registers[0].resolve('T1'); await tick();
  r.saves[0].resolve(true); await p;
  assertEquals(r.log, ['register:true', 'save:u1:T1', 'saved:u1', 'watch']);
  assertEquals(r.watching(), 1);
});

Deno.test('sign-out while setup still awaits the token: no save and no watch, ever', async () => {
  const r = rig();
  const p = r.s.setup('u1', true);
  await r.s.signOut('u1');
  r.registers[0].resolve('T1'); await p;
  assertEquals(r.log, ['register:true', 'remove:u1']);
  assertEquals(r.watching(), 0);
});

Deno.test('sign-out while the setup save is in flight: the delete waits for it, and no watch starts', async () => {
  const r = rig();
  const p = r.s.setup('u1', true);
  r.registers[0].resolve('T1'); await tick();
  const out = r.s.signOut('u1');
  await tick();
  assertEquals(r.log.includes('remove:u1'), false, 'the delete has not run while the save is outstanding');
  r.saves[0].resolve(true); await out; await p;
  assertEquals(r.log, ['register:true', 'save:u1:T1', 'saved:u1', 'remove:u1'], 'the delete is the last word');
  assertEquals(r.watching(), 0);
});

Deno.test('a failed in-flight save does not block the delete', async () => {
  const r = rig();
  const p = r.s.setup('u1', true);
  r.registers[0].resolve('T1'); await tick();
  const out = r.s.signOut('u1');
  r.saves[0].resolve(false); await out; await p;
  assertEquals(r.log.at(-1), 'remove:u1');
});

Deno.test('a zone re-save whose token arrives after sign-out is never sent', async () => {
  const r = rig();
  const p = r.s.setup('u1', true);
  r.registers[0].resolve('T1'); await tick(); r.saves[0].resolve(true); await p;
  r.resaves[0](); // the zone changed
  await r.s.signOut('u1');
  r.registers[1].resolve('T1'); await tick(); await tick();
  assertEquals(r.log.filter((l) => l.startsWith('save:')).length, 1, 'only the setup save was ever sent');
  assertEquals(r.log.at(-1), 'remove:u1');
  assertEquals(r.watching(), 0);
});

Deno.test('a zone re-save already sending at sign-out finishes BEFORE the delete', async () => {
  const r = rig();
  const p = r.s.setup('u1', true);
  r.registers[0].resolve('T1'); await tick(); r.saves[0].resolve(true); await p;
  r.resaves[0]();
  r.registers[1].resolve('T1'); await tick();
  const out = r.s.signOut('u1');
  await tick();
  assertEquals(r.log.includes('remove:u1'), false);
  r.saves[1].resolve(true); await out;
  assertEquals(r.log.slice(-2), ['saved:u1', 'remove:u1']);
});

Deno.test('a re-save fired by a stale watch after sign-out does nothing', async () => {
  const r = rig();
  const p = r.s.setup('u1', true);
  r.registers[0].resolve('T1'); await tick(); r.saves[0].resolve(true); await p;
  const stale = r.resaves[0];
  await r.s.signOut('u1');
  stale();
  await tick();
  assertEquals(r.registers.length, 1, 'no register, no save');
});

Deno.test('the next sign-in works normally after a sign-out', async () => {
  const r = rig();
  await r.s.signOut('u1');
  const p = r.s.setup('u2', false);
  r.registers[0].resolve('T2'); await tick(); r.saves[0].resolve(true); await p;
  assertEquals(r.log, ['remove:u1', 'register:false', 'save:u2:T2', 'saved:u2', 'watch']);
  r.resaves[0](); r.registers[1].resolve('T2'); await tick();
  assertEquals(r.log.at(-1), 'save:u2:T2', 'the new session re-saves on a zone change');
});

Deno.test('a second setup replaces the watch: one watch at a time', async () => {
  const r = rig();
  for (let i = 0; i < 2; i++) {
    const p = r.s.setup('u1', false);
    r.registers[i].resolve('T1'); await tick(); r.saves[i].resolve(true); await p;
  }
  assertEquals(r.watching(), 1);
});

Deno.test('no token (permission not given): no save, no watch', async () => {
  const r = rig();
  const p = r.s.setup('u1', false);
  r.registers[0].resolve(null); await p;
  assertEquals(r.log, ['register:false']);
  assertEquals(r.watching(), 0);
});

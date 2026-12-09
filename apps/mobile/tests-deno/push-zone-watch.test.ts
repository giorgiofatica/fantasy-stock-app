/**
 * lib/pushZoneWatch.ts (local time W2): a change of the phone's zone re-saves the push token. The feed, the reader and the
 * re-save are fakes, so this runs without React Native.
 * Run: `cd apps/mobile/tests-deno && deno test .`
 */
import { assertEquals } from 'jsr:@std/assert';
import { watchZoneForPush } from '../lib/pushZoneWatch.ts';

function rig(start: string) {
  let zone = start;
  const listeners = new Set<() => void>();
  let resaves = 0;
  const stop = watchZoneForPush({
    subscribe: (l) => { listeners.add(l); return () => { listeners.delete(l); }; },
    readZone: () => zone,
    resave: () => { resaves++; },
  });
  return {
    stop,
    resaves: () => resaves,
    listenerCount: () => listeners.size,
    /** The phone's zone becomes `z` and the store notifies. */
    moveTo: (z: string) => { zone = z; for (const l of [...listeners]) l(); },
    notifyWithoutChange: () => { for (const l of [...listeners]) l(); },
  };
}

Deno.test('a changed zone re-saves once; the same zone does not', () => {
  const r = rig('America/New_York');
  r.notifyWithoutChange();
  assertEquals(r.resaves(), 0);
  r.moveTo('America/Los_Angeles');
  assertEquals(r.resaves(), 1);
  r.notifyWithoutChange();
  assertEquals(r.resaves(), 1, 'already saved this zone');
});

Deno.test('each further move re-saves; going back to an earlier zone counts as a change', () => {
  const r = rig('America/New_York');
  r.moveTo('Europe/London');
  r.moveTo('America/New_York');
  assertEquals(r.resaves(), 2);
});

Deno.test('stopping removes the listener: no re-save after sign-out', () => {
  const r = rig('America/New_York');
  assertEquals(r.listenerCount(), 1);
  r.stop();
  assertEquals(r.listenerCount(), 0);
  r.moveTo('Asia/Kolkata');
  assertEquals(r.resaves(), 0);
});

/**
 * The push token's two database operations (hygiene pre-1.3; F8, migration 20261017000000).
 *  (a) The token lives in push_tokens ONLY: user_profiles.expo_push_token was DROPPED by the migration, so the old fallback
 *      write (and the second clear at sign-out) wrote to a column that no longer exists.
 *  (b) supabase-js RESOLVES a failed write to { error }, it does not throw: a try/catch alone read a failed delete at
 *      sign-out as success. Both operations check the resolved error, and log a constant line with the error CODE only
 *      (a message or details can echo the row; the token is a bearer for the device's pushes).
 * Run: `cd apps/mobile/tests-deno && deno test .`
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { deletePushToken, pushTokenRow, upsertPushToken, type PushTokenClient } from '../lib/pushTokenStore.ts';
import { SOURCES } from './sourceManifest.generated.ts';

type Call = { table: string; op: string; args: unknown[] };
const TOKEN = 'ExponentPushToken[secret-device-bearer]';

type Answer = { error: { code?: string; message?: string; details?: string } | null } | 'throw';

/** A client that records every call; `answer` is what the write resolves to (a function: per call, in order), or 'throw'. */
function fakeClient(answer: Answer | ((callNo: number) => Answer)) {
  const calls: Call[] = [];
  const settle = () => {
    const a = typeof answer === 'function' ? answer(calls.length - 1) : answer; // the call was recorded just before settle(), so its index is length - 1
    return a === 'throw' ? Promise.reject(new Error(`boom ${TOKEN}`)) : Promise.resolve(a);
  };
  const client = {
    from(table: string) {
      return {
        upsert: (...args: unknown[]) => { calls.push({ table, op: 'upsert', args }); return settle(); },
        delete: () => ({ eq: (...args: unknown[]) => { calls.push({ table, op: 'delete.eq', args }); return settle(); } }),
      };
    },
  };
  return { client: client as unknown as PushTokenClient, calls };
}

/** Run `fn` with console.error / console.warn captured. */
async function logged<T>(fn: () => Promise<T>): Promise<{ result: T; lines: unknown[][] }> {
  const lines: unknown[][] = [];
  const keep = { e: console.error, w: console.warn };
  console.error = (...a: unknown[]) => { lines.push(a); };
  console.warn = (...a: unknown[]) => { lines.push(a); };
  try {
    return { result: await fn(), lines };
  } finally {
    console.error = keep.e;
    console.warn = keep.w;
  }
}

Deno.test('save: one upsert on push_tokens (onConflict user_id) and nothing else; true', async () => {
  const { client, calls } = fakeClient({ error: null });
  const { result, lines } = await logged(() => upsertPushToken(client, 'u1', TOKEN));
  assertEquals(result, true);
  assertEquals(calls.length, 1);
  assertEquals(calls[0].table, 'push_tokens');
  assertEquals(calls[0].op, 'upsert');
  const [row, options] = calls[0].args as [Record<string, unknown>, Record<string, unknown>];
  assertEquals([row.user_id, row.token], ['u1', TOKEN]);
  assertEquals(options, { onConflict: 'user_id' });
  assertEquals(lines, []);
});

Deno.test('save: a RESOLVED error is a failure (false, one constant line with the code), and there is no second store to fall back to', async () => {
  const { client, calls } = fakeClient({ error: { code: '42501', message: `permission denied for ${TOKEN}`, details: TOKEN } });
  const { result, lines } = await logged(() => upsertPushToken(client, 'u1', TOKEN));
  assertEquals(result, false);
  assertEquals(calls.map((c) => c.table), ['push_tokens'], 'no user_profiles write after a failed upsert');
  assertEquals(lines, [['[push] saving the push token failed:', '42501']]);
});

Deno.test('save: a throw is a failure too (false, constant line)', async () => {
  const { client } = fakeClient('throw');
  const { result, lines } = await logged(() => upsertPushToken(client, 'u1', TOKEN));
  assertEquals(result, false);
  assertEquals(lines, [['[push] saving the push token failed: threw']]);
});

Deno.test('remove: one delete on push_tokens for this user, and NO write to user_profiles', async () => {
  const { client, calls } = fakeClient({ error: null });
  const { result, lines } = await logged(() => deletePushToken(client, 'u1'));
  assertEquals(result, true);
  assertEquals(calls, [{ table: 'push_tokens', op: 'delete.eq', args: ['user_id', 'u1'] }]);
  assertEquals(lines, []);
});

Deno.test('remove: a RESOLVED error is no longer read as success: false, and one constant line with the code only', async () => {
  const { client } = fakeClient({ error: { code: 'PGRST301', message: `JWT expired ${TOKEN}`, details: 'row u1' } });
  const { result, lines } = await logged(() => deletePushToken(client, 'u1'));
  assertEquals(result, false);
  assertEquals(lines, [['[push] removing the push token failed:', 'PGRST301']]);
  assert(!JSON.stringify(lines).includes('JWT'), 'the message is not logged');
  assert(!JSON.stringify(lines).includes(TOKEN), 'the token is not logged');
});

Deno.test('remove: an error with no code logs "unknown"; a throw is caught: sign-out proceeds either way (it never rejects)', async () => {
  const noCode = await logged(() => deletePushToken(fakeClient({ error: {} }).client, 'u1'));
  assertEquals([noCode.result, noCode.lines], [false, [['[push] removing the push token failed:', 'unknown']]]);
  const threw = await logged(() => deletePushToken(fakeClient('throw').client, 'u1'));
  assertEquals([threw.result, threw.lines], [false, [['[push] removing the push token failed: threw']]]);
});

/** A source file's code, comments stripped, so a comment that names the old column is not a use of it. */
const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

Deno.test('the real token path is the only one: no code in notifications.ts or the store touches user_profiles or expo_push_token', () => {
  for (const f of ['lib/notifications.ts', 'lib/pushTokenStore.ts']) {
    const c = code(SOURCES[f]);
    assert(!c.includes('expo_push_token'), `${f} still names the dropped column`);
    assert(!c.includes("'user_profiles'"), `${f} still writes user_profiles`);
  }
  // notifications.ts goes through the store, with the real client, and swallows nothing itself
  const n = code(SOURCES['lib/notifications.ts']);
  assert(n.includes('return upsertPushToken(supabase, userId, token, readDeviceZoneRead());'), 'every save carries the zone read now');
  assert(n.includes('remove: (userId) => deletePushToken(supabase, userId),'), 'sign-out deletes through the store');
  assert(!/catch\s*\{\s*\}/.test(n), 'no empty catch left in notifications.ts');
});

Deno.test('the store checks the resolved error and logs the code only (never the message)', () => {
  const c = code(SOURCES['lib/pushTokenStore.ts']);
  assertEquals((c.match(/if \(error\) \{/g) ?? []).length, 2, 'both operations check { error }');
  assertEquals((c.match(/codeOf\(error\)/g) ?? []).length, 2);
  assert(!/error\.message|error\.details|\$\{error/.test(c), 'no error text in a log line');
});

// ---- local time W2: the phone's zone beside its token ------------------------------------------------------------------

const NOW = '2026-12-09T12:00:00.000Z';

Deno.test('row: a zone read from the calendar or Intl is a time_zone key; nothing else is added', () => {
  assertEquals(pushTokenRow('u1', TOKEN, NOW, { zone: 'America/Los_Angeles', source: 'calendar' }), {
    user_id: 'u1', token: TOKEN, updated_at: NOW, time_zone: 'America/Los_Angeles',
  });
  assertEquals(pushTokenRow('u1', TOKEN, NOW, { zone: 'Asia/Kolkata', source: 'intl' }).time_zone, 'Asia/Kolkata');
});

Deno.test('row: no zone, an unreadable zone (fallback) or an empty one OMITS the key (never null, never the market zone), so a stored zone survives', () => {
  const old = { user_id: 'u1', token: TOKEN, updated_at: NOW };
  assertEquals(pushTokenRow('u1', TOKEN, NOW, undefined), old);
  assertEquals(pushTokenRow('u1', TOKEN, NOW, null), old);
  assertEquals(pushTokenRow('u1', TOKEN, NOW, { zone: 'America/New_York', source: 'fallback' }), old);
  assertEquals(pushTokenRow('u1', TOKEN, NOW, { zone: '', source: 'calendar' }), old);
  assert(!('time_zone' in pushTokenRow('u1', TOKEN, NOW, { zone: 'America/New_York', source: 'fallback' })), 'the key is absent, not undefined');
});

Deno.test('save with a zone: ONE upsert carrying time_zone, same conflict key', async () => {
  const { client, calls } = fakeClient({ error: null });
  const { result, lines } = await logged(() => upsertPushToken(client, 'u1', TOKEN, { zone: 'America/Los_Angeles', source: 'calendar' }));
  assertEquals(result, true);
  assertEquals(calls.length, 1);
  const [row, options] = calls[0].args as [Record<string, unknown>, Record<string, unknown>];
  assertEquals(row.time_zone, 'America/Los_Angeles');
  assertEquals(options, { onConflict: 'user_id' });
  assertEquals(lines, []);
});

Deno.test('save with no readable zone: the payload has no time_zone key at all (the old-build shape)', async () => {
  const { client, calls } = fakeClient({ error: null });
  await logged(() => upsertPushToken(client, 'u1', TOKEN, { zone: 'America/New_York', source: 'fallback' }));
  const [row] = calls[0].args as [Record<string, unknown>];
  assertEquals(Object.keys(row).sort(), ['token', 'updated_at', 'user_id']);
});

Deno.test('a zone refused 23514 is retried ONCE without it, and the TOKEN lands (true)', async () => {
  const { client, calls } = fakeClient((n) => (n === 0 ? { error: { code: '23514', message: `violates ${TOKEN}` } } : { error: null }));
  const { result, lines } = await logged(() => upsertPushToken(client, 'u1', TOKEN, { zone: 'Not A Zone', source: 'calendar' }));
  assertEquals(result, true);
  assertEquals(calls.length, 2);
  assertEquals((calls[0].args[0] as Record<string, unknown>).time_zone, 'Not A Zone');
  assertEquals('time_zone' in (calls[1].args[0] as Record<string, unknown>), false, 'the retry omits the key, so a stored zone is not wiped');
  assertEquals(lines, [['[push] the time zone was refused; saving the token without it:', '23514']]);
  assert(!JSON.stringify(lines).includes(TOKEN));
});

Deno.test('the retry that also fails is a failure (false, one constant line); any other error is NOT retried', async () => {
  const both = fakeClient({ error: { code: '23514' } });
  const r1 = await logged(() => upsertPushToken(both.client, 'u1', TOKEN, { zone: 'x y', source: 'intl' }));
  assertEquals(r1.result, false);
  assertEquals(both.calls.length, 2, 'exactly one retry');
  assertEquals(r1.lines.at(-1), ['[push] saving the push token failed:', '23514']);
  const other = fakeClient({ error: { code: '42501' } });
  const r2 = await logged(() => upsertPushToken(other.client, 'u1', TOKEN, { zone: 'Europe/London', source: 'intl' }));
  assertEquals([r2.result, other.calls.length], [false, 1]);
  const noZone = fakeClient({ error: { code: '23514' } }); // a 23514 with no zone sent is not ours to retry
  const r3 = await logged(() => upsertPushToken(noZone.client, 'u1', TOKEN));
  assertEquals([r3.result, noZone.calls.length], [false, 1]);
});

Deno.test('notifications.ts reads the zone fresh on every save and watches it while a token is registered; sign-out stops the watch', () => {
  const n = code(SOURCES['lib/notifications.ts']);
  // The ORDER (sign-out stops the watch, waits for writes already sent, then deletes) is tested on lib/pushSession.ts itself.
  assert(n.includes('const pushSession = createPushSession({'), 'setup, re-save and sign-out share one ordered session');
  assert(n.includes('save: savePushToken,') && n.includes('register: registerForPushNotifications,'));
  assert(n.includes('watch: (resave) => watchZoneForPush({ subscribe: subscribeDeviceTimeZone, readZone: readDeviceTimeZone, resave }),'));
  assert(n.includes('await pushSession.signOut(userId);') && n.includes('await pushSession.setup(userId, prompt);'));
  assert(!/savePushToken\(userId, token\)/.test(n), 'no save outside the session (a stray one could outlive sign-out)');
  assert(code(SOURCES['lib/pushSession.ts']).includes('deps.register(false)'), 'the re-save never raises the permission prompt');
});

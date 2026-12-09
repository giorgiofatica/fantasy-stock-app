/**
 * Hermetic tests for ./recipient-zone.ts (local time W2): what a resolved push_tokens read means.
 * Run: deno test --frozen --allow-read --allow-env supabase/functions/draft-order-notify/recipient-zone.test.ts
 */
import { assertEquals } from 'jsr:@std/assert';
import { getRecipientZone, recipientZoneFrom } from './recipient-zone.ts';

const ET = { zone: 'America/New_York', lookupFailed: false };

Deno.test('a stored zone the runtime knows is used; no row or NULL is ET', () => {
  assertEquals(recipientZoneFrom({ time_zone: 'America/Los_Angeles' }, null), { zone: 'America/Los_Angeles', lookupFailed: false });
  assertEquals(recipientZoneFrom(null, null), ET);
  assertEquals(recipientZoneFrom({ time_zone: null }, null), ET);
  assertEquals(recipientZoneFrom({}, null), ET);
});

Deno.test('an unknown or malformed stored value is ET (the database only checks the shape of the name)', () => {
  for (const v of ['Mars/Olympus', '', 'x y', 5, true]) assertEquals(recipientZoneFrom({ time_zone: v }, null), ET, JSON.stringify(v));
});

Deno.test('a missing column or relation is ET and NOT a failure (deploy before db push is safe)', () => {
  for (const code of ['42703', 'PGRST204', '42P01', 'PGRST205']) assertEquals(recipientZoneFrom(null, { code }), ET, code);
});

Deno.test('any other error is a failed lookup (retry), never a guess', () => {
  for (const code of ['XX000', '42501', 'PGRST301', undefined]) {
    assertEquals(recipientZoneFrom({ time_zone: 'America/Los_Angeles' }, { code }), { zone: 'America/New_York', lookupFailed: true }, String(code));
  }
});

function admin(result: unknown | 'throw') {
  const calls: string[] = [];
  const chain = {
    select: (c: string) => { calls.push('select:' + c); return chain; },
    eq: (c: string, v: string) => { calls.push('eq:' + c + '=' + v); return chain; },
    maybeSingle: () => (result === 'throw' ? Promise.reject(new Error('boom')) : Promise.resolve(result)),
  };
  return { client: { from: (t: string) => { calls.push('from:' + t); return chain; } }, calls };
}

Deno.test('getRecipientZone reads push_tokens.time_zone for that user and returns the zone', async () => {
  const a = admin({ data: { time_zone: 'Asia/Kolkata' }, error: null });
  assertEquals(await getRecipientZone(a.client, 'u1'), { zone: 'Asia/Kolkata', lookupFailed: false });
  assertEquals(a.calls, ['from:push_tokens', 'select:time_zone', 'eq:user_id=u1']);
});

Deno.test('getRecipientZone: a RESOLVED error is checked (not only a throw), and a throw is a failed lookup; no message is logged', async () => {
  const lines: unknown[][] = [];
  const keep = console.error;
  console.error = (...a: unknown[]) => { lines.push(a); };
  try {
    assertEquals((await getRecipientZone(admin({ data: null, error: { code: 'XX000', message: 'secret ExponentPushToken[x]' } }).client, 'u1')).lookupFailed, true);
    assertEquals((await getRecipientZone(admin('throw').client, 'u1')).lookupFailed, true);
  } finally {
    console.error = keep;
  }
  assertEquals(lines.length, 2);
  assertEquals(JSON.stringify(lines).includes('ExponentPushToken'), false);
  assertEquals(JSON.stringify(lines).includes('boom'), false);
});

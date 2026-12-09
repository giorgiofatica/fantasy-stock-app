/**
 * Onboarding finish-and-feel, workstream 2 (plan 2026-11-25, Part 2 item 1): the "Open Mail" button's one action.
 *
 *   cd apps/mobile/tests-deno && deno test open-mail.test.ts
 */
import { assert, assertEquals, assertFalse } from 'jsr:@std/assert';
import { canShowOpenMail, MAIL_URL, openMail } from '../lib/shell/openMail.ts';

Deno.test('openMail: asks the phone to open the stock Mail app, once', async () => {
  const seen: string[] = [];
  assert(await openMail((url) => { seen.push(url); return Promise.resolve(); }));
  assertEquals(seen, [MAIL_URL]);
  assertEquals(MAIL_URL, 'message://');
});

Deno.test('openMail: a phone that cannot open it (no Mail app) resolves false and never throws', async () => {
  assertFalse(await openMail(() => Promise.reject(new Error('Unable to open URL: message://'))));
  assertFalse(await openMail(() => { throw new Error('sync'); }));
});

Deno.test('canShowOpenMail: shown only when the phone answers exactly true for message://', async () => {
  const asked: string[] = [];
  assert(await canShowOpenMail((u) => { asked.push(u); return Promise.resolve(true); }));
  assertEquals(asked, [MAIL_URL]);
  assertFalse(await canShowOpenMail(() => Promise.resolve(false)));
  assertFalse(await canShowOpenMail(() => Promise.resolve(undefined)));
  assertFalse(await canShowOpenMail(() => Promise.resolve('yes')));
});

Deno.test('canShowOpenMail: a rejection or a throw hides the button (the screen stays exactly as it was)', async () => {
  assertFalse(await canShowOpenMail(() => Promise.reject(new Error('not allowed'))));
  assertFalse(await canShowOpenMail(() => { throw new Error('sync'); }));
});

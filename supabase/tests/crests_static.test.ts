/**
 * Crests migrations: every text -> uuid cast goes through public._crest_uuid (Copilot on #650). Postgres does not
 * promise to evaluate AND / join predicates in order, so "x ~* '<uuid re>' and x::uuid" can raise 22P02 on a bot id;
 * a CASE is not enough inside plpgsql either (a custom plan may fold a constant cast). No PGlite plan can be forced to
 * misorder, so this is a STATIC guard, plus the helper's behaviour (crests_security runs it on real Postgres).
 *
 *   deno test --frozen --allow-read supabase/tests/crests_static.test.ts
 */
import { assertEquals } from 'jsr:@std/assert';

const DIR = new URL('../migrations/', import.meta.url);
// The two casts allowed: inside the helper itself, and the freeze trigger's, which runs only inside a plpgsql
// IF on the uuid shape (and is 20261125000001's body verbatim; crests_freeze_body diffs it).
const ALLOWED = [
  '    return lower(p_text)::uuid;',
  '        from public.user_profiles p where p.id = new.user_id::uuid;',
];

Deno.test('crests migrations: no text -> uuid cast outside _crest_uuid', async () => {
  const found: string[] = [];
  for await (const e of Deno.readDir(DIR)) {
    if (!e.isFile || !/^20261216000\d{3}_crests_.*\.sql$/.test(e.name)) continue;
    const lines = (await Deno.readTextFile(new URL(e.name, DIR))).split('\n');
    lines.forEach((l, i) => {
      if (/^\s*--/.test(l) || !/::uuid\b/.test(l)) return;
      if (!ALLOWED.includes(l)) found.push(`${e.name}:${i + 1}: ${l.trim()}`);
    });
  }
  assertEquals(found, [], 'use public._crest_uuid(x) for every text -> uuid cast');
});

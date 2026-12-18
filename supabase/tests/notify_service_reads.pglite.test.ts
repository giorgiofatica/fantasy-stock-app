/**
 * Every table draft-order-notify reads with the service role must be readable BY the service role.
 *
 * WHY (2026-12-18, build 18 phone pass step 35): 20261211000000_claims.sql revoked ALL on public.claims
 * from service_role (and pinned that in claims.pglite.test.ts), while draft-order-notify/run.ts reads
 * `claims` with the service role to word the claim_won push. Every claim_won push since claims shipped
 * hit permission denied and settled 'failed' / 'lookup_failed' (4 of 4 in prod), while the draft pushes
 * from the same function sent fine. The notify tests mock the client, so no test could see the grant.
 *
 * This test closes that gap structurally: it collects every `.from('<table>')` in the files the
 * function runs, applies the REAL migration chain, and asserts service_role holds SELECT on each.
 * A new read of a locked table now fails here, not in a user's missing notification.
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { PGlite } from 'npm:@electric-sql/pglite@0.2';
import { loadChain } from './full_chain.ts';

const FILES = [
  '../functions/draft-order-notify/run.ts',
  '../functions/draft-order-notify/recipient-zone.ts',
  '../functions/_shared/push.ts', // getTargetToken
];

async function tablesRead(): Promise<string[]> {
  const out = new Set<string>();
  for (const f of FILES) {
    const src = await Deno.readTextFile(new URL(f, import.meta.url));
    for (const m of src.matchAll(/\.from\(\s*'([a-z_]+)'\s*\)/g)) out.add(m[1]);
  }
  return [...out].sort();
}

Deno.test('draft-order-notify: service_role can SELECT every table the function reads (claims included)', async () => {
  const tables = await tablesRead();
  assert(tables.includes('claims') && tables.includes('league_notifications'), `parsed: ${tables.join(', ')}`);
  const db = new PGlite();
  await loadChain(db);
  const denied: string[] = [];
  for (const t of tables) {
    const exists = (await db.query<{ r: string | null }>(`select to_regclass($1)::text r`, [`public.${t}`])).rows[0].r;
    assert(exists, `public.${t} is read by the function but does not exist in the chain`);
    const ok = (await db.query<{ h: boolean }>(`select has_table_privilege('service_role', $1, 'SELECT') h`, [`public.${t}`])).rows[0].h;
    if (!ok) denied.push(t);
  }
  assertEquals(denied, [], 'service_role lacks SELECT on a table draft-order-notify reads');
});

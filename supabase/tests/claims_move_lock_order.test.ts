/**
 * PR #705 review: the claims move must take the league row BEFORE the claims, the order scrub_deleted_manager and
 * take_over_team use (league, then claims). Its repair_log insert takes a key-share lock on the league through the foreign
 * key, so locking claims first could deadlock with a writer that holds the league and wants the claims. PGlite has one
 * connection and cannot race two transactions, so the order is pinned on the migration text, in the LATEST migration
 * that defines the function (a later re-creation has to keep the order too).
 * Run: deno test --allow-read supabase/tests/claims_move_lock_order.test.ts
 */
import { assert } from 'jsr:@std/assert';

const DIR = new URL('../migrations/', import.meta.url);

function latestBody(fn: string): { file: string; body: string } {
  const def = `create or replace function public.${fn}(`;
  const files = [...Deno.readDirSync(DIR)].filter((e) => e.isFile && /^\d{14}_.*\.sql$/.test(e.name)).map((e) => e.name).sort();
  let found: { file: string; body: string } | null = null;
  for (const file of files) {
    const sql = Deno.readTextFileSync(new URL(file, DIR));
    const start = sql.lastIndexOf(def);
    if (start < 0) continue;
    const open = sql.indexOf('$$', start);
    found = { file, body: sql.slice(open, sql.indexOf('$$', open + 2)).replace(/--.*$/gm, '') };
  }
  assert(found, `no migration defines ${fn}`);
  return found;
}

Deno.test('_claims_move_league locks: the run, then the league row, then the claims (the order every writer shares)', () => {
  const { file, body: b } = latestBody('_claims_move_league');
  assert(file >= '20270103000000', `latest definition is in ${file}`);
  const run = b.indexOf("pg_advisory_xact_lock(hashtextextended('claims-run:'");
  const league = b.search(/from public\.leagues l where l\.id = p_league_id for key share/);
  const claims = b.search(/from public\.claims c\s+where c\.league_id = p_league_id and c\.status = 'pending'\s+order by c\.id\s+for update/);
  assert(run >= 0 && league >= 0 && claims >= 0, `locks present: run ${run}, league ${league}, claims ${claims}`);
  assert(run < league && league < claims, 'order: run < league < claims');
  const firstWrite = b.search(/insert into public\.repair_log|update public\.claims/);
  assert(firstWrite > claims, 'no write before every lock is held');
});

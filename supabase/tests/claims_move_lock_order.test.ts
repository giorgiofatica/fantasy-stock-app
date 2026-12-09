/**
 * PR #705 review: the claims move must take the league row BEFORE the claims, the order scrub_deleted_manager and
 * take_over_team use (league, then claims). Its repair_log insert takes a key-share lock on the league through the foreign
 * key, so locking claims first could deadlock with a writer that holds the league and wants the claims. PGlite has one
 * connection and cannot race two transactions, so the order is pinned on the migration text itself.
 * Run: deno test --allow-read supabase/tests/claims_move_lock_order.test.ts
 */
import { assert } from 'jsr:@std/assert';

const SQL = Deno.readTextFileSync(new URL('../migrations/20261224000000_claims_run_check_and_move.sql', import.meta.url));

function body(fn: string): string {
  const start = SQL.indexOf(`create or replace function public.${fn}(`);
  assert(start >= 0, `${fn} not found`);
  const open = SQL.indexOf('$$', start);
  const close = SQL.indexOf('$$', open + 2);
  return SQL.slice(open, close).replace(/--.*$/gm, '');
}

Deno.test('_claims_move_league locks: the run, then the league row, then the claims (the order every writer shares)', () => {
  const b = body('_claims_move_league');
  const run = b.indexOf("pg_advisory_xact_lock(hashtextextended('claims-run:'");
  const league = b.search(/from public\.leagues l where l\.id = p_league_id for key share/);
  const claims = b.search(/from public\.claims c\s+where c\.league_id = p_league_id and c\.status = 'pending'\s+order by c\.id\s+for update/);
  assert(run >= 0 && league >= 0 && claims >= 0, `locks present: run ${run}, league ${league}, claims ${claims}`);
  assert(run < league && league < claims, 'order: run < league < claims');
  const firstWrite = b.search(/insert into public\.repair_log|update public\.claims/);
  assert(firstWrite > claims, 'no write before every lock is held');
});

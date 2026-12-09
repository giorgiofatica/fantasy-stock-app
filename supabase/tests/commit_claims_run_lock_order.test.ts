/**
 * commit_claims_run must take the league row FIRST, before any other lock (20261225000000; the #705 review finding,
 * applied to the commit). Its claims_runs, league_notifications and trades inserts each take a key-share lock on the
 * league through the foreign key. scrub_deleted_manager locks the league FOR UPDATE and then deletes the account's
 * pending claims; finalize_league_draft locks it FOR UPDATE and then takes 'waiver-order:'. A commit that took the
 * claims or the advisory locks before the league could deadlock with either. PGlite has one connection
 * and cannot race two transactions, so the order is pinned on the migration text, in the LATEST migration that
 * defines the function (a later re-creation has to keep the order too).
 * Run: deno test --allow-read supabase/tests/commit_claims_run_lock_order.test.ts
 */
import { assert, assertEquals } from 'jsr:@std/assert';

const DIR = new URL('../migrations/', import.meta.url);
const DEF = 'create or replace function public.commit_claims_run(';

function latestDefinition(): { file: string; sql: string } {
  const files = [...Deno.readDirSync(DIR)]
    .filter((e) => e.isFile && /^\d{14}_.*\.sql$/.test(e.name))
    .map((e) => e.name)
    .sort();
  let found: { file: string; sql: string } | null = null;
  for (const file of files) {
    const sql = Deno.readTextFileSync(new URL(file, DIR));
    if (sql.includes(DEF)) found = { file, sql };
  }
  assert(found, 'no migration defines commit_claims_run');
  return found;
}

function body(sql: string): string {
  const start = sql.lastIndexOf(DEF);
  const open = sql.indexOf('$$', start);
  const close = sql.indexOf('$$', open + 2);
  return sql.slice(open, close).replace(/--.*$/gm, '');
}

Deno.test('the latest commit_claims_run is 20261225000000 or later', () => {
  const { file } = latestDefinition();
  assert(file >= '20261225000000', `latest definition is in ${file}`);
});

Deno.test('commit_claims_run locks: the league row, then the run, the order, the claims, then writes', () => {
  const b = body(latestDefinition().sql);
  const run = b.indexOf("pg_advisory_xact_lock(hashtextextended('claims-run:'");
  const order = b.indexOf("pg_advisory_xact_lock(hashtextextended('waiver-order:'");
  const league = b.search(/perform 1 from public\.leagues l where l\.id = p_league_id for key share;/);
  const claims = b.search(/from public\.claims c\s+where c\.league_id = p_league_id and c\.status = 'pending'\s+order by c\.id\s+for update/);
  assert(run >= 0 && order >= 0 && league >= 0 && claims >= 0,
    `locks present: run ${run}, order ${order}, league ${league}, claims ${claims}`);
  assert(league < run && run < order && order < claims, 'order: league < run < waiver order < claims');
  // The league row is the FIRST lock of any kind: finalize_league_draft holds the league FOR UPDATE and then wants
  // 'waiver-order:', so the commit must never wait for the league while holding an advisory lock.
  const firstLock = b.search(/pg_advisory_xact_lock|for (key share|share|update|no key update)\b/);
  assertEquals(firstLock, b.indexOf('for key share', league), 'the league key share is the first lock taken');
  // Nothing reaches a claim, or a foreign key to the league, before every lock is held.
  const firstClaimsTouch = b.search(/from public\.claims\b|update public\.claims\b/);
  assertEquals(firstClaimsTouch, claims, 'the first statement over claims is the lock itself');
  const firstWrite = b.search(/insert into public\.|update public\.|delete from public\.|"record_trade_atomic"\(/);
  assert(firstWrite > claims, 'no write before every lock is held');
  // Only one league lock, and never a stronger one (FOR KEY SHARE does not block plain UPDATEs of leagues).
  assertEquals(b.match(/from public\.leagues\b[^;]*for (key share|share|update|no key update)/g)?.length, 1);
});

// PR #707 review: every holder of 'waiver-order:' takes the league row first. _waiver_order_fill (via claims_run_state)
// and reset_due_waiver_orders insert waiver_order_meta after the advisory lock, and that foreign key takes the key share
// on the league, the reverse of finalize_league_draft's league FOR UPDATE -> 'waiver-order:'.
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

for (const [fn, id] of [['_waiver_order_fill', 'p_league_id'], ['reset_due_waiver_orders', 'v_l.id']] as const) {
  Deno.test(`${fn}: the league key share comes before 'waiver-order:' and before the waiver_order_meta write`, () => {
    const { file, body: b } = latestBody(fn);
    assert(file >= '20261225000000', `latest ${fn} is in ${file}`);
    const league = b.indexOf(`perform 1 from public.leagues l where l.id = ${id} for key share;`);
    const order = b.indexOf("pg_advisory_xact_lock(hashtextextended('waiver-order:'");
    const meta = b.indexOf('insert into public.waiver_order_meta');
    assert(league >= 0 && order >= 0 && meta >= 0, `present: league ${league}, order ${order}, meta ${meta}`);
    assert(league < order && order < meta, 'order: league < waiver order < meta write');
    assertEquals(b.search(/pg_advisory_xact_lock|for (key share|share|update|no key update)\b/), b.indexOf('for key share', league),
      'the league key share is the first lock taken');
  });
}

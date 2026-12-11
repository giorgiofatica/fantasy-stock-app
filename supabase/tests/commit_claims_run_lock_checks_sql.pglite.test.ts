/**
 * docs/security/2026-12-25-commit-claims-run-league-lock-checks.sql, run whole on the migration chain: every
 * statement returns what its EXPECT line says.
 *
 * Why this exists: the live prosrc KEEPS comments, and commit_claims_run_lock_order.test.ts strips them before it
 * reads the body. Statement B once matched a comment that quotes 'waiver-order:' above the locks, so it reported
 * in_order = false on a correct prod body (2026-12-09). Running the file itself, on the real chain, is the only test
 * that sees what the SQL editor sees.
 *
 *   deno test --frozen --allow-read --allow-env supabase/tests/commit_claims_run_lock_checks_sql.pglite.test.ts
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { PGlite } from 'npm:@electric-sql/pglite@0.2';
import { loadChain, migrationFiles } from './full_chain.ts';

const FILE = new URL('../../docs/security/2026-12-25-commit-claims-run-league-lock-checks.sql', import.meta.url);

// deno-lint-ignore no-explicit-any
type Row = any;

Deno.test({
  name: 'docs/security/2026-12-25-commit-claims-run-league-lock-checks.sql: every EXPECT holds on the chain',
  sanitizeResources: false,
  sanitizeOps: false,
  async fn() {
    const db = new PGlite();
    await loadChain(db);
    // The editor's supabase_migrations table, as the CLI keeps it.
    await db.exec(`create schema if not exists supabase_migrations;
                   create table if not exists supabase_migrations.schema_migrations (version text primary key)`);
    for (const f of await migrationFiles()) {
      await db.query(`insert into supabase_migrations.schema_migrations values ($1) on conflict do nothing`, [f.slice(0, 14)]);
    }

    const sql = await Deno.readTextFile(FILE);
    // deno-lint-ignore no-explicit-any
    const results = (await db.exec(sql)) as any[];
    const rows = results.map((r) => r.rows as Row[]);
    // In file order: A, A2, B, D, C.
    assertEquals(rows.length, 5, 'five statements');
    const [a, a2, b, d, c] = rows;

    assertEquals(a.length, 1, 'A: one commit_claims_run');
    assertEquals(a[0].prosecdef, true);
    assertEquals(a[0].proconfig, ['search_path=public, pg_temp']);
    assertEquals(a[0].proacl, ['postgres=X/postgres', 'service_role=X/postgres']);

    assertEquals(a2, [], 'A2: the assertion returns nothing');

    assertEquals(b, [{ all_found: true, in_order: true }], 'B: the league lock first, then the run, the order, the claims');

    assertEquals(d.map((r: Row) => [r.proname, r.league_first, r.proacl]), [
      ['_waiver_order_fill', true, ['postgres=X/postgres']],
      ['reset_due_waiver_orders', true, ['postgres=X/postgres', 'service_role=X/postgres']],
    ], 'D: both waiver-order holders take the league first; ACLs unchanged');

    assertEquals(c, [{ version: '20261225000000' }], 'C: the migration is recorded');

    // A body whose league lock comes AFTER the other locks, with a comment above them saying "for key share": B must
    // not be satisfied by the prose (Copilot on #712). The change is rolled back.
    const def = (await db.query<Row>(`select pg_get_functiondef('public.commit_claims_run(uuid, date, jsonb)'::regprocedure) d`)).rows[0].d as string;
    const LOCK = 'perform 1 from public.leagues l where l.id = p_league_id for key share;';
    const WAIVER = "perform pg_advisory_xact_lock(hashtextextended('waiver-order:' || p_league_id::text, 0));";
    assert(def.includes(LOCK) && def.includes(WAIVER), 'the decoy needs both statements to move');
    const decoy = def.replace(LOCK, '-- the league row is taken for key share first').replace(WAIVER, `${WAIVER}\n  ${LOCK}`);
    await db.exec('begin');
    await db.exec(decoy);
    // deno-lint-ignore no-explicit-any
    const again = ((await db.exec(sql)) as any[]).map((r) => r.rows as Row[]);
    await db.exec('rollback');
    assertEquals(again[2], [{ all_found: true, in_order: false }], 'B: a comment cannot stand in for the league lock');

    // The same decoy for D, on _waiver_order_fill: its league lock moved after 'waiver-order:', a comment above it.
    const fill = (await db.query<Row>(`select pg_get_functiondef('public._waiver_order_fill(uuid)'::regprocedure) d`)).rows[0].d as string;
    assert(fill.includes(LOCK) && fill.includes(WAIVER), 'the D decoy needs both statements to move');
    await db.exec('begin');
    await db.exec(fill.replace(LOCK, '-- the league row is taken for key share first').replace(WAIVER, `${WAIVER}\n  ${LOCK}`));
    // deno-lint-ignore no-explicit-any
    const againD = ((await db.exec(sql)) as any[]).map((r) => r.rows as Row[]);
    await db.exec('rollback');
    assertEquals(againD[3].map((r: Row) => [r.proname, r.league_first]), [['_waiver_order_fill', false], ['reset_due_waiver_orders', true]], 'D: a comment cannot stand in either');
  },
});

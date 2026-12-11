/**
 * docs/security/2026-12-26-record-trade-league-lock-checks.sql, run whole on the migration chain (bounded at
 * 20261226000000): every statement returns what its EXPECT line says, and decoy bodies (the lock moved, a comment or a
 * commented-out copy standing in for it, the old comment back) turn the matching check false.
 *
 * Also a smoke run of the new record_trade_atomic AS service_role (the edge function's role): the league key share
 * needs UPDATE on leagues under SECURITY INVOKER, and the trades INSERT's foreign-key check must find that lock already
 * held. PGlite has one connection, so the deadlock itself cannot be raced here; the order is pinned by
 * record_trade_atomic_lock_order.test.ts and statement B below.
 *
 *   deno test --frozen --allow-read --allow-env supabase/tests/record_trade_lock_checks_sql.pglite.test.ts
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { PGlite } from 'npm:@electric-sql/pglite@0.2';
import { applyFrom, loadChain, migrationFiles } from './full_chain.ts';

const VERSION = '20261226000000';
const FILE = new URL('../../docs/security/2026-12-26-record-trade-league-lock-checks.sql', import.meta.url);
const SIG13 = 'uuid, uuid, text, text, numeric, numeric, numeric, uuid, uuid[], text[], jsonb, jsonb, uuid';

// deno-lint-ignore no-explicit-any
type Row = any;

Deno.test({
  name: 'docs/security/2026-12-26-record-trade-league-lock-checks.sql: every EXPECT holds on the chain; decoys fail',
  sanitizeResources: false,
  sanitizeOps: false,
  async fn() {
    const db = new PGlite();
    await loadChain(db, { untilBefore: VERSION });
    const applied = await applyFrom(db, VERSION, { untilBefore: `${Number(VERSION) + 1}` });
    assertEquals(applied, [`${VERSION}_record_trade_league_lock.sql`]);

    // The editor's supabase_migrations table, as the CLI keeps it (every version up to this one).
    await db.exec(`create schema if not exists supabase_migrations;
                   create table if not exists supabase_migrations.schema_migrations (version text primary key)`);
    for (const f of await migrationFiles()) {
      if (f.slice(0, 14) > VERSION) break;
      await db.query(`insert into supabase_migrations.schema_migrations values ($1) on conflict do nothing`, [f.slice(0, 14)]);
    }

    const sql = await Deno.readTextFile(FILE);
    // deno-lint-ignore no-explicit-any
    const run = async () => ((await db.exec(sql)) as any[]).map((r) => r.rows as Row[]);
    const rows = await run();
    // In file order: A, A2, B, C, D, E.
    assertEquals(rows.length, 6, 'six statements');
    const [a, a2, b, c, d, e] = rows;

    assertEquals(a.map((r: Row) => [r.proname, r.prosecdef, r.proconfig, r.proacl]), [
      ['complete_league_season', true, ['search_path=public'], ['postgres=X/postgres', 'service_role=X/postgres']],
      ['record_trade_atomic', false, ['search_path=public, pg_temp', 'lock_timeout=5s'], ['postgres=X/postgres', 'service_role=X/postgres']],
    ], 'A: ACLs and settings as prod has them');
    assertEquals(a2, [], 'A2: the assertion returns nothing');
    assertEquals(b, [{ all_found: true, in_order: true, once: true }], 'B: league key share < record-trade: < read < insert');
    assertEquals(c, [{ all_found: true, in_order: true, comment_fixed: true }], 'C: complete_league_season order + comment');
    assertEquals(d.map((r: Row) => r.proname), ['complete_league_season', 'record_trade_atomic'], 'D: the two holders');
    assertEquals(e, [{ version: VERSION }], 'E: the migration is recorded');

    // ---- decoys: each is applied in a transaction and rolled back ----------------------------------------------
    const rtDef = (await db.query<Row>(`select pg_get_functiondef('public.record_trade_atomic(${SIG13})'::regprocedure) d`)).rows[0].d as string;
    const LOCK = 'perform 1 from public.leagues l where l.id = p_league_id for key share;';
    const TRADE = "perform pg_advisory_xact_lock(hashtextextended('record-trade:' || p_league_id::text, 0));";
    assert(rtDef.includes(LOCK) && rtDef.includes(TRADE), 'the decoys need both statements');
    const withDecoy = async (def: string) => {
      await db.exec('begin');
      await db.exec(def);
      const r = await run();
      await db.exec('rollback');
      return r;
    };

    // 1. The key share moved AFTER the advisory lock; prose AND a commented-out copy left in its place.
    const moved = rtDef.replace(LOCK, `-- the league row is taken for key share first\n  -- ${LOCK}`).replace(TRADE, `${TRADE}\n  ${LOCK}`);
    assertEquals((await withDecoy(moved))[2], [{ all_found: true, in_order: false, once: true }], 'B: a comment cannot stand in');

    // 2. The key share removed; only a commented-out copy remains.
    const gone = rtDef.replace(LOCK, `-- ${LOCK}`);
    assertEquals((await withDecoy(gone))[2], [{ all_found: false, in_order: false, once: false }], 'B: a commented-out lock is not a lock');

    // 3. complete_league_season with the advisory key BEFORE its row lock (a comment quoting the old order above it),
    //    and the old comment back.
    const clDef = (await db.query<Row>(`select pg_get_functiondef('public.complete_league_season(uuid, text, text)'::regprocedure) d`)).rows[0].d as string;
    const ROW = 'SELECT * INTO v_league FROM leagues WHERE id = p_league_id FOR UPDATE;';
    const CTRADE = "PERFORM pg_advisory_xact_lock(hashtextextended('record-trade:' || p_league_id::text, 0));";
    assert(clDef.includes(ROW) && clDef.includes(CTRADE), 'the C decoy needs both statements');
    const swapped = clDef.replace(CTRADE, `-- ${ROW}`).replace(ROW, `${CTRADE}\n  ${ROW}\n  -- its own league read is a plain SELECT, so it never waits on the row lock.`);
    assertEquals((await withDecoy(swapped))[3], [{ all_found: true, in_order: false, comment_fixed: false }], 'C: order and comment both caught');

    // 4. A third function that takes the key (D lists it), and a comment-only mention (D does not).
    const extra = await withDecoy(`create function public.decoy_holder(p_league_id uuid) returns void language plpgsql as $f$
      begin
        -- ${TRADE}
        ${TRADE}
      end $f$;
      create function public.decoy_comment(p_league_id uuid) returns void language plpgsql as $f$
      begin
        -- ${TRADE}
        null;
      end $f$;`);
    assertEquals(extra[4].map((r: Row) => r.proname), ['complete_league_season', 'decoy_holder', 'record_trade_atomic'], 'D: a new holder shows; a comment does not');

    // ---- smoke: the new body runs as service_role, through the INSERT -------------------------------------------
    const U = '00000000-0000-4000-8000-0000000000a1';
    const L = '00000000-0000-4000-8000-0000000000b1';
    const MISSING = '00000000-0000-4000-8000-0000000000b9';
    await db.query(`insert into auth.users (id, email) values ($1, 'a1@example.test')`, [U]);
    await db.query(`insert into leagues (id, name, commissioner_id, invite_code, num_participants, league_type, num_weeks, playoff_teams, stake_mode, budget_amount, num_rounds)
                    values ($1, 'Lock league', $2, 'LOCK0001', 8, 'matchup', 2, 2, 'budget_cap', 10000, 3)`, [L, U]);
    await db.query(`insert into league_members (league_id, user_id, role) values ($1, $2, 'commissioner')`, [L, U]);
    const call = async (league: string) => {
      await db.exec('set role service_role');
      try {
        return (await db.query<Row>(
          `select public."record_trade_atomic"($1, $2, 'AAA', 'sell', 1, 10, 10, null, '{}'::uuid[], '{}'::text[], null, null, null) r`,
          [league, U],
        )).rows[0].r;
      } finally {
        await db.exec('reset role');
      }
    };
    assertEquals(await call(MISSING), { ok: false, reason: 'league_not_found' }, 'a missing league: the key share finds no row');
    assertEquals(await call(L), { ok: false, reason: 'draft_not_completed' }, 'a real row: the key share runs as service_role');
    await db.exec(`alter table leagues disable trigger user;
                   update leagues set draft_status = 'completed' where id = '${L}';
                   alter table leagues enable trigger user;`);
    const ok = await call(L);
    assertEquals(ok.ok, true, JSON.stringify(ok));
    assertEquals((await db.query<Row>(`select count(*)::int n from trades where league_id = $1`, [L])).rows[0].n, 1, 'the trade landed');
  },
});

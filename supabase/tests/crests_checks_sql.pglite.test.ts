/**
 * docs/security/2026-12-16-crests-checks.sql, run whole on the migration chain:
 *   - every PRE-PUSH / POST-PUSH statement runs and returns what its EXPECT line says, on a database with a
 *     finished season, a leaver and accounts made before and after the backfill;
 *   - the effect block ends in 'CRESTS EFFECT TEST: PASS (11/11 lines PASS)' and leaves nothing behind.
 *
 *   deno test --frozen --allow-read --allow-env --allow-sys --allow-run supabase/tests/crests_checks_sql.pglite.test.ts
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { applyFrom, migrationFiles } from './full_chain.ts';
import { canonicalSeason, crestsDb, lid, type Row, uid } from './crests_harness.ts';

const FILE = new URL('../../docs/security/2026-12-16-crests-checks.sql', import.meta.url);
const [A, B, C, D, E] = [1, 2, 3, 4, 5].map(uid);

Deno.test({
  name: 'docs/security/2026-12-16-crests-checks.sql: every EXPECT holds and the effect block PASSes',
  sanitizeResources: false,
  sanitizeOps: false,
  async fn() {
    // History before the crests file that schedules and backfills, then that file: the real push order.
    const h = await crestsDb({ untilBefore: '20261216000008' });
    const { db, q } = h;
    for (const [u, n] of [[A, 'ann'], [B, 'bob'], [C, 'cat'], [D, 'dan']]) await h.user(u, n);
    await canonicalSeason(h, lid(1), [A, B, C, D]);
    await h.complete(lid(1), B, A);
    await q(`update league_members set hidden_at = now() where league_id = $1 and user_id = $2`, [lid(1), D]);
    await applyFrom(db, '20261216000008');
    await h.user(E, 'eve'); // an account made after the push
    // An account mid-deletion with no crest (the backfill leaves it so on purpose): check E must not count it.
    const Z = uid(66);
    await h.user(Z, 'zap');
    await q(`update user_profiles set worn_crest_id = null where id = $1`, [Z]);
    await q(`delete from crest_holdings where user_id = $1`, [Z]);
    await q(`insert into account_deletions (user_id, stage) values ($1, 'requested')`, [Z]);
    // The editor's supabase_migrations table, as the CLI keeps it.
    await db.exec(`create schema if not exists supabase_migrations;
                   create table if not exists supabase_migrations.schema_migrations (version text primary key)`);
    for (const f of await migrationFiles()) {
      await q(`insert into supabase_migrations.schema_migrations values ($1) on conflict do nothing`, [f.slice(0, 14)]);
    }

    const sql = await Deno.readTextFile(FILE);
    const [checks, effect] = sql.split('-- EFFECT BLOCK');
    assert(effect, 'the file has an EFFECT BLOCK line');
    // deno-lint-ignore no-explicit-any
    const results = (await db.exec(checks)) as any[];
    const rows = results.map((r) => r.rows as Row[]).filter((_, i) => results[i].fields.length > 0);
    // In file order: P1, P2, A, B, C, D, E, E2, E3 (two), F, G (two), H.
    const [p1, p2, a, b, c, d, e, e2, e3a, e3b, f, g1, g2, hh] = rows;
    assertEquals(p1, [], 'P1: no unattributed takeover');
    assertEquals(p2, [], 'P2: no fabricated season in this database');
    assertEquals(a.length, 9, 'A: nine crests migrations');
    assertEquals(b, [], 'B: every function ACL exactly as expected');
    assertEquals(c, [], 'C: no client privilege on the crest tables');
    assertEquals(d.length, 8);
    assert(d.every((r: Row) => r.tgenabled === 'O'));
    assertEquals(e.length, 1);
    assertEquals(Object.fromEntries(Object.entries(e[0]).map(([k, v]) => [k, Number(v)])),
      { missing_standard: 0, wearing_none: 0, wearing_unheld: 0, marker: 1 }, 'E: the backfill, by data');
    assertEquals(e2, [], 'E2: one reveal per existing account');
    assertEquals(e3a.length, 1);
    assert(Array.isArray(e3b));
    assertEquals(f.length, 1);
    assertEquals(f[0].schedule, '4,14,24,34,44,54 * * * *');
    assertEquals(g1.length, 1);
    assertEquals(g2, []);
    assertEquals(hh.length, 8);
    for (const r of hh) {
      assert(r.has_crest, `${r.proname} uses the crest helper`);
      assert(['get_renewal_roster', 'get_home_league', 'get_portfolio_ledger'].includes(r.proname) ? r.result === 'jsonb' : /crest_id text\)?$/.test(r.result),
        `${r.proname} ends in its crest: ${r.result}`);
    }

    const before = Number((await q(`select count(*) n from crest_holdings`))[0].n);
    const users = Number((await q(`select count(*) n from auth.users`))[0].n);
    const err = await db.exec(effect).then(() => null, (x) => x);
    assert(err, 'the effect block always ends in RAISE');
    const msg = String(err.message);
    assert(msg.startsWith('CRESTS EFFECT TEST: PASS (11/11 lines PASS)'), msg);
    assertEquals(Number((await q(`select count(*) n from crest_holdings`))[0].n), before, 'nothing kept');
    assertEquals(Number((await q(`select count(*) n from auth.users`))[0].n), users, 'no fixture account kept');
  },
});

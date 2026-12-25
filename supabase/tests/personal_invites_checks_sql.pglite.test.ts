/**
 * docs/security/personal-invites-effect-test.sql, run whole on the migration chain:
 *   - every PRE-PUSH / POST-PUSH statement runs and returns what its EXPECT line says;
 *   - the effect block ends in 'PERSONAL INVITES EFFECT TEST: PASS (9/9 lines PASS)' and leaves nothing behind;
 *   - the effect block FAILS when a grant is wrong (so a PASS is not vacuous);
 *   - on the newest chain, B, C, D, E, G and the effect block still hold, and only F's awardable count has moved.
 *
 *   deno test --frozen --allow-read --allow-env --allow-sys --allow-run supabase/tests/personal_invites_checks_sql.pglite.test.ts
 */
import { assert, assertEquals, assertMatch } from 'jsr:@std/assert';
import { applyFrom, migrationFiles } from './full_chain.ts';
import { crestsDb, type Row } from './crests_harness.ts';

const FILE = new URL('../../docs/security/personal-invites-effect-test.sql', import.meta.url);

Deno.test({
  name: 'docs/security/personal-invites-effect-test.sql: every EXPECT holds and the effect block PASSes',
  sanitizeResources: false,
  sanitizeOps: false,
  async fn() {
    // The file's F line describes the database right after 20261221000000 (20 awardable crests). 20270102000000
    // adds Navy, on purpose, so the chain stops before it; the rest of the chain is applied at the end.
    const h = await crestsDb({ untilBefore: '20270102000000' });
    const { db, q, one } = h;
    await q(`select vault.create_secret('test-salt-0123456789abcdef-not-a-real-one', 'invite_preview_ip_salt')`);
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
    // In file order: P1, A, B, C, D, E, F, G.
    const [p1, a, b, c, d, e, f, g] = rows;
    assertEquals(rows.length, 8);
    assertEquals(p1, [], 'P1: no league code shared with an invite row');
    assertEquals(a, [{ version: '20261221000000' }], 'A');
    assertEquals(b, [], 'B: every function ACL, definer flag and config exactly as expected');
    assertEquals(c, [], 'C: no API role privilege, RLS on, no policy');
    assertEquals(d.length, 5, 'D: five triggers');
    assert(d.every((r: Row) => r.tgenabled === 'O'));
    assertEquals(d.map((r: Row) => r.tgname), ['trg_league_invites_join_code_client_reset', 'trg_league_invites_join_code_unique_across',
      'trg_league_member_invites_join_code_unique_across', 'trg_leagues_join_code_client_reset', 'trg_leagues_join_code_unique_across'],
      'per table, the reset sorts first');
    for (const r of d as Row[]) {
      assertMatch(r.def, /BEFORE INSERT OR UPDATE OF (invite_code|code) ON /, r.tgname);
      if (r.tgname.endsWith('_client_reset')) assertMatch(r.def, /EXECUTE FUNCTION _join_code_client_reset\(\)$/, r.tgname);
      else if (r.relname !== 'league_member_invites') assertMatch(r.def, / WHEN \(.*CURRENT_USER.*IS NULL\)\)\) EXECUTE/, r.tgname);
    }
    assertEquals(e, [{
      join_resolves_and_credits: true, takeover_credits_the_maker: true, page_names_no_commissioner: true,
      sweep_has_recruiter_step: true, generator_checks_member_codes: true,
    }], 'E');
    assertEquals(f.map((r: Row) => ({ ...r, member_codes: Number(r.member_codes), credits: Number(r.credits),
      awardable_count: Number(r.awardable_count) })),
      [{ member_codes: 0, credits: 0, recruiter_awardable: false, recruiter_listed: false, awardable_count: 20 }], 'F');
    assertEquals(g, [{ recruiter: { given: 0 } }], 'G');

    const users = async () => Number((await one(`select count(*) n from auth.users`)).n);
    const before = await users();
    let message = '';
    try {
      await db.exec(effect);
    } catch (err) {
      message = (err as Error).message;
    }
    assertMatch(message, /^PERSONAL INVITES EFFECT TEST: PASS \(9\/9 lines PASS\) \(all rolled back\)/, message);
    assertEquals(await users(), before, 'nothing left behind');
    assertEquals(Number((await one(`select count(*) n from league_member_invites`)).n), 0);
    assertEquals(Number((await one(`select count(*) n from league_invite_credits`)).n), 0);

    // Not vacuous: a wrong grant fails its line.
    await q(`grant execute on function public.member_invite_resolve(text) to authenticated`);
    try {
      await db.exec(effect);
    } catch (err) {
      message = (err as Error).message;
    }
    assertMatch(message, /^PERSONAL INVITES EFFECT TEST: FAIL/, message);
    assertMatch(message, /H9 {2}grants out of place: auth:resolve {2}FAIL/);
    // deno-lint-ignore no-explicit-any
    const again = (await db.exec(checks)) as any[];
    const bAgain = again.map((r) => r.rows as Row[]).filter((_, i) => again[i].fields.length > 0)[2];
    assertEquals(bAgain.map((r: Row) => [r.sig, r.got]),
      [['member_invite_resolve(text)', '{postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}']], 'B catches it');
    await q(`revoke execute on function public.member_invite_resolve(text) from authenticated`);

    // The newest chain: everything that does not depend on the 20 is run again.
    assert((await applyFrom(db, '20270102000000')).includes('20270102000000_standard_crest_navy.sql'));
    // deno-lint-ignore no-explicit-any
    const later = (await db.exec(checks)) as any[];
    const [, , bNew, cNew, dNew, eNew, fNew, gNew] = later.map((r) => r.rows as Row[]).filter((_, i) => later[i].fields.length > 0);
    assertEquals(bNew, [], 'B on the newest chain');
    assertEquals(cNew, [], 'C on the newest chain');
    assertEquals(dNew, d, 'D on the newest chain');
    assertEquals(eNew, e, 'E on the newest chain: the sweep keeps its Recruiter step');
    assertEquals(Number(fNew[0].awardable_count), 21, 'F: the 20, and Navy');
    assertEquals(gNew, [{ recruiter: { given: 0 } }], 'G on the newest chain');
    message = '';
    try {
      await db.exec(effect);
    } catch (err) {
      message = (err as Error).message;
    }
    assertMatch(message, /^PERSONAL INVITES EFFECT TEST: PASS \(9\/9 lines PASS\) \(all rolled back\)/, message);
    assertEquals(await users(), before, 'nothing left behind');
  },
});

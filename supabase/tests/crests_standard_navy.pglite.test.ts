/**
 * The standard crest in Navy (20270102000000), on the whole migration chain:
 *   - the backfill: every White holder gets Navy (same earned_at, marked shown); a deleting account does not;
 *   - a new account holds both, wears White, and has no Navy reveal;
 *   - the sweep tops up each standard crest per account that lacks THAT one;
 *   - Navy can be worn, travels with the name, and is frozen for a leaver;
 *   - both replaced functions keep their grants and are their sources plus only the marked change;
 *   - docs/security/2027-01-02-standard-crest-navy-checks.sql passes, and fails on each thing it looks at.
 *
 *   deno test --frozen --allow-read --allow-env --allow-sys --allow-run supabase/tests/crests_standard_navy.pglite.test.ts
 */
import { assert, assertEquals, assertRejects } from 'jsr:@std/assert';
import { applyFrom, migrationFiles, readMigration } from './full_chain.ts';
import { crestsDb, lid, type Row, uid } from './crests_harness.ts';

const MINE = '20270102000000_standard_crest_navy.sql';
const TRIGGER_SOURCE = '20261216000002_crests_moment_grants.sql';
const SWEEP_SOURCE = '20261221000000_personal_invites.sql';
const CHECKS = new URL('../../docs/security/2027-01-02-standard-crest-navy-checks.sql', import.meta.url);

const [A, B, C, D, E, F, G, N, M] = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(uid);
const L = lid(1);

const fnBody = async (file: string, head: string) => {
  const src = await readMigration(file);
  const start = src.indexOf(head);
  assert(start >= 0, `${head} in ${file}`);
  return src.slice(start, src.indexOf('\n$$;', start) + 4);
};
/** The source with the one marked stretch (from `from` up to `to`) cut out. */
const without = (body: string, from: string, to: string) => {
  const i = body.indexOf(from);
  const j = body.indexOf(to, i);
  assert(i >= 0 && j > i, `markers ${from} .. ${to}`);
  return body.slice(0, i) + body.slice(j);
};

Deno.test(`${MINE}: each source is the newest earlier definition, and only the marked part changed`, async () => {
  const files = (await migrationFiles()).filter((f) => f < MINE);
  for (const [fn, source, from, to] of [
    ['crests_on_profile_insert', TRIGGER_SOURCE, '  begin\n', '    update public.user_profiles'],
    ['crest_award_sweep', SWEEP_SOURCE, '  -- 2. the standard crest', '  get diagnostics v_topped'],
  ]) {
    const re = new RegExp('create or replace function (public\\.)?' + fn + '\\(', 'i');
    const definers: string[] = [];
    for (const f of files) if (re.test(await readMigration(f))) definers.push(f);
    assertEquals(definers.at(-1), source, fn);
    const head = `create or replace function public.${fn}(`;
    const mine = await fnBody(MINE, head);
    assert(mine.includes('standard_navy'), fn);
    assertEquals(without(mine, from, to), without(await fnBody(source, head), from, to), fn);
  }
});

Deno.test({
  name: `${MINE}: the server, on the whole chain`,
  sanitizeResources: false,
  sanitizeOps: false,
  async fn(t) {
    const h = await crestsDb({ untilBefore: '20270102000000' });
    const { db, q, one, as } = h;
    const holdings = (u: string) =>
      q(`select crest_id, source, earned_at::text e, revealed_at is not null shown from crest_holdings
          where user_id = $1 and crest_id like 'standard%' order by crest_id`, [u]);
    const ids = async (u: string) => (await holdings(u)).map((r: Row) => r.crest_id);
    const worn = async (u: string) => (await one(`select worn_crest_id w from user_profiles where id = $1`, [u])).w;
    const sweep = async () => (await one(`select public.crest_award_sweep() r`)).r;
    const FNS = ['crests_on_profile_insert', 'crest_award_sweep'];
    const grants = () =>
      q(`select proname, proacl::text acl, prosecdef, proconfig::text cfg from pg_proc where proname = any($1) order by 1`, [FNS]);

    // Accounts from before this migration. A has seen the White reveal, B has not; A wears another crest.
    for (const [u, n] of [[A, 'ann'], [B, 'bob'], [C, 'cat'], [D, 'dan'], [E, 'eve']]) await h.user(u, n);
    await q(`update crest_holdings set earned_at = now() - interval '90 days', revealed_at = now() where user_id = $1`, [A]);
    await q(`update crest_holdings set earned_at = now() - interval '30 days' where user_id = $1`, [B]);
    await q(`insert into crest_holdings (user_id, crest_id, source) values ($1, 'first_draft', 'award')`, [A]);
    await q(`update user_profiles set worn_crest_id = 'first_draft' where id = $1`, [A]);
    // Being deleted: D still holds White; E holds nothing.
    await q(`update user_profiles set worn_crest_id = null where id = $1`, [E]);
    await q(`delete from crest_holdings where user_id = $1`, [E]);
    await q(`insert into account_deletions (user_id, stage) values ($1, 'requested'), ($2, 'requested')`, [D, E]);

    const grantsBefore = await grants();
    const wornBefore = await q(`select id, worn_crest_id from user_profiles order by id`);
    await applyFrom(db, '20270102000000');

    await t.step('backfill: every White holder holds Navy, same earned_at, marked shown; a deleting account does not', async () => {
      for (const u of [A, B, C]) {
        const [white, navy] = await holdings(u);
        assertEquals([white.crest_id, navy.crest_id], ['standard', 'standard_navy']);
        assertEquals([navy.e, navy.source, navy.shown], [white.e, 'backfill', true]);
      }
      assertEquals((await holdings(B))[0].shown, false, 'White is left as it was');
      assertEquals(await ids(D), ['standard'], 'deleting: not given Navy');
      assertEquals(await ids(E), [], 'deleting, and held neither');
      assertEquals(await q(`select id, worn_crest_id from user_profiles order by id`), wornBefore, 'no worn crest changed');
      assertEquals(await one(`select kind, awardable, sort from crests where id = 'standard_navy'`),
        { kind: 'standard', awardable: true, sort: 2 });
      // Applying it again (this file only) writes nothing.
      const before = await q(`select * from crest_holdings order by user_id, crest_id`);
      await db.exec(await readMigration(MINE));
      assertEquals(await q(`select * from crest_holdings order by user_id, crest_id`), before);
    });

    await t.step('grants, definer and search_path are what they were', async () => {
      const after = await grants();
      assertEquals(after, grantsBefore);
      assertEquals(after.length, 2);
      for (const r of after) assertEquals(r.acl, '{postgres=X/postgres}', r.proname);
    });

    await t.step('a new account holds both, wears White, and Navy is never waiting to be revealed', async () => {
      await h.user(F, 'fay');
      const [white, navy] = await holdings(F);
      assertEquals([white.crest_id, white.source, white.shown], ['standard', 'signup', false]);
      assertEquals([navy.crest_id, navy.source, navy.shown], ['standard_navy', 'signup', true]);
      assertEquals(await worn(F), 'standard');
      assertEquals((await as('authenticated', F, () => q(`select crest_id from public.get_unrevealed_crests()`))).map((r: Row) => r.crest_id),
        ['standard']);
      assertEquals((await as('authenticated', F, () => q(`select crest_id from public.get_my_crests()`))).map((r: Row) => r.crest_id),
        ['standard', 'standard_navy']);
    });

    await t.step('the sweep tops up each standard crest for whoever lacks that one', async () => {
      // N: White and not Navy (signed up between the backfill and the new trigger). M: neither.
      // G: Navy and not White.
      for (const [u, n] of [[N, 'ned'], [M, 'max'], [G, 'gil']]) await h.user(u, n);
      await q(`delete from crest_holdings where user_id = $1 and crest_id = 'standard_navy'`, [N]);
      await q(`update user_profiles set worn_crest_id = null where id = any($1)`, [[M, G]]);
      await q(`delete from crest_holdings where user_id = $1`, [M]);
      await q(`delete from crest_holdings where user_id = $1 and crest_id = 'standard'`, [G]);
      const r = await sweep();
      assertEquals(r.status, 'ok');
      assertEquals(r.standard_topped_up, 4, 'N one, M two, G one');
      for (const u of [N, M, G]) assertEquals(await ids(u), ['standard', 'standard_navy']);
      const shownOf = async (u: string) => (await holdings(u)).map((x: Row) => [x.source, x.shown]);
      assertEquals(await shownOf(N), [['signup', false], ['award', true]]);
      assertEquals(await shownOf(M), [['award', false], ['award', true]]);
      assertEquals(await shownOf(G), [['award', false], ['signup', true]]);
      assertEquals([await worn(M), await worn(G)], ['standard', 'standard']);
      assertEquals(await ids(D), ['standard'], 'deleting: not topped up');
      assertEquals(await ids(E), []);
      assertEquals((await sweep()).standard_topped_up, 0, 'nothing twice');
    });

    await t.step('Navy: a holder wears it, the name reads carry it, others cannot', async () => {
      await h.league(L, A, [A, B, C, F]);
      assertEquals((await as('authenticated', B, () => one(`select public.set_worn_crest('standard_navy') r`))).r, 'standard_navy');
      assertEquals(await worn(B), 'standard_navy');
      const dn = await as('authenticated', C, () => q(`select user_id, crest_id from public.get_league_display_names($1)`, [L]));
      assertEquals(dn.find((r: Row) => r.user_id === B).crest_id, 'standard_navy');
      assertEquals(dn.find((r: Row) => r.user_id === C).crest_id, 'standard');
      for (const u of [A, B, C, F]) await q(`insert into league_standings (league_id, user_id) values ($1, $2) on conflict do nothing`, [L, u]);
      const home = await as('authenticated', C, () => one(`select public.get_home_league($1) r`, [L]));
      assertEquals(home.r.standings.find((r: Row) => r.user_id === B).crest_id, 'standard_navy');
      // Back to White and on to Navy again, for the leaver below.
      await as('authenticated', B, () => q(`select public.set_worn_crest('standard')`));
      await as('authenticated', B, () => q(`select public.set_worn_crest('standard_navy')`));
      await assertRejects(() => as('authenticated', D, () => q(`select public.set_worn_crest('standard_navy')`)), Error, 'not a crest you hold');
    });

    await t.step('a leaver wearing Navy is frozen as standard_navy', async () => {
      await q(`update league_members set hidden_at = now() where league_id = $1 and user_id = $2`, [L, B]);
      assertEquals((await one(`select frozen_crest_id f from league_members where league_id = $1 and user_id = $2`, [L, B])).f,
        'standard_navy');
      await as('authenticated', B, () => q(`select public.set_worn_crest('standard')`));
      assertEquals((await one(`select public.league_participant_crest($1, $2) c`, [L, B])).c, 'standard_navy');
    });

    await t.step('the post-push check passes, and fails on each thing it looks at', async () => {
      await db.exec(`create schema if not exists supabase_migrations;
                     create table if not exists supabase_migrations.schema_migrations (version text primary key)`);
      for (const f of await migrationFiles()) {
        await q(`insert into supabase_migrations.schema_migrations values ($1) on conflict do nothing`, [f.slice(0, 14)]);
      }
      const sql = await Deno.readTextFile(CHECKS);
      const run = async () => (await q(sql))[0].check_result;
      const good = await run();
      assertEquals(good.pass, true, JSON.stringify(good));
      assertEquals([good.recorded, good.white_without_navy, good.profiles_without_navy, good.navy_unrevealed, good.worn_navy],
        [1, 0, 0, 0, 0]);
      assertEquals(good.functions.map((r: Row) => r.new_body), [true, true]);
      assertEquals(good.crest_rows.map((r: Row) => r.id), ['standard', 'standard_navy']);
      assertEquals(good.functions.map((r: Row) => r.proacl), ['{postgres=X/postgres}', '{postgres=X/postgres}']);

      // Each break is made in a transaction that is rolled back.
      const broken = async (breakIt: string, key: string, want: unknown) => {
        await db.exec('begin');
        try {
          await db.exec(breakIt);
          const r = await run();
          assertEquals(r.pass, false, breakIt);
          if (key) assertEquals(r[key], want, breakIt);
        } finally {
          await db.exec('rollback');
        }
      };
      await broken(`delete from supabase_migrations.schema_migrations where version = '20270102000000'`, 'recorded', 0);
      await broken(`update crests set sort = 3 where id = 'standard_navy'`, '', null);
      await broken(`delete from crest_holdings where user_id = '${A}' and crest_id = 'standard_navy'`, 'white_without_navy', 1);
      await broken(`update crest_holdings set revealed_at = null where user_id = '${A}' and crest_id = 'standard_navy'`,
        'navy_unrevealed', 1);
      await broken(`update user_profiles set worn_crest_id = 'standard_navy' where id = '${C}'`, 'worn_navy', 1);
      // A live profile holding neither crest: the White-without-Navy count does not see it, this one does.
      await broken(`update user_profiles set worn_crest_id = null where id = '${C}';
                    delete from crest_holdings where user_id = '${C}' and crest_id like 'standard%'`, 'profiles_without_navy', 1);
      // Either function put back to its old body (grants and definer unchanged); then an old body that only
      // NAMES the new code in a comment.
      for (const [fn, source, code] of [
        ['crests_on_profile_insert', TRIGGER_SOURCE, `(new.id, 'standard_navy', 'signup', now(), now())`],
        ['crest_award_sweep', SWEEP_SOURCE, `('standard_navy', now())) as s(id, shown_at)`],
      ]) {
        const old = await fnBody(source, `create or replace function public.${fn}(`);
        assert(!old.includes(code), fn);
        const commented = old.slice(0, -'$$;'.length) + `-- ${code}\n$$;`;
        for (const body of [old, commented]) {
          await db.exec('begin');
          try {
            await db.exec(body);
            const r = await run();
            assertEquals(r.pass, false, fn);
            assertEquals(r.functions.map((x: Row) => [x.name, x.new_body, x.proacl]),
              ['crest_award_sweep', 'crests_on_profile_insert'].map((n) => [n, n !== fn, '{postgres=X/postgres}']), fn);
          } finally {
            await db.exec('rollback');
          }
        }
      }
      for (const f of ['crests_on_profile_insert()', 'crest_award_sweep(integer,interval)']) {
        await broken(`grant execute on function public.${f} to anon`, '', null);
      }
      assertEquals((await run()).pass, true, 'the breaks were rolled back');
    });
  },
});

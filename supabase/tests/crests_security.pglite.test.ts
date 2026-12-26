/**
 * Crests security (20261216000000-06), under the REAL roles, on the whole chain:
 *   - grants as the database has them (proacl / has_table_privilege), never the migration's say-so;
 *   - the signup chain makes the profile, the standard holding and the worn crest (and the guard lets it);
 *   - the user_profiles guard: other columns still writable, an INSERT's avatar IGNORED, avatar / worn changes REFUSED;
 *   - forging a worn crest from outside is refused, by the RPC and by the foreign key;
 *   - another manager's collection is unreadable; the reveal pair touches only the caller's rows;
 *   - the worn crest is unreadable without a shared league, and readable beside the name with one;
 *   - a leaver's crest is frozen; a deleted seat and a bot have none; the name half is unchanged;
 *   - deleting a profile (the account scrub) removes its holdings.
 *
 *   deno test --frozen --allow-read --allow-env --allow-sys --allow-run supabase/tests/crests_security.pglite.test.ts
 */
import { assert, assertEquals, assertFalse, assertMatch, assertRejects } from 'jsr:@std/assert';
import { readMigration } from './full_chain.ts';
import { canonicalSeason, crestsDb, lid, type Row, uid } from './crests_harness.ts';

const [A, B, C, D, X] = [1, 2, 3, 4, 9].map(uid);
const L = lid(1);
const L2 = lid(2);

const FUNCS_OWNER_ONLY = [
  'crests_on_profile_insert()', 'crests_on_league_insert()', 'crests_on_seat_taken_over()', 'crests_enqueue()',
  'user_profiles_guard_crest_columns()', 'league_members_freeze_leaver()',
  'league_participant_mark(uuid,text)', 'league_participant_display_name(uuid,text)', 'league_participant_crest(uuid,text)',
  '_crest_league_unattributed(uuid)', '_crest_lost_takeovers(uuid)', '_crest_lost_takeover_candidates(uuid)', '_crest_resolve_unattributed(uuid,timestamptz)', '_crest_earners(uuid)', '_crest_league_weeks(uuid)', '_crest_rank(uuid,integer)',
  '_crest_season(uuid)', '_crest_top_seed(uuid)', 'award_crests(uuid,boolean)', 'crest_award_sweep(integer,interval)',
];
const FUNCS_AUTHENTICATED = [
  'get_my_crests()', 'get_unrevealed_crests()', 'mark_crests_revealed(text[])', 'set_worn_crest(text)',
  'get_league_display_names(uuid)', 'get_home_summary()', 'get_season_result(uuid,uuid)', 'get_renewal_roster(uuid)',
  'get_league_history(uuid)', 'get_season_matchups(uuid)',
];
const TABLES = ['crests', 'crest_holdings', 'league_seat_takeovers', 'crest_award_requests', 'crest_league_runs', 'crest_backfill'];

Deno.test({
  name: 'crests: grants, guard, forging, privacy, freeze, scrub',
  sanitizeResources: false,
  sanitizeOps: false,
  async fn(t) {
    const h = await crestsDb();
    const { q, one, as } = h;

    await t.step('grants, as the database has them', async () => {
      const acl = async (sig: string) => (await one(
        `select (select string_agg(x.g || ':' || a.privilege_type, ',' order by x.g)
                   from aclexplode(p.proacl) a,
                        lateral (select case when a.grantee = 0 then 'PUBLIC' else a.grantee::regrole::text end as g) x) as acl,
                p.prosecdef, p.proconfig
           from pg_proc p where p.oid = ('public.' || $1)::regprocedure`, [sig]));
      for (const f of FUNCS_OWNER_ONLY) {
        const r = await acl(f);
        assertFalse(/anon|authenticated|service_role|PUBLIC/.test(r.acl ?? ''), `${f} must be owner-only: ${r.acl}`);
        assert((r.proconfig ?? []).some((c: string) => c.startsWith('search_path=')), `${f} pins search_path`);
      }
      for (const f of FUNCS_AUTHENTICATED) {
        const r = await acl(f);
        assertMatch(r.acl, /authenticated:EXECUTE/, f);
        assertFalse(/anon|service_role|PUBLIC/.test(r.acl), `${f}: only authenticated: ${r.acl}`);
        assert(r.prosecdef, `${f} is SECURITY DEFINER`);
      }
      for (const tb of TABLES) {
        for (const role of ['anon', 'authenticated', 'service_role']) {
          for (const priv of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) {
            assertFalse((await one(`select has_table_privilege($1, 'public.' || $2, $3) p`, [role, tb, priv])).p,
              `${role} ${priv} on ${tb}`);
          }
        }
        assert((await one(`select relrowsecurity r from pg_class where oid = ('public.' || $1)::regclass`, [tb])).r, `${tb} RLS on`);
      }
      for (const role of ['anon', 'authenticated', 'service_role']) {
        assertFalse((await one(`select has_sequence_privilege($1, 'public.crest_award_requests_id_seq', 'USAGE') p`, [role])).p, role);
      }
      // The guard is an INVOKER trigger: it must see the caller's role.
      assertFalse((await one(`select prosecdef from pg_proc where proname = 'user_profiles_guard_crest_columns'`)).prosecdef);
    });

    await t.step('signup through the auth trigger, run by the auth admin role: profile, standard crest, worn', async () => {
      await q(`grant insert on auth.users to supabase_auth_admin`).catch(() => {});
      await q(`grant usage on schema auth to supabase_auth_admin`).catch(() => {});
      await h.as('supabase_auth_admin', null, () =>
        q(`insert into auth.users (id, raw_user_meta_data) values ($1, '{"username":"ann"}')`, [A]));
      const p = await one(`select username, avatar, worn_crest_id from user_profiles where id = $1`, [A]);
      assertEquals(p, { username: 'ann', avatar: '📊', worn_crest_id: 'standard' });
      const hd = await one(`select source, revealed_at from crest_holdings where user_id = $1 and crest_id = 'standard'`, [A]);
      assertEquals(hd, { source: 'signup', revealed_at: null }, 'held from signup, revealed later ("You\'re in")');
      for (const [u, n] of [[B, 'bob'], [C, 'cat'], [D, 'dan'], [X, 'xan']]) await h.user(u, n);
    });

    await t.step('the guard: other columns still writable; avatar and worn changes refused', async () => {
      await as('authenticated', A, () => q(`update user_profiles set notifications_enabled = false, username = 'ann2' where id = $1`, [A]));
      assertEquals((await one(`select username, notifications_enabled n from user_profiles where id = $1`, [A])), { username: 'ann2', n: false });
      // Re-writing the same avatar / worn value (an upsert that sends them back) is not a change.
      await as('authenticated', A, () => q(`update user_profiles set avatar = '📊', worn_crest_id = 'standard', username = 'ann' where id = $1`, [A]));
      await assertRejects(() => as('authenticated', A, () => q(`update user_profiles set avatar = '🐻' where id = $1`, [A])), Error, 'avatar');
      await assertRejects(() => as('authenticated', A, () => q(`update user_profiles set worn_crest_id = null where id = $1`, [A])), Error, 'set_worn_crest');
      assertEquals((await one(`select avatar, worn_crest_id w from user_profiles where id = $1`, [A])), { avatar: '📊', w: 'standard' });
    });

    await t.step('a client INSERT carrying an avatar or a worn crest: IGNORED, and the standard crest still lands', async () => {
      const N = uid(20);
      await h.user(N, 'neo');
      await q(`delete from user_profiles where id = $1`, [N]); // as if the signup trigger had not made it
      await as('authenticated', N, () =>
        q(`insert into user_profiles (id, username, avatar, worn_crest_id) values ($1, 'neo', '💰', null)`, [N]));
      const p = await one(`select avatar, worn_crest_id w from user_profiles where id = $1`, [N]);
      assertEquals(p, { avatar: '📊', w: 'standard' }, 'avatar reset to the default; the AFTER INSERT wore the standard crest');
    });

    await t.step('a profile re-inserted for an account in the deletion ledger gets no crest', async () => {
      const Z = uid(21);
      await h.user(Z, 'zoe');
      await q(`update user_profiles set worn_crest_id = null where id = $1`, [Z]);
      await q(`delete from user_profiles where id = $1`, [Z]); // the scrub; holdings cascade
      await q(`insert into account_deletions (user_id, stage) values ($1, 'scrubbed')`, [Z]);
      await as('authenticated', Z, () => q(`insert into user_profiles (id, username) values ($1, 'zoe')`, [Z])); // a stale token
      assertEquals(await q(`select crest_id from crest_holdings where user_id = $1`, [Z]), []);
      assertEquals((await one(`select worn_crest_id w from user_profiles where id = $1`, [Z])).w, null);
    });

    await t.step('forging a worn crest from outside is refused', async () => {
      await assertRejects(() => as('authenticated', A, () => q(`select public.set_worn_crest('champion')`)), Error, 'not a crest you hold');
      await assertRejects(() => as('authenticated', A, () => q(`select public.set_worn_crest(null)`)), Error, 'not a crest you hold');
      await assertRejects(() => as('anon', null, () => q(`select public.set_worn_crest('standard')`)), Error, 'permission denied');
      await assertRejects(() => as('authenticated', A, () =>
        q(`insert into crest_holdings (user_id, crest_id, source) values ($1, 'champion', 'award')`, [A])), Error, 'permission denied');
      await assertRejects(() => as('service_role', null, () =>
        q(`update user_profiles set worn_crest_id = 'champion' where id = $1`, [A])), Error, 'user_profiles_worn_crest_held');
      // Even the owner cannot point at a crest that is not held: the foreign key.
      await assertRejects(() => q(`update user_profiles set worn_crest_id = 'champion' where id = $1`, [A]), Error, 'user_profiles_worn_crest_held');
      // Wearing one you hold works, through the RPC only.
      await q(`insert into crest_holdings (user_id, crest_id, source) values ($1, 'first_draft', 'award')`, [A]);
      assertEquals((await as('authenticated', A, () => one(`select public.set_worn_crest('first_draft') r`))).r, 'first_draft');
      assertEquals((await one(`select worn_crest_id w from user_profiles where id = $1`, [A])).w, 'first_draft');
      // B cannot wear A's crest.
      await assertRejects(() => as('authenticated', B, () => q(`select public.set_worn_crest('first_draft')`)), Error, 'not a crest you hold');
    });

    await t.step('another manager\'s collection is unreadable; the reveal pair is own-only', async () => {
      await q(`insert into crest_holdings (user_id, crest_id, source) values ($1, 'champion', 'award')`, [B]);
      const mine = await as('authenticated', A, () => q(`select crest_id, is_worn from public.get_my_crests()`));
      assertEquals(mine.map((r: Row) => r.crest_id).sort(), ['first_draft', 'standard', 'standard_navy']);
      assert(mine.find((r: Row) => r.crest_id === 'first_draft').is_worn);
      await assertRejects(() => as('authenticated', A, () => q(`select * from crest_holdings`)), Error, 'permission denied');
      await assertRejects(() => as('anon', null, () => q(`select * from public.get_my_crests()`)), Error, 'permission denied');
      const unrevealedB = await as('authenticated', B, () => q(`select crest_id from public.get_unrevealed_crests()`));
      assertEquals(unrevealedB.map((r: Row) => r.crest_id).sort(), ['champion', 'standard']);
      // A marks B's crest ids: only A's own rows change.
      assertEquals((await as('authenticated', A, () => one(`select public.mark_crests_revealed(array['champion','standard']) n`))).n, 1);
      assertEquals((await as('authenticated', B, () => q(`select crest_id from public.get_unrevealed_crests()`))).length, 2);
      assertEquals((await as('authenticated', B, () => one(`select public.mark_crests_revealed(array['champion']) n`))).n, 1);
      assertEquals((await as('authenticated', B, () => one(`select public.mark_crests_revealed(array['champion']) n`))).n, 0, 'once');
    });

    await t.step('the worn crest travels with the name to leaguemates, and nowhere else', async () => {
      await canonicalSeason(h, L, [A, B, C, D]);
      await h.complete(L, B, A);
      await as('authenticated', B, () => q(`select public.set_worn_crest('champion')`));
      const dn = await as('authenticated', C, () => q(`select user_id, display_name, crest_id from public.get_league_display_names($1)`, [L]));
      const byId = Object.fromEntries(dn.map((r: Row) => [r.user_id, r]));
      assertEquals(byId[B].crest_id, 'champion');
      assertEquals(byId[A].crest_id, 'first_draft');
      const sm = await as('authenticated', C, () => q(`select team1_user_id, team1_crest_id, team2_user_id, team2_crest_id
                                                         from public.get_season_matchups($1) where is_playoff`, [L]));
      assertEquals([sm[0].team1_crest_id, sm[0].team2_crest_id], ['first_draft', 'champion']);
      const sr = await as('authenticated', C, () => one(`select champion_crest_id c, runner_up_crest_id r from public.get_season_result($1)`, [L]));
      assertEquals(sr, { c: 'champion', r: 'first_draft' });
      const hist = await as('authenticated', C, () => one(`select champion_crest_id, final_standings from public.get_league_history($1)`, [L]));
      assertEquals(hist.champion_crest_id, 'champion');
      assertEquals(hist.final_standings.find((e: Row) => e.user_id === B).crest_id, 'champion');
      // X shares no league with B: nothing comes back, by any read.
      await assertRejects(() => as('authenticated', X, () => q(`select * from public.get_league_display_names($1)`, [L])), Error, 'not a league member');
      assertEquals(await as('authenticated', X, () => q(`select * from public.get_season_matchups($1)`, [L])), []);
      assertEquals(await as('authenticated', X, () => q(`select * from public.get_league_history($1)`, [L])), []);
      assertEquals(await as('authenticated', X, () => q(`select * from public.get_season_result($1)`, [L])), []);
      assertEquals(await as('authenticated', X, () => q(`select * from public.get_home_summary()`)), []);
      assertEquals(await as('authenticated', X, () => q(`select worn_crest_id from user_profiles where id = $1`, [B])), []);
      await assertRejects(() => as('authenticated', X, () => q(`select public.league_participant_crest($1, $2)`, [L, B])), Error, 'permission denied');
      // get_home_league and get_portfolio_ledger: the crest beside each name, from the same row as the name.
      // get_home_league ranks from the league_standings table (the 1-argument ranking): give it the rows.
      for (const u of [A, B, C, D]) await q(`insert into league_standings (league_id, user_id) values ($1, $2) on conflict do nothing`, [L, u]);
      const hl = await as('authenticated', C, () => one(`select public.get_home_league($1) r`, [L]));
      const st = Object.fromEntries(hl.r.standings.map((e: Row) => [e.user_id, e]));
      assertEquals([st[B].crest_id, st[A].crest_id], ['champion', 'first_draft']);
      assert(hl.r.standings.every((e: Row) => 'display_name' in e && 'crest_id' in e));
      const pl = await as('authenticated', C, () => one(`select public.get_portfolio_ledger($1) r`, [L]));
      const mem = Object.fromEntries(pl.r.members.map((e: Row) => [e.user_id, e]));
      assertEquals([mem[B].crest_id, mem[A].crest_id], ['champion', 'first_draft']);
      assertEquals(await as('authenticated', X, () => one(`select public.get_home_league($1) r`, [L])), { r: null });
      // Home: the caller's matchup carries both crests.
      const home = await as('authenticated', C, () => one(`select team1_crest_id, team2_crest_id from public.get_home_summary() where league_id = $1`, [L]));
      assert(home && 'team1_crest_id' in home);
    });

    await t.step('a leaver\'s crest is frozen; a deleted seat and a bot have none', async () => {
      // B leaves L after the season (hidden), wearing 'champion'; later wears 'standard'.
      await q(`update league_members set hidden_at = now() where league_id = $1 and user_id = $2`, [L, B]);
      assertEquals((await one(`select frozen_crest_id f from league_members where league_id = $1 and user_id = $2`, [L, B])).f, 'champion');
      await as('authenticated', B, () => q(`select public.set_worn_crest('standard')`));
      assertEquals((await one(`select public.league_participant_crest($1, $2) c`, [L, B])).c, 'champion', 'frozen in L');
      assertEquals((await one(`select public.league_participant_crest(null, $1) c`, [B])).c, 'standard', 'live elsewhere');
      // A forged write to the frozen crest is reset by the freeze trigger.
      await q(`update league_members set frozen_crest_id = 'mag7' where league_id = $1 and user_id = $2`, [L, B]);
      assertEquals((await one(`select frozen_crest_id f from league_members where league_id = $1 and user_id = $2`, [L, B])).f, 'champion');
      // A deleted seat: the label, no crest, even if hidden first.
      await q(`update league_members set deleted_at = now() where league_id = $1 and user_id = $2`, [L, B]);
      assertEquals(await one(`select * from public.league_participant_mark($1, $2)`, [L, B]),
        { display_name: (await one(`select public.deleted_manager_label() l`)).l, crest_id: null });
      assertEquals((await one(`select frozen_crest_id f from league_members where league_id = $1 and user_id = $2`, [L, B])).f, null);
      assertEquals(await one(`select * from public.league_participant_mark($1, 'bot-3')`, [L]), { display_name: 'Dividend Dee', crest_id: null });
      // ...and the two jsonb reads follow the same rule for the deleted seat (no crest beside the label).
      const hl2 = await as('authenticated', C, () => one(`select public.get_home_league($1) r`, [L]));
      const b2 = hl2.r.standings.find((e: Row) => e.user_id === B);
      assertEquals([b2.display_name, b2.crest_id], [(await one(`select public.deleted_manager_label() l`)).l, null]);
    });

    await t.step('_crest_uuid: a bot, a test id, NULL and junk are NULL, never 22P02; a uuid is itself', async () => {
      const r = await one(`select public._crest_uuid('bot-1') a, public._crest_uuid('test-user-2') b, public._crest_uuid(null) c,
                                  public._crest_uuid('') d, public._crest_uuid($1) e`, [A.toUpperCase()]);
      assertEquals(r, { a: null, b: null, c: null, d: null, e: A });
      // A league with a bot and a test id: the award runs (no cast error), and they earn nothing.
      const L9 = lid(9);
      await h.league(L9, A, [A, B, 'bot-1', 'test-user-2']);
      await h.game(L9, { week: 1, t1: { u: 'bot-1', g: 900 }, t2: { u: A, g: 1 } });
      await h.game(L9, { week: 1, t1: { u: 'test-user-2', g: 1 }, t2: { u: B, g: 2 } });
      const rep = (await one(`select public.award_crests($1) r`, [L9])).r;
      assertEquals(rep.status, 'ok');
      assertEquals(rep.looked_at.earners, 2);
    });

    await t.step('the name half is unchanged: league_participant_display_name == the 20261125000001 body', async () => {
      const src = await readMigration('20261125000001_deleted_seat_and_label.sql');
      const start = src.indexOf('create or replace function public.league_participant_display_name(');
      const body = src.slice(start, src.indexOf('\n$$;', start) + 4)
        .replace('public.league_participant_display_name(', 'public._old_lpdn(');
      await q(body);
      // A second league (before its draft) where X is a hidden leaver with no username snapshot quirks.
      await q(`insert into leagues (id, name, commissioner_id, invite_code, num_participants, league_type)
               values ($1, 'Two', $2, 'TWOLEAGUE1', 8, 'matchup')`, [L2, A]);
      await q(`insert into league_members (league_id, user_id, role, joined_at) values ($1, $2, 'commissioner', now())`, [L2, A]);
      await q(`insert into league_members (league_id, user_id, role, joined_at, hidden_at) values ($1, $2, 'member', now(), now())`, [L2, X]);
      await q(`update user_profiles set username = 'xan_renamed' where id = $1`, [X]);
      const ids = [A, B, C, D, X, 'bot-1', 'bot-17-2', 'test-user-2', uid(77), A.toUpperCase()];
      for (const lg of [L, L2, null]) {
        for (const u of ids) {
          const r = await one(`select public.league_participant_display_name($1, $2) n, public._old_lpdn($1, $2) o`, [lg, u]);
          assertEquals(r.n, r.o, `name for (${lg}, ${u})`);
        }
      }
      await q(`drop function public._old_lpdn(uuid, text)`);
    });

    await t.step('deleting a profile (the account scrub) removes its holdings', async () => {
      assert(Number((await one(`select count(*) n from crest_holdings where user_id = $1`, [C])).n) > 0);
      await q(`delete from user_profiles where id = $1`, [C]);
      assertEquals(Number((await one(`select count(*) n from crest_holdings where user_id = $1`, [C])).n), 0);
    });
  },
});

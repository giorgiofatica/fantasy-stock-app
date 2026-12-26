/**
 * Personal invites, the server (20261221000000; build spec docs/plans/2026-12-03-personal-invites-build-spec.md
 * section 8). The WHOLE migration chain on PGlite (full_chain.ts via crests_harness.ts), so every other trigger in
 * the live schema (the draft gates, the crests triggers, the signup trigger) is in play. Every "refused" case also
 * asserts that NOTHING was written (members, credits, member codes, invite rows).
 *
 *   deno test --frozen --allow-read --allow-env --allow-sys --allow-run supabase/tests/personal_invites.pglite.test.ts
 *
 * EVERY FUNCTION THAT READS A JOIN CODE (spec 4a/8, "listed in the test file"), and what each must do here:
 *   _join_code_resolve        the one resolver: league code, then invite row (kind 'invite'), then member code
 *   join_league_by_code       league / invite / member codes; a takeover code is 'invalid_code'
 *   invite_preview_lookup     league / pending invite / LIVE member codes; a takeover code is a miss
 *   member_invite_resolve     LIVE member codes only (for preview-league); anything else is null
 *   _takeover_check           takeover codes only (take_over_team, takeover_preview); a member code is 'invalid_code'
 *   preview-league (TS)       league / invite rows itself, member codes via member_invite_resolve
 *                             (supabase/tests/preview_league_member_code.test.ts)
 * The 'reads league_member_invites' step pins the SQL side of this list against pg_proc.
 *
 * NOT covered (PGlite is one connection): two transactions writing one code into two tables at once. The
 * advisory lock in _join_code_unique_across is the guard; its header says so.
 */
import { assert, assertEquals, assertFalse, assertMatch, assertNotEquals } from 'jsr:@std/assert';
import { crestsDb, lid, type Row, uid } from './crests_harness.ts';

const SALT = 'test-salt-0123456789abcdef-not-a-real-one';
const CODE_RE = /^[A-HJ-NP-Z2-9]{10}$/;

Deno.test({
  name: '20261221000000: personal invites (PGlite, full chain)',
  sanitizeResources: false,
  sanitizeOps: false,
  async fn(t) {
    const h = await crestsDb();
    const { q, one, as } = h;
    await q(`select vault.create_secret($1, 'invite_preview_ip_salt')`, [SALT]);

    // ---- people ----------------------------------------------------------------------------
    const [A, B, C, D, E, F1, F2, G, N, X] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(uid);
    const names: Record<string, string> = {
      [A]: 'ann', [B]: 'bob', [C]: 'cat', [D]: 'dan', [E]: 'eve', [F1]: 'fay', [F2]: 'fox', [G]: 'gus', [N]: 'ned', [X]: 'xan',
    };
    for (const [u, n] of Object.entries(names)) await h.user(u, n);

    // ---- helpers ---------------------------------------------------------------------------
    /** A league before its draft (no draft date, so the room never opens), with members in order. */
    const preLeague = async (id: string, comm: string, members: string[], code: string, seats = 8) => {
      await q(`insert into leagues (id, name, commissioner_id, invite_code, num_participants, league_type)
               values ($1, $5, $2, $3, $4, 'matchup')`, [id, comm, code, seats, 'P-' + id.slice(0, 8)]);
      for (const m of members) {
        await q(`insert into league_members (league_id, user_id, role) values ($1, $2, $3)`,
          [id, m, m === comm ? 'commissioner' : 'member']);
      }
    };
    const join = async (code: string, user: string) => (await one(`select public.join_league_by_code($1, $2) r`, [code, user])).r;
    const myCode = async (user: string, league: string) =>
      (await as('authenticated', user, () => one(`select public.my_league_invite($1) r`, [league]))).r;
    const codeOf = async (user: string, league: string) => {
      const r = await myCode(user, league);
      assertEquals(r.status, 'ok', JSON.stringify(r));
      return r.code as string;
    };
    const look = async (code: string, ip = '203.0.113.9') =>
      (await one(`select public.invite_preview_lookup($1, $2) r`, [code, ip])).r;
    const resolveMember = async (code: string) => (await one(`select public.member_invite_resolve($1) r`, [code])).r;
    const credits = async (league?: string) =>
      (await q(`select league_id, joiner_id, inviter_id, source from league_invite_credits
                 where ($1::uuid is null or league_id = $1) order by id`, [league ?? null]));
    /** Everything a refusal must leave untouched. */
    const state = async () => one(`select (select count(*)::int from league_members) members,
                                          (select count(*)::int from league_invite_credits) credits,
                                          (select count(*)::int from league_member_invites) codes,
                                          (select count(*)::int from league_invites where status = 'accepted') accepted`);
    const isMember = async (league: string, user: string) =>
      Number((await one(`select count(*) n from league_members where league_id = $1 and user_id = $2`, [league, user])).n) === 1;
    /** The SQLSTATE a statement raises (null when it does not). */
    const sqlstate = async (sql: string, p: unknown[] = []) => {
      try {
        await q(sql, p);
        return null;
      } catch (e) {
        return (e as { code?: string }).code ?? 'unknown';
      }
    };
    const resetLimits = () => q(`delete from invite_preview_limits`);

    // ---- leagues ---------------------------------------------------------------------------
    const L1 = lid(101), L2 = lid(102), L3 = lid(103), LT = lid(104);
    await preLeague(L1, A, [A, B, C], 'LEAGUEAAA2');
    await preLeague(L2, D, [D, A], 'LEAGUEBBB2');
    await preLeague(L3, E, [E], 'LEAGUECCC2');
    await q(`insert into league_invites (league_id, inviter_id, invited_identifier, code, status)
             values ($1, $2, 'x@y', 'OLDINVITE2', 'pending')`, [L1, A]);

    // ================= ACCESS =================================================================
    await t.step('grants: proacl byte-for-byte for every new and re-created function', async () => {
      const want: Record<string, string> = {
        '_join_code_unique_across()': '{postgres=X/postgres}',
        '_join_code_resolve(text)': '{postgres=X/postgres}',
        '_renewal_invite_code()': '{postgres=X/postgres}',
        'my_league_invite(uuid)': '{postgres=X/postgres,authenticated=X/postgres}',
        'member_invite_resolve(text)': '{postgres=X/postgres,service_role=X/postgres}',
        'join_league_by_code(text,text)': '{postgres=X/postgres,service_role=X/postgres}',
        'take_over_team(text,uuid)': '{postgres=X/postgres,service_role=X/postgres}',
        'invite_preview_lookup(text,text)': '{postgres=X/postgres,service_role=X/postgres}',
        'crest_award_sweep(integer,interval)': '{postgres=X/postgres}',
        'crests_awardable()': '{postgres=X/postgres,authenticated=X/postgres}',
      };
      for (const [sig, acl] of Object.entries(want)) {
        const r = await one(`select proacl::text acl, prosecdef, proconfig::text cfg
                               from pg_proc where oid = to_regprocedure('public.' || $1)`, [sig]);
        assert(r, `${sig} exists once`);
        assertEquals(r.acl, acl, sig);
        assertEquals(r.prosecdef, true, `${sig} is security definer`);
        // invite_preview_lookup keeps its source's lock_timeout (20261124000000).
        assertEquals(r.cfg, sig.startsWith('invite_preview_lookup') ? '{"search_path=public, pg_temp",lock_timeout=1s}'
          : '{"search_path=public, pg_temp"}', `${sig} pins its search_path`);
      }
    });

    await t.step('grants: _join_code_client_reset is SECURITY INVOKER, owner only, search_path pinned', async () => {
      const r = await one(`select proacl::text acl, prosecdef, proconfig::text cfg
                             from pg_proc where oid = to_regprocedure('public._join_code_client_reset()')`);
      assert(r, 'exists once');
      assertEquals(r.acl, '{postgres=X/postgres}');
      assertEquals(r.prosecdef, false, 'INVOKER: current_user must be the client, never the owner');
      assertEquals(r.cfg, '{"search_path=public, pg_temp"}');
      // The generator stays out of a client's reach: the fill runs in the DEFINER trigger.
      assertEquals((await one(`select proacl::text acl from pg_proc where oid = 'public._renewal_invite_code()'::regprocedure`)).acl,
        '{postgres=X/postgres}');
    });

    await t.step('grants: both tables RLS on, no policy, relacl owner only, sequence owner only', async () => {
      for (const tbl of ['league_member_invites', 'league_invite_credits']) {
        const r = await one(`select relrowsecurity rls, relacl::text acl from pg_class where oid = ('public.' || $1)::regclass`, [tbl]);
        assertEquals(r.rls, true, tbl);
        assertEquals(r.acl, '{postgres=arwdDxt/postgres}', tbl);
        assertEquals(Number((await one(`select count(*) n from pg_policies where tablename = $1`, [tbl])).n), 0, `${tbl} has no policy`);
      }
      assertEquals((await one(`select relacl::text acl from pg_class where oid = 'public.league_invite_credits_id_seq'::regclass`)).acl,
        '{postgres=rwU/postgres}');
    });

    await t.step('grants: direct reads of both tables are refused for anon, authenticated and service_role', async () => {
      for (const role of ['anon', 'authenticated', 'service_role']) {
        for (const tbl of ['league_member_invites', 'league_invite_credits']) {
          const st = await as(role, role === 'authenticated' ? A : null, () => sqlstate(`select * from public.${tbl}`));
          assertEquals(st, '42501', `${role} reads ${tbl}`);
          const ins = await as(role, role === 'authenticated' ? A : null,
            () => sqlstate(`delete from public.${tbl}`));
          assertEquals(ins, '42501', `${role} deletes from ${tbl}`);
        }
      }
    });

    await t.step('grants: who may call what (anon / authenticated / service_role)', async () => {
      const denied = async (role: string, sql: string, p: unknown[] = []) =>
        assertEquals(await as(role, role === 'authenticated' ? A : null, () => sqlstate(sql, p)), '42501', `${role}: ${sql}`);
      for (const role of ['anon', 'service_role']) {
        await denied(role, `select public.my_league_invite($1)`, [L1]);
        await denied(role, `select public.crests_awardable()`);
      }
      for (const role of ['anon', 'authenticated']) {
        await denied(role, `select public.member_invite_resolve('X')`);
        await denied(role, `select public.join_league_by_code('X', 'y')`);
      }
      for (const role of ['anon', 'authenticated', 'service_role']) {
        await denied(role, `select * from public._join_code_resolve('X')`);
        await denied(role, `select public._renewal_invite_code()`);
        await denied(role, `select public.crest_award_sweep()`);
      }
      // the service role does call the two it is given
      assertEquals(await as('service_role', null, () => sqlstate(`select public.member_invite_resolve('NOPE')`)), null);
    });

    // ================= THE MEMBER'S CODE ======================================================
    let codeA1 = '', codeB1 = '', codeC1 = '', codeA2 = '';
    await t.step('my_league_invite: a member gets a code of the shape; asking again returns the same one', async () => {
      const before = await state();
      const r = await myCode(A, L1);
      assertEquals(Object.keys(r).sort(), ['code', 'status'], 'nothing but status and code');
      assertEquals(r.status, 'ok');
      assertMatch(r.code, CODE_RE);
      codeA1 = r.code;
      assertEquals((await state()).codes, before.codes + 1);
      assertEquals((await myCode(A, L1)).code, codeA1, 'the same code on the second ask');
      assertEquals((await state()).codes, before.codes + 1, 'no second row');
    });

    await t.step('my_league_invite: a member in two leagues has two different codes; others get their OWN code', async () => {
      codeA2 = await codeOf(A, L2);
      assertNotEquals(codeA2, codeA1);
      codeB1 = await codeOf(B, L1);
      codeC1 = await codeOf(C, L1);
      const codeD2 = await codeOf(D, L2); // the commissioner of L2
      for (const c of [codeB1, codeC1, codeD2]) assertMatch(c, CODE_RE);
      assertEquals(new Set([codeA1, codeA2, codeB1, codeC1, codeD2]).size, 5, 'every member, every league: its own code');
    });

    await t.step('my_league_invite: nobody gets anyone else\'s code', async () => {
      // A member of a different league asking for L1: refused, the same answer as a league that does not exist.
      const before = await state();
      assertEquals(await myCode(E, L1), { status: 'refused', reason: 'not_member' });
      assertEquals(await myCode(E, lid(999)), { status: 'refused', reason: 'not_member' }, 'no existence oracle');
      assertEquals(await myCode(E, null as unknown as string), { status: 'refused', reason: 'not_member' });
      // Signed out: 42501, nothing written.
      assertEquals(await as('authenticated', null, () => sqlstate(`select public.my_league_invite($1)`, [L1])), '42501');
      assertEquals(await state(), before, 'refusals wrote nothing');
      // The function takes no user id: the only thing anyone can get is their own code.
      const args = (await one(`select pg_get_function_identity_arguments('public.my_league_invite(uuid)'::regprocedure) a`)).a;
      assertEquals(args, 'p_league_id uuid');
    });

    await t.step('my_league_invite: a deleted seat, a deleting account and a profile-less caller are refused, never a raw FK error', async () => {
      const LZ = lid(110);
      await preLeague(LZ, G, [G, X], 'LEAGUEZZZ2');
      await q(`update league_members set deleted_at = now() where league_id = $1 and user_id = $2`, [LZ, X]);
      const before = await state();
      assertEquals(await myCode(X, LZ), { status: 'refused', reason: 'not_member' }, 'a deleted seat is not a live member');
      await q(`insert into account_deletions (user_id, stage) values ($1, 'requested')`, [G]);
      assertEquals(await myCode(G, LZ), { status: 'refused', reason: 'not_eligible' });
      await q(`delete from account_deletions where user_id = $1`, [G]);
      // A member row with no profile (a uuid that never signed up).
      const ghost = uid(4242);
      await q(`insert into league_members (league_id, user_id, role) values ($1, $2, 'member')`, [LZ, ghost]);
      const before2 = await state();
      assertEquals(await myCode(ghost, LZ), { status: 'refused', reason: 'not_eligible' });
      assertEquals((await state()).codes, before.codes, 'no code written for any refusal');
      assertEquals(await state(), before2);
      await q(`delete from league_members where league_id = $1 and user_id = $2`, [LZ, ghost]);
    });

    await t.step('the code column refuses any other length or alphabet (CHECK)', async () => {
      for (const bad of ['ABCDEFGHI2', 'ABCDEFGHJ1', 'ABCDEFGHJO', 'ABCDEFGHJ', 'ABCDEFGHJKL', 'abcdefghjk']) {
        assertEquals(await sqlstate(`insert into league_member_invites (league_id, user_id, code) values ($1, $2, $3)`, [L3, E, bad]),
          '23514', bad);
      }
    });

    // ================= ONE CODE, ONE MEANING ==================================================
    await t.step('across tables: all six directions refuse, on insert and on update', async () => {
      const before = await state();
      // a member's code is taken -> leagues / league_invites refuse it
      assertEquals(await sqlstate(`insert into leagues (id, name, commissioner_id, invite_code, num_participants, league_type)
                                   values ($1, 'clash', $2, $3, 8, 'matchup')`, [lid(120), E, codeA1]), '23505', 'leagues insert <- member');
      assertEquals(await sqlstate(`update leagues set invite_code = $2 where id = $1`, [L3, codeA1]), '23505', 'leagues update <- member');
      assertEquals(await sqlstate(`insert into league_invites (league_id, inviter_id, invited_identifier, code)
                                   values ($1, $2, 'x', $3)`, [L3, E, codeA1]), '23505', 'invites insert <- member');
      assertEquals(await sqlstate(`update league_invites set code = $1 where code = 'OLDINVITE2'`, [codeA1]), '23505', 'invites update <- member');
      // a league's code / an invite row's code is taken -> leagues / league_invites / member codes refuse it
      assertEquals(await sqlstate(`insert into leagues (id, name, commissioner_id, invite_code, num_participants, league_type)
                                   values ($1, 'clash', $2, 'OLDINVITE2', 8, 'matchup')`, [lid(121), E]), '23505', 'leagues insert <- invite');
      assertEquals(await sqlstate(`update leagues set invite_code = 'OLDINVITE2' where id = $1`, [L3]), '23505', 'leagues update <- invite');
      assertEquals(await sqlstate(`insert into league_invites (league_id, inviter_id, invited_identifier, code)
                                   values ($1, $2, 'x', 'LEAGUEBBB2')`, [L3, E]), '23505', 'invites insert <- league');
      assertEquals(await sqlstate(`update league_invites set code = 'LEAGUEBBB2' where code = 'OLDINVITE2'`), '23505', 'invites update <- league');
      assertEquals(await sqlstate(`insert into league_member_invites (league_id, user_id, code) values ($1, $2, 'LEAGUEBBB2')`, [L3, E]),
        '23505', 'member insert <- league');
      assertEquals(await sqlstate(`insert into league_member_invites (league_id, user_id, code) values ($1, $2, 'OLDINVITE2')`, [L3, E]),
        '23505', 'member insert <- invite');
      assertEquals(await sqlstate(`update league_member_invites set code = 'LEAGUEBBB2' where code = $1`, [codeA1]), '23505', 'member update <- league');
      assertEquals(await sqlstate(`update league_member_invites set code = 'OLDINVITE2' where code = $1`, [codeA1]), '23505', 'member update <- invite');
      assertEquals(await state(), before, 'no refused write landed');
      // An update that keeps the code, and any other column change, is never refused.
      assertEquals(await sqlstate(`update leagues set invite_code = invite_code, name = name where id = $1`, [L1]), null);
      assertEquals(await sqlstate(`update league_invites set code = code where code = 'OLDINVITE2'`), null);
    });

    await t.step('the across-tables trigger takes the per-code advisory lock BEFORE it looks (static: the race is untestable here)', async () => {
      const src = (await one(`select prosrc from pg_proc where proname = '_join_code_unique_across'`)).prosrc as string;
      const LOCK = `perform pg_advisory_xact_lock(hashtextextended('join-code:' || v_code, 0));`;
      // Two paths: the fill (a client's nulled code) and the server's code. Each locks, then looks.
      const fill = src.indexOf('for i in 1 .. 5 loop');
      const lock1 = src.indexOf(LOCK, fill);
      assert(fill > 0 && lock1 > fill, 'the fill takes the lock');
      assert(lock1 < src.indexOf('exists (select 1 from public.leagues', fill), 'the fill: before its first look');
      const lock2 = src.indexOf(LOCK, lock1 + 1);
      assert(lock2 > 0, 'the server path takes the lock');
      assert(lock2 < src.indexOf('exists (select 1 from public.leagues', lock2), 'the server path: before its first look');
      assertEquals((src.match(/pg_advisory_xact_lock/g) ?? []).length, 2);
      // A blocking lock (it waits), not a try-lock: a writer must never skip the check.
      assertEquals(/pg_try_advisory/.test(src), false);
    });

    await t.step('the generator skips a code held by a member (its third NOT EXISTS)', async () => {
      const src = (await one(`select prosrc from pg_proc where proname = '_renewal_invite_code'`)).prosrc as string;
      assert(/not exists \(select 1 from public\.league_member_invites where code = v_code\)/.test(src));
    });

    // ================= THE JOIN ===============================================================
    await t.step('join through a member\'s code: the membership and its credit, together', async () => {
      const before = await state();
      const r = await join(codeB1, F1);
      assertEquals(r, { ok: true, league: { id: L1, name: 'P-' + L1.slice(0, 8) } });
      assert(await isMember(L1, F1));
      assertEquals(await credits(L1), [{ league_id: L1, joiner_id: F1, inviter_id: B, source: 'member_code' }]);
      const after = await state();
      assertEquals([after.members - before.members, after.credits - before.credits], [1, 1]);
      // The code is reusable: it is not used up by the first friend.
      assertEquals((await myCode(B, L1)).code, codeB1);
    });

    await t.step('a member using their own code, or any member using any code of the league: already_member, nothing written', async () => {
      const before = await state();
      assertEquals((await join(codeB1, B)).reason, 'already_member');
      assertEquals((await join(codeA1, B)).reason, 'already_member');
      assertEquals(await state(), before);
    });

    await t.step('a member\'s code from league A does not join league B', async () => {
      // A's L1 code puts the joiner in L1, never in L2 (where A is also a member).
      const r = await join(codeA1, G);
      assertEquals(r.league.id, L1);
      assert(!(await isMember(L2, G)));
      await q(`delete from league_members where league_id = $1 and user_id = $2`, [L1, G]);
      await q(`delete from league_invite_credits where joiner_id = $1`, [G]);
    });

    await t.step('a bot joins through a member\'s code and writes NO credit; a real user through the same code, one', async () => {
      // join_league_by_code keeps its text user-id contract, and bots ('bot-...') are not uuids. Copilot on #685:
      // the credit cast the joiner unconditionally, so a bot's join failed joiner_id NOT NULL (23502) and rolled back.
      const LB = lid(192), BOT = 'bot-recruit-1', REAL = uid(193);
      await preLeague(LB, A, [A, B], 'BTLEAGUEX2');
      await h.user(REAL, 'rex');
      const code = await codeOf(B, LB);
      const before = await state();
      assertEquals(await join(code, BOT), { ok: true, league: { id: LB, name: 'P-' + LB.slice(0, 8) } });
      assert(await isMember(LB, BOT), 'the bot is a member');
      assertEquals(await credits(LB), [], 'and earns nobody a credit');
      const mid = await state();
      assertEquals([mid.members - before.members, mid.credits - before.credits], [1, 0]);
      assertEquals(await join(code, REAL), { ok: true, league: { id: LB, name: 'P-' + LB.slice(0, 8) } });
      assertEquals(await credits(LB), [{ league_id: LB, joiner_id: REAL, inviter_id: B, source: 'member_code' }]);
      const after = await state();
      assertEquals([after.members - mid.members, after.credits - mid.credits], [1, 1]);
    });

    await t.step('a forced credit failure rolls the membership back (together or neither)', async () => {
      await q(`create function test_break_credit() returns trigger language plpgsql as $$
               begin raise exception 'test: credit refused' using errcode = 'P0001'; end $$`);
      await q(`create trigger test_break_credit before insert on league_invite_credits for each row execute function test_break_credit()`);
      const before = await state();
      assertEquals(await sqlstate(`select public.join_league_by_code($1, $2)`, [codeC1, F2]), 'P0001', 'the join fails, not already_member');
      assertEquals(await state(), before, 'no membership, no credit');
      assert(!(await isMember(L1, F2)));
      await q(`drop trigger test_break_credit on league_invite_credits`);
      await q(`drop function test_break_credit()`);
    });

    await t.step('the owner has left, has a deleted seat, or deleted their account: invalid_code, nothing written', async () => {
      // left (the row is gone, as a before-draft leave removes it)
      await q(`delete from league_members where league_id = $1 and user_id = $2`, [L1, C]);
      let before = await state();
      assertEquals(await join(codeC1, F2), { ok: false, reason: 'invalid_code' });
      assertEquals(await state(), before);
      // ...and comes back: the SAME code works again (the row has no status of its own)
      await q(`insert into league_members (league_id, user_id, role) values ($1, $2, 'member')`, [L1, C]);
      assertEquals((await myCode(C, L1)).code, codeC1, 'the same code again');
      // a deleted seat
      await q(`update league_members set deleted_at = now() where league_id = $1 and user_id = $2`, [L1, C]);
      before = await state();
      assertEquals(await join(codeC1, F2), { ok: false, reason: 'invalid_code' });
      assertEquals(await state(), before);
      await q(`update league_members set deleted_at = null where league_id = $1 and user_id = $2`, [L1, C]);
      // the owner left and the league's season is over: still exactly an unknown code (first under the lock)
      await q(`delete from league_members where league_id = $1 and user_id = $2`, [L1, C]);
      await q(`update leagues set season_status = 'completed' where id = $1`, [L1]);
      assertEquals(await join(codeC1, F2), { ok: false, reason: 'invalid_code' });
      assertEquals(await join('NOSUCHCODE', F2), { ok: false, reason: 'invalid_code' });
      await q(`update leagues set season_status = 'active' where id = $1`, [L1]);
      await q(`insert into league_members (league_id, user_id, role) values ($1, $2, 'member')`, [L1, C]);
      // ...and now it works
      assertEquals((await join(codeC1, F2)).ok, true);
      assertEquals((await credits(L1)).map((c: Row) => [c.joiner_id, c.inviter_id]), [[F1, B], [F2, C]]);
    });

    await t.step('the owner deleted their account (scrubbed): invalid_code, no membership, no credit', async () => {
      const LK = lid(130);
      await preLeague(LK, D, [D, X], 'LEAGUEKKK2');
      const codeX = await codeOf(X, LK);
      await q(`select public.account_deletion_open($1, false)`, [X]);
      assertEquals((await one(`select public.scrub_deleted_manager($1) r`, [X])).r.status, 'scrubbed');
      const before = await state();
      assertEquals(await join(codeX, G), { ok: false, reason: 'invalid_code' });
      assertEquals(await state(), before);
      assertEquals(await resolveMember(codeX), null);
    });

    await t.step('two friends, one last seat, two members\' codes: one joins, one is league_full, exactly one credit', async () => {
      const LS = lid(140);
      await preLeague(LS, A, [A, B, C], 'LEAGUESSS2', 4);
      const cA = await codeOf(A, LS), cB = await codeOf(B, LS);
      const r1 = await join(cA, F1), before = await state();
      const r2 = await join(cB, F2);
      assertEquals(r1.ok, true);
      assertEquals(r2, { ok: false, reason: 'league_full' });
      assertEquals(await state(), before, 'the refused join wrote nothing');
      assertEquals((await credits(LS)).length, 1);
    });

    await t.step('a league\'s code and an old invite row still join, and write NO credit', async () => {
      const before = await state();
      assertEquals((await join('LEAGUECCC2', A)).ok, true, 'the league\'s own code');
      assertEquals((await join('OLDINVITE2', G)).ok, true, 'an old invite row');
      const after = await state();
      assertEquals([after.members - before.members, after.credits - before.credits, after.accepted - before.accepted], [2, 0, 1]);
      assertEquals((await one(`select status from league_invites where code = 'OLDINVITE2'`)).status, 'accepted');
      // the accepted invite row is dead: invite_expired as before
      assertEquals((await join('OLDINVITE2', N)).reason, 'invite_expired');
    });

    // ================= TAKEOVER ===============================================================
    const LTK = lid(150), LTK2 = lid(151);
    await h.league(LTK, A, [A, B, C, D]);
    await h.league(LTK2, E, [E, F1, F2, G]);
    const takeoverCode = async (league: string, comm: string, seat: string) => {
      await q(`update league_members set deleted_at = now() where league_id = $1 and user_id = $2`, [league, seat]);
      const r = (await as('authenticated', comm, () => one(`select public.create_takeover_invite($1, $2) r`, [league, seat]))).r;
      assertEquals(r.status, 'ok', JSON.stringify(r));
      return r.code as string;
    };
    let tk1 = '';

    await t.step('codes never cross: a takeover code through the join and the previews, a member code through the takeover', async () => {
      tk1 = await takeoverCode(LTK, A, D);
      const before = await state();
      assertEquals(await join(tk1, N), { ok: false, reason: 'invalid_code' }, 'join');
      await resetLimits();
      assertEquals(await look(tk1), { status: 'not_found' }, 'invite_preview_lookup');
      assertEquals(await resolveMember(tk1), null, 'member_invite_resolve');
      assertEquals(await q(`select * from public._join_code_resolve($1)`, [tk1]), [], '_join_code_resolve never returns a takeover row');
      const codeAk = await codeOf(A, LTK);
      assertEquals((await one(`select public.take_over_team($1, $2) r`, [codeAk, N])).r, { status: 'refused', reason: 'invalid_code' });
      assertEquals((await one(`select public.takeover_preview($1, $2) r`, [codeAk, N])).r, { ok: false, reason: 'invalid_code' });
      assertEquals((await state()).members, before.members);
      assertEquals((await state()).credits, before.credits);
    });

    await t.step('a code a client chose is never kept: 8 inserts as authenticated, the same answer whatever was sent', async () => {
      // A is L1's commissioner. Four codes: a live member's, a live (pending) takeover code, another league's, unused.
      const memberLive = codeB1, takeoverLive = tk1, otherLeague = 'LEAGUEBBB2', unused = 'UNUSEDQQQ2';
      assertEquals((await one(`select status from league_invites where code = $1`, [takeoverLive])).status, 'pending');
      assertEquals(Number((await one(`select (select count(*) from leagues where invite_code = $1)
                                             + (select count(*) from league_invites where code = $1)
                                             + (select count(*) from league_member_invites where code = $1) n`, [unused])).n), 0);
      const before = await state();
      const leaguesBefore = Number((await one(`select count(*) n from leagues`)).n);
      const shapes: string[] = [];
      const made: string[] = [];
      for (const sent of [memberLive, takeoverLive, otherLeague, unused]) {
        const lg = await as('authenticated', A, async () => {
          try {
            return { row: await one(`insert into leagues (name, commissioner_id, invite_code, num_participants, league_type)
                                      values ('client league', $1, $2, 8, 'matchup') returning *`, [A, sent]) };
          } catch (e) {
            return { err: (e as { code?: string }).code };
          }
        });
        const inv = await as('authenticated', A, async () => {
          try {
            return { row: await one(`insert into league_invites (league_id, inviter_id, invited_identifier, code)
                                      values ($1, $2, 'friend', $3) returning *`, [L1, A, sent]) };
          } catch (e) {
            return { err: (e as { code?: string }).code };
          }
        });
        assert(lg.row && inv.row, `${sent}: both succeed (${JSON.stringify([lg, inv])})`);
        assertNotEquals(lg.row.invite_code, sent, `${sent}: the league does not keep it`);
        assertNotEquals(inv.row.code, sent, `${sent}: the invite row does not keep it`);
        assertMatch(lg.row.invite_code, CODE_RE);
        assertMatch(inv.row.code, CODE_RE);
        // The stored code is what the read-back shows (no later trigger changed it).
        assertEquals((await one(`select invite_code from leagues where id = $1`, [lg.row.id])).invite_code, lg.row.invite_code);
        made.push(lg.row.id);
        // Everything but the per-row values is identical across the four cases.
        const { id: _a, invite_code: _b, created_at: _c, ...lgRest } = lg.row;
        const { id: _d, code: _e, created_at: _f, ...invRest } = inv.row;
        shapes.push(JSON.stringify([lgRest, invRest]));
      }
      assertEquals(new Set(shapes).size, 1, 'no difference between the four cases');
      assertEquals(Number((await one(`select count(*) n from leagues`)).n), leaguesBefore + 4);
      // A client's kind 'takeover' row: refused by the policy (42501) whatever code it carries (the code is
      // replaced before row-level security looks, so no 23505 can come first).
      const takeoverRow = async () => {
        for (const sent of [memberLive, unused]) {
          assertEquals(await as('authenticated', A, () => sqlstate(`insert into league_invites
            (league_id, inviter_id, invited_identifier, code, status, kind, seat_user_id, expires_at)
            values ($1, $2, 'x', $3, 'pending', 'takeover', $4, now() + interval '1 day')`, [L1, A, sent, C])), '42501', sent);
        }
      };
      await takeoverRow();
      // The reset alone (the across-tables trigger re-created WITHOUT its WHEN): still the same, because the
      // reset drops the code of EVERY kind of client row, not only kind 'invite'.
      const def = (await one(`select pg_get_triggerdef(oid) d from pg_trigger
                               where tgname = 'trg_league_invites_join_code_unique_across'`)).d as string;
      await q(`drop trigger trg_league_invites_join_code_unique_across on league_invites`);
      await q(def.replace(/ WHEN \(.*\) EXECUTE /, ' EXECUTE '));
      try {
        await takeoverRow();
      } finally {
        await q(`drop trigger trg_league_invites_join_code_unique_across on league_invites`);
        await q(def);
      }
      assertEquals((await one(`select pg_get_triggerdef(oid) d from pg_trigger
                                where tgname = 'trg_league_invites_join_code_unique_across'`)).d, def, 'restored');
      // anon, the reset alone (the leagues across-tables trigger re-created WITHOUT its WHEN). anon keeps
      // Supabase's default table grant on leagues and is refused only by row-level security, which runs AFTER
      // the before-row triggers; so the reset must treat anon as a client too, or a live code would answer
      // 23505 first. (With the WHEN in place anon is skipped there as well: two layers, each tested alone.)
      const anonLeague = async () => {
        const out: string[] = [];
        for (const sent of [memberLive, unused]) {
          out.push(String(await as('anon', null, () => sqlstate(`insert into leagues (name, commissioner_id, invite_code,
            num_participants, league_type) values ('anon', $1, $2, 8, 'matchup')`, [A, sent]))));
        }
        return out;
      };
      assertEquals(await anonLeague(), ['42501', '42501'], 'anon, both layers');
      const ldef = (await one(`select pg_get_triggerdef(oid) d from pg_trigger
                                where tgname = 'trg_leagues_join_code_unique_across'`)).d as string;
      await q(`drop trigger trg_leagues_join_code_unique_across on leagues`);
      await q(ldef.replace(/ WHEN \(.*\) EXECUTE /, ' EXECUTE '));
      try {
        assertEquals(await anonLeague(), ['42501', '42501'], 'anon, the reset alone');
      } finally {
        await q(`drop trigger trg_leagues_join_code_unique_across on leagues`);
        await q(ldef);
      }
      assertEquals((await one(`select pg_get_triggerdef(oid) d from pg_trigger
                                where tgname = 'trg_leagues_join_code_unique_across'`)).d, ldef, 'restored');
      // UPDATE: a commissioner changing their own league's code hears the same refusal whatever the code
      // (it used to be 23505 for a live one: the across-tables trigger sorted before the server-columns one).
      // Each layer alone keeps it closed: the reset's refusal, and the WHEN that keeps a client's own code
      // away from the across-tables check (then enforce_leagues_server_columns refuses).
      const keep = (await one(`select invite_code from leagues where id = $1`, [L1])).invite_code;
      const probe = async () => {
        const out: string[] = [];
        for (const sent of [memberLive, takeoverLive, otherLeague, unused]) {
          out.push(await as('authenticated', A, async () => {
            try {
              await q(`update leagues set invite_code = $2 where id = $1`, [L1, sent]);
              return 'updated';
            } catch (e) {
              const err = e as { code?: string; message?: string };
              return `${err.code} ${err.message}`;
            }
          }));
        }
        assertEquals((await one(`select invite_code from leagues where id = $1`, [L1])).invite_code, keep, 'the code is unchanged');
        return out;
      };
      const both = await probe();
      assertEquals(new Set(both).size, 1, JSON.stringify(both));
      assertMatch(both[0], /^42501 /);
      await q(`alter table leagues disable trigger trg_leagues_server_columns`);
      const resetOnly = await probe();
      await q(`alter table leagues enable trigger trg_leagues_server_columns`);
      assertEquals(new Set(resetOnly).size, 1, `the reset alone: ${JSON.stringify(resetOnly)}`);
      assertMatch(resetOnly[0], /^42501 /);
      await q(`alter table leagues disable trigger trg_leagues_join_code_client_reset`);
      const whenOnly = await probe();
      await q(`alter table leagues enable trigger trg_leagues_join_code_client_reset`);
      assertEquals(new Set(whenOnly).size, 1, `the WHEN alone: ${JSON.stringify(whenOnly)}`);
      assertMatch(whenOnly[0], /^42501 /);
      // league_invites: no client update policy, so a client's update touches no row, whatever the code.
      for (const sent of [memberLive, unused]) {
        assertEquals(await as('authenticated', A, () => q(`update league_invites set code = $2 where code = $1 returning code`,
          ['OLDINVITE2', sent])), [], sent);
      }
      // Neither trigger function says anything on the way (no notice to time or read).
      for (const fn of ['_join_code_client_reset', '_join_code_unique_across']) {
        const src = (await one(`select prosrc from pg_proc where proname = $1`, [fn])).prosrc as string;
        assertEquals(/raise\s+(notice|warning|info|log|debug)/i.test(src), false, fn);
      }
      // Tidy (as the owner): the four leagues and the four invite rows.
      await q(`delete from league_invites where league_id = $1 and invited_identifier = 'friend'`, [L1]);
      await q(`delete from leagues where id = any($1::uuid[])`, [made]);
      assertEquals(await state(), before);
    });

    await t.step('the fill re-checks ALL THREE tables: a generator that returns a live code first is never believed', async () => {
      // _renewal_invite_code already skips codes in use, so randomness hides the fill's own re-check (a 2^-50
      // race). Here the generator is replaced by a stub that returns a LIVE code first and a fresh one second:
      // the fill must refuse the first and store the second. Without the fill's check on league_member_invites a
      // league would be stored with a member's code, and the resolver (league first) would shadow that invite.
      const orig = (await one(`select pg_get_functiondef('public._renewal_invite_code()'::regprocedure) d`)).d as string;
      const acl = (await one(`select proacl::text a from pg_proc where oid = 'public._renewal_invite_code()'::regprocedure`)).a;
      await q(`create or replace function public._renewal_invite_code() returns text
               language plpgsql volatile security definer set search_path = public, pg_temp as $$
               declare n int := coalesce(nullif(current_setting('test.gen_n', true), ''), '0')::int + 1;
               begin
                 perform set_config('test.gen_n', n::text, false);
                 if n % 2 = 1 then return current_setting('test.gen_live'); end if;
                 return 'FRESH' || chr(64 + n / 2) || 'AAA2';
               end $$`);
      const made: string[] = [];
      try {
        const cases: [string, string][] = [['a live member code', codeB1], ['a live league code', 'LEAGUEBBB2'],
          ['a live invite row code', 'OLDINVITE2']];
        for (const [what, live] of cases) {
          await q(`select set_config('test.gen_live', $1, false)`, [live]);
          const lg = await as('authenticated', A, () => one(`insert into leagues (name, commissioner_id, invite_code,
            num_participants, league_type) values ('stub', $1, 'ANYTHING22', 8, 'matchup') returning id, invite_code`, [A]));
          assertMatch(lg.invite_code, /^FRESH[A-F]AAA2$/, `league, generator gave ${what} first`);
          made.push(lg.id);
          const inv = await as('authenticated', A, () => one(`insert into league_invites (league_id, inviter_id,
            invited_identifier, code) values ($1, $2, 'stub', 'ANYTHING22') returning code`, [L1, A]));
          assertMatch(inv.code, /^FRESH[A-F]AAA2$/, `invite row, generator gave ${what} first`);
        }
        // Each live code still means exactly one thing.
        assertEquals((await resolveMember(codeB1))?.owner_id, B, 'B\'s code still resolves to B');
        assertEquals(Number((await one(`select count(*) n from leagues where invite_code = $1`, [codeB1])).n), 0);
      } finally {
        await q(orig);
        await q(`select set_config('test.gen_n', '', false), set_config('test.gen_live', '', false)`);
        await q(`delete from league_invites where invited_identifier = 'stub'`);
        if (made.length) await q(`delete from leagues where id = any($1::uuid[])`, [made]);
      }
      assertEquals((await one(`select pg_get_functiondef('public._renewal_invite_code()'::regprocedure) d`)).d, orig, 'restored');
      assertEquals((await one(`select proacl::text a from pg_proc where oid = 'public._renewal_invite_code()'::regprocedure`)).a, acl);
    });

    await t.step('a code the server made is kept, and a clash there still raises 23505', async () => {
      // A definer function keeps its own code: renew_league returns the code that is stored.
      const LR = lid(191);
      await h.league(LR, A, [A, B]);
      await q(`update league_seasons set completed_at = now() where league_id = $1`, [LR]);
      await q(`update leagues set season_status = 'completed' where id = $1`, [LR]);
      const r = (await as('authenticated', A, () => one(`select public.renew_league($1) r`, [LR]))).r;
      assertEquals(r.status, 'renewed', JSON.stringify(r));
      assertEquals((await one(`select invite_code from leagues where id = $1`, [r.league_id])).invite_code, r.invite_code,
        'renew_league: the code it returns is the code stored');
      // create_takeover_invite: the code it returned is the code stored (tk1, made above).
      assertEquals(Number((await one(`select count(*) n from league_invites where code = $1 and kind = 'takeover'`, [tk1])).n), 1);
      // A server write of a takeover row with a code in use elsewhere: refused, not swapped.
      assertEquals(await sqlstate(`insert into league_invites (league_id, inviter_id, invited_identifier, code, status, kind,
                                     seat_user_id, expires_at)
                                   values ($1, $2, 'x', $3, 'pending', 'takeover', $4, now() + interval '1 day')`,
        [L1, A, codeB1, C]), '23505', 'takeover row <- member code');
      assertEquals(await sqlstate(`insert into league_invites (league_id, inviter_id, invited_identifier, code, status, kind,
                                     seat_user_id, expires_at)
                                   values ($1, $2, 'x', 'LEAGUEBBB2', 'pending', 'takeover', $3, now() + interval '1 day')`,
        [L1, A, C]), '23505', 'takeover row <- league code');
      // The service role is a server writer too (it does not get the client reset).
      assertEquals(await as('service_role', null, () => sqlstate(`insert into leagues (name, commissioner_id, invite_code,
        num_participants, league_type) values ('svc', $1, $2, 8, 'matchup')`, [A, codeB1])), '23505', 'service_role <- member code');
      // INSERT only. An update that nulls a code is the NOT NULL error, never a fill ...
      assertEquals(await sqlstate(`update leagues set invite_code = null where id = $1`, [L3]), '23502', 'leagues update to null');
      assertEquals(await sqlstate(`update league_invites set code = null where code = 'OLDINVITE2'`), '23502', 'invite update to null');
      // ... and a commissioner's direct update keeps the league's code (the reset never runs on UPDATE).
      const keep = (await one(`select invite_code from leagues where id = $1`, [L1])).invite_code;
      assertEquals(await as('authenticated', A, () => sqlstate(`update leagues set name = name where id = $1`, [L1])), null);
      assertEquals((await one(`select invite_code from leagues where id = $1`, [L1])).invite_code, keep);
    });

    await t.step('the client reset fires before the fill: trigger names sort that way, both BEFORE INSERT row triggers', async () => {
      for (const tbl of ['leagues', 'league_invites']) {
        const rows = await q(`select tgname, pg_get_triggerdef(oid) def from pg_trigger
                               where tgrelid = ('public.' || $1)::regclass and tgname like 'trg_%join_code%' order by tgname`, [tbl]);
        assertEquals(rows.map((x: Row) => x.tgname), [`trg_${tbl}_join_code_client_reset`, `trg_${tbl}_join_code_unique_across`]);
        assertMatch(rows[0].def, /BEFORE INSERT OR UPDATE OF (invite_code|code) ON .* FOR EACH ROW EXECUTE FUNCTION _join_code_client_reset\(\)$/);
        // A client's statement reaches the across-tables check only with a null code (the fill).
        assertMatch(rows[1].def, /BEFORE INSERT OR UPDATE OF (invite_code|code) ON .* FOR EACH ROW WHEN \(\(\(CURRENT_USER <> ALL \(ARRAY\['anon'::name, 'authenticated'::name\]\)\) OR \(new\.(invite_code|code) IS NULL\)\)\) EXECUTE FUNCTION _join_code_unique_across\(\)$/);
      }
      assertEquals(Number((await one(`select count(*) n from pg_trigger where tgrelid = 'public.league_member_invites'::regclass
                                       and tgname like '%client_reset%'`)).n), 0, 'a member code is always the server\'s');
    });

    await t.step('takeover: the credit goes to the link\'s MAKER, even after the commissioner role moved', async () => {
      // A made the link; then B becomes commissioner. The credit is still A's.
      await q(`update leagues set commissioner_id = $2 where id = $1`, [LTK, B]);
      await q(`update league_members set role = case when user_id = $2 then 'commissioner' else 'member' end where league_id = $1`, [LTK, B]);
      const r = (await one(`select public.take_over_team($1, $2) r`, [tk1, N])).r;
      assertEquals(r.status, 'taken_over', JSON.stringify(r));
      assertEquals(await credits(LTK), [{ league_id: LTK, joiner_id: N, inviter_id: A, source: 'takeover' }]);
    });

    await t.step('takeover: the maker is deleting their account, or has no profile: no credit, the takeover succeeds', async () => {
      const tk2 = await takeoverCode(LTK2, E, G);
      await q(`insert into account_deletions (user_id, stage) values ($1, 'requested')`, [E]);
      // uid(11) has no account: refused as not_eligible, nothing written
      assertEquals((await one(`select public.take_over_team($1, $2) r`, [tk2, uid(11)])).r, { status: 'refused', reason: 'not_eligible' });
      const M = uid(12);
      await h.user(M, 'max');
      const before = await state();
      const r2 = (await one(`select public.take_over_team($1, $2) r`, [tk2, M])).r;
      assertEquals(r2.status, 'taken_over');
      assertEquals(await credits(LTK2), [], 'no credit to a deleting maker');
      assertEquals((await state()).credits, before.credits);
      await q(`delete from account_deletions where user_id = $1`, [E]);
      // A link whose maker has no profile (a text id that is not an account, e.g. written by hand).
      const tk3 = await takeoverCode(LTK2, E, F2);
      await q(`update league_invites set inviter_id = $2 where code = $1`, [tk3, uid(4343)]);
      const M2 = uid(13);
      await h.user(M2, 'mia');
      assertEquals((await one(`select public.take_over_team($1, $2) r`, [tk3, M2])).r.status, 'taken_over');
      assertEquals(await credits(LTK2), []);
    });

    // ================= RECRUITER ==============================================================
    const sweep = async () => (await one(`select public.crest_award_sweep() r`)).r;
    const recruiters = async () =>
      (await q(`select user_id, league_id, league_name, source, revealed_at from crest_holdings
                 where crest_id = 'friend_joined' order by user_id`));

    await t.step('Recruiter: not awardable -> the sweep gives nothing and says so', async () => {
      assertEquals((await one(`select awardable from crests where id = 'friend_joined'`)).awardable, false, 'ships switched off');
      const r = await sweep();
      assertEquals(r.status, 'ok');
      assertEquals(r.recruiter, { given: 0 });
      assertEquals(await recruiters(), []);
    });

    await t.step('crests_awardable: leaves out friend_joined before the switch and contains it after; anon cannot call it', async () => {
      const awardable = async () =>
        (await as('authenticated', A, () => one(`select public.crests_awardable() r`))).r as string[];
      const before = await awardable();
      assertFalse(before.includes('friend_joined'), 'before the switch');
      assertEquals(before.length, 21, 'the other twenty, and Navy (20270102000000)');
      assert(before.includes('standard_navy'));
      assertEquals(before, (await q(`select id from crests where awardable order by sort, id`)).map((x: Row) => x.id),
        'ids only, in catalogue order');
      // Identical for every caller: the catalogue is not per-user.
      assertEquals((await as('authenticated', B, () => one(`select public.crests_awardable() r`))).r, before);
      assertEquals(await as('anon', null, () => sqlstate(`select public.crests_awardable()`)), '42501', 'anon');
      assertEquals(await as('service_role', null, () => sqlstate(`select public.crests_awardable()`)), '42501', 'service_role');
      // The held switch itself, run as written.
      const sw = await Deno.readTextFile(new URL('../migrations/deferred/20261222000000_recruiter_switch_on.sql', import.meta.url));
      await h.db.exec(sw);
      const after = await awardable();
      assert(after.includes('friend_joined'), 'after the switch');
      assertEquals(after.length, 22);
      await q(`update crests set awardable = false where id = 'friend_joined'`);
      assertEquals(await awardable(), before, 'and back');
    });

    await t.step('Recruiter: awardable -> the next sweep gives it once to every live inviter; the one after gives nothing', async () => {
      // A deleting inviter is never given it.
      await q(`insert into league_invite_credits (league_id, joiner_id, inviter_id, source) values ($1, $2, $3, 'member_code')`, [L3, N, G]);
      await q(`insert into account_deletions (user_id, stage) values ($1, 'requested')`, [G]);
      // A league deleted after its credit: the credit stays (set null) and still counts.
      const LD = lid(160);
      await preLeague(LD, E, [E], 'LEAGUEDDD2');
      const cE = await codeOf(E, LD);
      assertEquals((await join(cE, uid(14))).ok, true);
      await q(`delete from leagues where id = $1`, [LD]);
      const credE = await q(`select league_id from league_invite_credits where inviter_id = $1`, [E]);
      assertEquals(credE, [{ league_id: null }], 'the credit outlived its league');
      // The friend who joined L1 through B's code leaves before the draft: B keeps the credit.
      await q(`delete from league_members where league_id = $1 and user_id = $2`, [L1, F1]);

      await q(`update crests set awardable = true where id = 'friend_joined'`);
      const r = await sweep();
      // A (takeover maker, LTK), B (F1 left), C (F2), E (deleted league); not G (deleting).
      const want = [A, B, C, E].sort();
      assertEquals(r.recruiter, { given: want.length });
      const got = await recruiters();
      assertEquals(got.map((x: Row) => x.user_id), want);
      assert(got.every((x: Row) => x.source === 'award' && x.revealed_at === null), 'unrevealed awards');
      // League columns from the EARLIEST credit when its league exists, else null.
      const byUser = Object.fromEntries(got.map((x: Row) => [x.user_id, x]));
      assertEquals(byUser[B].league_id, L1, 'B: given for a league that has not drafted');
      assertEquals(byUser[B].league_name, 'P-' + L1.slice(0, 8));
      assertEquals(byUser[E].league_id, null, 'E: the league was deleted after the credit');
      assertEquals(byUser[A].league_id, lid(140), 'A: the earliest credit (the last-seat join), not the later takeover');
      assertEquals((await sweep()).recruiter, { given: 0 }, 'nothing twice');
      assertEquals((await recruiters()).length, want.length);
      await q(`delete from account_deletions where user_id = $1`, [G]);
    });

    await t.step('Recruiter: a missed award heals on the next run (the whole expected set, every time)', async () => {
      await q(`delete from crest_holdings where crest_id = 'friend_joined' and user_id = $1`, [C]);
      assertEquals((await sweep()).recruiter, { given: 2 }, 'C again, and G now that the deletion was withdrawn');
      assert((await recruiters()).some((x: Row) => x.user_id === C));
    });

    await t.step('Recruiter: the step raises -> the sweep reports the error and the leagues\' awards still run', async () => {
      await q(`delete from crest_holdings where crest_id = 'friend_joined' and user_id = $1`, [C]);
      await q(`create function test_break_recruiter() returns trigger language plpgsql as $$
               begin if new.crest_id = 'friend_joined' then raise exception 'test: no recruiter' using errcode = 'P0001'; end if;
               return new; end $$`);
      await q(`create trigger test_break_recruiter before insert on crest_holdings for each row execute function test_break_recruiter()`);
      await q(`insert into crest_award_requests (league_id, reason) values ($1, 'test')`, [LTK]);
      const r = await sweep();
      assertEquals(r.status, 'ok');
      assertEquals(r.recruiter, { error: 'P0001' });
      assert(r.leagues_run >= 1, JSON.stringify(r));
      assertEquals(r.errors, 0);
      assertEquals(Number((await one(`select count(*) n from crest_award_requests where league_id = $1`, [LTK])).n), 0, 'the league ran');
      await q(`drop trigger test_break_recruiter on crest_holdings`);
      await q(`drop function test_break_recruiter()`);
      assertEquals((await sweep()).recruiter, { given: 1 }, 'and heals on the next run');
      await q(`update crests set awardable = false where id = 'friend_joined'`);
    });

    // ================= THE INVITE PAGE (no sign-in) ===========================================
    await t.step('invite_preview_lookup: a member\'s code names that member; a league code and an old invite row name nobody', async () => {
      await resetLimits();
      const m = await look(codeA1);
      assertEquals(m.status, 'found');
      assertEquals(m.inviter, 'ann');
      assertEquals(m.name, 'P-' + L1.slice(0, 8));
      assertEquals(Object.keys(m).sort(),
        ['current_members', 'draft_date', 'draft_status', 'inviter', 'name', 'num_participants', 'season_status', 'status'],
        'no field beyond today\'s, no crest');
      // lowercase and spaces: normalized exactly as before
      assertEquals((await look(' ' + codeA1.toLowerCase() + ' ')).inviter, 'ann');
      const lg = await look('LEAGUEAAA2');
      assertEquals([lg.status, lg.inviter], ['found', null], 'a league\'s code: no name (it was the commissioner\'s)');
      await q(`insert into league_invites (league_id, inviter_id, invited_identifier, code, status) values ($1, $2, 'z', 'OLDINVITE3', 'pending')`, [L1, A]);
      const inv = await look('OLDINVITE3');
      assertEquals([inv.status, inv.inviter], ['found', null], 'an old invite row: no name');
      assertEquals(await look('OLDINVITE2'), { status: 'not_found' }, 'an accepted invite row is still a miss');
    });

    await t.step('invite_preview_lookup: a dead member\'s code reads as unknown AND counts as a miss', async () => {
      await resetLimits();
      await q(`update league_members set deleted_at = now() where league_id = $1 and user_id = $2`, [L1, A]);
      const missIp = async (ip: string) => {
        const salted = (await one(`select encode(sha256(convert_to($1 || ':' || $2, 'utf8')), 'hex') h`, [SALT, ip])).h;
        return Number((await one(`select coalesce(sum(hits), 0) n from invite_preview_limits where subject = $1`, ['miss-ip:' + salted])).n);
      };
      assertEquals(await look(codeA1, '198.51.100.1'), { status: 'not_found' });
      assertEquals(await look('NOSUCHCODE', '198.51.100.2'), { status: 'not_found' });
      assertEquals(await missIp('198.51.100.1'), 1, 'the dead code is a miss');
      assertEquals(await missIp('198.51.100.2'), 1, 'like an unknown one');
      await q(`update league_members set deleted_at = null where league_id = $1 and user_id = $2`, [L1, A]);
      await resetLimits();
    });

    await t.step('member_invite_resolve: a live member\'s code only', async () => {
      assertEquals(await resolveMember(codeA1), { league_id: L1, owner_id: A });
      assertEquals(await resolveMember('LEAGUEAAA2'), null, 'a league code is not a member code');
      assertEquals(await resolveMember('OLDINVITE3'), null);
      assertEquals(await resolveMember('NOSUCHCODE'), null);
      assertEquals(await resolveMember(null as unknown as string), null);
      await q(`update league_members set deleted_at = now() where league_id = $1 and user_id = $2`, [L1, A]);
      assertEquals(await resolveMember(codeA1), null, 'a dead code is null');
      await q(`update league_members set deleted_at = null where league_id = $1 and user_id = $2`, [L1, A]);
    });

    await t.step('parity: one code of each kind, the same league or refusal from the join and the no-sign-in page', async () => {
      await resetLimits();
      const LP = lid(170);
      await preLeague(LP, B, [B, C], 'LEAGUEPPP2');
      await q(`insert into league_invites (league_id, inviter_id, invited_identifier, code, status) values ($1, $2, 'p', 'PARITYINV2', 'pending')`, [LP, B]);
      const cC = await codeOf(C, LP);
      const tk = await takeoverCode(LTK2, E, F1);
      const name = 'P-' + LP.slice(0, 8);
      for (const [code, found] of [['LEAGUEPPP2', true], ['PARITYINV2', true], [cC, true], [tk, false], ['NOSUCHCODE', false]] as const) {
        const page = await look(code);
        const before = await state();
        const j = await join(code, uid(500 + before.members));
        if (found) {
          assertEquals([page.status, page.name], ['found', name], code);
          assertEquals(j, { ok: true, league: { id: LP, name } }, code);
        } else {
          assertEquals(page, { status: 'not_found' }, code);
          assertEquals(j, { ok: false, reason: 'invalid_code' }, code);
        }
      }
      await resetLimits();
    });

    // ================= THE RESOLVER'S ORDER ON LEGACY CLASHES =================================
    await t.step('the resolver\'s order: a league\'s code, then an invite row, then a member\'s code (legacy clashes)', async () => {
      // Rows written before the across-tables trigger existed can share a code. Build them with it off.
      await q(`alter table leagues disable trigger trg_leagues_join_code_unique_across`);
      await q(`alter table league_invites disable trigger trg_league_invites_join_code_unique_across`);
      await q(`alter table league_member_invites disable trigger trg_league_member_invites_join_code_unique_across`);
      const LA = lid(180), LB = lid(181), LC = lid(182);
      await preLeague(LA, A, [A], 'CLASHAAA22');
      await preLeague(LB, B, [B], 'LEAGUEBBX2');
      await preLeague(LC, C, [C, E], 'LEAGUECCX2');
      await q(`insert into league_invites (league_id, inviter_id, invited_identifier, code, status) values ($1, $2, 'c', 'CLASHAAA22', 'pending')`, [LB, B]);
      await q(`insert into league_member_invites (league_id, user_id, code) values ($1, $2, 'CLASHAAA22')`, [LC, C]);
      await q(`insert into league_invites (league_id, inviter_id, invited_identifier, code, status) values ($1, $2, 'c', 'CLASHBBB22', 'pending')`, [LB, B]);
      await q(`insert into league_member_invites (league_id, user_id, code) values ($1, $2, 'CLASHBBB22')`, [LC, E]);
      await q(`alter table leagues enable trigger trg_leagues_join_code_unique_across`);
      await q(`alter table league_invites enable trigger trg_league_invites_join_code_unique_across`);
      await q(`alter table league_member_invites enable trigger trg_league_member_invites_join_code_unique_across`);
      assertEquals(await q(`select * from public._join_code_resolve('CLASHAAA22')`),
        [{ code_kind: 'league', code_league_id: LA, code_invite_id: null, code_owner_id: null }]);
      assertEquals((await q(`select code_kind, code_league_id from public._join_code_resolve('CLASHBBB22')`)),
        [{ code_kind: 'invite', code_league_id: LB }]);
      await resetLimits();
      assertEquals((await join('CLASHAAA22', D)).league.id, LA);
      assertEquals((await look('CLASHAAA22')).inviter, null, 'the league code wins, so nobody is named');
      assertEquals((await join('CLASHBBB22', D)).league.id, LB);
      assertEquals(await credits(LB), [], 'the invite row wins: no credit');
      await resetLimits();
    });

    await t.step('every SQL function that reads league_member_invites is one of the listed ones', async () => {
      const readers = (await q(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                                 where n.nspname = 'public' and p.prosrc like '%league_member_invites%' order by 1`))
        .map((r: Row) => r.proname);
      assertEquals(readers, ['_join_code_resolve', '_join_code_unique_across', '_renewal_invite_code', 'my_league_invite']);
      // ...and the readers of the resolver
      const callers = (await q(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                                 where n.nspname = 'public' and p.prosrc like '%_join_code_resolve%' order by 1`))
        .map((r: Row) => r.proname);
      assertEquals(callers, ['invite_preview_lookup', 'join_league_by_code', 'member_invite_resolve']);
    });

    // ================= ACCOUNT DELETION =======================================================
    await t.step('scrub_deleted_manager passes its own verify for a code owner, a credited inviter and a credited joiner', async () => {
      // B: holds codes (L1, LP, LS) and credits as inviter; F2: a joiner with a credit (from C's code).
      const joinerCredits = Number((await one(`select count(*) n from league_invite_credits where joiner_id = $1`, [F2])).n);
      assert(joinerCredits >= 1);
      for (const u of [B, F2]) {
        await q(`select public.account_deletion_open($1, false)`, [u]);
        const r = (await one(`select public.scrub_deleted_manager($1) r`, [u])).r;
        assertEquals(r.status, 'scrubbed', `${names[u]}: ${JSON.stringify(r)}`);
      }
      assertEquals(Number((await one(`select count(*) n from league_member_invites where user_id = $1`, [B])).n), 0, 'B\'s codes went with the profile');
      assertEquals(Number((await one(`select count(*) n from league_invite_credits where inviter_id = $1`, [B])).n), 0, 'B\'s credits went with B');
      assertEquals(Number((await one(`select count(*) n from league_invite_credits where joiner_id = $1`, [F2])).n), joinerCredits,
        'the joiner\'s credit is still there');
    });
  },
});

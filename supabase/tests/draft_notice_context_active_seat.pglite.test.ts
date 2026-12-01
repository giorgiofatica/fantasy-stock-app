/**
 * draft_notice_context requires an ACTIVE seat (20261215000000), on the WHOLE migration chain.
 * NOT hermetic: the first run fetches npm:@electric-sql/pglite. Run:
 *   deno test --allow-read --allow-env supabase/tests/draft_notice_context_active_seat.pglite.test.ts
 *
 * league_members has two soft-delete markers: hidden_at (left a finished league) and deleted_at (a
 * deleted account). Before the fix, membership was a bare row-exists check, so both read as members.
 *
 * The chain is loaded to just BEFORE the fix, a manager is deleted through the real
 * scrub_deleted_manager, and the real writers then create notices for that seat. Each context is read
 * before and after the migration, so every "refused" assertion has a "would have sent" partner.
 * Nobody can write a draft notice for a HIDDEN seat today (hidden_at is only set after the season,
 * every draft kind is written before the draft or at its start), so that row is constructed by hand:
 * the guard there is defence in depth.
 */
import { assert, assertEquals, assertRejects } from 'jsr:@std/assert';
import { PGlite } from 'npm:@electric-sql/pglite@0.2';
import { applyFrom, loadChain, migrationFiles, readMigration } from './full_chain.ts';
import { decideNotice, type NoticeContext } from '../functions/draft-order-notify/plan.ts';

// deno-lint-ignore no-explicit-any
type Row = any;

const FIX = '20261215000000_draft_notice_context_active_seat.sql';
const SOURCE = '20261111000000_draft_auto_start.sql';
const CHECKS_URL = new URL('../../docs/security/2026-12-15-draft-notice-active-seat-checks.sql', import.meta.url);
const SVC_ACL = '{postgres=X/postgres,service_role=X/postgres}';

const A = 'a1a1a1a1-0000-4000-8000-0000000000a1'; // commissioner
const B = 'b2b2b2b2-0000-4000-8000-0000000000b2'; // account deleted mid-test
const C = 'c3c3c3c3-0000-4000-8000-0000000000c3'; // leaves a finished league (hidden)
const D = 'd4d4d4d4-0000-4000-8000-0000000000d4';
const lg = (n: number) => `20000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const L_ROOM = lg(1), L_START = lg(2), L_POST = lg(3), L_TIME = lg(4), L_DONE = lg(5);

/** The `create or replace function public.<fn>(` ... `\n$$;` text of a migration. */
async function fnBody(file: string, fn: string): Promise<string> {
  const src = await readMigration(file);
  const i = src.indexOf(`create or replace function public.${fn}(`);
  assert(i >= 0, `${file}: ${fn} not found`);
  const j = src.indexOf('\n$$', i);
  assert(j >= 0, `${file}: end of ${fn} not found`);
  return src.slice(i, j);
}

Deno.test('draft_notice_context: the re-created function differs from its source ONLY by the active-seat guard', async () => {
  const definers: string[] = [];
  for (const f of await migrationFiles()) {
    if ((await readMigration(f)).includes('create or replace function public.draft_notice_context(')) definers.push(f);
  }
  assertEquals(definers, [SOURCE, FIX], 'a later redefinition must be built from this one');

  const guard = `
                                    -- 20261215000000: an ACTIVE seat. A row alone is not one: leaving a
                                    -- finished league keeps it with hidden_at set, a deleted account with deleted_at.
                                    and m.hidden_at is null and m.deleted_at is null`;
  const mine = await fnBody(FIX, 'draft_notice_context');
  assert(mine.includes(guard), 'the marked guard is present exactly as written');
  assertEquals(mine.replace(guard, ''), await fnBody(SOURCE, 'draft_notice_context'));
});

Deno.test({
  name: 'draft_notice_context requires an active seat (full chain, PGlite)',
  sanitizeResources: false,
  sanitizeOps: false,
  async fn(t) {
    const db = new PGlite();
    await loadChain(db, { untilBefore: '20261215000000' });
    const q = async (s: string, p: unknown[] = []) => (await db.query<Row>(s, p)).rows;
    const one = async (s: string, p: unknown[] = []) => (await q(s, p))[0];
    const as = async <T>(role: string, sub: string | null, fn: () => Promise<T>): Promise<T> => {
      await db.exec(`set role ${role}`);
      await db.query(`select set_config('request.jwt.claims', $1, false)`,
        [JSON.stringify(sub ? { sub, role } : { role })]);
      try {
        return await fn();
      } finally {
        await db.exec('reset role').catch(() => {});
        await db.query(`select set_config('request.jwt.claims', '', false)`);
      }
    };
    const svcRpc = (fn: string, args: unknown[]) =>
      as('service_role', null, async () =>
        (await one(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) r`, args)).r);

    // ---- fixtures (superuser, auth.uid() NULL: the service path) ----------------
    for (const [id, name] of [[A, 'alice_a'], [B, 'bob_b'], [C, 'cara_c'], [D, 'dan_d']]) {
      await q(`insert into auth.users (id, raw_user_meta_data) values ($1, $2)`, [id, { username: name }]);
    }
    const league = async (id: string, name: string, members: string[], draftInMinutes: number | null) => {
      await q(`insert into leagues (id, name, commissioner_id, invite_code, num_participants, num_rounds, num_weeks,
          league_type, playoff_teams, stake_mode, budget_amount, draft_date)
        values ($1::uuid, $2, $3, upper(substr(md5($1::text), 1, 10)), 8, 3, 4, 'matchup', 4, 'budget_cap', 250,
          case when $4::int is null then null else now() + make_interval(mins => $4::int) end)`,
        [id, name, A, draftInMinutes]);
      for (const u of members) {
        await q(`insert into league_members (league_id, user_id, role) values ($1, $2, $3)`,
          [id, u, u === A ? 'commissioner' : 'member']);
      }
      await q(`insert into league_draft_slots (league_id, slot_index, slot_count) values ($1, 0, 3)`, [id]);
    };
    /** The gate cleared; then the REAL room writer finalizes the order and creates the notices. */
    const openRoom = async (id: string) => {
      await q(`insert into draft_start_watch (league_id, draft_date, inputs_sig, blocked, gate_cleared_at)
        select id, draft_date, 'x', false, now() from leagues where id = $1`, [id]);
      await svcRpc('open_due_draft_rooms', []);
    };

    // Four leagues past the room time (order set, not started): the window in which the scrub MARKS a seat.
    for (const [id, name] of [[L_ROOM, 'Room'], [L_START, 'Start'], [L_POST, 'Post'], [L_TIME, 'Time']]) {
      await league(id, name, [A, B, C, D], 59);
      await openRoom(id);
    }

    // C leaves a FINISHED league through the real leave_league: hidden.
    await league(L_DONE, 'Done', [A, C, D], null);
    await q(`update leagues set draft_status = 'in_progress', draft_started_at = now() where id = $1`, [L_DONE]);
    await q(`update leagues set draft_status = 'completed', season_status = 'completed',
      league_start_date = now() - interval '30 days', league_end_date = now() - interval '2 days' where id = $1`, [L_DONE]);
    assertEquals((await svcRpc('leave_league', [L_DONE, C, null])).status, 'hidden');

    // B deletes their account, through the real ledger + scrub.
    assertEquals((await svcRpc('account_deletion_open', [B, false])).status, 'open');
    const scrub = await svcRpc('scrub_deleted_manager', [B]);
    assertEquals(scrub.status, 'scrubbed');
    assertEquals([...scrub.seats_marked].sort(), [L_ROOM, L_START, L_POST, L_TIME].sort(),
      'every order-set seat is KEPT and marked');
    assertEquals((await one(`select count(*)::int n from league_notifications where user_id = $1`, [B])).n, 0,
      'the scrub removed the notices that existed');

    // ---- the real writers, AFTER the scrub: each creates a row for the deleted seat ------
    // 1. draft_room_open: the late-joiner insert re-creates the one the scrub deleted.
    await svcRpc('open_due_draft_rooms', []);
    // 2. draft_started: the real flip, written from the (unchanged) order.
    await q(`update leagues set draft_date = now() - interval '1 minute' where id = $1`, [L_START]);
    await q(`delete from draft_start_watch where league_id = $1`, [L_START]);
    await q(`insert into draft_start_watch (league_id, draft_date, inputs_sig, blocked, gate_cleared_at, room_opened_at)
      select id, draft_date, 'x', false, now(), now() from leagues where id = $1`, [L_START]);
    const expect = (await one(`select public._draft_start_inputs($1) i`, [L_START])).i;
    const started = await svcRpc('start_league_draft', [L_START, expect]);
    assertEquals(started.status, 'started', JSON.stringify(started));
    // 3. draft_postponed: the real postponement, written from league_members.
    const postDate = (await one(`select draft_date from leagues where id = $1`, [L_POST])).draft_date;
    assertEquals((await svcRpc('postpone_league_draft', [L_POST, postDate, 'room_open', 'blocked', '[]', null])).status,
      'postponed');
    // 4. draft_time_set: the real trigger on a moved draft time.
    await q(`update leagues set draft_date = now() + interval '3 days' where id = $1`, [L_TIME]);

    // 5. HIDDEN seat: no writer can make this row, so it is constructed (see the header).
    for (const u of [A, C]) {
      await q(`insert into league_notifications (league_id, user_id, kind) values ($1, $2, 'draft_time_set')`, [L_DONE, u]);
    }
    // A finished league reads 'superseded' for every draft kind, which would hide the membership
    // verdict in decideNotice; its draft_status is put back so is_member is what decides.
    await q(`alter table leagues disable trigger user`);
    await q(`update leagues set draft_status = 'not_started', draft_date = now() + interval '2 days' where id = $1`, [L_DONE]);
    await q(`alter table leagues enable trigger user`);

    const noticeId = async (L: string, user: string, kind: string): Promise<string> => {
      const rows = await q(`select id from league_notifications where league_id = $1 and user_id = $2 and kind = $3
        order by created_at desc limit 1`, [L, user, kind]);
      assert(rows[0], `no ${kind} notice for ${user} in ${L}`);
      return rows[0].id;
    };
    /** Read as service_role, exactly as draft-order-notify does. */
    const context = async (id: string): Promise<NoticeContext> =>
      await svcRpc('draft_notice_context', [id]) as NoticeContext;

    const CASES: [string, string, string][] = [
      ['draft_room_open', L_ROOM, 'the late-joiner insert'],
      ['draft_started', L_START, 'the start flip'],
      ['draft_postponed', L_POST, 'the postponement'],
      ['draft_time_set', L_TIME, 'the date trigger'],
    ];
    const ids: Record<string, string> = {};
    for (const [kind, L] of CASES) {
      ids[`deleted:${kind}`] = await noticeId(L, B, kind);
      ids[`active:${kind}`] = await noticeId(L, D, kind);
    }
    ids['hidden'] = await noticeId(L_DONE, C, 'draft_time_set');
    ids['activeBesideHidden'] = await noticeId(L_DONE, A, 'draft_time_set');
    const before: Record<string, NoticeContext> = {};
    for (const [k, id] of Object.entries(ids)) before[k] = await context(id);

    await t.step('BEFORE: the deleted and the hidden seat read as members, and a push would be built', () => {
      for (const k of [...CASES.map(([kind]) => `deleted:${kind}`), 'hidden']) {
        assertEquals(before[k].is_member, true, k);
        assertEquals(decideNotice(before[k]).send, true, `${k}: the hazard (a push was built)`);
      }
    });

    await t.step('the scrub\'s token delete is not airtight: while the auth user exists, its owner can add a token again', async () => {
      assertEquals((await q(`select 1 from push_tokens where user_id = $1`, [B])).length, 0, 'the scrub deleted it');
      await as('authenticated', B, () => q(`insert into push_tokens (user_id, token) values ($1, 'ExponentPushToken[b2]')`, [B]));
      assertEquals((await q(`select 1 from push_tokens where user_id = $1`, [B])).length, 1);
    });

    assertEquals((await applyFrom(db, '20261215000000'))[0], FIX);

    for (const [kind, , writer] of CASES) {
      await t.step(`${kind}: deleted seat refused, active seat still told (written by ${writer})`, async () => {
        const gone = await context(ids[`deleted:${kind}`]);
        assertEquals(gone.is_member, false);
        assertEquals(decideNotice(gone), { send: false, outcome: 'not_in_order' });
        const live = await context(ids[`active:${kind}`]);
        assertEquals(live.is_member, true);
        assertEquals(decideNotice(live).send, true);
      });
    }

    await t.step('hidden seat refused; the other seat of the SAME league is still told (partial case)', async () => {
      const gone = await context(ids['hidden']);
      assertEquals(gone.is_member, false);
      assertEquals(decideNotice(gone), { send: false, outcome: 'not_in_order' });
      const live = await context(ids['activeBesideHidden']);
      assertEquals(live.is_member, true);
      assertEquals(decideNotice(live).send, true);
    });

    await t.step('the mark is per SEAT: hidden in one league, still a member of another', async () => {
      assertEquals((await context(await noticeId(L_ROOM, C, 'draft_room_open'))).is_member, true);
    });

    await t.step('shape and every other value are unchanged: only is_member moved, and only for dead seats', async () => {
      for (const [k, id] of Object.entries(ids)) {
        const now = await context(id);
        assertEquals(Object.keys(now).sort(), Object.keys(before[k]).sort(), k);
        assertEquals({ ...now, is_member: null }, { ...before[k], is_member: null }, k);
      }
    });

    await t.step('no row at all is still not a member; an unknown notice has no context', async () => {
      const [n] = await q(`insert into league_notifications (league_id, user_id, kind, push_status)
        values ($1, 'never-joined', 'draft_time_set', 'skipped') returning id`, [L_ROOM]);
      assertEquals((await context(n.id)).is_member, false);
      assertEquals(await context('00000000-0000-4000-8000-000000000000'), null);
    });

    await t.step('grants: proacl exact, definer, pinned path; anon and authenticated are refused', async () => {
      const rows = await q(`select proacl::text a, prosecdef, proconfig::text c from pg_proc p
        join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and proname = 'draft_notice_context'`);
      assertEquals(rows, [{ a: SVC_ACL, prosecdef: true, c: '{"search_path=public, pg_temp"}' }]);
      for (const [role, sub] of [['anon', null], ['authenticated', D]] as const) {
        await assertRejects(() => as(role, sub, () => q(`select public.draft_notice_context($1)`, [ids['hidden']])),
          Error, 'permission denied');
      }
    });

    await t.step('the post-push checks file: the assertion returns no rows and the effect block says PASS, rolled back', async () => {
      const sql = await Deno.readTextFile(CHECKS_URL);
      const cut = sql.indexOf('-- EFFECT BLOCK');
      assert(cut > 0);
      const stmts = sql.slice(0, cut).split(/;\s*\n/).map((s) => s.replace(/^(\s*--[^\n]*\n)+/g, '').trim())
        .filter((s) => s && !s.startsWith('--'));
      assertEquals(stmts.length, 2, 'A (the proacl read) and A2 (the same as an assertion)');
      const [read] = await q(`select proacl::text a from (${stmts[0]}) s`);
      assertEquals(read.a, SVC_ACL, 'A: what the SQL editor will show');
      assertEquals(await q(stmts[1]), [], 'A2: expect zero rows');

      const snapshot = () => q(`select
        (select count(*)::int from league_notifications) n,
        (select count(*)::int from league_members where hidden_at is not null) hidden,
        (select count(*)::int from league_members where deleted_at is not null) deleted`);
      const was = await snapshot();
      await assertRejects(() => db.exec(sql.slice(cut)), Error, 'PASS: DRAFT NOTICE ACTIVE SEAT EFFECT TEST');
      assertEquals(await snapshot(), was, 'the block left nothing behind');
    });

    await t.step('the effect block catches a guard that loses the seat match (any active seat in the league)', async () => {
      const fixed = (await fnBody(FIX, 'draft_notice_context')) + '\n$$;';
      const loose = fixed.replace('m.league_id = n.league_id and m.user_id = n.user_id\n                                    --',
        'm.league_id = n.league_id\n                                    --');
      assert(loose !== fixed);
      await db.exec(loose);
      const sql = await Deno.readTextFile(CHECKS_URL);
      await assertRejects(() => db.exec(sql.slice(sql.indexOf('-- EFFECT BLOCK'))), Error,
        'FAIL: DRAFT NOTICE ACTIVE SEAT EFFECT TEST: hidden:still-member deleted:still-member');
      await db.exec(fixed);
    });

    await t.step('the effect block can FAIL: with the old function back, it says FAIL', async () => {
      await db.exec((await fnBody(SOURCE, 'draft_notice_context')) + '\n$$;');
      const sql = await Deno.readTextFile(CHECKS_URL);
      await assertRejects(() => db.exec(sql.slice(sql.indexOf('-- EFFECT BLOCK'))), Error,
        'FAIL: DRAFT NOTICE ACTIVE SEAT EFFECT TEST: hidden:still-member deleted:still-member');
    });

    await db.close();
  },
});

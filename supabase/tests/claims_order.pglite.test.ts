/**
 * Claims, part 2 (20261212300000_claims_order.sql; Stocks tab plan part 3, points 10 and 11): the
 * manager's own order, one sale for two claims (void), and the two member reads (Activity, Claims
 * report), on the WHOLE migration chain with the run's REAL resolver (claims-run/plan.ts) feeding the
 * REAL commit_claims_run.
 *
 * What it proves:
 *   - grants by proacl (every function added or re-created), the constraints, the dropped sale index,
 *     the triggers, and that the checks SQL's queries read as its comments say;
 *   - THE ORDER: a new claim goes last; set_claim_order sets the whole list (normalised symbols);
 *     every refusal (not signed in, not a member, invalid lists, a partial or stale list); a cancel
 *     closes the gap and the next claim goes last again; the place is STRUCTURAL (a shared place, a
 *     place out of 1..5, an ended claim keeping one: the table refuses each, as the owner);
 *   - BLIND: another manager cannot read or change the order;
 *   - THE GATE: refused (claim_locked) at and after the open of the claims' run date, and with no
 *     calendar row; allowed before it;
 *   - THE RUN (the plan's listed tests): a manager's first choice taken by a manager ahead of them and
 *     their second filled in the same turn; two claims on one sale, the first fills, the second VOID
 *     with the sale made once, no notice, the order moved once; the first loses and the second fills
 *     with that sale; the run follows the manager's order, not the placed time;
 *   - THE COMMIT: a reorder between plan and commit is claims_changed (detail claim_order) and the
 *     re-plan commits; a void the plan cannot back (no won claim of that manager selling that stock)
 *     is bad_plan; a stale claimant-free plan is refused;
 *   - ACTIVITY: the league's trades only (no draft pick), newest first, keyset pages with no gap and
 *     no repeat, limit clamped; members only; anon refused;
 *   - CLAIMS REPORT DAYS (20261212500000 A, plan point 12): only days with a FILL, newest first; a
 *     day of lost / failed / void claims only is absent; a partial day (one fill, the rest pending)
 *     is listed and stays listed as the rest settle; members only; anon refused;
 *   - 20261212500000 E: Activity, the Claims report and the day picker need an ACTIVE seat (a hidden or
 *     a deleted seat reads nothing; a live member reads all three; is_member itself unchanged);
 *   - 20261212500000 B: the commit row-locks every pending claim of the league, a later-dated one
 *     too (the lock SET: PGlite's one connection cannot stage the deadlock itself); C: a void must
 *     say sale_used; D: Activity pages through trades with no created_at, once, and stops;
 *   - CLAIMS REPORT: that day's FILLED claims only, in the order served, with the place STORED at the
 *     run (not the current order), what was bought and sold; nothing pending, lost, failed or void,
 *     the claimant included; members only; anon refused;
 *   - docs/security/2026-12-12-claims-order-checks.sql's effect block says PASS and rolls back.
 * The clock: a virtual clock (virtual_clock.ts) at a fixed Wednesday noon ET; the gate tests move the
 * market calendar around that instant, never the wall clock. claims.pglite.test.ts sweeps the checks'
 * effect block across ET midnight, the open, the close and a weekend.
 *
 * Run: deno test --allow-read --allow-env supabase/tests/claims_order.pglite.test.ts
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { PGlite } from 'npm:@electric-sql/pglite@0.2';
import { applyFrom, loadChain } from './full_chain.ts';
import type { DraftRow, LeagueRow, SlotRow } from '../functions/record-trade/commit.ts';
import type { TradeRow } from '../functions/_shared/draft-validation.ts';
import { type ClaimRow, type CommitPlan, type OrderRow, planLeague } from '../functions/claims-run/plan.ts';
import { installVirtualClock } from './virtual_clock.ts';

const VERSION = '20261212300000';
const CHECKS_URL = new URL('../../docs/security/2026-12-12-claims-order-checks.sql', import.meta.url);
const ANCHOR = '2026-12-16T17:00:00Z'; // Wed 2026-12-16 12:00 EST

const A = '00000000-0000-4000-8000-0000000000a1';
const B = '00000000-0000-4000-8000-0000000000b2';
const C = '00000000-0000-4000-8000-0000000000c3';
const X = '00000000-0000-4000-8000-0000000000d4'; // outsider
const L1 = '00000000-0000-4000-8000-0000000c2a01'; // order basics, the gate, the first-choice-taken run, the reads
const L2 = '00000000-0000-4000-8000-0000000c2a02'; // one sale, two claims: first fills, second void
const L3 = '00000000-0000-4000-8000-0000000c2a03'; // one sale, two claims: first loses, second fills
const L4 = '00000000-0000-4000-8000-0000000c2a04'; // the commit's checks

// deno-lint-ignore no-explicit-any
type Row = any;

Deno.test({
  name: 'claims order, void and reads on the full chain',
  sanitizeResources: false,
  sanitizeOps: false,
  async fn(t) {
    const clock = installVirtualClock(ANCHOR);
    try {
      await suite(t);
    } finally {
      clock.restore();
    }
  },
});

async function suite(t: Deno.TestContext) {
  const db = new PGlite();
  const q = async (s: string, p: unknown[] = []) => (await db.query<Row>(s, p)).rows;
  const one = async (s: string, p: unknown[] = []) => (await q(s, p))[0];
  async function as<T>(role: 'anon' | 'authenticated' | 'service_role', sub: string | null, fn: () => Promise<T>): Promise<T> {
    await db.exec(`set role ${role}`);
    await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [sub ?? '']);
    try {
      return await fn();
    } finally {
      await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`).catch(() => {});
    }
  }
  async function refusal(fn: () => Promise<unknown>): Promise<{ code: string; message: string }> {
    try {
      await fn();
    } catch (e) {
      return { code: (e as Row).code, message: (e as Error).message };
    }
    throw new Error('expected a refusal, got an answer');
  }
  const clearPacing = () => q(`delete from rate_limit_counters where bucket like 'claims-%'`);
  const place = async (sub: string, league: string, sym: string, sell: string | null = null) => {
    await clearPacing();
    return as('authenticated', sub, async () => (await one(`select public.place_claim($1, $2, $3) r`, [league, sym, sell])).r);
  };
  const cancel = async (sub: string, league: string, sym: string) => {
    await clearPacing();
    return as('authenticated', sub, async () => (await one(`select public.cancel_claim($1, $2) r`, [league, sym])).r);
  };
  const reorder = async (sub: string | null, league: string, syms: unknown) => {
    await clearPacing();
    return as('authenticated', sub, async () => (await one(`select public.set_claim_order($1, $2::text[]) r`, [league, syms])).r);
  };
  /** The caller-independent truth: a manager's pending claims in their order, as "SYM=place". */
  const listOf = async (lg: string, user: string) =>
    (await q(`select symbol || '=' || claim_order s from claims where league_id = $1 and user_id = $2 and status = 'pending' order by claim_order`, [lg, user]))
      .map((r: Row) => r.s);

  // ---- the market calendar around the (virtual) now ----------------------------------------------
  const etToday = async () => (await one(`select (now() at time zone 'America/New_York')::date::text d`)).d as string;
  async function marketClosed() {
    await db.exec(`delete from market_calendar; delete from market_calendar_coverage;`);
    await q(`insert into market_calendar_coverage (covered_from, covered_through)
             values ((now() at time zone 'America/New_York')::date - 7, (now() at time zone 'America/New_York')::date + 30)`);
    await q(`insert into market_calendar (session_date, open_et, close_et)
             values ((now() at time zone 'America/New_York')::date + 1, '09:30', '16:00')`);
  }
  async function marketOpen(minutesAgo: number) {
    await db.exec(`delete from market_calendar; delete from market_calendar_coverage;`);
    await q(`insert into market_calendar_coverage (covered_from, covered_through)
             values ((now() at time zone 'America/New_York')::date - 7, (now() at time zone 'America/New_York')::date + 30)`);
    const w = await one(`select (n - make_interval(mins => $1))::date = n::date and (n + interval '1 hour')::date = n::date ok, n::text n
                           from (select now() at time zone 'America/New_York' n) x`, [minutesAgo]);
    if (!w.ok) throw new Error(`marketOpen(${minutesAgo}): a session around ${w.n} ET would span midnight`);
    await q(`insert into market_calendar (session_date, open_et, close_et)
             select n::date, (n - make_interval(mins => $1))::time, (n + interval '1 hour')::time
               from (select now() at time zone 'America/New_York' n) x`, [minutesAgo]);
  }
  const tomorrow = async () => (await one(`select ((now() at time zone 'America/New_York')::date + 1)::text d`)).d as string;

  // ---- the chain and the fixture -----------------------------------------------------------------
  await loadChain(db, { untilBefore: VERSION });
  const applied = await applyFrom(db, VERSION);
  assert(applied.includes(`${VERSION}_claims_order.sql`), applied.join(','));

  for (const u of [A, B, C, X]) await q(`insert into auth.users (id, email) values ($1, $2)`, [u, `${u.slice(-2)}@example.test`]);
  const SYMS = ['AAA', 'BBB', 'CCC', 'XA', 'XB', 'XC', 'XD', 'XE', 'XF', 'XG', 'XH', 'XI', 'XJ'];
  for (const s of SYMS) {
    await q(`insert into public.symbols (symbol, name, is_draftable, last_price, last_price_at, gics_industry, market_cap)
             values ($1, $2, true, 100, now(), 'ZZ Technology', 1e9)`, [s, `${s} Inc.`]);
  }
  const members = [A, B, C, 'bot-1'];
  const weeks: Array<[number, string, string]> = [[1, A, B], [1, C, 'bot-1'], [2, A, C], [2, B, 'bot-1']];
  let code = 0;
  for (const lg of [L1, L2, L3, L4]) {
    await q(`insert into leagues (id, name, commissioner_id, invite_code, num_participants, league_type, num_weeks, playoff_teams, stake_mode, budget_amount, num_rounds)
             values ($1, 'League', $2, $3, 8, 'matchup', 2, 2, 'budget_cap', 10000, 3)`, [lg, A, `ORDER0${++code}`]);
    await q(`insert into league_members (league_id, user_id, role) values ($1, $2, 'commissioner'), ($1, $3, 'member'), ($1, $4, 'member'), ($1, 'bot-1', 'member')`, [lg, A, B, C]);
    await q(`insert into league_draft_order_meta (league_id, state, source) values ($1, 'open', 'manual_seed')`, [lg]);
    await q(`insert into league_draft_order (league_id, position, user_id) values ($1, 1, $2), ($1, 2, $3), ($1, 3, $4), ($1, 4, 'bot-1')`, [lg, A, B, C]);
    await q(`update league_draft_order_meta set state = 'locked', finalized_at = now(), locked_at = now() where league_id = $1`, [lg]);
    await q(`insert into drafts (league_id, user_id, symbol, entry_price, quantity, round, pick_number) values
              ($1, $2, 'AAA', 100, 1, 1, 1), ($1, $3, 'BBB', 100, 1, 1, 2), ($1, $4, 'CCC', 100, 1, 1, 3)`, [lg, A, B, C]);
    await q(`update leagues set draft_status = 'in_progress' where id = $1`, [lg]);
    const matchups = weeks.map(([w, t1, t2]) => ({
      week_number: w, team1_user_id: t1, team2_user_id: t2,
      week_start: new Date(Date.now() + (w - 1) * 7 * 864e5 - 864e5).toISOString(),
      week_end: new Date(Date.now() + (w - 1) * 7 * 864e5 + 5 * 864e5).toISOString(),
    }));
    const fin = (await as('service_role', null, () => one(`select public.finalize_league_draft($1, $2, $3, $4, $5) r`,
      [lg, members, new Date(Date.now() - 864e5).toISOString(), new Date(Date.now() + 30 * 864e5).toISOString(), JSON.stringify(matchups)]))).r;
    assertEquals(fin.status, 'finalized', `finalize ${lg}`);
  }
  const order = async (lg: string) =>
    (await q(`select user_id from waiver_order where league_id = $1 order by position`, [lg])).map((r: Row) => r.user_id);
  // Reverse draft order: bot-1, C, B, A. So C is ahead of B, and B ahead of A.
  assertEquals(await order(L1), ['bot-1', C, B, A]);

  // ---- the run's helpers: the real resolver over the real ledger, into the real commit ------------
  async function ledgerOf(lg: string) {
    const league = (await one(`select num_rounds, draft_status, season_status, stake_mode, budget_amount, notional_per_slot, allow_undraftable from leagues where id = $1`, [lg])) as LeagueRow;
    const picks = (await q(`select id::text, user_id, symbol, entry_price::float8, quantity::float8, pick_number, null as slot_id from drafts where league_id = $1 order by created_at, id`, [lg])) as DraftRow[];
    const trades = (await q(`select id::text, user_id::text, symbol, action, quantity::float8, price::float8, total_value::float8, created_at::text, funded_by_trade_id::text, slot_id::text from trades where league_id = $1 order by created_at, id`, [lg])) as TradeRow[];
    const slots = (await q(`select id::text, slot_index, slot_count, price_min, price_max, category_id::text from league_draft_slots where league_id = $1 order by slot_index`, [lg])) as SlotRow[];
    return { league, picks, trades, slots };
  }
  const state = async (lg: string, runDate: string) =>
    (await as('service_role', null, () => one(`select public.claims_run_state($1, $2::date) r`, [lg, runDate]))).r as {
      already_ran: boolean; claims: ClaimRow[]; order: OrderRow[];
    };
  async function makePlan(lg: string, runDate: string, prices: Record<string, number>): Promise<CommitPlan> {
    const st = await state(lg, runDate);
    const ld = await ledgerOf(lg);
    const r = planLeague({
      runDate, sessionOpenMs: Date.now() - 60_000, nowMs: Date.now(), seasonEnd: null,
      ...ld, claims: st.claims, order: st.order,
      prices: new Map(Object.entries(prices)),
      draftable: new Set(SYMS),
      eligibility: new Map(),
    });
    assert(r.kind === 'plan', JSON.stringify(r));
    return r.plan;
  }
  const commit = async (lg: string, runDate: string, plan: unknown) =>
    (await as('service_role', null, () => one(`select public.commit_claims_run($1, $2::date, $3) r`, [lg, runDate, JSON.stringify(plan)]))).r;
  const claimRow = (lg: string, user: string, sym: string) =>
    one(`select status, reason, outcome, claim_order, buy_trade_id, sell_trade_id from claims where league_id = $1 and user_id = $2 and symbol = $3 order by placed_at desc, id desc limit 1`, [lg, user, sym]);

  await t.step('grants by proacl; the constraints, the dropped index, the triggers', async () => {
    const fns = await q(`select proname, prosecdef, proconfig::text cfg, proacl::text acl
                           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                          where n.nspname = 'public' and proname in (
                            '_is_active_member', 'claims_before_insert', 'claims_before_update', 'claims_close_order_gap', 'cancel_claim',
                            'get_claims_report', 'get_claims_report_days', 'get_league_activity', 'place_claim', 'set_claim_order',
                            'claims_run_state', 'commit_claims_run')
                          order by proname`);
    const SP = '{"search_path=public, pg_temp"}';
    const NOBODY = '{postgres=X/postgres}';
    const SR = '{postgres=X/postgres,service_role=X/postgres}';
    const AUTH = '{postgres=X/postgres,authenticated=X/postgres}';
    assertEquals(fns.map((r: Row) => [r.proname, r.prosecdef, r.cfg, r.acl]), [
      ['_is_active_member', true, SP, NOBODY],
      ['cancel_claim', true, SP, AUTH],
      ['claims_before_insert', true, SP, NOBODY],
      ['claims_before_update', true, SP, NOBODY],
      ['claims_close_order_gap', true, SP, NOBODY],
      ['claims_run_state', true, SP, SR],
      ['commit_claims_run', true, SP, SR],
      ['get_claims_report', true, SP, AUTH],
      ['get_claims_report_days', true, SP, AUTH],
      ['get_league_activity', true, SP, AUTH],
      ['place_claim', true, SP, AUTH],
      ['set_claim_order', true, SP, AUTH],
    ]);
    // anon and service_role cannot call the three member functions.
    for (const role of ['anon', 'service_role'] as const) {
      for (const call of [`select public.set_claim_order('${L1}', array[]::text[])`, `select * from public.get_league_activity('${L1}')`,
                          `select * from public.get_claims_report('${L1}', current_date)`,
                          `select * from public.get_claims_report_days('${L1}')`]) {
        const e = await refusal(() => as(role, A, () => q(call)));
        assert(e.message.includes('permission denied for function'), `${role}: ${call}: ${e.message}`);
      }
    }
    assertEquals((await one(`select count(*)::int n from pg_indexes where schemaname = 'public' and indexname = 'claims_one_pending_per_sale'`)).n, 0, 'the sale index is gone');
    const cons = await q(`select conname, pg_get_constraintdef(oid) d, condeferrable, condeferred from pg_constraint
                            where conrelid = 'public.claims'::regclass and conname in ('claims_claim_order_shape', 'claims_pending_order_key', 'claims_status_check')
                            order by conname`);
    assertEquals(cons.map((r: Row) => [r.conname, r.condeferrable, r.condeferred]), [
      ['claims_claim_order_shape', false, false], ['claims_pending_order_key', true, false], ['claims_status_check', false, false],
    ]);
    assertEquals(cons[1].d, 'UNIQUE (league_id, user_id, claim_order) DEFERRABLE');
    assert(cons[2].d.includes(`'void'::text`), cons[2].d);
    // The claims feature's own triggers (20261216000004 adds trg_crests_enqueue_claim_won; the crests suites check it).
    const trg = await q(`select tgname, tgenabled from pg_trigger where tgrelid = 'public.claims'::regclass and not tgisinternal
                           and tgname like 'trg\\_claims\\_%' order by tgname`);
    assertEquals(trg.map((r: Row) => [r.tgname, r.tgenabled]), [
      ['trg_claims_before_insert', 'O'], ['trg_claims_before_update', 'O'],
      ['trg_claims_close_order_gap_delete', 'O'], ['trg_claims_close_order_gap_update', 'O'],
    ]);
    // Nobody but the owner writes the column: authenticated has no UPDATE on claims at all.
    assertEquals((await one(`select has_table_privilege('authenticated', 'public.claims', 'UPDATE') u`)).u, false);
  });

  await t.step('the checks SQL: A-E read as their comments say', async () => {
    const sql = await Deno.readTextFile(CHECKS_URL);
    const stmts = sql.slice(0, sql.indexOf('-- EFFECT BLOCK')).split(/;\s*\n/).map((s) => s.replace(/^(\s*--[^\n]*\n)+/g, '').trim())
      .filter((s) => /^select/i.test(s));
    assertEquals(stmts.length, 8, 'A, A2, B (two), C, D, E, E2');
    const out: Row[][] = [];
    for (const s of stmts) out.push(await q(s));
    const [a, a2, bIdx, bCons, c, d, e, e2] = out;
    assertEquals(e2.map((r: Row) => Number(r.trades_without_created_at)), [0], 'E2: no trade without a time');
    assertEquals(a.length, 12, 'A: twelve functions');
    assertEquals(a2, [], 'A2: every proacl exactly as expected');
    assert(a.every((r: Row) => r.prosecdef === true && !String(r.proacl).includes('anon') && !/[{,]=/.test(String(r.proacl))), 'A: definer, no anon, no PUBLIC');
    assert(!bIdx.some((r: Row) => r.indexname === 'claims_one_pending_per_sale'), 'B: index gone');
    assertEquals(bCons.map((r: Row) => r.conname), ['claims_claim_order_shape', 'claims_pending_order_key', 'claims_status_check']);
    assertEquals(c.length, 4, 'C: four triggers');
    assertEquals(d.map((r: Row) => [r.column_name, r.data_type, r.is_nullable, r.column_default]), [['claims_void', 'integer', 'NO', '0']]);
    assertEquals(e, [], 'E: no manager with a gap (no pending claims yet)');
    // A2 is an assertion that FIRES: a stray anon grant (Supabase's default privileges, say) is a row.
    await q(`grant execute on function public.get_league_activity(uuid, timestamptz, uuid, integer) to anon`);
    const caught = await q(stmts[1]);
    assertEquals(caught.map((r: Row) => r.proname), ['get_league_activity']);
    await q(`revoke all on function public.get_league_activity(uuid, timestamptz, uuid, integer) from anon`);
    assertEquals(await q(stmts[1]), []);
  });

  await t.step('THE ORDER: a new claim goes last; the whole list set at once; every refusal; the gap closes', async () => {
    await marketClosed();
    for (const s of ['XA', 'XB', 'XC']) assertEquals((await place(B, L1, s)).ok, true, s);
    assertEquals(await listOf(L1, B), ['XA=1', 'XB=2', 'XC=3'], 'each new claim last');
    assertEquals(await reorder(B, L1, ['xc', ' XA ', 'Xb']), { ok: true, order: ['XC', 'XA', 'XB'] }, 'normalised like place_claim');
    assertEquals(await listOf(L1, B), ['XC=1', 'XA=2', 'XB=3']);
    // The refusals, each leaving the list as it was.
    assertEquals(await reorder(null, L1, ['XA']), { ok: false, reason: 'not_authenticated' });
    assertEquals(await reorder(X, L1, ['XA']), { ok: false, reason: 'not_a_member' });
    assertEquals(await reorder(B, null as unknown as string, ['XA']), { ok: false, reason: 'not_a_member' });
    assertEquals(await reorder(B, L1, null), { ok: false, reason: 'invalid' });
    assertEquals(await reorder(B, L1, ['XA', null, 'XB']), { ok: false, reason: 'invalid' });
    assertEquals(await reorder(B, L1, ['XA', 'xa', 'XB']), { ok: false, reason: 'invalid' }, 'doubled after normalising');
    assertEquals(await reorder(B, L1, ['XA', '', 'XB']), { ok: false, reason: 'invalid' });
    assertEquals(await reorder(B, L1, ['XA', 'XB', 'XC', 'XD', 'XE', 'XF']), { ok: false, reason: 'invalid' }, 'more than 5');
    assertEquals(await reorder(B, L1, ['XA', 'XB']), { ok: false, reason: 'claims_changed' }, 'partial');
    assertEquals(await reorder(B, L1, ['XA', 'XB', 'XC', 'XD']), { ok: false, reason: 'claims_changed' }, 'one too many');
    assertEquals(await reorder(B, L1, ['XA', 'XB', 'XD']), { ok: false, reason: 'claims_changed' }, 'stale');
    assertEquals(await listOf(L1, B), ['XC=1', 'XA=2', 'XB=3'], 'nothing changed');
    // A manager with nothing pending may send the empty list (and nothing else).
    assertEquals(await reorder(A, L1, []), { ok: true, order: [] });
    assertEquals(await reorder(A, L1, ['XA']), { ok: false, reason: 'claims_changed' });
    // Paced with place and cancel: the 61st write in a minute is refused.
    await clearPacing();
    await as('authenticated', B, async () => {
      for (let i = 0; i < 60; i++) await q(`select public.set_claim_order($1, array['XC','XA','XB'])`, [L1]);
      assertEquals((await one(`select public.set_claim_order($1, array['XC','XA','XB']) r`, [L1])).r, { ok: false, reason: 'rate_limited' });
    });
    // Cancel the middle one: the gap closes. The next claim goes last again.
    assertEquals((await cancel(B, L1, 'XA')).cancelled, true);
    assertEquals(await listOf(L1, B), ['XC=1', 'XB=2']);
    assertEquals((await place(B, L1, 'XD')).ok, true);
    assertEquals(await listOf(L1, B), ['XC=1', 'XB=2', 'XD=3']);
    assertEquals((await one(`select count(*)::int n from claims where league_id = $1 and status <> 'pending' and claim_order is not null`, [L1])).n, 0, 'an ended claim keeps no place');
  });

  await t.step('THE ORDER is structural: the table refuses a shared place, a place out of 1..5, an ended claim with one', async () => {
    const shared = await refusal(() => q(`update claims set claim_order = 1 where league_id = $1 and user_id = $2 and symbol = 'XB'`, [L1, B]));
    assert(shared.message.includes('claims_pending_order_key'), shared.message);
    const six = await refusal(() => q(`update claims set claim_order = 6 where league_id = $1 and user_id = $2 and symbol = 'XB'`, [L1, B]));
    assert(six.message.includes('claims_claim_order_shape'), six.message);
    const none = await refusal(() => q(`update claims set claim_order = null where league_id = $1 and user_id = $2 and symbol = 'XB'`, [L1, B]));
    assert(none.message.includes('claims_claim_order_shape'), none.message);
    // Ending a claim by any path clears its place (the trigger), so the CHECK is never in the way.
    // A whole permutation in ONE statement is fine (checked at its end: deferrable, immediate).
    await q(`update claims c set claim_order = case c.claim_order when 1 then 3 when 3 then 1 else 2 end where league_id = $1 and user_id = $2 and status = 'pending'`, [L1, B]);
    assertEquals(await listOf(L1, B), ['XD=1', 'XB=2', 'XC=3']);
    // A pending claim deleted (as the owner) closes its gap too.
    await q(`delete from claims where league_id = $1 and user_id = $2 and symbol = 'XB' and status = 'pending'`, [L1, B]);
    assertEquals(await listOf(L1, B), ['XD=1', 'XC=2']);
    // A gap, however it came (as the owner here), heals the next time a claim ends: a full renumber.
    assertEquals((await place(B, L1, 'XB')).ok, true);
    await q(`update claims set claim_order = 5 where league_id = $1 and user_id = $2 and symbol = 'XC' and status = 'pending'`, [L1, B]);
    assertEquals(await listOf(L1, B), ['XD=1', 'XB=3', 'XC=5']);
    assertEquals((await cancel(B, L1, 'XD')).cancelled, true);
    assertEquals(await listOf(L1, B), ['XB=1', 'XC=2'], 'dense again, in the same relative order');
    assertEquals((await place(B, L1, 'XD')).ok, true);
    assertEquals((await reorder(B, L1, ['XD', 'XC', 'XB'])).ok, true);
    await q(`delete from claims where league_id = $1 and user_id = $2 and symbol = 'XB' and status = 'pending'`, [L1, B]);
    assertEquals(await listOf(L1, B), ['XD=1', 'XC=2']);
    // And the cap is still the cap: five pending at most.
    for (const s of ['XA', 'XB', 'XE']) assertEquals((await place(B, L1, s)).ok, true, s);
    assertEquals(await place(B, L1, 'XF'), { ok: false, reason: 'claim_limit', max: 5 });
    assertEquals(await listOf(L1, B), ['XD=1', 'XC=2', 'XA=3', 'XB=4', 'XE=5']);
    for (const s of ['XA', 'XB', 'XE', 'XC']) assertEquals((await cancel(B, L1, s)).cancelled, true, s);
    assertEquals(await listOf(L1, B), ['XD=1']);
  });

  await t.step('BLIND: another manager cannot read or change the order', async () => {
    assertEquals((await place(B, L1, 'XE')).ok, true);
    assertEquals(await listOf(L1, B), ['XD=1', 'XE=2']);
    // C reads nothing of B's claims, so nothing of the order.
    assertEquals(await as('authenticated', C, () => q(`select symbol, claim_order from claims where user_id = $1`, [B])), []);
    assertEquals((await as('authenticated', C, () => one(`select count(*)::int n from claims where league_id = $1`, [L1]))).n, 0);
    // C naming B's claims is a list of C's OWN pending claims (none): refused, and B's list is untouched.
    assertEquals(await reorder(C, L1, ['XE', 'XD']), { ok: false, reason: 'claims_changed' });
    assertEquals(await listOf(L1, B), ['XD=1', 'XE=2']);
    // B reads their own order.
    assertEquals((await as('authenticated', B, () => q(`select symbol, claim_order from claims where league_id = $1 and status = 'pending' order by claim_order`, [L1])))
      .map((r: Row) => [r.symbol, r.claim_order]), [['XD', 1], ['XE', 2]]);
  });

  await t.step('THE GATE: refused from the open of the claims\' run date (claim_locked); allowed before it', async () => {
    assertEquals((await reorder(B, L1, ['XE', 'XD'])).ok, true, 'before the open (run date tomorrow)');
    const today = await etToday();
    await q(`update claims set run_date = $2::date where league_id = $1 and status = 'pending'`, [L1, today]);
    for (const minutesAgo of [0, 1, 30]) {
      await marketOpen(minutesAgo);
      assertEquals(await reorder(B, L1, ['XD', 'XE']), { ok: false, reason: 'claim_locked', run_date: today }, `open ${minutesAgo} min ago`);
    }
    // Locked even when the list is stale (the gate first): nothing to re-read, nothing can change.
    assertEquals((await reorder(B, L1, ['XD'])).reason, 'claim_locked');
    // No calendar row for the run date: locked from the start of that day (errs toward the run).
    await db.exec(`delete from market_calendar; delete from market_calendar_coverage;`);
    assertEquals((await reorder(B, L1, ['XD', 'XE'])).reason, 'claim_locked');
    assertEquals(await listOf(L1, B), ['XE=1', 'XD=2'], 'nothing changed');
    // Back to tomorrow: allowed again; then clear the league for the run steps.
    await marketClosed();
    await q(`update claims set run_date = $2::date where league_id = $1 and status = 'pending'`, [L1, await tomorrow()]);
    assertEquals((await reorder(B, L1, ['XD', 'XE'])).ok, true);
    await q(`delete from claims where league_id = $1`, [L1]);
  });

  await t.step('THE RUN: a manager\'s first choice is taken by a manager ahead; their second fills in the same turn', async () => {
    await marketClosed();
    const run = await tomorrow();
    assertEquals((await place(C, L1, 'XA')).ok, true); // C is ahead of B
    assertEquals((await place(B, L1, 'XB')).ok, true); // placed first ...
    assertEquals((await place(B, L1, 'XA')).ok, true);
    assertEquals((await reorder(B, L1, ['XA', 'XB'])).ok, true); // ... but XA is B's first choice
    // A, behind B, claims XB: if B's second claim were judged from the back, A would get XB.
    assertEquals((await place(A, L1, 'XB')).ok, true);
    const plan = await makePlan(L1, run, { XA: 50, XB: 60 });
    assertEquals(await commit(L1, run, plan), { ok: true, won: 2, lost: 2, failed: 0, missed: 0, void: 0 });
    assertEquals((await claimRow(L1, C, 'XA')).status, 'won');
    const bA = await claimRow(L1, B, 'XA');
    assertEquals([bA.status, bA.reason, bA.outcome.winner_user_id], ['lost', 'waiver_order', C]);
    const bB = await claimRow(L1, B, 'XB');
    // Served second, in the same turn, from place 2 (bot-1, with no claim, still holds place 1).
    assertEquals([bB.status, bB.outcome.position, bB.outcome.served], ['won', 2, 2], 'B served second, in the same turn');
    assertEquals((await claimRow(L1, A, 'XB')).status, 'lost');
    assertEquals(await order(L1), ['bot-1', A, C, B], 'winners to the back in win order');
  });

  await t.step('THE RUN: two claims on ONE sale, the first fills -> the second is VOID; the sale made once; no notice', async () => {
    await marketClosed();
    const run = await tomorrow();
    assertEquals((await place(B, L2, 'XA', 'BBB')).ok, true);
    assertEquals((await place(B, L2, 'XB', 'BBB')).ok, true, 'a second claim on the same sale');
    const orderBefore = await order(L2);
    const plan = await makePlan(L2, run, { XA: 50, XB: 60, BBB: 90 });
    assertEquals(plan.outcomes.map((o) => [o.status, o.reason]), [['won', null], ['void', 'sale_used']]);
    assertEquals(await commit(L2, run, plan), { ok: true, won: 1, lost: 0, failed: 0, missed: 0, void: 1 });
    const first = await claimRow(L2, B, 'XA');
    const second = await claimRow(L2, B, 'XB');
    assertEquals([first.status, first.buy_trade_id !== null, first.sell_trade_id !== null], ['won', true, true]);
    assertEquals([second.status, second.reason, second.claim_order, second.buy_trade_id, second.sell_trade_id],
      ['void', 'sale_used', null, null, null], 'status and reason on the row, nothing traded');
    const tr = await q(`select symbol, action from trades where league_id = $1 order by action, symbol`, [L2]);
    assertEquals(tr.map((r: Row) => [r.symbol, r.action]), [['XA', 'buy'], ['BBB', 'sell']], 'BBB sold ONCE; XB never bought');
    assertEquals((await q(`select kind, detail->>'symbol' s from league_notifications where league_id = $1 and kind like 'claim%'`, [L2]))
      .map((r: Row) => [r.kind, r.s]), [['claim_won', 'XA']], 'a notice for the fill only');
    assertEquals(await order(L2), [...orderBefore.filter((u: string) => u !== B), B], 'B moved to the back ONCE');
    assertEquals((await one(`select claims_won, claims_void, claims_failed, claims_lost from claims_runs where league_id = $1`, [L2])),
      { claims_won: 1, claims_void: 1, claims_failed: 0, claims_lost: 0 });
  });

  await t.step('THE RUN: two claims on one sale, the first LOSES -> the second fills with that sale', async () => {
    await marketClosed();
    const run = await tomorrow();
    assertEquals((await place(C, L3, 'XA')).ok, true); // C (ahead) takes XA
    assertEquals((await place(B, L3, 'XA', 'BBB')).ok, true);
    assertEquals((await place(B, L3, 'XB', 'BBB')).ok, true);
    const plan = await makePlan(L3, run, { XA: 50, XB: 60, BBB: 90 });
    assertEquals(await commit(L3, run, plan), { ok: true, won: 2, lost: 1, failed: 0, missed: 0, void: 0 });
    assertEquals((await claimRow(L3, B, 'XA')).status, 'lost');
    const second = await claimRow(L3, B, 'XB');
    assertEquals([second.status, second.sell_trade_id !== null], ['won', true]);
    const tr = await q(`select user_id::text u, symbol, action from trades where league_id = $1 order by user_id, action, symbol`, [L3]);
    assertEquals(tr.map((r: Row) => [r.u, r.symbol, r.action]), [[B, 'XB', 'buy'], [B, 'BBB', 'sell'], [C, 'XA', 'buy']]);
  });

  await t.step('THE COMMIT: a reorder between plan and commit is claims_changed; a void it cannot back is bad_plan', async () => {
    await marketClosed();
    const run = await tomorrow();
    assertEquals((await place(B, L4, 'XA', 'BBB')).ok, true);
    assertEquals((await place(B, L4, 'XB', 'BBB')).ok, true);
    const plan = await makePlan(L4, run, { XA: 50, XB: 60, BBB: 90 });
    assertEquals(plan.claim_orders[plan.outcomes[0].claim_id], 1);
    // B drags XB to the top after the plan was made (before the open: the gate allows it).
    assertEquals((await reorder(B, L4, ['XB', 'XA'])).ok, true);
    assertEquals(await commit(L4, run, plan), { ok: false, reason: 'claims_changed', detail: 'claim_order' });
    assertEquals((await one(`select count(*)::int n from trades where league_id = $1`, [L4])).n, 0, 'nothing written');
    // The plan's claim_orders is required (an old claims-run cannot commit an order it did not read).
    const noOrders = structuredClone(plan) as Partial<CommitPlan>;
    delete noOrders.claim_orders;
    assertEquals(await commit(L4, run, noOrders), { ok: false, reason: 'bad_plan', detail: 'shape' });
    // A forged void: the plan marks a claim void with no WON claim of B selling BBB in it.
    const fresh = await makePlan(L4, run, { XA: 50, XB: 60, BBB: 90 });
    const forged = structuredClone(fresh);
    const wonId = forged.outcomes.find((o) => o.status === 'won')!.claim_id;
    forged.steps = forged.steps.filter((s) => s.claim_id !== wonId);
    for (const o of forged.outcomes) { o.status = 'void'; o.reason = 'sale_used'; o.detail = {}; }
    assertEquals((await commit(L4, run, forged)).detail, 'void');
    // A void BEFORE the claim that used the sale (in the manager's own order) is not backed either:
    // a plan made when B's order was XB, XA (XB won, XA void), after B moved XA back to the top.
    const flipped = await makePlan(L4, run, { XA: 50, XB: 60, BBB: 90 }); // order XB 1, XA 2
    assertEquals(flipped.outcomes.map((o) => o.status).sort(), ['void', 'won']);
    assertEquals((await reorder(B, L4, ['XA', 'XB'])).ok, true);
    flipped.claim_orders = Object.fromEntries((await q(`select id::text, claim_order from claims where league_id = $1 and status = 'pending'`, [L4]))
      .map((r: Row) => [r.id, r.claim_order]));
    assertEquals((await commit(L4, run, flipped)).detail, 'void', 'XB (2nd) cannot void XA (1st)');
    assertEquals((await one(`select count(*)::int n from trades where league_id = $1`, [L4])).n, 0, 'nothing written');
    assertEquals((await reorder(B, L4, ['XB', 'XA'])).ok, true);
    // A void on a cash claim (no sale at all) is never backed either.
    await q(`delete from claims where league_id = $1`, [L4]);
    assertEquals((await place(B, L4, 'XC')).ok, true);
    const cash = await makePlan(L4, run, { XC: 10 });
    cash.steps = [];
    cash.outcomes[0] = { ...cash.outcomes[0], status: 'void', reason: 'sale_used', detail: {} };
    assertEquals((await commit(L4, run, cash)).detail, 'void');
    // The honest re-plan commits: XB first (B's new order), XA void.
    await q(`delete from claims where league_id = $1`, [L4]);
    assertEquals((await place(B, L4, 'XA', 'BBB')).ok, true);
    assertEquals((await place(B, L4, 'XB', 'BBB')).ok, true);
    assertEquals((await reorder(B, L4, ['XB', 'XA'])).ok, true);
    const honest = await makePlan(L4, run, { XA: 50, XB: 60, BBB: 90 });
    // (20261212500000, C) A void that IS backed by an earlier fill, but carries another reason: refused.
    const wrongReason = structuredClone(honest);
    wrongReason.outcomes.find((o) => o.status === 'void')!.reason = 'waiver_order';
    assertEquals((await commit(L4, run, wrongReason)).detail, 'void', 'a void says sale_used, or it is no void');
    const noReason = structuredClone(honest);
    noReason.outcomes.find((o) => o.status === 'void')!.reason = null;
    assertEquals((await commit(L4, run, noReason)).detail, 'outcomes', 'no reason at all: refused earlier, as any unfilled outcome');
    assertEquals(await commit(L4, run, honest), { ok: true, won: 1, lost: 0, failed: 0, missed: 0, void: 1 });
    assertEquals([(await claimRow(L4, B, 'XB')).status, (await claimRow(L4, B, 'XA')).status], ['won', 'void'], 'the manager\'s order decided');
  });

  await t.step('ACTIVITY: the league\'s buys and sells only, newest first, keyset pages; members only', async () => {
    const activity = (sub: string | null, lg: string, at: string | null = null, id: string | null = null, limit: number | null = null) =>
      // cat: the timestamp as Postgres writes it (microseconds), as PostgREST hands it to the app.
      as('authenticated', sub, () => q(`select *, created_at::text cat from public.get_league_activity($1, $2::timestamptz, $3::uuid, $4)`, [lg, at, id, limit]));
    // A live-trade-shaped history on top of the claims: three more trades at distinct times.
    for (const [i, [u, s, a]] of ([[A, 'XC', 'buy'], [A, 'XC', 'sell'], [C, 'XD', 'buy']] as Array<[string, string, string]>).entries()) {
      await q(`insert into trades (league_id, user_id, symbol, action, quantity, price, total_value, created_at)
               values ($1, $2::uuid, $3, $4, 1, 10, 10, now() - make_interval(hours => $5))`, [L1, u, s, a, 10 - i]);
    }
    const truth = await q(`select id::text, user_id::text, symbol, action from trades where league_id = $1 order by created_at desc, id desc`, [L1]);
    assertEquals(truth.length, 5, 'the run\'s 2 buys (cash claims) + 3');
    const all = await activity(B, L1, null, null, 100);
    assertEquals(all.map((r: Row) => r.id), truth.map((r: Row) => r.id), 'every trade, newest first, nothing else');
    assertEquals(Object.keys(all[0]).filter((k) => k !== 'cat').sort(), ['action', 'created_at', 'id', 'price', 'quantity', 'symbol', 'total_value', 'user_id']);
    // No draft pick: L1 has three, and none is returned.
    assertEquals((await one(`select count(*)::int n from drafts where league_id = $1`, [L1])).n, 3);
    assert(!all.some((r: Row) => ['AAA', 'BBB', 'CCC'].includes(r.symbol)), 'no draft pick');
    // Keyset pages of 2: no gap, no repeat.
    const paged: string[] = [];
    let cursor: Row = null;
    for (let i = 0; i < 10; i++) {
      const page = await activity(B, L1, cursor?.cat ?? null, cursor?.id ?? null, 2);
      if (page.length === 0) break;
      assert(page.length <= 2);
      paged.push(...page.map((r: Row) => r.id));
      cursor = page[page.length - 1];
    }
    assertEquals(paged, truth.map((r: Row) => r.id), 'keyset pages walk the whole feed once');
    // Ties on created_at (a claim's buys share their transaction's now()) break on id, both ways.
    const claimTrades = await q(`select id::text, created_at::text cat from trades where league_id = $1 and created_at = (select created_at from trades where league_id = $1 group by created_at having count(*) > 1 limit 1) order by id desc`, [L1]);
    assert(claimTrades.length >= 2, 'the run\'s trades share a timestamp');
    const after = await activity(B, L1, claimTrades[0].cat, claimTrades[0].id, 100);
    assertEquals(after[0].id, claimTrades[1].id, 'the next row inside a tie');
    // A time with no id: strictly older than that time (no row at that time comes back).
    const older = await activity(B, L1, claimTrades[0].cat, null, 100);
    assert(older.every((r: Row) => r.cat < claimTrades[0].cat) && older.length === truth.length - claimTrades.length, 'time-only cursor');
    // The limit: default 50, clamped to 1..100.
    assertEquals((await activity(B, L1, null, null, 0)).length, 1);
    assertEquals((await activity(B, L1, null, null, -5)).length, 1);
    assertEquals((await activity(B, L1)).length, 5);
    // Members only: an outsider reads nothing (and so does another league's member about this one).
    assertEquals(await activity(X, L1), []);
    await q(`delete from league_members where league_id = $1 and user_id = $2`, [L2, A]); // A stays a member of L1
    assertEquals((await activity(A, L2)).length, 0, 'not a member of L2 any more');
    assertEquals((await activity(C, L2)).length, 2, 'a member of L2 reads its trades');
    // (20261212500000, D) trades.created_at is nullable. Three trades with NO time: they come last (as
    // -infinity), and paging by the row's own (created_at, id), NULL included, walks every row once
    // and stops. The old cursor read (NULL, id) as "no cursor" and restarted from the top, forever.
    for (const sym of ['XG', 'XH', 'XI']) {
      await q(`insert into trades (league_id, user_id, symbol, action, quantity, price, total_value, created_at)
               values ($1, $2::uuid, $3, 'buy', 1, 10, 10, null)`, [L1, A, sym]);
    }
    const withNull = await q(`select id::text from trades where league_id = $1
                               order by coalesce(created_at, '-infinity') desc, id desc`, [L1]);
    assertEquals(withNull.length, 8);
    const walked: string[] = [];
    let cur: Row = null;
    let pages = 0;
    for (; pages < 20; pages++) {
      const page = await activity(B, L1, cur ? cur.cat : null, cur ? cur.id : null, 2);
      if (page.length === 0) break;
      walked.push(...page.map((r: Row) => r.id));
      cur = page[page.length - 1];
    }
    assert(pages < 20, 'paging stops');
    assertEquals(walked, withNull.map((r: Row) => r.id), 'every row once, the NULL tail last, in order');
    assertEquals((await activity(B, L1, null, null, 100)).slice(-3).map((r: Row) => r.cat), [null, null, null]);
    // A cursor INSIDE the NULL tail: only the NULL rows below that id.
    const tail = withNull.slice(-3).map((r: Row) => r.id);
    assertEquals((await activity(B, L1, null, tail[0], 100)).map((r: Row) => r.id), tail.slice(1));
    await q(`delete from trades where league_id = $1 and created_at is null`, [L1]);
  });

  await t.step('CLAIMS REPORT: the day\'s FILLED claims only, in the order served, with the place stored at the run', async () => {
    // The runs above commit TOMORROW's run today, which no real run does. The report lists a claim under the
    // Eastern date it filled (20270104000000), so each fill gets a moment on its own run date.
    await q(`update claims set resolved_at = (run_date + time '09:31') at time zone 'America/New_York' where status = 'won'`);
    const run = (await one(`select run_date::text d from claims_runs where league_id = $1 order by run_date desc limit 1`, [L1])).d;
    const report = (sub: string | null, lg: string, d: string) =>
      as('authenticated', sub, () => q(`select * from public.get_claims_report($1, $2::date)`, [lg, d]));
    const rows = await report(A, L1, run);
    assertEquals(rows.map((r: Row) => [r.served, r.position, r.user_id, r.symbol, Number(r.price), r.sell_symbol]), [
      [1, 2, C, 'XA', 50, null], // C served first, from place 2 (bot-1, with no claim, is 1st)
      [2, 2, B, 'XB', 60, null], // then B, from place 2 once C went to the back
    ]);
    assertEquals(Object.keys(rows[0]).sort(), ['position', 'price', 'quantity', 'sell_price', 'sell_quantity', 'sell_symbol', 'served', 'symbol', 'user_id']);
    // The place is the one STORED at the run: reshuffling the order now changes nothing.
    await q(`update waiver_order set position = position + 10 where league_id = $1`, [L1]);
    await q(`update waiver_order set position = 15 - position where league_id = $1`, [L1]);
    assertEquals(await order(L1), [B, C, A, 'bot-1'], 'the order now puts B 1st');
    assertEquals((await report(A, L1, run)).map((r: Row) => r.position), [2, 2], 'still the places stored at the run');
    // The claimant whose claims did NOT fill sees nothing of them: B's lost XA, A's lost XB.
    assert(!(await report(B, L1, run)).some((r: Row) => r.user_id === B && r.symbol === 'XA'), 'B\'s lost claim is not there for B');
    assert(!(await report(A, L1, run)).some((r: Row) => r.user_id === A), 'A\'s lost claim is not there for A');
    // Void and sold: in L2 B's filled claim shows its sale; the void one does not appear, to B either.
    const runL2 = (await one(`select run_date::text d from claims_runs where league_id = $1`, [L2])).d;
    const l2 = await report(B, L2, runL2);
    assertEquals(l2.map((r: Row) => [r.user_id, r.symbol, r.sell_symbol, Number(r.sell_price), Number(r.sell_quantity)]), [[B, 'XA', 'BBB', 90, 1]]);
    // Pending claims (placed now, for the next run) never appear, on any day.
    await marketClosed();
    assertEquals((await place(B, L1, 'XE')).ok, true);
    const next = await tomorrow();
    assertEquals((await one(`select run_date::text d from claims where league_id = $1 and symbol = 'XE' and status = 'pending'`, [L1])).d, next);
    const xeOf = async () => (await report(B, L1, next)).filter((r: Row) => r.symbol === 'XE');
    assertEquals(await xeOf(), [], 'pending: never in the report, to the claimant either');
    // A failed claim, made by hand: nothing either.
    await q(`update claims set status = 'failed', reason = 'no_price', pending_slot = null, resolved_at = now(), outcome = '{"position": 1}' where league_id = $1 and symbol = 'XE'`, [L1]);
    assertEquals(await xeOf(), [], 'failed: nothing');
    // Lost and void: the same (L1's lost claims and L2's void one are on their run days above).
    assertEquals((await q(`select count(*)::int n from claims where status in ('lost', 'void')`))[0].n >= 3, true, 'there were lost and void claims to hide');
    // Members only; another day: nothing.
    assertEquals(await report(X, L1, run), [], 'outsider');
    assertEquals(await report(A, L1, '2026-01-02'), []);
  });

  await t.step('CLAIMS REPORT DAYS: only days with a FILL, newest first; a partial day is listed and never drops out', async () => {
    const days = (sub: string | null, lg: string) =>
      as('authenticated', sub, async () => (await q(`select run_date::text d from public.get_claims_report_days($1)`, [lg])).map((r: Row) => r.d));
    const truthOf = async (lg: string) =>
      (await q(`select distinct run_date::text d from claims where league_id = $1 and status = 'won' order by d desc`, [lg])).map((r: Row) => r.d);
    // The real runs: L1 and L2 each filled at least one claim on their run day.
    const runL1 = (await one(`select run_date::text d from claims_runs where league_id = $1`, [L1])).d;
    assertEquals(await days(B, L1), [runL1]);
    // Exactly the columns asked for: the day and its first fill (20261221500000), nothing else (no counts, no ids).
    assertEquals(Object.keys((await as('authenticated', B, () => q(`select * from public.get_claims_report_days($1)`, [L1])))[0]), ['run_date', 'filled_at']);
    // A run day where nothing filled (lost, failed, void, all three by hand as the owner): NOT listed,
    // since listing it would tell the league that someone claimed and did not get it.
    const settle = (lg: string, user: string, sym: string, status: string, extra = '') =>
      q(`update claims set status = $4, reason = case when $4 = 'won' then null else 'test' end, pending_slot = null,
                resolved_at = (run_date + time '09:31') at time zone 'America/New_York'${extra}
          where league_id = $1 and user_id = $2 and symbol = $3 and status = 'pending'`, [lg, user, sym, status]);
    const claimOn = (lg: string, user: string, sym: string, day: string) =>
      q(`insert into claims (league_id, user_id, symbol, funded_by, run_date) values ($1, $2, $3, 'cash', $4::date)`, [lg, user, sym, day]);
    const LOSTDAY = '2026-12-01';
    await claimOn(L1, A, 'XF', LOSTDAY);
    await claimOn(L1, B, 'XF', LOSTDAY);
    await claimOn(L1, C, 'XG', LOSTDAY);
    await settle(L1, A, 'XF', 'lost');
    await settle(L1, B, 'XF', 'failed');
    await settle(L1, C, 'XG', 'void');
    assertEquals(await days(B, L1), [runL1], 'a day of lost / failed / void claims only is absent');
    // THE PARTIAL DAY: one claim of the day has filled while the others are still pending (as mid-run).
    const PARTIAL = '2026-12-02';
    await claimOn(L1, A, 'XH', PARTIAL);
    await claimOn(L1, B, 'XH', PARTIAL);
    await claimOn(L1, C, 'XI', PARTIAL);
    assertEquals(await days(B, L1), [runL1], 'all pending: not listed');
    await settle(L1, C, 'XI', 'won', `, buy_trade_id = gen_random_uuid(), outcome = '{"position": 1, "served": 1}'`);
    assertEquals(await days(B, L1), [PARTIAL, runL1].sort().reverse(), 'one fill, the rest pending: listed');
    // The rest settle without filling: the day STAYS (the list only grows; it never flickers out).
    await settle(L1, A, 'XH', 'won', `, buy_trade_id = gen_random_uuid(), outcome = '{"position": 2, "served": 2}'`);
    assertEquals(await days(B, L1), [PARTIAL, runL1].sort().reverse());
    await settle(L1, B, 'XH', 'lost');
    assertEquals(await days(B, L1), [PARTIAL, runL1].sort().reverse(), 'still listed after every claim of the day settled');
    assertEquals(await days(B, L1), await truthOf(L1), 'exactly the days with a won claim, newest first');
    // The report agrees with the picker: every listed day has at least one row, the unlisted day none.
    for (const d of await days(B, L1)) {
      assert((await as('authenticated', B, () => q(`select 1 from public.get_claims_report($1, $2::date)`, [L1, d]))).length > 0, d);
    }
    assertEquals(await as('authenticated', B, () => q(`select 1 from public.get_claims_report($1, $2::date)`, [L1, LOSTDAY])), []);
    // Members only: an outsider gets no rows (the same shape as get_claims_report); anon cannot call it.
    assertEquals(await days(X, L1), []);
    assertEquals(await days(null, L1), [], 'signed in as nobody: no rows');
    const e = await refusal(() => as('anon', null, () => q(`select * from public.get_claims_report_days($1)`, [L1])));
    assert(e.message.includes('permission denied for function'), e.message);
    // Another league's days are its own.
    assertEquals(await days(C, L2), await truthOf(L2));
    assert(!(await days(C, L2)).includes(PARTIAL));
  });

  await t.step('E: all three reads need an ACTIVE seat: a live member reads, a hidden or a deleted seat reads nothing', async () => {
    const run = (await one(`select run_date::text d from claims_runs where league_id = $1 order by run_date limit 1`, [L1])).d;
    const reads = (sub: string) => as('authenticated', sub, async () => ({
      activity: (await q(`select id from public.get_league_activity($1)`, [L1])).length,
      report: (await q(`select symbol from public.get_claims_report($1, $2::date)`, [L1, run])).length,
      days: (await q(`select run_date from public.get_claims_report_days($1)`, [L1])).length,
    }));
    const live = await reads(B);
    assert(live.activity > 0 && live.report > 0 && live.days > 0, `a live member reads all three: ${JSON.stringify(live)}`);
    const none = { activity: 0, report: 0, days: 0 };
    // Left a finished league: the row stays, hidden.
    await q(`update league_members set hidden_at = now() where league_id = $1 and user_id = $2`, [L1, B]);
    assertEquals(await reads(B), none, 'hidden seat');
    // A deleted account: the row stays, deleted.
    await q(`update league_members set hidden_at = null, deleted_at = now() where league_id = $1 and user_id = $2`, [L1, B]);
    assertEquals(await reads(B), none, 'deleted seat');
    // is_member itself is unchanged (it still says yes for that row; the reads no longer ask it).
    assertEquals((await as('authenticated', B, () => one(`select public.is_member($1) m`, [L1]))).m, true);
    await q(`update league_members set deleted_at = null where league_id = $1 and user_id = $2`, [L1, B]);
    assertEquals(await reads(B), live, 'live again: all three');
    // The helper is nobody's to call.
    for (const role of ['anon', 'authenticated', 'service_role'] as const) {
      const e = await refusal(() => as(role, B, () => q(`select public._is_active_member($1)`, [L1])));
      assert(e.message.includes('permission denied for function'), `${role}: ${e.message}`);
    }
  });

  await t.step('THE COMMIT locks EVERY pending claim of the league (B): a claim for a later session too', async () => {
    // PGlite is ONE connection, so the deadlock Copilot described (a reorder holding a later-dated
    // claim F and waiting on a due claim D, while the commit holds D and its gap trigger waits on F)
    // cannot be staged here. What it needs is the LOCK SET, and that can be read: a row this
    // transaction locked FOR UPDATE carries this transaction's id in xmax.
    await q(`delete from claims where league_id = $1 and status = 'pending'`, [L1]);
    const D0 = '2027-01-04';
    await q(`insert into claims (league_id, user_id, symbol, funded_by, run_date) values ($1, $2, 'XJ', 'cash', $3::date)`, [L1, B, D0]);
    // C's claim is for a LATER session: not due, not in the plan, no gap trigger touches it.
    await q(`insert into claims (league_id, user_id, symbol, funded_by, run_date) values ($1, $2, 'XG', 'cash', '2027-01-06')`, [L1, C]);
    const plan = await makePlan(L1, D0, { XJ: 10 }); // B's claim fills
    assertEquals(plan.claim_ids.length, 1, 'only the due claim is in the plan');
    await db.exec('begin');
    try {
      const r = (await one(`select public.commit_claims_run($1, $2::date, $3) r`, [L1, D0, JSON.stringify(plan)])).r;
      assertEquals(r.ok, true, JSON.stringify(r));
      const locked = await q(`select symbol, status, xmax::text = (pg_current_xact_id()::text::numeric % 4294967296)::text as mine
                                from claims where league_id = $1 and run_date in ($2::date, '2027-01-06') order by symbol`, [L1, D0]);
      assertEquals(locked.map((x: Row) => [x.symbol, x.status, x.mine]), [['XG', 'pending', true], ['XJ', 'won', true]],
        'the later-dated claim, untouched by the commit, is nonetheless row-locked by it');
    } finally {
      await db.exec('rollback');
    }
    await q(`delete from claims where league_id = $1 and status = 'pending'`, [L1]);
  });

  await t.step('the checks SQL effect block says PASS and rolls back', async () => {
    const sql = await Deno.readTextFile(CHECKS_URL);
    const effect = sql.slice(sql.indexOf('-- EFFECT BLOCK'));
    // A league that fits the block: drafted, running, two signed-in members, no pending claims.
    await q(`delete from claims where status = 'pending'`);
    const before = await one(`select (select count(*)::int from claims) c, (select count(*)::int from trades) t, (select count(*)::int from claims_runs) r`);
    const r = await refusal(() => db.exec(effect));
    assert(r.message.startsWith('PASS'), r.message);
    assert(r.message.includes('20261212300000 order, void, reads + 20261212500000 fixes included'), r.message);
    assertEquals(await one(`select (select count(*)::int from claims) c, (select count(*)::int from trades) t, (select count(*)::int from claims_runs) r`), before, 'rolled back');
  });
}

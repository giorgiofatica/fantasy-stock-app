/**
 * Claims, point 13 (20261217000000_claim_names_freed_proceeds.sql; Stocks tab plan part 3, point 13):
 * a claim names the freed proceeds that pay for it, and a skipped pick's stake never pays, on the
 * WHOLE migration chain with the run's REAL resolver (claims-run/plan.ts) feeding the REAL
 * commit_claims_run.
 *
 * What it proves:
 *   - grants by proacl: place_claim exists ONLY with four arguments, authenticated only (the old
 *     three-argument ACL); _claims_open_proceeds is SECURITY INVOKER and granted to nobody (anon and
 *     authenticated are refused); claims_run_state and commit_claims_run service_role only; the column
 *     and its CHECK;
 *   - THE CROSS-CHECK: the same ledgers through _claims_open_proceeds (SQL) and fixedNotionalFunding /
 *     resolveFunding (the TS the run uses), read back in the run's own order: identical open sets for
 *     pre-fix NULL-funded buys, ties on created_at, a sale named by a buy (even one sorted before its
 *     sale), two buys consuming in order, a NULL created_at, a slot-filling buy before any sale;
 *   - PLACE: the chosen proceeds are stored and returned; a slot that isn't his is refused, as are a
 *     spent one, a buy, an unknown id (proceeds_unavailable); with a sell symbol, or in a league that is
 *     not per-slot (invalid); the three-argument call and the named-argument call still work; two claims
 *     may name one slot;
 *   - THE RUN (real plan, real commit): two claims naming one slot, the first fills from it and the
 *     second is VOID proceeds_used, the slot spent once, no notice; with only a skipped pick's stake the
 *     claim is VOID unfilled_slot_only and nothing is bought; claims_run_state carries proceeds_trade_id
 *     and void_reasons;
 *   - THE COMMIT verifies each void and the per-slot funding itself: a proceeds_used with no fill behind
 *     it, a proceeds_gone whose proceeds are open, an unfilled_slot_only for a manager with open
 *     proceeds, an unknown void reason, a won claim paid from the wrong slot, a won claim paid from an
 *     unfilled slot: each bad_plan, nothing written.
 *
 * Run: deno test --allow-read --allow-env supabase/tests/claim_freed_proceeds.pglite.test.ts
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { PGlite } from 'npm:@electric-sql/pglite@0.2';
import { applyFrom, loadChain } from './full_chain.ts';
import type { DraftRow, LeagueRow, SlotRow } from '../functions/record-trade/commit.ts';
import { fixedNotionalFunding, resolveFunding, type TradeRow } from '../functions/_shared/draft-validation.ts';
import { type ClaimRow, type CommitPlan, type OrderRow, planLeague } from '../functions/claims-run/plan.ts';
import { installVirtualClock } from './virtual_clock.ts';

const VERSION = '20261217000000';
const ANCHOR = '2026-12-16T17:00:00Z'; // Wed 2026-12-16 12:00 EST

const A = '00000000-0000-4000-8000-0000000000a1';
const B = '00000000-0000-4000-8000-0000000000b2';
const C = '00000000-0000-4000-8000-0000000000c3';
const LF = '00000000-0000-4000-8000-0000000f2a01'; // per-slot: place + the void run
const LG = '00000000-0000-4000-8000-0000000f2a02'; // per-slot: the skipped pick + the commit's checks
const LB = '00000000-0000-4000-8000-0000000f2a03'; // a budget league: naming proceeds is invalid
const LX = '00000000-0000-4000-8000-0000000f2a04'; // the cross-check ledgers
const tid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

// deno-lint-ignore no-explicit-any
type Row = any;

Deno.test({
  name: 'claims name their freed proceeds; a skipped pick never pays (full chain)',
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
  const place = async (sub: string, league: string, sym: string, sell: string | null = null, sold: string | null = null) => {
    await clearPacing();
    return as('authenticated', sub, async () =>
      (await one(`select public.place_claim($1, $2, $3, $4::uuid) r`, [league, sym, sell, sold])).r);
  };

  async function marketClosed() {
    await db.exec(`delete from market_calendar; delete from market_calendar_coverage;`);
    await q(`insert into market_calendar_coverage (covered_from, covered_through)
             values ((now() at time zone 'America/New_York')::date - 7, (now() at time zone 'America/New_York')::date + 30)`);
    await q(`insert into market_calendar (session_date, open_et, close_et)
             values ((now() at time zone 'America/New_York')::date + 1, '09:30', '16:00')`);
  }
  const tomorrow = async () => (await one(`select ((now() at time zone 'America/New_York')::date + 1)::text d`)).d as string;

  // ---- the chain and the fixture -----------------------------------------------------------------
  await loadChain(db, { untilBefore: VERSION });
  const applied = await applyFrom(db, VERSION);
  assert(applied.includes(`${VERSION}_claim_names_freed_proceeds.sql`), applied.join(','));

  for (const u of [A, B, C]) await q(`insert into auth.users (id, email) values ($1, $2)`, [u, `${u.slice(-2)}@example.test`]);
  const SYMS = ['AAA', 'AAB', 'BBB', 'CCC', 'XA', 'XB', 'XC', 'XD'];
  for (const s of SYMS) {
    await q(`insert into public.symbols (symbol, name, is_draftable, last_price, last_price_at, gics_industry, market_cap)
             values ($1, $2, true, 100, now(), 'ZZ Technology', 1e9)`, [s, `${s} Inc.`]);
  }
  const members = [A, B, C, 'bot-1'];
  const weeks: Array<[number, string, string]> = [[1, A, B], [1, C, 'bot-1'], [2, A, C], [2, B, 'bot-1']];
  let code = 0;
  for (const [lg, perSlot] of [[LF, true], [LG, true], [LB, false], [LX, true]] as const) {
    await q(`insert into leagues (id, name, commissioner_id, invite_code, num_participants, league_type, num_weeks, playoff_teams,
                                  stake_mode, budget_amount, notional_per_slot, num_rounds)
             values ($1, 'League', $2, $3, 8, 'matchup', 2, 2, $4, $5, $6, 3)`,
      [lg, A, `FREED0${++code}`, perSlot ? 'fixed_notional' : 'budget_cap', 10000, 1000]);
    await q(`insert into league_members (league_id, user_id, role) values ($1, $2, 'commissioner'), ($1, $3, 'member'), ($1, $4, 'member'), ($1, 'bot-1', 'member')`, [lg, A, B, C]);
    await q(`insert into league_draft_order_meta (league_id, state, source) values ($1, 'open', 'manual_seed')`, [lg]);
    await q(`insert into league_draft_order (league_id, position, user_id) values ($1, 1, $2), ($1, 2, $3), ($1, 3, $4), ($1, 4, 'bot-1')`, [lg, A, B, C]);
    await q(`update league_draft_order_meta set state = 'locked', finalized_at = now(), locked_at = now() where league_id = $1`, [lg]);
    // A drafts AAA and AAB (10 each, a 1000 slot); B drafts BBB; C SKIPS (an unfilled slot: never cash).
    await q(`insert into drafts (league_id, user_id, symbol, entry_price, quantity, round, pick_number) values
              ($1, $2, 'AAA', 100, 10, 1, 1), ($1, $3, 'BBB', 100, 10, 1, 2), ($1, $2, 'AAB', 100, 10, 2, 4)`, [lg, A, B]);
    // A LEGACY skipped pick (new ones are refused since 20261106000002; old leagues still hold them).
    await db.exec(`alter table drafts disable trigger drafts_refuse_new_skip`);
    await q(`insert into drafts (league_id, user_id, symbol, entry_price, quantity, round, pick_number) values ($1, $2, 'SKIP', 0, 0, 1, 3)`, [lg, C]);
    await db.exec(`alter table drafts enable trigger drafts_refuse_new_skip`);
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
  /** A trade row written as the owner (a ledger fixture; the live path is record_trade_atomic). */
  const trade = (lg: string, id: string, user: string, sym: string, action: 'buy' | 'sell', total: number,
                 at: string | null, fundedBy: string | null = null) =>
    q(`insert into trades (id, league_id, user_id, symbol, action, quantity, price, total_value, created_at, funded_by_trade_id)
       values ($1, $2, $3, $4, $5, 10, $6 / 10.0, $6, $7::timestamptz, $8)`, [id, lg, user, sym, action, total, at, fundedBy]);
  // The freed slots in LF and LG: A sold AAA (1200, the OLDER) and AAB (800); B sold BBB (1000).
  const S1 = tid(9001), S2 = tid(9002), SB = tid(9003);
  for (const lg of [LF, LG]) {
    const k = lg === LF ? 0 : 100;
    await trade(lg, tid(9001 + k), A, 'AAA', 'sell', 1200, '2026-12-10T15:00:00Z');
    await trade(lg, tid(9002 + k), A, 'AAB', 'sell', 800, '2026-12-11T15:00:00Z');
    await trade(lg, tid(9003 + k), B, 'BBB', 'sell', 1000, '2026-12-11T16:00:00Z');
  }
  const G1 = tid(9101), G2 = tid(9102);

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
      already_ran: boolean; claims: ClaimRow[]; order: OrderRow[]; void_reasons: string[];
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
      voidReasons: new Set(st.void_reasons),
    });
    assert(r.kind === 'plan', JSON.stringify(r));
    return r.plan;
  }
  const commit = async (lg: string, runDate: string, plan: unknown) =>
    (await as('service_role', null, () => one(`select public.commit_claims_run($1, $2::date, $3) r`, [lg, runDate, JSON.stringify(plan)]))).r;
  const claimRow = (lg: string, user: string, sym: string) =>
    one(`select status, reason, outcome, buy_trade_id, proceeds_trade_id::text from claims where league_id = $1 and user_id = $2 and symbol = $3 order by placed_at desc, id desc limit 1`, [lg, user, sym]);
  const openOf = async (lg: string, user: string) =>
    ((await one(`select public._claims_open_proceeds($1, $2)::text[] o`, [lg, user])).o ?? []) as string[];

  await t.step('grants by proacl; the column and its CHECK', async () => {
    const fns = await q(`select proname, pg_get_function_identity_arguments(p.oid) args, prosecdef, proconfig::text cfg, proacl::text acl
                           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                          where n.nspname = 'public' and proname in ('_claims_open_proceeds', 'place_claim', 'claims_run_state', 'commit_claims_run')
                          order by proname, args`);
    const SP = '{"search_path=public, pg_temp"}';
    assertEquals(fns.map((r: Row) => [r.proname, r.args, r.prosecdef, r.cfg, r.acl]), [
      ['_claims_open_proceeds', 'p_league_id uuid, p_user_id text', false, SP, '{postgres=X/postgres}'],
      ['claims_run_state', 'p_league_id uuid, p_run_date date', true, SP, '{postgres=X/postgres,service_role=X/postgres}'],
      ['commit_claims_run', 'p_league_id uuid, p_run_date date, p_plan jsonb', true, SP, '{postgres=X/postgres,service_role=X/postgres}'],
      ['place_claim', 'p_league_id uuid, p_symbol text, p_sell_symbol text, p_sold_trade_id uuid', true, SP, '{postgres=X/postgres,authenticated=X/postgres}'],
    ], 'ONE place_claim (the 3-argument one is gone), each ACL exactly');
    for (const role of ['anon', 'authenticated'] as const) {
      const e = await refusal(() => as(role, A, () => q(`select public._claims_open_proceeds($1, $2)`, [LF, A])));
      assert(e.message.includes('permission denied for function'), `${role}: ${e.message}`);
    }
    for (const role of ['anon', 'service_role'] as const) {
      const e = await refusal(() => as(role, A, () => q(`select public.place_claim($1, 'XA')`, [LF])));
      assert(e.message.includes('permission denied for function'), `${role}: ${e.message}`);
    }
    const col = await one(`select data_type, is_nullable from information_schema.columns where table_schema = 'public' and table_name = 'claims' and column_name = 'proceeds_trade_id'`);
    assertEquals([col.data_type, col.is_nullable], ['uuid', 'YES']);
    assertEquals((await one(`select count(*)::int n from pg_constraint where conrelid = 'public.claims'::regclass and contype = 'f' and conkey @> array[(select attnum from pg_attribute where attrelid = 'public.claims'::regclass and attname = 'proceeds_trade_id')]`)).n, 0, 'no foreign key (no SET NULL into "the oldest")');
    const chk = await one(`select pg_get_constraintdef(oid) d from pg_constraint where conname = 'claims_proceeds_shape'`);
    assert(chk.d.includes('proceeds_trade_id IS NULL'), chk.d);
  });

  await t.step('the checks SQL (A-D) reads PASS on the migrated chain, and A fires on a stray grant', async () => {
    const sql = await Deno.readTextFile(new URL('../../docs/security/2026-12-17-claim-freed-proceeds-checks.sql', import.meta.url));
    const stmts = sql.split(/;\s*\n/).map((x) => x.replace(/^(\s*--[^\n]*\n)+/g, '').trim())
      .filter((x) => /^(select|with)/i.test(x) && !x.includes('schema_migrations'));
    assertEquals(stmts.length, 4, 'A, B, C, D');
    const [a, b, c, d] = stmts;
    assertEquals(await q(a), [], 'A: every ACL as intended, the 3-argument place_claim gone');
    assertEquals((await q(b)).map((r: Row) => [r.data_type, r.is_nullable, r.shape_check, r.foreign_keys]), [['uuid', 'YES', true, 0]]);
    assertEquals((await q(c)).map((r: Row) => r.has_marker), [true, true, true, true]);
    assertEquals(await q(d), []);
    await q(`grant execute on function public._claims_open_proceeds(uuid, text) to authenticated`);
    assertEquals((await q(a)).map((r: Row) => r.sig), ['_claims_open_proceeds(uuid,text)'], 'A fires');
    await q(`revoke all on function public._claims_open_proceeds(uuid, text) from authenticated`);
    assertEquals(await q(a), []);
  });

  await t.step('THE CROSS-CHECK: _claims_open_proceeds (SQL) and fixedNotionalFunding (TS) agree on the same ledgers', async () => {
    // One manager per ledger, in LX. Ids are chosen so the (created_at, id) order is the one named.
    const cases: Array<{ name: string; user: string; rows: Array<[number, 'buy' | 'sell', string | null, number | null]>; open: number[] }> = [
      { name: 'pre-fix NULL-funded buys take the oldest at their moment', user: tid(501),
        rows: [[1, 'sell', '2026-12-01T15:00:00Z', null], [2, 'sell', '2026-12-02T15:00:00Z', null], [3, 'buy', '2026-12-03T15:00:00Z', null],
               [4, 'sell', '2026-12-04T15:00:00Z', null], [5, 'buy', '2026-12-05T15:00:00Z', null]], open: [4] },
      { name: 'a tie on created_at: the id breaks it', user: tid(502),
        rows: [[11, 'sell', '2026-12-01T15:00:00Z', null], [12, 'buy', '2026-12-01T15:00:00Z', null],
               [13, 'sell', '2026-12-01T15:00:00Z', null], [14, 'sell', '2026-12-01T15:00:00Z', null]], open: [13, 14] },
      { name: 'a sale named by a buy is spent, even when the buy sorts first (the claims run\'s one transaction)', user: tid(503),
        rows: [[21, 'sell', '2026-12-01T15:00:00Z', null], [23, 'sell', '2026-12-02T15:00:00Z', null], [22, 'buy', '2026-12-02T15:00:00Z', 23]],
        open: [21] },
      { name: 'two NULL buys consume in order', user: tid(504),
        rows: [[31, 'sell', '2026-12-01T15:00:00Z', null], [32, 'sell', '2026-12-02T15:00:00Z', null], [33, 'sell', '2026-12-03T15:00:00Z', null],
               [34, 'buy', '2026-12-04T15:00:00Z', null], [35, 'buy', '2026-12-05T15:00:00Z', null]], open: [33] },
      { name: 'a NULL created_at reads as the oldest (TS: 0)', user: tid(505),
        rows: [[42, 'sell', '2026-12-01T15:00:00Z', null], [41, 'sell', null, null], [43, 'buy', '2026-12-02T15:00:00Z', null]], open: [42] },
      { name: 'a named buy, then a NULL buy, then a new sale', user: tid(506),
        rows: [[51, 'sell', '2026-12-01T15:00:00Z', null], [52, 'sell', '2026-12-02T15:00:00Z', null], [53, 'buy', '2026-12-03T15:00:00Z', 52],
               [54, 'buy', '2026-12-04T15:00:00Z', null], [55, 'sell', '2026-12-05T15:00:00Z', null]], open: [55] },
      { name: 'a slot-filling NULL buy before any sale takes nothing', user: tid(507),
        rows: [[61, 'buy', '2026-12-01T15:00:00Z', null], [62, 'sell', '2026-12-02T15:00:00Z', null], [63, 'sell', '2026-12-03T15:00:00Z', null]],
        open: [62, 63] },
      { name: 'another manager\'s trades never count', user: tid(508),
        rows: [[71, 'sell', '2026-12-01T15:00:00Z', null]], open: [71] },
    ];
    for (const c of cases) await q(`insert into auth.users (id, email) values ($1, $2)`, [c.user, `${c.user.slice(-3)}@example.test`]);
    for (const c of cases) {
      // Insert sales before the buys that name them (the foreign key), whatever their order in time.
      const rows = [...c.rows].sort((a, b) => (a[3] === null ? 0 : 1) - (b[3] === null ? 0 : 1));
      for (const [n, action, at, fundedBy] of rows) {
        await trade(LX, tid(n), c.user, 'AAA', action, 1000 + n, at, fundedBy === null ? null : tid(fundedBy));
      }
    }
    // Noise from another manager in the same league: a buy naming nothing, a sale.
    await trade(LX, tid(81), tid(507), 'AAA', 'buy', 999, '2026-12-01T12:00:00Z');
    const { trades, picks } = await ledgerOf(LX);
    for (const c of cases) {
      const sql = await openOf(LX, c.user);
      const ts = fixedNotionalFunding(c.user, picks, trades).open.map((o) => o.tradeId);
      assertEquals(sql, ts, `${c.name}: SQL and TS agree`);
      assertEquals(sql, c.open.map(tid), `${c.name}: the expected set`);
      const r = resolveFunding(fixedNotionalFunding(c.user, picks, trades), 1000);
      assertEquals(r.ok && r.source.kind === 'proceeds' ? r.source.tradeId : null, sql[0] ?? null, `${c.name}: resolveFunding's oldest is the SQL's first`);
    }
    // And the fixture ledgers of the place/run steps.
    for (const lg of [LF, LG]) {
      const ld = await ledgerOf(lg);
      for (const u of [A, B, C]) {
        assertEquals(await openOf(lg, u), fixedNotionalFunding(u, ld.picks, ld.trades).open.map((o) => o.tradeId), `${lg} ${u}`);
      }
    }
  });

  await t.step('PLACE: the chosen slot is stored; a slot that isn\'t his is refused; every other refusal', async () => {
    await marketClosed();
    const ok = await place(A, LF, 'XA', null, S2);
    assertEquals(ok.ok, true, JSON.stringify(ok));
    assertEquals([ok.claim.proceeds_trade_id, ok.claim.funded_by, ok.claim.sell_symbol], [S2, 'cash', null]);
    assertEquals((await claimRow(LF, A, 'XA')).proceeds_trade_id, S2, 'stored on the claim');
    // A slot that isn't his (B's sale), another league's, a buy, an unknown id: the same refusal.
    assertEquals(await place(A, LF, 'XB', null, SB), { ok: false, reason: 'proceeds_unavailable' }, 'B\'s slot');
    assertEquals(await place(A, LF, 'XB', null, G1), { ok: false, reason: 'proceeds_unavailable' }, 'his sale in ANOTHER league');
    assertEquals(await place(A, LF, 'XB', null, tid(777777)), { ok: false, reason: 'proceeds_unavailable' }, 'unknown');
    await trade(LF, tid(9010), A, 'XC', 'buy', 1000, '2026-12-12T15:00:00Z', S1); // A spends S1
    assertEquals(await place(A, LF, 'XB', null, S1), { ok: false, reason: 'proceeds_unavailable' }, 'spent');
    assertEquals(await place(A, LF, 'XB', null, tid(9010)), { ok: false, reason: 'proceeds_unavailable' }, 'a buy');
    // With a sell symbol, or in a budget league: invalid.
    assertEquals(await place(A, LF, 'XB', 'AAA', S2), { ok: false, reason: 'invalid' });
    assertEquals(await place(A, LB, 'XB', null, S2), { ok: false, reason: 'invalid' }, 'not a per-slot league');
    // Two claims may name one slot (the run decides).
    assertEquals((await place(A, LF, 'XB', null, S2)).ok, true, 'a second claim naming S2');
    // The old calls still work: positional three arguments, and named arguments without the new one.
    await clearPacing();
    const three = await as('authenticated', B, async () => (await one(`select public.place_claim($1, 'XD', null) r`, [LF])).r);
    assertEquals([three.ok, three.claim.proceeds_trade_id], [true, null]);
    await clearPacing();
    const named = await as('authenticated', C, async () => (await one(`select public.place_claim(p_league_id => $1, p_symbol => 'XA') r`, [LF])).r);
    assertEquals(named.ok, true);
    // The run sees the column and the void reasons.
    const st = await state(LF, await tomorrow());
    assertEquals(st.claims.filter((c) => c.user_id === A).map((c) => c.proceeds_trade_id), [S2, S2]);
    assertEquals(st.void_reasons, ['sale_used', 'proceeds_used', 'proceeds_gone', 'unfilled_slot_only']);
  });

  await t.step('THE RUN: two claims naming one slot, the first fills from it, the second is VOID; no notice', async () => {
    const run = await tomorrow();
    // Leave A's two claims (XA first, XB second, both naming S2); B's and C's go.
    await q(`delete from claims where league_id = $1 and user_id <> $2`, [LF, A]);
    const notices = async () => (await one(`select count(*)::int n from league_notifications where league_id = $1`, [LF])).n;
    const before = await notices();
    const plan = await makePlan(LF, run, { XA: 50, XB: 60 });
    assertEquals(await commit(LF, run, plan), { ok: true, won: 1, lost: 0, failed: 0, missed: 0, void: 1 });
    const xa = await claimRow(LF, A, 'XA');
    assertEquals(xa.status, 'won');
    assertEquals((await one(`select funded_by_trade_id::text f, total_value::float8 v from trades where id = $1`, [xa.buy_trade_id])), { f: S2, v: 800 },
      'paid by S2\'s 800, not the oldest');
    const xb = await claimRow(LF, A, 'XB');
    assertEquals([xb.status, xb.reason, xb.buy_trade_id], ['void', 'proceeds_used', null]);
    assertEquals((await one(`select count(*)::int n from trades where league_id = $1 and funded_by_trade_id = $2`, [LF, S2])).n, 1, 'S2 spent once');
    assertEquals(await notices(), before + 1, 'a notice for the fill only');
  });

  await t.step('THE RUN (D3): with only a skipped pick\'s stake the claim is VOID; nothing bought', async () => {
    await marketClosed();
    const run = await tomorrow();
    assertEquals((await place(C, LG, 'XA')).ok, true);
    const plan = await makePlan(LG, run, { XA: 50 });
    assertEquals(plan.outcomes.map((o) => [o.status, o.reason]), [['void', 'unfilled_slot_only']]);
    assertEquals(await commit(LG, run, plan), { ok: true, won: 0, lost: 0, failed: 0, missed: 0, void: 1 });
    assertEquals((await claimRow(LG, C, 'XA')).status, 'void');
    assertEquals((await one(`select count(*)::int n from trades where league_id = $1 and user_id = $2`, [LG, C])).n, 0);
  });

  await t.step('THE COMMIT verifies every void and the per-slot funding; a forged plan writes nothing', async () => {
    await marketClosed();
    // A fresh day for LG: the run above wrote its claims_runs row for tomorrow.
    await q(`delete from claims_runs where league_id = $1`, [LG]);
    const run = await tomorrow();
    assertEquals((await place(A, LG, 'XA', null, G2)).ok, true); // names AAB's 800
    assertEquals((await place(C, LG, 'XB')).ok, true);            // C: only a skipped pick
    const good = await makePlan(LG, run, { XA: 50, XB: 60 });
    const idOf = async (user: string, sym: string) =>
      (await one(`select id::text from claims where league_id = $1 and user_id = $2 and symbol = $3 and status = 'pending'`, [LG, user, sym])).id as string;
    const aXA = await idOf(A, 'XA');
    const cXB = await idOf(C, 'XB');
    const forge = (fn: (p: CommitPlan) => void) => {
      const p = structuredClone(good);
      fn(p);
      return p;
    };
    const asVoid = (p: CommitPlan, id: string, reason: string) => {
      p.steps = p.steps.filter((s) => s.claim_id !== id);
      p.outcomes = p.outcomes.map((o) => o.claim_id === id ? { claim_id: id, status: 'void', reason, detail: {} } : o);
    };
    const tradesBefore = (await one(`select count(*)::int n from trades where league_id = $1`, [LG])).n;
    const cases: Array<[string, CommitPlan, Record<string, unknown>]> = [
      ['proceeds_used with no fill behind it', forge((p) => asVoid(p, aXA, 'proceeds_used')), { detail: 'void', claim_id: aXA }],
      ['proceeds_gone while the proceeds are open', forge((p) => asVoid(p, aXA, 'proceeds_gone')), { detail: 'void_ledger' }],
      ['unfilled_slot_only for a manager with open proceeds', forge((p) => asVoid(p, aXA, 'unfilled_slot_only')), { detail: 'void', claim_id: aXA }],
      ['an unknown void reason', forge((p) => {
        p.outcomes = p.outcomes.map((o) => o.claim_id === cXB ? { ...o, reason: 'whatever' } : o);
      }), { detail: 'void', claim_id: cXB }],
      ['a won claim paid from the wrong slot', forge((p) => {
        p.steps = p.steps.map((s) => s.claim_id === aXA ? { ...s, funded_by: G1 } : s);
      }), { detail: 'won_funding', claim_id: aXA }],
      ['a won claim paid from an unfilled slot', forge((p) => {
        p.steps = p.steps.map((s) => s.claim_id === aXA ? { ...s, funded_by: null } : s);
      }), { detail: 'won_funding', claim_id: aXA }],
    ];
    for (const [name, p, want] of cases) {
      const r = await commit(LG, run, p);
      assertEquals(r, { ok: false, reason: 'bad_plan', ...want }, name);
    }
    // An unfilled_slot_only whose claim names proceeds is refused before the steps.
    await q(`update claims set proceeds_trade_id = $2 where id = $1`, [cXB, G2]);
    const r = await commit(LG, run, good);
    assertEquals([r.ok, r.reason, r.detail], [false, 'bad_plan', 'void'], 'unfilled_slot_only with proceeds named');
    await q(`update claims set proceeds_trade_id = null where id = $1`, [cXB]);
    assertEquals((await one(`select count(*)::int n from trades where league_id = $1`, [LG])).n, tradesBefore, 'nothing written');
    assertEquals((await one(`select count(*)::int n from claims_runs where league_id = $1`, [LG])).n, 0);
    // The real plan commits.
    assertEquals(await commit(LG, run, good), { ok: true, won: 1, lost: 0, failed: 0, missed: 0, void: 1 });
    const aRow = await claimRow(LG, A, 'XA');
    assertEquals((await one(`select funded_by_trade_id::text f from trades where id = $1`, [aRow.buy_trade_id])).f, G2);
  });
}

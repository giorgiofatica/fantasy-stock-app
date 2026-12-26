/**
 * The fixture of the two claims_wait suites (not a test): the whole migration chain, a calendar for January
 * to March 2027, three signed-in managers and a bot in drafted leagues, and the calls claims-run makes, as
 * service_role. The plans come from the REAL resolver (claims-run/plan.ts): the claims a pass runs go through
 * it, and the ones that wait are added to its plan the way pull request 3's claims-run will.
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { PGlite } from 'npm:@electric-sql/pglite@0.2';
import { applyFrom, loadChain } from './full_chain.ts';
import type { DraftRow, LeagueRow, SlotRow } from '../functions/record-trade/commit.ts';
import type { TradeRow } from '../functions/_shared/draft-validation.ts';
import { type ClaimRow, type OrderRow, planLeague } from '../functions/claims-run/plan.ts';

// deno-lint-ignore no-explicit-any
export type Row = any;
export type Role = 'anon' | 'authenticated' | 'service_role';
export type Why = 'price' | 'claim_ahead' | 'own_claim';

export const VERSION = '20270103000000';
export const A = '00000000-0000-4000-8000-0000000000a1';
export const B = '00000000-0000-4000-8000-0000000000b2';
export const C = '00000000-0000-4000-8000-0000000000c3';
export const LG = (n: number) => `00000000-0000-4000-8000-0000005a17${String(n).padStart(2, '0')}`;
const SYMS = ['AAA', 'BBB', 'CCC', 'XA', 'XB', 'XC', 'XD', 'XE', 'XF', 'XG'];

/** `upgrade`: stop before the migration; the caller applies it with applyWait(). */
export async function claimsWaitDb(leagues: number, opts: { upgrade?: boolean } = {}) {
  const db = new PGlite();
  const q = async (s: string, p: unknown[] = []) => (await db.query<Row>(s, p)).rows;
  const one = async (s: string, p: unknown[] = []) => (await q(s, p))[0];
  async function as<T>(role: Role, sub: string | null, fn: () => Promise<T>): Promise<T> {
    await db.exec(`set role ${role}`);
    await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [sub ?? '']);
    try {
      return await fn();
    } finally {
      await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`).catch(() => {});
    }
  }
  const service = async (s: string, p: unknown[] = []) => (await as('service_role', null, () => one(s, p))).r;
  async function refusal(fn: () => Promise<unknown>): Promise<{ code: string; message: string }> {
    try {
      await fn();
    } catch (e) {
      return { code: (e as Row).code, message: (e as Error).message };
    }
    throw new Error('expected a refusal, got an answer');
  }

  await loadChain(db, { untilBefore: VERSION });
  await db.exec(`set timezone = 'UTC'`);
  const applyWait = () => applyFrom(db, VERSION);
  if (!opts.upgrade) await applyWait();

  async function calendar() {
    await db.exec(`delete from market_calendar; delete from market_calendar_coverage;`);
    await q(`insert into market_calendar_coverage (covered_from, covered_through) values ('2027-01-04', '2027-03-31')`);
    await q(`insert into market_calendar (session_date, open_et, close_et)
             select d::date, '09:30', '16:00' from generate_series('2027-01-04'::date, '2027-03-31'::date, interval '1 day') d
              where extract(isodow from d) between 1 and 5 and d::date not in ('2027-01-18', '2027-02-15', '2027-03-26')`);
  }
  async function schedule(name: 'regular' | 'extended') {
    if (name === 'extended') await q(`update trading_schedules set price_ready = true where name = 'extended'`);
    await q(`update trading_schedule_in_force set schedule = $1`, [name]);
    if (name === 'regular') await q(`update trading_schedules set price_ready = false where name = 'extended'`);
  }
  await calendar();

  for (const u of [A, B, C]) await q(`insert into auth.users (id, email) values ($1, $2)`, [u, `${u.slice(-2)}@example.test`]);
  for (const s of SYMS) {
    await q(`insert into public.symbols (symbol, name, is_draftable, last_price, last_price_at, gics_industry, market_cap)
             values ($1, $2, true, 100, now(), 'ZZ Technology', 1e9)`, [s, `${s} Inc.`]);
  }
  for (let n = 1; n <= leagues; n++) {
    const lg = LG(n);
    await q(`insert into leagues (id, name, commissioner_id, invite_code, num_participants, league_type, num_weeks, playoff_teams, stake_mode, budget_amount, num_rounds)
             values ($1, 'League', $2, $3, 8, 'matchup', 2, 2, 'budget_cap', 10000, 3)`, [lg, A, `WAIT${String(n).padStart(2, '0')}`]);
    await q(`insert into league_members (league_id, user_id, role) values ($1, $2, 'commissioner'), ($1, $3, 'member'), ($1, $4, 'member'), ($1, 'bot-1', 'member')`, [lg, A, B, C]);
    await q(`insert into league_draft_order_meta (league_id, state, source) values ($1, 'open', 'manual_seed')`, [lg]);
    await q(`insert into league_draft_order (league_id, position, user_id) values ($1, 1, $2), ($1, 2, $3), ($1, 3, $4), ($1, 4, 'bot-1')`, [lg, A, B, C]);
    await q(`update league_draft_order_meta set state = 'locked', finalized_at = now(), locked_at = now() where league_id = $1`, [lg]);
    await q(`insert into drafts (league_id, user_id, symbol, entry_price, quantity, round, pick_number) values
              ($1, $2, 'AAA', 100, 1, 1, 1), ($1, $3, 'BBB', 100, 1, 1, 2), ($1, $4, 'CCC', 100, 1, 1, 3)`, [lg, A, B, C]);
    await q(`update leagues set draft_status = 'in_progress' where id = $1`, [lg]);
    const weeks: Array<[number, string, string]> = [[1, A, B], [1, C, 'bot-1'], [2, A, C], [2, B, 'bot-1']];
    const at = (days: number) => new Date(Date.now() + days * 864e5).toISOString();
    const matchups = weeks.map(([w, t1, t2]) => ({
      week_number: w, team1_user_id: t1, team2_user_id: t2, week_start: at((w - 1) * 7 - 1), week_end: at((w - 1) * 7 + 5),
    }));
    const fin = await service(`select public.finalize_league_draft($1, $2, $3, $4, $5) r`,
      [lg, [A, B, C, 'bot-1'], at(-1), at(30), JSON.stringify(matchups)]);
    assertEquals(fin.status, 'finalized');
  }

  /** A pending claim, as the owner. `user` pays with cash, or with the sale of `sell`. */
  const claim = async (lg: string, user: string, sym: string, day: string, sell: string | null = null) =>
    (await one(`insert into claims (league_id, user_id, symbol, sell_symbol, funded_by, run_date)
                values ($1, $2, $3, $4, case when $4::text is null then 'cash' else 'sale' end, $5) returning id::text`,
      [lg, user, sym, sell, day])).id as string;
  const claimRow = (id: string) =>
    one(`select status, stage, wait_reason, waiting_since is not null since, pending_slot, claim_order, resolved_at is not null resolved,
                reason, outcome, run_date::text run_date, buy_trade_id::text buy, sell_trade_id::text sell from claims where id = $1`, [id]);
  const runDay = () => service(`select public.claims_run_day() r`);
  const state = (lg: string, day: string) =>
    service(`select public.claims_run_state($1, $2::date) r`, [lg, day]) as Promise<
      { already_ran: boolean; wait_detail: Row; claims: Array<ClaimRow & Row>; order: OrderRow[] }>;
  const commit = (lg: string, day: string, plan: unknown) =>
    service(`select public.commit_claims_run($1, $2::date, $3) r`, [lg, day, JSON.stringify(plan)]);
  const hold = (lg: string) => service(`select public.claims_hold_active($1) r`, [lg]) as Promise<boolean>;
  const tradeHold = (lg: string, user: string, buy: string | null, sell: string | null) =>
    service(`select public.claims_trade_hold($1, $2, $3, $4) r`, [lg, user, buy, sell]);
  const order = async (lg: string) =>
    (await q(`select user_id from waiver_order where league_id = $1 order by position`, [lg])).map((r: Row) => r.user_id);
  const runRow = (lg: string, day: string) => one(`select * from claims_runs where league_id = $1 and run_date = $2`, [lg, day]);

  /** The plan of one pass. `waits`: claim id -> why. Every other due claim goes through the real resolver. */
  async function plan(lg: string, day: string, prices: Record<string, number>, waits: Record<string, Why> = {}, extra: Row = {}): Promise<Row> {
    const st = await state(lg, day);
    const league = (await one(`select num_rounds, draft_status, season_status, stake_mode, budget_amount, notional_per_slot, allow_undraftable from leagues where id = $1`, [lg])) as LeagueRow;
    const picks = (await q(`select id::text, user_id, symbol, entry_price::float8, quantity::float8, pick_number, null as slot_id from drafts where league_id = $1 order by created_at, id`, [lg])) as DraftRow[];
    const trades = (await q(`select id::text, user_id::text, symbol, action, quantity::float8, price::float8, total_value::float8, created_at::text, funded_by_trade_id::text, slot_id::text from trades where league_id = $1 order by created_at, id`, [lg])) as TradeRow[];
    const r = planLeague({
      runDate: day, sessionOpenMs: Date.now() - 864e5, nowMs: Date.now(), seasonEnd: null,
      league, picks, trades, slots: [] as SlotRow[], claims: st.claims.filter((c) => !waits[c.id]), order: st.order,
      prices: new Map(Object.entries(prices)), draftable: new Set(SYMS), eligibility: new Map(),
    });
    assert(r.kind === 'plan', JSON.stringify(r));
    return {
      ...r.plan,
      claim_ids: st.claims.map((c) => c.id),
      claim_orders: Object.fromEntries(st.claims.map((c) => [c.id, c.claim_order])),
      outcomes: [...r.plan.outcomes, ...st.claims.filter((c) => waits[c.id]).map((c) => ({ claim_id: c.id, status: 'wait', why: waits[c.id] }))],
      ...extra,
    };
  }
  const waitPlan = (lg: string, day: string, prices: Record<string, number>, waits: Record<string, Why> = {}, bad = false, detail: Row = {}) =>
    plan(lg, day, prices, waits, { pass: 'wait', bad_pass: bad, wait_detail: detail });

  return {
    db, q, one, as, service, refusal, applyWait, calendar, schedule, claim, claimRow, runDay, state, commit, hold, tradeHold,
    order, runRow, plan, waitPlan,
  };
}

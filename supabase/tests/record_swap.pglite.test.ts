/**
 * public.record_swap (20261227000000) on the WHOLE migration chain (full_chain.ts), driven by
 * record-trade's REAL swap path: swap.ts runSwap -> commitWithRetry -> decideTrade, then the REAL
 * record_swap, which calls the REAL record_trade_atomic twice. Only the reads are SQL instead of
 * paginated PostgREST, and the prices are given. Every call runs as service_role, with the arguments
 * bound BY NAME from the object the edge function sends.
 *
 * What it proves:
 *   - grants by proacl: service_role only; INVOKER, VOLATILE, search_path and lock_timeout pinned; anon
 *     and authenticated are refused, and a LEAKED authenticated grant still cannot write;
 *   - each kind of league: exactly two rows, in one transaction; the buy names the sale ONLY in equal
 *     stakes, and then THIS sale even with an older one open;
 *   - THE ROLLBACK: the buy refused AFTER the sale was written. record_trade_atomic RETURNS a refusal
 *     rather than raising, so without record_swap's own raise the sale would commit. A sequence bumped
 *     by a trigger (sequences do not roll back) witnesses that the sale's row really was inserted in
 *     each case; trades is then unchanged, row for row. Covered: ledger_changed by rules, by slots and by
 *     a row landing on the sale; bad_request; and a buy that raises;
 *   - each refusal in the plan's table leaves trades unchanged;
 *   - the races, forced by a stale first read: two managers for one stock; a double tap; a neighbour's
 *     trade (retried, then filled); a rules edit (retried under the new rules); never-ending moves;
 *   - docs/security/2026-12-27-record-swap-checks.sql reads as its EXPECT lines say, and its effect
 *     block says PASS, writes nothing, and says FAIL on a record_swap without the rollback.
 *
 * What it cannot show: two transactions truly blocking on the locks (PGlite has one connection). The
 * order is pinned by record_trade_atomic_lock_order.test.ts and the checks file.
 *
 *   deno test --frozen --allow-read --allow-env supabase/tests/record_swap.pglite.test.ts
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { PGlite } from 'npm:@electric-sql/pglite@0.2';
import { loadChain, migrationFiles } from './full_chain.ts';
import type { DraftRow, LeagueRow, LedgerState, Reply, SlotRow } from '../functions/record-trade/commit.ts';
import { runSwap, type SwapRpcArgs } from '../functions/record-trade/swap.ts';
import { fixedNotionalFunding, type TradeRow } from '../functions/_shared/draft-validation.ts';

const VERSION = '20261227000000';
const CHECKS = new URL('../../docs/security/2026-12-27-record-swap-checks.sql', import.meta.url);

// deno-lint-ignore no-explicit-any
type Row = any;
/** record_swap's parameter types, in order, for binding by name. */
const TYPES: Record<keyof SwapRpcArgs, string> = {
  p_league_id: 'uuid', p_user_id: 'uuid',
  p_sell_symbol: 'text', p_sell_quantity: 'numeric', p_sell_price: 'numeric', p_sell_total_value: 'numeric',
  p_buy_symbol: 'text', p_buy_quantity: 'numeric', p_buy_price: 'numeric', p_buy_total_value: 'numeric', p_buy_slot_id: 'uuid',
  p_seen_trade_ids: 'uuid[]', p_seen_draft_ids: 'text[]', p_rules: 'jsonb', p_slots: 'jsonb',
};
const SIG = `public.record_swap(${Object.values(TYPES).join(', ')})`;

Deno.test({
  name: 'record_swap on the full chain',
  sanitizeResources: false,
  sanitizeOps: false,
  async fn(t) {
    const db = new PGlite();
    const q = async (s: string, p: unknown[] = []) => (await db.query<Row>(s, p)).rows;
    await loadChain(db);

    // A witness the rollback cannot undo: nextval() is not transactional. Test-only, on this database.
    await db.exec(`
      create sequence public.swap_witness; grant all on sequence public.swap_witness to anon, authenticated, service_role;
      create function public.swap_witness_bump() returns trigger language plpgsql as $f$
        begin perform nextval('public.swap_witness'); return null; end $f$;
      create trigger zz_swap_witness after insert on public.trades for each row execute function public.swap_witness_bump();`);
    const witnessed = async () => {
      const [w] = await q(`select (case when is_called then last_value else 0 end)::int n from public.swap_witness`);
      return w.n as number;
    };

    // ---- fixtures ---------------------------------------------------------------------------------
    let seq = 0;
    const uuid = (kind: string) => `00000000-0000-4000-8000-${kind}${String(++seq).padStart(10, '0')}`;
    async function user(): Promise<string> {
      const id = uuid('aa');
      await q(`insert into auth.users (id, email) values ($1, $2)`, [id, `${seq}@example.test`]);
      return id;
    }
    /** A direct edit past the freeze triggers: the race the compare-and-swap exists for. */
    async function rulesEdit(sql: string) {
      await db.exec(`alter table leagues disable trigger user; alter table league_draft_slots disable trigger user;
                     ${sql};
                     alter table leagues enable trigger user; alter table league_draft_slots enable trigger user;`);
    }
    /** A drafted league in season. `slots`: [min, max][]. Holdings: [user, symbol, price, qty, slot index?][]. */
    async function league(
      cols: Record<string, unknown>,
      members: string[],
      holdings: Array<[string, string, number, number, number?]>,
      slots: Array<[number | null, number | null]> = [],
    ): Promise<{ L: string; slotIds: string[] }> {
      const L = uuid('bb');
      const all: Record<string, unknown> = {
        id: L, name: 'Swap league', commissioner_id: members[0], invite_code: `SW${String(seq).padStart(6, '0')}`,
        num_participants: 8, league_type: 'matchup', num_weeks: 2, playoff_teams: 2, num_rounds: 2, ...cols,
      };
      const keys = Object.keys(all);
      await q(`insert into leagues (${keys.join(', ')}) values (${keys.map((_, i) => `$${i + 1}`).join(', ')})`, Object.values(all));
      for (const m of members) await q(`insert into league_members (league_id, user_id, role) values ($1, $2, 'member') on conflict do nothing`, [L, m]);
      const slotIds: string[] = [];
      for (const [i, [min, max]] of slots.entries()) {
        const [s] = await q(`insert into league_draft_slots (league_id, slot_index, slot_count, price_min, price_max)
                             values ($1, $2, 1, $3, $4) returning id::text id`, [L, i, min, max]);
        slotIds.push(s.id);
      }
      for (const [i, [u, sym, price, qty, slot]] of holdings.entries()) {
        await q(`insert into drafts (league_id, user_id, symbol, entry_price, quantity, round, pick_number, slot_id)
                 values ($1, $2, $3, $4, $5, 1, $6, $7)`, [L, u, sym, price, qty, i + 1, slot == null ? null : slotIds[slot]]);
      }
      await rulesEdit(`update leagues set draft_status = 'completed', season_status = 'active' where id = '${L}'`);
      return { L, slotIds };
    }
    const budgetLeague = async () => {
      const [A, B] = [await user(), await user()];
      const { L } = await league({ stake_mode: 'budget_cap', budget_amount: 300 }, [A, B],
        [[A, 'AAA', 100, 1], [A, 'BBB', 100, 1], [B, 'ZZZ', 50, 1]]);
      return { A, B, L };
    };
    const equalLeague = async () => {
      const [A, B] = [await user(), await user()];
      const { L } = await league({ stake_mode: 'fixed_notional', notional_per_slot: 1000 }, [A, B],
        [[A, 'AAA', 100, 10], [A, 'BBB', 100, 10], [B, 'ZZZ', 50, 20], [B, 'YYY', 50, 20]]);
      return { A, B, L };
    };
    const tierLeague = async () => {
      const [A, B] = [await user(), await user()];
      const { L, slotIds } = await league({ stake_mode: 'price_tiers' }, [A, B],
        [[A, 'AAA', 100, 1, 0], [A, 'BBB', 300, 1, 1], [B, 'ZZZ', 50, 1, 0]], [[0, 200], [200, null]]);
      return { A, B, L, lo: slotIds[0], hi: slotIds[1] };
    };

    // ---- the prod path, with SQL reads ------------------------------------------------------------
    async function readState(L: string): Promise<LedgerState> {
      const [lg] = await q(`select draft_status, season_status, stake_mode, budget_amount, notional_per_slot, num_rounds,
                                   allow_undraftable from leagues where id = $1`, [L]);
      const picks = await q(`select id::text id, user_id, symbol, entry_price, quantity, pick_number, slot_id::text slot_id
                               from drafts where league_id = $1 order by created_at, id`, [L]) as DraftRow[];
      const trades = (await q(`select id::text id, user_id::text user_id, symbol, action, quantity, price, total_value, created_at,
                                      funded_by_trade_id::text funded_by_trade_id, slot_id::text slot_id
                                 from trades where league_id = $1 order by created_at, id`, [L]))
        .map((r) => ({ ...r, created_at: new Date(r.created_at).toISOString() })) as TradeRow[];
      const slots = await q(`select id::text id, slot_index, slot_count, price_min, price_max, category_id::text category_id
                               from league_draft_slots where league_id = $1 order by slot_index`, [L]) as SlotRow[];
      return { league: lg as LeagueRow, picks, trades, slots, eligibleCategories: new Set() };
    }
    /** record_swap by NAME, as PostgREST calls it, under `role`. */
    async function rpc(args: SwapRpcArgs, role = 'service_role'): Promise<Row> {
      const keys = Object.keys(args) as Array<keyof SwapRpcArgs>;
      const val = (k: keyof SwapRpcArgs) => TYPES[k] === 'jsonb' && args[k] != null ? JSON.stringify(args[k]) : args[k];
      await db.exec(`set role ${role}`);
      try {
        return (await q(`select public.record_swap(${keys.map((k, i) => `${k} => $${i + 1}::${TYPES[k]}`).join(', ')}) r`, keys.map(val)))[0].r;
      } finally {
        await db.exec(`reset role`);
      }
    }
    interface SwapOpts {
      /** A stale first read. */
      first?: LedgerState;
      /** Runs between each decision and its write. */
      before?: (attempt: number) => Promise<unknown>;
      /** Collects what the database answered, attempt by attempt. */
      results?: Row[];
      isDraftable?: boolean;
    }
    async function swap(L: string, u: string, [sellSymbol, sellPrice]: [string, number], [symbol, buyPrice]: [string, number], o: SwapOpts = {}): Promise<Reply> {
      let attempt = 0;
      return await runSwap({ leagueId: L, userId: u, symbol, sellSymbol }, {
        firstState: o.first ?? await readState(L),
        readState: async () => ({ ok: true, value: await readState(L) }),
        fetchPrice: (s) => Promise.resolve({ price: s === symbol ? buyPrice : sellPrice }),
        readDraftable: () => Promise.resolve({ ok: true, isDraftable: o.isDraftable ?? true }),
        marketRecheck: () => null,
        commit: async (args) => {
          await o.before?.(++attempt);
          try {
            const data = await rpc(args);
            o.results?.push(data);
            return { data, error: null };
          } catch (e) {
            return { data: null, error: { code: (e as Row).code, message: (e as Error).message } };
          }
        },
        nowIso: () => new Date().toISOString(),
        log: () => {},
      });
    }
    /** Valid arguments for `u` selling AAA and buying NEW at $100 each, to be broken one field at a time. */
    async function argsFor(L: string, u: string, over: Partial<SwapRpcArgs> = {}): Promise<SwapRpcArgs> {
      const sent: SwapRpcArgs[] = [];
      await runSwap({ leagueId: L, userId: u, symbol: 'NEW', sellSymbol: 'AAA' }, {
        firstState: await readState(L),
        readState: async () => ({ ok: true, value: await readState(L) }),
        fetchPrice: () => Promise.resolve({ price: 100 }),
        readDraftable: () => Promise.resolve({ ok: true, isDraftable: true }),
        marketRecheck: () => null,
        commit: (a) => {
          sent.push(a);
          return Promise.resolve({ data: { ok: false, reason: 'not_a_member' }, error: null });
        },
        nowIso: () => new Date().toISOString(),
        log: () => {},
      });
      assertEquals(sent.length, 1, 'the swap was decided');
      return { ...sent[0], ...over };
    }
    const rows = (L: string) =>
      q(`select id::text id, user_id::text u, symbol, action, quantity::float8 n, price::float8 p, total_value::float8 v,
                funded_by_trade_id::text f, slot_id::text s, created_at::text c
           from trades where league_id = $1 order by action desc, symbol, id`, [L]);
    const refused = (reason: string): Reply => ({ status: 200, body: { ok: false, reason } });

    // ---- grants -------------------------------------------------------------------------------------
    await t.step('grants: one function, INVOKER, VOLATILE, service_role only, search_path and lock_timeout pinned', async () => {
      const r = await q(`select prosecdef d, provolatile::text v, proconfig c, proacl::text a from pg_proc p
                           join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and proname = 'record_swap'`);
      assertEquals(r, [{ d: false, v: 'v', c: ['search_path=public, pg_temp', 'lock_timeout=5s'], a: '{postgres=X/postgres,service_role=X/postgres}' }]);
    });

    await t.step('anon and authenticated cannot execute; a LEAKED authenticated grant still writes nothing', async () => {
      const { A, L } = await budgetLeague();
      const args = await argsFor(L, A);
      const attempt = async (role: string) => {
        try {
          return JSON.stringify(await rpc(args, role));
        } catch (e) {
          return (e as Error).message;
        }
      };
      for (const role of ['anon', 'authenticated']) {
        assertEquals(await attempt(role), 'permission denied for function record_swap', role);
      }
      await db.exec(`grant execute on function ${SIG} to authenticated; select set_config('request.jwt.claim.sub', '${A}', false);`);
      const leaked = await attempt('authenticated');
      await db.exec(`revoke execute on function ${SIG} from authenticated; select set_config('request.jwt.claim.sub', '', false);`);
      assert(/permission denied|row-level security/.test(leaked), leaked);
      assertEquals(await rows(L), []);
    });

    // ---- the three kinds of league ------------------------------------------------------------------
    const oneTransaction = (r: Row[]) => {
      assertEquals(r.map((x) => x.action), ['sell', 'buy'], 'exactly two rows');
      assertEquals(r[0].c, r[1].c, 'one transaction, so one created_at');
    };
    await t.step('budget: two rows; the sale\'s cash makes the buy fit; the buy names no sale', async () => {
      const { A, L } = await budgetLeague();
      const r = await swap(L, A, ['AAA', 120], ['NEW', 210]);
      const w = await rows(L);
      oneTransaction(w);
      assertEquals(w.map((x) => [x.u, x.symbol, x.n, x.p, x.v, x.f, x.s]), [[A, 'AAA', 1, 120, 120, null, null], [A, 'NEW', 1, 210, 210, null, null]]);
      assertEquals(r.body.ok, true);
      assertEquals([(r.body.sale as Row).id, (r.body.trade as Row).id], [w[0].id, w[1].id]);
    });

    await t.step('equal stakes: two rows; the buy is sized from and names THIS sale, with an older one still open', async () => {
      const { A, L } = await equalLeague();
      await q(`insert into trades (league_id, user_id, symbol, action, quantity, price, total_value, created_at)
               values ($1, $2, 'BBB', 'sell', 10, 50, 500, now() - interval '1 day')`, [L, A]);
      const [old] = await rows(L);
      const r = await swap(L, A, ['AAA', 120], ['NEW', 80]);
      assertEquals(r.body.ok, true);
      const w = (await rows(L)).filter((x) => x.id !== old.id);
      oneTransaction(w);
      assertEquals(w.map((x) => [x.symbol, x.n, x.p, x.v, x.f]), [['AAA', 10, 120, 1200, null], ['NEW', 15, 80, 1200, w[0].id]]);
      // The money walk agrees: only the older sale is still open.
      const s = await readState(L);
      assertEquals(fixedNotionalFunding(A, s.picks, s.trades).open.map((o) => o.tradeId), [old.id]);
    });

    await t.step('price tiers: two rows; the buy takes the freed slot and names no sale; the reply carries the slot', async () => {
      const { A, L, lo } = await tierLeague();
      const r = await swap(L, A, ['AAA', 120], ['NEW', 150]);
      const w = await rows(L);
      oneTransaction(w);
      assertEquals(w.map((x) => [x.symbol, x.n, x.p, x.f, x.s]), [['AAA', 1, 120, null, null], ['NEW', 1, 150, null, lo]]);
      assertEquals((r.body.slot as Row).slot_id, lo);
    });

    // ---- THE ROLLBACK ---------------------------------------------------------------------------------
    /** `inserts` rows are written inside the call (the witness moves), and trades is exactly as it was after it. */
    async function undone(L: string, want: Row | RegExp, call: () => Promise<Row>, inserts = 1) {
      const before = await rows(L);
      const w = await witnessed();
      let got: Row;
      try {
        got = await call();
      } catch (e) {
        got = (e as Error).message;
      }
      if (want instanceof RegExp) assert(want.test(String(got)), JSON.stringify(got));
      else assertEquals(got, want);
      assertEquals(await witnessed() - w, inserts, 'rows inserted inside the call');
      assertEquals(await rows(L), before, 'trades is unchanged');
    }

    await t.step('rollback: the buy refused AFTER the sale was written: the buy\'s own reason, and no sale', async () => {
      const b = await budgetLeague();
      const good = await argsFor(b.L, b.A);
      await undone(b.L, { ok: false, reason: 'ledger_changed', changed: 'rules' }, () => rpc({ ...good, p_rules: { ...good.p_rules, budget_amount: 299 } }));
      await undone(b.L, { ok: false, reason: 'bad_request' }, () => rpc({ ...good, p_buy_slot_id: '00000000-0000-4000-8000-00000000dead' }));
      const tl = await tierLeague();
      const a = await argsFor(tl.L, tl.A);
      await undone(tl.L, { ok: false, reason: 'ledger_changed', changed: 'slots' }, () => rpc({ ...a, p_slots: a.p_slots!.slice(0, 1) }));
      await undone(tl.L, { ok: false, reason: 'bad_request' }, () => rpc({ ...a, p_buy_slot_id: null }));
      // The same arguments unbroken do go through: the refusals above are the broken field's.
      assertEquals([(await rpc(good)).ok, (await rpc(a)).ok], [true, true]);
    });

    await t.step('rollback: a row that lands on the sale inside the transaction is ledger_changed, and all of it goes', async () => {
      const { A, L } = await equalLeague();
      await db.exec(`create function public.swap_rival() returns trigger language plpgsql as $f$ begin
          if new.action = 'sell' then insert into trades (league_id, user_id, symbol, action, quantity, price, total_value, funded_by_trade_id)
            values (new.league_id, new.user_id, 'RIVAL', 'buy', 1, 1, 1, new.id); end if; return null; end $f$;
        create trigger aa_swap_rival after insert on trades for each row execute function public.swap_rival();`);
      try {
        await undone(L, { ok: false, reason: 'ledger_changed', changed: 'trades' }, async () => rpc(await argsFor(L, A)), 2);
      } finally {
        await db.exec(`drop trigger aa_swap_rival on trades; drop function public.swap_rival();`);
      }
    });

    await t.step('rollback: a buy that RAISES (a CHECK) undoes the sale and surfaces as an error, not a refusal', async () => {
      const { A, L } = await budgetLeague();
      await undone(L, /violates check constraint/, async () => rpc(await argsFor(L, A, { p_buy_quantity: -1 })));
    });

    await t.step('refused before anything is written: no rules, no slots, the same stock twice, a missing stock', async () => {
      const { A, L } = await budgetLeague();
      const a = await argsFor(L, A);
      const bad = { ok: false, reason: 'bad_request' };
      const none = null as unknown as string;
      for (const over of [
        { p_rules: null }, { p_slots: null }, { p_buy_symbol: 'AAA' }, { p_buy_symbol: 'aaa' },
        { p_sell_symbol: none }, { p_buy_symbol: none }, { p_league_id: none }, { p_user_id: none },
        { p_seen_trade_ids: null as unknown as string[] }, { p_seen_draft_ids: null as unknown as string[] },
      ]) await undone(L, bad, () => rpc({ ...a, ...over }), 0);
      // A jsonb 'null' (how a transport may bind it) means "not given", too.
      const [j] = await q(`select public.record_swap($1, $2, 'AAA', 1, 1, 1, 'NEW', 1, 1, 1, null, '{}', '{}', 'null'::jsonb, '[]'::jsonb) r`, [L, A]);
      assertEquals(j.r, bad);
    });

    await t.step('the sale half\'s own refusals come back as they are', async () => {
      const { A, B, L } = await budgetLeague();
      const a = await argsFor(L, A);
      const ghost = await user();
      await undone(L, { ok: false, reason: 'not_a_member' }, () => rpc({ ...a, p_user_id: ghost }), 0);
      await undone(L, { ok: false, reason: 'league_not_found' }, () => rpc({ ...a, p_league_id: ghost }), 0);
      await undone(L, { ok: false, reason: 'ledger_changed', changed: 'drafts' }, () => rpc({ ...a, p_seen_draft_ids: [] }), 0);
      await q(`insert into trades (league_id, user_id, symbol, action, quantity, price, total_value) values ($1, $2, 'YYY', 'buy', 1, 1, 1)`, [L, B]);
      await undone(L, { ok: false, reason: 'ledger_changed', changed: 'trades' }, () => rpc(a), 0);
      const now = await argsFor(L, A);
      await rulesEdit(`update leagues set season_status = 'completed' where id = '${L}'`);
      await undone(L, { ok: false, reason: 'season_completed' }, () => rpc(now), 0);
    });

    // ---- the plan's table of refusals, end to end -----------------------------------------------------
    await t.step('each game refusal leaves trades unchanged', async () => {
      const b = await budgetLeague();
      const tries: Array<[string, () => Promise<Reply>]> = [
        ['over_budget', () => swap(b.L, b.A, ['AAA', 120], ['NEW', 220.01])],
        ['symbol_owned', () => swap(b.L, b.A, ['AAA', 120], ['ZZZ', 50])],
        ['not_owned', () => swap(b.L, b.A, ['ZZZ', 50], ['NEW', 50])],
        ['not_draftable', () => swap(b.L, b.A, ['AAA', 120], ['NEW', 50], { isDraftable: false })],
      ];
      for (const [reason, call] of tries) assertEquals(await call(), refused(reason));
      assertEquals(await rows(b.L), []);
      const tl = await tierLeague();
      const r = await swap(tl.L, tl.A, ['AAA', 120], ['NEW', 250]);
      assertEquals([r.body.reason, r.body.price, (r.body.open_slots as Row[]).map((s) => s.slot_id)], ['no_eligible_slot', 250, [tl.lo]]);
      assertEquals(await rows(tl.L), []);
    });

    // ---- races ------------------------------------------------------------------------------------------
    await t.step('two managers, one stock: one gets it, the other keeps the holding', async () => {
      const { A, B, L } = await budgetLeague();
      const stale = await readState(L); // both read before either wrote
      assertEquals((await swap(L, A, ['AAA', 100], ['NEW', 90], { first: stale })).body.ok, true);
      const results: Row[] = [];
      assertEquals(await swap(L, B, ['ZZZ', 60], ['NEW', 90], { first: stale, results }), refused('symbol_owned'));
      assertEquals(results, [{ ok: false, reason: 'ledger_changed', changed: 'trades' }], 'the stale write was stopped by the database');
      assertEquals((await rows(L)).map((x) => [x.u, x.action, x.symbol]), [[A, 'sell', 'AAA'], [A, 'buy', 'NEW']]);
    });

    await t.step('a double tap: the second is not_owned; one sale, one buy', async () => {
      const { A, L } = await equalLeague();
      const stale = await readState(L);
      assertEquals((await swap(L, A, ['AAA', 100], ['NEW', 90], { first: stale })).body.ok, true);
      assertEquals(await swap(L, A, ['AAA', 100], ['NEW', 90], { first: stale }), refused('not_owned'));
      assertEquals(await swap(L, A, ['AAA', 100], ['NEW', 90]), refused('not_owned'), 'and a later retry');
      assertEquals((await rows(L)).length, 2);
    });

    await t.step('a neighbour trades in between: re-read, re-decided, filled', async () => {
      const { A, B, L } = await equalLeague();
      const results: Row[] = [];
      const r = await swap(L, A, ['AAA', 100], ['NEW', 90], {
        results,
        before: async (n) => {
          if (n === 1) await q(`insert into trades (league_id, user_id, symbol, action, quantity, price, total_value) values ($1, $2, 'YYY', 'sell', 20, 50, 1000)`, [L, B]);
        },
      });
      assertEquals(r.body.ok, true);
      assertEquals(results.map((x) => x.ok), [false, true]);
      assertEquals((await rows(L)).filter((x) => x.u === A).length, 2);
    });

    await t.step('the budget is edited in between: the sale is undone, then the swap is decided under the new budget', async () => {
      const { A, L } = await budgetLeague();
      const results: Row[] = [];
      const w = await witnessed();
      const r = await swap(L, A, ['AAA', 120], ['NEW', 210], {
        results,
        before: async (n) => {
          if (n === 1) await rulesEdit(`update leagues set budget_amount = 250 where id = '${L}'`);
        },
      });
      assertEquals(r, refused('over_budget'));
      assertEquals(results, [{ ok: false, reason: 'ledger_changed', changed: 'rules' }]);
      assertEquals(await witnessed() - w, 1, 'the first attempt did write the sale');
      assertEquals(await rows(L), [], 'and nothing of it remains');
    });

    await t.step('trade_conflict means NOTHING was sold: three attempts, each undone', async () => {
      const { A, L } = await budgetLeague();
      const w = await witnessed();
      const r = await swap(L, A, ['AAA', 120], ['NEW', 100], {
        before: (n) => rulesEdit(`update leagues set budget_amount = ${1000 + n} where id = '${L}'`),
      });
      assertEquals(r, refused('trade_conflict'));
      assertEquals(await witnessed() - w, 3);
      assertEquals(await rows(L), []);
    });

    // ---- the post-push checks ---------------------------------------------------------------------------
    await t.step('the checks file reads as its EXPECT lines say; the effect block passes, writes nothing, and catches a lost rollback', async () => {
      await db.exec(`create schema if not exists supabase_migrations;
                     create table if not exists supabase_migrations.schema_migrations (version text primary key)`);
      for (const f of await migrationFiles()) await q(`insert into supabase_migrations.schema_migrations values ($1) on conflict do nothing`, [f.slice(0, 14)]);
      const sql = await Deno.readTextFile(CHECKS);
      const cut = sql.indexOf('DO $swap$');
      assert(cut > 0, 'the effect block is last');
      const reads = async () => ((await db.exec(sql.slice(0, cut))) as Row[]).map((r) => r.rows as Row[]);
      const effect = async () => {
        try {
          await db.exec(sql.slice(cut));
        } catch (e) {
          return (e as Error).message;
        }
        return 'no verdict';
      };
      const snapshot = () => q(`select count(*)::int n, md5(string_agg(t::text, '|' order by t.id)) h from trades t`);

      const [a, a2, b, c] = await reads();
      assertEquals(a.map((r) => [r.proname, r.prosecdef, r.proconfig, r.proacl]), [
        ['record_swap', false, ['search_path=public, pg_temp', 'lock_timeout=5s'], ['postgres=X/postgres', 'service_role=X/postgres']],
      ]);
      assertEquals(a2, [], 'A2: no violation');
      assertEquals(b, [{ all_found: true, in_order: true }]);
      assertEquals(c, [{ version: VERSION }]);

      const before = await snapshot();
      const ok = await effect();
      assert(ok.startsWith('RECORD_SWAP EFFECT TEST: PASS'), ok);
      assertEquals(await snapshot(), before, 'the effect block rolls everything back');

      // Decoys: the function without its rollback; then with EXECUTE leaked.
      const [{ def }] = await q(`select pg_get_functiondef(p.oid) def from pg_proc p where proname = 'record_swap'`);
      const noRollback = (def as string).replace(/raise exception 'swap refused'[^;]*;/g, 'return v_res;');
      assert(noRollback !== def, 'the decoy removed the raise');
      await db.exec(noRollback);
      const bad = await effect();
      assert(bad.startsWith('RECORD_SWAP EFFECT TEST: FAIL') && bad.includes('the sale stayed'), bad);
      assertEquals((await reads())[2], [{ all_found: false, in_order: false }], 'B sees it too');
      await db.exec(def);
      await db.exec(`grant execute on function ${SIG} to anon`);
      assertEquals((await reads())[1].length, 1, 'A2 reports a leaked grant');
      await db.exec(`revoke execute on function ${SIG} from anon`);
      // EXECUTE through membership leaves proacl as it should be.
      await db.exec(`grant service_role to anon`);
      const [[viaRole], leaked] = await reads();
      assertEquals(viaRole.proacl, ['postgres=X/postgres', 'service_role=X/postgres']);
      assertEquals(leaked.length, 1, 'A2 reports EXECUTE that arrives through a role');
      await db.exec(`revoke service_role from anon`);
      // Someone trades between the block's two steps: that says nothing about the function.
      const moved = (def as string).replace(/\nbegin\n/i, `$&  if (p_rules ->> 'num_rounds')::int = (select num_rounds from public.leagues where id = p_league_id) then
        return '{"ok": false, "reason": "ledger_changed", "changed": "trades"}'::jsonb;
      end if;\n`);
      assert(moved !== def, 'the decoy added the moved ledger');
      await db.exec(moved);
      const again = await effect();
      assert(again.startsWith('RECORD_SWAP EFFECT TEST: RUN AGAIN'), again);
      await db.exec(def);
      assert((await effect()).startsWith('RECORD_SWAP EFFECT TEST: PASS'), 'restored');
      assertEquals((await reads())[1], []);
      assertEquals(await snapshot(), before);
    });
  },
});

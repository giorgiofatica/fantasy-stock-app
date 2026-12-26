// The passes that share one read (run.ts, deps.ts): every wait pass, and the evening's open pass. A small
// world stands in for the database, answering claims_run_day, claims_run_state and commit_claims_run as
// 20270103000000_claims_wait_at_open.sql does (its refusals, its compare-and-swaps), and the fake supplier
// stands in for the price requests; everything between them is the real code.
//   deno test supabase/functions/claims-run/passes.test.ts
import { assert, assertEquals } from 'jsr:@std/assert';
import type { LeagueRow } from '../record-trade/commit.ts';
import type { TradeRow } from '../_shared/draft-validation.ts';
import { type JobStatusValue, shouldWriteJobStatus, type StoredJobStatus, successMessage } from '../_shared/job-status.ts';
import { makeRunDeps, readSavedPrices } from './deps.ts';
import { deepQuote, FakeSupplier } from './fake_supplier.ts';
import type { ClaimRow, CommitPlan, OrderRow } from './plan.ts';
import { type CommitReply, type LeagueResult, type RunDeps, runClaimsJob } from './run.ts';

const DAY = '2026-12-15'; // a Tuesday
const REGULAR_OPEN = '2026-12-15T14:30:00Z', REGULAR_CLOSE = '2026-12-15T21:00:00Z';
const EVENING = '2026-12-15T02:00:00Z'; // Mon 9:00 PM ET
const T = (hms: string) => `2026-12-15T${hms}Z`;
const RICH: LeagueRow = { draft_status: 'completed', season_status: 'active', stake_mode: 'budget_cap', budget_amount: 1e6, notional_per_slot: null, num_rounds: 6, allow_undraftable: false };

type Commit = { league: string; plan: CommitPlan; reply: CommitReply };
interface League { ran: boolean; claims: ClaimRow[]; order: OrderRow[]; trades: TradeRow[]; detail: unknown }

class World {
  sup = new FakeSupplier();
  now = Date.parse(T('15:00:00'));
  closed = false;
  leagues: Record<string, League> = {};
  commits: Commit[] = [];
  status: StoredJobStatus | null = null;
  row: [string, string | undefined, number | undefined] | null = null;
  /** Runs just before a commit is judged: what lands between a pass's read and its commit. */
  before: (league: string, attempt: number) => void = () => {};
  stateError = new Set<string>();
  commitError = new Set<string>();
  claimsMade = 0;
  constructor(public schedule: 'regular' | 'extended' = 'regular') {}

  at(iso: string) {
    this.now = Date.parse(iso);
    return this;
  }
  league(id: string, ran = true) {
    this.leagues[id] = { ran, claims: [], order: ['A', 'B', 'C'].map((user_id, i) => ({ user_id, position: i + 1 })), trades: [], detail: {} };
    return this;
  }
  claim(league: string, user_id: string, symbol: string, sell_symbol: string | null = null, over: Partial<ClaimRow> = {}) {
    const l = this.leagues[league];
    l.claims.push({
      id: `c${++this.claimsMade}`, user_id, symbol, sell_symbol, funded_by: sell_symbol ? 'sale' : 'cash', run_date: DAY, placed_at: T('00:00:00'),
      claim_order: l.claims.filter((c) => c.user_id === user_id).length + 1, ...(l.ran ? { stage: 'waiting', waiting_since: T('14:33:00') } : { stage: 'queued', waiting_since: null }), ...over,
    });
    return this;
  }
  holds(league: string, user_id: string, symbol: string, price = 50) {
    this.leagues[league].trades.push({ id: `t-${league}-${symbol}`, user_id, symbol, action: 'buy', quantity: 1, price, total_value: price, created_at: '2026-12-01T15:00:00Z', funded_by_trade_id: null, slot_id: null });
    return this;
  }

  private rpc(fn: string, args: Record<string, unknown>): { data: unknown; error: unknown } {
    if (fn === 'claims_run_day') {
      const ids = Object.keys(this.leagues).filter((id) => this.leagues[id].claims.length > 0);
      return { data: {
        open: true, session_date: DAY, session_open_at: this.schedule === 'regular' ? REGULAR_OPEN : EVENING, schedule: this.schedule, regular_open_at: REGULAR_OPEN, regular_close_at: REGULAR_CLOSE,
        due: ids.filter((id) => !this.leagues[id].ran), waiting: ids.filter((id) => this.leagues[id].ran),
      }, error: null };
    }
    const id = String(args.p_league_id), l = this.leagues[id];
    if (fn === 'claims_run_state') {
      if (this.stateError.has(id)) return { data: null, error: { code: '57014' } };
      return { data: structuredClone({ already_ran: l.ran, claims: l.claims, order: l.order, wait_detail: l.detail }), error: null };
    }
    if (this.commitError.has(id)) return { data: null, error: { code: 'XX000' } };
    const plan = structuredClone(args.p_plan) as CommitPlan;
    this.before(id, this.commits.filter((c) => c.league === id).length + 1);
    const reply = this.judge(l, plan);
    this.commits.push({ league: id, plan, reply });
    return { data: reply, error: null };
  }
  private judge(l: League, p: CommitPlan): CommitReply {
    const no = (reason: string, detail?: string): CommitReply => ({ ok: false, reason, ...(detail ? { detail } : {}) });
    if (p.pass === 'wait' && (typeof p.bad_pass !== 'boolean' || !p.wait_detail)) return no('bad_plan', 'pass');
    if (p.pass === 'open' && l.ran) return no('already_ran');
    if (p.pass === 'wait' && !l.ran) return no('bad_plan', 'no_run');
    if (p.pass === 'wait' && this.closed) return no('window_closed');
    if (JSON.stringify(p.claim_ids) !== JSON.stringify(l.claims.map((c) => c.id).sort())) return no('claims_changed');
    if (JSON.stringify(p.order) !== JSON.stringify(l.order)) return no('order_changed');
    const n: Record<string, number> = { won: 0, lost: 0, failed: 0, void: 0, wait: 0 };
    for (const o of p.outcomes) {
      n[o.status]++;
      const c = l.claims.find((x) => x.id === o.claim_id)!;
      if (o.status === 'wait') {
        c.waiting_since ??= new Date(this.now).toISOString();
        c.stage = 'waiting';
        continue;
      }
      l.claims = l.claims.filter((x) => x !== c);
      if (o.status !== 'won') continue;
      l.order = [...l.order.filter((x) => x.user_id !== c.user_id), { user_id: c.user_id, position: 0 }].map((x, i) => ({ ...x, position: i + 1 }));
      for (const s of p.steps.filter((x) => x.claim_id === c.id)) {
        l.trades.push({ id: `${s.ref}@${this.commits.length}`, user_id: c.user_id, symbol: s.action === 'buy' ? c.symbol : c.sell_symbol!, action: s.action, quantity: s.quantity, price: s.price, total_value: s.total_value, created_at: new Date(this.now).toISOString(), funded_by_trade_id: null, slot_id: null });
      }
    }
    l.ran = true;
    l.detail = p.wait_detail ?? {};
    return { ok: true, won: n.won, lost: n.lost, failed: n.failed, missed: 0, void: n.void };
  }

  deps(over: Partial<RunDeps> = {}): RunDeps {
    const admin = { rpc: (fn: string, args: Record<string, unknown> = {}) => Promise.resolve(this.rpc(fn, args)) };
    return {
      ...makeRunDeps(admin, 'k', 's', () => new Date(this.now), this.sup.fetch),
      ledger: (id) => Promise.resolve({ ok: true, value: {
        league: RICH, seasonEnd: null, picks: [], trades: structuredClone(this.leagues[id].trades), slots: [], eligibility: new Map(),
        draftable: new Set(this.leagues[id].claims.map((c) => c.symbol)),
      } }),
      log: () => {}, ...over,
    };
  }
  /** One post. The status row is kept by the shared rule, as writeJobStatus does. */
  async run(over: Partial<RunDeps> = {}) {
    this.sup.asked = [];
    return await runClaimsJob(this.deps(over), (status, _attempt, message, work) => {
      if (status !== 'running') this.row = [status, message, work];
      if (shouldWriteJobStatus(this.status, { status: status as JobStatusValue, work })) {
        this.status = { status: status as JobStatusValue, error_message: status === 'success' ? successMessage(work ?? 0, message) : message ?? null };
      }
      return Promise.resolve();
    });
  }
  fills = () => this.commits.filter((c) => c.reply.ok).flatMap((c) => c.plan.steps.map((s) => [c.league, s.action, s.price]));
  last = () => this.commits.at(-1)!.plan;
}
const trade = (p: number, t: string) => ({ p, t: T(t) });
const committed = (r: LeagueResult) => {
  assert(r.result === 'committed', JSON.stringify(r));
  return r;
};

// ---- 9, 11, 13: what a pass fills at -----------------------------------------------------------------

Deno.test('sale traded once at 9:30, buy first at 10:15: the claim fills at the 10:15 pass', async () => {
  const w = new World().league('L').holds('L', 'A', 'K').claim('L', 'A', 'X', 'K').at(T('15:14:00'));
  w.sup.trades.K = trade(61, '14:30:05');
  await w.run();
  assertEquals([w.fills(), w.last().outcomes.map((o) => o.why), w.row], [[], ['price'], ['success', 'committed 0; deferred 0; failed 0 of 1 due; waiting 1 claims in 1 leagues (price 1, claim ahead 0, own claim 0; oldest since 14:33 UTC)', 0]]);
  w.sup.trades.X = trade(70, '15:14:40');
  await w.at(T('15:15:00')).run();
  assertEquals(w.fills(), [['L', 'sell', 61], ['L', 'buy', 70]]);
  assertEquals(w.last().outcomes[0].detail, { position: 1, price_source: 'last_trade', priced_at: '2026-12-15T15:14:40.000Z', sell_price_source: 'last_trade', sell_priced_at: '2026-12-15T14:30:05.000Z' });
  assertEquals(w.row, ['success', 'committed 1; deferred 0; failed 0 of 1 due', 1]);
});

Deno.test("a fallback released at 2:00 PM fills at the 2:00 PM prices, not the opening's", async () => {
  const w = new World().league('L').holds('L', 'A', 'K').claim('L', 'A', 'IX', 'K').claim('L', 'A', 'TCOM', 'K').at(T('14:34:00'));
  w.sup.trades = { K: trade(50, '14:31:00'), TCOM: trade(70, '14:31:00') };
  await w.run();
  assertEquals(w.last().outcomes.map((o) => o.why), ['price', 'own_claim']);
  w.sup.trades = { K: trade(55, '18:58:00'), TCOM: trade(90, '18:59:00') };
  await w.at(T('19:00:00')).run({ ledger: async (id, c) => { // IX has left the list
    const r = await w.deps().ledger(id, c);
    if (r.ok) r.value.draftable.delete('IX');
    return r;
  } });
  assertEquals(w.fills(), [['L', 'sell', 55], ['L', 'buy', 90]]);
});

Deno.test('an open pass that first reaches a league at 9:50 still takes the opening print for a stock that has one', async () => {
  const w = new World().league('L', false).claim('L', 'A', 'X').at(T('14:50:00'));
  w.sup.bars.X = [{ t: T('14:31:00'), o: 71 }];
  w.sup.trades.X = trade(80, '14:49:00');
  await w.run();
  assertEquals([w.fills(), w.last().pass], [[['L', 'buy', 71]], 'open']);
  assertEquals(w.last().outcomes[0].detail, { position: 1, price_source: 'bar_open', priced_at: '2026-12-15T14:31:00.000Z' });
  assertEquals(['wait_detail' in w.last(), 'bad_pass' in w.last()], [false, false], 'nothing waits: the plan the opening has always sent, and its pass');
  assertEquals(w.row![0], 'failed', 'late, as today');
});

Deno.test('the 9:30 opening: after 3 minutes the priced claim fills and the other is left waiting, with what the next pass needs', async () => {
  const w = new World().league('L', false).claim('L', 'A', 'X').claim('L', 'B', 'IX').at(T('14:32:59'));
  w.sup.bars.X = [{ t: REGULAR_OPEN, o: 71 }];
  await w.run();
  assertEquals([w.commits.length, w.row], [0, ['success', 'committed 0; deferred 1; failed 0 of 1 due', 0]]);
  await w.at(T('14:33:00')).run();
  assertEquals([w.fills(), w.last().wait_detail], [[['L', 'buy', 71]], { read_at: '2026-12-15T14:33:00.000Z', no_price: [{ symbol: 'IX', last_read_at: '2026-12-15T14:33:00.000Z' }], fetch_failed: [], not_read: [] }]);
  assertEquals(w.row, ['success', 'committed 1; deferred 0; failed 0 of 1 due; waiting 1 claims in 1 leagues (price 1, claim ahead 0, own claim 0; oldest since 14:33 UTC)', 1]);
});

Deno.test('a failed price read waits, is recorded apart from no price, and never fills', async () => {
  const w = new World().league('L').holds('L', 'A', 'K').claim('L', 'A', 'X', 'K').claim('L', 'B', 'Q').at(T('15:00:00'));
  w.sup.trades = { K: trade(50, '14:31:00'), Q: trade(9, '14:31:00') };
  w.sup.refuse = (u) => (/quotes|\/X\/trades/.test(u.pathname) ? { status: 500 } : null);
  await w.run();
  assertEquals(w.fills(), [['L', 'buy', 9]]);
  assertEquals([w.last().bad_pass, w.last().wait_detail], [true, { read_at: '2026-12-15T15:00:00.000Z', no_price: [], fetch_failed: [{ symbol: 'X', last_read_at: null }], not_read: [] }]);
});

Deno.test('a claim whose stocks both have a live quote fills at the midpoints', async () => {
  const w = new World('extended').league('L', false).holds('L', 'A', 'K').claim('L', 'A', 'X', 'K').claim('L', 'B', 'IX').at(T('02:00:02'));
  w.sup.quotes.overnight = { X: deepQuote(100, 100.5, T('02:00:01')), K: deepQuote(50, 50.2, T('02:00:00')) };
  w.sup.trades.IX = trade(30, '02:00:01');
  await w.run();
  assertEquals([w.fills(), w.last().pass], [[['L', 'sell', 50.1], ['L', 'buy', 100.25]], 'open']);
  assertEquals(w.last().outcomes.map((o) => [o.status, o.why, o.detail.price_source]), [['won', undefined, 'quote_mid'], ['wait', 'price', undefined]]);
  assertEquals(w.sup.askedFor('/bars'), [], 'the evening asks for no opening print');
});

Deno.test('under extended the rule follows the clock: the night quote at 9:29, a trade of today from 9:30', async () => {
  const w = new World('extended').league('L').claim('L', 'A', 'X').at(T('14:29:59'));
  w.sup.trades.X = trade(80, '14:29:30');
  await w.run();
  assertEquals(w.fills(), []);
  w.sup.trades.X = trade(81, '14:30:10');
  await w.at(T('14:31:00')).run();
  assertEquals(w.fills(), [['L', 'buy', 81]]);
});

// ---- 18, 19: one read, one fill -----------------------------------------------------------------------

Deno.test('one read per pass: two leagues claiming one stock fill it at one price', async () => {
  const w = new World().league('L1').claim('L1', 'A', 'X').league('L2').claim('L2', 'B', 'X').claim('L2', 'A', 'Y');
  w.sup.trades = { X: trade(70, '14:40:00'), Y: trade(20, '14:40:00') };
  const ledger = w.deps().ledger;
  await w.run({ ledger: (id, c) => { w.sup.trades.X = trade(99, '14:59:59'); return ledger(id, c); } });
  assertEquals(w.fills().filter((f) => f[2] !== 20), [['L1', 'buy', 70], ['L2', 'buy', 70]]);
  assertEquals(w.sup.askedFor('trades/latest'), ['X,Y'], 'one request, for every league');
});

Deno.test('a retry reuses a quote inside its 60 s and reads again past it; a sale and its buy come from the same read', async () => {
  for (const [slow, reads, fill] of [[30_000, 1, [50.1, 100.25]], [60_000, 2, [60, 200]]] as const) {
    const w = new World('extended').league('L').holds('L', 'A', 'K').claim('L', 'A', 'X', 'K').at(T('03:00:00'));
    // K's quote is newer than X's: only X's passes 60 s, and both are read again.
    w.sup.quotes.overnight = { X: deepQuote(100, 100.5, T('02:59:59')), K: deepQuote(50, 50.2, T('03:00:00')) };
    w.before = (_l, attempt) => {
      if (attempt > 1) return;
      w.leagues.L.order.reverse().forEach((o, i) => (o.position = i + 1));
      w.now += slow;
      const t = new Date(w.now).toISOString();
      w.sup.quotes.overnight = { X: deepQuote(199.9, 200.1, t), K: deepQuote(59.9, 60.1, t) };
    };
    await w.run();
    assertEquals([w.commits.length, w.sup.askedFor('quotes/latest', 'overnight').length], [2, reads], `${slow}`);
    assertEquals(w.fills().map((f) => Math.round(Number(f[2]) * 100) / 100), [...fill]);
  }
});

Deno.test('a quote that has gone when it is read again is not used: the claim waits', async () => {
  const w = new World('extended').league('L1').claim('L1', 'A', 'Y').league('L2').claim('L2', 'A', 'X').at(T('03:00:00'));
  w.sup.quotes.overnight = { X: deepQuote(100, 100.5, T('02:59:59')), Y: deepQuote(10, 10.05, T('02:59:59')) };
  w.before = (l) => { if (l === 'L1') { w.now += 61_000; w.sup.quotes.overnight = {}; } };
  await w.run();
  assertEquals([w.fills(), w.last().outcomes.map((o) => o.why)], [[['L1', 'buy', 10.03]], ['price']]);
  assertEquals(w.last().wait_detail!.no_price.map((x) => x.symbol), ['X']);
});

Deno.test('a claim committed by an earlier pass is never filled twice: the raced pass plans again without it', async () => {
  const w = new World().league('L').claim('L', 'A', 'X').claim('L', 'B', 'Y');
  w.sup.trades = { X: trade(70, '14:40:00'), Y: trade(20, '14:40:00') };
  w.before = (_l, attempt) => {
    if (attempt > 1) return;
    w.leagues.L.claims = w.leagues.L.claims.filter((c) => c.symbol !== 'X'); // the other pass filled it
    w.holds('L', 'A', 'X', 70);
  };
  await w.run();
  assertEquals([w.commits[0].reply.ok, w.fills()], [false, [['L', 'buy', 20]]]);
});

Deno.test('the weekly reset lands while a claim waits: the pass answers order_changed and the new order decides', async () => {
  const w = new World().league('L').claim('L', 'A', 'X').claim('L', 'B', 'X');
  w.sup.trades.X = trade(70, '14:59:00');
  w.before = (_l, attempt) => { if (attempt === 1) w.leagues.L.order = ['B', 'C', 'A'].map((user_id, i) => ({ user_id, position: i + 1 })); };
  await w.run();
  assertEquals(w.commits[0].reply, { ok: false, reason: 'order_changed' });
  assertEquals(w.last().outcomes.map((o) => [o.claim_id, o.status]), [['c2', 'won'], ['c1', 'lost']]);
});

Deno.test('a claim that arrives after the read is not read, never "no price", and goes first in the next pass', async () => {
  const w = new World().league('L').claim('L', 'A', 'X');
  w.before = (_l, attempt) => { if (attempt === 1) w.claim('L', 'B', 'ZZ', null, { stage: 'queued', waiting_since: null }); };
  await w.run();
  assertEquals(w.last().wait_detail!.not_read, [{ symbol: 'ZZ', last_read_at: null }]);
  assertEquals(w.last().bad_pass, false);
  await w.at(T('15:01:00')).run();
  assertEquals(w.sup.askedFor('trades/latest'), ['ZZ,X']);
});

// ---- 12, 20: the status -------------------------------------------------------------------------------

Deno.test('a pass whose price read failed ends failed and its claims still wait', async () => {
  const w = new World().league('L').claim('L', 'A', 'X').claim('L', 'B', 'Y');
  w.sup.refuse = () => ({ status: 503 });
  const r = await w.run();
  assertEquals(w.row, ['failed', 'committed 0; deferred 0; failed 0 of 1 due; waiting 2 claims in 1 leagues (price 2, claim ahead 0, own claim 0; oldest since 14:33 UTC); price reads failed: 2 stocks', 0]);
  assertEquals([r.ok, w.leagues.L.claims.length, w.commits.length], [false, 2, 1], 'the pass is still written: it is the heartbeat');
});

Deno.test('a price read that throws is a failed read of every stock, not a failed league', async () => {
  const w = new World().league('L').claim('L', 'A', 'X');
  await w.run({ currentPrices: () => Promise.reject(new Error('boom')) });
  assertEquals([w.last().bad_pass, w.last().wait_detail!.fetch_failed.map((x) => x.symbol), w.row![0]], [true, ['X'], 'failed']);
});

Deno.test('a pass that only waits ends success with work=0 and says how many wait and why; it is never "no claims due"', async () => {
  const w = new World().league('L1').holds('L1', 'A', 'K').claim('L1', 'A', 'X', 'K').claim('L1', 'A', 'Y', 'K').claim('L1', 'B', 'X', null, { waiting_since: T('14:40:00') }).league('L2').claim('L2', 'C', 'Z', null, { waiting_since: T('02:00:03') });
  await w.run();
  assertEquals(w.row, ['success', 'committed 0; deferred 0; failed 0 of 2 due; waiting 4 claims in 2 leagues (price 2, claim ahead 1, own claim 1; oldest since 02:00 UTC)', 0]);
});

Deno.test('a pass that resolves nothing does not replace a same-day failed, nor an earlier "committed N"', async () => {
  const w = new World().league('L').claim('L', 'A', 'X').claim('L', 'B', 'Y');
  w.sup.trades.X = trade(70, '14:40:00');
  await w.run();
  const did = w.status!;
  assert(did.error_message!.startsWith('work=1 committed 1'));
  await w.at(T('15:01:00')).run();
  assertEquals([w.row![2], w.status], [0, did]);
  w.sup.refuse = () => ({ status: 503 });
  await w.at(T('15:02:00')).run();
  const failed = w.status!;
  assertEquals(failed.status, 'failed');
  w.sup.refuse = () => null;
  await w.at(T('15:03:00')).run();
  assertEquals([w.row![0], w.status], ['success', failed]);
});

Deno.test('work counts every claim a pass ends, and none that waits', async () => {
  const w = new World().league('L').holds('L', 'A', 'K').claim('L', 'A', 'X', 'K').claim('L', 'A', 'Y', 'K').claim('L', 'B', 'X').claim('L', 'B', 'Q', 'GONE').claim('L', 'C', 'IX');
  w.sup.trades = { X: trade(70, '14:40:00'), K: trade(50, '14:40:00'), Y: trade(5, '14:40:00') };
  const r = committed((await w.run()).leagues[0]);
  assertEquals([r.won, r.void, r.lost, r.failed, r.waiting.price], [1, 1, 1, 1, 1]);
  assertEquals(w.row![2], 4);
});

Deno.test('a wait-pass fill is not late', async () => {
  const w = new World().league('L').claim('L', 'A', 'X').at(T('19:00:00'));
  w.sup.trades.X = trade(70, '18:59:00');
  const r = committed((await w.run()).leagues[0]);
  assertEquals([r.won, r.late, w.row![0]], [1, false, 'success']);
});

Deno.test("an open pass of the evening that commits 10 minutes after the window's opening is late", async () => {
  for (const [t, late] of [['02:09:59', false], ['02:10:00', true]] as const) {
    const w = new World('extended').league('L', false).claim('L', 'A', 'X').at(T(t));
    assertEquals([committed((await w.run()).leagues[0]).late, w.row![0]], [late, late ? 'failed' : 'success']);
  }
});

Deno.test('an RPC error in a wait pass is a failed league, and the next league still runs', async () => {
  for (const [kind, error] of [['stateError', 'state: 57014'], ['commitError', 'commit: XX000']] as const) {
    const w = new World().league('L1').claim('L1', 'A', 'X').league('L2').claim('L2', 'A', 'X');
    w.sup.trades.X = trade(70, '14:40:00');
    w[kind].add('L1');
    const r = await w.run();
    assertEquals(r.leagues.map((l) => l.result), ['failed', 'committed'], kind);
    assertEquals(r.leagues[0], { league_id: 'L1', result: 'failed', error });
    assertEquals([w.row![0], w.fills()], ['failed', [['L2', 'buy', 70]]]);
  }
});

Deno.test('a state read that throws is that league alone', async () => {
  const w = new World().league('L1').claim('L1', 'A', 'X').league('L2').claim('L2', 'A', 'X');
  w.sup.trades.X = trade(70, '14:40:00');
  const { leagueState } = w.deps();
  const r = await w.run({ leagueState: (id, d) => (id === 'L1' ? Promise.reject(new TypeError('down')) : leagueState(id, d)) });
  assertEquals(r.leagues.map((l) => l.result), ['failed', 'committed']);
});

Deno.test('a commit answering window_closed ends the league as closed, not failed', async () => {
  const w = new World().league('L').claim('L', 'A', 'X');
  w.sup.trades.X = trade(70, '14:40:00');
  w.closed = true;
  const r = await w.run();
  assertEquals([r.leagues, w.commits.length], [[{ league_id: 'L', result: 'closed' }], 1]);
  assertEquals(w.row, ['success', 'committed 0; deferred 0; failed 0 of 1 due', 0]);
});

Deno.test('unread for under 5 minutes: the pass is clean and the run a success; for 5 minutes: the pass is bad and the run failed', async () => {
  for (const [last, bad] of [['14:55:01', false], ['14:55:00', true]] as const) {
    const w = new World().league('L').at(T('15:00:00'));
    const all = Array.from({ length: 21 }, (_, i) => `S${10 + i}`);
    for (const [i, s] of all.entries()) w.claim('L', 'ABC'[i % 3], s);
    // Everyone was left unread by the last pass; S30 the most recently read, so the cap of 20 leaves it out.
    w.leagues.L.detail = { read_at: T('14:59:00'), not_read: all.map((symbol) => ({ symbol, last_read_at: T(symbol === 'S30' ? last : '14:50:00') })) };
    await w.run();
    assertEquals(w.last().wait_detail!.not_read, [{ symbol: 'S30', last_read_at: T(last) }]);
    assertEquals([w.last().bad_pass, w.row![0], w.row![1]!.includes('price reads behind: 1 stocks')], [bad, bad ? 'failed' : 'success', bad]);
  }
});

Deno.test('the open pass comes before the wait passes, and one post does both', async () => {
  const w = new World().league('L1').claim('L1', 'A', 'X').league('L2', false).claim('L2', 'A', 'X').at(T('14:31:00'));
  w.sup.bars.X = [{ t: REGULAR_OPEN, o: 71 }];
  w.sup.trades.X = trade(72, '14:30:55');
  await w.run();
  assertEquals(w.fills(), [['L2', 'buy', 71], ['L1', 'buy', 72]]);
});

Deno.test('an evening opening: the open pass comes before the wait passes there too, whatever league the minute starts from', async () => {
  for (const minute of ['02:01:00', '02:02:00']) {
    const w = new World('extended').league('L1').claim('L1', 'A', 'X').league('L2').claim('L2', 'A', 'X').league('L3', false).claim('L3', 'A', 'X').at(T(minute));
    w.sup.quotes.overnight.X = deepQuote(100, 100.5, T(minute));
    await w.run();
    assertEquals([w.commits.map((c) => c.plan.pass), w.commits[0].league, w.fills().length], [['open', 'wait', 'wait'], 'L3', 3], minute);
  }
});

Deno.test('the wait passes start from the next league each minute, all of them in every pass; a due league still goes first', async () => {
  const w = new World();
  for (const id of ['L1', 'L2', 'L3', 'L4']) w.league(id).claim(id, 'A', 'X');
  const order: string[] = [];
  for (const m of [0, 1, 2, 3, 4]) {
    w.at(T(`15:0${m}:07`)).commits = [];
    await w.run();
    order.push(w.commits.map((c) => c.league).join(' '));
  }
  assertEquals(order.slice(0, 4).map((o) => o.slice(0, 2)).sort(), ['L1', 'L2', 'L3', 'L4'], 'four minutes, four first leagues');
  assertEquals(order[4], order[0]);
  const ring = 'L1 L2 L3 L4 L1 L2 L3 L4';
  assert(order.every((o) => o.length === 11 && ring.includes(o)), order.join(' | '));
  w.league('L5', false).claim('L5', 'A', 'X').sup.bars.X = [{ t: REGULAR_OPEN, o: 71 }];
  for (const m of [5, 6]) {
    w.at(T(`15:0${m}:07`)).commits = [];
    w.leagues.L5.ran = false;
    await w.run();
    assertEquals([w.commits[0].league, w.commits.length], ['L5', 5]);
    w.claim('L5', 'A', 'X');
  }
});

// ---- deps.ts: the replies ------------------------------------------------------------------------------

Deno.test("a claims_run_day reply without the regular session's instants fails the run and guesses no rule", async () => {
  const good = { open: true, session_date: DAY, session_open_at: REGULAR_OPEN, due: ['L'], waiting: ['M'], schedule: 'regular', regular_open_at: REGULAR_OPEN, regular_close_at: REGULAR_CLOSE };
  const day = (data: unknown, error: unknown = null) => makeRunDeps({ rpc: () => Promise.resolve({ data, error }) }, 'k', 's').runDay();
  const read = await day(good);
  assert(read.ok);
  assertEquals([read.value.due, read.value.waiting, read.value.schedule?.schedule], [['L'], ['M'], 'regular']);
  for (const missing of ['regular_open_at', 'regular_close_at', 'schedule', 'waiting', 'due']) assertEquals((await day({ ...good, [missing]: null })).ok, false, missing);
  assertEquals((await day(good, { code: '42883' })).ok, false);
  const closed = await day({ open: false, session_date: null, session_open_at: null, due: [], waiting: [], schedule: 'regular', regular_open_at: null, regular_close_at: null });
  assert(closed.ok && !closed.value.open, 'a closed day has no instants and needs none');
  const w = new World().league('L').claim('L', 'A', 'X');
  await w.run({ runDay: () => day({ ...good, regular_open_at: null }) });
  assertEquals([w.row, w.sup.asked.length, w.commits.length], [['failed', 'run day read failed: no schedule or regular session', undefined], 0, 0]);
});

Deno.test('the saved price: symbols.last_price, and a failed read is no saved price', async () => {
  const asked: unknown[] = [];
  const admin = (reply: unknown) => ({ from: (t: string) => ({ select: (c: string) => ({ in: (k: string, v: string[]) => { asked.push([t, c, k, v]); return Promise.resolve(reply); } }) }) });
  const rows = [{ symbol: 'A', last_price: 12.5 }, { symbol: 'B', last_price: '7.25' }, { symbol: 'C', last_price: null }, { symbol: 'D', last_price: 0 }];
  assertEquals([...await readSavedPrices(admin({ data: rows, error: null }), ['A', 'B', 'C', 'D'])], [['A', 12.5], ['B', 7.25]]);
  assertEquals(asked, [['symbols', 'symbol, last_price', 'symbol', ['A', 'B', 'C', 'D']]]);
  assertEquals((await readSavedPrices(admin({ data: rows, error: { code: '57014' } }), ['A'])).size, 0);
});

/** Tables, answering the reads deps.ts's ledger makes. */
function tables(rows: Record<string, Array<Record<string, unknown>>>, fails: (table: string, columns: string) => boolean = () => false) {
  const from = (t: string) => {
    let got = rows[t] ?? [], error: unknown = null;
    const q = {
      select: (columns: string) => { if (fails(t, columns)) error = { code: '57014' }; return q; }, order: () => q, range: () => q,
      eq: (k: string, v: unknown) => { got = got.filter((r) => r[k] === undefined || r[k] === v); return q; },
      in: (k: string, v: unknown[]) => { got = got.filter((r) => v.includes(r[k])); return q; },
      maybeSingle: () => Promise.resolve({ data: got[0] ?? null, error: null }),
      then: (ok: (r: unknown) => unknown, no: (e: unknown) => unknown) => Promise.resolve(error ? { data: null, error } : { data: got, error, count: got.length }).then(ok, no),
    };
    return q;
  };
  return { from };
}

Deno.test("the ledger's saved prices: read in a budget league, of the stocks claimed; in no other stake mode", async () => {
  const claims = new World().league('L').claim('L', 'A', 'X', 'Y').leagues.L.claims;
  const read = async (stake_mode: string) => {
    const admin = tables({ leagues: [{ ...RICH, id: 'L', stake_mode }], symbols: [{ symbol: 'X', last_price: 12.5, is_draftable: true }, { symbol: 'Y', last_price: 3, is_draftable: true }] });
    const r = await makeRunDeps(admin, 'k', 's').ledger('L', claims);
    assert(r.ok, JSON.stringify(r));
    return r.value.savedPrices && [...r.value.savedPrices];
  };
  assertEquals([await read('budget_cap'), await read('fixed_notional'), await read('price_tiers')], [[['X', 12.5]], undefined, undefined]);
});

Deno.test("the ledger names the categories of a claimant's held stocks that have no recorded slot, so the plan places them", async () => {
  const rows = {
    leagues: [{ ...RICH, id: 'L' }],
    drafts: [{ id: 'd0', user_id: 'A', symbol: 'OLD', entry_price: 10, quantity: 1, pick_number: 1, slot_id: null }, { id: 'd1', user_id: 'A', symbol: 'NEW', entry_price: 10, quantity: 1, pick_number: 2, slot_id: 'any' }],
    league_draft_slots: [{ id: 'any', slot_index: 0, slot_count: 1, price_min: null, price_max: null, category_id: null }, { id: 'tech', slot_index: 1, slot_count: 1, price_min: null, price_max: null, category_id: 'tech' }],
    symbols: ['OLD', 'NEW', 'X'].map((symbol) => ({ symbol, is_draftable: true, last_price: 10, gics_industry: 'Chips' })),
    category_rules: [{ gics_industry: 'Chips', category_id: 'tech' }],
  };
  const claims = new World().league('L').claim('L', 'A', 'X').leagues.L.claims;
  const r = await makeRunDeps(tables(rows), 'k', 's').ledger('L', claims);
  assert(r.ok, JSON.stringify(r));
  const shown = (m?: Map<string, Set<string>>) => m && [...m].map(([s, c]) => [s, [...c]]);
  assertEquals([shown(r.value.heldEligibility), shown(r.value.eligibility)], [[['OLD', ['tech']]], [['X', ['tech']]]]);
  // A failed read of any of them fails the ledger: never an empty set, which would end a claim (plan.ts).
  for (const [table, column] of [['symbol_category_overrides', ''], ['symbols', 'gics_industry'], ['category_rules', '']]) {
    const failed = await makeRunDeps(tables(rows, (t, columns) => t === table && columns.includes(column)), 'k', 's').ledger('L', claims);
    assertEquals(failed, { ok: false, error: 'eligibility: eligibility_fetch_failed' }, table);
  }
});

Deno.test('wait_detail of any shape is read without a throw', async () => {
  const w = new World().league('L').claim('L', 'A', 'X');
  for (const detail of [null, 7, [], { not_read: 'x' }, { not_read: [null, 3, { symbol: 4 }, { symbol: 'X', last_read_at: 9 }] }]) {
    w.leagues.L.detail = detail;
    assertEquals((await w.run()).leagues[0].result, 'committed', JSON.stringify(detail));
  }
});

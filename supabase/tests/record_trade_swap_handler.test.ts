/**
 * record-trade's `swap` action through the REAL index.ts (Deno.serve captured on import,
 * globalThis.fetch replaced by a fake PostgREST + GoTrue + Alpaca: the record_trade_list_preview.test.ts
 * pattern). What is pinned here is the WIRING; the decision and the database side have their own suites
 * (record-trade/swap.test.ts, record_swap.pglite.test.ts).
 *
 *   1. A swap sends ONE record_swap call, as service_role, for the signed-in user, with both prices read
 *      by the server, and answers { ok, trade, sale, slot? }.
 *   2. It passes every gate a buy passes, in the same order: each refusal below is asserted equal to the
 *      BUY's reply in the same world, so the two cannot drift apart. The minute limit is counted once.
 *   3. Every read error fails closed: a 500 (or the market gate's 503), and no write.
 *   4. The market is re-checked right before the write.
 *   5. A buy and a sell answer, and ask the database, exactly as before the swap existed (literals).
 *      The preview's replies are pinned in record_trade_list_preview.test.ts.
 *
 * Every token is fabricated.
 * Run: deno test --frozen --allow-read --allow-env supabase/tests/record_trade_swap_handler.test.ts
 */
import { assert, assertEquals } from 'jsr:@std/assert';

const URL_ = 'http://stub.supabase.test';
const PUBLISHABLE = 'sb_publishable_test-not-a-secret';
const SECRET = 'sb_secret_test-not-a-secret';
const U = '00000000-0000-4000-8000-0000000000aa';
const RIVAL = '00000000-0000-4000-8000-0000000000cc';
const L = '00000000-0000-4000-8000-0000000000bb';
const TECH = '00000000-0000-4000-8000-00000000c001';
const b64url = (o: unknown) => btoa(JSON.stringify(o)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
const JWT = `${b64url({ alg: 'ES256', typ: 'JWT' })}.${b64url({ sub: U, role: 'authenticated' })}.issued-by-the-fake-gotrue`;
const ENV: Record<string, string> = {
  SUPABASE_URL: URL_, SB_PUBLISHABLE_KEY: PUBLISHABLE, SB_SECRET_KEY_INTERNAL: SECRET,
  ALPACA_API_KEY: 'test-alpaca-id', ALPACA_API_SECRET: 'test-alpaca-secret',
};

type Json = Record<string, unknown>;
interface World {
  league: Json | null;
  drafts: Json[];
  trades: Json[];
  slots: Json[];
  matchups: Json[];
  /** Alpaca's latest trade; null = Alpaca refuses the symbol (403) at every stage. */
  quotes: Record<string, number | null>;
  undraftable: string[];
  /** symbol -> its category (through an override row). */
  categories: Record<string, string>;
  window: 'open' | 'closed' | 'error' | 'unknown';
  hold: boolean;
  /** claims_trade_hold's `waiting`: a claim that waits for a price is ahead of the buy or the sale. */
  waiting?: 'buy' | 'sale';
  /** The caller's watchlist in the league (get_league_watchlist). */
  saved?: string[];
  member: boolean;
  limited: boolean;
  /** PostgREST answers these tables or rpcs with an error. */
  broken: string[];
  /** record_swap's answers, in order (the last one repeats). */
  swap: Array<{ status?: number; body: unknown }>;
  /** Runs when record_swap is called: what moved in the meantime. */
  onSwap?: (w: World) => void;
  /** The wall clock the request starts at (absent: the real one). */
  now?: string;
  /** The clock jumps this far once a price has been fetched. */
  jumpMs: number;
  /** The schedule trading_window_status names (prod today: `regular`). */
  schedule?: string;
  /** Price spec: per-request Alpaca answers by symbol, endpoint and feed (`n`: this symbol's request count). Absent: `quotes`. */
  vendor?: (symbol: string, endpoint: string, feed: string | null, n: number) => { status: number; body: unknown };
}
const NVDA_HI = { id: 'd1', user_id: U, symbol: 'NVDA', entry_price: 900, quantity: 1, pick_number: 1, slot_id: null };
const TSLA = { id: 'd2', user_id: RIVAL, symbol: 'TSLA', entry_price: 100, quantity: 1, pick_number: 2, slot_id: null };
const DONE = { body: { ok: true, trade: { id: 'b1', action: 'buy' }, sale: { id: 's1', action: 'sell' } } };

/** A budget league: the caller holds NVDA (bought at $900 of $1,000) and is full; AAPL is $150, NVDA now $950. */
const world = (over: Partial<World> = {}): World => ({
  league: {
    id: L, num_rounds: 1, draft_status: 'completed', season_status: 'active', stake_mode: 'budget_cap',
    budget_amount: 1000, notional_per_slot: null, allow_undraftable: false,
  },
  drafts: [NVDA_HI, TSLA], trades: [], slots: [], matchups: [],
  quotes: { AAPL: 150.004, NVDA: 950.126, TSLA: 100 },
  undraftable: [], categories: {}, window: 'open', hold: false, member: true, limited: false, broken: [],
  swap: [DONE], jumpMs: 0, ...over,
});

interface Seen { method: string; path: string; apikey: string | null; authorization: string | null; args?: Json }

function install(w: World, seen: Seen[]): () => void {
  const original = globalThis.fetch;
  const RealDate = globalThis.Date;
  const base = w.now ? RealDate.parse(w.now) - RealDate.now() : 0;
  let shift = base;
  // deno-lint-ignore no-explicit-any
  (globalThis as any).Date = class extends RealDate {
    // deno-lint-ignore no-explicit-any
    constructor(...a: any[]) {
      // deno-lint-ignore no-explicit-any
      super(...((a.length ? a : [RealDate.now() + shift]) as [any]));
    }
    static override now() {
      return RealDate.now() + shift;
    }
  };
  const json = (b: unknown, status = 200, h: Record<string, string> = {}) =>
    new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json', ...h } });
  const list = (rows: Json[]) => json(rows, 200, { 'content-range': rows.length ? `0-${rows.length - 1}/${rows.length}` : '*/0' });
  let swaps = 0;
  const vendorCalls: Record<string, number> = {};
  globalThis.fetch = (async (input: Request | URL | string, init?: RequestInit) => {
    const req = input instanceof Request ? input : new Request(String(input), init);
    const url = new URL(req.url);
    const note = (path: string): Seen => {
      const s: Seen = { method: req.method, path, apikey: req.headers.get('apikey'), authorization: req.headers.get('Authorization') };
      seen.push(s);
      return s;
    };
    if (url.hostname === 'data.alpaca.markets') {
      const symbol = url.pathname.split('/')[3];
      note(`alpaca/${symbol}`);
      shift = base + w.jumpMs;
      if (w.vendor) {
        const n = (vendorCalls[symbol] = (vendorCalls[symbol] ?? 0) + 1);
        const a = w.vendor(symbol, url.pathname.split('/').slice(4).join('/'), url.searchParams.get('feed'), n);
        note(`alpaca/${symbol}/${url.pathname.split('/').slice(4).join('/')}?${url.searchParams.get('feed')}`);
        return json(a.body, a.status);
      }
      const p = w.quotes[symbol];
      return p == null ? json({ message: 'vendor-detail: subscription does not permit' }, 403) : json({ trade: { p } });
    }
    if (url.pathname === '/auth/v1/user') {
      return req.headers.get('Authorization') === `Bearer ${JWT}`
        ? json({ id: U, aud: 'authenticated', role: 'authenticated' })
        : json({ code: 403, error_code: 'bad_jwt', msg: 'invalid JWT' }, 403);
    }
    const path = url.pathname.replace(/^\/rest\/v1\//, '');
    const s = note(path);
    if (path.startsWith('rpc/')) s.args = await req.json().catch(() => ({})) as Json;
    if (w.broken.includes(path)) return json({ code: 'XX000', message: 'boom: internal detail' }, 500);
    const q = url.searchParams;
    const single = (req.headers.get('accept') ?? '').includes('vnd.pgrst.object');
    const one = (row: Json | null) => json(single ? row : row ? [row] : []);
    const symbol = (q.get('symbol') ?? '').replace(/^eq\./, '');
    switch (path) {
      case 'rpc/check_and_bump_rate_limit': return json(!w.limited);
      case 'rpc/trading_window_status': {
        if (w.window === 'error') return json({ code: 'XX000', message: 'boom' }, 500);
        const at = RealDate.parse(String(s.args!.p_now));
        const none = { session_open_at: null, session_close_at: null, next_open_at: null, trading_day: null, schedule: w.schedule ?? 'regular' };
        if (w.window === 'unknown') return json([{ ...none, status: 'unknown', reason: 'no_coverage' }]);
        if (w.window === 'closed') return json([{ ...none, status: 'closed', reason: 'weekend', next_open_at: '2026-12-21T14:30:00+00:00' }]);
        return json([{
          status: 'open', reason: 'regular_session', next_open_at: null, trading_day: '2026-12-17', schedule: w.schedule ?? 'regular',
          session_open_at: new RealDate(at - 3_600_000).toISOString(), session_close_at: new RealDate(at + 3_600_000).toISOString(),
        }]);
      }
      case 'rpc/get_league_watchlist': return json((w.saved ?? []).map((x) => ({ symbol: x })));
      case 'rpc/claims_trade_hold': return json({ hold: w.hold, waiting: w.waiting ?? null });
      case 'rpc/record_trade_atomic':
        return json({ ok: true, trade: { id: 'new-trade', symbol: s.args!.p_symbol, action: s.args!.p_action, price: s.args!.p_price } });
      case 'rpc/record_swap': {
        const a = w.swap[Math.min(swaps++, w.swap.length - 1)];
        w.onSwap?.(w);
        return json(a.body, a.status ?? 200);
      }
      case 'leagues': return one(w.league);
      case 'league_members': return one(w.member ? { user_id: U } : null);
      case 'matchups': return list(w.matchups);
      case 'drafts': return list(w.drafts);
      case 'trades': return list(w.trades);
      case 'league_draft_slots': return list(w.slots);
      case 'symbols':
        // The list preview's gate asks for several at once (`in.(...)`); everything else names one.
        if ((q.get('symbol') ?? '').startsWith('in.')) {
          return list(q.get('symbol')!.slice(4, -1).split(',').map((x) => x.replaceAll('"', '')).map((x) => ({ symbol: x, is_draftable: !w.undraftable.includes(x) })));
        }
        return one({ symbol, is_draftable: !w.undraftable.includes(symbol), gics_industry: null });
      case 'symbol_category_overrides': return list(w.categories[symbol] ? [{ symbol, category_id: w.categories[symbol] }] : []);
      case 'category_rules': return one(null);
      // The trading day's regular session (price spec section 4). 12-17's is long past whenever this runs.
      case 'market_calendar': return list([{ session_date: '2026-12-17', open_et: '09:30:00', close_et: '16:00:00' }]);
    }
    return json({ code: 'PGRST205', message: `unexpected ${path}` }, 404);
  }) as typeof fetch;
  return () => {
    globalThis.fetch = original;
    globalThis.Date = RealDate;
  };
}

type Handler = (req: Request) => Promise<Response>;
let handler: Handler | undefined;
async function load(): Promise<Handler> {
  if (handler) return handler;
  const original = Deno.serve;
  // deno-lint-ignore no-explicit-any
  (Deno as any).serve = (h: Handler) => { handler = h; return {}; };
  try {
    await import(new URL('../functions/record-trade/index.ts', import.meta.url).href);
  } finally {
    Deno.serve = original;
  }
  assert(handler, 'record-trade/index.ts did not call Deno.serve');
  return handler;
}

interface Result { status: number; text: string; body: Json; seen: Seen[]; logs: string }
async function call(w: World, body: unknown, token = JWT): Promise<Result> {
  for (const [k, v] of Object.entries(ENV)) Deno.env.set(k, v);
  const h = await load();
  const seen: Seen[] = [];
  const logs: string[] = [];
  const o = { log: console.log, error: console.error, warn: console.warn };
  console.log = console.error = console.warn = (...a: unknown[]) => { logs.push(a.map(String).join(' ')); };
  const restore = install(w, seen);
  try {
    const res = await h(new Request('http://localhost/fn', {
      method: 'POST',
      headers: { 'content-type': 'application/json', apikey: PUBLISHABLE, Authorization: `Bearer ${token}`, 'x-forwarded-for': '203.0.113.7' },
      body: JSON.stringify(body),
    }));
    const text = await res.text();
    return { status: res.status, text, body: JSON.parse(text), seen, logs: logs.join('\n') };
  } finally {
    restore();
    Object.assign(console, o);
  }
}
const SWAP = { action: 'swap', league_id: L, symbol: 'aapl', sell_symbol: ' nvda ' };
const BUY = { action: 'buy', league_id: L, symbol: 'AAPL' };
const paths = (r: Result) => r.seen.map((s) => s.path);
const writes = (r: Result) => paths(r).filter((p) => p === 'rpc/record_swap' || p === 'rpc/record_trade_atomic');
const opts = { sanitizeResources: false, sanitizeOps: false };

// ---- 1. the swap itself ------------------------------------------------------------------------
Deno.test({ name: 'swap: one record_swap call for the signed-in user, at prices the server read; answers both rows', ...opts, async fn() {
  // Whatever price, quantity, user or sale the client adds is ignored.
  const r = await call(world(), { ...SWAP, price: 1, sell_price: 9999, quantity: 50, user_id: RIVAL, sold_trade_id: 'x' });
  assertEquals(r.status, 200);
  assertEquals(r.body, { ok: true, trade: { id: 'b1', action: 'buy' }, sale: { id: 's1', action: 'sell' } });
  const sent = r.seen.filter((s) => s.path === 'rpc/record_swap');
  assertEquals(writes(r), ['rpc/record_swap'], 'one write, and never record_trade_atomic directly');
  assertEquals(sent[0].apikey, SECRET);
  assertEquals(sent[0].args, {
    p_league_id: L, p_user_id: U,
    p_sell_symbol: 'NVDA', p_sell_quantity: 1, p_sell_price: 950.13, p_sell_total_value: 950.13,
    p_buy_symbol: 'AAPL', p_buy_quantity: 1, p_buy_price: 150, p_buy_total_value: 150, p_buy_slot_id: null,
    p_seen_trade_ids: [], p_seen_draft_ids: ['d1', 'd2'],
    p_rules: { stake_mode: 'budget_cap', budget_amount: 1000, notional_per_slot: null, num_rounds: 1, allow_undraftable: false },
    p_slots: [],
  });
  assertEquals(paths(r).filter((p) => p.startsWith('alpaca/')).sort(), ['alpaca/AAPL', 'alpaca/NVDA']);
}});

Deno.test({ name: 'swap: the minute limit is counted once (one bump per person, one per address), as for a buy', ...opts, async fn() {
  const bumps = (r: Result) => r.seen.filter((s) => s.path === 'rpc/check_and_bump_rate_limit').map((s) => [s.args!.p_bucket, s.args!.p_subject, s.args!.p_limit]);
  const swap = bumps(await call(world(), SWAP));
  assertEquals(swap, [['record-trade', `user:${U}`, 30], ['record-trade', 'ip:203.0.113.7', 60]]);
  assertEquals(swap, bumps(await call(world({ drafts: [TSLA] }), BUY)));
}});

Deno.test({ name: 'swap: a category league judges the bought stock\'s own category, and answers the slot', ...opts, async fn() {
  const CAT = { id: 's-cat', slot_index: 0, slot_count: 1, price_min: null, price_max: null, category_id: TECH };
  const base = { slots: [CAT], drafts: [{ ...NVDA_HI, slot_id: 's-cat' }], league: { ...world().league, stake_mode: 'price_tiers' } };
  const fits = await call(world({ ...base, categories: { AAPL: TECH } }), SWAP);
  assertEquals((fits.body.slot as Json).slot_id, 's-cat');
  const not = await call(world(base), SWAP);
  assertEquals([not.body.reason, (not.body.open_slots as Json[]).length, writes(not)], ['no_eligible_slot', 1, []]);
}});

Deno.test({ name: 'swap: someone buys the stock first: re-read, then symbol_owned; nothing more is sent', ...opts, async fn() {
  const r = await call(world({
    swap: [{ body: { ok: false, reason: 'ledger_changed', changed: 'trades' } }],
    onSwap: (w) => { w.trades = [{ id: 't9', user_id: RIVAL, symbol: 'AAPL', action: 'buy', quantity: 1, price: 150, total_value: 150, created_at: '2026-12-17T15:00:00Z', funded_by_trade_id: null, slot_id: null }]; },
  }), SWAP);
  assertEquals([r.status, r.body, writes(r).length], [200, { ok: false, reason: 'symbol_owned' }, 1]);
}});

// ---- 2. the gates, each with the buy's own reply -------------------------------------------------
Deno.test({ name: 'swap: every gate refuses it as it refuses a buy, with no price read and no write', ...opts, async fn() {
  const lg = world().league!;
  const over = [{ week_end: '2026-12-01T21:00:00Z', is_playoff: true }];
  const gates: Array<[string, Partial<World>, number, string, string?]> = [
    ['signed out', {}, 401, 'not_authenticated', 'not-a-token'],
    ['over the minute limit', { limited: true }, 429, 'rate_limited'],
    ['market closed', { window: 'closed' }, 200, 'market_closed'],
    ['calendar error', { window: 'error' }, 503, 'calendar_unavailable'],
    ['calendar unknown', { window: 'unknown' }, 503, 'calendar_unavailable'],
    ['no such league', { league: null }, 404, 'league_not_found'],
    ['draft not done', { league: { ...lg, draft_status: 'in_progress' } }, 200, 'draft_not_completed'],
    ['season completed', { league: { ...lg, season_status: 'completed' } }, 200, 'season_completed'],
    ['season over by date', { matchups: over }, 200, 'season_completed'],
    ['not a member', { member: false }, 403, 'not_a_member'],
    ['claims being processed', { hold: true }, 200, 'claims_processing'],
  ];
  for (const [name, o, status, reason, token] of gates) {
    const swap = await call(world(o), SWAP, token);
    const buy = await call(world(o), BUY, token);
    assertEquals([swap.status, swap.body.reason], [status, reason], name);
    assertEquals([swap.status, swap.text], [buy.status, buy.text], `${name}: the buy's own reply`);
    assertEquals(paths(swap), paths(buy), `${name}: the same reads in the same order`);
    assertEquals([writes(swap), paths(swap).filter((p) => p.startsWith('alpaca/'))], [[], []], name);
  }
}});

Deno.test({ name: 'swap: a malformed request is a 400 before any league read; the market gate still answers first', ...opts, async fn() {
  for (const body of [
    { action: 'swap', league_id: L }, { ...SWAP, sell_symbol: undefined }, { ...SWAP, symbol: '' }, { ...SWAP, sell_symbol: 'AAPL' },
    { ...SWAP, sell_symbol: ['NVDA'] }, { ...SWAP, league_id: '' }, { ...SWAP, action: 'Swap' },
  ]) {
    const r = await call(world(), body);
    assertEquals([r.status, r.body], [400, { ok: false, reason: 'bad_request' }], JSON.stringify(body));
    assertEquals(paths(r).filter((p) => !p.startsWith('rpc/')), [], 'no table read');
  }
  assertEquals((await call(world({ window: 'closed' }), { action: 'swap' })).body.reason, 'market_closed');
}});

Deno.test({ name: 'swap: not_draftable, not_owned and no_price, each with nothing written', ...opts, async fn() {
  const nd = await call(world({ undraftable: ['AAPL'] }), SWAP);
  assertEquals([nd.status, nd.body, writes(nd)], [200, { ok: false, reason: 'not_draftable' }, []]);
  const soldOut = await call(world({ undraftable: ['NVDA'] }), SWAP);
  assertEquals(soldOut.body.ok, true, 'a holding that stopped being draftable can always be sold');

  const no = await call(world(), { ...SWAP, sell_symbol: 'TSLA' });
  assertEquals([no.status, no.body, writes(no)], [200, { ok: false, reason: 'not_owned' }, []]);
  assertEquals(paths(no).filter((p) => p.startsWith('alpaca/')), [], 'no price is fetched for it');

  for (const missing of ['AAPL', 'NVDA']) {
    const np = await call(world({ quotes: { ...world().quotes, [missing]: null } }), SWAP);
    assertEquals([np.status, np.text, writes(np)], [200, JSON.stringify({ ok: false, reason: 'no_price', symbol: missing }), []]);
    assert(np.logs.includes('no_price') && np.logs.includes('403'), 'the vendor detail is logged');
  }
}});

// ---- 3. read errors fail closed ------------------------------------------------------------------
Deno.test({ name: 'swap: any read error is a 500 with no detail, and nothing is written', ...opts, async fn() {
  const cat = { slots: [{ id: 's-cat', slot_index: 0, slot_count: 1, price_min: null, price_max: null, category_id: TECH }] };
  for (const [table, o] of [
    ['leagues', {}], ['matchups', {}], ['league_members', {}], ['drafts', {}], ['trades', {}], ['league_draft_slots', {}],
    ['symbols', {}], ['symbol_category_overrides', cat],
  ] as Array<[string, Partial<World>]>) {
    const r = await call(world({ ...o, broken: [table] }), SWAP);
    assertEquals([r.status, r.body, writes(r)], [500, { ok: false, reason: 'unhandled' }, []], table);
  }
}});

Deno.test({ name: 'swap: a database error from record_swap is a 500 with no detail, never a success', ...opts, async fn() {
  const r = await call(world({ broken: ['rpc/record_swap'] }), SWAP);
  assertEquals([r.status, r.body, writes(r).length], [500, { ok: false, reason: 'unhandled' }, 1]);
  assert(r.logs.includes('XX000'), 'the code is logged');
}});

// ---- 4. the market closes while it works -----------------------------------------------------------
Deno.test({ name: 'swap: the market closes while the prices are read: refused, nothing written', ...opts, async fn() {
  const r = await call(world({ jumpMs: 2 * 3_600_000 }), SWAP);
  assertEquals([r.status, r.body.reason, writes(r)], [200, 'market_closed', []]);
  assertEquals(paths(r).filter((p) => p === 'rpc/trading_window_status').length, 1, 'on the window already read');
}});

// ---- 5. a buy and a sell are what they were ---------------------------------------------------------
Deno.test({ name: 'a buy and a sell: reply, reads and write exactly as before the swap', ...opts, async fn() {
  const GATE = ['rpc/check_and_bump_rate_limit', 'rpc/check_and_bump_rate_limit', 'rpc/trading_window_status', 'leagues', 'matchups', 'league_members', 'rpc/claims_trade_hold'];
  const buy = await call(world({ drafts: [TSLA] }), BUY);
  assertEquals(buy.text, '{"ok":true,"trade":{"id":"new-trade","symbol":"AAPL","action":"buy","price":150},"price_source":"trade.p"}');
  assertEquals(paths(buy), [...GATE, 'drafts', 'trades', 'league_draft_slots', 'alpaca/AAPL', 'symbols', 'rpc/record_trade_atomic']);
  assertEquals(buy.seen.at(-1)!.args, {
    p_league_id: L, p_user_id: U, p_symbol: 'AAPL', p_action: 'buy', p_quantity: 1, p_price: 150, p_total_value: 150,
    p_funded_by_trade_id: null, p_seen_trade_ids: [], p_seen_draft_ids: ['d2'],
    p_rules: { stake_mode: 'budget_cap', budget_amount: 1000, notional_per_slot: null, num_rounds: 1, allow_undraftable: false },
    p_slots: [], p_slot_id: null,
  });
  // A buy or a sell that names a sell_symbol is still just that buy or sell.
  const sell = await call(world(), { action: 'sell', league_id: L, symbol: 'nvda', sell_symbol: 'AAPL' });
  assertEquals(sell.text, '{"ok":true,"trade":{"id":"new-trade","symbol":"NVDA","action":"sell","price":950.13},"price_source":"trade.p"}');
  assertEquals(paths(sell), [...GATE, 'drafts', 'trades', 'alpaca/NVDA', 'rpc/record_trade_atomic']);
  assertEquals(sell.seen.at(-1)!.args, {
    p_league_id: L, p_user_id: U, p_symbol: 'NVDA', p_action: 'sell', p_quantity: 1, p_price: 950.13, p_total_value: 950.13,
    p_funded_by_trade_id: null, p_seen_trade_ids: [], p_seen_draft_ids: ['d1', 'd2'], p_rules: null, p_slots: null, p_slot_id: null,
  });
  const full = await call(world(), BUY);
  assertEquals(full.text, '{"ok":false,"reason":"roster_full"}', 'no room is still no room for a plain buy');
}});

// The call site: which leg of the request reaches claims_trade_hold as the buy and which as the sale
// (a sale sent as the buy leg would refuse the wrong trades and let the claimant sell a locked stock).
Deno.test({ name: 'claims block: each trade sends its own legs and user, and a refusal writes nothing', ...opts, async fn() {
  const cases: Array<[unknown, string | null, string | null]> = [
    [BUY, 'AAPL', null],
    [{ action: 'sell', league_id: L, symbol: 'nvda', sell_symbol: 'AAPL' }, null, 'NVDA'],
    [SWAP, 'AAPL', 'NVDA'],
  ];
  for (const [body, buy, sell] of cases) {
    const r = await call(world({ waiting: 'sale' }), body);
    assertEquals([r.status, r.body], [200, { ok: false, reason: 'claim_locked' }]);
    assertEquals(r.seen.find((x) => x.path === 'rpc/claims_trade_hold')!.args, { p_league_id: L, p_user_id: U, p_buy_symbol: buy, p_sell_symbol: sell });
    assertEquals([writes(r), paths(r).filter((p) => p.startsWith('alpaca/'))], [[], []]);
  }
}});

// ---- 6. the price state (price spec sections 4 and 5) with another schedule in force -------------
// The window is open and it is outside the trading day's regular hours, so the state comes from the data:
// a live two-sided quote fills; a stock with none waits (no_live_price) and nothing is written.
const fresh = () => new Date().toISOString();
const twoSided = (bid: number, ask: number, t = fresh()) => ({ status: 200, body: { quote: { bp: bid, bs: 100, ap: ask, as: 100, t } } });
const lastTrade = (p: number, t: string) => ({ status: 200, body: { trade: { p, t } } });
const NONE = { status: 404, body: { message: 'no trade found' } };
const HOURS_AGO = '2026-12-17T21:00:00Z';
/** AAPL live at 150.00 x 150.02 on `overnight`; NVDA has only an old trade; everything else empty. */
const vendor = (opts: { aaplGoesStaleAt?: number; aaplMovesAt?: number } = {}) => (symbol: string, endpoint: string, feed: string | null, n: number) => {
  if (endpoint === 'quotes/latest') {
    if (symbol === 'AAPL' && feed === 'overnight') {
      if (opts.aaplGoesStaleAt && n >= opts.aaplGoesStaleAt) return twoSided(150, 150.02, HOURS_AGO);
      if (opts.aaplMovesAt && n >= opts.aaplMovesAt) return twoSided(150.5, 150.52);
      return twoSided(150, 150.02);
    }
    return NONE;
  }
  if (endpoint === 'trades/latest') return feed === 'iex' ? lastTrade(symbol === 'NVDA' ? 949.5 : 149.9, HOURS_AGO) : NONE;
  if (endpoint === 'trades') return { status: 200, body: { trades: [] } };
  return { status: 200, body: { bars: [] } };
};
const EXTENDED = (over: Partial<World> = {}) => world({ schedule: 'extended', vendor: vendor(), ...over });

Deno.test({ name: 'price state: a live quote outside the regular hours fills at its midpoint, read again right before the write', ...opts, async fn() {
  const buy = await call(EXTENDED({ drafts: [TSLA] }), BUY);
  assertEquals(buy.text, '{"ok":true,"trade":{"id":"new-trade","symbol":"AAPL","action":"buy","price":150.01},"price_source":"overnight.quote.mid"}');
  assertEquals(writes(buy), ['rpc/record_trade_atomic']);
  assertEquals(paths(buy).filter((p) => p === 'alpaca/AAPL/quotes/latest?overnight').length, 2, 'read, then read again before the write');
  assert(!paths(buy).some((p) => /\/(latest)\?(sip|boats)$/.test(p)), 'never a sip or boats latest endpoint');
}});

Deno.test({ name: 'price state: the quote MOVES between the first read and the re-read: the buy fills at the RE-READ price (security F1)', ...opts, async fn() {
  const buy = await call(EXTENDED({ drafts: [TSLA], vendor: vendor({ aaplMovesAt: 2 }) }), BUY);
  assertEquals(buy.text, '{"ok":true,"trade":{"id":"new-trade","symbol":"AAPL","action":"buy","price":150.51},"price_source":"overnight.quote.mid"}');
  assertEquals(buy.seen.at(-1)!.args!.p_price, 150.51);
}});

Deno.test({ name: 'price state: a WAITING stock is 200 no_live_price naming it, with its last trade time; nothing is written', ...opts, async fn() {
  const sell = await call(EXTENDED(), { action: 'sell', league_id: L, symbol: 'NVDA' });
  assertEquals([sell.status, sell.body, writes(sell)], [200, { ok: false, reason: 'no_live_price', symbol: 'NVDA', last_trade_at: '2026-12-17T21:00:00.000Z' }, []]);
  const swap = await call(EXTENDED(), SWAP);
  assertEquals([swap.status, swap.body, writes(swap)], [200, { ok: false, reason: 'no_live_price', symbol: 'NVDA', last_trade_at: '2026-12-17T21:00:00.000Z' }, []]);
}});

Deno.test({ name: 'price state: live at the first read, waiting at the re-read right before the write: no_live_price, nothing written', ...opts, async fn() {
  const buy = await call(EXTENDED({ drafts: [TSLA], vendor: vendor({ aaplGoesStaleAt: 2 }) }), BUY);
  assertEquals([buy.status, buy.body.reason, buy.body.symbol, writes(buy)], [200, 'no_live_price', 'AAPL', []]);
}});

Deno.test({ name: 'price state: a preview naming a stock carries price_state outside `regular`, and never fills', ...opts, async fn() {
  const p = await call(EXTENDED(), { action: 'preview', league_id: L, symbol: 'NVDA' });
  assertEquals(p.body.price_state, { state: 'waiting', as_of: '2026-12-17T21:00:00.000Z', tradable: false });
  assertEquals(writes(p), []);
  const live = await call(EXTENDED(), { action: 'preview', league_id: L, symbol: 'AAPL' });
  assertEquals((live.body.price_state as Json).state, 'from_quotes');
  // Under `regular` the preview body is the old one: no price_state, no vendor call.
  const reg = await call(world(), { action: 'preview', league_id: L, symbol: 'AAPL' });
  assert(!('price_state' in reg.body));
  assertEquals(paths(reg).filter((x) => x.startsWith('alpaca/')), []);
}});

// ---- 7. a claim waiting for a price (claims-hold.ts) ---------------------------------------------
// The claim must not be visible through any refusal: answered early, a swap of a stock the caller does
// not hold, or a buy with a full roster, would tell anyone for free whether a stock is claimed.

/** Every symbol of `quotes` live with a two-sided quote; a null one has nothing anywhere. */
const liveFrom = (quotes: World['quotes'], staleFrom = Infinity, at?: string) => (symbol: string, endpoint: string, _feed: string | null, n: number) => {
  const p = quotes[symbol];
  if (p == null) return { status: 403, body: { message: 'subscription does not permit' } };
  if (endpoint === 'quotes/latest') return twoSided(p - 0.01, p + 0.01, n >= staleFrom ? HOURS_AGO : at ?? fresh());
  if (endpoint === 'trades/latest') return lastTrade(p, HOURS_AGO);
  if (endpoint === 'trades') return { status: 200, body: { trades: [] } };
  return { status: 200, body: { bars: [] } };
};
const UNDER = ['regular', 'extended'] as const;
const underRule = (schedule: typeof UNDER[number], over: Partial<World>, staleFrom?: number): World => {
  const w = world(over);
  return schedule === 'regular' ? w : { ...w, schedule, vendor: liveFrom(w.quotes, staleFrom) };
};
const reasonOf = (r: Result) => r.body.ok === true ? 'ok' : r.body.reason;

Deno.test({ name: 'claims block: every refusal of a buy or a swap is byte for byte the unclaimed stock\'s own', ...opts, async fn() {
  const MSFT = { id: 'd3', user_id: U, symbol: 'MSFT', entry_price: 10, quantity: 1, pick_number: 3, slot_id: null };
  const CAT = { id: 's-cat', slot_index: 0, slot_count: 1, price_min: null, price_max: null, category_id: TECH };
  const fixed = { ...world().league!, stake_mode: 'fixed_notional', notional_per_slot: 1000 };
  const sold = { ...world().quotes };
  const cases: Array<[string, Partial<World>, unknown, string]> = [
    ['not owned', {}, { ...SWAP, sell_symbol: 'TSLA' }, 'not_owned'],
    ['not draftable, buy', { drafts: [TSLA], undraftable: ['AAPL'] }, BUY, 'not_draftable'],
    ['not draftable, swap', { undraftable: ['AAPL'] }, SWAP, 'not_draftable'],
    ['roster full, buy', {}, BUY, 'roster_full'],
    ['roster full, swap', { drafts: [NVDA_HI, TSLA, MSFT] }, SWAP, 'roster_full'],
    ['no slot, buy', { slots: [CAT], drafts: [TSLA], league: { ...world().league, stake_mode: 'price_tiers' } }, BUY, 'no_eligible_slot'],
    ['no slot, swap', { slots: [CAT], drafts: [{ ...NVDA_HI, slot_id: 's-cat' }], league: { ...world().league, stake_mode: 'price_tiers' } }, SWAP, 'no_eligible_slot'],
    ['over budget, buy', { drafts: [TSLA], quotes: { ...sold, AAPL: 5000 } }, BUY, 'over_budget'],
    ['over budget, swap', { quotes: { ...sold, AAPL: 5000 } }, SWAP, 'over_budget'],
    ['no proceeds', { league: fixed, drafts: [TSLA] }, BUY, 'no_proceeds'],
    ['proceeds unavailable', { league: fixed, drafts: [TSLA] }, { ...BUY, sold_trade_id: 'nope' }, 'proceeds_unavailable'],
    ['symbol owned, buy', {}, { ...BUY, symbol: 'TSLA' }, 'symbol_owned'],
    ['symbol owned, swap', {}, { ...SWAP, symbol: 'TSLA' }, 'symbol_owned'],
    ['market closed at the gate, buy', { window: 'closed' }, BUY, 'market_closed'],
    ['market closed while pricing, buy', { drafts: [TSLA], jumpMs: 2 * 3_600_000 }, BUY, 'market_closed'],
    ['market closed while pricing, swap', { jumpMs: 2 * 3_600_000 }, SWAP, 'market_closed'],
    ['no price, buy', { drafts: [TSLA], quotes: { ...sold, AAPL: null } }, BUY, 'no_price'],
    ['no price, swap', { quotes: { ...sold, AAPL: null } }, SWAP, 'no_price'],
    ['no price for the sale', { quotes: { ...sold, NVDA: null } }, SWAP, 'no_price'],
    ['claims being processed', { hold: true }, SWAP, 'claims_processing'],
  ];
  for (const schedule of UNDER) {
    for (const [name, over, body, reason] of cases) {
      const why = `${schedule}: ${name}`;
      const free = await call(underRule(schedule, over), body);
      const claimed = await call(underRule(schedule, { ...over, waiting: 'buy' }), body);
      // Under extended a stock with no data may answer as waiting; what matters is that the two agree.
      if (!(schedule === 'extended' && reason === 'no_price')) assertEquals(reasonOf(free), reason, why);
      assert(reasonOf(free) !== 'ok', why);
      assertEquals([claimed.status, claimed.text], [free.status, free.text], why);
      assertEquals([writes(claimed), writes(free)], [[], []], why);
    }
  }
  // The price gone at the re-read right before the write (only a schedule that re-reads).
  for (const [body, over] of [[BUY, { drafts: [TSLA] }], [SWAP, {}]] as Array<[unknown, Partial<World>]>) {
    const free = await call(underRule('extended', over, 2), body);
    const claimed = await call(underRule('extended', { ...over, waiting: 'buy' }, 2), body);
    assertEquals(reasonOf(free), 'no_live_price');
    assertEquals([claimed.status, claimed.text, writes(claimed)], [free.status, free.text, []]);
  }
}});

Deno.test({ name: 'claims block: an otherwise valid buy and swap are refused with no write, as a stock with no price under that rule', ...opts, async fn() {
  for (const schedule of UNDER) {
    for (const [body, over] of [[BUY, { drafts: [TSLA] }], [SWAP, {}]] as Array<[unknown, Partial<World>]>) {
      const free = await call(underRule(schedule, over), body);
      assertEquals([reasonOf(free), writes(free).length], ['ok', 1], `${schedule}: the control trade goes through`);
      const r = await call(underRule(schedule, { ...over, waiting: 'buy' }), body);
      assertEquals(writes(r), [], schedule);
      assertEquals([r.status, r.body], [200, schedule === 'regular'
        ? { ok: false, reason: 'no_price', symbol: 'AAPL' }
        : { ok: false, reason: 'no_live_price', symbol: 'AAPL', last_trade_at: null }], schedule);
      // Everything a buy reads was read first: the claim is answered in place of the write.
      assertEquals(paths(r), paths(free).filter((p) => p !== 'rpc/record_swap' && p !== 'rpc/record_trade_atomic'), schedule);
      assert(!/claim/i.test(r.logs), 'the log names no claim');
    }
  }
}});

// A preview is free, so it must never show the block: single, list and price_state alike.
Deno.test({ name: 'claims block: no preview asks about claims or differs with a claim waiting (single, list, price_state)', ...opts, async fn() {
  const bodies: Array<[string, Json]> = [
    ['single', { action: 'preview', league_id: L, symbol: 'AAPL', price: 150 }],
    ['single, waiting stock', { action: 'preview', league_id: L, symbol: 'NVDA', price: 950 }],
    ['single with budget fit', { action: 'preview', league_id: L, symbol: 'AAPL', price: 150, budget_fit: true }],
    ['list', { action: 'preview', league_id: L, rows: [{ symbol: 'AAPL', price: 150 }, { symbol: 'MSFT', price: 10 }] }],
  ];
  for (const schedule of UNDER) {
    // One quote time for both calls, so the replies (as_of included) are compared whole.
    const at = fresh();
    for (const [name, body] of bodies) {
      for (const over of [{ saved: ['AAPL', 'MSFT'] }, { saved: ['AAPL'], drafts: [TSLA] }] as Array<Partial<World>>) {
        const w = (more: Partial<World>) => {
          // A slotted league: a slot-less one answers every list row null.
          const slot = { id: 's1', slot_index: 0, slot_count: 2, price_min: null, price_max: null, category_id: null };
          const base = underRule(schedule, { slots: [slot], league: { ...world().league, stake_mode: 'price_tiers' }, ...over, ...more });
          // NVDA has only an old trade (waiting); the rest are live.
          const live = liveFrom(base.quotes, Infinity, at);
          return schedule === 'regular' ? base : { ...base, vendor: ((sym, ep, feed, n) => sym === 'NVDA' ? vendor()(sym, ep, feed, n) : live(sym, ep, feed, n)) as World['vendor'] };
        };
        const why = `${schedule}: ${name}`;
        const free = await call(w({}), body);
        const claimed = await call(w({ waiting: 'buy' }), body);
        assertEquals(free.status, 200, why);
        assertEquals([claimed.status, claimed.text], [free.status, free.text], why);
        assertEquals([...paths(claimed), ...paths(free)].filter((p) => p === 'rpc/claims_trade_hold'), [], why);
        assertEquals([writes(claimed), writes(free)], [[], []], why);
        if (name === 'list') assert((free.body.rows as unknown[])[0] !== null, `${why}: the saved row is answered`);
        else if (schedule === 'extended') assert('price_state' in free.body, why);
      }
    }
  }
}});

Deno.test({ name: 'claims block: a sale is unaffected by a claimed buy', ...opts, async fn() {
  for (const schedule of UNDER) {
    const sell = { action: 'sell', league_id: L, symbol: 'NVDA' };
    const free = await call(underRule(schedule, {}), sell);
    const claimed = await call(underRule(schedule, { waiting: 'buy' }), sell);
    assertEquals([reasonOf(free), writes(free).length], ['ok', 1]);
    assertEquals([claimed.status, claimed.text, writes(claimed)], [free.status, free.text, writes(free)], schedule);
  }
}});

// The reason follows the PRICE RULE at the moment of the refusal, not the schedule in force: inside the
// regular hours `extended` prices by `regular`, where no real read answers no_live_price. The fake's
// session is 2026-12-17, 9:30 to 16:00 ET (14:30Z to 21:00Z).
Deno.test({ name: 'claims block: the reason follows the price rule at the refusal, across 9:30 and 4:00 too', ...opts, async fn() {
  const cases: Array<[string, 'regular' | 'extended', string, number, 'no_price' | 'no_live_price']> = [
    ['regular schedule', 'regular', '2026-12-17T17:00:00Z', 0, 'no_price'],
    ['extended inside the regular hours', 'extended', '2026-12-17T17:00:00Z', 0, 'no_price'],
    ['extended before them', 'extended', '2026-12-17T13:00:00Z', 0, 'no_live_price'],
    ['extended after them', 'extended', '2026-12-17T22:00:00Z', 0, 'no_live_price'],
    ['starts before 9:30, refused after', 'extended', '2026-12-17T14:29:58Z', 4000, 'no_price'],
    ['starts before 4:00, refused after', 'extended', '2026-12-17T20:59:58Z', 4000, 'no_live_price'],
  ];
  for (const [name, schedule, now, jumpMs, reason] of cases) {
    for (const [body, over] of [[BUY, { drafts: [TSLA] }], [SWAP, {}]] as Array<[unknown, Partial<World>]>) {
      const w = (more: Partial<World>) => underRule(schedule, { ...over, now, jumpMs, ...more });
      const control = await call(w({}), body);
      assertEquals(reasonOf(control), 'ok', `${name}: the control trade goes through`);
      const r = await call(w({ waiting: 'buy' }), body);
      assertEquals([reasonOf(r), writes(r)], [reason, []], name);
    }
  }
}});

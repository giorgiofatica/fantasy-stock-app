/**
 * Handler-level proof that validate-and-record-pick refuses a manager's OWN
 * pick (action:'pick') once their clock has expired — and that it does so
 * BEFORE any Alpaca call or write. Runs the REAL index.ts, not a copy.
 *
 * WHY (Giorgio, 2026-10-13, docs/PRODUCT_RULES.md › Draft): only action:'auto_pick'
 * read the clock, so after a manager's clock ran out the server still accepted
 * their pick until the auto-pick committed — about 0–3 s with a room connected,
 * up to the sweep interval with none, and as long as a modified client liked
 * if it never sent auto_pick. "A missed turn is always auto-picked."
 *
 * HOW (cron_status_handlers.test.ts pattern): Deno.serve is captured on import,
 * and globalThis.fetch is a fake PostgREST + GoTrue + Alpaca. The league has two
 * members, u1 then u2; u1 is the caller. The clock row is the fixture, so
 * server_now is set per test — the real wall clock is never read by the gate.
 *
 * Run: deno test --allow-read --allow-env supabase/tests/manual_pick_clock_handler.test.ts
 */
import { assert, assertEquals } from 'jsr:@std/assert';

const FAKE_ENV: Record<string, string> = {
  SUPABASE_URL: 'http://stub.supabase.test',
  SB_PUBLISHABLE_KEY: 'test-publishable-key-not-a-secret',
  SB_SECRET_KEY_INTERNAL: 'test-internal-key-not-a-secret',
  ALPACA_API_KEY: 'test-alpaca-id',
  ALPACA_API_SECRET: 'test-alpaca-secret',
};
const SAVED_ENV = new Map(Object.keys(FAKE_ENV).map((k) => [k, Deno.env.get(k)]));
for (const [k, v] of Object.entries(FAKE_ENV)) Deno.env.set(k, v);

const LEAGUE = '00000000-0000-4000-8000-000000000001';
const DEADLINE = '2026-10-13T12:01:00.000Z';
const JSON_HEADERS = { 'content-type': 'application/json' };

interface Clock {
  draft_status: string;
  clock_running: boolean;
  pick_seconds: number;
  picks_made: number;
  turn_started_at: string | null;
  deadline_at: string | null;
  server_now: string;
}

class Fake {
  picks: Record<string, unknown>[] = [];
  clock: Clock | 'error' = clockAt(DEADLINE);
  /** the clock's later reads, in order; the last one repeats */
  nextClocks: Clock[] = [];
  /** every price request, by path */
  asked: string[] = [];
  /** the reply to a one-stock price request, and to the many-stock snapshot */
  oneStock: (url: URL) => Response = () => new Response('{"message":"stub"}', { status: 500, headers: JSON_HEADERS });
  snapshot: () => Response = () => new Response('{"message":"stub"}', { status: 500, headers: JSON_HEADERS });
  /** let the pick be written */
  recordPicks = false;
  written: Record<string, unknown>[] = [];
  alpacaCalls = 0;
  /** trading_window_status's schedule; null = the row cannot be read (the draft then prices as under `regular`) */
  schedule: string | null = null;
  rpcs: string[] = [];
  /** every write (POST/PATCH/DELETE) to a table, as "METHOD table" */
  writes: string[] = [];
}

function clockAt(serverNow: string, o: Partial<Clock> = {}): Clock {
  return {
    draft_status: 'in_progress',
    clock_running: true,
    pick_seconds: 60,
    picks_made: 0,
    turn_started_at: '2026-10-13T12:00:00.000Z',
    deadline_at: DEADLINE,
    server_now: serverNow,
    ...o,
  };
}

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: JSON_HEADERS });

function install(fake: Fake): () => void {
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: Request | URL | string, init?: RequestInit) => {
    const req = input instanceof Request ? input : null;
    const url = new URL(req ? req.url : String(input));
    const method = (req?.method ?? init?.method ?? 'GET').toUpperCase();
    const accept = (req?.headers.get('accept') ?? new Headers(init?.headers).get('accept') ?? '');

    if (url.hostname.endsWith('alpaca.markets')) {
      fake.alpacaCalls++;
      fake.asked.push(url.pathname);
      return url.pathname.endsWith('/snapshots') ? fake.snapshot() : fake.oneStock(url);
    }
    if (url.pathname === '/auth/v1/user') {
      return ok({ id: 'u1', aud: 'authenticated', role: 'authenticated', email: 'u1@example.test', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' });
    }
    if (url.pathname.startsWith('/rest/v1/rpc/')) {
      const name = url.pathname.split('/').pop()!;
      fake.rpcs.push(name);
      if (name === 'check_and_bump_rate_limit') return ok(true);
      if (name === 'trading_window_status') return ok(fake.schedule ? [{ status: 'closed', schedule: fake.schedule }] : null);
      if (name === 'get_draft_clock') {
        const now = fake.clock;
        if (fake.nextClocks.length) fake.clock = fake.nextClocks.shift()!;
        return now === 'error'
          ? new Response(JSON.stringify({ message: 'boom', code: 'XX000' }), { status: 500, headers: JSON_HEADERS })
          : ok([{ league_id: LEAGUE, ...now }]);
      }
      return ok(null);
    }
    const table = url.pathname.replace('/rest/v1/', '');
    if (method !== 'GET' && method !== 'HEAD') {
      fake.writes.push(`${method} ${table}`);
      if (fake.recordPicks && method === 'POST' && table === 'drafts') {
        const sent = JSON.parse(String(req ? await req.text() : init?.body));
        const row = Array.isArray(sent) ? sent[0] : sent;
        fake.written.push(row);
        return new Response(JSON.stringify(row), { status: 201, headers: JSON_HEADERS });
      }
      return new Response(JSON.stringify({ message: 'writes are not expected here' }), { status: 400, headers: JSON_HEADERS });
    }
    const rows: Record<string, unknown[]> = {
      leagues: [{
        id: LEAGUE, name: 'L', commissioner_id: 'u1', num_rounds: 6, draft_status: 'in_progress',
        stake_mode: null, budget_amount: null, notional_per_slot: null, allow_undraftable: false,
        league_type: 'season', num_weeks: null, duration_days: null, playoff_teams: null,
      }],
      // Real rows carry both seat flags; validate-and-record-pick refuses a seat whose flags are missing (fail-closed).
      league_members: [{ user_id: 'u1', hidden_at: null, deleted_at: null }, { user_id: 'u2', hidden_at: null, deleted_at: null }],
      league_draft_order: [{ position: 1, user_id: 'u1' }, { position: 2, user_id: 'u2' }],
      drafts: fake.picks,
      symbols: [{ symbol: 'AAPL', is_draftable: true, last_price: 190, active: true }],
    };
    // Honour PostgREST `col=eq.value` filters (the handler reads the caller's own seat by user_id;
    // supabase-js maybeSingle() refuses a multi-row reply, as PostgREST's filter would never send one).
    let body = rows[table] ?? [];
    for (const [k, v] of url.searchParams) {
      if (v.startsWith('eq.') && k !== 'league_id') body = body.filter((r) => String((r as Record<string, unknown>)[k]) === v.slice(3));
    }
    if (accept.includes('vnd.pgrst.object')) return ok(body[0] ?? null);
    return ok(body);
  }) as typeof fetch;
  return () => { globalThis.fetch = original; };
}

type Handler = (req: Request) => Promise<Response>;
let cached: Handler | undefined;
async function load(): Promise<Handler> {
  if (cached) return cached;
  let captured: Handler | undefined;
  const original = Deno.serve;
  // deno-lint-ignore no-explicit-any
  (Deno as any).serve = (h: Handler) => { captured = h; return {}; };
  try {
    await import(new URL('../functions/validate-and-record-pick/index.ts', import.meta.url).href);
  } finally {
    Deno.serve = original;
  }
  assert(captured, 'validate-and-record-pick/index.ts did not call Deno.serve');
  cached = captured;
  return captured;
}

async function call(fake: Fake, body: Record<string, unknown>): Promise<{ status: number; json: Record<string, unknown> }> {
  const h = await load();
  const restore = install(fake);
  const o = { log: console.log, error: console.error, warn: console.warn };
  console.log = console.error = console.warn = () => {};
  try {
    const res = await h(new Request('http://localhost/fn', {
      method: 'POST',
      headers: { authorization: 'Bearer test-user-jwt', 'content-type': 'application/json' },
      body: JSON.stringify({ league_id: LEAGUE, ...body }),
    }));
    return { status: res.status, json: await res.json() };
  } finally {
    Object.assign(console, o);
    restore();
  }
}

const pick = (fake: Fake) => call(fake, { symbol: 'AAPL' });

// ---------------------------------------------------------------------------

Deno.test('expired: past deadline + 2 s -> pick_clock_expired, with no Alpaca call and no write', async () => {
  const fake = new Fake();
  fake.clock = clockAt('2026-10-13T12:01:02.000Z');
  const r = await pick(fake);
  assertEquals(r.status, 200);
  assertEquals(r.json, { ok: false, reason: 'pick_clock_expired', deadline_at: DEADLINE, server_now: '2026-10-13T12:01:02.000Z' });
  assertEquals(fake.alpacaCalls, 0);
  assertEquals(fake.writes, []);
});

Deno.test('expired long ago (a stalled turn keeps its deadline) -> still refused before Alpaca', async () => {
  const fake = new Fake();
  fake.clock = clockAt('2026-10-13T13:00:00.000Z');
  const r = await pick(fake);
  assertEquals(r.json.reason, 'pick_clock_expired');
  assertEquals(fake.alpacaCalls, 0);
  assertEquals(fake.writes, []);
});

Deno.test('within the grace (deadline + 1.9 s) -> passes the clock and goes on to price the pick', async () => {
  const fake = new Fake();
  fake.clock = clockAt('2026-10-13T12:01:01.900Z');
  const r = await pick(fake);
  assert(r.json.reason !== 'pick_clock_expired', JSON.stringify(r.json));
  assert(fake.alpacaCalls > 0, 'the pick was never priced: the clock gate refused it');
  assert(fake.rpcs.includes('get_draft_clock'));
});

Deno.test('before the deadline -> passes the clock and goes on to price the pick', async () => {
  const fake = new Fake();
  fake.clock = clockAt('2026-10-13T12:00:30.000Z');
  const r = await pick(fake);
  assert(r.json.reason !== 'pick_clock_expired', JSON.stringify(r.json));
  assert(fake.alpacaCalls > 0);
});

Deno.test('unclocked draft (clock_running false) -> no deadline, the pick goes on', async () => {
  const fake = new Fake();
  fake.clock = clockAt('2026-10-13T13:00:00.000Z', { clock_running: false, turn_started_at: null, deadline_at: null });
  const r = await pick(fake);
  assert(r.json.reason !== 'pick_clock_expired', JSON.stringify(r.json));
  assert(fake.alpacaCalls > 0);
});

Deno.test('the clock read failing -> 500 unhandled (fail CLOSED), no Alpaca call, no write', async () => {
  const fake = new Fake();
  fake.clock = 'error';
  const r = await pick(fake);
  assertEquals(r.status, 500);
  assertEquals(r.json, { ok: false, reason: 'unhandled' });
  assertEquals(fake.alpacaCalls, 0);
  assertEquals(fake.writes, []);
});

Deno.test('a pick landed between the reads (clock is for a later pick) -> pick_conflict, no Alpaca call', async () => {
  const fake = new Fake();
  fake.clock = clockAt('2026-10-13T13:00:00.000Z', { picks_made: 1 });
  const r = await pick(fake);
  assertEquals(r.json, { ok: false, reason: 'pick_conflict' });
  assertEquals(fake.alpacaCalls, 0);
  assertEquals(fake.writes, []);
});

Deno.test('not your turn -> not_your_turn, never "your clock expired", and no clock read or Alpaca call', async () => {
  const fake = new Fake();
  // Pick 1 made (u1); pick 2 is u2's. Their clock is long expired.
  fake.picks = [{ user_id: 'u1', symbol: 'MSFT', entry_price: 400, quantity: 1, pick_number: 1, slot_id: null }];
  fake.clock = clockAt('2026-10-13T13:00:00.000Z', { picks_made: 1 });
  const r = await pick(fake);
  assertEquals(r.json, { ok: false, reason: 'not_your_turn' });
  assertEquals(fake.rpcs.includes('get_draft_clock'), false);
  assertEquals(fake.alpacaCalls, 0);
});

// ---- the one-stock price requests fail: the second price (second-price.ts) ----
const SNAPSHOTS = '/v2/stocks/snapshots';
const down = () => new Response('{"message":"stub"}', { status: 503, headers: JSON_HEADERS });
const inTime = '2026-10-13T12:00:30.000Z';
function outage(o: Partial<Fake>): Fake {
  return Object.assign(new Fake(), { clock: clockAt(inTime), oneStock: down, recordPicks: true }, o);
}

Deno.test('one-stock requests down, the snapshot has a trade -> the pick is made at that price', async () => {
  const fake = outage({ snapshot: () => ok({ AAPL: { latestTrade: { p: 201.5 }, minuteBar: { c: 200 }, dailyBar: { c: 150 } } }) });
  const r = await pick(fake);
  assertEquals([r.status, r.json.ok, r.json.price_source], [200, true, 'snapshot']);
  assertEquals(fake.written.length, 1);
  assertEquals([fake.written[0].symbol, Number(fake.written[0].entry_price)], ['AAPL', 201.5]);
  assertEquals(fake.asked.filter((p) => p === SNAPSHOTS).length, 1);
});

Deno.test('the snapshot has only a daily or a previous close -> no_price, nothing written', async () => {
  const fake = outage({ snapshot: () => ok({ AAPL: { dailyBar: { c: 150 }, prevDailyBar: { c: 149 }, latestQuote: { bp: 150, ap: 151 } } }) });
  assertEquals((await pick(fake)).json, { ok: false, reason: 'no_price', symbol: 'AAPL' });
  assertEquals(fake.writes, []);
});

Deno.test('the snapshot is down too (an error, or no answer at all) -> no_price after one request', async () => {
  for (const snapshot of [down, () => { throw new TypeError('network'); }]) {
    const fake = outage({ snapshot });
    assertEquals((await pick(fake)).json, { ok: false, reason: 'no_price', symbol: 'AAPL' });
    assertEquals(fake.asked.filter((p) => p === SNAPSHOTS).length, 1);
    assertEquals(fake.writes, []);
  }
});

Deno.test('the vendor refuses the stock, or answers with no price -> no_price, and the snapshot is not asked', async () => {
  for (const oneStock of [() => new Response('{}', { status: 404, headers: JSON_HEADERS }), () => ok({})]) {
    const fake = outage({ oneStock, snapshot: () => ok({ AAPL: { latestTrade: { p: 201.5 } } }) });
    assertEquals((await pick(fake)).json, { ok: false, reason: 'no_price', symbol: 'AAPL' });
    assertEquals(fake.asked.includes(SNAPSHOTS), false);
    assertEquals(fake.writes, []);
  }
});

Deno.test('the one-stock request works -> its price, the snapshot not asked and the clock read once', async () => {
  const fake = outage({ oneStock: () => ok({ trade: { p: 190.25 } }), snapshot: () => ok({ AAPL: { latestTrade: { p: 201.5 } } }) });
  const r = await pick(fake);
  assertEquals([r.json.ok, r.json.price_source, Number(fake.written[0]?.entry_price)], [true, 'trade.p', 190.25]);
  assertEquals(fake.asked.includes(SNAPSHOTS), false);
  assertEquals(fake.rpcs.filter((x) => x === 'get_draft_clock').length, 1);
});

Deno.test('the clock ran out while the requests were failing -> pick_clock_expired, nothing written', async () => {
  const fake = outage({ snapshot: () => ok({ AAPL: { latestTrade: { p: 201.5 } } }), nextClocks: [clockAt('2026-10-13T12:01:05.000Z')] });
  assertEquals((await pick(fake)).json.reason, 'pick_clock_expired');
  assertEquals(fake.writes, []);
});

Deno.test('the turn was taken while the requests were failing -> pick_conflict, nothing written', async () => {
  const fake = outage({ snapshot: () => ok({ AAPL: { latestTrade: { p: 201.5 } } }), nextClocks: [clockAt(inTime, { picks_made: 1 })] });
  assertEquals((await pick(fake)).json, { ok: false, reason: 'pick_conflict' });
  assertEquals(fake.writes, []);
});

Deno.test('a price from the snapshot obeys the same league rules (a stock the league may not draft)', async () => {
  const fake = outage({ snapshot: () => ok({ MSFT: { latestTrade: { p: 400 } } }) });
  const r = await call(fake, { symbol: 'MSFT' }); // no symbols row: not draftable
  assertEquals([r.json.ok, fake.writes.length], [false, 0]);
  assert(r.json.reason !== 'no_price', JSON.stringify(r.json));
});
// ---- The added hours (draft-price.ts). The window row is closed, so another schedule is the data rule. ----

/** An overnight last trade, later than the regular feed's; no live quote. */
const overnightTrade = (url: URL) =>
  ok(url.pathname.endsWith('/trades/latest') && url.searchParams.get('feed') === 'overnight'
    ? { trade: { p: 201.5, t: new Date(Date.now() - 3_600_000).toISOString() } }
    : url.pathname.endsWith('/trades/latest')
    ? { trade: { p: 190, t: new Date(Date.now() - 7_200_000).toISOString() } }
    : {});

function extendedPick(serverNow: string): Fake {
  const fake = new Fake();
  fake.schedule = 'extended';
  fake.recordPicks = true;
  fake.clock = clockAt(serverNow);
  fake.oneStock = overnightTrade;
  return fake;
}

Deno.test("added hours: a manager's own pick of a waiting stock is taken at its last real trade", async () => {
  const fake = extendedPick('2026-10-13T12:00:30.000Z');
  const r = await pick(fake);
  assertEquals([r.json.ok, r.json.price_source, fake.written[0]?.entry_price], [true, 'overnight.trade.p', 201.5]);
});

Deno.test('added hours: a vendor failure is never filled from the regular-feed snapshot', async () => {
  const fake = extendedPick('2026-10-13T12:00:30.000Z');
  fake.oneStock = () => new Response('{}', { status: 500, headers: JSON_HEADERS });
  fake.snapshot = () => ok({ AAPL: { latestTrade: { p: 190 } } });
  const r = await pick(fake);
  assertEquals(r.json, { ok: false, reason: 'no_price', symbol: 'AAPL' });
  assert(!fake.asked.some((a) => a.endsWith('/snapshots')), fake.asked.join());
  assertEquals(fake.writes, []);
});

Deno.test('regular: the second price still comes from the snapshot after a vendor failure', async () => {
  const fake = new Fake();
  fake.schedule = 'regular';
  fake.recordPicks = true;
  fake.clock = clockAt('2026-10-13T12:00:30.000Z');
  fake.snapshot = () => ok({ AAPL: { latestTrade: { p: 190 } } });
  const r = await pick(fake);
  assertEquals([r.json.ok, r.json.price_source, fake.written[0]?.entry_price], [true, 'snapshot', 190]);
});

/** Runs a pick in which each price request takes `ms` on this function's clock. */
async function withSlowVendor(ms: number, fake: Fake): Promise<Record<string, unknown>> {
  const realNow = Date.now;
  let offset = 0;
  Date.now = () => realNow() + offset;
  const answer = fake.oneStock;
  fake.oneStock = (url) => {
    offset += ms;
    return answer(url);
  };
  try {
    return (await pick(fake)).json;
  } finally {
    Date.now = realNow;
  }
}

Deno.test('added hours: a price that took longer than the grace is followed by a second clock read', async () => {
  const fake = extendedPick('2026-10-13T12:00:59.000Z');
  fake.nextClocks = [clockAt('2026-10-13T12:01:05.000Z')];
  const json = await withSlowVendor(1_000, fake);
  assertEquals(json.reason, 'pick_clock_expired');
  assertEquals(fake.writes, []);
});

Deno.test('added hours: a quick price reads the clock once', async () => {
  const fake = extendedPick('2026-10-13T12:00:59.000Z');
  fake.nextClocks = [clockAt('2026-10-13T12:01:05.000Z')];
  assertEquals((await pick(fake)).json.ok, true);
  assertEquals(fake.rpcs.filter((n) => n === 'get_draft_clock').length, 1);
});

Deno.test('restore env', () => {
  for (const [k, v] of SAVED_ENV) {
    if (v === undefined) Deno.env.delete(k);
    else Deno.env.set(k, v);
  }
});

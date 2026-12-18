/**
 * Handler-level proof that validate-and-record-pick checks league MEMBERSHIP
 * before it reveals the draft's status (STATUS item 20 follow-up). Runs the REAL
 * index.ts with a fake PostgREST + GoTrue + Alpaca (manual_pick_clock_handler
 * pattern). The caller is always u1.
 *
 * Before: a non-member got 200 draft_not_in_progress for any league id, which
 * leaks whether a league's draft is running. After: 403 not_a_member first.
 *
 * Run: deno test --frozen --allow-read --allow-env supabase/tests/pick_membership_first_handler.test.ts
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
  draftStatus = 'not_started';
  members: string[] = ['u1', 'u2'];
  /** seat flags by user id (a left-a-finished-league seat, a deleted account's seat) */
  seat: Record<string, { hidden_at?: string | null; deleted_at?: string | null }> = {};
  /** a stored order that is NOT a permutation of the members (stale after a departure) */
  order: string[] | null = null;
  leagueExists = true;
  picks: Record<string, unknown>[] = [];
  clock: Clock | 'error' = clockAt(DEADLINE);
  alpacaCalls = 0;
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
      return new Response('{"message":"stub"}', { status: 500, headers: JSON_HEADERS });
    }
    if (url.pathname === '/auth/v1/user') {
      return ok({ id: 'u1', aud: 'authenticated', role: 'authenticated', email: 'u1@example.test', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' });
    }
    if (url.pathname.startsWith('/rest/v1/rpc/')) {
      const name = url.pathname.split('/').pop()!;
      fake.rpcs.push(name);
      if (name === 'check_and_bump_rate_limit') return ok(true);
      if (name === 'get_draft_clock') {
        return fake.clock === 'error'
          ? new Response(JSON.stringify({ message: 'boom', code: 'XX000' }), { status: 500, headers: JSON_HEADERS })
          : ok([{ league_id: LEAGUE, ...fake.clock }]);
      }
      return ok(null);
    }
    const table = url.pathname.replace('/rest/v1/', '');
    if (method !== 'GET' && method !== 'HEAD') {
      fake.writes.push(`${method} ${table}`);
      return new Response(JSON.stringify({ message: 'writes are not expected here' }), { status: 400, headers: JSON_HEADERS });
    }
    const rows: Record<string, unknown[]> = {
      leagues: fake.leagueExists ? [{
        id: LEAGUE, name: 'L', commissioner_id: 'u1', num_rounds: 6, draft_status: fake.draftStatus,
        stake_mode: null, budget_amount: null, notional_per_slot: null, allow_undraftable: false,
        league_type: 'season', num_weeks: null, duration_days: null, playoff_teams: null,
      }] : [],
      league_members: fake.leagueExists
        ? fake.members.map((user_id) => ({ user_id, hidden_at: fake.seat[user_id]?.hidden_at ?? null, deleted_at: fake.seat[user_id]?.deleted_at ?? null }))
        : [],
      league_draft_order: (fake.order ?? fake.members).map((user_id, i) => ({ position: i + 1, user_id })),
      drafts: fake.picks,
    };
    // Honour PostgREST `col=eq.value` filters (the caller's own seat read filters on user_id).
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


const BOT = 'bot-1';
const pick = (fake: Fake, extra: Record<string, unknown> = {}) => call(fake, { symbol: 'AAPL', ...extra });
const NOT_A_MEMBER = { ok: false, reason: 'not_a_member' };
const NOT_IN_PROGRESS = { ok: false, reason: 'draft_not_in_progress' };

Deno.test('non-member, draft not started -> 403 not_a_member (never draft_not_in_progress)', async () => {
  const fake = new Fake();
  fake.members = ['u2', 'u3'];
  const r = await pick(fake);
  assertEquals([r.status, r.json], [403, NOT_A_MEMBER]);
  assertEquals(fake.writes, []);
});

Deno.test('non-member, draft completed, every action -> 403 not_a_member', async () => {
  for (const action of ['pick', 'finalize', 'skip', 'bot_pick']) {
    const fake = new Fake();
    fake.draftStatus = 'completed';
    fake.members = ['u2', 'u3'];
    const extra = action === 'bot_pick' ? { for_user_id: BOT } : {};
    const r = await pick(fake, { action, ...extra });
    assertEquals([r.status, r.json], [403, NOT_A_MEMBER], action);
  }
});

Deno.test('member, draft not started -> still 200 draft_not_in_progress', async () => {
  const fake = new Fake();
  const r = await pick(fake);
  assertEquals([r.status, r.json], [200, NOT_IN_PROGRESS]);
});

Deno.test('member, draft completed, finalize -> still 200 draft_not_in_progress', async () => {
  const fake = new Fake();
  fake.draftStatus = 'completed';
  const r = await pick(fake, { action: 'finalize' });
  assertEquals([r.status, r.json], [200, NOT_IN_PROGRESS]);
});

Deno.test('auto_pick unchanged: member, late pick that finished the draft -> already_recorded', async () => {
  const fake = new Fake();
  fake.draftStatus = 'completed';
  fake.picks = [{ user_id: 'u1', symbol: 'MSFT', entry_price: 400, quantity: 1, pick_number: 1, slot_id: null }];
  const r = await call(fake, { action: 'auto_pick', pick_number: 1 });
  assertEquals([r.status, r.json], [200, { ok: true, already_recorded: true, pick_number: 1 }]);
});

Deno.test('auto_pick unchanged: member, not in progress, pick beyond the board -> 200 draft_not_in_progress', async () => {
  const fake = new Fake();
  const r = await call(fake, { action: 'auto_pick', pick_number: 5 });
  assertEquals([r.status, r.json], [200, NOT_IN_PROGRESS]);
});

Deno.test('auto_pick unchanged: non-member, late pick on a finished draft -> 403 not_a_member, no already_recorded leak', async () => {
  const fake = new Fake();
  fake.draftStatus = 'completed';
  fake.members = ['u2', 'u3'];
  fake.picks = [{ user_id: 'u2', symbol: 'MSFT', entry_price: 400, quantity: 1, pick_number: 1, slot_id: null }];
  const r = await call(fake, { action: 'auto_pick', pick_number: 1 });
  assertEquals([r.status, r.json], [403, NOT_A_MEMBER]);
});

Deno.test('auto_pick: non-member, not in progress, pick beyond the board -> 403 not_a_member', async () => {
  const fake = new Fake();
  fake.members = ['u2', 'u3'];
  const r = await call(fake, { action: 'auto_pick', pick_number: 5 });
  assertEquals([r.status, r.json], [403, NOT_A_MEMBER]);
});

Deno.test('in progress: non-member -> 403 not_a_member; member bot target not a member -> target_not_member', async () => {
  const a = new Fake();
  a.draftStatus = 'in_progress';
  a.members = ['u2', 'u3'];
  assertEquals((await pick(a)).json, NOT_A_MEMBER);
  const b = new Fake();
  b.draftStatus = 'in_progress';
  const r = await pick(b, { for_user_id: BOT });
  assertEquals([r.status, r.json], [403, { ok: false, reason: 'target_not_member' }]);
});

// ---- Copilot on #755 -----------------------------------------------------------------------------
Deno.test('non-member, completed league with a STALE stored order -> 403 not_a_member, never draft_order_invalid', async () => {
  const fake = new Fake();
  fake.draftStatus = 'completed';
  fake.members = ['u2', 'u3'];
  fake.order = ['u2', 'u3', 'u4']; // u4 left after the draft: not a permutation of the members
  const r = await pick(fake, { action: 'finalize' });
  assertEquals([r.status, r.json], [403, NOT_A_MEMBER]);
});

Deno.test('non-member, no such league -> 403 not_a_member (existence is not revealed either)', async () => {
  const fake = new Fake();
  fake.leagueExists = false;
  const r = await pick(fake);
  assertEquals([r.status, r.json], [403, NOT_A_MEMBER]);
});

Deno.test('a deleted or hidden seat is not an active member: 403 not_a_member, nothing written', async () => {
  for (const flag of [{ deleted_at: '2026-12-01T00:00:00Z' }, { hidden_at: '2026-12-01T00:00:00Z' }]) {
    const fake = new Fake();
    fake.draftStatus = 'in_progress';
    fake.seat = { u1: flag };
    const r = await pick(fake);
    assertEquals([r.status, r.json], [403, NOT_A_MEMBER], JSON.stringify(flag));
    assertEquals(fake.writes, []);
  }
});

Deno.test('an ACTIVE member still sees a stale stored order as draft_order_invalid (unchanged)', async () => {
  const fake = new Fake();
  fake.draftStatus = 'in_progress';
  fake.order = ['u1', 'u2', 'u4'];
  const r = await pick(fake);
  assertEquals([r.status, r.json], [500, { ok: false, reason: 'draft_order_invalid' }]);
});

Deno.test('restore env', () => {
  for (const [k, v] of SAVED_ENV) {
    if (v === undefined) Deno.env.delete(k);
    else Deno.env.set(k, v);
  }
});

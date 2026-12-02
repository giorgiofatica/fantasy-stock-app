/**
 * Handler-level proof that every exit of the cron handlers ends in a terminal,
 * truthful cron_job_status — run against the REAL index.ts files, not a copy.
 *
 * HOW: Deno.serve is replaced for the duration of each import so the handler is
 * captured instead of served, and globalThis.fetch is replaced by a fake PostgREST
 * (an in-memory cron_job_status table; every other table reads as empty). supabase-js
 * builds real requests against it, so the status writes are the real writer's.
 *
 * WHY THIS FILE EXISTS (CLAUDE.md "Success signals" #6): process-week-results wrote
 * 'running' and then had returns that never wrote a terminal status, so its row
 * stayed 'running' forever; and its unconditional upsert let a no-op 22:00Z heal
 * erase the 21:15Z run's "processed N". The fixes are each pinned below, and the
 * mutation checks in the PR description show these tests fail without them.
 *
 * Run (the handlers import jsr:@supabase/supabase-js, and the tests set env):
 *   deno test --allow-read --allow-env --no-check supabase/tests/cron_status_handlers.test.ts
 * `--no-check`: process-week-results/index.ts has 10 pre-existing type errors
 * (STATUS.md §4 item 14) that a type-checking import would trip. The plain
 * `deno test --allow-read --allow-env supabase/tests/` run does not type-check
 * the dynamically imported handlers, so it works without the flag too.
 */
import { assert, assertEquals, assertFalse } from 'jsr:@std/assert';

const CRON_KEY = 'test-cron-key-not-a-secret';
// Env is process-global: remember what was there (a developer shell may hold real
// values) and put it back in the last test of this file.
const FAKE_ENV: Record<string, string> = {
  SB_SECRET_KEY_CRON: CRON_KEY,
  SUPABASE_URL: 'http://stub.supabase.test',
  SB_SECRET_KEY_INTERNAL: 'test-internal-key-not-a-secret',
  ALPACA_API_KEY: 'test-alpaca-id',
  ALPACA_API_SECRET: 'test-alpaca-secret',
};
const SAVED_ENV = new Map(Object.keys(FAKE_ENV).map((k) => [k, Deno.env.get(k)]));
for (const [k, v] of Object.entries(FAKE_ENV)) Deno.env.set(k, v);

// ---------------------------------------------------------------------------
// Fake PostgREST
// ---------------------------------------------------------------------------

interface Row {
  job_name: string;
  run_date: string;
  status: string;
  attempt_number: number;
  error_message: string | null;
}
interface Req { method: string; url: URL; body: unknown }
type Route = (req: Req) => Response | undefined;

class Fake {
  rows = new Map<string, Row>();
  /** every cron_job_status POST, in order */
  statusWrites: string[] = [];
  /** every rpc called, by name */
  rpcs: string[] = [];
  route: Route = () => undefined;
  /** make the cron_job_status upsert itself fail (resolved error, not a throw) */
  rejectStatusWrites = false;
  /** make the same-day cron_job_status READ fail (resolved error) */
  rejectStatusReads = false;

  today = () => new Date().toISOString().split('T')[0];
  key = (job: string) => `${job}|${this.today()}`;
  seed(job: string, status: string, error_message: string | null) {
    this.rows.set(this.key(job), {
      job_name: job, run_date: this.today(), status, attempt_number: 1, error_message,
    });
  }
  row(job: string): Row | undefined { return this.rows.get(this.key(job)); }
}

const JSON_HEADERS = { 'content-type': 'application/json', 'content-range': '*/0' };

function install(fake: Fake): () => void {
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: Request | URL | string, init?: RequestInit) => {
    const req = input instanceof Request ? input : null;
    const url = new URL(req ? req.url : String(input));
    const method = (req?.method ?? init?.method ?? 'GET').toUpperCase();
    const raw = req ? await req.text() : (init?.body as string | undefined);
    const body = raw ? JSON.parse(raw) : undefined;

    const custom = fake.route({ method, url, body });
    if (custom) return custom;

    if (url.pathname === '/rest/v1/cron_job_status') {
      if (method === 'POST') {
        if (fake.rejectStatusWrites) {
          return new Response(JSON.stringify({ message: 'violates check constraint' }), { status: 400, headers: JSON_HEADERS });
        }
        const r = body as Row;
        fake.statusWrites.push(r.status);
        fake.rows.set(`${r.job_name}|${r.run_date}`, { ...r });
        return new Response(null, { status: 201 });
      }
      const job = url.searchParams.get('job_name')?.replace('eq.', '') ?? '';
      const date = url.searchParams.get('run_date')?.replace('eq.', '') ?? '';
      if (method === 'PATCH') {
        // supabase-js update(): a filtered PATCH that returns the changed rows.
        const want = url.searchParams.get('status')?.replace('eq.', '');
        const cur = fake.rows.get(`${job}|${date}`);
        if (!cur || (want !== undefined && cur.status !== want)) {
          return new Response('[]', { status: 200, headers: JSON_HEADERS });
        }
        const next = { ...cur, ...(body as Partial<Row>) };
        fake.rows.set(`${job}|${date}`, next);
        fake.statusWrites.push(`patch:${next.status}`);
        return new Response(JSON.stringify([next]), { status: 200, headers: JSON_HEADERS });
      }
      if (fake.rejectStatusReads) {
        return new Response(JSON.stringify({ message: 'rls hiccup' }), { status: 500, headers: JSON_HEADERS });
      }
      const row = fake.rows.get(`${job}|${date}`);
      return new Response(JSON.stringify(row ? [row] : []), { status: 200, headers: JSON_HEADERS });
    }
    if (url.pathname.startsWith('/rest/v1/rpc/')) {
      const name = url.pathname.split('/').pop()!;
      fake.rpcs.push(name);
      // The waiver order's weekly reset (20261211000000) answers its real shape: nothing due.
      if (name === 'reset_due_waiver_orders') {
        return new Response(JSON.stringify({ reset: 0, failed: [] }), { status: 200, headers: JSON_HEADERS });
      }
      return new Response('null', { status: 200, headers: JSON_HEADERS });
    }
    // Any other table reads as empty.
    return new Response('[]', { status: 200, headers: JSON_HEADERS });
  }) as typeof fetch;
  return () => { globalThis.fetch = original; };
}

// ---------------------------------------------------------------------------
// Handler loading
// ---------------------------------------------------------------------------

type Handler = (req: Request) => Promise<Response>;
const handlers = new Map<string, Handler>();

async function load(fn: string): Promise<Handler> {
  const cached = handlers.get(fn);
  if (cached) return cached;
  let captured: Handler | undefined;
  const original = Deno.serve;
  // deno-lint-ignore no-explicit-any
  (Deno as any).serve = (h: Handler) => { captured = h; return {}; };
  try {
    await import(new URL(`../functions/${fn}/index.ts`, import.meta.url).href);
  } finally {
    Deno.serve = original;
  }
  assert(captured, `${fn}: index.ts did not call Deno.serve`);
  handlers.set(fn, captured);
  return captured;
}

function call(h: Handler, headers: Record<string, string> = {}): Promise<Response> {
  return h(new Request('http://localhost/fn', {
    method: 'POST',
    headers: { apikey: CRON_KEY, 'content-type': 'application/json', ...headers },
    body: '{}',
  }));
}

/** Quiet the handlers' own console noise; restore after. */
async function quiet<T>(fn: () => Promise<T>): Promise<T> {
  const o = { log: console.log, error: console.error, warn: console.warn };
  console.log = console.error = console.warn = () => {};
  try { return await fn(); } finally { Object.assign(console, o); }
}

async function run<T>(fake: Fake, fn: () => Promise<T>): Promise<T> {
  const restore = install(fake);
  try { return await quiet(fn); } finally { restore(); }
}

const isPendingQuery = (r: Req) =>
  r.url.pathname === '/rest/v1/matchups' && (r.url.searchParams.get('select') ?? '').includes('leagues!inner');

const PWR = 'process-week-results';

// ---------------------------------------------------------------------------
// process-week-results
// ---------------------------------------------------------------------------

Deno.test('process-week-results: no pending matchups → running then success work=0 (never stranded)', async () => {
  const h = await load(PWR);
  const fake = new Fake();
  const res = await run(fake, () => call(h));
  assertEquals(res.status, 200);
  assertEquals(fake.statusWrites, ['running', 'success']);
  const row = fake.row(PWR)!;
  assertEquals(row.status, 'success');
  assert(row.error_message!.startsWith('work=0 processed 0 matchups: no pending matchups'), row.error_message ?? 'null');
});

Deno.test('process-week-results: the matchup query failing → running then failed, HTTP 500', async () => {
  const h = await load(PWR);
  const fake = new Fake();
  fake.route = (r) => isPendingQuery(r)
    ? new Response(JSON.stringify({ message: 'boom', code: 'XX000' }), { status: 500, headers: JSON_HEADERS })
    : undefined;
  const res = await run(fake, () => call(h));
  assertEquals(res.status, 500);
  assertEquals(fake.statusWrites, ['running', 'failed']);
  assert(fake.row(PWR)!.error_message!.startsWith('Failed to fetch matchups:'));
});

Deno.test('process-week-results: an unhandled throw → running then failed, HTTP 500', async () => {
  const h = await load(PWR);
  const fake = new Fake();
  // A null row makes isScoreableNow throw inside the body: the catch path.
  fake.route = (r) => isPendingQuery(r)
    ? new Response('[null]', { status: 200, headers: JSON_HEADERS })
    : undefined;
  const res = await run(fake, () => call(h));
  assertEquals(res.status, 500);
  assertEquals(fake.statusWrites, ['running', 'failed']);
  assertEquals(fake.row(PWR)!.status, 'failed');
});

Deno.test('process-week-results F2: a no-op heal does NOT overwrite the 21:15Z run\'s "processed N"', async () => {
  const h = await load(PWR);
  const fake = new Fake();
  const friday = 'work=5 processed 5 matchups; 0 refused by eligibility guards (batches or matchups, left pending)';
  fake.seed(PWR, 'success', friday);
  const res = await run(fake, () => call(h));
  assertEquals(res.status, 200);
  assertEquals(fake.statusWrites, [], 'the heal wrote nothing over real work');
  assertEquals(fake.row(PWR)!.error_message, friday);
});

Deno.test('process-week-results F2: a no-op heal does NOT erase an earlier failure', async () => {
  const h = await load(PWR);
  const fake = new Fake();
  fake.seed(PWR, 'failed', 'Failed to fetch matchups: boom');
  const res = await run(fake, () => call(h));
  assertEquals(res.status, 200);
  assertEquals(fake.statusWrites, []);
  assertEquals(fake.row(PWR)!.status, 'failed');
});

Deno.test('process-week-results: a stranded same-day running row is healed by the next run', async () => {
  const h = await load(PWR);
  const fake = new Fake();
  fake.seed(PWR, 'running', null);
  await run(fake, () => call(h));
  assertEquals(fake.row(PWR)!.status, 'success');
});

Deno.test('process-week-results: a REJECTED status write cannot change the HTTP response', async () => {
  const h = await load(PWR);
  const fake = new Fake();
  fake.rejectStatusWrites = true;
  const res = await run(fake, () => call(h));
  assertEquals(res.status, 200, 'telemetry failure must not turn a clean run into an error');
});

Deno.test('process-week-results M3: a failed same-day READ does not strand a running row', async () => {
  const h = await load(PWR);
  const fake = new Fake();
  fake.seed(PWR, 'running', null); // what this run's own 'running' write (or a hung run) left
  fake.rejectStatusReads = true;
  const res = await run(fake, () => call(h));
  assertEquals(res.status, 200);
  assertEquals(fake.row(PWR)!.status, 'success', 'a no-op settles the running row even though the read failed');
});

Deno.test('process-week-results M3: with the read failing, a no-op NEVER replaces earlier evidence', async () => {
  const h = await load(PWR);
  const fake = new Fake();
  fake.seed(PWR, 'success', 'work=5 processed 5 matchups');
  fake.rejectStatusReads = true;
  await run(fake, () => call(h));
  assertEquals(fake.row(PWR)!.error_message, 'work=5 processed 5 matchups');
  fake.rows.clear();
  fake.seed(PWR, 'failed', 'Failed to fetch matchups: boom');
  await run(fake, () => call(h));
  assertEquals(fake.row(PWR)!.status, 'failed');
});

Deno.test('process-week-results: the waiver order reset runs on a quiet week too, and is in the message', async () => {
  const h = await load(PWR);
  const fake = new Fake();
  fake.route = (r) => r.url.pathname === '/rest/v1/rpc/reset_due_waiver_orders'
    ? (fake.rpcs.push('reset_due_waiver_orders'),
      new Response(JSON.stringify({ reset: 2, failed: [] }), { status: 200, headers: JSON_HEADERS }))
    : undefined;
  const res = await run(fake, () => call(h));
  assertEquals(res.status, 200);
  assert(fake.rpcs.includes('reset_due_waiver_orders'), 'called on the no-pending path');
  assertEquals(fake.row(PWR)!.status, 'success');
  assert(fake.row(PWR)!.error_message!.endsWith('; waiver orders reset 2'), fake.row(PWR)!.error_message ?? 'null');
});

Deno.test('process-week-results: a failed week-advance read is reported in the status (never a clean success) and advances nothing', async () => {
  const h = await load(PWR);
  const fake = new Fake();
  const leaguePatches: string[] = [];
  fake.route = (r) => {
    // The week-advance heal's leagues read: one live league at week 3.
    if (r.method === 'GET' && r.url.pathname === '/rest/v1/leagues' &&
        r.url.searchParams.get('season_status') === 'in.(active,playoffs)') {
      return new Response(JSON.stringify([{ id: 'L1', season_status: 'active', current_week: 3, num_weeks: 10, playoff_teams: 4 }]),
        { status: 200, headers: JSON_HEADERS });
    }
    // Its week read fails (a resolved PostgREST error, not a throw).
    if (r.method === 'GET' && r.url.pathname === '/rest/v1/matchups' && r.url.searchParams.get('week_number') === 'eq.3') {
      return new Response(JSON.stringify({ message: 'statement timeout', code: '57014' }), { status: 500, headers: JSON_HEADERS });
    }
    if (r.method === 'PATCH' && r.url.pathname === '/rest/v1/leagues') leaguePatches.push(r.url.search);
    return undefined;
  };
  const res = await run(fake, () => call(h));
  assertEquals(res.status, 200);
  assertEquals(leaguePatches, [], 'nothing advanced on a failed read');
  const body = await res.json();
  assertEquals(body.skipped.map((s: { reason: string }) => s.reason),
    ['week_advance_matchups_read_failed: statement timeout']);
  const msg = fake.row(PWR)!.error_message!;
  assert(msg.includes('1 season transitions refused'), msg);
});

for (const [label, failLeague, expected] of [
  ['the league re-read fails', true, 'week_advance_league_read_failed: conn reset'],
  ['the week re-read fails', false, 'week_advance_matchups_read_failed: statement timeout'],
] as const) {
  Deno.test(`process-week-results: in-loop advance, ${label} → copied into skipped[] and counted (never a clean success)`, async () => {
    const h = await load(PWR);
    const fake = new Fake();
    const leaguePatches: string[] = [];
    const weekEnd = new Date(Date.now() - 6 * 3_600_000).toISOString();
    const weekStart = new Date(Date.now() - 5 * 86_400_000).toISOString();
    fake.route = (r) => {
      // One pending week-2 matchup in league L1.
      if (isPendingQuery(r)) {
        return new Response(JSON.stringify([{
          id: 'm1', league_id: 'L1', week_number: 2, team1_user_id: 'u1', team2_user_id: 'u2',
          team1_gain: null, team1_seed: null, team2_seed: null, week_start: weekStart, week_end: weekEnd,
          is_playoff: false, playoff_round: null, playoff_round_number: null, bracket_position: null,
          leagues: { id: 'L1', league_type: 'matchup', current_week: 2, num_weeks: 10, playoff_teams: 4 },
        }]), { status: 200, headers: JSON_HEADERS });
      }
      // Both users snapshotted but not closed (no week_end_price): each is
      // close_incomplete, so the matchup is refused and the loop falls through
      // to the advance with nothing scored — the cheapest real path there.
      if (r.method === 'GET' && r.url.pathname === '/rest/v1/week_snapshots') {
        return new Response(JSON.stringify(['u1', 'u2'].map((u) => ({
          user_id: u, symbol: 'AAPL', quantity: 1, week_start_price: 100, week_end_price: null, entered_mid_week: false,
        }))), { status: 200, headers: JSON_HEADERS });
      }
      // The advance's league re-read (single).
      if (r.method === 'GET' && r.url.pathname === '/rest/v1/leagues' &&
          r.url.searchParams.get('select') === 'current_week,season_status') {
        return failLeague
          ? new Response(JSON.stringify({ message: 'conn reset' }), { status: 500, headers: JSON_HEADERS })
          : new Response(JSON.stringify({ current_week: 2, season_status: 'active' }), { status: 200, headers: JSON_HEADERS });
      }
      // The advance's week re-read.
      if (r.method === 'GET' && r.url.pathname === '/rest/v1/matchups' && r.url.searchParams.get('week_number') === 'eq.2') {
        return new Response(JSON.stringify({ message: 'statement timeout' }), { status: 500, headers: JSON_HEADERS });
      }
      if (r.method === 'PATCH' && r.url.pathname === '/rest/v1/leagues') leaguePatches.push(r.url.search);
      // Any price lookup: nothing priced (the snapshots carry the scoring prices).
      if (!r.url.pathname.startsWith('/rest/v1/')) {
        return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return undefined;
    };
    const res = await run(fake, () => call(h));
    assertEquals(res.status, 200);
    assertEquals(leaguePatches, [], 'nothing advanced');
    const body = await res.json();
    const reasons = body.skipped.map((s: { reason: string }) => s.reason);
    // Exactly the path intended: the matchup refused, then the advance refused.
    assertEquals(reasons, ['unscoreable_participant_no_close_price', expected]);
    const msg = fake.row(PWR)!.error_message!;
    assert(msg.includes('processed 0 matchups'), msg);
    assert(msg.includes('1 season transitions refused'), msg);
  });
}

for (const [label, team2Gain, attempts] of [
  ['a half-written non-bye game keeps it open: no transition attempted', null, false],
  ['both halves written: the transition is attempted', -0.5, true],
] as const) {
  Deno.test(`process-week-results: season-transition heal, ${label}`, async () => {
    const h = await load(PWR);
    const fake = new Fake();
    fake.route = (r) => {
      // healRefusedTransitions' leagues read: one league past its last regular week.
      if (r.method === 'GET' && r.url.pathname === '/rest/v1/leagues' &&
          r.url.searchParams.get('draft_status') === 'eq.completed') {
        return new Response(JSON.stringify([{
          id: 'L1', league_type: 'matchup', season_status: 'active', draft_status: 'completed',
          current_week: 10, num_weeks: 10, playoff_teams: 4,
        }]), { status: 200, headers: JSON_HEADERS });
      }
      // Its whole-league matchups read (no week filter).
      if (r.method === 'GET' && r.url.pathname === '/rest/v1/matchups' &&
          r.url.searchParams.get('league_id') === 'eq.L1' && !r.url.searchParams.has('week_number')) {
        return new Response(JSON.stringify([
          { id: 'm1', is_playoff: false, team1_gain: 1, team2_user_id: 'b', team2_gain: -1 },
          { id: 'm2', is_playoff: false, team1_gain: 2, team2_user_id: 'd', team2_gain: team2Gain },
        ]), { status: 200, headers: JSON_HEADERS });
      }
      return undefined;
    };
    await run(fake, () => call(h));
    // transitionAfterRegularSeason's first call is the standings rpc.
    assertEquals(fake.rpcs.includes('league_standings_ranked'), attempts);
  });
}

for (const [label, reply] of [
  ['a resolved Postgres error', new Response(JSON.stringify({ message: 'boom', code: 'XX000' }), { status: 500, headers: JSON_HEADERS })],
  ['one league failing inside it', new Response(JSON.stringify({ reset: 1, failed: [{ league_id: 'L1', error: 'x' }] }), { status: 200, headers: JSON_HEADERS })],
  ['an unexpected reply', new Response('null', { status: 200, headers: JSON_HEADERS })],
] as const) {
  Deno.test(`process-week-results: a waiver order reset failure (${label}) ends 'failed', never success`, async () => {
    const h = await load(PWR);
    const fake = new Fake();
    fake.route = (r) => r.url.pathname === '/rest/v1/rpc/reset_due_waiver_orders' ? reply.clone() : undefined;
    const res = await run(fake, () => call(h));
    assertEquals(res.status, 200, 'the scoring answer is unchanged');
    assertEquals(fake.statusWrites, ['running', 'failed']);
    assert(fake.row(PWR)!.error_message!.includes('waiver order reset FAILED'), fake.row(PWR)!.error_message ?? 'null');
  });
}

Deno.test('process-week-results: unauthenticated → 401 and NO status row (no forged rows)', async () => {
  const h = await load(PWR);
  const fake = new Fake();
  const res = await run(fake, () => call(h, { apikey: 'wrong' }));
  assertEquals(res.status, 401);
  assertEquals(fake.statusWrites, []);
  assertEquals(fake.rows.size, 0);
});

// ---------------------------------------------------------------------------
// snapshot-week-start / snapshot-week-end
// ---------------------------------------------------------------------------

for (const fn of ['snapshot-week-start', 'snapshot-week-end']) {
  Deno.test(`${fn}: no active leagues → running then success work=0`, async () => {
    const h = await load(fn);
    const fake = new Fake();
    const res = await run(fake, () => call(h));
    assertEquals(res.status, 200);
    assertEquals(fake.statusWrites, ['running', 'success']);
    assert(fake.row(fn)!.error_message!.startsWith('work=0'));
  });

  Deno.test(`${fn}: a no-op run does not overwrite earlier same-day work`, async () => {
    const h = await load(fn);
    const fake = new Fake();
    fake.seed(fn, 'success', 'work=4');
    await run(fake, () => call(h));
    assertEquals(fake.statusWrites, []);
    assertEquals(fake.row(fn)!.error_message, 'work=4');
  });

  Deno.test(`${fn}: a throw on attempt 1 schedules a retry and ends 'retrying' (not stranded)`, async () => {
    const h = await load(fn);
    const fake = new Fake();
    fake.route = (r) => r.url.pathname === '/rest/v1/market_calendar'
      ? new Response(JSON.stringify({ message: 'calendar down' }), { status: 500, headers: JSON_HEADERS })
      : undefined;
    const res = await run(fake, () => call(h));
    assertEquals(res.status, 500);
    assertEquals(fake.rpcs, ['schedule_snapshot_retry']);
    assertEquals(fake.statusWrites, ['running', 'retrying']);
  });

  Deno.test(`${fn}: a throw when the retry cannot be scheduled ends 'failed'`, async () => {
    const h = await load(fn);
    const fake = new Fake();
    fake.route = (r) => {
      if (r.url.pathname === '/rest/v1/market_calendar') {
        return new Response(JSON.stringify({ message: 'calendar down' }), { status: 500, headers: JSON_HEADERS });
      }
      if (r.url.pathname === '/rest/v1/rpc/schedule_snapshot_retry') {
        return new Response(JSON.stringify({ message: 'cron.schedule failed' }), { status: 400, headers: JSON_HEADERS });
      }
      return undefined;
    };
    await run(fake, () => call(h));
    assertEquals(fake.statusWrites, ['running', 'failed']);
    assertEquals(fake.row(fn)!.error_message, 'retry could not be scheduled');
  });

  Deno.test(`${fn}: a throw on the last attempt ends 'failed' without scheduling`, async () => {
    const h = await load(fn);
    const fake = new Fake();
    fake.route = (r) => r.url.pathname === '/rest/v1/market_calendar'
      ? new Response(JSON.stringify({ message: 'calendar down' }), { status: 500, headers: JSON_HEADERS })
      : undefined;
    const res = await run(fake, () => call(h, { 'X-Retry-Attempt': '3' }));
    assertEquals(res.status, 500);
    assertEquals(fake.rpcs, []);
    assertEquals(fake.statusWrites, ['running', 'failed']);
    assertFalse((await res.clone().text()).includes('calendar down'), 'internal error text must not reach the cron caller');
  });
}

// ---------------------------------------------------------------------------
// refresh-market-calendar (the new status row)
// ---------------------------------------------------------------------------

const RMC = 'refresh-market-calendar';

function alpaca(fake: Fake, respond: (r: Req) => Response) {
  const prev = fake.route;
  fake.route = (r) => r.url.hostname === 'paper-api.alpaca.markets' ? respond(r) : prev(r);
}

Deno.test('refresh-market-calendar: unauthenticated → 401, no row', async () => {
  const h = await load(RMC);
  const fake = new Fake();
  const res = await run(fake, () => call(h, { apikey: 'wrong' }));
  assertEquals(res.status, 401);
  assertEquals(fake.rows.size, 0);
});

Deno.test('refresh-market-calendar: Alpaca 401 → running then failed alpaca_fetch_failed (never "no sessions")', async () => {
  const h = await load(RMC);
  const fake = new Fake();
  alpaca(fake, () => new Response('forbidden', { status: 401 }));
  const res = await run(fake, () => call(h));
  assertEquals(res.status, 502);
  assertEquals(fake.statusWrites, ['running', 'failed']);
  assertEquals(fake.row(RMC)!.error_message, 'alpaca_fetch_failed status=401');
  assertEquals(fake.rpcs, [], 'nothing was applied');
});

Deno.test('refresh-market-calendar: an implausible 200 body → failed, nothing applied', async () => {
  const h = await load(RMC);
  const fake = new Fake();
  alpaca(fake, () => new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } }));
  const res = await run(fake, () => call(h));
  assertEquals(res.status, 502);
  assertEquals(fake.statusWrites, ['running', 'failed']);
  assertEquals(fake.rpcs, []);
});

Deno.test('refresh-market-calendar: a widened (04:00-20:00) day → failed non_regular_session, apply_market_calendar never called', async () => {
  const h = await load(RMC);
  const fake = new Fake();
  // The fixture is built from the window the handler REQUESTED (the fake reads the
  // start/end query params), not from a second clock read here: across UTC midnight
  // a separately computed window would hold an out-of-window row and the handler would
  // answer row_outside_requested_window instead.
  let widenedDays = 0;
  alpaca(fake, (r) => {
    const startIso = r.url.searchParams.get('start')!;
    const endIso = r.url.searchParams.get('end')!;
    const rows: unknown[] = [];
    // The widened day is the day at weekday-position 100 of the window: weekdays only
    // (a calendar has no weekend rows), so it always exists whatever day this runs.
    let n = 0;
    for (let d = new Date(startIso + 'T00:00:00Z'); d.toISOString().split('T')[0] <= endIso; d.setUTCDate(d.getUTCDate() + 1)) {
      if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue;
      const bad = n === 100;
      if (bad) widenedDays++;
      rows.push({ date: d.toISOString().split('T')[0], open: bad ? '04:00' : '09:30', close: bad ? '20:00' : '16:00' });
      n++;
    }
    return new Response(JSON.stringify(rows), { status: 200, headers: { 'content-type': 'application/json' } });
  });
  const res = await run(fake, () => call(h));
  assertEquals(res.status, 502);
  assertEquals(fake.statusWrites, ['running', 'failed']);
  assertEquals(fake.row(RMC)!.error_message!.startsWith('non_regular_session days=1 first='), true);
  assertEquals(fake.rpcs, [], 'the calendar was not touched');
  assertEquals(widenedDays, 1, 'the fixture held exactly one widened day');
});

// ---- refresh-market-calendar: no silent holiday (real handler, real exits) ----

/** The handler's own window: 120 days back, 90 ahead, UTC (index.ts). */
function rmcWindow(): { from: string; through: string } {
  const now = new Date();
  const f = new Date(now); f.setUTCDate(f.getUTCDate() - 120);
  const t = new Date(now); t.setUTCDate(t.getUTCDate() + 90);
  return { from: f.toISOString().split('T')[0], through: t.toISOString().split('T')[0] };
}
function rmcWeekdays(from: string, through: string): string[] {
  const out: string[] = [];
  for (let d = new Date(from + 'T00:00:00Z'); d.toISOString().split('T')[0] <= through; d.setUTCDate(d.getUTCDate() + 1)) {
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) out.push(d.toISOString().split('T')[0]);
  }
  return out;
}
const rmcJson = (v: unknown) => new Response(JSON.stringify(v), { status: 200, headers: JSON_HEADERS });
const rmcRows = (dates: string[]) => dates.map((date) => ({ date, open: '09:30', close: '16:00' }));

/** What the handler's table reads see: existing session dates and the previous coverage row. */
function rmcTables(fake: Fake, existing: string[] | 'error', coverage: { from: string; through: string } | null | 'error') {
  const prev = fake.route;
  fake.route = (r) => {
    if (r.url.pathname === '/rest/v1/market_calendar' && r.method === 'GET') {
      return existing === 'error'
        ? new Response(JSON.stringify({ message: 'calendar read down' }), { status: 500, headers: JSON_HEADERS })
        : rmcJson(existing.map((session_date) => ({ session_date })));
    }
    if (r.url.pathname === '/rest/v1/market_calendar_coverage' && r.method === 'GET') {
      return coverage === 'error'
        ? new Response(JSON.stringify({ message: 'coverage read down' }), { status: 500, headers: JSON_HEADERS })
        : rmcJson(coverage ? [{ covered_from: coverage.from, covered_through: coverage.through }] : []);
    }
    return prev(r);
  };
}

Deno.test('refresh-market-calendar: an existing weekday omitted → failed session_removed, apply_market_calendar never called', async () => {
  const h = await load(RMC);
  const fake = new Fake();
  const { from, through } = rmcWindow();
  const days = rmcWeekdays(from, through);
  const gone = days[10];
  rmcTables(fake, days, { from, through });
  alpaca(fake, () => rmcJson(rmcRows(days.filter((d) => d !== gone))));
  const res = await run(fake, () => call(h));
  assertEquals(res.status, 502);
  assertEquals(fake.statusWrites, ['running', 'failed']);
  assertEquals(fake.row(RMC)!.error_message, `session_removed days=1 first=${gone}`);
  assertEquals(fake.rpcs, [], 'the calendar was not touched');
});

Deno.test('refresh-market-calendar: the existing-rows read errors → failed existing_read_failed, apply never called (not read as "no rows")', async () => {
  const h = await load(RMC);
  const fake = new Fake();
  const { from, through } = rmcWindow();
  const days = rmcWeekdays(from, through);
  rmcTables(fake, 'error', null);
  alpaca(fake, () => rmcJson(rmcRows(days)));
  const res = await run(fake, () => call(h));
  assertEquals(res.status, 500);
  assertEquals(fake.statusWrites, ['running', 'failed']);
  assertEquals(fake.row(RMC)!.error_message, 'existing_read_failed');
  assertEquals(fake.rpcs, []);
});

Deno.test('refresh-market-calendar: the coverage-row read errors → failed existing_read_failed, apply never called', async () => {
  const h = await load(RMC);
  const fake = new Fake();
  const { from, through } = rmcWindow();
  const days = rmcWeekdays(from, through);
  rmcTables(fake, days, 'error');
  alpaca(fake, () => rmcJson(rmcRows(days)));
  const res = await run(fake, () => call(h));
  assertEquals(res.status, 500);
  assertEquals(fake.row(RMC)!.error_message, 'existing_read_failed');
  assertEquals(fake.rpcs, []);
});

Deno.test('refresh-market-calendar: a full page of existing rows (the PostgREST cap) → failed, never a silently truncated set', async () => {
  const h = await load(RMC);
  const fake = new Fake();
  const { from, through } = rmcWindow();
  const days = rmcWeekdays(from, through);
  const thousand = Array.from({ length: 1000 }, (_, i) => `2020-01-${String(i % 28 + 1).padStart(2, '0')}`);
  rmcTables(fake, thousand, { from, through });
  alpaca(fake, () => rmcJson(rmcRows(days)));
  const res = await run(fake, () => call(h));
  assertEquals(res.status, 500);
  assertEquals(fake.row(RMC)!.error_message, 'existing_read_failed');
  assertEquals(fake.rpcs, []);
});

Deno.test('refresh-market-calendar: two consecutive newly covered closed weekdays → failed consecutive_gap, apply never called', async () => {
  const h = await load(RMC);
  const fake = new Fake();
  const { from, through } = rmcWindow();
  const days = rmcWeekdays(from, through);
  const gap = days.slice(-3, -1);
  rmcTables(fake, days.filter((d) => d < gap[0]), { from, through: gap[0] });
  alpaca(fake, () => rmcJson(rmcRows(days.filter((d) => !gap.includes(d)))));
  const res = await run(fake, () => call(h));
  assertEquals(res.status, 502);
  assertEquals(fake.row(RMC)!.error_message, `consecutive_gap days=2 first=${gap[0]}`);
  assertEquals(fake.rpcs, []);
});

Deno.test('refresh-market-calendar: a Saturday row → failed weekend_session, apply never called', async () => {
  const h = await load(RMC);
  const fake = new Fake();
  const { from, through } = rmcWindow();
  const days = rmcWeekdays(from, through);
  const sat = new Date(from + 'T00:00:00Z');
  while (sat.getUTCDay() !== 6) sat.setUTCDate(sat.getUTCDate() + 1);
  const satIso = sat.toISOString().split('T')[0];
  rmcTables(fake, days, { from, through });
  alpaca(fake, () => rmcJson(rmcRows([...days, satIso].sort())));
  const res = await run(fake, () => call(h));
  assertEquals(res.status, 502);
  assertEquals(fake.row(RMC)!.error_message, `weekend_session days=1 first=${satIso} 09:30-16:00`);
  assertEquals(fake.rpcs, []);
});

Deno.test('refresh-market-calendar: the first-ever run (reads OK and empty) → applied, success', async () => {
  const h = await load(RMC);
  const fake = new Fake();
  const { from, through } = rmcWindow();
  const days = rmcWeekdays(from, through);
  rmcTables(fake, [], null);
  alpaca(fake, () => rmcJson(rmcRows(days)));
  const res = await run(fake, () => call(h));
  assertEquals(res.status, 200);
  assertEquals(fake.statusWrites, ['running', 'success']);
  assertEquals(fake.rpcs, ['apply_market_calendar']);
});

Deno.test('refresh-market-calendar: one newly covered closed weekday → applied, and the success message names it', async () => {
  const h = await load(RMC);
  const fake = new Fake();
  const { from, through } = rmcWindow();
  const days = rmcWeekdays(from, through);
  const closed = days[days.length - 1];
  rmcTables(fake, days.filter((d) => d < closed), { from, through: days[days.length - 2] });
  alpaca(fake, () => rmcJson(rmcRows(days.filter((d) => d !== closed))));
  const res = await run(fake, () => call(h));
  assertEquals(res.status, 200);
  assertEquals(fake.rpcs, ['apply_market_calendar']);
  assertEquals(fake.row(RMC)!.error_message!.includes(`closed weekdays added: ${closed}`), true);
});

// Keep LAST: tests in a file run in order, so this restores the env they overrode.
Deno.test('restore the environment this file overrode', () => {
  for (const [k, v] of SAVED_ENV) { if (v === undefined) Deno.env.delete(k); else Deno.env.set(k, v); }
});

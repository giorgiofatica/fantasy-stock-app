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
import { FakeStandings } from './fake_standings.ts';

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

/**
 * week_snapshots served as PostgREST serves the scorer's paged read (process-week-results/trades-read.ts
 * readWeekSnapshots): `id=gt.` keyset, order by id, `limit`, and the exact count in content-range. A row
 * without an id gets one from its position.
 */
// deno-lint-ignore no-explicit-any
function pagedSnapshots(url: URL, all: any[]): Response {
  let rows = all.map((s, i) => ({ id: s.id ?? `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`, ...s }));
  const after = url.searchParams.get('id');
  if (after?.startsWith('gt.')) rows = rows.filter((r) => r.id > after.slice(3));
  rows.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const total = rows.length;
  const page = rows.slice(0, Number(url.searchParams.get('limit') ?? Infinity));
  const range = page.length ? `0-${page.length - 1}` : '*';
  return new Response(JSON.stringify(page), { status: 200, headers: { 'content-type': 'application/json', 'content-range': `${range}/${total}` } });
}

function install(fake: Fake): () => void {
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: Request | URL | string, init?: RequestInit) => {
    const req = input instanceof Request ? input : null;
    const url = new URL(req ? req.url : String(input));
    const method = (req?.method ?? init?.method ?? 'GET').toUpperCase();
    const raw = req ? await req.text() : (init?.body as string | undefined);
    const body = raw ? JSON.parse(raw) : undefined;

    // One league in season whose (empty) standings are already right: the season steps ask before they run.
    const fromTable = method === 'GET' && url.pathname === '/rest/v1/leagues' && url.searchParams.get('select') === 'id'
      ? [{ id: 'L1' }]
      : new FakeStandings().answer(method, url, body);
    if (fromTable !== undefined) return new Response(JSON.stringify(fromTable), { status: 200, headers: JSON_HEADERS });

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
      // The weekly jobs' trading calendar (20261220000000): an empty calendar, like an empty table.
      if (name === 'trading_calendar_windows') {
        return new Response('[]', { status: 200, headers: JSON_HEADERS });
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
  assertEquals(fake.row(PWR)!.status, 'failed', 'a season step that was due and refused is never a success (J2)');
});

for (const [label, failLeague, expected] of [
  ['the league re-read fails', true, 'week_advance_league_read_failed: conn reset'],
  ['the week re-read fails', false, 'week_advance_matchups_read_failed: statement timeout'],
] as const) {
  Deno.test(`process-week-results: in-loop advance, ${label} → copied into skipped[] and counted (never a clean success)`, async () => {
    const h = await load(PWR);
    const fake = new Fake();
    const leaguePatches: string[] = [];
    // A week well in the past, whatever day this runs. The fake calendar is empty, so the week counts as
    // closed only by weekSurelyOverAt (the Saturday 00:00 ET after its Monday; a Sunday start belongs to the
    // NEXT Monday). Starting 5 days back made that a Saturday still to come every Friday evening (ET) until Saturday
    // 05:00Z: week_window_unknown instead of the refusal under test. Twelve days back puts it at least 5 days ago.
    const weekStart = new Date(Date.now() - 12 * 86_400_000).toISOString();
    const weekEnd = new Date(Date.now() - 8 * 86_400_000).toISOString();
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
        return pagedSnapshots(r.url, ['u1', 'u2'].map((u) => ({
          user_id: u, symbol: 'AAPL', quantity: 1, week_start_price: 100, week_end_price: null, entered_mid_week: false,
        })));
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
    // The fake's empty calendar names no schedule in force: an unreadable schedule answers 503 (#762).
    assertEquals(res.status, 503);
    assertEquals(leaguePatches, [], 'nothing advanced');
    const body = await res.json();
    assertEquals(body.schedule_read, 'failed');
    const reasons = body.skipped.map((s: { reason: string }) => s.reason);
    // Exactly the path intended: the matchup refused, then the advance refused.
    assertEquals(reasons, ['unscoreable_participant_no_close_price', expected]);
    const msg = fake.row(PWR)!.error_message!;
    assert(msg.includes('processed 0 matchups'), msg);
    assert(msg.includes('1 season transitions refused'), msg);
  });
}

// ---- A season step that was refused earlier the same day and now goes through (rule J2): the run scores
// nothing, but it did finish the work, so its success replaces the 'failed'. One case per step.
const okJson = (v: unknown) => new Response(JSON.stringify(v), { status: 200, headers: JSON_HEADERS });
const playoffGame = (id: string, round: number, position: number, t1: string | null, t2: string | null, winner: string | null) => ({
  id, week_number: 10 + round, is_playoff: true, playoff_round_number: round, bracket_position: position,
  team1_user_id: t1, team2_user_id: t2, team1_seed: t1 ? 1 : null, team2_seed: t2 ? 2 : null,
  team1_gain: winner ? 1 : null, team2_gain: winner ? -1 : null, winner_user_id: winner,
});
const isLeagues = (r: Req, key: string, value: string) =>
  r.method === 'GET' && r.url.pathname === '/rest/v1/leagues' && r.url.searchParams.get(key) === value;
const isMatchups = (r: Req) => r.method === 'GET' && r.url.pathname === '/rest/v1/matchups' && !isPendingQuery(r);
const STEPS: Record<string, { wrote: (r: Req) => boolean; route: Route }> = {
  'the next week': {
    wrote: (r) => r.method === 'PATCH' && r.url.pathname === '/rest/v1/leagues',
    route: (r) => {
      if (isLeagues(r, 'season_status', 'in.(active,playoffs)')) {
        return okJson([{ id: 'L1', season_status: 'active', current_week: 3, num_weeks: 10, playoff_teams: 4 }]);
      }
      if (isMatchups(r) && r.url.searchParams.get('week_number') === 'eq.3') {
        return okJson([{ id: 'm1', is_playoff: false, team1_user_id: 'a', team2_user_id: 'b', team1_gain: 1, team2_gain: -1 }]);
      }
      if (isMatchups(r) && r.url.searchParams.get('week_number') === 'eq.4') {
        return okJson([{ id: 'm2', is_playoff: false, team1_user_id: 'a', team2_user_id: 'b', team1_gain: null, team2_gain: null }]);
      }
      if (r.method === 'PATCH' && r.url.pathname === '/rest/v1/leagues') return okJson([{ id: 'L1' }]);
      return undefined;
    },
  },
  'the playoffs starting': {
    wrote: (r) => r.url.pathname === '/rest/v1/rpc/start_league_playoffs',
    route: (r) => {
      if (isLeagues(r, 'draft_status', 'eq.completed')) {
        return okJson([{
          id: 'L1', league_type: 'matchup', season_status: 'active', draft_status: 'completed',
          current_week: 10, num_weeks: 10, playoff_teams: 2,
        }]);
      }
      if (isMatchups(r) && r.url.searchParams.get('select') === 'week_end') return okJson([{ week_end: '2026-12-18T21:00:00.000Z' }]);
      if (isMatchups(r)) return okJson([{ id: 'm1', is_playoff: false, team1_gain: 1, team2_user_id: 'b', team2_gain: -1 }]);
      if (r.url.pathname === '/rest/v1/rpc/league_standings_ranked') return okJson([{ user_id: 'a', rank: 1 }, { user_id: 'b', rank: 2 }]);
      if (r.url.pathname === '/rest/v1/rpc/start_league_playoffs') return okJson({ status: 'started' });
      return undefined;
    },
  },
  'a winner moving on': {
    wrote: (r) => r.method === 'PATCH' && r.url.pathname === '/rest/v1/matchups',
    route: (r) => {
      if (isLeagues(r, 'season_status', 'eq.playoffs')) return okJson([{ id: 'L1', playoff_teams: 4 }]);
      if (isMatchups(r)) {
        return okJson([playoffGame('s0', 1, 0, 'a', 'd', 'a'), playoffGame('s1', 1, 1, 'b', 'c', null), playoffGame('f', 2, 0, null, null, null)]);
      }
      if (r.method === 'PATCH' && r.url.pathname === '/rest/v1/matchups') return okJson([{ id: 'f' }]);
      return undefined;
    },
  },
  'a season finishing': {
    wrote: (r) => r.url.pathname === '/rest/v1/rpc/complete_league_season',
    route: (r) => {
      if (isLeagues(r, 'season_status', 'eq.playoffs')) return okJson([{ id: 'L1', playoff_teams: 2 }]);
      if (isMatchups(r)) return okJson([playoffGame('f', 1, 0, 'a', 'b', 'a')]);
      return undefined;
    },
  },
};
for (const [label, step] of Object.entries(STEPS)) {
  Deno.test(`process-week-results: ${label}, refused earlier today, goes through with nothing to score: the 'failed' is replaced (J2)`, async () => {
    const h = await load(PWR);
    const fake = new Fake();
    fake.seed(PWR, 'failed', 'work=0 processed 0 matchups: no pending matchups; 1 season transitions refused');
    let wrote = 0;
    fake.route = (r) => { if (step.wrote(r)) wrote++; return step.route(r); };
    const res = await run(fake, () => call(h));
    const body = await res.json();
    assertEquals([res.status, body.processed, body.skipped], [200, 0, []], JSON.stringify(body));
    assertEquals(wrote, 1, 'the step was written once');
    const row = fake.row(PWR)!;
    assertEquals(row.status, 'success', row.error_message ?? 'null');
    assert(row.error_message!.startsWith('work=1 ') && row.error_message!.includes('1 season steps finished'), row.error_message!);
  });
}

const resetReply = (reset: number, failed: unknown[] = []): Route => (r) =>
  r.url.pathname === '/rest/v1/rpc/reset_due_waiver_orders' ? okJson({ reset, failed }) : undefined;

Deno.test("process-week-results: a waiver order reset that failed earlier today goes through on a quiet run: the 'failed' is replaced (J2)", async () => {
  const h = await load(PWR);
  const fake = new Fake();
  fake.seed(PWR, 'failed', 'processed 0 matchups: no pending matchups; waiver order reset FAILED (57014)');
  fake.route = resetReply(2);
  const res = await run(fake, () => call(h));
  assertEquals(res.status, 200);
  const row = fake.row(PWR)!;
  assertEquals(row.status, 'success', row.error_message ?? 'null');
  assert(row.error_message!.startsWith('work=2 ') && row.error_message!.endsWith('; waiver orders reset 2'), row.error_message!);
});

Deno.test('process-week-results: a quiet run that finishes a season step but fails the waiver reset says both', async () => {
  const h = await load(PWR);
  const fake = new Fake();
  const step = STEPS['the next week'];
  fake.route = (r) => resetReply(0, [{ league_id: 'L2', error: 'x' }])(r) ?? step.route(r);
  const res = await run(fake, () => call(h));
  assertEquals(res.status, 200);
  const row = fake.row(PWR)!;
  assertEquals(row.status, 'failed');
  assert(row.error_message!.includes('1 season steps finished') && row.error_message!.includes('waiver order reset FAILED'), row.error_message!);
});

Deno.test("process-week-results: a run that did nothing at all does not clear an earlier 'failed'", async () => {
  const h = await load(PWR);
  const fake = new Fake();
  fake.seed(PWR, 'failed', 'work=0 processed 0 matchups: no pending matchups; 1 season transitions refused');
  const res = await run(fake, () => call(h));
  assertEquals(res.status, 200);
  assertEquals(fake.row(PWR)!.status, 'failed');
});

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
    fake.route = (r) => r.url.pathname === '/rest/v1/rpc/trading_calendar_windows'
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
      if (r.url.pathname === '/rest/v1/rpc/trading_calendar_windows') {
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
    fake.route = (r) => r.url.pathname === '/rest/v1/rpc/trading_calendar_windows'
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
//
// Every fixture below is built from the window the handler REQUESTED (the fake Alpaca
// reads the start/end query params), never from a second clock read in the test: across
// UTC midnight a separately computed window would disagree with the handler's.

type Win = { from: string; through: string; days: string[] };
type Scenario = {
  raw: unknown[];
  existing: string[] | 'error' | { rows: string[]; count: number | null };
  coverage: { from: string; through: string } | null | 'error' | 'two-rows';
};

const rmcJson = (v: unknown, range = '*/0') =>
  new Response(JSON.stringify(v), { status: 200, headers: { ...JSON_HEADERS, 'content-range': range } });
const rmcRows = (dates: string[]) => dates.map((date) => ({ date, open: '09:30', close: '16:00' }));
function rmcWeekdays(from: string, through: string): string[] {
  const out: string[] = [];
  for (let d = new Date(from + 'T00:00:00Z'); d.toISOString().split('T')[0] <= through; d.setUTCDate(d.getUTCDate() + 1)) {
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) out.push(d.toISOString().split('T')[0]);
  }
  return out;
}

/** Wires Alpaca + the two table reads for one scenario, all derived from the requested window. */
function rmcScenario(fake: Fake, build: (w: Win) => Scenario) {
  let sc: Scenario | undefined;
  const prev = fake.route;
  fake.route = (r) => {
    if (r.method === 'GET' && r.url.pathname === '/rest/v1/market_calendar' && sc) {
      const e = sc.existing;
      if (e === 'error') return new Response(JSON.stringify({ message: 'calendar read down' }), { status: 500, headers: JSON_HEADERS });
      const rows = Array.isArray(e) ? e : e.rows;
      const count = Array.isArray(e) ? e.length : e.count;
      return rmcJson(rows.map((session_date) => ({ session_date })), count === null ? '*/*' : rows.length ? `0-${rows.length - 1}/${count}` : `*/${count}`);
    }
    if (r.method === 'GET' && r.url.pathname === '/rest/v1/market_calendar_coverage' && sc) {
      const c = sc.coverage;
      if (c === 'error') return new Response(JSON.stringify({ message: 'coverage read down' }), { status: 500, headers: JSON_HEADERS });
      const row = (from: string, through: string) => ({ covered_from: from, covered_through: through });
      return rmcJson(c === null ? [] : c === 'two-rows' ? [row('2026-01-01', '2026-06-01'), row('2026-01-01', '2026-06-01')] : [row(c.from, c.through)]);
    }
    return prev(r);
  };
  alpaca(fake, (r) => {
    const from = r.url.searchParams.get('start')!;
    const through = r.url.searchParams.get('end')!;
    sc = build({ from, through, days: rmcWeekdays(from, through) });
    return rmcJson(sc.raw);
  });
}

async function rmcRun(fake: Fake) {
  const h = await load(RMC);
  return await run(fake, () => call(h));
}

Deno.test('refresh-market-calendar: an existing weekday omitted → failed session_removed, apply never called', async () => {
  const fake = new Fake();
  let gone = '';
  rmcScenario(fake, (w) => {
    gone = w.days[10];
    return { raw: rmcRows(w.days.filter((d) => d !== gone)), existing: w.days, coverage: { from: w.from, through: w.through } };
  });
  const res = await rmcRun(fake);
  assertEquals(res.status, 502);
  assertEquals(fake.statusWrites, ['running', 'failed']);
  assertEquals(fake.row(RMC)!.error_message, `session_removed days=1 first=${gone}`);
  assertEquals(fake.rpcs, [], 'the calendar was not touched');
});

Deno.test('refresh-market-calendar: a closed weekday returning WITH a session → failed session_added, apply never called', async () => {
  const fake = new Fake();
  let back = '';
  rmcScenario(fake, (w) => {
    back = w.days[10];
    return { raw: rmcRows(w.days), existing: w.days.filter((d) => d !== back), coverage: { from: w.from, through: w.through } };
  });
  const res = await rmcRun(fake);
  assertEquals(res.status, 502);
  assertEquals(fake.statusWrites, ['running', 'failed']);
  assertEquals(fake.row(RMC)!.error_message, `session_added days=1 first=${back}`);
  assertEquals(fake.rpcs, []);
});

Deno.test('refresh-market-calendar: the calendar read errors → failed existing_read_failed, apply never called (not "no rows")', async () => {
  const fake = new Fake();
  rmcScenario(fake, (w) => ({ raw: rmcRows(w.days), existing: 'error', coverage: null }));
  const res = await rmcRun(fake);
  assertEquals(res.status, 500);
  assertEquals(fake.statusWrites, ['running', 'failed']);
  assertEquals(fake.row(RMC)!.error_message, 'existing_read_failed:calendar_error');
  assertEquals(fake.rpcs, []);
});

Deno.test('refresh-market-calendar: the COVERAGE read errors → failed, apply never called (never a "first-ever run")', async () => {
  const fake = new Fake();
  rmcScenario(fake, (w) => ({ raw: rmcRows(w.days), existing: [], coverage: 'error' }));
  const res = await rmcRun(fake);
  assertEquals(res.status, 500);
  assertEquals(fake.row(RMC)!.error_message, 'existing_read_failed:coverage_error');
  assertEquals(fake.rpcs, []);
});

Deno.test('refresh-market-calendar: stored rows but NO coverage row → failed coverage_missing, apply never called (not a first-ever run)', async () => {
  const fake = new Fake();
  rmcScenario(fake, (w) => ({ raw: rmcRows(w.days), existing: w.days, coverage: null }));
  const res = await rmcRun(fake);
  assertEquals(res.status, 500);
  assertEquals(fake.row(RMC)!.error_message, 'existing_read_failed:coverage_missing');
  assertEquals(fake.rpcs, []);
});

Deno.test('refresh-market-calendar: more than one coverage row → failed, apply never called', async () => {
  const fake = new Fake();
  rmcScenario(fake, (w) => ({ raw: rmcRows(w.days), existing: w.days, coverage: 'two-rows' }));
  const res = await rmcRun(fake);
  assertEquals(res.status, 500);
  assertEquals(fake.row(RMC)!.error_message, 'existing_read_failed:coverage_rows');
  assertEquals(fake.rpcs, []);
});

Deno.test('refresh-market-calendar: a TRUNCATED existing-rows read (count says more than came back) → failed, apply never called', async () => {
  const fake = new Fake();
  rmcScenario(fake, (w) => ({
    raw: rmcRows(w.days),
    // the server returned 20 rows of the real set (e.g. a max-rows cap): a count mismatch
    existing: { rows: w.days.slice(0, 20), count: w.days.length },
    coverage: { from: w.from, through: w.through },
  }));
  const res = await rmcRun(fake);
  assertEquals(res.status, 500);
  assertEquals(fake.row(RMC)!.error_message, 'existing_read_failed:calendar_count');
  assertEquals(fake.rpcs, []);
});

Deno.test('refresh-market-calendar: an existing-rows read with NO count → failed (completeness cannot be proven)', async () => {
  const fake = new Fake();
  rmcScenario(fake, (w) => ({ raw: rmcRows(w.days), existing: { rows: w.days, count: null }, coverage: { from: w.from, through: w.through } }));
  const res = await rmcRun(fake);
  assertEquals(res.status, 500);
  assertEquals(fake.row(RMC)!.error_message, 'existing_read_failed:calendar_count');
  assertEquals(fake.rpcs, []);
});

Deno.test('refresh-market-calendar: a full page of existing rows (the explicit limit) → failed, never a silently cut-off set', async () => {
  const fake = new Fake();
  const thousand = Array.from({ length: 1000 }, (_, i) => `2020-01-${String(i % 28 + 1).padStart(2, '0')}`);
  rmcScenario(fake, (w) => ({ raw: rmcRows(w.days), existing: { rows: thousand, count: 1000 }, coverage: { from: w.from, through: w.through } }));
  const res = await rmcRun(fake);
  assertEquals(res.status, 500);
  assertEquals(fake.row(RMC)!.error_message, 'existing_read_failed:calendar_limit');
  assertEquals(fake.rpcs, []);
});

Deno.test('refresh-market-calendar: the calendar read asks for an explicit order and an explicit limit (the count is proven by every success path)', async () => {
  const fake = new Fake();
  rmcScenario(fake, (w) => ({ raw: rmcRows(w.days), existing: w.days, coverage: { from: w.from, through: w.through } }));
  // Installed AFTER the scenario so it sees the request before the scenario answers it.
  let seen: URL | undefined;
  const answer = fake.route;
  fake.route = (r) => {
    if (r.method === 'GET' && r.url.pathname === '/rest/v1/market_calendar') seen = r.url;
    return answer(r);
  };
  const res = await rmcRun(fake);
  assertEquals(res.status, 200, 'with count:exact requested the read is complete, so the run applies');
  assertEquals(seen?.searchParams.get('order'), 'session_date.asc');
  assertEquals(seen?.searchParams.get('limit'), '1000');
});

Deno.test('refresh-market-calendar: two consecutive newly covered closed weekdays → failed consecutive_gap, apply never called', async () => {
  const fake = new Fake();
  let gap: string[] = [];
  rmcScenario(fake, (w) => {
    gap = w.days.slice(-3, -1);
    return { raw: rmcRows(w.days.filter((d) => !gap.includes(d))), existing: w.days.filter((d) => d < gap[0]), coverage: { from: w.from, through: gap[0] } };
  });
  const res = await rmcRun(fake);
  assertEquals(res.status, 502);
  assertEquals(fake.row(RMC)!.error_message, `consecutive_gap days=2 first=${gap[0]} dates=${gap.join(',')}`);
  assertEquals(fake.rpcs, []);
});

Deno.test('refresh-market-calendar: a Saturday row → failed weekend_session, apply never called', async () => {
  const fake = new Fake();
  let satIso = '';
  rmcScenario(fake, (w) => {
    const sat = new Date(w.from + 'T00:00:00Z');
    while (sat.getUTCDay() !== 6) sat.setUTCDate(sat.getUTCDate() + 1);
    satIso = sat.toISOString().split('T')[0];
    return { raw: rmcRows([...w.days, satIso].sort()), existing: w.days, coverage: { from: w.from, through: w.through } };
  });
  const res = await rmcRun(fake);
  assertEquals(res.status, 502);
  assertEquals(fake.row(RMC)!.error_message, `weekend_session days=1 first=${satIso} 09:30-16:00`);
  assertEquals(fake.rpcs, []);
});

Deno.test('refresh-market-calendar: the first-ever run (reads OK and empty) → applied, success', async () => {
  const fake = new Fake();
  rmcScenario(fake, (w) => ({ raw: rmcRows(w.days), existing: [], coverage: null }));
  const res = await rmcRun(fake);
  assertEquals(res.status, 200);
  assertEquals(fake.statusWrites, ['running', 'success']);
  assertEquals(fake.rpcs, ['apply_market_calendar']);
});

Deno.test('refresh-market-calendar: one newly covered closed weekday → applied, and the success message names it', async () => {
  const fake = new Fake();
  let closed = '';
  rmcScenario(fake, (w) => {
    closed = w.days[w.days.length - 1];
    return { raw: rmcRows(w.days.filter((d) => d !== closed)), existing: w.days.filter((d) => d < closed), coverage: { from: w.from, through: w.days[w.days.length - 2] } };
  });
  const res = await rmcRun(fake);
  assertEquals(res.status, 200);
  assertEquals(fake.rpcs, ['apply_market_calendar']);
  assertEquals(fake.row(RMC)!.error_message!.includes(`closed weekdays added: ${closed}`), true);
});

Deno.test('refresh-market-calendar: a newly covered weekday that gains a session is NOT flagged → applied', async () => {
  const fake = new Fake();
  rmcScenario(fake, (w) => ({
    raw: rmcRows(w.days),
    existing: w.days.slice(0, -2),
    coverage: { from: w.from, through: w.days[w.days.length - 3] },
  }));
  const res = await rmcRun(fake);
  assertEquals(res.status, 200);
  assertEquals(fake.rpcs, ['apply_market_calendar']);
});

// Keep LAST: tests in a file run in order, so this restores the env they overrode.
Deno.test('restore the environment this file overrode', () => {
  for (const [k, v] of SAVED_ENV) { if (v === undefined) Deno.env.delete(k); else Deno.env.set(k, v); }
});

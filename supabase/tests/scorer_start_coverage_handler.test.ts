/**
 * The scorer's per-stock start gate through the REAL process-week-results handler (price spec
 * section 7, second ruling of 2026-12-21; ../functions/process-week-results/start-coverage.ts).
 *
 * Off `regular`, snapshot-week-start writes each stock's starting price when it arrives, so a
 * manager can have rows for some of the stocks they held at the week's open and not others. Such a
 * manager is never scored: the matchup is refused per participant with
 * 'unscoreable_participant_no_start_price', nothing is written (team1_gain stays NULL), and once the
 * missing row exists the next run scores it (the refusal clears by itself). Under `regular` the same
 * fully-snapshotted week scores exactly as it does under `extended` once complete.
 *
 * HOW (the fallback_scorer_schedule_handler.test.ts pattern): Deno.serve is replaced while the module
 * loads so the handler is captured; globalThis.fetch is a fake PostgREST (one pending week-2 matchup,
 * two weeks back so it is certainly over; drafts; week_snapshots from `db.snapshots`; the trading
 * calendar under the chosen schedule). Alpaca is never needed: every scored manager has rows.
 *
 * Run:
 *   deno test --allow-read --allow-env supabase/tests/scorer_start_coverage_handler.test.ts
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { FakeStandings } from './fake_standings.ts';
import { etWallClockToUtc } from '../functions/_shared/week-window.ts';

const CRON_KEY = 'test-cron-key-not-a-secret';
const FAKE_ENV: Record<string, string> = {
  SB_SECRET_KEY_CRON: CRON_KEY,
  SUPABASE_URL: 'http://stub.supabase.test',
  SB_SECRET_KEY_INTERNAL: 'test-internal-key-not-a-secret',
  ALPACA_API_KEY: 'test-alpaca-id',
  ALPACA_API_SECRET: 'test-alpaca-secret',
};
const SAVED_ENV = new Map(Object.keys(FAKE_ENV).map((k) => [k, Deno.env.get(k)]));
for (const [k, v] of Object.entries(FAKE_ENV)) Deno.env.set(k, v);

const LEAGUE = '55555555-5555-5555-5555-555555555555';
const MATCHUP = '66666666-6666-6666-6666-666666666666';
const A = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

// deno-lint-ignore no-explicit-any
type Json = any;
type Schedule = 'regular' | 'extended';

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const addDays = (d: string, n: number) => day(Date.parse(`${d}T12:00:00Z`) + n * DAY);

function calendar(schedule: Schedule): { rows: Json[]; from: string; through: string } {
  const rows: Json[] = [];
  const from = day(Date.now() - 40 * DAY), through = day(Date.now() + 20 * DAY);
  for (let d = from; d <= through; d = addDays(d, 1)) {
    const dow = new Date(`${d}T12:00:00Z`).getUTCDay();
    if (dow === 0 || dow === 6) continue;
    const [opensAt, closesAt] = schedule === 'regular'
      ? [etWallClockToUtc(d, '09:30'), etWallClockToUtc(d, '16:00')]
      : [etWallClockToUtc(addDays(d, -1), '21:00'), etWallClockToUtc(d, '20:00')];
    rows.push({ session_date: d, open_et: '09:30:00', close_et: '16:00:00', schedule, opens_at: opensAt.toISOString(), closes_at: closesAt.toISOString() });
  }
  return { rows, from, through };
}

// Two weeks back: certainly over under any schedule.
const WEEK_START = new Date(Date.now() - 14 * DAY - 96 * HOUR).toISOString();
const WEEK_END = new Date(Date.now() - 14 * DAY - 2 * HOUR).toISOString();
function matchupRow(): Json {
  return {
    id: MATCHUP, league_id: LEAGUE, week_number: 2, team1_user_id: A, team2_user_id: B,
    team1_gain: null, team1_seed: null, team2_seed: null, week_start: WEEK_START, week_end: WEEK_END,
    is_playoff: false, playoff_round: null, playoff_round_number: null, bracket_position: null,
    leagues: { id: LEAGUE, league_type: 'matchup', current_week: 99, num_weeks: 8, playoff_teams: 4 },
  };
}

// A held AAA (10) and NTX (3) at the open; B held BBB (10). No trades.
const DRAFTS = [
  { user_id: A, symbol: 'AAA', entry_price: 100, quantity: 10 },
  { user_id: A, symbol: 'NTX', entry_price: 100, quantity: 3 },
  { user_id: B, symbol: 'BBB', entry_price: 100, quantity: 10 },
];
const AAA = { user_id: A, symbol: 'AAA', quantity: 10, week_start_price: 100, week_end_price: 110, entered_mid_week: false }; // +100
const BBB = { user_id: B, symbol: 'BBB', quantity: 10, week_start_price: 100, week_end_price: 105, entered_mid_week: false }; // +50
const NTX = { user_id: A, symbol: 'NTX', quantity: 3, week_start_price: 55, week_end_price: 45, entered_mid_week: false }; //   -30

const JSON_HEADERS = { 'content-type': 'application/json', 'content-range': '*/0' };
const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });

interface Run { patches: Json[]; alpaca: URL[]; status: number; body: Json; statusWrites: Json[] }
/**
 * `trades`: the league's trades, served as PostgREST would: filters on created_at and id, order by id,
 * `limit`, and at most MAX_ROWS rows per response whatever the limit (the cap that made one unpaged
 * read return an arbitrary subset). `countSkew` is added to the exact count, to fake a set that changed
 * under the read.
 */
const db: {
  result: Json | null; snapshots: Json[]; trades: Json[]; countSkew: number; noCount: boolean; weekReadOnly: boolean;
  snapCountSkew: number; snapNoCount: boolean;
} = { result: null, snapshots: [], trades: [], countSkew: 0, noCount: false, weekReadOnly: false, snapCountSkew: 0, snapNoCount: false };
const MAX_ROWS = 1000;
function serveTrades(url: URL, prefer: string): Response {
  let rows = db.trades.filter((t) => `eq.${t.league_id}` === url.searchParams.get('league_id'));
  for (const [k, v] of url.searchParams.entries()) {
    const op = v.slice(0, v.indexOf('.')), val = v.slice(v.indexOf('.') + 1);
    if (k === 'created_at') {
      const ms = Date.parse(val);
      rows = rows.filter((t) => op === 'lte' ? Date.parse(t.created_at) <= ms : op === 'gte' ? Date.parse(t.created_at) >= ms
        : op === 'lt' ? Date.parse(t.created_at) < ms : true);
    }
    if (k === 'id' && op === 'gt') rows = rows.filter((t) => t.id > val);
  }
  if ((url.searchParams.get('order') ?? '').startsWith('id')) rows = [...rows].sort((a, b) => (a.id < b.id ? -1 : 1));
  const total = rows.length;
  const limit = Number(url.searchParams.get('limit') ?? Infinity);
  const page = rows.slice(0, Math.min(limit, MAX_ROWS));
  const range = page.length ? `0-${page.length - 1}` : '*';
  // `weekReadOnly`: the skew / missing count applies only to the week's own read (the one with a lower bound).
  const targeted = !db.weekReadOnly || url.searchParams.getAll('created_at').some((v) => v.startsWith('gte.'));
  const count = prefer.includes('count=exact') && !(db.noCount && targeted) ? String(total + (targeted ? db.countSkew : 0)) : '*';
  return new Response(JSON.stringify(page), { status: 200, headers: { 'content-type': 'application/json', 'content-range': `${range}/${count}` } });
}

/**
 * `week_snapshots`, served the same way (id filter, order by id, limit, the MAX_ROWS cap, an exact count
 * when asked). A fixture row without an id gets one from its position. `snapCountSkew` / `snapNoCount`
 * fault this read alone.
 */
const snapId = (i: number) => `11111111-0000-4000-8000-${String(i).padStart(12, '0')}`;
function serveSnapshots(url: URL, prefer: string): Response {
  let rows = db.snapshots.map((s, i) => ({ id: s.id ?? snapId(i), ...s }));
  const after = url.searchParams.get('id');
  if (after?.startsWith('gt.')) rows = rows.filter((r) => r.id > after.slice(3));
  if ((url.searchParams.get('order') ?? '').startsWith('id')) rows = [...rows].sort((a, b) => (a.id < b.id ? -1 : 1));
  const total = rows.length;
  const page = rows.slice(0, Math.min(Number(url.searchParams.get('limit') ?? Infinity), MAX_ROWS));
  const range = page.length ? `0-${page.length - 1}` : '*';
  const count = prefer.includes('count=exact') && !db.snapNoCount ? String(total + db.snapCountSkew) : '*';
  return new Response(JSON.stringify(page), { status: 200, headers: { 'content-type': 'application/json', 'content-range': `${range}/${count}` } });
}

async function run(schedule: Schedule): Promise<Run> {
  const statusWrites: Json[] = [];
  const patches: Json[] = [];
  const alpaca: URL[] = [];
  const cal = calendar(schedule);
  const table = new FakeStandings(() => [A, B], () => db.result ? [{ ...matchupRow(), ...db.result }] : []);
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: Request | URL | string, init?: RequestInit) => {
    const req = input instanceof Request ? input : null;
    const url = new URL(req ? req.url : String(input));
    const method = (req?.method ?? init?.method ?? 'GET').toUpperCase();
    const raw = req ? await req.text() : (init?.body as string | undefined);
    const body = raw ? JSON.parse(raw) : undefined;
    const accept = new Headers(req?.headers ?? init?.headers).get('accept') ?? '';
    if (url.hostname !== 'stub.supabase.test') {
      alpaca.push(url);
      return ok({});
    }
    const p = url.pathname;
    const fromTable = table.answer(method, url, body);
    if (fromTable !== undefined) return ok(fromTable);
    if (p === '/rest/v1/matchups' && method === 'PATCH') {
      patches.push({ id: url.searchParams.get('id'), body });
      if (url.searchParams.get('id') === `eq.${MATCHUP}` && body?.team1_gain != null) db.result = body;
      return ok([]);
    }
    if (p === '/rest/v1/matchups' && method === 'GET' && (url.searchParams.get('select') ?? '').includes('leagues!inner')) {
      return ok(db.result ? [] : [matchupRow()]);
    }
    if (p === '/rest/v1/week_snapshots') return serveSnapshots(url, new Headers(req?.headers ?? init?.headers).get('prefer') ?? '');
    if (p === '/rest/v1/drafts') return ok(DRAFTS);
    if (p === '/rest/v1/trades' && method === 'GET') {
      return serveTrades(url, new Headers(req?.headers ?? init?.headers).get('prefer') ?? '');
    }
    if (p === '/rest/v1/leagues' && accept.includes('vnd.pgrst.object')) return ok({ current_week: 99, season_status: 'active' });
    if (p === '/rest/v1/cron_job_status' && (method === 'POST' || method === 'PATCH')) {
      statusWrites.push(Array.isArray(body) ? body[0] : body);
      return method === 'POST' ? new Response(null, { status: 201 }) : ok([body]);
    }
    if (p === '/rest/v1/rpc/trading_calendar_windows') {
      return new Response(JSON.stringify(cal.rows), {
        status: 200, headers: { ...JSON_HEADERS, 'content-range': `0-${cal.rows.length - 1}/${cal.rows.length}` },
      });
    }
    if (p === '/rest/v1/market_calendar_coverage' && accept.includes('vnd.pgrst.object')) {
      return ok({ covered_from: cal.from, covered_through: cal.through });
    }
    if (p === '/rest/v1/rpc/reset_due_waiver_orders') return ok({ reset: 0, failed: [] });
    if (p.startsWith('/rest/v1/rpc/')) return ok(null);
    if (method === 'POST') return new Response(null, { status: 201 });
    return ok([]);
  }) as typeof fetch;

  const o = { log: console.log, error: console.error, warn: console.warn };
  const errors: string[] = [];
  console.log = console.warn = () => {};
  console.error = (...a: unknown[]) => { errors.push(a.map(String).join(' ')); };
  try {
    const h = await load();
    const res = await h(new Request('http://localhost/fn', {
      method: 'POST', headers: { apikey: CRON_KEY, 'content-type': 'application/json' }, body: '{}',
    }));
    return { patches, alpaca, status: res.status, body: { ...(await res.json()), __errors: errors }, statusWrites };
  } finally {
    Object.assign(console, o);
    globalThis.fetch = original;
  }
}

type Handler = (req: Request) => Promise<Response>;
let handler: Handler | undefined;
async function load(): Promise<Handler> {
  if (handler) return handler;
  let captured: Handler | undefined;
  const original = Deno.serve;
  // deno-lint-ignore no-explicit-any
  (Deno as any).serve = (h: Handler) => { captured = h; return {}; };
  try {
    await import(new URL('../functions/process-week-results/index.ts', import.meta.url).href);
  } finally {
    Deno.serve = original;
  }
  assert(captured, 'process-week-results/index.ts did not call Deno.serve');
  handler = captured;
  return captured;
}

const resultPatches = (r: Run) => r.patches.filter((x) => x.id === `eq.${MATCHUP}`);
const refusedWith = (reason: string) => [{ league_id: LEAGUE, week_number: 2, matchup_id: MATCHUP, reason }];

for (const schedule of ['extended', 'regular'] as const) {
  Deno.test(`${schedule}: a manager with ONE stock held at the open still missing its start row is NOT scored (every other row closed); refused, nothing written`, async () => {
    db.result = null;
    db.snapshots = [AAA, BBB];
    const r = await run(schedule);
    assertEquals(r.status, 200, JSON.stringify(r.body));
    assertEquals(resultPatches(r), [], 'scored on part of a portfolio');
    assertEquals(r.body.processed, 0);
    assertEquals(r.body.skipped, refusedWith('unscoreable_participant_no_start_price'));
    assert(r.body.__errors.some((e: string) => e.includes('no starting price for [NTX] held at the open')), r.body.__errors.join(' | '));
    // (Under `regular` the handler's existing batch price read still runs; that read is unchanged.)
    if (schedule === 'extended') assertEquals(r.alpaca.map(String), [], 'no price is read off regular');
  });
}

Deno.test('a mid-week-purchase row for the open-held stock is not its starting price: still refused', async () => {
  db.result = null;
  db.snapshots = [AAA, BBB, { ...NTX, entered_mid_week: true }];
  const r = await run('extended');
  assertEquals(resultPatches(r), []);
  assertEquals(r.body.skipped, refusedWith('unscoreable_participant_no_start_price'));
});

Deno.test('RECOVERABLE (J3): run 1 refuses; the missing start row is written; run 2 scores the SAME matchup from every stock', async () => {
  db.result = null;
  db.snapshots = [AAA, BBB];
  const r1 = await run('extended');
  assertEquals([resultPatches(r1), r1.body.processed], [[], 0]);
  db.snapshots = [AAA, BBB, NTX];
  const r2 = await run('extended');
  const scored = resultPatches(r2);
  assertEquals(scored.length, 1, JSON.stringify(r2.body));
  // A = AAA +100 and NTX -30 = +70 (NOT +100, the score of part of the portfolio); B = +50.
  assertEquals([scored[0].body.winner_user_id, scored[0].body.team1_gain, scored[0].body.team2_gain, scored[0].body.outcome_reason],
    [A, 70, 50, 'dollar_gain']);
  assertEquals([r2.status, r2.body.processed, r2.body.skipped ?? []], [200, 1, []]);
});

Deno.test('the same complete week scores the same under `regular` and `extended` (whichever run wrote which row)', async () => {
  const out: Json[] = [];
  for (const schedule of ['regular', 'extended'] as const) {
    db.result = null;
    db.snapshots = [NTX, BBB, AAA]; // order of writing does not matter
    const r = await run(schedule);
    const scored = resultPatches(r);
    assertEquals(scored.length, 1, JSON.stringify(r.body));
    out.push([scored[0].body.winner_user_id, scored[0].body.team1_gain, scored[0].body.team2_gain, scored[0].body.team1_percent_gain]);
  }
  assertEquals(out[0], out[1]);
  assertEquals(out[0].slice(0, 3), [A, 70, 50]);
});

// ---------------------------------------------------------------------------
// The ledger read is PAGED (../functions/process-week-results/trades-read.ts). A league past the
// 1000-row cap, with the SELLs that decide the answer sitting past row 1000: A sold NTX before the
// open (so A held only AAA), and B sold all of BBB before it (so B is provably flat, 'cash_only').
// ---------------------------------------------------------------------------
const F = 'ffffffff-ffff-ffff-ffff-ffffffffffff'; // a third manager in the league, not in this matchup
const tradeId = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
const BEFORE_OPEN = new Date(Date.parse(WEEK_START) - DAY).toISOString();
function ledger(filler: number): Json[] {
  const t: Json[] = [];
  for (let i = 1; i <= filler; i++) {
    t.push({ id: tradeId(i), league_id: LEAGUE, user_id: F, symbol: 'FIL', action: i % 2 ? 'buy' : 'sell', quantity: 1, price: 10, created_at: BEFORE_OPEN });
  }
  t.push({ id: tradeId(filler + 1), league_id: LEAGUE, user_id: A, symbol: 'NTX', action: 'sell', quantity: 3, price: 100, created_at: BEFORE_OPEN });
  t.push({ id: tradeId(filler + 2), league_id: LEAGUE, user_id: B, symbol: 'BBB', action: 'sell', quantity: 10, price: 100, created_at: BEFORE_OPEN });
  return t;
}
const outcome = (r: Run) => {
  const x = resultPatches(r);
  return x.length === 1 ? [x[0].body.winner_user_id, x[0].body.team1_gain, x[0].body.team2_gain, x[0].body.outcome_reason] : ['not scored', r.body.skipped];
};

for (const schedule of ['extended', 'regular'] as const) {
  Deno.test(`${schedule}: PAST THE 1000-ROW CAP, with the deciding SELLs past row 1000, the start gate and the ledger proof give the small-league answer`, async () => {
    const answers: Json[] = [];
    try {
      for (const filler of [0, 1050]) {
        db.result = null;
        db.snapshots = [AAA]; // A baselined AAA only (NTX was sold before the open); B holds nothing
        db.trades = ledger(filler);
        db.countSkew = 0;
        const r = await run(schedule);
        assertEquals(r.status, 200, JSON.stringify(r.body));
        answers.push(outcome(r));
      }
    } finally {
      db.trades = [];
    }
    // A: AAA +100, nothing missing at the open; B: flat at both edges, all-cash, 0.
    assertEquals(answers[0], [A, 100, 0, 'dollar_gain']);
    assertEquals(answers[1], answers[0], 'the big ledger reads as the small one');
  });
}

Deno.test('a SHORT ledger read (the count says more rows than were read) is refused for the run, never scored or refused per manager; the next run with a full read scores', async () => {
  db.result = null;
  db.snapshots = [AAA];
  db.trades = ledger(1050);
  db.countSkew = 1;
  try {
    const r1 = await run('extended');
    assertEquals(resultPatches(r1), [], 'scored on a partial ledger');
    assertEquals(r1.body.skipped, [{ league_id: LEAGUE, week_number: 2, matchups: 1, reason: 'scoring_inputs_fetch_failed' }]);
    assert(r1.body.__errors.some((e: string) => e.includes('trades read incomplete: 1052 read, 1053 counted')), r1.body.__errors.join(' | '));
    db.countSkew = 0;
    const r2 = await run('extended');
    assertEquals(outcome(r2), [A, 100, 0, 'dollar_gain']);
  } finally {
    db.countSkew = 0;
    db.trades = [];
  }
});

Deno.test('a ledger read with NO exact count is refused for the run too (never trusted as whole)', async () => {
  db.result = null;
  db.snapshots = [AAA];
  db.trades = ledger(0);
  db.noCount = true;
  try {
    const r = await run('extended');
    assertEquals(resultPatches(r), []);
    assertEquals(r.body.skipped, [{ league_id: LEAGUE, week_number: 2, matchups: 1, reason: 'scoring_inputs_fetch_failed' }]);
    assert(r.body.__errors.some((e: string) => e.includes('trades read returned no exact count')), r.body.__errors.join(' | '));
  } finally {
    db.noCount = false;
    db.trades = [];
  }
});

// ---------------------------------------------------------------------------
// The WEEK'S OWN trades read is paged too: it feeds the scores themselves. More than 1000 trades inside
// the week, with the deciding one past row 1000: A sells all 10 AAA mid-week at 120 (+200 from the
// 100 start, instead of AAA's +100 to the close).
// ---------------------------------------------------------------------------
const IN_WEEK = new Date(Date.parse(WEEK_START) + DAY).toISOString();
function weekLedger(filler: number): Json[] {
  const t: Json[] = [];
  for (let i = 1; i <= filler; i++) {
    t.push({ id: tradeId(i), league_id: LEAGUE, user_id: F, symbol: 'FIL', action: i % 2 ? 'buy' : 'sell', quantity: 1, price: 10, created_at: IN_WEEK });
  }
  t.push({ id: tradeId(filler + 1), league_id: LEAGUE, user_id: A, symbol: 'AAA', action: 'sell', quantity: 10, price: 120, created_at: IN_WEEK });
  t.push({ id: tradeId(filler + 2), league_id: LEAGUE, user_id: A, symbol: 'NTX', action: 'sell', quantity: 3, price: 100, created_at: BEFORE_OPEN });
  return t;
}

for (const schedule of ['extended', 'regular'] as const) {
  Deno.test(`${schedule}: MORE THAN 1000 TRADES INSIDE THE WEEK, the deciding mid-week sale past row 1000: the same score as the small league`, async () => {
    const answers: Json[] = [];
    try {
      for (const filler of [0, 1050]) {
        db.result = null;
        db.snapshots = [AAA, BBB]; // A sold NTX before the open, so AAA is A's whole baseline
        db.trades = weekLedger(filler);
        const r = await run(schedule);
        assertEquals(r.status, 200, JSON.stringify(r.body));
        answers.push(outcome(r));
      }
    } finally {
      db.trades = [];
    }
    // A: AAA sold mid-week at 120 from a 100 start = +200 (NOT AAA's +100 to the close); B: BBB +50.
    assertEquals(answers[0], [A, 200, 50, 'dollar_gain']);
    assertEquals(answers[1], answers[0], 'the big week reads as the small one');
  });
}

for (const fault of ['count off by one', 'no count'] as const) {
  Deno.test(`the WEEK'S trades read with a ${fault} is refused for the run (nothing written, pending); the next full read scores`, async () => {
    db.result = null;
    db.snapshots = [AAA, BBB];
    db.trades = weekLedger(1050);
    db.weekReadOnly = true;
    if (fault === 'no count') db.noCount = true; else db.countSkew = 1;
    try {
      const r1 = await run('extended');
      assertEquals(resultPatches(r1), [], 'scored on part of the week\'s trades');
      assertEquals(r1.body.skipped, [{ league_id: LEAGUE, week_number: 2, matchups: 1, reason: 'scoring_inputs_fetch_failed' }]);
      const why = fault === 'no count' ? 'trades read returned no exact count' : 'trades read incomplete: 1051 read, 1052 counted';
      assert(r1.body.__errors.some((e: string) => e.includes(`mid-week trades: {"message":"${why}`)), r1.body.__errors.join(' | '));
      db.countSkew = 0;
      db.noCount = false;
      const r2 = await run('extended');
      assertEquals(outcome(r2), [A, 200, 50, 'dollar_gain']);
    } finally {
      db.countSkew = 0;
      db.noCount = false;
      db.weekReadOnly = false;
      db.trades = [];
    }
  });
}

// ---------------------------------------------------------------------------
// The week_snapshots read is paged and count-checked too: the per-stock start gate trusts it, so a
// short read must never read as "these are all the rows". More than 1000 rows (other managers' stocks),
// with A's and B's rows past row 1000.
// ---------------------------------------------------------------------------
function bigSnapshots(filler: number): Json[] {
  const rows: Json[] = [];
  for (let i = 1; i <= filler; i++) {
    rows.push({ id: snapId(i), user_id: F, symbol: `F${i}`, quantity: 1, week_start_price: 10, week_end_price: 10, entered_mid_week: false });
  }
  // A's and B's rows sort LAST, so a one-page read never sees them.
  rows.push({ id: snapId(filler + 1), ...AAA }, { id: snapId(filler + 2), ...NTX }, { id: snapId(filler + 3), ...BBB });
  return rows;
}

for (const schedule of ['extended', 'regular'] as const) {
  Deno.test(`${schedule}: MORE THAN 1000 week_snapshots rows, the matchup's rows past row 1000: the same score as the small league`, async () => {
    const answers: Json[] = [];
    try {
      for (const filler of [0, 1050]) {
        db.result = null;
        db.snapshots = bigSnapshots(filler);
        const r = await run(schedule);
        assertEquals(r.status, 200, JSON.stringify(r.body));
        answers.push(outcome(r));
      }
    } finally {
      db.snapshots = [];
    }
    // A: AAA +100, NTX -30 = +70; B: BBB +50.
    assertEquals(answers[0], [A, 70, 50, 'dollar_gain']);
    assertEquals(answers[1], answers[0], 'the big week reads as the small one');
  });
}

for (const fault of ['count off by one', 'no count'] as const) {
  Deno.test(`the week_snapshots read with a ${fault} is refused for the run (nothing written, pending); the next full read scores`, async () => {
    db.result = null;
    db.snapshots = bigSnapshots(1050);
    if (fault === 'no count') db.snapNoCount = true; else db.snapCountSkew = 1;
    try {
      const r1 = await run('extended');
      assertEquals(resultPatches(r1), [], 'scored on part of the week\'s rows');
      assertEquals(r1.body.skipped, [{ league_id: LEAGUE, week_number: 2, matchups: 1, reason: 'scoring_inputs_fetch_failed' }]);
      const why = fault === 'no count' ? 'week_snapshots read returned no exact count' : 'week_snapshots read incomplete: 1053 read, 1054 counted';
      assert(r1.body.__errors.some((e: string) => e.includes(`snapshots: {"message":"${why}`)), r1.body.__errors.join(' | '));
      db.snapCountSkew = 0;
      db.snapNoCount = false;
      const r2 = await run('extended');
      assertEquals(outcome(r2), [A, 70, 50, 'dollar_gain']);
    } finally {
      db.snapCountSkew = 0;
      db.snapNoCount = false;
      db.snapshots = [];
    }
  });
}

Deno.test('restore env', () => {
  for (const [k, v] of SAVED_ENV) {
    if (v === undefined) Deno.env.delete(k);
    else Deno.env.set(k, v);
  }
});

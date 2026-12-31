/**
 * The snapshot-less fallback scorer through the REAL process-week-results handler,
 * under each schedule (price spec docs/plans/2026-12-05-prices-in-the-added-hours-spec.md
 * section 7, "Also before price_ready"; Guard 3c in
 * supabase/functions/process-week-results/scoring-eligibility.ts).
 *
 * The fallback scores a week-1 manager who has NO week_snapshots row from a
 * one-exchange LATEST price (`feed=iex`, trades/quotes `latest`). Off `regular`
 * that price may never score a week, so the fallback is made unreachable there:
 *   - under `regular`: exactly today's behaviour. The latest price is read, the
 *     matchup is scored from it (cumulative from draft entry), ONE result PATCH;
 *   - under `extended`: no price is read at all, NO result PATCH, and the matchup is
 *     refused per participant with the existing reason
 *     'unscoreable_participant_no_snapshot' (the rule working: a 200, refused count in
 *     the status message). team1_gain stays NULL.
 *   - with the schedule NOT read (the rpc failed, or no schedule in force): refused the
 *     same way, but that is a failed read, so the run ends 'failed' with a 503 and a
 *     message naming the schedule read (spec section 7 as accepted 2026-12-18), and a
 *     second run with a working read SCORES the same matchup.
 *
 * HOW (the matchup_outcome_reason_handler.test.ts pattern): Deno.serve is replaced
 * while the module loads so the handler is captured; globalThis.fetch is a fake
 * PostgREST (one pending week-1 matchup, no snapshots, two drafted managers, the
 * trading calendar under the chosen schedule) and a fake Alpaca whose every call is
 * recorded. The scored week is LAST week (Monday to Friday before the current one),
 * so it is closed under any schedule whatever day the test runs; the stored week_end
 * is an hour ago so the 72-hour stale guard never fires first.
 *
 * Run:
 *   deno test --allow-read --allow-env supabase/tests/fallback_scorer_schedule_handler.test.ts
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

const LEAGUE = '11111111-1111-1111-1111-111111111111';
const MATCHUP = '22222222-2222-2222-2222-222222222222';
const A = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

// deno-lint-ignore no-explicit-any
type Json = any;
/** 'unreadable': the calendar rpc fails. 'none': it answers, but with no schedule in force (schedule null). */
type Schedule = 'regular' | 'extended' | 'unreadable' | 'none';

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const addDays = (d: string, n: number) => day(Date.parse(`${d}T12:00:00Z`) + n * DAY);

/** Every weekday from 40 days back to 20 ahead, with its window under the schedule. */
function calendar(schedule: 'regular' | 'extended' | 'none'): { rows: Json[]; from: string; through: string } {
  const rows: Json[] = [];
  const from = day(Date.now() - 40 * DAY), through = day(Date.now() + 20 * DAY);
  for (let d = from; d <= through; d = addDays(d, 1)) {
    const dow = new Date(`${d}T12:00:00Z`).getUTCDay();
    if (dow === 0 || dow === 6) continue;
    // No schedule in force: trading_calendar_windows answers every day with null bounds and a null schedule.
    if (schedule === 'none') {
      rows.push({ session_date: d, open_et: '09:30:00', close_et: '16:00:00', schedule: null, opens_at: null, closes_at: null });
      continue;
    }
    const [opensAt, closesAt] = schedule === 'regular'
      ? [etWallClockToUtc(d, '09:30'), etWallClockToUtc(d, '16:00')]
      : [etWallClockToUtc(addDays(d, -1), '21:00'), etWallClockToUtc(d, '20:00')];
    rows.push({
      session_date: d, open_et: '09:30:00', close_et: '16:00:00', schedule,
      opens_at: opensAt.toISOString(), closes_at: closesAt.toISOString(),
    });
  }
  return { rows, from, through };
}

/** Last week's Tuesday 15:00Z: inside the Monday-to-Friday week before the current one. */
function lastWeeksTuesday(): string {
  const ago = day(Date.now() - 7 * DAY);
  const dow = new Date(`${ago}T12:00:00Z`).getUTCDay(); // 0 Sunday .. 6 Saturday
  const monday = addDays(ago, dow === 0 ? -6 : 1 - dow);
  return `${addDays(monday, 1)}T15:00:00.000Z`;
}

function matchupRow(): Json {
  return {
    id: MATCHUP,
    league_id: LEAGUE,
    week_number: 1,
    team1_user_id: A,
    team2_user_id: B,
    team1_gain: null,
    team1_seed: null,
    team2_seed: null,
    week_start: lastWeeksTuesday(),
    // An hour ago, so the 72-hour stale guard (decideBatchScoring) never refuses first;
    // the close guard decides from the week_start's cut, which is last week's.
    week_end: new Date(Date.now() - HOUR).toISOString(),
    is_playoff: false,
    playoff_round: null,
    playoff_round_number: null,
    bracket_position: null,
    leagues: { id: LEAGUE, league_type: 'matchup', current_week: 99, num_weeks: 8, playoff_teams: 4 },
  };
}

// Both managers drafted 10 shares at 100 and hold them (no trades); NO week_snapshots row.
const DRAFTS = [
  { user_id: A, symbol: 'AAA', entry_price: 100, quantity: 10 },
  { user_id: B, symbol: 'BBB', entry_price: 100, quantity: 10 },
];
// The one-exchange latest trade the fallback reads: AAA 120 (+$200, 20%), BBB 105 (+$50, 5%).
const LATEST = { AAA: 120, BBB: 105 };

const JSON_HEADERS = { 'content-type': 'application/json', 'content-range': '*/0' };
const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });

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

interface Run { standings: Json[]; patches: Json[]; alpaca: URL[]; status: number; body: Json; statusWrites: Json[] }

/**
 * The fake database's one piece of state: the matchup's result, once a run writes it. A pending
 * matchup (team1_gain NULL) is served to the next run; a scored one is not (the handler's
 * `.is('team1_gain', null)`), so "recoverable" is tested as the real query would see it.
 */
const db: {
  result: Json | null; withSnapshottedLeague: boolean; waiverFails: boolean;
  /** Fields of the pending matchup to override (a bye, an older week_end). */
  matchup: Json;
  drafts: Json[];
  trades: Json[];
  /** This league's week_snapshots rows (none, for every fallback test but the mixed one). */
  snapshots: Json[];
  /** The latest trade per symbol; a symbol absent here has no trade at all. */
  latest: Record<string, number>;
  /** Every price request answers 500. */
  alpacaDown: boolean;
  /** Another league is due to move to its next week: the read that decides it 'fails', or the step goes through. */
  stuckLeague?: 'fails' | 'heals';
  /** How many waiver orders the weekly reset says it reset (none when unset). */
  waiverResets?: number;
} = { result: null, withSnapshottedLeague: false, waiverFails: false, matchup: {}, drafts: DRAFTS, trades: [], snapshots: [], latest: LATEST, alpacaDown: false };

// SCOPE fixture: a second league whose week-2 matchup is fully snapshotted (C 100 -> 110, D 100 -> 105).
const LEAGUE2 = '33333333-3333-3333-3333-333333333333';
const MATCHUP2 = '44444444-4444-4444-4444-444444444444';
const C = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
const D = 'dddddddd-dddd-dddd-dddd-dddddddddddd';
function snapshottedRow(): Json {
  const m = matchupRow();
  return { ...m, id: MATCHUP2, league_id: LEAGUE2, week_number: 2, team1_user_id: C, team2_user_id: D,
    // Two weeks back: certainly over, so it is scored with or without a readable calendar, as today.
    week_start: new Date(Date.now() - 14 * DAY - 96 * HOUR).toISOString(),
    week_end: new Date(Date.now() - 14 * DAY - 2 * HOUR).toISOString(),
    leagues: { ...m.leagues, id: LEAGUE2 } };
}
const SNAPSHOTS2 = [
  { user_id: C, symbol: 'CCC', quantity: 10, week_start_price: 100, week_end_price: 110, entered_mid_week: false },
  { user_id: D, symbol: 'DDD', quantity: 10, week_start_price: 100, week_end_price: 105, entered_mid_week: false },
];

async function run(schedule: Schedule): Promise<Run> {
  const statusWrites: Json[] = [];
  const patches: Json[] = [];
  const alpaca: URL[] = [];
  const cal = schedule === 'unreadable' ? null : calendar(schedule);
  const table = new FakeStandings(
    (lg) => lg === LEAGUE ? [A, B] : lg === LEAGUE2 ? [C, D] : [],
    // One result per league at most: the stored one here, the snapshotted league's from its own write.
    (lg) => patches.filter((x) => x.id === `eq.${lg === LEAGUE ? MATCHUP : MATCHUP2}` && x.body.team1_gain != null)
      .map((x) => ({ ...(lg === LEAGUE ? { ...matchupRow(), ...db.matchup } : snapshottedRow()), ...x.body })),
  );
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
      if (db.alpacaDown) return ok({ message: 'internal error' }, 500);
      if (url.pathname.endsWith('/stocks/trades/latest')) {
        const t = new Date(Date.now() - 30 * 60_000).toISOString();
        const syms = (url.searchParams.get('symbols') ?? '').split(',').filter(Boolean);
        return ok({ trades: Object.fromEntries(syms.filter((s) => s in db.latest).map((s) => [s, { p: db.latest[s], t }])) });
      }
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
      return ok([...(db.result ? [] : [{ ...matchupRow(), ...db.matchup }]), ...(db.withSnapshottedLeague ? [snapshottedRow()] : [])]);
    }
    if (db.stuckLeague && method === 'GET' && p === '/rest/v1/leagues' && url.searchParams.get('season_status') === 'in.(active,playoffs)') {
      return ok([{ id: 'stuck', season_status: 'active', current_week: 3, num_weeks: 10, playoff_teams: 4 }]);
    }
    if (db.stuckLeague && method === 'GET' && p === '/rest/v1/matchups' && url.searchParams.get('week_number') === 'eq.3') {
      if (db.stuckLeague === 'fails') return ok({ message: 'statement timeout', code: '57014' }, 500);
      return ok([{ id: 'x3', is_playoff: false, team1_user_id: 'a', team2_user_id: 'b', team1_gain: 1, team2_gain: -1 }]);
    }
    if (db.stuckLeague === 'heals' && method === 'GET' && p === '/rest/v1/matchups' && url.searchParams.get('week_number') === 'eq.4') {
      return ok([{ id: 'x4', is_playoff: false, team1_user_id: 'a', team2_user_id: 'b', team1_gain: null, team2_gain: null }]);
    }
    if (db.stuckLeague === 'heals' && method === 'PATCH' && p === '/rest/v1/leagues' && url.searchParams.get('id') === 'eq.stuck') {
      return ok([{ id: 'stuck' }]);
    }
    const inLeague2 = url.searchParams.get('league_id') === `eq.${LEAGUE2}`;
    if (p === '/rest/v1/week_snapshots') return pagedSnapshots(url, inLeague2 ? SNAPSHOTS2 : db.snapshots);
    if (p === '/rest/v1/drafts') return ok(inLeague2 ? [] : db.drafts);
    if (p === '/rest/v1/trades') return pagedSnapshots(url, inLeague2 ? [] : db.trades);
    if (p === '/rest/v1/leagues' && accept.includes('vnd.pgrst.object')) return ok({ current_week: 99, season_status: 'active' });
    if (p === '/rest/v1/cron_job_status' && (method === 'POST' || method === 'PATCH')) {
      statusWrites.push(Array.isArray(body) ? body[0] : body);
      return method === 'POST' ? new Response(null, { status: 201 }) : ok([body]);
    }
    if (p === '/rest/v1/rpc/trading_calendar_windows' && cal) {
      return new Response(JSON.stringify(cal.rows), {
        status: 200, headers: { ...JSON_HEADERS, 'content-range': `0-${cal.rows.length - 1}/${cal.rows.length}` },
      });
    }
    if (p === '/rest/v1/market_calendar_coverage' && cal) {
      // maybeSingle() asks for a plain list and unwraps it itself; single() asks for the object.
      const row = { covered_from: cal.from, covered_through: cal.through };
      return ok(accept.includes('vnd.pgrst.object') ? row : [row]);
    }
    if (p === '/rest/v1/rpc/reset_due_waiver_orders') {
      return db.waiverFails
        ? ok({ reset: 0, failed: [{ league_id: LEAGUE, error: 'simulated' }] })
        : ok({ reset: db.waiverResets ?? 0, failed: [] });
    }
    if (p.startsWith('/rest/v1/rpc/')) return ok(null);
    if (method === 'POST') return new Response(null, { status: 201 });
    return ok([]);
  }) as typeof fetch;

  const o = { log: console.log, error: console.error, warn: console.warn };
  console.log = console.error = console.warn = () => {};
  try {
    const h = await load();
    const res = await h(new Request('http://localhost/fn', {
      method: 'POST', headers: { apikey: CRON_KEY, 'content-type': 'application/json' }, body: '{}',
    }));
    return { standings: table.writes, patches, alpaca, status: res.status, body: await res.json(), statusWrites };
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
const lastStatus = (r: Run) => r.statusWrites.at(-1);

Deno.test('PARITY under `regular`: the snapshot-less week-1 matchup is scored from the latest price, exactly as today', async () => {
  db.result = null;
  const r = await run('regular');
  assertEquals(r.status, 200, JSON.stringify(r.body));
  // The latest price was read, from the one-exchange feed (today's scoringPriceRequest).
  const latest = r.alpaca.filter((u) => u.pathname.endsWith('/stocks/trades/latest'));
  assertEquals(latest.length, 1, r.alpaca.map(String).join('\n'));
  assertEquals(latest[0].searchParams.get('feed'), 'iex');
  // One result PATCH, the fallback's cumulative-from-entry numbers: A +$200 (20%), B +$50 (5%).
  const results = resultPatches(r);
  assertEquals(results.length, 1);
  const b = results[0].body;
  assertEquals(
    [b.winner_user_id, b.team1_gain, b.team2_gain, b.team1_percent_gain, b.team2_percent_gain, b.outcome_reason],
    [A, 200, 50, 20, 5, 'dollar_gain'],
  );
  assertEquals(r.body.processed, 1);
  assertEquals(r.body.skipped ?? [], []);
  assertEquals(lastStatus(r)?.status, 'success', JSON.stringify(r.statusWrites));
  assertEquals(r.body.schedule_read, undefined);
});

Deno.test('OFF regular (extended, schedule READ): the fallback is unreachable; no latest price, nothing written, refused per participant', async () => {
  db.result = null;
  const r = await run('extended');
  assertEquals(r.status, 200, JSON.stringify(r.body));
  assertEquals(r.alpaca.map(String), [], 'no price may be read for a scorer that cannot run');
  assertEquals(resultPatches(r), [], 'scored from a latest price off regular');
  assertEquals(r.body.processed, 0);
  // Refused PER PARTICIPANT with the existing reason; this is the rule working, not a failed read.
  // The entry names the schedule that refused it, so it reads apart from a genuine missing snapshot.
  assertEquals(r.body.skipped, [{
    league_id: LEAGUE, week_number: 1, matchup_id: MATCHUP, reason: 'unscoreable_participant_no_snapshot', schedule: 'extended',
  }]);
  assertEquals(r.body.schedule_read, undefined);
  assert(String(lastStatus(r)?.error_message).includes('1 refused by eligibility guards'), String(lastStatus(r)?.error_message));
  // J2: a run that had a closed week to score and scored nothing is never a success.
  assertEquals(lastStatus(r)?.status, 'failed', JSON.stringify(r.statusWrites));
});

Deno.test('J2: a week that has not closed is waiting, not refused: the run stays a success', async () => {
  resetDb();
  db.matchup = { week_start: new Date(Date.now() + 7 * DAY).toISOString() }; // next week, whatever day this runs
  try {
    const r = await run('regular');
    assertEquals(r.body.skipped.map((x: Json) => x.reason), ['week_not_closed'], JSON.stringify(r.body));
    assertEquals([r.status, r.body.processed, lastStatus(r)?.status], [200, 0, 'success']);
    assert(String(lastStatus(r)?.error_message).includes('0 refused by eligibility guards'), String(lastStatus(r)?.error_message));
  } finally {
    resetDb();
  }
});

Deno.test('J2: a week the calendar does not cover has no readable close: FAILED, and never called a refusal by the guards', async () => {
  resetDb();
  db.matchup = { week_start: new Date(Date.now() + 60 * DAY).toISOString() }; // past calendar()'s last day; the calendar and schedule read fine
  try {
    const r = await run('regular');
    assertEquals(r.body.skipped.map((x: Json) => x.reason), ['week_window_unknown'], JSON.stringify(r.body));
    assertEquals([r.status, r.body.processed, r.body.schedule_read, r.body.trading_calendar, lastStatus(r)?.status], [200, 0, undefined, undefined, 'failed']);
    const said = String(lastStatus(r)?.error_message);
    assert(said.includes('0 refused by eligibility guards') && said.includes("1 league-weeks not scored: the week's close could not be read"), said);
  } finally {
    resetDb();
  }
});

Deno.test('J2: a season step that goes through is work, also when the only matchups are still waiting', async () => {
  resetDb();
  db.matchup = { week_start: new Date(Date.now() + 7 * DAY).toISOString() };
  db.stuckLeague = 'heals';
  try {
    const r = await run('regular');
    assertEquals(r.body.skipped.map((x: Json) => x.reason), ['week_not_closed'], JSON.stringify(r.body));
    assertEquals([r.status, r.body.processed, lastStatus(r)?.status], [200, 0, 'success']);
    const said = String(lastStatus(r)?.error_message);
    // work=1: a success with work replaces a 'failed' from earlier the same day (../functions/_shared/job-status.ts).
    assert(said.startsWith('work=1 processed 0 matchups') && said.includes('1 season steps finished'), said);
  } finally {
    db.stuckLeague = undefined;
    resetDb();
  }
});

Deno.test('J2: a waiver order reset that goes through is work, also when the only matchups are still waiting', async () => {
  resetDb();
  db.matchup = { week_start: new Date(Date.now() + 7 * DAY).toISOString() };
  db.waiverResets = 3;
  try {
    const r = await run('regular');
    assertEquals([r.status, r.body.processed, lastStatus(r)?.status], [200, 0, 'success'], JSON.stringify(r.body));
    const said = String(lastStatus(r)?.error_message);
    assert(said.startsWith('work=3 processed 0 matchups') && said.endsWith('; waiver orders reset 3'), said);
  } finally {
    db.waiverResets = undefined;
    resetDb();
  }
});

for (const [exit, schedule, set, note] of [
  ['the waiver reset failed', 'regular', () => { db.waiverFails = true; }, 'waiver order reset FAILED'],
  ['a snapshot-less manager was refused with the schedule unread', 'unreadable', () => {}, '2 snapshot-less manager(s) refused'],
  ['the schedule was unread and nobody was refused for it', 'unreadable', () => {
    db.result = { scored: 'already' };
    db.withSnapshottedLeague = true;
  }, 'trading calendar read FAILED'],
] as const) {
  Deno.test(`J2: a run that fails because ${exit} still says which season steps it finished`, async () => {
    resetDb();
    db.stuckLeague = 'heals';
    set();
    try {
      const r = await run(schedule);
      const said = String(lastStatus(r)?.error_message);
      assertEquals(lastStatus(r)?.status, 'failed', said);
      assert(said.includes('1 season steps finished') && said.includes(note), said);
    } finally {
      db.stuckLeague = undefined;
      db.waiverFails = false;
      db.withSnapshottedLeague = false;
      resetDb();
    }
  });
}

Deno.test('J2: a season step that was due and refused makes the run FAILED, though its one matchup was scored', async () => {
  resetDb();
  db.stuckLeague = 'fails';
  try {
    const r = await run('regular');
    assertEquals(resultPatches(r).length, 1, JSON.stringify(r.body));
    assertEquals([r.status, r.body.processed, lastStatus(r)?.status], [200, 1, 'failed'], JSON.stringify(r.body));
    const said = String(lastStatus(r)?.error_message);
    assert(said.startsWith('processed 1 matchups; 0 refused') && said.includes('1 season transitions refused'), said);
  } finally {
    db.stuckLeague = undefined;
    resetDb();
  }
});

Deno.test('J2: one matchup scored and one refused in the same run is FAILED too, with both counts; the scored one stands', async () => {
  db.result = null;
  db.withSnapshottedLeague = true;
  try {
    const r = await run('extended');
    assertEquals(r.patches.filter((x) => x.id === `eq.${MATCHUP2}`).length, 1, JSON.stringify(r.body));
    assertEquals([r.status, r.body.processed, r.body.skipped.length, lastStatus(r)?.status], [200, 1, 1, 'failed']);
    const said = String(lastStatus(r)?.error_message);
    assert(said.startsWith('processed 1 matchups; 1 refused by eligibility guards'), said);
  } finally {
    db.withSnapshottedLeague = false;
  }
});

for (const [schedule, why] of [['unreadable', 'the read failed'], ['none', 'no schedule in force']] as const) {
  Deno.test(`schedule NOT read (${schedule}): refused, and the run ends FAILED with a 503 naming the schedule read; never a 200 with the matchup in skipped[]`, async () => {
    db.result = null;
    const r = await run(schedule);
    assertEquals(r.alpaca.map(String), [], 'no latest price is read when the schedule is unknown');
    assertEquals(resultPatches(r), [], 'scored with the schedule unknown');
    assertEquals(r.body.processed, 0);
    // The run says WHY, three ways: HTTP, the status row, and the body.
    assertEquals(r.status, 503, JSON.stringify(r.body));
    const last = lastStatus(r);
    assertEquals(last?.status, 'failed', JSON.stringify(r.statusWrites));
    const msg = String(last?.error_message);
    assert(msg.includes('schedule read FAILED (public.trading_calendar_windows: ' + why + ')'), msg);
    assert(msg.includes('2 snapshot-less manager(s) refused'), msg); // both managers: neither has a snapshot
    assertEquals([r.body.schedule_read, r.body.fallback_refused_schedule_unread], ['failed', 2], JSON.stringify(r.body));
    assertEquals(r.body.skipped, [{
      league_id: LEAGUE, week_number: 1, matchup_id: MATCHUP, reason: 'unscoreable_participant_no_snapshot', schedule_read: 'failed',
    }]);
  });
}

Deno.test('ORDER: a failed waiver reset AND a schedule-read refusal: the waiver branch answers, and it still fails with 503 and BOTH notes', async () => {
  db.result = null;
  db.waiverFails = true;
  try {
    const r = await run('unreadable');
    assertEquals(r.status, 503, JSON.stringify(r.body));
    assertEquals([r.body.waiver_reset, r.body.schedule_read, r.body.fallback_refused_schedule_unread], ['failed', 'failed', 2]);
    const msg = String(lastStatus(r)?.error_message);
    assertEquals(lastStatus(r)?.status, 'failed');
    const s = msg.indexOf('; schedule read FAILED'), w = msg.indexOf('; waiver order reset FAILED');
    assert(s > 0 && w > s, `the schedule note, then the waiver note: ${msg}`);
    assertEquals(resultPatches(r), []);
  } finally {
    db.waiverFails = false;
  }
  // The waiver failure alone (schedule read fine, nothing refused) keeps today's answer: 200 and 'failed'.
  db.waiverFails = true;
  try {
    const r = await run('regular');
    assertEquals([r.status, lastStatus(r)?.status, r.body.waiver_reset, r.body.schedule_read], [200, 'failed', 'failed', undefined]);
    assert(!String(lastStatus(r)?.error_message).includes('schedule read'), String(lastStatus(r)?.error_message));
  } finally {
    db.waiverFails = false;
    db.result = null;
  }
});

Deno.test('RECOVERABLE: run 1 cannot read the schedule (refused, failed); run 2 reads it and SCORES the same matchup', async () => {
  db.result = null;
  const first = await run('unreadable');
  assertEquals([first.status, lastStatus(first)?.status, resultPatches(first).length], [503, 'failed', 0]);
  assertEquals(db.result, null, 'run 1 must leave the matchup pending (team1_gain NULL)');

  const second = await run('regular');
  assertEquals(second.status, 200, JSON.stringify(second.body));
  assertEquals(lastStatus(second)?.status, 'success', JSON.stringify(second.statusWrites));
  const results = resultPatches(second);
  assertEquals(results.length, 1, 'run 2 scores the matchup run 1 refused');
  assertEquals([results[0].body.winner_user_id, results[0].body.team1_gain, results[0].body.team2_gain], [A, 200, 50]);
  assertEquals(second.body.processed, 1);

  // And it is scored once: a third run finds nothing pending.
  const third = await run('regular');
  assertEquals([third.status, resultPatches(third).length, third.body.processed], [200, 0, 0]);
  db.result = null;
});

Deno.test('SCOPE: with the schedule unread, ONLY the snapshot-less fallback is refused; a snapshotted matchup in the same run is scored as today', async () => {
  db.result = null;
  db.withSnapshottedLeague = true;
  try {
    const r = await run('unreadable');
    // The snapshotted league-week is scored exactly as under a working read: C +$100 (10%), D +$50 (5%).
    const scored = r.patches.filter((x) => x.id === `eq.${MATCHUP2}`);
    assertEquals(scored.length, 1, JSON.stringify(r.body));
    assertEquals([scored[0].body.winner_user_id, scored[0].body.team1_gain, scored[0].body.team2_gain, scored[0].body.outcome_reason],
      [C, 100, 50, 'dollar_gain']);
    // Only the fallback matchup is refused, and the run still fails, saying why.
    assertEquals(resultPatches(r), []);
    assertEquals((r.body.skipped ?? []).map((x: Json) => [x.matchup_id, x.reason, x.schedule_read]), [[MATCHUP, 'unscoreable_participant_no_snapshot', 'failed']]);
    assertEquals([r.status, r.body.processed, lastStatus(r)?.status], [503, 1, 'failed']);
    assert(String(lastStatus(r)?.error_message).startsWith('processed 1 matchups'), String(lastStatus(r)?.error_message));
  } finally {
    db.withSnapshottedLeague = false;
  }
});

// ---------------------------------------------------------------------------
// An UNPRICED holding is never scored at its cost (PRODUCT_RULES: "A missing number never shows as
// zero"). The price request can fail, be skipped (no keys), or answer 0; the matchup is refused.
// ---------------------------------------------------------------------------
const REASON = 'unscoreable_participant_no_current_price';
const resetDb = () => Object.assign(db, { result: null, matchup: {}, drafts: DRAFTS, trades: [], snapshots: [], latest: LATEST, alpacaDown: false });
/** Refused: no result, no standings, the matchup pending, and the entry names every unpriced stock. */
function assertRefused(r: Run, symbols: string[]) {
  assertEquals([resultPatches(r), r.standings], [[], []], 'a result or standings row was written from a missing price');
  assertEquals(db.result, null);
  assertEquals(r.body.processed, 0);
  assertEquals(r.body.skipped, [{ league_id: LEAGUE, week_number: 1, matchup_id: MATCHUP, reason: REASON, unpriced_symbols: symbols }]);
  assertEquals([r.status, lastStatus(r)?.status], [200, 'failed'], JSON.stringify(r.statusWrites));
  assert(String(lastStatus(r)?.error_message).includes('1 refused by eligibility guards'), String(lastStatus(r)?.error_message));
}

const UNPRICED_CASES: Array<[string, () => void, string[]]> = [
  ['every price request FAILED', () => { db.alpacaDown = true; }, ['AAA', 'BBB']],
  ['NO ALPACA KEYS (the fetch is skipped)', () => { Deno.env.delete('ALPACA_API_KEY'); }, ['AAA', 'BBB']],
  ['one stock has no price, the other side is priced', () => { db.latest = { BBB: 105 }; }, ['AAA']],
  ['one stock answers a price of 0', () => { db.latest = { AAA: 0, BBB: 105 }; }, ['AAA']],
  ['one of a manager\'s TWO stocks is unpriced', () => {
    db.drafts = [...DRAFTS, { user_id: A, symbol: 'ZZZ', entry_price: 50, quantity: 4 }];
  }, ['ZZZ']],
  ['a BYE whose manager holds an unpriced stock', () => { db.matchup = { team2_user_id: null }; db.latest = { BBB: 105 }; }, ['AAA']],
];
for (const [name, setup, symbols] of UNPRICED_CASES) {
  Deno.test(`UNPRICED under \`regular\`: ${name}: refused, nothing written; the next run with prices scores it once`, async () => {
    resetDb();
    try {
      setup();
      const first = await run('regular');
      assertRefused(first, symbols);
      // Prices come back.
      Deno.env.set('ALPACA_API_KEY', FAKE_ENV.ALPACA_API_KEY);
      Object.assign(db, { alpacaDown: false, latest: { ...LATEST, ZZZ: 60 } });
      const second = await run('regular');
      const zzz = db.drafts.length > 2 ? 40 : 0;
      const bye = 'team2_user_id' in db.matchup;
      assertEquals(resultPatches(second).map((x) => [x.body.team1_gain, x.body.team2_gain]), [[200 + zzz, bye ? null : 50]]);
      assertEquals(second.standings.map((x) => [x.user_id, x.points_for]), bye ? [[A, 200]] : [[A, 200 + zzz], [B, 50]]);
      assertEquals([second.body.processed, second.body.skipped], [1, []]);
    } finally {
      Deno.env.set('ALPACA_API_KEY', FAKE_ENV.ALPACA_API_KEY);
      resetDb();
    }
  });
}

Deno.test('UNPRICED in a PARTLY snapshotted week 1: the snapshot-less manager\'s stock is never asked for, so they are refused, not scored $0', async () => {
  resetDb();
  try {
    db.snapshots = [{ user_id: A, symbol: 'AAA', quantity: 10, week_start_price: 100, week_end_price: 110, entered_mid_week: false }];
    assertRefused(await run('regular'), ['BBB']);
    // week-start and week-end heal B's row: scored from both baselines.
    db.snapshots = [...db.snapshots, { user_id: B, symbol: 'BBB', quantity: 10, week_start_price: 100, week_end_price: 105, entered_mid_week: false }];
    assertEquals(resultPatches(await run('regular')).map((x) => [x.body.team1_gain, x.body.team2_gain]), [[100, 50]]);
  } finally {
    resetDb();
  }
});

Deno.test('STORED PRICES: a league whose managers all have snapshot rows is scored without asking for any price, so a supplier that is down or hangs cannot hold it up', async () => {
  resetDb();
  try {
    db.alpacaDown = true;
    db.snapshots = [
      { user_id: A, symbol: 'AAA', quantity: 10, week_start_price: 100, week_end_price: 110, entered_mid_week: false },
      { user_id: B, symbol: 'BBB', quantity: 10, week_start_price: 100, week_end_price: 105, entered_mid_week: false },
    ];
    const r = await run('regular');
    assertEquals(r.alpaca.map(String), []);
    assertEquals(resultPatches(r).map((x) => [x.body.team1_gain, x.body.team2_gain]), [[100, 50]]);
    assertEquals([r.status, lastStatus(r)?.status], [200, 'success']);
  } finally {
    resetDb();
  }
});

Deno.test('RUN LIMIT: a run past 90 s asks for no more latest prices: the fallback manager is refused and pending, a league with stored prices is still scored, and the next run scores the rest', async () => {
  resetDb();
  db.withSnapshottedLeague = true;
  const realNow = Date.now;
  try {
    // Every reading of the clock is 30 s after the one before: the supplier hung for the leagues before these.
    let t = realNow();
    Date.now = () => (t += 30_000);
    const slow = await run('regular');
    Date.now = realNow;
    assertEquals(slow.alpaca.map(String), []);
    assertEquals(slow.patches.filter((x) => x.id === `eq.${MATCHUP2}`).length, 1, JSON.stringify(slow.body));
    assertEquals([resultPatches(slow), (slow.body.skipped ?? []).map((x: Json) => [x.matchup_id, x.reason])], [[], [[MATCHUP, REASON]]]);
    assertEquals([slow.status, lastStatus(slow)?.status], [200, 'failed']);
    const next = await run('regular');
    assertEquals([next.alpaca.length > 0, resultPatches(next).length], [true, 1]);
  } finally {
    Date.now = realNow;
    db.withSnapshottedLeague = false;
    resetDb();
  }
});

Deno.test('72 HOURS: a refused week 1 past the stale limit is refused as stale_no_snapshots (still pending), and scores once its snapshot rows exist', async () => {
  resetDb();
  try {
    db.matchup = { week_end: new Date(Date.now() - 73 * HOUR).toISOString() };
    const stale = await run('regular'); // prices are back, but a latest price is too old to stand for the close
    assertEquals([resultPatches(stale), stale.standings, stale.body.skipped[0].reason], [[], [], 'stale_no_snapshots']);
    db.snapshots = [
      { user_id: A, symbol: 'AAA', quantity: 10, week_start_price: 100, week_end_price: 110, entered_mid_week: false },
      { user_id: B, symbol: 'BBB', quantity: 10, week_start_price: 100, week_end_price: 105, entered_mid_week: false },
    ];
    assertEquals(resultPatches(await run('regular')).map((x) => [x.body.team1_gain, x.body.team2_gain]), [[100, 50]]);
  } finally {
    resetDb();
  }
});

Deno.test('UNCHANGED: an empty portfolio still auto-loses and is never "unpriced"', async () => {
  resetDb();
  try {
    db.drafts = [DRAFTS[0]]; // B never drafted
    const r = await run('regular');
    assertEquals(resultPatches(r).map((x) => [x.body.winner_user_id, x.body.team1_gain, x.body.team2_gain, x.body.outcome_reason]),
      [[A, 200, 0, 'team2_empty_auto_loss']]);
  } finally {
    resetDb();
  }
});

// A full sale can leave floating-point dust (0.1 bought three times, 0.3 sold: 5.6e-17 shares). That is an
// empty portfolio, whether or not the sold stock still has a price.
for (const [name, latest] of [['still priced', { ...LATEST, DUST: 11 }], ['with no price', LATEST]] as const) {
  Deno.test(`a manager who SOLD EVERYTHING, leaving rounding dust of a stock ${name}, auto-loses as an empty portfolio`, async () => {
    resetDb();
    try {
      db.latest = latest;
      db.drafts = [DRAFTS[0], ...[1, 2, 3].map(() => ({ user_id: B, symbol: 'DUST', entry_price: 10, quantity: 0.1 }))];
      db.trades = [{ user_id: B, symbol: 'DUST', action: 'sell', quantity: 0.3, price: 12, created_at: new Date(Date.now() - 2 * HOUR).toISOString() }];
      const r = await run('regular');
      assertEquals(resultPatches(r).map((x) => [x.body.winner_user_id, x.body.team1_gain, x.body.team2_gain, x.body.outcome_reason]),
        [[A, 200, 0, 'team2_empty_auto_loss']], JSON.stringify(r.body));
    } finally {
      resetDb();
    }
  });
}

Deno.test('restore env', () => {
  for (const [k, v] of SAVED_ENV) {
    if (v === undefined) Deno.env.delete(k);
    else Deno.env.set(k, v);
  }
});

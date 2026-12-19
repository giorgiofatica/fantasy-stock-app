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
 *   - under `extended` (and with the schedule unreadable): no price is read at all,
 *     NO result PATCH, and the matchup is refused per participant with the existing
 *     reason 'unscoreable_participant_no_snapshot'. Recoverable: team1_gain stays
 *     NULL, so the next run scores it once the participant's snapshot exists.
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
type Schedule = 'regular' | 'extended' | 'unreadable';

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const addDays = (d: string, n: number) => day(Date.parse(`${d}T12:00:00Z`) + n * DAY);

/** Every weekday from 40 days back to 20 ahead, with its window under the schedule. */
function calendar(schedule: 'regular' | 'extended'): { rows: Json[]; from: string; through: string } {
  const rows: Json[] = [];
  const from = day(Date.now() - 40 * DAY), through = day(Date.now() + 20 * DAY);
  for (let d = from; d <= through; d = addDays(d, 1)) {
    const dow = new Date(`${d}T12:00:00Z`).getUTCDay();
    if (dow === 0 || dow === 6) continue;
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

interface Run { patches: Json[]; alpaca: URL[]; status: number; body: Json }

async function run(schedule: Schedule): Promise<Run> {
  const patches: Json[] = [];
  const alpaca: URL[] = [];
  const cal = schedule === 'unreadable' ? null : calendar(schedule);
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
      if (url.pathname.endsWith('/stocks/trades/latest')) {
        const t = new Date(Date.now() - 30 * 60_000).toISOString();
        const syms = (url.searchParams.get('symbols') ?? '').split(',').filter(Boolean);
        return ok({ trades: Object.fromEntries(syms.map((s) => [s, { p: LATEST[s as keyof typeof LATEST], t }])) });
      }
      return ok({});
    }
    const p = url.pathname;
    if (p === '/rest/v1/matchups' && method === 'PATCH') {
      patches.push({ id: url.searchParams.get('id'), body });
      return ok([]);
    }
    if (p === '/rest/v1/matchups' && method === 'GET' && (url.searchParams.get('select') ?? '').includes('leagues!inner')) {
      return ok([matchupRow()]);
    }
    if (p === '/rest/v1/week_snapshots') return ok([]);
    if (p === '/rest/v1/drafts') return ok(DRAFTS);
    if (p === '/rest/v1/leagues' && accept.includes('vnd.pgrst.object')) return ok({ current_week: 99, season_status: 'active' });
    if (p === '/rest/v1/cron_job_status' && (method === 'POST' || method === 'PATCH')) {
      return method === 'POST' ? new Response(null, { status: 201 }) : ok([body]);
    }
    if (p === '/rest/v1/rpc/trading_calendar_windows' && cal) {
      return new Response(JSON.stringify(cal.rows), {
        status: 200, headers: { ...JSON_HEADERS, 'content-range': `0-${cal.rows.length - 1}/${cal.rows.length}` },
      });
    }
    if (p === '/rest/v1/market_calendar_coverage' && cal && accept.includes('vnd.pgrst.object')) {
      return ok({ covered_from: cal.from, covered_through: cal.through });
    }
    if (p === '/rest/v1/rpc/reset_due_waiver_orders') return ok({ reset: 0, failed: [] });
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
    return { patches, alpaca, status: res.status, body: await res.json() };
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

Deno.test('PARITY under `regular`: the snapshot-less week-1 matchup is scored from the latest price, exactly as today', async () => {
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
});

for (const schedule of ['extended', 'unreadable'] as const) {
  Deno.test(`OFF regular (${schedule}): the fallback is unreachable; no latest price is read, nothing is written, the matchup is refused per participant`, async () => {
    const r = await run(schedule);
    assertEquals(r.status, 200, JSON.stringify(r.body));
    assertEquals(r.alpaca.map(String), [], 'no price may be read for a scorer that cannot run');
    assertEquals(resultPatches(r), [], 'scored from a latest price off regular');
    assertEquals(r.body.processed, 0);
    // Refused PER PARTICIPANT with the existing reason, so ops sees it and the next run retries it.
    assertEquals(
      (r.body.skipped ?? []).map((x: Json) => [x.league_id, x.week_number, x.matchup_id, x.reason]),
      [[LEAGUE, 1, MATCHUP, 'unscoreable_participant_no_snapshot']],
    );
  });
}

Deno.test('restore env', () => {
  for (const [k, v] of SAVED_ENV) {
    if (v === undefined) Deno.env.delete(k);
    else Deno.env.set(k, v);
  }
});

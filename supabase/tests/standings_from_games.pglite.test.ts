/**
 * league_standings always follows the scored games: the REAL process-week-results handler against the
 * WHOLE migration chain in PGlite, with single requests made to fail
 * (../functions/process-week-results/standings-sync.ts).
 *
 * THE BUG: the scorer saved a game, then added the week to league_standings in a second request. When
 * that failed the week was lost for good, the run said success, and the playoffs were seeded from the
 * wrong table. Here every read and write on that path fails once (or for a whole run), and each time:
 * the run is 'failed' while the standings are behind, the next run repairs them, no week is counted
 * twice, and neither the playoffs nor the end of the season goes ahead on a table that is behind.
 *
 * The expected totals never come from the code under test: `addAsYouGo` is the old rule (add each
 * week's W/L/T, gain and gain against), frozen here, fed from the gains this file chooses.
 *
 * Run: deno test --allow-read --allow-env supabase/tests/standings_from_games.pglite.test.ts
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { PGlite } from 'npm:@electric-sql/pglite@0.2';
import { loadChain } from './full_chain.ts';
import { decideMatchupOutcome, roundToCents } from '../functions/process-week-results/playoff-progression.ts';
import { CRON_KEY, FAKE_ENV, install, load, Rest, type Row, setFakeEnv } from './sim/harness.ts';

const SAVED_ENV = new Map(Object.keys(FAKE_ENV).map((k) => [k, Deno.env.get(k)]));
setFakeEnv();
const OPTS = { sanitizeResources: false, sanitizeOps: false };
const DAY = 86_400_000;
const LEAGUE = '00000000-0000-4000-8000-0000000000a1';
const SEASON = '00000000-0000-4000-8000-0000000000a9';
const uid = (n: number) => `00000000-0000-4000-8000-0000000000b${n}`;

// ---- The season: five managers (so a bye every week), five regular weeks, a four-team playoff --------
const WEEKS = 5;
/** Week -> [team1, team2 or null for the bye]. Managers are 1..5. */
const SCHEDULE: Array<Array<[number, number | null]>> = [
  [[1, 2], [3, 4], [5, null]],
  [[1, 3], [2, 5], [4, null]],
  [[1, 4], [3, 5], [2, null]],
  [[1, 5], [2, 4], [3, null]],
  [[2, 3], [4, 5], [1, null]],
];
/** Week -> each manager's gain, 1..5. Week 1's 3 v 4 is a tie; weeks 6 and 7 are the playoffs. */
const GAINS = [
  [10.25, -4.1, 3.33, 3.33, 7.07],
  [-1.15, 8.8, 2.5, -6.01, 0.09],
  [4.4, 1.99, -3.2, 5.5, 6.66],
  [2.01, -7.7, 12.12, 3.03, -0.4],
  [9.9, 6.1, 1.2, 0.3, -2.35],
  [5, 4, 3, 2, 1],
  [1, 2, 3, 4, 5],
];
type Totals = { wins: number; losses: number; ties: number; pf: number; pa: number };
/** The OLD rule, frozen: what adding each scored regular game to the table came to. */
function addAsYouGo(games: Array<{ t1: string; t2: string | null; g1: number; g2: number | null; winner: string | null }>, ids: string[]) {
  const t = new Map<string, Totals>(ids.map((id) => [id, { wins: 0, losses: 0, ties: 0, pf: 0, pa: 0 }]));
  const add = (id: string, won: boolean, lost: boolean, tied: boolean, pf: number, pa: number) => {
    const r = t.get(id)!;
    if (won) r.wins++;
    if (lost) r.losses++;
    if (tied) r.ties++;
    r.pf = Math.round((r.pf + pf) * 100) / 100;
    r.pa = Math.round((r.pa + pa) * 100) / 100;
  };
  for (const g of games) {
    if (g.t2 === null) { add(g.t1, false, false, false, g.g1, 0); continue; } // a bye: the gain, no game
    add(g.t1, g.winner === g.t1, g.winner === g.t2, g.winner === null, g.g1, g.g2!);
    add(g.t2, g.winner === g.t2, g.winner === g.t1, g.winner === null, g.g2!, g.g1);
  }
  return ids.toSorted().map((id) => { const r = t.get(id)!; return [id, r.wins, r.losses, r.ties, r.pf, r.pa]; });
}
/** The table after weeks 1..through. */
function expected(through: number) {
  const games = SCHEDULE.slice(0, through).flatMap((wk, w) => wk.map(([a, b]) => {
    const g1 = GAINS[w][a - 1], g2 = b === null ? null : GAINS[w][b - 1];
    return { t1: uid(a), t2: b === null ? null : uid(b), g1, g2, winner: g2 === null || g1 === g2 ? null : g1 > g2 ? uid(a) : uid(b!) };
  }));
  return addAsYouGo(games, [1, 2, 3, 4, 5].map(uid));
}
/**
 * By hand, W-L-T after week 5: manager 1 2-2-0, 2 2-2-0, 3 1-2-1, 4 3-0-1, 5 1-3-0. So 4 is first; 1 and
 * 2 are level and 1 won their game; then 3, then 5, who misses the playoffs. Round 1 as roundOne reads it:
 */
const SEEDS = [[1, uid(4), 4, uid(3)], [2, uid(1), 3, uid(2)]];

// ---- The database: the chain once, a fresh copy per case ----------------------------------------------
let BASE: File | Blob | null = null;
const MON = (() => {
  const t = Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate());
  return t - ((new Date(t).getUTCDay() + 6) % 7) * DAY;
})();
/** Week w is played (12 - w) weeks back, Tuesday 14:30Z to Friday 21:00Z; the playoffs follow it. */
const windowOf = (w: number) => {
  const mon = MON - (12 - w) * 7 * DAY;
  return [new Date(mon + DAY + 14.5 * 3_600_000).toISOString(), new Date(mon + 4 * DAY + 21 * 3_600_000).toISOString()];
};
async function season(): Promise<PGlite> {
  if (!BASE) {
    const db0 = new PGlite();
    await loadChain(db0);
    await db0.exec(`set timezone = 'UTC'; delete from market_calendar; delete from market_calendar_coverage;
      delete from cron_job_status; set session_replication_role = replica;`);
    const [from, to] = [MON - 100 * DAY, MON + 30 * DAY].map((ms) => new Date(ms).toISOString().slice(0, 10));
    await db0.query(`insert into market_calendar_coverage (covered_from, covered_through) values ($1, $2)`, [from, to]);
    await db0.query(`insert into market_calendar (session_date, open_et, close_et) select g::date, '09:30', '16:00'
      from generate_series($1::date, $2::date, interval '1 day') g where extract(isodow from g) < 6`, [from, to]);
    await db0.query(`insert into league_seasons (id, league_id, season_number, started_at) values ($1, $2, 1, now())`, [SEASON, LEAGUE]);
    await db0.query(`insert into leagues (id, name, commissioner_id, invite_code, num_participants, league_type, draft_status,
        season_status, current_week, num_weeks, playoff_teams, current_season_id)
      values ($1, 'Standings league', $2, 'STD001', 5, 'matchup', 'completed', 'active', 1, $3, 4, $4)`, [LEAGUE, uid(1), WEEKS, SEASON]);
    for (const n of [1, 2, 3, 4, 5]) {
      await db0.query(`insert into league_members (league_id, user_id, role, joined_at) values ($1, $2, 'member', '2026-09-01T00:00Z'::timestamptz + $3 * interval '1 minute')`, [LEAGUE, uid(n), n]);
      await db0.query(`insert into league_standings (league_id, user_id) values ($1, $2)`, [LEAGUE, uid(n)]);
      await db0.query(`insert into drafts (league_id, user_id, symbol, entry_price, quantity, round, pick_number, created_at)
        values ($1, $2, $3, 100, 1, 1, $4, $5)`, [LEAGUE, uid(n), `ST${n}`, n, new Date(MON - 90 * DAY).toISOString()]);
      for (let w = 1; w <= GAINS.length; w++) {
        await db0.query(`insert into week_snapshots (league_id, user_id, week_number, symbol, quantity, week_start_price, week_end_price, entered_mid_week)
          values ($1, $2, $3, $4, 1, 100, $5, false)`, [LEAGUE, uid(n), w, `ST${n}`, 100 + GAINS[w - 1][n - 1]]);
      }
    }
    for (let w = 1; w <= WEEKS; w++) {
      for (const [a, b] of SCHEDULE[w - 1]) {
        // Still to come: play(w) moves the week into the past.
        await db0.query(`insert into matchups (league_id, week_number, team1_user_id, team2_user_id, week_start, week_end, is_playoff, created_at)
          values ($1, $2, $3, $4, now() + ($2 * 7 + 100) * interval '1 day', now() + ($2 * 7 + 103) * interval '1 day', false, $5)`,
          [LEAGUE, w, uid(a), b === null ? null : uid(b), new Date(MON - 90 * DAY).toISOString()]);
      }
    }
    BASE = await db0.dumpDataDir();
    await db0.close();
  }
  const db = new PGlite({ loadDataDir: BASE });
  await db.exec(`set timezone = 'UTC'`);
  return db;
}
const q = async (db: PGlite, s: string, p: unknown[] = []) => (await db.query<Row>(s, p)).rows;
/** Direct SQL as a hand repair would be, past the app's own triggers. */
async function byHand(db: PGlite, s: string, p: unknown[] = []) {
  await db.exec(`set session_replication_role = replica`);
  await db.query(s, p);
  await db.exec(`set session_replication_role = origin`);
}
/** The week's sessions are over. */
const play = (db: PGlite, w: number) =>
  byHand(db, `update matchups set week_start = $2, week_end = $3 where league_id = $1 and week_number = $4`, [LEAGUE, ...windowOf(w), w]);

const table = async (db: PGlite) => (await q(db, `select user_id, wins::float8 w, losses::float8 l, ties::float8 t,
    points_for::float8 pf, points_against::float8 pa from league_standings where league_id = $1 order by user_id`, [LEAGUE]))
  .map((r) => [r.user_id, r.w, r.l, r.t, r.pf, r.pa]);
const league = async (db: PGlite) => (await q(db, `select season_status s, current_week w from leagues where id = $1`, [LEAGUE])).map((r) => [r.s, r.w])[0];
const job = async (db: PGlite) => (await q(db, `select status, error_message from cron_job_status where job_name = 'process-week-results'`))[0];
/** Round 1 as [seed, manager, seed, manager], in bracket order. */
const roundOne = async (db: PGlite) => (await q(db, `select team1_seed a, team1_user_id b, team2_seed c, team2_user_id d from matchups
    where league_id = $1 and is_playoff and playoff_round_number = 1 order by bracket_position`, [LEAGUE])).map((r) => [r.a, r.b, r.c, r.d]);

// ---- One run, with chosen requests failing --------------------------------------------------------------
type Ask = { method: string; path: string; select: string; url: URL; body: Row | null };
/** `on` picks requests; those numbered in `nth` (from 1; every one when absent) fail. `reply` replaces the 500. */
interface Break { on: (a: Ask) => boolean; nth?: number[]; reply?: unknown }
const TABLE = '/rest/v1/league_standings', GAMES = '/rest/v1/matchups', LEAGUES = '/rest/v1/leagues';
const writeStandings = (a: Ask) => a.path === TABLE && a.method === 'PATCH';
const insertStandings = (a: Ask) => a.path === TABLE && a.method === 'POST';
const readStandings = (a: Ask) => a.path === TABLE && a.method === 'GET';
const derive = (a: Ask) => a.path === '/rest/v1/rpc/league_standings_ranked' && a.body?.p_through_week !== undefined;
const readGames = (a: Ask) => a.path === GAMES && a.method === 'GET' && a.select === 'id,is_playoff,team1_user_id,team2_user_id,team2_gain';
const listLeagues = (a: Ask) => a.path === LEAGUES && a.method === 'GET' && a.select === 'id';
const startPlayoffs = (a: Ask) => a.path === '/rest/v1/rpc/start_league_playoffs';

interface Fired { status: number; body: Row; reasons: string[]; standingsWrites: number; matchupWrites: number; failed: number }
async function fire(db: PGlite, breaks: Break[] = [], opts: { text?: boolean } = {}): Promise<Fired> {
  const h = await load('process-week-results');
  const rest = new Rest(db);
  const restore = install(rest);
  const real = globalThis.fetch;
  const seen = breaks.map(() => 0);
  let standingsWrites = 0, matchupWrites = 0, failed = 0;
  globalThis.fetch = (async (input: Request | URL | string, init?: RequestInit) => {
    const req = new Request(input, init);
    const url = new URL(req.url);
    const raw = req.method === 'GET' ? '' : await req.clone().text();
    const ask: Ask = { method: req.method, path: url.pathname, select: (url.searchParams.get('select') ?? '').replaceAll(' ', ''), url, body: raw ? JSON.parse(raw) : null };
    for (const [i, b] of breaks.entries()) {
      if (!b.on(ask)) continue;
      seen[i]++;
      if (b.nth && !b.nth.includes(seen[i])) continue;
      failed++;
      return b.reply !== undefined
        ? new Response(JSON.stringify(b.reply), { status: 200, headers: { 'content-type': 'application/json' } })
        : new Response(JSON.stringify({ message: 'injected failure', code: '57014' }), { status: 500, headers: { 'content-type': 'application/json' } });
    }
    if (ask.path === TABLE && ask.method !== 'GET') standingsWrites++;
    if (ask.path === GAMES && ask.method === 'PATCH') matchupWrites++;
    const res = await real(req);
    if (!opts.text || !(readStandings(ask) || derive(ask))) return res;
    // Every total as text, "12.50" beside 12.5: how a numeric may arrive.
    const rows = (await res.json() as Row[]).map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) =>
      [k, typeof v === 'number' && k !== 'rank' ? v.toFixed(readStandings(ask) ? 2 : 4) : v])));
    return new Response(JSON.stringify(rows), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  const o = { log: console.log, error: console.error, warn: console.warn };
  console.log = console.error = console.warn = () => {};
  try {
    const res = await h(new Request('http://localhost/fn', { method: 'POST', headers: { apikey: CRON_KEY, 'content-type': 'application/json' }, body: '{}' }));
    const body = await res.json();
    await rest.idle();
    assertEquals(rest.gaps, [], 'the fake database could not answer a request');
    return { status: res.status, body, reasons: (body.skipped as Row[]).map((s) => String(s.reason)), standingsWrites, matchupWrites, failed };
  } finally {
    Object.assign(console, o);
    restore();
  }
}
/** A run that must end clean. */
async function clean(db: PGlite): Promise<Fired> {
  const r = await fire(db);
  assertEquals([r.status, r.reasons], [200, []], JSON.stringify(r.body));
  assertEquals((await job(db)).status, 'success', String((await job(db)).error_message));
  return r;
}
/** Play and score weeks 1..through cleanly. */
async function upTo(db: PGlite, through: number) {
  for (let w = 1; w <= through; w++) { await play(db, w); await clean(db); }
}
const test = (name: string, fn: (db: PGlite) => Promise<void>) =>
  Deno.test({ ...OPTS, name, fn: async () => { const db = await season(); try { await fn(db); } finally { await db.close(); } } });

// ---------------------------------------------------------------------------------------------------------

test('a whole season: after every week the derived table is what adding as you go came to; the playoffs and the finish never move it', async (db) => {
  for (let w = 1; w <= WEEKS; w++) {
    await play(db, w);
    const r = await clean(db);
    assertEquals(r.body.processed, 3);
    assertEquals(await table(db), expected(w), `after week ${w}`);
  }
  assertEquals(expected(5).map((r) => r.slice(1, 4)), [[2, 2, 0], [2, 2, 0], [1, 2, 1], [3, 0, 1], [1, 3, 0]], 'W-L-T by hand');
  assertEquals(await league(db), ['playoffs', 6]);
  assertEquals(await roundOne(db), SEEDS);
  await clean(db); // the semifinals
  await clean(db); // the final
  assertEquals(await league(db), ['completed', 7]);
  assertEquals(await table(db), expected(5), 'a playoff game never counts');
  const [s] = await q(db, `select champion_user_id c, final_standings f from league_seasons where id = $1`, [SEASON]);
  assertEquals([s.c, (s.f as Row[]).map((r) => [r.user_id, r.rank, r.wins]).slice(0, 2)], [uid(3), [[uid(4), 1, 3], [uid(1), 2, 2]]]);
});

test('a longer season of odd results (byes, ties, empty teams, half cents): derived in one go, it equals adding every week', async (db) => {
  await byHand(db, `delete from matchups`);
  await byHand(db, `update leagues set num_weeks = 14, current_week = 13`);
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const games: Parameters<typeof addAsYouGo>[0] = [];
  let ties = 0;
  for (let w = 1; w <= 12; w++) {
    for (const [a, b] of SCHEDULE[(w - 1) % 5]) {
      const score = () => { const empty = rnd() < 0.15; return { dollarGain: empty ? 0 : (rnd() - 0.5) * 9000, percentGain: rnd(), hasPositions: !empty }; };
      const s1 = score(), s2 = rnd() < 0.2 ? s1 : score();
      const m = { team1UserId: uid(a), team2UserId: b === null ? null : uid(b), team1Seed: null, team2Seed: null, isPlayoff: false };
      const o = decideMatchupOutcome(m, s1, s2);
      if (o.isTie) ties++;
      const g = { t1: m.team1UserId, t2: m.team2UserId, g1: roundToCents(s1.dollarGain), g2: b === null ? null : roundToCents(s2.dollarGain), winner: o.winnerId };
      games.push(g);
      await byHand(db, `insert into matchups (league_id, week_number, team1_user_id, team2_user_id, team1_gain, team2_gain, winner_user_id, is_tie, is_playoff, week_start, week_end)
        values ($1, $2, $3, $4, $5, $6, $7, $8, $9, now() - interval '9 days', now() - interval '5 days')`, [LEAGUE, w, g.t1, g.t2, g.g1, g.g2, g.winner, o.isTie, w % 2 ? false : null]);
    }
  }
  assert(ties > 2, `the season has ties (${ties})`);
  const r = await clean(db);
  assertEquals([await table(db), r.standingsWrites], [addAsYouGo(games, [1, 2, 3, 4, 5].map(uid)), 5]);
});

test('ten more runs change nothing: no write at all, whether the totals arrive as numbers or as text', async (db) => {
  await upTo(db, 3);
  const before = await q(db, `select * from league_standings order by user_id`);
  for (let i = 0; i < 10; i++) {
    const r = await fire(db, [], { text: i % 2 === 1 });
    assertEquals([r.reasons, r.standingsWrites, r.matchupWrites], [[], 0, 0], `run ${i + 1}`);
  }
  assertEquals(await q(db, `select * from league_standings order by user_id`), before, 'not even updated_at');
});

// Week 2, one request failing. `heals`: the later run has something to repair (so its success replaces 'failed').
for (const [label, brk, reason, behind] of [
  ['the first write', { on: writeStandings, nth: [1] }, 'standings_write_failed', true],
  ['the last write', { on: writeStandings, nth: [5] }, 'standings_write_failed', true],
  ['every write', { on: writeStandings }, 'standings_write_failed', true],
  ['a write that touches no row', { on: writeStandings, nth: [2], reply: [] }, 'standings_write_failed', true],
  ['the derived totals, after scoring', { on: derive, nth: [2] }, 'standings_derive_failed', true],
  ['the stored rows, after scoring', { on: readStandings, nth: [2] }, 'standings_read_failed', true],
  ['the games, after scoring', { on: readGames, nth: [2] }, 'standings_games_read_failed', true],
  ['an answer with no totals in it', { on: derive, nth: [2], reply: null }, 'standings_derive_unexpected_reply', true],
  ['only some of the managers in the answer', { on: derive, nth: [2], reply: [{ user_id: uid(1), wins: 0, losses: 0, ties: 0, points_for: 0, points_against: 0 }] }, 'standings_managers_differ', true],
  ['the derived totals, before scoring', { on: derive, nth: [1] }, 'standings_derive_failed', false],
  ['the stored rows, before scoring', { on: readStandings, nth: [1] }, 'standings_read_failed', false],
  ['the games, before scoring', { on: readGames, nth: [1] }, 'standings_games_read_failed', false],
  ['the list of leagues', { on: listLeagues }, 'standings_heal_leagues_read_failed', false],
] as Array<[string, Break, string, boolean]>) {
  test(`week 2, fails: ${label}. The run is failed; the next one puts the table right, once`, async (db) => {
    await upTo(db, 1);
    await play(db, 2);
    const bad = await fire(db, [brk]);
    assert(bad.failed > 0, 'the failure was never reached');
    assertEquals(bad.body.processed, 3, 'the games themselves are scored');
    assertEquals(bad.reasons.map((r) => r.split(':')[0]), [reason]);
    const row = await job(db);
    assertEquals(row.status, 'failed');
    assert(String(row.error_message).includes('standings NOT up to date') && String(row.error_message).includes('0 refused by eligibility'), String(row.error_message));
    assertEquals(JSON.stringify(await table(db)) !== JSON.stringify(expected(2)), behind);

    const next = await fire(db);
    assertEquals([next.reasons, next.body.processed, next.matchupWrites], [[], 0, 0]);
    assertEquals(await table(db), expected(2));
    if (behind) {
      assertEquals((await job(db)).status, 'success', 'a repair is work: it replaces the failed run');
      assert(String((await job(db)).error_message).startsWith('work=1 '), String((await job(db)).error_message));
    }
    assertEquals((await fire(db)).standingsWrites, 0, 'and there is nothing left to do');
    await play(db, 3);
    await fire(db);
    assertEquals(await table(db), expected(3));
  });
}

test('an outage over three weeks loses nothing: failed every week, all of it back in one run', async (db) => {
  for (const w of [1, 2, 3]) {
    await play(db, w);
    await fire(db, [{ on: writeStandings }]);
    assertEquals((await job(db)).status, 'failed');
  }
  assertEquals((await table(db)).map((r) => r[4]), [0, 0, 0, 0, 0]);
  await clean(db);
  assertEquals(await table(db), expected(3));
});

test('a manager with games and no standings row gets one, with the season so far; a failed insert is refused and tried again', async (db) => {
  await upTo(db, 2);
  await byHand(db, `delete from league_standings where user_id = $1`, [uid(5)]);
  const bad = await fire(db, [{ on: insertStandings }]);
  assertEquals(bad.reasons.map((r) => r.split(':')[0]), ['standings_insert_failed']);
  assertEquals([(await table(db)).length, (await job(db)).status], [4, 'failed']);
  await clean(db);
  assertEquals(await table(db), expected(2));
});

test('a manager who is still missing after the insert is refused by name', async (db) => {
  await upTo(db, 2);
  await byHand(db, `delete from league_standings where user_id = $1`, [uid(5)]);
  const r = await fire(db, [{ on: insertStandings, reply: [] }]); // answers, writes nothing
  assertEquals(r.reasons, [`standings_rows_missing: ${uid(5)}`]);
});

test('a game with one side written is refused, never counted as 0 for the other side', async (db) => {
  await upTo(db, 2);
  await byHand(db, `update matchups set team2_gain = null where week_number = 1 and team1_user_id = $1`, [uid(1)]);
  const r = await fire(db);
  assert(r.reasons.some((x) => x.startsWith('standings_game_half_scored')), r.reasons.join());
  assertEquals([await table(db), r.standingsWrites], [expected(2), 0]);
});

test('a result that cannot be saved is refused: the run is failed, the game stays pending and is counted once later', async (db) => {
  await play(db, 1);
  const r = await fire(db, [{ on: (a) => a.path === GAMES && a.method === 'PATCH', nth: [2] }]);
  assertEquals([r.body.processed, r.reasons], [2, ['matchup_result_write_failed: injected failure']]);
  const row = await job(db);
  assertEquals(row.status, 'failed');
  assert(String(row.error_message).includes('0 refused by eligibility') && String(row.error_message).includes('1 matchup results could not be saved'), String(row.error_message));
  assertEquals(await league(db), ['active', 1], 'the week is not over');
  assertEquals((await clean(db)).body.processed, 1);
  assertEquals([await table(db), await league(db)], [expected(1), ['active', 2]]);
});

// ---- The playoffs -----------------------------------------------------------------------------------------

test('the playoffs wait for the standings: refused in the run that scores the last week, and again while the outage lasts, then seeded right', async (db) => {
  await upTo(db, 4);
  await play(db, 5);
  const down: Break[] = [{ on: writeStandings }];
  const r1 = await fire(db, down);
  assertEquals(r1.reasons.map((r) => r.split(':')[0]), ['standings_write_failed', 'playoffs_not_started_standings_behind']);
  assertEquals([await league(db), await roundOne(db), (await job(db)).status], [['active', 5], [], 'failed']);
  const r2 = await fire(db, down); // nothing pending now: the heal path
  assertEquals(r2.reasons.map((r) => r.split(':')[0]), ['standings_write_failed', 'playoffs_not_started_standings_behind']);
  assertEquals([await league(db), await roundOne(db), (await job(db)).status], [['active', 5], [], 'failed']);
  await clean(db);
  assertEquals([await table(db), (await league(db))[0], await roundOne(db)], [expected(5), 'playoffs', SEEDS]);
});

test('the league list cannot be read: "not checked" is not "right", so the playoffs wait', async (db) => {
  await upTo(db, 4);
  await play(db, 5);
  await fire(db, [{ on: writeStandings }]);
  const r = await fire(db, [{ on: listLeagues }]);
  assertEquals(r.reasons, ['standings_heal_leagues_read_failed: injected failure', 'playoffs_not_started_standings_behind: standings_not_checked']);
  assertEquals([await league(db), await roundOne(db)], [['active', 5], []]);
  await clean(db);
  assertEquals(await roundOne(db), SEEDS);
});

for (const [label, breaks] of [
  ['in the run that repairs the standings', [[{ on: writeStandings }], [{ on: startPlayoffs }]]],
  ['twice, around a second outage', [[{ on: writeStandings }], [{ on: startPlayoffs }], [{ on: derive }], [{ on: startPlayoffs }]]],
  ['in the same run as the outage', [[{ on: writeStandings }, { on: startPlayoffs }]]],
] as Array<[string, Break[][]]>) {
  test(`start_league_playoffs fails right after a standings outage, ${label}: still one bracket, seeded right`, async (db) => {
    await upTo(db, 4);
    await play(db, 5);
    for (const [i, b] of breaks.entries()) {
      const r = await fire(db, b);
      assert(r.reasons.length > 0, `run ${i + 1}`);
      if (b[0].on === startPlayoffs) {
        assertEquals([r.reasons, await table(db)], [['start_league_playoffs failed: injected failure'], expected(5)], 'the repair stands');
      }
      assertEquals([await league(db), await roundOne(db), (await job(db)).status], [['active', 5], [], 'failed'], `run ${i + 1}`);
    }
    await clean(db);
    assertEquals([await table(db), (await league(db))[0], await roundOne(db)], [expected(5), 'playoffs', SEEDS]);
    assertEquals((await q(db, `select count(*)::int n from matchups where is_playoff`))[0].n, 3, 'one bracket');
  });
}

// ---- The end of the season --------------------------------------------------------------------------------

test('a season is not finished on standings that are behind: it would keep them for good', async (db) => {
  await upTo(db, 5);
  await clean(db); // the semifinals
  await byHand(db, `update league_standings set wins = 0 where user_id = $1`, [uid(4)]);
  const down: Break[] = [{ on: writeStandings }];
  const r1 = await fire(db, down); // scores the final
  assertEquals(r1.reasons.map((r) => r.split(':')[0]), ['standings_write_failed', 'standings_write_failed', 'season_not_completed_standings_behind']);
  const r2 = await fire(db, down); // the heal path
  assertEquals(r2.reasons.map((r) => r.split(':')[0]), ['standings_write_failed', 'season_not_completed_standings_behind']);
  assertEquals([await league(db), (await job(db)).status], [['playoffs', 7], 'failed']);
  await clean(db);
  assertEquals([await league(db), await table(db)], [['completed', 7], expected(5)]);
  const [s] = await q(db, `select final_standings f from league_seasons where id = $1`, [SEASON]);
  assertEquals((s.f as Row[]).map((r) => [r.user_id, r.wins])[0], [uid(4), 3]);
});

test('a completed season is never touched: bye wins from an earlier rule stay, even when a game of it is scored late', async (db) => {
  await upTo(db, 2);
  await byHand(db, `update leagues set season_status = 'completed' where id = $1`, [LEAGUE]);
  await byHand(db, `update league_standings set wins = wins + 1 where user_id = $1`, [uid(4)]);
  const before = await table(db);
  const quiet = await fire(db);
  assertEquals([quiet.reasons, quiet.standingsWrites, await table(db)], [[], 0, before]);
  await play(db, 3);
  const late = await fire(db);
  assertEquals([late.body.processed, late.reasons, late.standingsWrites, await table(db)], [3, [], 0, before]);
});

// ---- The other heals: a read that fails, or a reply that breaks them, is a refusal --------------------------
const isMatchupsRead = (has: string) => (a: Ask) => a.path === GAMES && a.method === 'GET' && a.select === has;
const PLAYOFF_LEAGUES = (a: Ask) => a.path === LEAGUES && a.method === 'GET' && a.select === 'id,playoff_teams';
for (const [label, weeks, brk, reason] of [
  ['starting the playoffs: leagues', 1, { on: (a: Ask) => a.path === LEAGUES && a.select.includes('draft_status') }, 'season_transition_heal_leagues_read_failed: injected failure'],
  ['starting the playoffs: a reply it cannot use', 1, { on: (a: Ask) => a.path === LEAGUES && a.select.includes('draft_status'), reply: { odd: 1 } }, 'season_transition_heal_threw'],
  ['moving a winner on: leagues', 5, { on: PLAYOFF_LEAGUES, nth: [1] }, 'playoff_advance_heal_leagues_read_failed: injected failure'],
  ['moving a winner on: games', 5, { on: isMatchupsRead('id,week_number,playoff_round_number,bracket_position,team1_user_id,team2_user_id,team1_seed,team2_seed,team1_gain,winner_user_id') }, 'playoff_advance_heal_matchups_read_failed: injected failure'],
  ['moving a winner on: a reply it cannot use', 5, { on: PLAYOFF_LEAGUES, nth: [1], reply: { odd: 1 } }, 'playoff_advance_heal_threw'],
  ['finishing the season: leagues', 5, { on: PLAYOFF_LEAGUES, nth: [2] }, 'season_completion_heal_leagues_read_failed: injected failure'],
  ['finishing the season: games', 5, { on: isMatchupsRead('id,playoff_round_number,bracket_position,team1_user_id,team2_user_id,team1_gain,winner_user_id') }, 'season_completion_heal_matchups_read_failed: injected failure'],
  ['finishing the season: a reply it cannot use', 5, { on: PLAYOFF_LEAGUES, nth: [2], reply: { odd: 1 } }, 'season_completion_heal_threw'],
] as Array<[string, number, Break, string]>) {
  test(`a heal that cannot check says so: ${label}`, async (db) => {
    await upTo(db, weeks);
    if (weeks === 5) await byHand(db, `update matchups set week_end = now() + interval '3 days' where is_playoff`); // nothing to score
    const r = await fire(db, [brk]);
    assertEquals([r.failed, r.reasons.length, (await job(db)).status], [1, 1, 'failed'], r.reasons.join());
    assert(r.reasons[0].startsWith(reason), r.reasons[0]);
    assertEquals((await fire(db)).reasons, []);
  });
}

// The leagues reply is one league that is refused, then a null the loop breaks on.
for (const [label, breaks, reasons] of [
  ['starting the playoffs', [
    { on: (a: Ask) => a.path === LEAGUES && a.select.includes('draft_status'), reply: [{ id: LEAGUE, league_type: 'matchup', season_status: 'active', draft_status: 'completed', current_week: 5, num_weeks: 5, playoff_teams: 4 }, null] },
    { on: isMatchupsRead('id,is_playoff,team1_gain,team2_user_id,team2_gain') },
  ], ['season_transition_heal_matchups_read_failed', 'season_transition_heal_threw']],
  ['moving a winner on', [{ on: PLAYOFF_LEAGUES, nth: [1], reply: [{ id: LEAGUE, playoff_teams: null }, null] }], ['invalid_playoff_teams', 'playoff_advance_heal_threw']],
  ['finishing the season', [{ on: PLAYOFF_LEAGUES, nth: [2], reply: [{ id: LEAGUE, playoff_teams: null }, null] }], ['invalid_playoff_teams', 'season_completion_heal_threw']],
] as Array<[string, Break[], string[]]>) {
  test(`a heal that breaks half way keeps what it had already refused: ${label}`, async (db) => {
    const r = await fire(db, breaks);
    assertEquals([r.reasons.map((x) => x.split(':')[0]), (await job(db)).status], [reasons, 'failed']);
    assert(String((await job(db)).error_message).includes('2 season transitions refused'), String((await job(db)).error_message));
  });
}

test('starting the playoffs: its games cannot be read, so it is refused and goes through on the next run', async (db) => {
  await upTo(db, 4);
  await play(db, 5);
  await fire(db, [{ on: startPlayoffs }]);
  const r = await fire(db, [{ on: isMatchupsRead('id,is_playoff,team1_gain,team2_user_id,team2_gain') }]);
  assertEquals([r.reasons, (await job(db)).status], [['season_transition_heal_matchups_read_failed: injected failure'], 'failed']);
  await clean(db);
  assertEquals(await roundOne(db), SEEDS);
});

Deno.test('restore env', () => {
  for (const [k, v] of SAVED_ENV) { if (v === undefined) Deno.env.delete(k); else Deno.env.set(k, v); }
});

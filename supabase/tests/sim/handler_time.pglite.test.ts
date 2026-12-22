/**
 * STAGE 1, TASK 1a: HANDLER TIME. The real snapshot-week-start handler (index.ts, unchanged) reads
 * the time through bare `new Date()` (9 calls). With the sim clock (sim_clock.ts) set to a chosen
 * instant its decisions follow that instant, not the machine's:
 *   - 08:00 ET Monday (before the week's open): the week is not due, nothing is written;
 *   - 10:00 ET the same Monday: the week is due and the holder's baseline row is written.
 * The real clock (Dec 2026) is BEFORE this January 2027 week, so on the machine clock BOTH firings
 * would be "not due": the second case can only pass if `new Date()` followed the sim clock.
 * Also pins the clock itself (no-arg Date, Date.now, Date(), instanceof, ticking) and the survey of
 * time sources under supabase/functions (see the SOURCES table at the bottom).
 *
 * Run: deno test --frozen --allow-read --allow-env supabase/tests/sim/handler_time.pglite.test.ts
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { PGlite } from 'npm:@electric-sql/pglite@0.2';
import { loadChain } from '../full_chain.ts';
import { weekWindow as nominalWeekWindow } from '../../functions/_shared/schedule.ts';
import { fire, setFakeEnv, type Row } from './harness.ts';
import { installSimClock } from './sim_clock.ts';

setFakeEnv();
const OPTS = { sanitizeResources: false, sanitizeOps: false };
const DAY = 86_400_000;
const MON = Date.UTC(2027, 0, 4); // Monday 2027-01-04 00:00Z (EST, UTC-5)
const dateOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const d = (n: number) => dateOf(MON + n * DAY);
const at = (n: number, h: number) => new Date(MON + n * DAY + h * 3_600_000).toISOString();
const FLOOR = at(-1, 15);
const NOMINAL = nominalWeekWindow(new Date(FLOOR), 1);
const LEAGUE = '00000000-0000-4000-8000-0000000000a1';
const U1 = '00000000-0000-4000-8000-0000000000b1';
const U2 = '00000000-0000-4000-8000-0000000000b2';

let BASE: File | Blob | null = null;
async function freshDb(): Promise<PGlite> {
  if (!BASE) {
    const db0 = new PGlite();
    await loadChain(db0);
    BASE = await db0.dumpDataDir();
    await db0.close();
  }
  const db = new PGlite({ loadDataDir: BASE });
  await db.exec(`set timezone = 'UTC'`);
  return db;
}

async function seed(db: PGlite) {
  const q = (s: string, p: unknown[] = []) => db.query(s, p);
  await db.exec(`delete from market_calendar; delete from market_calendar_coverage;`);
  await q(`insert into market_calendar_coverage (covered_from, covered_through) values ($1, $2)`, [dateOf(MON - 28 * DAY), dateOf(MON + 42 * DAY)]);
  await q(`insert into market_calendar (session_date, open_et, close_et)
           select g::date, '09:30', '16:00' from generate_series($1::date, $2::date, interval '1 day') g
            where extract(isodow from g) between 1 and 5`, [dateOf(MON - 28 * DAY), dateOf(MON + 42 * DAY)]);
  await q(`update trading_schedule_in_force set schedule = 'regular'`);
  await db.exec(`set session_replication_role = replica`);
  await q(`insert into leagues (id, name, commissioner_id, invite_code, num_participants, league_type,
                                draft_status, season_status, current_week, num_weeks)
           values ($1, 'Sim league', $2, 'SIM001', 4, 'matchup', 'completed', 'active', 1, 1)`, [LEAGUE, U1]);
  await q(`insert into matchups (league_id, week_number, team1_user_id, team2_user_id, week_start, week_end, created_at)
           values ($1, 1, $2, $3, $4, $5, $6)`, [LEAGUE, U1, U2, NOMINAL.start.toISOString(), NOMINAL.end.toISOString(), FLOOR]);
  await q(`insert into drafts (league_id, user_id, symbol, entry_price, quantity, round, pick_number, created_at)
           values ($1, $2, 'AAA', 100, 10, 1, 1, $4), ($1, $3, 'BBB', 100, 10, 1, 2, $4)`, [LEAGUE, U1, U2, at(-1, 14)]);
  await q(`insert into trades (league_id, user_id, symbol, action, quantity, price, total_value, created_at)
           values ($1, $2, 'AAA', 'sell', 10, 100, 1000, $3)`, [LEAGUE, U1, at(-1, 16)]);
  await db.exec(`set session_replication_role = origin`);
}
const snapshots = async (db: PGlite): Promise<Row[]> =>
  (await db.query<Row>(`select user_id, symbol from week_snapshots where league_id = $1 and week_number = 1`, [LEAGUE])).rows;

Deno.test('sim clock: no-arg Date, Date.now, Date(), ticking, instanceof, restore', () => {
  const real = Date.now();
  const clock = installSimClock('2027-01-04T15:00:00Z');
  try {
    assertEquals(new Date().toISOString().slice(0, 16), '2027-01-04T15:00');
    assertEquals(Math.floor(Date.now() / 60_000) * 60_000, Date.parse('2027-01-04T15:00:00Z'));
    assert(Date().includes('2027'));
    assert(new Date() instanceof Date && new Date(0) instanceof Date);
    assertEquals(new Date('2020-02-02T00:00:00Z').toISOString(), '2020-02-02T00:00:00.000Z', 'explicit args untouched');
    assertEquals(Date.UTC(2020, 0, 1), 1577836800000);
    clock.set('2027-06-01T00:00:00Z');
    assert(new Date().getUTCMonth() === 5);
    clock.freeze();
    const a = Date.now();
    assertEquals(Date.now(), a, 'frozen');
    clock.unfreeze();
  } finally {
    clock.restore();
  }
  assert(Math.abs(Date.now() - real) < 60_000, 'real Date back');
});

Deno.test({ ...OPTS, name: 'week-start handler decisions follow the sim clock (before the open: nothing; after the open: the baseline row)' }, async () => {
  const db = await freshDb();
  const clock = installSimClock(at(0, 13)); // Monday 08:00 ET, 90 min before the 09:30 ET open
  try {
    await seed(db);
    const early = await fire(db, 'snapshot-week-start');
    assertEquals(await snapshots(db), [], `before the open nothing is written (${JSON.stringify(early.body)})`);
    clock.set(at(0, 15)); // Monday 10:00 ET
    const due = await fire(db, 'snapshot-week-start');
    assertEquals((await snapshots(db)).map((r) => [r.user_id, r.symbol]), [[U2, 'BBB']], `after the open the holder is written (${JSON.stringify(due.body)}; ${due.errors.join('|')})`);
  } finally {
    clock.restore();
    await db.close();
  }
});

// The control does NOT use the machine clock: that would pass only while the real date is before the
// January 2027 fixture. It sets the sim clock to the same 10:00 ET one week EARLIER: the handler that
// wrote the baseline at 10:00 ET on the week's Monday writes nothing a week before it, so its decision
// follows the clock it is given, whatever the real date. (The test above covers the other direction:
// 08:00 ET on the Monday writes nothing even once the real date is past the open.)
Deno.test({ ...OPTS, name: 'control: the same 10:00 ET one week earlier on the sim clock writes nothing (the decision follows the sim clock, whatever the real date)' }, async () => {
  const db = await freshDb();
  const clock = installSimClock(at(-7, 15)); // the Monday before, 10:00 ET
  try {
    await seed(db);
    const r = await fire(db, 'snapshot-week-start');
    assertEquals(await snapshots(db), [], `a week before the fixture's open the week is not due (${JSON.stringify(r.body)})`);
  } finally {
    clock.restore();
    await db.close();
  }
});

// ---------------------------------------------------------------------------
// SOURCES: every way supabase/functions (non-test code) can read an INSTANT, and whether the sim
// clock covers it. Pinned so a new kind of time read cannot slip in unnoticed.
//   covered:     `new Date()` (54 calls, 20 files) and `Date.now()` (35 calls, 11 files + 2 in _shared)
//   not an instant (durations, left on the real clock on purpose): setTimeout (8), AbortSignal.timeout (14)
//   absent:      performance.now, Temporal, setInterval, Intl format() with no date, getTimezoneOffset
//   explicit-date Intl (week-window.ts, local-time.ts, price-state.ts, draft-order-notify/plan.ts) is
//   a pure function of the date it is given, so it follows whatever instant fed it.
// ---------------------------------------------------------------------------
// `Date.now` captured BY REFERENCE (a function value, not a call). Each binds whatever Date.now is
// when the line RUNS, so it follows the sim clock only if the clock is installed before that line:
//   enrich-symbols/batch.ts:256, draft-order-notify/run.ts:95  run per request: covered.
//   symbols-search/prices.ts:137 is a default parameter of PriceCache; symbols-search/index.ts:62 builds
//   one at MODULE LOAD, so it binds the Date.now present at first import. Install the sim clock ONCE,
//   before any handler is imported, and move it with set() (never restore + reinstall mid-run).
const ALLOWED = ['nowMs: Date.now,', 'deps.now ?? Date.now', 'number = Date.now,'];

Deno.test('time sources under supabase/functions are only the ones the sim clock covers or that are durations', async () => {
  const bad: string[] = [];
  const re = /performance\.now|\bTemporal\b|setInterval\(|\.format\(\)|getTimezoneOffset|globalThis\.Date|=\s*Date\.now\s*[;,)]/;
  async function walk(dir: URL) {
    for await (const e of Deno.readDir(dir)) {
      const u = new URL(e.name + (e.isDirectory ? '/' : ''), dir);
      if (e.isDirectory) await walk(u);
      else if (e.name.endsWith('.ts') && !e.name.endsWith('.test.ts')) {
        (await Deno.readTextFile(u)).split('\n').forEach((l, i) => {
          if (re.test(l) && !ALLOWED.some((a) => l.includes(a)) && !l.trim().startsWith('//') && !l.trim().startsWith('*')) bad.push(`${u.pathname.split('/functions/')[1]}:${i + 1}: ${l.trim()}`);
        });
      }
    }
  }
  await walk(new URL('../../functions/', import.meta.url));
  assertEquals(bad, []);
});

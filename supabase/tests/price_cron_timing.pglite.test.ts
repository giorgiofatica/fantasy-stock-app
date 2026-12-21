/**
 * 20261231000000_price_cron_window_timing.sql (price work, pull request C, part 1): the weekly window
 * jobs fire late enough to READ the week's edges (price spec
 * docs/plans/2026-12-05-prices-in-the-added-hours-spec.md section 7: off `regular` an edge is read from
 * history no sooner than 20 minutes after its instant), on the WHOLE migration chain (full_chain.ts), so
 * the windows come from the real trading_window_bounds and the cron rows from the real migrations.
 *
 * What it proves:
 *   - THE FILE: four jobs (three moved, one new), each its own schedule, ONE post to its own function,
 *     the vault apikey, exactly timeout_milliseconds := 180000, no key material; the moved commands are
 *     byte-identical to 20261220000001's; nothing later in the chain replaces them.
 *   - `regular` UNTOUCHED: every cron.job row this file does not name is identical before and after it
 *     (the six `regular` firings named explicitly); the moved rows differ ONLY in schedule.
 *   - THE GUARDS: pre-flight refuses a paused, missing or drifted window job and a taken new name,
 *     changing nothing; a failure mid-sequence rolls every job back; a second run refuses; the file is ONE
 *     statement.
 *   - EXTENDED TIMING, every week of the fixture calendar (both clock seasons, Monday and Friday holidays,
 *     half days): a week-start firing within 10 minutes after open + 20 min; a firing after the thin-stock
 *     search is fully read (the open session's 9:30 ET + 10 min + 20 min) within 40 minutes; a week-end
 *     firing after close + 20 min (within 10 minutes for a full Friday); and a scoring firing at least 20
 *     minutes after that week-end firing (its two +5 min retries done), within 50 minutes of a full
 *     Friday close: the same Saturday, never a week late.
 *   - REGULAR DOES NOTHING NEW: under `regular`, every moved or new firing is either before the week's
 *     moment ('not_due' / 'week_not_closed': nothing written) or comes AFTER a firing of today's job for
 *     the same function and the same cut, so the per-participant gate reads that week as complete.
 *
 * Not testable here (CLAUDE.md "No local Postgres"): pg_cron actually firing, pg_net actually posting,
 * vault decrypting. The stubs in full_chain.ts store the rows; the effect is checked by the VERIFY query
 * in the migration header after the push.
 *
 * Run: deno test --allow-read --allow-env supabase/tests/price_cron_timing.pglite.test.ts
 */
import { assert, assertEquals, assertRejects } from 'jsr:@std/assert';
import { PGlite } from 'npm:@electric-sql/pglite@0.2';
import { loadChain, readMigration } from './full_chain.ts';
import { migrationFiles, scheduledJobs } from './cron_jobs.ts';
import { etWallClockToUtc, weekCut, type Coverage, type TradingWindow, type WeekCutResult } from '../functions/_shared/week-window.ts';
import { parseTradingCalendarRows, type TradingCalendarRow } from '../functions/_shared/trading-calendar.ts';
import { planWeekWindow } from '../functions/snapshot-week-start/plan.ts';
import { planCloseWindow } from '../functions/snapshot-week-end/close.ts';
import { decideWeekClosed } from '../functions/process-week-results/week-closed.ts';
import { weekWindow as nominalWeekWindow } from '../functions/_shared/schedule.ts';

const FILE = '20261231000000_price_cron_window_timing.sql';
const PRIOR = '20261220000001_weekly_cron_window_firings.sql';
const BASE = 'https://haiaaifjcclsvmkfqgmd.supabase.co/functions/v1/';
const APIKEY = "'apikey', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'cron_apikey' LIMIT 1)";

const MOVED: Record<string, { from: string; to: string; fn: string }> = {
  'snapshot-week-start-window': { from: '5 1,2 * * 1,2', to: '25 1,2 * * 1,2', fn: 'snapshot-week-start' },
  'snapshot-week-end-window': { from: '5 0,1 * * 6', to: '25 0,1 * * 6', fn: 'snapshot-week-end' },
  'process-weekly-matchups-window': { from: '25 0,1 * * 6', to: '45 0,1 * * 6', fn: 'process-week-results' },
};
const NEW: Record<string, { to: string; fn: string }> = {
  'snapshot-week-start-1505z': { to: '5 15 * * 1,2', fn: 'snapshot-week-start' },
};
const MINE = { ...Object.fromEntries(Object.entries(MOVED).map(([k, v]) => [k, { to: v.to, fn: v.fn }])), ...NEW };
/** The firings `regular` relies on today. Never named by this file. */
const REGULAR_JOBS: Record<string, string> = {
  'snapshot-week-start': '35 14 * * 1,2',
  'snapshot-week-end': '5 21 * * 5',
  'snapshot-week-end-heal': '30 15 * * 1,2',
  'process-weekly-matchups': '15 21 * * 5',
  'process-weekly-matchups-heal-2200z': '0 22 * * 5',
  'process-weekly-matchups-heal-sat': '0 15 * * 6',
};

// PR B's constants (_shared/week-edge-price.ts EDGE_READ_DELAY_MS, OPENING_PRINT_GRACE_MS), mirrored
// here rather than imported: that file lands in its own pull request.
const EDGE_READ_DELAY_MIN = 20;
const OPENING_PRINT_GRACE_MIN = 10;
/** snapshot-week-end's retry chain: attempts 2 and 3, each 5 minutes after the last (WEEK_END_MAX_ATTEMPTS = 3). */
const END_RETRIES_MIN = 10;

const count = (s: string, needle: string | RegExp) =>
  typeof needle === 'string' ? s.split(needle).length - 1 : [...s.matchAll(new RegExp(needle, 'g'))].length;

// ---------------------------------------------------------------------------------------------------
// The file, statically (pg_cron cannot run here; the COMMANDS are read from the text, per job)
// ---------------------------------------------------------------------------------------------------

Deno.test('the file: four jobs, each its own schedule, ONE post to its own function, the vault apikey, exactly the 180 s timeout', async () => {
  const files = await migrationFiles();
  const mine = files.find((f) => f.name === FILE);
  assert(mine, `${FILE} is not in supabase/migrations/`);
  const jobs = scheduledJobs([mine]);
  assertEquals(jobs.map((j) => j.name).sort(), Object.keys(MINE).sort(), 'exactly the four jobs, each scheduled once');
  for (const job of jobs) {
    const want = MINE[job.name];
    const c = job.command;
    assertEquals(job.schedule, want.to, `${job.name}: schedule`);
    assertEquals(count(c, 'net.http_post('), 1, `${job.name}: one post`);
    assertEquals([...c.matchAll(/url\s*:=\s*'([^']*)'/g)].map((m) => m[1]), [BASE + want.fn], `${job.name}: posts to ${want.fn}`);
    assertEquals([...c.matchAll(/timeout_milliseconds\s*:=\s*(\d+)/g)].map((m) => m[1]), ['180000'], `${job.name}: timeout`);
    assertEquals(count(c, APIKEY), 1, `${job.name}: apikey from vault cron_apikey`);
    assertEquals(count(c, /decrypted_secret\b/), 1, `${job.name}: one secret read`);
    assert(!/X-Retry-Attempt|Authorization|Bearer|eyJ|sb_secret_|sb_publishable_/i.test(c), `${job.name}: no retry header and no key material`);
    assertEquals(count(c, "body := '{}'::jsonb"), 1, `${job.name}: empty body`);
  }
  // No key-shaped literal anywhere in the file, comments included.
  assert(!/eyJ[A-Za-z0-9_-]{20,}|sb_secret_[A-Za-z0-9]|sb_publishable_[A-Za-z0-9]/.test(mine.sql), 'key-shaped literal in the file');
});

Deno.test('the moved commands are 20261220000001\'s, byte for byte; the new job posts exactly as snapshot-week-start-window', async () => {
  const files = await migrationFiles();
  const prior = new Map(scheduledJobs([files.find((f) => f.name === PRIOR)!]).map((j) => [j.name, j]));
  const mine = new Map(scheduledJobs([files.find((f) => f.name === FILE)!]).map((j) => [j.name, j]));
  for (const [name, m] of Object.entries(MOVED)) {
    assertEquals(prior.get(name)!.schedule, m.from, `${name}: the schedule it moves from`);
    assertEquals(mine.get(name)!.command, prior.get(name)!.command, `${name}: only the schedule may change`);
  }
  assertEquals(mine.get('snapshot-week-start-1505z')!.command, prior.get('snapshot-week-start-window')!.command);
});

Deno.test('the file\'s own pre-flight and post-check name the same schedules (it would refuse a drifted job)', async () => {
  const sql = await readMigration(FILE);
  const blocks = [...sql.matchAll(/FOR r IN SELECT \* FROM \(VALUES([\s\S]*?)\) AS t\(jobname, schedule\)/g)].map((m) =>
    Object.fromEntries([...m[1].matchAll(/\('([^']+)',\s*'([^']+)'\)/g)].map((x) => [x[1], x[2]])));
  assertEquals(blocks.length, 2, 'one pre-flight and one post-check list');
  assertEquals(blocks[0], Object.fromEntries(Object.entries(MOVED).map(([k, v]) => [k, v.from])));
  assertEquals(blocks[1], Object.fromEntries(Object.entries(MINE).map(([k, v]) => [k, v.to])));
});

Deno.test('the live set, replayed over the whole chain: the four jobs are this file\'s, the six regular firings are untouched', async () => {
  const live = scheduledJobs(await migrationFiles());
  const byName = new Map(live.map((j) => [j.name, j]));
  for (const [name, want] of Object.entries(MINE)) {
    assertEquals([byName.get(name)?.schedule, byName.get(name)?.file], [want.to, FILE], name);
  }
  for (const [name, schedule] of Object.entries(REGULAR_JOBS)) {
    const j = byName.get(name);
    assert(j, `${name} is no longer scheduled`);
    assertEquals(j.schedule, schedule, `${name}: schedule`);
    assert(j.file < FILE, `${name} was rescheduled by ${j.file}`);
  }
});

// ---------------------------------------------------------------------------------------------------
// On the whole chain
// ---------------------------------------------------------------------------------------------------

// The fixture calendar of scored_week_window.pglite.test.ts / trading_schedule_switch.pglite.test.ts.
const COVER_FROM = '2026-10-26';
const COVER_THROUGH = '2027-12-10';
const HOLIDAYS = [
  '2026-11-26', '2026-12-25', '2027-01-01', '2027-01-18', '2027-02-15', '2027-03-26',
  '2027-05-31', '2027-06-18', '2027-07-05', '2027-09-06', '2027-11-25',
];
const HALF_DAYS = ['2026-11-27', '2026-12-24', '2027-11-26'];

// deno-lint-ignore no-explicit-any
type Row = any;
type Cut = Extract<WeekCutResult, { ok: true }>;

const addDays = (d: string, n: number) => {
  const [y, m, dd] = d.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, dd) + n * 86_400_000).toISOString().slice(0, 10);
};
const min = (d: Date, n: number) => new Date(d.getTime() + n * 60_000);
const iso = (d: Date) => d.toISOString();
function mondays(): string[] {
  const out: string[] = [];
  for (let m = COVER_FROM; addDays(m, 4) <= COVER_THROUGH; m = addDays(m, 7)) out.push(m);
  return out;
}

/** Every instant a five-field GMT cron schedule fires in [from, to]. */
function firingsOf(schedule: string, from: Date, to: Date): Date[] {
  const [mi, hr, dom, mon, dow] = schedule.split(/\s+/);
  assertEquals([dom, mon], ['*', '*'], schedule);
  const list = (f: string) => f.split(',').map(Number);
  const out: Date[] = [];
  for (let d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate())); d <= to; d = new Date(d.getTime() + 86_400_000)) {
    if (!list(dow).includes(d.getUTCDay())) continue;
    for (const h of list(hr)) for (const m of list(mi)) {
      const at = new Date(d.getTime() + (h * 60 + m) * 60_000);
      if (at >= from && at <= to) out.push(at);
    }
  }
  return out;
}

const STATE = `select jobname, schedule, active, command from cron.job order by jobname`;

Deno.test({
  name: 'on the whole chain: regular untouched, the guards, and the firings under extended and regular',
  sanitizeResources: false,
  sanitizeOps: false,
  async fn(t) {
    const db = new PGlite();
    const q = async (s: string, p: unknown[] = []) => (await db.query<Row>(s, p)).rows;
    await loadChain(db, { untilBefore: FILE.slice(0, 14) });
    const sql = await readMigration(FILE);
    const before = await q(STATE);

    await t.step('PRE-FLIGHT and atomicity (each case rolled back to the chain as prod has it)', async () => {
      const cases: Array<[string, string, string]> = [
        ['a paused window job (never silently re-enabled)', `update cron.job set active = false where jobname = 'snapshot-week-end-window'`, 'not live as 20261220000001 left it'],
        ['a drifted window schedule', `update cron.job set schedule = '0 3 * * 6' where jobname = 'process-weekly-matchups-window'`, 'not live as 20261220000001 left it'],
        ['a window job missing', `select cron.unschedule('snapshot-week-start-window')`, 'is live 0 times'],
        ['the new name already taken', `select cron.schedule('snapshot-week-start-1505z', '0 0 * * *', 'select 1')`, 'already scheduled'],
        ['a window job without its timeout', `update cron.job set command = replace(command, 'timeout_milliseconds := 180000', '') where jobname = 'snapshot-week-end-window'`, 'not live as 20261220000001 left it'],
        // Drift that keeps the timeout: another URL, then another body. Refused, never copied forward (#762).
        ['a window job posting to another URL', `update cron.job set command = replace(command, '/functions/v1/snapshot-week-end', '/functions/v1/snapshot-week-start') where jobname = 'snapshot-week-end-window'`, 'command differs'],
        ['a window job with another body', `update cron.job set command = replace(command, '''{}''::jsonb', '''{"mode":"x"}''::jsonb') where jobname = 'process-weekly-matchups-window'`, 'command differs'],
      ];
      for (const [label, mutate, message] of cases) {
        await db.exec('begin');
        try {
          await db.exec(mutate);
          const mutated = await q(STATE);
          await db.exec('savepoint s');
          await assertRejects(() => db.query(sql), Error, message, label);
          await db.exec('rollback to savepoint s');
          assertEquals(await q(STATE), mutated, `${label}: changed something`);
        } finally {
          await db.exec('rollback');
        }
      }
      // A failure MID-SEQUENCE (the third reschedule) rolls every job back.
      await db.exec('begin');
      try {
        await db.exec(`
          create or replace function cron.schedule(job_name text, schedule text, command text) returns bigint language plpgsql as $$
          declare v bigint; begin
            if job_name = 'process-weekly-matchups-window' then raise exception 'simulated cron.schedule failure'; end if;
            insert into cron.job (jobname, schedule, command) values (job_name, schedule, command)
            on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command
            returning jobid into v; return v; end $$;`);
        await db.exec('savepoint s');
        await assertRejects(() => db.query(sql), Error, 'simulated cron.schedule failure');
        await db.exec('rollback to savepoint s');
        assertEquals(await q(STATE), before);
      } finally {
        await db.exec('rollback');
      }
      assertEquals(await q(STATE), before, 'every case rolled back');
    });

    await t.step('POST-CHECK 3 covers unnamed jobs and ignores the transient retry jobs (a change made between its two reads)', async () => {
      // The stub's cron.schedule runs `effect` when this file schedules snapshot-week-end-window: after the
      // "before" read and before the "after" read, as a concurrent change would land.
      const withEffect = (effect: string) => `
        create or replace function cron.schedule(job_name text, schedule text, command text) returns bigint language plpgsql as $$
        declare v bigint; begin
          if job_name = 'snapshot-week-end-window' then ${effect}; end if;
          insert into cron.job (jobname, schedule, command) values (job_name, schedule, command)
          on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command
          returning jobid into v; return v; end $$;`;
      const seed = `insert into cron.job (jobname, schedule, command) values
                      (null, '0 4 * * *', 'select 1'),
                      ('snapshot-week-end-retry-3', '10 21 18 12 *', 'select 1')`;
      const cases: Array<[string, string, string | null]> = [
        ['a retry job appears mid-push', `insert into cron.job (jobname, schedule, command) values ('snapshot-week-start-retry-2', '40 14 21 12 *', 'select 1')`, null],
        ['a retry job unschedules itself mid-push', `delete from cron.job where jobname = 'snapshot-week-end-retry-3'`, null],
        ['an UNNAMED job changes mid-push', `update cron.job set schedule = '0 5 * * *' where jobname is null`, 'a cron job this file does not name changed'],
        ['a named job this file does not name changes', `update cron.job set active = false where jobname = 'snapshot-week-start'`, 'a cron job this file does not name changed'],
        // The exclusion is exactly schedule_snapshot_retry's names (p_job_name || '-retry-' || p_attempt), no wider.
        ['a job merely NAMED like a retry changes', `insert into cron.job (jobname, schedule, command) values ('process-week-results-retry-sweep', '0 6 * * *', 'select 1')`, 'a cron job this file does not name changed'],
        ['a job is dropped and re-created (new jobid)', `update cron.job set jobid = jobid + 100000 where jobname = 'snapshot-week-end'`, 'a cron job this file does not name changed'],
      ];
      for (const [label, effect, refusal] of cases) {
        await db.exec('begin');
        try {
          await db.exec(seed);
          await db.exec(withEffect(effect));
          if (refusal === null) {
            await db.query(sql);
            const n = (await q(`select count(*)::int n from cron.job where jobname = 'snapshot-week-start-1505z'`))[0].n;
            assertEquals(n, 1, `${label}: the push must go through`);
          } else {
            await assertRejects(() => db.query(sql), Error, refusal, label);
          }
        } finally {
          await db.exec('rollback');
        }
      }
      assertEquals(await q(STATE), before, 'every case rolled back');
    });

    await t.step('ONE statement (the extended protocol refuses more than one); then every other job is identical', async () => {
      await db.query(sql);
      const after = await q(STATE);
      const mine = new Set(Object.keys(MINE));
      const others = (rows: Row[]) => rows.filter((r) => !mine.has(r.jobname));
      assertEquals(others(after), others(before), 'a job this file does not name changed');
      assert(others(after).length >= 15, `the comparison is not vacuous: ${others(after).length} other jobs`);
      for (const [name, schedule] of Object.entries(REGULAR_JOBS)) {
        const r = after.find((x: Row) => x.jobname === name);
        assertEquals([r?.schedule, r?.active], [schedule, true], name);
      }
      for (const [name, m] of Object.entries(MOVED)) {
        const b = before.find((x: Row) => x.jobname === name), a = after.find((x: Row) => x.jobname === name);
        assertEquals(b.schedule, m.from);
        assertEquals({ ...a, schedule: m.from }, b, `${name}: only the schedule changed`);
        assertEquals(a.schedule, m.to);
      }
      const n = after.find((x: Row) => x.jobname === 'snapshot-week-start-1505z');
      assertEquals([n?.schedule, n?.active], [NEW['snapshot-week-start-1505z'].to, true]);
      assertEquals(after.length, before.length + 1);
    });

    await t.step('a second run refuses and changes nothing', async () => {
      const once = await q(STATE);
      await assertRejects(() => db.query(sql), Error, 'not live as 20261220000001 left it');
      assertEquals(await q(STATE), once);
    });

    // ---- the firings over the fixture calendar -------------------------------------------------
    await db.exec(`set timezone = 'UTC'`);
    await db.exec(`delete from market_calendar; delete from market_calendar_coverage;`);
    await q(`insert into market_calendar_coverage (covered_from, covered_through) values ($1, $2)`, [COVER_FROM, COVER_THROUGH]);
    await q(`insert into market_calendar (session_date, open_et, close_et)
             select d::date, '09:30', case when d::date = any($4::date[]) then '13:00'::time else '16:00'::time end
               from generate_series($1::date, $2::date, interval '1 day') d
              where extract(isodow from d) between 1 and 5 and not (d::date = any($3::date[]))`,
      [COVER_FROM, COVER_THROUGH, HOLIDAYS, HALF_DAYS]);
    // Test-only: draw extended's windows (setting price_ready is Giorgio's, in prod).
    await q(`update trading_schedules set price_ready = true where name = 'extended'`);
    const coverage: Coverage = { from: COVER_FROM, through: COVER_THROUGH };
    const windowsFor = async (s: 'regular' | 'extended'): Promise<TradingWindow[]> => {
      await q(`update trading_schedule_in_force set schedule = $1`, [s]);
      const rows = await q(`select session_date::text as session_date, open_et::text as open_et, close_et::text as close_et,
                                   to_json(opens_at) #>> '{}' as opens_at, to_json(closes_at) #>> '{}' as closes_at, schedule
                              from public.trading_calendar_windows()`);
      const parsed = parseTradingCalendarRows(rows as TradingCalendarRow[]);
      assertEquals(parsed.schedule, s);
      return parsed.windows;
    };
    const windows = { regular: await windowsFor('regular'), extended: await windowsFor('extended') };
    await q(`update trading_schedule_in_force set schedule = 'regular'`);
    const jobs = new Map<string, string>((await q(`select jobname, schedule from cron.job`)).map((r: Row) => [r.jobname, r.schedule]));
    const fire = (names: string[], from: Date, to: Date) =>
      names.flatMap((n) => {
        assert(jobs.has(n), `cron job ${n} is not scheduled`);
        return firingsOf(jobs.get(n)!, from, to).map((at) => ({ at, job: n }));
      }).sort((a, b) => a.at.getTime() - b.at.getTime());
    const START = ['snapshot-week-start', 'snapshot-week-start-window', 'snapshot-week-start-1505z'];
    const END = ['snapshot-week-end', 'snapshot-week-end-window', 'snapshot-week-end-heal'];
    const SCORE = ['process-weekly-matchups', 'process-weekly-matchups-heal-2200z', 'process-weekly-matchups-heal-sat', 'process-weekly-matchups-window'];
    const cutOf = (s: 'regular' | 'extended', mon: string): Cut => {
      const c = weekCut(etWallClockToUtc(addDays(mon, 2), '12:00'), null, windows[s], coverage);
      assert(c.ok, `${s} ${mon}: ${JSON.stringify(c)}`);
      return c;
    };
    const weeks = mondays().slice(1, -1);
    const seasons = new Set<string>();

    await t.step('EXTENDED: every week\'s edges are read after the 20-minute wait, and the week is scored the same Saturday', () => {
      const table: string[] = [];
      for (const mon of weeks) {
        const c = cutOf('extended', mon);
        const next = cutOf('extended', addDays(mon, 7));
        const est = etWallClockToUtc(mon, '12:00').getUTCHours() === 17;
        seasons.add(est ? 'EST' : 'EDT');

        // Week start: a firing within 10 minutes after the edge becomes readable.
        const startReadable = min(c.open, EDGE_READ_DELAY_MIN);
        const firstStart = fire(START, startReadable, min(startReadable, 24 * 60))[0];
        assert(firstStart && firstStart.at <= min(startReadable, 10), `${mon}: no week-start firing within 10 min of ${iso(startReadable)} (got ${firstStart && iso(firstStart.at)})`);
        // The thin-stock search (open .. the open session's 9:30 ET + grace) is fully read 20 minutes later.
        const searchRead = min(etWallClockToUtc(c.openSessionDate, '09:30'), OPENING_PRINT_GRACE_MIN + EDGE_READ_DELAY_MIN);
        const afterSearch = fire(START, searchRead, min(searchRead, 24 * 60))[0];
        assert(afterSearch && afterSearch.at <= min(searchRead, 40), `${mon}: no week-start firing within 40 min of the full thin-stock read ${iso(searchRead)} (got ${afterSearch && iso(afterSearch.at)})`);

        // Week end: a firing after the edge becomes readable, before the next week opens.
        const endReadable = min(c.close, EDGE_READ_DELAY_MIN);
        const firstEnd = fire(END, endReadable, next.open)[0];
        assert(firstEnd, `${mon}: no week-end firing between ${iso(endReadable)} and the next open ${iso(next.open)}`);
        const fullFriday = c.closeSessionDate === addDays(mon, 4) && !HALF_DAYS.includes(c.closeSessionDate);
        if (fullFriday) assert(firstEnd.at <= min(endReadable, 10), `${mon}: week-end ${iso(firstEnd.at)} more than 10 min after ${iso(endReadable)}`);
        // Scoring: after the week-end firing and its retries, the same Saturday for a full Friday.
        const scoreFrom = min(firstEnd.at, END_RETRIES_MIN + 5);
        const firstScore = fire(SCORE, scoreFrom, next.open)[0];
        assert(firstScore, `${mon}: no scoring firing after ${iso(scoreFrom)} before the next open`);
        assert(decideWeekClosed(firstScore.at, c.open.toISOString(), { windows: windows.extended, coverage }).closed, `${mon}: scoring at ${iso(firstScore.at)} refuses the week`);
        if (fullFriday) {
          assert(firstScore.at <= min(c.close, 50), `${mon}: scoring ${iso(firstScore.at)} more than 50 min after the close ${iso(c.close)}`);
          assertEquals(firstScore.at.getUTCDay(), 6, `${mon}: scored on a Saturday (UTC)`);
        }
        if (mon === '2027-01-25' || mon === '2027-06-21') {
          table.push(`${est ? 'EST' : 'EDT'} ${mon}: open ${iso(c.open)} -> start ${iso(firstStart.at)} (${firstStart.job}); ` +
            `thin read ${iso(searchRead)} -> ${iso(afterSearch.at)} (${afterSearch.job}); ` +
            `close ${iso(c.close)} -> end ${iso(firstEnd.at)} (${firstEnd.job}); scored ${iso(firstScore.at)} (${firstScore.job})`);
        }
      }
      assertEquals([...seasons].sort(), ['EDT', 'EST'], 'both clock seasons are in the fixture');
      console.log(table.join('\n'));
    });

    await t.step('REGULAR does nothing new: each moved or new firing is not yet due, or comes after today\'s job acted on the same cut', () => {
      let notDue = 0, afterToday = 0;
      for (const mon of weeks) {
        const c = cutOf('regular', mon);
        const nominal = nominalWeekWindow(new Date(`${addDays(mon, -1)}T12:00:00Z`), 1);
        const anchor = nominal.start;
        const stored = [nominal.start.toISOString(), nominal.end.toISOString()] as const;
        const sameCut = (p: { open: Date; close: Date }) => p.open.getTime() === c.open.getTime() && p.close.getTime() === c.close.getTime();

        // snapshot-week-start: the moved window firing and the new 15:05Z firing, up to the week's close.
        for (const f of fire(['snapshot-week-start-window', 'snapshot-week-start-1505z'], min(c.open, -3 * 1440), c.close)) {
          const p = planWeekWindow(f.at, anchor, null, windows.regular, coverage, stored[0], stored[1], 0);
          if (p.action === 'not_due') { notDue++; continue; }
          assert(p.action === 'proceed' && sameCut(p), `${mon} ${f.job} ${iso(f.at)}: ${JSON.stringify(p)}`);
          const today = fire(['snapshot-week-start'], c.open, f.at).filter((g) => g.at < f.at)
            .find((g) => { const gp = planWeekWindow(g.at, anchor, null, windows.regular, coverage, stored[0], stored[1], 0); return gp.action === 'proceed' && sameCut(gp); });
          assert(today, `${mon}: ${f.job} at ${iso(f.at)} would be the FIRST to snapshot the week under regular`);
          afterToday++;
        }
        // snapshot-week-end: the moved window firing.
        for (const f of fire(['snapshot-week-end-window'], min(c.close, -3 * 1440), min(c.close, 3 * 1440))) {
          const p = planCloseWindow(f.at, anchor, null, windows.regular, coverage);
          if (p.action === 'not_due') { notDue++; continue; }
          assert(p.action === 'proceed' && sameCut(p), `${mon} ${f.job} ${iso(f.at)}: ${JSON.stringify(p)}`);
          const today = fire(['snapshot-week-end'], c.close, f.at).find((g) => g.at < f.at && planCloseWindow(g.at, anchor, null, windows.regular, coverage).action === 'proceed');
          assert(today, `${mon}: ${f.job} at ${iso(f.at)} would be the FIRST to close the week under regular`);
          afterToday++;
        }
        // process-week-results: the moved window firing.
        for (const f of fire(['process-weekly-matchups-window'], min(c.close, -3 * 1440), min(c.close, 3 * 1440))) {
          const d = decideWeekClosed(f.at, anchor.toISOString(), { windows: windows.regular, coverage });
          if (!d.closed) { notDue++; continue; }
          const today = fire(['process-weekly-matchups'], c.close, f.at).find((g) => g.at < f.at &&
            decideWeekClosed(g.at, anchor.toISOString(), { windows: windows.regular, coverage }).closed);
          assert(today, `${mon}: ${f.job} at ${iso(f.at)} would be the FIRST to score the week under regular`);
          afterToday++;
        }
      }
      assert(notDue > 0 && afterToday > 0, `both cases occur: ${notDue} not due, ${afterToday} after today's job`);
      console.log(`regular: ${notDue} moved/new firings not yet due, ${afterToday} after today's job on the same cut`);
    });
  },
});

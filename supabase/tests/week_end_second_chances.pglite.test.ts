/**
 * 20270101000000_week_end_second_chances.sql: a Saturday and Sunday week-end run and a Sunday scoring
 * run, for a week the price supplier missed. On the WHOLE migration chain (full_chain.ts), so the windows come
 * from the real trading_window_bounds and the cron rows from the real migrations.
 *
 * What it proves:
 *   - THE FILE: two new jobs, each ONE post, the vault apikey, the 180 s timeout, no key material; each
 *     command is byte-identical to the matching window job's.
 *   - NOTHING EXISTING CHANGES: every other cron.job row is identical before and after.
 *   - THE GUARDS: pre-flight refuses a taken new name and a paused, missing or moved neighbour job; a
 *     failure mid-way rolls back; a second run refuses; the file is ONE statement.
 *   - THE CHECKS FILE answers one JSON cell, "pass" only when both jobs are right, and prints no command.
 *   - TIMING over a fixture calendar (both clock seasons, Monday and Friday holidays, half days), with the
 *     slowest run (150 s) before each retry.
 *   - SUNDAY MEETS NOTHING NEW: every new firing is between a week's close and the next open; a bracket
 *     seeded Sunday gets the window a Saturday one gets; the `regular` week-1 fallback asks the same
 *     prices on Sunday as on Saturday; the scoring and season steps have no day-of-week branch.
 *   - THE OUTAGES, replayed over the live cron rows with the real due / close / scorer decisions: without
 *     the two jobs the week waits until Friday; with them it is scored Saturday or Sunday. A whole-weekend
 *     outage still waits until Friday (known and accepted).
 *
 * The outage replay is a model: it runs the handlers' pure decisions, not the handlers. pg_cron, pg_net
 * and vault are stubs (CLAUDE.md "No local Postgres").
 *
 * Run: deno test --allow-read --allow-env supabase/tests/week_end_second_chances.pglite.test.ts
 */
import { assert, assertEquals, assertRejects } from 'jsr:@std/assert';
import { PGlite } from 'npm:@electric-sql/pglite@0.2';
import { loadChain, migrationFiles as chainFiles, readMigration } from './full_chain.ts';
import { migrationFiles, scheduledJobs } from './cron_jobs.ts';
import { etWallClockToUtc, weekCut, type Coverage, type TradingWindow, type WeekCutResult } from '../functions/_shared/week-window.ts';
import { parseTradingCalendarRows, type TradingCalendarRow } from '../functions/_shared/trading-calendar.ts';
import { buildCloseWork, planCloseWindow, WEEK_END_MAX_ATTEMPTS, type ExistingSnapshot } from '../functions/snapshot-week-end/close.ts';
import { decideWeekClosed } from '../functions/process-week-results/week-closed.ts';
import { decideBatchScoring, decideUserScorerUnderSchedule, userWeekEndPricesComplete } from '../functions/process-week-results/scoring-eligibility.ts';
import { scoringPriceRequest } from '../functions/_shared/week-price.ts';
import { retryAttemptFrom } from '../functions/_shared/retry-attempt.ts';
import { weekWindow as nominalWeekWindow } from '../functions/_shared/schedule.ts';

const FILE = '20270101000000_week_end_second_chances.sql';
const BASE = 'https://haiaaifjcclsvmkfqgmd.supabase.co/functions/v1/';
const APIKEY = "'apikey', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'cron_apikey' LIMIT 1)";
const CHECKS = new URL('../../docs/security/2027-01-01-week-end-second-chances-checks.sql', import.meta.url);
const END_WKND = 'snapshot-week-end-heal-weekend';
const SUN = 'process-weekly-matchups-heal-sun';
const NEW: Record<string, { schedule: string; fn: string; like: string }> = {
  [END_WKND]: { schedule: '35 14 * * 0,6', fn: 'snapshot-week-end', like: 'snapshot-week-end-window' },
  [SUN]: { schedule: '0 15 * * 0', fn: 'process-week-results', like: 'process-weekly-matchups-window' },
};

const count = (s: string, needle: string | RegExp) =>
  typeof needle === 'string' ? s.split(needle).length - 1 : [...s.matchAll(new RegExp(needle, 'g'))].length;

Deno.test('the file: two jobs, each ONE post to its own function, the vault apikey, the 180 s timeout, the window job\'s command', async () => {
  const files = await migrationFiles();
  const mine = files.find((f) => f.name === FILE);
  assert(mine, `${FILE} is not in supabase/migrations/`);
  const jobs = scheduledJobs([mine]);
  assertEquals(jobs.map((j) => j.name).sort(), Object.keys(NEW).sort());
  const live = new Map(scheduledJobs(files).map((j) => [j.name, j]));
  for (const job of jobs) {
    const want = NEW[job.name];
    const c = job.command;
    assertEquals(job.schedule, want.schedule, `${job.name}: schedule`);
    assertEquals(count(c, 'net.http_post('), 1, `${job.name}: one post`);
    assertEquals([...c.matchAll(/url\s*:=\s*'([^']*)'/g)].map((m) => m[1]), [BASE + want.fn], job.name);
    assertEquals([...c.matchAll(/timeout_milliseconds\s*:=\s*(\d+)/g)].map((m) => m[1]), ['180000'], `${job.name}: timeout`);
    assertEquals(count(c, APIKEY), 1, `${job.name}: apikey from vault`);
    assert(!/X-Retry-Attempt|Authorization|Bearer|eyJ|sb_secret_|sb_publishable_/i.test(c), `${job.name}: no retry header, no key material`);
    assertEquals(c, live.get(want.like)!.command, `${job.name}: the same post as ${want.like}`);
    // Still the live definition after the whole chain.
    assertEquals([live.get(job.name)!.file, live.get(job.name)!.schedule], [FILE, want.schedule], job.name);
  }
  assert(!/eyJ[A-Za-z0-9_-]{20,}|sb_secret_[A-Za-z0-9]|sb_publishable_[A-Za-z0-9]/.test(mine.sql), 'key-shaped literal');
  assert(mine.sql.includes('HUMAN ACTIONS') && mine.sql.includes('supabase db push'), 'the header states the push');
});

// ---------------------------------------------------------------------------------------------------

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
type Schedule = 'regular' | 'extended';

const MIN = 60_000;
const addDays = (d: string, n: number) => {
  const [y, m, dd] = d.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, dd) + n * 86_400_000).toISOString().slice(0, 10);
};
const plus = (d: Date, minutes: number) => new Date(d.getTime() + minutes * MIN);
const at = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00Z`);
const iso = (d: Date) => d.toISOString().slice(0, 16) + 'Z';

function firingsOf(schedule: string, from: Date, to: Date): Date[] {
  const [mi, hr, dom, mon, dow] = schedule.split(/\s+/);
  assertEquals([dom, mon], ['*', '*'], schedule);
  const list = (f: string) => f.split(',').map(Number);
  const out: Date[] = [];
  for (let d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate())); d <= to; d = new Date(d.getTime() + 86_400_000)) {
    if (!list(dow).includes(d.getUTCDay())) continue;
    for (const h of list(hr)) for (const m of list(mi)) {
      const t = new Date(d.getTime() + (h * 60 + m) * MIN);
      if (t >= from && t <= to) out.push(t);
    }
  }
  return out;
}

/**
 * The instants a firing's chain runs at. schedule_snapshot_retry re-posts 5 minutes after the run's END,
 * truncated to the minute (a cron schedule has no seconds). `runMs` is how long each run takes.
 */
function chain(first: Date, attempt: number, runMs: number): Date[] {
  const out = [first];
  for (let a = attempt; a < WEEK_END_MAX_ATTEMPTS; a++) {
    const next = out[out.length - 1].getTime() + runMs + 5 * MIN;
    out.push(new Date(Math.floor(next / MIN) * MIN));
  }
  return out;
}
const SLOWEST_RUN_MS = 150_000; // the platform's request limit
const lastEnd = (c: Date[]) => new Date(c[c.length - 1].getTime() + SLOWEST_RUN_MS);

const END = ['snapshot-week-end', 'snapshot-week-end-window', 'snapshot-week-end-heal', END_WKND];
const SCORE = ['process-weekly-matchups', 'process-weekly-matchups-heal-2200z', 'process-weekly-matchups-heal-sat', 'process-weekly-matchups-window', SUN];
const STATE = `select jobid, jobname, schedule, active, command from cron.job order by jobname`;

Deno.test({
  name: 'on the whole chain: nothing existing changes, the guards, the checks file, timing and the outages',
  sanitizeResources: false,
  sanitizeOps: false,
  async fn(t) {
    const db = new PGlite();
    const q = async (s: string, p: unknown[] = []) => (await db.query<Row>(s, p)).rows;
    await loadChain(db, { untilBefore: FILE.slice(0, 14) });
    const sql = await readMigration(FILE);
    const before = await q(STATE);

    await t.step('PRE-FLIGHT and atomicity: each case refuses and changes nothing', async () => {
      const cases: Array<[string, string, string]> = [
        ['the week-end name taken', `select cron.schedule('${END_WKND}', '0 0 * * *', 'select 1')`, 'already scheduled'],
        ['the Sunday name taken', `select cron.schedule('${SUN}', '0 0 * * *', 'select 1')`, 'already scheduled'],
        ['the Saturday scoring run paused', `update cron.job set active = false where jobname = 'process-weekly-matchups-heal-sat'`, 'is not active on schedule'],
        ['the Saturday scoring run moved', `update cron.job set schedule = '0 14 * * 6' where jobname = 'process-weekly-matchups-heal-sat'`, 'is not active on schedule'],
        ['the Saturday scoring run missing', `select cron.unschedule('process-weekly-matchups-heal-sat')`, 'is live 0 times'],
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
      const failing = (effect: string) => `
        create or replace function cron.schedule(job_name text, schedule text, command text) returns bigint language plpgsql as $$
        declare v bigint; begin
          if job_name = '${SUN}' then ${effect}; end if;
          insert into cron.job (jobname, schedule, command) values (job_name, schedule, command)
          on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command
          returning jobid into v; return v; end $$;`;
      const effects: Array<[string, string, string | null]> = [
        ['the second schedule fails', `raise exception 'simulated cron.schedule failure'`, 'simulated cron.schedule failure'],
        ['another job changes mid-push', `update cron.job set active = false where jobname = 'snapshot-week-start'`, 'a cron job this file does not name changed'],
        ['a retry job appears mid-push', `insert into cron.job (jobname, schedule, command) values ('snapshot-week-end-retry-2', '40 14 2 1 *', 'select 1')`, null],
      ];
      for (const [label, effect, refusal] of effects) {
        await db.exec('begin');
        try {
          await db.exec(failing(effect));
          await db.exec('savepoint s');
          if (refusal === null) await db.query(sql);
          else {
            await assertRejects(() => db.query(sql), Error, refusal, label);
            await db.exec('rollback to savepoint s');
            assertEquals(await q(STATE), before, `${label}: changed something`);
          }
        } finally {
          await db.exec('rollback');
        }
      }
      assertEquals(await q(STATE), before, 'every case rolled back');
    });

    await t.step('ONE statement; every existing job identical; exactly two added; a second run refuses', async () => {
      await db.query(sql);
      const after = await q(STATE);
      assertEquals(after.filter((r: Row) => !(r.jobname in NEW)), before, 'an existing job changed');
      assert(before.length >= 18, `not vacuous: ${before.length} existing jobs`);
      assertEquals(after.filter((r: Row) => r.jobname in NEW).map((r: Row) => [r.jobname, r.schedule, r.active]).sort(),
        Object.entries(NEW).map(([n, v]) => [n, v.schedule, true]).sort());
      await assertRejects(() => db.query(sql), Error, 'already scheduled');
      assertEquals(await q(STATE), after);
    });

    await t.step('the checks file: ONE JSON cell, pass only when both jobs are right, no command or key printed', async () => {
      await db.exec(`create schema if not exists supabase_migrations;
                     create table if not exists supabase_migrations.schema_migrations (version text primary key)`);
      for (const f of await chainFiles()) await q(`insert into supabase_migrations.schema_migrations values ($1) on conflict do nothing`, [f.slice(0, 14)]);
      const check = await Deno.readTextFile(CHECKS);
      await q(`insert into vault.secrets (name, secret) values ('cron_apikey', 'decoy-cron-key-value')`);
      // The file's one editable line (now, PUSH TIME), so the Sunday reading can be tested at fixed instants.
      const CLOCK = "VALUES (now(), timestamptz '2026-12-24 00:00+00')";
      assertEquals(check.split(CLOCK).length, 2, 'one clock line');
      const run = async (sql = check) => {
        const rows = await q(sql);
        assertEquals([rows.length, Object.keys(rows[0])], [1, ['check_result']]);
        return rows[0].check_result;
      };
      const good = await run();
      assertEquals([good.pass, good.recorded, good.vault_cron_apikey_set, good.jobs.length], [true, 1, true, 2]);
      assert(!/net\.http_post|decrypted_secret|https:|decoy-cron-key-value/.test(JSON.stringify(good)), 'no command, no key value');
      const key = 'sb_secret_' + 'decoy0123456789';
      const decoys: Array<[string, string]> = [
        ['paused', `update cron.job set active = false where jobname = '${END_WKND}'`],
        ['missing', `delete from cron.job where jobname = '${SUN}'`],
        ['Saturday only', `update cron.job set schedule = '35 14 * * 6' where jobname = '${END_WKND}'`],
        ['no timeout', `update cron.job set command = replace(command, 'timeout_milliseconds := 180000', '') where jobname = '${SUN}'`],
        ['wrong function', `update cron.job set command = replace(command, 'v1/process-week-results', 'v1/snapshot-week-end') where jobname = '${SUN}'`],
        ['a key literal', `update cron.job set command = command || ' -- ${key}' where jobname = '${END_WKND}'`],
        ['not recorded', `delete from supabase_migrations.schema_migrations where version = '20270101000000'`],
        ['wrong host', `update cron.job set command = replace(command, 'haiaaifjcclsvmkfqgmd.supabase.co', 'example.supabase.co') where jobname = '${END_WKND}'`],
        ['the right strings but no post', `update cron.job set command = replace(command, 'net.http_post(', 'jsonb_build_object(') where jobname = '${SUN}'`],
        ['wrong header name', `update cron.job set command = replace(command, '''apikey'',', '''x-api-key'',') where jobname = '${END_WKND}'`],
        ['sibling missing', `delete from cron.job where jobname = 'snapshot-week-end-window'`],
        ['vault entry missing', `delete from vault.secrets where name = 'cron_apikey'`],
        ['vault entry empty', `update vault.secrets set secret = '' where name = 'cron_apikey'`],
      ];
      for (const [label, mutate] of decoys) {
        await db.exec('begin');
        try {
          const state = `select jsonb_build_array(
              (select jsonb_agg(to_jsonb(j) order by jobid) from cron.job j),
              (select jsonb_agg(to_jsonb(v)) from vault.secrets v),
              (select count(*) from supabase_migrations.schema_migrations))::text as s`;
          const was = (await q(state))[0].s;
          await db.exec(mutate);
          assert((await q(state))[0].s !== was, `${label}: the decoy changed nothing`);
          const r = await run();
          assertEquals(r.pass, false, label);
          assert(!JSON.stringify(r).includes(key), `${label}: the key was printed`);
          if (label.startsWith('vault')) assertEquals(r.vault_cron_apikey_set, false, label);
        } finally {
          await db.exec('rollback');
        }
      }
      // Whitespace aside: the same command laid out differently still passes.
      await db.exec('begin');
      try {
        await db.exec(`update cron.job set command = regexp_replace(command, '\\s+', '  ', 'g') where jobname = '${SUN}'`);
        assertEquals((await run()).pass, true, 'whitespace only');
      } finally {
        await db.exec('rollback');
      }

      // The Sunday reading, pushed Thursday 2027-01-07 12:00Z. It never changes "pass".
      const sundayAt = async (now: string) => {
        const r = await run(check.replace(CLOCK, `VALUES (timestamptz '${now}', timestamptz '2027-01-07 12:00+00')`));
        assertEquals(r.pass, true, `${now}: the Sunday reading is not part of pass`);
        return r.sunday_run;
      };
      const both = (sunday: string, end: string, score: string) =>
        ({ sunday, 'snapshot-week-end': end, 'process-week-results': score });
      const ran = (fn: string, day: string) =>
        q(`insert into public.cron_job_status (job_name, run_date, status) values ($1, $2, 'success')`, [fn, day]);
      await db.exec('begin');
      try {
        assertEquals(await sundayAt('2027-01-07 12:05+00'), both('2027-01-03', 'not due yet', 'not due yet'));
        assertEquals(await sundayAt('2027-01-10 14:59+00'), both('2027-01-03', 'not due yet', 'not due yet'));
        // Due and no row: Saturday's and Monday's rows do not answer for Sunday.
        for (const fn of ['snapshot-week-end', 'process-week-results']) {
          await ran(fn, '2027-01-09');
          await ran(fn, '2027-01-11');
        }
        assertEquals(await sundayAt('2027-01-10 15:00+00'), both('2027-01-10', 'no', 'no'));
        await ran('snapshot-week-end', '2027-01-10');
        assertEquals(await sundayAt('2027-01-10 15:00+00'), both('2027-01-10', 'yes', 'no'), 'each function by itself');
        await ran('process-week-results', '2027-01-10');
        assertEquals(await sundayAt('2027-01-10 15:00+00'), both('2027-01-10', 'yes', 'yes'));
        assertEquals(await sundayAt('2027-01-16 23:00+00'), both('2027-01-10', 'yes', 'yes'), 'read the next Saturday');
        assertEquals(await sundayAt('2027-01-17 15:00+00'), both('2027-01-17', 'no', 'no'), 'the next Sunday asks again');
      } finally {
        await db.exec('rollback');
      }
    });

    // ---- the fixture calendar ------------------------------------------------------------------
    await db.exec(`set timezone = 'UTC'`);
    await db.exec(`delete from market_calendar; delete from market_calendar_coverage;`);
    await q(`insert into market_calendar_coverage (covered_from, covered_through) values ($1, $2)`, [COVER_FROM, COVER_THROUGH]);
    await q(`insert into market_calendar (session_date, open_et, close_et)
             select d::date, '09:30', case when d::date = any($4::date[]) then '13:00'::time else '16:00'::time end
               from generate_series($1::date, $2::date, interval '1 day') d
              where extract(isodow from d) between 1 and 5 and not (d::date = any($3::date[]))`,
      [COVER_FROM, COVER_THROUGH, HOLIDAYS, HALF_DAYS]);
    await q(`update trading_schedules set price_ready = true where name = 'extended'`);
    const coverage: Coverage = { from: COVER_FROM, through: COVER_THROUGH };
    const windowsFor = async (s: Schedule): Promise<TradingWindow[]> => {
      await q(`update trading_schedule_in_force set schedule = $1`, [s]);
      const rows = await q(`select session_date::text as session_date, open_et::text as open_et, close_et::text as close_et,
                                   to_json(opens_at) #>> '{}' as opens_at, to_json(closes_at) #>> '{}' as closes_at, schedule
                              from public.trading_calendar_windows()`);
      return parseTradingCalendarRows(rows as TradingCalendarRow[]).windows;
    };
    const windows = { regular: await windowsFor('regular'), extended: await windowsFor('extended') };
    const rows = await q(`select jobname, schedule, command from cron.job`);
    const jobs = new Map<string, { schedule: string; attempt: number }>(rows.map((r: Row) => [r.jobname, {
      schedule: r.schedule,
      attempt: retryAttemptFrom(/'X-Retry-Attempt'\s*,\s*'([^']*)'/.exec(r.command)?.[1] ?? null),
    }]));
    const fire = (names: string[], from: Date, to: Date) =>
      names.flatMap((n) => {
        assert(jobs.has(n), `cron job ${n} is not scheduled`);
        return firingsOf(jobs.get(n)!.schedule, from, to).map((when) => ({ at: when, job: n }));
      }).sort((a, b) => a.at.getTime() - b.at.getTime());
    const cutOf = (s: Schedule, mon: string): Cut => {
      const c = weekCut(etWallClockToUtc(addDays(mon, 2), '12:00'), null, windows[s], coverage);
      assert(c.ok, `${s} ${mon}: ${JSON.stringify(c)}`);
      return c;
    };
    const weeks: string[] = [];
    for (let m = addDays(COVER_FROM, 7); addDays(m, 11) <= COVER_THROUGH; m = addDays(m, 7)) weeks.push(m);

    await t.step('TIMING, every week and both schedules: every new firing is inside the weekend, its retries done before scoring', () => {
      const seasons = new Set<string>();
      let mondayHolidays = 0, fridayHolidays = 0;
      for (const s of ['regular', 'extended'] as const) {
        for (const mon of weeks) {
          const c = cutOf(s, mon);
          const next = cutOf(s, addDays(mon, 7));
          seasons.add(etWallClockToUtc(mon, '12:00').getUTCHours() === 17 ? 'EST' : 'EDT');
          if (HOLIDAYS.includes(addDays(mon, 7))) mondayHolidays++;
          if (HOLIDAYS.includes(addDays(mon, 4))) fridayHolidays++;
          // Both new jobs' firings from this close to the next: Saturday, Sunday, Sunday.
          const got = fire([END_WKND, SUN], c.close, plus(c.close, 6 * 1440));
          assertEquals(got.map((f) => [f.job, iso(f.at)]), [
            [END_WKND, iso(at(addDays(mon, 5), '14:35'))],
            [END_WKND, iso(at(addDays(mon, 6), '14:35'))],
            [SUN, iso(at(addDays(mon, 6), '15:00'))],
          ], `${s} ${mon}`);
          for (const f of got) {
            assert(f.at >= plus(c.close, 20), `${s} ${mon}: before the close can be read`);
            // The whole chain, slowest runs, is over before the next week opens (and so before its claims).
            const end = f.job === END_WKND ? lastEnd(chain(f.at, 1, SLOWEST_RUN_MS)) : new Date(f.at.getTime() + SLOWEST_RUN_MS);
            assert(end < next.open, `${s} ${mon}: ${f.job} at ${iso(f.at)} is not over before the open ${iso(next.open)}`);
            // The next week's close is not due and the next week is not scoreable.
            assertEquals(planCloseWindow(f.at, next.open, null, windows[s], coverage).action, 'not_due', `${s} ${mon}`);
          }
          for (const [day, scorer] of [[addDays(mon, 5), 'process-weekly-matchups-heal-sat'], [addDays(mon, 6), SUN]]) {
            const score = at(day, '15:00');
            assert(lastEnd(chain(at(day, '14:35'), 1, SLOWEST_RUN_MS)) < score, `${s} ${mon}: retries run into the scoring`);
            assertEquals(fire([scorer], at(day, '14:35'), score), [{ at: score, job: scorer }]);
          }
        }
      }
      assertEquals([...seasons].sort(), ['EDT', 'EST']);
      assert(mondayHolidays > 0 && fridayHolidays > 0, 'both kinds of holiday are in the fixture');
    });

    await t.step('REGULAR: each new firing comes after today\'s job acted on the same cut', () => {
      for (const mon of weeks) {
        const c = cutOf('regular', mon);
        const anchor = nominalWeekWindow(new Date(`${addDays(mon, -1)}T12:00:00Z`), 1).start;
        for (const f of fire([END_WKND], c.close, plus(c.close, 3 * 1440))) {
          const today = fire(['snapshot-week-end'], c.close, f.at)[0];
          assert(today && planCloseWindow(today.at, anchor, null, windows.regular, coverage).action === 'proceed', `${mon}: ${iso(f.at)}`);
        }
        for (const f of fire([SUN], c.close, plus(c.close, 3 * 1440))) {
          assert(fire(['process-weekly-matchups'], c.close, f.at).length > 0, `${mon}: ${iso(f.at)}`);
        }
      }
    });

    await t.step('SUNDAY, the bracket: seeded Sunday 15:00Z it gets the window a Saturday seeding gets, a Monday-run one would not', () => {
      for (const s of ['regular', 'extended'] as const) {
        for (const mon of weeks.slice(0, -1)) {
          const nextMon = addDays(mon, 7);
          const full = cutOf(s, nextMon);
          // The floor is the bracket's creation instant; the anchor is the nominal week after the last week_end.
          const anchor = nominalWeekWindow(cutOf(s, mon).close, 1).start;
          for (const day of [addDays(mon, 5), addDays(mon, 6)]) {
            const seeded = weekCut(anchor, at(day, '15:00'), windows[s], coverage);
            assert(seeded.ok, `${s} ${mon}`);
            assertEquals([iso(seeded.open), iso(seeded.close)], [iso(full.open), iso(full.close)], `${s} ${mon} seeded ${day}`);
          }
          const late = weekCut(anchor, at(nextMon, '15:50'), windows[s], coverage);
          assert(!late.ok || late.open > full.open || HOLIDAYS.includes(nextMon), `${s} ${mon}: a Monday seeding loses a day`);
        }
      }
    });

    await t.step('SUNDAY, the 72-hour fallback under regular: allowed, and it asks for the same prices as Saturday', () => {
      for (const mon of weeks) {
        const c = cutOf('regular', mon);
        const saturday = at(addDays(mon, 5), '15:00');
        const sunday = at(addDays(mon, 6), '15:00');
        const age = (sunday.getTime() - c.close.getTime()) / 3_600_000;
        assertEquals(decideBatchScoring({ hasSnapshots: false, weekAgeHours: age, weekNumber: 1, fallbackMaxAgeHours: 72 }), { action: 'proceed' }, `${mon}: ${age} h`);
        const a = scoringPriceRequest(['AAPL'], c.open.toISOString(), saturday);
        const b = scoringPriceRequest(['AAPL'], c.open.toISOString(), sunday);
        // Same trade window (from the week's open, no upper bound) and no session bar; the previous-close
        // range only gains the weekend day, which has no bar.
        assertEquals([b.bar, b.live], [a.bar, a.live], mon);
        assertEquals(b.prevClose!.fromDate, a.prevClose!.fromDate, mon);
        assertEquals([a.prevClose!.toDate, b.prevClose!.toDate], [addDays(mon, 5), addDays(mon, 6)], mon);
      }
    });

    await t.step('SUNDAY, the code: no day-of-week read of the run\'s own instant in scoring, closing or the season steps', async () => {
      const hits: string[] = [];
      for (const dir of ['process-week-results', 'snapshot-week-end']) {
        const base = new URL(`../functions/${dir}/`, import.meta.url);
        for await (const e of Deno.readDir(base)) {
          if (!e.name.endsWith('.ts') || e.name.endsWith('.test.ts')) continue;
          const src = await Deno.readTextFile(new URL(e.name, base));
          for (const line of src.split('\n')) {
            if (/getUTCDay|getDay\(|isoWeekday|weekday/.test(line) && !/^\s*(\/\/|\*)/.test(line)) hits.push(`${dir}/${e.name}: ${line.trim()}`);
          }
        }
      }
      // The one hit dates a bracket from the last regular week_end (`base`), not from now.
      assertEquals(hits, ['process-week-results/season-transition.ts: let daysUntilTuesday = (2 - base.getUTCDay() + 7) % 7;']);
      const fns = await q(`select proname, prosrc from pg_proc where proname in
                             ('reset_due_waiver_orders', 'start_league_playoffs', 'complete_league_season')`);
      assertEquals(fns.length, 3);
      for (const f of fns) {
        assert(!/isodow|\bdow\b|current_date|date_trunc|extract\s*\(/i.test(f.prosrc.replace(/--[^\n]*/g, '')), f.proname);
      }
    });

    /**
     * One manager, one stock, held all week. Replays every week-end firing (with its retries) and every
     * scoring firing from the close on, with the supplier down in [down[0], down[1]). Returns when the
     * week was scored and by which job.
     */
    const replay = (s: Schedule, mon: string, down: Array<[Date, Date]>, without: string[] = []) => {
      const c = cutOf(s, mon);
      const anchor = c.open.toISOString();
      const row: ExistingSnapshot & { entered_mid_week: boolean } = {
        id: 'r1', user_id: 'u1', symbol: 'AAPL', quantity: 1, week_start_price: 100, week_end_price: null, entered_mid_week: false,
      } as ExistingSnapshot & { entered_mid_week: boolean };
      const holdings = new Map([['u1', [{ symbol: 'AAPL', quantity: 1 }]]]);
      const events: Array<{ at: Date; job: string; kind: 'end' | 'score' }> = [];
      for (const f of fire(END.filter((j) => !without.includes(j)), c.open, plus(c.close, 9 * 1440))) {
        // Every retry slot is replayed; once the week is closed a run writes nothing, so extra slots are harmless.
        for (const [i, when] of chain(f.at, jobs.get(f.job)!.attempt, 1000).entries()) {
          events.push({ at: when, job: i === 0 ? f.job : `${f.job} retry`, kind: 'end' });
        }
      }
      for (const f of fire(SCORE.filter((j) => !without.includes(j)), c.close, plus(c.close, 9 * 1440))) {
        events.push({ at: f.at, job: f.job, kind: 'score' });
      }
      events.sort((a, b) => a.at.getTime() - b.at.getTime());
      for (const e of events) {
        if (e.kind === 'end') {
          if (planCloseWindow(e.at, new Date(anchor), null, windows[s], coverage).action !== 'proceed') continue;
          const up = !down.some(([a, b]) => e.at >= a && e.at < b);
          const work = buildCloseWork('L', 1, holdings, [row], up ? new Map([['AAPL', 110]]) : new Map(), [], anchor);
          for (const u of work.updates) row.week_end_price = u.week_end_price;
          continue;
        }
        if (!decideWeekClosed(e.at, anchor, { windows: windows[s], coverage }).closed) continue;
        const kind = decideUserScorerUnderSchedule({
          hasSnapshot: true,
          hasWeekEndPrices: userWeekEndPricesComplete([{ weekEndPrice: row.week_end_price ?? null }]),
          weekNumber: 2,
        }, s);
        if (kind === 'full') return { at: e.at, job: e.job };
      }
      throw new Error(`${s} ${mon}: never scored`);
    };
    const scored = (r: { at: Date; job: string }) => [iso(r.at), r.job];
    const NONE = [END_WKND, SUN];
    const friday = (mon: string) => [iso(at(addDays(mon, 11), '21:15')), 'process-weekly-matchups'];

    await t.step('OUTAGE, winter Friday under extended (20 minutes): scored Saturday, not the next Friday', () => {
      const mon = '2027-01-25';
      assertEquals(iso(cutOf('extended', mon).close), '2027-01-30T01:00Z');
      const down: Array<[Date, Date]> = [[at('2027-01-30', '01:20'), at('2027-01-30', '01:40')]];
      assertEquals(scored(replay('extended', mon, down, NONE)), friday(mon));
      assertEquals(scored(replay('extended', mon, down)), ['2027-01-30T15:00Z', 'process-weekly-matchups-heal-sat']);
    });

    await t.step('OUTAGE, from the close through all of Saturday, both schedules: scored Sunday', () => {
      for (const s of ['regular', 'extended'] as const) {
        for (const mon of ['2027-01-25', '2027-06-21', '2027-01-11' /* Monday holiday follows */]) {
          const down: Array<[Date, Date]> = [[cutOf(s, mon).close, at(addDays(mon, 6), '00:00')]];
          assertEquals(scored(replay(s, mon, down, NONE)), friday(mon), `${s} ${mon}`);
          assertEquals(scored(replay(s, mon, down)), [iso(at(addDays(mon, 6), '15:00')), SUN], `${s} ${mon}`);
        }
      }
    });

    await t.step('KNOWN AND ACCEPTED, the whole weekend down: Monday closes it, Friday scores it, as today', () => {
      for (const s of ['regular', 'extended'] as const) {
        const mon = '2027-01-25';
        const down: Array<[Date, Date]> = [[cutOf(s, mon).close, at(addDays(mon, 7), '00:00')]];
        assertEquals(scored(replay(s, mon, down)), friday(mon), s);
        assertEquals(scored(replay(s, mon, down, NONE)), friday(mon), s);
      }
    });

    await t.step('a half-day Friday and a Friday holiday: the Saturday run still closes the week', () => {
      for (const s of ['regular', 'extended'] as const) {
        for (const mon of ['2026-11-23' /* half day */, '2027-03-22' /* Good Friday */]) {
          const c = cutOf(s, mon);
          const down: Array<[Date, Date]> = [[c.close, at(addDays(mon, 5), '02:00')]];
          const r = replay(s, mon, down);
          assert(r.at <= at(addDays(mon, 5), '15:00'), `${s} ${mon}: scored ${iso(r.at)}`);
        }
      }
    });

    await t.step('a bracket seeded the next Friday night (today\'s ending) has no window at all', () => {
      for (const s of ['regular', 'extended'] as const) {
        const anchor = nominalWeekWindow(new Date('2027-01-30T01:00:00Z'), 1).start;
        const seeded = weekCut(anchor, at('2027-02-05', '21:15'), windows[s], coverage);
        assertEquals(seeded.ok ? 'ok' : seeded.reason, 'floor_beyond_week', s);
      }
    });
  },
});

/**
 * 20270101000000_week_end_second_chances.sql: a Saturday week-end run and a Monday/Tuesday scoring run,
 * for a week the price supplier missed. On the WHOLE migration chain (full_chain.ts), so the windows come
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
 *   - THE OUTAGES, replayed over the live cron rows with the real due / close / scorer decisions: without
 *     the two jobs the week waits until Friday; with them it is scored Saturday, Monday or Tuesday.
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
import { decideUserScorerUnderSchedule, userWeekEndPricesComplete } from '../functions/process-week-results/scoring-eligibility.ts';
import { retryAttemptFrom } from '../functions/_shared/retry-attempt.ts';
import { weekWindow as nominalWeekWindow } from '../functions/_shared/schedule.ts';

const FILE = '20270101000000_week_end_second_chances.sql';
const BASE = 'https://haiaaifjcclsvmkfqgmd.supabase.co/functions/v1/';
const APIKEY = "'apikey', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'cron_apikey' LIMIT 1)";
const CHECKS = new URL('../../docs/security/2027-01-01-week-end-second-chances-checks.sql', import.meta.url);
const SAT = 'snapshot-week-end-heal-sat';
const MON = 'process-weekly-matchups-heal-mon-tue';
const NEW: Record<string, { schedule: string; fn: string; like: string }> = {
  [SAT]: { schedule: '35 14 * * 6', fn: 'snapshot-week-end', like: 'snapshot-week-end-window' },
  [MON]: { schedule: '50 15 * * 1,2', fn: 'process-week-results', like: 'process-weekly-matchups-window' },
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

const END = ['snapshot-week-end', 'snapshot-week-end-window', 'snapshot-week-end-heal', SAT];
const SCORE = ['process-weekly-matchups', 'process-weekly-matchups-heal-2200z', 'process-weekly-matchups-heal-sat', 'process-weekly-matchups-window', MON];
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
        ['the Saturday name taken', `select cron.schedule('${SAT}', '0 0 * * *', 'select 1')`, 'already scheduled'],
        ['the Monday name taken', `select cron.schedule('${MON}', '0 0 * * *', 'select 1')`, 'already scheduled'],
        ['the Monday repair paused', `update cron.job set active = false where jobname = 'snapshot-week-end-heal'`, 'is not active on schedule'],
        ['the Saturday scoring run moved', `update cron.job set schedule = '0 14 * * 6' where jobname = 'process-weekly-matchups-heal-sat'`, 'is not active on schedule'],
        ['the Monday repair missing', `select cron.unschedule('snapshot-week-end-heal')`, 'is live 0 times'],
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
          if job_name = '${MON}' then ${effect}; end if;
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
      const run = async () => {
        const rows = await q(check);
        assertEquals([rows.length, Object.keys(rows[0])], [1, ['check_result']]);
        return rows[0].check_result;
      };
      const good = await run();
      assertEquals([good.pass, good.recorded, good.jobs.length], [true, 1, 2]);
      assert(!/net\.http_post|decrypted_secret|https:/.test(JSON.stringify(good)), 'the command is not printed');
      const key = 'sb_secret_' + 'decoy0123456789';
      const decoys: Array<[string, string]> = [
        ['paused', `update cron.job set active = false where jobname = '${SAT}'`],
        ['missing', `delete from cron.job where jobname = '${MON}'`],
        ['moved', `update cron.job set schedule = '55 14 * * 6' where jobname = '${SAT}'`],
        ['no timeout', `update cron.job set command = replace(command, 'timeout_milliseconds := 180000', '') where jobname = '${MON}'`],
        ['wrong function', `update cron.job set command = replace(command, 'v1/process-week-results', 'v1/snapshot-week-end') where jobname = '${MON}'`],
        ['a key literal', `update cron.job set command = command || ' -- ${key}' where jobname = '${SAT}'`],
        ['not recorded', `delete from supabase_migrations.schema_migrations where version = '20270101000000'`],
      ];
      for (const [label, mutate] of decoys) {
        await db.exec('begin');
        try {
          await db.exec(mutate);
          const r = await run();
          assertEquals(r.pass, false, label);
          assert(!JSON.stringify(r).includes(key), `${label}: the key was printed`);
        } finally {
          await db.exec('rollback');
        }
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

    await t.step('TIMING, every week and both schedules: the slowest retry chains end before the scoring they feed', () => {
      const seasons = new Set<string>();
      for (const s of ['regular', 'extended'] as const) {
        for (const mon of weeks) {
          const c = cutOf(s, mon);
          seasons.add(etWallClockToUtc(mon, '12:00').getUTCHours() === 17 ? 'EST' : 'EDT');
          const saturday = addDays(mon, 5);
          const [sat] = fire([SAT], at(saturday, '00:00'), at(saturday, '23:59'));
          assert(sat.at >= plus(c.close, 20), `${s} ${mon}: Saturday run before the close can be read`);
          const satScore = at(saturday, '15:00');
          assert(lastEnd(chain(sat.at, 1, SLOWEST_RUN_MS)) < satScore, `${s} ${mon}: Saturday retries run into the 15:00Z scoring`);
          assertEquals(fire(['process-weekly-matchups-heal-sat'], sat.at, plus(sat.at, 60))[0].at, satScore);

          for (const day of [addDays(mon, 7), addDays(mon, 8)]) {
            const [score] = fire([MON], at(day, '00:00'), at(day, '23:59'));
            // Every week-end and week-start chain that began earlier that day has ended.
            for (const f of fire([...END, 'snapshot-week-start', 'snapshot-week-start-window', 'snapshot-week-start-1505z'], at(day, '00:00'), score.at)) {
              const end = lastEnd(chain(f.at, jobs.get(f.job)!.attempt, SLOWEST_RUN_MS));
              assert(end < score.at, `${s} ${mon}: ${f.job} at ${iso(f.at)} can still be running at ${iso(score.at)}`);
            }
            assert(fire(['snapshot-week-end-heal'], at(day, '00:00'), score.at).length === 1, 'after the repair');
          }
        }
      }
      assertEquals([...seasons].sort(), ['EDT', 'EST']);
    });

    await t.step('REGULAR: each new firing comes after today\'s job acted on the same cut', () => {
      for (const mon of weeks) {
        const c = cutOf('regular', mon);
        const anchor = nominalWeekWindow(new Date(`${addDays(mon, -1)}T12:00:00Z`), 1).start;
        for (const f of fire([SAT], c.close, plus(c.close, 3 * 1440))) {
          const today = fire(['snapshot-week-end'], c.close, f.at)[0];
          assert(today && planCloseWindow(today.at, anchor, null, windows.regular, coverage).action === 'proceed', `${mon}: ${iso(f.at)}`);
        }
        for (const f of fire([MON], c.close, plus(c.close, 5 * 1440))) {
          assert(fire(['process-weekly-matchups'], c.close, f.at).length > 0, `${mon}: ${iso(f.at)}`);
        }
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
    const NONE = [SAT, MON];

    await t.step('OUTAGE, winter Friday under extended (20 minutes): scored Saturday, not the next Friday', () => {
      const mon = '2027-01-25';
      assertEquals(iso(cutOf('extended', mon).close), '2027-01-30T01:00Z');
      const down: Array<[Date, Date]> = [[at('2027-01-30', '01:20'), at('2027-01-30', '01:40')]];
      assertEquals(scored(replay('extended', mon, down, NONE)), ['2027-02-05T21:15Z', 'process-weekly-matchups']);
      assertEquals(scored(replay('extended', mon, down)), ['2027-01-30T15:00Z', 'process-weekly-matchups-heal-sat']);
    });

    await t.step('OUTAGE, from the close through all of Saturday, both schedules: scored Monday; Monday down too: Tuesday', () => {
      for (const s of ['regular', 'extended'] as const) {
        for (const mon of ['2027-01-25', '2027-06-21', '2027-01-11' /* Monday holiday follows */]) {
          const c = cutOf(s, mon);
          const sunday = at(addDays(mon, 6), '00:00');
          const monday = addDays(mon, 7);
          const down: Array<[Date, Date]> = [[c.close, sunday]];
          assertEquals(scored(replay(s, mon, down, NONE)), [iso(at(addDays(mon, 11), '21:15')), 'process-weekly-matchups'], `${s} ${mon}`);
          assertEquals(scored(replay(s, mon, down)), [iso(at(monday, '15:50')), MON], `${s} ${mon}`);
          const longer: Array<[Date, Date]> = [[c.close, at(monday, '23:00')]];
          assertEquals(scored(replay(s, mon, longer)), [iso(at(addDays(mon, 8), '15:50')), MON], `${s} ${mon} Monday down`);
        }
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

    await t.step('a bracket seeded by the Monday run starts Tuesday; seeded the next Friday night it has no window at all', () => {
      for (const s of ['regular', 'extended'] as const) {
        const nextMonday = '2027-02-01';
        const anchor = nominalWeekWindow(new Date('2027-01-30T01:00:00Z'), 1).start;
        const seededMonday = weekCut(anchor, at(nextMonday, '15:50'), windows[s], coverage);
        assert(seededMonday.ok);
        assertEquals(seededMonday.openSessionDate, '2027-02-02', s);
        const seededFriday = weekCut(anchor, at('2027-02-05', '21:15'), windows[s], coverage);
        assertEquals(seededFriday.ok ? 'ok' : seededFriday.reason, 'floor_beyond_week', s);
      }
    });
  },
});

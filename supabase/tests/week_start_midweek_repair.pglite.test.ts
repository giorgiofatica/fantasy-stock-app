/**
 * 20270105000000_week_start_midweek_repair.sql: one more week-start run on Wednesday, Thursday and Friday, for a
 * week whose opening prices no Monday or Tuesday run could read. On the WHOLE migration chain (full_chain.ts).
 *
 * What it proves: the file schedules ONE job, the same post as snapshot-week-start-window; nothing existing
 * changes; the guards refuse and change nothing; the checks file passes only when the job is right and prints no
 * command; every firing is after a week's opening day and before its close, on both sets of hours, all year.
 * That a run writes nothing for a complete league is in snapshot_window_handlers.pglite.test.ts; the outage
 * itself is played by the league simulator (scenario hanging-opens). pg_cron, pg_net and vault are stubs.
 *
 * Run: deno test --allow-read --allow-env supabase/tests/week_start_midweek_repair.pglite.test.ts
 */
import { assert, assertEquals, assertRejects } from 'jsr:@std/assert';
import { PGlite } from 'npm:@electric-sql/pglite@0.2';
import { loadChain, migrationFiles as chainFiles, readMigration } from './full_chain.ts';
import { migrationFiles, scheduledJobs } from './cron_jobs.ts';
import { etWallClockToUtc } from '../functions/_shared/week-window.ts';

const FILE = '20270105000000_week_start_midweek_repair.sql';
const JOB = 'snapshot-week-start-heal';
const SCHEDULE = '5 15 * * 3,4,5';
const CHECKS = new URL('../../docs/security/2027-01-05-week-start-midweek-repair-checks.sql', import.meta.url);
const STATE = `select jobid, jobname, schedule, active, command from cron.job order by jobname`;
// deno-lint-ignore no-explicit-any
type Row = any;

Deno.test('the file: one job, the same post as snapshot-week-start-window, live on its schedule after the whole chain', async () => {
  const files = await migrationFiles();
  const mine = files.find((f) => f.name === FILE);
  assert(mine, `${FILE} is not in supabase/migrations/`);
  assertEquals(scheduledJobs([mine]).map((j) => [j.name, j.schedule]), [[JOB, SCHEDULE]]);
  const live = new Map(scheduledJobs(files).map((j) => [j.name, j]));
  const job = live.get(JOB)!;
  assertEquals([job.file, job.schedule, job.command], [FILE, SCHEDULE, live.get('snapshot-week-start-window')!.command]);
  assert(job.command.includes('/functions/v1/snapshot-week-start\'') && job.command.includes('timeout_milliseconds := 180000'));
  assert(!/X-Retry-Attempt|Bearer|eyJ|sb_secret_|sb_publishable_/i.test(job.command), 'no retry header, no key material');
});

Deno.test('timing: each firing is after the opening day and before the close, winter and summer, half-day Fridays too', () => {
  const [mi, hr, , , dow] = SCHEDULE.split(' ');
  assertEquals(dow, '3,4,5');
  for (const [open, friday] of [['2027-01-11', '2027-01-15'], ['2027-01-19', '2027-01-22'], ['2027-07-12', '2027-07-16'], ['2026-11-23', '2026-11-27']]) {
    const first = new Date(`${open}T00:00:00Z`);
    const wednesday = new Date(first.getTime() + ((3 - first.getUTCDay() + 7) % 7) * 86_400_000).toISOString().slice(0, 10);
    const hhmm = `${hr.padStart(2, '0')}:${mi.padStart(2, '0')}:00Z`;
    assert(wednesday > open, `${open}: Wednesday is past the opening day, so its price is read from history`);
    // The earliest any week can close is a half-day Friday, 1:00 PM ET; two retries of 150 s, 5 minutes apart, fit before it.
    const lastRetryEnds = Date.parse(`${friday}T${hhmm}`) + (3 * 2.5 + 2 * 5) * 60_000;
    assert(lastRetryEnds < etWallClockToUtc(friday, '13:00').getTime(), friday);
  }
  // A holiday Friday: the week closes on Thursday. Thursday's run and its retries end before the earliest that
  // can be, a half day.
  for (const thursday of ['2026-12-31', '2027-03-25', '2027-06-17', '2027-12-23']) {
    const end = Date.parse(`${thursday}T${hr.padStart(2, '0')}:${mi.padStart(2, '0')}:00Z`) + (3 * 2.5 + 2 * 5) * 60_000;
    assert(end < etWallClockToUtc(thursday, '13:00').getTime(), thursday);
  }
});

Deno.test({
  name: 'on the whole chain: guards, one job added and nothing else changed, the checks file',
  sanitizeResources: false,
  sanitizeOps: false,
  async fn(t) {
    const db = new PGlite();
    const q = async (s: string, p: unknown[] = []) => (await db.query<Row>(s, p)).rows;
    await loadChain(db, { untilBefore: FILE.slice(0, 14) });
    const sql = await readMigration(FILE);
    const before = await q(STATE);

    /** Run `body` in a transaction that is always rolled back. */
    const rolledBack = async (body: () => Promise<void>) => {
      await db.exec('begin');
      try {
        await body();
      } finally {
        await db.exec('rollback');
      }
    };

    await t.step('the guards: each case refuses and changes nothing', async () => {
      const cases: Array<[string, string]> = [
        [`select cron.schedule('${JOB}', '0 0 * * *', 'select 1')`, 'already scheduled'],
        [`update cron.job set active = false where jobname = 'snapshot-week-start-1505z'`, 'is not active on schedule'],
        [`update cron.job set schedule = '5 16 * * 1,2' where jobname = 'snapshot-week-start-1505z'`, 'is not active on schedule'],
        [`select cron.unschedule('snapshot-week-start-1505z')`, 'is live 0 times'],
      ];
      for (const [mutate, message] of cases) {
        await rolledBack(async () => {
          await db.exec(mutate);
          const mutated = await q(STATE);
          await db.exec('savepoint s');
          await assertRejects(() => db.query(sql), Error, message, mutate);
          await db.exec('rollback to savepoint s');
          assertEquals(await q(STATE), mutated, mutate);
        });
      }
      for (const [effect, refusal] of [
        [`update cron.job set active = false where jobname = 'snapshot-week-end'`, 'a cron job this file does not name changed'],
        [`insert into cron.job (jobname, schedule, command) values ('snapshot-week-start-retry-2', '40 14 2 1 *', 'select 1')`, null],
      ] as const) {
        await rolledBack(async () => {
          await db.exec(`create or replace function cron.schedule(job_name text, schedule text, command text) returns bigint language plpgsql as $$
            declare v bigint; begin ${effect};
              insert into cron.job (jobname, schedule, command) values (job_name, schedule, command) returning jobid into v; return v; end $$;`);
          if (refusal === null) await db.query(sql); // a retry job that appears by itself is not a change
          else await assertRejects(() => db.query(sql), Error, refusal);
        });
      }
      assertEquals(await q(STATE), before);
    });

    await t.step('ONE statement; every existing job identical; exactly one added; a second run refuses', async () => {
      await db.query(sql);
      const after = await q(STATE);
      assert(before.length >= 20, `not vacuous: ${before.length} existing jobs`);
      assertEquals(after.filter((r: Row) => r.jobname !== JOB), before);
      assertEquals(after.filter((r: Row) => r.jobname === JOB).map((r: Row) => [r.schedule, r.active]), [[SCHEDULE, true]]);
      await assertRejects(() => db.query(sql), Error, 'already scheduled');
    });

    await t.step('the checks file: one JSON cell, pass only when the job is right, no command or key printed', async () => {
      await db.exec(`create schema if not exists supabase_migrations;
                     create table if not exists supabase_migrations.schema_migrations (version text primary key)`);
      for (const f of await chainFiles()) await q(`insert into supabase_migrations.schema_migrations values ($1) on conflict do nothing`, [f.slice(0, 14)]);
      await q(`insert into vault.secrets (name, secret) values ('cron_apikey', 'decoy-cron-key-value')`);
      const check = await Deno.readTextFile(CHECKS);
      const run = async () => {
        const rows = await q(check);
        assertEquals([rows.length, Object.keys(rows[0])], [1, ['check_result']]);
        return rows[0].check_result;
      };
      const good = await run();
      assertEquals([good.pass, good.recorded, good.vault_cron_apikey_set, good.jobs.length], [true, 1, true, 1]);
      assert(!/net\.http_post|decrypted_secret|https:|decoy-cron-key-value/.test(JSON.stringify(good)));
      const key = 'sb_secret_' + 'decoy0123456789';
      for (const decoy of [
        `update cron.job set active = false where jobname = '${JOB}'`,
        `delete from cron.job where jobname = '${JOB}'`,
        `update cron.job set schedule = '5 15 * * 3,4' where jobname = '${JOB}'`,
        `update cron.job set command = replace(command, 'timeout_milliseconds := 180000', '') where jobname = '${JOB}'`,
        `update cron.job set command = replace(command, 'v1/snapshot-week-start', 'v1/snapshot-week-end') where jobname = '${JOB}'`,
        `update cron.job set command = command || ' -- ${key}' where jobname = '${JOB}'`,
        `delete from supabase_migrations.schema_migrations where version = '20270105000000'`,
        `delete from vault.secrets where name = 'cron_apikey'`,
      ]) {
        await rolledBack(async () => {
          await db.exec(decoy);
          const bad = await run();
          assertEquals(bad.pass, false, decoy);
          assert(!JSON.stringify(bad).includes(key), 'a key literal is never printed');
        });
      }
    });
    await db.close();
  },
});

/**
 * 20261212200000: purge_cron_run_details keeps draft_autopick_sweep's runs 1 hour and
 * every other job's 7 days, against REAL Postgres (PGlite). NOT hermetic: the first run
 * fetches npm:@electric-sql/pglite (see README.md).
 *   deno test --allow-read --allow-env supabase/tests/purge_cron_run_details_sweep_1h.pglite.test.ts
 *
 * pg_cron is not available in PGlite (CLAUDE.md "No local Postgres"), so cron.job,
 * cron.job_run_details (pg_cron 1.6's columns) and cron.schedule are stubs; the stub
 * schedule upserts by name and KEEPS the jobid, as pg_cron's does. The migration is
 * loaded VERBATIM (twice: it must be idempotent), and the command it stores is then
 * executed exactly as pg_cron would run it, over seeded run rows of known ages.
 *
 * Also runs every statement of docs/security/2026-11-24-cron-run-history-retention-checks.sql
 * on the same stub, so the post-push checks parse and give the verdicts they promise.
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { PGlite } from 'npm:@electric-sql/pglite@0.2';
import { migrationFiles, scheduledJobs } from './cron_jobs.ts';

const ROOT = new URL('../../', import.meta.url);
const MIGRATION = 'supabase/migrations/20261212200000_purge_cron_run_details_sweep_1h.sql';
const CHECKS = 'docs/security/2026-11-24-cron-run-history-retention-checks.sql';

const STUB = `
  create schema cron;
  create table cron.job (jobid bigserial primary key, jobname text, schedule text, command text,
    active boolean not null default true, username text not null default current_user,
    unique (jobname, username));
  create table cron.job_run_details (jobid bigint, runid bigserial primary key, job_pid int, database text,
    username text, command text, status text, return_message text, start_time timestamptz, end_time timestamptz);
  create function cron.schedule(p_name text, p_schedule text, p_command text) returns bigint language sql as $$
    insert into cron.job (jobname, schedule, command) values (p_name, p_schedule, p_command)
    on conflict (jobname, username) do update set schedule = excluded.schedule, command = excluded.command
    returning jobid $$;
`;

/** One run row for job `name`, `age` before now(); `open` = never finished (end_time NULL). */
const run = (name: string, age: string, tag: string, open = false) => `
  insert into cron.job_run_details (jobid, command, status, return_message, start_time, end_time)
  select jobid, '${tag}', ${open ? `'running'` : `'succeeded'`}, '${tag}',
         now() - interval '${age}' - interval '1 second', ${open ? 'null' : `now() - interval '${age}'`}
    from cron.job where jobname = '${name}';`;

/** Statements of a .sql file: comment lines dropped, split on ';' (the checks file has no bodies). */
const statements = (src: string) =>
  src.split('\n').filter((l) => !/^\s*--/.test(l)).join('\n').split(';').map((s) => s.trim()).filter(Boolean);

Deno.test('GUARD: the last migration to schedule purge_cron_run_details is 20261212200000, plain SQL, off :x0/:x5', async () => {
  const purge = scheduledJobs(await migrationFiles()).find((j) => j.name === 'purge_cron_run_details');
  assert(purge, 'purge_cron_run_details is no longer scheduled by supabase/migrations/');
  assertEquals(purge.file, '20261212200000_purge_cron_run_details_sweep_1h.sql',
    'a later migration re-schedules the purge: carry the 1-hour sweep rule into it');
  assertEquals(purge.schedule, '8,18,28,38,48,58 * * * *');
  assert(!/net\.http_post/i.test(purge.command), 'the purge must stay plain SQL (no pg_net request)');
  assert(!/vacuum/i.test(purge.command), 'no VACUUM inside cron');
  const minutes = purge.schedule.split(' ')[0].split(',').map(Number);
  assert(minutes.every((m) => m % 5 !== 0), 'must avoid :x0 and :x5, where the HTTP-posting jobs fire');
  assert(minutes.every((m, i) => i === 0 || m - minutes[i - 1] === 10) && minutes.length === 6,
    'must run every 10 minutes so the sweep window stays 1 h to 1 h 10 min');
});

Deno.test({
  name: '20261212200000: purge_cron_run_details, sweep 1 h, others 7 d (PGlite, stub pg_cron)',
  sanitizeResources: false,
  sanitizeOps: false,
  async fn(t) {
    const db = new PGlite();
    const q = async (s: string) => (await db.query(s)).rows as Record<string, unknown>[];
    await db.exec(STUB);
    // Jobs seeded so the sweep's jobid is NOT 1: the rule must find it by name.
    await db.exec(`
      select cron.schedule('draft_order_notify', '* * * * *', 'select 1');
      select cron.schedule('purge_cron_run_details', '17 4 * * *',
        $$ delete from cron.job_run_details where coalesce(end_time, start_time) < now() - interval '7 days' $$);
      select cron.schedule('draft_autopick_sweep', '2 seconds', 'select 2');
      select cron.schedule('draft_autopick_sweep_shadow', '* * * * *', 'select 3');
    `);
    const purgeJobid = (await q(`select jobid from cron.job where jobname = 'purge_cron_run_details'`))[0].jobid;

    const migration = await Deno.readTextFile(new URL(MIGRATION, ROOT));
    await db.exec(migration);
    await db.exec(migration);

    let command = '';
    await t.step('one job, replaced in place (same jobid), the new schedule, idempotent', async () => {
      const jobs = await q(`select jobid, schedule, command from cron.job where jobname = 'purge_cron_run_details'`);
      assertEquals(jobs.length, 1);
      assertEquals(jobs[0].jobid, purgeJobid, 'cron.schedule by name keeps the jobid');
      assertEquals(jobs[0].schedule, '8,18,28,38,48,58 * * * *');
      command = String(jobs[0].command);
      assertEquals((await q(`select count(*)::int as n from cron.job`))[0].n, 4, 'no other job touched or added');
    });

    const seed = async () => {
      await db.exec(`truncate cron.job_run_details;
        ${run('draft_autopick_sweep', '10 seconds', 'sweep_10s')}
        ${run('draft_autopick_sweep', '5 minutes', 'sweep_5m')}
        ${run('draft_autopick_sweep', '59 minutes', 'sweep_59m')}
        ${run('draft_autopick_sweep', '61 minutes', 'sweep_61m')}
        ${run('draft_autopick_sweep', '3 days', 'sweep_3d')}
        ${run('draft_autopick_sweep', '2 minutes', 'sweep_open_2m', true)}
        ${run('draft_autopick_sweep', '2 hours', 'sweep_open_2h', true)}
        ${run('draft_order_notify', '2 hours', 'notify_2h')}
        ${run('draft_order_notify', '6 days 23 hours', 'notify_6d23h')}
        ${run('draft_order_notify', '7 days 1 minute', 'notify_7d1m')}
        ${run('draft_order_notify', '7 days 1 minute', 'notify_open_7d', true)}
        ${run('draft_autopick_sweep_shadow', '3 hours', 'shadow_3h')}
        ${run('purge_cron_run_details', '2 days', 'purge_2d')}
        insert into cron.job_run_details (jobid, command, status, start_time, end_time) values
          (9999, 'orphan_3h', 'succeeded', now() - interval '3 hours', now() - interval '3 hours'),
          (9999, 'orphan_8d', 'succeeded', now() - interval '8 days', now() - interval '8 days');`);
    };
    const left = async () =>
      (await q(`select command from cron.job_run_details order by command`)).map((r) => String(r.command));

    await t.step('the command: sweep rows older than 1 h go; every other job keeps 7 days', async () => {
      await seed();
      await db.exec(command);
      assertEquals(await left(), [
        'notify_2h', 'notify_6d23h', // another job: 2 h and 6 d 23 h stay (the 1-hour rule does not spill)
        'orphan_3h', // a jobid with no cron.job row is "another job": 7 days
        'purge_2d',
        'shadow_3h', // matched by EXACT name: draft_autopick_sweep_shadow keeps 7 days
        'sweep_10s', 'sweep_59m', 'sweep_5m', 'sweep_open_2m', // the sweep's last hour, and a run in flight
      ]);
      // gone: sweep_61m, sweep_3d, sweep_open_2h (unfinished, by start_time),
      //       notify_7d1m, notify_open_7d, orphan_8d
    });

    await t.step("pg_cron names are per (jobname, username): ANOTHER role's draft_autopick_sweep keeps 7 days (Copilot, #634)", async () => {
      await seed();
      await db.exec(`insert into cron.job (jobname, schedule, command, username)
          values ('draft_autopick_sweep', '2 seconds', 'select 9', 'some_other_role');
        insert into cron.job_run_details (jobid, command, status, start_time, end_time)
          select jobid, 'other_role_sweep_2h', 'succeeded', now() - interval '2 hours', now() - interval '2 hours'
            from cron.job where jobname = 'draft_autopick_sweep' and username = 'some_other_role';`);
      await db.exec(command);
      const rows = await left();
      assert(rows.includes('other_role_sweep_2h'), "another role's same-named job must keep its 7 days");
      assert(!rows.includes('sweep_61m'), "this role's sweep still loses rows older than 1 h");
      await db.exec(`delete from cron.job where username = 'some_other_role'`);
    });

    await t.step('the sweep is found by name at run time: a new jobid is followed', async () => {
      await seed();
      // Re-create the sweep under a new jobid; its old rows become an orphan's (7 days).
      await db.exec(`delete from cron.job where jobname = 'draft_autopick_sweep';
        select cron.schedule('draft_autopick_sweep', '2 seconds', 'select 2');
        ${run('draft_autopick_sweep', '61 minutes', 'sweep_new_61m')}
        ${run('draft_autopick_sweep', '30 minutes', 'sweep_new_30m')}`);
      await db.exec(command);
      const rows = await left();
      assert(!rows.includes('sweep_new_61m'), "the new jobid's 61-minute row must go");
      assert(rows.includes('sweep_new_30m'));
      assert(rows.includes('sweep_61m') && rows.includes('sweep_3d'), 'old-jobid rows keep 7 days (fail toward keeping)');
    });

    await t.step('no sweep job at all: every row keeps 7 days (fails toward keeping)', async () => {
      await db.exec(`delete from cron.job where jobname = 'draft_autopick_sweep';`);
      await seed(); // the sweep rows' select finds no job, so only the others are seeded
      await db.exec(`insert into cron.job_run_details (jobid, command, start_time, end_time)
        values (424242, 'unscheduled_sweep_61m', now() - interval '61 minutes', now() - interval '61 minutes');`);
      await db.exec(command);
      const rows = await left();
      assert(rows.includes('unscheduled_sweep_61m'));
      assert(!rows.includes('notify_7d1m'));
      await db.exec(`select cron.schedule('draft_autopick_sweep', '2 seconds', 'select 2');`);
    });

    await t.step('the post-push checks SQL runs and gives t | t | t | t after a purge', async () => {
      await seed();
      await db.exec(command);
      const stmts = statements(await Deno.readTextFile(new URL(CHECKS, ROOT)));
      assertEquals(stmts.length, 5, 'checks A-E');
      for (const s of stmts) await q(s); // every statement parses and runs on the stub
      const a = await q(stmts[0]);
      assertEquals(a.length, 1);
      assertEquals(a[0].schedule, '8,18,28,38,48,58 * * * *');
      const d = await q(stmts[3]);
      assertEquals(d[0], { sweep_is_ticking: true, sweep_within_1h10m: true, others_within_7d10m: true, others_keep_history: true });
      // ...and D matches the sweep by (jobname, username) as the migration does (Copilot, #634):
      // ANOTHER role's same-named job with a 2-hour-old row is "other", never a failed sweep.
      await db.exec(`insert into cron.job (jobname, schedule, command, username)
          values ('draft_autopick_sweep', '2 seconds', 'select 9', 'some_other_role');
        insert into cron.job_run_details (jobid, command, status, start_time, end_time)
          select jobid, 'other_role_sweep_2h', 'succeeded', now() - interval '2 hours', now() - interval '2 hours'
            from cron.job where jobname = 'draft_autopick_sweep' and username = 'some_other_role';`);
      const d2 = await q(stmts[3]);
      assertEquals(d2[0].sweep_within_1h10m, true, "another role's old row must not fail this role's sweep verdict");
      assertEquals(d2[0].others_keep_history, true);
      await db.exec(`delete from cron.job_run_details where command = 'other_role_sweep_2h';
        delete from cron.job where username = 'some_other_role';`);
      // ...and D catches a purge that did NOT run.
      await seed();
      const bad = await q(stmts[3]);
      assertEquals(bad[0].sweep_within_1h10m, false);
      assertEquals(bad[0].others_within_7d10m, false);
      // ...and D does not clear a sweep it cannot see: renamed away, the 1-hour column is
      // vacuously true, so sweep_is_ticking must read false (verdict scope = evidence scope).
      await db.exec(`update cron.job set jobname = 'draft_autopick_sweep_renamed' where jobname = 'draft_autopick_sweep';`);
      const renamed = await q(stmts[3]);
      assertEquals(renamed[0].sweep_within_1h10m, true, 'vacuous: no sweep rows by that name');
      assertEquals(renamed[0].sweep_is_ticking, false, 'the ticking column must expose the vacuous clearance');
    });
  },
});

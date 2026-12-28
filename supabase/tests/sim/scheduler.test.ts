/**
 * The scheduler on the sim clock, against a tiny cron.job table (no migrations needed, so fast):
 *  - an interval job ('2 seconds') fires on its real cadence while a draft is open, and ONCE at every
 *    other step of the simulator outside drafts (a sweep that does something it should not with no
 *    draft open stays visible);
 *  - a job created at run time (a one-time retry, as schedule_snapshot_retry leaves) is fired at its
 *    own time and then unschedules itself;
 *  - a posting job is delivered to the gateway with the headers its command built;
 *  - a failing command is recorded, not swallowed.
 */
import { assertEquals } from 'jsr:@std/assert';
import { PGlite } from 'npm:@electric-sql/pglite@0.2';
import { clock } from './boot.ts';
import { Scheduler } from './scheduler.ts';
import { checkSqlJobs, Rubric } from './rubric_checks.ts';

const OPTS = { sanitizeResources: false, sanitizeOps: false };

async function tinyDb() {
  const db = new PGlite();
  await db.exec(`
    create schema cron; create schema net;
    create table cron.job (jobid bigserial primary key, jobname text unique, schedule text, command text, active boolean default true);
    create table cron.job_run_details (runid bigserial, jobid bigint, status text, start_time timestamptz, end_time timestamptz, return_message text);
    create function cron.unschedule(n text) returns boolean language plpgsql as $$ begin delete from cron.job where jobname = n; return found; end $$;
    create table net.sim_outbox (id bigserial primary key, url text, headers jsonb, body jsonb, at timestamptz default now());
    create function net.http_post(url text, body jsonb default '{}', headers jsonb default '{}') returns bigint language sql as
      $$ insert into net.sim_outbox (url, headers, body) values (url, headers, body) returning id $$;
    create table hits (job text, at timestamptz default now());
    insert into cron.job (jobname, schedule, command) values
      ('sweep', '2 seconds', $$ insert into hits (job) values ('sweep') $$),
      ('every5', '*/5 * * * *', $$ insert into hits (job) values ('every5') $$),
      ('poster', '1 * * * *', $$ select net.http_post(url := 'https://x.supabase.co/functions/v1/snapshot-week-end', headers := jsonb_build_object('apikey', 'k', 'X-Retry-Attempt', '2')) $$),
      ('broken', '3 * * * *', $$ select 1/0 $$);
  `);
  return db;
}
const count = async (db: PGlite, job: string) => Number((await db.query<{ n: string }>(`select count(*) n from hits where job = $1`, [job])).rows[0].n);

Deno.test({ ...OPTS, name: 'interval job: real cadence while a draft is open, once per other step outside drafts' }, async () => {
  const db = await tinyDb();
  const delivered: Array<{ url: string; headers: Record<string, string> }> = [];
  let open = true;
  const s = new Scheduler(db, clock, {
    include: (j) => j === 'sweep' || j === 'every5',
    draftOpen: () => Promise.resolve(open), draftOpensAt: () => Promise.resolve(null),
    deliver: (url, headers) => { delivered.push({ url, headers }); return Promise.resolve({ status: 200, body: null }); },
  });
  clock.set('2027-02-01T12:00:00Z');
  await s.runUntil(Date.parse('2027-02-01T12:00:10Z'));
  assertEquals(await count(db, 'sweep'), 5, 'open: 10 s of a 2-second job = 5 firings');
  open = false;
  await db.exec(`delete from hits`);
  clock.set('2027-02-01T12:00:00Z');
  await s.runUntil(Date.parse('2027-02-01T12:15:00Z'));
  assertEquals(await count(db, 'every5'), 3, 'the 5-minute job fires 3 times in 15 minutes');
  assertEquals(await count(db, 'sweep'), 3, 'closed: the sweep fires once at each of those 3 steps, not every 2 seconds');
  await db.close();
});

Deno.test({ ...OPTS, name: 'a retry job created at run time is read from cron.job, fired at its time, and unschedules itself; a post is delivered; a failure is recorded' }, async () => {
  const db = await tinyDb();
  const delivered: Array<{ url: string; headers: Record<string, string> }> = [];
  const s = new Scheduler(db, clock, {
    draftOpen: () => Promise.resolve(false), draftOpensAt: () => Promise.resolve(null),
    include: (j) => j === 'poster' || j === 'broken' || j.startsWith('retry'),
    deliver: (url, headers) => { delivered.push({ url, headers }); return Promise.resolve({ status: 200, body: null }); },
  });
  clock.set('2027-02-01T12:00:00Z');
  // the code under test "schedules a retry" while the run is in progress: 12:07 only
  await db.exec(`insert into cron.job (jobname, schedule, command) values ('retry-1', '7 12 1 2 *',
     $$ insert into hits (job) values ('retry'); select cron.unschedule('retry-1') $$)`);
  await s.runUntil(Date.parse('2027-02-01T12:10:00Z'));
  assertEquals(await count(db, 'retry'), 1, 'the runtime job fired once');
  assertEquals((await db.query(`select 1 from cron.job where jobname = 'retry-1'`)).rows.length, 0, 'and removed itself');
  assertEquals(delivered.length, 1, 'the poster fired at :01 and was delivered');
  assertEquals(delivered[0].url, 'https://x.supabase.co/functions/v1/snapshot-week-end');
  assertEquals(delivered[0].headers['X-Retry-Attempt'], '2', 'with the headers its command built');
  const bad = s.runs.filter((r) => r.job === 'broken');
  assertEquals(bad.length > 0 && bad.every((r) => r.note?.startsWith('FAILED')), true, 'the broken job is recorded as failed');
  // and the checker reports it: a job that fails on every firing never passes unseen
  const r = new Rubric();
  checkSqlJobs(r, s.runs);
  assertEquals(r.violations.map((v) => [v.rule, v.what]), [['J6', 'The scheduled job broken failed with a database error.']]);
  await db.close();
});

Deno.test({ ...OPTS, name: 'a planted stop: a job that does not fire, a request that never arrives, each only for as long as it says; and one firing outside the schedule' }, async () => {
  const db = await tinyDb();
  let delivered = 0;
  const s = new Scheduler(db, clock, {
    draftOpen: () => Promise.resolve(false), draftOpensAt: () => Promise.resolve(null),
    include: (j) => j === 'every5' || j === 'poster',
    deliver: () => { delivered++; return Promise.resolve({ status: 200, body: null }); },
  });
  const T = (hm: string) => Date.parse(`2027-02-01T${hm}:00Z`);
  s.stops.push({ job: 'every5', from: T('12:05'), to: T('12:15'), hits: 0 }, { fn: 'snapshot-week-end', from: T('12:00'), to: T('13:00'), hits: 0 });
  clock.set(T('12:00'));
  await s.runUntil(T('12:20'));
  assertEquals([await count(db, 'every5'), s.stops[0].hits], [2, 2], '12:05 and 12:10 stand still; 12:15 and 12:20 fire');
  assertEquals([delivered, s.stops[1].hits, s.runs.filter((r) => r.job === 'poster').map((r) => r.kind)], [0, 1, ['lost']]);
  await s.runUntil(T('13:02'));
  assertEquals([delivered, s.runs.filter((r) => r.job === 'poster').map((r) => r.kind)], [1, ['lost', 'handler']]);
  clock.set(T('13:02') + 58_000);
  await s.fire('poster');
  assertEquals([delivered, s.runs.at(-1)!.at], [2, T('13:02') + 58_000]);
  await db.close();
});

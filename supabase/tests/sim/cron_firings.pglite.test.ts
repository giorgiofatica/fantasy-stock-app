/**
 * STAGE 1, TASK 1c: "jobs fire from the real cron.job schedules". pg_cron does not exist in PGlite;
 * full_chain.ts stubs cron.schedule over a cron.job table. This reads THAT TABLE after the whole
 * chain has loaded (not the migration text: cron_jobs.ts cannot see jobs created at run time) and
 * computes firings on the sim clock. Also: schedule_snapshot_retry, called on the sim clock, creates a
 * one-time retry job in cron.job whose schedule is derived from SQL now() = the sim clock + 5 minutes.
 *
 * Run: deno test --frozen --allow-read --allow-env supabase/tests/sim/cron_firings.pglite.test.ts
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { PGlite } from 'npm:@electric-sql/pglite@0.2';
import { loadChain } from '../full_chain.ts';
import { installSimClock } from './sim_clock.ts';

const OPTS = { sanitizeResources: false, sanitizeOps: false };
const MIN = 60_000;

/** One cron field -> allowed values. Supports *, n, a-b, lists and /step (what the chain uses). */
function field(spec: string, lo: number, hi: number): Set<number> {
  const out = new Set<number>();
  for (const part of spec.split(',')) {
    const [range, stepS] = part.split('/');
    const step = stepS ? Number(stepS) : 1;
    let a = lo, b = hi;
    if (range !== '*') {
      const [x, y] = range.split('-');
      a = Number(x);
      b = y === undefined ? (stepS ? hi : a) : Number(y);
    }
    if ([a, b, step].some(Number.isNaN)) throw new Error(`cron: cannot parse '${spec}'`);
    for (let v = a; v <= b; v += step) out.add(v);
  }
  return out;
}

/** The first firing strictly after `afterMs`, in GMT (pg_cron's default cron.timezone). */
export function nextFiring(schedule: string, afterMs: number): number {
  const f = schedule.trim().split(/\s+/);
  if (f.length !== 5) throw new Error(`cron: not a 5-field schedule: '${schedule}'`);
  const [mi, ho, dom, mo, dow] = [field(f[0], 0, 59), field(f[1], 0, 23), field(f[2], 1, 31), field(f[3], 1, 12), field(f[4], 0, 7)];
  if (dow.has(7)) dow.add(0);
  const domStar = f[2] === '*', dowStar = f[4] === '*';
  let t = Math.floor(afterMs / MIN) * MIN + MIN;
  for (let i = 0; i < 60 * 24 * 366 * 2; i++, t += MIN) {
    const d = new Date(t);
    const dayOk = domStar && dowStar ? true : domStar ? dow.has(d.getUTCDay()) : dowStar ? dom.has(d.getUTCDate())
      : dom.has(d.getUTCDate()) || dow.has(d.getUTCDay()); // cron: either, when both restricted
    if (mi.has(d.getUTCMinutes()) && ho.has(d.getUTCHours()) && mo.has(d.getUTCMonth() + 1) && dayOk) return t;
  }
  throw new Error(`cron: no firing within 2 years for '${schedule}'`);
}

async function chainDb(): Promise<PGlite> {
  const db = new PGlite();
  await loadChain(db);
  await db.exec(`set timezone = 'UTC'`);
  return db;
}

Deno.test({ ...OPTS, name: 'firings of real cron.job rows, computed from the sim clock' }, async () => {
  const db = await chainDb();
  const clock = installSimClock('2027-01-04T00:00:00Z'); // a Monday
  try {
    const jobs = (await db.query<{ jobname: string; schedule: string; command: string }>(`select jobname, schedule, command from cron.job order by jobname`)).rows;
    assert(jobs.length >= 5, `the chain leaves cron.job rows (${jobs.length})`);
    const names = jobs.map((j) => j.jobname);
    assert(names.includes('snapshot-week-start') && names.includes('snapshot-week-end'), `have snapshot jobs: ${names.join(',')}`);
    const unparsed: string[] = [];
    const next: Record<string, string> = {};
    for (const j of jobs) {
      try { next[j.jobname] = new Date(nextFiring(j.schedule, clock.now())).toISOString(); } catch { unparsed.push(`${j.jobname}: ${j.schedule}`); }
    }
    // Two jobs, from the table's own schedule strings:
    const ws = jobs.find((j) => j.jobname === 'snapshot-week-start')!;
    const we = jobs.find((j) => j.jobname === 'snapshot-week-end')!;
    const a = nextFiring(ws.schedule, clock.now());
    const b = nextFiring(we.schedule, clock.now());
    console.log('cron.job rows:', jobs.length, '| unparsed (not 5-field):', JSON.stringify(unparsed));
    console.log(`snapshot-week-start '${ws.schedule}' next after sim now: ${new Date(a).toISOString()}`);
    console.log(`snapshot-week-end   '${we.schedule}' next after sim now: ${new Date(b).toISOString()}`);
    assert(a > clock.now() && b > clock.now());
    // Moving the clock moves the next firing: one week later the next firing is later by about a week.
    const a2 = nextFiring(ws.schedule, clock.now() + 7 * 86_400_000);
    assert(a2 > a, 'next firing follows the sim clock');
    assertEquals(new Date(a2).getUTCDay(), new Date(a).getUTCDay());
  } finally {
    clock.restore();
    await db.close();
  }
});

Deno.test({ ...OPTS, name: 'schedule_snapshot_retry on the sim clock creates a runtime cron.job whose firing is sim now + 5 minutes' }, async () => {
  const db = await chainDb();
  const clock = installSimClock('2027-01-05T14:57:30Z');
  try {
    const before = (await db.query(`select 1 from cron.job where jobname = 'snapshot-week-end-retry-1'`)).rows.length;
    assertEquals(before, 0);
    await db.exec(`select schedule_snapshot_retry('snapshot-week-end', 1)`);
    const row = (await db.query<{ schedule: string; command: string }>(
      `select schedule, command from cron.job where jobname = 'snapshot-week-end-retry-1'`)).rows[0];
    assert(row, 'the retry job exists in cron.job');
    assert(row.command.includes("cron.unschedule('snapshot-week-end-retry-1')"), 'one-time: unschedules itself');
    assert(row.command.includes('snapshot-week-end') && row.command.includes('X-Retry-Attempt'));
    const fire = nextFiring(row.schedule, clock.now());
    // now() 14:57:30 + 5 min = 15:02:30 -> the schedule's minute is 2 of hour 15 -> next firing 15:02:00 the next time it
    // comes round, i.e. the cron minute that CONTAINS sim now + 5 min.
    assertEquals(row.schedule, '2 15 5 1 *');
    assertEquals(new Date(fire).toISOString(), '2027-01-05T15:02:00.000Z', 'retry fires in the minute 5 min after the sim clock');
    // The same call an hour later gives a firing derived from the new instant.
    clock.set('2027-01-05T20:10:00Z');
    await db.exec(`select schedule_snapshot_retry('snapshot-week-start', 2)`);
    const r2 = (await db.query<{ schedule: string }>(`select schedule from cron.job where jobname = 'snapshot-week-start-retry-2'`)).rows[0];
    assertEquals(new Date(nextFiring(r2.schedule, clock.now())).toISOString(), '2027-01-05T20:15:00.000Z');
    const st = (await db.query<{ status: string; attempt_number: number }>(
      `select status, attempt_number from cron_job_status where job_name = 'snapshot-week-end'`)).rows;
    assertEquals(st.map((s) => s.status), ['retrying'], 'the status row the function writes is there (its INSERT is reached)');
  } finally {
    clock.restore();
    await db.close();
  }
});

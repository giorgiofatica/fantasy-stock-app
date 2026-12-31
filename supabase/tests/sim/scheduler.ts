/**
 * The scheduler (not a test). pg_cron does not exist in PGlite; full_chain.ts keeps its cron.job
 * table. This reads THAT TABLE as the migrations and the running code leave it (retry jobs created by
 * schedule_snapshot_retry while the handlers run appear only here) and, on the sim clock, runs each
 * job's real command text when its real schedule says so:
 *   - a SQL job (select public.claims_move_unrun(); the purges) is executed as the table owner;
 *   - a job that posts (net.http_post) lands in net.sim_outbox, because world.ts replaces the
 *     stand-in with a recorder; each outbox row is then delivered to the real handler through the
 *     gateway, with the headers the command built (the apikey comes from the vault stand-in).
 * Which handlers are simulated is `SIMULATED`; the rest are counted as skipped, never hidden.
 *
 * THE 2-SECOND JOB (draft_autopick_sweep): it fires on its real 2-second schedule only while a draft
 * is open, and once at every other step of the simulator, so a sweep that does something it should
 * not with no draft open stays visible (plan, section 8).
 */
import type { PGlite } from 'npm:@electric-sql/pglite@0.2';
import type { SimClock } from './sim_clock.ts';

const MIN = 60_000;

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

/** The first firing strictly after `afterMs` of a 5-field schedule, in GMT (cron.timezone default). */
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
      : dom.has(d.getUTCDate()) || dow.has(d.getUTCDay());
    if (mi.has(d.getUTCMinutes()) && ho.has(d.getUTCHours()) && mo.has(d.getUTCMonth() + 1) && dayOk) return t;
  }
  throw new Error(`cron: no firing within 2 years for '${schedule}'`);
}

/** '2 seconds' style intervals (pg_cron's second-level syntax); null when it is not one. */
export const intervalMs = (schedule: string): number | null => {
  const m = /^\s*(\d+)\s+seconds?\s*$/i.exec(schedule);
  return m ? Number(m[1]) * 1000 : null;
};

export const SIMULATED = new Set([
  'snapshot-week-start', 'snapshot-week-end', 'process-week-results', 'draft-autopick-sweep', 'draft-order-notify',
  'claims-run', 'heal-account-deletions',
]);
export const SWEEP = 'draft_autopick_sweep';
/**
 * The three every-minute claim jobs. Same rule as the 2-second sweep, for the same reason (a week of
 * them is 30,000 runs): on their real minute while a claim is waiting and the market is open or about
 * to open, or the check has a repair to settle (hooks.claimsBusy), and once at each other step of the simulator otherwise, so a claims job
 * that does something with nothing to do still shows. The jump to the next such window is
 * hooks.claimsOpensAt.
 */
export const CLAIM_JOBS = new Set(['claims_run', 'claims_run_check', 'claims_move_unrun']);

export interface JobRun { /** Its place in the list of runs. */ no?: number; /** Claims job: the last change to a claim before it, and the last once it was over (sim_audit_claims.id). */ wrote?: [number, number]; at: number; job: string; kind: 'sql' | 'handler' | 'skipped' | /** Its request never reached the function (Scheduler.stops). */ 'lost'; fn?: string; status?: number; /** The server stopped it before it ended (hanging.ts). */ cut?: boolean; note?: string; /** An injected fault broke a request this run made. */ faulted?: boolean; /** Week jobs on the 23-hour day: how many many-stock price answers the run would not trust (its reply's edgeReadBudget). */ distrusted?: number }
export interface SchedulerHooks {
  /** Deliver one outbox post (url, headers, body) to the gateway. `no`: the place its run will have in the list of runs. */
  deliver: (url: string, headers: Record<string, string>, body: unknown, no: number) => Promise<{ status: number; body: unknown; faulted?: boolean; wrote?: [number, number]; distrusted?: number; /** It waits for a request that hangs (hanging.ts): how it ends, once it has. */ later?: Promise<{ status?: number; cut?: boolean }> }>;
  /** The next moment such a request ends, or the server stops a run; and: the clock is there. */
  wakesAt?: () => number;
  wake?: () => Promise<void>;
  /** True while any draft is open (in_progress), so the 2-second sweep runs on its real cadence. */
  draftOpen: () => Promise<boolean>;
  /** The instant the next draft window opens (ms), or null when none is pending. */
  draftOpensAt: () => Promise<number | null>;
  claimsBusy?: () => Promise<boolean>;
  claimsOpensAt?: () => Promise<number | null>;
  onRun?: (r: JobRun) => void;
  /** Awaited after each job run (its handler answered, its background work finished). */
  after?: (r: JobRun) => Promise<void>;
  /** Which cron.job rows this run fires (default all). Others are listed, never silently dropped. */
  include?: (jobname: string) => boolean;
}

export class Scheduler {
  runs: JobRun[] = [];
  skipped = new Map<string, number>();
  constructor(private db: Pick<PGlite, 'query' | 'exec'>, private clock: SimClock, private hooks: SchedulerHooks) {}

  /** Planted: from `from` to `to` a job (`job`) does not fire at all, or no request reaches an edge function (`fn`). `hits`: how often that was so. */
  stops: Array<{ job?: string; fn?: string; from: number; to: number; hits: number }> = [];
  private stopped(what: { job?: string; fn?: string }, at: number): boolean {
    const s = this.stops.find((x) => at >= x.from && at < x.to && (what.job ? x.job === what.job : x.fn === what.fn));
    if (s) s.hits++;
    return !!s;
  }
  /** Jobs in the table that this run does not fire (reported). */
  notFired = new Set<string>();
  private async jobs() {
    const all = (await this.db.query<{ jobname: string; schedule: string; command: string; jobid: number }>(
      `select jobname, schedule, command, jobid from cron.job where coalesce(active, true) order by jobid`)).rows;
    const inc = this.hooks.include;
    if (!inc) return all;
    for (const j of all) if (!inc(j.jobname)) this.notFired.add(j.jobname);
    return all.filter((j) => inc(j.jobname));
  }

  /** Run one job's command now (the clock is already at the firing), then deliver what it posted. */
  async runJob(job: { jobname: string; command: string }) {
    const at = this.clock.now();
    await this.db.exec(`delete from net.sim_outbox`);
    let sqlErr: string | null = null;
    try { await this.db.exec(job.command); } catch (e) { sqlErr = String((e as Error).message ?? e); }
    await this.db.query(
      `insert into cron.job_run_details (jobid, status, start_time, end_time, return_message)
       select jobid, $2, now(), now(), $3 from cron.job where jobname = $1`,
      [job.jobname, sqlErr ? 'failed' : 'succeeded', sqlErr ?? '']).catch(() => {});
    const posts = (await this.db.query<{ url: string; headers: Record<string, string>; body: unknown }>(
      `select url, headers, body from net.sim_outbox order by id`)).rows;
    await this.db.exec(`delete from net.sim_outbox`);
    if (sqlErr) { this.record({ at, job: job.jobname, kind: 'sql', note: `FAILED: ${sqlErr.slice(0, 200)}` }); }
    else if (!posts.length) this.record({ at, job: job.jobname, kind: 'sql' });
    for (const p of posts) {
      const fn = /\/functions\/v1\/([\w-]+)/.exec(p.url)?.[1];
      if (!fn || !SIMULATED.has(fn)) {
        this.skipped.set(fn ?? p.url, (this.skipped.get(fn ?? p.url) ?? 0) + 1);
        this.record({ at, job: job.jobname, kind: 'skipped', fn });
        continue;
      }
      if (this.stopped({ fn }, at)) { this.record({ at, job: job.jobname, kind: 'lost', fn }); continue; }
      const res = await this.hooks.deliver(p.url, p.headers ?? {}, p.body, this.runs.length);
      if (res.later) { // listed now, in its place; its end is filled in when it comes
        const r: JobRun = { at, job: job.jobname, kind: 'handler', fn, no: this.runs.length };
        this.runs.push(r);
        void res.later.then((x) => { Object.assign(r, x); this.hooks.onRun?.(r); this.pending.push(r); });
        continue;
      }
      this.record({ at, job: job.jobname, kind: 'handler', fn, status: res.status, faulted: res.faulted, wrote: res.wrote, distrusted: res.distrusted });
    }
    await this.flush();
  }
  /** The checks after each run that has ended, before anything else happens. */
  private async flush() {
    for (const r of this.pending.splice(0)) await this.hooks.after?.(r);
  }
  /** One firing outside its schedule, at this very moment: a job that starts late in its minute. */
  async fire(jobname: string) {
    const j = (await this.jobs()).find((x) => x.jobname === jobname);
    if (!j) throw new Error(`scheduler: no job is called ${jobname}`);
    await this.runJob(j);
  }
  private record(r: JobRun) { r.no = this.runs.length; this.runs.push(r); this.hooks.onRun?.(r); this.pending.push(r); }
  private pending: JobRun[] = [];
  /** While a draft is open: when the interval job last fired (or the draft was first seen open). It keeps its pace however small the steps are in which the clock is moved. */
  private beat: number | null = null;

  /** Advance the sim clock to `endMs`, firing every job at its real times. Returns the number of firings. */
  async runUntil(endMs: number): Promise<number> {
    let fired = 0;
    for (let guard = 0; guard < 2_000_000; guard++) {
      const now = this.clock.now();
      const jobs = await this.jobs();
      const open = await this.hooks.draftOpen();
      const busy = (await this.hooks.claimsBusy?.()) ?? false;
      if (!open) this.beat = null;
      else if (this.beat === null) this.beat = now;
      // The next instant any job fires.
      let next = Infinity;
      for (const j of jobs) {
        const iv = intervalMs(j.schedule);
        if (iv !== null) { if (open) next = Math.min(next, Math.max(this.beat! + iv, now + 1)); continue; }
        if (CLAIM_JOBS.has(j.jobname) && !busy) continue;
        next = Math.min(next, nextFiring(j.schedule, now));
      }
      if (!open) { const t = await this.hooks.draftOpensAt(); if (t !== null && t > now) next = Math.min(next, t); }
      if (!busy && this.hooks.claimsOpensAt) { const t = await this.hooks.claimsOpensAt(); if (t !== null && t > now) next = Math.min(next, t); }
      const wakes = this.hooks.wakesAt?.() ?? Infinity;
      // at one instant the jobs go first: once the clock is there, their firing is no longer ahead
      if (wakes < next && wakes <= endMs) { this.clock.set(Math.max(now, wakes)); await this.hooks.wake!(); await this.flush(); continue; }
      if (next > endMs) { this.clock.set(endMs); return fired; }
      this.clock.set(next);
      if (open) this.beat = next; // it takes part in every step
      for (const j of jobs) {
        const iv = intervalMs(j.schedule);
        // The interval job: every step it takes part in (a step is 2 s while a draft is open, else the
        // next other job's firing), so outside drafts it fires once per other step.
        const due = iv !== null || (CLAIM_JOBS.has(j.jobname) && !busy) ? true : nextFiring(j.schedule, next - 1) === next;
        if (!due || this.stopped({ job: j.jobname }, next)) continue;
        await this.runJob(j);
        fired++;
      }
    }
    throw new Error('scheduler: guard tripped (too many steps)');
  }
}

/**
 * Price requests that hang (not a test): the supplier takes the request and never answers. The request ends when the limit the
 * app itself gave it is over (AbortSignal.timeout), on the simulated clock, and the run that made it waits all that time, while
 * every other job goes on firing at its own time. So runs overlap here, as they do on the server.
 *
 * How: a hanging request only says when it would end. The scheduler moves the clock to whatever comes first, that moment or the
 * next job. Each run has a label that follows it through its requests (AsyncLocalStorage), so two runs of one job stay apart.
 *
 * THE SERVER'S CUT: a run still going SERVER_CUT_MS after it began is stopped: no request of its is answered any more, so it
 * writes nothing more and none of its own clean-up runs. What it had written stays.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { clock } from './boot.ts';
import { namedIn } from './price_world.ts';

/**
 * AN ASSUMPTION, never measured: how long the server lets one run live. The app's own notes say 150 seconds, or 400 on a paid
 * plan (supabase/functions/enrich-symbols/index.ts, _shared/week-edge-price.ts).
 */
export const SERVER_CUT_MS = 150_000;

export interface HangingRun {
  no: number; fn: string; at: number;
  /** When it ended, or was stopped. */ ended?: number; cut?: boolean;
  /** Its requests that hung, and those of them that had no limit of their own. */ hung: number; unlimited: string[];
  /** The stocks whose price it asked for and got no answer about, those it did get one about, and the draft picks it made (`league#pick`). */
  quiet: Set<string>; answered: Set<string>; picks: string[];
  /** The leagues whose draft turn it took up. */ turns: Set<string>;
  /** Requests on their way now: those that hang, and all others. */ asleep: number; busy: number;
}
interface Sleep { run: HangingRun; until: number; end: () => void }

const label = new AsyncLocalStorage<{ run: HangingRun; later: Promise<unknown>[] }>();
const limits = new WeakMap<AbortSignal, number>();
let watching = false;
/** Note the limit of every AbortSignal.timeout, and what a run leaves for after its answer. Both do what they did before. */
function watch() {
  if (watching) return;
  watching = true;
  const real = AbortSignal.timeout.bind(AbortSignal);
  AbortSignal.timeout = (ms: number) => { const s = real(ms); limits.set(s, ms); return s; };
  (globalThis as { EdgeRuntime?: unknown }).EdgeRuntime = { waitUntil: (p: Promise<unknown>) => { label.getStore()?.later.push(p); } };
}

export class Hanging {
  /** Requests made from `from` to `to` hang (all, or those whose path matches). */
  spells: Array<{ from: number; to: number; match?: RegExp }> = [];
  readonly runs: HangingRun[] = [];
  private sleeps: Sleep[] = [];
  constructor(private idle: () => Promise<void>, readonly cutMs = SERVER_CUT_MS) { watch(); }

  /** Is this request one that hangs? Then it ends with the app's own limit, or never. Null: it is answered as ever. */
  request(url: URL, signal?: AbortSignal | null): Promise<never> | null {
    const now = clock.now(), run = label.getStore()?.run;
    if (!run || !this.spells.some((x) => now >= x.from && now < x.to && (!x.match || x.match.test(url.pathname)))) return null;
    const ms = signal ? limits.get(signal) : undefined;
    run.hung++;
    for (const s of namedIn(url)) run.quiet.add(s);
    if (ms === undefined) run.unlimited.push(url.pathname);
    run.asleep++;
    return new Promise((_, no) => this.sleeps.push({ run, until: ms === undefined ? Infinity : now + ms, end: () => { run.asleep--; no(new DOMException('Signal timed out.', 'TimeoutError')); } }));
  }
  /** Around every request: which run is it of, and is that run still alive? A stopped one is never answered. */
  async around<T>(work: () => Promise<T>): Promise<T> {
    const run = label.getStore()?.run;
    if (!run) return await work();
    if (run.cut) return await new Promise<never>(() => {});
    run.busy++;
    try { return await work(); } finally { run.busy--; if (run.cut) await new Promise<never>(() => {}); }
  }
  /** The run whose request this is. */
  current(): HangingRun | undefined { return label.getStore()?.run; }
  /** A request that hangs is not "busy". */
  async asleep<T>(p: Promise<T>): Promise<T> {
    const run = label.getStore()!.run;
    run.busy--;
    try { return await p; } finally { run.busy++; }
  }

  /** Start one run of a job. `done` is its answer once it has ended by itself, or null once it was stopped. */
  async start<T>(no: number, fn: string, work: () => Promise<T>): Promise<{ run: HangingRun; done: Promise<T | null> }> {
    const run: HangingRun = { no, fn, at: clock.now(), hung: 0, unlimited: [], quiet: new Set(), answered: new Set(), picks: [], turns: new Set(), asleep: 0, busy: -1 }, later: Promise<unknown>[] = [];
    this.runs.push(run);
    const stopped = new Promise<null>((r) => this.stops.set(run, () => r(null)));
    const whole = label.run({ run, later }, async () => {
      const answer = await work(); // the request that starts it is one of its own, and lasts as long as it does: hence -1
      run.busy = 0;
      for (let i = 0; i < later.length; i++) await later[i].catch(() => {}); // what it left for after its answer, too
      run.ended = clock.now();
      return answer;
    });
    const done = Promise.race([whole, stopped]);
    await this.settle();
    return { run, done };
  }
  private stops = new Map<HangingRun, () => void>();

  /** Until every run has ended or only waits for requests that hang. */
  private async settle() {
    for (let calm = 0, tries = 0; calm < 3; tries++) {
      await this.idle();
      calm = this.runs.every((r) => r.ended !== undefined || r.asleep > 0 && r.busy === 0) ? calm + 1 : 0;
      if (tries > 200_000) throw new Error(`hanging: a run neither ends nor waits: ${JSON.stringify(this.runs.filter((r) => r.ended === undefined))}`);
    }
  }
  /** The next moment a hanging request ends or a run is stopped. */
  next(): number {
    return Math.min(Infinity, ...this.sleeps.map((s) => s.until), ...this.runs.filter((r) => r.ended === undefined).map((r) => r.at + this.cutMs));
  }
  /** The clock is there: end what ends now. */
  async wake() {
    const now = clock.now();
    for (const r of this.runs) {
      if (r.ended !== undefined || now < r.at + this.cutMs) continue;
      r.cut = true;
      r.ended = now;
      this.sleeps = this.sleeps.filter((s) => s.run !== r);
      this.stops.get(r)!();
    }
    const due = this.sleeps.filter((s) => s.until <= now);
    this.sleeps = this.sleeps.filter((s) => s.until > now);
    for (const s of due) s.end();
    await this.settle();
  }
}

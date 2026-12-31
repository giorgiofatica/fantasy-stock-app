/** Requests that hang (hanging.ts): when they end, which run they are of, and what the server's cut leaves. No database. */
import { assertEquals } from 'jsr:@std/assert';
import { clock } from './boot.ts';
import { Hanging } from './hanging.ts';
import { Scheduler } from './scheduler.ts';

const T0 = Date.parse('2027-01-05T14:31:00Z'), URL_ = new URL('https://prices.test/v2/stocks/bars'), idle = () => new Promise<void>((r) => setTimeout(r, 0));
const OPTS = { sanitizeResources: false, sanitizeOps: false }; // the real AbortSignal.timeout keeps its timer

/** A job that asks `n` times one after another, 10 seconds each, and says what it got to. Driven as the scheduler drives it. */
function job(h: Hanging, name: string, n: number, did: string[], limit: number | null = 10_000) {
  return h.start(h.runs.length, name, () => h.around(async () => {
    for (let i = 1; i <= n; i++) {
      await h.around(() => h.asleep(h.request(URL_, limit === null ? null : AbortSignal.timeout(limit))!)).catch((e) => did.push(`${name}${i} ${(e as Error).name} ${(clock.now() - T0) / 1000}`));
    }
    did.push(`${name} ends`);
    return name;
  }));
}
const world = (cutMs?: number) => { clock.set(T0); const h = new Hanging(idle, cutMs); h.spells.push({ from: T0, to: T0 + 3_600_000 }); return h; };
const until = async (h: Hanging, t: number) => { for (let x = h.next(); x <= t; x = h.next()) { clock.set(x); await h.wake(); } clock.set(t); };

Deno.test({ ...OPTS, name: 'hanging: each request ends with its own limit, one after another, and two runs overlap' }, async () => {
  const h = world(), did: string[] = [];
  const a = await job(h, 'a', 2, did);
  await until(h, T0 + 5_000);
  const b = await job(h, 'b', 1, did);
  await until(h, T0 + 60_000);
  assertEquals(did, ['a1 TimeoutError 10', 'b1 TimeoutError 15', 'b ends', 'a2 TimeoutError 20', 'a ends']);
  assertEquals([await a.done, await b.done, a.run.hung, a.run.cut, a.run.ended! - T0, b.run.ended! - T0], ['a', 'b', 2, undefined, 20_000, 15_000]);
});

Deno.test({ ...OPTS, name: 'hanging: a run the server stops does nothing more, and the others go on' }, async () => {
  const h = world(25_000), did: string[] = [];
  const a = await job(h, 'a', 9, did);
  await until(h, T0 + 20_000);
  const b = await job(h, 'b', 2, did);
  await until(h, T0 + 600_000);
  assertEquals(did, ['a1 TimeoutError 10', 'a2 TimeoutError 20', 'b1 TimeoutError 30', 'b2 TimeoutError 40', 'b ends']);
  assertEquals([await a.done, a.run.cut, a.run.ended! - T0, await b.done], [null, true, 25_000, 'b']);
});

Deno.test({ ...OPTS, name: 'hanging: a request with no limit of its own lasts until the server stops the run, and is named' }, async () => {
  const h = world(), did: string[] = [];
  const a = await job(h, 'a', 1, did, null);
  await until(h, T0 + 600_000);
  assertEquals([did, await a.done, a.run.unlimited], [[], null, ['/v2/stocks/bars']]);
});

Deno.test({ ...OPTS, name: 'hanging: a job due at the very moment a request ends still fires, before the run goes on' }, async () => {
  const h = world(), did: string[] = [], fired: string[] = [];
  const db = { query: (q: string) => Promise.resolve({ rows: q.includes('from cron.job where coalesce') ? [{ jobname: 'every_minute', schedule: '* * * * *', command: 'job', jobid: 1 }] : [] }),
    exec: (q: string) => { if (q === 'job') { fired.push(`${(clock.now() - T0) / 1000}`); did.push('job'); } return Promise.resolve([]); } };
  // deno-lint-ignore no-explicit-any
  const s = new Scheduler(db as any, clock, { deliver: () => Promise.reject(new Error('nothing is posted')), draftOpen: () => Promise.resolve(false), draftOpensAt: () => Promise.resolve(null), wakesAt: () => h.next(), wake: () => h.wake() });
  await job(h, 'a', 7, did);
  await s.runUntil(T0 + 125_000);
  assertEquals(fired, ['60', '120']);
  assertEquals(did.slice(5, 8), ['job', 'a6 TimeoutError 60', 'a7 TimeoutError 70']);
});

Deno.test({ ...OPTS, name: 'the 2-second job keeps its pace when the clock is moved one second at a time, and while requests hang' }, async () => {
  const h = world(), fired: number[] = [];
  const db = { query: (q: string) => Promise.resolve({ rows: q.includes('from cron.job where coalesce') ? [{ jobname: 'sweep', schedule: '2 seconds', command: 'job', jobid: 1 }] : [] }),
    exec: (q: string) => { if (q === 'job') fired.push((clock.now() - T0) / 1000); return Promise.resolve([]); } };
  // deno-lint-ignore no-explicit-any
  const s = new Scheduler(db as any, clock, { deliver: () => Promise.reject(new Error('nothing is posted')), draftOpen: () => Promise.resolve(true), draftOpensAt: () => Promise.resolve(null), wakesAt: () => h.next(), wake: () => h.wake() });
  await job(h, 'a', 1, [], 5_000);
  for (let t = 1; t <= 9; t++) await s.runUntil(T0 + t * 1_000);
  assertEquals(fired, [2, 4, 6, 8]);
});

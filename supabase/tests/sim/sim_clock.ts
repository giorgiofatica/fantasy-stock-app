/**
 * The simulator's ONE clock (not a test). It moves every JS time source the handlers use for an
 * instant: `new Date()` (no argument), `Date.now()`, and, through PGlite reading Date.now at each
 * statement start, SQL's now()/clock_timestamp() where PGlite follows it (see sql_time.pglite.test.ts
 * for what it does not cover).
 *
 * Implementation: globalThis.Date is replaced by a subclass whose no-argument constructor and
 * Date.now() return virtual time. Everything else (Date.parse, Date.UTC, new Date(x), instanceof,
 * toISOString, Intl formatting of an explicit date) is the engine's own. The clock keeps ticking from
 * the chosen instant (offset, not a freeze) unless frozen, so awaits and ordering behave as in prod.
 *
 * NOT moved, by design: timers (setTimeout, AbortSignal.timeout) are DURATIONS on the real clock;
 * virtualising them (FakeTime) would stall PGlite and the fake fetch. performance.now is unused by
 * the handlers. Intl.DateTimeFormat#format() with NO argument reads the engine clock, but no handler
 * calls it that way (grep in sim_clock_handlers test).
 */
export interface SimClock {
  /** Move the clock to `iso`; it keeps ticking (or stays put when frozen). */
  set(iso: string | number): void;
  now(): number;
  /** Deterministic mode only: move forward by `ms` (the gateway calls this once per request). */
  advance(ms: number): void;
  freeze(): void;
  unfreeze(): void;
  restore(): void;
}

export function installSimClock(iso: string | number, opts: { deterministic?: boolean } = {}): SimClock {
  const RealDate = globalThis.Date;
  const realNow = () => RealDate.now();
  let offset = 0;
  let frozenAt: number | null = null;
  // deterministic: DETERMINISTIC mode for the simulator. Time does not follow the machine at all: it
  // stands still until the run calls set() or advance() (the gateway advances 1 ms per request), so
  // the same seed and the same code give the same timestamps, run after run. (A tick on every READ was
  // tried first and rejected: some handler code polls Date.now() while it waits on a real timer, so the
  // number of reads, and with it the sim time, would depend on how fast the machine is.)
  const det = opts.deterministic === true;
  let logical = 0;
  const virtual = () => (det ? logical : (frozenAt ?? realNow() + offset));
  const set = (at: string | number) => {
    const target = typeof at === 'number' ? at : RealDate.parse(at);
    if (Number.isNaN(target)) throw new Error(`sim clock: not a time: ${at}`);
    offset = target - realNow();
    logical = target;
    if (frozenAt !== null) frozenAt = target;
  };
  set(iso);

  // deno-lint-ignore no-explicit-any
  class SimDate extends (RealDate as any) {
    // deno-lint-ignore no-explicit-any
    constructor(...args: any[]) {
      // deno-lint-ignore no-explicit-any
      super(...(args.length === 0 ? [virtual()] : args) as [any]);
    }
    static now() { return virtual(); }
  }
  // Date() called as a function returns a string of the current time; keep it virtual too.
  // deno-lint-ignore no-explicit-any
  const wrapped = new Proxy(SimDate as any, {
    apply() { return new SimDate().toString(); },
  });
  globalThis.Date = wrapped;
  return {
    set,
    now: virtual,
    advance(ms: number) { logical += ms; },
    freeze() { frozenAt = virtual(); },
    unfreeze() { if (frozenAt !== null) { offset = frozenAt - realNow(); frozenAt = null; } },
    restore() { globalThis.Date = RealDate; },
  };
}

/**
 * A virtual wall clock for the PGlite suites (not a test).
 *
 * PGlite's now() / clock_timestamp() read the JS clock (Date.now) at the moment each statement or
 * transaction starts, even when Date.now is replaced AFTER PGlite has loaded (checked 2026-11-24 on
 * @electric-sql/pglite 0.2: a replaced Date.now moved now() forward and back; now() stays fixed
 * within a transaction, as in Postgres). So a suite whose SQL reads the clock (the market calendar,
 * the claims hold, place_claim's "is the market closed") can run at a chosen instant instead of
 * whatever time CI happens to start: the ET-midnight wrap and the weekend stop being test flakes.
 *
 * After set() the clock keeps ticking from the chosen instant (an offset, not a freeze), so ordering
 * by created_at and the rate limiter's windows behave as they do in prod.
 *
 * freeze() stops it AT the chosen instant, until the next set() or freeze(). Use it to test an exact
 * boundary: a ticking clock is always some milliseconds past its mark, and by a different amount each
 * time, so "5 minutes after the last post" was false whenever the second mark's delay was shorter than
 * the first's (CI, PR 763), and "one second before the open" is after it on a runner that stalls.
 *
 * ONLY Date.now is replaced. `new Date()` with no argument does NOT follow it (V8 reads its own
 * clock): write `new Date(Date.now())` in code that must see the virtual time.
 */
export interface VirtualClock {
  /** Move the clock to `iso` (it keeps ticking from there). */
  set(iso: string): void;
  /** Stop the clock exactly at `iso`, until the next set() or freeze(). */
  freeze(iso: string): void;
  /** Put the real Date.now back. */
  restore(): void;
}

export function installVirtualClock(iso: string): VirtualClock {
  const realNow = Date.now;
  const real = () => realNow.call(Date);
  let offset = 0;
  let frozenAt: number | null = null;
  const parse = (at: string) => {
    const target = Date.parse(at);
    if (Number.isNaN(target)) throw new Error(`virtual clock: not a time: ${at}`);
    return target;
  };
  const set = (at: string) => {
    offset = parse(at) - real();
    frozenAt = null;
  };
  const freeze = (at: string) => {
    frozenAt = parse(at);
  };
  set(iso);
  Date.now = () => frozenAt ?? real() + offset;
  return {
    set,
    freeze,
    restore() {
      Date.now = realNow;
    },
  };
}

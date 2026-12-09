/**
 * marketWatch: the app's ONE market-only read, made when the market row goes stale (at its close, at its next opening) and when
 * the app comes back to the foreground, never a reload of every league fact (hours plan, workstream 4; tradeGate.ts: "the host
 * refetches once"). Home changes between live and closed, and the Stocks "+" between Buy and Claim, with nobody touching the phone.
 *
 * PURE: the server read, the clock and the timers are injected, so tests-deno runs whole days of boundaries.
 *
 * THE CLOCK. A boundary is the SERVER's instant. The phone's clock may be minutes out, so each answer is stamped with `skew_ms`
 * (the row's as_of against the middle of the request) and every "has it passed yet" question adds it to the phone's now.
 *
 * ORDER. Every read takes a ticket when it STARTS; an answer older than one already applied is dropped, and `reset` (sign-out)
 * drops everything still in flight. The full league read takes a ticket here too, so it can never put an older market row back.
 *
 * FAILURE. A failed read keeps a row that is still good. Once the row's boundary has passed it is evidence of nothing, so it
 * becomes 'unknown' (the gate reads "unavailable", Home reads closed): never open on a guess. Retries back off to one every five
 * minutes while the app is in front. A row that ARRIVES already past its own boundary (a slow read, a server behind its own clock)
 * is treated the same way: unknown, and asked for again with the same backoff.
 */

export const BOUNDARY_MARGIN_MS = 1000;
export const MIN_GAP_MS = 2000;
/** A long wait is broken up (one idle read per twelve hours, longer than any one session), never a setTimeout past its limit. */
export const MAX_WAIT_MS = 12 * 60 * 60 * 1000;
export const RETRY_MS = [2000, 5000, 15000, 30000, 60000, 120000, 300000] as const;

export interface ClockRow {
  status: string | null;
  reason?: string | null;
  session_open_at: string | null;
  session_close_at: string | null;
  next_open_at: string | null;
  as_of?: string | null;
  trading_day?: string | null;
  next_trading_day?: string | null;
}

export type WatchedRow<R extends ClockRow = ClockRow> = R & { skew_ms?: number };

/** Server time minus phone time, from the row's as_of and the middle of the request. 0 when as_of cannot be read. */
export function serverSkewMs(asOf: string | null | undefined, sentAtMs: number, receivedAtMs: number): number {
  const at = asOf ? Date.parse(asOf) : NaN;
  return Number.isFinite(at) ? Math.round(at - (sentAtMs + receivedAtMs) / 2) : 0;
}

/** The server instant at which this row stops being true, or null when it names none. */
export function boundaryMs(row: ClockRow | null): number | null {
  const iso = row?.status === 'open' ? row.session_close_at : row?.status === 'closed' ? row.next_open_at : null;
  const at = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(at) ? at : null;
}

/** The phone's `now`, moved onto the server's clock. */
export function serverNow(row: { skew_ms?: number } | null | undefined, phoneNow: Date = new Date()): Date {
  return row?.skew_ms ? new Date(phoneNow.getTime() + row.skew_ms) : phoneNow;
}

function unknownFrom<R extends ClockRow>(row: WatchedRow<R>): WatchedRow<R> {
  return { ...row, status: 'unknown', reason: 'no_coverage', session_open_at: null, session_close_at: null, next_open_at: null, trading_day: null, next_trading_day: null };
}

export interface MarketWatchIo<R extends ClockRow> {
  /** The market row, or null when the read failed (an `error` is a failed read: supabase-js does not throw). */
  read: () => Promise<R | null>;
  publish: (row: WatchedRow<R> | null) => void;
  now: () => number;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (id: unknown) => void;
}

export interface MarketTicket<R extends ClockRow> {
  /** The answer to the read this ticket was taken for (null: it failed). `receivedAtMs`: when it arrived, if not just now. */
  settle: (row: R | null, receivedAtMs?: number) => void;
}

export interface MarketWatch<R extends ClockRow> {
  begin: () => MarketTicket<R>;
  reread: () => Promise<void>;
  /** The app left the foreground: no timer runs. */
  pause: () => void;
  /** The app is back: read at once, if anything has been read since the last reset. */
  resume: () => Promise<void>;
  /** Sign-out, or no leagues: forget the row and ignore every read in flight. */
  reset: () => void;
}

export function createMarketWatch<R extends ClockRow>(io: MarketWatchIo<R>): MarketWatch<R> {
  let current: WatchedRow<R> | null = null;
  let timer: unknown = null;
  let epoch = 0;
  let issued = 0;
  let applied = 0;
  let failures = 0;
  /** Answers in a row that were already past their own boundary. */
  let arrivedPast = 0;
  let paused = false;
  let armed = false;

  const clear = () => {
    if (timer !== null) io.clearTimer(timer);
    timer = null;
  };
  const retryDelay = (n: number) => RETRY_MS[Math.min(n, RETRY_MS.length) - 1];

  function schedule() {
    clear();
    if (paused) return;
    let wait: number | null = null;
    if (failures > 0) wait = retryDelay(failures);
    else if (arrivedPast > 0) wait = retryDelay(arrivedPast);
    else {
      const at = boundaryMs(current);
      if (at !== null) wait = Math.min(MAX_WAIT_MS, Math.max(MIN_GAP_MS, at - serverNow(current, new Date(io.now())).getTime() + BOUNDARY_MARGIN_MS));
    }
    if (wait === null) return;
    timer = io.setTimer(() => {
      timer = null;
      // eslint-disable-next-line @typescript-eslint/no-use-before-define -- a hoisted function declaration (no TDZ): the timer re-enters the read
      void reread();
    }, wait);
  }

  function failed() {
    failures += 1;
    const at = boundaryMs(current);
    if (current && at !== null && serverNow(current, new Date(io.now())).getTime() >= at) {
      current = unknownFrom(current);
      io.publish(current);
    }
    schedule();
  }

  function begin(): MarketTicket<R> {
    armed = true;
    const born = epoch;
    const ticket = ++issued;
    const sentAt = io.now();
    return {
      settle(row, receivedAtMs = io.now()) {
        if (born !== epoch || ticket < applied) return;
        applied = ticket;
        if (!row) return failed();
        const next: WatchedRow<R> = { ...row, skew_ms: serverSkewMs(row.as_of, sentAt, receivedAtMs) };
        const at = boundaryMs(next);
        const past = at !== null && serverNow(next, new Date(io.now())).getTime() >= at;
        arrivedPast = past ? arrivedPast + 1 : 0;
        failures = 0;
        current = past ? unknownFrom(next) : next;
        io.publish(current);
        schedule();
      },
    };
  }

  async function reread() {
    const ticket = begin();
    let row: R | null = null;
    try {
      row = await io.read();
    } catch {
      row = null;
    }
    ticket.settle(row);
  }

  return {
    begin,
    reread,
    pause() {
      paused = true;
      clear();
    },
    resume() {
      paused = false;
      return armed ? reread() : Promise.resolve();
    },
    reset() {
      epoch += 1;
      armed = false;
      current = null;
      failures = 0;
      arrivedPast = 0;
      clear();
    },
  };
}

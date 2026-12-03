/**
 * The record-trade market-hours gate — closes the "trade off-hours, fill at
 * the stale last quote" exploit (docs/audits/2026-09-30-week-window-audit.md
 * S5/U2, PR #87). No Alpaca and no Deno runtime APIs beyond Date; the one read
 * (fetchMarketWindow) takes the client as an argument, so every part is
 * hermetically testable. See market-hours.test.ts and
 * supabase/tests/trading_schedule_switch.pglite.test.ts.
 *
 * ONE ANSWER (the trading-hours switch, docs/plans/2026-12-02-market-hours-
 * switch-build-spec.md section 2d). The gate no longer works out the window
 * from market_calendar itself: record-trade reads ONE row from
 * public.trading_window_status(p_now) — the same function the app, the claims
 * gates and the movers cron read through market_session_status — and this
 * module only compares instants from that row. The calendar arithmetic (ET
 * dates, wall-clock to UTC, the schedule in force) lives in SQL alone
 * (trading_window_bounds), so the server gate and the app cannot disagree, and
 * switching the schedule needs no deploy.
 *
 * FAIL CLOSED: every branch that cannot prove the window is open returns
 * open:false. A missing, malformed or 'unknown' row is calendar_unavailable
 * (HTTP 503), never a plain market_closed and never open.
 *
 * CLOSE IS EXCLUSIVE (open for session_open_at <= now < session_close_at), the
 * same rule as the SQL function since 20261218000000 (it used to be inclusive
 * there; this gate always was exclusive).
 *
 * THE FRESH-CLOCK RE-CHECK (commit.ts) calls decideMarketGate again with a new
 * `now` and the SAME row: past the open interval's end it refuses
 * (after_hours) with next_open_at null — it never assumes the next window, which
 * this row does not describe.
 */

/**
 * One row of public.trading_window_status, as PostgREST serializes it
 * (timestamptz as ISO 8601 strings, date as YYYY-MM-DD). Fields are `unknown`
 * because they arrive straight off the wire: decideMarketGate validates each one
 * it reads.
 */
export interface WindowStatusRow {
  status: unknown;
  reason: unknown;
  session_open_at: unknown;
  session_close_at: unknown;
  next_open_at: unknown;
  trading_day: unknown;
}

export type MarketGate =
  | {
      open: true;
      sessionDate: string;
      openAt: Date;
      closeAt: Date;
    }
  | {
      open: false;
      reason: 'market_closed' | 'calendar_unavailable';
      marketReason?: 'pre_market' | 'after_hours' | 'weekend' | 'holiday';
      nextOpenAt: Date | null;
    };

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CLOSED_REASONS = ['pre_market', 'after_hours', 'weekend', 'holiday'] as const;
type ClosedReason = (typeof CLOSED_REASONS)[number];

const UNAVAILABLE: MarketGate = { open: false, reason: 'calendar_unavailable', nextOpenAt: null };

/** An ISO instant off the wire, or null when it is not one. */
function instant(v: unknown): Date | null {
  if (typeof v !== 'string' || v === '') return null;
  const ms = Date.parse(v);
  return Number.isNaN(ms) ? null : new Date(ms);
}

/**
 * The rpc's `data` as exactly one row. trading_window_status always returns one
 * row; anything else (null, an empty array, two rows, a non-object) is not an
 * answer and reads as null, which decideMarketGate refuses as
 * calendar_unavailable.
 */
export function windowRowFromRpc(data: unknown): WindowStatusRow | null {
  if (!Array.isArray(data) || data.length !== 1) return null;
  const row = data[0];
  if (row === null || typeof row !== 'object') return null;
  return row as WindowStatusRow;
}

export interface MarketWindowRead {
  row: WindowStatusRow | null;
  readError: boolean;
}

/**
 * The ONE read: trading_window_status at this function's own clock, so the first
 * gate and the fresh-clock re-check judge one interval by one clock. supabase-js
 * .rpc() RESOLVES { data, error } on a Postgres error (CLAUDE.md, success
 * signals #5), so `error` is destructured and checked FIRST, whatever `data`
 * holds: a read error is its own calendar_unavailable, never folded into a
 * routine answer, and never open.
 */
export async function fetchMarketWindow(
  admin: { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> },
  now: Date,
): Promise<MarketWindowRead> {
  const { data, error } = await admin.rpc('trading_window_status', { p_now: now.toISOString() });
  if (error) {
    console.error('trading_window_status read error', error);
    return { row: null, readError: true };
  }
  return { row: windowRowFromRpc(data), readError: false };
}

/**
 * The decision: a comparison of instants from one trading_window_status row.
 * `row` is null when the rpc returned no usable row (see windowRowFromRpc).
 */
export function decideMarketGate(now: Date, row: WindowStatusRow | null): MarketGate {
  if (!row) return UNAVAILABLE;

  if (row.status === 'open') {
    const openAt = instant(row.session_open_at);
    const closeAt = instant(row.session_close_at);
    const day = row.trading_day;
    if (!openAt || !closeAt || !(openAt.getTime() < closeAt.getTime()) || typeof day !== 'string' || !DATE_RE.test(day)) {
      console.error('decideMarketGate: malformed open row', JSON.stringify(row));
      return UNAVAILABLE;
    }
    if (now.getTime() < openAt.getTime()) {
      // Only on a clock behind the row's own instant: not open yet.
      return { open: false, reason: 'market_closed', marketReason: 'pre_market', nextOpenAt: openAt };
    }
    if (now.getTime() >= closeAt.getTime()) {
      // Past the interval's end (the fresh-clock re-check): refuse; the next window is unknown here.
      return { open: false, reason: 'market_closed', marketReason: 'after_hours', nextOpenAt: null };
    }
    return { open: true, sessionDate: day, openAt, closeAt };
  }

  if (row.status === 'closed') {
    const reason = row.reason;
    if (typeof reason !== 'string' || !(CLOSED_REASONS as readonly string[]).includes(reason)) {
      console.error('decideMarketGate: malformed closed row', JSON.stringify(row));
      return UNAVAILABLE;
    }
    let nextOpenAt: Date | null = null;
    if (row.next_open_at !== null && row.next_open_at !== undefined) {
      nextOpenAt = instant(row.next_open_at);
      if (!nextOpenAt) {
        console.error('decideMarketGate: malformed next_open_at', JSON.stringify(row));
        return UNAVAILABLE;
      }
    }
    return { open: false, reason: 'market_closed', marketReason: reason as ClosedReason, nextOpenAt };
  }

  // 'unknown' (no coverage, no schedule in force) or anything unrecognised.
  return UNAVAILABLE;
}

// ===========================================================================
// HTTP-response mapping — pure, so record-trade's read -> decide -> respond
// pipeline is hermetically testable without a live handler harness. The
// handler itself only: (1) fetches rows, (2) calls decideMarketGate, (3)
// calls tradeGateResponse and either returns it or continues.
// ===========================================================================

export interface MarketGateHttpResult {
  status: number;
  body: {
    ok: false;
    reason: 'market_closed' | 'calendar_unavailable';
    market_reason?: 'pre_market' | 'after_hours' | 'weekend' | 'holiday';
    next_open_at?: string | null;
  };
}

/**
 * Maps a refusal (never called for open:true — callers check .open first)
 * to the wire shape. `market_closed` is a 200 game-flow refusal (the
 * project's convention throughout record-trade — see the file header;
 * supabase-js's functions.invoke() discards the body on any non-2xx, so a
 * "proper" 4xx here would reach the 1.1.0 client as an opaque transport
 * error instead of a mapped reason). `calendar_unavailable` is a 503: it is
 * not a game-flow outcome, it is the calendar-freshness guarantee
 * (market_calendar_coverage) failing to hold, which must read as an
 * operational problem, never as a routine refusal (CLAUDE.md "success
 * signals" #1 — a stale/missing refresh must never look like "market
 * closed").
 */
export function tradeGateResponse(gate: Extract<MarketGate, { open: false }>): MarketGateHttpResult {
  if (gate.reason === 'calendar_unavailable') {
    return { status: 503, body: { ok: false, reason: 'calendar_unavailable' } };
  }
  return {
    status: 200,
    body: {
      ok: false,
      reason: 'market_closed',
      market_reason: gate.marketReason,
      next_open_at: gate.nextOpenAt ? gate.nextOpenAt.toISOString() : null,
    },
  };
}

export interface MarketLabel {
  open: boolean;
  reason: 'pre_market' | 'after_hours' | 'weekend' | 'holiday' | null;
  next_open_at: string | null;
}

/**
 * The additive `market` field on the preview response. NEVER blocks preview
 * — preview has no fill price and no write, so there is nothing to refuse.
 * Returns null (fail-soft) when the calendar itself is unavailable: a label
 * asserting open:true or open:false would be a guess at that point, and
 * preview is not the endpoint that should surface an operational problem —
 * record-trade's buy/sell path already does, via tradeGateResponse's 503.
 */
export function marketLabel(gate: MarketGate): MarketLabel | null {
  if (gate.open) return { open: true, reason: null, next_open_at: null };
  if (gate.reason === 'calendar_unavailable') return null;
  return {
    open: false,
    reason: gate.marketReason ?? null,
    next_open_at: gate.nextOpenAt ? gate.nextOpenAt.toISOString() : null,
  };
}

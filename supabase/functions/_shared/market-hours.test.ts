/**
 * Hermetic unit tests for ./market-hours.ts — the record-trade gate, a
 * comparison of instants from one public.trading_window_status row (build spec
 * 2d). No DB, no Alpaca. The calendar and the schedules are tested where the
 * arithmetic now lives, in SQL, by supabase/tests/trading_schedule_switch.pglite.test.ts,
 * which also proves this gate answers exactly as the old calendar-reading gate
 * did over 13+ months of instants. Run from repo root with
 *   deno test supabase/functions/_shared/market-hours.test.ts
 */

import { assertEquals } from 'jsr:@std/assert';
import { decideMarketGate, fetchMarketWindow, marketLabel, type MarketGate, tradeGateResponse, type WindowStatusRow, windowRowFromRpc } from './market-hours.ts';

// A regular Tuesday, 2026-09-29: 09:30-16:00 ET is 13:30Z-20:00Z.
const OPEN_ROW: WindowStatusRow = {
  status: 'open',
  reason: 'regular_session',
  session_open_at: '2026-09-29T13:30:00+00:00',
  session_close_at: '2026-09-29T20:00:00+00:00',
  next_open_at: null,
  trading_day: '2026-09-29',
};
const at = (iso: string) => new Date(iso);
function closedRow(reason: unknown, next: unknown): WindowStatusRow {
  return { status: 'closed', reason, session_open_at: null, session_close_at: null, next_open_at: next, trading_day: null };
}
function unavailable(g: MarketGate) {
  assertEquals(g, { open: false, reason: 'calendar_unavailable', nextOpenAt: null });
}

// ===========================================================================
// An open row: start <= now < end
// ===========================================================================

Deno.test('open: inside the interval, sessionDate is the row trading_day', () => {
  const g = decideMarketGate(at('2026-09-29T15:00:00Z'), OPEN_ROW);
  assertEquals(g, { open: true, sessionDate: '2026-09-29', openAt: at('2026-09-29T13:30:00Z'), closeAt: at('2026-09-29T20:00:00Z') });
});

Deno.test('open: exactly at the open instant — inclusive lower bound', () => {
  assertEquals(decideMarketGate(at('2026-09-29T13:30:00.000Z'), OPEN_ROW).open, true);
});

Deno.test('open: 1 ms before the close', () => {
  assertEquals(decideMarketGate(at('2026-09-29T19:59:59.999Z'), OPEN_ROW).open, true);
});

Deno.test('closed: exactly at the close instant — exclusive upper bound; never assumes the next window', () => {
  const g = decideMarketGate(at('2026-09-29T20:00:00.000Z'), OPEN_ROW);
  assertEquals(g, { open: false, reason: 'market_closed', marketReason: 'after_hours', nextOpenAt: null });
});

Deno.test('the fresh-clock re-check: the SAME open row read on a clock past its end refuses (after_hours, next_open_at null)', () => {
  const first = decideMarketGate(at('2026-09-29T19:59:59.000Z'), OPEN_ROW);
  assertEquals(first.open, true);
  const recheck = decideMarketGate(at('2026-09-29T20:00:01.000Z'), OPEN_ROW);
  assertEquals(recheck, { open: false, reason: 'market_closed', marketReason: 'after_hours', nextOpenAt: null });
  assertEquals(tradeGateResponse(recheck as Extract<MarketGate, { open: false }>), {
    status: 200, body: { ok: false, reason: 'market_closed', market_reason: 'after_hours', next_open_at: null },
  });
});

Deno.test('closed: a clock BEFORE the open row start (clock behind the row) is pre_market toward that start', () => {
  const g = decideMarketGate(at('2026-09-29T13:29:59.999Z'), OPEN_ROW);
  assertEquals(g, { open: false, reason: 'market_closed', marketReason: 'pre_market', nextOpenAt: at('2026-09-29T13:30:00Z') });
});

Deno.test("open: accepts PostgREST's +00:00 and Z forms alike", () => {
  const z = { ...OPEN_ROW, session_open_at: '2026-09-29T13:30:00Z', session_close_at: '2026-09-29T20:00:00.000Z' };
  assertEquals(decideMarketGate(at('2026-09-29T15:00:00Z'), z).open, true);
});

// ===========================================================================
// A closed row: market_closed with the row's reason and next opening
// ===========================================================================

Deno.test('closed: each of the four closed reasons passes through with next_open_at', () => {
  for (const reason of ['pre_market', 'after_hours', 'weekend', 'holiday']) {
    const g = decideMarketGate(at('2026-10-03T15:00:00Z'), closedRow(reason, '2026-10-05T13:30:00+00:00'));
    assertEquals(g, { open: false, reason: 'market_closed', marketReason: reason, nextOpenAt: at('2026-10-05T13:30:00Z') } as MarketGate);
  }
});

Deno.test('closed: a null next_open_at stays null (no later window in coverage)', () => {
  const g = decideMarketGate(at('2026-10-03T15:00:00Z'), closedRow('weekend', null));
  assertEquals(g, { open: false, reason: 'market_closed', marketReason: 'weekend', nextOpenAt: null });
});

// ===========================================================================
// Fail closed — calendar_unavailable, never open, never a plain market_closed
// ===========================================================================

Deno.test('calendar_unavailable: no row (null)', () => unavailable(decideMarketGate(at('2026-09-29T15:00:00Z'), null)));

Deno.test("calendar_unavailable: an 'unknown' row (no coverage / no schedule in force)", () => {
  unavailable(decideMarketGate(at('2026-09-29T15:00:00Z'), {
    status: 'unknown', reason: 'no_coverage', session_open_at: null, session_close_at: null, next_open_at: null, trading_day: null,
  }));
});

Deno.test('calendar_unavailable: an unrecognised status, even with open-looking bounds', () => {
  unavailable(decideMarketGate(at('2026-09-29T15:00:00Z'), { ...OPEN_ROW, status: 'OPEN' }));
});

Deno.test('calendar_unavailable: a malformed open row (missing, unparsable or inverted bounds; bad trading_day)', () => {
  const now = at('2026-09-29T15:00:00Z');
  unavailable(decideMarketGate(now, { ...OPEN_ROW, session_open_at: null }));
  unavailable(decideMarketGate(now, { ...OPEN_ROW, session_close_at: 'later' }));
  unavailable(decideMarketGate(now, { ...OPEN_ROW, session_open_at: 1759152600000 }));
  unavailable(decideMarketGate(now, { ...OPEN_ROW, session_close_at: OPEN_ROW.session_open_at }));
  unavailable(decideMarketGate(now, { ...OPEN_ROW, session_open_at: OPEN_ROW.session_close_at, session_close_at: OPEN_ROW.session_open_at }));
  unavailable(decideMarketGate(now, { ...OPEN_ROW, trading_day: null }));
  unavailable(decideMarketGate(now, { ...OPEN_ROW, trading_day: '2026-9-29' }));
});

Deno.test('calendar_unavailable: a closed row with a reason outside the four (no_coverage, regular_session, a new value)', () => {
  for (const reason of ['no_coverage', 'regular_session', 'overnight', null, undefined]) {
    unavailable(decideMarketGate(at('2026-10-03T15:00:00Z'), closedRow(reason, '2026-10-05T13:30:00+00:00')));
  }
});

Deno.test('calendar_unavailable: a closed row with an unparsable next_open_at', () => {
  unavailable(decideMarketGate(at('2026-10-03T15:00:00Z'), closedRow('weekend', 'monday')));
});

// ===========================================================================
// windowRowFromRpc — exactly one row, or nothing
// ===========================================================================

Deno.test('windowRowFromRpc: one object row is the row', () => {
  assertEquals(windowRowFromRpc([OPEN_ROW]), OPEN_ROW);
});

Deno.test('windowRowFromRpc: null, empty, two rows or a non-object are no row (-> calendar_unavailable)', () => {
  for (const data of [null, undefined, [], [OPEN_ROW, OPEN_ROW], [null], ['open'], OPEN_ROW, 'x']) {
    assertEquals(windowRowFromRpc(data), null, JSON.stringify(data));
    unavailable(decideMarketGate(at('2026-09-29T15:00:00Z'), windowRowFromRpc(data)));
  }
});

// ===========================================================================
// fetchMarketWindow — the ONE read; { error } is checked first, whatever data holds
// ===========================================================================

function stubClient(reply: { data: unknown; error: unknown }) {
  const calls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  return {
    calls,
    rpc(fn: string, args: Record<string, unknown>) {
      calls.push({ fn, args });
      return Promise.resolve(reply);
    },
  };
}

async function quietly<T>(fn: () => Promise<T>): Promise<T> {
  const e = console.error;
  console.error = () => {};
  try {
    return await fn();
  } finally {
    console.error = e;
  }
}

Deno.test('fetchMarketWindow: calls trading_window_status once with p_now = the given clock', async () => {
  const c = stubClient({ data: [OPEN_ROW], error: null });
  const r = await fetchMarketWindow(c, at('2026-09-29T15:00:00Z'));
  assertEquals(c.calls, [{ fn: 'trading_window_status', args: { p_now: '2026-09-29T15:00:00.000Z' } }]);
  assertEquals(r, { row: OPEN_ROW, readError: false });
});

Deno.test('fetchMarketWindow: a resolved { error } is a read error EVEN IF data carries an open row', async () => {
  const c = stubClient({ data: [OPEN_ROW], error: { code: 'XX000', message: 'boom' } });
  const r = await quietly(() => fetchMarketWindow(c, at('2026-09-29T15:00:00Z')));
  assertEquals(r, { row: null, readError: true });
});

Deno.test('fetchMarketWindow: an empty result is no row (-> calendar_unavailable), not a read error', async () => {
  const r = await fetchMarketWindow(stubClient({ data: [], error: null }), at('2026-09-29T15:00:00Z'));
  assertEquals(r, { row: null, readError: false });
  unavailable(decideMarketGate(at('2026-09-29T15:00:00Z'), r.row));
});

// ===========================================================================
// tradeGateResponse — the pure decide -> HTTP-status/body mapping record-
// trade's handler calls. Tested independently of decideMarketGate so a
// status-code regression (e.g. someone "fixing" market_closed to a 4xx,
// which supabase-js would then swallow the body of) is caught here, not
// only by re-deriving the decision.
// ===========================================================================

Deno.test('tradeGateResponse: market_closed is a 200 game-flow refusal (functions.invoke keeps the body only on 2xx)', () => {
  const gate: Extract<MarketGate, { open: false }> = {
    open: false,
    reason: 'market_closed',
    marketReason: 'weekend',
    nextOpenAt: new Date('2026-10-05T13:30:00.000Z'),
  };
  const r = tradeGateResponse(gate);
  assertEquals(r.status, 200);
  assertEquals(r.body, { ok: false, reason: 'market_closed', market_reason: 'weekend', next_open_at: '2026-10-05T13:30:00.000Z' });
});

Deno.test('tradeGateResponse: market_closed with a null next_open_at serializes as null, not undefined', () => {
  const gate: Extract<MarketGate, { open: false }> = { open: false, reason: 'market_closed', marketReason: 'holiday', nextOpenAt: null };
  const r = tradeGateResponse(gate);
  assertEquals(r.body.next_open_at, null);
});

Deno.test('tradeGateResponse: calendar_unavailable is a 503, with no market_reason/next_open_at leaked', () => {
  const gate: Extract<MarketGate, { open: false }> = { open: false, reason: 'calendar_unavailable', nextOpenAt: null };
  const r = tradeGateResponse(gate);
  assertEquals(r.status, 503);
  assertEquals(r.body, { ok: false, reason: 'calendar_unavailable' });
});


// ===========================================================================
// marketLabel — the additive, never-blocking preview field
// ===========================================================================

Deno.test('marketLabel: open gate -> {open:true, reason:null, next_open_at:null}', () => {
  const gate = decideMarketGate(new Date('2026-09-29T15:00:00Z'), OPEN_ROW);
  assertEquals(marketLabel(gate), { open: true, reason: null, next_open_at: null });
});

Deno.test('marketLabel: closed gate -> {open:false, reason, next_open_at}', () => {
  const gate = decideMarketGate(new Date('2026-10-03T15:00:00Z'), closedRow('weekend', '2026-10-05T13:30:00+00:00')); // Saturday
  assertEquals(marketLabel(gate), { open: false, reason: 'weekend', next_open_at: '2026-10-05T13:30:00.000Z' });
});

Deno.test('marketLabel: calendar_unavailable -> null (fail-soft, never a guessed status)', () => {
  const gate = decideMarketGate(new Date('2026-09-29T15:00:00Z'), null);
  assertEquals(marketLabel(gate), null);
});

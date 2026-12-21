/**
 * A week start that is only waiting (price spec section 7, 2026-12-21; rubric J2/J5): the pure
 * halves. Per-manager writes (plan.ts buildManagerRows), the held verdict (heldVerdict), the
 * status clause (./waiting.ts), and the same-day status rule in both orders. The handler-level
 * cases are in supabase/tests/snapshot_window_handlers.pglite.test.ts ("waiting 1" .. "waiting 6").
 *
 *   deno test supabase/functions/snapshot-week-start/waiting.test.ts
 */
import { assertEquals } from 'jsr:@std/assert';
import { buildManagerRows, buildPricedRows, classifyCoverage, heldVerdict, selectMissingHoldings, type Holding } from './plan.ts';
import { newWaitingTally, waitingBody, waitingNote } from './waiting.ts';
import { shouldWriteJobStatus, successMessage, type StoredJobStatus } from '../_shared/job-status.ts';

const holdings = (o: Record<string, Array<[string, number]>>) =>
  new Map<string, Holding[]>(Object.entries(o).map(([u, hs]) => [u, hs.map(([symbol, quantity]) => ({ symbol, quantity }))]));
const priceMap = (o: Record<string, number>) => new Map(Object.entries(o));

Deno.test('buildManagerRows: a manager with every price is written whole; a manager with any stock unpriced gets NO row', () => {
  const uh = holdings({ u1: [['AAPL', 2], ['MSFT', 1]], u2: [['AAPL', 1], ['IX', 10]] });
  const b = buildManagerRows('L', 1, uh, priceMap({ AAPL: 100, MSFT: 400 }), new Map([['IX', 'no_trade_yet']]));
  assertEquals(b.rows.map((r) => [r.user_id, r.symbol, r.week_start_price]), [['u1', 'AAPL', 100], ['u1', 'MSFT', 400]]);
  assertEquals(b.written, ['u1']);
  assertEquals(b.held, [{ userId: 'u2', missingSymbols: ['IX'], waiting: true }]);
  // Never per holding: u2's priced AAPL is NOT written while IX waits.
  assertEquals(b.rows.some((r) => r.user_id === 'u2'), false);
  // The league-wide builder (`regular`) over the same input holds everyone: the difference IS the change.
  assertEquals(buildPricedRows('L', 1, uh, priceMap({ AAPL: 100, MSFT: 400 })).missingSymbols, ['IX']);
});

Deno.test('buildManagerRows: each written manager\'s rows are exactly buildPricedRows\' rows for that manager', () => {
  const uh = holdings({ u1: [['AAPL', 2]], u2: [['MSFT', 3]], u3: [['IX', 1]] });
  const p = priceMap({ AAPL: 100, MSFT: 400 });
  const b = buildManagerRows('L', 4, uh, p, new Map([['IX', 'no_trade_yet']]));
  const full = buildPricedRows('L', 4, holdings({ u1: [['AAPL', 2]], u2: [['MSFT', 3]] }), p);
  assertEquals(b.rows, full.rows);
});

Deno.test('buildManagerRows: waiting only when EVERY missing stock is no_trade_yet; any other reason (or none) is failing', () => {
  const uh = holdings({ a: [['IX', 1], ['BAD', 1]], b: [['BUD', 1]], c: [['GONE', 1]], d: [['IX', 1], ['IY', 1]] });
  const unpriced = new Map([['IX', 'no_trade_yet'], ['IY', 'no_trade_yet'], ['BAD', 'edge_fetch_failed'], ['BUD', 'edge_budget']]);
  const b = buildManagerRows('L', 1, uh, new Map(), unpriced);
  assertEquals(b.held.map((h) => [h.userId, h.waiting]), [['a', false], ['b', false], ['c', false], ['d', true]]);
  assertEquals(b.rows, []);
});

Deno.test('buildManagerRows keeps the per-user invariant: the next run\'s coverage gate heals only the held manager', () => {
  const uh = holdings({ u1: [['AAPL', 2]], u2: [['IX', 1]] });
  const run1 = buildManagerRows('L', 1, uh, priceMap({ AAPL: 100 }), new Map([['IX', 'no_trade_yet']]));
  const covered = new Set(run1.rows.map((r) => r.user_id));
  assertEquals(classifyCoverage(uh, covered), 'incomplete', 'never complete while a holder is held');
  assertEquals([...selectMissingHoldings(uh, covered).keys()], ['u2'], 'the heal writes ONLY the held manager');
  const run2 = buildManagerRows('L', 1, selectMissingHoldings(uh, covered), priceMap({ IX: 32.55, AAPL: 999 }), new Map());
  assertEquals(run2.rows.map((r) => [r.user_id, r.symbol, r.week_start_price]), [['u2', 'IX', 32.55]]);
  assertEquals(classifyCoverage(uh, new Set([...covered, ...run2.written])), 'complete');
});

Deno.test('heldVerdict: none / waiting / failing; a deadline that is not finite is never waiting', () => {
  const w = { userId: 'a', missingSymbols: ['IX'], waiting: true };
  const f = { userId: 'b', missingSymbols: ['BAD'], waiting: false };
  assertEquals(heldVerdict([], 1), 'none');
  assertEquals(heldVerdict([w], 1), 'waiting');
  assertEquals(heldVerdict([w, w], 1), 'waiting');
  assertEquals(heldVerdict([w, f], 1), 'failing');
  assertEquals(heldVerdict([f], 1), 'failing');
  assertEquals(heldVerdict([w], Number.POSITIVE_INFINITY), 'failing');
  assertEquals(heldVerdict([w], Number.NaN), 'failing');
});

Deno.test('waitingNote / waitingBody: nothing when nothing waits (regular\'s status and body unchanged); otherwise how many, and until when', () => {
  const t = newWaitingTally();
  assertEquals(waitingNote(t), null);
  assertEquals(waitingBody(t), {});
  t.managers = 3;
  t.leagueWeeks = 2;
  t.untilMs = Date.parse('2026-12-14T14:40:00Z');
  assertEquals(waitingNote(t),
    "waiting for a first trade (not a failure, no retry): 3 manager(s) in 2 league-week(s), until 2026-12-14T14:40:00.000Z " +
    "(the open session's regular open + 10 min; read whole from 2026-12-14T15:00:00.000Z)");
  assertEquals(waitingBody(t), { waiting: { managers: 3, leagueWeeks: 2, until: '2026-12-14T14:40:00.000Z', readWholeFrom: '2026-12-14T15:00:00.000Z' } });
});

// The same-day status rule, both orders (the waiting run is a `success`, never `retrying`).
const stored = (work: number, detail: string): StoredJobStatus => ({ status: 'success', error_message: successMessage(work, detail) });

Deno.test('same-day rule: a waiting run that wrote nothing (work=0), then the heal (work>0): the heal is written', () => {
  const waitingRow = stored(0, 'waiting for a first trade ...');
  assertEquals(shouldWriteJobStatus(waitingRow, { status: 'success', work: 4 }), true);
});

Deno.test('same-day rule: a waiting run that wrote some managers (work>0), then the heal (work>0): the heal is written', () => {
  const waitingRow = stored(3, 'waiting for a first trade ...');
  assertEquals(shouldWriteJobStatus(waitingRow, { status: 'success', work: 2 }), true);
});

Deno.test('same-day rule: a waiting run lands over a trivial row (an earlier not-due firing, or a running row), and over a retrying one', () => {
  assertEquals(shouldWriteJobStatus(stored(0, 'not yet due ...'), { status: 'success', work: 0 }), true);
  assertEquals(shouldWriteJobStatus({ status: 'running', error_message: null }, { status: 'success', work: 0 }), true);
  assertEquals(shouldWriteJobStatus({ status: 'retrying', error_message: 'x' }, { status: 'success', work: 0 }), true);
  // ...and, as for any no-op, never over earlier evidence of work or a failure.
  assertEquals(shouldWriteJobStatus(stored(5, ''), { status: 'success', work: 0 }), false);
  assertEquals(shouldWriteJobStatus({ status: 'failed', error_message: 'x' }, { status: 'success', work: 0 }), false);
});

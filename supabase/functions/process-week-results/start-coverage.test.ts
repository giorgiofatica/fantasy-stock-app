/**
 * The scorer's per-stock start gate (./start-coverage.ts). Hermetic.
 *
 *   deno test supabase/functions/process-week-results/start-coverage.test.ts
 */
import { assertEquals } from 'jsr:@std/assert';
import { startCoverage, startGateRefuses, type StartCoverageSnapshot } from './start-coverage.ts';
import { snapshotHoldings } from '../_shared/snapshot-holdings.ts';

const A = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const OPEN = '2026-11-15T02:00:00.000Z'; // a Sunday-night open (extended)
const drafts = [
  { user_id: A, symbol: 'AAA', quantity: 10 },
  { user_id: A, symbol: 'NTX', quantity: 3 },
  { user_id: 'someone-else', symbol: 'ZZZ', quantity: 1 },
];
const row = (symbol: string, enteredMidWeek = false): StartCoverageSnapshot => ({ symbol, enteredMidWeek });

Deno.test('every stock held at the open has a starting row: complete, not refused', () => {
  const c = startCoverage(A, drafts, [], OPEN, [row('AAA'), row('NTX')]);
  assertEquals(c, { complete: true });
  assertEquals(startGateRefuses(true, c), false);
});

Deno.test('one stock held at the open has NO row (still waiting): refused, naming that stock', () => {
  const c = startCoverage(A, drafts, [], OPEN, [row('AAA')]);
  assertEquals(c, { complete: false, missingSymbols: ['NTX'] });
  assertEquals(startGateRefuses(true, c), true);
});

Deno.test('a mid-week-purchase row is not a starting price: an open-held stock with only that row is still missing', () => {
  const c = startCoverage(A, drafts, [], OPEN, [row('AAA'), row('NTX', true)]);
  assertEquals(c, { complete: false, missingSymbols: ['NTX'] });
});

Deno.test('holdings are netted at the OPEN: a stock bought after it, or sold before it, is not expected', () => {
  const trades = [
    { user_id: A, symbol: 'NTX', action: 'sell', quantity: 3, created_at: '2026-11-14T15:00:00Z' }, // before the open
    { user_id: A, symbol: 'NEW', action: 'buy', quantity: 1, created_at: '2026-11-16T15:00:00Z' }, // after it
    { user_id: A, symbol: 'AAA', action: 'buy', quantity: 1, created_at: OPEN }, // AT the open: in-week, not before
  ];
  assertEquals(startCoverage(A, drafts, trades, OPEN, [row('AAA')]), { complete: true });
  // The same netting as the snapshot jobs (../_shared/snapshot-holdings.ts).
  const before = trades.filter((t) => Date.parse(t.created_at) < Date.parse(OPEN));
  assertEquals(snapshotHoldings(A, drafts, before).map((h) => h.symbol), ['AAA']);
});

Deno.test('rows for stocks NOT held at the open are ignored; symbols compare upper-cased; ids compare normalised', () => {
  assertEquals(startCoverage(A, drafts, [], OPEN, [row('aaa'), row('ntx'), row('EXTRA')]), { complete: true });
  const upperDrafts = drafts.map((d) => ({ ...d, user_id: d.user_id.toUpperCase() }));
  assertEquals(startCoverage(A, upperDrafts, [], OPEN, [row('AAA')]), { complete: false, missingSymbols: ['NTX'] });
});

Deno.test('FAIL CLOSED: no week_start, an unreadable trade time, or a non-number quantity is unknown, and refused', () => {
  for (const c of [
    startCoverage(A, drafts, [], null, [row('AAA'), row('NTX')]),
    startCoverage(A, drafts, [{ user_id: A, symbol: 'AAA', action: 'buy', quantity: 1, created_at: null }], OPEN, [row('AAA'), row('NTX')]),
    startCoverage(A, drafts, [{ user_id: A, symbol: 'AAA', action: 'buy', quantity: 'x', created_at: OPEN }], OPEN, [row('AAA'), row('NTX')]),
    startCoverage(A, [{ user_id: A, symbol: 'AAA', quantity: '' }], [], OPEN, [row('AAA')]),
  ]) {
    assertEquals(c.complete, false);
    assertEquals('unknown' in c, true, JSON.stringify(c));
    assertEquals(startGateRefuses(true, c), true);
  }
});

Deno.test('a manager with NO rows is never gated here: the existing snapshot-less paths decide them unchanged', () => {
  const c = startCoverage(A, drafts, [], OPEN, []);
  assertEquals(c, { complete: false, missingSymbols: ['AAA', 'NTX'] });
  assertEquals(startGateRefuses(false, c), false);
});

Deno.test('another manager\'s trades never change this manager\'s holdings', () => {
  const trades = [{ user_id: 'b', symbol: 'NTX', action: 'sell', quantity: 3, created_at: '2026-11-14T15:00:00Z' }];
  assertEquals(startCoverage(A, drafts, trades, OPEN, [row('AAA')]), { complete: false, missingSymbols: ['NTX'] });
});

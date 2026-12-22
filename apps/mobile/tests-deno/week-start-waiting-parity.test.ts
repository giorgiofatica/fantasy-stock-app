/**
 * "Held at the week's open" has ONE definition, the server's (the Planner's condition 4, 2026-12-21):
 * supabase/functions/_shared/snapshot-holdings.ts snapshotHoldings over a manager's drafts plus their trades
 * STRICTLY before the open (the per-stock writer and the scorer's start gate both read it that way). The app
 * ports it (lib/game/weekStartWaiting.ts heldAtOpen, Deno-only server files are never bundled); this runs the
 * REAL server function on the same rows and holds the two together, the way percent-tiebreak-parity.test.ts
 * holds the tiebreak's percent.
 *
 * Run: `cd apps/mobile/tests-deno && deno test .`
 */
import { assertEquals } from 'jsr:@std/assert';
import { heldAtOpen, openRowsOfActivity, openRowsOfMyLedger, type OpenDraftRow, type OpenTradeRow } from '../lib/game/weekStartWaiting.ts';
import { snapshotHoldings } from '../../../supabase/functions/_shared/snapshot-holdings.ts';
import type { LedgerActivityRow } from '../lib/money/portfolioLedger.ts';

const OPEN = '2026-09-28T13:30:00Z';
const openMs = Date.parse(OPEN);

/** The server's reading: snapshotHoldings over the drafts and the trades strictly before the open. */
function server(userId: string, drafts: OpenDraftRow[], trades: OpenTradeRow[]): string[] {
  const before = trades.filter((t) => Date.parse(t.at as string) < openMs);
  return snapshotHoldings(
    userId,
    drafts.map((d) => ({ user_id: userId, symbol: d.symbol, quantity: d.quantity as number | string | null })),
    before.map((t) => ({ user_id: userId, symbol: t.symbol, action: t.action, quantity: t.quantity as number | string | null })),
  ).map((h) => h.symbol);
}

/** A deterministic PRNG (mulberry32). */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Every shape the two must agree on: SKIP in either case, lower-case symbols, blank and NULL symbols, quantities
// as numbers and as strings (PostgREST numerics), zero, NULL, fractional shares, sub-1e-9 residue, and trades at,
// just before and just after the open (microsecond timestamps as Postgres writes them).
const SYMBOLS = ['NVDA', 'nvda', 'AAPL', 'KO', 'BRK.B', 'SKIP', 'skip', ' ', null];
const QTYS: unknown[] = [0, 1, 2, 5, 2.5, 0.3333, '3', '0.5', null, 1e-10, '1e-10', 10];
const ACTIONS = ['buy', 'sell', 'sell', 'BUY', 'swap_in'];
const TIMES = [
  '2026-09-01T00:30:00Z', '2026-09-25T19:59:59.999999+00:00', '2026-09-28T13:29:59.999Z', OPEN,
  '2026-09-28T13:30:00.000400+00:00', '2026-09-28T13:30:00.001Z', '2026-09-29T15:00:00Z',
];
const pick = <T,>(r: () => number, xs: readonly T[]) => xs[Math.floor(r() * xs.length)];

Deno.test('parity: heldAtOpen === snapshotHoldings(drafts + trades before the open), 20,000 random managers', () => {
  const r = rng(20261221);
  for (let i = 0; i < 20_000; i++) {
    const drafts: OpenDraftRow[] = Array.from({ length: Math.floor(r() * 6) }, () => ({ symbol: pick(r, SYMBOLS), quantity: pick(r, QTYS) }));
    const trades: OpenTradeRow[] = Array.from({ length: Math.floor(r() * 8) }, () => ({ symbol: pick(r, SYMBOLS), action: pick(r, ACTIONS), quantity: pick(r, QTYS), at: pick(r, TIMES) }));
    const app = heldAtOpen({ drafts, trades }, OPEN);
    assertEquals(app, server('u1', drafts, trades), JSON.stringify({ drafts, trades }));
  }
});

Deno.test('parity: the edges, one by one', () => {
  const at = (iso: string): OpenTradeRow => ({ symbol: 'KO', action: 'buy', quantity: 1, at: iso });
  for (const t of TIMES) assertEquals(heldAtOpen({ drafts: [], trades: [at(t)] }, OPEN), server('u', [], [at(t)]), t);
  // A sell of more than is held nets negative: not a holding on either side.
  const over: OpenTradeRow = { symbol: 'NVDA', action: 'sell', quantity: 5, at: '2026-09-25T15:00:00Z' };
  assertEquals(heldAtOpen({ drafts: [{ symbol: 'NVDA', quantity: 2 }], trades: [over] }, OPEN), server('u', [{ symbol: 'NVDA', quantity: 2 }], [over]));
  // Residue just over and under 1e-9.
  for (const q of [1 - 2e-9, 1 - 5e-10]) {
    const s: OpenTradeRow = { symbol: 'V', action: 'sell', quantity: q, at: '2026-09-25T15:00:00Z' };
    assertEquals(heldAtOpen({ drafts: [{ symbol: 'V', quantity: 1 }], trades: [s] }, OPEN), server('u', [{ symbol: 'V', quantity: 1 }], [s]), String(q));
  }
});

Deno.test('parity through both of the app\'s ledgers: the league ledger (other managers mixed in) and my_ledger', () => {
  const r = rng(7);
  for (let i = 0; i < 2_000; i++) {
    const drafts: OpenDraftRow[] = Array.from({ length: 1 + Math.floor(r() * 5) }, () => ({ symbol: pick(r, ['NVDA', 'AAPL', 'KO', 'V']), quantity: pick(r, [1, 2, 3.5, 10]) }));
    const trades: OpenTradeRow[] = Array.from({ length: Math.floor(r() * 6) }, () => ({ symbol: pick(r, ['NVDA', 'AAPL', 'KO', 'V', 'MSFT']), action: pick(r, ['buy', 'sell']), quantity: pick(r, [1, 2, 0.5]), at: pick(r, TIMES) }));
    const want = server('me', drafts, trades);
    // get_portfolio_ledger: SKIP drafts never appear (the view drops them), other managers' rows do.
    const activity: LedgerActivityRow[] = [
      ...drafts.map((d, k): LedgerActivityRow => ({ kind: 'draft', user_id: 'me', symbol: d.symbol!, action: 'buy', quantity: d.quantity as number, round: 1, pick_number: k + 1, occurred_at: '2026-09-01T00:30:00Z', total_value: null, price: 1 })),
      ...trades.map((t): LedgerActivityRow => ({ kind: 'trade', user_id: 'me', symbol: t.symbol!, action: t.action, quantity: t.quantity as number, round: null, pick_number: null, occurred_at: t.at as string, total_value: null, price: 1 })),
      { kind: 'draft', user_id: 'other', symbol: 'TSLA', action: 'buy', quantity: 9, round: 1, pick_number: 99, occurred_at: '2026-09-01T00:30:00Z', total_value: null, price: 1 },
      { kind: 'trade', user_id: 'other', symbol: 'NVDA', action: 'sell', quantity: 99, round: null, pick_number: null, occurred_at: '2026-09-25T15:00:00Z', total_value: null, price: 1 },
    ];
    assertEquals(heldAtOpen(openRowsOfActivity(activity, 'me'), OPEN), want, 'league ledger');
    // get_home_league my_ledger: SKIP drafts included (quantity 0).
    const mine = openRowsOfMyLedger({
      drafts: [...drafts.map((d) => ({ symbol: d.symbol!, quantity: d.quantity })), { symbol: 'SKIP', quantity: 0 }],
      trades: trades.map((t) => ({ symbol: t.symbol!, action: t.action, quantity: t.quantity, created_at: t.at as string })),
    });
    assertEquals(heldAtOpen(mine, OPEN), want, 'my_ledger');
  }
});

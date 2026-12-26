/**
 * PR #695, Copilot's SECOND review (on d8a15c13): five findings, all real, each pinned here.
 *
 *   cd apps/mobile/tests-deno && deno test claims-copilot-695-r2.test.ts
 *
 *   A. the Claims report shows only the league on screen (results carry their league)
 *   B. Claim waits for the picked drop's budget_fit to settle; a question that will never be sent is not waited for
 *   C. a failed Activity read keeps the Claims report row, with the existing line and Try again under it
 *   D. coming back to Stocks moves the waiver-order read key with the claims list
 *   E. a refused write that re-reads the list (already_claimed, locked, ...) gets the same retry and stale flag as a write that went in
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { readFor } from '../lib/activity/activity.ts';
import { createClaimsStore, type ClaimsIo } from '../lib/claims/claimsStore.ts';
import { dropFitPending } from '../lib/claims/claimFit.ts';
import { SOURCES } from './sourceManifest.generated.ts';

const code = (f: string) => SOURCES[f].replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');

// ── A. The report is keyed by league ───────────────────────────────────────

Deno.test('A. a read is shown only for the league it was made for; no league shows nothing', () => {
  const read = { leagueId: 'L1', days: ['2026-11-23'] };
  assertEquals(readFor(read, 'L1'), read);
  assertEquals(readFor(read, 'L2'), null, "another league's days are never shown");
  assertEquals(readFor(read, null), null, 'a null league leaves no old report up');
  assertEquals(readFor(null, 'L1'), null);
  assertEquals(readFor(undefined, 'L1'), null);
});

Deno.test('A. the report screen carries the league through both reads and renders only the current league (source guard)', () => {
  const src = code('components/game/ClaimsReportScreen.tsx');
  assert(src.includes('setDaysRead({ leagueId, read: d })') && src.includes('setReport({ leagueId, day, rows })'), 'both results carry their league');
  assert(src.includes('readFor(daysRead, leagueId)'), 'the days are read back only for the current league');
  assert(src.includes('report.leagueId === leagueId && report.day === day'), 'the day report too');
  assert(!src.includes('setDays('), 'no unkeyed days state is left');
});

// ── B. Claim waits for the drop's budget answer ────────────────────────────

const base = {
  budgetLeague: true,
  serverFitLive: true,
  rosterFull: true,
  openSpotFits: undefined as boolean | undefined,
  chosenKey: 'sale:NVDA' as string | null,
  settled: [] as string[],
  claimedPriceUsable: true,
  dropQuote: 'usable' as 'unread' | 'usable' | 'unusable',
};

Deno.test('B. a picked drop whose budget_fit is not settled holds Claim; any settled answer releases it', () => {
  assertEquals(dropFitPending(base), true, 'the question is about to go or in flight');
  assertEquals(dropFitPending({ ...base, dropQuote: 'unread' }), true, 'its close is still being read: the question will go');
  assertEquals(dropFitPending({ ...base, settled: ['sale:NVDA'] }), false, 'answered (yes, no or unknown): the wait ends');
  assertEquals(dropFitPending({ ...base, settled: ['sale:COST'] }), true, "another drop's answer is not this one's");
});

Deno.test('B. a question that will never be sent is not waited for (an unknown answer still lets the claim go)', () => {
  assertEquals(dropFitPending({ ...base, dropQuote: 'unusable' }), false, "the drop's close is unusable: never asked, the server decides at review");
  assertEquals(dropFitPending({ ...base, claimedPriceUsable: false }), false, "the stock's own price is unusable: never asked");
  assertEquals(dropFitPending({ ...base, chosenKey: null }), false, 'no drop in view');
  assertEquals(dropFitPending({ ...base, budgetLeague: false }), false, 'only a budget league asks');
  assertEquals(dropFitPending({ ...base, serverFitLive: false }), false);
});

Deno.test('B. the drop is asked about only when a drop is needed: a full roster, or a spot open that does not fit', () => {
  assertEquals(dropFitPending({ ...base, rosterFull: false, openSpotFits: undefined }), false, 'a spot is open and its answer is not in: the spot question is the wait (waiting), not the drop');
  assertEquals(dropFitPending({ ...base, rosterFull: false, openSpotFits: true }), false);
  assertEquals(dropFitPending({ ...base, rosterFull: false, openSpotFits: false }), true, 'a spot is open but it does not fit: the drop is asked');
});

Deno.test('B. the composer holds the button on it, not the list, and asks with the same price test (source guard)', () => {
  const src = code('components/money/ClaimComposer.tsx');
  assert(src.includes('sending || waiting || dropPending'), 'the button waits; the list stays on screen (waiting would swap it for a skeleton)');
  assert(src.includes('dropFitPending({'));
  assert(src.includes("quote.price >= 0.01 ? quote.price : null"), 'the ask sends a price only when it is a cent or more, the test the wait uses');
});

// ── C. A failed Activity read keeps the report row ─────────────────────────

Deno.test('C. Activity: failed keeps the Claims report row at the top with the existing line and Try again under it (source guard)', () => {
  const list = code('components/game/ActivityList.tsx');
  const row = list.indexOf('activity-claims-report');
  const failed = list.indexOf("state === 'failed' ? <LoadFailed line={CLAIM_COPY.activityLoadFailed} onRetry={onRetry} />");
  assert(row > 0 && failed > row, 'the row first, the failure under it');
  assert(!list.includes("if (state === 'failed')"), 'no early return');
  assert(list.includes("state === 'some' ? groupActivity(activity.rows, zone) : []"), 'no stale rows under the failure');
  assert(list.includes("{state === 'some' ? (") && list.includes("!activity.hasMore && state === 'some'"), 'no foot or credit under the failure');
  const league = code('app/(tabs)/league.tsx');
  assert(league.includes('<ActivityList activity={activity} onRetry={retry} />') && !league.includes("activityState(activity) === 'failed'"), 'the screen no longer swaps the list for the failure');
});

// ── D. The waiver order is read again on focus ──────────────────────────────

Deno.test('D. coming back to Stocks reads the claims AND moves the waiver-order key (source guard)', () => {
  const src = code('components/stocks/StocksScreen.tsx');
  assert(src.includes('useFocusEffect(rereadClaims);'));
  const at = src.indexOf('const rereadClaims = useCallback(() => {');
  assert(at > 0);
  const body = src.slice(at, src.indexOf('}, [reloadClaims]);', at));
  assert(body.includes('reloadClaims();') && body.includes('setClaimsReads((n) => n + 1);'));
  assert(src.indexOf('const [claimsReads, setClaimsReads]') < at, 'the key is declared before the effect that moves it');
});

// ── E. A refused write's re-read reconciles ─────────────────────────────────

const rows = (...s: [string, number][]) => s.map(([symbol, claim_order]) => ({ symbol, sell_symbol: null, run_date: '2026-11-23', claim_order }));

function refusingIo(reason: string) {
  let reading = true;
  const refuse = () => Promise.resolve({ data: { ok: false, reason }, error: null });
  const io: ClaimsIo = {
    read: () => (reading ? Promise.resolve({ data: rows(['A', 1], ['B', 2]), error: null }) : Promise.resolve({ data: null, error: { message: 'x' } })),
    place: refuse,
    cancel: refuse,
    setOrder: refuse,
  };
  return { io, setReading: (v: boolean) => { reading = v; } };
}

Deno.test('E. already_claimed whose re-read fails twice leaves the list stale, and the next load puts it right', async () => {
  const t = refusingIo('already_claimed');
  const store = createClaimsStore(t.io);
  await store.load('L');
  t.setReading(false);
  assertEquals(await store.place('L', 'B', null), { ok: false, line: null }, 'the composer closes on it');
  assertEquals(store.peek('L').stale, true, 'the old list is flagged, not trusted');
  t.setReading(true);
  await store.load('L');
  assertEquals(store.peek('L').stale, false);
  assertEquals(store.peek('L').claims.map((c) => c.symbol), ['A', 'B']);
});

Deno.test('E. a refused cancel and a refused reorder reconcile the same way; one failed read is retried at once', async () => {
  for (const [reason, run] of [
    ['claim_locked', (s: ReturnType<typeof createClaimsStore>) => s.cancel('L', 'A')],
    ['claims_changed', (s: ReturnType<typeof createClaimsStore>) => s.reorder('L', ['B', 'A'])],
  ] as const) {
    const t = refusingIo(reason);
    const store = createClaimsStore(t.io);
    await store.load('L');
    t.setReading(false);
    assertEquals(await run(store), false, reason);
    assertEquals(store.peek('L').stale, true, reason);
  }
  // One failed read, then it answers: no stale flag.
  let calls = 0;
  const io: ClaimsIo = {
    read: () => (++calls === 2 ? Promise.resolve({ data: null, error: { message: 'x' } }) : Promise.resolve({ data: rows(['A', 1]), error: null })),
    place: () => Promise.resolve({ data: { ok: false, reason: 'already_claimed' }, error: null }),
    cancel: () => Promise.resolve({ data: { ok: true }, error: null }),
    setOrder: () => Promise.resolve({ data: { ok: true }, error: null }),
  };
  const store = createClaimsStore(io);
  await store.load('L');
  await store.place('L', 'A', null);
  assertEquals(store.peek('L').stale, false, 'the second try read it');
});

Deno.test('E. the refusal paths use reconcile, not a bare read (source guard)', () => {
  const src = code('lib/claims/claimsStore.ts');
  assertEquals(src.split('if (refusal.reload) await reconcile(leagueId);').length - 1, 3);
  assert(!src.includes('if (refusal.reload) await read(leagueId);'));
});

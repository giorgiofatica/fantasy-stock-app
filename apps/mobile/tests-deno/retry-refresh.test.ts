/**
 * "Try again" waits in `refreshing` until the sheet's facts have re-loaded. The Orchestrator's question (2026-12-17): if the reload FAILS, does the
 * review spin for ever? What these tests pin, so the answer is a fact and not a reading of the code:
 *   1. `refreshing` has exactly ONE exit, REFRESHED (and the two resets: GATE_CLOSED, RESET). A failed reload sends none of them.
 *   2. Both places that fire REFRESHED do it only when the reload came back READY.
 *   3. So a failed reload cannot reach REFRESHED, and what the user SEES is decided by render order: `data.status === 'error'` returns the
 *      stock-load failure screen (with its own Try again, which re-reads and then fires REFRESHED) BEFORE the confirm step or the review draws.
 *      No spinning button is on screen; the review is replaced, and it comes back when the reload succeeds.
 *
 *   cd apps/mobile/tests-deno && deno test --frozen --allow-read --allow-env --allow-sys --allow-run retry-refresh.test.ts
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { reviewReducer, type ReviewEvent, type ReviewState } from '../lib/money/reviewMachine.ts';
import { SOURCES } from './sourceManifest.generated.ts';

const code = (f: string) => SOURCES[f].replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
const REFRESHING: ReviewState = { kind: 'refreshing' };

Deno.test('refreshing: only REFRESHED leaves it (and the two resets); every other event keeps it where it is', () => {
  const stays: ReviewEvent[] = [
    { type: 'SUBMIT' },
    { type: 'RETRY' },
    { type: 'OUTCOME', outcome: { kind: 'network' }, zone: 'America/Los_Angeles' },
  ];
  for (const e of stays) assertEquals(reviewReducer(REFRESHING, e), REFRESHING, e.type);
  assertEquals(reviewReducer(REFRESHING, { type: 'REFRESHED' }), { kind: 'ready' });
  assertEquals(reviewReducer(REFRESHING, { type: 'RESET' }), { kind: 'ready' });
  assertEquals(reviewReducer(REFRESHING, { type: 'GATE_CLOSED', opensLabel: null }).kind, 'closed');
});

Deno.test('both callers fire REFRESHED only when the reload came back ready', () => {
  const src = code('components/money/StockSheetBody.tsx');
  const guards = [...src.matchAll(/trade\.state\.kind !== 'refreshing'[^\n]*data\.status !== 'ready'\) return;/g)];
  assertEquals(guards.length, 2, 'the plain review and the swap confirm step each wait for a ready reload');
});

Deno.test('a failed reload shows the stock-load failure screen, drawn BEFORE the plain review (so no spinner is on screen); only a swap that went through keeps its confirm step above it', () => {
  const src = code('components/money/StockSheetBody.tsx');
  const failure = src.indexOf("if ((data.status === 'error' || !data.facts) && !keptConfirm) {");
  const review = src.indexOf('if (open) {');
  assert(failure > 0 && review > failure, 'the failure screen returns before the plain review');
  assert(/onRetry=\{data\.refresh\}/.test(src.slice(failure, failure + 600)), 'and its Try again re-reads the facts, which fires REFRESHED once they are ready');
  // the one exception is the swap's own outcome (swapPlan.keepsConfirm: only from the submit on, with the deal as it was)
  assert(src.includes("const keptConfirm = keepsConfirm({ stage: swap?.stage ?? null, stateKind: trade.state.kind, frozen: frozenDeal.current, dataFailed: data.status === 'error' });"));
});

/**
 * When the sell-to-buy list opens, what is left over, and where each refusal lands (plan 2026-12-17, steps 2, 4, 6, 8).
 * Run with: cd apps/mobile/tests-deno && deno test .
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { SOURCES } from './sourceManifest.generated.ts';
import { closeStep, leftoverCash, listDecision, refusalLanding, refusalSubject, type ListInput } from '../lib/money/swapPlan.ts';
import { refusalCopy } from '../lib/money/refusals.ts';
import { reviewReducer, initialReview } from '../lib/money/reviewMachine.ts';
import { reviewPresentation } from '../lib/money/reviewPresentation.ts';

const FREE: ListInput = { stakeMode: 'budget_cap', mode: 'open', rosterFull: false, price: 100, budgetLeft: 500, noProceeds: false, ownedByOther: false, held: false, notDraftable: false, waiting: false };
const dec = (o: Partial<ListInput>) => listDecision({ ...FREE, ...o });

Deno.test('listDecision: a stock that is owned, held, outside the list, unpriced or waiting keeps today\'s behaviour, checked FIRST', () => {
  for (const o of [{ ownedByOther: true }, { held: true }, { notDraftable: true }, { price: null }, { waiting: true }]) {
    assertEquals(dec({ ...o, rosterFull: true }), 'no', JSON.stringify(o));
    assertEquals(dec({ ...o, stakeMode: 'fixed_notional', noProceeds: true }), 'no', JSON.stringify(o));
  }
  assertEquals(dec({ price: NaN, rosterFull: true }), 'no');
});

Deno.test('listDecision, Equal stakes: opens exactly when no sale\'s cash is free', () => {
  assertEquals(dec({ stakeMode: 'fixed_notional', noProceeds: true }), 'list');
  assertEquals(dec({ stakeMode: 'fixed_notional', noProceeds: false }), 'no');
});

Deno.test('listDecision, Budget: every slot held, or the live price is over what is left', () => {
  assertEquals(dec({ rosterFull: true }), 'list');
  assertEquals(dec({ price: 500.01 }), 'list');
  assertEquals(dec({ price: 500 }), 'no');
  assertEquals(dec({ price: 500 + 1e-10 }), 'no'); // the same cent of float slack as stockSheetModel
  assertEquals(dec({}), 'no');
});

Deno.test('listDecision, Budget with price or category slots: the slots need the one preview unless the money already says list', () => {
  assertEquals(dec({ mode: 'gated' }), 'ask');
  assertEquals(dec({ mode: 'gated', price: 900 }), 'list');
  assertEquals(dec({ mode: 'gated', rosterFull: true }), 'list');
});

Deno.test('listDecision, Price tiers: every slot held opens at once; otherwise the preview\'s would_fill decides', () => {
  assertEquals(dec({ stakeMode: 'price_tiers', mode: 'gated', rosterFull: true }), 'list');
  assertEquals(dec({ stakeMode: 'price_tiers', mode: 'gated', rosterFull: false }), 'ask');
});

Deno.test('listDecision: a league the app does not know never opens a list', () => {
  assertEquals(dec({ stakeMode: null }), 'no');
  assertEquals(dec({ stakeMode: 'mystery', rosterFull: true }), 'no');
});

Deno.test('leftoverCash: Equal stakes never; others only at a cent or more; nothing when the buy costs more', () => {
  assertEquals(leftoverCash({ stakeMode: 'fixed_notional', saleAmount: 593.06, buyAmount: 593.06 }), null);
  assertEquals(leftoverCash({ stakeMode: 'fixed_notional', saleAmount: 900, buyAmount: 10 }), null);
  assertEquals(leftoverCash({ stakeMode: 'budget_cap', saleAmount: 239.38, buyAmount: 160 }), 79.38);
  assertEquals(leftoverCash({ stakeMode: 'price_tiers', saleAmount: 16.33, buyAmount: 11.27 }), 5.06);
  assertEquals(leftoverCash({ stakeMode: 'budget_cap', saleAmount: 100.01, buyAmount: 100 }), 0.01);
  assertEquals(leftoverCash({ stakeMode: 'budget_cap', saleAmount: 100, buyAmount: 100 }), null);
  assertEquals(leftoverCash({ stakeMode: 'budget_cap', saleAmount: 148.1, buyAmount: 160 }), null);
  assertEquals(leftoverCash({ stakeMode: 'budget_cap', saleAmount: 0.3, buyAmount: 0.1 }), 0.2); // float: 0.3 - 0.1 is 0.19999999999999998
});

Deno.test('refusalLanding: where each refusal of a swap lands', () => {
  assertEquals(refusalLanding('over_budget'), 'list_moved');
  assertEquals(refusalLanding('no_eligible_slot'), 'list_rebuild');
  for (const r of ['symbol_owned', 'claims_processing', 'no_price', 'not_owned', 'no_live_price', 'invalid_price', 'trade_conflict', 'rate_limited', 'not_draftable']) {
    assertEquals(refusalLanding(r), 'confirm', r);
  }
});

Deno.test('refusalSubject: no_price names the stock the SERVER named; not_owned names the stock being SOLD; the rest name the buy', () => {
  const ctx = { buy: 'TEO', sell: 'TEM' };
  assertEquals(refusalSubject('no_price', { ...ctx, serverSymbol: 'TEM' }), 'TEM');
  assertEquals(refusalSubject('no_price', { ...ctx, serverSymbol: 'TEO' }), 'TEO');
  assertEquals(refusalSubject('no_price', ctx), 'TEO');
  assertEquals(refusalSubject('not_owned', ctx), 'TEM');
  assertEquals(refusalSubject('symbol_owned', ctx), 'TEO');
});

// The tap, through the real reducer and the real presentation, for each refusal that lands on the confirm step (plan step 6, "Done means").
function confirmRefusal(reason: string, serverSymbol?: string) {
  const submitting = reviewReducer(initialReview, { type: 'SUBMIT' });
  const state = reviewReducer(submitting, { type: 'OUTCOME', zone: 'America/New_York', outcome: { kind: 'refused', reason, ...(serverSymbol ? { symbol: serverSymbol } : {}) } });
  const subject = refusalSubject(reason, { buy: 'TEO', sell: 'TEM', serverSymbol });
  const p = reviewPresentation(state, { buttonLabel: 'Sell TEM, buy TEO', buttonRole: 'buy' }, { title: 'Bought TEO', symbol: subject, ownerName: 'SavvyCondor997' });
  return { state, p, after: reviewReducer(state, { type: 'RETRY' }) };
}

Deno.test('confirm refusals: symbol_owned says who owns TEO and offers Pick another stock (no retry)', () => {
  const { p, state, after } = confirmRefusal('symbol_owned');
  assertEquals(p.message, 'SavvyCondor997 already owns TEO.');
  assertEquals(p.footer, 'pick_stock');
  assertEquals(after, state);
});

Deno.test('confirm refusals: claims_processing says the October words and Try again, and the tap leaves the refused state', () => {
  const { p, after } = confirmRefusal('claims_processing');
  assertEquals(p.message, 'Claims are being processed. Try again in a minute.');
  assertEquals(p.footer, 'try_again');
  assertEquals(after.kind, 'refreshing');
});

Deno.test('confirm refusals: no_price names the stock the server named, with Try again that works', () => {
  const sellSide = confirmRefusal('no_price', 'TEM');
  assertEquals(sellSide.p.message, "We can't price TEM right now. Try again shortly.");
  assertEquals(sellSide.p.footer, 'try_again');
  assertEquals(sellSide.after.kind, 'refreshing');
  assertEquals(confirmRefusal('no_price', 'TEO').p.message, "We can't price TEO right now. Try again shortly.");
});

Deno.test('confirm refusals: not_owned names the stock being sold, and offers no button (the ledger reloads)', () => {
  const { p } = confirmRefusal('not_owned');
  assertEquals(p.message, "You don't hold TEM anymore.");
  assertEquals(p.footer, null);
});

Deno.test('refusalCopy words used on the confirm step are the approved ones', () => {
  assertEquals(refusalCopy('claims_processing', {}).message, 'Claims are being processed. Try again in a minute.');
  assertEquals(refusalCopy('symbol_owned', { symbol: 'TEO', ownerName: 'SavvyCondor997' }).message, 'SavvyCondor997 already owns TEO.');
});

Deno.test('closeStep: a swap in flight waits for its answer; otherwise the open sheet becomes the claim sheet when a claim can be made', () => {
  const live = { gateOpen: false, inFlight: false, claimOffered: true, done: false };
  assertEquals(closeStep(live), 'to_claim');
  assertEquals(closeStep({ ...live, inFlight: true }), 'wait');
  assertEquals(closeStep({ ...live, gateOpen: true }), 'stay');
  assertEquals(closeStep({ ...live, claimOffered: false }), 'closed_state'); // no next open known, season over: today's closed state
  assertEquals(closeStep({ ...live, done: true }), 'stay'); // a trade that went through stays done
});

import { excludeRefused, firstPickable, noLivePrice } from '../lib/money/swapPlan.ts';
import type { EligibleResult } from '../lib/claims/composer.ts';

const ready = (...syms: string[]): EligibleResult => ({ kind: 'ready', options: syms.map((symbol) => ({ kind: 'sale' as const, symbol, quantity: 1 })), note: null });

Deno.test('excludeRefused: the stock just refused leaves the list even if the phone\'s own price says it covers', () => {
  const r = excludeRefused(ready('AMZN', 'ORCL', 'MS'), new Set(['ORCL']), 'cover');
  assertEquals(r.kind === 'ready' && r.options.map((o) => o.symbol), ['AMZN', 'MS']);
});

Deno.test('excludeRefused: when nothing is left the verdict is "nothing" with the league\'s words (cover for budget, room for slots)', () => {
  assertEquals(excludeRefused(ready('ORCL'), new Set(['ORCL']), 'cover'), { kind: 'nothing', why: 'cover' });
  assertEquals(excludeRefused(ready('KEP'), new Set(['KEP']), 'room'), { kind: 'nothing', why: 'room' });
});

Deno.test('excludeRefused: nothing refused, or any other verdict, is left alone', () => {
  const r = ready('AMZN');
  assertEquals(excludeRefused(r, new Set(), 'cover'), r);
  assertEquals(excludeRefused({ kind: 'direct' }, new Set(['X']), 'cover'), { kind: 'direct' });
  assertEquals(excludeRefused({ kind: 'unavailable' }, new Set(['X']), 'cover'), { kind: 'unavailable' });
});

Deno.test('noLivePrice: a read that came back with no price is a missing price; one still loading is NOT', () => {
  assertEquals(noLivePrice(undefined), false);
  assertEquals(noLivePrice({ status: 'ready', price: 12.5 }), false);
  assertEquals(noLivePrice({ status: 'ready', price: null }), true);
  assertEquals(noLivePrice({ status: 'ready', price: 0 }), true);
  assertEquals(noLivePrice({ status: 'ready', price: NaN }), true);
});

Deno.test('firstPickable: nothing is picked for you unless ONE stock can be sold, and never a holding with no live price', () => {
  const opts = [{ kind: 'sale' as const, symbol: 'AMZN', quantity: 1 }, { kind: 'sale' as const, symbol: 'HIMS', quantity: 1 }];
  assertEquals(firstPickable(opts, new Set()), null);
  assertEquals(firstPickable([opts[0]], new Set()), opts[0]);
  assertEquals(firstPickable([opts[0]], new Set(['AMZN'])), null);
  assertEquals(firstPickable(opts, new Set(['HIMS'])), opts[0], 'one left that can be sold: it is the lone choice');
});

Deno.test('listDecision: slots that could not be read never open a list (today\'s behaviour, nothing guessed)', () => {
  assertEquals(dec({ mode: 'unknown', rosterFull: true }), 'no');
  assertEquals(dec({ stakeMode: 'price_tiers', mode: 'unknown', rosterFull: true }), 'no');
});

Deno.test('the review machine\'s done state carries a swap\'s sale beside the buy, so Done shows both rows\' fills in ONE render', () => {
  const submitting = reviewReducer(initialReview, { type: 'SUBMIT' });
  const done = reviewReducer(submitting, { type: 'OUTCOME', zone: 'America/New_York', outcome: { kind: 'ok', trade: { id: 'b' }, sale: { id: 's' } } });
  assertEquals(done, { kind: 'done', trade: { id: 'b' }, sale: { id: 's' } });
  const plain = reviewReducer(submitting, { type: 'OUTCOME', zone: 'America/New_York', outcome: { kind: 'ok', trade: { id: 'b' } } });
  assertEquals(plain, { kind: 'done', trade: { id: 'b' } });
  assertEquals('sale' in plain, false);
});

// ── The list drawn from the first frame must be able to START the flow (found on the simulator: Review did nothing) ──
import { firstFrameList, type FirstFrameInput } from '../lib/money/swapPlan.ts';

const FF: FirstFrameInput = { wantsBuy: true, claiming: false, started: false, decided: false, ledgerReady: true, rosterFull: true, slotsRead: true, data: 'loading', list: 'no' };

Deno.test('first frame: every slot held and the facts still loading: the list is drawn, waiting', () => {
  assertEquals(firstFrameList(FF), 'show');
});

Deno.test('first frame: the facts arrive and the list is still the answer: the flow STARTS (so Pick and Review act on state)', () => {
  assertEquals(firstFrameList({ ...FF, data: 'ready', list: 'list' }), 'start');
});

Deno.test('first frame: the facts arrive and the answer is not a list (a free slot, "ask", "no"): today\'s path takes over', () => {
  for (const list of ['no', 'ask'] as const) assertEquals(firstFrameList({ ...FF, data: 'ready', list }), 'none', list);
});

Deno.test('first frame: a failed read leaves the list behind, so the stock\'s own failure screen shows and nothing waits for ever', () => {
  assertEquals(firstFrameList({ ...FF, data: 'error' }), 'none');
});

Deno.test('first frame: not for a claim, once started or decided, an unknown roster, an unread slot mode, or a non-buy entry', () => {
  for (const off of [{ wantsBuy: false }, { claiming: true }, { started: true }, { decided: true }, { ledgerReady: false }, { rosterFull: false }, { slotsRead: false }]) {
    assertEquals(firstFrameList({ ...FF, ...off }), 'none', JSON.stringify(off));
  }
});

// ── Fault 1: Done must survive the ledger refresh that a real swap triggers ────────────────────────────────────────
import { confirmView, dealToShow, keepsConfirm, marketClosedFacts } from '../lib/money/swapPlan.ts';

Deno.test('dealToShow: before the submit the live deal; from the submit on the deal AS IT WAS, even once the ledger no longer has the sold stock', () => {
  const frozen = { id: 'as-submitted' };
  const live = { id: 'live' };
  assertEquals(dealToShow({ frozen, live, stateKind: 'ready' }), live);
  for (const stateKind of ['submitting', 'done', 'refused', 'unconfirmed', 'unavailable', 'refreshing', 'closed']) {
    assertEquals(dealToShow({ frozen, live: null, stateKind }), frozen, `${stateKind}: the live deal is gone (the sold stock left the ledger), the frozen one stays`);
  }
  assertEquals(dealToShow({ frozen: null, live, stateKind: 'done' }), live, 'nothing frozen yet: whatever is live');
  assertEquals(dealToShow({ frozen: null, live: null, stateKind: 'ready' }), null);
});

// ── Fault 6: no way on when the estimate cannot be made ────────────────────────────────────────────────────────────
const READY_Q = { status: 'ready' as const, price: 50 };
Deno.test('confirmView: a deal is shown; a missing one waits only while a price is still loading, otherwise back to the list', () => {
  const base = { hasDeal: false, held: true, sellQuote: READY_Q, buyPrice: 10 as number | null, dataReady: true };
  assertEquals(confirmView({ ...base, hasDeal: true }), 'show');
  assertEquals(confirmView({ ...base, sellQuote: undefined }), 'wait', 'the sale price has not been asked for yet');
  assertEquals(confirmView({ ...base, sellQuote: { status: 'loading' } as never }), 'wait');
  assertEquals(confirmView({ ...base, dataReady: false }), 'wait', 'the stock is still loading');
  assertEquals(confirmView({ ...base, sellQuote: { status: 'ready', price: null } }), 'back', 'the held stock has no live price: the list dims it');
  assertEquals(confirmView({ ...base, buyPrice: null }), 'back', 'the stock being bought has no price');
  assertEquals(confirmView({ ...base, held: false }), 'back', 'the holding is gone');
});

// ── Fault 3: the server's market_closed counts as closed before the phone's own clock says so ─────────────────────
Deno.test('marketClosedFacts: the phone closed, or the server said market_closed (with the next open it sent when the phone has none)', () => {
  assertEquals(marketClosedFacts({ phoneClosed: true, phoneNextOpen: 'A', serverClosed: false, serverNextOpen: null }), { marketClosed: true, nextOpenAt: 'A' });
  assertEquals(marketClosedFacts({ phoneClosed: false, phoneNextOpen: null, serverClosed: true, serverNextOpen: 'S' }), { marketClosed: true, nextOpenAt: 'S' });
  assertEquals(marketClosedFacts({ phoneClosed: false, phoneNextOpen: 'A', serverClosed: true, serverNextOpen: 'S' }), { marketClosed: true, nextOpenAt: 'A' }, 'the phone\'s own open time wins when it has one');
  assertEquals(marketClosedFacts({ phoneClosed: false, phoneNextOpen: 'A', serverClosed: false, serverNextOpen: 'S' }), { marketClosed: false, nextOpenAt: 'A' });
  assertEquals(marketClosedFacts({ phoneClosed: false, phoneNextOpen: null, serverClosed: true, serverNextOpen: null }), { marketClosed: true, nextOpenAt: null }, 'no open time anywhere: still closed, but no claim can be offered');
});

Deno.test('a market_closed answer keeps the server\'s next open in the closed state (the claim offer needs it when the phone has none)', () => {
  const sent = reviewReducer({ kind: 'submitting' }, { type: 'OUTCOME', outcome: { kind: 'refused', reason: 'market_closed', nextOpenAt: '2026-12-18T14:30:00Z' }, zone: 'America/Los_Angeles' });
  assertEquals(sent.kind, 'closed');
  assertEquals((sent as { nextOpenAt?: string | null }).nextOpenAt, '2026-12-18T14:30:00Z');
  const none = reviewReducer({ kind: 'submitting' }, { type: 'OUTCOME', outcome: { kind: 'refused', reason: 'market_closed' }, zone: 'America/Los_Angeles' });
  assertEquals((none as { nextOpenAt?: string | null }).nextOpenAt ?? null, null);
});

// ── Fault 2: every message the presentation returns is drawn, as the plain review does ─────────────────────────────
import { confirmMessage } from '../lib/money/swapPlan.ts';
import type { ReviewState } from '../lib/money/reviewMachine.ts';

Deno.test('confirmMessage: EVERY state whose presentation has words gets them drawn on the confirm step (unconfirmed and unavailable are plain text, not warn)', () => {
  const states: ReviewState[] = [
    { kind: 'unconfirmed' },
    { kind: 'unavailable' },
    { kind: 'closed', opensLabel: 'Mon 6:30 AM PT' },
    { kind: 'refused', reason: 'trade_conflict', retryable: true },
    { kind: 'refused', reason: 'symbol_owned', retryable: false },
    { kind: 'refused', reason: 'not_owned', retryable: false },
    { kind: 'refused', reason: 'no_price', retryable: false },
  ];
  for (const state of states) {
    const p = reviewPresentation(state, { buttonLabel: 'Sell A, buy B', buttonRole: 'buy' }, { title: 'Bought B', symbol: 'B' });
    if (!p.message) continue;
    const shown = confirmMessage(p, false);
    assertEquals(shown?.text, p.message, `${state.kind}: ${p.message}`);
    assertEquals(shown?.tone, p.messageTone);
  }
  const unconfirmed = reviewPresentation({ kind: 'unconfirmed' }, { buttonLabel: 'x' }, { title: 't', symbol: 'B' });
  assertEquals(unconfirmed.messageTone, 'text');
  assertEquals(confirmMessage(unconfirmed, false)?.text, "We couldn't confirm the trade. Check your history before trying again.");
});

Deno.test('SwapConfirm draws what confirmMessage returns, in both tones (it used to draw only the warn ones: a dropped connection showed two rows, no button, no words)', () => {
  const src = SOURCES['components/money/SwapConfirm.tsx'].replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  assert(src.includes('confirmMessage(p, done)'), 'it asks confirmMessage');
  assert(src.includes("shown.tone === 'warn'"), 'and draws warn as the panel');
  assert(!/p\.message && !done && p\.messageTone === 'warn'/.test(src), 'no longer only the warn ones');
});

Deno.test('confirmMessage: nothing once the swap is done, and nothing when there are no words', () => {
  assertEquals(confirmMessage({ message: 'x', messageTone: 'warn' }, true), null);
  assertEquals(confirmMessage({ message: null, messageTone: 'text' }, false), null);
});

Deno.test('the stock sheet reads the capture seam\'s closed market the way the Stocks rows do (its fixture next open is in the past, so the gate calls it stale)', () => {
  const src = SOURCES['components/money/StockSheetBody.tsx'].replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  assert(src.includes("phoneClosed: (SEAM_ON && SEAM_MARKET_CLOSED) || (!gate.open && gate.reason === 'closed' && !gate.stale),"));
});

Deno.test('keepsConfirm: from the submit on, a swap that WENT THROUGH is never replaced by the stock load\'s loading or failure screen (the reload after it can fail)', () => {
  const deal = { any: 'deal' };
  for (const stateKind of ['submitting', 'done', 'refused', 'unconfirmed', 'unavailable', 'closed']) {
    assertEquals(keepsConfirm({ stage: 'confirm', stateKind, frozen: deal, dataFailed: true }), true, stateKind);
  }
  assertEquals(keepsConfirm({ stage: 'confirm', stateKind: 'ready', frozen: deal , dataFailed: false }), false, 'before the submit the stock load decides, as today');
  assertEquals(keepsConfirm({ stage: 'confirm', stateKind: 'done', frozen: null , dataFailed: false }), false, 'no deal to draw');
  assertEquals(keepsConfirm({ stage: 'list', stateKind: 'done', frozen: deal , dataFailed: false }), false, 'not on the confirm step');
  assertEquals(keepsConfirm({ stage: null, stateKind: 'done', frozen: deal , dataFailed: false }), false);
});

Deno.test('Done survives BOTH what a real swap does to the sheet: the ledger without the sold stock, and a failed reload (source guard on the two early returns)', () => {
  const src = SOURCES['components/money/StockSheetBody.tsx'].replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  assert(src.includes("if (data.status === 'loading' && !keptConfirm) {"));
  assert(src.includes("if ((data.status === 'error' || !data.facts) && !keptConfirm) {"));
  assert(src.includes("const keptConfirm = keepsConfirm({ stage: swap?.stage ?? null, stateKind: trade.state.kind, frozen: frozenDeal.current, dataFailed: data.status === 'error' });"));
});

Deno.test('keepsConfirm: a Try again whose reload FAILS leaves the confirm step for the failure screen (never a spinner for ever) (PR #745 review)', () => {
  const deal = { any: 'deal' };
  assertEquals(keepsConfirm({ stage: 'confirm', stateKind: 'refreshing', frozen: deal, dataFailed: true }), false, 'the failure screen and its Try again');
  assertEquals(keepsConfirm({ stage: 'confirm', stateKind: 'refreshing', frozen: deal, dataFailed: false }), true, 'while the reload is in flight the step stays (no skeleton flash)');
  assertEquals(keepsConfirm({ stage: 'confirm', stateKind: 'done', frozen: deal, dataFailed: true }), true, 'a swap that went through still keeps Done');
});

Deno.test('the held stocks are asked for live prices only while a swap is open (PR #745 review, source guard)', () => {
  const src = SOURCES['components/money/StockSheetBody.tsx'].replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  assert(src.includes('const swapPrices = useLiveSheetPrices(swap !== null ? heldList.map((h) => h.symbol) : [], swap !== null);'));
});

Deno.test('"Market closed. Claim {S}." only when a stock was picked; with nothing picked the claim sheet keeps its own statement (PR #745 review, source guard)', () => {
  const src = SOURCES['components/money/StockSheetBody.tsx'].replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  assert(src.includes('setCarry({ pick: swap.pick, closed: swap.pick !== null });'));
});

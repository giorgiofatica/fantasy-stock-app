/**
 * When the sell-to-buy list opens, what is left over, and where each refusal lands (plan 2026-12-17, steps 2, 4, 6, 8).
 * Run with: cd apps/mobile/tests-deno && deno test .
 */
import { assertEquals } from 'jsr:@std/assert';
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

/**
 * Claims, the app side (plan docs/plans/2026-11-18-stocks-tab.md part 3, workstream 7): the pure rules.
 *
 *   cd apps/mobile/tests-deno && deno test .
 *
 * Covers the order and its one write, the refusals, what can pay for a claim (the G1 seam's contract, and one sale for two claims), the
 * composer's gate, and the rule that nothing is ever said about a claim that did not fill.
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { statusLine, watchRowHasPlus } from '../lib/stocks/watchlist.ts';
import { normalizeOpenOptions, shouldStartClaim } from '../lib/money/stockSheetApi.ts';
import { applyOrder, claimLocked, claimedLine, claimOn, dragTarget, fillLabel, moveItem, myWaiverPlace, parsePendingClaims, parseWaiverOrder, removeClaim, weekdayOfDate, type PendingClaim } from '../lib/claims/claims.ts';
import { TOO_MANY_TRIES_WAIT } from '../lib/tooManyTries.ts';
import { claimMode, composerGate, defaultFunding, eligibleSales, fundingKey, isClaimTime, offersClaim, sellSymbolOf, type EligibleInput } from '../lib/claims/composer.ts';
import { SOURCES } from './sourceManifest.generated.ts';
import { parseClaimReply, placeRefusal, writeRefusal } from '../lib/claims/refusals.ts';
import { createClaimsStore, type ClaimsIo } from '../lib/claims/claimsStore.ts';
import { CLAIM_COPY, CLAIM_COPY_PENDING } from '../lib/claims/copy.ts';
import { COPY } from '../lib/money/moneyCopy.ts';

const claim = (symbol: string, order: number, sellSymbol: string | null = null): PendingClaim => ({ symbol, sellSymbol, runDate: '2026-11-23', order });
const rows = (...s: [string, string | null, number][]) => s.map(([symbol, sell_symbol, claim_order]) => ({ symbol, sell_symbol, run_date: '2026-11-23', claim_order }));

// The third argument is the market row (trading_window_status); under regular hours its trading day is the opening's Eastern date.
const EARLY = new Date(0); // before every opening
const nx = (iso: string) => ({ next_open_at: iso, next_trading_day: new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }) });

Deno.test('pending claims: in the manager order, and an unreadable reply is a failed read, never "none pending"', () => {
  assertEquals(parsePendingClaims(rows(['shop', 'dis', 2], ['AMGN', null, 1]))?.map((c) => [c.symbol, c.sellSymbol, c.order]), [['AMGN', null, 1], ['SHOP', 'DIS', 2]]);
  assertEquals(parsePendingClaims([]), []);
  assertEquals(parsePendingClaims(null), null);
  assertEquals(parsePendingClaims([{ symbol: 'X' }]), null);
  assertEquals(claimOn([claim('AMGN', 1)], 'amgn')?.symbol, 'AMGN');
  assertEquals(claimOn([claim('AMGN', 1)], 'SHOP'), null);
});

Deno.test('the order: move, apply the whole list, and cancel closes the gap', () => {
  assertEquals(moveItem(['a', 'b', 'c'], 2, 0), ['c', 'a', 'b']);
  assertEquals(moveItem(['a', 'b', 'c'], 0, 9), ['b', 'c', 'a']);
  assertEquals(moveItem(['a', 'b'], 5, 0), ['a', 'b']);
  const list = [claim('A', 1), claim('B', 2), claim('C', 3)];
  assertEquals(applyOrder(list, ['C', 'A', 'B'])?.map((c) => [c.symbol, c.order]), [['C', 1], ['A', 2], ['B', 3]]);
  assertEquals(applyOrder(list, ['C', 'A']), null, 'a partial order is never written');
  assertEquals(applyOrder(list, ['C', 'C', 'A']), null);
  assertEquals(applyOrder(list, ['C', 'A', 'Z']), null);
  assertEquals(removeClaim(list, 'b').map((c) => [c.symbol, c.order]), [['A', 1], ['C', 2]]);
});

Deno.test('a drag lands on the row it has half passed', () => {
  const h = [60, 60, 60];
  assertEquals(dragTarget(0, 20, h), 0);
  assertEquals(dragTarget(0, 31, h), 1);
  assertEquals(dragTarget(0, 95, h), 2);
  assertEquals(dragTarget(0, 900, h), 2);
  assertEquals(dragTarget(2, -31, h), 1);
  assertEquals(dragTarget(2, -900, h), 0);
});

Deno.test('when it fills: the calendar open for the run date, else the next open on that date, else no time at all', () => {
  const cal = [{ sessionDate: '2026-11-23', openEt: '09:30:00', closeEt: '16:00:00' }];
  assertEquals(fillLabel('2026-11-23', cal, null, 'America/New_York', EARLY), 'Mon 9:30 AM ET');
  assertEquals(fillLabel('2026-11-23', [], nx('2026-11-23T14:30:00Z'), 'America/New_York', EARLY), 'Mon 9:30 AM ET');
  assertEquals(fillLabel('2026-11-23', [], nx('2026-11-24T14:30:00Z'), 'America/New_York', EARLY), null, 'another day is never borrowed');
  assertEquals(fillLabel('2026-11-23', [], null, 'America/New_York', EARLY), null);
  assertEquals(weekdayOfDate('2026-11-20'), 'Friday');
  assertEquals(weekdayOfDate('nope'), null);
});

Deno.test('a claim\'s fill time comes from the server\'s run instant, never a typed time: a non-9:30 open renders as it is (a late open, a half day, EST and EDT)', () => {
  // The run instant (next_open_at on the market row) wins when it falls on the run date.
  assertEquals(fillLabel('2026-12-07', [], nx('2026-12-07T15:00:00Z'), 'America/New_York', EARLY), 'Mon 10:00 AM ET', 'EST: 15:00Z is 10:00 AM');
  assertEquals(fillLabel('2026-12-07', [], nx('2026-12-07T14:45:00Z'), 'America/New_York', EARLY), 'Mon 9:45 AM ET');
  assertEquals(fillLabel('2026-06-08', [], nx('2026-06-08T13:30:00Z'), 'America/New_York', EARLY), 'Mon 9:30 AM ET', 'EDT: 13:30Z is 9:30 AM');
  assertEquals(fillLabel('2026-06-08', [], nx('2026-06-08T17:00:00Z'), 'America/New_York', EARLY), 'Mon 1:00 PM ET', 'a PM open');
  // It beats a calendar row that says otherwise (the server's instant is the truth the run uses).
  assertEquals(fillLabel('2026-12-07', [{ sessionDate: '2026-12-07', openEt: '09:30:00', closeEt: '16:00:00' }], nx('2026-12-07T15:00:00Z'), 'America/New_York', EARLY), 'Mon 10:00 AM ET');
  // No instant on that date (the market is open now, next open is tomorrow): the calendar's open for the date, whatever it is.
  assertEquals(fillLabel('2026-12-07', [{ sessionDate: '2026-12-07', openEt: '10:00:00', closeEt: '13:00:00' }], nx('2026-12-08T14:30:00Z'), 'America/New_York', EARLY), 'Mon 10:00 AM ET');
  assertEquals(fillLabel('2026-12-07', [{ sessionDate: '2026-12-07', openEt: '00:30:00', closeEt: '13:00:00' }], null, 'America/New_York', EARLY), 'Mon 12:30 AM ET');
  assertEquals(fillLabel('2026-12-07', [], null, 'America/New_York', EARLY), null, 'nothing names it: no time, never a guess');
  assertEquals(claimedLine({ ...claim('AMGN', 1), runDate: '2026-12-07' }, [], nx('2026-12-07T15:00:00Z'), 'America/New_York', EARLY), 'Claimed · fills Mon 10:00 AM ET');
  // The code carries no fixed time: only comments and fixtures mention one.
  for (const f of ['lib/claims/claims.ts', 'lib/claims/composer.ts', 'lib/claims/useClaimRows.ts', 'components/stocks/ClaimsList.tsx', 'components/money/ClaimComposer.tsx', 'components/stocks/StocksScreen.tsx']) {
    const code = SOURCES[f].replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    assert(!/9:30|09:30|\b930\b/.test(code), `${f} types no fixed time`);
  }
});

Deno.test('the waiver order: my place by rank, and nothing when I am not in it', () => {
  const order = parseWaiverOrder([{ user_id: 'b', position: 2 }, { user_id: 'a', position: 1 }, { user_id: 'c', position: 5 }]);
  assertEquals(myWaiverPlace(order, 'c'), { place: 3, total: 3 });
  assertEquals(myWaiverPlace(order, 'z'), null);
  assertEquals(myWaiverPlace(null, 'a'), null);
  assertEquals(parseWaiverOrder([{ user_id: 'a' }]), null);
});

// ── What can pay (the G1 seam) ─────────────────────────────────────────────

const base: EligibleInput = { mode: 'open', stakeMode: 'budget_cap', holdings: [{ symbol: 'NVDA', quantity: 1 }, { symbol: 'TSLA', quantity: 1 }], rosterFull: false, freedSlotOpen: false };
const shape = (r: ReturnType<typeof eligibleSales>) => (r.kind === 'ready' ? r.options.map((o) => fundingKey(o)) : r.kind === 'nothing' ? `nothing:${r.why}` : r.kind);

Deno.test('claim mode: price tiers and any constrained slot are gated; an unread slot list offers nothing', () => {
  assertEquals(claimMode('price_tiers', []), 'gated');
  assertEquals(claimMode('price_tiers', null), 'gated');
  assertEquals(claimMode('budget_cap', []), 'open');
  assertEquals(claimMode('fixed_notional', [{ priceMin: null, priceMax: null, categoryId: null }]), 'open', 'a Flex slot constrains nothing');
  assertEquals(claimMode('budget_cap', [{ priceMin: null, priceMax: null, categoryId: 'tech' }]), 'gated');
  assertEquals(claimMode('fixed_notional', [{ priceMin: 100, priceMax: null, categoryId: null }]), 'gated');
  assertEquals(claimMode('budget_cap', null), 'unknown');
  assertEquals(claimMode(null, []), 'unknown');
});

Deno.test('G1: a gated or unknown league offers NOTHING, never every holding', () => {
  for (const mode of ['gated', 'unknown'] as const) assertEquals(eligibleSales({ ...base, mode }, 'AMGN'), { kind: 'unavailable' });
  assertEquals(eligibleSales({ ...base, mode: 'gated', fit: { budgetFits: {} } }, 'AMGN'), { kind: 'unavailable' }, 'a fit that does not answer sale_fit is still not an answer');
});

Deno.test('tier and category leagues, once the server answers: a free slot it fits needs NO list; else ONLY the drops sale_fit allows', () => {
  const gated = { ...base, mode: 'gated' as const, stakeMode: 'price_tiers' };
  assertEquals(eligibleSales({ ...gated, fit: { saleFits: { NVDA: false, TSLA: false }, freeSlotFits: true } }, 'AMGN'), { kind: 'direct' });
  assertEquals(shape(eligibleSales({ ...gated, fit: { saleFits: { NVDA: true, TSLA: false }, freeSlotFits: false } }, 'AMGN')), ['sale:NVDA']);
  assertEquals(shape(eligibleSales({ ...gated, fit: { saleFits: null } }, 'AMGN')), ['sale:NVDA', 'sale:TSLA'], 'null: no slots, any drop may pay');
  assertEquals(eligibleSales({ ...gated, fit: { saleFits: { NVDA: false }, freeSlotFits: false } }, 'AMGN'), { kind: 'nothing', why: 'room' });
  assertEquals(eligibleSales({ ...gated, fit: { saleFits: {} } }, 'AMGN'), { kind: 'nothing', why: 'room' }, 'a drop the server did not clear is not offered');
  assertEquals(eligibleSales({ ...gated, mode: 'unknown', fit: { saleFits: { NVDA: true } } }, 'AMGN'), { kind: 'unavailable' });
});

Deno.test('a budget league (Giorgio, "yes, C"): "From your budget" is NEVER a choice; a full roster shows the drops, nothing preselected', () => {
  const full = eligibleSales({ ...base, rosterFull: true }, 'AMGN');
  assertEquals(shape(full), ['sale:NVDA', 'sale:TSLA']);
  assertEquals(full.kind === 'ready' && full.note, null);
  assertEquals(shape(eligibleSales({ ...base, rosterFull: true, holdings: [{ symbol: 'amgn', quantity: 1 }, { symbol: 'X', quantity: 0 }] }, 'AMGN')), 'nothing:empty', 'not the stock itself, not an empty position');
  for (const r of [full, eligibleSales(base, 'AMGN')]) assert(!JSON.stringify(r).includes('budget"'), 'no budget choice anywhere');
});

Deno.test('a budget league with a spot open: it fits (or the server cannot say) = NO list; it does not fit = the drops with one plain line above', () => {
  assertEquals(eligibleSales(base, 'AMGN'), { kind: 'direct' }, 'unknown is never "does not fit": the manager may place it');
  assertEquals(eligibleSales({ ...base, fit: { budgetFits: { budget: true } } }, 'AMGN'), { kind: 'direct' });
  const short = eligibleSales({ ...base, fit: { budgetFits: { budget: false } } }, 'AMGN');
  assertEquals(shape(short), ['sale:NVDA', 'sale:TSLA']);
  assertEquals(short.kind === 'ready' && short.note, 'costs_more');
  assertEquals(eligibleSales({ ...base, holdings: [], fit: { budgetFits: { budget: false } } }, 'AMGN'), { kind: 'nothing', why: 'budget' }, 'nothing to drop and it does not fit: the one place the red words show');
  assertEquals(COPY.costsMoreThanBudget('AMGN'), 'AMGN costs more than your remaining budget.');
});

Deno.test('budget_fit on a drop: false is marked at that drop; every drop and the spot short means nothing can pay', () => {
  const r = eligibleSales({ ...base, rosterFull: true, fit: { budgetFits: { 'sale:NVDA': true, 'sale:TSLA': false } } }, 'AMGN');
  assertEquals(r.kind === 'ready' && r.options.map((o) => o.fits), [true, false]);
  // No single drop covers it: the one line "Selling any one stock won't cover {symbol}." (#call-claims-short = B).
  assertEquals(eligibleSales({ ...base, rosterFull: true, fit: { budgetFits: { 'sale:NVDA': false, 'sale:TSLA': false } } }, 'AMGN'), { kind: 'nothing', why: 'cover' });
  assertEquals(eligibleSales({ ...base, fit: { budgetFits: { budget: false, 'sale:NVDA': false, 'sale:TSLA': false } } }, 'AMGN'), { kind: 'nothing', why: 'cover' });
  assertEquals(COPY.overBudget, "That's more than your remaining budget.");
});

Deno.test('only the drops that cover (#call-claims-short = B): the app\'s rule hides a drop it says falls short; an unknown one stays; none covering is one line', () => {
  const cov = (c: Record<string, boolean>) => ({ ...base, rosterFull: true, coverage: c });
  assertEquals(shape(eligibleSales(cov({ 'sale:NVDA': true, 'sale:TSLA': false }), 'AMGN')), ['sale:NVDA']);
  assertEquals(shape(eligibleSales(cov({ 'sale:TSLA': false }), 'AMGN')), ['sale:NVDA'], 'NVDA has no close: unknown, still offered');
  assertEquals(eligibleSales(cov({ 'sale:NVDA': false, 'sale:TSLA': false }), 'AMGN'), { kind: 'nothing', why: 'cover' });
  // A spot open that does not fit: the covering drops with the plain line; none covering is the one line, never both.
  const open = { ...base, fit: { budgetFits: { budget: false } }, coverage: { 'sale:NVDA': true, 'sale:TSLA': false } };
  const r = eligibleSales(open, 'AMGN');
  assertEquals([shape(r), r.kind === 'ready' && r.note], [['sale:NVDA'], 'costs_more']);
  assertEquals(eligibleSales({ ...open, coverage: { 'sale:NVDA': false, 'sale:TSLA': false } }, 'AMGN'), { kind: 'nothing', why: 'cover' });
  // A claim the spot pays for needs no coverage question at all.
  assertEquals(eligibleSales({ ...base, coverage: { 'sale:NVDA': false } }, 'AMGN'), { kind: 'direct' });
});

Deno.test('the words (Giorgio\'s picks, 2026-12-01): "remaining budget" app-wide, and the three composer lines', () => {
  assertEquals(COPY.costsMoreThanBudget('AMGN'), 'AMGN costs more than your remaining budget.');
  assertEquals(COPY.overBudget, "That's more than your remaining budget.");
  assertEquals(COPY.budgetLeftAfter, 'Remaining budget after');
  assertEquals(COPY.budgetLeftToSpend('$5.00'), '$5.00 of your budget is left to spend.', 'left alone');
  assertEquals(CLAIM_COPY.noDropCovers('AMGN'), "Selling any one stock won't cover AMGN.");
  assertEquals(CLAIM_COPY.dropWontCover('KO', 'AMGN'), "Selling KO won't cover AMGN.");
  assertEquals(CLAIM_COPY.noDropMakesRoom('AMGN'), 'None of your stocks is in a slot AMGN fits.');
});

Deno.test('Equal stakes (fixed_notional): a full roster shows the drops; one OR several freed slots show NO list (the oldest pays, no slot picker)', () => {
  const eq = { ...base, stakeMode: 'fixed_notional' };
  assertEquals(shape(eligibleSales(eq, 'AMGN')), ['sale:NVDA', 'sale:TSLA']);
  assertEquals(eligibleSales({ ...eq, freedSlotOpen: true }, 'AMGN'), { kind: 'direct' });
  assertEquals(eligibleSales({ ...eq, freedSlotOpen: true, holdings: [] }, 'AMGN'), { kind: 'direct' });
  assertEquals(eligibleSales({ ...eq, holdings: [] }, 'AMGN'), { kind: 'nothing', why: 'empty' });
});

Deno.test('one sale may pay for two claims: a drop another pending claim names is still offered (the run voids the later one)', () => {
  // The seam takes no pending list at all, so it cannot filter a drop out.
  const r = eligibleSales({ ...base, rosterFull: true, holdings: [{ symbol: 'DIS', quantity: 1 }] }, 'SHOP');
  assert(r.kind === 'ready' && r.options.some((o) => o.symbol === 'DIS'));
});

Deno.test('what the composer opens on: only a LONE drop not known to fall short; several drops preselect nothing', () => {
  const sale = (symbol: string, fits?: boolean) => ({ kind: 'sale' as const, symbol, quantity: 1, fits });
  assertEquals(defaultFunding([sale('A')])?.symbol, 'A');
  assertEquals(defaultFunding([sale('A'), sale('B')]), null);
  assertEquals(defaultFunding([sale('A', false)]), null);
});

Deno.test('the button: no list, or a drop picked and not known to fall short; the 6th claim shows the October panel; a write in flight holds it', () => {
  const drop = (fits?: boolean) => ({ kind: 'sale' as const, symbol: 'A', quantity: 1, fits });
  assertEquals(composerGate(5, { direct: true, chosen: null }, false), { panel: 'five_pending', canSubmit: false });
  assertEquals(composerGate(4, { direct: true, chosen: null }, false), { panel: null, canSubmit: true });
  assertEquals(composerGate(0, { direct: false, chosen: null }, false), { panel: null, canSubmit: false });
  assertEquals(composerGate(0, { direct: false, chosen: drop() }, false).canSubmit, true);
  assertEquals(composerGate(0, { direct: false, chosen: drop(false) }, false).canSubmit, false);
  assertEquals(composerGate(0, { direct: true, chosen: null }, true).canSubmit, false);
  assertEquals(CLAIM_COPY.fivePending, '5 claims pending. Cancel one to claim another.');
});

Deno.test('what is sent: a drop names its stock; "no list" names none', () => {
  assertEquals([sellSymbolOf({ kind: 'sale', symbol: 'N', quantity: 1 }), sellSymbolOf(null)], ['N', null]);
});

Deno.test('the composer says less (Giorgio 2026-12-01, "yes, C"): no budget choice, no slot choice, no Buy / PAID BY rows, no "fills" on the button, no ADD / DROP', () => {
  const src = SOURCES['components/money/ClaimComposer.tsx'].replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  for (const gone of ['buyRow', 'priceRow', 'lastCloseRow', 'paidByLabel', 'asOf', 'composerTitle', 'holdingAtClose', 'openingPrice', 'claimFills', 'buyValue', 'fromBudget', 'SHOW_ADD_DROP_TAGS', 'bAdd', 'bDrop', 'wallet']) {
    assert(!src.includes(gone), `${gone} is gone from the composer`);
  }
  for (const gone of ['buyOne', 'claimFills', 'composerTitle', 'paidByLabel', 'g3PerSlotBuy', 'g4OpenProceeds', 'g1Unavailable', 'bAdd', 'bDrop']) {
    assert(!(gone in CLAIM_COPY) && !(gone in CLAIM_COPY_PENDING), `${gone} is removed from the copy`);
  }
  assertEquals(CLAIM_COPY.claim, 'Claim');
  // 2026-12-17 (sell-and-buy plan, "The statement"): the three can't-do lines gave way to ONE statement (swapStatement.ts) on the buy and the claim sheet.
  // CLAIM_COPY.dropWontCover, the rare line at a picked drop after the close, is not on that board and stays.
  assert(src.includes('CLAIM_COPY.dropWontCover(o.symbol, symbol)'));
  assert(src.includes('swapStatement({'), 'the composer reads the one statement');
  for (const retired of ['COPY.costsMoreThanBudget', 'CLAIM_COPY.noDropCovers', 'CLAIM_COPY.noDropMakesRoom']) assert(!src.includes(retired), `${retired} is not read by the composer any more`);
  for (const gone of ['pendingCase3', 'pendingUnderDrop', 'g2NoRoom']) assert(!(gone in CLAIM_COPY_PENDING) && !src.includes(gone), `${gone} is off pending`);
  assert(!/p_sold_trade_id|sold_trade_id/.test(src), 'no slot picker in build 18: nothing is built against p_sold_trade_id');
});

Deno.test('where Claim sits: only a closed market, a stock you could get, a league that can claim and a next open (a gated league too, now the fit answers are live)', () => {
  const ok = { marketClosed: true, seasonOver: false, preDraft: false, heldByMe: false, ownedByOther: false, notDraftable: false, mode: 'open' as const, nextOpenAt: '2026-11-23T14:30:00Z' };
  assert(offersClaim(ok));
  assert(offersClaim({ ...ok, mode: 'gated' }), 'tier and category leagues claim once record-trade answers sale_fit');
  for (const bad of [{ marketClosed: false }, { seasonOver: true }, { preDraft: true }, { heldByMe: true }, { ownedByOther: true }, { notDraftable: true }, { mode: 'unknown' as const }, { nextOpenAt: null }]) {
    assertEquals(offersClaim({ ...ok, ...bad }), false, JSON.stringify(bad));
  }
});

Deno.test('the "+" opens the composer only when asked, once the facts are in, and only where a claim is offered', () => {
  assert(shouldStartClaim('claim', true, true));
  for (const [start, ready, offered] of [['buy', true, true], [null, true, true], ['claim', false, true], ['claim', true, false]] as const) {
    assertEquals(shouldStartClaim(start, ready, offered), false);
  }
  assertEquals(normalizeOpenOptions({ originRef: 'stocks-plus', startReview: 'claim' }).startReview, 'claim');
});

Deno.test('the "+" is a claim only at claim time: closed, drafted, in season, a league that can claim and a next open', () => {
  const ok = { marketClosed: true, seasonOver: false, preDraft: false, mode: 'open' as const, nextOpenAt: '2026-11-23T14:30:00Z' };
  assert(isClaimTime(ok));
  assert(isClaimTime({ ...ok, mode: 'gated' }));
  for (const bad of [{ marketClosed: false }, { seasonOver: true }, { preDraft: true }, { mode: 'unknown' as const }, { nextOpenAt: null }]) {
    assertEquals(isClaimTime({ ...ok, ...bad }), false, JSON.stringify(bad));
  }
});

Deno.test('a claimed stock never reads like an available one: "Claimed · fills ..." on its row, after who owns it and the league list, with no "+"', () => {
  const line = claimedLine(claim('AMGN', 1), [{ sessionDate: '2026-11-23', openEt: '09:30:00', closeEt: '16:00:00' }], null, 'America/New_York', EARLY);
  assertEquals(line, 'Claimed · fills Mon 9:30 AM ET');
  assertEquals(claimedLine(claim('AMGN', 1), [], null, 'America/New_York', EARLY), 'Claimed', 'no time is guessed');
  const base = { owner: null, isDraftable: true, allowUndraftable: false, slotLine: { text: 'No free $400+ slot', full: true }, roomless: true, claimedLine: line };
  assertEquals(statusLine(base), { text: line, kind: 'claimed' });
  assertEquals(statusLine({ ...base, owner: { name: 'Paolo M.' } }).kind, 'owned');
  assertEquals(statusLine({ ...base, isDraftable: false }).kind, 'untradable');
  assertEquals(watchRowHasPlus({ kind: 'claimed' }, false, true), false);
  // October ruling 13a: while claiming is possible a "No free slot" row gets a "+" too (the claim names the sale).
  assertEquals([watchRowHasPlus({ kind: 'full' }, false, true), watchRowHasPlus({ kind: 'full' }, false, false), watchRowHasPlus({ kind: 'full' }, true, true)], [true, false, false]);
});

// ── Refusals ─────────────────────────────────────────────────────────

Deno.test('replies: an error, a missing ok or a non-object is a refusal, never a success', () => {
  assertEquals(parseClaimReply({ data: { ok: true }, error: null }), { ok: true });
  assertEquals(parseClaimReply({ data: { ok: true }, error: { message: 'x' } }), { ok: false, reason: 'transport' });
  assertEquals(parseClaimReply({ data: null, error: null }), { ok: false, reason: 'transport' });
  assertEquals(parseClaimReply({ data: { ok: false, reason: 'claim_locked' }, error: null }), { ok: false, reason: 'claim_locked' });
});

Deno.test('place refusals reuse approved words only; the states the screen never offers read "couldn\'t reach"', () => {
  const ctx = { symbol: 'AMGN', sellSymbol: 'DIS' };
  assertEquals(placeRefusal('claim_limit', ctx).line, CLAIM_COPY.fivePending);
  assertEquals(placeRefusal('claim_market_open', ctx).line, "Market's open: just buy it");
  assertEquals(placeRefusal('not_draftable', ctx).line, COPY.notDraftableSymbol('AMGN'));
  assertEquals(placeRefusal('already_claimed', ctx), { line: null, reload: true });
  assertEquals(placeRefusal('rate_limited', ctx).line, TOO_MANY_TRIES_WAIT);
  // The calendar could not be read, the season is over, the draft is not finished, the sale is no longer held: not offered at all;
  // if the server still refuses, the existing line (the composer pairs it with Try again). No new words.
  for (const reason of ['calendar_unavailable', 'season_completed', 'draft_not_completed', 'not_owned', 'transport', 'invalid', 'brand_new_reason']) {
    assertEquals(placeRefusal(reason, ctx), { line: COPY.cantReach, reload: true }, reason);
  }
});

Deno.test('a refused cancel or reorder: "Claims are being processed" when the run raced the tap, and the list is read again', () => {
  assertEquals(CLAIM_COPY.claimsProcessing, 'Claims are being processed. Try again in a minute.');
  assertEquals(writeRefusal('claim_locked'), { line: CLAIM_COPY.claimsLocked, reload: true });
  assertEquals(writeRefusal('claims_changed'), { line: null, reload: true });
  assertEquals(writeRefusal('rate_limited').line, TOO_MANY_TRIES_WAIT);
  assertEquals(writeRefusal('transport').line, COPY.cantReach);
});

Deno.test('a claim is locked once its run date\'s open has passed: no drag, no Cancel (EDT and EST); no calendar row means the server decides', () => {
  const cal = [
    { sessionDate: '2026-11-23', openEt: '09:30:00', closeEt: '16:00:00' }, // EST: 14:30Z
    { sessionDate: '2026-10-05', openEt: '09:30:00', closeEt: '16:00:00' }, // EDT: 13:30Z
  ];
  const nov = { ...claim('AMGN', 1), runDate: '2026-11-23' };
  assertEquals(claimLocked(nov, cal, new Date('2026-11-23T14:29:59Z')), false);
  assertEquals(claimLocked(nov, cal, new Date('2026-11-23T14:30:00Z')), true);
  const oct = { ...claim('AMGN', 1), runDate: '2026-10-05' };
  assertEquals([claimLocked(oct, cal, new Date('2026-10-05T13:29:59Z')), claimLocked(oct, cal, new Date('2026-10-05T13:30:00Z'))], [false, true]);
  assertEquals(claimLocked({ ...claim('AMGN', 1), runDate: '2026-12-01' }, cal, new Date('2030-01-01T00:00:00Z')), false);
});


// ── The store ───────────────────────────────────────────────────────

function fakeIo(over: Partial<ClaimsIo> = {}) {
  const calls: string[] = [];
  let server = rows(['A', 'X', 1], ['B', 'X', 2], ['C', null, 3]);
  const io: ClaimsIo = {
    read: () => Promise.resolve({ data: server, error: null }),
    place: (_l, s) => {
      calls.push(`place ${s}`);
      return Promise.resolve({ data: { ok: true }, error: null });
    },
    cancel: (_l, s) => {
      calls.push(`cancel ${s}`);
      server = server.filter((r) => r.symbol !== s).map((r, i) => ({ ...r, claim_order: i + 1 }));
      return Promise.resolve({ data: { ok: true, cancelled: true }, error: null });
    },
    setOrder: (_l, symbols) => {
      calls.push(`order ${symbols.join(',')}`);
      server = symbols.map((s, i) => ({ ...server.find((r) => r.symbol === s)!, claim_order: i + 1 }));
      return Promise.resolve({ data: { ok: true, order: symbols }, error: null });
    },
    ...over,
  };
  return { io, calls };
}
const symbolsOf = (s: ReturnType<typeof createClaimsStore>) => s.peek('L').claims.map((c) => c.symbol).join(',');

Deno.test('a drop is ONE write of the whole order, and it shows at once', async () => {
  const { io, calls } = fakeIo();
  const store = createClaimsStore(io);
  await store.load('L');
  const done = store.reorder('L', ['C', 'A', 'B']);
  assertEquals(symbolsOf(store), 'C,A,B');
  assertEquals(await done, true);
  assertEquals(calls, ['order C,A,B']);
  assertEquals(symbolsOf(store), 'C,A,B');
});

Deno.test('a locked reorder goes back, says so, and re-reads', async () => {
  const { io } = fakeIo({ setOrder: () => Promise.resolve({ data: { ok: false, reason: 'claim_locked', run_date: '2026-11-23' }, error: null }) });
  const store = createClaimsStore(io);
  await store.load('L');
  assertEquals(await store.reorder('L', ['C', 'A', 'B']), false);
  assertEquals(symbolsOf(store), 'A,B,C');
  assertEquals(store.peek('L').notice, CLAIM_COPY.claimsLocked);
});

Deno.test('claims_changed re-reads and shows what the server has (no words)', async () => {
  let reads = 0;
  const { io } = fakeIo({
    read: () => Promise.resolve({ data: ++reads === 1 ? rows(['A', null, 1], ['B', null, 2]) : rows(['B', null, 1]), error: null }),
    setOrder: () => Promise.resolve({ data: { ok: false, reason: 'claims_changed' }, error: null }),
  });
  const store = createClaimsStore(io);
  await store.load('L');
  await store.reorder('L', ['B', 'A']);
  assertEquals(symbolsOf(store), 'B');
  assertEquals(store.peek('L').notice, null);
});

Deno.test('a reorder that moves nothing, or is not the same claims, sends nothing', async () => {
  const { io, calls } = fakeIo();
  const store = createClaimsStore(io);
  await store.load('L');
  assertEquals(await store.reorder('L', ['A', 'B', 'C']), null);
  assertEquals(await store.reorder('L', ['A', 'B']), null);
  assertEquals(calls, []);
});

Deno.test('one write at a time: a second cancel while one is in flight sends nothing', async () => {
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  const { io, calls } = fakeIo({ cancel: async (_l, s) => { calls.push(`cancel ${s}`); await held; return { data: { ok: true }, error: null }; } });
  const store = createClaimsStore(io);
  await store.load('L');
  const first = store.cancel('L', 'A');
  assertEquals(await store.cancel('L', 'B'), null);
  assertEquals(await store.reorder('L', ['B', 'A', 'C']), null);
  release();
  await first;
  assertEquals(calls, ['cancel A']);
});

Deno.test('a cancel waits for the server; a locked one keeps the claim and says so', async () => {
  const { io } = fakeIo({ cancel: () => Promise.resolve({ data: { ok: false, reason: 'claim_locked' }, error: null }) });
  const store = createClaimsStore(io);
  await store.load('L');
  assertEquals(await store.cancel('L', 'A'), false);
  assertEquals(symbolsOf(store), 'A,B,C');
  assertEquals(store.peek('L').notice, CLAIM_COPY.claimsLocked);
});

Deno.test('a failed first read is "failed", never an empty list; a failed re-read keeps what is known', async () => {
  let n = 0;
  const { io } = fakeIo({ read: () => Promise.resolve(++n === 2 ? { data: rows(['A', null, 1]), error: null } : { data: null, error: { message: 'x' } }) });
  const store = createClaimsStore(io);
  await store.load('L');
  assertEquals(store.peek('L').status, 'failed');
  await store.load('L', true);
  assertEquals(store.peek('L').status, 'ready');
  await store.load('L', true);
  assertEquals(symbolsOf(store), 'A');
});

Deno.test('after the run a claim that did not fill is simply gone: the app keeps no ending and has no words for one', async () => {
  let server = rows(['A', 'X', 1]);
  const { io } = fakeIo({ read: () => Promise.resolve({ data: server, error: null }) });
  const store = createClaimsStore(io);
  await store.load('L');
  server = [];
  await store.load('L', true);
  assertEquals(store.peek('L'), { status: 'ready', claims: [], busy: false, notice: null, stale: false });
  const words = JSON.stringify([...Object.values(CLAIM_COPY), ...Object.values(CLAIM_COPY_PENDING)].map(String));
  for (const banned of [/not bought/i, /was not sold/i, /lower in the standings/i, /weren't processed/i, /nothing was bought/i, /\bvoid\b/i, /\blost\b/i]) {
    assert(!banned.test(words), `no ending words: ${banned}`);
  }
});

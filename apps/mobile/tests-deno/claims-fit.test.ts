/**
 * The claim composer's fit questions (feat/preview-sale-fit: record-trade's single preview with sale_fit and budget_fit).
 *
 *   cd apps/mobile/tests-deno && deno test .
 *
 * The server decides; these pin what the app sends, how it reads the answer, and that an answer it did not get is never read as "fits"
 * or "does not fit". Nothing is asked until SERVER_FIT_LIVE is flipped on the Orchestrator's word.
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { fitBody } from '../lib/money/tradeBodies.ts';
import { readPreviewAnswer } from '../lib/money/previewAnswer.ts';
import { SERVER_FIT_LIVE, budgetAsks, emptyFit, fitFrom, foldFit, readFitReply } from '../lib/claims/claimFit.ts';
import { claimsOpenIn, eligibleSales, isClaimTime, offersClaim, type EligibleInput } from '../lib/claims/composer.ts';
import { TOO_MANY_TRIES_LATER, TOO_MANY_TRIES_WAIT } from '../lib/tooManyTries.ts';

const ok = (extra: Record<string, unknown>) => ({ data: { ok: true, stake_mode: 'price_tiers', stake: null, unfilled_slots: 0, sources: [], slots: [], ...extra }, error: null });

Deno.test('the gate: nothing is asked and a tier or category league offers no claim until the deploy is confirmed', () => {
  assertEquals(SERVER_FIT_LIVE, false);
  assertEquals([claimsOpenIn('open'), claimsOpenIn('gated'), claimsOpenIn('unknown')], [true, false, false]);
  assertEquals(claimsOpenIn('gated', true), true, 'the flip is one line');
  const t = { marketClosed: true, seasonOver: false, preDraft: false, nextOpenAt: '2026-12-02T14:30:00Z' };
  assertEquals([isClaimTime({ ...t, mode: 'gated' }), isClaimTime({ ...t, mode: 'gated', serverFitLive: true }), isClaimTime({ ...t, mode: 'unknown', serverFitLive: true })], [false, true, false]);
  const o = { ...t, heldByMe: false, ownedByOther: false, notDraftable: false };
  assertEquals([offersClaim({ ...o, mode: 'gated' }), offersClaim({ ...o, mode: 'gated', serverFitLive: true })], [false, true]);
});

Deno.test('the request: LAST CLOSE prices, both sell fields or neither, and never a price the server would refuse', () => {
  assertEquals(fitBody('L', { symbol: 'amgn', price: 187.2, saleFit: true }), { action: 'preview', league_id: 'L', symbol: 'AMGN', price: 187.2, sale_fit: true });
  assertEquals(fitBody('L', { symbol: 'AMGN', price: 187.2, budgetFit: true }), { action: 'preview', league_id: 'L', symbol: 'AMGN', price: 187.2, budget_fit: true }, 'a cash claim sends neither sell field');
  assertEquals(fitBody('L', { symbol: 'AMGN', price: 187.2, budgetFit: true, sell: { symbol: 'dis', price: 112.4 } }), { action: 'preview', league_id: 'L', symbol: 'AMGN', price: 187.2, budget_fit: true, sell_symbol: 'DIS', sell_price: 112.4 });
  assertEquals(fitBody('L', { symbol: 'AMGN', price: 187.2, saleFit: true, budgetFit: true })?.sale_fit, true, 'both flags together are allowed');
  for (const price of [null, undefined, 0, 0.009, -1, Number.NaN, Infinity]) assertEquals(fitBody('L', { symbol: 'AMGN', price, saleFit: true }), null, String(price));
  assertEquals(fitBody('L', { symbol: 'AMGN', price: 187.2, budgetFit: true, sell: { symbol: 'DIS', price: null } }), null, 'a sell with no usable price is never sent half-named (null values are a 400)');
  assertEquals(fitBody('L', { symbol: 'AMGN', price: 187.2 }), null, 'no flag, no question');
  assert(!('rows' in (fitBody('L', { symbol: 'AMGN', price: 1, saleFit: true }) ?? {})), 'never with rows');
});

Deno.test('the answer: sale_fit as a list, null (no slots) and [] (nothing held); budget_fit as true, false or null; a malformed list is not used', async () => {
  const a = async (extra: Record<string, unknown>) => {
    const r = await readPreviewAnswer(ok(extra));
    return r && r.kind === 'ok' ? r.preview : null;
  };
  assertEquals((await a({ sale_fit: [{ symbol: 'dis', fits: true }, { symbol: 'KO', fits: false }] }))?.saleFit, [{ symbol: 'DIS', fits: true }, { symbol: 'KO', fits: false }]);
  assertEquals((await a({ sale_fit: null }))?.saleFit, null);
  assertEquals((await a({ sale_fit: [] }))?.saleFit, []);
  assertEquals((await a({ sale_fit: [{ symbol: 'DIS', fits: 'yes' }] }))?.saleFit, undefined, 'a half-read list is dropped, never half-used');
  assertEquals((await a({}))?.saleFit, undefined, 'not asked, not answered');
  assertEquals([(await a({ budget_fit: true }))?.budgetFit, (await a({ budget_fit: false }))?.budgetFit, (await a({ budget_fit: null }))?.budgetFit], [true, false, null]);
  assertEquals((await a({ budget_fit: 'no' }))?.budgetFit, undefined);
});

Deno.test('reading a reply: paced lines are the approved "Too many tries" pair; every other failure is unknown', async () => {
  assertEquals(readFitReply(null), { kind: 'unknown' });
  assertEquals(readFitReply({ kind: 'refused', reason: 'rate_limited' }), { kind: 'paced', line: TOO_MANY_TRIES_WAIT });
  assertEquals(readFitReply({ kind: 'refused', reason: 'preview_limited' }), { kind: 'paced', line: TOO_MANY_TRIES_LATER });
  assertEquals(readFitReply({ kind: 'refused', reason: 'not_draftable' }), { kind: 'unknown' });
  // not_owned and invalid_price (budget_fit's 200 refusals) and a 400 reach us as no answer at all.
  assertEquals(await readPreviewAnswer({ data: { ok: false, reason: 'not_owned' }, error: null }), null);
  assertEquals(await readPreviewAnswer({ data: { ok: false, reason: 'invalid_price' }, error: null }), null);
});

Deno.test('folding answers: budget_fit false is kept; null and a missing answer leave the choice unknown; a paced reply keeps what is known', () => {
  let s = foldFit(emptyFit, { kind: 'answered', budgetFit: false }, 'sale:DIS');
  assertEquals(s.budgetFits, { 'sale:DIS': false });
  s = foldFit(s, { kind: 'answered', budgetFit: null }, 'budget');
  assertEquals(s.budgetFits, { 'sale:DIS': false }, 'null (not a budget league) is not "fits"');
  s = foldFit(s, { kind: 'unknown' }, 'sale:KO');
  assertEquals(s.budgetFits, { 'sale:DIS': false });
  s = foldFit(s, { kind: 'paced', line: TOO_MANY_TRIES_WAIT }, 'sale:KO');
  assertEquals([s.paced, s.budgetFits], [TOO_MANY_TRIES_WAIT, { 'sale:DIS': false }]);
  s = foldFit(s, { kind: 'answered', saleFits: { DIS: true } }, null);
  assertEquals([s.paced, s.saleFits], [null, { DIS: true }], 'a later answer clears the pacing line');
  assertEquals(fitFrom(emptyFit), null);
  assertEquals(fitFrom(s), { saleFits: { DIS: true }, budgetFits: { 'sale:DIS': false } });
});

Deno.test('the composer rules: only fits:true sales; sale_fit null offers any; budget_fit false is marked at the drop; unknown is offered and not marked', () => {
  const base: EligibleInput = { mode: 'gated', stakeMode: 'price_tiers', holdings: [{ symbol: 'DIS', quantity: 1 }, { symbol: 'KO', quantity: 1 }], rosterFull: false, freedSlot: null };
  const syms = (r: ReturnType<typeof eligibleSales>) => (r.kind === 'ready' ? r.options.map((o) => (o.kind === 'sale' ? o.symbol : o.kind)) : r.kind);
  assertEquals(syms(eligibleSales({ ...base, fit: fitFrom(foldFit(emptyFit, { kind: 'answered', saleFits: { DIS: true, KO: false } }, null)) }, 'AMGN')), ['DIS']);
  assertEquals(syms(eligibleSales({ ...base, fit: fitFrom(foldFit(emptyFit, { kind: 'answered', saleFits: null }, null)) }, 'AMGN')), ['DIS', 'KO']);
  assertEquals(eligibleSales({ ...base, fit: fitFrom(foldFit(emptyFit, { kind: 'answered', saleFits: {} }, null)) }, 'AMGN'), { kind: 'nothing', why: 'room' });
  assertEquals(eligibleSales(base, 'AMGN'), { kind: 'unavailable' }, 'no answer, nothing offered on a guess');
  const budget: EligibleInput = { ...base, mode: 'open', stakeMode: 'budget_cap' };
  const r = eligibleSales({ ...budget, fit: { budgetFits: { 'sale:DIS': false } } }, 'AMGN');
  assertEquals(r.kind === 'ready' && r.options.map((o) => o.fits), [undefined, false, undefined]);
});

Deno.test('what to ask next: the budget and the chosen drop, each once', () => {
  const dis = { kind: 'sale' as const, symbol: 'DIS', quantity: 1 };
  assertEquals(budgetAsks(dis, new Set()).map((c) => c.kind), ['budget', 'sale']);
  assertEquals(budgetAsks(dis, new Set(['budget'])).map((c) => c.kind), ['sale']);
  assertEquals(budgetAsks(dis, new Set(['budget', 'sale:DIS'])), []);
  assertEquals(budgetAsks(null, new Set()).map((c) => c.kind), ['budget']);
  assertEquals(budgetAsks({ kind: 'freed', symbol: 'T' }, new Set(['budget'])), [], 'a freed slot is the server\'s own, not asked');
});

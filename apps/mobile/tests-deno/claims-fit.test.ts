/**
 * The claim composer's fit questions (feat/preview-sale-fit: record-trade's single preview with sale_fit and budget_fit).
 *
 *   cd apps/mobile/tests-deno && deno test .
 *
 * The server decides; these pin what the app sends, how it reads the answer, and that an answer it did not get is never read as "fits"
 * or "does not fit". SERVER_FIT_LIVE is on (the deploy is live); with it off nothing is asked.
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { fitBody } from '../lib/money/tradeBodies.ts';
import { readPreviewAnswer } from '../lib/money/previewAnswer.ts';
import { SOURCES } from './sourceManifest.generated.ts';
import { COPY } from '../lib/money/moneyCopy.ts';
import { SALE_FIT_KEY, SERVER_FIT_LIVE, budgetAsks, emptyFit, fitDeadEnd, fitFrom, foldFit, readFitReply, reopenSaleFit } from '../lib/claims/claimFit.ts';
import { claimsOpenIn, eligibleSales, isClaimTime, offersClaim, type EligibleInput } from '../lib/claims/composer.ts';
import { TOO_MANY_TRIES_LATER, TOO_MANY_TRIES_WAIT } from '../lib/tooManyTries.ts';

const ok = (extra: Record<string, unknown>) => ({ data: { ok: true, stake_mode: 'price_tiers', stake: null, unfilled_slots: 0, sources: [], slots: [], ...extra }, error: null });

Deno.test('the gate: record-trade\'s sale_fit / budget_fit is live, so tier and category leagues claim; with the gate off they offer none and nothing is asked', () => {
  assertEquals(SERVER_FIT_LIVE, true, 'deployed 2026-12-01 (main 0935e417, byte-verified)');
  assertEquals([claimsOpenIn('open'), claimsOpenIn('gated'), claimsOpenIn('unknown')], [true, true, false], 'an unread or unknown league never claims');
  // The gate still exists: turned off, a tier or category league offers nothing and the "+" stays the buy's.
  assertEquals([claimsOpenIn('open', false), claimsOpenIn('gated', false), claimsOpenIn('unknown', false)], [true, false, false]);
  const t = { marketClosed: true, seasonOver: false, preDraft: false, nextOpenAt: '2026-12-02T14:30:00Z' };
  assertEquals([isClaimTime({ ...t, mode: 'gated' }), isClaimTime({ ...t, mode: 'gated', serverFitLive: false }), isClaimTime({ ...t, mode: 'unknown' })], [true, false, false]);
  const o = { ...t, heldByMe: false, ownedByOther: false, notDraftable: false };
  assertEquals([offersClaim({ ...o, mode: 'gated' }), offersClaim({ ...o, mode: 'gated', serverFitLive: false }), offersClaim({ ...o, mode: 'unknown' })], [true, false, false]);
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

Deno.test('folding answers: budget_fit false is kept; null and a missing answer leave the choice unknown; every outcome settles the question; a paced reply keeps what is known', () => {
  let s = foldFit(emptyFit, { kind: 'answered', budgetFit: false }, 'sale:DIS');
  assertEquals(s.budgetFits, { 'sale:DIS': false });
  s = foldFit(s, { kind: 'answered', budgetFit: null }, 'budget');
  assertEquals(s.budgetFits, { 'sale:DIS': false }, 'null (not a budget league) is not "fits"');
  s = foldFit(s, { kind: 'unknown' }, 'sale:KO');
  assertEquals(s.budgetFits, { 'sale:DIS': false });
  assertEquals(s.settled, ['sale:DIS', 'budget', 'sale:KO'], 'an answer, a null and a failure all stop the composer waiting');
  s = foldFit(s, { kind: 'paced', line: TOO_MANY_TRIES_WAIT }, 'sale:KO');
  assertEquals([s.paced, s.budgetFits], [TOO_MANY_TRIES_WAIT, { 'sale:DIS': false }]);
  s = foldFit(s, { kind: 'answered', saleFits: { DIS: true }, freeSlotFits: false }, SALE_FIT_KEY);
  assertEquals([s.paced, s.saleFits, s.freeSlotFits], [null, { DIS: true }, false], 'a later answer clears the pacing line');
  assertEquals(fitFrom(emptyFit), null);
  assertEquals(fitFrom(s), { saleFits: { DIS: true }, freeSlotFits: false, budgetFits: { 'sale:DIS': false } });
});

Deno.test('a reply asked at a price also says whether a free slot fits (would_fill): that is "no drop needed"', async () => {
  const slot = { slot_id: 's', slot_index: 0, slot_count: 1, price_min: null, price_max: null, category_id: null };
  const reply = async (extra: Record<string, unknown>) => readFitReply(await readPreviewAnswer(ok(extra)));
  assertEquals(await reply({ would_fill: slot, sale_fit: [] }), { kind: 'answered', saleFits: {}, freeSlotFits: true });
  assertEquals(await reply({ would_fill: null, open_slots: [], sale_fit: [{ symbol: 'DIS', fits: true }] }), { kind: 'answered', saleFits: { DIS: true }, freeSlotFits: false });
  assertEquals(await reply({ sale_fit: null }), { kind: 'answered', saleFits: null });
});

Deno.test('the composer rules with real replies: tier league, no list when a free slot fits, else only fits:true drops; unknown is never "fits"', () => {
  const tier: EligibleInput = { mode: 'gated', stakeMode: 'price_tiers', holdings: [{ symbol: 'DIS', quantity: 1 }, { symbol: 'KO', quantity: 1 }], rosterFull: false, freedSlotOpen: false };
  const fit = (reply: Parameters<typeof foldFit>[1]) => fitFrom(foldFit(emptyFit, reply, SALE_FIT_KEY));
  assertEquals(eligibleSales({ ...tier, fit: fit({ kind: 'answered', saleFits: { DIS: true, KO: false }, freeSlotFits: true }) }, 'AMGN'), { kind: 'direct' });
  const r = eligibleSales({ ...tier, fit: fit({ kind: 'answered', saleFits: { DIS: true, KO: false }, freeSlotFits: false }) }, 'AMGN');
  assertEquals(r.kind === 'ready' && r.options.map((o) => o.symbol), ['DIS']);
  assertEquals(eligibleSales({ ...tier, fit: fit({ kind: 'unknown' }) }, 'AMGN'), { kind: 'unavailable' }, 'no answer: nothing offered on a guess');
});

Deno.test('a failed sale_fit in a tier or category league is never a silent dead end: the existing "couldn\'t reach" line (or "Too many tries") with Try again', () => {
  const asked = [SALE_FIT_KEY];
  // Not an answer (network, 5xx, no usable price): the line and a retry.
  assertEquals(fitDeadEnd({ gated: true, settled: asked, hasAnswer: false, paced: null }), { line: COPY.cantReach });
  assertEquals(fitDeadEnd({ gated: true, settled: asked, hasAnswer: false, paced: TOO_MANY_TRIES_WAIT }), { line: TOO_MANY_TRIES_WAIT });
  // Still asking, answered, or not a tier or category league: no line.
  assertEquals(fitDeadEnd({ gated: true, settled: [], hasAnswer: false, paced: null }), null, 'still asking: the skeleton, not the line');
  assertEquals(fitDeadEnd({ gated: true, settled: asked, hasAnswer: true, paced: null }), null);
  assertEquals(fitDeadEnd({ gated: false, settled: asked, hasAnswer: false, paced: null }), null, 'a budget league has no dead end: unknown lets the claim go');
  // The reply folds in as unknown, then the dead end shows, and Try again reopens the question and clears the pacing line.
  const failed = foldFit(emptyFit, { kind: 'unknown' }, SALE_FIT_KEY);
  assertEquals(fitDeadEnd({ gated: true, settled: failed.settled, hasAnswer: false, paced: failed.paced }), { line: COPY.cantReach });
  const again = reopenSaleFit(foldFit(emptyFit, { kind: 'paced', line: TOO_MANY_TRIES_WAIT }, SALE_FIT_KEY));
  assertEquals([again.settled, again.paced], [[], null]);
  // The composer renders it: the line in the panel and a Try again that re-asks.
  const src = SOURCES['components/money/ClaimComposer.tsx'];
  assert(src.includes('fitDeadEnd(') && src.includes('claim-composer-fit-retry') && src.includes('reopenSaleFit'));
});

Deno.test('what to ask next, each once: a spot-open budget league asks the spot first; a drop is asked once it is in view and the spot does not pay', () => {
  const dis = { kind: 'sale' as const, symbol: 'DIS', quantity: 1 };
  const asked = (...k: string[]) => new Set(k);
  const keys = (x: ReturnType<typeof budgetAsks>) => x.map((a) => a.key);
  assertEquals(keys(budgetAsks({ rosterFull: false, openSpotFits: undefined, chosen: dis, asked: asked() })), ['budget'], 'the drop waits to see whether the spot pays');
  assertEquals(keys(budgetAsks({ rosterFull: false, openSpotFits: true, chosen: dis, asked: asked('budget') })), []);
  assertEquals(keys(budgetAsks({ rosterFull: false, openSpotFits: false, chosen: dis, asked: asked('budget') })), ['sale:DIS']);
  assertEquals(keys(budgetAsks({ rosterFull: true, openSpotFits: undefined, chosen: dis, asked: asked() })), ['sale:DIS'], 'a full roster has no spot to ask about');
  assertEquals(keys(budgetAsks({ rosterFull: true, openSpotFits: undefined, chosen: dis, asked: asked('sale:DIS') })), []);
  assertEquals(keys(budgetAsks({ rosterFull: true, openSpotFits: undefined, chosen: null, asked: asked() })), []);
});

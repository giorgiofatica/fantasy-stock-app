/**
 * The claim sheet after the lean screens (Giorgio, 2026-12-12: "there is no pricing there so it is hard to figure out what i need
 * to drop"; board #call-lean-stocks, BUILD ClaimComposer.tsx).
 *
 *   cd apps/mobile/tests-deno && deno test --frozen --allow-read --allow-env --allow-sys --allow-run claims-sheet-lean.test.ts
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { companyLine, drawnDrops, dropSpoken, holdingWorth } from '../lib/claims/composer.ts';
import { claimFactsReady, claimPending } from '../lib/money/stockSheetApi.ts';
import { SOURCES } from './sourceManifest.generated.ts';

const code = (f: string) => SOURCES[f].replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');

Deno.test('a drop is worth its WHOLE holding at the last price', () => {
  assertEquals(holdingWorth(10, { status: 'ready', price: 98.64 }), '$986.40');
  assertEquals(holdingWorth(2.5, { status: 'ready', price: 100 }), '$250.00');
});

Deno.test('no price is the dash, never $0.00; a price still being read is nothing yet', () => {
  assertEquals(holdingWorth(10, undefined), null);
  assertEquals(holdingWorth(10, { status: 'loading' }), null);
  for (const price of [null, 0, -3, Number.NaN]) assertEquals(holdingWorth(10, { status: 'ready', price }), '–', String(price));
  assertEquals(holdingWorth(0.00001, { status: 'ready', price: 10 }), '–', 'worth under a cent');
});

Deno.test('VoiceOver: the company, then the amount; no amount is left unsaid rather than "dash"', () => {
  assertEquals(dropSpoken('TEM', 'Tempus AI', '$593.06'), 'Tempus AI, $593.06');
  assertEquals(dropSpoken('KT', null, '$17.43'), 'KT, $17.43');
  assertEquals(dropSpoken('TEM', 'Tempus AI', '–'), 'Tempus AI');
  assertEquals(dropSpoken('TEM', 'Tempus AI', null), 'Tempus AI');
});

Deno.test('the company line is cleaned, and left out when it is only the ticker', () => {
  assertEquals(companyLine('Infosys Limited American Depositary Shares', 'INFY'), 'Infosys');
  assertEquals(companyLine('KT Corporation Common Stock', 'KT'), null);
  assertEquals(companyLine(undefined, 'KT'), null);
});

const held = [{ symbol: 'amzn', quantity: 3 }, { symbol: 'TEM', quantity: 1 }, { symbol: 'INFY', quantity: 1 }, { symbol: 'OLD', quantity: 0 }];

Deno.test('the holdings are known, so they are drawn while the server is still answering, whatever it might say', () => {
  for (const eligible of [{ kind: 'direct' }, { kind: 'unavailable' }, { kind: 'nothing', why: 'room' }] as const) {
    assertEquals(drawnDrops(eligible, held, 'INFY', true).map((d) => d.symbol), ['AMZN', 'TEM'], eligible.kind);
  }
});

Deno.test('the server answer replaces them', () => {
  const only = { kind: 'sale' as const, symbol: 'TEM', quantity: 1, fits: true };
  assertEquals(drawnDrops({ kind: 'ready', options: [only], note: null }, held, 'INFY', false), [only]);
  assertEquals(drawnDrops({ kind: 'direct' }, held, 'INFY', false), [], 'a freed slot pays: no list');
  assertEquals(drawnDrops({ kind: 'unavailable' }, held, 'INFY', false), []);
});

Deno.test('the "+" shows the claim from its first frame, until it is known there is no claim to make', () => {
  const asked = { start: 'claim' as const, decided: false, loadFailed: false, modeRead: false, mode: 'unknown' as const };
  assert(claimPending(asked));
  assert(claimPending({ ...asked, modeRead: true, mode: 'open' }), 'still waiting on the sheet facts');
  assert(!claimPending({ ...asked, start: 'buy' }));
  assert(!claimPending({ ...asked, start: null }));
  assert(!claimPending({ ...asked, decided: true }));
  assert(!claimPending({ ...asked, loadFailed: true }), 'the failure screen, never a sheet that waits for ever');
  assert(!claimPending({ ...asked, modeRead: true, mode: 'unknown' }), 'the slot read failed: the plain sheet');
});

Deno.test('the claim sheet: no league name, no grey block, prices in every league format, amounts fitted as one column (source guard)', () => {
  const src = code('components/money/ClaimComposer.tsx');
  assert(!src.includes('leagueName') && !code('components/money/StockSheetBody.tsx').includes('leagueName={'), 'the league name is gone');
  assert(!src.includes('Skeleton'), 'no grey block stands in for the list');
  assert(src.includes('useLiveSheetPrices(holdings.map((h) => h.symbol), live)'), 'not only a budget league');
  assert(src.includes('drawnDrops(eligible, holdings, symbol, waiting)'));
  assert(src.includes('useAmountFit({'), 'one size, cents all or none (the number-fit rule)');
  assert(src.includes('action={closeButton}'), 'the x is on the claimed stock row');
  assert(!/testID="claim-pickup"[^>]*trailing/.test(src), 'no price on the stock being claimed');
});

Deno.test('nothing is asked of the server before the sheet knows the price (source guard)', () => {
  const src = code('components/money/ClaimComposer.tsx');
  assert(src.includes("pending || !SERVER_FIT_LIVE || rows.mode !== 'gated'"), 'sale_fit waits');
  assert(src.includes("pending || !SERVER_FIT_LIVE || stakeMode !== 'budget_cap'"), 'budget_fit waits');
  assert(src.includes('const waiting =\n    pending ||'), 'and the button waits with them');
});

Deno.test('the composer is drawn before the sheet\'s own loading screen, so "+" never passes through it (source guard)', () => {
  const src = code('components/money/StockSheetBody.tsx');
  const composer = src.indexOf('<ClaimComposer');
  const loading = src.indexOf("if (data.status === 'loading' && !keptConfirm)");
  assert(composer > 0 && loading > 0 && composer < loading);
  assert(src.includes('pending={!claiming || !claimFactsIn}'), 'one composer from the first frame: it is never remounted');
});

// PR #736 review: holdings and roster fullness decide whether a drop is required, so the "+" opener and the live composer wait
// for the portfolio ledger, and a ledger that failed sends the sheet to its plain form instead of waiting for ever.
Deno.test('the claim opener waits for the ledger as well as the sheet, the slots and the claims', () => {
  const all = { sheet: 'ready', mode: 'open', claims: 'ready', ledger: 'ready' } as const;
  assert(claimFactsReady(all));
  assert(!claimFactsReady({ ...all, ledger: 'loading' }), 'holdings unknown: no decision yet');
  assert(!claimFactsReady({ ...all, ledger: 'error' }), 'holdings unknown for good: never a live claim');
  assert(!claimFactsReady({ ...all, sheet: 'loading' }));
  assert(!claimFactsReady({ ...all, mode: 'unknown' }));
  assert(!claimFactsReady({ ...all, claims: 'loading' }));
  assert(!claimFactsReady({ ...all, claims: 'idle' }));
  assert(!claimFactsReady({ ...all, claims: 'failed' }), 'claims unknown: a duplicate claim must not look free (PR #736 review 2)');
});

Deno.test('the sheet wires the ledger into the claim opener, the pending composer and the failure path (source guard)', () => {
  const src = code('components/money/StockSheetBody.tsx');
  assert(src.includes('ledger: ledgerState.status,'), 'the opener reads the ledger');
  assert(src.includes("const claimFactsIn = ledgerState.status === 'ready' && claimRows.claims.state.status === 'ready';"));
  assert(src.includes("const claimFactsFailed = ledgerState.status === 'error' || claimRows.claims.state.status === 'failed';"));
  assert(src.includes("loadFailed: data.status === 'error' || claimFactsFailed"), 'a failed ledger or claims read ends the wait');
  assert(src.includes('pending={!claiming || !claimFactsIn}'), 'the composer stays pending until the holdings and claims are known');
  assert(src.includes('&& composerCommon && !claimFactsFailed'), 'no composer drawn on facts that never came');
  assert(/const composerCommon = sheetLeague\s*\?/.test(src), 'and none without a league: composerCommon is null then');
});

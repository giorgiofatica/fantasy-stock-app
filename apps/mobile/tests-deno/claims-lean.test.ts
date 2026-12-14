/**
 * Lean Stocks and Claims (Giorgio, 2026-12-12; board #call-lean-stocks, BUILD block in lean-tabs-1212.jsx): the Available row's one
 * line, the waiver card's two rows, when claims fill, and what a claim row says to the eye and to VoiceOver.
 */
import { assert, assertEquals } from 'jsr:@std/assert';

import { claimRowSpoken, claimRunTimes, waiverCard, type PendingClaim } from '../lib/claims/claims.ts';
import { CLAIM_COPY } from '../lib/claims/copy.ts';
import { availableLine } from '../lib/stocks/stocksList.ts';
import { SOURCES } from './sourceManifest.generated.ts';

const code = (f: string) => SOURCES[f].replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
const claim = (symbol: string, runDate = '2026-12-14', sellSymbol: string | null = null): PendingClaim => ({ symbol, sellSymbol, runDate, order: 1 });
const label = (d: string) => (d === '2026-12-14' ? 'Mon 2:30 PM GMT' : d === '2026-12-15' ? 'Tue 2:30 PM GMT' : null);

// ── The Available row ─────────────────────────────────────────────

const row = (over: Partial<Parameters<typeof availableLine>[0]> = {}) =>
  availableLine({ symbol: 'MSFT', name: 'Microsoft Corporation - Common Stock', category: 'Technology', categorySlots: false, claimed: false, ...over });

Deno.test('an Available row says the company as a person says it, and nothing else', () => {
  assertEquals(row(), 'Microsoft');
});

Deno.test('the category stays only where the slots have one (it decides what fits)', () => {
  assertEquals(row({ categorySlots: true }), 'Microsoft\u00a0· Technology');
  assertEquals(row({ categorySlots: true, category: null }), 'Microsoft');
});

Deno.test('where the slots have categories, a stock with no company to say still says its category (design gate, 2026-12-14)', () => {
  assertEquals(row({ symbol: 'KT', name: 'KT Corporation Common Stock', categorySlots: true }), 'Technology');
  assertEquals(row({ name: null, categorySlots: true }), 'Technology');
  assertEquals(row({ symbol: 'KT', name: 'KT Corporation Common Stock', categorySlots: true, category: null }), null);
});

Deno.test('a name that is just the ticker, or no name, is no second line', () => {
  assertEquals(row({ symbol: 'KT', name: 'KT Corporation Common Stock' }), null);
  assertEquals(row({ name: null }), null);
});

Deno.test('a claimed stock reads "Claimed" alone', () => {
  assertEquals(row({ claimed: true, categorySlots: true }), 'Claimed');
});

Deno.test('the Available list draws that line, and still says the fill time to VoiceOver', () => {
  const src = code('components/stocks/StocksScreen.tsx');
  assert(src.includes('availableLine('), 'the row reads the rule');
  assert(src.includes('`${rowLabel(row, category, priceText)}, ${claimedLine}`'), 'spoken: the whole claimed line');
});

// ── When claims fill ──────────────────────────────────────────────

Deno.test('one run date across ALL the claims: the time is said once, on the card', () => {
  assertEquals(claimRunTimes([claim('A'), claim('B'), claim('C')], label), { shared: 'Mon 2:30 PM GMT', perRow: false });
});

Deno.test('run dates that differ anywhere (here only the last): no card row, each claim shows its own', () => {
  assertEquals(claimRunTimes([claim('A'), claim('B'), claim('C', '2026-12-15')], label), { shared: null, perRow: true });
});

Deno.test('no claims, or a time nothing names: the card says no time', () => {
  assertEquals(claimRunTimes([], label), { shared: null, perRow: false });
  assertEquals(claimRunTimes([claim('A', '2027-01-04')], label), { shared: null, perRow: false });
});

// ── The waiver card ───────────────────────────────────────────────

const mine = { place: 3, total: 6 };
const once = { shared: 'Mon 2:30 PM GMT', perRow: false };

Deno.test('the card holds both rows from the first frame, before either read lands', () => {
  assertEquals(waiverCard({ claimsReady: false, claimCount: 0, times: { shared: null, perRow: false }, orderRead: false, mine: null }),
    { fills: { value: null }, order: { value: null } });
});

Deno.test('the card: the time and the place once read', () => {
  assertEquals(waiverCard({ claimsReady: true, claimCount: 2, times: once, orderRead: true, mine }),
    { fills: { value: 'Mon 2:30 PM GMT' }, order: { value: '3rd of 6' } });
});

Deno.test('the card: no "Fills" row with nothing pending, with differing dates, or with no known time', () => {
  for (const [claimCount, times] of [[0, { shared: null, perRow: false }], [2, { shared: null, perRow: true }], [1, { shared: null, perRow: false }]] as const) {
    assertEquals(waiverCard({ claimsReady: true, claimCount, times, orderRead: true, mine }).fills, null);
  }
});

Deno.test('the card: an order that was read and has no place for me (or failed) has no order row', () => {
  assertEquals(waiverCard({ claimsReady: true, claimCount: 1, times: once, orderRead: true, mine: null }).order, null);
});

// ── A claim's row ─────────────────────────────────────────────────

Deno.test('VoiceOver keeps what the row drops: where the money comes from, and the time only where the row shows it', () => {
  assertEquals(claimRowSpoken(1, claim('AMGN', '2026-12-14', 'NVDA'), { budgetLeague: false, when: null }), '1, Buy AMGN, Sell NVDA');
  assertEquals(claimRowSpoken(2, claim('SHOP'), { budgetLeague: true, when: null }), '2, Buy SHOP, From your budget');
  assertEquals(claimRowSpoken(2, claim('SHOP'), { budgetLeague: false, when: 'Tue 2:30 PM GMT' }), '2, Buy SHOP, fills Tue 2:30 PM GMT');
});

Deno.test('the Claims list: no "PENDING", no grey line under a claim, "Sell" not "Selling"', () => {
  const src = code('components/stocks/ClaimsList.tsx');
  assertEquals(CLAIM_COPY.sellLine('NVDA'), 'Sell NVDA');
  assert(!('pendingLabel' in CLAIM_COPY) && !src.includes('pendingLabel'), 'the sub header is gone');
  assert(!('sellingLine' in CLAIM_COPY) && !('waiverRowBefore' in CLAIM_COPY), 'the old lines are gone from the copy');
  assert(!src.includes('tone="secondary" maxFontSizeMultiplier={ROW_TEXT_MAX_SCALE}>{keepDots('), 'no grey line under the claim');
  assert(src.includes('claimRunTimes(') && src.includes('waiverCard('), 'the screen reads the rules');
});

Deno.test('the one-time peek is gone completely', () => {
  for (const f of ['components/stocks/ClaimsList.tsx', 'lib/claims/claimRow.ts', 'lib/claims/seamClaims.ts', 'lib/game/seamCalls.ts']) {
    assert(!/peek(?!\()|PEEK/i.test(code(f)), `${f} has no peek left`);
  }
});

Deno.test('the waiver order says "not read yet" apart from "failed", so the row can hold its place', () => {
  assert(code('lib/claims/useClaims.ts').includes('WaiverRow[] | null | undefined'));
});

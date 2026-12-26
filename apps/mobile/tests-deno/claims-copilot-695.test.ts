/**
 * PR #695, Copilot's review of d69eb5ab: the six findings that were real, each pinned here.
 *
 *   cd apps/mobile/tests-deno && deno test claims-copilot-695.test.ts
 *
 *   1. a failed Equal stakes preview is NOT "no freed slot" (it offered a drop, which sells a holding for nothing)
 *   2. a slotted BUDGET league needs the slot answer AND the money answer (the server's two answers are separate by contract)
 *   3. the pending-claims list belongs to whoever is signed in: a second manager on the phone never sees the first one's
 *   4. the Claims report row stays at the top of Activity when nothing has been bought or sold yet
 *   5. the report's day card scrolls (the server names every day a claim filled, with no limit)
 *   6. a claim that WENT IN but could not be read back is never left invisible
 * (Finding 7, the plus at the market close, is a product question and has no code change here.)
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { dayCardMaxHeight } from '../lib/activity/activity.ts';
import { createClaimsStore, type ClaimsIo } from '../lib/claims/claimsStore.ts';
import { OPEN_SPOT_KEY, eligibleSales, readPaying, type EligibleInput } from '../lib/claims/composer.ts';
import { parseStocksKnob } from '../lib/stocks/seamStocks.ts';
import { SOURCES } from './sourceManifest.generated.ts';

const held = [{ symbol: 'NVDA', quantity: 1 }, { symbol: 'COST', quantity: 2 }];
const syms = (r: ReturnType<typeof eligibleSales>) => (r.kind === 'ready' ? r.options.map((o) => o.symbol) : r.kind);

// ── 1. A failed preview is not "no freed slot" ──────────────────────────────

Deno.test('1. Equal stakes: a preview that could not be read is NOT "no freed slot" (no drops are offered)', () => {
  assertEquals(readPaying(null), { kind: 'failed' }, 'the call failed or was refused');
  assertEquals(readPaying(undefined), { kind: 'failed' });
  assertEquals(readPaying({ stakeMode: 'budget_cap', sources: [] }), { kind: 'failed' }, 'an answer for another stake mode says nothing about this one');
  assertEquals(readPaying({ stakeMode: null, sources: [] }), { kind: 'failed' });
  assertEquals(readPaying({ stakeMode: 'fixed_notional', sources: [] }), { kind: 'none' }, 'an ANSWERED empty list is none open');
  // A non-empty list whose oldest source cannot be read is NOT "none": that would offer a drop over a freed slot that may well pay.
  for (const bad of [{ symbol: 'TSLA', amount: Number.NaN }, { symbol: 'TSLA', amount: Infinity }, { symbol: '', amount: 10 }]) {
    assertEquals(readPaying({ stakeMode: 'fixed_notional', sources: [bad, { symbol: 'KO', amount: 1 }] }), { kind: 'failed' }, JSON.stringify(bad));
  }
  assertEquals(readPaying({ stakeMode: 'fixed_notional', sources: [{ symbol: 'jpm', amount: 2012.4 }, { symbol: 'KO', amount: 1 }] }), { kind: 'slot', slot: { symbol: 'JPM', amount: 2012.4 } });

  const eq: EligibleInput = { mode: 'open', stakeMode: 'fixed_notional', holdings: held, rosterFull: false, freedSlotOpen: false };
  assertEquals(syms(eligibleSales(eq, 'AMGN')), ['NVDA', 'COST'], 'none open: the drops');
  assertEquals(eligibleSales({ ...eq, freedSlotOpen: true }, 'AMGN'), { kind: 'direct' });
  assertEquals(eligibleSales({ ...eq, freedSlotOpen: null }, 'AMGN'), { kind: 'unavailable' }, 'unknown: nothing is offered, no drop and no direct');
  assertEquals(eligibleSales({ ...eq, freedSlotOpen: null, holdings: [] }, 'AMGN'), { kind: 'unavailable' });
});

Deno.test('1. the composer reads the preview through readPaying and offers Try again with the approved line (source guard)', () => {
  const src = SOURCES['components/money/ClaimComposer.tsx'];
  assert(src.includes('readPaying(p)'), 'the preview is read through readPaying, never `p ? … : null`');
  assert(src.includes("paying.kind === 'failed' ? null"), 'a failed read reaches eligibleSales as null');
  assert(src.includes('claim-composer-paying-retry') && src.includes('onPress={retryPaying}'), 'Try again asks again');
  assert(src.includes('fundingUnknown ? COPY.cantReach'), "the line is the app's existing couldn't-reach line");
});

// ── 2. A slotted budget league needs both answers ─────────────────────────

const slotted: EligibleInput = {
  mode: 'gated',
  stakeMode: 'budget_cap',
  holdings: held,
  rosterFull: false,
  freedSlotOpen: false,
};

Deno.test('2. slotted budget league: a free slot it fits is NOT enough when the budget says no with no drop', () => {
  const fit = { freeSlotFits: true, saleFits: { NVDA: true, COST: true }, budgetFits: { [OPEN_SPOT_KEY]: false } };
  const r = eligibleSales({ ...slotted, fit }, 'AMGN');
  assertEquals(syms(r), ['NVDA', 'COST'], 'not "no list": a drop is needed to cover it');
  assertEquals(r.kind === 'ready' && r.note, 'costs_more', 'with the existing one plain line');
  assertEquals(eligibleSales({ ...slotted, fit: { freeSlotFits: true, budgetFits: { [OPEN_SPOT_KEY]: true } } }, 'AMGN'), { kind: 'direct' }, 'the budget says yes: no list');
  assertEquals(eligibleSales({ ...slotted, fit: { freeSlotFits: true } }, 'AMGN'), { kind: 'direct' }, 'the budget not answered is unknown, not no');
  assertEquals(eligibleSales({ ...slotted, holdings: [], fit: { freeSlotFits: true, budgetFits: { [OPEN_SPOT_KEY]: false } } }, 'AMGN'), { kind: 'nothing', why: 'budget' }, 'nothing to drop: costs more than the budget');
});

Deno.test('2. slotted budget league: a drop must make room AND cover (the budget answer is final on the drop picked)', () => {
  const fit = { freeSlotFits: false, saleFits: { NVDA: true, COST: true }, budgetFits: { 'sale:NVDA': false, 'sale:COST': true } };
  const r = eligibleSales({ ...slotted, rosterFull: true, fit }, 'AMGN');
  assertEquals(r.kind === 'ready' && r.options.map((o) => [o.symbol, o.fits]), [['NVDA', false], ['COST', true]], 'the money answer rides on each drop, so Claim stays off on a no');
  assertEquals(eligibleSales({ ...slotted, rosterFull: true, fit: { ...fit, budgetFits: { 'sale:NVDA': false, 'sale:COST': false } } }, 'AMGN'), { kind: 'nothing', why: 'cover' });
  // The app's covering rule (parity-tested against the server in claims-coverage.test.ts) hides a drop that falls short.
  const covered = eligibleSales({ ...slotted, rosterFull: true, fit: { freeSlotFits: false, saleFits: { NVDA: true, COST: true } }, coverage: { 'sale:NVDA': false, 'sale:COST': true } }, 'AMGN');
  assertEquals(syms(covered), ['COST']);
  // A drop that covers but does not make room is not offered either.
  assertEquals(syms(eligibleSales({ ...slotted, rosterFull: true, fit: { freeSlotFits: false, saleFits: { NVDA: false, COST: true }, budgetFits: { 'sale:COST': true } } }, 'AMGN')), ['COST']);
  assertEquals(eligibleSales({ ...slotted, rosterFull: true, fit: { freeSlotFits: false, saleFits: { NVDA: false, COST: false } } }, 'AMGN'), { kind: 'nothing', why: 'room' });
});

Deno.test('2. a slotted league that is not a budget league ignores the money answers (price tiers, Equal stakes)', () => {
  for (const stakeMode of ['price_tiers', 'fixed_notional']) {
    const base = { ...slotted, stakeMode };
    const fit = { freeSlotFits: true, budgetFits: { [OPEN_SPOT_KEY]: false } };
    assertEquals(eligibleSales({ ...base, fit }, 'AMGN'), { kind: 'direct' }, stakeMode);
    assertEquals(syms(eligibleSales({ ...base, fit: { saleFits: { NVDA: true, COST: false }, budgetFits: { 'sale:NVDA': false } }, coverage: { 'sale:NVDA': false } }, 'AMGN')), ['NVDA'], stakeMode);
  }
});

Deno.test('2. the composer waits for the open-spot money answer in a slotted budget league too (source guard)', () => {
  const src = SOURCES['components/money/ClaimComposer.tsx'];
  assert(src.includes("(rows.mode === 'open' || rows.mode === 'gated') && stakeMode === 'budget_cap' && !rosterFull && !fitState.settled.includes(OPEN_SPOT_KEY)"));
});

// ── 3. The list belongs to whoever is signed in ───────────────────────────

const claimRows = (...s: [string, string | null, number][]) => s.map(([symbol, sell_symbol, claim_order]) => ({ symbol, sell_symbol, run_date: '2026-11-23', claim_order }));

function identityIo(over: Partial<ClaimsIo> = {}) {
  // The server answers each person their OWN rows (RLS).
  const rowsFor: Record<string, ReturnType<typeof claimRows>> = {
    ana: claimRows(['AMGN', 'DIS', 1], ['SHOP', null, 2]),
    ben: claimRows(['KO', null, 1]),
  };
  let who: string | null = 'ana';
  const io: ClaimsIo = {
    read: () => Promise.resolve({ data: who ? rowsFor[who] : [], error: null }),
    place: () => Promise.resolve({ data: { ok: true }, error: null }),
    cancel: () => Promise.resolve({ data: { ok: true, cancelled: true }, error: null }),
    setOrder: () => Promise.resolve({ data: { ok: true }, error: null }),
    ...over,
  };
  return { io, signIn: (u: string | null) => { who = u; }, identity: () => who };
}
const mine = (s: ReturnType<typeof createClaimsStore>) => s.peek('L').claims.map((c) => `${c.symbol}${c.sellSymbol ? `/${c.sellSymbol}` : ''}`).join(',');

Deno.test('3. a different person signed in on the same phone never sees the previous one\'s claims or drops', async () => {
  const t = identityIo();
  const store = createClaimsStore(t.io, t.identity);
  await store.load('L');
  assertEquals(mine(store), 'AMGN/DIS,SHOP');
  t.signIn('ben');
  assertEquals(mine(store), '', 'a render between the switch and the next read shows nothing of the old list');
  assertEquals(store.peek('L').status, 'idle');
  await store.load('L');
  assertEquals(mine(store), 'KO', "ben's own list, read for ben");
});

Deno.test('3. a read that fails for the new person has nothing old to fall back on', async () => {
  const t = identityIo();
  const store = createClaimsStore(t.io, t.identity);
  await store.load('L');
  t.signIn('ben');
  t.io.read = () => Promise.resolve({ data: null, error: { message: 'x' } });
  await store.load('L', true);
  assertEquals(mine(store), '', "ana's claims do not survive as the failed-refresh snapshot");
  assertEquals(store.peek('L').status, 'failed');
});

Deno.test('3. a read still in flight when the person changes is dropped, never applied to the new person', async () => {
  const t = identityIo();
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  t.io.read = async () => {
    await gate;
    return { data: claimRows(['AMGN', 'DIS', 1]), error: null }; // ana's rows, answered late
  };
  const store = createClaimsStore(t.io, t.identity);
  const pending = store.load('L');
  t.signIn('ben');
  store.clearNotice('L'); // any call after the switch drops ana's lists and her reads in flight
  release();
  await pending;
  assertEquals(mine(store), '', "ana's late answer is not ben's list");
  assertEquals(store.peek('L').status, 'idle');
  t.io.read = () => Promise.resolve({ data: claimRows(['KO', null, 1]), error: null });
  await store.load('L');
  assertEquals(mine(store), 'KO');
});

Deno.test('3. a write still in flight when the person changes does not touch the new person\'s list', async () => {
  const t = identityIo();
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  t.io.cancel = async () => {
    await gate;
    return { data: { ok: true, cancelled: true }, error: null };
  };
  const store = createClaimsStore(t.io, t.identity);
  await store.load('L');
  const cancelling = store.cancel('L', 'AMGN');
  t.signIn('ben');
  await store.load('L');
  release();
  assertEquals(await cancelling, null, "ana's cancel answers nobody now");
  assertEquals(mine(store), 'KO');
  assertEquals(store.peek('L').busy, false);
});

Deno.test('3. the same person keeps their list across calls; a store with no sign-in behaves as before', async () => {
  const t = identityIo();
  const store = createClaimsStore(t.io, t.identity);
  await store.load('L');
  await store.load('L');
  assertEquals(mine(store), 'AMGN/DIS,SHOP');
  const plain = createClaimsStore(t.io);
  await plain.load('L');
  assertEquals(plain.peek('L').claims.length, 2);
});

Deno.test('3. the hook feeds the store the LIVE session and re-reads when the person changes (source guard)', () => {
  const src = SOURCES['lib/claims/useClaims.ts'];
  assert(src.includes('createClaimsStore(claimsIo, () => getLiveSession().userId, invalidatePortfolioLedger)'));
  assert(src.includes('[leagueId, userId]'), 'the signed-in person is a dependency of the load');
});

// ── 6. A claim that went in is never left invisible ────────────────────────

Deno.test('6. place went in but the read-after failed once: one more try, and the new claim shows', async () => {
  let server = claimRows(['A', null, 1]);
  let failNext = 0;
  const io: ClaimsIo = {
    read: () => (failNext-- > 0 ? Promise.resolve({ data: null, error: { message: 'x' } }) : Promise.resolve({ data: server, error: null })),
    place: (_l, s) => { server = [...server, ...claimRows([s, null, 2])]; return Promise.resolve({ data: { ok: true }, error: null }); },
    cancel: () => Promise.resolve({ data: { ok: true }, error: null }),
    setOrder: () => Promise.resolve({ data: { ok: true }, error: null }),
  };
  const store = createClaimsStore(io);
  await store.load('L');
  failNext = 1;
  assertEquals(await store.place('L', 'B', null), { ok: true });
  assertEquals(store.peek('L').claims.map((c) => c.symbol), ['A', 'B']);
  assertEquals(store.peek('L').stale, false);
});

Deno.test('6. place went in but the list cannot be read back: ok, marked stale, and the next load reads it again', async () => {
  let server = claimRows(['A', null, 1]);
  let reading = true;
  const io: ClaimsIo = {
    read: () => (reading ? Promise.resolve({ data: server, error: null }) : Promise.resolve({ data: null, error: { message: 'x' } })),
    place: (_l, s) => { server = [...server, ...claimRows([s, null, 2])]; return Promise.resolve({ data: { ok: true }, error: null }); },
    cancel: () => Promise.resolve({ data: { ok: true }, error: null }),
    setOrder: () => Promise.resolve({ data: { ok: true }, error: null }),
  };
  const store = createClaimsStore(io);
  await store.load('L');
  reading = false;
  assertEquals(await store.place('L', 'B', null), { ok: true }, 'the claim IS placed');
  assertEquals(store.peek('L').claims.map((c) => c.symbol), ['A'], 'the list is the old snapshot');
  assertEquals(store.peek('L').stale, true, 'but it says so');
  reading = true;
  await store.load('L'); // not forced: a stale list is read again
  assertEquals(store.peek('L').claims.map((c) => c.symbol), ['A', 'B']);
  assertEquals(store.peek('L').stale, false);
  let reads = 0;
  const counting = createClaimsStore({ ...io, read: () => { reads++; return Promise.resolve({ data: server, error: null }); } });
  await counting.load('L');
  await counting.load('L');
  assertEquals(reads, 1, 'a list that is not stale is still read once');
});

Deno.test('6. a cancel and a reorder that went in get the same read-back; the hook retries a stale list once, shortly (source guard)', async () => {
  let reading = true;
  const io: ClaimsIo = {
    read: () => (reading ? Promise.resolve({ data: claimRows(['A', null, 1], ['B', null, 2]), error: null }) : Promise.resolve({ data: null, error: { message: 'x' } })),
    place: () => Promise.resolve({ data: { ok: true }, error: null }),
    cancel: () => Promise.resolve({ data: { ok: true, cancelled: true }, error: null }),
    setOrder: () => Promise.resolve({ data: { ok: true }, error: null }),
  };
  const store = createClaimsStore(io);
  await store.load('L');
  reading = false;
  assertEquals(await store.reorder('L', ['B', 'A']), true);
  assertEquals(store.peek('L').stale, true);
  assertEquals(await store.cancel('L', 'A'), true);
  assertEquals(store.peek('L').claims.map((c) => c.symbol), ['B'], 'a cancel is shown at once, and flagged');
  const src = SOURCES['lib/claims/useClaims.ts'];
  assert(src.includes('setTimeout(() => void claimsStore.load(leagueId), STALE_RETRY_MS)'));
});

// ── 4. The report row stays when Activity is empty ───────────────────────

Deno.test('4. Activity: the Claims report row sits at the top whether or not anything was bought or sold (source guard)', () => {
  const src = SOURCES['components/game/ActivityList.tsx'].replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  assert(!src.includes("if (state === 'none')"), 'no early return that drops the row');
  const row = src.indexOf('activity-claims-report');
  const empty = src.indexOf('activity-empty');
  assert(row > 0 && empty > row, 'the row comes first; "No buys or sells yet." is under it');
  assert(src.includes("state === 'none' ? ("), 'the message is shown by state, in the one render');
  assert(src.includes("!activity.hasMore && state === 'some'"), 'the credit line still waits for a list');
});

// ── 5. The day card scrolls ───────────────────────────────────────────────

Deno.test('5. the open day card is capped to the room below the date, and never below three rows', () => {
  assertEquals(dayCardMaxHeight(800, 200, 34, 12, 132), 554);
  assertEquals(dayCardMaxHeight(800, 700, 34, 12, 132), 132, 'never squeezed below its date and two days');
  assertEquals(dayCardMaxHeight(800, -20, 0, 0, 132), 800, 'a negative top is the window top');
});

Deno.test('5. the card carries that cap and the days scroll inside it (source guard)', () => {
  const src = SOURCES['components/game/ClaimsReportScreen.tsx'].replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  assert(src.includes('maxHeight: dayCardMaxHeight(windowHeight,'));
  const card = src.indexOf('claims-report-days-list');
  const days = src.indexOf('claims-report-day-${d}');
  assert(card > 0 && days > card, 'the day rows sit inside the card\'s ScrollView');
  assert(src.includes('cardList: { flexShrink: 1, flexGrow: 0 }'));
});

// ── The capture knob for finding 1's state ─────────────────────────────────

Deno.test('the previewfail knob: parsed like the others, seam-only, and nothing else turns on with it', () => {
  assertEquals(parseStocksKnob('marketclosed,previewfail').previewFail, true);
  assertEquals(parseStocksKnob(' PreviewFail ').previewFail, true, 'trimmed and case-blind, like the others');
  for (const raw of [undefined, null, '', 'marketclosed', 'proceeds,proceedsmany', 'preview', 'previewfailed']) assertEquals(parseStocksKnob(raw).previewFail, false, String(raw));
  const on = parseStocksKnob('previewfail');
  assertEquals(Object.entries(on).filter(([, v]) => v === true).map(([k]) => k), ['previewFail'], 'it sets only its own flag');
  const src = SOURCES['lib/money/recordTrade.ts'];
  assert(src.includes('const STOCKS_FIXTURE_KNOB = SEAM_ON ? process.env.EXPO_PUBLIC_STOCKS_FIXTURE : undefined;'), 'the knob is read only under the capture seam');
  const seam = src.indexOf('if (SEAM_ON) {\n    if (SEAM_PREVIEW_FAIL) return null;');
  const live = src.indexOf("supabase.functions.invoke('record-trade', { body })", seam);
  assert(seam > 0 && live > seam, 'the null is returned inside the seam branch, before any real call');
});

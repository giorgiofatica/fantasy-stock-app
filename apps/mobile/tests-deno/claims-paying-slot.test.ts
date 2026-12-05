/**
 * Call 4, #call-equal-open (Giorgio: yes): an Equal stakes (fixed_notional) claim with a freed slot shows the slot that pays as a ticked row,
 * "{symbol} slot" and its cash. This pins that the row is EXACTLY the slot the run will spend and that the cash is the proceeds as RECORDED.
 *
 *   cd apps/mobile/tests-deno && deno test .
 *
 * The preview builds `sources` from fixedNotionalFunding (record-trade/index.ts: `funding.open.map(...)`); the run's resolveFunding takes
 * `state.open[0]` of that same function over the same ledger order (created_at, then id). Both run here on the same fixtures, as the coverage
 * parity test does, and the app's payingSlot() must name the same trade and the same amount.
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { fixedNotionalFunding, resolveFunding, type PickRow, type TradeRow } from '../../../supabase/functions/_shared/draft-validation.ts';
import { payingSlot } from '../lib/claims/composer.ts';
import { readPreviewAnswer } from '../lib/money/previewAnswer.ts';
import { eligibleSales, type EligibleInput } from '../lib/claims/composer.ts';
import { SOURCES } from './sourceManifest.generated.ts';

const ME = 'aaaaaaaa-0000-4000-8000-000000000001';
const OTHER = 'bbbbbbbb-0000-4000-8000-000000000002';

const sell = (id: string, symbol: string, total: number, at: string, user = ME): TradeRow =>
  ({ id, user_id: user, symbol, action: 'sell', quantity: 1, price: total, total_value: total, created_at: at, funded_by_trade_id: null, slot_id: null });
const buy = (id: string, symbol: string, at: string, fundedBy: string | null = null, user = ME): TradeRow =>
  ({ id, user_id: user, symbol, action: 'buy', quantity: 1, price: 10, total_value: 10, created_at: at, funded_by_trade_id: fundedBy, slot_id: null });

/** What record-trade's preview sends: index.ts maps funding.open exactly so. */
const previewSources = (trades: TradeRow[], picks: PickRow[] = []) =>
  fixedNotionalFunding(ME, picks, trades).open.map((o) => ({ trade_id: o.tradeId, symbol: o.symbol, amount: o.amount }));

/** What the run spends for a claim naming no sale: resolveFunding's pick over the same state. */
function runSpends(trades: TradeRow[]) {
  const r = resolveFunding(fixedNotionalFunding(ME, [], trades), 1000, undefined);
  return r.ok && r.source.kind === 'proceeds' ? { tradeId: r.source.tradeId, amount: r.source.amount } : null;
}

Deno.test('one freed slot: the row names it and its recorded cash; the run spends that same sale', () => {
  const trades = [sell('s1', 'TSLA', 1492.4, '2026-11-20T15:00:00Z')];
  assertEquals(payingSlot(previewSources(trades)), { symbol: 'TSLA', amount: 1492.4 });
  assertEquals(runSpends(trades), { tradeId: 's1', amount: 1492.4 });
});

Deno.test('several freed slots: ONE row, the OLDEST; the run spends the same one', () => {
  const trades = [sell('s2', 'KO', 2104.1, '2026-11-24T15:00:00Z'), sell('s1', 'TSLA', 1492.4, '2026-11-20T15:00:00Z'), sell('s3', 'NVDA', 900, '2026-11-26T15:00:00Z')];
  const sources = previewSources(trades);
  assertEquals(sources.length, 3, 'the preview lists them all');
  assertEquals(payingSlot(sources), { symbol: 'TSLA', amount: 1492.4 }, 'the app shows only the oldest');
  assertEquals(runSpends(trades)?.tradeId, sources[0].trade_id);
  assertEquals(runSpends(trades)?.amount, 1492.4);
});

Deno.test('a full roster: no freed slot, no row (the drops show instead)', () => {
  assertEquals(payingSlot(previewSources([])), null);
  assertEquals(payingSlot([]), null);
  assertEquals(payingSlot(null), null);
  assertEquals(payingSlot(undefined), null);
  const full: EligibleInput = { mode: 'open', stakeMode: 'fixed_notional', holdings: [{ symbol: 'NVDA', quantity: 1 }, { symbol: 'COST', quantity: 1 }], rosterFull: false, freedSlotOpen: false };
  const r = eligibleSales(full, 'AMGN');
  assertEquals(r.kind === 'ready' && r.options.map((o) => o.symbol), ['NVDA', 'COST']);
  assertEquals(eligibleSales({ ...full, freedSlotOpen: true }, 'AMGN'), { kind: 'direct' }, 'a freed slot: no list');
});

Deno.test('a source with no usable amount or symbol gives NO row, so the composer never renders "$NaN"', () => {
  const bad = (amount: unknown, symbol = 'TSLA') => payingSlot([{ symbol, amount } as unknown as { symbol: string; amount: number }]);
  for (const amount of [Number.NaN, Infinity, -Infinity, '1492.40', '', null, undefined, {}]) assertEquals(bad(amount), null, String(amount));
  assertEquals(bad(1492.4, ''), null, 'no symbol, no row');
  // Only the FIRST source is read: a good second one never rescues a bad oldest, and a bad second one never matters.
  assertEquals(payingSlot([{ symbol: 'TSLA', amount: Number.NaN }, { symbol: 'KO', amount: 10 }]), null);
  assertEquals(payingSlot([{ symbol: 'TSLA', amount: 5 }, { symbol: 'KO', amount: Number.NaN }]), { symbol: 'TSLA', amount: 5 });
  assertEquals(payingSlot([{ symbol: 'TSLA', amount: 0 }]), { symbol: 'TSLA', amount: 0 }, 'a recorded zero is a number, not missing');
});

Deno.test('the cash is what the sale RECORDED (total_value), never price x quantity worked out again', () => {
  // 3 shares at a recorded price of 100.004 each, total_value rounded to the cent by the server: 300.01 (not 300.012).
  const t: TradeRow = { id: 's1', user_id: ME, symbol: 'AAA', action: 'sell', quantity: 3, price: 100.004, total_value: 300.01, created_at: '2026-11-20T15:00:00Z', funded_by_trade_id: null, slot_id: null };
  assertEquals(payingSlot(previewSources([t]))?.amount, 300.01);
  assertEquals(runSpends([t])?.amount, 300.01);
});

Deno.test('ordering parity over many ledgers: the first source is the slot resolveFunding spends (earlier buys, named sales, equal timestamps, other managers)', () => {
  let seed = 7;
  const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  let withSlot = 0;
  for (let c = 0; c < 400; c++) {
    const trades: TradeRow[] = [];
    const n = 1 + Math.floor(rand() * 6);
    for (let i = 0; i < n; i++) {
      // A few timestamps share a minute, so the tie-break (array order) is exercised.
      const at = `2026-11-${10 + Math.floor(rand() * 4)}T1${Math.floor(rand() * 3)}:00:00Z`;
      const r = rand();
      if (r < 0.55) trades.push(sell(`s${i}`, `SYM${i}`, Math.round(rand() * 300000) / 100, at, rand() < 0.15 ? OTHER : ME));
      else if (r < 0.8) trades.push(buy(`b${i}`, `BUY${i}`, at)); // a NULL-funded buy takes the oldest open proceeds
      else {
        const named = trades.filter((t) => t.action === 'sell' && t.user_id === ME);
        trades.push(buy(`b${i}`, `BUY${i}`, at, named.length ? named[Math.floor(rand() * named.length)].id! : null));
      }
    }
    const sources = previewSources(trades);
    const run = runSpends(trades);
    if (sources.length === 0) {
      assertEquals(run, null);
      assertEquals(payingSlot(sources), null);
      continue;
    }
    withSlot++;
    const shown = payingSlot(sources)!;
    assertEquals(shown.symbol, sources[0].symbol.toUpperCase());
    assertEquals(shown.amount, run?.amount, `the cash shown is the cash the run spends (case ${c})`);
    assertEquals(sources[0].trade_id, run?.tradeId, `the slot shown is the slot the run spends (case ${c})`);
  }
  assert(withSlot > 100, `compared ${withSlot} ledgers with a freed slot`);
});

Deno.test('the app keeps the preview\'s order and amounts through its own reader', async () => {
  const body = { ok: true, stake_mode: 'fixed_notional', stake: 1000, unfilled_slots: 0, slots: [], sources: [
    { trade_id: 's1', symbol: 'tsla', amount: 1492.4 }, { trade_id: 's2', symbol: 'KO', amount: 2104.1 },
  ] };
  const a = await readPreviewAnswer({ data: body, error: null });
  assert(a && a.kind === 'ok');
  assertEquals(payingSlot(a.preview.sources), { symbol: 'TSLA', amount: 1492.4 });
});

Deno.test('the composer draws it as call 4 says: one ticked row from the recorded cash, no worked-out price, no new words', () => {
  const src = SOURCES['components/money/ClaimComposer.tsx'].replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  // The preview is read through readPaying (composer.ts), which takes the FIRST source through payingSlot: the oldest open proceeds.
  assert(src.includes('readPaying(p)') && src.includes('mark="pay"') && src.includes('formatMoney(slotRead.amount)'));
  assert(SOURCES['lib/claims/composer.ts'].includes('const slot = payingSlot(preview.sources);'), 'the slot is the preview\'s first source');
  assert(src.includes('CLAIM_COPY.freedSlot(slotRead.symbol)'), '"{symbol} slot" is the live review\'s own');
  assert(!/quoteOf\(slotRead|useSheetPrices\([^)]*slotRead/.test(src), 'the cash is never read from a quote');
});

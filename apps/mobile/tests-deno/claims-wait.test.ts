// claims can wait for a price (plan 2026-12-18, section 11, 2026-12-25): the time a claim shows never names a moment that has
// passed, the lock on a sale says so without a Try again, and a price refusal names the leg of a swap the server named.
import { assert, assertEquals } from 'jsr:@std/assert';

import { claimedLine, claimRowSpoken, claimRunTimes, fillLabel, waiverCard, type ClaimMarket, type PendingClaim } from '../lib/claims/claims.ts';
import { CLAIM_COPY } from '../lib/claims/copy.ts';
import { writeRefusal } from '../lib/claims/refusals.ts';
import { readRecordTradeOutcome } from '../lib/money/recordTradeOutcome.ts';
import { refusalCopy } from '../lib/money/refusals.ts';
import { initialReview, reviewReducer } from '../lib/money/reviewMachine.ts';
import { reviewPresentation } from '../lib/money/reviewPresentation.ts';
import { refusalSubject } from '../lib/money/swapPlan.ts';
import { statusLine } from '../lib/stocks/watchlist.ts';
import { etWallClockToUtcIso, type MarketCalendarSession } from '../lib/time/marketWeek.ts';
import { calendarFor, marketAt } from './hours-fixtures.ts';

const PT = 'America/Los_Angeles';
const claim = (runDate: string, symbol = 'IX'): PendingClaim => ({ symbol, sellSymbol: 'TEM', runDate, order: 1 });
const regular = calendarFor('regular');
const extended = calendarFor('extended');
const et = (date: string, time: string) => Date.parse(etWallClockToUtcIso(date, time)!);
const label = (cal: MarketCalendarSession[], runDate: string, ms: number, zone = PT, market: ClaimMarket | null = marketAt(cal, new Date(ms))) =>
  fillLabel(runDate, cal, market, zone, new Date(ms));

// Monday Dec 7: the longer hours open its window Sunday 9:00 PM Eastern, the regular open is Monday 9:30.
const WINDOW = et('2026-12-06', '21:00:00');
const OPEN = et('2026-12-07', '09:30:00');

Deno.test('longer hours: the window\'s opening, then "by" the regular open, then nothing, at the exact instants', () => {
  assertEquals(label(extended, '2026-12-07', WINDOW - 1), 'Sun 6:00 PM PT');
  assertEquals(label(extended, '2026-12-07', WINDOW), 'by Mon 6:30 AM PT');
  assertEquals(label(extended, '2026-12-07', OPEN - 1), 'by Mon 6:30 AM PT');
  assertEquals(label(extended, '2026-12-07', OPEN), null);
  assertEquals(label(extended, '2026-12-07', OPEN + 86_400_000), null, 'a day later, still waiting');
  // The calendar alone (no market row) says the same.
  assertEquals(label(extended, '2026-12-07', WINDOW, PT, null), 'by Mon 6:30 AM PT');
  assertEquals(label(extended, '2026-12-07', OPEN, PT, null), null);
});

Deno.test('regular hours: the middle state never appears', () => {
  assertEquals(label(regular, '2026-12-07', OPEN - 1), 'Mon 6:30 AM PT');
  assertEquals(label(regular, '2026-12-07', OPEN), null);
  for (let ms = WINDOW; ms < OPEN + 3_600_000; ms += 600_000) assert(!label(regular, '2026-12-07', ms)?.startsWith('by '));
});

Deno.test('another phone zone reads its own weekday and time', () => {
  assertEquals(label(extended, '2026-12-07', WINDOW, 'America/New_York'), 'by Mon 9:30 AM ET');
  assertEquals(label(extended, '2026-12-07', WINDOW, 'Asia/Tokyo'), 'by Mon 11:30 PM GMT+9');
});

Deno.test('a holiday-shortened week: after MLK Monday, Tuesday\'s claim reads by Tuesday\'s open from Monday evening', () => {
  assertEquals(label(extended, '2027-01-19', et('2027-01-18', '21:00:00') - 1), 'Mon 6:00 PM PT');
  assertEquals(label(extended, '2027-01-19', et('2027-01-18', '21:00:00')), 'by Tue 6:30 AM PT');
  assertEquals(label(extended, '2027-01-19', et('2027-01-19', '09:30:00')), null);
  // A half day keeps the same open.
  assertEquals(label(extended, '2026-11-27', et('2026-11-27', '09:30:00') - 1), 'by Fri 6:30 AM PT');
});

Deno.test('no calendar row: the market row\'s opening before it, and afterwards no time, never a guessed one', () => {
  const missing = extended.filter((s) => s.sessionDate !== '2026-12-07');
  const saturday = marketAt(extended, new Date(WINDOW - 1));
  const sunday = marketAt(extended, new Date(WINDOW));
  assertEquals(label(missing, '2026-12-07', WINDOW - 1, PT, saturday), 'Sun 6:00 PM PT');
  assertEquals(label(missing, '2026-12-07', WINDOW, PT, sunday), null);
});

Deno.test('claims with different run dates: each row reads its own state, and the card says no shared time', () => {
  const claims = [claim('2026-12-07', 'IX'), claim('2026-12-08', 'KO'), claim('2026-12-09', 'UPS')];
  const whenOf = (d: string) => label(extended, d, et('2026-12-07', '21:00:00'));
  const times = claimRunTimes(claims, whenOf);
  assertEquals(times, { shared: null, perRow: true });
  assertEquals(claims.map((c) => whenOf(c.runDate)), [null, 'by Tue 6:30 AM PT', 'Tue 6:00 PM PT']);
  assertEquals(
    claims.map((c, i) => claimRowSpoken(i + 1, c, { budgetLeague: false, when: whenOf(c.runDate) })),
    ['1, Buy IX, Sell TEM', '2, Buy KO, Sell TEM, fills by Tue 6:30 AM PT', '3, Buy UPS, Sell TEM, fills Tue 6:00 PM PT'],
  );
  assertEquals(waiverCard({ claimsReady: true, claimCount: 3, times, orderRead: true, mine: null }).fills, null);
});

Deno.test('the card, the claimed line and what VoiceOver reads change together', () => {
  const at = (ms: number) => {
    const now = new Date(ms);
    const line = claimedLine(claim('2026-12-07'), extended, marketAt(extended, now), PT, now);
    const times = claimRunTimes([claim('2026-12-07')], (d) => label(extended, d, ms));
    const card = waiverCard({ claimsReady: true, claimCount: 1, times, orderRead: true, mine: { place: 1, total: 6 } });
    const watching = statusLine({ owner: null, isDraftable: true, allowUndraftable: false, slotLine: null, roomless: false, claimedLine: line }).text;
    return [card.fills?.value ?? null, line, watching];
  };
  assertEquals(at(WINDOW - 1), ['Sun 6:00 PM PT', 'Claimed · fills Sun 6:00 PM PT', 'Claimed · fills Sun 6:00 PM PT']);
  assertEquals(at(WINDOW), ['by Mon 6:30 AM PT', 'Claimed · fills by Mon 6:30 AM PT', 'Claimed · fills by Mon 6:30 AM PT']);
  assertEquals(at(OPEN), [null, 'Claimed', 'Claimed']);
  // The rows and the card say the string they draw: no second wording for VoiceOver.
  const code = (f: string) => Deno.readTextFileSync(new URL(`../${f}`, import.meta.url));
  assert(code('components/stocks/ClaimsList.tsx').includes('[CLAIM_COPY.fills, card.fills.value]'));
  assert(code('components/stocks/MoversList.tsx').includes(', ${claimedLine}`'));
  assert(code('components/stocks/WatchingList.tsx').includes('claimedLine: claimRows.lineFor(r.symbol)'));
});

Deno.test('the screen is drawn again while a claim is pending, and reads the server\'s clock', () => {
  const code = (f: string) => Deno.readTextFileSync(new URL(`../${f}`, import.meta.url));
  const hook = code('lib/claims/useClaimRows.ts');
  assert(/if \(!pending\) return;\s*const id = setInterval\(\(\) => setTick\(\(n\) => n \+ 1\), 15_000\);/.test(hook));
  assert(hook.includes('const seasonNow = serverNow(market, now);') && hook.includes('now: seasonNow,') && hook.includes('claimMarket, zone, seasonNow)'));
  assert(code('components/stocks/ClaimsList.tsx').includes('claimLocked(c, marketCalendar, rows.now, rows.market)'));
});

// ── The sale a waiting claim holds ──────────────────────────────────

const refusedBy = async (body: Record<string, unknown>) => {
  const outcome = await readRecordTradeOutcome({ data: { ok: false, ...body }, error: null });
  const state = reviewReducer(reviewReducer(initialReview, { type: 'SUBMIT' }), { type: 'OUTCOME', outcome, zone: PT });
  assert(state.kind === 'refused' && outcome.kind === 'refused');
  const shown = (symbol: string) => reviewPresentation(state, { buttonLabel: 'Sell TEM', buttonRole: 'sell' }, { title: 'Sold', symbol, resolve: (id) => id });
  return { outcome, state, shown };
};

Deno.test('claim_locked: the short line and no Try again; claims_processing keeps the full line and its button', async () => {
  const locked = await refusedBy({ reason: 'claim_locked' });
  assertEquals(locked.shown('TEM').message, 'Claims are being processed.');
  assertEquals(locked.shown('TEM').footer, null);
  assertEquals(reviewReducer(locked.state, { type: 'RETRY' }), locked.state, 'nothing to retry');
  assertEquals(refusalCopy('claim_locked', { symbol: 'TEM' }).retryable, undefined);
  const busy = await refusedBy({ reason: 'claims_processing' });
  assertEquals(busy.shown('TEM').message, 'Claims are being processed. Try again in a minute.');
  assertEquals(busy.shown('TEM').footer, 'try_again');
});

Deno.test('claim_locked on a cancel or a reorder reads the same short line', () => {
  assertEquals(writeRefusal('claim_locked'), { line: CLAIM_COPY.claimsLocked, reload: true });
  assertEquals(CLAIM_COPY.claimsLocked, 'Claims are being processed.');
});

Deno.test('a swap with no live price names the leg the server named, either half', async () => {
  for (const [server, message] of [['TEM', 'TEM has no live price right now.'], ['IX', 'IX has no live price right now.']]) {
    const r = await refusedBy({ reason: 'no_live_price', symbol: server });
    assert(r.outcome.kind === 'refused');
    const subject = refusalSubject(r.outcome.reason, { buy: 'IX', sell: 'TEM', serverSymbol: r.outcome.symbol });
    assertEquals(r.shown(subject).message, message);
    assertEquals(r.shown(subject).footer, 'try_again');
  }
});

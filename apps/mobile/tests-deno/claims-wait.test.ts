// claims can wait for a price (plan 2026-12-18, section 11, 2026-12-25): the time a claim shows never names a moment that has
// passed, the lock on a sale says so without a Try again, and a price refusal names the leg of a swap the server named.
import { assert, assertEquals } from 'jsr:@std/assert';

import { claimedLine, claimRowSpoken, claimRunTimes, fillLabel, nextClaimChange, rowRunTime, waiverCard, type ClaimMarket, type PendingClaim } from '../lib/claims/claims.ts';
import { createClaimsStore } from '../lib/claims/claimsStore.ts';
import { onForeground, redrawDelay, REDRAW_CAP_MS, rereadWhileWaiting } from '../lib/claims/claimWatch.ts';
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

// ── The screen follows the clock, and a waiting claim is read again ─

const source = (f: string) => Deno.readTextFileSync(new URL(`../${f}`, import.meta.url));

Deno.test('the next redraw is the next opening, then the regular open, then none', () => {
  const next = (ms: number, claims = [claim('2026-12-07')]) => nextClaimChange(claims, extended, marketAt(extended, new Date(ms)), new Date(ms));
  assertEquals(next(WINDOW - 1), WINDOW);
  assertEquals(next(WINDOW), OPEN, 'the regular open, at which no read or market change announces anything');
  assertEquals(next(OPEN - 1), OPEN);
  assertEquals(next(OPEN), null);
  assertEquals(next(WINDOW, [claim('2026-12-08'), claim('2026-12-07')]), OPEN, 'the soonest of them all');
  assertEquals(next(WINDOW, []), null);
});

Deno.test('the redraw waits no longer than an hour, then works it out again', () => {
  const delay = (ms: number) => redrawDelay([claim('2026-12-07')], extended, null, new Date(ms));
  assertEquals(delay(WINDOW - 3 * 86_400_000), REDRAW_CAP_MS);
  assertEquals(REDRAW_CAP_MS, 3_600_000);
  assertEquals(delay(OPEN - 90_000), 90_000);
  assertEquals(delay(OPEN), null);
});

function fakeApp(currentState = 'active') {
  const listeners = new Set<(s: string) => void>();
  return {
    currentState,
    listeners,
    addEventListener(_: 'change', l: (s: string) => void) {
      listeners.add(l);
      return { remove: () => void listeners.delete(l) };
    },
    to(state: string) {
      this.currentState = state;
      for (const l of listeners) l(state);
    },
  };
}
function fakeTimers() {
  const running = new Map<number, { fn: () => void; ms: number }>();
  let id = 0;
  return {
    running,
    setInterval: (fn: () => void, ms: number) => (running.set(++id, { fn, ms }), id),
    clearInterval: (i: unknown) => void running.delete(i as number),
    tick: () => { for (const t of running.values()) t.fn(); },
  };
}

Deno.test('a claim past its opening is read again each minute, only with the app in front; otherwise there is no timer', () => {
  const app = fakeApp();
  const timers = fakeTimers();
  let reads = 0;
  assertEquals(rereadWhileWaiting(false, app, () => reads++, timers), undefined);
  assertEquals(timers.running.size, 0, 'no claim waiting: nothing runs');
  const stop = rereadWhileWaiting(true, app, () => reads++, timers)!;
  assertEquals([...timers.running.values()].map((t) => t.ms), [60_000]);
  timers.tick();
  app.to('background');
  timers.tick();
  app.to('active');
  timers.tick();
  assertEquals(reads, 2);
  stop();
  assertEquals(timers.running.size, 0);
});

Deno.test('return from the background runs once; a mere "inactive" does not', () => {
  const app = fakeApp();
  let runs = 0;
  const stop = onForeground(app, () => runs++);
  app.to('inactive');
  app.to('active');
  assertEquals(runs, 0);
  app.to('background');
  app.to('inactive');
  app.to('active');
  app.to('active');
  assertEquals(runs, 1);
  stop();
  assertEquals(app.listeners.size, 0);
});

Deno.test('a re-read of a loaded list never blanks it, a failed one keeps it, and none runs over a write', async () => {
  let fail = false;
  let reads = 0;
  let release = () => {};
  const rows = [{ symbol: 'IX', sell_symbol: null, run_date: '2026-12-07', claim_order: 1 }];
  const store = createClaimsStore({
    read: () => (reads++, Promise.resolve(fail ? { data: null, error: { message: 'x' } } : { data: rows, error: null })),
    place: () => Promise.reject(new Error('unused')),
    cancel: () => new Promise((r) => (release = () => r({ data: { ok: true }, error: null }))),
    setOrder: () => Promise.reject(new Error('unused')),
  });
  await store.load('L');
  const seen: string[] = [];
  store.subscribe(() => seen.push(`${store.peek('L').status}:${store.peek('L').claims.length}`));
  await store.load('L', true);
  fail = true;
  await store.load('L', true);
  assert(seen.every((x) => x === 'ready:1'), seen.join());
  assertEquals(store.peek('L').claims.length, 1);
  fail = false;
  const cancelling = store.cancel('L', 'IX');
  const before = reads;
  await store.load('L', true);
  assertEquals(reads, before, 'the write owns the list');
  release();
  await cancelling;
});

const claimRow = (symbol: string, claim_order: number, run_date = '2026-12-07') => ({ symbol, sell_symbol: null, run_date, claim_order });

Deno.test('a claim the server settled reads the holdings again; a carried claim, your own cancel and a failed read do not', async () => {
  let rows: unknown[] | null = [claimRow('IX', 1), claimRow('TCOM', 2)];
  const settled: string[] = [];
  const store = createClaimsStore({
    read: () => Promise.resolve(rows ? { data: rows, error: null } : { data: null, error: { message: 'x' } }),
    place: () => Promise.reject(new Error('unused')),
    cancel: () => (rows = [claimRow('IX', 1, '2026-12-08')], Promise.resolve({ data: { ok: true }, error: null })),
    setOrder: () => Promise.reject(new Error('unused')),
  }, () => 'me', (id) => settled.push(id));
  await store.load('L');
  rows = [claimRow('IX', 1, '2026-12-08'), claimRow('TCOM', 2)];
  await store.load('L', true);
  await store.cancel('L', 'TCOM');
  rows = null;
  await store.load('L', true);
  assertEquals(settled, []);
  rows = [];
  await store.load('L', true);
  assertEquals(settled, ['L'], 'IX filled');
  await store.load('L', true);
  assertEquals(settled, ['L'], 'once');
});

Deno.test('a claim just placed is not lost when a newer read overtakes its read and fails', async () => {
  const waiting: ((v: { data: unknown; error: unknown }) => void)[] = [];
  const store = createClaimsStore({
    read: () => new Promise((r) => waiting.push(r)),
    place: () => Promise.resolve({ data: { ok: true }, error: null }),
    cancel: () => Promise.reject(new Error('unused')),
    setOrder: () => Promise.reject(new Error('unused')),
  });
  const first = store.load('L');
  waiting.shift()!({ data: [], error: null });
  await first;
  const placing = store.place('L', 'IX', null);
  while (waiting.length < 1) await Promise.resolve();
  const newer = store.load('L', true);
  waiting[0]({ data: [claimRow('IX', 1)], error: null });
  waiting[1]({ data: null, error: { message: 'x' } });
  await Promise.all([placing, newer]);
  assertEquals(store.peek('L').stale, true, 'read again shortly');
  const again = store.load('L');
  waiting[2]({ data: [claimRow('IX', 1)], error: null });
  await again;
  assertEquals([store.peek('L').stale, store.peek('L').claims.length], [false, 1]);
});

Deno.test('a row says its own time only when the run dates differ', () => {
  const whenOf = (d: string) => `at ${d}`;
  assertEquals(rowRunTime({ perRow: true }, '2026-12-08', whenOf), 'at 2026-12-08');
  assertEquals(rowRunTime({ perRow: false }, '2026-12-08', whenOf), null);
});

Deno.test('wiring: the timers, the server\'s symbol, the per-row time and the movers line', () => {
  const hook = source('lib/claims/useClaimRows.ts');
  assert(hook.includes('const delay = redrawDelay(claims.state.claims, marketCalendar, claimMarket, seasonNow);'));
  assert(hook.includes('setTimeout(() => setTick((n) => n + 1), delay)') && hook.includes('}, [delay, tick]);'));
  assert(hook.includes('onForeground(AppState, () => setTick((n) => n + 1))'));
  assert(hook.includes('now: seasonNow,') && hook.includes('claimMarket, zone, seasonNow)'));
  const screen = source('components/stocks/StocksScreen.tsx');
  assert(screen.includes('claimRows.claims.state.claims.some((c) => claimLocked(c, marketCalendar, claimRows.now, claimRows.market))'));
  assert(screen.includes('useFocusEffect(useCallback(() => rereadWhileWaiting(waiting, AppState, rereadClaims), [waiting, rereadClaims]));'));
  assert(/const rereadClaims = useCallback\(\(\) => \{\s*reloadClaims\(\);\s*setClaimsReads\(\(n\) => n \+ 1\);/.test(screen), 'the list and the waiver order');
  assert(screen.includes('onForeground(AppState, rereadClaims)'));
  assert(source('lib/claims/useClaims.ts').includes('createClaimsStore(claimsIo, () => getLiveSession().userId, invalidatePortfolioLedger)'));
  assert(source('lib/claims/useClaims.ts').includes('order === null && was?.leagueId === leagueId ? was'), 'a failed re-read keeps the order');
  const list = source('components/stocks/ClaimsList.tsx');
  assert(list.includes('claimLocked(c, marketCalendar, rows.now, rows.market)'));
  assert(list.includes('whenFor={(c) => rowRunTime(times, c.runDate, whenOf)}') && list.includes('when={whenFor(c)}'));
  assert(list.includes('{when && large ? <Text') && list.includes('{when && !large ? <Text') && list.split('{keepTime(when)}</Text>').length === 3);
  const sheet = source('components/money/StockSheetBody.tsx');
  assert(sheet.includes('setServerSymbol(outcome.symbol ?? null);') && sheet.includes('refusalSubject(refusedReason, { buy: symbol, sell: pick, serverSymbol })'));
  const movers = source('components/stocks/MoversList.tsx');
  assert(movers.includes('{claimedLine ? keepTime(claimedLine) : row.name}</Text>') && movers.includes(', ${claimedLine}`'));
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

/**
 * The price supplier stand-in, request by request: what it answers when a stock is quiet, on which feed, and that the
 * answer never depends on the hours the app has in force. The requests are the app's own readers' where it has one.
 */
import { assert, assertEquals, assertThrows } from 'jsr:@std/assert';
import { PriceWorld, type QuietSpell } from './price_world.ts';
import type { Hours } from './added_hours.ts';
import { World, SYMBOLS } from './world.ts';
import { clock } from './boot.ts';
import { newReadBudget, readCurrentPrices } from '../../functions/claims-run/current-price.ts';
import { fetchSessionOpenPrices } from '../../functions/claims-run/open-price.ts';
import { fetchFillPrice } from '../../functions/_shared/alpaca-price.ts';
import { fetchWeekPrices } from '../../functions/_shared/week-price.ts';
import { fetchWeekEdgePrices, weekEndEdgeRequest, weekStartEdgeRequest } from '../../functions/_shared/week-edge-price.ts';
import { weekStartPriceRequest } from '../../functions/snapshot-week-start/plan.ts';
import { weekEndPriceRequest } from '../../functions/snapshot-week-end/close.ts';

const at = Date.parse, MIN = 60_000, D = 86_400_000;
const BOTH: Hours[] = ['regular', 'extended'];
const OPEN = at('2027-01-07T14:30:00Z'); // Thursday 9:30 AM ET
const CLOSE_BEFORE = at('2027-01-06T20:59:00Z'); // Wednesday's last minute
const NAMES = Array.from({ length: 60 }, (_, i) => `S${String.fromCharCode(65 + Math.floor(i / 26))}${String.fromCharCode(65 + (i % 26))}`);
const iso = (t: number) => new Date(t).toISOString();

function supplier(hours: Hours, spell?: Partial<QuietSpell>, seed = 1) {
  let now = at('2027-01-05T12:00:00Z');
  const w = new PriceWorld(seed, () => now, hours);
  if (spell) w.quiet({ symbols: ['SAA'], from: OPEN, to: OPEN + 13 * MIN, quote: 'none', elsewhere: false, ...spell });
  const go = (t: number) => { now = t; };
  const ask = async (path: string) => { const r = w.alpaca(new URL(`https://data.alpaca.markets/v2/stocks/${path}`)); return { status: r.status, body: await r.json() }; };
  const fetcher = (u: string) => { try { return Promise.resolve(w.alpaca(new URL(u))); } catch (e) { return Promise.reject(e); } };
  /** What a waiting claim's run reads, by the app's own code. */
  const read = async (t: number, symbols = ['SAA', 'SBB'], rule: 'today' | 'night' = 'today') => {
    go(t);
    const r = await readCurrentPrices({ symbols, rule, sessionOpenMs: OPEN, budget: newReadBudget() }, 'k', 's', () => t, fetcher);
    assertEquals([...r.fetchFailed, ...r.notRead, ...r.errors], [], `a failed read at ${iso(t)}`);
    return r;
  };
  return { w, go, ask, fetcher, read };
}

for (const hours of BOTH) {
  Deno.test(`${hours}: many stocks' overnight quotes are the overnight feed's, each as the one-stock request gives it`, async () => {
    const x = supplier(hours), T = at('2027-01-06T02:00:20Z'); // Tuesday 9:00:20 PM ET
    x.go(T);
    const many = await x.ask(`quotes/latest?symbols=${NAMES.join()}&feed=overnight`);
    let left = 0;
    for (const s of NAMES) {
      const one = await x.ask(`${s}/quotes/latest?feed=overnight`);
      assertEquals(many.body.quotes[s], one.body.quote, s);
      if (one.status === 404) left++;
    }
    assert(left > 0, 'no stock is without an overnight session');
    assert(Object.values(many.body.quotes as Record<string, { t: string }>).some((q) => T - at(q.t) < MIN), 'not one quote is fresh');
    assertEquals((await x.ask('quotes/latest?symbols=SAA,SBB&feed=sip')).status, 403);
    // and the app's own reading of it: a price for some, and the same one the world has
    const r = await x.read(T, NAMES, 'night');
    assert(r.prices.size > 10 && r.prices.size < NAMES.length, `${r.prices.size} live at night`);
    for (const s of NAMES) assertEquals(r.prices.has(s) ? Math.round(r.prices.get(s)! * 100) : null, x.w.added.live(s, T) && Math.round(x.w.added.live(s, T)!.price * 100), s);
  });

  Deno.test(`${hours}: a quiet stock's latest trade is the one before the spell, and the day has none`, async () => {
    const x = supplier(hours, {});
    x.go(OPEN + 5 * MIN);
    const before = x.w.tape('SAA', CLOSE_BEFORE);
    assertEquals((await x.ask('trades/latest?symbols=SAA,SBB&feed=iex')).body.trades.SAA, { t: iso(CLOSE_BEFORE), p: before, s: 100, x: 'V' });
    assertEquals((await x.ask('SAA/bars/latest?feed=iex')).body.bar.c, before);
    assertEquals((await x.ask('SAA/quotes/latest?feed=iex')).body.quote.t, iso(CLOSE_BEFORE));
    assertEquals((await x.ask(`bars?symbols=SAA,SBB&timeframe=1Min&start=${iso(OPEN)}&end=${iso(OPEN + 5 * MIN)}&feed=iex`)).body.bars.SAA, undefined);
    assertEquals((await x.ask('SAA/snapshot?feed=iex')).body.dailyBar, null);
    for (const feed of ['iex', 'sip']) assertEquals((await x.ask(`SAA/bars?timeframe=1Min&start=${iso(OPEN)}&feed=${feed}`)).body.bars, null, feed);
    assertEquals((await x.ask(`SAA/trades?feed=iex&start=${iso(OPEN)}`)).body.trades, []);
    // a live buy gets that old trade: the app takes any price in the regular session, and the simulator says the same
    const g = globalThis.fetch;
    globalThis.fetch = ((u: string | URL) => x.fetcher(String(u))) as typeof fetch;
    try { assertEquals((await fetchFillPrice('SAA', 'k', 's', new Date(OPEN + 5 * MIN))).price, x.w.priceAt('SAA', OPEN + 5 * MIN)); } finally { globalThis.fetch = g; }
    assertEquals(x.w.priceAt('SAA', OPEN + 5 * MIN), before);
    // the other stock is as it was
    assertEquals(x.w.priceAt('SBB', OPEN + 5 * MIN), x.w.tape('SBB', OPEN + 5 * MIN));
    // over: it trades again, and its day opens there
    x.go(OPEN + 13 * MIN);
    assertEquals((await x.ask('SAA/trades/latest?feed=iex')).body.trade.t, iso(OPEN + 13 * MIN));
    assertEquals((await x.ask('SAA/snapshot?feed=iex')).body.dailyBar.o, x.w.tape('SAA', OPEN + 13 * MIN));
    // its first price is that trade too, not the old one a live buy got: on the 23-hour day for a stock the night did not quote
    if (hours === 'regular') assertEquals(x.w.firstPrice('SAA', '2027-01-07'), { at: OPEN + 13 * MIN, price: x.w.tape('SAA', OPEN + 13 * MIN) });
  });

  Deno.test(`${hours}: a claim that waits finds its price where the spell leaves one, and not before`, async () => {
    /** The first minute after the open in which the app's own reading has a price, its source and its amount. */
    const first = async (spell: Partial<QuietSpell>) => {
      const x = supplier(hours, spell);
      for (let i = 1; i <= 30; i++) {
        const r = await x.read(OPEN + i * MIN);
        assertEquals(r.facts.get('SBB')?.source, 'last_trade');
        if (r.prices.has('SAA')) return { minute: i, source: r.facts.get('SAA')!.source, price: r.prices.get('SAA'), x };
      }
      return null;
    };
    const long = { to: OPEN + 60 * MIN };
    const wide = await first({ quote: 'wide' });
    assertEquals([wide?.minute, wide?.source, wide?.price], [13, 'last_trade', wide!.x.w.tape('SAA', OPEN + 13 * MIN)]);
    const narrow = await first({ quote: 'narrow' });
    assertEquals([narrow?.minute, narrow?.source, narrow?.price], [2, 'midpoint', narrow!.x.w.tape('SAA', OPEN + 2 * MIN)]);
    const elsewhere = await first({ ...long, elsewhere: true });
    assertEquals([elsewhere?.minute, elsewhere?.source, elsewhere?.price], [17, 'sip_bar_close', elsewhere!.x.w.tape('SAA', OPEN)]);
    assertEquals(await first({ ...long, elsewhere: false }), null);
    assertEquals(await first({ ...long, quote: 'wide' }), null);
    // and the opening's own reading has no price for it either
    const x = supplier(hours, { quote: 'wide' });
    x.go(OPEN + 5 * MIN);
    const o = await fetchSessionOpenPrices({ symbols: ['SAA', 'SBB'], sessionOpenMs: OPEN, nowMs: OPEN + 5 * MIN }, 'k', 's', x.fetcher);
    assertEquals([[...o.prices.keys()], [...o.fetchFailed]], [['SBB'], []]);
  });

  Deno.test(`${hours}: the all-exchange history starts where it is asked to, and refuses the last 15 minutes`, async () => {
    const x = supplier(hours, { to: OPEN + 60 * MIN, elsewhere: true }), T = OPEN + 20 * MIN;
    x.go(T);
    for (const kind of ['trades?', 'bars?timeframe=1Min&'] as const) {
      const key = kind.split('?')[0], ask = (s: string, from: number, to: number, more = '') => x.ask(`${s}/${kind}feed=sip&start=${iso(from)}&end=${iso(to)}${more}`);
      const got = await ask('SAA', OPEN, T - 17 * MIN);
      assertEquals(got.body[key].map((r: { t: string }) => r.t), [0, 1, 2, 3].map((i) => iso(OPEN + i * MIN)), key);
      assertEquals((await ask('SAA', OPEN, T - 17 * MIN, '&limit=1&sort=desc')).body[key].map((r: { t: string }) => r.t), [iso(OPEN + 3 * MIN)]);
      assertEquals((await ask('SAA', OPEN, T - 14 * MIN)).status, 403);
    }
    // the newest trade is a specially priced one, and no bar has its price
    const newest = async (kind: string) => (await x.ask(`SAA/${kind}feed=sip&start=${iso(OPEN)}&end=${iso(T - 17 * MIN)}&limit=1&sort=desc`)).body;
    const [trade, bar] = [(await newest('trades?')).trades[0], (await newest('bars?timeframe=1Min&')).bars[0]];
    assert(trade.p > bar.h * 1.02, `a last trade at ${trade.p} beside a bar up to ${bar.h}`);
    // a stock nobody trades has neither: nothing of the day before stands in
    const y = supplier(hours, { to: OPEN + 60 * MIN, elsewhere: false });
    y.go(T);
    for (const [kind, none] of [['trades?', []], ['bars?timeframe=1Min&', null]] as const) assertEquals((await y.ask(`SAA/${kind}feed=sip&start=${iso(OPEN)}&end=${iso(T - 17 * MIN)}`)).body[kind.split('?')[0]], none);
  });
}

Deno.test('the week\'s first and last price of a stock that was quiet at its edges: the app and the simulator read the same', async () => {
  const days = ['2026-12-31', '2027-01-01', '2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07', '2027-01-08'];
  const sessions = days.map((sessionDate) => ({ sessionDate, openEt: '09:30', closeEt: '16:00' })), symbols = NAMES.slice(0, 6);
  for (const hours of BOTH) {
    const long = hours === 'extended', open = at(long ? '2027-01-04T02:00:00Z' : '2027-01-04T14:30:00Z'), close = at(long ? '2027-01-09T01:00:00Z' : '2027-01-08T21:00:00Z');
    let now = at('2027-01-03T12:00:00Z');
    const w = new PriceWorld(2, () => now, hours), fetcher = (u: string | URL) => Promise.resolve(w.alpaca(new URL(String(u))));
    const quiet = (s: string, from: number, to: number, quote: QuietSpell['quote'], elsewhere: boolean) => w.quiet({ symbols: [s], from, to, quote, elsewhere });
    const monday = open - 60 * MIN, friday = at('2027-01-08T00:00:00Z');
    quiet('SAA', monday, at('2027-01-04T14:43:00Z'), 'wide', false); // trades at 9:43
    quiet('SAB', monday, at('2027-01-05T02:00:00Z'), 'none', false); // not once on Monday
    quiet('SAC', friday, close + 60 * MIN, 'wide', false); // not once on Friday
    quiet('SAD', at('2027-01-08T19:00:00Z'), close + 60 * MIN, 'none', false); // its last trade is on Friday at 1:59 PM
    if (long) quiet('SAE', monday, at('2027-01-05T02:00:00Z'), 'wide', true); // on the other exchanges only, and the week's first price is read from all of them
    const window = { open: new Date(open), close: new Date(close), openSessionDate: '2027-01-04', closeSessionDate: '2027-01-08' }, one = { attempt: 1, maxAttempts: 3 };
    now = at('2027-01-05T15:00:00Z');
    const start = long ? await fetchWeekEdgePrices(weekStartEdgeRequest({ symbols, window, sessions, now: new Date(now) }), 'k', 's', fetcher)
      : await fetchWeekPrices(weekStartPriceRequest({ symbols, window, sessions, ...one, now: new Date(now) }), 'k', 's', fetcher);
    now = at('2027-01-09T15:00:00Z');
    const end = long ? await fetchWeekEdgePrices(weekEndEdgeRequest({ symbols, window, now: new Date(now) }), 'k', 's', fetcher)
      : await fetchWeekPrices(weekEndPriceRequest({ symbols, window, sessions, ...one, now: new Date(now) }), 'k', 's', fetcher);
    for (const s of symbols) assertEquals([start.prices.get(s), end.prices.get(s)], [w.weekStartPrice(s, open), w.weekEndPrice(s, open, close)], `${s}, ${hours}`);
    if (!long) assertEquals([start.prices.get('SAA'), end.prices.get('SAD')], [w.tape('SAA', at('2027-01-04T14:43:00Z')), w.tape('SAD', at('2027-01-08T18:59:00Z'))]);
    assertThrows(() => { quiet('SAF', at('2027-01-10T00:00:00Z'), at('2027-01-13T00:00:00Z'), 'narrow', false); w.dailyClose('SAF', '2027-01-11'); }, Error, 'narrow quote');
  }
});

Deno.test('the supplier does not know which hours the app has in force: the same request, the same answer', async () => {
  const [a, b] = BOTH.map((h) => supplier(h, { quote: 'wide', elsewhere: true }));
  const list = NAMES.slice(0, 12).join(), seen = new Set<number>();
  for (const T of ['2027-01-05T02:00:20Z', '2027-01-05T15:07:10Z', '2027-01-05T22:30:00Z', '2027-01-07T08:59:00Z', '2027-01-07T14:36:05Z', '2027-01-09T17:00:00Z'].map(at)) {
    if (T <= at('2027-01-05T12:00:00Z')) { a.go(T); b.go(T); }
    const paths = ['iex', 'overnight', 'sip'].flatMap((feed) => [
      ...['trades', 'quotes'].flatMap((k) => [`SAA/${k}/latest?feed=${feed}`, `${k}/latest?symbols=${list}&feed=${feed}`]),
      `SAA/trades?feed=${feed}&start=${iso(T - D)}&end=${iso(T - 16 * MIN)}&limit=1&sort=desc`,
      `bars?symbols=${list}&timeframe=1Min&feed=${feed}&start=${iso(T - 3_600_000)}&end=${iso(T - 16 * MIN)}`,
      `bars?symbols=${list}&timeframe=1Day&feed=${feed}&start=${iso(T - 9 * D).slice(0, 10)}`,
    ]).concat([`snapshots?symbols=${list}&feed=iex`, 'SAA/bars/latest?feed=iex', 'SAA/snapshot?feed=iex']);
    a.go(T); b.go(T);
    for (const p of paths) { const x = await a.ask(p); assertEquals(x, await b.ask(p), `${p} at ${iso(T)}`); seen.add(x.status); }
  }
  assertEquals([...seen].sort(), [200, 403]);
});

Deno.test("the first price of a 23-hour day is that day's: a night quote, else the first trade since 9:30 AM, never yesterday's", () => {
  const { w } = supplier('extended'), DAY = '2027-01-07', rare = NAMES.filter((s) => w.added.kind(s) === 'rare');
  w.quiet({ symbols: NAMES, from: OPEN, to: OPEN + 13 * MIN, quote: 'none', elsewhere: false });
  assert(rare.length > 3, 'not enough stocks the night never quotes');
  for (const s of rare) {
    assert(w.live(s, OPEN + 5 * MIN), `${s}: a buy at 9:35 gets the trade from before`);
    assertEquals(w.firstPrice(s, DAY), { at: OPEN + 13 * MIN, price: w.tape(s, OPEN + 13 * MIN) }, s);
  }
  const night = NAMES.map((s) => w.firstPrice(s, DAY)!).filter((p) => p.at < OPEN);
  assert(night.length > 10, 'no stock was quoted at night');
  assert(night.every((p) => p.at >= at('2027-01-07T02:00:00Z')), 'a price from before 9 PM');
});

for (const hours of BOTH) {
  Deno.test(`${hours}: a wrong feed is refused, and day bars of every exchange stop 15 minutes back`, async () => {
    const x = supplier(hours), T = OPEN + 60 * MIN, days = (feed: string, end?: number) => `bars?symbols=SAA,SBB&timeframe=1Day&start=2027-01-05&feed=${feed}${end ? `&end=${iso(end)}` : ''}`;
    x.go(T);
    for (const feed of ['delayed_sip', 'spi']) {
      for (const p of [days(feed), `SAA/bars?timeframe=1Day&feed=${feed}`, `SAA/trades?feed=${feed}`, `bars?symbols=SAA&timeframe=1Min&feed=${feed}`]) {
        const r = await x.ask(p);
        assertEquals([r.status, r.body.message], [400, `invalid feed: ${feed}`], p);
      }
      for (const p of ['quotes/latest?symbols=SAA,SBB', 'SAA/quotes/latest?x=1', 'trades/latest?symbols=SAA', 'SAA/trades/latest?x=1']) assertEquals((await x.ask(`${p}&feed=${feed}`)).status, 400, p);
    }
    assertEquals([(await x.ask(days('sip', T))).status, (await x.ask(days('sip', T - 14 * MIN))).status], [403, 403]);
    // to 10:14 only; and with no end asked for, to what the free plan shows
    const upTo = (t: number) => Array.from({ length: (t - OPEN) / MIN + 1 }, (_, i) => x.w.tape('SAA', OPEN + i * MIN));
    for (const [end, last] of [[T - 16 * MIN, T - 16 * MIN], [undefined, T - 15 * MIN]] as const) {
      const bar = (await x.ask(days('sip', end))).body.bars.SAA.at(-1), all = upTo(last);
      assertEquals([bar.o, bar.h, bar.l, bar.c], [all[0], Math.max(...all), Math.min(...all), all.at(-1)]);
    }
    assertEquals((await x.ask(days('iex'))).body.bars.SAA.at(-1).c, x.w.tape('SAA', T));
    // ten minutes into the day it has no bar of it yet
    x.go(OPEN + 10 * MIN);
    assertEquals((await x.ask(days('sip'))).body.bars.SAA.map((b: { t: string }) => b.t.slice(0, 10)), ['2027-01-05', '2027-01-06']);
  });
}

Deno.test('a stock without a price all session: its day bar opens where the day did', async () => {
  const x = supplier('regular');
  x.w.faults.push({ kind: 'unpriced', from: OPEN, to: OPEN + 390 * MIN, symbols: ['SAA'] });
  x.go(OPEN + D);
  const bar = (await x.ask('SAA/bars?timeframe=1Day&start=2027-01-07&feed=iex')).body.bars[0];
  assertEquals([bar.o, bar.c], [x.w.tape('SAA', OPEN), x.w.tape('SAA', OPEN + 389 * MIN)]);
  assertEquals(bar.o, x.w.dailyOpen('SAA', '2027-01-07'));
});

Deno.test('one name the supplier does not take spoils a shared request, and only that stock counts as broken', async () => {
  const x = supplier('regular'), T = OPEN + 20 * MIN;
  x.w.faults.push({ kind: 'bad', from: OPEN, to: OPEN + 60 * MIN, symbols: ['SAA'] });
  x.go(T);
  const many = await x.ask('trades/latest?symbols=SAA,SBB,SCC&feed=iex');
  assertEquals([many.status, many.body.message], [400, 'invalid symbol: SAA']);
  assertEquals([(await x.ask('trades/latest?symbols=SBB&feed=iex')).status, (await x.ask('SAA/trades/latest?feed=iex')).status], [200, 400]);
  assertEquals([x.w.readBroken('SAA', T, T), x.w.readBroken('SBB', T, T)], [true, false]);
  // an opening read never asks for one stock alone; any other run has to, unless its 30 requests for one stock are spent
  const opening = (names: string) => x.ask(`bars?symbols=${names}&timeframe=1Min&feed=iex&start=${iso(OPEN)}&end=${iso(T)}`);
  await opening('SAA,SBB,SCC');
  assertEquals([x.w.leftUnread('SBB', T, true), x.w.leftUnread('SBB', T, false)], [true, false]);
  const others = NAMES.filter((n) => !['SAA', 'SBB', 'SCC'].includes(n)).slice(0, 30);
  // thirty requests for one stock that nobody had to make are a league's own at its opening, and spend no cap
  for (const s of others) await x.ask(`trades/latest?symbols=${s}&feed=iex`);
  assertEquals(x.w.leftUnread('SCC', T, false), false);
  await x.ask(`trades/latest?symbols=SAA,${others.join()}&feed=iex`);
  for (const s of others) await x.ask(`trades/latest?symbols=${s}&feed=iex`);
  assertEquals([x.w.leftUnread('SCC', T, false), x.w.leftUnread('SDD', T, false)], [true, false]);
  // SBB's trade was asked for alone, and it has traded today: that is its price, so no cap left it out
  assertEquals(x.w.leftUnread('SBB', T, false), false);
  // another league's opening had SBB in a request that worked: that league read it, and this one still did not
  await opening('SBB,SBC');
  assertEquals([['SAA', 'SBB', 'SCC'], ['SBC', 'SBB']].map((stocks) => x.w.leftUnread('SBB', T, true, { stocks })), [true, false]);
  // the app's own reading: a price for the others, and a failed read for this one
  x.go(T + MIN);
  const g = await readCurrentPrices({ symbols: ['SAA', 'SBB', 'SBC'], rule: 'today', sessionOpenMs: OPEN, budget: newReadBudget() }, 'k', 's', () => T + MIN, x.fetcher);
  assertEquals([[...g.prices.keys()].sort(), [...g.fetchFailed]], [['SBB', 'SBC'], ['SAA']]);
});

Deno.test('a run may look up 20 stocks in the history, and may leave a stock out for two runs, not for three', async () => {
  const x = supplier('regular');
  // 25 and 27 do not trade; 27 has a tight quote. 26 trades as ever: it needs no history, so no cap excuses it
  x.go(OPEN - MIN);
  x.w.quiet({ symbols: [NAMES[25]], from: OPEN, to: OPEN + 60 * MIN, quote: 'wide', elsewhere: false });
  x.w.quiet({ symbols: [NAMES[27]], from: OPEN, to: OPEN + 60 * MIN, quote: 'narrow', elsewhere: false });
  for (let k = 0; k < 4; k++) {
    x.go(OPEN + (20 + k) * MIN);
    await x.ask(`trades/latest?symbols=${NAMES.slice(0, 28).join()}&feed=iex`);
    for (let i = 0; i < 20; i++) await x.ask(`${NAMES[i]}/bars?feed=sip&timeframe=1Min&start=${iso(OPEN)}&end=${iso(OPEN + 2 * MIN)}&sort=desc&limit=1`);
    assertEquals([0, 25, 26, 27].map((i) => x.w.leftUnread(NAMES[i], OPEN + (20 + k) * MIN, false)), [false, k < 2, false, false]);
  }
  x.go(OPEN + 40 * MIN);
  await x.ask(`${NAMES[0]}/bars?feed=sip&timeframe=1Min&start=${iso(OPEN)}&end=${iso(OPEN + 2 * MIN)}`);
  assertEquals(x.w.leftUnread(NAMES[25], OPEN + 40 * MIN, false), false, 'no cap was spent');
});

Deno.test('the caps are counted run by run: not over another run of the same minute, nor over another job', async () => {
  const x = supplier('regular'), T = OPEN + 20 * MIN, Q = NAMES[25];
  x.go(OPEN - MIN);
  x.w.quiet({ symbols: [Q, NAMES[26]], from: OPEN, to: OPEN + 60 * MIN, quote: 'wide', elsewhere: false });
  x.go(T);
  /** One run: it asks for all its stocks together, and looks `n` up in the history. */
  const run = async (no: number, n: number, names = NAMES.slice(0, 26), fn = 'claims-run') => {
    x.w.during({ no, fn });
    await x.ask(`trades/latest?symbols=${names.join()}&feed=iex`);
    for (let i = 0; i < n; i++) await x.ask(`${NAMES[i]}/bars?feed=sip&timeframe=1Min&start=${iso(OPEN)}&end=${iso(OPEN + 2 * MIN)}`);
    x.w.during(null);
  };
  await run(1, 12); await run(2, 12);
  assertEquals([1, 2].map((no) => x.w.leftUnread(Q, T, false, { run: no })), [false, false], 'twenty-four between them, and neither spent its twenty');
  await run(3, 19); await run(4, 5, undefined, 'snapshot-week-start');
  assertEquals([3, 4].map((no) => x.w.leftUnread(Q, T, false, { run: no })), [false, false], 'another job has caps of its own');
  for (const no of [5, 6, 7]) { await run(no, 20); await run(no * 10, 20, undefined, 'snapshot-week-start'); }
  assertEquals([5, 6, 7].map((no) => x.w.leftUnread(Q, T, false, { run: no })), [true, true, false], 'three runs in a row, though they share a minute');
  assertEquals(x.w.leftUnread(NAMES[26], T, false, { run: 5 }), false, 'nobody asked for it');
  await run(8, 20, NAMES.slice(0, 27));
  assertEquals(x.w.leftUnread(NAMES[26], T, false, { run: 8 }), true, 'its first run out, whatever the runs before it did');
  // the opening's own reads are no part of a run's 30 requests for one stock, though a league may have only one
  x.w.faults.push({ kind: 'bad', from: T, to: T + MIN, symbols: [NAMES[40]] });
  const singles = async (no: number, bars: number, alone: number) => {
    x.w.during({ no, fn: 'claims-run' });
    await x.ask(`bars?symbols=${NAMES.join()}&timeframe=1Min&feed=iex&start=${iso(OPEN)}&end=${iso(T)}`);
    for (let i = 0; i < bars; i++) await x.ask(`bars?symbols=${NAMES[i]}&timeframe=1Min&feed=iex&start=${iso(OPEN)}&end=${iso(T)}`);
    await x.ask(`trades/latest?symbols=${NAMES.join()}&feed=iex`);
    for (let i = 0; i < alone; i++) await x.ask(`trades/latest?symbols=${NAMES[i]}&feed=iex`);
    x.w.during(null);
    return x.w.leftUnread(NAMES[39], T, false, { run: no });
  };
  assertEquals([await singles(20, 5, 26), await singles(21, 5, 30)], [false, true]);
  // and a broken read is the run's that made it
  x.w.faults.push({ kind: 'refuse', from: T, to: T + MIN, symbols: [Q] });
  await run(9, 0);
  assertEquals([[Q, 8], [Q, 9]].map(([s, no]) => x.w.readBroken(s as string, T, T, no as number)), [false, true]);
});

Deno.test('newest first over a long range is the newest, and a feed the stand-in does not know is said out loud', async () => {
  const x = supplier('regular');
  x.go(OPEN + 5 * MIN);
  assertEquals((await x.ask(`SAA/bars?timeframe=1Min&feed=iex&start=${iso(OPEN - 20 * D)}&limit=1&sort=desc`)).body.bars[0].t, iso(OPEN + 5 * MIN));
  assertEquals((await x.ask('SAA/snapshot?feed=sip')).status, 404);
});

Deno.test('a quiet spell is planned ahead, on whole minutes, one at a time for a stock', () => {
  const { w } = supplier('regular', {});
  const spell = (from: number, to: number, symbols = ['SAA']) => () => w.quiet({ symbols, from, to, quote: 'none', elsewhere: false });
  assertThrows(spell(at('2027-01-05T12:00:00Z'), OPEN), Error, 'already past');
  assertThrows(spell(OPEN + 30_000, OPEN + 5 * MIN), Error, 'whole minute');
  assertThrows(spell(OPEN + 5 * MIN, OPEN + 20 * MIN), Error, 'one quiet spell');
  spell(OPEN + 5 * MIN, OPEN + 20 * MIN, ['SBB'])();
  spell(OPEN + 13 * MIN, OPEN + 20 * MIN)();
  assertEquals(w.lastTrade('SAA', OPEN + 15 * MIN).t, CLOSE_BEFORE); // two spells back to back: past both
});

Deno.test('the saved prices are the last close\'s, once each trading day, and are not stamped as live', async () => {
  const w = await World.create({ seed: 3, outDir: '', include: (j) => j === 'claims_run' });
  try {
    clock.set('2027-01-04T13:00:00Z');
    await w.seedMarket('2026-12-28', '2027-01-29');
    w.prices.quiet({ symbols: ['SAA'], from: at('2027-01-05T14:30:00Z'), to: at('2027-01-06T14:30:00Z'), quote: 'none', elsewhere: false });
    w.prices.faults.push({ kind: 'unpriced', from: at('2027-01-05T20:00:00Z'), to: at('2027-01-06T15:00:00Z'), symbols: ['SBB'] });
    const saved = async () => new Map((await w.sqlOwner.query<{ symbol: string; p: string; at: unknown }>(`select symbol, last_price::text p, last_price_at::text at from symbols`)).rows.map((r) => [r.symbol, { p: Number(r.p), at: r.at }]));
    const start = await saved(), after = async (t: string) => { clock.set(t); await w.scheduler.runJob({ jobname: 'claims_run', command: 'select 1' }); return await saved(); };
    const same = (now: typeof start, day: string, but: string[] = []) => { for (const s of SYMBOLS) if (!but.includes(s)) assertEquals(now.get(s)!.p, w.prices.dailyClose(s, day), `${s} after ${day}`); };
    assertEquals(await after('2027-01-04T20:59:00Z'), start);
    const mon = await after('2027-01-04T21:00:00Z');
    same(mon, '2027-01-04');
    assertEquals(await after('2027-01-05T20:59:00Z'), mon);
    const tue = await after('2027-01-06T02:00:00Z');
    same(tue, '2027-01-05', ['SBB']);
    assertEquals(tue.get('SAA')!.p, mon.get('SAA')!.p); // quiet all Tuesday: still Monday's
    assertEquals(tue.get('SBB')!.p, mon.get('SBB')!.p); // no price to save: it keeps the last one
    assertEquals([...tue.values()].map((x) => x.at), [...start.values()].map((x) => x.at));
    assert(SYMBOLS.some((s) => mon.get(s)!.p !== start.get(s)!.p), 'no saved price ever moved');
  } finally { await w.close(); }
});

// Measured on `iex` on 2026-12-30: `trades` and `quotes` of AAPL and a name that does not exist are 200 with AAPL alone, and
// that name's `trades` asked for alone are 200 and empty. The other requests here are played as for a stock with no price.
for (const hours of BOTH) {
  Deno.test(`${hours}: a name that is no stock has no price on any feed, and spoils no shared request`, async () => {
    const x = supplier(hours), night = at('2027-01-07T06:06:00Z'), busy = NAMES.find((s) => x.w.added.kind(s) === 'busy')!;
    x.w.listed = new Set(NAMES);
    for (const t of [night, OPEN + 60 * MIN]) {
      x.go(t);
      for (const p of ['trades/latest?feed=iex', 'quotes/latest?feed=iex', 'quotes/latest?feed=overnight', `bars?timeframe=1Min&feed=sip&start=${iso(t - 15 * 60 * MIN)}&end=${iso(t - 20 * MIN)}`]) {
        const key = p.split(/[/?]/)[0], many = await x.ask(`${p}&symbols=${busy},ZZZZQ`), alone = await x.ask(`${p}&symbols=ZZZZQ`), what = `${p} at ${iso(t)}`;
        assertEquals([many.status, Object.keys(many.body[key])], [200, [busy]], what);
        assertEquals([alone.status, alone.body[key]], [200, {}], what);
      }
      const snaps = await x.ask(`snapshots?symbols=${busy},ZZZZQ&feed=iex`);
      assertEquals([snaps.status, Object.keys(snaps.body)], [200, [busy]]);
      assertEquals([x.w.hasPrice('zzzzq', t), x.w.live('ZZZZQ', t), x.w.hasPrice(busy.toLowerCase(), t)], [false, false, true]);
    }
    const empty = await x.ask(`ZZZZQ/bars?timeframe=1Min&feed=sip&start=${iso(OPEN - 600 * MIN)}&end=${iso(OPEN - 598 * MIN)}`);
    assertEquals([empty.status, empty.body], [200, { symbol: 'ZZZZQ', bars: null, next_page_token: null }]);
  });
}

Deno.test('a played world prices the stocks it has, and no other name', () => {
  const w = new World({ seed: 1, outDir: '' }).prices, now = clock.now();
  assertEquals([SYMBOLS.every((s) => w.hasPrice(s, now)), w.hasPrice('ZZZZQ', now), w.hasPrice(`${SYMBOLS[0]}.X`, now)], [true, false, false]);
});

Deno.test('a slow supplier: the clock runs on while it answers, and the answer is of the moment it is given', async () => {
  const CLOSE = at('2027-01-08T01:00:00Z'), url = (s: string) => new URL(`https://data.alpaca.markets/v2/stocks/${s}/quotes/latest?feed=overnight`);
  let now = CLOSE - 2000;
  const w = new PriceWorld(1, () => now, 'extended'), s = NAMES.find((x) => w.added.kind(x) === 'busy')!;
  w.sleep = (ms) => { now += ms; };
  const quoted = async () => at((await w.alpaca(url(s)).json()).quote.t);
  assert(await quoted() < CLOSE - 10 * 3_600_000, 'at 7:59:58 PM only the quote of 4:00 AM is there');
  w.slow = { from: CLOSE - 2000, to: CLOSE, ms: 3000, hits: 0 };
  assert(await quoted() > CLOSE - 60_000, 'a fresh one three seconds later');
  assertEquals([now, w.slow.hits], [CLOSE + 1000, 1]);
  await quoted();
  assertEquals([now, w.slow.hits], [CLOSE + 1000, 1], 'and only the requests made before the close are slow');
});

/**
 * The 23-hour market of the simulator (added_hours.ts) against the app's own price code: whatever the supplier
 * stand-in answers, the app and the simulator's separate reading of the same history must say the same price, and the
 * same "may it be traded". And the stand-in itself against what was measured of the real feeds (price spec, section 2).
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { PriceWorld } from './price_world.ts';
import { type Answers, judge } from './added_hours.ts';
import { alpacaGetter, fetchPriceState, judgeQuote } from '../../functions/_shared/price-state.ts';
import { fetchWeekEdgePrices, weekEndEdgeRequest, weekStartEdgeRequest } from '../../functions/_shared/week-edge-price.ts';

const at = Date.parse, H = 3_600_000, MIN = 60_000;
const NAMES = Array.from({ length: 60 }, (_, i) => `S${String.fromCharCode(65 + Math.floor(i / 26))}${String.fromCharCode(65 + (i % 26))}`);
const DAYS = ['2026-12-31', '2027-01-01', '2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07', '2027-01-08'];
const calendar = DAYS.map((date) => ({ date, openEt: '09:30', closeEt: '16:00' }));
const WEEK = [at('2027-01-04T02:00:00Z'), at('2027-01-09T01:00:00Z')]; // Sunday 9 PM to Friday 8 PM ET

function world(seed: number, answers: Answers = 'usual') {
  let now = 0;
  const w = new PriceWorld(seed, () => now, 'extended');
  w.added.answers = answers;
  const fetcher = ((u: string | URL) => Promise.resolve(w.alpaca(new URL(String(u))))) as typeof fetch;
  return { w, fetcher, go: (t: number) => { now = t; } };
}

Deno.test('the app and the simulator read the same price, and the same "may it be traded", at every hour of the week', async () => {
  const seen = { live: 0, waiting: 0 };
  for (const [seed, answers] of [[1, 'usual'], [2, 'usual'], [3, 'no-night-history'], [4, 'small-quotes']] as const) {
    const { w, fetcher, go } = world(seed, answers);
    const get = alpacaGetter('k', 's', fetcher);
    for (let t = WEEK[0] + 17_000; t < WEEK[1]; t += 97 * MIN) {
      if (!w.marketOpen(t)) continue;
      go(t);
      const day = w.sessionAt(t)!.date, ctx = { row: { schedule: 'extended', status: 'open', trading_day: day }, calendar } as unknown as Parameters<typeof fetchPriceState>[1];
      for (const s of NAMES.slice(0, 20)) {
        const app = await fetchPriceState(s, ctx, new Date(t), get), mine = w.added.now(s, t);
        const cents = (n?: number) => n === undefined ? null : Math.round(n * 100);
        assertEquals(app.ok ? [cents(app.value.price), app.value.tradable] : null, mine && [cents(mine.price), mine.live], `${s} (${w.added.kind(s)}) at ${new Date(t).toISOString()}, seed ${seed}`);
        seen[mine!.live ? 'live' : 'waiting']++;
      }
    }
  }
  assert(seen.live > 100 && seen.waiting > 100, JSON.stringify(seen));
});

Deno.test('a quote that fails one test only: the app names the same test, and some fail it by little; and one for a handful of shares fails none', async () => {
  const { w, go } = world(1), seen = { old: 0, wide: 0, empty: 0 }, near = { old: 0, wide: 0, empty: 0 }, few = { bid: 0, ask: 0, both: 0, one: 0 };
  for (let t = at('2027-01-05T02:00:05Z'); t < at('2027-01-05T09:00:00Z'); t += 7 * MIN) {
    go(t);
    for (const s of NAMES) {
      const only = w.added.failsOnly(s, t), handful = w.added.handful(s, t);
      if (!only && !handful) continue;
      const { quote } = await w.alpaca(new URL(`https://data.alpaca.markets/v2/stocks/${s}/quotes/latest?feed=overnight`)).json();
      const app = judgeQuote(quote, t);
      if (!only) { // one to four shares, on one side or on both: as live as any other
        assertEquals([app.live, w.live(s, t)], [true, true], `${s} at ${new Date(t).toISOString()}, ${quote.bs} and ${quote.as} shares`);
        few[quote.bs > 4 ? 'ask' : quote.as > 4 ? 'bid' : 'both']++;
        if (Math.min(quote.bs, quote.as) === 1) few.one++;
        continue;
      }
      assertEquals(app.live ? 'live' : app.why === 'one_sided' ? 'empty' : app.why, only.test, `${s} at ${new Date(t).toISOString()}`);
      assertEquals(w.live(s, t), false);
      seen[only.test]++;
      const little = { old: t - at(quote.t) <= 120_000, wide: (quote.ap - quote.bp) / ((quote.ap + quote.bp) / 2) <= 0.02, empty: Math.min(quote.bs, quote.as) === 0 }[only.test];
      assertEquals(only.past <= 2, little, `${only.test}, ${only.past} times the limit`);
      if (little) near[only.test]++;
    }
  }
  assert(Math.min(...Object.values(seen)) > 20 && Math.min(...Object.values(near)) > 0 && Math.min(...Object.values(few)) > 5, JSON.stringify({ seen, near, few }));
});

Deno.test('how many shares a side shows does not matter, from one up; a side with none, or with no price, is no quote to trade on, and the app agrees', () => {
  const t = at('2027-01-05T03:00:00Z');
  const both = (bp: number, bs: number, ap: number, as: number) => {
    const app = judgeQuote({ t: new Date(t).toISOString(), bp, bs, ap, as }, t), mine = judge({ t, bp, bs, ap, as }, t);
    assertEquals(app.live ? [] : [app.why], mine.fails.map((f) => f === 'empty' ? 'one_sided' : f).slice(0, 1), `${bs} at ${bp}, ${as} at ${ap}`);
    return mine.fails;
  };
  for (const p of [2, 12, 90, 300, 700]) {
    for (const [bs, as] of [[1, 1], [1, 500], [500, 1], [4, 2], [40, 71], [99, 100], [9000, 9000]]) assertEquals(both(p, bs, p * 1.005, as), [], `${bs} and ${as} shares at $${p}`);
    for (const [bs, as] of [[0, 500], [500, 0], [0, 0]]) assertEquals(both(p, bs, p * 1.005, as), ['empty']);
    assertEquals([both(0, 100, p, 100)[0], both(p, 1, p * 1.02, 1)[0]], ['empty', 'wide']);
  }
});

Deno.test('the sizes are as they were measured: 40 to 71 shares above $250 and live all night, 103 to 144 at about $12', async () => {
  const { w, go } = world(1), busy = NAMES.filter((s) => w.added.kind(s) === 'busy').slice(0, 9), prices = [12, 300, 700];
  busy.forEach((s, i) => w.pin(s, WEEK[0], WEEK[1], prices[i % 3]));
  let lots40 = 0;
  for (let t = at('2027-01-05T02:00:05Z'); t < at('2027-01-05T09:00:00Z'); t += 7 * MIN) {
    go(t);
    const { quotes } = await w.alpaca(new URL(`https://data.alpaca.markets/v2/stocks/quotes/latest?symbols=${NAMES.join()}&feed=overnight`)).json();
    busy.forEach((s, i) => {
      const [low, high] = prices[i % 3] > 250 ? [40, 71] : [103, 144];
      for (const n of [quotes[s].bs, quotes[s].as]) assert(n >= low && n <= high, `${s} at $${prices[i % 3]} shows ${n} shares`);
      assertEquals(w.live(s, t), true, `${s} at $${prices[i % 3]}, ${new Date(t).toISOString()}`);
    });
    // and at the seasons' own prices: a stock that dropped below $250 and still shows 40-share lots (the quotes for one to four shares are not those)
    for (const s of NAMES) if (!busy.includes(s) && w.live(s, t)) { const n = Math.min(quotes[s].bs, quotes[s].as); if (n >= 40 && n < 100) lots40++; }
  }
  assert(lots40 > 50, `${lots40} live quotes of 40 to 99 shares`);
});

Deno.test('the app and the simulator read the same first and last price of the week', async () => {
  const sessions = DAYS.map((sessionDate) => ({ sessionDate, openEt: '09:30', closeEt: '16:00' }));
  let late = 0;
  for (const [seed, answers] of [[1, 'usual'], [2, 'usual'], [3, 'usual'], [4, 'no-night-history'], [5, 'small-quotes']] as const) {
    const { w, fetcher, go } = world(seed, answers);
    const window = { open: new Date(WEEK[0]), close: new Date(WEEK[1]), openSessionDate: '2027-01-04' };
    const read = async (t: number, kind: 'start' | 'end') => {
      go(t);
      const now = new Date(t);
      return (await fetchWeekEdgePrices(kind === 'start' ? weekStartEdgeRequest({ symbols: NAMES, window, sessions, now }) : weekEndEdgeRequest({ symbols: NAMES, window, now }), 'k', 's', fetcher)).prices;
    };
    const early = await read(WEEK[0] + 25 * MIN, 'start'), start = await read(at('2027-01-04T15:05:00Z'), 'start'), end = await read(WEEK[1] + 25 * MIN, 'end');
    for (const s of NAMES) {
      assertEquals([start.get(s), end.get(s)], [w.weekStartPrice(s, WEEK[0]), w.weekEndPrice(s, WEEK[0], WEEK[1])], `${s} (${w.added.kind(s)}), seed ${seed}`);
      if (early.has(s)) assertEquals(early.get(s), start.get(s), `${s} read early`); else late++;
    }
  }
  assert(late > 20, `only ${late} stocks had to wait for their first trade`);
});

Deno.test('the feeds are as they were measured: no live price from 4 AM to 9:30 AM or after 4 PM, and none for a rarely traded stock at night', () => {
  const { w } = world(1);
  const live = (iso: string) => NAMES.filter((s) => w.live(s, at(iso)));
  for (const t of ['2027-01-05T09:00:00Z', '2027-01-05T12:39:00Z', '2027-01-05T14:29:59Z', '2027-01-05T21:00:00Z', '2027-01-05T21:12:00Z', '2027-01-05T22:02:00Z', '2027-01-06T00:59:00Z']) assertEquals(live(t), [], t);
  assertEquals(live('2027-01-05T14:30:00Z').length, 60);
  for (const t of ['2027-01-04T02:00:00Z', '2027-01-05T06:24:00Z', '2027-01-05T08:59:59Z']) {
    const l = live(t);
    assert(NAMES.filter((s) => w.added.kind(s) === 'busy').every((s) => l.includes(s)), `a busy stock has no live price at ${t}`);
    assert(l.every((s) => ['busy', 'middle'].includes(w.added.kind(s))), `a rarely traded stock has a live price at ${t}`);
  }
});

Deno.test('a stock that trades only from 9:30 AM to 4:00 PM: no quote and no trade at any other hour, and its week runs from the morning\'s first trade to the afternoon\'s last', async () => {
  const { w, go } = world(1), shut = NAMES.filter((s) => w.added.kind(s) === 'shut'), open = at('2027-01-04T14:30:00Z'), last = at('2027-01-08T20:59:00Z');
  assert(shut.length > 0, 'the usual mix has none');
  go(WEEK[1] + 25 * MIN);
  for (const s of shut) {
    for (let t = WEEK[0]; t < WEEK[1]; t += MIN) if (!w.added.regular(t)) assertEquals([w.added.trades(s, t).length, w.live(s, t)], [0, false], `${s} at ${new Date(t).toISOString()}`);
    assertEquals([w.weekStartPrice(s, WEEK[0]), w.weekEndPrice(s, WEEK[0], WEEK[1])], [w.added.trades(s, open)[0].p, w.added.trades(s, last)[0].p]);
    assertEquals(w.alpaca(new URL(`https://data.alpaca.markets/v2/stocks/${s}/quotes/latest?feed=overnight`)).status, 404);
  }
});

Deno.test('a stock can become one of those from a moment on, and nothing before that moment changes', () => {
  const one = world(1).w, two = world(1).w, s = NAMES.find((x) => one.added.kind(x) === 'busy')!, from = at('2027-01-06T12:00:00Z');
  two.added.shutFrom(s, from);
  const seen = (w: PriceWorld, a: number, b: number) => { const out = []; for (let t = a; t < b; t += 7 * MIN) out.push([w.added.trades(s, t), w.added.live(s, t)]); return out; };
  assertEquals(seen(two, WEEK[0], from), seen(one, WEEK[0], from));
  assertEquals([two.added.kind(s), one.added.kind(s)], ['shut', 'busy']);
  for (let t = from; t < WEEK[1]; t += MIN) if (!two.added.regular(t)) assertEquals([two.added.trades(s, t).length, two.live(s, t)], [0, false]);
});

Deno.test('the supplier that answers the other way: no trade of the night in the history, or quotes for a handful of shares only, which are live all the same', async () => {
  const night = at('2027-01-05T06:00:00Z'), url = (p: string) => new URL(`https://data.alpaca.markets/v2/stocks${p}`), iso = (t: number) => new Date(t).toISOString();
  const read = async (answers: Answers) => {
    const { w, go } = world(1, answers);
    go(night);
    const { bars } = await w.alpaca(url(`/bars?symbols=${NAMES.join()}&timeframe=1Min&feed=sip&start=${iso(at('2027-01-05T00:00:00Z'))}`)).json() as { bars: Record<string, Array<{ t: string }>> };
    const late = Object.values(bars).flat().filter((b) => at(b.t) >= at('2027-01-05T01:00:00Z')).length;
    const { quotes } = await w.alpaca(url(`/quotes/latest?symbols=${NAMES.join()}&feed=overnight`)).json() as { quotes: Record<string, { bs: number; as: number }> };
    const first = NAMES.map((s) => w.added.firstTrade(s, WEEK[0], at('2027-01-04T09:00:00Z'))).filter(Boolean).length;
    return { late: late > 0, deep: Object.values(quotes).some((q) => Math.max(q.bs, q.as) > 4), live: NAMES.some((s) => w.live(s, night)), first: first > 0 };
  };
  assertEquals(await read('usual'), { late: true, deep: true, live: true, first: true });
  assertEquals(await read('no-night-history'), { late: false, deep: true, live: true, first: false });
  assertEquals(await read('small-quotes'), { late: true, deep: false, live: true, first: true });
});

Deno.test('history that is not 15 minutes old is refused, and the paid feeds always are', async () => {
  const { w, go } = world(1);
  const T = at('2027-01-05T07:00:00Z');
  go(T);
  const ask = async (path: string) => { const r = w.alpaca(new URL(`https://data.alpaca.markets/v2${path}`)); return [r.status, await r.json()] as const; };
  const iso = (t: number) => new Date(t).toISOString();
  assertEquals((await ask(`/stocks/SAA/trades?feed=sip&start=${iso(T - H)}&end=${iso(T - 14 * MIN)}`))[0], 403);
  assertEquals((await ask(`/stocks/SAA/trades?feed=sip&start=${iso(T - H)}&end=${iso(T - 15 * MIN)}`))[0], 200);
  assertEquals((await ask('/stocks/SAA/quotes/latest?feed=sip'))[0], 403);
  assertEquals((await ask(`/stocks/bars?symbols=SAA&timeframe=1Min&feed=delayed_sip&start=${iso(T - H)}`))[0], 400);
  const [, bars] = await ask(`/stocks/bars?symbols=${NAMES.join()}&timeframe=1Min&feed=sip&start=${iso(T - H)}`);
  for (const list of Object.values((bars as { bars: Record<string, Array<{ t: string }>> }).bars)) assert(list.every((b) => at(b.t) <= T - 15 * MIN));
});

Deno.test('a change of hours over a weekend: every moment, day and week is answered by the hours it was traded on', () => {
  let now = Date.parse('2027-01-09T17:00:00Z'); // Saturday noon ET
  const w = new PriceWorld(3, () => now), ms = (s: string) => Date.parse(s), iso = (t: number) => new Date(t).toISOString();
  const MON = ms('2027-01-11T14:30:00Z'), SUN9 = ms('2027-01-11T02:00:00Z'), OLD = ms('2027-01-04T14:30:00Z');
  const first = w.weekStartPrice('SAA', OLD), last = w.weekEndPrice('SAA', OLD, ms('2027-01-08T21:00:00Z'));
  assertEquals(iso(w.nextSession(now).open), iso(MON));
  w.switchHours('extended');
  assertEquals([w.hours, w.hoursAt(now - 1)], ['extended', 'regular']);
  assertEquals([w.nextSession(now).date, iso(w.nextSession(now).open)], ['2027-01-11', iso(SUN9)]);
  assertEquals(iso(w.nextSession(ms('2027-01-08T22:00:00Z')).open), iso(SUN9)); // a claim placed on Friday evening, before the change
  assertEquals([w.marketOpen(ms('2027-01-08T00:30:00Z')), w.marketOpen(ms('2027-01-15T00:30:00Z'))], [false, true]); // 7:30 PM on a Thursday, before and after
  assertEquals(w.sessionAt(SUN9 + 1)?.open, SUN9);
  assertEquals([w.weekStartPrice('SAA', OLD), w.weekEndPrice('SAA', OLD, ms('2027-01-08T21:00:00Z'))], [first, last]);
  assertEquals([!!w.addedFor(OLD), !!w.addedFor(SUN9)], [false, true]);
  now = ms('2027-01-10T14:00:00Z'); // and back, on Sunday morning
  w.switchHours('regular');
  assertEquals(iso(w.nextSession(now).open), iso(MON));
  now = ms('2027-01-12T00:30:00Z'); // Monday 7:30 PM ET: shut today, open on the 23-hour day
  let said = ''; try { w.switchHours('extended'); } catch (e) { said = (e as Error).message; }
  assertEquals(said.includes('only while the market is shut'), true);
});

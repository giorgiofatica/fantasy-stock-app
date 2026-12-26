// The current price (current-price.ts, sip-bar-close.ts): the three sources of a price of today, the
// night quote, what is a failed read and what is not, the caps, and who is read first.
import { assert, assertEquals } from 'jsr:@std/assert';
import { alpacaGetter, fetchDataPrice } from '../_shared/price-state.ts';
import {
  type CurrentPriceRequest, type LeagueReads, newReadBudget, readCurrentPrices, readOrder, SINGLES_PER_PASS, SIP_PER_PASS, waitDetail, watched,
} from './current-price.ts';
import { deepQuote, FakeSupplier } from './fake_supplier.ts';
import type { ClaimRow } from './plan.ts';
import { readSipBarClose, sipBarRange } from './sip-bar-close.ts';

const DAY = '2026-12-18'; // a Friday; 9:30 AM ET is 14:30Z
const et = (hms: string) => `${DAY}T${String(Number(hms.split(':')[0]) + 5).padStart(2, '0')}${hms.slice(hms.indexOf(':'))}${hms.split(':').length === 2 ? ':00' : ''}Z`;
const OPEN = Date.parse(et('9:30'));
const names = (n: number) => Array.from({ length: n }, (_, i) => `S${String(i).padStart(2, '0')}`);

const read = (sup: FakeSupplier, now: string, over: Partial<CurrentPriceRequest> = {}) =>
  readCurrentPrices({ symbols: ['X'], rule: 'today', sessionOpenMs: OPEN, budget: newReadBudget(), ...over }, 'k', 's', () => Date.parse(now), sup.fetch);
/** [price, source, its time] of X. */
const priceOf = (r: Awaited<ReturnType<typeof read>>, s = 'X') =>
  r.prices.has(s) ? [r.prices.get(s), r.facts.get(s)!.source, new Date(r.facts.get(s)!.atMs!).toISOString().slice(11, 19)] : null;
const nothing = (r: Awaited<ReturnType<typeof read>>) => assertEquals([r.prices.size, r.fetchFailed.size, r.notRead.size], [0, 0, 0]);

// ---- today's price -------------------------------------------------------------------------------

Deno.test("yesterday's iex trade never fills a claim", async () => {
  const sup = new FakeSupplier();
  sup.trades.X = { p: 30, t: '2026-12-17T20:59:00Z' };
  nothing(await read(sup, et('9:41')));
  sup.trades.X = { p: 31, t: et('9:29:59') }; // nor one of this morning before the open
  nothing(await read(sup, et('9:41')));
});

Deno.test('a trade stamped 9:31 fills a pass at 2:00 PM', async () => {
  const sup = new FakeSupplier();
  sup.trades.X = { p: 32, t: et('9:31') };
  assertEquals(priceOf(await read(sup, et('14:00'))), [32, 'last_trade', '14:31:00']);
});

Deno.test('IX: no iex bar, a good quote at 9:39 -> priced at the 9:40 pass', async () => {
  const sup = new FakeSupplier();
  sup.trades.X = { p: 33.2, t: '2026-12-17T19:00:00Z' };
  sup.quotes.iex.X = deepQuote(30, 35, et('9:38')); // too wide
  nothing(await read(sup, et('9:39')));
  sup.quotes.iex.X = deepQuote(32.6, 32.8, et('9:39:36'));
  const [price, source] = priceOf(await read(sup, et('9:40')))!;
  assertEquals([Math.round(Number(price) * 100) / 100, source], [32.7, 'midpoint']);
});

Deno.test('a wait pass before open + 2 min takes a trade but not a quote: no fill on the first wide quote', async () => {
  const sup = new FakeSupplier();
  sup.quotes.iex.X = deepQuote(32.6, 33.2, et('9:30:20'));
  nothing(await read(sup, et('9:31:59')));
  assertEquals(priceOf(await read(sup, et('9:32')))![1], 'midpoint');
  sup.trades.X = { p: 33, t: et('9:30:30') };
  assertEquals(priceOf(await read(sup, et('9:31'))), [33, 'last_trade', '14:30:30']);
});

Deno.test('one read: one trades request and one quotes request for all the stocks', async () => {
  const sup = new FakeSupplier();
  for (const s of names(40)) sup.quotes.iex[s] = deepQuote(10, 10.1, et('9:39'));
  sup.trades.S00 = { p: 9, t: et('9:35') };
  const r = await read(sup, et('9:40'), { symbols: names(40) });
  assertEquals([r.prices.size, sup.asked.length], [40, 2]);
  assertEquals(sup.askedFor('quotes/latest')[0].split(',').length, 39, 'the quote is asked only for a stock with no trade');
});

// ---- source 3 ------------------------------------------------------------------------------------

/** An all-exchange minute bar by its start. Its open is another number, never the price. */
const bar = (c: number, t: string) => ({ t, o: c + 0.5, c });

Deno.test("source 3: the price is the newest minute's close, and only a whole minute at least 16 minutes old", async () => {
  const sup = new FakeSupplier();
  sup.sip.X = [bar(39, et('9:29')), bar(40, et('9:30')), bar(41, et('9:50')), bar(42, et('10:00'))];
  nothing(await read(sup, et('9:46:59')));
  assertEquals(sup.askedFor('/bars'), [], 'no request before the first minute can be read');
  assertEquals(priceOf(await read(sup, et('9:47'))), [40, 'sip_bar_close', '14:30:00'], '9:30 to 9:31, 16 minutes after it ended');
  nothing(await read(Object.assign(new FakeSupplier(), { sip: { X: [bar(41, et('9:50'))] } }), et('10:06:59')));
  assertEquals(priceOf(await read(sup, et('10:06:59'))), [40, 'sip_bar_close', '14:30:00'], '9:50 is over, but not for 16 minutes');
  assertEquals(priceOf(await read(sup, et('10:07'))), [41, 'sip_bar_close', '14:50:00'], 'the newest it may read, not the first of the day');
  const asked = sup.asked.filter((x) => x.pathname.endsWith('/X/bars')).map((u) => Object.fromEntries(u.searchParams));
  assertEquals(asked.at(-1), { timeframe: '1Min', feed: 'sip', sort: 'desc', limit: '1', start: new Date(OPEN).toISOString(), end: new Date(Date.parse(et('9:50'))).toISOString() });
  assert(!sup.asked.some((u) => u.pathname.endsWith('/X/trades')), 'never the last trade: it may be a cancelled, average-price or derivatively priced one');
});

Deno.test('source 3 is asked only for a leg sources 1 and 2 left without a price', async () => {
  const sup = new FakeSupplier();
  sup.trades.A = { p: 10, t: et('9:31') };
  sup.quotes.iex.B = deepQuote(20, 20.1, et('9:59'));
  sup.sip = { A: [bar(1, et('9:31'))], B: [bar(2, et('9:31'))], C: [bar(30, et('9:31'))] };
  const r = await read(sup, et('10:00'), { symbols: ['A', 'B', 'C', 'D'] });
  assertEquals(['A', 'B', 'C', 'D'].map((s) => r.facts.get(s)?.source), ['last_trade', 'midpoint', 'sip_bar_close', undefined]);
  assertEquals(sup.askedFor('/bars', 'sip'), ['C', 'D']);
  assertEquals([r.fetchFailed.size, r.notRead.size], [0, 0], 'D was asked for everywhere and has no price');
});

Deno.test('source 3: no bar is no price; a reply without its key, an unreadable bar or one outside the range is a failed read', async () => {
  const answer = (body: unknown) => () => Promise.resolve({ ok: true as const, status: 200, body: body as Record<string, unknown> });
  const ask = async (body: unknown) => (await readSipBarClose('X', sipBarRange(OPEN, Date.parse(et('10:00')))!, answer(body))).kind;
  assertEquals([await ask({ bars: [bar(40, et('9:30'))] }), await ask({ bars: [bar(40, et('9:43'))] })], ['price', 'price']);
  assertEquals([await ask({ bars: null }), await ask({ bars: [] })], ['none', 'none']);
  const bad = [bar(40, et('9:29')), bar(40, et('9:44')), bar(0, et('9:31')), { ...bar(40, et('9:31')), c: '40' }, { o: 40, c: 40 }, null];
  for (const body of [{}, { trades: null }, [], null, 7, { bars: {} }, ...bad.map((b) => ({ bars: [b] }))]) {
    assertEquals(await ask(body), 'failed', JSON.stringify(body));
  }
});

Deno.test('source 3: the recent-data 403 is not yet, never a failed read; any other 403 is a failed read', async () => {
  const sup = new FakeSupplier();
  const only = (body: string) => { sup.refuse = (u) => (u.pathname.endsWith('/X/bars') ? { status: 403, body } : null); };
  only('{"message":"subscription does not permit querying recent SIP data"}');
  nothing(await read(sup, et('10:00')));
  only('{"message":"forbidden"}');
  assertEquals([...(await read(sup, et('10:00'))).fetchFailed], ['X']);
});

// ---- failed reads --------------------------------------------------------------------------------

Deno.test('a failed read is fetchFailed, never no price, and no later source is asked for it', async () => {
  for (const step of ['trades/latest', 'quotes/latest']) {
    const sup = new FakeSupplier();
    sup.sip.X = [bar(40, et('9:31'))];
    sup.refuse = (u) => (u.pathname.endsWith(step) ? { status: 500 } : null);
    const r = await read(sup, et('10:00'));
    assertEquals([r.prices.size, [...r.fetchFailed], r.notRead.size], [0, ['X'], 0], step);
    assertEquals(sup.askedFor('/bars', 'sip'), []);
  }
});

Deno.test('a 200 reply with no trades or quotes key at all is a failed read; null or {} under the key is no price', async () => {
  for (const kind of ['trades', 'quotes']) {
    for (const [body, failed] of [['{}', 1], ['[]', 1], ['{"message":"ok"}', 1], [`{"${kind}":null}`, 0], [`{"${kind}":{}}`, 0]] as const) {
      const sup = new FakeSupplier();
      sup.refuse = (u) => (u.pathname.endsWith(`/${kind}/latest`) ? { status: 200, body } : null);
      const r = await read(sup, et('9:40'));
      assertEquals([r.prices.size, r.fetchFailed.size, r.notRead.size], [0, failed, 0], `${kind} ${body}`);
    }
  }
  const many = new FakeSupplier();
  many.refuse = () => ({ status: 200, body: '{}' });
  assertEquals([(await read(many, et('9:40'), { symbols: names(6) })).fetchFailed.size, many.asked.length], [6, 1], 'no stock of the six caused it: not asked again one by one');
});

Deno.test('a 4xx on a many-stock read is retried stock by stock; one bad symbol costs only itself', async () => {
  for (const rule of ['today', 'night'] as const) {
    const sup = new FakeSupplier();
    for (const s of names(6)) {
      sup.trades[s] = { p: 10, t: et('9:35') };
      sup.quotes.overnight[s] = deepQuote(10, 10.02, et('10:00'));
    }
    sup.bad.add('S03');
    const r = await read(sup, et('10:00'), { symbols: names(6), rule });
    assertEquals([...r.prices.keys()].sort(), names(6).filter((s) => s !== 'S03'), rule);
    assertEquals([[...r.fetchFailed], r.notRead.size], [['S03'], 0], rule);
  }
});

Deno.test('one unreadable row in a many-stock reply costs only its own stock', async () => {
  for (const rule of ['today', 'night'] as const) {
    const sup = new FakeSupplier();
    for (const s of names(6)) {
      sup.trades[s] = { p: 10, t: et('9:35') };
      sup.quotes.overnight[s] = deepQuote(10, 10.02, et('10:00'));
    }
    sup.trades.S03 = { p: 10, t: 'then' };
    sup.quotes.overnight.S03 = 'none';
    const r = await read(sup, et('10:00'), { symbols: names(6), rule });
    assertEquals([r.prices.size, [...r.fetchFailed], r.notRead.size], [5, ['S03'], 0], rule);
  }
});

Deno.test('a 4xx that no single symbol causes (a bad key, the rate limit) is a failed read, not 30 more requests', async () => {
  for (const rule of ['today', 'night'] as const) {
    for (const status of [401, 403, 429]) {
      const sup = new FakeSupplier();
      sup.refuse = () => ({ status });
      const r = await read(sup, et('10:00'), { symbols: names(6), rule });
      assertEquals([r.fetchFailed.size, sup.asked.length], [6, rule === 'today' ? 1 : 2], `${rule} ${status}`);
    }
  }
});

Deno.test('at most 30 single requests a pass; the 31st is not read, and is asked first on the next pass', async () => {
  for (const rule of ['today', 'night'] as const) {
    const sup = new FakeSupplier();
    for (const s of names(35)) {
      sup.trades[s] = { p: 10, t: et('9:31') };
      sup.quotes.overnight[s] = deepQuote(10, 10.02, et('9:59:30'));
    }
    sup.refuse = (u) => ((u.searchParams.get('symbols') ?? '').includes(',') ? { status: 400 } : null);
    const claims = names(35).map((s) => waiting(s));
    const first = await read(sup, et('10:00'), { symbols: names(35), rule });
    assertEquals([first.prices.size, [...first.notRead].sort()], [SINGLES_PER_PASS, names(35).slice(30)], rule);
    assertEquals(first.fetchFailed.size, 0);
    const { detail } = waitDetail({ claims, detail: {} }, claims, first, Date.parse(et('10:00')));
    assertEquals(detail.not_read.map((x) => x.symbol), names(35).slice(30));
    assertEquals(readOrder([{ claims, detail }], Date.parse(et('10:01'))).slice(0, 6), [...names(35).slice(30), 'S00'], rule);
  }
});

Deno.test('a single whose trade took the last request is not read: its quote was never asked', async () => {
  const sup = new FakeSupplier();
  sup.quotes.iex.B = deepQuote(10, 10.02, et('9:59'));
  sup.refuse = (u) => ((u.searchParams.get('symbols') ?? '').includes(',') ? { status: 400 } : null);
  const r = await read(sup, et('9:40'), { symbols: ['B', 'C'], budget: { singles: 1, sip: 20 } });
  assertEquals([r.prices.size, [...r.notRead].sort(), r.fetchFailed.size], [0, ['B', 'C'], 0]);
});

// ---- the caps over passes -------------------------------------------------------------------------

function waiting(symbol: string, since = et('9:33')): ClaimRow {
  return { id: `c-${symbol}`, user_id: 'u', symbol, sell_symbol: null, funded_by: 'cash', run_date: DAY, placed_at: et('8:00'), claim_order: 1, stage: 'waiting', waiting_since: since };
}

/** The wait passes of one league at these minutes after 10:00, on stocks that never have a price. The stocks source 3 asked for, pass by pass. */
async function passes(n: number, minutes: number[]) {
  const claims = names(n).map((s) => waiting(s));
  let detail: LeagueReads['detail'] = { read_at: et('9:59'), no_price: [], fetch_failed: [], not_read: [] };
  const asked: string[][] = [], behind: string[][] = [], left: typeof detail[] = [];
  for (const m of minutes) {
    const now = Date.parse(et('10:00')) + m * 60_000;
    const sup = new FakeSupplier();
    const got = await read(sup, new Date(now).toISOString(), { symbols: readOrder([{ claims, detail }], now) });
    const w = waitDetail({ claims, detail }, claims, got, now);
    detail = w.detail;
    asked.push(sup.askedFor('/bars', 'sip').sort());
    behind.push(w.behind);
    left.push(detail);
    assertEquals(got.fetchFailed.size, 0);
  }
  return { asked, behind, left };
}

Deno.test('40 stocks, a cap of 20, a pass every second minute: every stock is asked within two passes', async () => {
  const { asked, behind } = await passes(40, [0, 2, 4, 6, 8, 10]);
  assert(asked.every((a) => a.length === SIP_PER_PASS));
  for (let i = 0; i + 1 < asked.length; i++) assertEquals([...new Set([...asked[i], ...asked[i + 1]])].sort(), names(40), `passes ${i + 1} and ${i + 2}`);
  assertEquals(behind.flat(), [], 'four minutes at the most between two reads of a stock');
});

Deno.test('45 stocks, a cap of 20: every stock within three passes, whatever the gaps between them', async () => {
  const { asked } = await passes(45, [0, 1, 4, 5, 12, 13, 14, 30]);
  for (let i = 0; i + 2 < asked.length; i++) assertEquals([...new Set(asked.slice(i, i + 3).flat())].sort(), names(45), `from pass ${i + 1}`);
});

Deno.test('a stock the cap left unread is not_read with its last read time; it is never "no price"', async () => {
  const { left } = await passes(21, [0, 1]);
  assertEquals(left[0].not_read, [{ symbol: 'S20', last_read_at: et('9:59') }]);
  assertEquals(left[0].no_price!.length, 20);
  assertEquals(left[0].no_price![0], { symbol: 'S00', last_read_at: new Date(et('10:00')).toISOString() });
  assertEquals(left[1].not_read, [{ symbol: 'S19', last_read_at: new Date(et('10:00')).toISOString() }]);
});

Deno.test('unread for under 5 minutes: not behind; for 5 minutes: behind. A stock never read counts from when its claim began to wait', () => {
  const l: LeagueReads = { claims: [waiting('S00', et('9:58'))], detail: { read_at: et('9:59'), not_read: [{ symbol: 'S00', last_read_at: et('10:00') }] } };
  const at = (l: LeagueReads, now: string) => waitDetail(l, l.claims, { prices: new Map(), fetchFailed: new Set(), notRead: new Set(['S00']) }, Date.parse(now)).behind;
  assertEquals([at(l, et('10:04:59')), at(l, et('10:05'))], [[], ['S00']]);
  const never: LeagueReads = { ...l, detail: { read_at: et('9:59'), not_read: [{ symbol: 'S00', last_read_at: null }] } };
  assertEquals([at(never, et('10:02:59')), at(never, et('10:03'))], [[], ['S00']]);
  // Its price was read in the last pass (it is in no list then): it counts from that pass.
  assertEquals([at({ ...l, detail: { read_at: et('9:59') } }, et('10:03')), at({ ...l, detail: { read_at: et('9:59') } }, et('10:04'))], [[], ['S00']]);
});

Deno.test('the reading order over two leagues: the longest unread first, then by name', () => {
  const l = (symbols: string[], unread: Array<[string, string]>): LeagueReads => ({
    claims: symbols.map((s) => waiting(s)), detail: { read_at: et('10:00'), not_read: unread.map(([symbol, t]) => ({ symbol, last_read_at: et(t) })) },
  });
  const order = readOrder([l(['A', 'B', 'M'], [['M', '9:58']]), l(['C', 'B', 'Z', 'M'], [['Z', '9:57'], ['M', '9:59'], ['GONE', '9:40']])], Date.parse(et('10:01')));
  assertEquals(order, ['Z', 'M', 'A', 'B', 'C']);
});

// ---- the night -----------------------------------------------------------------------------------

const NIGHT = '2026-12-18T02:00:00Z'; // Thu 9:00 PM ET

Deno.test('night: a live quote is the price, at its midpoint; overnight first, then iex for the rest', async () => {
  const sup = new FakeSupplier();
  sup.quotes.overnight = { A: deepQuote(100, 100.5, '2026-12-18T01:59:30Z') };
  sup.quotes.iex = { A: deepQuote(1, 1, NIGHT), B: deepQuote(50, 50.1, '2026-12-18T01:59:50Z') };
  const r = await read(sup, NIGHT, { rule: 'night', symbols: ['A', 'B'] });
  assertEquals([priceOf(r, 'A'), priceOf(r, 'B')], [[100.25, 'quote_mid', '01:59:30'], [50.05, 'quote_mid', '01:59:50']]);
  assertEquals([sup.askedFor('quotes/latest', 'overnight'), sup.askedFor('quotes/latest', 'iex'), sup.asked.length], [['A,B'], ['B'], 2]);
});

const DULL: Array<[string, unknown]> = [
  ['stale', deepQuote(100, 100.5, '2026-12-18T01:58:59.999Z')],
  ['wide', deepQuote(100, 101.1, NIGHT)],
  ['thin', { ...deepQuote(100, 100.5, NIGHT), as: 99 }],
  ['one-sided', { bp: 0, ap: 100, bs: 0, as: 500, t: NIGHT }],
  ['crossed', deepQuote(100.5, 100, NIGHT)],
  ['without sizes', { bp: 100, ap: 100.5, t: NIGHT }],
  ['undated', { bp: 100, ap: 100.5, bs: 500, as: 500 }],
];

Deno.test('night: a stale, wide, thin, one-sided or crossed quote waits', async () => {
  for (const [what, q] of DULL) {
    const sup = new FakeSupplier();
    sup.quotes = { overnight: { X: q }, iex: { X: q } };
    nothing(await read(sup, NIGHT, { rule: 'night' }));
    assertEquals(sup.asked.length, 2, what);
  }
});

Deno.test('night: a last trade never fills a claim, and none is asked for', async () => {
  const sup = new FakeSupplier();
  sup.trades.X = { p: 99, t: NIGHT };
  sup.sip.X = [bar(98, '2026-12-18T01:40:00Z')];
  nothing(await read(sup, NIGHT, { rule: 'night' }));
  assertEquals(sup.asked.map((u) => u.pathname), ['/v2/stocks/quotes/latest', '/v2/stocks/quotes/latest']);
});

Deno.test('night: a failed read is fetchFailed unless the other feed has a live quote; a body with no quotes is a failed read', async () => {
  const good = deepQuote(50, 50.1, NIGHT);
  const run = async (overnight: { status: number; body?: string } | null, iex: { status: number; body?: string } | null) => {
    const sup = new FakeSupplier();
    sup.quotes.iex.X = good;
    sup.refuse = (u) => (u.searchParams.get('feed') === 'overnight' ? overnight : iex);
    const r = await read(sup, NIGHT, { rule: 'night' });
    return [r.prices.size, r.fetchFailed.size];
  };
  assertEquals(await run({ status: 500 }, null), [1, 0]);
  assertEquals(await run(null, { status: 500 }), [0, 1]);
  for (const body of ['{}', '[]', 'x', '{"quotes":[]}', '{"quotes":{"X":[]}}']) assertEquals(await run(null, { status: 200, body }), [0, 1], body);
  for (const body of ['{"quotes":null}', '{"quotes":{}}', '{"quotes":{"X":null}}']) assertEquals(await run(null, { status: 200, body }), [0, 0], body);
});

Deno.test('parity: the many-stock quote read and fetchDataPrice give the same state and price for the same quote bodies', async () => {
  const good = deepQuote(100, 100.5, '2026-12-18T01:59:30Z'), other = deepQuote(60, 60.3, '2026-12-18T01:59:01Z');
  const bodies: Array<[string, unknown]> = [...DULL, ['good', good], ['at 60 s', deepQuote(9, 9.05, '2026-12-18T01:59:00Z')], ['at 1%', deepQuote(99.5, 100.5, NIGHT)], ['absent', undefined]];
  let live = 0, not = 0;
  for (const [a, overnight] of bodies) {
    for (const [b, iex] of [...bodies, ['other', other] as [string, unknown]]) {
      const sup = new FakeSupplier();
      if (overnight) sup.quotes.overnight.X = overnight;
      if (iex) sup.quotes.iex.X = iex;
      const mine = await read(sup, NIGHT, { rule: 'night' });
      const quotes = { overnight, iex } as Record<string, unknown>;
      const single = (address: string) => {
        const u = new URL(address);
        const q = u.pathname.endsWith('/quotes/latest') ? { quote: quotes[u.searchParams.get('feed')!] } : u.pathname.endsWith('/trades/latest') ? { trade: { p: 7, t: '2026-12-17T20:00:00Z' } } : { trades: null };
        return Promise.resolve(new Response(JSON.stringify(q)));
      };
      const theirs = await fetchDataPrice('X', new Date(NIGHT), alpacaGetter('k', 's', single as typeof fetch), () => 0);
      assert(theirs.ok);
      const tradable = theirs.value.state === 'from_quotes';
      assertEquals(mine.prices.get('X') ?? null, tradable ? theirs.value.price : null, `overnight ${a}, iex ${b}`);
      assertEquals([mine.fetchFailed.size, mine.notRead.size], [0, 0]);
      tradable ? live++ : not++;
    }
  }
  assert(live > 20 && not > 20, `${live} live, ${not} waiting`);
});

Deno.test("a quote's age is judged when its reply is in hand, not when the pass began", async () => {
  const sup = new FakeSupplier();
  sup.quotes.overnight.X = deepQuote(100, 100.5, '2026-12-18T01:59:01Z');
  let now = Date.parse(NIGHT);
  const slow = (u: string) => { now += 2_000; return sup.fetch(u); };
  const r = await readCurrentPrices({ symbols: ['X'], rule: 'night', sessionOpenMs: OPEN, budget: newReadBudget() }, 'k', 's', () => now, slow);
  assertEquals(r.prices.size, 0);
});

// ---- the times ------------------------------------------------------------------------------------

Deno.test('watched: the reply passes through unchanged, and the first bar at or after the open gives its time', async () => {
  const sup = new FakeSupplier();
  sup.bars.X = [{ t: et('9:32'), o: 12 }, { t: et('9:31'), o: 11 }];
  const w = watched(sup.fetch);
  const url = `https://data.alpaca.markets/v2/stocks/bars?symbols=X&feed=iex&start=${et('9:30')}&end=${et('9:40')}`;
  assertEquals(await (await w.fetch(url, {})).text(), await (await sup.fetch(url)).text());
  assertEquals([w.firstBarAt('X', OPEN), w.firstBarAt('X', Date.parse(et('9:32'))), w.firstBarAt('Y', OPEN), w.tradeAt('X')], [Date.parse(et('9:31')), Date.parse(et('9:32')), null, null]);
  const garbled = watched(() => Promise.resolve(new Response('not json')));
  assertEquals(await (await garbled.fetch(url, {})).text(), 'not json');
});

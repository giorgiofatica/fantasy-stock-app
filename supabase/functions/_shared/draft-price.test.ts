/**
 * Hermetic tests for the draft's price (draft-price.ts, and the auto-pick's use of it). No DB and
 * no network: fetch is a fake vendor and the admin client a fake. Run:
 *
 *   deno test supabase/functions/_shared/draft-price.test.ts
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { fetchFillPrice } from './alpaca-price.ts';
import { chooseAutoPick, type AutoPickPorts, type AutoPickState } from './auto-pick.ts';
import { fetchDraftPrice } from './draft-price.ts';
import { buildPoolGroups } from './draft-feasibility.ts';
import type { Slot } from './draft-validation.ts';
import { supabaseAutoPickPorts } from './draft-write.ts';
import { etDate, type PriceContext, type WindowRow } from './price-state.ts';

type Reply = { status: number; body?: unknown; text?: string };
/** A vendor answer by kind of request: 'trades/latest?overnight', 'quotes/latest?iex', 'trades?sip', 'bars?sip', 'snapshots?iex'. */
type Vendor = (kind: string) => Reply;

const kindOf = (url: string) => {
  const u = new URL(url);
  const path = u.pathname.endsWith('/snapshots') ? 'snapshots' : u.pathname.split('/').slice(4).join('/');
  return `${path}?${u.searchParams.get('feed')}`;
};

async function withVendor<T>(vendor: Vendor, fn: (asked: string[], logs: string[]) => Promise<T>): Promise<T> {
  const real = { fetch: globalThis.fetch, error: console.error };
  const asked: string[] = [];
  const logs: string[] = [];
  console.error = (...a: unknown[]) => void logs.push(a.map(String).join(' '));
  globalThis.fetch = ((input: string | URL | Request) => {
    const kind = kindOf(String(input instanceof Request ? input.url : input));
    asked.push(kind);
    const r = vendor(kind);
    return Promise.resolve(new Response(r.text ?? JSON.stringify(r.body ?? {}), { status: r.status }));
  }) as typeof fetch;
  try {
    return await fn(asked, logs);
  } finally {
    globalThis.fetch = real.fetch;
    console.error = real.error;
  }
}

const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const HOUR = 3_600_000;

const row = (schedule: unknown, extra: Record<string, unknown> = {}): WindowRow => ({
  status: 'closed', reason: 'after_hours', session_open_at: null, session_close_at: null, next_open_at: null,
  trading_day: null, schedule, ...extra,
});
const REGULAR: PriceContext = { row: row('regular'), calendar: null };
const EXTENDED: PriceContext = { row: row('extended'), calendar: [] };
const UNREADABLE: PriceContext = { row: null, calendar: null };
/** extended, and now lies inside the trading day's regular session */
const EXTENDED_IN_SESSION = (): PriceContext => {
  const today = etDate(Date.now())!;
  return { row: row('extended', { status: 'open', trading_day: today }), calendar: [{ date: today, openEt: '00:00', closeEt: '23:59' }] };
};

/** Friday night: the regular feed still shows the 3:59 PM trade, the added hours a later one. */
const fridayNight: Vendor = (kind) => {
  if (kind === 'trades/latest?iex') return { status: 200, body: { trade: { p: 100, t: ago(8 * HOUR) } } };
  if (kind === 'trades/latest?overnight') return { status: 200, body: { trade: { p: 104.5, t: ago(4 * HOUR) } } };
  if (kind === 'trades?sip') return { status: 200, body: { trades: [{ p: 103, t: ago(5 * HOUR) }] } };
  if (kind === 'snapshots?iex') return { status: 200, body: { AAA: { latestTrade: { p: 100 } } } };
  return { status: 200, body: {} };
};
const price = (ctx: PriceContext) => fetchDraftPrice('AAA', ctx, 'k', 's');

// ---- `regular` in force: the draft's price is exactly as it was ------------------------------

const REGULAR_CASES: Array<[string, Vendor]> = [
  ['the latest trade', fridayNight],
  ['the bar after an empty trade', (k) => k === 'bars/latest?iex' ? { status: 200, body: { bar: { c: 9.005 } } } : { status: 200 }],
  ['a half-cent midpoint, not rounded', (k) => k === 'quotes/latest?iex' ? { status: 200, body: { quote: { bp: 10, ap: 10.01, bs: 1, as: 1, t: ago(HOUR) } } } : { status: 200 }],
  ['a vendor failure then a refusal', (k) => ({ status: k === 'trades/latest?iex' ? 503 : 404 })],
  ['every stage down', () => ({ status: 500 })],
];
for (const [name, vendor] of REGULAR_CASES) {
  Deno.test(`regular keeps the old draft price, error and requests: ${name}`, async () => {
    const old = await withVendor(vendor, async (asked) => ({ out: await fetchFillPrice('AAA', 'k', 's'), asked: [...asked] }));
    await withVendor(vendor, async (asked, logs) => {
      const { dataRule, ...out } = await price(REGULAR);
      assertEquals([dataRule, out, asked], [false, old.out, old.asked]);
      assert(!logs.some((l) => l.includes('unreadable')));
    });
  });
}

Deno.test('the added hours keep the old draft price inside the regular session', async () => {
  await withVendor(fridayNight, async (asked) => {
    assertEquals(await price(EXTENDED_IN_SESSION()), { price: 100, source: 'trade.p', dataRule: false });
    assertEquals(asked, ['trades/latest?iex']);
  });
});

Deno.test('an unreadable schedule does not stop a draft: the old read, and a log line naming the stock', async () => {
  for (const ctx of [UNREADABLE, { row: row(null), calendar: [] }]) {
    await withVendor(fridayNight, async (asked, logs) => {
      assertEquals(await price(ctx), { price: 100, source: 'trade.p', dataRule: false });
      assertEquals(asked, ['trades/latest?iex']);
      assert(logs.some((l) => l.includes('schedule unreadable') && l.includes('AAA')), logs.join('|'));
    });
  }
});

// ---- Another schedule, outside the regular hours ----------------------------------------------

Deno.test('a Friday-night draft is made at the last real trade, not the 3:59 PM price (a waiting stock is not refused)', async () => {
  await withVendor(fridayNight, async () => {
    assertEquals(await price(EXTENDED), { price: 104.5, source: 'overnight.trade.p', dataRule: true });
  });
});

Deno.test('a live quote prices the added hours, at the midpoint rounded to cents', async () => {
  const vendor: Vendor = (k) => k === 'quotes/latest?overnight' ? { status: 200, body: { quote: { bp: 50, ap: 50.25, bs: 200, as: 200, t: ago(1000) } } } : { status: 200 };
  await withVendor(vendor, async (asked) => {
    assertEquals(await price(EXTENDED), { price: 50.13, source: 'overnight.quote.mid', dataRule: true });
    assertEquals(asked, ['quotes/latest?overnight']);
  });
});

Deno.test('a waiting stock with no trade is drafted at its last daily close', async () => {
  const vendor: Vendor = (k) => k === 'bars?sip' ? { status: 200, body: { bars: [{ c: 7.5, t: ago(48 * HOUR) }] } } : { status: 200 };
  await withVendor(vendor, async (asked) => {
    assertEquals(await price(EXTENDED), { price: 7.5, source: 'sip.bar1d.c', dataRule: true });
    assertEquals(asked.length, 6); // 2 quotes, 3 trades, 1 close: the most a candidate costs
  });
});

Deno.test('no trade and no close is no price, and not an outage', async () => {
  await withVendor(() => ({ status: 200 }), async () => {
    assertEquals(await price(EXTENDED), { price: null, source: '', error: null, dataRule: true });
  });
});

Deno.test('a vendor failure is not hidden by a later read refusing the symbol', async () => {
  // The price state reports the LAST failed read (the 404s' neighbours); the 503 came first.
  const vendor: Vendor = (k) => ({ status: k === 'quotes/latest?overnight' ? 503 : k === 'bars?sip' ? 400 : 404 });
  await withVendor(vendor, async () => {
    const r = await price(EXTENDED);
    assertEquals([r.price, r.error], [null, { step: 'overnight.quotes/latest', status: 503 }]);
  });
});

Deno.test('a refused symbol, and the not-yet-available recent history 403, are not outages', async () => {
  for (const vendor of [
    (() => ({ status: 400 })) as Vendor,
    ((k) => k === 'trades?sip' ? { status: 403, text: 'subscription does not permit querying recent SIP data' } : { status: 200 }) as Vendor,
  ]) {
    await withVendor(vendor, async () => {
      const r = await price(EXTENDED);
      assertEquals(r.price, null);
      assert(r.error == null || r.error.status === 400, JSON.stringify(r.error));
    });
  }
});

// ---- The auto-pick port -----------------------------------------------------------------------

function scheduleAdmin(schedule: string) {
  const reads = { window: 0, calendar: 0 };
  const calendar = { select: () => calendar, gte: () => calendar, lte: () => calendar, order: () => Promise.resolve({ data: [], error: null }) };
  return {
    reads,
    rpc: (name: string) => {
      assertEquals(name, 'trading_window_status');
      reads.window++;
      return Promise.resolve({ data: [row(schedule)], error: null });
    },
    from: (table: string) => {
      assertEquals(table, 'market_calendar');
      reads.calendar++;
      return calendar;
    },
  };
}
const ports = (admin: unknown) => supabaseAutoPickPorts(admin, 'L', { alpacaKey: 'k', alpacaSecret: 's' });

Deno.test('the schedule is read once per auto-pick attempt, not once per candidate', async () => {
  for (const [schedule, calendarReads] of [['regular', 0], ['extended', 1]] as const) {
    const admin = scheduleAdmin(schedule);
    const p = ports(admin);
    await withVendor(fridayNight, async () => {
      for (const s of ['AAA', 'BBB', 'CCC']) await p.livePrice(s);
    });
    assertEquals(admin.reads, { window: 1, calendar: calendarReads }, schedule);
  }
});

Deno.test('auto-pick port: regular reads only the regular feed; the added hours mark the price as theirs', async () => {
  await withVendor(fridayNight, async (asked) => {
    assertEquals(await ports(scheduleAdmin('regular')).livePrice('AAA'), { price: 100, source: 'trade.p', down: false });
    assertEquals(asked, ['trades/latest?iex']);
    assertEquals(await ports(scheduleAdmin('extended')).livePrice('AAA'), { price: 104.5, source: 'overnight.trade.p', down: false, noSnapshot: true });
  });
});

Deno.test('auto-pick port: in the added hours a vendor outage is down, a stock with no data is not', async () => {
  for (const [status, down] of [[503, true], [429, true], [404, false], [400, false]] as const) {
    await withVendor(() => ({ status }), async () => {
      assertEquals(await ports(scheduleAdmin('extended')).livePrice('AAA'), { price: null, source: null, down, noSnapshot: true }, String(status));
    });
  }
});

// ---- The search over that price ---------------------------------------------------------------

const STATE: AutoPickState = {
  leagueId: 'L',
  rules: { stakeMode: null, budgetAmount: null, notionalPerSlot: null, numRounds: 1, allowUndraftable: false },
  order: ['bot-1'],
  numRounds: 1,
  picks: [],
  trades: [],
};

/** Two stocks; `livePrice` as given; the screen always has the regular feed's price. */
function searchPorts(livePrice: AutoPickPorts['livePrice']) {
  const stocks = ['AAA', 'BBB'].map((symbol, i) => ({ symbol, cachedPrice: 50, eligibility: new Set<string>(), isDraftable: true, marketCap: 10 - i }));
  const seen = { written: [] as string[], cooled: [] as string[], screens: 0 };
  const p: AutoPickPorts = {
    loadSlots: () => Promise.resolve([] as Slot[]),
    loadQueue: () => Promise.resolve({ queue: [], meta: [] }),
    searchCandidates: (_s, exclude) => Promise.resolve(stocks.filter((s) => !exclude.includes(s.symbol)).map((s) => ({ symbol: s.symbol, lastPrice: 50, isDraftable: true, marketCap: s.marketCap }))),
    eligibility: (symbols) => Promise.resolve(new Map(symbols.map((x) => [x, new Set<string>()]))),
    livePrice,
    screenPrices: (symbols) => {
      seen.screens++;
      return Promise.resolve({ prices: new Map(symbols.map((x) => [x, 50])), requests: 1 });
    },
    recordLivePrices: (m) => Promise.resolve(void seen.written.push(...m.keys())),
    priceAges: () => Promise.resolve(new Map<string, number>()),
    coolingSymbols: () => Promise.resolve(new Set<string>()),
    recordPriceFailure: (s) => Promise.resolve(void seen.cooled.push(s)),
    clearPriceFailure: () => Promise.resolve(),
    feasibilityPool: (types, exclude, draftableOnly, depth) => Promise.resolve(buildPoolGroups(types, stocks, { exclude, draftableOnly, depth })),
  };
  return { p, seen };
}

Deno.test('the regular-feed snapshot never stands in for a price the added hours could not read', async () => {
  const { p, seen } = searchPorts(() => Promise.resolve({ price: null, source: null, down: true, noSnapshot: true }));
  const choice = await chooseAutoPick(STATE, p, 1);
  assertEquals(choice, { kind: 'retry_later', attempts: 2, outage: true });
  assertEquals([seen.screens, seen.cooled], [0, []]); // the feed is down: no stock is blamed
});

Deno.test('a last real trade from the added hours is written back to the price cache; a quote or a close is not', async () => {
  for (const [source, written] of [['overnight.trade.p', ['AAA']], ['sip.trade.p', ['AAA']], ['iex.quote.mid', []], ['sip.bar1d.c', []]] as const) {
    const { p, seen } = searchPorts(() => Promise.resolve({ price: 60, source, down: false, noSnapshot: true }));
    const choice = await chooseAutoPick(STATE, p, 1);
    assert(choice.kind === 'pick' && choice.gated.price === 60 && choice.priceSource === source);
    assertEquals(seen.written, [...written], source);
  }
});

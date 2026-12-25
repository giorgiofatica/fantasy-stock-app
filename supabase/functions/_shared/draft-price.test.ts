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
import type { PriceContext, WindowRow } from './price-state.ts';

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
/** extended, the window open for Wednesday 2026-12-23 (regular session 14:30 to 21:00 UTC) */
const EXTENDED_TRADING_DAY: PriceContext = {
  row: row('extended', { status: 'open', trading_day: '2026-12-23' }),
  calendar: [{ date: '2026-12-23', openEt: '09:30', closeEt: '16:00' }],
};

/** Runs `fn` with the clock stopped at `iso`. */
async function atClock<T>(iso: string, fn: () => Promise<T>): Promise<T> {
  const Real = Date;
  const at = Real.parse(iso);
  globalThis.Date = class extends Real {
    constructor(...a: unknown[]) {
      super(...(a.length ? a : [at]) as [number]);
    }
    static override now() {
      return at;
    }
  } as DateConstructor;
  try {
    return await fn();
  } finally {
    globalThis.Date = Real;
  }
}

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
  await atClock('2026-12-23T17:00:00Z', () =>
    withVendor(fridayNight, async (asked) => {
      assertEquals(await price(EXTENDED_TRADING_DAY), { price: 100, source: 'trade.p', dataRule: false });
      assertEquals(asked, ['trades/latest?iex']);
    }));
});

const EDGES: Array<[string, string, boolean]> = [
  ['9:29:59 AM Eastern', '2026-12-23T14:29:59Z', true],
  ['9:30:01 AM Eastern', '2026-12-23T14:30:01Z', false],
  ['3:59:59 PM Eastern', '2026-12-23T20:59:59Z', false],
  ['4:00:01 PM Eastern', '2026-12-23T21:00:01Z', true],
];
for (const [name, iso, addedHours] of EDGES) {
  Deno.test(`a draft at ${name} takes ${addedHours ? "the added hours' price, unscreened" : "the regular session's price, screened"}`, async () => {
    const today = EXTENDED_TRADING_DAY.row!;
    const admin = {
      rpc: () => Promise.resolve({ data: [today], error: null }),
      from: () => {
        const q = { select: () => q, gte: () => q, lte: () => q, order: () => Promise.resolve({ data: [{ session_date: '2026-12-23', open_et: '09:30', close_et: '16:00' }], error: null }) };
        return q;
      },
    };
    await atClock(iso, () =>
      withVendor(fridayNight, async () => {
        const p = ports(admin);
        const screen = await p.screenPrices(['AAA'], 5);
        assertEquals([screen.prices.size, screen.requests, screen.unavailable === true], addedHours ? [0, 0, true] : [1, 1, false]);
        const live = await p.livePrice('AAA');
        assertEquals([live.price, live.source], addedHours ? [104.5, 'overnight.trade.p'] : [100, 'trade.p']);
      }));
  });
}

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

// ---- A queued near-miss: the screen must not judge it on a price the draft does not use --------

/** Slot floor $102, cached $101, regular feed's last trade $100, overnight's $104.50. */
async function queuedNearMiss(schedule: string) {
  const written: Array<[string[], number[]]> = [];
  const admin = {
    ...scheduleAdmin(schedule),
    rpc: (name: string, args: { p_symbols: string[]; p_prices: number[] }) => {
      if (name === 'record_live_prices') {
        written.push([args.p_symbols, args.p_prices]);
        return Promise.resolve({ data: null, error: null });
      }
      return Promise.resolve({ data: [row(schedule)], error: null });
    },
  };
  const real = ports(admin);
  const slot: Slot = { id: 'slot-1', slotIndex: 0, slotCount: 1, priceMin: 102, priceMax: null, categoryId: null };
  const { p, seen } = searchPorts(real.livePrice);
  const stock = { symbol: 'AAA', lastPrice: 101, isDraftable: true, marketCap: 10 };
  const search: AutoPickPorts = {
    ...p,
    loadSlots: () => Promise.resolve([slot]),
    loadQueue: () => Promise.resolve({ queue: ['AAA'], meta: [stock] }),
    searchCandidates: (_s, exclude) => Promise.resolve(exclude.includes('AAA') ? [] : [stock]),
    screenPrices: real.screenPrices,
    recordLivePrices: real.recordLivePrices,
    feasibilityPool: (types, exclude, draftableOnly, depth) =>
      Promise.resolve(buildPoolGroups(types, [{ symbol: 'AAA', cachedPrice: 101, eligibility: new Set<string>(), isDraftable: true }], { exclude, draftableOnly, depth })),
  };
  const state: AutoPickState = { ...STATE, order: ['u1'], rules: { ...STATE.rules, stakeMode: 'price_tiers' } };
  return await withVendor(fridayNight, async (asked) => ({
    choice: await chooseAutoPick(state, search, 1),
    asked: [...asked],
    written,
    cooled: seen.cooled,
  }));
}

Deno.test('added hours: a queued near-miss the regular-feed screen would refuse is drafted, and the screen writes no price', async () => {
  const { choice, asked, written, cooled } = await queuedNearMiss('extended');
  assert(choice.kind === 'pick', choice.kind);
  assertEquals([choice.source, choice.gated.symbol, choice.gated.price], ['auto_queue', 'AAA', 104.5]);
  assert(!asked.includes('snapshots?iex'), asked.join());
  assertEquals([written, cooled], [[[['AAA'], [104.5]]], []]);
});

Deno.test('regular: the same queued near-miss is refused by the screen, whose price is written', async () => {
  const { choice, asked, written, cooled } = await queuedNearMiss('regular');
  assertEquals(choice, { kind: 'stalled', pickerId: 'u1', why: 'nothing_legal', attempts: 0 });
  assertEquals(asked, ['snapshots?iex']);
  assertEquals([written, cooled], [[[['AAA'], [100]]], []]);
});

Deno.test('added hours: an unscreened search that finds nothing legal is a stall, not an outage', async () => {
  const stocks = searchPorts(() => Promise.resolve({ price: 1, source: 'overnight.trade.p', down: false, noSnapshot: true }));
  const real = ports(scheduleAdmin('extended'));
  const slot: Slot = { id: 'slot-1', slotIndex: 0, slotCount: 1, priceMin: 60, priceMax: null, categoryId: null };
  await withVendor(fridayNight, async () => {
    const choice = await chooseAutoPick(
      { ...STATE, rules: { ...STATE.rules, stakeMode: 'price_tiers' } },
      { ...stocks.p, loadSlots: () => Promise.resolve([slot]), screenPrices: real.screenPrices },
      1,
    );
    assertEquals(choice, { kind: 'stalled', pickerId: 'bot-1', why: 'nothing_legal', attempts: 2 });
  });
  assertEquals(stocks.seen.cooled, []);
});

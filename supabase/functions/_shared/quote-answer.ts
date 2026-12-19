/**
 * The replies of `quote` (single and batch) and `ticker-quotes`, out of their handlers so they can
 * be tested with no network (docs/plans/2026-12-05-prices-in-the-added-hours-spec.md, section 3).
 * A NEW file (spec section 10): importers are quote and ticker-quotes only.
 *
 * NOTHING REMOVED OR RENAMED. The single reply keeps { symbol, price, source, prevClose, todayOpen,
 * changePercent } exactly as the two handlers computed them (legacyDayFields is their block, moved
 * here unchanged: the same snapshot and 5-bar fallback on `iex`, the same picks, the same untimed
 * request that throws on a network error into the handler's 500), and ADDS `state`, `as_of`,
 * `tradable` and, when they could be judged, `closes`. The batch keeps { prices, errors?,
 * truncatedSymbols? } and ADDS the maps `states`, `as_of` and `closes`.
 *
 * PER SYMBOL (CLAUDE.md, partial state): every symbol's price, state and closes are its own reads.
 * Nothing about one symbol is decided from whether another has a value, and a symbol whose closes
 * could not be judged is simply absent from `closes` (the app then works that symbol as today).
 *
 * LOAD (Supabase review F1/F2, security F3, 2026-12-18): `closes` add NO per-symbol supplier call in the
 * steady state. They are cached per symbol for hours, keyed by the newest completed session (they change
 * once a day), and a miss is read for many symbols in ONE request per chunk (fetchClosesMany). The window
 * and calendar context is cached per instance for CONTEXT_TTL_MS. An answer judged on a DEGRADED context
 * (the window row or the calendar unreadable) is never put in the quote cache, and a degraded context is
 * never cached either, so the next request reads again.
 *
 * A WAITING stock always carries `price` (its last real trade, else its last daily close) and
 * `as_of` (Giorgio, 2026-12-18: "no one should go to get a stock and there not be a price"). The one
 * exception is no trade and no close at all: `no_price`, as today.
 */
import {
  type CalendarDay,
  fetchClosesMany,
  fetchPriceState,
  latestCompletedSession,
  type HttpGet,
  type OfficialClose,
  type PriceContext,
  type PriceError,
  type PriceState,
  Q_AGE_MS,
} from './price-state.ts';

const BASE = 'https://data.alpaca.markets/v2';

/** The handlers' old untimed request: an HTTP failure is a value, a network error THROWS (into the handler's 500). */
export type LegacyGet = (url: string) => Promise<
  // deno-lint-ignore no-explicit-any
  { ok: false; status: number; preview: string } | { ok: true; status: number; body: any }
>;

/** The handlers' alpacaGet, unchanged (no timeout; a network error throws). */
export function legacyAlpacaGetter(key: string, secret: string, fetchImpl: typeof fetch = fetch): LegacyGet {
  return async (url: string) => {
    const res = await fetchImpl(url, {
      headers: { 'APCA-API-KEY-ID': key, 'APCA-API-SECRET-KEY': secret, 'Accept': 'application/json' },
    });
    const text = await res.text().catch(() => '');
    if (!res.ok) return { ok: false as const, status: res.status, preview: text.slice(0, 400) };
    // deno-lint-ignore no-explicit-any
    let body: any = null;
    try { body = JSON.parse(text); } catch { body = {}; }
    return { ok: true as const, status: res.status, body };
  };
}

/** prevClose, todayOpen and changePercent: the two handlers' block, moved here unchanged (builds already out read them). */
export async function legacyDayFields(symbol: string, price: number, get: LegacyGet): Promise<{
  prevClose: number | null;
  todayOpen: number | null;
  changePercent: number | null;
}> {
  const feedQS = `?feed=iex`;
  let prevClose: number | null = null;
  let todayOpen: number | null = null;
  {
    // Try snapshot endpoint first - it directly gives us prevDailyBar
    const snapshotUrl = `${BASE}/stocks/${encodeURIComponent(symbol)}/snapshot${feedQS}`;
    const snapR = await get(snapshotUrl);

    if (snapR.ok && snapR.body) {
      const prevBar = snapR.body?.prevDailyBar;
      const dailyBar = snapR.body?.dailyBar;
      if (prevBar) {
        const c = Number(prevBar?.c);
        if (Number.isFinite(c) && c > 0) prevClose = c;
      }
      if (dailyBar) {
        const o = Number(dailyBar?.o);
        if (Number.isFinite(o) && o > 0) todayOpen = o;
      }
    }

    // Fallback: fetch last 5 daily bars if snapshot didn't give us prevClose
    if (prevClose == null) {
      const url = `${BASE}/stocks/${encodeURIComponent(symbol)}/bars?timeframe=1Day&limit=5${feedQS.replace('?', '&')}`;
      const r = await get(url);
      // deno-lint-ignore no-explicit-any
      let barsArray: any[] = [];
      if (r.ok && r.body?.bars) {
        if (Array.isArray(r.body.bars)) {
          barsArray = r.body.bars;
        } else if (r.body.bars[symbol] && Array.isArray(r.body.bars[symbol])) {
          barsArray = r.body.bars[symbol];
        }
      }
      if (barsArray.length >= 2) {
        const prevBar = barsArray[barsArray.length - 2];
        const c = Number(prevBar?.c);
        if (Number.isFinite(c) && c > 0) prevClose = c;
        if (todayOpen == null) {
          const todayBar = barsArray[barsArray.length - 1];
          const o = Number(todayBar?.o);
          if (Number.isFinite(o) && o > 0) todayOpen = o;
        }
      }
    }
  }

  let changePercent: number | null = null;
  if (prevClose != null && price != null && prevClose > 0) {
    changePercent = ((price - prevClose) / prevClose) * 100;
  } else if (todayOpen != null && price != null && todayOpen > 0) {
    changePercent = ((price - todayOpen) / todayOpen) * 100;
  }
  return { prevClose, todayOpen, changePercent };
}

/** How long one instance reuses the window row and calendar it read (Supabase review F2). */
export const CONTEXT_TTL_MS = 5_000;

/**
 * A per-instance cache of the price context. A context with the row or the calendar unreadable is NOT
 * kept (the next request reads again), so a failed read is never served from memory.
 */
export function contextCache(ttlMs = CONTEXT_TTL_MS) {
  let hit: { ctx: PriceContext; at: number } | null = null;
  return async (nowMs: number, read: () => Promise<PriceContext>): Promise<PriceContext> => {
    if (hit && nowMs - hit.at >= 0 && nowMs - hit.at < ttlMs) return hit.ctx;
    const ctx = await read();
    hit = isDegraded(ctx) ? null : { ctx, at: nowMs };
    return ctx;
  };
}

/** The window row or the calendar could not be read: the answer is the stricter one and is not cached. */
export function isDegraded(ctx: PriceContext): boolean {
  return ctx.row === null || ctx.calendar === null;
}

/** How long one symbol's closes are kept (they change once a day; the key changes with the session too). */
export const CLOSES_CACHE_TTL_MS = 6 * 3_600_000;
/** The most symbols' closes one instance keeps. */
export const CLOSES_CACHE_MAX = 5_000;

/** Per symbol, keyed by the newest completed session: a new session is a new key, so a cached list is never a day behind. */
export class ClosesCache {
  private readonly m = new Map<string, { closes: OfficialClose[]; at: number }>();
  constructor(private readonly ttlMs = CLOSES_CACHE_TTL_MS, private readonly max = CLOSES_CACHE_MAX) {}
  get(symbol: string, session: string, nowMs: number): OfficialClose[] | null {
    const e = this.m.get(`${symbol}|${session}`);
    return e && nowMs - e.at < this.ttlMs ? e.closes : null;
  }
  set(symbol: string, session: string, closes: OfficialClose[], nowMs: number): void {
    this.m.set(`${symbol}|${session}`, { closes, at: nowMs });
    if (this.m.size > this.max) {
      for (const [k, v] of this.m) if (nowMs - v.at >= this.ttlMs) this.m.delete(k);
      // still over: drop the oldest-inserted
      for (const k of this.m.keys()) {
        if (this.m.size <= this.max) break;
        this.m.delete(k);
      }
    }
  }
  get size(): number {
    return this.m.size;
  }
}

/**
 * The `closes` of many symbols: the cache first, then ONE batched read for the misses. A list is cached
 * only when it is COMPLETE for the key, i.e. its newest close is the newest completed session (a supplier
 * that has not published that day's bar yet is asked again next time, never cached a day behind).
 */
export async function closesFor(
  symbols: string[],
  now: Date,
  calendar: CalendarDay[] | null,
  get: HttpGet,
  cache: ClosesCache,
): Promise<Map<string, OfficialClose[] | null>> {
  const out = new Map<string, OfficialClose[] | null>();
  if (!calendar) {
    for (const s of symbols) out.set(s, null);
    return out;
  }
  const session = latestCompletedSession(calendar, now);
  const misses: string[] = [];
  for (const s of symbols) {
    const hit = session ? cache.get(s, session, now.getTime()) : null;
    if (hit) out.set(s, hit);
    else misses.push(s);
  }
  if (misses.length > 0) {
    const read = await fetchClosesMany(misses, now, calendar, get);
    for (const s of misses) {
      const closes = read.get(s) ?? null;
      out.set(s, closes);
      if (closes && session && closes[0]?.date === session) cache.set(s, session, closes, now.getTime());
    }
  }
  return out;
}

/**
 * Whether a cached entry may still be served. A `from_quotes` answer is live only while its quote is
 * no older than Q_AGE_MS, so once its `as_of` passes that age it is a miss and is read again: a cache
 * hit can never say `tradable: true` on a quote the rule itself would now refuse (Copilot, #759). Other
 * states are served as stored (a `live_trade` or `waiting` answer does not expire on a quote's age).
 */
// deno-lint-ignore no-explicit-any
export function cachedStillValid(entry: any, nowMs: number): boolean {
  if (!entry || entry.state !== 'from_quotes') return true;
  const t = typeof entry.as_of === 'string' ? Date.parse(entry.as_of) : NaN;
  return Number.isFinite(t) && nowMs - t <= Q_AGE_MS;
}

/** The handlers' in-memory cache, as an interface. */
export interface QuoteCache {
  // deno-lint-ignore no-explicit-any
  get(symbol: string): any | null;
  // deno-lint-ignore no-explicit-any
  set(symbol: string, data: any): void;
}

export interface QuoteDeps {
  /** The trading_window_status row and calendar: read once per request, only when something is fetched. */
  context(): Promise<PriceContext>;
  now(): Date;
  get: HttpGet;
  legacyGet: LegacyGet;
  cache: QuoteCache;
  closesCache: ClosesCache;
}

export interface QuoteReply {
  status: number;
  body: Record<string, unknown>;
}

/** The single reply (quote GET/POST {symbol}, ticker-quotes). Section 3's four fields appended. */
export async function singleQuote(symbol: string, deps: QuoteDeps): Promise<QuoteReply> {
  // A cached entry is served as it was stored. One written by a BATCH has no prevClose / todayOpen /
  // changePercent: that is main's behaviour before this change too (checked 2026-12-18 against origin/main
  // @ 3c2421d6, whose batch stored { symbol, price, source }), kept as it is.
  const cached = deps.cache.get(symbol);
  if (cached && cachedStillValid(cached, deps.now().getTime())) return { status: 200, body: { ...cached, cached: true } };

  const ctx = await deps.context();
  const now = deps.now();
  const read = await fetchPriceState(symbol, ctx, now, deps.get);
  if (!read.ok) return { status: 404, body: { error: 'no_price', symbol, lastErr: read.error } };
  const { price, source, state, asOf, tradable } = read.value;

  const [day, closesMap] = await Promise.all([
    legacyDayFields(symbol, price, deps.legacyGet),
    closesFor([symbol], now, ctx.calendar, deps.get, deps.closesCache),
  ]);
  const closes = closesMap.get(symbol) ?? null;

  const result: Record<string, unknown> = {
    symbol, price, source, prevClose: day.prevClose, todayOpen: day.todayOpen, changePercent: day.changePercent,
    state, as_of: asOf, tradable,
    ...(closes ? { closes } : {}),
  };
  if (!isDegraded(ctx)) deps.cache.set(symbol, result);
  return { status: 200, body: result };
}

/** Requests in flight at once for a batch (the old handler's BATCH_SIZE). */
export const BATCH_CONCURRENCY = 5;

/** The batch reply (quote POST {symbols}). Per symbol throughout. */
export async function batchQuote(symbols: string[], truncatedSymbols: string[], deps: QuoteDeps): Promise<Record<string, unknown>> {
  const prices: Record<string, number> = {};
  const states: Record<string, PriceState> = {};
  const asOf: Record<string, string> = {};
  const closes: Record<string, OfficialClose[]> = {};
  const errors: Record<string, PriceError> = {};

  const uncached: string[] = [];
  for (const sym of symbols) {
    const cached = deps.cache.get(sym);
    if (cached?.price != null && cachedStillValid(cached, deps.now().getTime())) {
      prices[sym] = cached.price;
      if (typeof cached.state === 'string') states[sym] = cached.state;
      if (typeof cached.as_of === 'string') asOf[sym] = cached.as_of;
      if (Array.isArray(cached.closes)) closes[sym] = cached.closes;
    } else {
      uncached.push(sym);
    }
  }

  if (uncached.length > 0) {
    const ctx = await deps.context();
    const cacheable = !isDegraded(ctx);
    // Every uncached symbol's closes in ONE batched read (per URL-length chunk), alongside the prices.
    const closesRead = closesFor(uncached, deps.now(), ctx.calendar, deps.get, deps.closesCache);
    const priced: Array<{ sym: string; read: Awaited<ReturnType<typeof fetchPriceState>> }> = [];
    for (let i = 0; i < uncached.length; i += BATCH_CONCURRENCY) {
      const group = uncached.slice(i, i + BATCH_CONCURRENCY);
      priced.push(...await Promise.all(group.map(async (sym) => ({ sym, read: await fetchPriceState(sym, ctx, deps.now(), deps.get) }))));
    }
    const closesBySym = await closesRead;
    {
      for (const { sym, read } of priced) {
        const symCloses = closesBySym.get(sym) ?? null;
        if (symCloses) closes[sym] = symCloses;
        if (read.ok) {
          const v = read.value;
          prices[sym] = v.price;
          states[sym] = v.state;
          if (v.asOf) asOf[sym] = v.asOf;
          // The same shape as before this change ({ symbol, price, source }) plus the new fields; like main, it
          // has no prevClose/todayOpen/changePercent (see singleQuote: a cached batch entry is served as is).
          if (cacheable) {
            deps.cache.set(sym, {
              symbol: sym, price: v.price, source: v.source, state: v.state, as_of: v.asOf, tradable: v.tradable,
              ...(symCloses ? { closes: symCloses } : {}),
            });
          }
        } else if (read.error) {
          errors[sym] = read.error;
        }
      }
    }
  }

  return {
    prices,
    states,
    as_of: asOf,
    closes,
    errors: Object.keys(errors).length > 0 ? errors : undefined,
    truncatedSymbols: truncatedSymbols.length > 0 ? truncatedSymbols : undefined,
  };
}

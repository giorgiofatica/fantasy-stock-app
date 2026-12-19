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
 * A WAITING stock always carries `price` (its last real trade, else its last daily close) and
 * `as_of` (Giorgio, 2026-12-18: "no one should go to get a stock and there not be a price"). The one
 * exception is no trade and no close at all: `no_price`, as today.
 */
import {
  fetchCloses,
  fetchPriceState,
  type HttpGet,
  type OfficialClose,
  type PriceContext,
  type PriceError,
  type PriceState,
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
}

export interface QuoteReply {
  status: number;
  body: Record<string, unknown>;
}

/** The single reply (quote GET/POST {symbol}, ticker-quotes). Section 3's four fields appended. */
export async function singleQuote(symbol: string, deps: QuoteDeps): Promise<QuoteReply> {
  const cached = deps.cache.get(symbol);
  if (cached) return { status: 200, body: { ...cached, cached: true } };

  const ctx = await deps.context();
  const now = deps.now();
  const read = await fetchPriceState(symbol, ctx, now, deps.get);
  if (!read.ok) return { status: 404, body: { error: 'no_price', symbol, lastErr: read.error } };
  const { price, source, state, asOf, tradable } = read.value;

  const [day, closes] = await Promise.all([
    legacyDayFields(symbol, price, deps.legacyGet),
    fetchCloses(symbol, now, ctx.calendar, deps.get),
  ]);

  const result: Record<string, unknown> = {
    symbol, price, source, prevClose: day.prevClose, todayOpen: day.todayOpen, changePercent: day.changePercent,
    state, as_of: asOf, tradable,
    ...(closes ? { closes } : {}),
  };
  deps.cache.set(symbol, result);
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
    if (cached?.price != null) {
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
    for (let i = 0; i < uncached.length; i += BATCH_CONCURRENCY) {
      const group = uncached.slice(i, i + BATCH_CONCURRENCY);
      const results = await Promise.all(group.map(async (sym) => {
        const now = deps.now();
        const [read, symCloses] = await Promise.all([
          fetchPriceState(sym, ctx, now, deps.get),
          fetchCloses(sym, now, ctx.calendar, deps.get),
        ]);
        return { sym, read, symCloses };
      }));
      for (const { sym, read, symCloses } of results) {
        if (symCloses) closes[sym] = symCloses;
        if (read.ok) {
          const v = read.value;
          prices[sym] = v.price;
          states[sym] = v.state;
          if (v.asOf) asOf[sym] = v.asOf;
          deps.cache.set(sym, {
            symbol: sym, price: v.price, source: v.source, state: v.state, as_of: v.asOf, tradable: v.tradable,
            ...(symCloses ? { closes: symCloses } : {}),
          });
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

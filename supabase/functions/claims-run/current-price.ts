// The current price, for every pass but the 9:30 opening (plan sections 2.2 and 5): what a buy made that
// minute would get, except that in regular hours only a price from TODAY's session counts.
//
//   night   the latest two-sided quote, `overnight` then `iex`, that judgeQuote passes. Never a trade.
//   today   1. the latest `iex` trade since the open; 2. from open + 2 min, its `iex` midpoint
//           (_shared/week-price.ts fetchWeekPrices, one call); 3. from open + 17 min, sip-bar-close.ts.
//
// THREE DIFFERENT ANSWERS for a stock with no price, never mixed:
//   none of the sets   every source that can answer was asked, and has no price yet
//   fetchFailed        a read failed. Never "no price"
//   notRead            a cap left it out. It goes first in the next pass (readOrder)
//
// CAPS. A many-stock request refused 4xx, or whose reply one row spoils, is asked again stock by stock, so
// one bad symbol costs only itself: SINGLES_PER_PASS requests a pass. Source 3 is one request a stock:
// SIP_PER_PASS. Both are spent in the order the symbols are given.
import { type HttpAnswer, alpacaGetter, type HttpGet, judgeQuote, QUOTE_FEEDS } from '../_shared/price-state.ts';
import { alpacaTimeMs, CLOCK_SKEW_MS, type FetchFn, fetchWeekPrices, isFetchFailure, WEEK_PRICE_CHUNK } from '../_shared/week-price.ts';
import { FALLBACK_AFTER_MS } from './open-price.ts';
import type { ClaimRow } from './plan.ts';
import { readSipBarClose, sipBarRange } from './sip-bar-close.ts';

export const SINGLES_PER_PASS = 30;
export const SIP_PER_PASS = 20;
/** One-stock requests in the air at once. */
const AT_ONCE = 5;

export type PriceSource = 'bar_open' | 'last_trade' | 'midpoint' | 'quote_mid' | 'sip_bar_close';
export interface PriceFact {
  source: PriceSource;
  /** The bar's, trade's or quote's own time; null when the reply did not give one. */
  atMs: number | null;
}

export interface CurrentPrices {
  prices: Map<string, number>;
  /** Same keys as `prices`. */
  facts: Map<string, PriceFact>;
  fetchFailed: Set<string>;
  notRead: Set<string>;
  /** For the log: status and message, never a header. */
  errors: string[];
}

/** What is left of a pass's caps. One object per pass, shared by its reads. */
export interface ReadBudget {
  singles: number;
  sip: number;
}
export const newReadBudget = (): ReadBudget => ({ singles: SINGLES_PER_PASS, sip: SIP_PER_PASS });

export interface CurrentPriceRequest {
  /** In reading order (readOrder). */
  symbols: string[];
  rule: 'today' | 'night';
  /** The trading day's regular open. */
  sessionOpenMs: number;
  budget: ReadBudget;
}

/** A refusal one bad symbol can cause. A bad key, a missing permission and the rate limit are not: asking again stock by stock would only repeat them. */
const mayBeOneSymbol = (status: number): boolean => status >= 400 && status < 500 && ![401, 403, 429].includes(status);

/** A fetch that also keeps what the shared readers drop: each price's own time, and who may be asked again alone. */
export function watched(fetchFn: FetchFn) {
  const times = { trades: new Map<string, number | null>(), quotes: new Map<string, number | null>() };
  const bars = new Map<string, number[]>();
  const askAlone = new Set<string>();
  const watch: FetchFn = async (url, init) => {
    const res = await fetchFn(url, init);
    const symbols = (new URL(url).searchParams.get('symbols') ?? '').split(',');
    for (const s of symbols.length > 1 ? symbols : []) {
      if (res.status === 200 || mayBeOneSymbol(res.status)) askAlone.add(s);
      else askAlone.delete(s);
    }
    if (res.status !== 200) return res;
    const text = await res.text();
    try {
      const body = JSON.parse(text);
      for (const kind of ['trades', 'quotes'] as const) {
        for (const [s, row] of Object.entries(body?.[kind] ?? {})) times[kind].set(s.toUpperCase(), alpacaTimeMs((row as { t?: unknown } | null)?.t));
      }
      for (const [s, list] of Object.entries(body?.bars ?? {})) {
        const at = (Array.isArray(list) ? list : []).map((b) => alpacaTimeMs(b?.t)).filter((t) => t !== null);
        bars.set(s.toUpperCase(), [...(bars.get(s.toUpperCase()) ?? []), ...at]);
      }
    } catch { /* an unreadable body: the reader says so */ }
    return new Response(text);
  };
  return {
    fetch: watch,
    /** Stocks whose last many-stock request answered 4xx, or 200: if they still count as a failed read, one
     *  stock in it (a bad symbol, an unreadable row) may be why. */
    askAlone,
    tradeAt: (s: string) => times.trades.get(s) ?? null,
    quoteAt: (s: string) => times.quotes.get(s) ?? null,
    /** The first bar at or after an instant: the one open-price.ts takes the open of. */
    firstBarAt: (s: string, fromMs: number) => (bars.get(s) ?? []).filter((t) => t >= fromMs).sort((a, b) => a - b)[0] ?? null,
  };
}

/** The shared reader takes a 200 with no `trades` (or `quotes`) key for "no stock has one". Such a reply is a
 *  failed read; null under the key is the empty answer. The opening's own read is left as it is. */
function keyed(fetchFn: FetchFn): FetchFn {
  return async (url, init) => {
    const res = await fetchFn(url, init);
    const kind = new URL(url).pathname.match(/\/(trades|quotes)\/latest$/)?.[1];
    if (res.status !== 200 || !kind) return res;
    const text = await res.text();
    try {
      const body = JSON.parse(text);
      if (!body || typeof body !== 'object' || !(kind in body)) return new Response(`a 200 with no ${kind}`, { status: 502 });
    } catch { /* not JSON: the reader says so */ }
    return new Response(text);
  };
}

/** Run `fn` over the items, a few at a time, STARTING them in order (a cap is spent by the first ones). */
async function inOrder<T>(items: readonly T[], fn: (x: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, items.length) }, async () => {
    while (next < items.length) await fn(items[next++]);
  }));
}

function empty(): CurrentPrices {
  return { prices: new Map(), facts: new Map(), fetchFailed: new Set(), notRead: new Set(), errors: [] };
}

async function readToday(req: CurrentPriceRequest, key: string, secret: string, clock: () => number, fetchFn: FetchFn): Promise<CurrentPrices> {
  const out = empty();
  const openMs = req.sessionOpenMs;
  const seen = watched(keyed(fetchFn));
  const nowMs = clock();
  // Before open + 2 min a midpoint does not count: a claim waiting since the evening must not fill on the
  // morning's first wide quote. The next pass asks again.
  const quotesCount = nowMs >= openMs + FALLBACK_AFTER_MS;

  const ask = async (symbols: string[], via: FetchFn) => {
    const r = await fetchWeekPrices(
      { symbols, bar: null, live: { fromMs: openMs, toMs: nowMs + CLOCK_SKEW_MS }, prevClose: null }, key, secret, via,
    );
    out.errors.push(...r.errors);
    return r;
  };
  const take = (r: Awaited<ReturnType<typeof ask>>, s: string) => {
    const price = r.prices.get(s);
    if (price === undefined) {
      if (isFetchFailure(r.unpriced.get(s)!)) out.fetchFailed.add(s);
      return;
    }
    const mid = r.sources.get(s) === 'midpoint';
    if (mid && !quotesCount) return;
    out.prices.set(s, price);
    out.facts.set(s, mid ? { source: 'midpoint', atMs: seen.quoteAt(s) } : { source: 'last_trade', atMs: seen.tradeAt(s) });
  };

  const all = await ask(req.symbols, seen.fetch);
  const again: string[] = [];
  for (const s of req.symbols) {
    const reason = all.unpriced.get(s);
    if (reason && isFetchFailure(reason) && seen.askAlone.has(s)) again.push(s);
    else take(all, s);
  }
  await inOrder(again, async (s) => {
    let capped = req.budget.singles <= 0;
    if (!capped) {
      const one = await ask([s], (url, init) => {
        if (req.budget.singles <= 0) {
          capped = true; // its trade was read, its quote cannot be
          return Promise.reject(new Error('cap'));
        }
        req.budget.singles--;
        return seen.fetch(url, init);
      });
      if (!capped) take(one, s);
    }
    if (capped) out.notRead.add(s);
  });

  const range = sipBarRange(openMs, nowMs);
  if (!range) return out;
  const get = alpacaGetter(key, secret, fetchFn as typeof fetch);
  await inOrder(req.symbols.filter((s) => !out.prices.has(s) && !out.fetchFailed.has(s) && !out.notRead.has(s)), async (s) => {
    if (req.budget.sip <= 0) {
      out.notRead.add(s);
      return;
    }
    req.budget.sip--;
    const t = await readSipBarClose(s, range, get);
    if (t.kind === 'price') {
      out.prices.set(s, t.price);
      out.facts.set(s, { source: 'sip_bar_close', atMs: t.atMs });
    } else if (t.kind === 'failed') {
      out.fetchFailed.add(s);
      out.errors.push(`sip bar ${t.why}`);
    }
  });
  return out;
}

/** Many stocks' latest quotes on one feed. */
export function quotesUrl(symbols: string[], feed: string): string {
  return `https://data.alpaca.markets/v2/stocks/quotes/latest?symbols=${encodeURIComponent(symbols.join(','))}&feed=${feed}`;
}

async function readNight(req: CurrentPriceRequest, get: HttpGet, clock: () => number): Promise<CurrentPrices> {
  const out = empty();
  for (const feed of QUOTE_FEEDS) {
    /** One reply, over the stocks it was asked for. */
    const take = (symbols: string[], r: HttpAnswer) => {
      const body = r.ok ? r.body : null;
      // The success shape carries a `quotes` key: symbol -> quote, or null when nothing matched.
      const quotes = body && typeof body === 'object' && 'quotes' in body ? body.quotes ?? {} : null;
      if (!quotes || typeof quotes !== 'object' || Array.isArray(quotes)) {
        out.errors.push(`${feed} quotes ${r.ok ? 'malformed body' : `${r.status} ${r.text.slice(0, 160)}`}`);
        for (const s of symbols) out.fetchFailed.add(s);
        return;
      }
      for (const s of symbols) {
        const q = (quotes as Record<string, unknown>)[s];
        if (q === undefined || q === null) continue; // no quote
        if (typeof q !== 'object' || Array.isArray(q)) {
          out.errors.push(`${feed} quotes malformed quote`);
          out.fetchFailed.add(s);
          continue;
        }
        const v = judgeQuote(q, clock()); // its age as it is in hand
        if (!v.live) continue;
        out.prices.set(s, v.price);
        out.facts.set(s, { source: 'quote_mid', atMs: v.asOfMs });
      }
    };
    const left = req.symbols.filter((s) => !out.prices.has(s));
    const again: string[] = [];
    for (let i = 0; i < left.length; i += WEEK_PRICE_CHUNK) {
      const chunk = left.slice(i, i + WEEK_PRICE_CHUNK);
      const r = await get(quotesUrl(chunk, feed));
      if (!r.ok && chunk.length > 1 && mayBeOneSymbol(r.status)) again.push(...chunk);
      else take(chunk, r);
    }
    await inOrder(again, async (s) => {
      if (req.budget.singles <= 0) {
        out.notRead.add(s);
        return;
      }
      req.budget.singles--;
      take([s], await get(quotesUrl([s], feed)));
    });
  }
  // A live quote on the second feed prices a stock whatever the first did, as a live buy does.
  for (const s of out.prices.keys()) {
    out.fetchFailed.delete(s);
    out.notRead.delete(s);
  }
  for (const s of out.fetchFailed) out.notRead.delete(s);
  return out;
}

/** The current price of every symbol. Never throws. */
export function readCurrentPrices(
  req: CurrentPriceRequest, key: string, secret: string, clock: () => number = Date.now, fetchFn: FetchFn = fetch,
): Promise<CurrentPrices> {
  if (req.symbols.length === 0) return Promise.resolve(empty());
  return req.rule === 'night'
    ? readNight(req, alpacaGetter(key, secret, fetchFn as typeof fetch), clock)
    : readToday(req, key, secret, clock, fetchFn);
}

// ---- What a pass leaves for the next one: claims_runs.wait_detail ---------------------------------

/** A stock unread for this long is work left undone: its league's pass is bad and the run failed. */
export const UNREAD_LIMIT_MS = 5 * 60_000;

export interface StockRead {
  symbol: string;
  /** When its price was last read (whether it had one or not); null: never. */
  last_read_at: string | null;
}
/** Only the stocks waiting claims need. A stock that has a price is in no list. */
export interface WaitDetail {
  read_at: string;
  no_price: StockRead[];
  fetch_failed: StockRead[];
  not_read: StockRead[];
}

/** One league as the pass found it: its claims, and the wait_detail its last pass left. */
export interface LeagueReads {
  claims: ClaimRow[];
  detail: Partial<WaitDetail>;
}

/** claims_run_state's wait_detail, whatever it holds: a list this cannot read is an empty one, and its stocks are then read in name order. */
export function readWaitDetail(x: unknown): Partial<WaitDetail> {
  const d = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
  const list = (v: unknown): StockRead[] =>
    (Array.isArray(v) ? v : []).filter((r) => typeof r?.symbol === 'string')
      .map((r) => ({ symbol: r.symbol, last_read_at: typeof r.last_read_at === 'string' ? r.last_read_at : null }));
  return {
    ...(typeof d.read_at === 'string' ? { read_at: d.read_at } : {}),
    no_price: list(d.no_price), fetch_failed: list(d.fetch_failed), not_read: list(d.not_read),
  };
}

/** Every stock these claims buy or sell, by name. */
export const stocksOf = (claims: ClaimRow[]) => [...new Set(claims.flatMap((c) => (c.sell_symbol ? [c.symbol, c.sell_symbol] : [c.symbol])))].sort();
const ms = (iso: string | null | undefined): number | null => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? t : null;
};

function lastRead(l: LeagueReads, symbol: string): string | null {
  const d = l.detail;
  const listed = [...(d.no_price ?? []), ...(d.fetch_failed ?? []), ...(d.not_read ?? [])].find((x) => x.symbol === symbol);
  if (listed) return listed.last_read_at;
  // In no list: the last pass had its price, if one of the claims that need it was waiting then.
  return d.read_at && l.claims.some((c) => c.stage === 'waiting' && (c.symbol === symbol || c.sell_symbol === symbol)) ? d.read_at : null;
}

/** Since when a stock has not been read: its last read, else since the first claim that needs it began to wait, else now. */
function unreadSinceMs(l: LeagueReads, symbol: string, nowMs: number): number {
  const read = ms(lastRead(l, symbol));
  if (read !== null) return read;
  const waits = l.claims.filter((c) => c.symbol === symbol || c.sell_symbol === symbol).map((c) => ms(c.waiting_since)).filter((t) => t !== null);
  return waits.length ? Math.min(...waits) : nowMs;
}

/**
 * The order a pass reads its stocks in, over all its leagues: the ones the last pass left unread first,
 * the longest unread first, then the rest by name. So with N stocks and a cap of C every stock is read
 * within ceil(N / C) passes, however far apart the passes are.
 */
export function readOrder(leagues: LeagueReads[], nowMs: number): string[] {
  const unread = new Map<string, number>();
  for (const l of leagues) {
    for (const { symbol } of l.detail.not_read ?? []) {
      unread.set(symbol, Math.min(unread.get(symbol) ?? Infinity, unreadSinceMs(l, symbol, nowMs)));
    }
  }
  const all = [...new Set(leagues.flatMap((l) => stocksOf(l.claims)))].sort();
  const first = all.filter((s) => unread.has(s)).sort((a, b) => unread.get(a)! - unread.get(b)!); // a stable sort: ties by name
  return [...first, ...all.filter((s) => !unread.has(s))];
}

/** What a pass writes for one league: the detail, and the stocks 5 minutes unread. `waiting`: its claims that still wait. */
export function waitDetail(
  l: LeagueReads, waiting: ClaimRow[], got: Pick<CurrentPrices, 'prices' | 'fetchFailed'> & { notRead?: Set<string> }, readAtMs: number,
): { detail: WaitDetail; failed: string[]; behind: string[] } {
  const readAt = new Date(readAtMs).toISOString();
  const detail: WaitDetail = { read_at: readAt, no_price: [], fetch_failed: [], not_read: [] };
  const behind: string[] = [];
  for (const symbol of stocksOf(waiting)) {
    if (got.prices.has(symbol)) continue;
    if (got.fetchFailed.has(symbol)) detail.fetch_failed.push({ symbol, last_read_at: lastRead(l, symbol) });
    else if (got.notRead?.has(symbol)) {
      detail.not_read.push({ symbol, last_read_at: lastRead(l, symbol) });
      if (readAtMs - unreadSinceMs(l, symbol, readAtMs) >= UNREAD_LIMIT_MS) behind.push(symbol);
    } else detail.no_price.push({ symbol, last_read_at: readAt });
  }
  return { detail, failed: detail.fetch_failed.map((x) => x.symbol), behind };
}

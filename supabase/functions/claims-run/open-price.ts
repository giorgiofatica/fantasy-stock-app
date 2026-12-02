// claims-run's fill price: the session's FIRST regular-session print, read from 1Min bars.
//
// WHY NOT THE 1Day BAR. The plan says a claim is "processed at the next open 9:30 ET at the opening
// price". The rest of the app reads the session's 1Day bar OPEN (_shared/week-price.ts), but Alpaca
// does not document whether a daily bar's open counts prints from BEFORE 9:30 ET, and exchanges
// trade overnight from Sun 2026-12-06 (docs/research/2026-12-01-23-hour-trading.md). If the daily
// open is a pre-market or overnight print, a claim fills at a price nobody saw at the open. A 1Min
// bar is stamped with its own minute, so "the first bar at or after 9:30" is the regular session by
// construction, whatever the daily bar turns out to count.
//
// THE RULE, per symbol:
//   1. the OPEN of the earliest 1Min bar stamped in [session open, min(now, open + 10 min)]
//      (feed=iex, the app's feed). The window ends at HOLD_MS, the longest a league waits for a
//      price (plan.ts), so a late run still reads the opening minute, not a later one.
//   2. ONLY when step 1 answered successfully and had no bar for the symbol, AND at least
//      FALLBACK_AFTER_MS has passed since the open: the shared in-session live price, a trade or a
//      sane two-sided midpoint stamped between the session open and min(now, open + 10 min)
//      (fetchWeekPrices with no bar and no previous close). Before FALLBACK_AFTER_MS an empty answer
//      means "the 9:30 bar is not published yet" (a minute bar appears once its minute ends): no
//      price, nothing failed, so the league waits a tick (plan.ts PRICE_WAIT_MS) instead of filling
//      at whatever the stock last traded at the second the cron fired. The fallback's window ends
//      where step 1's does, so a late run never fills at a price from long after the open.
//   A FAILED step-1 read (an HTTP error, a throw, a malformed body or bar, the page cap) is never
//   "no bar": the symbol goes to `fetchFailed`, gets no price and no live fallback, and the league
//   waits (plan.ts onMissingPrice holds a failed request for HOLD_MS). Never a guess.
//
// This file is claims-run's own: _shared/week-price.ts is unchanged (the snapshot jobs still read
// the 1Day bar), so shipping it is ONE claims-run deploy.
import { CLOCK_SKEW_MS, fetchWeekPrices, type FetchFn, isFetchFailure, type PriceSource, WEEK_PRICE_CHUNK, WEEK_PRICE_TIMEOUT_MS } from '../_shared/week-price.ts';

const ALPACA_BASE = 'https://data.alpaca.markets/v2';

/** How far past the open step 1 looks: the league's longest wait for a price (plan.ts HOLD_MS). */
export const OPEN_BAR_WINDOW_MS = 10 * 60_000;

/** A guard against an Alpaca pagination loop that never ends; hitting it FAILS the chunk. */
export const MAX_OPEN_BAR_PAGES = 20;

/**
 * How long after the open an empty minute-bar answer may fall back to a live price. The 9:30 bar is
 * published once 9:31 starts, so by open + 2 min an empty answer means the stock has not printed (or
 * prints too rarely for a bar), not that its bar is late. Kept under plan.ts PRICE_WAIT_MS (3 min) so
 * the fallback gets a tick before a missing price fails no_price.
 */
export const FALLBACK_AFTER_MS = 2 * 60_000;

export type OpenPriceSource = 'session_open_bar' | PriceSource;

export interface SessionOpenPrices {
  /** symbol (upper case) -> fill price. */
  prices: Map<string, number>;
  /** symbol -> which step priced it. Same keys as `prices`. */
  sources: Map<string, OpenPriceSource>;
  /** Symbols whose price READ failed: no price, and the league waits rather than guess. */
  fetchFailed: Set<string>;
  /** Alpaca failures, for the log (status and Alpaca's message, never a header). */
  errors: string[];
}

function chunks<T>(xs: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
}

/** GET a JSON object, or null on any failure (pushed to `errors`). Never throws. */
async function getJson(fetchFn: FetchFn, url: string, key: string, secret: string, errors: string[]): Promise<Record<string, unknown> | null> {
  try {
    const res = await fetchFn(url, {
      signal: AbortSignal.timeout(WEEK_PRICE_TIMEOUT_MS),
      headers: { 'APCA-API-KEY-ID': key, 'APCA-API-SECRET-KEY': secret, 'Accept': 'application/json' },
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      errors.push(`open bars ${res.status} ${body.slice(0, 160)}`);
      return null;
    }
    const data = await res.json();
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      errors.push('open bars malformed body');
      return null;
    }
    return data as Record<string, unknown>;
  } catch (e) {
    errors.push(`open bars error ${String(e).slice(0, 160)}`);
    return null;
  }
}

/**
 * The open of the earliest bar stamped in [fromMs, toMs], 'none' when there is no such bar, or
 * 'malformed' when any bar in the list cannot be read (then which bar is first is unknown). PURE.
 */
export function firstBarOpen(list: unknown, fromMs: number, toMs: number): number | 'none' | 'malformed' {
  if (!Array.isArray(list)) return 'malformed';
  let best: { t: number; o: number } | null = null;
  for (const b of list) {
    const bar = b as Record<string, unknown> | null;
    const t = typeof bar?.t === 'string' ? Date.parse(bar.t) : NaN;
    if (!Number.isFinite(t)) return 'malformed';
    if (t < fromMs || t > toMs) continue; // a pre-open (or out-of-window) bar is never the open
    const o = Number(bar?.o);
    if (!Number.isFinite(o) || o <= 0) return 'malformed';
    if (!best || t < best.t) best = { t, o };
  }
  return best ? best.o : 'none';
}

/**
 * Step 1 for every symbol: symbol -> first in-window bar open, plus every symbol whose read failed
 * (its chunk's request failed on any page, the body was malformed, the page cap was hit, or its own
 * bar list was unreadable). A symbol in neither had a clean, empty answer.
 */
async function fetchOpenBars(
  fetchFn: FetchFn, symbols: string[], fromMs: number, toMs: number, key: string, secret: string, errors: string[],
): Promise<{ opens: Map<string, number>; failed: Set<string> }> {
  const opens = new Map<string, number>();
  const failed = new Set<string>();
  const start = new Date(fromMs).toISOString();
  const end = new Date(toMs).toISOString();
  for (const group of chunks(symbols, WEEK_PRICE_CHUNK)) {
    const lists = new Map<string, unknown[]>();
    let pageToken: string | null = null;
    let complete = false;
    let bad = false;
    for (let page = 0; page < MAX_OPEN_BAR_PAGES; page++) {
      const url = `${ALPACA_BASE}/stocks/bars?symbols=${encodeURIComponent(group.join(','))}` +
        `&timeframe=1Min&start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}&feed=iex&limit=10000` +
        (pageToken ? `&page_token=${encodeURIComponent(pageToken)}` : '');
      const data = await getJson(fetchFn, url, key, secret, errors);
      if (!data) { bad = true; break; }
      // The success shape carries a `bars` key (an object, or null when nothing matched). A body
      // without one (e.g. a 200 with only a message) is not "no bars".
      const bars = data.bars;
      if (!('bars' in data) || (bars !== null && (typeof bars !== 'object' || Array.isArray(bars)))) {
        errors.push('open bars malformed bars');
        bad = true;
        break;
      }
      for (const [sym, list] of Object.entries((bars ?? {}) as Record<string, unknown>)) {
        const s = sym.toUpperCase();
        if (!Array.isArray(list)) { failed.add(s); continue; }
        lists.set(s, [...(lists.get(s) ?? []), ...list]);
      }
      const next = data.next_page_token;
      if (next !== undefined && next !== null && typeof next !== 'string') {
        errors.push('open bars malformed next_page_token');
        bad = true;
        break;
      }
      pageToken = next ? next : null;
      if (!pageToken) { complete = true; break; }
    }
    if (!complete) {
      if (!bad) errors.push(`open bars page cap (${MAX_OPEN_BAR_PAGES}) hit`);
      for (const s of group) failed.add(s);
      continue;
    }
    for (const s of group) {
      if (failed.has(s)) continue;
      const r = firstBarOpen(lists.get(s) ?? [], fromMs, toMs);
      if (r === 'malformed') {
        errors.push(`open bars malformed bar for ${s}`);
        failed.add(s);
      } else if (r !== 'none') {
        opens.set(s, r);
      }
    }
  }
  return { opens, failed };
}

/**
 * Price every symbol by the rule in the file doc. Never throws: failures leave symbols in
 * `fetchFailed`, which plan.ts reads as "wait", never as "no price".
 */
export async function fetchSessionOpenPrices(
  req: { symbols: string[]; sessionOpenMs: number; nowMs: number },
  key: string,
  secret: string,
  fetchFn: FetchFn = fetch,
): Promise<SessionOpenPrices> {
  const out: SessionOpenPrices = { prices: new Map(), sources: new Map(), fetchFailed: new Set(), errors: [] };
  const symbols = [...new Set(req.symbols.map((s) => s.toUpperCase()))];
  // Before the open nothing can be the open: no request, no price, nothing failed (the league waits).
  if (symbols.length === 0 || req.nowMs <= req.sessionOpenMs) return out;

  const toMs = Math.min(req.nowMs, req.sessionOpenMs + OPEN_BAR_WINDOW_MS);
  const step1 = await fetchOpenBars(fetchFn, symbols, req.sessionOpenMs, toMs, key, secret, out.errors);
  for (const [s, o] of step1.opens) {
    out.prices.set(s, o);
    out.sources.set(s, 'session_open_bar');
  }
  for (const s of step1.failed) out.fetchFailed.add(s);

  // Step 2 ONLY for a clean, empty step-1 answer, and only once the opening bar would be published.
  const empty = symbols.filter((s) => !step1.opens.has(s) && !step1.failed.has(s));
  if (empty.length === 0 || req.nowMs < req.sessionOpenMs + FALLBACK_AFTER_MS) return out;
  const live = await fetchWeekPrices({
    symbols: empty,
    bar: null,
    live: { fromMs: req.sessionOpenMs, toMs: Math.min(req.nowMs + CLOCK_SKEW_MS, req.sessionOpenMs + OPEN_BAR_WINDOW_MS) },
    prevClose: null,
  }, key, secret, fetchFn);
  for (const [s, p] of live.prices) {
    out.prices.set(s, p);
    out.sources.set(s, live.sources.get(s) ?? 'last_trade');
  }
  for (const [s, reason] of live.unpriced) if (isFetchFailure(reason)) out.fetchFailed.add(s);
  out.errors.push(...live.errors);
  return out;
}

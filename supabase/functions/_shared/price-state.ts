/**
 * The price STATE: which price a stock has right now, and whether it can be traded on
 * (docs/plans/2026-12-05-prices-in-the-added-hours-spec.md, sections 3, 4, 10 and 11; Giorgio's
 * rulings in PRODUCT_RULES, Trading: 2026-12-03 "A", 2026-12-05, 2026-12-10).
 *
 * A NEW file on purpose (spec section 10): `_shared/alpaca-price.ts` is not edited, so the draft
 * functions that import it (validate-and-record-pick, and every function importing draft-write.ts)
 * are not part of this change. Importers of THIS file: quote, ticker-quotes (through
 * quote-answer.ts) and record-trade.
 *
 * THE RULE (section 4). The state comes from the data, never from the clock:
 *   - `regular` in force, or inside the trading day's regular hours: TODAY'S METHOD, unchanged
 *     (fetchRegularPrice: the latest iex trade, bar, sane midpoint, last daily close; the same
 *     requests in the same order as fetchFillPrice, pinned by price-state-parity.test.ts),
 *     state `live_trade`. The age limit inside the regular hours stays HELD for his ruling.
 *   - otherwise (the window under another schedule, outside the regular hours): the latest
 *     two-sided quote, `overnight` then `iex`. Live when both sides have size, it is not crossed,
 *     it is no older than Q_AGE_MS, its spread is no more than Q_SPREAD of the midpoint and both
 *     sides show at least Q_MIN_SIZE shares (quoteDeepEnough; PROVISIONAL, security review F2): then
 *     `from_quotes` at the midpoint, `as_of` the quote's time. Else `waiting`: the newest real
 *     trade across `overnight`, `iex` (latest endpoints) and `sip` (history, at least 16 minutes
 *     old), then the last daily close, each with its own time. `waiting` ALWAYS carries a price
 *     and its time (Giorgio, 2026-12-18: "no one should go to get a stock and there not be a
 *     price"); the one exception is a stock with no trade and no close at all: `no_price`, as today.
 *
 * EVERY SOURCE IS TRIED, IN ORDER (Giorgio, 2026-12-18: "we should make a concerted effort to find
 * that price"): the overnight quote, the iex quote, the three trades, then the daily close. A failed
 * read of one source (an error, a timeout, a refusal) is skipped and the lookup moves on to the next;
 * it never ends the lookup, and it is NEVER an answer (section 4, last bullet): no price, state or
 * time is ever taken from it. A stock is called `waiting` or `no_price` only after every source was
 * tried. The one stop the spec keeps: when EVERY quote read AND EVERY trade read failed, the reply is
 * the existing error ("a quote request that fails is waiting only if the trade request succeeded;
 * if both fail the reply is the existing error, not a price"). A known limit, said here rather than
 * hidden: when one trade read fails and another answers, the waiting price is the newest trade among
 * the reads that answered, which may be older than the failed feed's (its time is still its own).
 * Answers that are not failures: HTTP 404 on a LATEST endpoint ("no trade found for X",
 * measured 2026-12-02) is "none"; HTTP 403 "subscription does not permit querying recent SIP data"
 * on a HISTORY endpoint is "not available yet" (measured 2026-12-18), also "none", never a price
 * and never a hard error.
 *
 * FEED NAMES (measured 2026-12-18, overriding the spec's older text): on history endpoints the
 * all-exchange feed is `sip`, readable once data is at least 15 minutes old; `delayed_sip` is a
 * 400 there. A `sip` or `boats` LATEST endpoint is never called here (section 11).
 *
 * `closes` (section 3; DECIDED 2026-12-10): the two newest OFFICIAL daily closes, `{ date, close }`
 * newest first, picked BY DATE from daily bars (officialCloses), never from a supplier's "previous
 * daily bar". A bar counts only when its date is a trading day in market_calendar whose regular
 * close (close_et, 13:00 on a half day) is at least CLOSES_FINAL_LAG_MS in the past, so an
 * unfinished day's bar is never a close. The feed is still OPEN (section 2): it is CLOSES_SOURCE,
 * one constant, so it changes with one edit when the history check reports.
 *
 * Every function here takes its HTTP through an injected HttpGet: the tests run with no network.
 */

import { ALPACA_TIMEOUT_MS, FILL_CLOSE_LOOKBACK_DAYS, fillCloseStart } from './alpaca-price.ts';
import { alpacaTimeMs, CLOCK_SKEW_MS, MAX_MID_SPREAD_FRACTION, midpointPrice } from './week-price.ts';
import { etWallClockToUtc } from './week-window.ts';
import { fetchMarketWindow, type WindowStatusRow } from './market-hours.ts';

const BASE = 'https://data.alpaca.markets/v2';

// ── The numbers (section 4). PROVISIONAL: the Planner's proposal; the live runs of Sun 2026-12-20
// and later may move them. Never shown on screen. ───────────────────────────────────────────────

/** Q_AGE: the oldest a quote may be and still be a live price. */
export const Q_AGE_MS = 60_000;
/** Q_SPREAD: the widest gap between bid and ask, as a fraction of the midpoint. */
export const Q_SPREAD = 0.01;
/**
 * Q_MIN_SIZE: the fewest SHARES each side of a quote must show for its midpoint to be a live price
 * (security review F2, 2026-12-18: a one-share quote is too easy to place to move a fill). A GUESS: no
 * measurement has printed quote sizes yet (the run of Sun 2026-12-20 will). Its UNIT may change: a dollar
 * floor (size x price) may replace it, so the whole check is quoteDeepEnough and only it reads this.
 * Units (Alpaca's latest-quotes reference, read 2026-12-18): `bs`/`as` are SHARES from 2025-11-03 (round lots
 * before), with no per-feed difference stated; it is not measured on `overnight` or `iex` yet. Under the
 * round-lot rule of Nov 2025 a stock above $250 has a round lot under 100 shares, so a share floor is
 * stricter for high-priced stocks than one round lot: that is one reason the unit is open.
 * Never read under `regular` (today's method has no size test): pinned by price-state-parity.test.ts.
 */
export const Q_MIN_SIZE = 100;

/** The quote feeds asked outside the regular hours, in order. */
export const QUOTE_FEEDS = ['overnight', 'iex'] as const;
/** The LATEST-trade feeds asked for a waiting stock (never `sip` or `boats` latest: section 11). */
export const LATEST_TRADE_FEEDS = ['overnight', 'iex'] as const;
/** The all-exchange HISTORY feed for a waiting stock's last trade (2026-12-18: `sip`, 15 minutes late). */
export const HISTORY_TRADE_FEED = 'sip';
/** How far back a `sip` history request ends: the free plan reads it once it is 15 minutes old; one minute of margin. */
export const SIP_HISTORY_LAG_MS = 16 * 60_000;

/**
 * THE OFFICIAL-CLOSE SOURCE (section 2: still open). Daily bars on this feed; `endLagMs` is how far
 * back the request's `end` is (null: no `end`, which `sip` quietly clips to now - 15 minutes).
 * Change it here, and only here, when the history check reports.
 */
export const CLOSES_SOURCE: { readonly feed: string; readonly endLagMs: number | null } = { feed: 'sip', endLagMs: 16 * 60_000 };
/** A day's bar is its official close only this long after that day's regular close (the `sip` delay plus margin). */
export const CLOSES_FINAL_LAG_MS = 16 * 60_000;
/** How many calendar days of daily bars `closes` reads: two weeks, so a holiday week still leaves two closes. */
export const CLOSES_LOOKBACK_DAYS = 14;

export type PriceState = 'live_trade' | 'from_quotes' | 'waiting';
/** Which method decided the state: today's (`regular`) or the data rule of section 4 (`data`). */
export type PriceRule = 'regular' | 'data';

export interface PriceAnswer {
  price: number;
  /** As today under the regular rule ('trade.p', 'bar.c', 'quote.mid', 'bar1d.c'); `<feed>.<kind>` under the data rule. */
  source: string;
  state: PriceState;
  /** ISO instant of the trade, quote or bar the price came from. Always set under the data rule. */
  asOf: string | null;
  /** true for live_trade and from_quotes, false for waiting. */
  tradable: boolean;
  rule: PriceRule;
}

export interface PriceError {
  step: string;
  status: number;
}

/** A state with a price, or no price (the callers' existing `no_price`), with the last failed step when one failed. */
export type PriceRead = { ok: true; value: PriceAnswer } | { ok: false; error: PriceError | null };

export interface OfficialClose {
  date: string;
  close: number;
}

/** One HTTP answer. A network error or timeout is `{ ok: false, status: 0 }`: never thrown. */
export type HttpAnswer =
  | { ok: true; status: number; body: Record<string, unknown> }
  | { ok: false; status: number; text: string };
export type HttpGet = (url: string) => Promise<HttpAnswer>;

/** The real HttpGet on the app key: the same headers, timeout and parsing as alpaca-price.ts. */
export function alpacaGetter(key: string, secret: string, fetchImpl: typeof fetch = fetch): HttpGet {
  return async (url: string): Promise<HttpAnswer> => {
    try {
      const res = await fetchImpl(url, {
        signal: AbortSignal.timeout(ALPACA_TIMEOUT_MS),
        headers: { 'APCA-API-KEY-ID': key, 'APCA-API-SECRET-KEY': secret, 'Accept': 'application/json' },
      });
      const text = await res.text().catch(() => '');
      if (!res.ok) return { ok: false, status: res.status, text: text.slice(0, 400) };
      let body: unknown = null;
      try {
        body = JSON.parse(text);
      } catch {
        body = {};
      }
      return { ok: true, status: res.status, body: (body ?? {}) as Record<string, unknown> };
    } catch (e) {
      console.error('alpaca request failed', String(e).slice(0, 120));
      return { ok: false, status: 0, text: '' };
    }
  };
}

// ── Small pure helpers ─────────────────────────────────────────────────────────────────────────

const positive = (v: unknown): number | null => {
  const n = Number(v);
  return v !== null && v !== undefined && v !== '' && Number.isFinite(n) && n > 0 ? n : null;
};
/**
 * THE DEPTH TEST (Q_MIN_SIZE): both sides show at least the floor. PURE. The one place the floor is read,
 * so a change of unit (shares -> dollars) is an edit here and nowhere else: bid and ask are passed for that.
 */
export function quoteDeepEnough(_bid: number, _ask: number, bidSize: number, askSize: number): boolean {
  return bidSize >= Q_MIN_SIZE && askSize >= Q_MIN_SIZE;
}

const iso = (ms: number | null): string | null => (ms === null ? null : new Date(ms).toISOString());

const ET_DATE_FMT = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
});
/** The ET calendar date (YYYY-MM-DD) of an instant, or null when the runtime cannot say. PURE. */
export function etDate(ms: number): string | null {
  if (!Number.isFinite(ms)) return null;
  const parts = ET_DATE_FMT.formatToParts(new Date(ms));
  const get = (t: string) => parts.find((p) => p.type === t)?.value;
  const y = get('year'), m = get('month'), d = get('day');
  return y && m && d && /^\d{4}$/.test(y) && /^\d{2}$/.test(m) && /^\d{2}$/.test(d) ? `${y}-${m}-${d}` : null;
}

function shiftDate(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d) + days * 86_400_000).toISOString().slice(0, 10);
}

// ── Which rule applies (section 4, first bullet) ───────────────────────────────────────────────

/** One market_calendar row: a trading day and its REGULAR session, ET wall clock 'HH:MM'. */
export interface CalendarDay {
  date: string;
  openEt: string;
  closeEt: string;
}

/** trading_window_status's row; `schedule` (the schedule the answer used) is one of its columns that market-hours.ts does not type. */
export type WindowRow = WindowStatusRow & { schedule?: unknown };

/** true only when the row says, readably, that `regular` is in force. */
export function regularInForce(row: WindowRow | null): boolean {
  return row !== null && row.schedule === 'regular';
}

/** What the rule and `closes` are judged from: the trading_window_status row and the calendar around today. */
export interface PriceContext {
  /** null when trading_window_status could not be read. */
  row: WindowRow | null;
  /** null when market_calendar could not be read (or was not needed). */
  calendar: CalendarDay[] | null;
}

/**
 * The rule at `now`. PURE.
 *  - The schedule in force is `regular`: today's method.
 *  - The window is open and `now` lies inside its trading day's regular session: today's method.
 *  - Anything else, INCLUDING a window row or calendar that could not be read: the data rule. That
 *    is the honest side: it can only show a price as waiting or from fresh tight quotes, never an
 *    old price as live (his rule of 2026-11-18). Under `regular` the row names `regular` whenever
 *    it can be read, so prod today only reaches the data rule on a failed read.
 */
export function decidePriceRule(now: Date, ctx: PriceContext): PriceRule {
  const row = ctx.row;
  if (regularInForce(row)) return 'regular';
  if (row && row.status === 'open' && typeof row.trading_day === 'string' && ctx.calendar) {
    const day = ctx.calendar.find((d) => d.date === row.trading_day);
    if (day) {
      try {
        const open = etWallClockToUtc(day.date, day.openEt).getTime();
        const close = etWallClockToUtc(day.date, day.closeEt).getTime();
        if (now.getTime() >= open && now.getTime() < close) return 'regular';
      } catch {
        // an unreadable session is not "inside the regular hours"
      }
    }
  }
  return 'data';
}

/** true when the price must be read again right before a write (record-trade): any schedule but `regular`. */
export function needsRecheck(ctx: PriceContext): boolean {
  return !regularInForce(ctx.row);
}

/** market_calendar rows from `from` to `to`, or null on a read error (supabase-js resolves { error }; it is checked). */
export async function readCalendar(
  // deno-lint-ignore no-explicit-any
  admin: any,
  from: string,
  to: string,
): Promise<CalendarDay[] | null> {
  try {
    const { data, error } = await admin.from('market_calendar')
      .select('session_date, open_et, close_et')
      .gte('session_date', from)
      .lte('session_date', to)
      .order('session_date', { ascending: true });
    if (error || !Array.isArray(data)) {
      console.error('price-state: market_calendar read error', (error as { code?: string } | null)?.code ?? 'not a list');
      return null;
    }
    const out: CalendarDay[] = [];
    for (const r of data as Array<Record<string, unknown>>) {
      if (typeof r.session_date !== 'string' || typeof r.open_et !== 'string' || typeof r.close_et !== 'string') return null;
      out.push({ date: r.session_date, openEt: r.open_et.slice(0, 5), closeEt: r.close_et.slice(0, 5) });
    }
    return out;
  } catch (e) {
    console.error('price-state: market_calendar read threw', String(e).slice(0, 120));
    return null;
  }
}

/** How many times readPriceContext asks trading_window_status before calling the row unreadable. */
export const WINDOW_READ_ATTEMPTS = 2;

/**
 * The context for one request. `windowRow`: the row the caller already read (record-trade's gate);
 * omitted, it is read here. The calendar is read when `closes` need it, or when the schedule is not
 * `regular` (the rule needs the trading day's regular session). Under `regular` with no `closes`
 * (record-trade today) nothing extra is read.
 */
export async function readPriceContext(
  // deno-lint-ignore no-explicit-any
  admin: any,
  now: Date,
  opts: { windowRow?: WindowRow | null; withCloses: boolean },
): Promise<PriceContext> {
  let row: WindowRow | null = null;
  if (opts.windowRow !== undefined) {
    row = opts.windowRow;
  } else {
    // Read once more before falling to the data rule (Supabase review F1): one failed read should not
    // turn a whole request onto the stricter rule. Still unreadable after two: null (the data rule).
    for (let attempt = 1; attempt <= WINDOW_READ_ATTEMPTS && row === null; attempt++) {
      try {
        const read = await fetchMarketWindow(admin, now);
        row = read.readError ? null : read.row;
      } catch (e) {
        console.error('price-state: trading_window_status read threw', String(e).slice(0, 120));
        row = null;
      }
    }
  }
  const today = etDate(now.getTime());
  const wantCalendar = opts.withCloses || !regularInForce(row);
  const calendar = wantCalendar && today
    ? await readCalendar(admin, shiftDate(today, -CLOSES_LOOKBACK_DAYS), shiftDate(today, 3))
    : null;
  return { row, calendar };
}

// ── Today's method (the regular rule): fetchFillPrice's chain, with each price's time ──────────

/** The latest-dated 1Day bar on or after `startDate`: latestDailyClose's pick (alpaca-price.ts), with its time. PURE. */
export function latestDailyBar(bars: unknown, startDate: string): { c: number; ms: number } | null {
  if (!Array.isArray(bars)) return null;
  let best: { ms: number; c: number } | null = null;
  for (const b of bars) {
    if (!b || typeof b !== 'object') continue;
    const bar = b as Record<string, unknown>;
    const ms = typeof bar.t === 'string' ? Date.parse(bar.t) : NaN;
    const c = Number(bar.c);
    if (!Number.isFinite(ms) || !Number.isFinite(c) || c <= 0) continue;
    if (new Date(ms).toISOString().slice(0, 10) < startDate) continue;
    if (best === null || ms > best.ms) best = { ms, c };
  }
  return best;
}

const live = (price: number, source: string, asOfMs: number | null, rule: PriceRule): PriceRead => ({
  ok: true,
  value: { price, source, state: 'live_trade', asOf: iso(asOfMs), tradable: true, rule },
});

/**
 * TODAY'S METHOD: the same four requests, in the same order, with the same picks and the same
 * error as fetchFillPrice (_shared/alpaca-price.ts), plus each price's own time. state live_trade.
 */
export async function fetchRegularPrice(symbol: string, now: Date, get: HttpGet): Promise<PriceRead> {
  const sym = encodeURIComponent(symbol.toUpperCase());
  const FEED_QS = '?feed=iex';
  let lastErr: PriceError | null = null;

  {
    const r = await get(`${BASE}/stocks/${sym}/trades/latest${FEED_QS}`);
    if (r.ok) {
      const trade = r.body?.trade as Record<string, unknown> | undefined;
      const p = Number(trade?.p);
      if (Number.isFinite(p) && p > 0) return live(p, 'trade.p', alpacaTimeMs(trade?.t), 'regular');
    } else {
      lastErr = { step: 'trade', status: r.status };
    }
  }
  {
    const r = await get(`${BASE}/stocks/${sym}/bars/latest${FEED_QS}`);
    if (r.ok) {
      const bar = r.body?.bar as Record<string, unknown> | undefined;
      const c = Number(bar?.c);
      if (Number.isFinite(c) && c > 0) return live(c, 'bar.c', alpacaTimeMs(bar?.t), 'regular');
    } else {
      lastErr = { step: 'bar', status: r.status };
    }
  }
  {
    const r = await get(`${BASE}/stocks/${sym}/quotes/latest${FEED_QS}`);
    if (r.ok) {
      const m = midpointPrice(r.body?.quote, {}, MAX_MID_SPREAD_FRACTION);
      if (m && 'price' in m) {
        return live(m.price, 'quote.mid', alpacaTimeMs((r.body?.quote as Record<string, unknown> | undefined)?.t), 'regular');
      }
    } else {
      lastErr = { step: 'quote', status: r.status };
    }
  }
  {
    const start = fillCloseStart(now);
    const r = await get(`${BASE}/stocks/${sym}/bars${FEED_QS}&timeframe=1Day&start=${start}`);
    if (r.ok) {
      const b = latestDailyBar(r.body?.bars, start);
      if (b !== null) return live(b.c, 'bar1d.c', b.ms, 'regular');
    } else {
      lastErr = { step: 'close', status: r.status };
    }
  }
  return { ok: false, error: lastErr };
}

// ── The data rule (section 4, second bullet) ───────────────────────────────────────────────────

/** Why a quote is not a live price, or the live price it is. */
export type QuoteVerdict =
  | { live: true; price: number; asOfMs: number }
  | { live: false; why: 'none' | 'one_sided' | 'crossed' | 'undated' | 'old' | 'future' | 'wide' | 'thin' };

/**
 * One latest quote against the four tests. PURE. Both sides need a positive price AND a positive
 * size (a lone bid or ask is never a price); not crossed (a locked quote, bid = ask, is not
 * crossed); a readable time no older than Q_AGE_MS (and not ahead of this clock past
 * CLOCK_SKEW_MS); a spread no more than Q_SPREAD of the midpoint; and both sides at least Q_MIN_SIZE deep
 * (quoteDeepEnough; else `thin`, and the next source is tried).
 */
export function judgeQuote(quote: unknown, nowMs: number): QuoteVerdict {
  if (!quote || typeof quote !== 'object') return { live: false, why: 'none' };
  const q = quote as Record<string, unknown>;
  const bid = positive(q.bp), ask = positive(q.ap), bidSize = positive(q.bs), askSize = positive(q.as);
  if (bid === null && ask === null) return { live: false, why: 'none' };
  if (bid === null || ask === null || bidSize === null || askSize === null) return { live: false, why: 'one_sided' };
  if (ask < bid) return { live: false, why: 'crossed' };
  const t = alpacaTimeMs(q.t);
  if (t === null) return { live: false, why: 'undated' };
  if (t - nowMs > CLOCK_SKEW_MS) return { live: false, why: 'future' };
  if (nowMs - t > Q_AGE_MS) return { live: false, why: 'old' };
  const mid = (bid + ask) / 2;
  if ((ask - bid) / mid > Q_SPREAD) return { live: false, why: 'wide' };
  if (!quoteDeepEnough(bid, ask, bidSize, askSize)) return { live: false, why: 'thin' };
  return { live: true, price: mid, asOfMs: t };
}

/** One read as the data rule sees it: an answer, "none" (404 latest / 403 recent-SIP history), or a failure. */
export type Fetched =
  | { kind: 'ok'; body: Record<string, unknown> }
  | { kind: 'none' }
  | { kind: 'failed'; status: number };

/** A LATEST endpoint's answer: 404 ("no trade found for X") is none. PURE. */
export function classifyLatest(r: HttpAnswer): Fetched {
  if (r.ok) return { kind: 'ok', body: r.body };
  if (r.status === 404) return { kind: 'none' };
  return { kind: 'failed', status: r.status };
}

/** A `sip` HISTORY answer: the 403 for data under 15 minutes old is "not available yet" (none), any other refusal a failure. PURE. */
export function classifyHistory(r: HttpAnswer): Fetched {
  if (r.ok) return { kind: 'ok', body: r.body };
  if (r.status === 403 && /recent sip/i.test(r.text)) return { kind: 'none' };
  return { kind: 'failed', status: r.status };
}

/** A real trade: a positive price and a readable time. PURE. */
function realTrade(t: unknown): { p: number; ms: number } | null {
  if (!t || typeof t !== 'object') return null;
  const o = t as Record<string, unknown>;
  const p = positive(o.p);
  const ms = alpacaTimeMs(o.t);
  return p === null || ms === null ? null : { p, ms };
}

export interface TradeRead {
  feed: string;
  /** 'latest': body.trade; 'history': body.trades[] */
  kind: 'latest' | 'history';
  read: Fetched;
}

/**
 * The trade step. PURE. A failed read is skipped (never a price) and the others still count: the
 * newest real trade across the reads that answered. `failed` only when EVERY read failed; `none`
 * when at least one answered and no read had a real trade (`failure`: the last failed read, if any).
 */
export function newestTrade(reads: TradeRead[]):
  | { kind: 'failed'; status: number }
  | { kind: 'none'; failure: PriceError | null }
  | { kind: 'trade'; price: number; ms: number; feed: string } {
  let best: { price: number; ms: number; feed: string } | null = null;
  let answered = 0;
  let failure: PriceError | null = null;
  for (const r of reads) {
    if (r.read.kind === 'failed') {
      failure = { step: `${r.feed}.trade`, status: r.read.status };
      continue;
    }
    answered++;
    if (r.read.kind === 'none') continue;
    const candidates = r.kind === 'latest'
      ? [r.read.body.trade]
      : (Array.isArray(r.read.body.trades) ? r.read.body.trades as unknown[] : []);
    for (const c of candidates) {
      const t = realTrade(c);
      if (t && (best === null || t.ms > best.ms)) best = { price: t.p, ms: t.ms, feed: r.feed };
    }
  }
  if (best) return { kind: 'trade', ...best };
  if (answered === 0) return { kind: 'failed', status: failure?.status ?? 0 };
  return { kind: 'none', failure };
}

/**
 * The decision of the data rule over its reads. PURE: the whole of section 4's second bullet.
 *  - quotes: each feed's latest quote read, in QUOTE_FEEDS order. The first live one prices.
 *  - trades: undefined when no trade read was made (a live quote was found).
 *  - close: the last daily close read, made only when every trade read answered with no trade.
 */
export function decideData(input: {
  nowMs: number;
  quotes: Array<{ feed: string; read: Fetched }>;
  trades?: TradeRead[];
  close?: Fetched;
}): PriceRead {
  let quoteFailure: PriceError | null = null;
  let quotesAnswered = 0;
  for (const q of input.quotes) {
    if (q.read.kind === 'failed') {
      quoteFailure = { step: `${q.feed}.quote`, status: q.read.status };
      continue;
    }
    quotesAnswered++;
    if (q.read.kind === 'none') continue;
    const v = judgeQuote(q.read.body.quote, input.nowMs);
    if (v.live) {
      return {
        ok: true,
        value: { price: v.price, source: `${q.feed}.quote.mid`, state: 'from_quotes', asOf: iso(v.asOfMs), tradable: true, rule: 'data' },
      };
    }
  }
  if (!input.trades) return { ok: false, error: quoteFailure };
  const trade = newestTrade(input.trades);
  // Every quote read AND every trade read failed: the existing error, never a price (section 4).
  if (trade.kind === 'failed' && quotesAnswered === 0) return { ok: false, error: { step: 'trade', status: trade.status } };
  if (trade.kind === 'trade') {
    return {
      ok: true,
      value: { price: trade.price, source: `${trade.feed}.trade.p`, state: 'waiting', asOf: iso(trade.ms), tradable: false, rule: 'data' },
    };
  }
  // No trade found (or every trade read failed while a quote read answered): the next source, the
  // last daily close, with its time. Without one: no_price, carrying the last failure if any read failed.
  const tradeFailure = trade.kind === 'failed' ? { step: 'trade', status: trade.status } : trade.failure;
  const close = input.close;
  if (!close || close.kind === 'none') return { ok: false, error: tradeFailure };
  if (close.kind === 'failed') return { ok: false, error: { step: 'close', status: close.status } };
  const b = latestDailyBar(close.body.bars, '0000-00-00');
  if (b === null) return { ok: false, error: tradeFailure };
  return {
    ok: true,
    value: { price: b.c, source: `${CLOSES_SOURCE.feed}.bar1d.c`, state: 'waiting', asOf: iso(b.ms), tradable: false, rule: 'data' },
  };
}

/** `sip` history trades for the waiting price: newest first, one, ending at least 16 minutes back. */
export function historyTradeUrl(symbol: string, now: Date): string {
  const sym = encodeURIComponent(symbol.toUpperCase());
  const start = new Date(now.getTime() - FILL_CLOSE_LOOKBACK_DAYS * 86_400_000).toISOString();
  const end = new Date(now.getTime() - SIP_HISTORY_LAG_MS).toISOString();
  return `${BASE}/stocks/${sym}/trades?feed=${HISTORY_TRADE_FEED}&start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}&limit=1&sort=desc`;
}

/** Daily bars on CLOSES_SOURCE over the look-back. */
export function closesUrl(symbol: string, now: Date): string {
  const sym = encodeURIComponent(symbol.toUpperCase());
  const today = etDate(now.getTime()) ?? now.toISOString().slice(0, 10);
  const start = shiftDate(today, -CLOSES_LOOKBACK_DAYS);
  const end = CLOSES_SOURCE.endLagMs === null
    ? ''
    : `&end=${encodeURIComponent(new Date(now.getTime() - CLOSES_SOURCE.endLagMs).toISOString())}`;
  return `${BASE}/stocks/${sym}/bars?feed=${CLOSES_SOURCE.feed}&timeframe=1Day&start=${start}${end}`;
}

const classifyCloses = (r: HttpAnswer): Fetched =>
  CLOSES_SOURCE.feed === HISTORY_TRADE_FEED ? classifyHistory(r) : classifyLatest(r);

/**
 * The data rule's reads, as few as the decision needs: quotes feed by feed until one is live; if
 * none is, the three trade reads at once; the daily close only when no trade was found.
 */
export async function fetchDataPrice(
  symbol: string,
  now: Date,
  get: HttpGet,
  /** Real time spent since the call began (injectable for tests). A quote's age is judged at the moment its
   *  reply is in hand, `now` plus this, never at `now` alone: a 59-second-old quote whose request took two
   *  seconds is 61 seconds old when decided (Copilot, #759). */
  elapsedMs: () => number = ((t0: number) => () => Date.now() - t0)(Date.now()),
): Promise<PriceRead> {
  const sym = encodeURIComponent(symbol.toUpperCase());
  const nowAt = (): number => now.getTime() + Math.max(0, elapsedMs());
  const quotes: Array<{ feed: string; read: Fetched }> = [];
  for (const feed of QUOTE_FEEDS) {
    const read = classifyLatest(await get(`${BASE}/stocks/${sym}/quotes/latest?feed=${feed}`));
    quotes.push({ feed, read });
    if (read.kind === 'ok' && judgeQuote(read.body.quote, nowAt()).live) return decideData({ nowMs: nowAt(), quotes });
  }
  const [overnight, iex, sip] = await Promise.all([
    get(`${BASE}/stocks/${sym}/trades/latest?feed=${LATEST_TRADE_FEEDS[0]}`),
    get(`${BASE}/stocks/${sym}/trades/latest?feed=${LATEST_TRADE_FEEDS[1]}`),
    get(historyTradeUrl(symbol, now)),
  ]);
  const trades: TradeRead[] = [
    { feed: LATEST_TRADE_FEEDS[0], kind: 'latest', read: classifyLatest(overnight) },
    { feed: LATEST_TRADE_FEEDS[1], kind: 'latest', read: classifyLatest(iex) },
    { feed: HISTORY_TRADE_FEED, kind: 'history', read: classifyHistory(sip) },
  ];
  const found = newestTrade(trades);
  // A trade found ends the lookup; so does "every quote and every trade read failed" (the spec's error).
  // Otherwise the next source, the daily close, is tried.
  const quotesAnswered = quotes.some((q) => q.read.kind !== 'failed');
  if (found.kind === 'trade' || (found.kind === 'failed' && !quotesAnswered)) return decideData({ nowMs: nowAt(), quotes, trades });
  const close = classifyCloses(await get(closesUrl(symbol, now)));
  return decideData({ nowMs: nowAt(), quotes, trades, close });
}

/** THE ONE ENTRY: the state of `symbol` at `now` under `ctx` (section 4). */
export function fetchPriceState(symbol: string, ctx: PriceContext, now: Date, get: HttpGet): Promise<PriceRead> {
  return decidePriceRule(now, ctx) === 'regular' ? fetchRegularPrice(symbol, now, get) : fetchDataPrice(symbol, now, get);
}

// ── closes (section 3) ─────────────────────────────────────────────────────────────────────────

/**
 * The two newest OFFICIAL closes, newest first, picked BY DATE. PURE. A bar counts when its ET date
 * is a trading day in `calendar` whose regular close is at least CLOSES_FINAL_LAG_MS before `now`
 * (so today's unfinished bar never counts), and it has a positive close. One per date (the later
 * bar if a supplier sent two). The order the bars arrive in does not matter, and no "previous bar"
 * field of any reply is read.
 */
export function officialCloses(bars: unknown, calendar: CalendarDay[], now: Date): OfficialClose[] {
  if (!Array.isArray(bars)) return [];
  const sessions = new Map(calendar.map((d) => [d.date, d] as const));
  const byDate = new Map<string, { close: number; ms: number }>();
  for (const b of bars) {
    if (!b || typeof b !== 'object') continue;
    const bar = b as Record<string, unknown>;
    const ms = alpacaTimeMs(bar.t);
    const close = positive(bar.c);
    if (ms === null || close === null) continue;
    const date = etDate(ms);
    const day = date ? sessions.get(date) : undefined;
    if (!date || !day) continue;
    let closeAt: number;
    try {
      closeAt = etWallClockToUtc(day.date, day.closeEt).getTime();
    } catch {
      continue;
    }
    if (now.getTime() < closeAt + CLOSES_FINAL_LAG_MS) continue;
    const prev = byDate.get(date);
    if (!prev || ms > prev.ms) byDate.set(date, { close, ms });
  }
  return [...byDate.entries()]
    .sort((a, b) => (a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0))
    .slice(0, 2)
    .map(([date, v]) => ({ date, close: v.close }));
}

/**
 * The newest trading day whose daily bar is already an official close at `now` (its regular close plus
 * CLOSES_FINAL_LAG_MS has passed), or null. PURE. It keys the closes cache: a symbol's closes change only
 * when this date does.
 */
export function latestCompletedSession(calendar: CalendarDay[], now: Date): string | null {
  let best: string | null = null;
  for (const d of calendar) {
    let closeAt: number;
    try {
      closeAt = etWallClockToUtc(d.date, d.closeEt).getTime();
    } catch {
      continue;
    }
    if (now.getTime() >= closeAt + CLOSES_FINAL_LAG_MS && (best === null || d.date > best)) best = d.date;
  }
  return best;
}

/** The longest closes URL sent: the symbol list is cut into chunks that keep each request under it. */
export const CLOSES_MAX_URL_LENGTH = 2_000;
/** Pages of one chunk's closes read at most; a chunk still unfinished after them has no closes (never a partial list). */
export const CLOSES_MAX_PAGES = 5;
/** Bars per page asked for (Alpaca's most). */
const CLOSES_PAGE_LIMIT = 10_000;

/** ONE request for the daily bars of many symbols on CLOSES_SOURCE (Supabase review F2): `/stocks/bars?symbols=A,B`. */
export function closesBatchUrl(symbols: string[], now: Date, pageToken: string | null = null): string {
  const list = symbols.map((s) => encodeURIComponent(s.toUpperCase())).join(',');
  const today = etDate(now.getTime()) ?? now.toISOString().slice(0, 10);
  const start = shiftDate(today, -CLOSES_LOOKBACK_DAYS);
  const end = CLOSES_SOURCE.endLagMs === null
    ? ''
    : `&end=${encodeURIComponent(new Date(now.getTime() - CLOSES_SOURCE.endLagMs).toISOString())}`;
  const page = pageToken ? `&page_token=${encodeURIComponent(pageToken)}` : '';
  return `${BASE}/stocks/bars?symbols=${list}&feed=${CLOSES_SOURCE.feed}&timeframe=1Day&start=${start}${end}&limit=${CLOSES_PAGE_LIMIT}${page}`;
}

/** The symbols cut into chunks whose request URL (with room for a page token) stays under CLOSES_MAX_URL_LENGTH. PURE. */
export function closesChunks(symbols: string[], now: Date): string[][] {
  const TOKEN_ROOM = 200;
  const chunks: string[][] = [];
  let cur: string[] = [];
  for (const s of symbols) {
    const next = [...cur, s];
    if (cur.length > 0 && closesBatchUrl(next, now).length + TOKEN_ROOM > CLOSES_MAX_URL_LENGTH) {
      chunks.push(cur);
      cur = [s];
    } else {
      cur = next;
    }
  }
  if (cur.length > 0) chunks.push(cur);
  return chunks;
}

/**
 * Many symbols' `closes`: one request per chunk (following its pages), each symbol picked BY DATE
 * (officialCloses). PER CHUNK, never guessed: a chunk whose read failed, answered "not yet", or still had
 * pages after CLOSES_MAX_PAGES gives null for EACH of its symbols (that symbol's reply then carries no
 * `closes`); a symbol absent from a complete answer truly has no bar (an empty list). null for all when
 * the calendar is null. Never touches a price read.
 */
export async function fetchClosesMany(
  symbols: string[],
  now: Date,
  calendar: CalendarDay[] | null,
  get: HttpGet,
): Promise<Map<string, OfficialClose[] | null>> {
  const out = new Map<string, OfficialClose[] | null>();
  if (!calendar || symbols.length === 0) {
    for (const s of symbols) out.set(s, null);
    return out;
  }
  await Promise.all(closesChunks(symbols, now).map(async (chunk) => {
    const bars = new Map<string, unknown[]>();
    let token: string | null = null;
    let complete = false;
    for (let page = 0; page < CLOSES_MAX_PAGES; page++) {
      const read = classifyCloses(await get(closesBatchUrl(chunk, now, token)));
      if (read.kind !== 'ok') break;
      const got = read.body.bars;
      if (got && typeof got === 'object' && !Array.isArray(got)) {
        for (const [sym, list] of Object.entries(got as Record<string, unknown>)) {
          if (Array.isArray(list)) bars.set(sym.toUpperCase(), [...(bars.get(sym.toUpperCase()) ?? []), ...list]);
        }
      }
      const next = read.body.next_page_token;
      if (typeof next === 'string' && next !== '') {
        token = next;
        continue;
      }
      complete = true;
      break;
    }
    // Fewer than two official closes in the look-back (a long halt, a new listing): `closes` cannot be
    // judged complete, so it is not carried (the app then does as today), never a one-item list (Copilot, #759).
    for (const s of chunk) {
      const list = complete ? officialCloses(bars.get(s.toUpperCase()) ?? [], calendar, now) : null;
      out.set(s, list && list.length === 2 ? list : null);
    }
  }));
  return out;
}

/**
 * One symbol's `closes` (fetchClosesMany for one), or null when they cannot be judged (the calendar or the
 * bars could not be read, or the source answered "not yet"): the reply then does not carry `closes` for it,
 * and the app works as it does today. An empty list only when the stock truly has no official close.
 */
export async function fetchCloses(symbol: string, now: Date, calendar: CalendarDay[] | null, get: HttpGet): Promise<OfficialClose[] | null> {
  return (await fetchClosesMany([symbol], now, calendar, get)).get(symbol) ?? null;
}

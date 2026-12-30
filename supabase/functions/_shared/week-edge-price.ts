/**
 * The week's first and last price under any schedule OTHER than `regular`
 * (price spec docs/plans/2026-12-05-prices-in-the-added-hours-spec.md section 7;
 * PRODUCT_RULES, Trading, 2026-12-03 pick A: "the week's edges are scored from real
 * trades on every exchange, read after the close").
 *
 * WHEN THIS RUNS. Only when the schedule in force is not `regular` (usesDailyBar).
 * With `regular` in force the snapshot jobs keep ./week-price.ts exactly as it is:
 * step 1 is the session's 1Day bar (its open for a week start, its close for a week
 * end), because under `regular` the week opens at 9:30 and closes at 4:00, which is
 * what that bar measures. Under a longer schedule the week opens and closes outside
 * the regular session, so the day's bar is not the price at the window's edge, and
 * step 1 becomes the market price at the edge itself, read from `sip` ONE-MINUTE BARS:
 *   - WEEK START: the OPEN of the first 1-minute bar stamped at or after the window's
 *     opening instant (the first trade of that minute);
 *   - WEEK END:   the CLOSE of the last 1-minute bar that STARTS before the window's
 *     closing instant (the last trade before the close).
 * Both are read from HISTORY, never from a `latest` endpoint, and never sooner than
 * EDGE_READ_DELAY_MS after the instant: first ONE multi-symbol read over the hour at the
 * edge (`/v2/stocks/bars?symbols=...&timeframe=1Min`, see "one multi-symbol read at the
 * edge" below), then, for the stocks it leaves without a bar, the single read
 * (`/v2/stocks/{symbol}/bars?timeframe=1Min`, one bar per request, sorted towards the
 * edge). Both give the same bar for a stock. A per-run budget (EDGE_READ_BUDGET) keeps a
 * large run inside the plan's rate limit, and progress carries over between firings.
 *
 * WHICH TRADES COUNT (Planner, spec section 7, "Added 2026-12-18"). A trade counts
 * when its price is a market price at its own time, and the test is the SUPPLIER'S
 * OWN rule for which trades set a one-minute bar's open and close. Reading the bar
 * applies that rule; this file keeps no condition list of its own. In particular it
 * never filters on "sets the official open or close": every trade in the added hours
 * carries sale condition "T" (outside the official last sale), so that filter would
 * leave the longer week with no edge at all. The same bar is what a chart of that
 * minute shows and what a claim fills at (claims-run/open-price.ts reads 1Min bars).
 *
 * THE 20 MINUTES. Measured 2026-12-18 (spec section 2): on the free plan the
 * all-exchange history feed (`sip`) is readable once data is 15 minutes old, bars and
 * trades alike; an `end` inside those 15 minutes answers 403 "subscription does not
 * permit querying recent SIP data". So nothing is read before instant + 20 minutes
 * (EDGE_READ_DELAY_MS), and no request asks for data newer than now - 20 minutes. A 403
 * of that kind that still arrives (a clock skew) is "not yet": no price, not a failed
 * read, and never a later step. `delayed_sip` is the latest endpoints' name and answers
 * 400 on history, so it is never used here.
 *
 * WHICH FEED. HISTORY_BAR_FEED_BY_STRETCH is the ONE place that says which history
 * feed the bars of each stretch of the day are read from. Default `sip` for every
 * stretch. Whether `sip` history covers 8:00 PM to 4:00 AM ET, and whether `boats`
 * history is readable on the free plan, is not measured yet (spec section 9, item 4);
 * the spec's alternative for the night is `boats`. A measuring result changes the
 * constant with one edit; a search that crosses a stretch boundary is split there and
 * each part read from its own feed (feedSegments).
 *
 * A STOCK WITH NO TRADE YET AT THE WEEK START (a thin stock on Sunday night). The
 * search runs from the open to min(now - 20 min, the deadline), the deadline being
 * the open session's regular 9:30 open plus OPENING_PRINT_GRACE_MS. Until the whole
 * of that is read, an empty answer is `no_trade_yet`: no price, and only THAT STOCK gets
 * no row (snapshot-week-start/plan.ts buildStockRows writes each stock as its price
 * arrives; its manager's other stocks and the rest of the league are written) and a later
 * run prices the stock at its first bar when it comes. A run whose only unwritten stocks
 * wait so is a finished run, not a failure (snapshot-week-start/waiting.ts). Once it is all read and still empty, the stock
 * falls to the EXISTING previous-close step (./week-price.ts step 5, the same range
 * as under `regular`). A week end has no such step: its search covers the whole week
 * (open .. close), so "no bar" there means no trade all week, and a close from before
 * the week is never a week-end price (the rule step 5 already keeps under `regular`).
 *
 * "NO TRADE" IS NOT "FETCH FAILED" (the rule of ./week-price.ts, kept). Only a
 * well-formed answer with no bar in the range moves a symbol on. A non-2xx (other
 * than the recent-data 403), a throw, a malformed body, or a bar outside the range
 * asked for is `edge_fetch_failed`: that symbol stops where it is and the league
 * retries. A bar outside the asked range is never priced: it is exactly the bar from
 * after the close (or before the open) the rule forbids.
 *
 * The completeness gates (snapshot-week-start/plan.ts, per position at the open;
 * snapshot-week-end/close.ts) are not here: this module only decides prices. An unpriced
 * symbol makes its league write nothing at a week end, and only itself go unwritten at a
 * week start (per stock since 2026-12-21; under `regular`, ./week-price.ts, the league).
 *
 * This file is NEW so that ./week-price.ts (imported by quote, ticker-quotes,
 * record-trade, the draft functions, claims-run, process-week-results ...) does not
 * change. Imported by snapshot-week-start and snapshot-week-end only.
 */

import { etWallClockToUtc, type CalendarSession } from './week-window.ts';
import {
  fetchWeekPrices, prevCloseRange, WEEK_PRICE_CHUNK, WEEK_PRICE_TIMEOUT_MS, type FetchFn, type PrevCloseRange,
} from './week-price.ts';

const ALPACA_BASE = 'https://data.alpaca.markets/v2';

/** The one schedule whose week edges are the session's daily bar (./week-price.ts step 1). */
export const DAILY_BAR_SCHEDULE = 'regular';

/**
 * True only for `regular`: the week's edges are read exactly as before this file
 * existed. Any other schedule (and a missing one) reads the edges from minute bars. PURE.
 */
export function usesDailyBar(scheduleInForce: string | null | undefined): boolean {
  return scheduleInForce === DAILY_BAR_SCHEDULE;
}

/** No edge is read sooner than this after its instant, and no request asks for data newer than now minus this. */
export const EDGE_READ_DELAY_MS = 20 * 60_000;

/**
 * How long past the open session's regular 9:30 open a week start waits for a first
 * trade before the stock falls to its previous close (spec section 7: "the regular open
 * plus 10 minutes"). An opening print is stamped a moment after 9:30:00 (IX, 2026-12-18:
 * its first `sip` trade was 9:30:01), so 9:30:00 sharp would miss the very print it waits
 * for; ten minutes is also claims-run's OPEN_BAR_WINDOW_MS.
 */
export const OPENING_PRINT_GRACE_MS = 10 * 60_000;

export type HistoryStretch = 'overnight' | 'day';
export type HistoryFeed = 'sip' | 'boats';

/** Where each stretch starts, ET wall clock. 'overnight' is 8:00 PM to 4:00 AM; 'day' is 4:00 AM to 8:00 PM. */
export const STRETCH_STARTS_ET: ReadonlyArray<{ at: string; stretch: HistoryStretch }> = Object.freeze([
  { at: '04:00', stretch: 'day' },
  { at: '20:00', stretch: 'overnight' },
]);

/**
 * THE ONE PLACE that names the history feed the 1-minute BARS of each stretch are read
 * from (see the file doc). Default `sip` everywhere; the spec's alternative for 8:00 PM
 * to 4:00 AM ET is `boats`, not yet measured on the free plan. Never a `latest`
 * endpoint's feed name.
 */
export const HISTORY_BAR_FEED_BY_STRETCH: Readonly<Record<HistoryStretch, HistoryFeed>> = Object.freeze({
  overnight: 'sip',
  day: 'sip',
});

export interface FeedSegment {
  /** Inclusive bounds on a bar's START, epoch ms. */
  fromMs: number;
  toMs: number;
  feed: HistoryFeed;
}

const DAY_MS = 86_400_000;

/**
 * Split [fromMs, toMs] at every stretch boundary strictly inside it and give each part
 * its stretch's feed; neighbours on the same feed are merged, so with one feed for every
 * stretch the answer is the whole range in one part. A part ends 1 ms before the next
 * starts: a bar stamped AT a boundary (4:00 or 8:00 PM ET, both whole minutes) is the
 * first bar of the later stretch and is read from that stretch's feed only. PURE.
 */
export function feedSegments(
  fromMs: number,
  toMs: number,
  feeds: Readonly<Record<HistoryStretch, HistoryFeed>> = HISTORY_BAR_FEED_BY_STRETCH,
): FeedSegment[] {
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || toMs < fromMs) return [];
  const bounds: Array<{ ms: number; stretch: HistoryStretch }> = [];
  for (let t = fromMs - 2 * DAY_MS; t <= toMs + 2 * DAY_MS; t += DAY_MS) {
    const date = new Date(t).toISOString().slice(0, 10);
    for (const s of STRETCH_STARTS_ET) bounds.push({ ms: etWallClockToUtc(date, s.at).getTime(), stretch: s.stretch });
  }
  bounds.sort((a, b) => a.ms - b.ms);
  const stretchAt = (ms: number): HistoryStretch => {
    let cur: HistoryStretch = bounds[0].stretch;
    for (const b of bounds) if (b.ms <= ms) cur = b.stretch;
    return cur;
  };
  const parts: FeedSegment[] = [];
  let start = fromMs;
  let feed = feeds[stretchAt(fromMs)];
  for (const b of bounds) {
    if (b.ms <= fromMs || b.ms > toMs) continue;
    const next = feeds[b.stretch];
    if (next === feed) continue;
    parts.push({ fromMs: start, toMs: b.ms - 1, feed });
    start = b.ms;
    feed = next;
  }
  parts.push({ fromMs: start, toMs, feed });
  return parts;
}

// ── the request ─────────────────────────────────────────────────────────────

export type WeekEdge = 'start' | 'end';

export interface WeekEdgeRequest {
  symbols: string[];
  edge: WeekEdge;
  /** The window's instant: the week's open (start) or close (end). */
  edgeMs: number;
  /** The far end of the search: the deadline for a start, the week's open for an end. */
  boundMs: number;
  nowMs: number;
  /** Step 5 (a start only): asked once the whole search up to the deadline is read and empty. */
  prevClose: PrevCloseRange | null;
}

/** A session's regular open instant (market_calendar's open_et on its date), or null. PURE. */
function regularOpenMs(sessions: ReadonlyArray<CalendarSession>, sessionDate: string): number | null {
  const s = sessions.find((x) => x.sessionDate === sessionDate);
  if (!s) return null;
  const ms = etWallClockToUtc(s.sessionDate, s.openEt).getTime();
  return Number.isFinite(ms) ? ms : null;
}

/**
 * A week start's deadline: the open session's regular open plus OPENING_PRINT_GRACE_MS (never
 * before the window's own open), or +Infinity when that session is missing from the calendar.
 * Until the search up to it is read whole (EDGE_READ_DELAY_MS later), a stock with no trade is
 * `no_trade_yet`. The `boundMs` of weekStartEdgeRequest, and the "until when" a waiting run
 * names (snapshot-week-start). PURE.
 */
export function weekStartEdgeDeadlineMs(
  window: { open: Date; openSessionDate: string },
  sessions: ReadonlyArray<CalendarSession>,
): number {
  const openMs = window.open.getTime();
  const reg = regularOpenMs(sessions, window.openSessionDate);
  return reg === null ? Number.POSITIVE_INFINITY : Math.max(openMs, reg) + OPENING_PRINT_GRACE_MS;
}

/**
 * snapshot-week-start's request under a non-regular schedule. PURE. The deadline is
 * the open session's regular open plus OPENING_PRINT_GRACE_MS (never before the
 * window's own open). A session missing from the calendar gives no deadline at all
 * (the stock waits, it never falls early to an old close). Step 5's range is the one
 * `regular` uses: the PREV_CLOSE_MAX_SESSIONS sessions before the open session.
 */
export function weekStartEdgeRequest(input: {
  symbols: Iterable<string>;
  window: { open: Date; openSessionDate: string };
  sessions: ReadonlyArray<CalendarSession>;
  now: Date;
}): WeekEdgeRequest {
  const openMs = input.window.open.getTime();
  return {
    symbols: Array.from(input.symbols),
    edge: 'start',
    edgeMs: openMs,
    boundMs: weekStartEdgeDeadlineMs(input.window, input.sessions),
    nowMs: input.now.getTime(),
    prevClose: prevCloseRange(input.sessions, input.window.openSessionDate),
  };
}

/**
 * snapshot-week-end's request under a non-regular schedule. PURE. The last bar in
 * [the week's open, the week's close): never one from after the close, never one from
 * before the week. No step 5 (see the file doc).
 */
export function weekEndEdgeRequest(input: {
  symbols: Iterable<string>;
  window: { open: Date; close: Date };
  now: Date;
}): WeekEdgeRequest {
  return {
    symbols: Array.from(input.symbols),
    edge: 'end',
    edgeMs: input.window.close.getTime(),
    boundMs: input.window.open.getTime(),
    nowMs: input.now.getTime(),
    prevClose: null,
  };
}

export type EdgeSearchPlan =
  | { readable: false; readableAtMs: number }
  | {
    readable: true;
    /** Inclusive range on a bar's START. */
    fromMs: number;
    toMs: number;
    /** asc: the first bar (a start); desc: the last bar (an end). */
    order: 'asc' | 'desc';
    /** Which price of that bar: its open (a start) or its close (an end). */
    field: 'o' | 'c';
    /** The whole range the edge can be found in has been read (a start: up to the deadline). */
    complete: boolean;
  };

/**
 * When and over what the edge may be read. PURE. Refused before edge + 20 minutes. A
 * start reads bars stamped in [open, min(now - 20 min, deadline)] and takes the first
 * one's OPEN; an end reads bars stamped in [week open, close) and takes the last one's
 * CLOSE (a bar stamped AT the close starts after it, so the range ends 1 ms before).
 */
export function edgeSearchPlan(req: Pick<WeekEdgeRequest, 'edge' | 'edgeMs' | 'boundMs' | 'nowMs'>): EdgeSearchPlan {
  const readableAtMs = req.edgeMs + EDGE_READ_DELAY_MS;
  if (!Number.isFinite(req.edgeMs) || !Number.isFinite(req.nowMs) || req.nowMs < readableAtMs) {
    return { readable: false, readableAtMs };
  }
  const readTo = req.nowMs - EDGE_READ_DELAY_MS;
  if (req.edge === 'start') {
    const toMs = Math.min(readTo, req.boundMs);
    return { readable: true, fromMs: req.edgeMs, toMs, order: 'asc', field: 'o', complete: toMs >= req.boundMs };
  }
  return { readable: true, fromMs: Math.min(req.boundMs, req.edgeMs - 1), toMs: req.edgeMs - 1, order: 'desc', field: 'c', complete: true };
}

// ── reading one bar ─────────────────────────────────────────────────────────

export type EdgeBarRead =
  | { kind: 'bar'; price: number; tMs: number }
  | { kind: 'none' }
  | { kind: 'not_yet' }
  | { kind: 'failed'; why: string };

/** The 403 the free plan answers for SIP data under 15 minutes old: "not yet", never a failure. PURE. */
export function isRecentDataRefusal(status: number, body: string): boolean {
  return status === 403 && /recent\s+sip\s+data/i.test(body);
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const positive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

/**
 * One reply of /v2/stocks/{symbol}/bars (1Min, limit 1) to its outcome. PURE. `bars`
 * absent or null is Alpaca's empty answer (as ./week-price.ts reads its replies);
 * anything else must be an array of bars with a finite positive open and close and a
 * readable `t` INSIDE the asked range. A bar outside it is a failed read, never a
 * price. The price is the earliest bar's `field` (asc) or the latest bar's (desc).
 * Nothing about the trades inside the bar is looked at: which trades set a bar's open
 * and close is the supplier's rule (see the file doc).
 */
export function parseEdgeBarReply(
  data: unknown, seg: { fromMs: number; toMs: number }, order: 'asc' | 'desc', field: 'o' | 'c',
): EdgeBarRead {
  if (!isRecord(data)) return { kind: 'failed', why: 'body is not an object' };
  const rows = data.bars;
  if (rows === undefined || rows === null) return { kind: 'none' };
  if (!Array.isArray(rows)) return { kind: 'failed', why: 'bars is not an array' };
  let best: { price: number; tMs: number } | null = null;
  for (const row of rows) {
    if (!isRecord(row)) return { kind: 'failed', why: 'a bar is not an object' };
    const tMs = typeof row.t === 'string' ? Date.parse(row.t) : NaN;
    if (!positive(row.o) || !positive(row.c)) return { kind: 'failed', why: 'a bar has an unreadable open or close' };
    if (!Number.isFinite(tMs)) return { kind: 'failed', why: 'a bar has an unreadable t' };
    if (tMs < seg.fromMs || tMs > seg.toMs) return { kind: 'failed', why: `a bar at ${row.t} is outside the range asked for` };
    if (best === null || (order === 'asc' ? tMs < best.tMs : tMs > best.tMs)) best = { price: row[field] as number, tMs };
  }
  return best ? { kind: 'bar', ...best } : { kind: 'none' };
}

/** The history URL for one symbol and one part of the range. Never a `latest` endpoint. PURE. */
export function edgeBarsUrl(symbol: string, seg: FeedSegment, order: 'asc' | 'desc'): string {
  return `${ALPACA_BASE}/stocks/${encodeURIComponent(symbol)}/bars?timeframe=1Min` +
    `&start=${encodeURIComponent(new Date(seg.fromMs).toISOString())}` +
    `&end=${encodeURIComponent(new Date(seg.toMs).toISOString())}` +
    `&limit=1&sort=${order}&feed=${seg.feed}`;
}

async function readEdgeBar(
  fetchFn: FetchFn, symbol: string, seg: FeedSegment, order: 'asc' | 'desc', field: 'o' | 'c', key: string, secret: string,
): Promise<EdgeBarRead> {
  try {
    const res = await fetchFn(edgeBarsUrl(symbol, seg, order), {
      signal: AbortSignal.timeout(WEEK_PRICE_TIMEOUT_MS),
      headers: { 'APCA-API-KEY-ID': key, 'APCA-API-SECRET-KEY': secret, 'Accept': 'application/json' },
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      if (isRecentDataRefusal(res.status, body)) return { kind: 'not_yet' };
      return { kind: 'failed', why: `${res.status} ${body.slice(0, 160)}` };
    }
    return parseEdgeBarReply(await res.json(), seg, order, field);
  } catch (e) {
    return { kind: 'failed', why: `error ${String(e).slice(0, 160)}` };
  }
}

/**
 * The edge bar for one symbol over the parts of the range, walked towards the edge's
 * far side: a start's parts oldest first, an end's newest first. The first part with a
 * bar answers; a part that is not yet readable or failed stops the walk (a later part
 * can never stand in for it). PURE apart from `read`.
 */
export async function searchEdgeBar(
  segments: ReadonlyArray<FeedSegment>,
  order: 'asc' | 'desc',
  read: (seg: FeedSegment) => Promise<EdgeBarRead>,
): Promise<EdgeBarRead> {
  const walk = order === 'asc' ? segments : [...segments].reverse();
  for (const seg of walk) {
    const r = await read(seg);
    if (r.kind !== 'none') return r;
  }
  return { kind: 'none' };
}

// ── one multi-symbol read at the edge (spec section 7, "the edge reads must fit one run") ──
//
// WHY. The single read above costs one supplier request per stock (per stretch). A large first
// run (16 managers x 6 rounds, several leagues) could pass the plan's 200 requests a minute or
// the job's 180 seconds. So each edge is first read for MANY stocks at once from Alpaca's
// multi-symbol history endpoint, /v2/stocks/bars?symbols=..., over a SHORT window at the edge,
// and only the stocks it leaves without a bar fall to the single read above (its rules intact).
//
// WHAT ALPACA DOCUMENTS (docs.alpaca.markets/reference/stockbars, read 2026-12-20):
//   - limit: "The limit applies to the total number of data points, not per symbol!" (max 10000);
//     "The API may return less, even if there are more available data points in the requested
//     interval. Always check the `next_page_token` for more pages."
//   - "The returned results are sorted by symbol first, then by bar timestamp." That orders the PAGES. It says nothing
//     about the keys inside one page's `bars` object, and they are not in order (seen live 2026-12-28: AMZN after SPY
//     in a one-page reply). So the keys of a page are sorted here before they are read, and the symbols are asked for
//     in the same order.
//   - sort: "Sort data in ascending or descending order." Whether `desc` also reverses the
//     SYMBOL order is not documented, so the batch read always asks `sort=asc` (the documented
//     order) and picks each stock's first or last bar itself.
//
// THE WINDOW. A week start reads bars stamped in the first EDGE_BATCH_WINDOW_MS of the search
// (from the window's open); a week end the last EDGE_BATCH_WINDOW_MS before the close. Both are
// cut to the FIRST part the single read walks (feedSegments: a start's oldest part, an end's
// newest), so the batch reads the same feed over a PREFIX (start) or SUFFIX (end) of the very
// range the single read searches first. Hence the SAME bar: the first bar of a range that has one
// in its prefix is the first bar of that prefix (and the last bar of a range with one in its
// suffix is the last bar of that suffix). A stock with no bar in the window is NOT "no trade":
// it goes to the single read, which searches the whole range under the existing rules.
//
// A PAGE THAT FAILS. A stock's bars are taken only when its block is COMPLETE: the read ended
// (no next_page_token), or a later symbol followed it (the documented symbol-first order). The
// last stock of the last page read is never complete if more pages were due. A week's END asks for more:
// a stock's last bar so far is its closing one only if no later page goes on with it, so there "a later
// symbol followed it" counts only once the NEXT page has been read and did not go back. (For a START the
// first bar seen is the first one either way.) So a failed,
// malformed or capped page prices nothing it did not fully cover; those stocks fall to single
// reads. A page that goes back before the last symbol of the page before it, or that carries a symbol not asked
// for, or a bar outside the window, makes the WHOLE batch untrusted: nothing from it is used.
// The recent-SIP 403 is "not yet" for every stock the batch did not price (a single read, whose
// end is no earlier, would get the same answer).

/** How far from the edge the one multi-symbol read looks. 100 stocks x 60 one-minute bars = 6000 bars: one page at the max limit. */
export const EDGE_BATCH_WINDOW_MS = 60 * 60_000;

/** Bars per page of the multi-symbol read: Alpaca's documented maximum (the limit is across symbols, not per symbol). */
export const EDGE_BATCH_PAGE_LIMIT = 10_000;

/** Pages read per chunk of WEEK_PRICE_CHUNK stocks before the rest fall to single reads (a bound, not an expectation: one page fits). */
export const EDGE_BATCH_MAX_PAGES = 3;

/**
 * The window of the one batch read, or null when there is nothing to read. PURE. A start: the
 * first EDGE_BATCH_WINDOW_MS of the oldest part; an end: the last EDGE_BATCH_WINDOW_MS of the
 * newest part. Always inside that part, so always one feed.
 */
export function edgeBatchWindow(segments: ReadonlyArray<FeedSegment>, order: 'asc' | 'desc'): FeedSegment | null {
  if (segments.length === 0) return null;
  if (order === 'asc') {
    const seg = segments[0];
    return { fromMs: seg.fromMs, toMs: Math.min(seg.toMs, seg.fromMs + EDGE_BATCH_WINDOW_MS - 1), feed: seg.feed };
  }
  const seg = segments[segments.length - 1];
  return { fromMs: Math.max(seg.fromMs, seg.toMs - EDGE_BATCH_WINDOW_MS + 1), toMs: seg.toMs, feed: seg.feed };
}

/** The multi-symbol history URL. Always `sort=asc` (the documented symbol-first order). Never a `latest` endpoint. PURE. */
export function edgeBatchUrl(symbols: ReadonlyArray<string>, win: FeedSegment, pageToken: string | null): string {
  return `${ALPACA_BASE}/stocks/bars?symbols=${encodeURIComponent(symbols.join(','))}&timeframe=1Min` +
    `&start=${encodeURIComponent(new Date(win.fromMs).toISOString())}` +
    `&end=${encodeURIComponent(new Date(win.toMs).toISOString())}` +
    `&limit=${EDGE_BATCH_PAGE_LIMIT}&sort=asc&feed=${win.feed}` +
    (pageToken ? `&page_token=${encodeURIComponent(pageToken)}` : '');
}

export type EdgeBatchPage =
  | { ok: true; keys: string[]; bars: Map<string, Array<{ tMs: number; o: number; c: number }>>; next: string | null }
  | { ok: false; why: string };

/**
 * One page of the multi-symbol reply. PURE. `bars` absent or null is an empty page; otherwise an
 * object of ASKED symbol -> array of bars, each with a finite positive open and close and a `t`
 * inside the window (a bar outside it is a failed page, never a price). `next_page_token` absent,
 * null or a string. `keys` are sorted: the reply's own key order means nothing (the documented
 * symbol order is one of pages, checked by the caller across them).
 */
export function parseEdgeBatchPage(data: unknown, win: { fromMs: number; toMs: number }, asked: ReadonlySet<string>): EdgeBatchPage {
  if (!isRecord(data)) return { ok: false, why: 'body is not an object' };
  const next = data.next_page_token;
  if (next !== undefined && next !== null && typeof next !== 'string') return { ok: false, why: 'next_page_token is not a string' };
  const out = new Map<string, Array<{ tMs: number; o: number; c: number }>>();
  const keys: string[] = [];
  const rows = data.bars;
  if (rows !== undefined && rows !== null) {
    if (!isRecord(rows)) return { ok: false, why: 'bars is not an object' };
    for (const [rawSym, list] of Object.entries(rows)) {
      const sym = rawSym.toUpperCase();
      if (!asked.has(sym)) return { ok: false, why: `a symbol not asked for: ${rawSym.slice(0, 20)}` };
      if (!Array.isArray(list)) return { ok: false, why: `bars for ${sym} is not an array` };
      const bars: Array<{ tMs: number; o: number; c: number }> = [];
      for (const row of list) {
        if (!isRecord(row)) return { ok: false, why: `a bar for ${sym} is not an object` };
        const tMs = typeof row.t === 'string' ? Date.parse(row.t) : NaN;
        if (!positive(row.o) || !positive(row.c)) return { ok: false, why: `a bar for ${sym} has an unreadable open or close` };
        if (!Number.isFinite(tMs)) return { ok: false, why: `a bar for ${sym} has an unreadable t` };
        if (tMs < win.fromMs || tMs > win.toMs) return { ok: false, why: `a bar for ${sym} at ${row.t} is outside the range asked for` };
        bars.push({ tMs, o: row.o as number, c: row.c as number });
      }
      keys.push(sym);
      out.set(sym, bars);
    }
  }
  return { ok: true, keys: keys.sort(), bars: out, next: typeof next === 'string' && next ? next : null };
}

export interface EdgeBatchResult {
  /** symbol -> its edge bar, ONLY for symbols whose block the batch read completely. */
  found: Map<string, { price: number; tMs: number }>;
  /**
   * Every symbol whose block the batch read completely, with or without a bar: the symbols of a
   * chunk read to its end, and those a later symbol followed. A covered symbol not in `found`
   * has NO bar in the window.
   */
  covered: Set<string>;
  /** The recent-SIP 403 answered a page: every symbol not in `found` is not yet. */
  notYet: boolean;
  /** Chunks whose reply the batch distrusted (malformed, a symbol not asked for, symbols or a symbol's bars out of order): nothing used from them. */
  distrusted: number;
  errors: string[];
}

/**
 * The one multi-symbol read over `win` for `symbols` (already upper case), asked for in name order, in chunks of
 * WEEK_PRICE_CHUNK, each paged up to EDGE_BATCH_MAX_PAGES. Never throws. A symbol is in `found`
 * only when its block is complete (see the section doc). `stopped()` is asked before each page
 * (the run's rate-limit stop). PURE apart from `fetchFn`.
 */
export async function readEdgeBatch(
  fetchFn: FetchFn, symbols: ReadonlyArray<string>, win: FeedSegment, order: 'asc' | 'desc', field: 'o' | 'c',
  key: string, secret: string, stopped: () => boolean = () => false,
): Promise<EdgeBatchResult> {
  const sorted = [...symbols].sort();
  const res: EdgeBatchResult = { found: new Map(), covered: new Set(), notYet: false, distrusted: 0, errors: [] };
  for (let i = 0; i < symbols.length; i += WEEK_PRICE_CHUNK) {
    const group = sorted.slice(i, i + WEEK_PRICE_CHUNK);
    const asked = new Set(group);
    const best = new Map<string, { price: number; tMs: number }>();
    const complete = new Set<string>();
    let unconfirmed: string[] = []; // an END: followed by a later symbol, on a page whose next page is not read yet
    let lastKey: string | null = null;
    let lastT: number | null = null;
    let token: string | null = null;
    let ended = false;
    let untrusted = false;
    for (let page = 0; page < EDGE_BATCH_MAX_PAGES && !stopped(); page++) {
      let data: unknown;
      try {
        const r = await fetchFn(edgeBatchUrl(group, win, token), {
          signal: AbortSignal.timeout(WEEK_PRICE_TIMEOUT_MS),
          headers: { 'APCA-API-KEY-ID': key, 'APCA-API-SECRET-KEY': secret, 'Accept': 'application/json' },
        });
        if (!r.ok) {
          const body = await r.text().catch(() => '');
          if (isRecentDataRefusal(r.status, body)) res.notYet = true;
          else res.errors.push(`edge batch ${r.status} ${body.slice(0, 160)}`.slice(0, 200));
          break;
        }
        data = await r.json();
      } catch (e) {
        res.errors.push(`edge batch error ${String(e).slice(0, 160)}`.slice(0, 200));
        break;
      }
      const parsed = parseEdgeBatchPage(data, win, asked);
      if (!parsed.ok) {
        // A malformed page cannot be read in part: what it says about any symbol is in doubt.
        res.errors.push(`edge batch malformed: ${parsed.why}`.slice(0, 200));
        untrusted = true;
        break;
      }
      const followed: string[] = [];
      for (const k of parsed.keys) {
        // Symbol first, ascending: a page may only continue the previous page's last symbol (equal
        // to the last key read) or come after it. Anything else breaks the order the completeness
        // rule rests on. Inside a page the keys are already sorted (parseEdgeBatchPage).
        if (lastKey !== null && k < lastKey) {
          res.errors.push(`edge batch pages out of the documented symbol order (${k} after ${lastKey}); batch not used`.slice(0, 200));
          untrusted = true;
          break;
        }
        if (lastKey !== null && k !== lastKey) {
          followed.push(lastKey);
          lastT = null;
        }
        lastKey = k;
        for (const b of parsed.bars.get(k)!) {
          // ...then by bar timestamp, ascending, within a symbol and across the pages it spans.
          if (lastT !== null && b.tMs < lastT) {
            res.errors.push(`edge batch bars of ${k} out of the documented time order; batch not used`.slice(0, 200));
            untrusted = true;
            break;
          }
          lastT = b.tMs;
          const cur = best.get(k);
          if (!cur || (order === 'asc' ? b.tMs < cur.tMs : b.tMs > cur.tMs)) best.set(k, { price: b[field], tMs: b.tMs });
        }
        if (untrusted) break;
      }
      if (untrusted) break;
      for (const s of unconfirmed) complete.add(s);
      unconfirmed = order === 'desc' ? followed : [];
      if (order === 'asc') for (const s of followed) complete.add(s);
      if (parsed.next === null) {
        ended = true;
        break;
      }
      token = parsed.next;
    }
    if (untrusted) {
      res.distrusted++;
      continue;
    }
    if (ended) for (const s of group) complete.add(s);
    for (const s of complete) res.covered.add(s);
    for (const [s, b] of best) if (complete.has(s)) res.found.set(s, b);
  }
  return res;
}

// ── the per-run budget ──────────────────────────────────────────────────────
//
// THE CONDITION (Planner, spec section 7): a run that cannot finish must still leave LESS to do
// for the next one. Progress carries over through the WRITES, not through anything kept between
// runs: a league writes its rows as soon as all ITS OWN stocks are priced (the per-league loop of
// both jobs, unchanged), so the leagues done in one firing are done, and the next firing's
// coverage gates (plan.ts classifyPositionCoverage, close.ts classifyCloseCoverage)
// skip them before any read. The next firing's reads therefore go to the leagues left over.
//
// WHERE THE BUDGET BINDS: between leagues, never inside one. A league whose reads are cut part-way
// writes nothing at a week end (all or nothing; at a week start the stocks that were read are
// written and the rest wait for a later firing, per stock since 2026-12-21), so its reads would be largely wasted, and a league whose own
// stocks need more requests than the budget would be cut on EVERY firing and never converge. So a
// league (one fetchWeekEdgePrices call) STARTS reading only while the run has spent less than the
// budget, and once started it finishes. The first league that reads in any firing always finishes,
// so every firing writes at least one more league (absent a failed read), and the overshoot is at
// most one league's reads. Stocks a league already finds in the run's cache cost nothing and are
// priced even after the budget binds. A 429 (the supplier's own per-minute limit) stops every
// further read of the run at once: the stock it answered is a failed read, as before, and the
// rest are unread for the budget.

/**
 * Requests one run may START leagues with. The Basic plan allows 200 a minute for the whole key,
 * which the app's own price reads share; 120 keeps 80 of them free. With the batch read a league
 * costs one request per 100 stocks plus one per stock with no bar in the batch window, so a
 * normal run is far below this; it binds only on a run of many thin stocks.
 */
export const EDGE_READ_BUDGET = 120;

/**
 * THE WALL CLOCK (Planner, 2026-12-21). A run killed by the platform's 150-second idle limit never
 * writes its ending status, so cron_job_status stays at 'running' (CLAUDE.md "Success signals" #6).
 * Off `regular`, the jobs therefore start NO new league once EDGE_RUN_START_BY_MS has passed since
 * the run began, and make NO supplier request at all once EDGE_RUN_READ_BY_MS has passed. A request
 * already in flight then ends within WEEK_PRICE_TIMEOUT_MS (10 s): 115 + 10 = 125 s, which leaves
 * time for the last league's writes, the retry schedule and the status write well inside 150 s.
 * A league that was not started, or whose reads were cut, writes nothing (all or nothing,
 * unchanged), the run ends incomplete with its status written, and the next firing goes on.
 */
export const EDGE_RUN_START_BY_MS = 90_000;
export const EDGE_RUN_READ_BY_MS = 115_000;

/**
 * The run clock, injectable for tests (a test replaces `now`). Production never changes it, so it is
 * Date.now(). Used for the run's time budget, the firing's league order, and the edge read horizon.
 */
export const edgeRunClock: { now: () => number } = { now: () => Date.now() };

export interface EdgeReadBudget {
  readonly limit: number;
  /** When the run began (the handler's entry), by `clock`. */
  readonly startedMs: number;
  readonly clock: () => number;
  /** Supplier requests made by the edge reads of this run (batch pages, single reads, previous-close pages). */
  spent: number;
  /** A 429 came back: no further read this run. */
  rateLimited: boolean;
  /** The run's time budget stopped a league from starting or a read from being made. */
  timeBound: boolean;
  /** Distinct stocks left unpriced because the budget bound (requests, 429 or time), across the run's leagues. */
  unread: Set<string>;
  /** League-weeks the handler did not start because the run's time budget was spent. */
  leaguesNotStarted: number;
  /** Batch reads that distrusted their own reply (malformed, a symbol not asked for, out of order) and fell to single reads. */
  distrustedBatches: number;
}

export function newEdgeReadBudget(opts: { limit?: number; startedMs?: number; clock?: () => number } = {}): EdgeReadBudget {
  const clock = opts.clock ?? (() => edgeRunClock.now());
  return {
    limit: opts.limit ?? EDGE_READ_BUDGET, startedMs: opts.startedMs ?? clock(), clock,
    spent: 0, rateLimited: false, timeBound: false, unread: new Set(), leaguesNotStarted: 0, distrustedBatches: 0,
  };
}

const elapsedMs = (b: EdgeReadBudget) => b.clock() - b.startedMs;

/** May the handler start another league-week? False once EDGE_RUN_START_BY_MS has passed (and records that). */
export function edgeRunMayStartLeague(b: EdgeReadBudget): boolean {
  if (elapsedMs(b) < EDGE_RUN_START_BY_MS) return true;
  b.timeBound = true;
  return false;
}

/** True when this run left work undone for the budget (stocks unread, or leagues not started): never a clean success. PURE. */
export function edgeBudgetBound(b: EdgeReadBudget): boolean {
  return b.unread.size > 0 || b.leaguesNotStarted > 0;
}

/** The run's budget for a response body. */
export function describeEdgeBudget(b: EdgeReadBudget): {
  limit: number; spent: number; rateLimited: boolean; timeBound: boolean; unreadSymbols: number; leaguesNotStarted: number; distrustedBatches: number;
} {
  return {
    limit: b.limit, spent: b.spent, rateLimited: b.rateLimited, timeBound: b.timeBound, unreadSymbols: b.unread.size,
    leaguesNotStarted: b.leaguesNotStarted, distrustedBatches: b.distrustedBatches,
  };
}

/** The status-message line when the budget bound, else null. */
export function edgeBudgetNote(b: EdgeReadBudget): string | null {
  if (!edgeBudgetBound(b)) return null;
  const why = [`${b.spent} of ${b.limit} requests`];
  if (b.rateLimited) why.push('stopped by a 429');
  if (b.timeBound) why.push(`run time budget ${EDGE_RUN_START_BY_MS / 1000}s/${EDGE_RUN_READ_BY_MS / 1000}s`);
  const parts: string[] = [];
  if (b.unread.size > 0) parts.push(`${b.unread.size} symbol(s) left unread`);
  if (b.leaguesNotStarted > 0) parts.push(`${b.leaguesNotStarted} league-week(s) not started`);
  return `edge read budget bound: ${parts.join(', ')} for the next firing (${why.join(', ')})`;
}

/** The status-message line when a batch read distrusted itself this run (it fell to single reads), else null. */
export function edgeDistrustNote(b: EdgeReadBudget): string | null {
  if (b.distrustedBatches === 0) return null;
  return `edge batch read distrusted ${b.distrustedBatches} time(s), read singly instead (see logs)`;
}

/**
 * THE FIRING'S LEAGUE ORDER (Planner, 2026-12-21). The budget binds between leagues, so if the
 * leagues first in the order failed every firing (a stock that always errors) and spent the budget,
 * the leagues behind them would never be read. Off `regular` each firing therefore starts at a
 * different league, chosen STATELESSLY from the firing's minute (a 32-bit mix of it, so the cron's
 * hourly firings and the 5-minute retries do not repeat one offset). Nothing is kept between runs.
 * PURE.
 */
export function firingOffset(nowMs: number, n: number): number {
  if (!(n > 1) || !Number.isFinite(nowMs)) return 0;
  let h = Math.floor(nowMs / 60_000) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return h % n;
}

/** `items` rotated to start at firingOffset(nowMs, items.length); the cyclic order is kept. PURE. */
export function firingRotation<T>(items: ReadonlyArray<T>, nowMs: number): T[] {
  const k = firingOffset(nowMs, items.length);
  return [...items.slice(k), ...items.slice(0, k)];
}

// ── the whole read ──────────────────────────────────────────────────────────

/** edge_open_bar: the first 1Min bar's open at or after the open; edge_close_bar: the last 1Min bar's close before the close. */
export type EdgeSource = 'edge_open_bar' | 'edge_close_bar' | 'prev_close';

/** Why a symbol got no edge price (logged, never written). */
export type EdgeUnpricedReason =
  | 'edge_not_yet'           // before edge + 20 min, or the recent-SIP 403: not yet, never a failure
  | 'edge_budget'            // not read: the run's read budget bound (or a 429 stopped the run); the next firing reads it
  | 'edge_fetch_failed'      // the history read failed: retry, never a later step
  | 'no_trade_yet'           // a start: no bar so far and the deadline not yet read; a later run prices it
  | 'no_trade_by_deadline'   // a start: no bar up to the deadline and no step-5 range from the calendar
  | 'no_trade_in_week'       // an end: no bar at all between the week's open and its close
  | 'no_recent_close'        // step 5 found no real close in its range
  | 'prev_close_fetch_failed'; // step 5's request failed

export interface WeekEdgePrices {
  prices: Map<string, number>;
  sources: Map<string, EdgeSource>;
  unpriced: Map<string, EdgeUnpricedReason>;
  /** symbol -> the session date of the close step 5 used. */
  closeDates: Map<string, string>;
  /** The instant the edge becomes readable, when this run was too early; else null. */
  readableAtMs: number | null;
  /** Failed reads, for the log (status and Alpaca's message, never a header). */
  errors: string[];
  /** Supplier requests this call made. */
  requests: number;
  /** Batch chunks this call distrusted (see EdgeBatchResult.distrusted). */
  distrustedBatches: number;
}

/** One run's reads, shared by every league of the run (the edges are the same instants). Only clean answers are kept. */
export type EdgeReadCache = Map<string, EdgeBarRead>;

export interface EdgeReadOptions {
  /** The run's budget (see above). Absent: no budget, no 429 stop. */
  budget?: EdgeReadBudget;
  /** The one multi-symbol read first (default true). false: single reads only, as before the batch existed. */
  batch?: boolean;
}

/**
 * Price every symbol at the week's edge by the rule in the file doc. Never throws:
 * failures leave symbols unpriced, which the snapshot jobs already treat as "write
 * nothing for this league, retry".
 */
export async function fetchWeekEdgePrices(
  req: WeekEdgeRequest,
  key: string,
  secret: string,
  fetchFn: FetchFn = fetch,
  cache?: EdgeReadCache,
  opts: EdgeReadOptions = {},
): Promise<WeekEdgePrices> {
  const out: WeekEdgePrices = {
    prices: new Map(), sources: new Map(), unpriced: new Map(), closeDates: new Map(), readableAtMs: null, errors: [], requests: 0,
    distrustedBatches: 0,
  };
  const symbols = [...new Set(req.symbols.map((s) => s.toUpperCase()))];
  if (symbols.length === 0) return out;

  const plan = edgeSearchPlan(req);
  if (!plan.readable) {
    out.readableAtMs = plan.readableAtMs;
    for (const s of symbols) out.unpriced.set(s, 'edge_not_yet');
    return out;
  }

  const budget = opts.budget;
  // Every supplier request of this call is counted; a 429 stops the run's reads.
  const metered: FetchFn = async (url, init) => {
    out.requests++;
    if (budget) budget.spent++;
    const res = await fetchFn(url, init);
    if (budget && res.status === 429) budget.rateLimited = true;
    return res;
  };
  // A 429, or the run's read deadline (EDGE_RUN_READ_BY_MS), stops every further read of the run.
  const stopped = () => {
    if (!budget) return false;
    if (budget.rateLimited) return true;
    if (budget.clock() - budget.startedMs >= EDGE_RUN_READ_BY_MS) {
      budget.timeBound = true;
      return true;
    }
    return false;
  };
  // The budget binds between leagues: this call starts reading only while the run is under it.
  // ...and no league starts reading past the request budget or the run's start deadline.
  const mayStart = !budget || (budget.spent < budget.limit && !budget.rateLimited && edgeRunMayStartLeague(budget));
  const unread = (s: string) => {
    out.unpriced.set(s, 'edge_budget');
    budget?.unread.add(s);
  };

  const segments = feedSegments(plan.fromMs, plan.toMs);
  const found: EdgeSource = req.edge === 'start' ? 'edge_open_bar' : 'edge_close_bar';
  const cacheKey = (s: string) => `${s}|${plan.order}|${plan.field}|${plan.fromMs}|${plan.toMs}`;

  // 1. The run's cache, then (if this league may read) the one batch read for the rest.
  const reads = new Map<string, EdgeBarRead>();
  const toRead: string[] = [];
  for (const s of symbols) {
    const hit = cache?.get(cacheKey(s));
    if (hit) reads.set(s, hit);
    else toRead.push(s);
  }
  let batchNotYet = false;
  if (mayStart && toRead.length > 0 && opts.batch !== false) {
    const win = edgeBatchWindow(segments, plan.order);
    if (win) {
      const b = await readEdgeBatch(metered, toRead, win, plan.order, plan.field, key, secret, stopped);
      out.errors.push(...b.errors);
      out.distrustedBatches += b.distrusted;
      if (budget) budget.distrustedBatches += b.distrusted;
      batchNotYet = b.notYet;
      for (const [s, bar] of b.found) {
        const r: EdgeBarRead = { kind: 'bar', price: bar.price, tMs: bar.tMs };
        reads.set(s, r);
        cache?.set(cacheKey(s), r);
      }
      // When the window IS the whole search (one part, no longer than the window: a start read
      // soon after its open), a covered symbol with no bar is the single read's own answer,
      // "none", over the same range and feed. Otherwise it is only "none in the window" and the
      // single read decides.
      const whole = segments.length === 1 && win.fromMs === segments[0].fromMs && win.toMs === segments[0].toMs;
      if (whole) {
        for (const s of b.covered) {
          if (b.found.has(s)) continue;
          const r: EdgeBarRead = { kind: 'none' };
          reads.set(s, r);
          cache?.set(cacheKey(s), r);
        }
      }
    }
  }

  // 2. The single read (the existing reader and its rules) for every stock still without an answer.
  const empty: string[] = [];
  for (const s of symbols) {
    let r = reads.get(s);
    if (!r) {
      if (!mayStart || stopped()) {
        unread(s);
        continue;
      }
      if (batchNotYet) {
        out.unpriced.set(s, 'edge_not_yet');
        continue;
      }
      r = await searchEdgeBar(segments, plan.order, (seg) => readEdgeBar(metered, s, seg, plan.order, plan.field, key, secret));
      if (cache && (r.kind === 'bar' || r.kind === 'none')) cache.set(cacheKey(s), r);
    }
    if (r.kind === 'bar') {
      out.prices.set(s, r.price);
      out.sources.set(s, found);
    } else if (r.kind === 'none') {
      empty.push(s);
    } else if (r.kind === 'not_yet') {
      out.unpriced.set(s, 'edge_not_yet');
    } else {
      out.unpriced.set(s, 'edge_fetch_failed');
      out.errors.push(`edge bars ${s} ${r.why}`.slice(0, 200));
    }
  }
  if (empty.length === 0) return out;

  if (req.edge === 'end') {
    for (const s of empty) out.unpriced.set(s, 'no_trade_in_week');
    return out;
  }
  if (!plan.complete) {
    for (const s of empty) out.unpriced.set(s, 'no_trade_yet');
    return out;
  }
  if (!req.prevClose) {
    for (const s of empty) out.unpriced.set(s, 'no_trade_by_deadline');
    return out;
  }
  if (!mayStart || stopped()) {
    for (const s of empty) unread(s);
    return out;
  }
  // The EXISTING previous-close step, and only it: no bar, no live price (`live: null`).
  // It is asked one WEEK_PRICE_CHUNK at a time, under the same stops as the edge reads: once a 429
  // or the run's read deadline stops the run, no further request is sent (the guard refuses it
  // before the supplier), so every later chunk, and a chunk cut off between its pages, prices
  // nothing and is left unread (edge_budget), never reported as a failed close.
  for (let i = 0; i < empty.length; i += WEEK_PRICE_CHUNK) {
    const group = empty.slice(i, i + WEEK_PRICE_CHUNK);
    let refused = false;
    const guarded: FetchFn = (url, init) => {
      if (stopped()) {
        refused = true;
        return Promise.resolve(new Response(null, { status: 599 }));
      }
      return metered(url, init);
    };
    const prev = await fetchWeekPrices({ symbols: group, bar: null, live: null, prevClose: req.prevClose }, key, secret, guarded);
    if (refused) {
      for (const s of group) unread(s);
      continue;
    }
    out.errors.push(...prev.errors);
    for (const s of group) {
      const price = prev.prices.get(s);
      if (price !== undefined && prev.sources.get(s) === 'prev_close') {
        out.prices.set(s, price);
        out.sources.set(s, 'prev_close');
        const d = prev.closeDates.get(s);
        if (d) out.closeDates.set(s, d);
      } else {
        out.unpriced.set(s, prev.unpriced.get(s) === 'prev_close_fetch_failed' ? 'prev_close_fetch_failed' : 'no_recent_close');
      }
    }
  }
  return out;
}

/** One log line's worth of a WeekEdgePrices (the shape of ./week-price.ts describeWeekPrices). */
export function describeWeekEdgePrices(p: WeekEdgePrices): string {
  const counts: Record<string, number> = {};
  const prevClose: string[] = [];
  for (const [s, src] of p.sources) {
    counts[src] = (counts[src] ?? 0) + 1;
    if (src === 'prev_close') prevClose.push(`${s}=prev_close@${p.prices.get(s)}(${p.closeDates.get(s)})`);
  }
  const unpriced = [...p.unpriced].map(([s, r]) => `${s}:${r}`);
  const readableAt = p.readableAtMs === null ? null : new Date(p.readableAtMs).toISOString();
  return JSON.stringify({
    path: 'week_edge_minute_bars', counts, prevClose, unpriced, readableAt, requests: p.requests, distrustedBatches: p.distrustedBatches,
    errors: p.errors.length,
  });
}

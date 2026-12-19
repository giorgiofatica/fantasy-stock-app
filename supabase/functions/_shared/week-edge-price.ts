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
 * Both are read from HISTORY (`/v2/stocks/{symbol}/bars?timeframe=1Min`, one bar per
 * request, sorted towards the edge), never from a `latest` endpoint, and never
 * sooner than EDGE_READ_DELAY_MS after the instant.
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
 * of that is read, an empty answer is `no_trade_yet`: no price, the league writes
 * nothing (plan.ts buildPricedRows is all-or-nothing) and a later run prices the stock
 * at its first bar when it comes. Once it is all read and still empty, the stock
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
 * The per-participant completeness gates (snapshot-week-start/plan.ts,
 * snapshot-week-end/close.ts) are untouched: this module only decides prices, and an
 * unpriced symbol makes its league write nothing, exactly as an unpriced symbol from
 * ./week-price.ts does.
 *
 * This file is NEW so that ./week-price.ts (imported by quote, ticker-quotes,
 * record-trade, the draft functions, claims-run, process-week-results ...) does not
 * change. Imported by snapshot-week-start and snapshot-week-end only.
 */

import { etWallClockToUtc, type CalendarSession } from './week-window.ts';
import {
  fetchWeekPrices, prevCloseRange, WEEK_PRICE_TIMEOUT_MS, type FetchFn, type PrevCloseRange,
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
  const reg = regularOpenMs(input.sessions, input.window.openSessionDate);
  return {
    symbols: Array.from(input.symbols),
    edge: 'start',
    edgeMs: openMs,
    boundMs: reg === null ? Number.POSITIVE_INFINITY : Math.max(openMs, reg) + OPENING_PRINT_GRACE_MS,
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

// ── the whole read ──────────────────────────────────────────────────────────

/** edge_open_bar: the first 1Min bar's open at or after the open; edge_close_bar: the last 1Min bar's close before the close. */
export type EdgeSource = 'edge_open_bar' | 'edge_close_bar' | 'prev_close';

/** Why a symbol got no edge price (logged, never written). */
export type EdgeUnpricedReason =
  | 'edge_not_yet'           // before edge + 20 min, or the recent-SIP 403: not yet, never a failure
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
}

/** One run's reads, shared by every league of the run (the edges are the same instants). Only clean answers are kept. */
export type EdgeReadCache = Map<string, EdgeBarRead>;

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
): Promise<WeekEdgePrices> {
  const out: WeekEdgePrices = {
    prices: new Map(), sources: new Map(), unpriced: new Map(), closeDates: new Map(), readableAtMs: null, errors: [],
  };
  const symbols = [...new Set(req.symbols.map((s) => s.toUpperCase()))];
  if (symbols.length === 0) return out;

  const plan = edgeSearchPlan(req);
  if (!plan.readable) {
    out.readableAtMs = plan.readableAtMs;
    for (const s of symbols) out.unpriced.set(s, 'edge_not_yet');
    return out;
  }

  const segments = feedSegments(plan.fromMs, plan.toMs);
  const found: EdgeSource = req.edge === 'start' ? 'edge_open_bar' : 'edge_close_bar';
  const empty: string[] = [];
  for (const s of symbols) {
    const cacheKey = `${s}|${plan.order}|${plan.field}|${plan.fromMs}|${plan.toMs}`;
    let r = cache?.get(cacheKey);
    if (!r) {
      r = await searchEdgeBar(segments, plan.order, (seg) => readEdgeBar(fetchFn, s, seg, plan.order, plan.field, key, secret));
      if (cache && (r.kind === 'bar' || r.kind === 'none')) cache.set(cacheKey, r);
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
  // The EXISTING previous-close step, and only it: no bar, no live price (`live: null`).
  const prev = await fetchWeekPrices({ symbols: empty, bar: null, live: null, prevClose: req.prevClose }, key, secret, fetchFn);
  out.errors.push(...prev.errors);
  for (const s of empty) {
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
  return JSON.stringify({ path: 'week_edge_minute_bars', counts, prevClose, unpriced, readableAt, errors: p.errors.length });
}

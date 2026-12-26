// Today's price, source 3 (plan section 2.2): the CLOSE of a stock's newest one-minute bar on all
// exchanges since the regular open, once the whole minute is 16 minutes old. For a stock that trades all
// day and never on IEX.
//
// WHY NOT ITS LAST TRADE. The newest print can be one that is no market price: average-price, derivatively
// priced, prior-reference, contingent. The supplier never sets a bar's close from a trade whose conditions
// may not set a price, so reading the bar applies its rule and this file keeps no list of trade conditions
// (as _shared/week-edge-price.ts, whose request and bar check these are). A minute with no such trade has no
// bar: the claim waits.
// A CANCELLED trade is less sure: one cancelled before the bar is read may or may not still be in it (the
// supplier's staff say late cancellations are taken out of the bars overnight).
//
// A bar is stamped with its minute's START, so the newest one asked for starts 17 minutes ago, and nothing is
// asked before open + 17 min. `atMs` is that stamp: the trade is from the minute that follows it.
// One stock a request: on the many-stock address `limit` counts all the stocks' bars together.
import { type HttpGet, SIP_HISTORY_LAG_MS } from '../_shared/price-state.ts';
import { edgeBarsUrl, isRecentDataRefusal, parseEdgeBarReply } from '../_shared/week-edge-price.ts';

export type SipBarClose =
  | { kind: 'price'; price: number; atMs: number }
  /** Answered: no bar it can read yet. */
  | { kind: 'none' }
  | { kind: 'failed'; why: string };

const MINUTE_MS = 60_000;

/** The bars it may read, by their start; null while there can be none. */
export function sipBarRange(sessionOpenMs: number, nowMs: number): { fromMs: number; toMs: number } | null {
  const toMs = nowMs - SIP_HISTORY_LAG_MS - MINUTE_MS;
  return toMs >= sessionOpenMs ? { fromMs: sessionOpenMs, toMs } : null;
}

export async function readSipBarClose(symbol: string, range: { fromMs: number; toMs: number }, get: HttpGet): Promise<SipBarClose> {
  const r = await get(edgeBarsUrl(symbol, { ...range, feed: 'sip' }, 'desc')); // newest first, one asked for
  // The free plan's 403 for recent data is "not yet". Any other refusal is a failed read.
  if (!r.ok) return isRecentDataRefusal(r.status, r.text) ? { kind: 'none' } : { kind: 'failed', why: `status ${r.status}` };
  // The success shape carries a `bars` key: a list, or null when nothing matched.
  if (!r.body || typeof r.body !== 'object' || !('bars' in r.body)) return { kind: 'failed', why: 'malformed body' };
  const bar = parseEdgeBarReply(r.body, range, 'desc', 'c'); // a bar outside the range is a failed read
  if (bar.kind === 'bar') return { kind: 'price', price: bar.price, atMs: bar.tMs };
  return bar.kind === 'failed' ? bar : { kind: 'none' };
}

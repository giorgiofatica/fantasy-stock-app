// Today's price, source 3 (plan section 2.2): a stock's newest trade on ANY exchange, at least 16
// minutes old and made since the regular open. For a stock that trades all day and never on IEX.
//
// The request is the one a waiting stock's last trade already uses (_shared/price-state.ts
// historyTradeUrl), with its start moved to the session's open. Nothing it could answer exists before
// open + 16 min, so it is not sent sooner.
import { alpacaTimeMs, CLOCK_SKEW_MS } from '../_shared/week-price.ts';
import { type HttpGet, historyTradeUrl, SIP_HISTORY_LAG_MS } from '../_shared/price-state.ts';
import { isRecentDataRefusal } from '../_shared/week-edge-price.ts';

export type SipTrade =
  | { kind: 'trade'; price: number; atMs: number }
  /** Answered: no trade it can read yet. */
  | { kind: 'none' }
  | { kind: 'failed'; why: string };

export const sipReadable = (sessionOpenMs: number, nowMs: number): boolean => nowMs >= sessionOpenMs + SIP_HISTORY_LAG_MS;

export function sipTradeUrl(symbol: string, sessionOpenMs: number, nowMs: number): string {
  const url = new URL(historyTradeUrl(symbol, new Date(nowMs)));
  url.searchParams.set('start', new Date(sessionOpenMs).toISOString());
  return url.toString();
}

export async function readSipLastTrade(symbol: string, sessionOpenMs: number, nowMs: number, get: HttpGet): Promise<SipTrade> {
  const r = await get(sipTradeUrl(symbol, sessionOpenMs, nowMs));
  // The free plan's 403 for recent data is "not yet". Any other refusal is a failed read.
  if (!r.ok) return isRecentDataRefusal(r.status, r.text) ? { kind: 'none' } : { kind: 'failed', why: `status ${r.status}` };
  // The success shape carries a `trades` key: a list, or null when nothing matched.
  const list = r.body && typeof r.body === 'object' && 'trades' in r.body ? r.body.trades : undefined;
  if (list === null) return { kind: 'none' };
  if (!Array.isArray(list)) return { kind: 'failed', why: 'malformed body' };
  if (list.length === 0) return { kind: 'none' };
  const t = list[0] as Record<string, unknown> | null; // newest first, one asked for
  const price = typeof t?.p === 'number' ? t.p : NaN;
  const atMs = alpacaTimeMs(t?.t);
  if (!(price > 0) || !Number.isFinite(price) || atMs === null) return { kind: 'failed', why: 'malformed trade' };
  if (atMs < sessionOpenMs) return { kind: 'none' }; // yesterday's trade never fills a claim
  if (atMs > nowMs - SIP_HISTORY_LAG_MS + CLOCK_SKEW_MS) return { kind: 'failed', why: 'a trade newer than asked for' };
  return { kind: 'trade', price, atMs };
}

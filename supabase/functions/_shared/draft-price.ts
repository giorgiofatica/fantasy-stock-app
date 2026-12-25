/**
 * The price a DRAFT pick is made at (docs/plans/2026-12-05-prices-in-the-added-hours-spec.md,
 * section 5, last bullet): a manager's own pick (validate-and-record-pick) and an auto-pick
 * (draft-write.ts livePrice) both ask here.
 *
 *  - `regular` in force, or inside the trading day's regular hours: fetchFillPrice, the draft's
 *    price as it always was, with the same vendor requests.
 *  - otherwise: the data rule (price-state.ts, section 4). `from_quotes` and `waiting` both give a
 *    price: a draft never waits for a live one. A stock with no trade and no close has none.
 *  - THE SCHEDULE CANNOT BE READ (two failed reads): fetchFillPrice, with a log line. record-trade
 *    refuses the trade there; a draft must not stop, and today's read is what `regular` (the
 *    schedule switched on) draws with. Under another schedule this pick's price may be the regular
 *    session's last one, and the log is how that is seen.
 */
import { fetchFillPrice, type FillPrice, vendorFailed } from './alpaca-price.ts';
import {
  alpacaGetter,
  classifyHistory,
  decidePriceRule,
  fetchDataPrice,
  type HttpGet,
  type PriceContext,
  readPriceContext,
} from './price-state.ts';

export type DraftPrice = FillPrice & {
  /** true: priced by the data rule, so the regular-feed snapshot must not stand in for it. */
  dataRule: boolean;
};

/** The schedule, read once for one attempt or one request. Never throws. */
export function readDraftPriceContext(
  // deno-lint-ignore no-explicit-any
  admin: any,
): Promise<PriceContext> {
  return readPriceContext(admin, new Date(), { withCloses: false });
}

/** Is a draft's price at `now` the data rule's? false when the schedule is unreadable (the old read). PURE. */
export function draftUsesDataRule(now: Date, ctx: PriceContext): boolean {
  return typeof ctx.row?.schedule === 'string' && decidePriceRule(now, ctx) === 'data';
}

export async function fetchDraftPrice(
  symbol: string,
  ctx: PriceContext,
  key: string,
  secret: string,
): Promise<DraftPrice> {
  const now = new Date();
  if (typeof ctx.row?.schedule !== 'string') console.error('draft price: trading schedule unreadable, using the regular feed', symbol);
  if (!draftUsesDataRule(now, ctx)) {
    return { ...await fetchFillPrice(symbol, key, secret, now), dataRule: false };
  }

  // The price state reports the LAST failed read only. A draft needs to know whether ANY read was
  // failed by the vendor (the outage meaning, as fetchFillPrice keeps it), so each answer is watched.
  const get = alpacaGetter(key, secret);
  let failed: { step: string; status: number } | null = null;
  const watched: HttpGet = async (url) => {
    const r = await get(url);
    // classifyHistory: every refusal but "recent SIP data is not yet available".
    if (!r.ok && classifyHistory(r).kind === 'failed' && vendorFailed(r)) {
      const u = new URL(url);
      failed = { step: `${u.searchParams.get('feed')}.${u.pathname.split('/').slice(4).join('/')}`, status: r.status };
    }
    return r;
  };
  const read = await fetchDataPrice(symbol, now, watched);
  if (read.ok) {
    // To cents, as record-trade fills (record-trade/live-price.ts).
    const price = Math.round(read.value.price * 100) / 100;
    if (price > 0) return { price, source: read.value.source, dataRule: true };
    return { price: null, source: '', error: null, dataRule: true };
  }
  return { price: null, source: '', error: failed ?? read.error, dataRule: true };
}

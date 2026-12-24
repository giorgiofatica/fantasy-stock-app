/**
 * A manager's OWN pick, when the one-stock price requests fail (2026-12-23).
 *
 * The auto-pick has a second way to a price, the many-stock snapshot (auto-pick.ts askLive), and the
 * manager who was there had none: the app told them the stock has no price while it could still get one
 * (docs/PRODUCT_RULES.md, Draft). Same condition as there: only when the VENDOR failed the request. A
 * stock the vendor refused, or answered for with no price, has none here either.
 *
 * The price is the latest trade or minute bar (parseSnapshotPrices), never a daily close. ONE request.
 *
 * In this function's own folder, so that changing it deploys one function.
 */
import { fetchSnapshotPrices, type FillPrice, vendorFailed } from '../_shared/alpaca-price.ts';

export async function secondPrice(symbol: string, fill: FillPrice, key: string, secret: string): Promise<number | null> {
  if (fill.price != null || !vendorFailed(fill.error)) return null;
  try {
    const r = await fetchSnapshotPrices([symbol], key, secret);
    if (r.ok) return r.prices.get(symbol.toUpperCase()) ?? null;
    // Vendor detail is logged, never returned (it would leak app-key state).
    console.error('no second price', symbol, r.status);
  } catch (e) {
    console.error('no second price (request failed)', symbol, String(e).slice(0, 120));
  }
  return null;
}

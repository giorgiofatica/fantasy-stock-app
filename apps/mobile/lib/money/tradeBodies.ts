/**
 * tradeBodies: the request bodies for record-trade (3e). The server is the
 * authority on every trade: the client sends WHAT to trade, never how much.
 * A sell is the whole position, and a buy's quantity is sized by the server.
 * So none of these bodies carries a quantity, an amount, a price or a user id.
 * tests-deno/money-trade-bodies.test.ts pins the exact keys.
 */
export interface SellBody {
  action: 'sell';
  league_id: string;
  symbol: string;
}

export interface BuyBody {
  action: 'buy';
  league_id: string;
  symbol: string;
  /** Per-slot leagues only: the sale whose cash pays for this buy (the picker's choice). */
  sold_trade_id?: string;
}

/**
 * Sell one holding and buy another stock in ONE request (plan 2026-12-17-sell-and-buy-in-one-go): the server decides both halves at their own
 * live prices and writes both or neither. `symbol` is the stock to buy, `sell_symbol` the holding that is sold whole. Never a price, a quantity or
 * a user id, and never a sale followed by a buy.
 */
export interface SwapBody {
  action: 'swap';
  league_id: string;
  symbol: string;
  sell_symbol: string;
}

export interface PreviewBody {
  action: 'preview';
  league_id: string;
  /** The quote the client shows; with a symbol, the server answers the tier question (would_fill). */
  price?: number;
  /** Category leagues: the stock whose eligibility the slot check uses. */
  symbol?: string;
  /** Claims (feat/preview-sale-fit): also answer which held sales make room for `symbol` at `price`. Needs a symbol and a positive price, and no `rows`. */
  sale_fit?: true;
  /** Claims: also answer whether THIS claim fits the budget. Same needs; `sell_symbol` and `sell_price` go together or not at all (a cash claim sends neither: null is a 400). */
  budget_fit?: true;
  sell_symbol?: string;
  sell_price?: number;
}

export function sellBody(leagueId: string, symbol: string): SellBody {
  return { action: 'sell', league_id: leagueId, symbol: symbol.trim().toUpperCase() };
}

export function swapBody(leagueId: string, symbol: string, sellSymbol: string): SwapBody {
  return { action: 'swap', league_id: leagueId, symbol: symbol.trim().toUpperCase(), sell_symbol: sellSymbol.trim().toUpperCase() };
}

export function buyBody(leagueId: string, symbol: string, soldTradeId?: string | null): BuyBody {
  const body: BuyBody = { action: 'buy', league_id: leagueId, symbol: symbol.trim().toUpperCase() };
  if (soldTradeId) body.sold_trade_id = soldTradeId;
  return body;
}

/**
 * The claim composer's fit question (a single preview). Prices are the LAST CLOSE of each stock: the answer is judged at the prices given,
 * and the run judges the real open. A cash claim passes no `sell`. Null when the price is not a usable one (finite, at least a cent):
 * the server would refuse it with a 400, and the answer is then simply unknown.
 */
export function fitBody(
  leagueId: string,
  q: { symbol: string; price: number | null | undefined; saleFit?: boolean; budgetFit?: boolean; sell?: { symbol: string; price: number | null | undefined } },
): PreviewBody | null {
  const usable = (p: number | null | undefined): p is number => typeof p === 'number' && Number.isFinite(p) && p >= 0.01;
  if (!usable(q.price) || (!q.saleFit && !q.budgetFit)) return null;
  const body: PreviewBody = { action: 'preview', league_id: leagueId, symbol: q.symbol.trim().toUpperCase(), price: q.price };
  if (q.saleFit) body.sale_fit = true;
  if (q.budgetFit) {
    body.budget_fit = true;
    if (q.sell) {
      if (!usable(q.sell.price)) return null;
      body.sell_symbol = q.sell.symbol.trim().toUpperCase();
      body.sell_price = q.sell.price;
    }
  }
  return body;
}

export function previewBody(leagueId: string, check?: { price: number; symbol?: string }): PreviewBody {
  const body: PreviewBody = { action: 'preview', league_id: leagueId };
  if (check) {
    body.price = check.price;
    if (check.symbol) body.symbol = check.symbol.trim().toUpperCase();
  }
  return body;
}

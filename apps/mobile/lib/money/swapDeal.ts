/**
 * swapDeal: the two rows of the sell-to-buy confirm step and of its Done, as pure data (plan 2026-12-17-sell-and-buy-in-one-go, "The app" step 4).
 *
 * The estimate takes each half at its own live price, the way the server will at the confirm: the sale is the WHOLE holding at its price rounded to
 * cents; in Equal stakes the buy is that sale's amount through fixedNotionalShares (the whole sale buys the new stock, in fractions of a share), and
 * everywhere else one share at the stock's price. Done is rebuilt from BOTH rows of the reply (`trade` is the buy, `sale` is the sale) with
 * readTradeFill; a half whose row has no usable fill keeps its estimate, and nothing is invented.
 */
import { formatMoney } from '../../components/sp/logic/money';
import { fixedNotionalShares } from './buyQuantity';
import { formatShares } from './formatShares';
import { leftoverCash } from './swapPlan';
import { readTradeFill } from './tradeFill';

export interface DealRow {
  symbol: string;
  /** "≈ 52.6229 sh at $11.27" (Equal stakes: the count can still move), "1 sh" for a one-share buy or sale. */
  sub: string;
  amount: string;
}

export interface Deal {
  buy: DealRow;
  sell: DealRow;
  /** "Leftover cash": the sale less the buy, only at a cent or more, never in Equal stakes; null = no line. */
  leftover: string | null;
}

const cents = (v: number) => Math.round(v * 100) / 100;
const usable = (v: number) => Number.isFinite(v) && v > 0;
const shares = (q: number, p: number) => `${formatShares(q)} sh at ${formatMoney(p)}`;
/** The sold half: outside Equal stakes exactly one share is "1 sh" (no price line, as on the buy side); any other count keeps its figure. */
const soldShares = (equal: boolean, q: number, p: number) => (!equal && q === 1 ? '1 sh' : shares(q, p));

export function estimateDeal(i: {
  stakeMode: string | null | undefined;
  buy: { symbol: string; price: number };
  sell: { symbol: string; quantity: number; price: number };
}): Deal | null {
  const sellPrice = cents(i.sell.price);
  const buyPrice = cents(i.buy.price);
  if (!usable(sellPrice) || !usable(buyPrice) || !usable(i.sell.quantity)) return null;
  const saleAmount = cents(i.sell.quantity * sellPrice);
  const equal = i.stakeMode === 'fixed_notional';
  let buy: DealRow;
  let buyAmount: number;
  if (equal) {
    const fill = fixedNotionalShares(saleAmount, i.buy.price);
    if (!fill) return null;
    buyAmount = saleAmount;
    buy = { symbol: i.buy.symbol, sub: `≈ ${shares(fill.quantity, fill.price)}`, amount: formatMoney(saleAmount) };
  } else {
    buyAmount = buyPrice;
    buy = { symbol: i.buy.symbol, sub: '1 sh', amount: formatMoney(buyPrice) };
  }
  const left = leftoverCash({ stakeMode: i.stakeMode, saleAmount, buyAmount });
  return {
    buy,
    sell: { symbol: i.sell.symbol, sub: soldShares(equal, i.sell.quantity, sellPrice), amount: formatMoney(saleAmount) },
    leftover: left === null ? null : formatMoney(left),
  };
}

/** Done: the estimate rebuilt from the server's two rows. A half with no usable fill keeps its estimate. */
export function settleDeal(est: Deal, stakeMode: string | null | undefined, trade: unknown, sale: unknown): Deal {
  const buyFill = readTradeFill(trade);
  const saleFill = readTradeFill(sale);
  if (!buyFill && !saleFill) return est;
  const equal = stakeMode === 'fixed_notional';
  const buy: DealRow = buyFill
    ? { symbol: est.buy.symbol, sub: equal ? shares(buyFill.quantity, buyFill.price) : est.buy.sub, amount: formatMoney(buyFill.total) }
    : est.buy;
  const sell: DealRow = saleFill ? { symbol: est.sell.symbol, sub: soldShares(equal, saleFill.quantity, saleFill.price), amount: formatMoney(saleFill.total) } : est.sell;
  // The leftover is only knowable from both stored figures; with one missing the estimate stands.
  let leftover = est.leftover;
  if (buyFill && saleFill) {
    const left = leftoverCash({ stakeMode, saleAmount: saleFill.total, buyAmount: buyFill.total });
    leftover = left === null ? null : formatMoney(left);
  }
  return { buy, sell, leftover };
}

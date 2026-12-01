// record-trade's preview: does THIS one claim fit the budget, at the prices given. PURE (no DB, no
// network, no clock): budget-fit.test.ts drives it directly.
//
// Plan: docs/plans/2026-11-18-stocks-tab.md, part 3, "Settled during the build" point 13, "A budget
// as well as slots" (the Planner, 2026-12-01). When the manager has picked what pays and reviews one
// claim, the server says whether that claim fits the budget at the last close, yes or no; a no is
// shown with the live buy's existing over-budget words. No sum of money is returned or shown.
//
// ONE SOURCE OF TRUTH. The claims run's own steps (claims-run/plan.ts planLeague): the sale, if the
// claim names one, through decideTrade at its price rounded to cents, and that sale row appended to
// the ledger exactly as planLeague builds it; then the BUY through the same, unchanged decideTrade
// (validateTradeAdd), so its own budget_cap arithmetic decides. Money only: the slot is sale_fit's
// (sale-fit.ts), and ownership and roster size are the screen's, so a claim that fits the budget can
// still fail at the run for those, and for the real opening prices.
//
// HOW THE BUY IS ASKED ABOUT MONEY ONLY. validateTradeAdd checks ownership and roster size BEFORE the
// budget, and would answer those instead (and a symbol_owned answer would describe OTHER managers'
// holdings). So the buy is decided on an isolated ledger: no slots, and the caller's whole cash spent
// (userCashSpent over the real ledger, sale included) carried by ONE synthetic sell row of a symbol
// no one can name (`<claimed>#spent`, never equal to the claimed one) at price = -spent, quantity 1.
// userCashSpent credits a sell as -(price x quantity), so that row spends exactly `spent` (negation
// and x1 are exact in floating point); its net position is -1, so it is neither held (roster size 0)
// nor owned. Every check before the budget then passes by construction, and the budget check runs on
// the caller's real spend. budget-fit.test.ts checks every answer against planLeague itself.
//
// AT THE PRICES GIVEN: both prices come from the client (the app sends the last close of each).
// A forged price misleads only its sender's own screen; the run prices both stocks at the open.
import { type TradeRow, userCashSpent } from '../_shared/draft-validation.ts';
import { decideTrade, type LedgerState, rulesFromLeague } from './commit.ts';

const round2 = (n: number) => Math.round(n * 100) / 100;

export type BudgetFitAnswer =
  /** true/false = the claim fits / does not fit the budget; null = not a budget_cap league. */
  | { ok: true; fits: boolean | null }
  /** The sale the claim names cannot be made (not_owned), or the buy refuses for a reason that is not
   * money (invalid_price: e.g. the reserved SKIP symbol): that trade's own refusal reason. */
  | { ok: false; reason: string };

/**
 * `symbol` / `price`: the claimed stock and its price. `sell`: the held stock the claim sells and its price, or
 * null for a claim paid from cash. Prices are rounded to cents once, as the run rounds a fill.
 */
export function budgetFit(
  state: LedgerState,
  userId: string,
  symbol: string,
  price: number,
  sell: { symbol: string; price: number } | null,
  nowIso: string,
): BudgetFitAnswer {
  // Never null in a budget_cap league: null means ONLY "not a budget league". Every other outcome is
  // true, false, or a refusal (and a request the preview cannot judge is a 400 before this runs).
  const rules = rulesFromLeague(state.league);
  if (rules.stakeMode !== 'budget_cap') return { ok: true, fits: null };
  let trades: TradeRow[] = state.trades;
  if (sell) {
    const sellPrice = round2(sell.price);
    const sale = decideTrade(
      { action: 'sell', userId, symbol: sell.symbol, price: sellPrice, isDraftable: true },
      { ...state, slots: null, eligibleCategories: new Set() },
    );
    if (!sale.ok) {
      const reason = typeof sale.reply.body.reason === 'string' ? sale.reply.body.reason : 'unhandled';
      return { ok: false, reason };
    }
    // As planLeague appends it: the sale's price and quantity are what userCashSpent credits back.
    trades = [...trades, {
      id: 'budget-fit:sale',
      user_id: userId,
      symbol: sell.symbol,
      action: 'sell',
      quantity: sale.value.quantity,
      price: sellPrice,
      total_value: round2(sellPrice * sale.value.quantity),
      created_at: nowIso,
      funded_by_trade_id: null,
      slot_id: null,
    }];
  }
  const spent = userCashSpent(userId, state.picks, trades);
  const isolated: LedgerState = {
    league: state.league,
    picks: [],
    trades: [{
      id: 'budget-fit:spent', user_id: userId, symbol: `${symbol}#spent`, action: 'sell',
      quantity: 1, price: -spent, created_at: nowIso, funded_by_trade_id: null, slot_id: null,
    }],
    slots: null,
    eligibleCategories: new Set(),
  };
  // isDraftable: the preview's draftable gate already passed for this symbol (index.ts).
  const buy = decideTrade({ action: 'buy', userId, symbol, price: round2(price), isDraftable: true }, isolated);
  if (buy.ok) return { ok: true, fits: true };
  const reason = typeof buy.reply.body.reason === 'string' ? buy.reply.body.reason : 'unhandled';
  if (reason === 'over_budget') return { ok: true, fits: false };
  return { ok: false, reason };
}

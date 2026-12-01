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
// the ledger exactly as planLeague builds it; then the buy's money rule, budgetAllows
// (_shared/draft-validation.ts), the very function validateTradeAdd refuses over_budget with, at
// the buy's own quantity (fillQuantity). Money only: the slot is sale_fit's (sale-fit.ts), and
// ownership and roster size are the screen's, so a claim that fits the budget can still fail at the
// run for those, and for the real opening prices.
//
// AT THE PRICES GIVEN: both prices come from the client (the app sends the last close of each).
// A forged price misleads only its sender's own screen; the run prices both stocks at the open.
import { budgetAllows, fillQuantity, type TradeRow } from '../_shared/draft-validation.ts';
import { decideTrade, type LedgerState, rulesFromLeague } from './commit.ts';

const round2 = (n: number) => Math.round(n * 100) / 100;

export type BudgetFitAnswer =
  /** true/false = the claim fits / does not fit the budget; null = not a budget_cap league. */
  | { ok: true; fits: boolean | null }
  /** The sale the claim names cannot be made: the sell's own refusal reason (not_owned). */
  | { ok: false; reason: string };

/**
 * `price`: the claimed stock's price. `sell`: the held stock the claim sells and its price, or
 * null for a claim paid from cash. Prices are rounded to cents once, as the run rounds a fill.
 */
export function budgetFit(
  state: LedgerState,
  userId: string,
  price: number,
  sell: { symbol: string; price: number } | null,
  nowIso: string,
): BudgetFitAnswer {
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
  const buyPrice = round2(price);
  return { ok: true, fits: budgetAllows(rules, userId, state.picks, trades, buyPrice, fillQuantity(rules, buyPrice)) };
}

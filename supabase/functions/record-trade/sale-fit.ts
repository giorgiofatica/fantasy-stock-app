// record-trade's preview: which of the caller's held stocks, if sold, would make room for the
// named stock. PURE (no DB, no network, no clock): sale-fit.test.ts drives it directly.
//
// Plan: docs/plans/2026-11-18-stocks-tab.md, part 3, "Settled during the build" point 13 ("Which
// sale can pay"). In a price-tier or category league a claim must be paid by selling a held stock
// whose slot the claimed stock fits, and nothing else tells the claims app which held stocks
// qualify: place_claim does not check fit, the run fails a wrong pick with no message, and the app
// never works a fit out itself (tierContract.ts). So the preview answers it, one boolean per held
// stock, and the app offers only the sales that fit.
//
// ONE SOURCE OF TRUTH. For each held stock this does what the claims run does for a claim paid by
// that sale (claims-run/plan.ts planLeague): the SALE through decideTrade (validateTradeDrop: the
// whole position), that sale row appended to the ledger, then the BUY's own slot step on the new
// ledger: userSlotOccupancy + decideBuySlot, the two calls validateTradeAdd makes and would_fill
// makes (commit.ts wouldFillBody), with the same eligibility of the named stock and the same
// heldEligibility for legacy (unattributed) holdings. sale-fit.test.ts checks every answer against
// planLeague itself.
//
// WHAT `fits` IS, AND IS NOT. Slot fit only, at the price given (the client sends it; the app
// sends the last close), exactly as would_fill is: not the budget (budget_cap), not ownership, not
// roster size (the client shows those, and a sale never leaves the roster full). A sale's price
// cannot change which slots are occupied (a sale frees its slot whatever it sells for), so no
// held stock's price is read and none is needed. The run still judges on the real opening price.
//
// null = the league has no slots: there is nothing to fit, so fit does not limit which sale pays
// (a budget league may pay from cash; a slot-less per-slot league reinvests any sale's proceeds).
import { decideBuySlot, type TradeRow, userNetHoldings, userSlotOccupancy } from '../_shared/draft-validation.ts';
import { decideTrade, type LedgerState, slotsFromRows } from './commit.ts';

export interface SaleFitEntry {
  symbol: string;
  fits: boolean;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * For each stock `userId` holds (net position > 0), sorted by symbol: would a buy of the named
 * stock at `price` take a slot once that stock is sold. `state` is the preview's own ledger read:
 * its `eligibleCategories` are the named stock's (read, and paced, by readLedger) and its
 * `heldEligibility` the caller's legacy holdings'. No new category is read here.
 */
export function saleFit(
  state: LedgerState,
  userId: string,
  price: number,
  nowIso: string,
): SaleFitEntry[] | null {
  const slots = slotsFromRows(state.slots ?? []);
  if (slots.length === 0) return null;
  // The run rounds its fill prices to cents once (plan.ts round2); so does this.
  const buyPrice = round2(price);
  const held = [...userNetHoldings(userId, state.picks, state.trades).keys()].sort();
  const out: SaleFitEntry[] = [];
  for (const symbol of held) {
    // The run's sale step: a sell decided on a sell-shaped state (no slots), as plan.ts stateWith(.., false, ..).
    const sale = decideTrade(
      { action: 'sell', userId, symbol, price: 1, isDraftable: true },
      { ...state, slots: null, eligibleCategories: new Set() },
    );
    if (!sale.ok) {
      // A held stock the drop refuses (a sub-1e-6 residual) cannot pay for anything.
      out.push({ symbol, fits: false });
      continue;
    }
    const withSale: TradeRow[] = [...state.trades, {
      id: `sale-fit:${symbol}`,
      user_id: userId,
      symbol,
      action: 'sell',
      quantity: sale.value.quantity,
      // Not read by occupancy (a sale frees its slot whatever it sells for); a positive placeholder.
      price: 1,
      total_value: sale.value.quantity,
      created_at: nowIso,
      funded_by_trade_id: null,
      slot_id: null,
    }];
    const occ = userSlotOccupancy(userId, slots, state.picks, withSale, state.heldEligibility);
    out.push({ symbol, fits: decideBuySlot(slots, occ, buyPrice, state.eligibleCategories).ok });
  }
  return out;
}

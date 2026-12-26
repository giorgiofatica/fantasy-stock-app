// A manager's first choice comes first (plan section 2.4; Giorgio, 2026-12-25: "Since IX is the first
// choice, we need to make sure we can get the price ASAP and go with that"). PURE.
//
// The question: an earlier claim of this manager still waits. If this later one filled NOW, could that
// stop the earlier one from filling, at whatever price it later finds? If we cannot tell, it waits.
//
// What a refusal of the buy path can turn on is the manager's own position: the stock the claim sells,
// the roster's size, the slots, the budget, the Equal stakes money. So the position is compared before
// and after the later claim (leavesTheSame); failing that, there must be clear room for every earlier
// claim at once (clearRoomForAll). No price of a waiting stock is known here, and none is guessed. Nothing
// about any other manager is read: a wait tells a manager nothing about anyone else's claims.
import { rulesFromLeague, slotsFromRows } from '../record-trade/commit.ts';
import { fixedNotionalFunding, type TradeRow, unattributedHeldSymbols, userCashSpent, userNetHoldings, userSlotOccupancy } from '../_shared/draft-validation.ts';
import type { ClaimRow, SimContext } from './plan.ts';

/** The league, and its trades at one moment of the pass. */
export type Ledger = Pick<SimContext, 'league' | 'picks' | 'slots' | 'heldEligibility'> & { trades: TradeRow[] };

/** Sums of cents carry float noise far below this; decideTrade's own budget test allows 1e-9. */
const NOISE = 1e-10;

/**
 * May `later` fill now, while `earlierWaiting` (the same manager's, all before it in their own order)
 * still wait? `before`: the ledger as it stands. `after`: with `later` filled, or null when it cannot
 * fill now (one of its stocks has no price, or the buy path refuses it at this moment: it can need the
 * place or the cash an earlier claim's sale frees, so it waits and is judged again every pass).
 * `saved`: symbols.last_price, up to about two trading days old. Its ONE use is the wide margin in
 * clearRoomForAll: it never prices a fill.
 */
export function onOwnEarlierClaimsWaiting(
  later: ClaimRow, earlierWaiting: ClaimRow[], before: Ledger, after: Ledger | null, saved: ReadonlyMap<string, number>,
): 'run' | 'wait' {
  if (after === null) return 'wait';
  if (earlierWaiting.some((e) => e.sell_symbol !== null && e.sell_symbol === later.sell_symbol)) return 'wait';
  if (slotsMayShift(later.user_id, before)) return 'wait';
  return leavesTheSame(later, before, after) || clearRoomForAll(later, earlierWaiting, before, after, saved) ? 'run' : 'wait';
}

/**
 * In a league with slots, does this manager hold a stock with no recorded slot? Its slot is worked out
 * again at every read (userSlotOccupancy), so it can move into a slot a LATER sale frees, and today's
 * slots say nothing about the ones the earlier claim will find. We cannot tell, so the claim waits.
 */
const slotsMayShift = (user: string, l: Ledger) => l.slots.length > 0 && unattributedHeldSymbols(user, slotsFromRows(l.slots), l.picks, l.trades).length > 0;

/** The manager's position is the same after `later` as before it, or better. */
export function leavesTheSame(later: ClaimRow, before: Ledger, after: Ledger): boolean {
  const user = later.user_id;
  if (userNetHoldings(user, after.picks, after.trades).size > userNetHoldings(user, before.picks, before.trades).size) return false;

  // Every slot holds as many stocks as before. (Every other stock sits where it sat: its slot is recorded,
  // or slotsMayShift has already said wait.)
  const slots = slotsFromRows(before.slots);
  const was = userSlotOccupancy(user, slots, before.picks, before.trades, before.heldEligibility);
  const is = userSlotOccupancy(user, slots, after.picks, after.trades, after.heldEligibility);
  if (slots.some((s) => (was.bySlot.get(s.id)?.length ?? 0) !== (is.bySlot.get(s.id)?.length ?? 0))) return false;

  const { stakeMode } = rulesFromLeague(before.league);
  if (stakeMode === 'budget_cap') {
    return userCashSpent(user, after.picks, after.trades) <= userCashSpent(user, before.picks, before.trades) + NOISE;
  }
  if (stakeMode === 'fixed_notional') {
    // The same unspent sales, in the same order, and the same never-filled places.
    return JSON.stringify(fixedNotionalFunding(user, after.picks, after.trades)) === JSON.stringify(fixedNotionalFunding(user, before.picks, before.trades));
  }
  return true;
}

/** "Clearly": cash for the earlier claims' stocks at this many times their saved prices. */
const CLEAR_CASH = 2;

/**
 * With `later` filled, is there still a place, a slot and the money for EVERY earlier claim at once,
 * whichever of them fill and in whatever order? Judged on the ledger after it, leaning to no. Never in a
 * price-tier league: which slot a stock may take there turns on a price nobody knows yet.
 */
function clearRoomForAll(later: ClaimRow, earlier: ClaimRow[], before: Ledger, after: Ledger, saved: ReadonlyMap<string, number>): boolean {
  const user = earlier[0].user_id;
  const rules = rulesFromLeague(after.league);
  if (rules.stakeMode !== 'budget_cap' && rules.stakeMode !== 'fixed_notional') return false;
  const cashOnly = earlier.filter((e) => e.sell_symbol === null).length;

  const places = rules.numRounds - userNetHoldings(user, after.picks, after.trades).size;
  if (places < cashOnly) return false;

  const slots = slotsFromRows(after.slots);
  if (slots.length > 0) {
    // Room counts only in a slot that takes any stock at any price. Every earlier claim needs one, unless
    // its own sale leaves one: a buy takes the FIRST slot that fits, so a sale out of a category slot can
    // still be followed by a buy into an any-slot.
    const takesAll = new Set(slots.filter((s) => s.priceMin === null && s.priceMax === null && s.categoryId === null).map((s) => s.id));
    const { bySlot, bySymbol } = userSlotOccupancy(user, slots, after.picks, after.trades, after.heldEligibility);
    const room = slots.filter((s) => takesAll.has(s.id)).reduce((n, s) => n + Math.max(0, s.slotCount - (bySlot.get(s.id)?.length ?? 0)), 0);
    const need = earlier.filter((e) => !takesAll.has(bySymbol.get(e.sell_symbol ?? '') ?? '')).length;
    if (room < need) return false;
  }

  if (rules.stakeMode === 'budget_cap') {
    // Nothing is counted from the earlier claims' own sales. No saved price: we cannot tell.
    const prices = earlier.map((e) => saved.get(e.symbol) ?? NaN);
    const left = Number(rules.budgetAmount) - userCashSpent(user, after.picks, after.trades);
    return prices.every((p) => p > 0) && left + NOISE >= CLEAR_CASH * prices.reduce((a, b) => a + b, 0);
  }
  if (cashOnly === 0) return true;
  // Equal stakes: a buy with no sale takes the next money in line; a swap is paid by its own sale and takes
  // nothing from it. With as many sources as there are such buys (`later` counted, if it is one), all the
  // same amount, each claim gets what it would have got.
  const { open, unfilledSlots } = fixedNotionalFunding(user, before.picks, before.trades);
  const buys = cashOnly + (later.sell_symbol === null ? 1 : 0);
  const line = [...open.map((o) => o.amount), ...Array.from({ length: unfilledSlots }, () => Number(rules.notionalPerSlot))].slice(0, buys);
  return line.length === buys && line.every((amount) => amount === line[0]);
}

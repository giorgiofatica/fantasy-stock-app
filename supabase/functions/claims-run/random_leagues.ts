// TEST CODE (imported by the claims-run tests only): whole leagues from a seed, for the tests that
// compare or replay plans over many of them. Every ledger is one the app could have written: picks and
// trades are made by the draft's slot rule and the buy path (assignSlot, decideTrade), so slots, budgets
// and Equal stakes proceeds are consistent. The same seed always gives the same league.
import { type DraftRow, decideTrade, type LeagueRow, type LedgerState, type SlotRow, slotsFromRows } from '../record-trade/commit.ts';
import { assignSlot, type TradeRow, userNetHoldings } from '../_shared/draft-validation.ts';
import type { ClaimRow, PlanInput } from './plan.ts';

export const OPEN = Date.parse('2026-12-14T14:30:00Z'); // Mon 9:30 ET
export const DAY = '2026-12-14';

/** mulberry32: a small seeded generator, 0 <= x < 1. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type StakeMode = 'fixed_notional' | 'budget_cap' | 'price_tiers';

export interface RandomLeague {
  mode: StakeMode;
  slotKind: 'none' | 'ranges' | 'overlapping' | 'categories' | 'mixed';
  input: PlanInput;
  /** Every stock a claim names (buy or sale). */
  claimed: string[];
}

const uid = (n: number) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000001`;
const STOCKS = Array.from({ length: 40 }, (_, i) => `S${String(i).padStart(2, '0')}`);
const CATEGORIES = ['tech', 'energy', 'health'];

/**
 * One manager with room to spare, and category slots in every order beside slots that take anything: the
 * leagues where "clearly room" is a close call (own-claims.ts). Swaps and claims with no sale, mixed.
 */
export function roomyLeague(seed: number): RandomLeague {
  const r = rng(seed ^ 0x2545f491);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
  const mode = pick(['fixed_notional', 'budget_cap'] as const);
  const user_id = uid(1);
  const slots: SlotRow[] = Array.from({ length: 3 + Math.floor(r() * 3) }, (_, i) => ({
    id: `slot-${i}`, slot_index: i, slot_count: r() < 0.15 ? 2 : 1, price_min: null, price_max: r() < 0.05 ? 100 : null, category_id: r() < 0.6 ? pick(CATEGORIES) : null,
  }));
  const num_rounds = slots.reduce((n, s) => n + s.slot_count, 0);
  const eligibility = new Map(STOCKS.map((s) => [s, new Set(r() < 0.85 ? [pick(CATEGORIES)] : [])]));
  const picks: DraftRow[] = [];
  for (let i = 0; i < num_rounds; i++) {
    const p = Math.round((5 + r() * 90) * 100) / 100;
    // In ANY free slot that takes it, not the first: a sale since then can have emptied an earlier one.
    const fits = slots.filter((s) => picks.filter((x) => x.slot_id === s.id).length < s.slot_count && assignSlot(slotsFromRows([s]), [], p, eligibility.get(STOCKS[i])!));
    const slot = r() < 0.4 && fits.length ? pick(fits) : null;
    picks.push({
      id: `d${i}`, user_id, pick_number: i + 1, symbol: slot ? STOCKS[i] : 'SKIP', entry_price: slot ? p : 0,
      quantity: !slot ? 0 : mode === 'budget_cap' ? 1 : Math.round((1000 / p) * 1e6) / 1e6, slot_id: slot && r() >= 0.04 ? slot.id : null,
    });
  }
  const held = picks.filter((p) => p.symbol !== 'SKIP').map((p) => p.symbol);
  const claims: ClaimRow[] = Array.from({ length: 2 + Math.floor(r() * 4) }, (_, i) => {
    const sell_symbol = held.length && r() < 0.5 ? pick(held) : null;
    return {
      id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`, user_id, symbol: STOCKS[20 + i], sell_symbol, funded_by: sell_symbol ? 'sale' : 'cash',
      run_date: DAY, placed_at: new Date(OPEN - 1e7 + i * 1000).toISOString(), claim_order: i + 1,
    };
  });
  const claimed = [...new Set(claims.flatMap((c) => (c.sell_symbol ? [c.symbol, c.sell_symbol] : [c.symbol])))].sort();
  return {
    mode, slotKind: 'categories', claimed,
    input: {
      runDate: DAY, sessionOpenMs: OPEN, nowMs: OPEN + 60_000, seasonEnd: null, picks, trades: [], slots, claims, order: [{ user_id, position: 1 }],
      league: { draft_status: 'completed', season_status: 'active', stake_mode: mode, budget_amount: mode === 'budget_cap' ? 500 + Math.floor(r() * 1500) : null, notional_per_slot: mode === 'fixed_notional' ? 1000 : null, num_rounds, allow_undraftable: false },
      prices: new Map(claimed.map((s) => [s, Math.round((5 + r() * 215) * 100) / 100])), draftable: new Set(STOCKS), eligibility, heldEligibility: eligibility,
    },
  };
}

export function randomLeague(seed: number, opts: { managers?: number; claims?: [number, number] } = {}): RandomLeague {
  const r = rng(seed);
  const int = (lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
  const chance = (p: number) => r() < p;
  const shuffled = <T>(xs: readonly T[]): T[] => {
    const out = [...xs];
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  };
  const cents = (lo: number, hi: number) => Math.round((lo + r() * (hi - lo)) * 100) / 100;

  const mode = pick(['fixed_notional', 'budget_cap', 'price_tiers'] as const);
  const slotKind = mode === 'price_tiers' ? pick(['ranges', 'overlapping', 'mixed'] as const) : pick(['none', 'none', 'ranges', 'categories', 'mixed'] as const);
  const numRounds = int(2, 6);

  const slots: SlotRow[] = [];
  if (slotKind !== 'none') {
    let left = numRounds, floor = 0;
    while (left > 0) {
      const count = Math.min(left, pick([1, 1, 1, 2, 3]));
      left -= count;
      const i = slots.length;
      const top = left === 0 ? 10_000 : Math.round((floor + int(20, 90)) * 100) / 100;
      const ranged = slotKind === 'ranges' || slotKind === 'overlapping' || (slotKind === 'mixed' && chance(0.6));
      slots.push({
        id: `slot-${i}`, slot_index: i, slot_count: count,
        price_min: ranged ? Math.max(0, slotKind === 'overlapping' ? floor - int(0, 30) : floor) : null,
        price_max: ranged ? top : null,
        category_id: (slotKind === 'categories' || slotKind === 'mixed') && chance(0.6) ? pick(CATEGORIES) : null,
      });
      floor = Math.round((top + 0.01) * 100) / 100;
    }
  }
  const eligibility = new Map(STOCKS.map((s) => [s, new Set(chance(0.75) ? [pick(CATEGORIES)] : [])]));
  const league: LeagueRow = {
    draft_status: 'completed', season_status: 'active', stake_mode: mode,
    budget_amount: mode === 'budget_cap' ? int(1, 5) * 100 : null,
    notional_per_slot: mode === 'fixed_notional' ? 1000 : null,
    num_rounds: numRounds, allow_undraftable: chance(0.1),
  };
  const price = () => (chance(0.85) ? cents(5, 220) : cents(220, 900));
  const users = Array.from({ length: opts.managers ?? int(1, 4) }, (_, i) => uid(i + 1));

  const free = shuffled(STOCKS);
  const picks: DraftRow[] = [];
  let trades: TradeRow[] = [];
  const state = (buy: boolean, symbol: string): LedgerState => ({
    league, picks, trades, slots: buy ? slots : null,
    eligibleCategories: buy ? eligibility.get(symbol)! : new Set(), heldEligibility: eligibility,
  });
  for (let round = 0; round < numRounds; round++) {
    for (const u of users) {
      const base = { id: `d${picks.length}`, user_id: u, pick_number: picks.length + 1 };
      const symbol = free[0];
      const p = price();
      const taken = picks.filter((x) => x.user_id === u && x.symbol !== 'SKIP').map((x) => x.slot_id);
      const slot = slots.length ? assignSlot(slotsFromRows(slots), taken, p, eligibility.get(symbol)!) : null;
      const spent = picks.filter((x) => x.user_id === u).reduce((s, x) => s + Number(x.entry_price) * Number(x.quantity), 0);
      if (chance(0.25) || (slots.length > 0 && !slot) || (mode === 'budget_cap' && spent + p > Number(league.budget_amount))) {
        if (chance(0.1)) continue; // a place with no skip recorded: nothing funds it (Equal stakes)
        picks.push({ ...base, symbol: 'SKIP', entry_price: 0, quantity: 0, slot_id: null });
        continue;
      }
      free.shift();
      const quantity = mode === 'fixed_notional' ? Math.round((1000 / p) * 1e6) / 1e6 : 1;
      // A tenth are positions from before slots were recorded: their slot is derived.
      picks.push({ ...base, symbol, entry_price: p, quantity, slot_id: slot && !chance(0.1) ? slot.id : null });
    }
  }
  for (let n = int(0, users.length * 3); n > 0; n--) {
    const u = pick(users);
    const held = [...userNetHoldings(u, picks, trades).keys()].sort();
    const buying = chance(0.45);
    const symbol = buying ? free[0] : held.length ? pick(held) : null;
    if (!symbol) continue;
    const p = price();
    const d = decideTrade({ action: buying ? 'buy' : 'sell', userId: u, symbol, price: p, isDraftable: true }, state(buying, symbol));
    if (!d.ok) continue;
    trades = [...trades, {
      id: `t${trades.length}`, user_id: u, symbol, action: buying ? 'buy' : 'sell', quantity: d.value.quantity, price: p,
      total_value: Math.round(p * d.value.quantity * 100) / 100, created_at: new Date(OPEN - 1e8 + trades.length * 1000).toISOString(),
      funded_by_trade_id: d.value.fundedByTradeId, slot_id: d.value.slotId,
    }];
    if (buying) free.shift();
    else free.push(symbol);
  }

  const claims: ClaimRow[] = [];
  const wanted = free.slice(0, 7); // few stocks, so that managers want the same ones
  const owned = [...new Set(users.flatMap((u) => [...userNetHoldings(u, picks, trades).keys()]))].sort();
  for (const u of users) {
    const held = [...userNetHoldings(u, picks, trades).keys()].sort();
    const mine = shuffled(wanted).slice(0, int(...(opts.claims ?? [0, 5])));
    // A few claims whose stock was bought, or whose sale was sold, before the pass.
    if (mine.length && owned.length && chance(0.08)) mine[mine.length - 1] = pick(owned);
    mine.forEach((symbol, i) => {
      const from = chance(0.04) ? pick(free) : held.length && chance(0.7) ? pick(held) : null;
      const sell = from === symbol ? null : from;
      claims.push({
        id: `00000000-0000-4000-8000-${String(claims.length + 1).padStart(12, '0')}`, user_id: u, symbol, sell_symbol: sell,
        funded_by: sell ? 'sale' : 'cash', run_date: DAY, placed_at: new Date(OPEN - 1e7 + claims.length * 1000).toISOString(), claim_order: i + 1,
      });
    });
  }
  const claimed = [...new Set(claims.flatMap((c) => (c.sell_symbol ? [c.symbol, c.sell_symbol] : [c.symbol])))].sort();
  const order = shuffled(users).map((user_id, i) => ({ user_id, position: i + 1 }));
  return {
    mode, slotKind, claimed,
    input: {
      runDate: DAY, sessionOpenMs: OPEN, nowMs: OPEN + 60_000, league, seasonEnd: null, picks, trades, slots, claims, order,
      prices: new Map(claimed.map((s) => [s, price() + (chance(0.3) ? 0.004 : 0)])),
      draftable: new Set(STOCKS.filter(() => chance(0.95))), eligibility, heldEligibility: eligibility,
    },
  };
}

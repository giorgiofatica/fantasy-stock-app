// claims-run's resolver: who gets what at the open. PURE (no DB, no network, no clock):
// the hermetic tests in plan.test.ts drive it directly.
//
// Plans: docs/plans/2026-10-08-trading-window-and-watchlist.md ("The run (9:30 ET)", "What can go
// wrong at the open") as changed by docs/plans/2026-11-18-stocks-tab.md part 3, and
// docs/plans/2026-12-18-claims-wait-at-regular-open-plan.md: a claim waits for a price, it never ends for
// the want of one.
//
// THE RULES IT APPLIES, and where each comes from:
//   * Order (point 9 of the plan's "Settled during the build", binding): a LIVE queue. Each time,
//     the manager nearest the front who still has a claim waiting has their FIRST claim processed
//     (managerClaimOrder: the manager's OWN order, claims.claim_order, set by dragging: plan point
//     10). A claim that FILLS sends that manager to the back AT ONCE, inside the run, so their next
//     claim is judged from the back; a failed, lost or void claim moves nobody. commit_claims_run
//     replays the same moves (won outcomes are passed in win order).
//   * One sale, two claims (point 10): a claim whose named sale was already used by an EARLIER claim
//     of the same manager that FILLED in this run is VOID (reason 'sale_used'): nothing bought, nothing
//     sold, the order unchanged, no notice. If the earlier claim did not fill, the sale is still theirs
//     and the later claim runs normally. commit_claims_run re-checks the fact before it writes a void.
//   * A contested stock goes to the first claimant in that walk whose claim can be FILLED. One whose
//     claim cannot be filled (no free slot at the open price, say) fails with its reason and the next
//     one in order may still win it: an invalid claim is skipped, as in fantasy waivers. Everyone
//     after the winner LOSES, told who won (outcome.winner_user_id) and why (reason 'waiver_order'):
//     a manager is told they lost only to someone who actually got the stock.
//   * Every trade is decided by the buy path's own code: decideTrade (record-trade/commit.ts) over
//     _shared/draft-validation.ts, on a SIMULATED ledger that carries every step planned so far, so a
//     manager's second claim sees their first. That includes the not_draftable test the buy applies
//     (refusesAsNotDraftable): a claim fails as not tradable exactly when a buy would be refused.
//   * A claim funded by a sale plans the sale first, then the buy on the ledger with the sale in it,
//     naming that sale as the buy's proceeds (fixed_notional). If either is refused, NEITHER is
//     planned: the sale never happens without its buy.
//   * Prices are the pass's (run.ts), rounded to cents ONCE, as record-trade rounds a fill
//     (trades.price is NUMERIC(10,2)). In the 9:30 opening a missing price first holds the whole league
//     for a few minutes (onMissingPrice 'defer'). After that, and in every other pass, only THAT claim
//     waits and the rest proceed. A failed read waits too; never a guess.
//   * WHO WAITS (plan section 2.4), one reason each, tested in this order: 'own_claim' (an earlier claim
//     of the same manager waits, and this one is not shown to leave it what it may need: own-claims.ts),
//     'claim_ahead' (a manager ahead claimed the same stock and that claim waits for a price), 'price'
//     (one of its two stocks has none). Only 'price' keeps live buyers and managers behind off a stock.
//   * ENDINGS COME BEFORE REASONS: refused by the league, void, lost, and the three endings no price can
//     change (ENDS_AT_ANY_PRICE), even with no price and even behind a waiting claim. And, with no
//     earlier claim of the manager waiting, three more: a stock no free slot takes, at its price or, with
//     none yet, because every free slot is of another category; and for a claim with no sale, a full
//     roster or no money in line (NO_SALE_ENDS).
//   * The league gate (draft done, season not over by flag or by date: record-trade/gate.ts) fails
//     every due claim with that reason.
// Placeholder ids ('ref:<n>') stand for the rows the plan will insert; commit_claims_run maps them
// to the real ids as it inserts, so each step's compare-and-swap sees the steps before it.
import {
  decideTrade,
  type DraftRow,
  type Expectation,
  expectationFor,
  type LeagueRow,
  type LedgerState,
  type SlotBody,
  type SlotRow,
  slotBody,
  slotsFromRows,
} from '../record-trade/commit.ts';
import { type TradeRow } from '../_shared/draft-validation.ts';
import { tradeRefusalReason } from '../record-trade/gate.ts';
import type { PriceFact, WaitDetail } from './current-price.ts';
import { onOwnEarlierClaimsWaiting } from './own-claims.ts';
import type { Pass, PriceRule } from './price-rule.ts';

/** How long after the 9:30 open the whole league waits for a missing opening price. */
export const PRICE_WAIT_MS = 3 * 60_000;
/** The hold on live trading lifts this long after the open (claims_hold_active, SQL). */
export const HOLD_MS = 10 * 60_000;

/**
 * WHICH OF A MANAGER'S CLAIMS GOES FIRST, in ONE place: a comparator over one manager's claims
 * (the run only ever compares claims of the same manager with it). The manager's own order
 * (claims.claim_order, 1 = first: Giorgio, 2026-11-23, "I should get to reorder them to whatever I
 * choose to be my top priority"). claim_order is unique per manager among pending claims (a database
 * constraint), so the placed time and the id only break a tie that cannot occur.
 */
export function managerClaimOrder(a: ClaimRow, b: ClaimRow): number {
  return (a.claim_order - b.claim_order) ||
    (a.placed_at < b.placed_at ? -1 : a.placed_at > b.placed_at ? 1 : 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/**
 * What a missing price does. 'defer': the whole league waits for its opening price, so nothing is
 * committed yet. Only in the 9:30 opening, for PRICE_WAIT_MS (the hold's length if the READ failed).
 * 'wait': that claim waits, and the rest of the league is processed now.
 */
export function onMissingPrice(a: { pass: Pass; rule: PriceRule; nowMs: number; openMs: number; requestFailed: boolean }): 'defer' | 'wait' {
  if (a.pass !== 'open' || a.rule !== 'opening_print') return 'wait';
  return a.nowMs < a.openMs + (a.requestFailed ? HOLD_MS : PRICE_WAIT_MS) ? 'defer' : 'wait';
}

/**
 * The endings no price can change: the sale stock is not held, the stock left the league's list, someone
 * owns it. A claim with no price is tried at a stand-in price for these (and for the ones planLeague adds
 * when no earlier claim of the manager waits); any other answer at a stand-in price is ignored, and the
 * stand-in is never written anywhere.
 */
const ENDS_AT_ANY_PRICE = { sell: ['not_owned'], buy: ['not_draftable', 'symbol_owned'] };
/** Of a claim with NO sale: no place on the roster; in Equal stakes, no unspent sale and no never-filled slot. */
const NO_SALE_ENDS = ['roster_full', 'no_proceeds'];
const STAND_IN_PRICE = 1;

export interface ClaimRow {
  id: string;
  user_id: string;
  symbol: string;
  sell_symbol: string | null;
  funded_by: 'sale' | 'cash';
  run_date: string; // YYYY-MM-DD (the session it was placed for)
  placed_at: string;
  /** The claim's place in its manager's own list, 1..5 (claims.claim_order). */
  claim_order: number;
  /** 'waiting': a pass of this day left it waiting. Absent from a claims_run_state before 20270103000000. */
  stage?: 'queued' | 'waiting';
  waiting_since?: string | null;
}

export interface OrderRow {
  user_id: string;
  position: number;
}

export interface PlanInput {
  /** The trading day. Every claim given is due: one left on an earlier day by a failed move is not ended for it. */
  runDate: string;
  /** Absent: the open pass. */
  pass?: Pass;
  /** Which rule priced `prices` (price-rule.ts). Absent: the opening print. */
  rule?: PriceRule;
  /** The window's opening instant. */
  sessionOpenMs: number;
  nowMs: number;
  league: LeagueRow;
  /** The season's end by date (gate.ts seasonEndFromMatchups), or null. */
  seasonEnd: Date | null;
  picks: DraftRow[];
  trades: TradeRow[];
  slots: SlotRow[];
  claims: ClaimRow[];
  order: OrderRow[];
  /** symbol -> the pass's price (unrounded). A symbol absent here has no price. */
  prices: Map<string, number>;
  /** symbol -> where its price came from, recorded on a fill. */
  facts?: Map<string, PriceFact>;
  /** Symbols whose price REQUEST failed (not "no price"): they wait longer (onMissingPrice). */
  fetchFailed?: Set<string>;
  /** symbols.last_price of the claimed stocks, in a budget league: own-claims.ts's one margin. Never a fill's price. */
  savedPrices?: ReadonlyMap<string, number>;
  /** symbols.is_draftable for every claimed symbol (absent or false = not draftable). */
  draftable: Set<string>;
  /** Category eligibility per claimed symbol (category-slot leagues; else empty). */
  eligibility: Map<string, Set<string>>;
  /** Category eligibility of the claimants' unattributed held symbols (see userSlotOccupancy). */
  heldEligibility?: Map<string, Set<string>>;
  /** Failures the commit forced on specific claims (a claim-specific refusal under the lock). */
  forced?: Map<string, string>;
  /** A league-wide refusal the commit returned (season_completed, ...): every due claim fails with it. */
  forcedLeague?: string | null;
}

export interface CommitStep {
  ref: string;
  claim_id: string;
  action: 'sell' | 'buy';
  quantity: number;
  price: number;
  total_value: number;
  funded_by: string | null;
  slot_id: string | null;
  seen_trade_ids: string[];
  seen_draft_ids: string[];
  rules: Record<string, unknown> | null;
  slots: SlotRow[] | null;
}

export type WaitReason = 'price' | 'claim_ahead' | 'own_claim';

export interface CommitOutcome {
  claim_id: string;
  status: 'won' | 'lost' | 'failed' | 'void' | 'wait';
  reason: string | null;
  /** 'wait' only: claims.wait_reason. */
  why?: WaitReason;
  detail: Record<string, unknown>;
}

export interface CommitPlan {
  /** run.ts adds these three. `pass`: absent is the open pass. A wait pass must say the other two: were its
   *  reads bad, and what is left for the next pass. */
  pass?: Pass;
  bad_pass?: boolean;
  wait_detail?: WaitDetail;
  claim_ids: string[];
  /** Every pending claim's place in its manager's order as read: commit_claims_run compares it exactly. */
  claim_orders: Record<string, number>;
  order: OrderRow[];
  steps: CommitStep[];
  outcomes: CommitOutcome[];
}

export type PlanResult =
  | { kind: 'plan'; plan: CommitPlan }
  | { kind: 'defer'; missing: string[] };

const round2 = (n: number) => Math.round(n * 100) / 100;

/** A refusal's game reason, from decideTrade's 200 reply body. */
function reasonOf(body: Record<string, unknown>): string {
  return typeof body.reason === 'string' ? body.reason : 'unhandled';
}

/** What simulateClaim reads besides the claim, the ledger and the prices: PlanInput's own fields. */
export type SimContext =
  & Pick<PlanInput, 'league' | 'picks' | 'slots' | 'draftable' | 'eligibility' | 'heldEligibility'>
  & { /** created_at of the rows it stands in for. */ createdAt: string };

export type SimResult =
  /** The sale (if the claim names one), then the buy; and the ledger with both in it. */
  | { ok: true; steps: CommitStep[]; trades: TradeRow[]; refN: number }
  /** The buy path's own refusal of one leg. Neither leg happens. */
  | { ok: false; leg: 'sell' | 'buy'; reason: string; detail: Record<string, unknown>; refN: number };

/**
 * One claim tried on one ledger at the given prices: its sale, then its buy, each decided by the buy
 * path's own code (decideTrade). PURE: `trades` is not changed. The stand-in rows are named
 * 'ref:<n>', counting on from `refN`; the last number used comes back (a sale whose buy is then
 * refused uses one).
 */
export function simulateClaim(
  ctx: SimContext, c: ClaimRow, trades: TradeRow[], prices: ReadonlyMap<string, number>, refN = 0,
): SimResult {
  const stateWith = (t: TradeRow[], buy: boolean): LedgerState => ({
    league: ctx.league,
    picks: ctx.picks,
    trades: t,
    slots: buy ? ctx.slots : null,
    eligibleCategories: buy ? (ctx.eligibility.get(c.symbol) ?? new Set()) : new Set(),
    heldEligibility: ctx.heldEligibility,
  });
  const steps: CommitStep[] = [];
  let working = trades;
  let saleRef: string | undefined;

  if (c.sell_symbol) {
    const price = round2(Number(prices.get(c.sell_symbol)));
    const state = stateWith(working, false);
    const d = decideTrade({ action: 'sell', userId: c.user_id, symbol: c.sell_symbol, price, isDraftable: true }, state);
    if (!d.ok) return { ok: false, leg: 'sell', reason: reasonOf(d.reply.body), detail: { sell_symbol: c.sell_symbol }, refN };
    saleRef = `ref:${++refN}`;
    const exp: Expectation = expectationFor(state);
    const total = round2(price * d.value.quantity);
    steps.push({
      ref: saleRef, claim_id: c.id, action: 'sell', quantity: d.value.quantity, price,
      total_value: total, funded_by: null, slot_id: null,
      seen_trade_ids: exp.seenTradeIds, seen_draft_ids: exp.seenDraftIds, rules: null, slots: null,
    });
    working = [...working, {
      id: saleRef, user_id: c.user_id, symbol: c.sell_symbol, action: 'sell', quantity: d.value.quantity,
      price, total_value: total, created_at: ctx.createdAt, funded_by_trade_id: null, slot_id: null,
    }];
  }

  const price = round2(Number(prices.get(c.symbol)));
  const state = stateWith(working, true);
  const d = decideTrade({
    action: 'buy', userId: c.user_id, symbol: c.symbol, price,
    isDraftable: ctx.draftable.has(c.symbol),
    // fixed_notional: the buy reinvests THIS claim's sale. Other stake modes ignore it.
    soldTradeId: saleRef,
  }, state);
  if (!d.ok) {
    const body = d.reply.body;
    const detail: Record<string, unknown> = { price };
    if (Array.isArray(body.open_slots)) detail.open_slots = body.open_slots;
    return { ok: false, leg: 'buy', reason: reasonOf(body), detail, refN };
  }
  const buyRef = `ref:${++refN}`;
  const exp = expectationFor(state);
  const total = round2(price * d.value.quantity);
  steps.push({
    ref: buyRef, claim_id: c.id, action: 'buy', quantity: d.value.quantity, price,
    total_value: total, funded_by: d.value.fundedByTradeId, slot_id: d.value.slotId,
    seen_trade_ids: exp.seenTradeIds, seen_draft_ids: exp.seenDraftIds, rules: exp.rules, slots: exp.slots,
  });
  return {
    ok: true,
    steps,
    refN,
    trades: [...working, {
      id: buyRef, user_id: c.user_id, symbol: c.symbol, action: 'buy', quantity: d.value.quantity,
      price, total_value: total, created_at: ctx.createdAt,
      funded_by_trade_id: d.value.fundedByTradeId, slot_id: d.value.slotId,
    }],
  };
}

export function planLeague(input: PlanInput): PlanResult {
  const pass = input.pass ?? 'open', rule = input.rule ?? 'opening_print';
  const forced = input.forced ?? new Map<string, string>();

  // The league gate, once (the same refusal record-trade gives a live trade).
  const leagueRefusal = input.forcedLeague ??
    tradeRefusalReason(input.league, input.seasonEnd, new Date(input.nowMs));

  const priced = (s: string) => Number(input.prices.get(s)) > 0 && Math.round(Number(input.prices.get(s)) * 100) > 0;
  const unpricedLegs = (c: ClaimRow) => [c.symbol, c.sell_symbol].filter((s): s is string => s !== null && !priced(s));
  if (!leagueRefusal) {
    const missing = new Set<string>();
    for (const c of input.claims) {
      if (forced.has(c.id)) continue;
      for (const s of unpricedLegs(c)) {
        const requestFailed = input.fetchFailed?.has(s) ?? false;
        if (onMissingPrice({ pass, rule, nowMs: input.nowMs, openMs: input.sessionOpenMs, requestFailed }) === 'defer') missing.add(s);
      }
    }
    if (missing.size > 0) return { kind: 'defer', missing: [...missing].sort() };
  }

  // THE ROLLING ORDER (plan part 3, "Settled during the build" point 9, binding): a live queue,
  // front first. Each time, the manager nearest the front who still has a claim to process has the
  // first claim in their own order processed (managerClaimOrder); a claim that FILLS sends them to the
  // back AT ONCE, so their next claim is judged from the back. A claim that fails, loses or waits moves
  // nobody. A claimant missing from the order (never expected: the run heals the order first) queues
  // behind it, by id.
  const queue: string[] = [...input.order].sort((a, b) => a.position - b.position).map((o) => o.user_id);
  for (const u of [...new Set(input.claims.map((c) => c.user_id))].sort()) if (!queue.includes(u)) queue.push(u);
  const toProcess = new Map<string, ClaimRow[]>();
  for (const c of [...input.claims].sort(managerClaimOrder)) {
    const list = toProcess.get(c.user_id);
    if (list) list.push(c);
    else toProcess.set(c.user_id, [c]);
  }
  const nextClaim = (): ClaimRow | undefined => {
    for (const u of queue) {
      const list = toProcess.get(u);
      if (list && list.length > 0) return list.shift();
    }
    return undefined;
  };
  /** 1-based place in the order at this moment of the run. */
  const placeOf = (u: string) => queue.indexOf(u) + 1;
  const toBack = (u: string) => {
    queue.splice(queue.indexOf(u), 1);
    queue.push(u);
  };

  const steps: CommitStep[] = [];
  /** In win order: commit_claims_run moves winners to the back in the order it is given. */
  const won: CommitOutcome[] = [];
  const others: CommitOutcome[] = [];
  const wonBy = new Map<string, string>(); // symbol -> winning user
  /** user -> (named sale -> the claim that FILLED with it in this run): point 10's void rule. */
  const salesUsed = new Map<string, Map<string, string>>();
  /** The claims this pass has left waiting so far, each with its outcome in `others`. */
  let waiting: Array<{ claim: ClaimRow; outcome: CommitOutcome }> = [];
  let trades: TradeRow[] = [...input.trades];
  const simCtx: SimContext = { ...input, createdAt: new Date(input.nowMs).toISOString() };
  let refN = 0;

  const fail = (c: ClaimRow, reason: string, detail: Record<string, unknown> = {}) =>
    others.push({ claim_id: c.id, status: 'failed', reason, detail });
  const lost = (c: ClaimRow, winner: string): CommitOutcome =>
    ({ claim_id: c.id, status: 'lost', reason: 'waiver_order', detail: { winner_user_id: winner, position: placeOf(c.user_id) } });
  const wait = (c: ClaimRow, why: WaitReason) => {
    const outcome: CommitOutcome = { claim_id: c.id, status: 'wait', reason: null, why, detail: {} };
    others.push(outcome);
    waiting.push({ claim: c, outcome });
  };
  /** A manager ahead, at this moment of the queue, claimed the same stock and waits for a price. */
  const contestedByWaiting = (c: ClaimRow) =>
    waiting.some((w) => w.claim.symbol === c.symbol && w.outcome.why === 'price' && placeOf(w.claim.user_id) < placeOf(c.user_id));
  /** Where a fill's prices came from, so it can be checked against the supplier's history later. */
  const facts = (c: ClaimRow): Record<string, unknown> => {
    const of = (s: string | null, source: string, at: string) => {
      const f = s === null ? undefined : input.facts?.get(s);
      return f ? { [source]: f.source, [at]: f.atMs === null ? null : new Date(f.atMs).toISOString() } : {};
    };
    return { ...of(c.symbol, 'price_source', 'priced_at'), ...of(c.sell_symbol, 'sell_price_source', 'sell_priced_at') };
  };

  for (let c = nextClaim(); c !== undefined; c = nextClaim()) {
    if (leagueRefusal) {
      fail(c, leagueRefusal);
      continue;
    }
    if (forced.has(c.id)) {
      fail(c, forced.get(c.id)!);
      continue;
    }
    const usedBy = c.sell_symbol ? salesUsed.get(c.user_id)?.get(c.sell_symbol) : undefined;
    if (usedBy !== undefined) {
      // VOID: an earlier claim of this manager filled with this same sale. Nothing is bought or sold,
      // the order does not move, and nothing is told (only a fill notifies).
      others.push({ claim_id: c.id, status: 'void', reason: 'sale_used', detail: { sell_symbol: c.sell_symbol, used_by_claim_id: usedBy } });
      continue;
    }
    const winner = wonBy.get(c.symbol);
    if (winner !== undefined) {
      others.push(lost(c, winner));
      continue;
    }

    const unpriced = unpricedLegs(c);
    const prices = unpriced.length === 0 ? input.prices : new Map([...input.prices, ...unpriced.map((s) => [s, STAND_IN_PRICE] as const)]);
    const sim = simulateClaim(simCtx, c, trades, prices, refN);
    const earlier = waiting.filter((w) => w.claim.user_id === c.user_id).map((w) => w.claim);
    // No price could change these, so the claim ends now: waiting, it would keep the whole league off the
    // stock at no cost to its manager. With an earlier claim waiting, that claim's sale may still make room.
    // The slot is judged from the BUY's price, before the money, and with the sale's slot free. With no price
    // for the buy, only its category can rule out every free slot (open_slots: all of them).
    const wrongCategory = (open: unknown) => {
      const mine = input.eligibility.get(c.symbol);
      return Array.isArray(open) && open.every((s: SlotBody) => s.category_id !== null && mine !== undefined && !mine.has(s.category_id));
    };
    const endsAlone = (reason: string, detail: Record<string, unknown>) =>
      reason === 'no_eligible_slot' ? priced(c.symbol) || wrongCategory(detail.open_slots) : c.sell_symbol === null && NO_SALE_ENDS.includes(reason);
    if (!sim.ok && (ENDS_AT_ANY_PRICE[sim.leg].includes(sim.reason) || (earlier.length === 0 && endsAlone(sim.reason, sim.detail)))) {
      const { price: _standIn, ...unpricedDetail } = sim.detail;
      fail(c, sim.reason, priced(c.symbol) ? sim.detail : unpricedDetail);
      refN = sim.refN;
      continue;
    }

    if (earlier.length > 0) {
      const after = sim.ok && unpriced.length === 0 ? { ...simCtx, trades: sim.trades } : null;
      if (onOwnEarlierClaimsWaiting(c, earlier, { ...simCtx, trades }, after, input.savedPrices ?? new Map()) === 'wait') {
        wait(c, 'own_claim');
        continue;
      }
    }
    if (contestedByWaiting(c)) {
      wait(c, 'claim_ahead');
      continue;
    }
    if (unpriced.length > 0) {
      wait(c, 'price');
      continue;
    }

    refN = sim.refN;
    if (!sim.ok) {
      fail(c, sim.reason, sim.detail);
      continue;
    }
    steps.push(...sim.steps);
    trades = sim.trades;
    wonBy.set(c.symbol, c.user_id);
    if (c.sell_symbol) {
      const used = salesUsed.get(c.user_id) ?? new Map<string, string>();
      used.set(c.sell_symbol, c.id);
      salesUsed.set(c.user_id, used);
    }
    const slotId = sim.steps[sim.steps.length - 1].slot_id;
    const slot = slotId ? slotsFromRows(input.slots).find((s) => s.id === slotId) : undefined;
    won.push({
      claim_id: c.id, status: 'won', reason: null,
      detail: { position: placeOf(c.user_id), ...(slot ? { slot: slotBody(slot) } : {}), ...facts(c) },
    });
    toBack(c.user_id); // the moment the claim fills (point 9)
    // A claim already left waiting for this same stock has lost it, now.
    for (const w of waiting.filter((w) => w.claim.symbol === c.symbol)) {
      delete w.outcome.why;
      Object.assign(w.outcome, lost(w.claim, c.user_id));
    }
    waiting = waiting.filter((w) => w.claim.symbol !== c.symbol);
  }

  return {
    kind: 'plan',
    plan: {
      claim_ids: input.claims.map((c) => c.id).sort(),
      claim_orders: Object.fromEntries(input.claims.map((c) => [c.id, c.claim_order])),
      order: [...input.order].sort((a, b) => a.position - b.position),
      steps,
      outcomes: [...won, ...others],
    },
  };
}

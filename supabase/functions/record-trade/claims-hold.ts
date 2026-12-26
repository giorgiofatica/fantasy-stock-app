// The hold on live trading while a league's claims are being processed (Stocks tab part 3,
// workstream 6; docs/plans/2026-10-08-trading-window-and-watchlist.md, "The hold on live trading").
//
// A buy or a sell is refused with { ok:false, reason:'claims_processing' } (200, retryable, like
// trade_conflict) while public.claims_hold_active(league) is true: the market is open, it is less
// than 10 minutes since the session opened, the league has claims due today, and the claims run has
// not committed the league yet (20261211000000). This closes the race between a live buyer at
// 9:30:01 and the run. It is per league: a league with no claims is never held.
//
// SINCE "claims wait for a price" (docs/plans/2026-12-18-claims-wait-at-regular-open-plan.md,
// section 4) one RPC, public.claims_trade_hold, answers both that league hold and the per-stock
// block behind it, as {hold, waiting: 'buy' | 'sale' | null}:
//   - hold: the league hold above -> claims_processing. It answers first: hold true holds
//     whatever `waiting` says, malformed included;
//   - waiting 'buy': the stock to buy is claimed and that claim waits for a price -> the reply a
//     stock with no live price gets (live-price.ts), so it says nothing about any claim.
//     last_trade_at is null: no price is read here;
//   - waiting 'sale': the stock to sell is the sale of the caller's own waiting claim ->
//     claim_locked, the reason cancel_claim gives for that claim.
// A swap is asked about both legs in the one call.
//
// FAIL-OPEN, BY TIME AND ON ERROR. The league hold lifts by itself at open + 10 minutes (in SQL), so
// a dead claims job can never close a league's trading. A failed read of the rule also lets the
// trade through (logged): refusing would let a database blip, or a deploy that reached record-trade
// before the migration, stop every trade in every league, which the plan rules out ("a dead claims
// job must never close a league's trading"). A trade that slips through is not unsafe: the run's
// commit compares the ledger it planned on (record_trade_atomic's CAS), re-plans, and fails only the
// claims that trade made impossible.
// The preview is never held (it writes nothing).

export const CLAIMS_PROCESSING = { ok: false, reason: 'claims_processing' } as const;

export const CLAIM_LOCKED = { ok: false, reason: 'claim_locked' } as const;

export type HoldRefusal =
  | typeof CLAIMS_PROCESSING
  | typeof CLAIM_LOCKED
  | { ok: false; reason: 'no_live_price'; symbol: string; last_trade_at: null };

export interface HeldTrade {
  leagueId: string;
  userId: string;
  action: 'buy' | 'sell' | 'swap';
  /** The request's `symbol`: the stock to sell for a sell, else the stock to buy. */
  symbol: string;
  /** A swap's stock to sell. */
  sellSymbol?: string;
}

export async function claimsHoldRefusal(
  // deno-lint-ignore no-explicit-any
  admin: any,
  trade: HeldTrade,
  logError: (...args: unknown[]) => void = (...a) => console.error(...a),
): Promise<HoldRefusal | null> {
  const buy = trade.action === 'sell' ? null : trade.symbol;
  const sell = trade.action === 'sell' ? trade.symbol : trade.sellSymbol ?? null;
  try {
    const { data, error } = await admin.rpc('claims_trade_hold', {
      p_league_id: trade.leagueId,
      p_user_id: trade.userId,
      p_buy_symbol: buy,
      p_sell_symbol: sell,
    });
    const hold = data?.hold;
    const waiting = data?.waiting;
    const failed = () => {
      logError('record-trade: claims hold read failed; not holding', (error as { code?: string } | null)?.code ?? typeof data);
      return null;
    };
    if (error || typeof hold !== 'boolean') return failed();
    // Before `waiting` is looked at: a malformed one never throws away a true league hold.
    if (hold) return CLAIMS_PROCESSING;
    if (waiting === 'sale') return CLAIM_LOCKED;
    if (waiting === 'buy' && buy !== null) return { ok: false, reason: 'no_live_price', symbol: buy, last_trade_at: null };
    // Anything else but null is a wrong shape, a 'buy' answer to a trade that buys nothing included.
    if (waiting !== null) return failed();
    return null;
  } catch (_e) {
    logError('record-trade: claims hold read threw; not holding');
    return null;
  }
}

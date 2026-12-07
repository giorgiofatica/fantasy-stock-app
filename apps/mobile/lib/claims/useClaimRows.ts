/**
 * useClaimRows: what a Stocks tab row (and the stock sheet) needs to know about claims: whether the "+" is a claim right now, and the
 * "Claimed · fills ..." line for a stock YOU have a claim on. Claims are blind: the list holds only the caller's own (RLS).
 */
import { useDeviceTimeZone } from '../time/useDeviceTimeZone';
import { useLeagueContext } from '@/lib/LeagueContext';
import { MATCHUP_FIXTURE_VARIANT, PORTFOLIO_STAKE_VARIANT, SEAM_ON } from '@/lib/game/devSeam';
import { SEAM_MARKET_CLOSED } from '@/lib/game/seamCalls';
import { seamPortfolioLeague } from '@/lib/money/portfolioSeam';
import { decideTradeGate } from '@/lib/money/tradeGate';
import { serverNow } from '@/lib/market/marketWatch';
import { getSeasonPhase, isSeasonOver } from '@/lib/weekStatus';

import { claimOn, claimedLine, type ClaimMarket } from './claims';
import { isClaimTime, type ClaimMode } from './composer';
import { SEAM_NEXT_OPEN_AT, SEAM_RUN_DATE } from './seamClaims';
import { useClaimMode, useClaims, type UseClaims } from './useClaims';

export interface ClaimRows {
  /** The "+" is a claim (rust): the market is closed and this league can claim now. */
  time: boolean;
  mode: ClaimMode;
  nextOpenAt: string | null;
  /** The market row as the claim lines read it (which instant opens which trading day). */
  market: ClaimMarket | null;
  /** "Claimed · fills Mon 6:30 AM PT" (the phone's zone) for your pending claim on this stock, else null. */
  lineFor: (symbol: string) => string | null;
  claims: UseClaims;
}

export function useClaimRows(): ClaimRows {
  const zone = useDeviceTimeZone(); // "Claimed · fills Mon 6:30 AM PT": the phone's zone (plan 2026-11-10-local-time-zone)
  const { activeLeague, marketCalendar, market } = useLeagueContext();
  const leagueId = activeLeague?.id ?? null;
  const claims = useClaims(leagueId);
  // The capture seam's league plays Portfolio's stake mode, as the stock sheet does.
  const stakeMode = SEAM_ON ? seamPortfolioLeague(PORTFOLIO_STAKE_VARIANT, MATCHUP_FIXTURE_VARIANT).stake_mode : activeLeague?.stake_mode;
  const mode = useClaimMode(leagueId, stakeMode);
  const claimMarket: ClaimMarket | null = SEAM_ON && SEAM_MARKET_CLOSED ? { next_open_at: SEAM_NEXT_OPEN_AT, next_trading_day: SEAM_RUN_DATE } : market;
  const nextOpenAt = claimMarket?.next_open_at ?? null;
  const now = serverNow(market);
  const phase = activeLeague ? getSeasonPhase(activeLeague, now, marketCalendar) : null;
  // The trade gate's own reading: unknown hours, or a "closed" row whose next open has passed (stale), is never claim time.
  // The gate moves the time it is given onto the server's clock itself, so it gets the phone's: `now` would count the offset twice.
  const gate = decideTradeGate(new Date(), market);
  const time = isClaimTime({
    marketClosed: SEAM_ON && SEAM_MARKET_CLOSED ? true : !gate.open && gate.reason === 'closed' && !gate.stale,
    seasonOver: isSeasonOver(activeLeague, now, marketCalendar),
    preDraft: phase === 'pre_draft' || phase === 'drafting',
    mode,
    nextOpenAt,
  });
  const lineFor = (symbol: string) => {
    const claim = claimOn(claims.state.claims, symbol);
    return claim ? claimedLine(claim, marketCalendar, claimMarket, zone) : null;
  };
  return { time, mode, nextOpenAt, market: claimMarket, lineFor, claims };
}

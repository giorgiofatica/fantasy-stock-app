/**
 * useClaimRows: what a Stocks tab row (and the stock sheet) needs to know about claims: whether the "+" is a claim right now, and the
 * "Claimed · fills ..." line for a stock YOU have a claim on. Claims are blind: the list holds only the caller's own (RLS).
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { useDeviceTimeZone } from '../time/useDeviceTimeZone';
import { useLeagueContext } from '@/lib/LeagueContext';
import { MATCHUP_FIXTURE_VARIANT, PORTFOLIO_STAKE_VARIANT, SEAM_ON } from '@/lib/game/devSeam';
import { SEAM_MARKET_CLOSED } from '@/lib/game/seamCalls';
import { HOME_FIXTURE } from '@/lib/home/devFixture';
import { seamPortfolioLeague } from '@/lib/money/portfolioSeam';
import { seamMarketClosed, standInClosed } from '@/lib/money/swapStandIn';
import { decideTradeGate } from '@/lib/money/tradeGate';
import { serverNow } from '@/lib/market/marketWatch';
import { getSeasonPhase, isSeasonOver } from '@/lib/weekStatus';

import { claimOn, claimedLine, type ClaimMarket } from './claims';
import { onForeground, redrawDelay } from './claimWatch';
import { claimMode, isClaimTime, type ClaimMode } from './composer';
import { SEAM_NEXT_OPEN_AT, SEAM_RUN_DATE } from './seamClaims';
import { useClaims, useSlotRules, type UseClaims } from './useClaims';

export interface ClaimRows {
  /** The "+" is a claim (rust): the market is closed and this league can claim now. */
  time: boolean;
  mode: ClaimMode;
  /** A slot asks for a category, so a row's category decides what fits (2026-12-12). */
  categorySlots: boolean;
  /** The slot rules have been read (or failed to): only then is an 'unknown' mode final. */
  modeRead: boolean;
  nextOpenAt: string | null;
  /** The market row as the claim lines read it (which instant opens which trading day). */
  market: ClaimMarket | null;
  /** The server's clock at this render; drawn again at each pending claim's opening, and on return to the app. */
  now: Date;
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
  const slots = useSlotRules(leagueId);
  const mode = claimMode(stakeMode, slots ?? null);
  const modeRead = slots !== undefined;
  const categorySlots = slots?.some((s) => s.categoryId !== null) ?? false;
  // The seam reads the market the stock sheet reads (never the real clock); a stand-in market_closed refusal closes it too.
  const closedByRefusal = useSyncExternalStore(standInClosed.subscribe, standInClosed.get);
  const seamClosed = SEAM_ON ? seamMarketClosed({ knob: SEAM_MARKET_CLOSED, homeFixture: HOME_FIXTURE, closedByRefusal }) : false;
  const claimMarket: ClaimMarket | null = SEAM_ON && seamClosed ? { next_open_at: SEAM_NEXT_OPEN_AT, next_trading_day: SEAM_RUN_DATE } : market;
  const nextOpenAt = claimMarket?.next_open_at ?? null;
  // The phone's clock for the trade gate, which moves it onto the server's clock itself, once. The season checks take the server's
  // clock directly, as the league switcher does (never the gate's input: it would count the offset twice).
  const now = new Date();
  const seasonNow = serverNow(market, now);
  const phase = activeLeague ? getSeasonPhase(activeLeague, seasonNow, marketCalendar) : null;
  // The trade gate's own reading: unknown hours, or a "closed" row whose next open has passed (stale), is never claim time.
  const gate = decideTradeGate(now, market);
  const time = isClaimTime({
    marketClosed: SEAM_ON ? seamMarketClosed({ knob: SEAM_MARKET_CLOSED, homeFixture: HOME_FIXTURE, closedByRefusal }) : !gate.open && gate.reason === 'closed' && !gate.stale,
    seasonOver: isSeasonOver(activeLeague, seasonNow, marketCalendar),
    preDraft: phase === 'pre_draft' || phase === 'drafting',
    mode,
    nextOpenAt,
  });
  // A claim's time changes, and its drag and swipe stop, as the clock passes an opening with the screen up: no read announces it.
  const [tick, setTick] = useState(0);
  const delay = redrawDelay(claims.state.claims, marketCalendar, claimMarket, seasonNow);
  useEffect(() => {
    if (delay === null) return;
    const id = setTimeout(() => setTick((n) => n + 1), delay);
    return () => clearTimeout(id);
  }, [delay, tick]);
  useEffect(() => onForeground(AppState, () => setTick((n) => n + 1)), []);
  const lineFor = (symbol: string) => {
    const claim = claimOn(claims.state.claims, symbol);
    return claim ? claimedLine(claim, marketCalendar, claimMarket, zone, seasonNow) : null;
  };
  return { time, mode, modeRead, categorySlots, nextOpenAt, market: claimMarket, now: seasonNow, lineFor, claims };
}

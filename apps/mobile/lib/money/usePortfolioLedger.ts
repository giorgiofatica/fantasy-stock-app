/**
 * usePortfolioLedger: the league's get_portfolio_ledger, loaded once per league and shared by the
 * stock sheet, Portfolio, Search, Trade history and the roster (3e), until a trade invalidates it
 * (invalidatePortfolioLedger, from useTradeSubmit); then every mounted hook reloads (ledgerCache.ts).
 * Failures are never cached, so a retry really retries. A malformed response
 * is refused (see portfolioLedger.parsePortfolioLedger).
 */
import { reloadFailsAfterSwap, standInOwned, standInSold, withOwner, withoutSold } from './swapStandIn';
import { useCallback, useEffect, useState } from 'react';

import { supabase } from '@/lib/supabase';

import { createLedgerCache } from './ledgerCache';
import { parsePortfolioLedger, type PortfolioLedger } from './portfolioLedger';
import { MONEY_FIXTURE, MONEY_FIXTURE_CONFIG } from './devFixture';
import { buildStressMarket } from './stressFixture';
import { CAPTURE_DELAY_MS, CAPTURE_DRAFT_TODAY, CAPTURE_FAIL, CAPTURE_TEAMS, MATCHUP_FIXTURE_VARIANT, SEAM_ON, SWAP_FIXTURE, captureFailsOnce } from '../game/devSeam';
import { SEAM_LEAGUE, SEAM_ME } from '../game/seamTables';
import { SEAM_DRAFT_TODAY_AT, seamPortfolioLedger } from './portfolioSeam';
import { HOME_FIXTURE } from '../home/devFixture';
import { askForOpen, askedAtForOpen, firstAskForOpen, ledgerSeesOpen, openLedgerState } from '../game/weekStartWaiting';

const ledgerCache = createLedgerCache<PortfolioLedger>(async (leagueId) => {
  const { data, error } = await supabase.rpc('get_portfolio_ledger', { p_league_id: leagueId });
  if (error) {
    console.warn('[ledger] get_portfolio_ledger failed', error.message);
    return null;
  }
  const parsed = parsePortfolioLedger(data);
  if (!parsed) {
    console.warn('[ledger] get_portfolio_ledger response refused (malformed)');
    return null;
  }
  return parsed;
});

/** A trade changed (or a refusal contradicted) this league's ledger: every screen reloads it. */
export function invalidatePortfolioLedger(leagueId: string): void {
  ledgerCache.invalidate(leagueId);
}

/**
 * Calls `listener` with the league id each time a league's ledger is invalidated: a fill (the server's picture changed) or a refusal
 * (ours was wrong), from useTradeSubmit. For lists that must re-read after a trade (the Stocks tab: a bought stock leaves the list, a
 * sold one reappears). Returns the unsubscribe. The same signal every mounted ledger hook reloads on (ledgerCache.ts).
 */
export function subscribePortfolioLedgerInvalidation(listener: (leagueId: string) => void): () => void {
  return ledgerCache.subscribe(listener);
}

/** Loads the ledger for a league, de-duplicated and cached on success. */
export function loadPortfolioLedger(leagueId: string): Promise<PortfolioLedger | null> {
  // DEV fixture: the stress ledger, no network (see devFixture.ts).
  // The game capture seam (EXPO_PUBLIC_GAME_SEAM): the Matchup fixture's league ledger, so the
  // stock sheet Sell opens from the player card is the real sheet over fixture data.
  if (SEAM_ON) {
    const ledger = reloadFailsAfterSwap(SWAP_FIXTURE, standInSold.size) ? null : CAPTURE_FAIL || captureFailsOnce('get_portfolio_ledger') ? null : withOwner(withoutSold(seamPortfolioLedger(MATCHUP_FIXTURE_VARIANT, HOME_FIXTURE, SEAM_ME, SEAM_LEAGUE.gianluigi, CAPTURE_DRAFT_TODAY ? SEAM_DRAFT_TODAY_AT : null, CAPTURE_TEAMS), SEAM_ME, standInSold), { user_id: SEAM_LEAGUE.paolo, display_name: 'Paolo M.' }, standInOwned);
    return CAPTURE_DELAY_MS > 0 ? new Promise((r) => setTimeout(() => r(ledger), CAPTURE_DELAY_MS)) : Promise.resolve(ledger);
  }
  if (MONEY_FIXTURE_CONFIG) {
    // The load_fail scenario is the LoadFailure state; every other scenario reads the stress ledger.
    return Promise.resolve(MONEY_FIXTURE_CONFIG.scenario === 'load_fail' ? null : buildStressMarket().ledger);
  }
  return ledgerCache.load(leagueId);
}

export interface PortfolioLedgerState {
  status: 'loading' | 'ready' | 'error';
  ledger: PortfolioLedger | null;
  /** True when this hook's load was a network read, not a cache hit. */
  fetchedNow: boolean;
  /** When this ledger was read (device clock, ms; a cache hit keeps its first read's time); null while
   * there is none. A fixture or capture ledger, which no clock can age, reads as read now. */
  readAt: number | null;
  /** Re-runs the load. Use it after an error (failures are never cached); a trade reloads by itself. */
  refresh: () => void;
}

export function usePortfolioLedger(leagueId: string | null): PortfolioLedgerState {
  const [state, setState] = useState<Omit<PortfolioLedgerState, 'refresh'> & { forLeague: string | null }>({ status: 'loading', ledger: null, fetchedNow: false, readAt: null, forLeague: leagueId });
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    if (!leagueId) {
      setState({ status: 'error', ledger: null, fetchedNow: false, readAt: null, forLeague: leagueId });
      return;
    }
    let cancelled = false;
    const wasCached = ledgerCache.has(leagueId);
    setState((prev) => {
      // Refresh in place: reloading the SAME league after a trade keeps showing what it had until
      // the fresh ledger lands, so Portfolio never flashes its skeleton behind a closing sheet.
      const keep = prev.forLeague === leagueId && prev.ledger !== null && prev.status === 'ready';
      return keep
        ? { ...prev, ledger: ledgerCache.peek(leagueId) ?? prev.ledger }
        : { status: 'loading', ledger: ledgerCache.peek(leagueId) ?? null, fetchedNow: false, readAt: null, forLeague: leagueId };
    });
    loadPortfolioLedger(leagueId).then((ledger) => {
      if (cancelled) return;
      setState({
        status: ledger ? 'ready' : 'error',
        ledger,
        fetchedNow: !wasCached,
        // A real read not cached (a trade invalidated it mid-flight, and it reloads) has no known time: null.
        readAt: ledger ? ledgerCache.readAt(leagueId) ?? (SEAM_ON || MONEY_FIXTURE_CONFIG ? Date.now() : null) : null,
        forLeague: leagueId,
      });
    });
    return () => {
      cancelled = true;
    };
    // `tick` re-runs the load: after an error, or when a trade invalidated this league.
  }, [leagueId, tick]);

  useEffect(() => {
    if (!leagueId) return;
    return ledgerCache.subscribe((id) => {
      if (id === leagueId) setTick((t) => t + 1);
    });
  }, [leagueId]);

  // The state belongs to the league it was loaded for: for the one render after the league id
  // changes (before the effect resets it), report loading, never the previous league's result
  // (a "didn't load" flashed at launch while the id arrived — W4 Portfolio capture).
  if (state.forLeague !== leagueId) return { status: 'loading', ledger: null, fetchedNow: false, readAt: null, refresh };
  return { status: state.status, ledger: state.ledger, fetchedNow: state.fetchedNow, readAt: state.readAt, refresh };
}

/** The (league, week open) pairs whose ledger has been re-read for the open this session. */
const askedForOpen = new Set<string>();
/** The same for the Matchup roster (useLedgerOpen), with when each was asked: its asks are made only after the open. */
const askedForRoster = new Map<string, number>();

/**
 * Whether the league ledger read at `readAt` can say what each manager held at the week's open
 * (weekStartWaiting.ledgerSeesOpen). When it cannot (read before the open, e.g. cached since last
 * week), the ledger is re-read ONCE for that open; every mounted ledger hook reloads with it.
 * Until the fresh one lands, false: nothing is marked as waiting on an old ledger.
 */
export function useLedgerSeesOpen(leagueId: string | null, readAt: number | null, weekStart: string | null): boolean {
  const sees = ledgerSeesOpen(readAt, weekStart);
  useEffect(() => {
    if (!leagueId || !weekStart || readAt == null || sees) return;
    if (firstAskForOpen(askedForOpen, leagueId, weekStart)) invalidatePortfolioLedger(leagueId);
  }, [leagueId, readAt, weekStart, sees]);
  return sees;
}

/**
 * The Matchup roster's read of the same (weekStartWaiting.openLedgerState): `sees` as above, and `pending` while a ledger read
 * before the open is being re-read for it (`openPassed`: the open has passed on the server's clock). Pending, the roster keeps its
 * loading placeholder: the opponent's waiting stocks are not known yet, and drawing without them shows a false "Empty" slot or a
 * missing row. A failed re-read is the ledger's own failed state ("Couldn't load this matchup", Try again), never an endless wait;
 * a phone clock behind the server's ends the wait once the re-read lands (askedAtMs).
 */
export function useLedgerOpen(leagueId: string | null, readAt: number | null, weekStart: string | null, openPassed: boolean): { sees: boolean; pending: boolean } {
  const state = openLedgerState(readAt, weekStart, { openPassed, askedAtMs: leagueId && weekStart ? askedAtForOpen(askedForRoster, leagueId, weekStart) : undefined });
  useEffect(() => {
    if (!leagueId || !weekStart || state !== 'stale') return;
    if (askForOpen(askedForRoster, leagueId, weekStart, Date.now())) invalidatePortfolioLedger(leagueId);
  }, [leagueId, weekStart, state]);
  return { sees: state === 'sees', pending: !!leagueId && state === 'stale' };
}

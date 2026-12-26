/**
 * useClaims: the app's one pending-claims store (claimsStore.ts) wired to the server, and the hooks the screens read it through.
 * Module-level, so Available, Watching, the Claims view and the stock sheet share ONE list per league.
 */
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

import { getLiveSession } from '../auth/liveSession';
import { invalidatePortfolioLedger } from '../money/usePortfolioLedger';
import { useAuth } from '../useAuth';
import { parseWaiverOrder, type WaiverRow } from './claims';
import { claimsIo, readSlotRules, readWaiverOrder } from './claimsApi';
import { claimMode, type ClaimMode, type SlotRule } from './composer';
import { createClaimsStore, type LeagueClaims, type PlaceOutcome } from './claimsStore';

/** A list that could not be read again after a write is tried once more after this long. */
const STALE_RETRY_MS = 3000;

// The list is the signed-in person's own, so the store follows the LIVE session (lib/auth/liveSession.ts: published the instant a session
// appears or ends): a different person on the same phone starts from nothing.
// A claim that filled changed what you hold: the ledger, and the lists that follow it, are read again as after a trade.
export const claimsStore = createClaimsStore(claimsIo, () => getLiveSession().userId, invalidatePortfolioLedger);

export interface UseClaims {
  state: LeagueClaims;
  reload: () => void;
  place: (symbol: string, sellSymbol: string | null) => Promise<PlaceOutcome | null>;
  cancel: (symbol: string) => Promise<boolean | null>;
  reorder: (symbols: string[]) => Promise<boolean | null>;
}

export function useClaims(leagueId: string | null): UseClaims {
  const state = useSyncExternalStore(claimsStore.subscribe, () => claimsStore.peek(leagueId), () => claimsStore.peek(leagueId));
  // The signed-in person is a dependency: when it changes, the previous person's list is already gone and this reads the new one's.
  const { user } = useAuth();
  const userId = user?.id ?? null;
  useEffect(() => {
    if (leagueId) void claimsStore.load(leagueId);
  }, [leagueId, userId]);
  // A write went in but the list could not be read again: try once more shortly, so the new claim does not stay invisible.
  const stale = state.stale;
  useEffect(() => {
    if (!leagueId || !stale) return;
    const id = setTimeout(() => void claimsStore.load(leagueId), STALE_RETRY_MS);
    return () => clearTimeout(id);
  }, [leagueId, stale]);
  const reload = useCallback(() => {
    if (leagueId) void claimsStore.load(leagueId, true);
  }, [leagueId]);
  const place = useCallback((symbol: string, sell: string | null) => (leagueId ? claimsStore.place(leagueId, symbol, sell) : Promise.resolve(null)), [leagueId]);
  const cancel = useCallback((symbol: string) => (leagueId ? claimsStore.cancel(leagueId, symbol) : Promise.resolve(null)), [leagueId]);
  const reorder = useCallback((symbols: string[]) => (leagueId ? claimsStore.reorder(leagueId, symbols) : Promise.resolve(null)), [leagueId]);
  return { state, reload, place, cancel, reorder };
}

// A league's slot rules do not change after its draft; a successful read is kept for the session, a failed one is read again.
const slotCache = new Map<string, SlotRule[]>();

/** The league's draft-slot rules: undefined until first read, null when the read failed. */
export function useSlotRules(leagueId: string | null): SlotRule[] | null | undefined {
  const [read, setRead] = useState<{ leagueId: string; slots: SlotRule[] | null } | null>(null);
  useEffect(() => {
    if (!leagueId) return;
    const cached = slotCache.get(leagueId);
    if (cached) {
      setRead({ leagueId, slots: cached });
      return;
    }
    let live = true;
    void readSlotRules(leagueId).then((slots) => {
      if (slots) slotCache.set(leagueId, slots);
      if (live) setRead({ leagueId, slots });
    });
    return () => {
      live = false;
    };
  }, [leagueId]);
  return read && read.leagueId === leagueId ? read.slots : undefined;
}

/** Whether this league can claim now ('open'), cannot yet ('gated', G1), or is not known ('unknown': no claim is offered). */
export function useClaimMode(leagueId: string | null, stakeMode: string | null | undefined): ClaimMode {
  return claimMode(stakeMode, useSlotRules(leagueId) ?? null);
}

/** The league's waiver order: undefined until first read, null when no read has worked. `key` re-reads it. */
export function useWaiverOrder(leagueId: string | null, key: number): WaiverRow[] | null | undefined {
  const [read, setRead] = useState<{ leagueId: string; order: WaiverRow[] | null } | null>(null);
  useEffect(() => {
    if (!leagueId) return;
    let live = true;
    // A re-read that fails keeps the order that is showing.
    const got = (order: WaiverRow[] | null) => {
      if (live) setRead((was) => (order === null && was?.leagueId === leagueId ? was : { leagueId, order }));
    };
    void readWaiverOrder(leagueId).then(({ data, error }) => got(error ? null : parseWaiverOrder(data)), () => got(null));
    return () => {
      live = false;
    };
  }, [leagueId, key]);
  return read && read.leagueId === leagueId ? read.order : undefined;
}

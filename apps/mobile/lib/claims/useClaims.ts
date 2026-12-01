/**
 * useClaims: the app's one pending-claims store (claimsStore.ts) wired to the server, and the hooks the screens read it through.
 * Module-level, so Available, Watching, the Claims view and the stock sheet share ONE list per league.
 */
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

import { parseWaiverOrder, type WaiverRow } from './claims';
import { claimsIo, readSlotRules, readWaiverOrder } from './claimsApi';
import { claimMode, type ClaimMode, type SlotRule } from './composer';
import { createClaimsStore, type LeagueClaims, type PlaceOutcome } from './claimsStore';

export const claimsStore = createClaimsStore(claimsIo);

export interface UseClaims {
  state: LeagueClaims;
  reload: () => void;
  place: (symbol: string, sellSymbol: string | null) => Promise<PlaceOutcome | null>;
  cancel: (symbol: string) => Promise<boolean | null>;
  reorder: (symbols: string[]) => Promise<boolean | null>;
}

export function useClaims(leagueId: string | null): UseClaims {
  const state = useSyncExternalStore(claimsStore.subscribe, () => claimsStore.peek(leagueId), () => claimsStore.peek(leagueId));
  useEffect(() => {
    if (leagueId) void claimsStore.load(leagueId);
  }, [leagueId]);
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

/** Whether this league can claim now ('open'), cannot yet ('gated', G1), or is not known ('unknown': no claim is offered). */
export function useClaimMode(leagueId: string | null, stakeMode: string | null | undefined): ClaimMode {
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
  return claimMode(stakeMode, read && read.leagueId === leagueId ? read.slots : null);
}

/** The league's waiver order, or null while unread or when the read failed. `key` re-reads it. */
export function useWaiverOrder(leagueId: string | null, key: number): WaiverRow[] | null {
  const [read, setRead] = useState<{ leagueId: string; order: WaiverRow[] | null } | null>(null);
  useEffect(() => {
    if (!leagueId) return;
    let live = true;
    void readWaiverOrder(leagueId).then(
      ({ data, error }) => {
        if (live) setRead({ leagueId, order: error ? null : parseWaiverOrder(data) });
      },
      () => {
        if (live) setRead({ leagueId, order: null });
      },
    );
    return () => {
      live = false;
    };
  }, [leagueId, key]);
  return read && read.leagueId === leagueId ? read.order : null;
}

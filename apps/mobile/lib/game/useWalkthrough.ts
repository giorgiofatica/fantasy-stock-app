// The first-visit walkthroughs' hook (plan docs/plans/2026-12-01-first-visit-walkthroughs.md): the screen asks for its
// walkthrough, the hook picks the version from the league's own settings (lib/game/walkthroughs.ts), asks the gate whether
// it may open by itself, remembers on this phone that it did, and hands back the "i" for the top bar and the popup to render.
//
//  - Shown ONCE per format on this phone, like the tips (an AsyncStorage flag per key, read once into a tiny external store, so a
//    mark-as-seen reaches every screen at once). A failed read shows NOTHING, never a repeat: never nag because storage failed.
//  - It is marked seen the moment it OPENS (by itself or by the "i"), not when it closes, so a kill mid-walkthrough never repeats it.
//  - The version needs a tier league's slots read (does any slot take one category?); until that read answers, nothing opens by itself
//    and the "i" waits too (a tap marks the version it opens as seen, so it can only open the final one). The read is made again each
//    time the screen comes back into focus (League settings can change the slots in between).

import AsyncStorage from '@react-native-async-storage/async-storage';
import { useIsFocused } from '@react-navigation/native';
import { useEffect, useState, useSyncExternalStore } from 'react';

import { useInfoPopup } from '@/components/game/InfoPopup';
import { useLeagueContext } from '@/lib/LeagueContext';
import { supabase } from '@/lib/supabase';
import type { TipStored } from '@/lib/shell/firstTimeTipPolicy';
import {
  WALKTHROUGH_TITLE,
  needsSlotRead,
  pickWalkthroughVersion,
  settleStored,
  slotReadWanted,
  walkthroughGate,
  walkthroughKey,
  type WalkthroughScreen,
} from '@/lib/game/walkthroughs';

// ── The stored flags: one tiny external store per key, read once ──────────────────────────────────────────────
const values = new Map<string, TipStored>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

function load(key: string): void {
  if (values.has(key)) return;
  values.set(key, undefined);
  AsyncStorage.getItem(key)
    // A "seen" made while the read was out (the "i") wins over whatever the read finds, success or failure.
    .then((v) => values.set(key, settleStored(values.get(key), v)))
    .catch(() => values.set(key, settleStored(values.get(key), 'error')))
    .finally(emit);
}

function markSeen(key: string): void {
  values.set(key, '1');
  emit();
  AsyncStorage.setItem(key, '1').catch(() => {});
}

// ── Does any slot of this league take only one category? ──────────────────────────────────────────────────────
/** true / false once read; null while it has not been (or the read failed: then nothing opens by itself). Only asked for a tier
 * league's Stocks and draft room (`enabled`); every other format answers false at once. The read lives only while the screen is
 * on screen (`focused`): League settings can change the slots from another screen while this one stays mounted, so leaving drops
 * the answer and coming back asks again (null until it answers: no version is picked from a read made before the change). */
function useHasCategorySlots(leagueId: string | null, enabled: boolean, focused: boolean): boolean | null {
  const [read, setRead] = useState<{ leagueId: string; has: boolean } | null>(null);
  const wanted = slotReadWanted(enabled, focused);
  useEffect(() => {
    if (!wanted || !leagueId) return;
    let live = true;
    supabase
      .from('league_draft_slots')
      .select('category_id')
      .eq('league_id', leagueId)
      .not('category_id', 'is', null)
      .limit(1)
      .then(({ data, error }) => {
        // `.then` on the builder resolves to { data, error }; a Postgres error does not throw (CLAUDE.md, "Success signals").
        if (live && !error) setRead({ leagueId, has: (data ?? []).length > 0 });
      }, () => {});
    return () => {
      live = false;
      setRead(null);
    };
  }, [leagueId, wanted]);
  if (!enabled) return false;
  return read && read.leagueId === leagueId ? read.has : null;
}

export interface WalkthroughGates {
  /** The screen has loaded what it shows. */
  loaded: boolean;
  /** An action is in progress (a buy or sale being reviewed or sent, a pick being sent). The popup being up counts by itself. */
  busy?: boolean;
  /** The draft room only: it is the manager's own turn. */
  myTurn?: boolean;
}

/** What a screen mounts: `info` for its ShellHeader (undefined when this league has no version to show), and `popup` to render once. */
export function useWalkthrough(screen: WalkthroughScreen, { loaded, busy = false, myTurn = false }: WalkthroughGates) {
  const { activeLeague } = useLeagueContext();
  const stakeMode = activeLeague?.stake_mode ?? null;
  const focused = useIsFocused();
  const hasCategorySlots = useHasCategorySlots(activeLeague?.id ?? null, needsSlotRead(screen, stakeMode), focused);
  const version = pickWalkthroughVersion(screen, { stakeMode, hasCategorySlots });

  const key = version ? walkthroughKey(screen, version) : null;
  if (key) load(key);
  const stored = useSyncExternalStore(subscribe, () => (key ? values.get(key) : undefined));
  const { openWalkthrough, popup, visible } = useInfoPopup();

  const gate = walkthroughGate({ stored, version, loaded, focused, busy: busy || visible, myTurn });
  useEffect(() => {
    if (gate !== 'open' || !key || !version) return;
    markSeen(key);
    openWalkthrough(screen, version);
  }, [gate, key, version, screen, openWalkthrough]);

  // The "i" waits for the same version the gate does: a tap marks the version it OPENS as seen, so it must be the final one
  // (never the plain tier pages for a category-slot league whose read is still out, which would leave its own version unseen).
  const info = version
    ? {
        title: WALKTHROUGH_TITLE[screen],
        onOpen: () => {
          markSeen(walkthroughKey(screen, version));
          openWalkthrough(screen, version);
        },
      }
    : undefined;
  return { info, popup };
}

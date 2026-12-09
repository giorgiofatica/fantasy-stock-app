// The first-visit walkthroughs' hook (plan docs/plans/2026-12-01-first-visit-walkthroughs.md): the screen asks for its
// walkthrough, the hook picks the version from the league's own settings (lib/game/walkthroughs.ts), asks the gate whether
// it may open by itself, remembers on this phone that it did, and hands back the "i" for the top bar and the popup to render.
//
//  - Shown ONCE per format on this phone, like the tips (an AsyncStorage flag per key, read once into a tiny external store, so a
//    mark-as-seen reaches every screen at once). A failed read shows NOTHING, never a repeat: never nag because storage failed.
//  - It is marked seen the moment it OPENS (by itself or by the "i"), not when it closes, so a kill mid-walkthrough never repeats it.
//  - The version needs a tier league's slots read (does any slot take one category?); until that read answers, nothing opens by itself.
//    The read is made again each time the screen comes back into focus (League settings can change the slots in between), and the
//    automatic open waits for that fresh answer. The "i" never blinks: its place is held until the first answer, then it shows the last
//    known version (see infoPlan); only a tap that rests on a fresh answer marks the version seen.

import AsyncStorage from '@react-native-async-storage/async-storage';
import { useIsFocused } from '@react-navigation/native';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type MutableRefObject } from 'react';

import { useInfoPopup } from '@/components/game/InfoPopup';
import { useLeagueContext } from '@/lib/LeagueContext';
import { supabase } from '@/lib/supabase';
import type { TipStored } from '@/lib/shell/firstTimeTipPolicy';
import type { HeldLine } from '@/lib/game/weekLine';
import {
  WALKTHROUGH_TITLE,
  infoPlan,
  effectiveGates,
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
/** The answers to "does any slot of this league take one category?", only asked for a tier league's Stocks and draft room
 * (`enabled`); every other format answers false at once (both fields).
 *  - `fresh`: read since this screen last came into focus; null until it answers (or when it failed: then nothing opens by itself).
 *  - `shown`: the latest answer, whenever it was read; it stays when the screen is left, so the "i" can keep showing the last known
 *    version while the read is asked again. Null only before the first answer.
 * The read runs only while the screen is on screen (`focused`): League settings can change the slots from another screen while this
 * one stays mounted, so returning asks again and the answer from before is no longer `fresh`. */
function useHasCategorySlots(leagueId: string | null, enabled: boolean, focused: boolean): { fresh: boolean | null; shown: boolean | null } {
  const [read, setRead] = useState<{ leagueId: string; has: boolean; fresh: boolean } | null>(null);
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
        if (live && !error) setRead({ leagueId, has: (data ?? []).length > 0, fresh: true });
      }, () => {});
    return () => {
      live = false;
      setRead((r) => (r ? { ...r, fresh: false } : r));
    };
  }, [leagueId, wanted]);
  if (!enabled) return { fresh: false, shown: false };
  const mine = read && read.leagueId === leagueId ? read : null;
  return { fresh: mine && mine.fresh ? mine.has : null, shown: mine ? mine.has : null };
}

export interface WalkthroughGates {
  /** The screen has loaded what it shows. */
  loaded: boolean;
  /** An action is in progress (a buy or sale being reviewed or sent, a pick being sent). The popup being up counts by itself. */
  busy?: boolean;
  /** The draft room only: it is the manager's own turn. */
  myTurn?: boolean;
}

/**
 * For a screen whose gates come from a CHILD (the draft room's turn; the Matchup roster's open card). The child calls `report`, which
 * writes the latest into `live` at once (a child's effects run before its parent's, so the parent's decision to open sees it) as well
 * as into state (`gates`, for the render). Pass `gates` and `live` to useWalkthrough.
 */
export function useReportedGates(initial: Partial<WalkthroughGates>) {
  const [gates, setGates] = useState<Partial<WalkthroughGates>>(initial);
  const live = useRef<Partial<WalkthroughGates>>(initial);
  const report = useCallback((g: Partial<WalkthroughGates>) => {
    live.current = g;
    setGates(g);
  }, []);
  return { gates, live, report };
}

/** What a screen mounts: `info` for its ShellHeader (undefined when this league has no version to show), and `popup` to render once. */
export function useWalkthrough(screen: WalkthroughScreen, gatesIn: Partial<WalkthroughGates>, live?: MutableRefObject<Partial<WalkthroughGates>>, week?: HeldLine) {
  const { loaded = false, busy = false, myTurn = false } = gatesIn;
  const { activeLeague } = useLeagueContext();
  const stakeMode = activeLeague?.stake_mode ?? null;
  const focused = useIsFocused();
  const slots = useHasCategorySlots(activeLeague?.id ?? null, needsSlotRead(screen, stakeMode), focused);
  // The automatic open waits for an answer read since this focus; the "i" shows the last answer (see infoPlan).
  const version = pickWalkthroughVersion(screen, { stakeMode, hasCategorySlots: slots.fresh });

  const key = version ? walkthroughKey(screen, version) : null;
  if (key) load(key);
  const stored = useSyncExternalStore(subscribe, () => (key ? values.get(key) : undefined));
  const { openWalkthrough, popup, visible } = useInfoPopup(week);

  const gate = walkthroughGate({ stored, version, loaded, focused, busy: busy || visible, myTurn });
  // What the screen's children reported, as of this render: a new report is a new object, so the decision below is asked again.
  const reported = live?.current;
  useEffect(() => {
    if (gate !== 'open' || !key || !version) return;
    // Decided AGAIN at the moment of opening, against the latest the children reported (effectiveGates): the render above can be one
    // commit behind (your turn starting in the same commit as the stored flag arriving). Never opens on your own turn.
    const now = effectiveGates({ loaded, busy: busy || visible, myTurn }, live?.current);
    if (walkthroughGate({ stored: values.get(key), version, loaded: now.loaded, focused, busy: now.busy, myTurn: now.myTurn }) !== 'open') return;
    markSeen(key);
    openWalkthrough(screen, version);
  }, [gate, key, version, screen, openWalkthrough, loaded, busy, visible, myTurn, focused, live, reported]);

  // The "i" (option 3, the Design Lead, 2026-12-05): never blinks. Before the slots' first answer its place is held (`reserved`: invisible,
  // not tappable, so the league pill never moves). After that it shows the last known version on every return while the read is asked
  // again, and follows the fresh answer when it comes. A tap marks the version it opens as seen ONLY when that rests on a fresh answer,
  // so a stale tap leaves the fresh version to open by itself once.
  const plan = infoPlan(screen, stakeMode, slots.shown, slots.fresh);
  const info =
    plan.kind === 'none'
      ? undefined
      : plan.kind === 'reserved'
        ? { reserved: true as const }
        : {
            title: WALKTHROUGH_TITLE[screen],
            onOpen: () => {
              if (plan.marksSeen) markSeen(walkthroughKey(screen, plan.version));
              openWalkthrough(screen, plan.version);
            },
          };
  return { info, popup };
}

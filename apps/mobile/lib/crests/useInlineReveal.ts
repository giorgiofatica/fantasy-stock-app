/**
 * Crests: the standard crest's reveal on "You're in {league}" and on "{name} is ready" (the manager's first league), in place
 * of today's tick. Returns whether to reveal; the screen draws <CrestReveal> where the tick was, and passes any touch on the
 * screen to `skip`.
 *
 * Nothing is added or delayed: the screen draws its tick at once as today, and only if the server then says the standard crest
 * is still unshown does the tick turn over into the crest (CrestReveal `fromTick`). A manager who has seen it (every league after
 * the first) never sees more than the tick. The crest is marked shown when the reveal ends, or when the screen is left; the
 * hold (revealGate.ts) keeps the tab host from playing the same reveal on the tabs behind until that mark has settled.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

import { useSession } from '../SessionProvider';
import { fetchUnrevealedCrests, markCrestsRevealed } from './crestApi';
import { standardRevealPending } from './holdings';
import { markRevealedLocally } from './myCrestsStore';
import { holdInlineReveal } from './revealGate';

export interface InlineReveal {
  /** True when the standard crest is unshown: draw <CrestReveal id="standard" fromTick />. */
  reveal: boolean;
  /** A touch anywhere on the screen: skip to the end. */
  skip: boolean;
  onTouch: () => void;
  /** The crest is at rest. */
  onDone: () => void;
}

export function useInlineStandardReveal(): InlineReveal {
  const [reveal, setReveal] = useState(false);
  const [skip, setSkip] = useState(false);
  const releaseRef = useRef<(() => void) | null>(null);
  const markedRef = useRef(false);
  const revealRef = useRef(false);
  // Whoever is signed in right now; the mark is stamped locally only for the person it was sent for.
  const { user } = useSession();
  const userIdRef = useRef(user?.id ?? null);
  userIdRef.current = user?.id ?? null;

  const settle = useCallback(async () => {
    if (markedRef.current || !revealRef.current) return;
    markedRef.current = true;
    const uid = userIdRef.current;
    const ok = await markCrestsRevealed(['standard']);
    if (ok && uid) markRevealedLocally(['standard'], uid);
  }, []);

  useEffect(() => {
    releaseRef.current = holdInlineReveal();
    let live = true;
    void (async () => {
      const unrevealed = await fetchUnrevealedCrests();
      if (!live) return;
      if (unrevealed && standardRevealPending(unrevealed)) {
        revealRef.current = true;
        setReveal(true);
      } else {
        // Nothing to reveal here: let the host go on.
        releaseRef.current?.();
      }
    })();
    return () => {
      live = false;
      // Leaving the screen (even mid-reveal) counts as shown; the hold clears once the mark has settled.
      void settle().finally(() => releaseRef.current?.());
    };
  }, [settle]);

  const onTouch = useCallback(() => setSkip(true), []);
  const onDone = useCallback(() => {
    void settle().finally(() => releaseRef.current?.());
  }, [settle]);

  return { reveal, skip, onTouch, onDone };
}

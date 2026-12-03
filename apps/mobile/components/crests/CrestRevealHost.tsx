import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { usePathname } from 'expo-router';
import { AppState } from 'react-native';

import { CrestSheet } from '@/components/crests/CrestSheet';
import { useLeagueContext } from '@/lib/LeagueContext';
import { useSession } from '@/lib/SessionProvider';
import { crestDef, type CrestId } from '@/lib/crests/catalog';
import { fetchUnrevealedCrests, markCrestsRevealed } from '@/lib/crests/crestApi';
import { collectionGroups, crestsToRevealNow, type CrestTile } from '@/lib/crests/holdings';
import { markRevealedLocally, myCrestsSnapshot, useMyCrests } from '@/lib/crests/myCrestsStore';
import { inlineRevealActive, subscribeInlineReveal } from '@/lib/crests/revealGate';
import { createMarksHolder, markShown, marksForUser, retryUnmarked, withoutUnmarked } from '@/lib/crests/revealMarks';
import { crestRevealAllowed, revealHeld, subscribeRevealHolds } from '@/lib/crests/revealPlacement';

// Crests: the reveal for a crest earned AFTER the first league (a week won, a draft finished, a title). Mounted once in the tabs
// layout, so it is on screen in every state a signed-in manager in the full app can be in. On launch, and each time the app comes
// back to the front, it asks the server which held crests are still unshown and plays each one, one after the other.
//
// Giorgio's ruling (2026-12-03, "B", board docs/design/screens/crest-earned-1203.jsx): the approved crest sheet OPENS BY ITSELF and
// the crest turns over in its slot, from its grey locked face to the earned face (the same turn, curve and dim as the first
// crest's reveal), then the same words, the earned date and Wear as the sheet that opens on a tapped crest. A tap skips the turn;
// it closes like every sheet; under Reduce Motion it is simply there (one haptic). It is the SAME component as the Crests
// screen's sheet (CrestSheet in reveal mode): no new full-screen moment, and no new words.
//
// WHEN it plays is not ruled yet; until it is, the interim rule stands (lib/crests/revealPlacement.ts): not in the draft room,
// not over any sheet or modal. A held crest keeps its place in the queue and plays on the next allowed screen. This sheet does
// NOT hold the reveal back itself (`holdsReveal={false}`), or it would suppress its own appearance.
//
// The standard crest is held back while the manager is in no league (it is revealed on "You're in {league}", inline), and a crest
// this build hides (Recruiter) is never revealed (crestsToRevealNow). A crest is marked shown when its sheet is closed.
//
// A FAILED mark (an error, a throw, anything but a clean true) must not lose the reveal, and must not replay the sheet. The crest
// goes on a book of "shown, mark not accepted yet" (lib/crests/revealMarks.ts) the moment it is dismissed; the queue still moves
// on (the person saw it, so the next crest plays), and the check re-sends only the MARK, at the next moment it runs (a screen
// change, the app coming back to the front) until the server accepts it. While a crest is on the book the unrevealed read cannot
// bring it back, so the same screen never plays it twice. Dismissing is not proof the write landed (the dismissal used to dequeue
// on its own, and a transient failure left the server row unrevealed with nothing to try again).

interface Pending {
  id: CrestId;
  earnedAt: string;
  /** Whose crest this is: another person signing in never sees it, and never plays or marks it. */
  userId: string;
}

export function CrestRevealHost() {
  const { user } = useSession();
  const { leagues, loading } = useLeagueContext();
  const { mine, showRecruiter, refresh, wear } = useMyCrests();
  const userId = user?.id ?? null;
  const inLeague = leagues.length > 0;
  // Where a reveal may play: not in the draft room, not over a sheet, popup or modal. The crest is HELD (the queue stays) and
  // plays when the manager is next on a screen where it is allowed.
  const pathname = usePathname();
  const held = useSyncExternalStore(subscribeRevealHolds, revealHeld);
  const allowed = crestRevealAllowed(pathname, held);

  const [queue, setQueue] = useState<Pending[]>([]);
  const [dismissed, setDismissed] = useState(false);
  // The user a check is running for, or null. Per person: person A's pending check must not block person B's.
  const checking = useRef<string | null>(null);
  const marksHolder = useRef(createMarksHolder(userId));
  // Whoever is signed in right now, read after every await: work that started for one person is dropped when another is signed in.
  const userIdRef = useRef(userId);
  userIdRef.current = userId;
  // Another person signing in on this device inherits nothing: not the last person's queue, nor the sheet's dismissed state.
  useEffect(() => {
    setQueue((q) => (q.length > 0 ? [] : q));
    setDismissed(false);
  }, [userId]);
  const queueRef = useRef(queue);
  queueRef.current = queue;
  const dismissedRef = useRef(dismissed);
  dismissedRef.current = dismissed;

  const check = useCallback(async () => {
    if (!userId || loading) return;
    // Re-send the marks the server has not accepted (no screen needed: it draws nothing). One call, never two at once.
    const accepted = await retryUnmarked(marksForUser(marksHolder.current, userId), markCrestsRevealed);
    if (accepted.length > 0) markRevealedLocally(accepted, userId);
    if (userIdRef.current !== userId) return;
    if (!allowed || checking.current === userId || inlineRevealActive() || queueRef.current.some((p) => p.userId === userId)) return;
    checking.current = userId;
    try {
      const unrevealed = await fetchUnrevealedCrests();
      if (userIdRef.current !== userId) return;
      if (!unrevealed) return;
      // Recruiter is revealed only while the server says it can be earned (the store's `crests_awardable` answer).
      // A crest the person has just seen (mark failed or still going out) is not shown again.
      const ids = withoutUnmarked(marksForUser(marksHolder.current, userId), crestsToRevealNow(unrevealed, inLeague, myCrestsSnapshot().recruiter));
      if (ids.length === 0) return;
      // The header and Profile should wear what was just earned by the time the sheet is closed.
      await refresh();
      // The person may have changed while the read was out: their crests are not the next person's.
      if (userIdRef.current !== userId) return;
      // An inline reveal may have started while the read was out: leave it the crest.
      if (inlineRevealActive()) return;
      setDismissed(false);
      setQueue(ids.map((id) => ({ id, earnedAt: unrevealed.find((u) => u.id === id)?.earnedAt ?? '', userId })));
    } finally {
      if (checking.current === userId) checking.current = null;
    }
  }, [userId, loading, inLeague, allowed, refresh]);

  // On launch, when the person or their leagues change, and when an inline reveal lets go.
  useEffect(() => {
    void check();
  }, [check]);
  useEffect(() => subscribeInlineReveal(() => { if (!inlineRevealActive()) void check(); }), [check]);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void check();
    });
    return () => sub.remove();
  }, [check]);

  // Only the signed-in person's crest is ever drawn, even for the one render before the effect above clears another person's queue.
  const current = queue[0] && queue[0].userId === userId ? queue[0] : null;

  // Closing marks the crest shown at once; the NEXT crest opens only after this sheet has finished leaving (iOS cannot present a
  // second modal while one is still dismissing), which is what the sheet's own `onClosed` tells us.
  const close = useCallback(async () => {
    const cur = queueRef.current[0];
    const uid = userIdRef.current;
    if (!cur || !uid || cur.userId !== uid || dismissedRef.current) return;
    setDismissed(true);
    const ok = await markShown(marksForUser(marksHolder.current, uid), cur.id, markCrestsRevealed);
    // Stamped locally only for the person the mark was sent for (the store ignores it if someone else is signed in now).
    if (ok) markRevealedLocally([cur.id], uid);
  }, []);

  const afterClosed = useCallback(() => {
    // Only a close the manager asked for moves the queue on; a sheet that left because a hold began keeps its crest.
    if (!dismissedRef.current) return;
    setQueue((q) => q.slice(1));
    setDismissed(false);
  }, []);

  if (!current) return null;

  // The sheet reads the tile from the live collection, so a crest worn inside it turns to "Wearing" at once. The server's row is
  // preferred; the unshown row's own date stands in if the re-read has not brought it yet.
  const live = collectionGroups(mine, showRecruiter).flatMap((g) => g.tiles).find((t) => t.def.id === current.id);
  const tile: CrestTile = live && live.held ? live : { def: crestDef(current.id), held: true, worn: false, earnedAt: current.earnedAt || null };

  return (
    <CrestSheet
      tile={tile}
      visible={allowed && !dismissed}
      reveal
      holdsReveal={false}
      onClose={() => void close()}
      onClosed={afterClosed}
      onWear={(t) => wear(t.def.id)}
    />
  );
}

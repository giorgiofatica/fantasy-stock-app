/* eslint-disable @typescript-eslint/no-use-before-define -- RN styles-at-bottom idiom: `styles` is declared below and only referenced inside the render, which runs after module init, so there is no TDZ. See CLAUDE.md ("ESLint (mobile)"). */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { usePathname } from 'expo-router';
import { AppState, Modal, Pressable, StyleSheet, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import { space } from '@/constants/tokens';
import { CrestReveal } from '@/components/crests/CrestReveal';
import { useMotion } from '@/components/sp/motion';
import { Text } from '@/components/sp/Text';
import { useTheme } from '@/components/sp/ThemeProvider';
import { useLeagueContext } from '@/lib/LeagueContext';
import { useSession } from '@/lib/SessionProvider';
import { crestDef, crestLine, type CrestId } from '@/lib/crests/catalog';
import { fetchUnrevealedCrests, markCrestsRevealed } from '@/lib/crests/crestApi';
import { crestsToRevealNow } from '@/lib/crests/holdings';
import { markRevealedLocally, myCrestsSnapshot, useMyCrests } from '@/lib/crests/myCrestsStore';
import { inlineRevealActive, subscribeInlineReveal } from '@/lib/crests/revealGate';
import { crestRevealAllowed, revealHeld, subscribeRevealHolds } from '@/lib/crests/revealPlacement';

// Crests: the reveal for a crest earned AFTER the first league (a week won, a draft finished, a title). Mounted once in the tabs
// layout, so it is on screen in every state a signed-in manager in the full app can be in. On launch, and each time the app comes
// back to the front, it asks the server which held crests are still unshown and plays the reveal for each, one after the other.
//
// The reveal itself is the picked one (CrestReveal, "the tick turns over"). The frame around it is NOT on any approved board: a
// scrim, the crest, its approved name and "why you have it" line, and a tap (first to skip to the end, then to close). The
// words are the catalogue's own, nothing new is written; the frame is flagged in the hand-off for the Design Lead.
//
// The standard crest is held back while the manager is in no league (it is revealed on "You're in {league}", inline), and a crest
// this build hides (Recruiter) is never revealed (crestsToRevealNow). A crest is marked shown when its reveal is closed; a failed
// mark only means it may play again on the next open.

const CREST_SIZE = 120;
const TEXT_MAX_SCALE = 1.6;

export function CrestRevealHost() {
  const { user } = useSession();
  const { leagues, loading } = useLeagueContext();
  const { refresh } = useMyCrests();
  const { reduced, duration } = useMotion();
  const { colors } = useTheme();
  const userId = user?.id ?? null;
  const inLeague = leagues.length > 0;
  // Where a reveal may play: not in the draft room, not over a sheet, popup or modal. The crest is HELD (the queue stays) and
  // plays when the manager is next on a screen where it is allowed.
  const pathname = usePathname();
  const held = useSyncExternalStore(subscribeRevealHolds, revealHeld);
  const allowed = crestRevealAllowed(pathname, held);

  const [queue, setQueue] = useState<CrestId[]>([]);
  const [ended, setEnded] = useState(false);
  const [skip, setSkip] = useState(false);
  const checking = useRef(false);
  const queueRef = useRef(queue);
  queueRef.current = queue;

  const check = useCallback(async () => {
    if (!userId || loading || !allowed || checking.current || inlineRevealActive() || queueRef.current.length > 0) return;
    checking.current = true;
    try {
      const unrevealed = await fetchUnrevealedCrests();
      if (!unrevealed) return;
      // Recruiter is revealed only while the server says it can be earned (the store's `crests_awardable` answer).
      const ids = crestsToRevealNow(unrevealed, inLeague, myCrestsSnapshot().recruiter);
      if (ids.length === 0) return;
      // The header and Profile should wear what was just earned by the time the reveal is over.
      await refresh();
      // An inline reveal may have started while the read was out: leave it the crest.
      if (inlineRevealActive()) return;
      setEnded(false);
      setSkip(false);
      setQueue(ids);
    } finally {
      checking.current = false;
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

  const current = queue[0] ?? null;

  const close = useCallback(async () => {
    const id = queueRef.current[0];
    if (!id) return;
    setQueue((q) => q.slice(1));
    setEnded(false);
    setSkip(false);
    const ok = await markCrestsRevealed([id]);
    if (ok) markRevealedLocally([id]);
  }, []);

  const tap = () => {
    if (!ended) setSkip(true);
    else void close();
  };

  if (!current || !allowed) return null;
  const def = crestDef(current);
  const line = crestLine(current, true);

  return (
    <Modal transparent visible animationType={reduced ? 'none' : 'fade'} statusBarTranslucent onRequestClose={() => void close()}>
      <Pressable
        onPress={tap}
        accessibilityRole="button"
        accessibilityLabel="Close"
        style={[styles.scrim, { backgroundColor: colors.scrim }]}
        testID="crest-reveal-host"
      >
        <View style={[styles.card, { backgroundColor: colors.bg }]} pointerEvents="none">
          <CrestReveal key={current} id={current} size={CREST_SIZE} skip={skip} onDone={() => setEnded(true)} />
          {ended ? (
            <Animated.View entering={reduced ? undefined : FadeIn.duration(duration.quick)} style={styles.words}>
              <Text variant="title" numberOfLines={0} maxFontSizeMultiplier={TEXT_MAX_SCALE} style={styles.centred}>
                {def.name}
              </Text>
              {line ? (
                <Text variant="body" tone="secondary" numberOfLines={0} lineBreakStrategyIOS="push-out" maxFontSizeMultiplier={TEXT_MAX_SCALE} style={styles.centred}>
                  {line}
                </Text>
              ) : null}
            </Animated.View>
          ) : null}
        </View>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: space[6],
  },
  card: {
    alignSelf: 'stretch',
    alignItems: 'center',
    gap: space[4],
    borderRadius: 22,
    paddingVertical: space[8],
    paddingHorizontal: space[6],
  },
  words: {
    alignItems: 'center',
    gap: space[2],
  },
  centred: {
    textAlign: 'center',
  },
});

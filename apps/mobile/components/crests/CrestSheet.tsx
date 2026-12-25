/* eslint-disable @typescript-eslint/no-use-before-define -- RN styles-at-bottom idiom: `styles` is declared below and only referenced inside the render, which runs after module init, so there is no TDZ. See CLAUDE.md ("ESLint (mobile)"). */
import { useDeviceTimeZone } from '@/lib/time/useDeviceTimeZone';
import { useEffect, useReducer, useRef, useState } from 'react';
import { AccessibilityInfo, Pressable, StyleSheet, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { space } from '@/constants/tokens';
import { CrestMark } from '@/components/crests/CrestMark';
import { CrestReveal } from '@/components/crests/CrestReveal';
import { useMotion } from '@/components/sp/motion';
import { Button } from '@/components/sp/Button';
import { Icon } from '@/components/sp/Icon';
import { Sheet, SheetBody } from '@/components/sp/Sheet';
import { Text } from '@/components/sp/Text';
import { useTheme } from '@/components/sp/ThemeProvider';
import { KIND_HEADING, crestLine, crestSpokenName } from '@/lib/crests/catalog';
import { earnedLine, earnedLineDisplay, type CrestTile } from '@/lib/crests/holdings';
import { REVEAL_BEZIER, REVEAL_SEGMENTS } from '@/lib/crests/revealTimeline';
import { WEAR_LINE_INITIAL, WEAR_REFUSED_LINE, runWear, wearLineReduce, wearRefusedDisplay } from '@/lib/crests/wearRefusal';

// Crests: the info for one crest, a sheet from the bottom over the dimmed Crests screen (his pick "A", 2026-12-03; board
// docs/design/screens/crest-info-1130.jsx). The crest large, its kind, its name, why the manager has it (or what earns it,
// grey, when locked) and when, then the button: "Wear" on a held crest that is not worn, "Wearing" in place of the button
// on the worn one, nothing on a locked one. It closes with the x, a swipe down or a tap above it, at once.
//
// Wearing is a step inside the sheet: Wear asks the server and the sheet then says "Wearing". NOTHING flips before the server
// answers (the worn crest changes only after set_worn_crest resolves with no error). A Wear that does not save (an error, a refused
// status or a throw) leaves the sheet as it was, the Wear button in place, and says so in one line (his "A", 2026-12-03:
// WEAR_REFUSED_LINE) between the date and the button, announced to VoiceOver; it clears on the next tap and when the sheet closes.

/** The sheet's own text caps. The crest's name is the standout; the rest wraps rather than grows past it. */
const NAME_MAX_SCALE = 1.6;
const BODY_MAX_SCALE = 2;
const CREST_SIZE = 104;

export interface CrestSheetProps {
  /** The tapped crest; null when the sheet is closed. Kept through the close so the content does not flash empty. */
  tile: CrestTile | null;
  visible: boolean;
  onClose: () => void;
  onClosed?: () => void;
  /** Wears the crest; resolves true only if the server accepted it. */
  onWear: (tile: CrestTile) => Promise<boolean>;
  /** A test seam for the earned date's time zone; the device's own zone when omitted. */
  timeZone?: string;
  /** A crest earned later (Giorgio's "B", 2026-12-03): the sheet opened by itself, and the crest turns over in its slot, from its
   * grey locked face to the earned one; the words and Wear appear after the turn; a tap skips it. */
  reveal?: boolean;
  /** False only for the reveal's own sheet, so it does not hold the reveal back from itself (components/sp/Sheet.tsx). */
  holdsReveal?: boolean;
}

export function CrestSheet({ tile, visible, onClose, onClosed, onWear, timeZone, reveal = false, holdsReveal = true }: CrestSheetProps) {
  const zone = useDeviceTimeZone(); // the earned date: the same phone zone every other date reads in
  const { colors } = useTheme();
  const { reduced } = useMotion();
  const insets = useSafeAreaInsets();
  const [wearing, setWearing] = useState(false);
  const [wearLine, dispatchLine] = useReducer(wearLineReduce, WEAR_LINE_INITIAL);
  const refused = wearLine.refused;
  // One opening of one crest: closing the sheet or showing another crest ends it, and an answer that arrives after that is dropped.
  const epoch = useRef(0);
  const crestId = tile?.def.id ?? null;
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    epoch.current += 1;
    dispatchLine(visible ? 'crest-changed' : 'closed');
  }, [visible, crestId]);

  // The reveal's turn: `endedFor` / `skipFor` name the crest they belong to, so another crest starts from nothing. Words and Wear
  // wait for the turn to end (a tap skips it); a sheet that is not a reveal has no turn.
  const [endedFor, setEndedFor] = useState<string | null>(null);
  const [skipFor, setSkipFor] = useState<string | null>(null);
  const ended = !reveal || (crestId !== null && endedFor === crestId);
  const wordsIn = useSharedValue(reveal && !ended ? 0 : 1);
  useEffect(() => {
    const to = ended ? 1 : 0;
    wordsIn.value = reduced || !reveal ? to : withTiming(to, { duration: 350, easing: Easing.bezier(REVEAL_BEZIER[0], REVEAL_BEZIER[1], REVEAL_BEZIER[2], REVEAL_BEZIER[3]) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ended]);
  const wordsStyle = useAnimatedStyle(() => ({ opacity: wordsIn.value, transform: [{ translateY: 6 * (1 - wordsIn.value) }] }));
  const closed = () => {
    setEndedFor(null);
    setSkipFor(null);
    onClosed?.();
  };

  const wear = async () => {
    if (!tile || wearing) return;
    const mine = epoch.current;
    setWearing(true);
    dispatchLine('tap');
    try {
      const ok = await runWear(() => onWear(tile));
      if (epoch.current === mine) dispatchLine(ok ? 'succeeded' : 'failed');
    } finally {
      setWearing(false);
    }
  };

  const def = tile?.def;
  const line = tile && def ? crestLine(def.id, tile.held) : null;
  // "Earned Nov 9, 2026" on a held crest; a locked crest has no date.
  const when = tile ? earnedLine(tile, timeZone ?? zone) : null;

  // A refusal belongs to one opening of one crest: a closed sheet, another crest, or a crest now worn shows none.
  const showRefused = refused && visible && !!tile && !tile.worn;
  // VoiceOver hears it when it appears (a live region alone is Android's).
  useEffect(() => {
    if (showRefused) AccessibilityInfo.announceForAccessibility(wearRefusedDisplay(WEAR_REFUSED_LINE).replace(/\u00a0/g, ' '));
  }, [showRefused]);

  let footer = null;
  if (tile?.held) {
    footer = tile.worn ? (
      <View style={styles.wearingBox} accessible accessibilityLabel="Wearing">
        <Text variant="headline" color={colors.youText} maxFontSizeMultiplier={BODY_MAX_SCALE}>
          Wearing
        </Text>
      </View>
    ) : (
      <Button label="Wear" status={wearing ? 'loading' : 'idle'} onPress={wear} fullWidth testID="crest-wear" />
    );
  }

  return (
    <Sheet visible={visible} onClose={onClose} onClosed={closed} holdsReveal={holdsReveal}>
      <SheetBody
        footer={reveal && footer ? (
          <Animated.View style={wordsStyle} pointerEvents={ended ? 'auto' : 'none'} accessibilityElementsHidden={!ended} importantForAccessibility={ended ? 'auto' : 'no-hide-descendants'}>
            {footer}
          </Animated.View>
        ) : footer}
        footerStyle={styles.footer}
        contentContainerStyle={[styles.body, { paddingBottom: footer ? space[3] : Math.max(insets.bottom, space[5]) + space[3] }]}
      >
        <View style={styles.closeRow}>
          <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" hitSlop={6} style={styles.close} testID="crest-sheet-close">
            <View style={[styles.closeDisc, { backgroundColor: colors.inset }]}>
              <Icon name="close" size="callout" tone="text" />
            </View>
          </Pressable>
        </View>
        {tile && def ? (
          <Pressable onPress={() => setSkipFor(def.id)} disabled={!reveal || ended} accessible={false} style={styles.centre} testID="crest-sheet-body">
            {reveal ? (
              <CrestReveal key={def.id} id={def.id} size={CREST_SIZE - 8} face="locked" skip={skipFor === def.id} onDone={() => setEndedFor(def.id)} />
            ) : (
              <CrestMark id={def.id} size={CREST_SIZE} locked={!tile.held} />
            )}
            <Animated.View style={[styles.words, wordsStyle]} accessibilityElementsHidden={!ended} importantForAccessibility={ended ? 'auto' : 'no-hide-descendants'}>
            <Text variant="tag" tone="secondary" maxFontSizeMultiplier={BODY_MAX_SCALE} style={styles.centred}>
              {KIND_HEADING[def.kind]}
            </Text>
            <Text variant="title" accessibilityRole="header" accessibilityLabel={crestSpokenName(def.id)} numberOfLines={0} maxFontSizeMultiplier={NAME_MAX_SCALE} style={styles.centred}>
              {def.name}
            </Text>
            {line ? (
              <Text variant="body" numberOfLines={0} lineBreakStrategyIOS="push-out" maxFontSizeMultiplier={BODY_MAX_SCALE} style={styles.centred}>
                {line}
              </Text>
            ) : null}
            {when ? (
              <Text variant="callout" tone="secondary" numberOfLines={0} lineBreakStrategyIOS="push-out" accessibilityLabel={when} maxFontSizeMultiplier={BODY_MAX_SCALE} style={styles.centred}>
                {earnedLineDisplay(when)}
              </Text>
            ) : null}
            {showRefused ? (
              <Text variant="callout" color={colors.danger} numberOfLines={0} lineBreakStrategyIOS="push-out" accessibilityLiveRegion="polite" maxFontSizeMultiplier={BODY_MAX_SCALE} style={styles.centred} testID="crest-wear-refused">
                {wearRefusedDisplay(WEAR_REFUSED_LINE)}
              </Text>
            ) : null}
            </Animated.View>
          </Pressable>
        ) : null}
      </SheetBody>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: {
    paddingHorizontal: space[6],
    paddingTop: space[3],
    gap: space[3],
  },
  footer: {
    paddingHorizontal: space[6],
  },
  closeRow: {
    flexDirection: 'row',
  },
  close: {
    minWidth: 44,
    minHeight: 44,
    justifyContent: 'center',
  },
  closeDisc: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  centre: {
    alignItems: 'center',
    gap: space[3],
  },
  words: {
    alignItems: 'center',
    gap: space[3],
  },
  centred: {
    textAlign: 'center',
  },
  wearingBox: {
    minHeight: 50,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

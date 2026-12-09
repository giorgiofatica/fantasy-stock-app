/* eslint-disable @typescript-eslint/no-use-before-define -- RN styles-at-bottom idiom: `styles` is declared below and only referenced inside the render, which runs after module init, so there is no TDZ. See CLAUDE.md ("ESLint (mobile)"). */
import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  interpolateColor,
  runOnJS,
  scrollTo,
  SharedValue,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { space } from '@/constants/tokens';
import { Button } from '@/components/sp/Button';
import { Text } from '@/components/sp/Text';
import { useTheme } from '@/components/sp/ThemeProvider';
import { useMotion } from '@/components/sp/motion';
import { IntroScene } from '@/components/shell/onboarding/IntroScene';
import { PAN_EASE, PAN_MS, SCENE_TITLE_GAP, allLinesMeasured, fitSceneHeight, titleLook } from '@/components/shell/onboarding/introSceneLogic';
import { ONBOARDING_CARDS } from '@/components/shell/onboarding/sampleData';
import { CAPTURE } from '@/lib/shell/captureDev';

// Phase 3b-1 — Onboarding ×3 (spec row 6, S1). Giorgio's three lines,
// verbatim; skippable; shown once (the caller stores that).
//
// "One line" (Giorgio, 2026-12-09: "B, put it in build 18"; board #call-intro-cards, B): ONE chart line runs
// through all three cards (IntroScene.tsx, rules and numbers in introSceneLogic.ts). The scene fills the width under
// Skip, no box, and its pitch pans one screen per card, FOLLOWING THIS PAGER: a swipe drags it with the finger,
// [Next] runs it over 0.75 s on cubic-bezier(.3,.7,.2,1) (the board's), never a timer. Each card's line fades and
// slides in with its page. [Next] and Skip are live from the first frame: nothing waits on the motion, and a swipe
// or a tap mid-draw just moves on (the next card's own draw starts when it lands).
// Reduce Motion: one card at a time that crossfades (`quick`) on [Next] or a swipe; no pan, no drawing, no pop:
// the scene shows each card's finished frame.
//
// The scene's height fits above the card line (introSceneLogic.ts fitSceneHeight): 470pt when the line and footer leave
// the room, shrinking toward the 330 the board shows at the largest text size, so the line never truncates. Each
// card's line is a heading (`display`, 800), wrapping at every size, capped by its own variant.

const LAST = ONBOARDING_CARDS.length - 1;
/** Skip's Dynamic Type ceiling. The card line keeps `display`'s own (1.6×): a LOWER explicit cap on
 * a multi-line Text laid out at one size and drew at another at XXXL ("Friday's close wir", W4
 * Onboarding), so the line is never capped below its variant. */
const LINE_MAX_SCALE = 1.3;
/** The board's curve for [Next]'s pan (introSceneLogic.ts PAN_EASE). */
const PAN_EASING = Easing.bezier(...PAN_EASE);

/** What the pagers need to put the scene above the line: the room measured, and each line's height reported. */
interface SceneFit {
  height: number;
  /** False until the room and the lines have been measured (nothing is drawn before: no frame at the wrong height). */
  ready: boolean;
  onBodyLayout: (height: number) => void;
  onTitleLayout: (card: number, height: number) => void;
}

export interface OnboardingPagerProps {
  /** [Next] on the last card: onto the screen after the cards. */
  onFinish: () => void;
  /** "Skip" — jumps to the same destination. */
  onSkip: () => void;
}

export function OnboardingPager({ onFinish, onSkip }: OnboardingPagerProps) {
  const { colors } = useTheme();
  const { reduced } = useMotion();
  const insets = useSafeAreaInsets();
  // DEV captures only (lib/shell/captureKnobs.ts): open on a given card.
  const [index, setIndex] = useState(CAPTURE.onboardingCard ?? 0);
  const [bodyHeight, setBodyHeight] = useState(0);
  const [titleHeights, setTitleHeights] = useState<number[]>([]);
  const titleHeight = Math.max(0, ...titleHeights);
  const fit: SceneFit = {
    height: fitSceneHeight(bodyHeight, titleHeight),
    ready: bodyHeight > 0 && allLinesMeasured(titleHeights, ONBOARDING_CARDS.length),
    onBodyLayout: setBodyHeight,
    onTitleLayout: (card, height) =>
      setTitleHeights((prev) => {
        if (prev[card] === height) return prev;
        const next = [...prev];
        for (let i = 0; i < ONBOARDING_CARDS.length; i++) next[i] = next[i] ?? 0;
        next[card] = height;
        return next;
      }),
  };

  return (
    <View style={[styles.screen, { backgroundColor: colors.bg, paddingTop: insets.top, paddingBottom: Math.max(insets.bottom, space[5]) }]}>
      <View style={styles.header}>
        <Pressable onPress={onSkip} accessibilityRole="button" style={styles.skip}>
          <Text variant="body" tone="secondary" maxFontSizeMultiplier={LINE_MAX_SCALE}>
            Skip
          </Text>
        </Pressable>
      </View>
      {reduced ? (
        <CrossfadePager index={index} setIndex={setIndex} onFinish={onFinish} fit={fit} />
      ) : (
        <SlidingPager index={index} setIndex={setIndex} onFinish={onFinish} fit={fit} />
      )}
    </View>
  );
}

interface PagerProps {
  index: number;
  setIndex: (i: number) => void;
  onFinish: () => void;
  fit: SceneFit;
}

// ── Full motion ──────────────────────────────────────────────────────────

function SlidingPager({ index, setIndex, onFinish, fit }: PagerProps) {
  const { width } = useWindowDimensions();
  const scrollRef = useAnimatedRef<Animated.ScrollView>();
  // Opens on `index` (0 except under a DEV capture knob).
  const [startX] = useState(index * width);
  const scrollX = useSharedValue(startX);
  const driven = useSharedValue(-1); // -1 = the user is in control

  const onScroll = useAnimatedScrollHandler((e) => {
    scrollX.value = e.contentOffset.x;
  });

  // [Next] drives the scroll on the UI thread, over the board's 0.75 s.
  useAnimatedReaction(
    () => driven.value,
    (x) => {
      if (x >= 0) scrollTo(scrollRef, x, 0, false);
    }
  );

  // The scene's pan, in pages: the finger's, or [Next]'s own value (so the pitch moves in the same frame as the cards).
  const pages = useDerivedValue(() => (driven.value >= 0 ? driven.value : scrollX.value) / width, [width]);

  const settle = (i: number) => setIndex(i);

  const next = () => {
    if (index >= LAST) {
      onFinish();
      return;
    }
    const target = (index + 1) * width;
    driven.value = scrollX.value;
    driven.value = withTiming(target, { duration: PAN_MS, easing: PAN_EASING }, (done) => {
      if (!done) return;
      driven.value = -1;
      runOnJS(settle)(index + 1);
    });
  };

  return (
    <>
      <View style={[styles.pager, { opacity: fit.ready ? 1 : 0 }]} onLayout={(e) => fit.onBodyLayout(e.nativeEvent.layout.height)}>
        <View pointerEvents="none" style={styles.scene}>
          <IntroScene card={index} pan={pages} height={fit.height} />
        </View>
        <Animated.ScrollView
          ref={scrollRef}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          onScroll={onScroll}
          scrollEventThrottle={16}
          contentOffset={{ x: startX, y: 0 }}
          onMomentumScrollEnd={(e) => settle(Math.round(e.nativeEvent.contentOffset.x / width))}
          style={styles.pager}
        >
          {ONBOARDING_CARDS.map((line, i) => (
            <SlidingCard key={line} index={i} width={width} scrollX={scrollX} line={line} fit={fit} />
          ))}
        </Animated.ScrollView>
      </View>
      <Footer index={index} progress={scrollX} width={width} onNext={next} />
    </>
  );
}

function SlidingCard({ index, width, scrollX, line, fit }: { index: number; width: number; scrollX: SharedValue<number>; line: string; fit: SceneFit }) {
  // The line fades and slides in with its page (introSceneLogic.ts titleLook): d = how far this page is from centre.
  const titleStyle = useAnimatedStyle(() => {
    const look = titleLook((scrollX.value - index * width) / width);
    return { opacity: look.opacity, transform: [{ translateX: look.translateX }] };
  });

  return (
    <View style={[styles.card, { width }]} accessibilityLabel={`Card ${index + 1} of ${ONBOARDING_CARDS.length}`}>
      {/* The scene is drawn behind the pager (one pitch for all three cards); this card only leaves its room. */}
      <View style={{ height: fit.height + SCENE_TITLE_GAP }} />
      <Animated.View style={titleStyle} onLayout={(e) => fit.onTitleLayout(index, e.nativeEvent.layout.height)}>
        <Text variant="display" numberOfLines={0} accessibilityRole="header">
          {line}
        </Text>
      </Animated.View>
    </View>
  );
}

// ── Reduce Motion ────────────────────────────────────────────────────────

function CrossfadePager({ index, setIndex, onFinish, fit }: PagerProps) {
  const { width } = useWindowDimensions();
  const { duration } = useMotion();
  const opacity = useSharedValue(1);
  const dots = useSharedValue(index * width);
  useEffect(() => {
    dots.value = index * width; // the dots jump under Reduce Motion
  }, [index, width, dots]);

  const go = (i: number) => {
    if (i < 0) return;
    if (i > LAST) {
      onFinish();
      return;
    }
    opacity.value = 0;
    setIndex(i);
    opacity.value = withTiming(1, { duration: duration.quick });
  };

  const swipe = Gesture.Pan()
    .activeOffsetX([-20, 20])
    .onEnd((e) => {
      if (e.translationX < -40) runOnJS(go)(index + 1);
      else if (e.translationX > 40) runOnJS(go)(index - 1);
    });

  const fade = useAnimatedStyle(() => ({ opacity: opacity.value }));
  // The same room the sliding pager leaves, measured the same way (every line is laid out hidden to report its height).
  const hidden = useMemo(() => ONBOARDING_CARDS.map((line, i) => ({ line, i })), []);

  return (
    <>
      <View style={[styles.pager, { opacity: fit.ready ? 1 : 0 }]} onLayout={(e) => fit.onBodyLayout(e.nativeEvent.layout.height)}>
        <GestureDetector gesture={swipe}>
          <Animated.View style={[styles.pager, styles.card, { width }, fade]} accessibilityLabel={`Card ${index + 1} of ${ONBOARDING_CARDS.length}`}>
            {/* No pan, no drawing, no pop: the scene is this card's finished frame, crossfaded with the card. */}
            <View pointerEvents="none" style={styles.scene}>
              <IntroScene card={index} height={fit.height} still />
            </View>
            <View style={{ height: fit.height + SCENE_TITLE_GAP }} />
            <Text variant="display" numberOfLines={0} accessibilityRole="header">
              {ONBOARDING_CARDS[index]}
            </Text>
          </Animated.View>
        </GestureDetector>
        {/* Measuring only: EVERY line (the shown one too), invisible and out of the way, so the scene's room is the same on every card
            and counts the tallest line even when that is the card on screen. */}
        {hidden.map(({ line, i }) => (
          <View key={line} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[styles.measure, { width }]}>
            <View style={styles.measureLine} onLayout={(e) => fit.onTitleLayout(i, e.nativeEvent.layout.height)}>
              <Text variant="display" numberOfLines={0}>
                {line}
              </Text>
            </View>
          </View>
        ))}
      </View>
      <Footer index={index} progress={dots} width={width} onNext={() => go(index + 1)} />
    </>
  );
}

// ── Dots + primary action ────────────────────────────────────────────────

function Footer({ index, progress, width, onNext }: { index: number; progress: SharedValue<number>; width: number; onNext: () => void }) {
  return (
    <View style={styles.footer}>
      <View style={styles.dots} accessible accessibilityLabel={`Card ${index + 1} of ${ONBOARDING_CARDS.length}`}>
        {ONBOARDING_CARDS.map((line, i) => (
          <Dot key={line} index={i} progress={progress} width={width} />
        ))}
      </View>
      {/* "We can use the word next" (Giorgio, 2026-12-09): every card says Next, so the screen after the cards is the only "Get started". */}
      <Button label="Next" onPress={onNext} />
    </View>
  );
}

function Dot({ index, progress, width }: { index: number; progress: SharedValue<number>; width: number }) {
  const { colors } = useTheme();
  const style = useAnimatedStyle(() => {
    const closeness = Math.max(0, 1 - Math.abs(progress.value / width - index));
    return {
      width: 6 + 16 * closeness,
      backgroundColor: interpolateColor(closeness, [0, 1], [colors.borderStrong, colors.text]),
    };
  });
  return <Animated.View style={[styles.dot, style]} />;
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    paddingHorizontal: space[5],
    minHeight: 44,
    alignItems: 'center',
  },
  skip: {
    minHeight: 44,
    minWidth: 44,
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  pager: {
    flex: 1,
  },
  // The scene's layer: the full width under Skip, behind the cards.
  scene: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
  },
  card: {
    paddingHorizontal: space[6],
  },
  // A line laid out only to be measured (Reduce Motion).
  measure: {
    position: 'absolute',
    left: 0,
    top: 0,
    opacity: 0,
    paddingHorizontal: space[6],
  },
  measureLine: {
    alignSelf: 'stretch',
  },
  footer: {
    paddingHorizontal: space[6],
    gap: space[6],
  },
  dots: {
    flexDirection: 'row',
    gap: space[2] + 2,
  },
  dot: {
    height: 6,
    borderRadius: 3,
  },
});

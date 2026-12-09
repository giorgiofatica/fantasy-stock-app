/* eslint-disable @typescript-eslint/no-use-before-define -- RN styles-at-bottom idiom: `styles` is declared below and only referenced inside the render, which runs after module init, so there is no TDZ. See CLAUDE.md ("ESLint (mobile)"). */
import { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, { Path, Rect } from 'react-native-svg';

import { Text } from '@/components/sp/Text';
import { useTheme } from '@/components/sp/ThemeProvider';
import { useMotion } from '@/components/sp/motion';
import { INTRO } from '@/components/shell/onboarding/sampleData';
import {
  FRIEND_PATH,
  FRIEND_TABLE,
  PAN_EASE,
  PITCH_W,
  SCENE_H,
  SCENE_W,
  YOU_PATH,
  YOU_TABLE,
  W_FROM,
  cameraX,
  chipLook,
  finishShown,
  finishSquares,
  friendLook,
  hashMarks,
  initials,
  pitchBands,
  planTransition,
  pointAt,
  ringLook,
  sceneScale,
  wOpacity,
  youDrawn,
  type Cue,
  type IntroFrame,
} from '@/components/shell/onboarding/introSceneLogic';

// The intro cards' one scene, "One line" (board #call-intro-cards, B; plan 2026-11-25 Part 4; the rules and the numbers
// are in introSceneLogic.ts, which the tests read). The scene is a function of ONE number, the pager position `pan` (in
// pages, 0...2): how much of YOUR line is drawn, where the camera is (it keeps your head at its end-of-card-1 screen x, so
// the one line is followed and never left behind), and the friend, which appears AT the split and peels away. A swipe
// scrubs it with the finger, Next runs it, going back runs it back. Only card 1's first arrival draws on a timer, and the
// finish (ring, "W", the friend dims) plays when the pager lands on card 3. Reduce Motion (and `still`, the "How it
// works" thumbnails): the card's finished frame, nothing moves. Decorative: the card's line carries the meaning.

/** The board's curve (Next's own), reused for the card 1 arrival's draw. */
const EASE = Easing.bezier(...PAN_EASE);
const AnimatedPath = Animated.createAnimatedComponent(Path);
/** The line's glow: react-native-svg has no reliable blur, so it is a few wide, faint strokes under the line (soft, no hard edge). */
const GLOW = [
  { width: 30, opacity: 0.035 },
  { width: 24, opacity: 0.045 },
  { width: 18, opacity: 0.06 },
  { width: 12, opacity: 0.08 },
] as const;

export interface IntroSceneProps {
  /** The settled card (0…2): the finished frame, and when the finish (card 3) plays. */
  card: number;
  /** The pager's position in pages (0…2), the finger's or Next's; absent = at rest on `card`. */
  pan?: SharedValue<number>;
  /** The room the scene gets; it scales from the board's 470 down to this. */
  height: number;
  /** No motion at all: the finished frame (the "How it works" thumbnails). */
  still?: boolean;
}

export function IntroScene({ card, pan, height, still }: IntroSceneProps) {
  const { colors } = useTheme();
  const { reduced } = useMotion();
  const motionless = reduced || !!still;

  // The first frame: empty when the scene is about to play card 1's arrival, else the card's finished frame.
  const first = useRef(planTransition(null, card, motionless)).current;
  const initial: IntroFrame = first.kind === 'rest' ? first.frame : first.start;
  const arrive = useSharedValue(initial.arrive);
  const chip = useSharedValue(initial.chip);
  const ring = useSharedValue(initial.ring);
  const w = useSharedValue(initial.w);
  const dim = useSharedValue(initial.dim);
  const resting = useSharedValue(card);
  const pages = pan ?? resting;

  const previous = useRef<number | null>(null);
  useEffect(() => {
    const values: Record<keyof IntroFrame, SharedValue<number>> = { arrive, chip, ring, w, dim };
    const plan = planTransition(previous.current, card, motionless);
    previous.current = card;
    resting.value = card;
    if (plan.kind === 'rest') {
      // Assigning a plain number replaces (cancels) any animation still running on the value. Card 1's arrival is left to
      // finish on its own unless nothing may move (it would otherwise snap a half-drawn line).
      (Object.keys(values) as (keyof IntroFrame)[]).forEach((k) => {
        if ((k === 'arrive' || k === 'chip') && !motionless) return;
        values[k].value = plan.frame[k];
      });
      return;
    }
    plan.cues.forEach((cue) => run(values[cue.prop], cue));
  }, [card, motionless, arrive, chip, ring, w, dim, resting]);

  // One number drives the lines, the camera and the friend; the timed values are card 1's arrival and the finish.
  const pitch = useAnimatedStyle(() => ({ transform: [{ translateX: -cameraX(pages.value) }] }));
  const youAnchor = useAnimatedStyle(() => {
    const [x, y] = pointAt(YOU_TABLE, youDrawn(pages.value, arrive.value));
    return { transform: [{ translateX: x }, { translateY: y }] };
  });
  const friendAnchor = useAnimatedStyle(() => {
    const look = friendLook(pages.value);
    const [x, y] = pointAt(FRIEND_TABLE, look.share);
    return { opacity: look.appear, transform: [{ translateX: x }, { translateY: y }, { scale: 0.5 + 0.5 * look.appear }] };
  });
  const youDraw = useAnimatedProps(() => ({ strokeDashoffset: YOU_TABLE.length * (1 - youDrawn(pages.value, arrive.value)) }));
  const friendDraw = useAnimatedProps(() => {
    const look = friendLook(pages.value);
    return { strokeDashoffset: FRIEND_TABLE.length * (1 - look.share), opacity: look.appear > 0 ? 1 : 0 };
  });
  // Your head is ONE shape that is the "NVDA" chip on card 1 and your initials disc after: it shrinks to the disc's size while
  // the label fades out, THEN the initials fade in (chipLook; a function of the pager, so a scrub runs it both ways).
  const headOuter = useAnimatedStyle(() => {
    const look = chipLook(pages.value);
    return {
      width: look.w,
      height: look.h,
      left: -look.w / 2,
      top: -look.h / 2,
      borderRadius: look.h / 2,
      opacity: chip.value,
      transform: [{ scale: 0.6 + 0.4 * chip.value }],
    };
  });
  const headInner = useAnimatedStyle(() => {
    const look = chipLook(pages.value);
    return { width: look.w - 8, height: look.h - 8, borderRadius: (look.h - 8) / 2 };
  });
  const labelStyle = useAnimatedStyle(() => ({ opacity: chipLook(pages.value).label }));
  const initialsStyle = useAnimatedStyle(() => ({ opacity: chipLook(pages.value).initials }));
  const ringStyle = useAnimatedStyle(() => {
    const look = ringLook(finishShown(pages.value) ? ring.value : 0);
    return { opacity: look.opacity, transform: [{ scale: look.scale }] };
  });
  const wStyle = useAnimatedStyle(() => {
    const scaleW = finishShown(pages.value) ? w.value : W_FROM;
    return { opacity: wOpacity(scaleW), transform: [{ scale: scaleW }] };
  });
  const dimStyle = useAnimatedStyle(() => ({ opacity: finishShown(pages.value) ? dim.value : 1 }));

  const scale = sceneScale(height);
  const youLen = YOU_TABLE.length;
  const friendLen = FRIEND_TABLE.length;

  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.clip, { height }]}
    >
      <View style={[styles.box, still ? styles.boxClip : null, { transform: [{ scale }], transformOrigin: 'top' }]}>
        <Animated.View style={[styles.pitch, pitch]}>
          <Svg width={PITCH_W} height={SCENE_H} viewBox={`0 0 ${PITCH_W} ${SCENE_H}`}>
            {pitchBands().map((b, i) => (
              <Rect key={`b${i}`} x={b.x} y={b.y} width={b.w} height={b.h} fill={b.shaded ? colors.inset : 'none'} opacity={b.shaded ? 0.7 : 1} />
            ))}
            {pitchBands().map((b, i) => (
              <Rect key={`e${i}`} x={b.x} y={b.y} width={1} height={b.h} fill={colors.border} />
            ))}
            {hashMarks().map((m, i) => (
              <Rect key={`h${i}`} x={m.x} y={m.y} width={m.w} height={m.h} fill={colors.borderStrong} />
            ))}
            {finishSquares().map((s, i) => (
              <Rect key={`c${i}`} x={s.x} y={s.y} width={s.w} height={s.h} fill={colors.text} opacity={0.85} />
            ))}
            <AnimatedPath d={FRIEND_PATH} fill="none" stroke={colors.opp} strokeWidth={4} strokeLinecap="round" strokeDasharray={`${friendLen} ${friendLen}`} animatedProps={friendDraw} />
            {GLOW.map((g) => (
              <AnimatedPath key={g.width} d={YOU_PATH} fill="none" stroke={colors.you} strokeWidth={g.width} strokeLinecap="round" opacity={g.opacity} strokeDasharray={`${youLen} ${youLen}`} animatedProps={youDraw} />
            ))}
            <AnimatedPath d={YOU_PATH} fill="none" stroke={colors.you} strokeWidth={6} strokeLinecap="round" strokeDasharray={`${youLen} ${youLen}`} animatedProps={youDraw} />
          </Svg>

          {/* The friend's head: a solid disc under the dimmed one, so no line shows through it. */}
          <Animated.View style={[styles.anchor, friendAnchor]}>
            <View style={[styles.friendSolid, { backgroundColor: colors.bg }]}>
              <Animated.View style={[styles.friendDisc, { backgroundColor: colors.surface, borderColor: colors.opp }, dimStyle]}>
                <Text variant="ticker.tile" color={colors.text} maxFontSizeMultiplier={1}>
                  {initials(INTRO.friend)}
                </Text>
              </Animated.View>
            </View>
          </Animated.View>

          <Animated.View style={[styles.anchor, youAnchor]}>
            <Animated.View style={[styles.ring, { borderColor: colors.gain }, ringStyle]} />
            <Animated.View style={[styles.headOuter, { backgroundColor: colors.bg, shadowColor: colors.you }, headOuter]}>
              <Animated.View style={[styles.headInner, { backgroundColor: colors.you }, headInner]}>
                <Animated.View style={[styles.headLabel, labelStyle]}>
                  <Text variant="ticker" color={colors.onYou} maxFontSizeMultiplier={1}>
                    {INTRO.ticker}
                  </Text>
                </Animated.View>
                <Animated.View style={[styles.headLabel, initialsStyle]}>
                  <Text variant="ticker" color={colors.onYou} maxFontSizeMultiplier={1}>
                    {initials(INTRO.you)}
                  </Text>
                </Animated.View>
              </Animated.View>
            </Animated.View>
            <Animated.View style={[styles.wOuter, { backgroundColor: colors.bg }, wStyle]}>
              <View style={[styles.wBadge, { backgroundColor: colors.gain }]}>
                <Text variant="ticker" color={colors.bg} maxFontSizeMultiplier={1} style={styles.wText}>
                  W
                </Text>
              </View>
            </Animated.View>
          </Animated.View>
        </Animated.View>
      </View>
    </View>
  );
}

function run(value: SharedValue<number>, cue: Cue) {
  const move =
    cue.overshoot !== undefined
      ? withSequence(
          withTiming(cue.overshoot, { duration: cue.duration * 0.6, easing: Easing.out(Easing.cubic) }),
          withTiming(cue.to, { duration: cue.duration * 0.4, easing: Easing.inOut(Easing.quad) })
        )
      : withTiming(cue.to, { duration: cue.duration, easing: EASE });
  value.value = cue.delay > 0 ? withDelay(cue.delay, move) : move;
}

const styles = StyleSheet.create({
  clip: {
    width: '100%',
    overflow: 'hidden',
  },
  box: {
    width: SCENE_W,
    height: SCENE_H,
    alignSelf: 'center',
  },
  // One card's screen: the neighbours' pitch never shows past it (the "How it works" thumbnails). On a card the pitch runs on to the
  // screen's edge when the scene is scaled down for a large text size, as on the board.
  boxClip: {
    overflow: 'hidden',
  },
  pitch: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: PITCH_W,
    height: SCENE_H,
  },
  // A head's anchor: a zero-size point on the line; everything is placed around it.
  anchor: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: 0,
    height: 0,
  },
  ring: {
    position: 'absolute',
    left: -30,
    top: -30,
    width: 60,
    height: 60,
    borderRadius: 30,
    borderWidth: 6,
  },
  // Your head, one shape: its size, position and radius are animated (chipLook); the shadow and fill are the chip's and the disc's.
  headOuter: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
    shadowOpacity: 0.4,
    shadowRadius: 11,
    shadowOffset: { width: 0, height: 6 },
  },
  headInner: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  headLabel: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  wOuter: {
    position: 'absolute',
    left: 7,
    top: -47,
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  wBadge: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  wText: {
    // eslint-disable-next-line no-restricted-syntax -- the board's W mark is 18/900, a size no type token has (board #call-intro-cards, build note).
    fontSize: 18,
    lineHeight: 22,
  },
  friendSolid: {
    position: 'absolute',
    left: -22,
    top: -22,
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  friendDisc: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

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
  finishSquares,
  hashMarks,
  initials,
  panOffset,
  pitchBands,
  planTransition,
  pointAt,
  restFrame,
  ringLook,
  sceneScale,
  wOpacity,
  type Cue,
  type IntroFrame,
} from '@/components/shell/onboarding/introSceneLogic';

// The intro cards' one scene, "One line" (board #call-intro-cards, B; plan 2026-11-25 Part 4; the rules and the
// numbers are in introSceneLogic.ts, which the tests read). One pitch three screens wide pans one screen per card, and the
// pan FOLLOWS THE PAGER (`pan`, the pager's position in pages): a swipe drags it with the finger, Next runs it. Never
// a timer. When a card lands, YOUR line draws on, the friend's splits off it on card 2, and on card 3 both reach the
// chequered line, yours gets the ring and the "W". Reduce Motion (and `still`, the "How it works" thumbnails): the
// card's finished frame, no pan, no drawing, no pop. Decorative: the card's line carries the meaning.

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
  /** The settled card (0…2): what the lines show when they have finished drawing. */
  card: number;
  /** The pager's position in pages while it moves; absent = at rest on `card` (the pitch sits on that card's screen). */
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

  // The first frame: empty when the scene is about to play card 1, else the card's finished frame.
  const first = useRef(planTransition(null, card, motionless)).current;
  const initial: IntroFrame = first.kind === 'rest' ? first.frame : first.start;
  const you = useSharedValue(initial.you);
  const friend = useSharedValue(initial.friend);
  const chip = useSharedValue(initial.chip);
  const disc = useSharedValue(initial.disc);
  const friendHead = useSharedValue(initial.friendHead);
  const ring = useSharedValue(initial.ring);
  const w = useSharedValue(initial.w);
  const dim = useSharedValue(initial.dim);
  const resting = useSharedValue(card);
  const pages = pan ?? resting;

  const previous = useRef<number | null>(null);
  useEffect(() => {
    const values: Record<keyof IntroFrame, SharedValue<number>> = { you, friend, chip, disc, friendHead, ring, w, dim };
    const plan = planTransition(previous.current, card, motionless);
    previous.current = card;
    resting.value = card;
    if (plan.kind === 'rest') {
      // Assigning a plain number replaces (cancels) any animation still running on the value.
      (Object.keys(values) as (keyof IntroFrame)[]).forEach((k) => {
        values[k].value = plan.frame[k];
      });
      return;
    }
    // Only forward moves play. A property with no cue keeps (or takes) its finished value; the others run from where they are.
    const finished = restFrame(card);
    const cued = new Set(plan.cues.map((c) => c.prop));
    (Object.keys(values) as (keyof IntroFrame)[]).forEach((k) => {
      if (!cued.has(k)) values[k].value = finished[k];
    });
    plan.cues.forEach((cue) => run(values[cue.prop], cue));
  }, [card, motionless, you, friend, chip, disc, friendHead, ring, w, dim, resting]);

  const pitch = useAnimatedStyle(() => ({ transform: [{ translateX: -panOffset(pages.value) }] }));
  const youAnchor = useAnimatedStyle(() => {
    const [x, y] = pointAt(YOU_TABLE, you.value);
    return { transform: [{ translateX: x }, { translateY: y }] };
  });
  const friendAnchor = useAnimatedStyle(() => {
    const [x, y] = pointAt(FRIEND_TABLE, friend.value);
    return { opacity: friendHead.value, transform: [{ translateX: x }, { translateY: y }] };
  });
  const youDraw = useAnimatedProps(() => ({ strokeDashoffset: YOU_TABLE.length * (1 - you.value) }));
  const friendDraw = useAnimatedProps(() => ({ strokeDashoffset: FRIEND_TABLE.length * (1 - friend.value) }));
  const chipStyle = useAnimatedStyle(() => ({ opacity: chip.value, transform: [{ scale: 0.6 + 0.4 * chip.value }] }));
  const discStyle = useAnimatedStyle(() => ({ opacity: disc.value, transform: [{ scale: 0.6 + 0.4 * disc.value }] }));
  const ringStyle = useAnimatedStyle(() => {
    const look = ringLook(ring.value);
    return { opacity: look.opacity, transform: [{ scale: look.scale }] };
  });
  const wStyle = useAnimatedStyle(() => ({ opacity: wOpacity(w.value), transform: [{ scale: w.value }] }));
  const dimStyle = useAnimatedStyle(() => ({ opacity: dim.value }));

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
            <Animated.View style={[styles.chipOuter, { backgroundColor: colors.bg, shadowColor: colors.you }, chipStyle]}>
              <View style={[styles.chip, { backgroundColor: colors.you }]}>
                <Text variant="ticker" color={colors.onYou} maxFontSizeMultiplier={1}>
                  {INTRO.ticker}
                </Text>
              </View>
            </Animated.View>
            <Animated.View style={[styles.youOuter, { backgroundColor: colors.bg, shadowColor: colors.you }, discStyle]}>
              <View style={[styles.youDisc, { backgroundColor: colors.you }]}>
                <Text variant="ticker" color={colors.onYou} maxFontSizeMultiplier={1}>
                  {initials(INTRO.you)}
                </Text>
              </View>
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
  chipOuter: {
    position: 'absolute',
    left: -42,
    top: -23,
    width: 84,
    height: 46,
    borderRadius: 23,
    alignItems: 'center',
    justifyContent: 'center',
    shadowOpacity: 0.4,
    shadowRadius: 11,
    shadowOffset: { width: 0, height: 6 },
  },
  chip: {
    width: 76,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  youOuter: {
    position: 'absolute',
    left: -28,
    top: -28,
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    shadowOpacity: 0.4,
    shadowRadius: 11,
    shadowOffset: { width: 0, height: 6 },
  },
  youDisc: {
    width: 48,
    height: 48,
    borderRadius: 24,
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

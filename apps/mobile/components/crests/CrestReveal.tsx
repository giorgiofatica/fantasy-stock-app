/* eslint-disable @typescript-eslint/no-use-before-define -- RN styles-at-bottom idiom: `styles` is declared below and only referenced inside the render, which runs after module init, so there is no TDZ. See CLAUDE.md ("ESLint (mobile)"). */
import { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';

import { CrestMark } from '@/components/crests/CrestMark';
import { Icon } from '@/components/sp/Icon';
import { useMotion } from '@/components/sp/motion';
import { useTheme } from '@/components/sp/ThemeProvider';
import { crestDef, type CrestId } from '@/lib/crests/catalog';
import { KIND_FIELD, SHIELD_PATH, STANDARD_BAR_COLOURS } from '@/lib/crests/crestArt';
import {
  REVEAL_BEZIER,
  REVEAL_DIM,
  REVEAL_END,
  REVEAL_FROM_TICK,
  REVEAL_LAND,
  revealHasRing,
  segmentDelayMs,
  segmentDoneAtStart,
  segmentDurationMs,
  type RevealSegment,
} from '@/lib/crests/revealTimeline';

// Crests: the reveal (his pick "1, the tick turns over", 2026-12-03; board docs/design/screens/crest-reveal-1125.jsx, version 1).
// Today's tick pops in, turns like a coin, and its back is the crest, which lands with a small bounce and (an earned crest only)
// a ring of its colour (1.4 s). One tap on the phone as it lands (a Medium haptic, kept under Reduce Motion); NO sound.
// Guardrails from the plan: never a tap or a wait added; a tap anywhere skips to the end (the host passes `skip`); with Reduce
// Motion the crest is simply there, with the tap. Transforms and opacity only. No new words: the crest's own name is what VoiceOver reads.
//
// The Design Lead's rulings (2026-12-04): EVERY segment eases with Easing.bezier(0.2, 0.8, 0.2, 1) (lib/crests/revealTimeline.ts has
// the segments; each is its own progress value, so no segment is linear); a black same-shape copy dims each face as it turns edge-on
// (0 to 0.45) and back to 0 as the crest's face turns in, so the turn reads as light, not as a flat card (none under Reduce Motion,
// there is no turn); the standard crest has NO ring at all.

const PERSPECTIVE = 420;
const TICK = 72;
const EASE = Easing.bezier(REVEAL_BEZIER[0], REVEAL_BEZIER[1], REVEAL_BEZIER[2], REVEAL_BEZIER[3]);
const SEGMENTS: readonly RevealSegment[] = ['tickIn', 'turnOut', 'turnIn', 'swell', 'settle', 'ring'];

export interface CrestRevealProps {
  id: CrestId;
  /** The crest's size; the stage is 8pt larger each way. 88 where today's 72pt tick sits. */
  size?: number;
  /** What turns over: today's tick (a first crest: the default), or the crest's own grey locked face (a crest earned later, which
   * has no tick: Giorgio's "B", 2026-12-03). Same turn, curve and dim either way; the locked face has no ring. */
  face?: 'tick' | 'locked';
  /** The tick is ALREADY on screen (the join screen's own pop): start from the tick fully shown, about to turn. */
  fromTick?: boolean;
  /** Goes true on a tap: jump to the end at once. */
  skip?: boolean;
  /** Called once, when the crest is at rest (the end, a skip, or at once under Reduce Motion). */
  onDone?: () => void;
}

export function CrestReveal({ id, size = 88, face = 'tick', fromTick = false, skip = false, onDone }: CrestRevealProps) {
  const { colors } = useTheme();
  const { reduced } = useMotion();
  const def = crestDef(id);
  const stage = size + 8;
  const from = fromTick ? REVEAL_FROM_TICK : 0;
  const ring = face === 'tick' && revealHasRing(def.kind);
  // One progress value (0 to 1) per segment, each eased on its own with the one curve.
  const tickIn = useSharedValue(reduced || segmentDoneAtStart('tickIn', from) ? 1 : 0);
  const turnOut = useSharedValue(reduced ? 1 : 0);
  const turnIn = useSharedValue(reduced ? 1 : 0);
  const swell = useSharedValue(reduced ? 1 : 0);
  const settle = useSharedValue(reduced ? 1 : 0);
  const ringP = useSharedValue(reduced ? 1 : 0);
  const finished = useRef(false);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  const finish = () => {
    if (finished.current) return;
    finished.current = true;
    timers.current.forEach(clearTimeout);
    timers.current = [];
    onDoneRef.current?.();
  };

  const tap = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
  };

  useEffect(() => {
    if (reduced) {
      // No turn: the crest is simply there, with the tap as it appears.
      tap();
      finish();
      return undefined;
    }
    const values: Record<RevealSegment, typeof tickIn> = { tickIn, turnOut, turnIn, swell, settle, ring: ringP };
    for (const seg of SEGMENTS) {
      if (segmentDoneAtStart(seg, from)) {
        values[seg].value = 1;
        continue;
      }
      values[seg].value = 0;
      values[seg].value = withDelay(segmentDelayMs(seg, from), withTiming(1, { duration: segmentDurationMs(seg, from), easing: EASE }));
    }
    // One tap as the crest lands.
    timers.current.push(setTimeout(tap, Math.max(REVEAL_LAND - from, 0) * 1000));
    timers.current.push(setTimeout(finish, (REVEAL_END - from) * 1000));
    return () => {
      timers.current.forEach(clearTimeout);
      timers.current = [];
      SEGMENTS.forEach((seg) => cancelAnimation(values[seg]));
    };
    // The reveal plays once per mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!skip) return;
    [tickIn, turnOut, turnIn, swell, settle, ringP].forEach((v) => {
      cancelAnimation(v);
      v.value = 1;
    });
    finish();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [skip]);

  const ringColour = def.kind === 'standard' ? STANDARD_BAR_COLOURS[0] : KIND_FIELD[def.kind];

  const ringStyle = useAnimatedStyle(() => ({
    opacity: ringP.value <= 0 ? 0 : 0.6 * (1 - ringP.value),
    transform: [{ scale: 1 + 0.8 * ringP.value }],
  }));
  const frontStyle = useAnimatedStyle(() => ({
    opacity: turnOut.value >= 1 ? 0 : tickIn.value,
    transform: [
      { perspective: PERSPECTIVE },
      { rotateY: `${90 * turnOut.value}deg` },
      { scale: 0.8 + 0.2 * tickIn.value },
    ],
  }));
  const frontDimStyle = useAnimatedStyle(() => ({ opacity: REVEAL_DIM * turnOut.value }));
  const backStyle = useAnimatedStyle(() => ({
    opacity: turnOut.value >= 1 ? 1 : 0,
    transform: [
      { perspective: PERSPECTIVE },
      { rotateY: `${-90 + 90 * turnIn.value}deg` },
      { scale: 1 + 0.1 * swell.value * (1 - settle.value) },
    ],
  }));
  const backDimStyle = useAnimatedStyle(() => ({ opacity: REVEAL_DIM * (1 - turnIn.value) }));

  return (
    <View style={[styles.stage, { width: stage, height: stage }]} accessible accessibilityLabel={def.name}>
      {reduced ? (
        <CrestMark id={id} size={size} />
      ) : (
        <>
          {ring ? (
            <Animated.View
              pointerEvents="none"
              style={[styles.ring, { width: stage - 8, height: stage - 8, borderRadius: (stage - 8) / 2, borderColor: ringColour }, ringStyle]}
            />
          ) : null}
          <Animated.View pointerEvents="none" style={[styles.layer, frontStyle]}>
            {face === 'locked' ? (
              <>
                {/* A crest earned later: its own grey locked face turns over, dimmed by its own shield shape. */}
                <CrestMark id={id} size={size} locked />
                <Animated.View pointerEvents="none" testID="crest-reveal-dim-front" style={[styles.dimShield, frontDimStyle]}>
                  <Svg width={size} height={size} viewBox="0 0 24 24">
                    <Path d={SHIELD_PATH} fill="#000" />
                  </Svg>
                </Animated.View>
              </>
            ) : (
              <>
                {/* Today's tick, as the join screen draws it: the `you` disc with the check. */}
                <View style={[styles.tick, { backgroundColor: colors.you }]}>
                  <Icon name="check" size="title" tone="onYou" />
                </View>
                {/* The dim: a black disc the tick's own shape, over the tick. */}
                <Animated.View pointerEvents="none" testID="crest-reveal-dim-front" style={[styles.tick, styles.dimDisc, frontDimStyle]} />
              </>
            )}
          </Animated.View>
          <Animated.View pointerEvents="none" style={[styles.layer, backStyle]}>
            <CrestMark id={id} size={size} />
            {/* The dim: a black shield the crest's own shape, over the crest. */}
            <Animated.View pointerEvents="none" testID="crest-reveal-dim-back" style={[styles.dimShield, backDimStyle]}>
              <Svg width={size} height={size} viewBox="0 0 24 24">
                <Path d={SHIELD_PATH} fill="#000" />
              </Svg>
            </Animated.View>
          </Animated.View>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  stage: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  layer: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
  },
  ring: {
    position: 'absolute',
    borderWidth: 3,
  },
  tick: {
    width: TICK,
    height: TICK,
    borderRadius: TICK / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dimDisc: {
    position: 'absolute',
    backgroundColor: '#000',
  },
  dimShield: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
  },
});

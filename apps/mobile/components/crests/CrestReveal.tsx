/* eslint-disable @typescript-eslint/no-use-before-define -- RN styles-at-bottom idiom: `styles` is declared below and only referenced inside the render, which runs after module init, so there is no TDZ. See CLAUDE.md ("ESLint (mobile)"). */
import { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import Animated, { cancelAnimation, Easing, Extrapolation, interpolate, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { CrestMark } from '@/components/crests/CrestMark';
import { Icon } from '@/components/sp/Icon';
import { useMotion } from '@/components/sp/motion';
import { useTheme } from '@/components/sp/ThemeProvider';
import { crestDef, type CrestId } from '@/lib/crests/catalog';
import { KIND_FIELD, STANDARD_BAR_COLOURS } from '@/lib/crests/crestArt';

// Crests: the reveal (his pick "1, the tick turns over", 2026-12-03; board docs/design/screens/crest-reveal-1125.jsx, version 1).
// Today's tick pops in, turns like a coin, and its back is the crest, which lands with a small bounce and a ring of its colour
// (1.4 s). One tap on the phone as it lands (a haptic); NO sound (he named only the number, the board says 1 needs none).
// Guardrails from the plan: never a tap or a wait added; a tap anywhere skips to the end (the host passes `skip`); with Reduce
// Motion the crest is simply there. Transforms and opacity only. No new words: the crest's own name is what VoiceOver reads.
//
// The timeline is the board's keyframes (seconds of the 1.4 s loop): the tick eases in 0 to 0.25, holds to 0.35, turns edge-on
// by 0.6; the crest turns in from the edge by 0.9, swells to 1.1 by 1.0 and settles by 1.15; the ring leaves from 0.9 to 1.4.

const END = 1.4;
const TURN_START = 0.35;
const LAND = 0.9;
const PERSPECTIVE = 420;
const CLAMP = Extrapolation.CLAMP;

export interface CrestRevealProps {
  id: CrestId;
  /** The crest's size; the stage is 8pt larger each way. 88 where today's 72pt tick sits. */
  size?: number;
  /** The tick is ALREADY on screen (the join screen's own pop): start from the tick fully shown, about to turn. */
  fromTick?: boolean;
  /** Goes true on a tap: jump to the end at once. */
  skip?: boolean;
  /** Called once, when the crest is at rest (the end, a skip, or at once under Reduce Motion). */
  onDone?: () => void;
}

export function CrestReveal({ id, size = 88, fromTick = false, skip = false, onDone }: CrestRevealProps) {
  const { colors } = useTheme();
  const { reduced } = useMotion();
  const def = crestDef(id);
  const stage = size + 8;
  const t = useSharedValue(reduced ? END : fromTick ? TURN_START : 0);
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

  useEffect(() => {
    if (reduced) {
      finish();
      return undefined;
    }
    const from = fromTick ? TURN_START : 0;
    t.value = from;
    t.value = withTiming(END, { duration: (END - from) * 1000, easing: Easing.linear });
    // One tap as the crest lands.
    timers.current.push(setTimeout(() => { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {}); }, Math.max(LAND - from, 0) * 1000));
    timers.current.push(setTimeout(finish, (END - from) * 1000));
    return () => {
      timers.current.forEach(clearTimeout);
      timers.current = [];
      cancelAnimation(t);
    };
    // The reveal plays once per mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!skip) return;
    cancelAnimation(t);
    t.value = END;
    finish();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [skip]);

  const ringColour = def.kind === 'standard' ? STANDARD_BAR_COLOURS[0] : KIND_FIELD[def.kind];

  const ringStyle = useAnimatedStyle(() => ({
    opacity: interpolate(t.value, [0, LAND, LAND + 0.01, END], [0, 0, 0.6, 0], CLAMP),
    transform: [{ scale: interpolate(t.value, [LAND, END], [1, 1.8], CLAMP) }],
  }));
  const frontStyle = useAnimatedStyle(() => ({
    opacity: interpolate(t.value, [0, 0.25, 0.6, 0.601], [0, 1, 1, 0], CLAMP),
    transform: [
      { perspective: PERSPECTIVE },
      { rotateY: `${interpolate(t.value, [TURN_START, 0.6], [0, 90], CLAMP)}deg` },
      { scale: interpolate(t.value, [0, 0.25], [0.8, 1], CLAMP) },
    ],
  }));
  const backStyle = useAnimatedStyle(() => ({
    opacity: interpolate(t.value, [0.6, 0.601], [0, 1], CLAMP),
    transform: [
      { perspective: PERSPECTIVE },
      { rotateY: `${interpolate(t.value, [0.6, LAND], [-90, 0], CLAMP)}deg` },
      { scale: interpolate(t.value, [LAND, 1.0, 1.15], [1, 1.1, 1], CLAMP) },
    ],
  }));

  return (
    <View style={[styles.stage, { width: stage, height: stage }]} accessible accessibilityLabel={def.name}>
      {reduced ? (
        <CrestMark id={id} size={size} />
      ) : (
        <>
          <Animated.View
            pointerEvents="none"
            style={[styles.ring, { width: stage - 8, height: stage - 8, borderRadius: (stage - 8) / 2, borderColor: ringColour }, ringStyle]}
          />
          <Animated.View pointerEvents="none" style={[styles.layer, frontStyle]}>
            {/* Today's tick, as the join screen draws it: the `you` disc with the check. */}
            <View style={[styles.tick, { backgroundColor: colors.you }]}>
              <Icon name="check" size="title" tone="onYou" />
            </View>
          </Animated.View>
          <Animated.View pointerEvents="none" style={[styles.layer, backStyle]}>
            <CrestMark id={id} size={size} />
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
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

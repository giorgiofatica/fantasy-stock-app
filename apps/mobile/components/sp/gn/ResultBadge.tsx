/* eslint-disable @typescript-eslint/no-use-before-define -- RN styles-at-bottom idiom: `styles` is declared below and only referenced inside the render, which runs after module init, so there is no TDZ. See CLAUDE.md ("ESLint (mobile)"). */
import { useEffect } from 'react';
import { StyleSheet } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';

import { radius } from '@/constants/tokens';
import { Text } from '@/components/sp/Text';
import { useTheme } from '@/components/sp/ThemeProvider';
import { useMotion } from '@/components/sp/motion';
import { RESULT_BADGE_H, RESULT_BADGE_PAD, RESULT_BADGE_PT, resultBadgeWidth } from '@/components/sp/logic/scoreboardFit';
import type { ResultBadgeLook } from '@/lib/game/resultBadge';

/** A finished game's W / L / T beside a name. `play`: the once-only reveal (G3), the badge rises in where the winner band did;
 * false, or Reduce Motion, and it is simply there. VoiceOver hears the result in the half's own label, so the badge is silent. */
export function ResultBadge({ look, scale, play }: { look: ResultBadgeLook; scale: number; play: boolean }) {
  const { colors } = useTheme();
  const { reduced, duration, easing, withTiming } = useMotion();
  const progress = useSharedValue(play && !reduced ? 0 : 1);

  useEffect(() => {
    if (!play || reduced) return;
    progress.value = withTiming(1, { duration: duration.slow, easing: easing.settle });
    // Mount-only: the reveal plays once per matchup-week (useRevealOnce).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [play]);

  const rise = useAnimatedStyle(() => ({ opacity: progress.value, transform: [{ translateY: (1 - progress.value) * 12 }] }));
  const filled = look.fill !== null;
  const ink = look.fill === 'you' ? colors.onYou : look.fill === 'text' ? colors.bg : colors.text;

  return (
    <Animated.View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        styles.badge,
        { minWidth: resultBadgeWidth(look.letter, scale), height: RESULT_BADGE_H * scale },
        look.fill ? { backgroundColor: colors[look.fill] } : { borderWidth: 1.5, borderColor: colors.text2 },
        rise,
      ]}
    >
      <Text variant="caption" color={ink} allowFontScaling={false} style={[styles.letter, { fontSize: RESULT_BADGE_PT * scale, lineHeight: RESULT_BADGE_PT * scale * 1.2 }]} testID={filled ? 'result-badge-filled' : 'result-badge'}>
        {look.letter}
      </Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  badge: {
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: RESULT_BADGE_PAD,
    borderRadius: radius.sm,
  },
  letter: {
    fontWeight: '800',
  },
});

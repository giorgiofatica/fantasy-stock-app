/* eslint-disable @typescript-eslint/no-use-before-define -- RN styles-at-bottom idiom: `styles` is declared below and only referenced inside the render, which runs after module init, so there is no TDZ. See CLAUDE.md ("ESLint (mobile)"). */
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { radius, space } from '@/constants/tokens';
import { Icon } from '@/components/sp/Icon';
import { Sheet, SheetBody } from '@/components/sp/Sheet';
import { Text } from '@/components/sp/Text';
import { useTheme } from '@/components/sp/ThemeProvider';
import { IntroScene } from '@/components/shell/onboarding/IntroScene';
import { SCENE_H, SCENE_W } from '@/components/shell/onboarding/introSceneLogic';
import { ONBOARDING_CARDS } from '@/components/shell/onboarding/sampleData';

// Onboarding W4 — "How it works" in Profile (board #1.3 frame 8): the three onboarding cards,
// still, for anyone who skipped them or wants them again. Each row is the card's own line (Giorgio's
// words, unchanged) beside a thumbnail of its scene: the SAME scene the cards use ("One line",
// IntroScene.tsx), at that card's finished frame, no motion. The thumbnails are decorative: the
// line carries the meaning.

/** The scene is drawn at the thumbnail's own height; it scales from the board's SCENE_H and shows one card's screen. */
const THUMB = { width: Math.round((SCENE_W * 124) / SCENE_H), height: 124 } as const;

export function HowItWorksSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Sheet visible={visible} onClose={onClose}>
      {/* No commit action (the × is the only control): the content just scrolls when the sheet reaches its ceiling. */}
      <SheetBody contentContainerStyle={[styles.body, { paddingBottom: Math.max(insets.bottom, space[5]) + space[3] }]}>
        <View style={styles.header}>
          <Text variant="title" accessibilityRole="header">
            How it works
          </Text>
          <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" style={styles.close}>
            <View>
              <Icon name="close" size="title" tone="text2" />
            </View>
          </Pressable>
        </View>
        {ONBOARDING_CARDS.map((line, i) => {
          return (
            <View key={line} style={styles.row}>
              <View
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
                pointerEvents="none"
                style={[styles.thumb, THUMB, { backgroundColor: colors.inset }]}
              >
                <IntroScene card={i} height={THUMB.height} still />
              </View>
              <Text variant="headline" numberOfLines={0} maxFontSizeMultiplier={1.4} style={styles.line}>
                {line}
              </Text>
            </View>
          );
        })}
      </SheetBody>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: {
    paddingHorizontal: space[6],
    paddingTop: space[3],
    gap: space[4],
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  close: {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[4],
  },
  thumb: {
    borderRadius: radius.md + 2,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  line: {
    flex: 1,
  },
});

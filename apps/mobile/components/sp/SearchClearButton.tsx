/* eslint-disable @typescript-eslint/no-use-before-define -- RN styles-at-bottom idiom: `styles` is declared below and only referenced inside the render, which runs after module init, so there is no TDZ. See CLAUDE.md ("ESLint (mobile)"). */
// The clear (x) at the right end of a search field that has text (Giorgio, 2026-12-11: "in the search bar there should be a way to clear
// the text"). Ours, not iOS's `clearButtonMode`: the native button keeps the size it was created at when Dynamic Type changes while the
// field is focused (L to AX5 left a speck, AX5 to L left a disc bigger than the field), and a focused field cannot be remounted without
// dropping the keyboard (useInputRemountKey). This one is plain views, so it follows the scale like everything beside it.
//
// A tap empties the text and gives the focus back to the field (the keyboard stays up); the caller does the emptying, exactly as if the
// last character had been deleted. The touch area is 44 x 44 whatever the glyph, and it stays 44 wide at AX5 so typed text never runs under it.
import { Pressable, StyleSheet, useWindowDimensions, View, type StyleProp, type ViewStyle } from 'react-native';
import { Icon } from './Icon';
import { useTheme } from './ThemeProvider';
import { COPY } from '@/lib/money/moneyCopy';

/** The touch area's side: the field reserves this much at its right end while the x shows. */
export const SEARCH_CLEAR_HIT = 44;
const DISC = 22;
const GLYPH = 14;
/** The disc follows the typed text's size (the Design Lead, 2026-12-11), up to this much: 22pt grows to about 31pt at AX5. The 44pt
 * touch area never changes. */
export const SEARCH_CLEAR_MAX_SCALE = 1.4;
export const clearDiscPt = (fontScale: number): number => DISC * Math.min(Math.max(fontScale, 1), SEARCH_CLEAR_MAX_SCALE);

export function SearchClearButton({ onPress, style }: { onPress: () => void; style?: StyleProp<ViewStyle> }) {
  const { colors } = useTheme();
  const { fontScale } = useWindowDimensions();
  const disc = clearDiscPt(fontScale);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={COPY.searchClear}
      onPress={onPress}
      style={[styles.hit, style]}
      testID="search-clear"
    >
      <View style={[styles.disc, { backgroundColor: colors.text2, width: disc, height: disc, borderRadius: disc / 2 }]}>
        <Icon name="close" size="caption" tone="surface" pt={(GLYPH * disc) / DISC} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  hit: { width: SEARCH_CLEAR_HIT, height: SEARCH_CLEAR_HIT, alignItems: 'center', justifyContent: 'center' },
  disc: { width: DISC, height: DISC, borderRadius: DISC / 2, alignItems: 'center', justifyContent: 'center', opacity: 0.55 },
});

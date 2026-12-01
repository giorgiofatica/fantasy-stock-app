/* eslint-disable @typescript-eslint/no-use-before-define -- RN styles-at-bottom idiom: `styles` is declared below and only referenced inside the render, which runs after module init, so there is no TDZ. See CLAUDE.md ("ESLint (mobile)"). */
/**
 * WaiverOrderSheetBody: "Waiver order", the whole league's order, yours bold on the you-tint (board #call-stocks-tab-lists, the sheet
 * behind the Claims view's first row; own name bold on the tint, no "(you)", S-10). The order is public to the league; claims are not.
 */
import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Icon } from '@/components/sp/Icon';
import { SheetBody } from '@/components/sp/Sheet';
import { Text } from '@/components/sp/Text';
import { useTheme } from '@/components/sp/ThemeProvider';
import { radius, space } from '@/constants/tokens';
import { CLAIM_COPY } from '@/lib/claims/copy';
import type { WaiverRow } from '@/lib/claims/claims';
import { useManagerNames } from '@/lib/activity/useManagerNames';

const TEXT_MAX_SCALE = 1.6;

export function WaiverOrderSheetBody({ order, onClose }: { order: readonly WaiverRow[]; onClose: () => void }) {
  const { colors } = useTheme();
  const names = useManagerNames();
  return (
    <SheetBody contentContainerStyle={styles.content}>
      <View style={styles.head}>
        <Text variant="title" maxFontSizeMultiplier={TEXT_MAX_SCALE} accessibilityRole="header" style={styles.extraBold}>{CLAIM_COPY.waiverOrder}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} hitSlop={4} style={styles.close}>
          <Icon name="close" size="body" tone="text2" />
        </Pressable>
      </View>
      {order.map((r, i) => {
        const me = names.isMe(r.userId);
        return (
          <View key={r.userId} accessible accessibilityLabel={`${i + 1}, ${names.nameOf(r.userId)}`} style={[styles.row, me ? { backgroundColor: colors.youTint } : null]}>
            <Text variant="callout" tone="secondary" maxFontSizeMultiplier={TEXT_MAX_SCALE} style={styles.number}>{i + 1}</Text>
            <Text variant="body" maxFontSizeMultiplier={TEXT_MAX_SCALE} style={[styles.name, me ? styles.extraBold : null]}>{names.nameOf(r.userId)}</Text>
          </View>
        );
      })}
    </SheetBody>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: space[6], paddingBottom: space[7], gap: space[2] },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space[4] },
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: space[4], minHeight: 44, paddingHorizontal: space[4], borderRadius: radius.md },
  number: { minWidth: 20, fontVariant: ['tabular-nums'] },
  name: { flex: 1 },
  extraBold: { fontWeight: '800' },
});

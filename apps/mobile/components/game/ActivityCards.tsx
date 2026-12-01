/* eslint-disable @typescript-eslint/no-use-before-define -- RN styles-at-bottom idiom: `styles` is declared below and only referenced inside the render, which runs after module init, so there is no TDZ. See CLAUDE.md ("ESLint (mobile)"). */
/**
 * ActivityCards: the card both Activity and the Claims report draw (board #call-league-activity, A): the manager (initials; yours in your
 * colour), the time or "Priority: 1st" at the right, then "+ Bought AMGN … $187.20" and "− Sold DIS … $112.40". The "+" is the buy
 * teal. A figure with no price reads "–".
 */
import React from 'react';
import { StyleSheet, View } from 'react-native';

import { Icon } from '@/components/sp/Icon';
import { Text } from '@/components/sp/Text';
import { useTheme } from '@/components/sp/ThemeProvider';
import { discInitials, initialFontSize } from '@/components/sp/logic/avatar';
import { radius, space } from '@/constants/tokens';
import { CLAIM_COPY } from '@/lib/claims/copy';
import type { TradeLine } from '@/lib/activity/activity';
import { keepMoney, keepTime } from '@/lib/game/keepDots';
import { priceLabel } from '@/lib/game/queueRow';

export const ACTIVITY_TEXT_MAX_SCALE = 1.3;
const DISC = 24;

export function TradeCard({ name, me, right, fills }: { name: string; me: boolean; right: string | null; fills: { buy: TradeLine | null; sell: TradeLine | null }[] }) {
  const { colors } = useTheme();
  const lines = fills.flatMap((f) => [...(f.buy ? [{ kind: 'buy' as const, ...f.buy }] : []), ...(f.sell ? [{ kind: 'sell' as const, ...f.sell }] : [])]);
  const spoken = [name, right, ...lines.map((l) => `${l.kind === 'buy' ? CLAIM_COPY.bought : CLAIM_COPY.sold} ${l.symbol} ${priceLabel(l.price)}`)].filter(Boolean).join(', ');
  return (
    <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.rim }]} accessible accessibilityLabel={spoken}>
      <View style={styles.who}>
        <View style={[styles.disc, { backgroundColor: me ? colors.you : colors.inset }]}>
          {/* Inside a fixed disc: it never scales with the text size (as sp/Avatar). */}
          <Text variant="caption" color={me ? colors.onYou : colors.text} allowFontScaling={false} style={[styles.extraBold, styles.initials]}>{discInitials(name, DISC)}</Text>
        </View>
        <Text variant="callout" color={me ? colors.youText : undefined} maxFontSizeMultiplier={ACTIVITY_TEXT_MAX_SCALE} style={[styles.name, styles.extraBold]}>{name}</Text>
        {right ? <Text variant="caption" tone="secondary" maxFontSizeMultiplier={ACTIVITY_TEXT_MAX_SCALE} style={styles.right}>{keepTime(right)}</Text> : null}
      </View>
      {lines.map((l, i) => (
        <View key={`${l.kind}-${l.symbol}-${i}`} style={styles.line}>
          <View style={styles.mark}>
            <Icon name={l.kind === 'buy' ? 'add' : 'remove'} size="caption" tone={l.kind === 'buy' ? 'accent' : 'text2'} />
          </View>
          <Text variant="callout" tone="secondary" maxFontSizeMultiplier={ACTIVITY_TEXT_MAX_SCALE}>{l.kind === 'buy' ? CLAIM_COPY.bought : CLAIM_COPY.sold}</Text>
          <Text variant="callout" maxFontSizeMultiplier={ACTIVITY_TEXT_MAX_SCALE} style={styles.extraBold}>{l.symbol}</Text>
          <Text variant="callout" tone="secondary" maxFontSizeMultiplier={ACTIVITY_TEXT_MAX_SCALE} style={styles.price}>{keepMoney(priceLabel(l.price))}</Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: space[3], paddingVertical: space[4], paddingHorizontal: space[4], borderRadius: radius.lg, borderWidth: 1 },
  who: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space[3] },
  disc: { width: DISC, height: DISC, borderRadius: DISC / 2, alignItems: 'center', justifyContent: 'center' },
  name: { flex: 1, minWidth: 0 },
  right: { marginLeft: 'auto', fontWeight: '600' },
  line: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space[3] },
  mark: { width: 20, alignItems: 'center' },
  initials: { fontSize: initialFontSize(DISC), lineHeight: initialFontSize(DISC) + 3 },
  price: { marginLeft: 'auto', fontVariant: ['tabular-nums'] },
  extraBold: { fontWeight: '800' },
});

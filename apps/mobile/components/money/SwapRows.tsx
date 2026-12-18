/* eslint-disable @typescript-eslint/no-use-before-define -- RN styles-at-bottom idiom: `styles` is declared below and only referenced inside the render, which runs after module init, so there is no TDZ. See CLAUDE.md ("ESLint (mobile)"). */
/**
 * SwapRows: the rows the claim composer and the sell-to-buy confirm step share (board #call-sell-to-buy, approved 2026-12-17): one row is a mark
 * ("+" in the buy or claim colour, "−" in the loss fill for the stock sold, an empty ring for another holding), the ticker badge, the
 * symbol and company, and an amount; and the ONE statement at the top of a list, an alert row: the "!" icon, the words, the ×.
 *
 * Moved out of ClaimComposer unchanged, so the two sheets can never draw a row differently.
 */
import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';

import { Icon } from '@/components/sp/Icon';
import { Text } from '@/components/sp/Text';
import { useTheme } from '@/components/sp/ThemeProvider';
import type { AmountFit } from '@/components/sp/useAmountFit';
import { space } from '@/constants/tokens';
import { KEEP_WHOLE, NBSP, keepLastPair, keepMoney, keepShares } from '@/lib/game/keepDots';

/** The rows' text follows Dynamic Type to 1.6× (the sheet's ceiling). */
export const ROW_TEXT_MAX_SCALE = 1.6;
/** The mark's disc and the row's lead disc (the ticker badge's own size is 40). */
export const MARK = 24;
export const LEAD = 40;
/** The statement's own ceiling (board: 17/800, breaks between its sentences first). */
const STATEMENT_MAX_SCALE = 1.45;

/** "buy": the buy colour (accent). "claim": the claim's rust. */
export type MarkTone = 'buy' | 'claim';
export type MarkKind = 'add' | 'drop' | 'pay' | 'other' | 'none';

/** The mark: + in the sheet's colour, − in the loss fill (the stock sold), a tick in the accent (the slot that pays), a ring (another holding). */
export function Mark({ kind, tone = 'claim' }: { kind: MarkKind; tone?: MarkTone }) {
  const { colors } = useTheme();
  if (kind === 'none') return <View style={styles.mark} />;
  if (kind === 'other') return <View style={[styles.mark, styles.ring, { borderColor: colors.borderStrong }]} />;
  const add = tone === 'buy' ? colors.accent : colors.claim;
  const fill = kind === 'add' ? add : kind === 'drop' ? colors.lossFill : colors.accent;
  const ink = kind === 'add' ? (tone === 'buy' ? 'onAccent' : 'onClaim') : kind === 'drop' ? 'onYou' : 'onAccent';
  return (
    <View style={[styles.mark, { backgroundColor: fill }]}>
      <Icon name={kind === 'add' ? 'add' : kind === 'drop' ? 'remove' : 'check'} size="caption" tone={ink} />
    </View>
  );
}

export interface LineProps {
  mark: MarkKind;
  markTone?: MarkTone;
  lead: React.ReactNode;
  title: string;
  sub: string | null;
  trailing?: string;
  amount?: { text: string | null; fit: AmountFit };
  action?: React.ReactNode;
  label: string;
  selected?: boolean;
  /** A holding that cannot be sold now (no live price): dimmed, not tappable, not announced as a choice. */
  dim?: boolean;
  onPress?: () => void;
  /** A hairline under the row (default on). The last row of a block draws none. */
  rule?: boolean;
  testID: string;
}

/** One row. A button on the row (the close x) stays its own element: inside an accessible group VoiceOver could not reach it. */
export function Line({ mark, markTone, lead, title, sub, trailing, amount, action, label, selected, dim, onPress, rule = true, testID }: LineProps) {
  const { colors } = useTheme();
  const body = (
    <>
      <Mark kind={mark} tone={markTone} />
      <View style={dim ? styles.dim : null}>{lead}</View>
      <View style={styles.lineText}>
        <Text variant="callout" maxFontSizeMultiplier={ROW_TEXT_MAX_SCALE} style={[styles.extraBold, dim ? styles.dimText : null]}>{title}</Text>
        {sub ? <Text variant="caption" tone="secondary" maxFontSizeMultiplier={ROW_TEXT_MAX_SCALE} numberOfLines={2}>{keepLastPair(keepShares(sub).replace(/≈ /g, `≈${NBSP}`))}</Text> : null}
      </View>
      {trailing ? <Text variant="callout" maxFontSizeMultiplier={ROW_TEXT_MAX_SCALE} style={styles.trailing}>{keepMoney(trailing)}</Text> : null}
      {/* The column's one fitted size; an amount still being read holds its width, unseen. */}
      {amount ? <Text variant="callout" {...amount.fit.textProps} style={[styles.trailing, amount.fit.textStyle, amount.text === null ? styles.unread : null]}>{amount.text ?? AMOUNT_HOLD}</Text> : null}
    </>
  );
  const style = [styles.line, rule ? { borderBottomColor: colors.border, borderBottomWidth: StyleSheet.hairlineWidth } : null];
  if (action) {
    return (
      <View style={style}>
        <View style={styles.lineBody} accessible accessibilityLabel={label} testID={testID}>{body}</View>
        {action}
      </View>
    );
  }
  if (!onPress) {
    return <View style={style} accessible accessibilityLabel={label} testID={testID}>{body}</View>;
  }
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected: !!selected }} accessibilityLabel={label} onPress={onPress} style={style} testID={testID}>
      {body}
    </Pressable>
  );
}

/** Stands in for an amount still being read, unseen, so the row does not move when it lands. */
export const AMOUNT_HOLD = '$000.00';

/** A reason, in the loss colour, aligned under the row's text (the board's). */
export function Cant({ text }: { text: string }) {
  const { colors } = useTheme();
  return <Text variant="callout" color={colors.loss} maxFontSizeMultiplier={ROW_TEXT_MAX_SCALE} accessibilityRole="alert" style={styles.cant}>{text}</Text>;
}

/** The board's "!": a filled disc with the mark knocked out, in the text colour, on the sheet's surface. */
function Bang() {
  const { colors } = useTheme();
  return (
    <Svg width={22} height={22} viewBox="0 0 24 24" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Circle cx={12} cy={12} r={11} fill={colors.text} />
      <Path d="M12 6.4v6.8" stroke={colors.surface} strokeWidth={2.6} strokeLinecap="round" />
      <Circle cx={12} cy={17.2} r={1.6} fill={colors.surface} />
    </Svg>
  );
}

/**
 * The statement's text for the screen: a short sentence never breaks inside itself (so a wrap falls BETWEEN the sentences first), a long one wraps
 * freely, and the last two words always stay together so no word is left alone on the last line (keepDots.ts). Display only; VoiceOver reads the
 * plain words.
 */
export function statementRun(sentences: readonly string[]): string {
  const whole = sentences.map((s) => (s.length <= KEEP_WHOLE ? s.replace(/ /g, NBSP) : s));
  return keepLastPair(whole.join(' '));
}

/**
 * THE STATEMENT: one alert row at the top of the list (Giorgio, 2026-12-17: one statement, never a title with a line under it, no box for the
 * incoming stock, no heading over the list). The "!" icon, the words (17/800), then the ×. A break falls between the sentences first (statementRun).
 */
export function Statement({ sentences, onClose, testID = 'swap-statement' }: { sentences: readonly string[]; onClose: () => void; testID?: string }) {
  const spoken = sentences.join(' ');
  // Not known yet (no sentences): the row is empty at its height, so nothing shows that then changes. The x stays: the sheet needs a way out.
  const known = sentences.length > 0;
  return (
    <View style={styles.statementRow}>
      <View style={styles.statementBody} accessible={known} accessibilityRole={known ? 'alert' : undefined} accessibilityLabel={known ? spoken : undefined} testID={testID}>
        {known ? <Bang /> : null}
        {known ? (
          <Text variant="callout" maxFontSizeMultiplier={STATEMENT_MAX_SCALE} style={styles.statementText}>
            {statementRun(sentences)}
          </Text>
        ) : null}
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} hitSlop={4} style={styles.close} testID="claim-composer-close">
        <Icon name="close" size="body" tone="text2" />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  // The x reaches into the sheet's padding, near the amounts' right edge, as on the board.
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', marginRight: -12 },
  lineBody: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: space[4] },
  unread: { opacity: 0 },
  line: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: space[4], paddingVertical: space[3] },
  lineText: { flex: 1, minWidth: 0, gap: space[1] },
  mark: { width: MARK, height: MARK, borderRadius: MARK / 2, alignItems: 'center', justifyContent: 'center' },
  ring: { borderWidth: 2 },
  dim: { opacity: 0.45 },
  dimText: { opacity: 0.55 },
  trailing: { fontWeight: '800', fontVariant: ['tabular-nums'] },
  // Aligned with the row's text: the mark, the gap, the disc and the gap before it.
  cant: { fontWeight: '600', paddingVertical: space[3], paddingLeft: MARK + LEAD + space[4] * 2 },
  extraBold: { fontWeight: '800' },
  statementRow: { flexDirection: 'row', alignItems: 'center', minHeight: 44 },
  statementBody: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: space[3] },
  statementText: { flex: 1, minWidth: 0, fontWeight: '800', fontSize: 17, lineHeight: 22 },
});

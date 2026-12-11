/* eslint-disable @typescript-eslint/no-use-before-define -- RN styles-at-bottom idiom: `styles` is declared below and only referenced inside the render, which runs after module init, so there is no TDZ. See CLAUDE.md ("ESLint (mobile)"). */
import { forwardRef, useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';

import { radius, space } from '@/constants/tokens';
import { Text } from '@/components/sp/Text';
import { useTheme } from '@/components/sp/ThemeProvider';
import { PressableScale } from '@/components/sp/PressableScale';
import { CategoryPill, ROW_PILL_MAX_SCALE } from '@/components/sp/gn/CategoryPill';
import type { Category } from '@/components/sp/logic/gameNight';
import { TRAIL_SHARE, VALUE_LINE, VALUE_MAX_SCALE, VALUE_PT } from '@/components/sp/logic/holdingFit';
import { fitAmounts, ownSize } from '@/components/sp/logic/numberFit';
import { TickerBadge } from '@/components/sp/gn/TickerBadge';
import { keepShares } from '@/lib/game/keepDots';
import type { HoldingRow as HoldingRowData } from '@/lib/money/portfolioView';

// Stockpile — <HoldingRow>, Game Night (W4 Portfolio; the board's Portfolio frame, A): one
// holding as a roster row. The ticker disc (40pt, `inset`), the ticker in `ticker` (16/800)
// with its slot pill in slotted leagues (a category's CategoryPill, a price tier's band), the
// company and shares under it; on the right the value (15/800, tabular) and today's percent
// in its sign's colour. NO sparkline (Giorgio, 2026-10-12: "I don't want that like line thing
// there visible"): the player card carries the lines. No rule between rows: separation is
// space (§9C rule 2). The whole row is one 44pt+ target that opens the player card.

/** The row's small text never outgrows the ticker beside it, nor the value: 1.3× at most. */
export const ROW_TEXT_MAX_SCALE = 1.3;
const NBSP = '\u00a0';
/** Today's percent: caption 12pt / 16 (the row's 1.3x cap). */
const TODAY_PT = 12;
const TODAY_LINE = 16;
// The disc's ticker (<TickerBadge>, pick A: no floor) and the value (floor 0.75) are fitted by a MEASURED scale
// (components/sp/logic/holdingFit), never by iOS's adjustsFontSizeToFit: on a frame not yet laid out it
// shrank the first row's two texts to ~40% at AX5 (the finished manager portfolio, DL gate 2026-11-18).

export interface HoldingRowProps {
  row: HoldingRowData;
  /** The slot pill: a category slot's category, a price tier's band; none when unslotted. */
  pill: { category: Category } | { slot: string } | null;
  /** Opens the player card. Absent: the row is information only (a leaguemate's stock whose
   * card can't be whole), drawn as a plain row, never a button that does nothing. */
  onPress?: () => void;
}

export const HoldingRow = forwardRef<View, HoldingRowProps>(function HoldingRow({ row, pill, onPress }, ref) {
  const { colors } = useTheme();
  const { fontScale } = useWindowDimensions();
  // The row's width, once laid out (null until then: full size, never a guess).
  const [rowWidth, setRowWidth] = useState<number | null>(null);
  const tone = row.todayTone ? colors[row.todayTone] : colors.text2;
  const pillText = pill && 'slot' in pill ? pill.slot : null;
  // The value and today's percent are FITTED by the number rule (numberFit.ts), from the real glyph widths and the trail's measured
  // room (45% of the row): own size, then 80% (never under 11pt), then the cents drop (a percent only shrinks). An explicit size,
  // never iOS's adjustsFontSizeToFit, and the percent no longer wraps. Unmeasured, both stay at their own size.
  const trailRoom = rowWidth === null ? null : rowWidth * TRAIL_SHARE;
  const valueOwn = ownSize(VALUE_PT, fontScale, VALUE_MAX_SCALE);
  const valueFit = fitAmounts({ texts: [row.valueText], room: trailRoom, ownPt: valueOwn, face: 'ExtraBold' });
  const todayOwn = ownSize(TODAY_PT, fontScale, ROW_TEXT_MAX_SCALE);
  const todayFit = fitAmounts({ texts: [row.todayText ?? ''], room: trailRoom, ownPt: todayOwn, face: 'Bold', dropCents: false });
  const label = `${row.symbol}, ${row.name}, ${row.quantityText} shares, ${row.valueText}${row.todayText ? `, ${row.todayText} today` : ''}`;
  const inner = (
    <>
      <TickerBadge symbol={row.symbol} />
      <View style={styles.lead}>
        <View style={styles.tickerLine}>
          <Text variant="ticker" maxFontSizeMultiplier={ROW_TEXT_MAX_SCALE}>{row.symbol}</Text>
          {pill && 'category' in pill ? <CategoryPill category={pill.category} size="row" /> : null}
          {pillText ? (
            <View style={[styles.slotPill, { backgroundColor: colors.inset }]}>
              <Text variant="caption" maxFontSizeMultiplier={ROW_PILL_MAX_SCALE} style={styles.bold}>{pillText}</Text>
            </View>
          ) : null}
        </View>
        {/* Two Texts (W4 DL gate): the company truncates, " · N sh" never does. */}
        <View style={styles.subLine}>
          <Text testID="holding-row-company" variant="caption" tone="secondary" maxFontSizeMultiplier={ROW_TEXT_MAX_SCALE} numberOfLines={1} style={styles.company}>
            {row.name}
          </Text>
          <Text testID="holding-row-shares" variant="caption" tone="secondary" maxFontSizeMultiplier={ROW_TEXT_MAX_SCALE} numberOfLines={1} style={styles.shares}>
            {`${NBSP}· ${keepShares(`${row.quantityText} sh`)}`}
          </Text>
        </View>
      </View>
      <View style={styles.trail}>
        {/* A money number: 700 (800 is for game numbers, §9C rule 5). */}
        <Text variant="score.sm" allowFontScaling={false} numberOfLines={1} style={[styles.money, { fontSize: valueFit.fontPt, lineHeight: Math.round(ownSize(VALUE_LINE, fontScale, VALUE_MAX_SCALE) * (valueFit.fontPt / valueOwn)) }]}>{valueFit.texts[0]}</Text>
        {row.todayText ? (
          <Text variant="caption" allowFontScaling={false} numberOfLines={1} color={tone} style={[styles.bold, styles.tabular, { fontSize: todayFit.fontPt, lineHeight: Math.round(ownSize(TODAY_LINE, fontScale, ROW_TEXT_MAX_SCALE) * (todayFit.fontPt / todayOwn)) }]}>{todayFit.texts[0]}</Text>
        ) : null}
      </View>
    </>
  );
  return (
    <View ref={ref} collapsable={false} onLayout={(e) => setRowWidth(e.nativeEvent.layout.width)}>
      {onPress ? (
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityHint="Opens its player card"
          onPress={onPress}
          style={styles.row}
          testID={`holding-row-${row.symbol}`}
        >
          {inner}
        </PressableScale>
      ) : (
        <View accessible accessibilityLabel={label} style={styles.row} testID={`holding-row-${row.symbol}`}>
          {inner}
        </View>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  row: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[4],
    paddingVertical: space[3],
  },
  lead: {
    flex: 1,
    minWidth: 0,
    gap: space[1],
  },
  tickerLine: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: space[3],
    rowGap: space[1],
  },
  slotPill: {
    minHeight: 20,
    paddingHorizontal: space[3],
    borderRadius: radius.pill,
    justifyContent: 'center',
  },
  trail: {
    alignItems: 'flex-end',
    gap: space[1],
    flexShrink: 0,
    maxWidth: '45%',
  },
  subLine: {
    flexDirection: 'row',
    alignItems: 'baseline',
    minWidth: 0,
  },
  company: {
    flexShrink: 1,
    minWidth: 0,
  },
  shares: {
    flexShrink: 0,
    fontVariant: ['tabular-nums'],
  },
  money: {
    fontWeight: '700',
  },
  bold: {
    fontWeight: '700',
  },
  tabular: {
    fontVariant: ['tabular-nums'],
  },
});

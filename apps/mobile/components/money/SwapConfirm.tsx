/* eslint-disable @typescript-eslint/no-use-before-define -- RN styles-at-bottom idiom: `styles` is declared below and only referenced inside the render, which runs after module init, so there is no TDZ. See CLAUDE.md ("ESLint (mobile)"). */
/**
 * SwapConfirm: the confirm step of "sell one, buy another in one go", and its Done (board #call-sell-to-buy, approved "yes to all", 2026-12-17;
 * plan 2026-12-17-sell-and-buy-in-one-go, "The app" step 4).
 *
 *   Edit                                         back to the list, the pick kept
 *   the two rows: "Buy TEO" and "Sell TEM", each with its shares and its amount; the amounts carry "≈" (the price can still move), Done none
 *   "Leftover cash"                              one line under them, only when the sale less the buy is a cent or more; never in Equal stakes
 *   a refusal's line, then the button            "Sell TEM, buy TEO" ("Buying…" in flight), or the refusal's own next step
 *   the Alpaca credit
 *
 * One request is sent, once (useTradeSubmit): never a sale followed by a buy. Every state comes from reviewMachine / reviewPresentation, the machinery
 * every other trade review uses, so a refusal here reads, retries and clears exactly as theirs do.
 */
import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Line } from '@/components/money/SwapRows';
import { Button } from '@/components/sp/Button';
import { Icon } from '@/components/sp/Icon';
import { SheetBody } from '@/components/sp/Sheet';
import { Text } from '@/components/sp/Text';
import { TickerBadge } from '@/components/sp/gn/TickerBadge';
import { useTheme } from '@/components/sp/ThemeProvider';
import { WarnPanel } from '@/components/sp/WarnPanel';
import { space } from '@/constants/tokens';
import { keepClaimsProcessing } from '@/lib/claims/copy';
import { keepLastPair, keepMoney, keepTime } from '@/lib/game/keepDots';
import { COPY } from '@/lib/money/moneyCopy';
import { confirmMessage } from '@/lib/money/swapPlan';
import type { ReviewPresentation } from '@/lib/money/reviewPresentation';
import type { Deal } from '@/lib/money/swapDeal';

const TEXT_MAX_SCALE = 1.6;

export type ConfirmNextStep = 'back_to_picker' | 'pick_stock' | 'sell_first' | 'sign_in';

const NEXT_LABEL: Record<ConfirmNextStep, string> = {
  back_to_picker: COPY.pickAnotherSale,
  pick_stock: COPY.pickAnotherStock,
  sell_first: COPY.goToPortfolio,
  sign_in: COPY.signIn,
};

export interface SwapConfirmProps {
  buy: string;
  sell: string;
  /** The two rows' figures: the estimate, or (done) the filled ones. */
  deal: Deal;
  /** Done: no "≈", the check and "Bought {buy}". */
  done: boolean;
  presentation: ReviewPresentation;
  /** False while the request is in flight: Edit is hidden, since leaving would drop the outcome. */
  canEdit: boolean;
  onSubmit: () => void;
  onRetry: () => void;
  onNextStep: (step: ConfirmNextStep) => void;
  onEdit: () => void;
  onDone: () => void;
}

export function SwapConfirm({ buy, sell, deal, done, presentation: p, canEdit, onSubmit, onRetry, onNextStep, onEdit, onDone }: SwapConfirmProps) {
  const { colors } = useTheme();
  const about = done ? '' : '≈ ';
  const nextStep = p.footer === 'back_to_picker' || p.footer === 'pick_stock' || p.footer === 'sell_first' || p.footer === 'sign_in' ? p.footer : null;
  const shown = confirmMessage(p, done);
  const footer = (
    <>
      {shown ? (
        shown.tone === 'warn' ? (
          <WarnPanel text={keepLastPair(keepTime(keepClaimsProcessing(shown.text)))} />
        ) : (
          <Text variant="callout" maxFontSizeMultiplier={TEXT_MAX_SCALE} tone="secondary" accessibilityRole="alert">{keepLastPair(keepTime(keepClaimsProcessing(shown.text)))}</Text>
        )
      ) : null}
      {p.button ? (
        <Button label={p.button.label} variant="primary" fullWidth disabled={!p.button.enabled} status={p.button.progress ? 'loading' : 'idle'} onPress={onSubmit} testID="swap-confirm-submit" />
      ) : null}
      {done ? <Button label="Done" variant="primary" fullWidth onPress={onDone} testID="swap-confirm-done" /> : null}
      {nextStep ? <Button label={NEXT_LABEL[nextStep]} variant="primary" fullWidth onPress={() => onNextStep(nextStep)} testID="swap-confirm-next" /> : null}
      {p.footer === 'try_again' ? <Button label={COPY.tryAgain} variant="primary" fullWidth onPress={onRetry} testID="swap-confirm-try-again" /> : null}
      <Text variant="caption" maxFontSizeMultiplier={TEXT_MAX_SCALE} tone="secondary" style={styles.center}>{COPY.alpacaCredit}</Text>
    </>
  );
  return (
    <SheetBody contentContainerStyle={styles.scrollContent} footerStyle={styles.footer} footer={footer}>
      <View style={styles.stack}>
        {done ? (
          <View style={styles.done}>
            <Icon name="check" size="medallion" tone="onYou" discTone="you" />
            <Text variant="title" accessibilityRole="header" style={[styles.title, styles.center]}>{`Bought ${buy}`}</Text>
          </View>
        ) : canEdit ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Edit" onPress={onEdit} hitSlop={4} style={styles.back} testID="swap-confirm-edit">
            <Text variant="callout" maxFontSizeMultiplier={TEXT_MAX_SCALE} color={colors.accent} style={styles.bold}>Edit</Text>
          </Pressable>
        ) : (
          <View style={styles.back} />
        )}

        <View>
          <Line
            mark="add"
            markTone="buy"
            lead={<TickerBadge symbol={buy} />}
            title={done ? buy : COPY.buyButton(buy)}
            sub={deal.buy.sub}
            amount={undefined}
            trailing={`${about}${deal.buy.amount}`}
            label={`${done ? 'Bought' : 'Buy'} ${buy}, ${deal.buy.amount}`}
            testID="swap-confirm-buy"
          />
          <Line
            mark="drop"
            lead={<TickerBadge symbol={sell} />}
            title={done ? sell : COPY.sellButton(sell)}
            sub={deal.sell.sub}
            trailing={`${about}${deal.sell.amount}`}
            label={`${done ? 'Sold' : 'Sell'} ${sell}, ${deal.sell.amount}`}
            rule={deal.leftover !== null}
            testID="swap-confirm-sell"
          />
          {deal.leftover !== null ? (
            <View style={styles.leftover} accessible accessibilityLabel={`${COPY.leftoverCash}, ${deal.leftover}`} testID="swap-confirm-leftover">
              <Text variant="callout" maxFontSizeMultiplier={TEXT_MAX_SCALE} style={styles.bold}>{COPY.leftoverCash}</Text>
              <Text variant="callout" maxFontSizeMultiplier={TEXT_MAX_SCALE} style={styles.amount}>{keepMoney(`${about}${deal.leftover}`)}</Text>
            </View>
          ) : null}
        </View>
      </View>
    </SheetBody>
  );
}

const styles = StyleSheet.create({
  scrollContent: { paddingHorizontal: space[6], paddingBottom: space[5] },
  stack: { gap: space[4] },
  footer: { gap: space[5], paddingHorizontal: space[6], paddingBottom: space[7] },
  // Board 12: Edit sits 26pt above the first row (the 44pt hit area would make it 36), so its box overlaps the stack's gap by 10pt.
  back: { minHeight: 44, minWidth: 44, justifyContent: 'center', alignSelf: 'flex-start', marginBottom: -10 },
  // Board 13: 26pt of clear space between the grabber and the check (the sheet gives 8).
  done: { alignItems: 'center', gap: space[3], paddingTop: 18 },
  title: { fontWeight: '800' },
  center: { textAlign: 'center' },
  bold: { fontWeight: '800' },
  amount: { fontWeight: '800', fontVariant: ['tabular-nums'], flexShrink: 0, textAlign: 'right' },
  leftover: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', alignContent: 'center', minHeight: 52, columnGap: space[4] },
});

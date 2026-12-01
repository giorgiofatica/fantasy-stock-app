/* eslint-disable @typescript-eslint/no-use-before-define -- RN styles-at-bottom idiom: `styles` is declared below and only referenced inside the render, which runs after module init, so there is no TDZ. See CLAUDE.md ("ESLint (mobile)"). */
/**
 * ClaimComposer: the claim, inside the stock sheet (board #call-stocks-tab-lists, section 4; the October plan: "the 3e trade review,
 * re-labelled"). The league and the close button; "Claim AMGN"; what is bought, when it prices (the next open's day), the last close;
 * PAID BY (the budget or a held stock, a tap opens the choices); As of; and "Claim · fills Mon 9:30 AM ET" in the claim's rust. The 6th
 * claim shows the October refusal above a disabled button. The close button closes the sheet without claiming; nothing asks first.
 *
 * WHAT CAN PAY comes from ONE function (lib/claims/composer.ts `eligibleSales`). In a tier or category league it says "unavailable" (G1)
 * and no "+" or Claim opens this screen there; the state is drawn here only so a stray open is never a dead end. The "Fits" row the board
 * draws belongs to a tier league, so it arrives with G1. The Buy line carries no share count (G3: the server gives no figure for it, and
 * the app does not estimate one). Two claims may name the same sale: nothing here blocks it.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Button } from '@/components/sp/Button';
import { Icon } from '@/components/sp/Icon';
import { SheetBody } from '@/components/sp/Sheet';
import { Text } from '@/components/sp/Text';
import { TickerBadge } from '@/components/sp/gn/TickerBadge';
import { useTheme } from '@/components/sp/ThemeProvider';
import { WarnPanel } from '@/components/sp/WarnPanel';
import { formatMoney } from '@/components/sp/logic/money';
import { space } from '@/constants/tokens';
import { Skeleton } from '@/components/Skeleton';
import { CLAIM_COPY, CLAIM_COPY_PENDING } from '@/lib/claims/copy';
import { weekdayOfDate, etDateOfInstant } from '@/lib/claims/claims';
import { buyValue, composerGate, defaultFunding, eligibleSales, fundingKey, sellSymbolOf, type ClaimFunding } from '@/lib/claims/composer';
import type { ClaimRows } from '@/lib/claims/useClaimRows';
import { keepMoney, keepShares, keepTime } from '@/lib/game/keepDots';
import { formatShares } from '@/lib/money/formatShares';
import { COPY } from '@/lib/money/moneyCopy';
import { marketOpensLabel } from '@/lib/money/marketOpensLabel';
import { fetchPreview } from '@/lib/money/recordTrade';
import { previewBody } from '@/lib/money/tradeBodies';
import { lastSessionBefore, lastSessionDayWord } from '@/lib/stocks/topMovers';
import { useSheetPrices } from '@/lib/stocks/useRowPrices';
import { usablePrice } from '@/lib/game/queueRow';
import type { MarketCalendarSession } from '@/lib/time/marketWeek';

/** The composer's text follows Dynamic Type to 1.6× (the sheet's ceiling). */
const TEXT_MAX_SCALE = 1.6;

export interface ClaimComposerProps {
  symbol: string;
  leagueId: string;
  leagueName: string;
  stakeMode: string | null | undefined;
  /** The stock's current price (while the market is closed, the last close). Null: the line is left off, never guessed. */
  price: number | null;
  holdings: readonly { symbol: string; quantity: number }[];
  rosterFull: boolean;
  rows: ClaimRows;
  calendar: readonly MarketCalendarSession[];
  /** Closes without claiming, and after a claim that went in. */
  onClose: () => void;
}

export function ClaimComposer({ symbol, leagueId, leagueName, stakeMode, price, holdings, rosterFull, rows, calendar, onClose }: ClaimComposerProps) {
  const { colors } = useTheme();
  // fixed_notional: whether open sale proceeds or an empty slot can pay without naming a stock (the server's preview). undefined = reading.
  const [openFunding, setOpenFunding] = useState<boolean | undefined>(stakeMode === 'fixed_notional' ? undefined : false);
  useEffect(() => {
    if (stakeMode !== 'fixed_notional') return;
    let live = true;
    void fetchPreview(previewBody(leagueId)).then((p) => {
      if (live) setOpenFunding(!!p && p.stakeMode === 'fixed_notional' && (p.sources.length > 0 || p.unfilledSlots > 0));
    });
    return () => {
      live = false;
    };
  }, [leagueId, stakeMode]);

  const eligible = useMemo(
    () => eligibleSales({ mode: rows.mode, stakeMode, holdings, rosterFull, openFunding: openFunding === true }, symbol),
    [rows.mode, stakeMode, holdings, rosterFull, openFunding, symbol],
  );
  const options = eligible.kind === 'ready' ? eligible.options : [];
  const [pickedKey, setPickedKey] = useState<string | null>(null);
  const chosen: ClaimFunding | null = options.find((o) => fundingKey(o) === pickedKey) ?? defaultFunding(options);
  const [choosing, setChoosing] = useState(false);
  // With nothing preselected the choices are open: there is no word for "choose", and nothing is picked for the manager.
  const listOpen = choosing || (chosen === null && options.length > 0);

  const quoteOf = useSheetPrices(options.flatMap((o) => (o.kind === 'sale' ? [o.symbol] : [])));
  const last = lastSessionBefore(new Date(), calendar);
  const shortDay = lastSessionDayWord(last);
  const longDay = weekdayOfDate(last?.sessionDate);
  const openDay = weekdayOfDate(rows.nextOpenAt ? etDateOfInstant(rows.nextOpenAt) : null);
  const when = marketOpensLabel(rows.nextOpenAt);

  const [sending, setSending] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const pendingCount = rows.claims.state.claims.length;
  const gate = composerGate(pendingCount, chosen, sending || openFunding === undefined || !when);

  const submit = async () => {
    if (!chosen || !gate.canSubmit) return;
    setSending(true);
    setRefusal(null);
    const outcome = await rows.claims.place(symbol, sellSymbolOf(chosen));
    setSending(false);
    if (!outcome) return;
    // In: the row reads "Claimed · fills ...". A refusal with no line (already claimed) reads the same way.
    if (outcome.ok || outcome.line === null) onClose();
    else setRefusal(outcome.line);
  };

  const panel = refusal ?? (gate.panel === 'five_pending' ? CLAIM_COPY.fivePending : null);
  const footer = (
    <>
      {panel ? <WarnPanel text={panel} /> : null}
      {/* "Couldn't reach trading..." comes with Try again (the plan, point 13): the same claim, sent again. */}
      {refusal === COPY.cantReach ? <Button label={COPY.tryAgain} variant="secondary" fullWidth disabled={sending} onPress={() => void submit()} testID="claim-composer-retry" /> : null}
      <Button
        label={when ? keepTime(CLAIM_COPY.claimFills(when)) : CLAIM_COPY.claim}
        variant="claim"
        fullWidth
        disabled={!gate.canSubmit || eligible.kind !== 'ready'}
        status={sending ? 'loading' : 'idle'}
        onPress={() => void submit()}
        testID="claim-composer-submit"
      />
      <Text variant="caption" maxFontSizeMultiplier={TEXT_MAX_SCALE} tone="secondary" style={styles.center}>{COPY.alpacaCredit}</Text>
    </>
  );

  return (
    <SheetBody contentContainerStyle={styles.scrollContent} footerStyle={styles.footer} footer={footer}>
      <View style={styles.stack}>
        <View style={styles.top}>
          <Text variant="callout" maxFontSizeMultiplier={TEXT_MAX_SCALE} tone="secondary" style={styles.league} numberOfLines={1}>{leagueName}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} hitSlop={4} style={styles.close} testID="claim-composer-close">
            <Icon name="close" size="body" tone="text2" />
          </Pressable>
        </View>
        <Text variant="title" accessibilityRole="header" style={styles.extraBold}>{CLAIM_COPY.composerTitle(symbol)}</Text>

        <View>
          <Row label={CLAIM_COPY.buyRow} value={buyValue(stakeMode, symbol).text} />
          {openDay ? <Row label={CLAIM_COPY.priceRow} value={CLAIM_COPY.openingPrice(openDay)} /> : null}
          {price != null && shortDay ? <Row label={CLAIM_COPY.lastCloseRow} value={`${formatMoney(price)} · ${shortDay}`} /> : null}
        </View>

        {openFunding === undefined ? (
          <View accessible accessibilityLabel="Loading" accessibilityState={{ busy: true }}>
            <Skeleton height={56} borderRadius={12} />
          </View>
        ) : eligible.kind !== 'ready' ? (
          <Text variant="callout" tone="secondary" maxFontSizeMultiplier={TEXT_MAX_SCALE} testID="claim-composer-none">
            {eligible.kind === 'unavailable' ? CLAIM_COPY_PENDING.g1Unavailable : CLAIM_COPY_PENDING.g2NothingToPay}
          </Text>
        ) : (
          <View>
            <Text variant="caption" maxFontSizeMultiplier={TEXT_MAX_SCALE} tone="secondary" style={styles.paidBy} accessibilityRole="header">{CLAIM_COPY.paidByLabel}</Text>
            {(listOpen ? options : chosen ? [chosen] : []).map((o) => {
              const key = fundingKey(o);
              const selected = chosen !== null && fundingKey(chosen) === key;
              const title = o.kind === 'sale' ? CLAIM_COPY.sellingLine(o.symbol) : o.kind === 'budget' ? CLAIM_COPY.fromBudget : CLAIM_COPY_PENDING.g4OpenProceeds;
              const quote = o.kind === 'sale' ? quoteOf(o.symbol) : undefined;
              const heldPrice = quote?.status === 'ready' && usablePrice(quote.price) ? quote.price : null;
              const sub = o.kind !== 'sale'
                ? null
                : heldPrice != null && shortDay
                  ? CLAIM_COPY.holdingAtClose(formatShares(o.quantity), formatMoney(Math.round(o.quantity * heldPrice * 100) / 100), shortDay)
                  : keepShares(`${formatShares(o.quantity)} sh`);
              // "sh" reads as the letters S H to VoiceOver: it says "shares".
              const spoken = sub?.replace(/\bsh\b/, 'shares') ?? null;
              return (
                <Pressable
                  key={key}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  accessibilityLabel={spoken ? `${title}, ${spoken}` : title}
                  onPress={() => {
                    if (listOpen) {
                      setPickedKey(key);
                      setChoosing(false);
                    } else if (options.length > 1) {
                      setChoosing(true);
                    }
                    setRefusal(null);
                  }}
                  disabled={!listOpen && options.length < 2}
                  style={[styles.option, { borderBottomColor: colors.border }]}
                  testID={`claim-fund-${key}`}
                >
                  {o.kind === 'sale' ? <TickerBadge symbol={o.symbol} /> : null}
                  <View style={styles.optionText}>
                    <Text variant="callout" maxFontSizeMultiplier={TEXT_MAX_SCALE} style={styles.extraBold}>{title}</Text>
                    {sub ? <Text variant="caption" tone="secondary" maxFontSizeMultiplier={TEXT_MAX_SCALE} style={styles.tabular}>{keepMoney(keepShares(sub))}</Text> : null}
                  </View>
                  {listOpen ? (selected ? <Icon name="check" size="callout" tone="accent" /> : null) : options.length > 1 ? <Icon name="chevronRight" size="callout" tone="text2" /> : null}
                </Pressable>
              );
            })}
          </View>
        )}

        {longDay ? <Row label={CLAIM_COPY.asOfRow} value={CLAIM_COPY.asOfClose(longDay)} /> : null}
      </View>
    </SheetBody>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.row, { borderBottomColor: colors.border }]} accessible accessibilityLabel={`${label}, ${value}`}>
      <Text variant="callout" maxFontSizeMultiplier={TEXT_MAX_SCALE} tone="secondary" style={styles.rowLabel}>{label}</Text>
      <Text variant="callout" maxFontSizeMultiplier={TEXT_MAX_SCALE} style={styles.rowValue}>{keepMoney(value)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  scrollContent: { paddingHorizontal: space[6], paddingBottom: space[5] },
  stack: { gap: space[5] },
  footer: { gap: space[5], paddingHorizontal: space[6], paddingBottom: space[7] },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space[4] },
  league: { flex: 1 },
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  // As the trade review's rows: the value keeps its width, and drops under the label when it doesn't fit beside it.
  row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'flex-start', columnGap: space[4], rowGap: space[1], paddingVertical: space[4], borderBottomWidth: StyleSheet.hairlineWidth },
  rowLabel: { flexGrow: 1, flexShrink: 0, flexBasis: 'auto' },
  rowValue: { flexShrink: 0, maxWidth: '100%', textAlign: 'right', fontWeight: '600', fontVariant: ['tabular-nums'] },
  paidBy: { fontWeight: '800', letterSpacing: 1, paddingBottom: space[2] },
  option: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: space[4], paddingVertical: space[3], borderBottomWidth: StyleSheet.hairlineWidth },
  optionText: { flex: 1, minWidth: 0, gap: space[1] },
  extraBold: { fontWeight: '800' },
  tabular: { fontVariant: ['tabular-nums'] },
  center: { textAlign: 'center' },
});

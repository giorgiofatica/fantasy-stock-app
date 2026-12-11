/* eslint-disable @typescript-eslint/no-use-before-define -- RN styles-at-bottom idiom: `styles` is declared below and only referenced inside the render, which runs after module init, so there is no TDZ. See CLAUDE.md ("ESLint (mobile)"). */
/**
 * TradeHistoryScreen: the caller's trades and draft picks for the active league (3e; W4, Game
 * Night — the DL ruled it's not optional for 1.3: "No screen mixes skins"). The list is
 * virtualised and pages as the user scrolls: each page reveals 50 more rows, so a 1,000-row
 * history is never rendered at once and is never truncated. Filters: All, Buys, Sells, Draft.
 *
 * Game Night: the money page (`moneyBg`); "‹ Portfolio" in the accent; the title; the filters
 * as the money screens' pill SegmentedControl (neutral selected); day headers; rows like
 * Portfolio's (the ticker disc, "Bought NVDA" / "Sold V" / "Drafted AAPL", the time · shares at
 * a price, the amount at 700), divided by space, never rules. The rows are records, not
 * buttons (no chevron). Loading: skeleton rows; failed: LoadFailure; empty: the app's line.
 * No new copy.
 */
import { useDeviceTimeZone } from '@/lib/time/useDeviceTimeZone';
import React, { useMemo, useState } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';

import { space } from '@/constants/tokens';
import { LoadFailure } from '@/components/money/LoadFailure';
import { ROW_TEXT_MAX_SCALE } from '@/components/money/HoldingRow';
import { Skeleton } from '@/components/Skeleton';
import { keepMoney, keepShares, keepTime } from '@/lib/game/keepDots';
import { useAmountFit } from '@/components/sp/useAmountFit';
import { SegmentedControl } from '@/components/sp/SegmentedControl';
import { Text } from '@/components/sp/Text';
import { TickerBadge } from '@/components/sp/gn/TickerBadge';
import { formatMoney } from '@/components/sp/logic/money';
import { useTheme } from '@/components/sp/ThemeProvider';
import { SheetBar } from '@/components/shell/SheetBar';
import { useSheetScrollEdge } from '@/components/shell/useSheetScrollEdge';
import { useLeagueContext } from '@/lib/LeagueContext';
import { useSession } from '@/lib/SessionProvider';
import { formatShares } from '@/lib/money/formatShares';
import { COPY } from '@/lib/money/moneyCopy';
import { historyItems, historyRows, historyShareDetail, historyTotal, todayEtIso, type HistoryFilter, type HistoryItem, type HistoryRow } from '@/lib/money/tradeHistory';
import { usePortfolioLedger } from '@/lib/money/usePortfolioLedger';
import { MONEY_FIXTURE } from '@/lib/money/devFixture';
import { FIXTURE_LEAGUE_ID } from '@/lib/money/fixtureMode';
import { STRESS_CALLER } from '@/lib/money/stressFixture';
import { useCaptureAction } from '@/lib/money/captureScript';

/** Rows revealed per page. The list pages as the user scrolls; nothing is cut off. */
export const HISTORY_PAGE = 50;

const FILTERS: { label: string; value: HistoryFilter }[] = [
  { label: 'All', value: 'all' },
  { label: 'Buys', value: 'buys' },
  { label: 'Sells', value: 'sells' },
  { label: 'Draft', value: 'draft' },
];

/** The history's text follows Dynamic Type to 1.6× (the sheet's ceiling); rows keep 1.3×. */
const HISTORY_TEXT_MAX_SCALE = 1.6;

/** The share of a history row the total may take (the lead keeps the rest, never under half). */
const TOTAL_ROW_SHARE = 0.45;

function ItemRow({ item }: { item: HistoryItem }) {
  const [rowWidth, setRowWidth] = useState<number | null>(null);
  const rowRoom = rowWidth === null ? null : rowWidth * TOTAL_ROW_SHARE;
  const label = item.kind === 'draft'
    ? COPY.tradeDrafted(item.symbol)
    : item.action === 'sell' ? COPY.tradeSold(item.symbol) : COPY.tradeBought(item.symbol);
  const price = item.price != null ? formatMoney(item.price) : null;
  // On screen "sh"; spoken "share(s)", since VoiceOver reads "sh" as the letters S H.
  const shares = historyShareDetail(formatShares(item.quantity), price);
  const detail = [item.timeLabel, shares.text].filter(Boolean).join(' · ');
  const spokenDetail = [item.timeLabel, shares.spoken].filter(Boolean).join(' · ');
  const total = historyTotal(item);
  // The total's room: the row less its badge, the two gaps and the lead's share; the lead keeps the rest. The amount never wraps
  // and is never cut: it fits that room (own size, then 80%, then whole dollars); the spoken label keeps the full figure.
  const fit = useAmountFit({ variant: 'score.sm', texts: [total != null ? formatMoney(total) : ''], weight: '700', maxScale: ROW_TEXT_MAX_SCALE, room: rowRoom });
  return (
    <View style={styles.item} onLayout={(e) => setRowWidth(e.nativeEvent.layout.width)} accessible accessibilityLabel={`${label}, ${spokenDetail}${total != null ? `, ${formatMoney(total)}` : ''}`}>
      <TickerBadge symbol={item.symbol} />
      <View style={styles.itemLead}>
        <Text variant="callout" maxFontSizeMultiplier={ROW_TEXT_MAX_SCALE} style={styles.extraBold}>{label}</Text>
        <Text variant="caption" tone="secondary" maxFontSizeMultiplier={ROW_TEXT_MAX_SCALE} style={styles.tabular}>{keepTime(keepMoney(keepShares(detail)))}</Text>
      </View>
      {total != null ? (
        <Text variant="score.sm" {...fit.textProps} style={[styles.money, fit.textStyle]}>{keepMoney(fit.texts[0])}</Text>
      ) : null}
    </View>
  );
}

function HistorySkeleton() {
  return (
    <View style={styles.skeleton} accessible accessibilityLabel={COPY.historyPending} accessibilityState={{ busy: true }}>
      <Skeleton width={90} height={16} />
      {[0, 1, 2, 3, 4].map((i) => (
        <View key={i} style={styles.item}>
          <Skeleton width={40} height={40} borderRadius={20} />
          <View style={styles.itemLead}>
            <Skeleton width={110} height={14} />
            <Skeleton width={170} height={12} />
          </View>
          <Skeleton width={70} height={14} />
        </View>
      ))}
    </View>
  );
}

export function TradeHistoryScreen() {
  const zone = useDeviceTimeZone(); // times read in the phone zone (plan 2026-11-10-local-time-zone)
  const { colors } = useTheme();
  const router = useRouter();
  // The sheet bar's divider and fade show once the list has scrolled under it.
  const { edge, onScroll } = useSheetScrollEdge();
  const { activeLeague } = useLeagueContext();
  const { user } = useSession();
  const ledger = usePortfolioLedger(activeLeague?.id ?? (MONEY_FIXTURE ? FIXTURE_LEAGUE_ID : null));
  // DEV fixture: the stress caller's rows.
  const callerId = MONEY_FIXTURE ? STRESS_CALLER : (user?.id ?? null);
  const [filterIndex, setFilterIndex] = useState(0);
  const [revealed, setRevealed] = useState(HISTORY_PAGE);
  const filter = FILTERS[filterIndex].value;

  function choose(v: string) {
    const next = FILTERS.findIndex((f) => f.value === v);
    setFilterIndex(next < 0 ? 0 : next);
    setRevealed(HISTORY_PAGE);
  }
  // DEV capture only (captureScript): the filter a tap picks.
  useCaptureAction('filter', (v) => choose(v ?? 'all'));

  const items = useMemo(
    () => (ledger.ledger && callerId ? historyItems(ledger.ledger.activity, callerId, filter, zone) : []),
    [ledger.ledger, callerId, filter, zone],
  );
  const visible = items.slice(0, revealed);
  const rows: HistoryRow[] = useMemo(() => historyRows(visible, todayEtIso() ?? '', zone), [visible, zone]);

  const filters = (
    <View style={styles.header}>
      <SegmentedControl
        shape="pill"
        options={FILTERS.map((f) => ({ label: f.label, value: f.value }))}
        value={FILTERS[filterIndex].value}
        onChange={choose}
      />
    </View>
  );

  let body: React.ReactNode;
  if (ledger.status === 'loading') {
    body = <><View style={styles.gutter}>{filters}</View><HistorySkeleton /></>;
  } else if (ledger.status === 'error' || !ledger.ledger) {
    body = (
      <View style={styles.pad}>
        {filters}
        <LoadFailure title={COPY.portfolioLoadTitle} message={COPY.loadRetryMessage} onRetry={ledger.refresh} />
      </View>
    );
  } else {
    body = (
      <FlatList
        data={rows}
        onScroll={onScroll}
        scrollEventThrottle={16}
        // The filters ride at the top of the list, so rows scroll under the bar itself (a pinned strip between the bar and the list
        // would slice the rows at its edge).
        ListHeaderComponent={filters}
        keyExtractor={(r, i) => (r.kind === 'header' ? `h:${r.key}` : `i:${r.item.id}:${i}`)}
        renderItem={({ item: r }) =>
          r.kind === 'header' ? (
            <Text variant="headline" maxFontSizeMultiplier={HISTORY_TEXT_MAX_SCALE} accessibilityRole="header" style={styles.section}>{r.title}</Text>
          ) : (
            <ItemRow item={r.item} />
          )
        }
        onEndReachedThreshold={0.5}
        onEndReached={() => {
          if (revealed < items.length) setRevealed((n) => Math.min(items.length, n + HISTORY_PAGE));
        }}
        ListEmptyComponent={
          <Text variant="callout" maxFontSizeMultiplier={HISTORY_TEXT_MAX_SCALE} tone="secondary" style={styles.empty}>{COPY.historyEmpty}</Text>
        }
        ListFooterComponent={rows.length ? (
          // The Alpaca credit on every price surface (PRODUCT_RULES).
          <Text variant="caption" maxFontSizeMultiplier={HISTORY_TEXT_MAX_SCALE} tone="secondary" style={styles.credit}>{COPY.alpacaCredit}</Text>
        ) : null}
        contentContainerStyle={styles.list}
      />
    );
  }

  return (
    <View style={[styles.screen, { backgroundColor: colors.moneyBg }]}>
      {/* The shared sheet bar (Giorgio, 2026-11-12): "Trade history" as its title, the × alone. The league switcher pill and
          "‹ Portfolio" are gone from inside the sheet. */}
      <SheetBar title={COPY.tradeHistory} onClose={() => router.back()} edge={edge} />
      {body}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  header: { paddingTop: space[2], paddingBottom: space[2] },
  list: { paddingHorizontal: space[6], paddingBottom: space[9] },
  pad: { paddingHorizontal: space[6], paddingTop: space[2], gap: space[5] },
  gutter: { paddingHorizontal: space[6] },
  section: { paddingTop: space[6], paddingBottom: space[2], fontWeight: '800' },
  item: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: space[4], paddingVertical: space[3] },
  itemLead: { flex: 1, minWidth: 0, gap: space[1] },
  skeleton: { paddingHorizontal: space[6], paddingTop: space[6], gap: space[1] },
  empty: { paddingTop: space[7], textAlign: 'center' },
  credit: { paddingTop: space[6], textAlign: 'center' },
  money: { fontWeight: '700' },
  extraBold: { fontWeight: '800' },
  tabular: { fontVariant: ['tabular-nums'] },
});

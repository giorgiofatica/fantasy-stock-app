/* eslint-disable @typescript-eslint/no-use-before-define -- RN styles-at-bottom idiom: `styles` is declared below and only referenced inside the render, which runs after module init, so there is no TDZ. See CLAUDE.md ("ESLint (mobile)"). */
/**
 * StocksScreen: the Stocks tab, the fifth and last (Giorgio, 2026-11-18; docs/plans/2026-11-18-stocks-tab.md, part 2;
 * board `design/stocks-list-1118`, A + C, modelled on ESPN's Players tab).
 *
 * The top is every tab's (the league pill and the avatar, first in the scrolling page). Under it ONE control row: the
 * search icon, then the chips ("All", then our categories) scrolling sideways. The search icon swaps that row for a
 * field and Cancel, and the list for the existing search's results (with prices; an owned stock says "Owned by {name}").
 *
 * The list is the stocks nobody in the league owns, largest company first, 25 a page as the manager scrolls until the
 * server says no more follow (useStocksList). A row is a round "+" at the left edge (accent while a buy can start; the
 * claim's rust after the close in a league that can claim), the ticker disc, the ticker, "Company · Category", and the price.
 * A stock you have a claim on reads "Claimed · fills ..." and has no "+". The "+" and a tap on the row both open the EXISTING
 * stock sheet and its review or composer: a buy never happens in one tap.
 *
 * PRICES are live, for the rows on screen only (useRowPrices), and "–" until one arrives. The stored price is never
 * shown (it can be two trading days old) and the list read does not return it.
 *
 * Edge states (the Design Lead's spec, from existing copy: no new words): before the draft, during it and after the
 * close the "+" is drawn and the sheet says why a buy can't start (draftNotCompleted, marketClosedOpens, ...); a full
 * roster or no free slot is the sheet's own reason; a FINISHED season starts no buy (no "+": showsBuyPlus).
 *
 * THE WATCHLIST (plan part 3, workstream 3; board #call-stocks-tab-lists). A switch under the header: Available (all of the
 * above), Watching (the stocks you saved in this league, WatchingList), Claims (your pending claims, ClaimsList). Every row
 * carries a star at its right edge (the "+" stays at the left): a tap flips it at once and a save that does not go through
 * puts it back (watchlist.ts). A stock you own gets no star in search; a full list (50) opens the stock's sheet, which says so.
 *
 * TOP MOVERS (plan part 3, workstream 5). A chip after "All" in the chip row: it swaps the Available list for MoversList (up to 25 stocks
 * nobody in the league owns, biggest move first, each row's price and today's change from the live lookup). Choosing a category or "All"
 * puts the Available list back. The read is useTopMovers; its rules (an empty or old ranking is "Stocks didn't load") are topMovers.ts.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Pressable, ScrollView, StyleSheet, TextInput, View, useWindowDimensions } from 'react-native';
import { useFocusEffect } from 'expo-router';

import { radius, space } from '@/constants/tokens';
import { Icon } from '@/components/sp/Icon';
import { SegmentedControl } from '@/components/sp/SegmentedControl';
import { PressableScale } from '@/components/sp/PressableScale';
import { Text } from '@/components/sp/Text';
import { useTheme } from '@/components/sp/ThemeProvider';
import { useInputRemountKey } from '@/components/sp/useInputRemountKey';
import { SearchClearButton } from '@/components/sp/SearchClearButton';
import { VALUE_PT, valueScale } from '@/components/sp/logic/holdingFit';
import { TickerBadge } from '@/components/sp/gn/TickerBadge';
import { BarsRefresh } from '@/components/shell/BarsRefresh';
import { ShellHeader } from '@/components/shell/ShellHeader';
import { useScrollFold } from '@/components/shell/scrollFold';
import { LoadFailure } from '@/components/money/LoadFailure';
import { useStockSheet } from '@/components/money/MoneyHost';
import { MoversList } from '@/components/stocks/MoversList';
import { SearchRow } from '@/components/stocks/SearchRow';
import { StarButton } from '@/components/stocks/StarButton';
import { WatchingList } from '@/components/stocks/WatchingList';
import { ClaimsList } from '@/components/stocks/ClaimsList';
import { useClaimRows, type ClaimRows } from '@/lib/claims/useClaimRows';
import { Skeleton } from '@/components/Skeleton';
import { keepMoney } from '@/lib/game/keepDots';
import { CLAIM_COPY } from '@/lib/claims/copy';
import { claimLocked } from '@/lib/claims/claims';
import { onForeground, rereadWhileWaiting } from '@/lib/claims/claimWatch';
import { useLeagueContext } from '@/lib/LeagueContext';
import { fetchCategories } from '@/lib/categoryData';
import { SEAM_ON } from '@/lib/game/devSeam';
import { SEAM_MARKET_CLOSED } from '@/lib/game/seamCalls';
import { COPY } from '@/lib/money/moneyCopy';
import { useMoneyStockSearch } from '@/lib/money/useMoneyStockSearch';
import { useCaptureAction } from '@/lib/money/captureScript';
import { serverNow } from '@/lib/market/marketWatch';
import { isSeasonOver } from '@/lib/weekStatus';
import type { ShapedSearchResult } from '@/lib/symbolSearch';
import { SEAM_LAST_SESSION, SEAM_STOCK_CATEGORIES } from '@/lib/stocks/seamStocks';
import type { LastSession } from '@/lib/stocks/topMovers';
import { TOP_MOVERS_CHIP_ID, chipsWithMovers, lastSessionBefore, lastSessionDayWord, selectedChipId } from '@/lib/stocks/topMovers';
import { useTopMovers, type UseTopMovers } from '@/lib/stocks/useTopMovers';
import { useStocksList } from '@/lib/stocks/useStocksList';
import { useWalkthrough } from '@/lib/game/useWalkthrough';
import { useRowPrices } from '@/lib/stocks/useRowPrices';
import { useSearchOwnership } from '@/lib/stocks/useSearchOwnership';
import { useWatchlist, type UseWatchlist } from '@/lib/stocks/useWatchlist';
import { isSaved, showsSearchStar, switchSegments, type StocksView } from '@/lib/stocks/watchlist';
import {
  CHIP_TEXT_MAX_SCALE,
  ROW_TEXT_MAX_SCALE,
  chipScrollTarget,
  chipsFrom,
  controlReducer,
  isNearEnd,
  listView,
  priceUnderName,
  availableLine,
  rowCategoryName,
  rowLabel,
  rowPriceText,
  showsBuyPlus,
  symbolsOnScreen,
  type ChipCategory,
  type ControlRow,
  type ListRow,
} from '@/lib/stocks/stocksList';

/** Search's text follows Dynamic Type to 1.6× (the sheet's ceiling); rows keep their 1.3× (SearchRow's rule). */
const SEARCH_TEXT_MAX_SCALE = 1.6;
/** The search field's text size (pt, before Dynamic Type): the style below and the scale-aware props both read it. */
const SEARCH_INPUT_FONT_SIZE = 17;
/** The skeleton's rows while the first page loads (search's existing skeleton had 3; the list asked for 8). */
const SKELETON_ROWS = 8;
/** The "+": a 26pt disc in a 44pt target (the board). */
const PLUS_DISC = 26;

export function StocksScreen() {
  const { colors } = useTheme();
  const { activeLeague, marketCalendar, market } = useLeagueContext();
  const seasonNow = serverNow(market); // every season check reads the server's clock
  const leagueId = activeLeague?.id ?? null;
  const list = useStocksList(leagueId);
  // First visit (plan 2026-12-01): opens once the list has loaded, never over a stock sheet (a buy or claim in progress).
  const sheetOpen = useStockSheet().symbol !== null;
  const walkthrough = useWalkthrough('stocks', { loaded: list.state.status === 'ready', busy: sheetOpen });
  const wl = useWatchlist(leagueId);
  // Claims: your own pending list, the rows' "Claimed" lines, and whether the "+" is a claim right now.
  const claimRows = useClaimRows();
  const reloadClaims = claimRows.claims.reload;
  // The run resolves claims while the app is elsewhere: the list is read again whenever the tab comes back or the Claims view opens.
  // The waiver order is the run's too, so its read key moves with the list (a position the run changed while Claims stayed selected).
  const [claimsReads, setClaimsReads] = useState(0);
  useFocusEffect(useCallback(() => {
    reloadClaims();
    setClaimsReads((n) => n + 1);
  }, [reloadClaims]));
  // Back from the background with the tab showing: read as a focus does.
  useFocusEffect(useCallback(() => onForeground(AppState, () => {
    reloadClaims();
    setClaimsReads((n) => n + 1);
  }), [reloadClaims]));
  // A claim past its opening is filled, or moved to the next day, at any minute (lib/claims/claimWatch.ts).
  const waiting = claimRows.claims.state.claims.some((c) => claimLocked(c, marketCalendar, claimRows.now, claimRows.market));
  useFocusEffect(useCallback(() => rereadWhileWaiting(waiting, AppState, reloadClaims), [waiting, reloadClaims]));
  const [view, setView] = useState<StocksView>('available');
  const [control, setControl] = useState<ControlRow>({ mode: 'chips', query: '' });
  // The "Top movers" chip: on = MoversList replaces the Available list under the same chip row. It reads only while it is showing.
  const [moversOn, setMoversOn] = useState(false);
  const movers = useTopMovers(leagueId, moversOn && view === 'available' && control.mode === 'chips');
  // A chip: Top movers turns the movers list on; "All" or a category turns it off and (unless it is already the list's) re-reads the list.
  const onChip = useCallback(
    (id: string | null) => {
      if (id === TOP_MOVERS_CHIP_ID) {
        setMoversOn(true);
        return;
      }
      setMoversOn(false);
      if (id !== list.state.categoryId || !moversOn) list.selectCategory(id);
    },
    [list, moversOn],
  );
  const dispatchControl = useCallback((action: Parameters<typeof controlReducer>[1]) => setControl((c) => controlReducer(c, action)), []);

  // DEV capture only (captureScript): the same handlers a tap runs.
  useCaptureAction('chip', (id) => onChip(id === 'movers' ? TOP_MOVERS_CHIP_ID : id && id !== 'all' ? id : null));
  useCaptureAction('searchopen', () => dispatchControl({ type: 'open_search' }));
  const onView = useCallback(
    (v: StocksView) => {
      setView(v);
      if (v === 'claims') {
        reloadClaims();
        setClaimsReads((n) => n + 1);
      }
    },
    [reloadClaims],
  );
  useCaptureAction('view', (v) => onView(v === 'watching' || v === 'claims' ? v : 'available'));
  useCaptureAction('star', (sym) => {
    if (sym) void onStar(sym);
  });
  useCaptureAction('query', (q) => {
    dispatchControl({ type: 'open_search' });
    dispatchControl({ type: 'type', query: q ?? '' });
  });

  // A save that does not go through puts its star back (the store). Only a FULL list has words, and the board draws them on the stock's
  // sheet: the sheet opens on that stock, where its Save panel reads the refusal. Every other failure (rate_limited too) says nothing.
  const { open } = useStockSheet();
  const onStar = async (symbol: string) => {
    const result = await wl.toggle(symbol);
    if (result && !result.ok && result.reason === 'watchlist_full') open(symbol, { originRef: 'stocks-star' });
  };
  // "today" while the market is open; the last close's short weekday while it is closed ("+1.4% Fri"); nothing is claimed while unknown.
  // (The capture seam has no market read, so it reads as open: the stills show the word.)
  // (A capture knob, `marketclosed`, reads closed with a fixed last close: the stills' "Fri".)
  const marketStatus = SEAM_MARKET_CLOSED ? 'closed' : (market?.status ?? (SEAM_ON ? 'open' : undefined));
  // While closed, the day on a figure is the most recent SESSION's, from the market calendar (never the weekday of a ranking's own time).
  const lastSession = marketStatus === 'closed' ? (SEAM_MARKET_CLOSED ? SEAM_LAST_SESSION : lastSessionBefore(new Date(), marketCalendar)) : null;
  const dayWord = marketStatus === 'open' ? 'today' : marketStatus === 'closed' ? lastSessionDayWord(lastSession) : null;

  const onRefresh = view === 'claims'
    ? async () => {
        reloadClaims();
        setClaimsReads((n) => n + 1);
      }
    : view === 'watching' ? async () => wl.reload() : control.mode === 'chips' ? (moversOn ? movers.reload : list.refresh) : undefined;
  return (
    <View style={[styles.screen, { backgroundColor: colors.moneyBg }]}>
      <BarsRefresh onRefresh={onRefresh} header={<ShellHeader title="Stocks" showAvatar info={walkthrough.info} />} fadeColor={colors.moneyBg} contentContainerStyle={styles.content}>
        <StocksBody
          list={list}
          wl={wl}
          leagueId={leagueId}
          view={view}
          onView={onView}
          claimRows={claimRows}
          claimsReads={claimsReads}
          onStar={onStar}
          dayWord={dayWord}
          movers={movers}
          moversOn={moversOn}
          onChip={onChip}
          marketClosed={marketStatus === 'closed'}
          lastSession={lastSession}
          allowUndraftable={!!activeLeague?.allow_undraftable}
          control={control}
          dispatchControl={dispatchControl}
          seasonOver={isSeasonOver(activeLeague, seasonNow, marketCalendar)}
        />
      </BarsRefresh>
      {walkthrough.popup}
    </View>
  );
}

function useCategories(): ChipCategory[] | null {
  const [categories, setCategories] = useState<ChipCategory[] | null>(SEAM_ON ? [...SEAM_STOCK_CATEGORIES] : null);
  useEffect(() => {
    if (SEAM_ON) return;
    let live = true;
    void fetchCategories().then((c) => {
      if (live && c.length > 0) setCategories(c);
    });
    return () => {
      live = false;
    };
  }, []);
  return categories;
}

function StocksBody({
  list,
  wl,
  leagueId,
  view,
  onView,
  claimRows,
  claimsReads,
  onStar,
  dayWord,
  movers,
  moversOn,
  onChip,
  marketClosed,
  lastSession,
  allowUndraftable,
  control,
  dispatchControl,
  seasonOver,
}: {
  list: ReturnType<typeof useStocksList>;
  wl: UseWatchlist;
  leagueId: string | null;
  view: StocksView;
  onView: (v: StocksView) => void;
  claimRows: ClaimRows;
  claimsReads: number;
  onStar: (symbol: string) => void;
  dayWord: string | null;
  movers: UseTopMovers;
  moversOn: boolean;
  onChip: (id: string | null) => void;
  marketClosed: boolean;
  lastSession: LastSession | null;
  allowUndraftable: boolean;
  control: ControlRow;
  dispatchControl: (a: Parameters<typeof controlReducer>[1]) => void;
  seasonOver: boolean;
}) {
  const categories = useCategories();
  const chips = useMemo(() => chipsWithMovers(chipsFrom(categories ?? [])), [categories]);
  const options = switchSegments(claimRows.claims.state.claims.length).map((x) => ({ label: x.label, value: x.view, badge: x.badge }));
  return (
    <View style={styles.body}>
      {/* The switch, the same control as Matchup's "My matchup | All matchups" (board #call-stocks-tab-lists). */}
      <SegmentedControl options={options} value={view} onChange={(v) => onView(v === 'watching' || v === 'claims' ? v : 'available')} />
      {view === 'claims' ? (
        <ClaimsList leagueId={leagueId} rows={claimRows} reads={claimsReads} />
      ) : view === 'watching' ? (
        <WatchingList leagueId={leagueId} watch={wl.watch} allowUndraftable={allowUndraftable} seasonOver={seasonOver} dayWord={dayWord} claimRows={claimRows} onToggle={onStar} onRetry={wl.reload} />
      ) : (
      <>
      {control.mode === 'chips' ? (
        <ChipRow chips={chips} selected={selectedChipId(moversOn, list.state.categoryId)} onSelect={onChip} onSearch={() => dispatchControl({ type: 'open_search' })} />
      ) : (
        <SearchField query={control.query} onChange={(q) => dispatchControl({ type: 'type', query: q })} onCancel={() => dispatchControl({ type: 'cancel' })} />
      )}
      {control.mode === 'chips' && moversOn ? (
        <MoversList movers={movers} marketClosed={marketClosed} lastSession={lastSession} dayWord={dayWord} plus={showsBuyPlus(seasonOver)} claimRows={claimRows} watch={wl.watch} onStar={onStar} />
      ) : control.mode === 'chips' ? (
        <AvailableList list={list} categories={categories ?? []} seasonOver={seasonOver} claimRows={claimRows} wl={wl} onStar={onStar} />
      ) : (
        <SearchResults query={control.query} wl={wl} onStar={onStar} />
      )}
      </>
      )}
    </View>
  );
}

// ── The control row ──────────────────────────────────────────────────────────────────────────

function ChipRow({ chips, selected, onSelect, onSearch }: { chips: { categoryId: string | null; label: string }[]; selected: string | null; onSelect: (id: string | null) => void; onSearch: () => void }) {
  const { colors } = useTheme();
  // P2: the selected chip stays WHOLE in view. Each chip reports its place in the scrolling content; when the selection
  // changes the row scrolls just far enough (chipScrollTarget), and a row already showing the chip is left where it is.
  const scrollRef = useRef<ScrollView>(null);
  const scrollX = useRef(0);
  const viewW = useRef(0);
  const places = useRef(new Map<string, { x: number; w: number }>());
  const keyOf = (id: string | null) => id ?? 'all';
  const reveal = useCallback(() => {
    const place = places.current.get(keyOf(selected));
    if (!place) return;
    const to = chipScrollTarget(place.x, place.w, scrollX.current, viewW.current);
    if (to != null) scrollRef.current?.scrollTo({ x: to, animated: true });
  }, [selected]);
  useEffect(() => {
    reveal();
  }, [reveal]);
  return (
    <View style={styles.chipRow}>
      {/* C: search is the first icon in the chip row. It stays put; only the chips scroll. */}
      <Pressable accessibilityRole="button" accessibilityLabel="Search" onPress={onSearch} style={[styles.searchIcon, { backgroundColor: colors.sunken }]} testID="stocks-search-icon">
        <Icon name="search" size="body" tone="text" />
      </Pressable>
      <ScrollView
        ref={scrollRef}
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chips}
        style={styles.chipScroll}
        scrollEventThrottle={16}
        onScroll={(e) => {
          scrollX.current = e.nativeEvent.contentOffset.x;
        }}
        onLayout={(e) => {
          viewW.current = e.nativeEvent.layout.width;
          reveal();
        }}
      >
        {chips.map((c) => (
          <StockChip
            key={c.categoryId ?? 'all'}
            label={c.label}
            on={selected === c.categoryId}
            onPress={() => onSelect(c.categoryId)}
            onPlace={(x, w) => {
              places.current.set(keyOf(c.categoryId), { x, w });
              if (selected === c.categoryId) reveal();
            }}
          />
        ))}
      </ScrollView>
    </View>
  );
}

/** A chip: the app's selected pairing (accent on accentTint, the verified-contrast one, as sp/Chip), the label capped at 1.3× and on one line. */
function StockChip({ label, on, onPress, onPlace }: { label: string; on: boolean; onPress: () => void; onPlace: (x: number, w: number) => void }) {
  const { colors } = useTheme();
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      onPress={onPress}
      haptic={false}
      style={[styles.chip, { backgroundColor: on ? colors.accentTint : colors.sunken }]}
      onLayout={(e) => onPlace(e.nativeEvent.layout.x, e.nativeEvent.layout.width)}
      testID={`stocks-chip-${label}`}
    >
      <Text variant="callout" color={on ? colors.accent : colors.text2} maxFontSizeMultiplier={CHIP_TEXT_MAX_SCALE} numberOfLines={1} style={styles.bold}>{label}</Text>
    </PressableScale>
  );
}

function SearchField({ query, onChange, onCancel }: { query: string; onChange: (q: string) => void; onCancel: () => void }) {
  const { colors } = useTheme();
  const [focused, setFocused] = useState(true);
  // The field is keyed by the scale while unfocused, frozen while focused, and a remount never re-runs autoFocus
  // (remeasureKey.ts). `focused` above stays the border's: it starts true.
  const searchRemount = useInputRemountKey(true);
  // The scale goes in the props too, or a remounted field can reuse a recycled native view that keeps its old
  // placeholder size (remeasureKey.ts, "The PLACEHOLDER").
  const searchFont = searchRemount.fontProps(SEARCH_INPUT_FONT_SIZE);
  const inputRef = useRef<TextInput>(null);
  return (
    <View style={styles.searchRow}>
      <View style={[styles.field, { backgroundColor: colors.inset, borderColor: focused ? colors.accent : colors.rim }]}>
        <Icon name="search" size="body" tone="text2" />
        <TextInput
          ref={inputRef}
          key={searchRemount.key}
          style={[styles.input, { color: colors.text }, searchFont && { fontSize: searchFont.fontSize }]}
          allowFontScaling={searchFont ? searchFont.allowFontScaling : undefined}
          maxFontSizeMultiplier={SEARCH_TEXT_MAX_SCALE}
          value={query}
          onChangeText={onChange}
          placeholder={COPY.stockSearchPlaceholder}
          placeholderTextColor={colors.text2}
          autoCapitalize="none"
          autoCorrect={false}
          autoFocus={searchRemount.autoFocus}
          numberOfLines={1}
          onFocus={() => {
            setFocused(true);
            searchRemount.onFocus();
          }}
          onBlur={() => {
            setFocused(false);
            searchRemount.onBlur();
          }}
          accessibilityLabel={COPY.stockSearchPlaceholder}
          testID="stocks-search-field"
        />
        {/* A clear (x) while the field has text (Giorgio, 2026-12-11: "a way to clear the text"): empties it like deleting the last character,
            keeps the focus and the keyboard. Ours, not iOS's, so it follows a live text-size change (SearchClearButton.tsx). */}
        {focused && query.length > 0 && (
          <SearchClearButton
            style={styles.clear}
            onPress={() => {
              onChange('');
              inputRef.current?.focus();
            }}
          />
        )}
      </View>
      <Pressable accessibilityRole="button" onPress={onCancel} hitSlop={8} style={styles.cancel} testID="stocks-search-cancel">
        <Text variant="callout" color={colors.accent} maxFontSizeMultiplier={ROW_TEXT_MAX_SCALE} style={styles.semi}>Cancel</Text>
      </Pressable>
    </View>
  );
}

// ── Search: the existing search's results, with prices; an owned stock is marked ──────────

function SearchResults({ query, wl, onStar }: { query: string; wl: UseWatchlist; onStar: (symbol: string) => void }) {
  const { open } = useStockSheet();
  const { results, loading, error, retry } = useMoneyStockSearch(query, '');
  const ownershipFor = useSearchOwnership();
  const select = (item: ShapedSearchResult) => {
    if (item.selectable) open(item.symbol, { name: item.name, originRef: 'stocks-search' });
  };
  // DEV capture only: pick a result as a tap would.
  useCaptureAction('pick', (sym) => {
    const item = results.find((r) => r.symbol === sym);
    if (item) select(item);
  });
  if (error) return <LoadFailure title={COPY.stockSearchLoadTitle} message={COPY.loadRetryMessage} onRetry={retry} />;
  if (query.length === 0) return null;
  if (loading && results.length === 0) return <ListSkeleton rows={3} plus={false} />;
  if (!loading && results.length === 0) {
    return (
      <View style={styles.empty}>
        <Text variant="headline" maxFontSizeMultiplier={SEARCH_TEXT_MAX_SCALE} style={[styles.center, styles.extraBold]}>{COPY.noStockMatches(query)}</Text>
        <Text variant="callout" maxFontSizeMultiplier={SEARCH_TEXT_MAX_SCALE} tone="secondary" style={styles.center}>{COPY.tryTickerOrName}</Text>
      </View>
    );
  }
  return (
    <View>
      <View style={styles.results}>
        {results.map((item) => {
          const suffix = !item.selectable ? { text: COPY.notInLeagueList, mine: false } : ownershipFor(item.symbol);
          // The star (board #call-search-star): a free stock, "Owned by {name}" and "No free slot" have one; "You own this" has none (Giorgio, 2026-11-23),
          // and neither does "Not in this league's list" (it can never be bought or claimed here).
          const star = showsSearchStar(item.selectable, suffix.mine) ? { saved: isSaved(wl.watch, item.symbol), onPress: () => onStar(item.symbol) } : undefined;
          return <SearchRow key={item.symbol} item={item} status={suffix} star={star} onPress={() => select(item)} />;
        })}
      </View>
      {/* The Alpaca credit on every price surface (PRODUCT_RULES), under the results. */}
      <Text variant="caption" maxFontSizeMultiplier={SEARCH_TEXT_MAX_SCALE} tone="secondary" style={[styles.center, styles.credit]}>{COPY.alpacaCredit}</Text>
    </View>
  );
}

// ── The list ─────────────────────────────────────────────────────────────────────────────────

function AvailableList({ list, categories, seasonOver, claimRows, wl, onStar }: { list: ReturnType<typeof useStocksList>; categories: ChipCategory[]; seasonOver: boolean; claimRows: ClaimRows; wl: UseWatchlist; onStar: (symbol: string) => void }) {
  const { open } = useStockSheet();
  const { colors } = useTheme();
  const { state, loadMore, retry } = list;
  const fold = useScrollFold();
  const listRef = useRef<View>(null);
  const footRef = useRef<View>(null);
  const boxes = useRef(new Map<string, { y: number; height: number }>());
  const latest = useRef({ rows: state.rows, loadMore });
  latest.current = { rows: state.rows, loadMore };
  const [onScreen, setOnScreen] = useState<string[]>([]);
  const priceOf = useRowPrices(onScreen);
  const plus = showsBuyPlus(seasonOver);

  // Which rows are on screen, and whether the foot is near: both measured in window coordinates on the page's
  // throttled scroll signal (BarsRefresh's fold), as the standings table measures its row.
  const measure = useCallback(() => {
    const vp = fold?.viewport() ?? null;
    if (!vp) return;
    listRef.current?.measureInWindow((_x, y) => {
      const asBoxes = latest.current.rows.flatMap((r) => {
        const b = boxes.current.get(r.symbol);
        return b ? [{ symbol: r.symbol, y: b.y, height: b.height }] : [];
      });
      const next = symbolsOnScreen(asBoxes, y, vp);
      setOnScreen((prev) => (prev.join(',') === next.join(',') ? prev : next));
    });
    footRef.current?.measureInWindow((_x, y) => {
      if (isNearEnd(y, vp)) latest.current.loadMore();
    });
  }, [fold]);

  const rowsKey = state.rows.length;
  useEffect(() => {
    measure();
    return fold?.subscribe(measure);
  }, [fold, measure, rowsKey, state.status]);

  const view = listView(state, state.rows.length);

  // A row tap opens the sheet to LOOK. The "+" opens it straight into its buy review (Planner, 2026-11-19), when a buy is allowed;
  // after the close, or before the draft, the sheet shows its own reason under a disabled Review buy. No buy without the review.
  const openSheet = (row: ListRow, ref: string, buy = false) => open(row.symbol, { name: row.name, originRef: ref, startReview: buy ? 'buy' : null });
  // After the close the "+" opens the claim composer instead.
  const openClaim = (row: ListRow) => open(row.symbol, { name: row.name, originRef: 'stocks-plus', startReview: 'claim' });
  // DEV capture only (captureScript): the same handler a tap on a row's "+" runs.
  useCaptureAction('plus', (sym) => {
    const row = latest.current.rows.find((r) => r.symbol === sym);
    if (row) (claimRows.time ? openClaim(row) : openSheet(row, 'stocks-plus', true));
  });
  useCaptureAction('row', (sym) => {
    const row = latest.current.rows.find((r) => r.symbol === sym);
    if (row) openSheet(row, 'stocks-row');
  });

  if (view.kind === 'first_failed') return <LoadFailure title={COPY.stockSearchLoadTitle} message={COPY.loadRetryMessage} onRetry={retry} />;
  if (view.kind === 'first_loading') return <ListSkeleton rows={SKELETON_ROWS} plus />;
  if (view.kind === 'empty') {
    // E8: search's own empty state, with the category as the query.
    const name = categories.find((c) => c.id === state.categoryId)?.name ?? '';
    return (
      <View style={styles.empty}>
        <Text variant="headline" maxFontSizeMultiplier={SEARCH_TEXT_MAX_SCALE} style={[styles.center, styles.extraBold]}>{COPY.noStockMatches(name)}</Text>
        <Text variant="callout" maxFontSizeMultiplier={SEARCH_TEXT_MAX_SCALE} tone="secondary" style={styles.center}>{COPY.tryTickerOrName}</Text>
      </View>
    );
  }
  return (
    <View>
      <View ref={listRef} collapsable={false}>
        {state.rows.map((row) => (
          <StockRow
            key={row.symbol}
            row={row}
            category={rowCategoryName(row.categoryIds, categories)}
            priceText={rowPriceText(priceOf(row.symbol))}
            plus={plus}
            claimTime={claimRows.time}
            claimedLine={claimRows.lineFor(row.symbol)}
            categorySlots={claimRows.categorySlots}
            saved={isSaved(wl.watch, row.symbol)}
            onStar={() => onStar(row.symbol)}
            onOpen={() => openSheet(row, 'stocks-row')}
            onPlus={() => (claimRows.time ? openClaim(row) : openSheet(row, 'stocks-plus', true))}
            onBox={(b) => {
              boxes.current.set(row.symbol, b);
              measure();
            }}
          />
        ))}
      </View>
      <View ref={footRef} collapsable={false}>
        {view.foot === 'loading' ? <ListSkeleton rows={1} plus /> : null}
        {view.foot === 'failed' ? (
          // E7: a later page failed. The loaded rows stay; this retries only that page.
          <View style={styles.footFail} testID="stocks-foot-failed">
            <Text variant="callout" tone="secondary" maxFontSizeMultiplier={SEARCH_TEXT_MAX_SCALE} style={styles.center}>{COPY.loadRetryMessage}</Text>
            {/* The app's text button, as the stock sheet's own Try again: accent and bold. */}
            <Pressable accessibilityRole="button" onPress={retry} hitSlop={8} style={styles.textButton} testID="stocks-foot-retry">
              <Text variant="callout" maxFontSizeMultiplier={SEARCH_TEXT_MAX_SCALE} color={colors.accent} style={styles.bold}>{COPY.tryAgain}</Text>
            </Pressable>
          </View>
        ) : null}
      </View>
      {!state.hasMore && state.status === 'ready' ? (
        // The Alpaca credit on every price surface (PRODUCT_RULES), once the list is whole.
        <Text variant="caption" maxFontSizeMultiplier={SEARCH_TEXT_MAX_SCALE} tone="secondary" style={[styles.center, styles.credit]}>{COPY.alpacaCredit}</Text>
      ) : null}
    </View>
  );
}

/** One stock: the "+" at the left edge, the ticker disc, the ticker, the company (availableLine), the price. */
function StockRow({
  row,
  category,
  priceText,
  plus,
  claimTime,
  claimedLine,
  categorySlots,
  saved,
  onStar,
  onOpen,
  onPlus,
  onBox,
}: {
  row: ListRow;
  category: string | null;
  priceText: string;
  plus: boolean;
  claimTime: boolean;
  /** Your claim on this stock: the row reads "Claimed", speaks this line, and has no "+" (it must not look available). */
  claimedLine: string | null;
  categorySlots: boolean;
  saved: boolean;
  onStar: () => void;
  onOpen: () => void;
  onPlus: () => void;
  onBox: (b: { y: number; height: number }) => void;
}) {
  const { colors } = useTheme();
  const { fontScale } = useWindowDimensions();
  // The row's width, once laid out (null until then: full size, never a guess; no iOS adjustsFontSizeToFit on an unlaid row).
  const [rowWidth, setRowWidth] = useState<number | null>(null);
  const under = priceUnderName(fontScale);
  const sub = availableLine({ symbol: row.symbol, name: row.name, category, categorySlots, claimed: claimedLine !== null });
  const price = (
    <Text
      testID="stocks-row-price"
      variant="score.sm"
      maxFontSizeMultiplier={ROW_TEXT_MAX_SCALE}
      numberOfLines={1}
      style={[styles.price, !under && { fontSize: VALUE_PT * valueScale(rowWidth, priceText, fontScale) }]}
    >
      {keepMoney(priceText)}
    </Text>
  );
  return (
    <View
      style={styles.row}
      onLayout={(e) => {
        const { y, height, width } = e.nativeEvent.layout;
        setRowWidth(width);
        onBox({ y, height });
      }}
    >
      {plus && !claimedLine ? (
        <Pressable accessibilityRole="button" accessibilityLabel={`${claimTime ? CLAIM_COPY.claim : 'Buy'} ${row.symbol}`} onPress={onPlus} style={styles.plusTarget} testID={`stocks-plus-${row.symbol}`}>
          <View style={[styles.plusDisc, { backgroundColor: claimTime ? colors.claim : colors.accent }]}>
            <Icon name="add" size="caption" tone={claimTime ? 'onClaim' : 'onAccent'} />
          </View>
        </Pressable>
      ) : plus ? (
        // The empty slot where the "+" would be, so the discs stay lined up.
        <View style={styles.plusTarget} />
      ) : null}
      <PressableScale accessibilityRole="button" accessibilityLabel={claimedLine ? `${rowLabel(row, category, priceText)}, ${claimedLine}` : rowLabel(row, category, priceText)} onPress={onOpen} style={styles.rowMain} testID={`stocks-row-${row.symbol}`}>
        <TickerBadge symbol={row.symbol} />
        <View style={styles.lead}>
          <Text variant="ticker" maxFontSizeMultiplier={ROW_TEXT_MAX_SCALE}>{row.symbol}</Text>
          {sub ? <Text variant="caption" tone={claimedLine ? undefined : 'secondary'} maxFontSizeMultiplier={ROW_TEXT_MAX_SCALE} numberOfLines={2} style={claimedLine ? styles.bold : undefined}>{sub}</Text> : null}
          {under ? price : null}
        </View>
        {under ? null : <View style={styles.trail}>{price}</View>}
        {plus ? null : <Icon name="chevronRight" size="callout" tone="text2" />}
      </PressableScale>
      {/* The star: the right edge, never beside the "+" (board). */}
      <StarButton symbol={row.symbol} saved={saved} onPress={onStar} />
    </View>
  );
}

/** E6: search's existing skeleton rows (VoiceOver: "Loading results", busy), plus a 26pt circle for each "+". */
function ListSkeleton({ rows, plus }: { rows: number; plus: boolean }) {
  return (
    <View accessible accessibilityLabel="Loading results" accessibilityState={{ busy: true }} testID="stocks-skeleton">
      {Array.from({ length: rows }, (_, i) => (
        <View key={i} style={styles.skeletonRow}>
          {plus ? (
            <View style={styles.plusTarget}>
              <Skeleton width={PLUS_DISC} height={PLUS_DISC} borderRadius={PLUS_DISC / 2} />
            </View>
          ) : null}
          <Skeleton width={40} height={40} borderRadius={20} />
          <View style={styles.skeletonLines}>
            <Skeleton width={64} height={14} />
            <Skeleton width={140} height={12} />
          </View>
          <Skeleton width={64} height={14} />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { paddingHorizontal: space[6], paddingTop: space[2], paddingBottom: space[9] },
  body: { gap: space[3] },
  // The control row: the search icon (a fixed 44pt target), then the chips scrolling sideways.
  chipRow: { flexDirection: 'row', alignItems: 'center', gap: space[3] },
  searchIcon: { width: 44, height: 44, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  chipScroll: { flex: 1 },
  chips: { gap: space[3], alignItems: 'center', paddingRight: space[6] },
  chip: { minHeight: 44, justifyContent: 'center', paddingHorizontal: space[5], borderRadius: radius.pill },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: space[4] },
  field: { flex: 1, minWidth: 0, minHeight: 48, borderRadius: radius.lg, borderWidth: 1.5, flexDirection: 'row', alignItems: 'center', gap: space[3], paddingHorizontal: 14 },
  // The 44 pt touch area tucks into the field's own padding, so the glyph sits where the old native x did.
  clear: { marginLeft: -space[3], marginRight: -10 },
  input: { flex: 1, minHeight: 44, fontSize: SEARCH_INPUT_FONT_SIZE, fontFamily: 'Archivo-Medium' },
  cancel: { minHeight: 44, justifyContent: 'center' },
  results: { gap: space[1] },
  // A row: the "+" target (44pt), then the row's own button (disc, name, price).
  row: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: space[2] },
  rowMain: { flex: 1, minWidth: 0, minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: space[4], paddingVertical: space[3] },
  plusTarget: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  plusDisc: { width: PLUS_DISC, height: PLUS_DISC, borderRadius: PLUS_DISC / 2, alignItems: 'center', justifyContent: 'center' },
  lead: { flex: 1, minWidth: 0, gap: space[1] },
  trail: { flexShrink: 0, maxWidth: '45%', alignItems: 'flex-end' },
  // A money number: 700 (800 is for game numbers, §9C rule 5), tabular.
  price: { fontWeight: '700', fontVariant: ['tabular-nums'] },
  skeletonRow: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: space[4], paddingVertical: space[3] },
  skeletonLines: { flex: 1, gap: space[2] },
  empty: { paddingVertical: space[7], gap: space[2], alignItems: 'center' },
  footFail: { paddingVertical: space[5], gap: space[2], alignItems: 'center' },
  textButton: { minHeight: 44, justifyContent: 'center', paddingHorizontal: space[4] },
  credit: { paddingTop: space[5] },
  bold: { fontWeight: '700' },
  semi: { fontWeight: '600' },
  extraBold: { fontWeight: '800' },
  center: { textAlign: 'center' },
});

/* eslint-disable @typescript-eslint/no-use-before-define -- RN styles-at-bottom idiom: `styles` is declared below and only referenced inside the render, which runs after module init, so there is no TDZ. See CLAUDE.md ("ESLint (mobile)"). */
/**
 * PlayerPortfolioScreen: a leaguemate's team (3e; Game Night), read-only. Opened from a
 * manager's row in League › Standings / Home's excerpt and from the opponent's half of the
 * Matchup header (lib/game/teamLink); your own row opens your Portfolio tab instead.
 *
 * The Portfolio's rules, minus everything that acts: the money page (`moneyBg`), the hero
 * (their team value, the gain since the draft on the SAME `teamValue.stake` basis as Home and
 * Portfolio, today), their cash, their holdings as roster rows (HoldingRow: no sparklines, no
 * rules between them), each opening the PLAYER CARD (owner = them, no Save, no Sell). No value
 * line and no range pills (the line needs their daily values, and the screen reads, never acts),
 * no Buy a stock, no Trade history. A row whose card can't be whole is a plain row, never a
 * dead tap. Only league members can read a member's team: the league ledger
 * (get_portfolio_ledger, INVOKER + is_member) lists current members only, so a member who left,
 * a missing league and a failed read all land on the same "didn't load" + Try again.
 *
 * A league whose season is OVER (the Design Lead's spec, matching Portfolio's pick A): the Final chip
 * beside "Portfolio value", their value and "since the draft" at the season's last day, no today line,
 * no cash, and the holdings at season-end values under a "Value" header. Still no chart.
 */
import { useDeviceTimeZone } from '@/lib/time/useDeviceTimeZone';
import React, { useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';

import { space } from '@/constants/tokens';
import { Text } from '@/components/sp/Text';
import { useTheme } from '@/components/sp/ThemeProvider';
import { PlayerCard, type PlayerCardOwnership } from '@/components/sp/gn';
import { SheetBar } from '@/components/shell/SheetBar';
import { useSheetScrollEdge } from '@/components/shell/useSheetScrollEdge';
import { LoadFailure } from '@/components/money/LoadFailure';
import { HoldingRow, ROW_TEXT_MAX_SCALE } from '@/components/money/HoldingRow';
import { PortfolioSkeleton } from '@/components/money/PortfolioSkeleton';
import { RollingGainPair } from '@/components/money/RollingGainPair';
import { COPY } from '@/lib/money/moneyCopy';
import type { ThemeColors } from '@/constants/tokens/color';
import { MONEY_FIXTURE } from '@/lib/money/devFixture';
import { usePlayerPortfolioData } from '@/lib/money/usePlayerPortfolioData';
import { useHomeLeague } from '@/lib/home/useHomeLeague';
import { useRosterData } from '@/lib/game/useRosterData';
import { useMemberSnapshots } from '@/lib/game/useMemberSnapshots';
import { memberSnapshots, memberTrades } from '@/lib/game/memberWeek';
import { cardSlotPill, etDateOf } from '@/lib/game/matchupRoster';
import { cardWeekGain, openingOf, playerCardData, stockWeek } from '@/lib/game/playerCardModel';
import { heldAtOpen, openRowsOfActivity, startWaiting } from '@/lib/game/weekStartWaiting';
import { useLedgerSeesOpen } from '@/lib/money/usePortfolioLedger';
import { leagueHasWeeks } from '@/lib/game/leagueWeeks';
import { seasonEndCloses } from '@/lib/money/portfolioChart';
import { decideTradeGate } from '@/lib/money/tradeGate';
import { marketOpensLabel } from '@/lib/money/marketOpensLabel';
import { scoredWeekAt, sessionsOfWeek, weekWindowKey } from '@/lib/time/marketWeek';
import { serverNow } from '@/lib/market/marketWatch';
import { useLeagueContext } from '@/lib/LeagueContext';
import { SEAM_ON } from '@/lib/game/devSeam';
import { useCaptureAction } from '@/lib/money/captureScript';
import { linkedName } from '@/lib/game/teamLink';
import { Button } from '@/components/sp/Button';
import { WarnPanel } from '@/components/sp/WarnPanel';
import { useAuth } from '@/lib/useAuth';
import { FIND_NEW_MANAGER } from '@/lib/account/deleteCopy';
import { useDeletedManagerLabel } from '@/lib/account/deletedLabelStore';
import { isDeletedSeatName } from '@/lib/account/deletedSeat';
import { canFindNewManager } from '@/lib/account/findManager';
import { useFindNewManager } from '@/lib/account/useFindNewManager';
import { JOIN_COPY } from '@/lib/join/joinPreview';
import { PhaseChip } from '@/components/sp/PhaseChip';
import { useSeasonEnd } from '@/lib/money/useSeasonEnd';
import { isSeasonOver } from '@/lib/weekStatus';
import { FittedHeroValue } from './FittedHeroValue';

/** The hero's sub-lines follow Dynamic Type to 1.3× (the value stays the standout), as Portfolio's do. */
const HERO_LINE_MAX_SCALE = 1.3;

/** gain/loss/zero -> its theme colour (the Portfolio hero's own mapping). */
function toneColor(colors: ThemeColors, tone: 'gain' | 'loss' | 'zero' | null): string {
  if (tone === 'gain') return colors.gain;
  if (tone === 'loss') return colors.loss;
  return colors.zero;
}

/** A hero sub-line: "+$X (+Y%) since the draft". The same RollingGainPair Portfolio draws (brackets, a
 * no-wrap figure group, grey words), so the two screens read alike. Static in effect: this screen never
 * live-updates under your eyes, so the roll key never changes and nothing rolls. */
function HeroLine({ label, money, pct, words, color, rollKey }: { label: string; money: string; pct: string; words: string; color: string; rollKey: string }) {
  return (
    <View accessible accessibilityLabel={label}>
      <RollingGainPair money={money} pct={pct} words={words} color={color} rollKey={rollKey} maxScale={HERO_LINE_MAX_SCALE} />
    </View>
  );
}

export function PlayerPortfolioScreen({ userId, username }: { userId: string; username?: string | null }) {
  const zone = useDeviceTimeZone(); // times read in the phone zone (plan 2026-11-10-local-time-zone)
  const { colors } = useTheme();
  const router = useRouter();
  // The sheet bar's divider and fade show once the body has scrolled under it.
  const { edge, onScroll } = useSheetScrollEdge();
  const { market, activeLeague, activeLeagueId, marketCalendar, sheetLeagues } = useLeagueContext();
  const { user } = useAuth();
  const deletedLabel = useDeletedManagerLabel();
  // The card's week: Matchup's own read for the clock, calendar and live quotes. Also the source of the
  // season's last day when the season is over (this league's matchups only, never a stale league's).
  const home = useHomeLeague(MONEY_FIXTURE ? null : activeLeague?.id ?? null);
  const raw = home.raw;
  const seasonNow = serverNow(market); // every season check reads the server's clock
  const finished = isSeasonOver(activeLeague, seasonNow, marketCalendar);
  const leagueRaw = raw && raw.leagueId === activeLeagueId ? raw : null;
  const completedAt = sheetLeagues.find((l) => l.id === activeLeagueId)?.seasonCompletedAt ?? null;
  // The season's last day from a LEAGUE-WIDE read of the matchups, never Home's (the caller's own games only: a
  // manager eliminated before the final would freeze the team at a day too early). Unknown while loading or failed.
  const seasonEnd = useSeasonEnd(activeLeagueId, finished, completedAt, SEAM_ON || MONEY_FIXTURE ? { rows: leagueRaw?.data.matchups ?? null } : null);
  const endEt = finished && seasonEnd.status === 'ready' ? seasonEnd.endEt : null;
  const data = usePlayerPortfolioData(userId || null, finished ? { finished: true, endEt } : { finished: false });
  const leagueId = data.leagueId;
  // The linked name shows only while loading; a failed load names no one (a crafted link can carry any text).
  const knownName = data.portfolio?.displayName ?? (data.status === 'loading' ? linkedName(username) : null);
  // Account deletion (W4): on a deleted seat's team the COMMISSIONER gets "Find a new manager" (board: under the value).
  const findManager = useFindNewManager(leagueId, activeLeague?.name ?? '');
  const findable = !!activeLeague && canFindNewManager({
    isCommissioner: activeLeague.commissioner_id === user?.id,
    seatDeleted: isDeletedSeatName(data.portfolio?.displayName, deletedLabel),
    draftStatus: activeLeague.draft_status,
    seasonStatus: activeLeague.season_status,
  });

  // The leaguemate's own snapshots for their week (a member-gated read).
  const week = raw ? raw.data.current_week.week_number : null;
  // Only for a member the ledger confirms: a forged id fires no reads.
  const confirmed = data.status === 'ready' && !!data.portfolio;
  const snaps = useMemberSnapshots(MONEY_FIXTURE || !raw || !confirmed ? null : leagueId, userId || null, week);
  const roster = useRosterData(MONEY_FIXTURE || !confirmed ? null : leagueId, userId || null, null);
  const [selected, setSelected] = useState<string | null>(null);
  // The card stays mounted while it leaves, with the stock it was showing.
  const [shown, setShown] = useState<string | null>(null);

  const now = SEAM_ON && raw ? raw.now : new Date();
  const todayEt = etDateOf(now) ?? now.toISOString().slice(0, 10);
  const calendar = useMemo(() => raw?.marketCalendar ?? [], [raw]);
  // A week opens on the server's instant, which on the longer hours is Sunday evening, with the ET date unchanged. So it is
  // judged every render and the object is held until its edges change. A seam's raw.now is already on the server's clock.
  const weekNow = SEAM_ON && raw ? raw.now : serverNow(market);
  const judgedWeek = scoredWeekAt(weekNow, calendar);
  const scoredWeek = useMemo(() => judgedWeek, [weekWindowKey(judgedWeek)]); // eslint-disable-line react-hooks/exhaustive-deps
  // Empty when the calendar did not answer: no session is invented.
  const sessions = useMemo(() => sessionsOfWeek(now.toISOString(), calendar), [calendar, todayEt]); // eslint-disable-line react-hooks/exhaustive-deps

  const ledger = data.ledger;
  const ledgerSeesOpen = useLedgerSeesOpen(MONEY_FIXTURE ? null : leagueId, data.ledgerReadAt, scoredWeek?.weekStart ?? null);
  // A card can be whole when the ledger names how they got the stock, the stock has a price,
  // and the week's reads are in. Otherwise the row is information only.
  const cardReady = !!ledger && !!raw && snaps.status === 'ready';
  // A season that is over: the close on or before its last day (never today's quote), else the position's own entry.
  const frozenPriceOf = (symbol: string) => {
    if (!finished || !endEt || !ledger) return null;
    return seasonEndCloses(data.bars, [symbol], endEt)[symbol.toUpperCase()] ?? openingOf(userId, symbol, ledger.activity)?.price ?? null;
  };
  const priceOf = (symbol: string) => (finished ? frozenPriceOf(symbol) : data.prices[symbol] ?? raw?.quote(symbol) ?? null);
  const canOpen = (symbol: string) => cardReady && openingOf(userId, symbol, ledger!.activity) !== null && priceOf(symbol) != null;

  const card = useMemo(() => {
    if (!shown || !ledger || !raw || snaps.status !== 'ready') return null;
    const price = priceOf(shown);
    if (price == null) return null;
    // The week's trades are those inside its trading window. A window the server could not judge is an unknown week.
    // With no snapshot rows and no trades the card's week reads "–" (stockWeek), never a figure over part of a week.
    const weekUnknown = !!scoredWeek && (!scoredWeek.weekStart || !scoredWeek.weekEnd);
    const snapshots = weekUnknown ? [] : memberSnapshots(snaps.rows);
    const trades = scoredWeek?.weekStart && scoredWeek.weekEnd ? memberTrades(ledger.activity, userId, scoredWeek.weekStart, scoredWeek.weekEnd) : [];
    // A stock they held at the week's open with no week-start row yet: its week is "–" (weekStartWaiting.ts). Read
    // from the league ledger only when it was read after the open (an older one is re-read once); else nothing waits.
    const waiting = ledgerSeesOpen && !weekUnknown && scoredWeek?.weekStart
      ? startWaiting(heldAtOpen(openRowsOfActivity(ledger.activity, userId), scoredWeek.weekStart), snapshots)
      : [];
    const cardData = playerCardData({
      symbol: shown,
      company: ledger.symbol_names[shown] ?? '',
      userId,
      activity: ledger.activity,
      snapshots,
      trades,
      // An unknown week is null (the card's "–"), never a stand-in $0.00; a league without weeks
      // (Duration) has no week figure at all. A season that is over has no week: null, not 0 (the card hides it).
      weekGain: cardWeekGain(finished, () => stockWeek(shown, snapshots, trades, price, waiting).gain),
      hasWeeks: leagueHasWeeks(activeLeague?.league_type),
      price,
      bars: finished ? [] : data.bars[shown] ?? raw.bars[shown] ?? [],
      now,
    });
    if (!cardData) return null;
    const slotId = roster.slots.bySide[userId]?.[shown] ?? null;
    return { data: cardData, pill: cardSlotPill(roster.slots.slots.find((s) => s.id === slotId) ?? null) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, ledger, raw, snaps.status, snaps.rows, data.prices, data.bars, finished, endEt, scoredWeek, roster.slots, userId, activeLeague?.league_type, ledgerSeesOpen]);

  function pillFor(symbol: string) {
    const slotId = roster.slots.bySide[userId]?.[symbol] ?? null;
    return cardSlotPill(roster.slots.slots.find((s) => s.id === slotId) ?? null);
  }

  // The week's reads failing leaves rows as information only, with Try again at the foot of the list.
  const retry = () => {
    data.refresh();
    snaps.retry();
    roster.retry();
  };
  const close = () => (router.canGoBack() ? router.back() : router.replace('/(tabs)/portfolio'));

  // DEV capture only (captureScript): the same handlers a tap runs.
  const scrollRef = useRef<ScrollView>(null);
  useCaptureAction('card', (sym) => { if (sym && canOpen(sym)) { setSelected(sym); setShown(sym); } });
  useCaptureAction('closecard', () => setSelected(null));
  useCaptureAction('close', close);
  useCaptureAction('scroll', (y) => scrollRef.current?.scrollTo({ y: Number(y) || 0, animated: false }));

  let body: React.ReactNode;
  if (finished && (seasonEnd.status === 'error' || (seasonEnd.status === 'ready' && !endEt))) {
    // Over, but no day it ended on could be read: never a guessed day, never the caller's own last game.
    body = <LoadFailure title={COPY.teamLoadTitle(knownName)} message={COPY.loadRetryMessage} onRetry={() => { seasonEnd.refresh(); retry(); }} />;
  } else if (data.status === 'loading') {
    body = <PortfolioSkeleton label={COPY.teamLoading(knownName)} chart={false} />;
  } else if (data.status === 'error' || !data.portfolio) {
    body = <LoadFailure title={COPY.teamLoadTitle(knownName)} message={COPY.loadRetryMessage} onRetry={retry} />;
  } else {
    const p = data.portfolio;
    const v = p.view;
    body = (
      <View style={styles.blocks}>
        <View style={styles.heroText}>
          {finished ? (
            <View style={styles.captionRow}>
              <Text variant="caption" tone="secondary" maxFontSizeMultiplier={HERO_LINE_MAX_SCALE}>{v.valueLabel}</Text>
              <PhaseChip phase="season_complete" label="Final" />
            </View>
          ) : (
            <Text variant="caption" tone="secondary" maxFontSizeMultiplier={HERO_LINE_MAX_SCALE}>{v.valueLabel}</Text>
          )}
          <FittedHeroValue text={v.valueText} accessibilityLabel={`${v.valueLabel}, ${finished ? 'Final, ' : ''}${v.valueText}`} />
          {v.gainMoneyText && v.gainPctText ? (
            <HeroLine label={`${v.gainSpoken} ${v.sinceDraftLabel}`} money={v.gainMoneyText} pct={v.gainPctText} words={v.sinceDraftLabel} color={toneColor(colors, v.gainTone)} rollKey={userId} />
          ) : null}
          {v.todayMoneyText && v.todayPctText ? (
            <HeroLine label={`${v.todaySpoken} today`} money={v.todayMoneyText} pct={v.todayPctText} words="today" color={toneColor(colors, v.todayTone)} rollKey={userId} />
          ) : null}
          {v.unpricedNote ? <Text variant="caption" tone="secondary" maxFontSizeMultiplier={HERO_LINE_MAX_SCALE}>{v.unpricedNote}</Text> : null}
        </View>

        {findable ? (
          <View style={styles.findBlock}>
            <Button label={FIND_NEW_MANAGER} status={findManager.busyId ? 'loading' : 'idle'} onPress={() => void findManager.find(userId)} fullWidth />
            {findManager.failed ? <WarnPanel text={JOIN_COPY.unreachable} /> : null}
          </View>
        ) : null}

        {v.cashValueText ? (
          <View style={styles.factRow} accessible accessibilityLabel={`${COPY.cashFromSales}, ${v.cashValueText}`}>
            <Text variant="callout" tone="secondary" maxFontSizeMultiplier={ROW_TEXT_MAX_SCALE}>{COPY.cashFromSales}</Text>
            <Text variant="score.sm" maxFontSizeMultiplier={ROW_TEXT_MAX_SCALE} style={styles.bold}>{v.cashValueText}</Text>
          </View>
        ) : null}

        <View>
          <View style={styles.listHead}>
            <Text variant="headline" maxFontSizeMultiplier={ROW_TEXT_MAX_SCALE} style={styles.extraBold}>{COPY.holdingsHeading}</Text>
            {v.rows.length ? <Text variant="caption" tone="secondary" maxFontSizeMultiplier={ROW_TEXT_MAX_SCALE}>{finished ? 'Value' : 'Value · today'}</Text> : null}
          </View>
          {v.rows.map((r) => (
            <HoldingRow
              key={r.symbol}
              row={r}
              pill={pillFor(r.symbol)}
              onPress={canOpen(r.symbol) ? () => { setSelected(r.symbol); setShown(r.symbol); } : undefined}
            />
          ))}
        </View>
        <Text variant="caption" maxFontSizeMultiplier={ROW_TEXT_MAX_SCALE} tone="secondary" style={styles.center}>{v.creditText}</Text>
      </View>
    );
  }

  const gate = decideTradeGate(new Date(), market);
  // Theirs: no Save (the app has no watchlist yet) and never Sell; the card only informs.
  const ownership: PlayerCardOwnership | null = card && knownName ? { owner: { name: knownName, crestId: data.portfolio?.crestId ?? null }, save: null } : null;

  return (
    <View style={[styles.screen, { backgroundColor: colors.moneyBg }]}>
      {/* The shared sheet bar (Giorgio, 2026-11-12): the manager's name as its title, the × alone; it replaces the pinned name-and-× header. */}
      <SheetBar
        title={knownName ? `${knownName}${data.portfolio?.isBot ? ' · Bot' : ''}` : ' '}
        onClose={close}
        closeLabel={COPY.teamClose}
        closeTestID="team-view-close"
        edge={edge}
      />
      <ScrollView ref={scrollRef} contentContainerStyle={styles.content} onScroll={onScroll} scrollEventThrottle={16}>{body}</ScrollView>
      {card && ownership ? (
        <PlayerCard
          {...card.data}
          {...ownership}
          {...(card.pill ?? {})}
          visible={selected !== null}
          onClose={() => setSelected(null)}
          onClosed={() => setShown(null)}
          sessions={sessions}
          now={now}
          marketOpen={SEAM_ON ? false : gate.open}
          opens={marketOpensLabel(market?.next_open_at ?? null, zone)}
          seasonEnd={finished ? endEt : null}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { paddingHorizontal: space[6], paddingTop: space[2], paddingBottom: space[9] },
  blocks: { gap: space[7] },
  heroText: { gap: space[1] },
  captionRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space[2] },
  findBlock: { gap: space[3] },
  factRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'baseline', columnGap: space[3] },
  listHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', paddingBottom: space[1] },
  bold: { fontWeight: '700' },
  extraBold: { fontWeight: '800' },
  center: { textAlign: 'center' },
});

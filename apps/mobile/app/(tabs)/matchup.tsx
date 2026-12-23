/* eslint-disable @typescript-eslint/no-use-before-define -- RN styles-at-bottom idiom: `styles` is declared below and only referenced inside the render, which runs after module init, so there is no TDZ. See CLAUDE.md ("ESLint (mobile)"). */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { matchupSegmentFromParam } from '@/lib/game/draftComplete';
import { View, StyleSheet } from 'react-native';
import { Icon } from '@/components/sp/Icon';

import { radius, space } from '@/constants/tokens';
import { useTheme } from '@/components/sp/ThemeProvider';
import { Text } from '@/components/sp/Text';
import { PhasePlaceholder } from '@/components/shell/PhasePlaceholder';
import { Card } from '@/components/sp/Card';
import { LeagueListGate } from '@/components/shell/NoLeagueState';
import { ShellHeader } from '@/components/shell/ShellHeader';
import { BarsRefresh } from '@/components/shell/BarsRefresh';
import { useStockSheet } from '@/components/money/MoneyHost';
import { useReportedGates, useWalkthrough } from '@/lib/game/useWalkthrough';
import { Scoreboard } from '@/components/sp/gn';
import { ScoreboardFootLine } from '@/components/sp/gn/Scoreboard';
import { scoreboardNoStocks, scoreboardTotalSides } from '@/components/sp/gn/Scoreboard';
import { gamesTotalsGroup } from '@/components/sp/logic/scoreboardFit';
import { type ScoreboardOpen } from '@/components/sp/gn/Scoreboard';
import { MatchupRoster, type RosterLedger } from '@/components/game/MatchupRoster';
import { FinishedWeek } from '@/components/game/FinishedWeek';
import { ByeGame } from '@/components/game/ByeGame';
import { SeasonRecap } from '@/components/game/SeasonRecap';
import { useSeasonRecap } from '@/lib/game/useSeasonRecap';
import { teamHref, teamLinkLabel } from '@/lib/game/teamLink';
import { useCaptureAction } from '@/lib/money/captureScript';
import { useRevealOnce, type RevealState } from '@/lib/game/useRevealOnce';
import { useAllMatchups } from '@/lib/game/useAllMatchups';
import { useFinalOutcome } from '@/lib/game/useFinalOutcome';
import { agreedOutcome, type CardMatchup, type RecordedOutcome } from '@/lib/game/outcomeLine';
import { useFinalLineups, type FinalLineupsState } from '@/lib/game/useFinalLineups';
import type { AllMatchupRow } from '@/lib/game/allMatchups';
import { allMatchupsPane, type AllMatchupsStatus } from '@/lib/game/allMatchupsState';
import { SegmentedControl } from '@/components/sp/SegmentedControl';
import { buildFinalBanner } from '@/lib/game/finalBanner';
import { useLeagueContext } from '@/lib/LeagueContext';
import { matchupWeekLine } from '@/lib/game/weekLine';
import { useMatchup, type MatchupDerived } from '@/lib/game/useMatchup';
import { dashedSymbols, withStartWaiting } from '@/lib/game/buildMatchupViewModel';
import { heldAtOpen, openRowsOfActivity, openRowsOfMyLedger, startWaiting, waitingToPrice, weekOpenOf } from '@/lib/game/weekStartWaiting';
import { useWaitingPrices, type WaitingPrices } from '@/lib/game/useWaitingPrices';
import { rosterHold, rosterHoldKey, type RosterHold } from '@/lib/game/rosterHold';
import { useLedgerOpen } from '@/lib/money/usePortfolioLedger';
import { homeQuoteSymbols } from '@/lib/home/buildHomeViewModel';
import { fixtureRosters } from '@/lib/home/homeFixtureData';
import { HOME_FIXTURE } from '@/lib/home/devFixture';
import { SEAM_ON } from '@/lib/game/devSeam';
import { COPY } from '@/lib/game/gameCopy';
import { COPY as MONEY_COPY } from '@/lib/money/moneyCopy';
import { AllMatchupsSkeleton, MatchupSkeleton } from '@/components/game/LoadingSkeletons';
import { LoadFailure } from '@/components/money/LoadFailure';
import { PriceNotice } from '@/components/game/PriceNotice';
import { missingPriceSymbols, priceNoticeText } from '@/lib/game/priceNotice';
import { knownWithoutWeeks } from '@/lib/game/leagueWeeks';
import { preSeasonStartsLabel, weekOpensTime, byeToRoundLabel, eliminatedLabel, playoffPendingLine, MISSED_PLAYOFFS_MESSAGE, TO_BE_DECIDED } from '@/lib/home/homeCopy';
import { useAuth } from '@/lib/useAuth';
import type { HomeRawInputs } from '@/lib/home/useHomeLeague';
import { toLiveSnapshots, toLiveTrades } from '@/lib/home/buildHomeViewModel';
import { BYE_HALF } from '@/lib/game/matchupRosterView';
import { useRosterData, type RosterData } from '@/lib/game/useRosterData';
import { keepLastPair, keepTime } from '@/lib/game/keepDots';
import { useDeviceTimeZone } from '@/lib/time/useDeviceTimeZone';
import { ROW_TEXT_CAP } from '@/components/game/ScheduleList';

// Matchup (W4, Game Night). Giorgio, 2026-10-12: "a fantasy-football matchup, nothing
// else" — the Scoreboard (names, avatars, the two totals; YOUR half shaded, never the
// leader's), then the mirrored roster: your stocks left, theirs right, best first by week
// gain (slotted leagues grouped under their slot, best first within), the centre column
// empty, no row lit for its winner, no race chart. The ORDER reads each stock's gain at the
// last market close and holds through the next day (matchupRoster.ts); the numbers on the
// rows are live and sum to the score. Tapping any stock, yours or theirs, opens its player
// card as a sheet. FINAL: a W / L / T badge by each name, over the posted week's own
// per-stock rows (shown only when they reconcile to the cent). No small lines (Giorgio,
// 2026-12-12): every state with a week to show is that one card.
export default function MatchupTab() {
  // Onboarding W4: no leagues is the one shared state on every tab (it was a blank tab here).
  return (
    <LeagueListGate title="Matchup">
      <MatchupScreen />
    </LeagueListGate>
  );
}

function MatchupScreen() {
  const { activeLeagueId, activeLeague, refresh, marketCalendar } = useLeagueContext();
  const { colors } = useTheme();
  const m = useMatchup(activeLeagueId);
  // G3: the Friday reveal plays once per matchup-week, once the result is posted.
  const revealFinal = m.derived?.view.kind === 'final' && m.derived.final !== null;
  const reveal = useRevealOnce(activeLeagueId, m.derived?.week ?? null, revealFinal);
  // "My matchup" / "All matchups" are the board's labels (key screen 2); the switch stays
  // as navigation (Giorgio, 2026-10-12, item 9).
  const [segment, setSegment] = useState<'mine' | 'all'>('mine');
  // The draft's ending on a Week 1 bye opens All matchups (?segment=all). The tab
  // stays mounted, so the route param is applied when it changes, not only at mount.
  const { segment: segmentParam } = useLocalSearchParams<{ segment?: string }>();
  useEffect(() => {
    const s = matchupSegmentFromParam(segmentParam);
    if (s) setSegment(s);
  }, [segmentParam]);
  // After the season the tab is the recap (Giorgio, 2026-11-18, look A): one league-wide read
  // of the season's games, only while the view is 'complete'; the week's All matchups is not read.
  const complete = m.derived?.view.kind === 'complete';
  const recap = useSeasonRecap(activeLeagueId, { numWeeks: activeLeague?.num_weeks ?? null, playoffTeams: activeLeague?.playoff_teams ?? null }, m.names, complete);
  const all = useAllMatchups(activeLeagueId, m.derived?.week ?? null, m.names, segment === 'all' && !complete);
  const { user } = useAuth();
  // The final lineup: the posted week's own per-stock rows, shown only when they reconcile.
  const fv = m.derived;
  const finalSides = fv && fv.view.kind === 'final' && fv.final && fv.live.opp && user && fv.weekStart && fv.weekEnd
    ? { mine: user.id, theirs: fv.live.opp.userId, myGain: fv.final.me, theirGain: fv.final.opp, windowStart: fv.weekStart, windowEnd: fv.weekEnd }
    : null;
  // Why the finished week was decided as it was (the stored reason): get_home_league carries no such column, so
  // ONE second read of the matchups table, keyed on the RPC row's own league / week / team ids (useFinalOutcome).
  // Only for a finished week, and never for a row with no team 2 (a bye, an unfilled playoff slot). The reason
  // shows only while that read's winner and tie equal the card's (agreedOutcome); the winner's name is the card's.
  const fr = fv?.finalRow ?? null;
  const cardMatchup: CardMatchup | null = activeLeagueId && fv && fv.view.kind === 'final' && fv.final && fr && fr.team2 !== null
    ? { leagueId: activeLeagueId, week: fr.week, team1: fr.team1, team2: fr.team2, winner: fr.winner, isTie: fr.isTie }
    : null;
  const outcomeRead = useFinalOutcome(cardMatchup);
  const outcome = user && cardMatchup ? agreedOutcome(cardMatchup, outcomeRead, user.id) : undefined;
  const finalLines = useFinalLineups(activeLeagueId, fv?.week ?? null, finalSides, finalSides !== null);
  const roster = useRosterData(activeLeagueId, user?.id ?? null, fv?.live.opp?.userId ?? null);
  // This week's two ledgers (Home's current week), for the roster and the withheld view.
  const cw = m.raw?.data.current_week ?? null;
  const ledgers = useMemo(() => (cw
    ? {
        me: { snapshots: toLiveSnapshots(cw.my_snapshots), trades: toLiveTrades(cw.my_trades) },
        opp: { snapshots: toLiveSnapshots(cw.opponent_snapshots), trades: toLiveTrades(cw.opponent_trades) },
      }
    : null), [cw]);
  // The stocks each side held at the week's open with no week-start row yet (weekStartWaiting.ts): on the longer
  // hours each stock's row is written when its price arrives. Kept in their own list (withStartWaiting): each keeps
  // its slot with "–" and the total is the rest (Giorgio, 2026-11-19), but the price notice does not name it (the
  // Planner, 2026-12-21: it can have a live price); one that also has no live price is named, as any such stock is.
  // "No live price" only for a stock Home asked `quote` about (homeQuoteSymbols): the opponent's waiting stocks
  // are never asked, so never named on a guess. Yours from get_home_league's own ledger (the same fetch as the
  // rows); theirs from the league ledger, and only once that ledger was read after the open (an older one is
  // re-read once). The open is the week's cut (weekOpenOf), not the stored nominal one. Live views only.
  const weekOpen = useMemo(
    () => (fv && m.raw ? weekOpenOf({ week_start: fv.weekStart, week_end: fv.weekEnd }, m.raw.marketCalendar) : null),
    [fv, m.raw],
  );
  const oppId = fv?.live.opp?.userId ?? null;
  // Whether the open has passed, on the server's clock (Home's fetch): before it nothing can be waiting for it.
  const openPassed = !!(weekOpen && m.raw && m.raw.now.getTime() >= Date.parse(weekOpen));
  // `pending`: the cached ledger predates the open and is being re-read for it. Until it lands the opponent's waiting stocks are
  // not known, so the roster keeps its loading placeholder (never a false "Empty" slot or a missing row); a failed re-read is the
  // roster's failed read ("Couldn't load this matchup", Try again).
  const { sees: ledgerSeesOpen, pending: oppOpenPending } = useLedgerOpen(SEAM_ON ? null : activeLeagueId, roster.ledgerReadAt, weekOpen, openPassed);
  const homeData = m.raw?.data ?? null;
  const quote = m.raw?.quote ?? null;
  const liveKind = fv?.view.kind === 'scoreboard' || fv?.view.kind === 'bye';
  const derived = useMemo<MatchupDerived | null>(() => {
    if (!fv || !ledgers || !homeData || !quote || !liveKind) return fv;
    const me = startWaiting(heldAtOpen(openRowsOfMyLedger(homeData.my_ledger), weekOpen), ledgers.me.snapshots);
    // The capture seam's league ledger is a superset of the Home fixture's holdings (the XL leagues' extras), so it
    // cannot stand in for the open there: the Home fixture's own opponent roster is what they held.
    const opp = SEAM_ON
      ? startWaiting(fixtureRosters(HOME_FIXTURE).gia.map((h) => h.symbol), ledgers.opp.snapshots)
      : oppId && roster.ledger && ledgerSeesOpen
        ? startWaiting(heldAtOpen(openRowsOfActivity(roster.ledger.activity, oppId), weekOpen), ledgers.opp.snapshots)
        : [];
    const asked = new Set(homeQuoteSymbols(homeData).map((s) => s.toUpperCase()));
    const noLivePrice = (s: string) => asked.has(s) && quote(s) == null;
    return { ...fv, live: withStartWaiting(fv.live, { me, opp }, noLivePrice) };
  }, [fv, ledgers, homeData, quote, liveKind, weekOpen, oppId, roster.ledger, ledgerSeesOpen]);
  // While the ledger is re-read for the open (pending), a live roster already on screen for this league and week stays, with the
  // whole view it was drawn from (totals, lineups, prices, ledgers: rows and scoreboard still agree); with none, the placeholder
  // (rosterHold). The key drops it on another league or week; a final week is not live, so never held.
  const holdRef = useRef<RosterHold<{ derived: MatchupDerived | null; raw: HomeRawInputs | null; ledgers: typeof ledgers }> | null>(null);
  // Drawn = what MatchupBody + MatchupRoster need to put the live rows on screen (not its placeholder or its failed read).
  const rosterDrawn = roster.ledgerStatus === 'ready' && roster.slots.status === 'ready' && !!roster.ledger && derived?.view.kind === 'scoreboard' && !!derived.live.opp && !!m.raw && !!ledgers?.opp;
  const hold = rosterHold(holdRef.current, {
    key: rosterHoldKey(activeLeagueId, fv?.week, fv?.weekEnd),
    live: liveKind,
    pending: oppOpenPending,
    drawn: rosterDrawn,
    value: { derived, raw: m.raw, ledgers },
  });
  holdRef.current = hold.held;
  const shown = hold.value;
  const shownData = shown.raw?.data ?? null;
  const shownQuote = shown.raw?.quote ?? null;
  // The opponent's waiting stocks are in none of Home's reads, so they have no price and their card could not open (a dead tap,
  // while your own waiting row opens its card): read once here (waitingToPrice, useWaitingPrices). Never for the "–" or the total.
  const toPrice = useMemo(
    () => (shown.derived?.live.opp && shownData && shownQuote ? waitingToPrice(shown.derived.live.opp.waiting, new Set(homeQuoteSymbols(shownData).map((s) => s.toUpperCase())), shownQuote) : []),
    [shown.derived, shownData, shownQuote],
  );
  const waitingPrices = useWaitingPrices(toPrice);
  // The order may change only when you arrive or pull to refresh, never under a poll while
  // you're looking (Design Lead, 2026-10-12, on Giorgio's "AFTER TRADING ENDS"): a newly
  // settled close is admitted only if it settled before this moment (orderAsOf).
  const [orderAsOf, setOrderAsOf] = useState(() => new Date());
  useFocusEffect(useCallback(() => {
    setOrderAsOf(new Date());
  }, []));
  // Pull to refresh re-reads the league AND this matchup's own data (useMatchup's fetch), so
  // the rows' numbers and a newly settled order land together.
  const mRefresh = m.refresh;
  const onRefresh = useCallback(async () => {
    setOrderAsOf(new Date());
    await Promise.all([refresh(), mRefresh()]);
  }, [refresh, mRefresh]);

  // A league without weeks (Duration) has no matchups: the tab draws nothing under its header
  // (no switch, no "$0.00" vs "$0.00", no "Starts …", no recap), with nothing in its place.
  const blank = knownWithoutWeeks(activeLeague);
  // First visit (plan 2026-12-01): once the scores have loaded. A league without weeks has no matchup to explain: no walkthrough, no "i".
  // Never over the roster's player card (it reports) or the Sell sheet (MoneyHost's, app-wide): the same sources as Portfolio's.
  const card = useReportedGates({ busy: false });
  const { report } = card;
  const onCardBusy = useCallback((busy: boolean) => report({ busy }), [report]);
  const sheetOpen = useStockSheet().symbol !== null;
  // Page 1 names the week on screen (before the season, week 1); before the draft there is none.
  const zone = useDeviceTimeZone();
  const drafted = activeLeague?.draft_status === 'completed';
  const weekLine = matchupWeekLine({
    anchor: drafted ? m.derived?.weekEnd ?? activeLeague?.league_start_date ?? null : null,
    calendar: m.raw?.marketCalendar ?? marketCalendar,
    now: m.raw?.now ?? new Date(),
    zone,
    loading: m.status === 'loading',
  });
  const walkthrough = useWalkthrough('matchup', { loaded: m.status === 'ready' && !blank, busy: sheetOpen || card.gates.busy === true }, card.live, weekLine);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <BarsRefresh onRefresh={onRefresh} header={<ShellHeader title="Matchup" showAvatar info={blank ? undefined : walkthrough.info} />} contentContainerStyle={{ paddingHorizontal: space[6], paddingBottom: space[9], gap: space[5] }}>
        {m.derived && !blank ? (
          <SegmentedControl
            options={[{ label: 'My matchup', value: 'mine' }, { label: 'All matchups', value: 'all' }]}
            value={segment}
            onChange={(v) => setSegment(v === 'all' ? 'all' : 'mine')}
          />
        ) : null}
        {blank ? null : complete && activeLeagueId ? (
          <SeasonRecap key={activeLeagueId} segment={segment} state={recap} leagueId={activeLeagueId} />
        ) : segment === 'all' ? (
          <AllMatchupsList key={activeLeagueId ?? 'none'} state={all} myUserId={user?.id ?? ''} />
        ) : (
          // S-4: keyed by league, so a league switch mounts a fresh scoreboard and roster
          // instead of rolling league A's into league B's (Home's H5, HomeLeagueTransition).
          <MatchupBody key={activeLeagueId ?? 'none'} status={m.status} derived={shown.derived} phase={m.phase} onRefresh={m.refresh} raw={shown.raw} reveal={reveal} finalLines={finalLines} roster={roster} orderAsOf={orderAsOf} ledgers={shown.ledgers} outcome={outcome} onCardBusy={onCardBusy} oppOpenPending={hold.placeholder} waitingPrices={waitingPrices} />
        )}
      </BarsRefresh>
      {walkthrough.popup}
    </View>
  );
}

function AllMatchupsList({ state, myUserId }: { state: { status: AllMatchupsStatus; rows: AllMatchupRow[]; retry: () => void }; myUserId: string }) {
  // S-6: a first load shows the games' shape (never a blank tab); a failed load says so and offers Try again.
  // A refresh (a switch back to All) keeps last visit's rows on screen: the skeleton is only for "no rows yet".
  const pane = allMatchupsPane(state);
  if (pane === 'skeleton') return <AllMatchupsSkeleton />;
  if (pane === 'error') {
    return <LoadFailure title={COPY.allMatchupsLoadFailed} message={MONEY_COPY.loadRetryMessage} onRetry={state.retry} />;
  }
  // Every total in the week's list is ONE group: one size and one cents choice for all of them (the Design Lead's ruling,
  // 2026-12-11: a column is the group, not a row), so "+$214 / +$90" never sits over "+$33.80 / +$24.75". A bye draws no total.
  const games = state.rows.filter((r) => r.b);
  const group = gamesTotalsGroup(games.map((r) => {
    const side = { you: { name: r.a.name, crestId: r.a.crestId, gain: r.a.gain }, opponent: { name: r.b!.name, crestId: r.b!.crestId, gain: r.b!.gain } };
    return scoreboardTotalSides({ ...side, noStocks: scoreboardNoStocks({ ...side, final: r.final, verdict: r.verdict, outcome: r.outcome }) });
  }));
  let gameIndex = 0;
  return (
    <View style={styles.stack}>
      {state.rows.map((r, i) => (!r.b ? (
        // A bye has no opponent and no result: the team and the app's bye line, never a
        // nameless opponent or a "leads by" (b: null — allMatchups' bye row).
        <ByeGame key={`${r.a.userId}-${i}`} name={r.a.name} crestId={r.a.crestId} mine={r.a.userId === myUserId} />
      ) : (
        // Your game shades your half (you're side a, buildAllMatchups makes you `a` in your own game); every
        // other game is two plain halves — there's no "you" to shade.
        <Scoreboard
          key={`${r.a.userId}-${i}`}
          size="compact"
          mine={r.a.userId === myUserId}
          final={r.final}
          verdict={r.verdict}
          outcome={r.outcome}
          totalsGroup={{ ...group, at: 2 * gameIndex++ }}
          you={{ name: r.a.name, crestId: r.a.crestId, gain: r.a.gain }}
          opponent={{ name: r.b.name, crestId: r.b.crestId, gain: r.b.gain }}
        />
      )))}
    </View>
  );
}

interface BodyProps {
  status: 'loading' | 'ready' | 'error' | 'no-league';
  derived: MatchupDerived | null;
  phase: import('@/lib/home/homePhase').PhaseResult | null;
  onRefresh: () => Promise<void>;
  raw: HomeRawInputs | null;
  /** The one-time reveal: the badges wait until it is decided (useRevealOnce). */
  reveal: RevealState;
  finalLines: FinalLineupsState;
  roster: RosterData;
  orderAsOf: Date;
  /** This week's two ledgers (Home's current week); null while loading. */
  ledgers: { me: RosterLedger; opp: RosterLedger } | null;
  /** The finished week's stored reason (useFinalOutcome); undefined = not read / not recorded. */
  outcome?: RecordedOutcome;
  /** The roster's player card is up (the walkthrough waits for it). */
  onCardBusy: (busy: boolean) => void;
  /** The league ledger predates the week's open and is being re-read for it (useLedgerOpen): the roster keeps its placeholder. */
  oppOpenPending: boolean;
  /** The opponent's waiting stocks' prices (useWaitingPrices): their cards open like yours. */
  waitingPrices: WaitingPrices;
}

function MatchupBody({ status, derived, phase, onRefresh, raw, reveal, finalLines, roster, orderAsOf, ledgers, outcome, onCardBusy, oppOpenPending, waitingPrices }: BodyProps) {
  const { user } = useAuth();
  const router = useRouter();
  // The scoreboard's avatar + name open that manager's team (the opponent's, read-only) or,
  // for your half, your Portfolio tab (the leaguemate team view; Planner ruling 2026-10-16).
  const openTeam = (userId: string | null | undefined, name: string, isYou: boolean): ScoreboardOpen | undefined => {
    const href = teamHref({ userId, name, isYou });
    return href ? { hint: teamLinkLabel({ name, isYou }), onPress: () => router.push(href) } : undefined;
  };
  // DEV capture only (captureScript): the same handlers the header's two halves run.
  useCaptureAction('opp', () => { if (derived?.live.opp) openTeam(derived.live.opp.userId, derived.live.opp.name, false)?.onPress(); });
  useCaptureAction('me', () => { if (user && derived) openTeam(user.id, derived.live.me.name, true)?.onPress(); });
  const zone = useDeviceTimeZone(); // "Mon 6:30 AM PT": the phone's zone (plan 2026-11-10-local-time-zone)
  if (status === 'error') {
    return (
      <PhasePlaceholder title="Matchup" icon={() => <Icon name="alert" size="title" tone="text2" />} heading="Couldn't load this matchup" message="Pull down to try again." embedded />
    );
  }
  if (status === 'no-league') return null;
  // S-6: the scoreboard's and roster's shape while loading, never a made-up number.
  if (status === 'loading' || !derived || !user) return <MatchupSkeleton />;

  const { view, live, final, week } = derived;
  const youName = live.me.name;
  // A LIVE week with a missing price names the stocks (both teams', each once); never on a scored week. Only stocks
  // with no live price: a waiting stock (no start yet) is never named for that alone (SideView.waiting).
  const missing = missingPriceSymbols(live.me.unpriced, live.opp?.unpriced);
  const notice = view.kind === 'scoreboard' || view.kind === 'bye' ? priceNoticeText(missing) : null;

  if (view.kind === 'not_started') {
    return <PhasePlaceholder title="Matchup" icon={() => <Icon name="trophy" size="title" tone="text2" />} heading={keepLastPair("Your matchups start when the draft is done.")} embedded />;
  }

  if (view.kind === 'pre_season') {
    // Before the season: the two teams, no scores, and the week's opening in the card's foot, as on Home.
    const startsAt = phase && phase.kind === 'pre_season' ? phase.seasonStartsAt : null;
    const opens = weekOpensTime(startsAt, zone);
    return (
      <Scoreboard
        you={{ name: youName, crestId: live.me.crestId, gain: 0 }}
        opponent={{ name: live.opp?.name ?? '', crestId: live.opp?.crestId, gain: 0 }}
        blank="empty"
        foot={opens ? <ScoreboardFootLine>{keepTime(opens)}</ScoreboardFootLine> : undefined}
        spoken={preSeasonStartsLabel(startsAt, zone)}
        openYou={openTeam(user.id, youName, true)}
        openOpponent={live.opp ? openTeam(live.opp.userId, live.opp.name, false) : undefined}
      />
    );
  }

  if (view.kind === 'bye') {
    // A bye (#call-mx-bye, B): your half as usual, "Bye week" in theirs, then your stocks in one column under the same
    // order rules.
    return (
      <View style={styles.stack}>
        {notice ? <PriceNotice text={notice} symbols={missing} /> : null}
        <Scoreboard you={{ name: youName, crestId: live.me.crestId, gain: live.me.total }} opponent={null} bye={{ label: BYE_HALF, line: COPY.byeNoResult }} openYou={openTeam(user.id, youName, true)} />
        {/* A held-but-unpriced or waiting stock is on the roster too (with "–"), even if it is all you hold. */}
        {raw && ledgers && (live.me.lineup.length || dashedSymbols(live.me).length) ? (
          <MatchupRoster
            left={{ userId: user.id, name: youName, crestId: live.me.crestId, isYou: true, rows: live.me.lineup, ledger: ledgers.me, unpriced: dashedSymbols(live.me) }}
            right={null}
            final={false}
            weekEnd={derived.weekEnd}
            env={raw}
            roster={roster}
            orderAsOf={orderAsOf}
            seamResumesAt={phase?.kind === 'live_closed' ? phase.resumesAt : null}
            seamMarketOpen={false}
            onCardBusy={onCardBusy}
          />
        ) : null}
      </View>
    );
  }

  if (view.kind === 'playoff_bye') {
    return (
      <Scoreboard
        you={{ name: youName, crestId: live.me.crestId, gain: 0 }}
        opponent={null}
        bye={{ label: BYE_HALF, line: byeToRoundLabel(view.round) }}
        blank="empty"
        spoken={byeToRoundLabel(view.round)}
        openYou={openTeam(user.id, youName, true)}
      />
    );
  }

  if (view.kind === 'playoff_pending') {
    return (
      <Scoreboard
        you={{ name: youName, crestId: live.me.crestId, gain: 0 }}
        opponent={null}
        tbd={TO_BE_DECIDED}
        spoken={playoffPendingLine(view.round)}
        openYou={openTeam(user.id, youName, true)}
      />
    );
  }

  // No game and none coming: one headline in a card, Home's words (the tab is empty without it).
  if (view.kind === 'eliminated' || view.kind === 'missed_playoffs') {
    return (
      <Card style={styles.head}>
        <Text variant="headline" maxFontSizeMultiplier={ROW_TEXT_CAP}>{view.kind === 'eliminated' ? eliminatedLabel(view.round) : MISSED_PLAYOFFS_MESSAGE}</Text>
      </Card>
    );
  }

  // After the season: the recap (Giorgio, 2026-11-18, look A). MatchupScreen draws it in place
  // of this body; nothing of the last week's scoreboard remains (unreachable here).
  if (view.kind === 'complete') return null;

  // Scores being counted (or a final not posted yet): the card with grey blocks, "Scoring…" once, no stock rows yet.
  if (view.kind === 'scoring' || (view.kind === 'final' && final === null)) {
    return (
      <Scoreboard
        you={{ name: youName, crestId: live.me.crestId, gain: 0 }}
        opponent={{ name: live.opp?.name ?? '', crestId: live.opp?.crestId, gain: 0 }}
        blank="skeleton"
        foot={<ScoreboardFootLine>{COPY.scoringLabel}</ScoreboardFootLine>}
        spoken={COPY.scoringLabel}
        openYou={openTeam(user.id, youName, true)}
        openOpponent={live.opp ? openTeam(live.opp.userId, live.opp.name, false) : undefined}
      />
    );
  }

  // FINAL: the finished-week view the recap's week detail draws too (FinishedWeek).
  if (view.kind === 'final' && final) {
    if (!live.opp || !raw || !ledgers?.opp) {
      // No opponent row (never a bye here: a bye is its own view): the score alone.
      const words = buildFinalBanner({ week, result: final.result, youName, oppName: live.opp?.name ?? '', record: derived.myRecord, isPlayoff: phase?.kind === 'scored' ? phase.isPlayoff : false });
      return (
        <Scoreboard you={{ name: youName, crestId: live.me.crestId, gain: final.me }} opponent={{ name: live.opp?.name ?? '', crestId: live.opp?.crestId, gain: final.opp }} final verdict={final.verdict} outcome={outcome} reveal={reveal} spoken={words.a11yLabel} openYou={openTeam(user.id, youName, true)} />
      );
    }
    return (
      <FinishedWeek
        week={week}
        isPlayoff={phase?.kind === 'scored' ? phase.isPlayoff : false}
        result={final.result}
        verdict={final.verdict}
        outcome={outcome}
        mine
        left={{ userId: user.id, name: youName, crestId: live.me.crestId, gain: final.me, ledger: ledgers.me, open: openTeam(user.id, youName, true) }}
        right={{ userId: live.opp.userId, name: live.opp.name, crestId: live.opp.crestId, gain: final.opp, ledger: ledgers.opp, open: openTeam(live.opp.userId, live.opp.name, false) }}
        record={derived.myRecord}
        reveal={reveal}
        finalLines={finalLines}
        roster={roster}
        weekEnd={derived.weekEnd}
        env={raw}
        orderAsOf={orderAsOf}
      />
    );
  }

  // LIVE: each total is the sum of the stocks that HAVE a live price and a start (SideView.total; Giorgio, PR #562), and
  // who leads (VoiceOver's) is worked out from those totals. A stock with no price is "–" on its row and named in the
  // notice above the card (which replaced the old "counted at cost" caption). A FINAL week never comes here: it
  // is FinishedWeek's, with the server's own gains and verdict, which these priced totals never override.

  return (
    <View style={styles.stack}>
      {notice ? <PriceNotice text={notice} symbols={missing} /> : null}
      <Scoreboard
        you={{ name: youName, crestId: live.me.crestId, gain: live.me.total }}
        opponent={{ name: live.opp?.name ?? '', crestId: live.opp?.crestId, gain: live.opp?.total ?? 0 }}
        openYou={openTeam(user.id, youName, true)}
        openOpponent={live.opp ? openTeam(live.opp.userId, live.opp.name, false) : undefined}
      />
      {live.opp && raw && ledgers?.opp ? (
        <MatchupRoster
          left={{ userId: user.id, name: youName, crestId: live.me.crestId, isYou: true, rows: live.me.lineup, ledger: ledgers.me, unpriced: dashedSymbols(live.me) }}
          right={{ userId: live.opp.userId, name: live.opp.name, crestId: live.opp.crestId, isYou: false, rows: live.opp.lineup, ledger: ledgers.opp, unpriced: dashedSymbols(live.opp) }}
          final={false}
          weekEnd={derived.weekEnd}
          env={raw}
          roster={roster}
          orderAsOf={orderAsOf}
          seamResumesAt={phase?.kind === 'live_closed' ? phase.resumesAt : null}
          seamMarketOpen={view.kind === 'scoreboard' && !view.closed}
          onCardBusy={onCardBusy}
          oppPending={oppOpenPending}
          waitingPrices={waitingPrices}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: space[5] },
  head: { borderRadius: radius.lg, padding: space[6] },
});

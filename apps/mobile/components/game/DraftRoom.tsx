/* eslint-disable @typescript-eslint/no-use-before-define -- RN styles-at-bottom idiom: `styles` is declared below and only referenced inside the render, which runs after module init, so there is no TDZ. See CLAUDE.md ("ESLint (mobile)"). */
import { useDeviceTimeZone } from '@/lib/time/useDeviceTimeZone';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useRevealSuppression } from '@/lib/crests/useRevealSuppression';
import { AppState, Keyboard, View, StyleSheet, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, { cancelAnimation, useAnimatedReaction, useAnimatedStyle, useSharedValue, withSequence, withTiming } from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';
import { Card } from '@/components/sp/Card';
import { Text } from '@/components/sp/Text';
import { Button } from '@/components/sp/Button';
import { ClockRing } from '@/components/sp/gn';
import { DraftClockChip } from '@/components/game/DraftClockChip';
import { useScrollFold } from '@/components/shell/scrollFold';
import { useScrollReveal } from '@/components/shell/scrollReveal';
import { usePinned } from '@/components/shell/scrollPinned';
import { topFadeHeight } from '@/components/shell/topBarFade';
import { useLargeText } from '@/components/sp/useLargeText';
import { useTheme } from '@/components/sp/ThemeProvider';
import { useMotion } from '@/components/sp/motion';
import { radius, space, typeFontFamily } from '@/constants/tokens';
import SymbolSearchField from '@/components/SymbolSearchField';
import { effectiveBudgetCap } from '@/lib/money/budgetFigures';
import { supabase } from '@/lib/supabase';
import { seamInvoke } from '@/lib/game/seamCalls';
import type { ShapedSearchResult } from '@/lib/symbolSearch';
import { useDraftRoom } from '@/lib/game/useDraftRoom';
import { alertYourTurn } from '@/lib/game/yourTurnAlert';
import { yourTurnKey } from '@/lib/game/yourTurnPush';
import { QueueEditor } from './QueueEditor';
import { DRAFT_ROOM_LOAD_FAILED, QUEUE_LOAD_FAILED } from '@/lib/game/draftQueueRead';
import { managerAtPick } from '@/lib/game/draftBoard';
import { CARD_LINE_MAX_SCALE, clockCardKind, clockRingTone, draftOffered } from '@/lib/game/draftClockCard';
import { CARD_REVEAL_BELOW, CHIP_MIN_HEIGHT, chipRevealBelow, clockIsYoursAndRunning, showClockChip } from '@/lib/game/draftClockChip';
import { useSymbolCategories } from '@/lib/game/useSymbolCategories';
import { keepDots, keepMoney } from '@/lib/game/keepDots';
import { PICK_LOG_MAX_SCALE, pickLogLabelText, pickLogLayout } from '@/lib/game/pickLogRow';
import { DraftBoard } from '@/components/game/DraftBoard';
import { PICK_SENDING, YOUR_ROSTER, budgetLeft, isAutoPick, myDraftedSoFar, pickClockLabel, pickRowView, pickRefusalView, AUTO_PICK_WAITING_FOR_PRICES, rosterCaption, roundPickLine, liveClock, turnCardLabel, turnCardView } from '@/lib/game/draftRoom';
import { TeamSoFarGrid } from '@/components/home/TeamSoFarGrid';
import { DraftRoomSkeleton } from '@/components/game/LoadingSkeletons';
import { DraftComplete } from '@/components/game/DraftComplete';
import { FINALIZE_GRACE_MS, finalizeHealOutcome, myRosterPicks, shouldHandOffToFinalize, weekOneIsBye, weekOneLine, weekOneRealStart } from '@/lib/game/draftComplete';
import { useWeekOne } from '@/lib/game/useWeekOne';
import type { MarketCalendarSession } from '@/lib/time/marketWeek';
import { picksUntilTurn } from '@/lib/home/draftTurn';
import { readFunctionRefusal, type FunctionRefusal } from '@/lib/functionRefusal';
import { type AskState, NO_ASK, askAnswered, askForTurn, askSent, askWaitMs, nextAskStep } from '@/lib/game/autoPickAsk';
import { ownPickClockQuiet, setForegroundQuiet } from '@/lib/foregroundQuiet';
import { useIsFocused } from '@react-navigation/native';
import { turnState } from '@/lib/game/draftRefusals';
import type { WalkthroughGates } from '@/lib/game/useWalkthrough';
import { TURN_SIGNAL_START, flashSteps, flashTextAtStepStart, nextLastTenBuzz, nextTurnSignal, settleCrossedMidpoint } from '@/lib/game/yourTurn';

export interface DraftRoomProps {
  leagueId: string;
  myUserId: string;
  rounds: number;
  /** leagues.stake_mode / budget_amount / notional_per_slot: the roster strip's
   * caption ("· $2,000 per slot", or "· $1,240 left" in a budget-cap league). */
  stakeMode?: string | null;
  budgetAmount?: number | null;
  notionalPerSlot?: number | null;
  /** The market calendar (LeagueContext): Week 1's real open for the ending. */
  marketCalendar?: MarketCalendarSession[];
  /** The last pick landed: the host keeps the room (its ending) on screen after the server finishes the draft. */
  onEnding?: () => void;
  /** "See your Week 1 matchup", or on a bye "See Week 1's matchups" (`all`: open All matchups). */
  onSeeMatchup?: (opts: { all: boolean }) => void;
  /** What the host's first-visit walkthrough needs to know (plan 2026-12-01): the room has loaded, it is the manager's own turn, a pick is being made. */
  onWalkthroughGates?: (gates: WalkthroughGates) => void;
}

/** The draft room (3c, key screen 4): the clock, the snake board, the pick log,
 * search and the one-tap Draft, and the auto-pick backstop. A legacy SKIP row is
 * a plain row with a dash. Nothing is shown as a pick that the server did not
 * record. */
export function DraftRoom({ leagueId, myUserId, rounds, stakeMode = null, budgetAmount = null, notionalPerSlot = null, marketCalendar = [], onEnding, onSeeMatchup, onWalkthroughGates }: DraftRoomProps) {
  const zone = useDeviceTimeZone(); // times read in the phone zone (plan 2026-11-10-local-time-zone)
  const { colors } = useTheme();
  // The live draft room: a crest reveal never plays here (Design Lead, until Giorgio rules; lib/crests/revealPlacement.ts).
  useRevealSuppression(true);
  const room = useDraftRoom(leagueId);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [refusal, setRefusal] = useState<{ line: string; next: string | null; checking?: boolean } | null>(null);
  const owned = useMemo(() => new Set(Array.from(room.picks.values()).map((p) => p.symbol.toUpperCase())), [room.picks]);

  const m = room.order.length;
  const totalPicks = m * rounds;
  const onClockPick = room.pickCount + 1;
  const onClockManager = m > 0 ? managerAtPick(onClockPick, room.order) : null;
  const isMyTurn = onClockManager === myUserId;
  const round = m > 0 ? Math.floor((onClockPick - 1) / m) + 1 : 0;
  const nameOf = (id: string | null) => (id && room.names[id]?.name) || '';
  const draftDone = m > 0 && room.pickCount >= totalPicks;
  // UX rule 11: no foreground banners while YOUR pick clock runs (the room shows it).
  // Only while the room is ON SCREEN (your-turn spec): tabs stay mounted, so mounted isn't on screen.
  const roomOnScreen = useIsFocused();
  const quiet = ownPickClockQuiet(isMyTurn, room.clock.kind, roomOnScreen);
  // The first-visit walkthrough (the host owns it, beside the bar's "i"): it opens once the room has loaded, NEVER on your own turn (it waits
  // until your pick is in), and never over a pick being made.
  const walkthroughLoaded = room.status === 'ready' && !draftDone;
  const walkthroughBusy = pending || selected !== null;
  useEffect(() => {
    onWalkthroughGates?.({ loaded: walkthroughLoaded, busy: walkthroughBusy, myTurn: isMyTurn });
  }, [onWalkthroughGates, walkthroughLoaded, walkthroughBusy, isMyTurn]);

  // The clock ticks between reads (liveClock): the reading counted down from when it
  // arrived. Display only: the auto-pick ask below keys on the deadline itself (room.autoPickDueAt).
  const [readAt, setReadAt] = useState(() => Date.now());
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const t = Date.now();
    setReadAt(t);
    setNowMs(t);
  }, [room.clock]);
  const ticking = room.clock.kind === 'on_clock' || room.clock.kind === 'last10';
  useEffect(() => {
    if (!ticking) return;
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [ticking]);
  const shownClock = liveClock(room.clock, nowMs - readAt);
  useEffect(() => {
    setForegroundQuiet('own_pick_clock', quiet);
    return () => setForegroundQuiet('own_pick_clock', false);
  }, [quiet]);

  // Your turn, unmissable (lib/game/yourTurn; the Design Lead's spec). The signal keys on
  // the server's reading (room.clock), once per turn; the first reading only records, so a
  // re-opened room doesn't replay it. The haptic and the chime fire whenever the app is in
  // front, through the app-wide alert the foreground push shares (once per league + pick,
  // whichever sees the turn first: lib/game/yourTurnPush); the flash only while the room
  // is on screen, and never with Reduce Motion.
  const { reduced } = useMotion();
  const [appActive, setAppActive] = useState(AppState.currentState === 'active');
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => setAppActive(next === 'active'));
    return () => sub.remove();
  }, []);
  const myTurnPick = room.status === 'ready' && !draftDone && isMyTurn && (room.clock.kind === 'on_clock' || room.clock.kind === 'last10') ? onClockPick : null;
  // When your running clock ends (auto-picking, stalled, a pick recorded), the search goes away
  // with it; a stock left selected must not come back as a stale Draft on your next turn.
  useEffect(() => {
    if (myTurnPick !== null) return;
    setSelected(null);
    setSearch('');
  }, [myTurnPick]);
  const turnSignal = useRef(TURN_SIGNAL_START);
  const flash = useSharedValue(0);
  // 1 while the card's text is on-live (navy on the gold). Set only on the UI thread, in
  // the same frame as the fill (a React state round trip landed ~3 frames late, B-2).
  const ink = useSharedValue(0);
  useEffect(() => () => cancelAnimation(flash), [flash]);
  useEffect(() => {
    if (room.status !== 'ready') return;
    const next = nextTurnSignal(turnSignal.current, { myTurnPick, appActive });
    turnSignal.current = next.state;
    if (!next.fire || myTurnPick === null) return;
    alertYourTurn(yourTurnKey(leagueId, myTurnPick));
    const steps = roomOnScreen ? flashSteps(reduced) : [];
    if (steps.length === 0) return;
    // The text follows the animation itself, on the UI thread: navy as each rise starts (the
    // step before it ends, flashTextAtStepStart), back to rest as each settle crosses the
    // midpoint (the reaction below, B-2), and back to rest when the last step ends regardless.
    const atStart = flashTextAtStepStart(steps);
    ink.value = atStart[0] ? 1 : 0;
    flash.value = 0;
    const [first, ...rest] = steps.map((st, i) => {
      const riseNext = i + 1 < steps.length && atStart[i + 1] === true;
      const last = i === steps.length - 1;
      return withTiming(st.to, { duration: st.ms }, () => {
        'worklet';
        if (riseNext) ink.value = 1;
        if (last) ink.value = 0;
      });
    });
    flash.value = withSequence(first, ...rest);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fires on the turn reading only; focus and Reduce Motion are read at that moment
  }, [myTurnPick, appActive, room.status]);
  const flashStyle = useAnimatedStyle(() => ({ opacity: flash.value }));
  // B-2: rest colours never sit on more than half gold, and navy never on less.
  useAnimatedReaction(
    () => flash.value,
    (level, prev) => {
      if (settleCrossedMidpoint(prev, level)) ink.value = 0;
    },
  );
  // Each card line's colour during the flash (the spec's "text in navy"): on-live while
  // `ink` is 1, its own rest colour otherwise. Applied only on your turn (onTheClock).
  const onLive = colors.onLive;
  const clockRest = shownClock.kind === 'last10' ? colors.loss : colors.text;
  const titleRest = colors.liveText;
  const bodyRest = colors.text;
  const captionRest = colors.text2;
  const clockInk = useAnimatedStyle(() => ({ color: ink.value === 1 ? onLive : clockRest }));
  const titleInk = useAnimatedStyle(() => ({ color: ink.value === 1 ? onLive : titleRest }));
  const bodyInk = useAnimatedStyle(() => ({ color: ink.value === 1 ? onLive : bodyRest }));
  const captionInk = useAnimatedStyle(() => ({ color: ink.value === 1 ? onLive : captionRest }));
  // The last 10 s: one more Warning haptic, once per turn (no sound, no second flash).
  const lastTenBuzzed = useRef<number | null>(null);
  useEffect(() => {
    const r = nextLastTenBuzz(lastTenBuzzed.current, { myTurnPick, secondsLeft: shownClock.secondsLeft, appActive });
    lastTenBuzzed.current = r.buzzedPick;
    if (r.buzz) Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
  }, [myTurnPick, shownClock.secondsLeft, appActive]);

  // UX rule 9: "Checking…" clears once the re-read board arrives (it speaks for itself).
  useEffect(() => {
    setRefusal((cur) => (cur?.checking ? null : cur));
  }, [room.picks]);

  // U-06: the board's roster strip (Home's grid), "1 of 6 · $2,000 per slot" or, in a budget-cap league, what's left.
  const mine = myDraftedSoFar(room.picks, room.order, myUserId);
  const caption = rosterCaption(mine.symbols.length, rounds, { stakeMode, notionalPerSlot, budgetLeft: budgetLeft(effectiveBudgetCap(stakeMode, budgetAmount), mine.prices) });
  // UX rule 10: how far away your next pick is (the snake, from Home's draftTurn).
  const picksAway = m > 0 && myUserId ? picksUntilTurn(room.order, room.pickCount, rounds, myUserId) : -1;

  // The auto-pick ask (lib/game/autoPickAsk; Giorgio, 2026-11-10, "The auto-pick is instant").
  // It fires at the LIVE deadline (the server's deadline on this device's clock), never on the
  // server reading's clock kind (that only changes on a re-read, which only follows a pick) and
  // never with jitter. not_overdue, no answer, or a 5xx asks again; a pick, a turn change, a stall,
  // a price outage or the bound stops it. The ask state changes only when an ask is SENT or
  // ANSWERED, so a re-render that clears the timer never loses it. The server's deadline check
  // and the (league_id, pick_number) index decide; the room only shows what the server recorded,
  // and the sweep cron covers a room nobody has open.
  const autoAsk = useRef<AskState>(NO_ASK);
  const [askTick, setAskTick] = useState(0);
  const [stalledAt, setStalledAt] = useState<number | null>(null);
  const [waitingForPrices, setWaitingForPrices] = useState<number | null>(null);
  const { refresh } = room;
  const askOpen = room.status === 'ready' && m > 0 && !draftDone;
  const dueAt = room.autoPickDueAt;
  useEffect(() => {
    if (!askOpen) return;
    const ask = askForTurn(autoAsk.current, onClockPick);
    autoAsk.current = ask;
    const wait = askWaitMs(ask, dueAt, Date.now());
    if (wait === null) return;
    const pick = onClockPick;
    const t = setTimeout(() => {
      if (autoAsk.current !== ask) return; // answered or moved on since: the re-render re-plans
      autoAsk.current = askSent(ask, Date.now());
      void seamInvoke('validate-and-record-pick', { body: { league_id: leagueId, action: 'auto_pick', pick_number: pick } })
        // readFunctionRefusal: the reason survives a non-2xx too (error.context's body).
        .then(({ data, error }) => readFunctionRefusal(data, error))
        .catch((): FunctionRefusal => ({ transport: true }))
        .then((r) => {
          const step = nextAskStep(r);
          autoAsk.current = askAnswered(autoAsk.current, pick, step, Date.now());
          // A stalled turn (auto-pick found no legal stock) is shown as waiting, never as a pick.
          if (step.kind === 'stalled') setStalledAt(pick);
          // The audit's Rule 8 table: auto-pick is waiting for prices (shown in the clock card).
          setWaitingForPrices((cur) => (step.kind === 'waiting_for_prices' ? pick : cur === pick ? null : cur));
          if (step.kind === 'retry') setAskTick((n) => n + 1);
          else refresh();
        });
    }, wait);
    return () => clearTimeout(t);
  }, [askOpen, onClockPick, dueAt, askTick, leagueId, refresh]);

  // The draft's ending (U-10). The last pick's realtime insert reaches the room
  // before the server's finalize (in that pick's own request) flips draft_status,
  // so the room re-reads after a grace window and, only if the draft is STILL full
  // and not completed, finalizes it itself (S-2: the heal used to hand off to the
  // legacy draft screen). It runs once on its own; Draft complete offers Try again.
  const handedOff = useRef(false);
  const [finishing, setFinishing] = useState(false);
  const [finishFailed, setFinishFailed] = useState(false);
  const finishDraft = async () => {
    setFinishing(true);
    const { data, error } = await seamInvoke('validate-and-record-pick', { body: { league_id: leagueId, action: 'finalize' } });
    const outcome = finalizeHealOutcome(await readFunctionRefusal(data, error));
    setFinishFailed(outcome === 'failed');
    setFinishing(false);
    refresh();
  };
  const stuck = draftDone && room.draftStatus === 'in_progress';
  const [fullSince, setFullSince] = useState<number | null>(null);
  useEffect(() => {
    setFullSince((t) => (stuck ? (t ?? Date.now()) : null));
  }, [stuck]);
  useEffect(() => {
    if (fullSince === null || handedOff.current) return;
    const t = setTimeout(refresh, Math.max(0, fullSince + FINALIZE_GRACE_MS - Date.now()));
    return () => clearTimeout(t);
  }, [fullSince, refresh]);
  useEffect(() => {
    if (stuck && !handedOff.current && shouldHandOffToFinalize(fullSince, Date.now())) {
      handedOff.current = true;
      void finishDraft();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- finishDraft is read at that moment; it runs once per stuck draft
  }, [stuck, fullSince, room.picks]);
  useEffect(() => {
    if (draftDone) onEnding?.();
  }, [draftDone, onEnding]);
  const finished = room.draftStatus === 'completed';
  const weekOne = useWeekOne(leagueId, myUserId, draftDone && finished);
  // The board's category lines (W4, §9C): one batch read, kept per stock; a failed read draws no line.
  const pickedSymbols = useMemo(() => Array.from(room.picks.values()).map((p) => p.symbol), [room.picks]);
  const categories = useSymbolCategories(leagueId, pickedSymbols);
  // At the large text sizes the ring sits over the headline instead of beside it.
  const largeText = useLargeText();
  const { fontScale } = useWindowDimensions();

  const onSelect = (r: ShapedSearchResult) => {
    if (!r.selectable) return;
    setSelected(r.symbol.toUpperCase());
    setSearch(r.symbol.toUpperCase());
    setRefusal(null);
  };

  const draft = async () => {
    if (!selected || !isMyTurn || pending) return;
    setPending(true);
    setRefusal(null);
    const { data, error } = await seamInvoke('validate-and-record-pick', { body: { league_id: leagueId, symbol: selected } });
    setPending(false);
    // readFunctionRefusal: a 2xx { ok:false, reason } AND a non-2xx body (rate_limited 429,
    // not_a_member 403 …, read from error.context) both reach their own line.
    const r = await readFunctionRefusal(data, error);
    if (r.transport || r.reason !== null) {
      // The audit's Rule 8 table (pickRefusalView): a server fault or no answer is
      // "Couldn't confirm your pick. Checking…" and a re-read (U-04: never "can't
      // be made"); a refusal gets its own line, and on your turn the shared next step.
      const v = pickRefusalView(r.transport ? null : r.reason, r.transport ? null : r.status, {
        stock: selected,
        manager: nameOf(onClockManager),
        isMyTurn,
      });
      setRefusal({ line: v.line, next: v.next, checking: v.checking });
      if (v.refresh) room.refresh();
      return;
    }
    // U-09: the clock card's "You took …" line comes from the re-read board (what
    // the server recorded), not from this answer.
    setSelected(null);
    setSearch('');
    room.refresh();
  };

  // The pinned clock (draftClockChip.ts; Giorgio, 2026-11-06, option A). While it is your pick and your clock runs, the search scrolls up
  // to clear the keyboard and takes the clock card off the page; a small clock is pinned at the top while the card's RING is off it.
  // The ring (not the card) is measured, as StandingsTable measures its row: window coordinates per throttled scroll event.
  const fold = useScrollFold();
  const reveal = useScrollReveal();
  const insets = useSafeAreaInsets();
  const ringRef = useRef<View>(null);
  const cardRef = useRef<View>(null);
  const [chipShown, setChipShown] = useState(false);
  const [chipHeight, setChipHeight] = useState(CHIP_MIN_HEIGHT);
  const pinKind = clockCardKind({ isMyTurn, stalled: stalledAt === onClockPick, clockKind: shownClock.kind });
  const pinLabel = pickClockLabel(shownClock);
  // Yours and running, with the card on screen: it ends with your turn, a stall, the auto-pick, leaving the room, and the draft.
  const clockRunning = room.status === 'ready' && !draftDone && roomOnScreen && clockIsYoursAndRunning(pinKind, pinLabel);
  const pinLatest = useRef({ kind: pinKind, label: pinLabel });
  pinLatest.current = { kind: pinKind, label: pinLabel };
  const fadeHeight = topFadeHeight(insets.top);
  useEffect(() => {
    if (!clockRunning || !fold) {
      setChipShown(false);
      return;
    }
    const check = () => {
      const vp = fold.viewport();
      if (!vp || !ringRef.current) return;
      ringRef.current.measureInWindow((_x, y, _w, h) => {
        const { kind, label } = pinLatest.current;
        setChipShown(showClockChip({ kind, clockLabel: label, ringBottom: y + h, viewTop: vp.top, fadeHeight }));
      });
    };
    check();
    const off = fold.subscribe(check);
    return off;
  }, [clockRunning, fold, fadeHeight]);
  // A tap shows the clock: the card scrolls back under the fade and the keyboard goes down. The field keeps its text.
  const showTheClock = () => {
    Keyboard.dismiss();
    reveal?.(cardRef.current, CARD_REVEAL_BELOW);
  };
  usePinned(
    clockRunning ? (
      <DraftClockChip
        visible={chipShown}
        label={pinLabel}
        secondsLeft={shownClock.secondsLeft}
        totalSeconds={room.pickSeconds}
        tone={clockRingTone(shownClock.kind)}
        onPress={showTheClock}
        onHeight={setChipHeight}
      />
    ) : null,
  );

  if (room.status === 'error') {
    return (
      <Card style={styles.card}>
        <Text variant="callout">{DRAFT_ROOM_LOAD_FAILED}</Text>
        <Button label="Try again" variant="secondary" size="sm" onPress={room.refresh} />
      </Card>
    );
  }
  // UX rule 9: loading shows the room's shape; a loaded room with no order draws nothing.
  if (room.status === 'loading') return <DraftRoomSkeleton />;
  if (m === 0) return null; // honest: nothing to draw until the order is read
  if (draftDone) {
    return (
      <DraftComplete
        roster={myRosterPicks(room.picks, room.order, myUserId)}
        caption={keepMoney(keepDots(caption))}
        finished={finished}
        weekLine={weekOneLine(weekOneRealStart(weekOne?.weekStart, marketCalendar), weekOne?.opponentId ? nameOf(weekOne.opponentId) : null, zone, weekOneIsBye(weekOne))}
        bye={weekOneIsBye(weekOne)}
        onSeeMatchup={() => onSeeMatchup?.({ all: weekOneIsBye(weekOne) })}
        finishFailed={finishFailed && !finished}
        finishing={finishing}
        onRetryFinish={() => void finishDraft()}
      />
    );
  }

  const log = Array.from(room.picks.entries()).sort((a, b) => b[0] - a[0]).slice(0, 8);
  const stalled = stalledAt === onClockPick ? turnState({ reason: 'stalled', pickNumber: onClockPick, managerName: nameOf(onClockManager) }) : null;
  const lastMine = mine.symbols.length > 0 ? mine.symbols[mine.symbols.length - 1] : null;
  const lastMineAuto = mine.sources.length > 0 && isAutoPick(mine.sources[mine.sources.length - 1]);
  // Your turn, really yours (not stalled, not the auto-pick running): the screen's one emphasis (G-2).
  const kind = clockCardKind({ isMyTurn, stalled: stalled !== null, clockKind: shownClock.kind });
  const onTheClock = kind === 'yours';
  const clockLabel = pickClockLabel(shownClock);
  const headline = stalled ? (stalled.label ?? '') : shownClock.kind === 'auto_picking' ? 'Auto-picking…' : isMyTurn ? "You're on the clock" : `${nameOf(onClockManager)} is up`;
  // Giorgio, 2026-10-13 (PRODUCT_RULES): on both cards, no snake suffix (", then 12": "I don't
  // like the then blank blank picked twice") and no "60-second picks" ("I don't think it needs
  // that last thing at the bottom"). Everything else stays, the your-next-pick lines included.
  const roundLine = roundPickLine(round, rounds, onClockPick);
  // Waiting for prices: someone else's turn swaps it in for the line about you (turnCardView); your own turn keeps the caption under the card.
  const waitingNow = waitingForPrices === onClockPick && !stalled;
  const turn = turnCardView({ isMyTurn, roundLine, lastMine, lastMineAuto, picksAway, stalled: stalled !== null, waitingForPrices: waitingNow });

  return (
    <View style={styles.stack}>
      {/* The clock card (§9C; the board's Draft room frame). Your turn at rest: the accent
          tint with a 2 pt live edge, the ring running down, "You're on the clock" in liveText.
          The flash is a live layer over the tint, under the text; it never takes a touch.
          Someone else's turn: the plain card, the same ring. B-4: no clock, no ring. */}
      <View ref={cardRef} collapsable={false}>
      <Card style={[styles.card, onTheClock ? { backgroundColor: colors.accentTint } : null]}>
        {onTheClock ? <Animated.View testID="your-turn-flash" pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: colors.live }, flashStyle]} /> : null}
        {/* The 2 pt live edge, drawn over the card's 1 pt rim (a border sat inside it: a double line). */}
        {onTheClock ? <View testID="your-turn-edge" pointerEvents="none" style={[StyleSheet.absoluteFill, styles.yourTurnEdge, { borderColor: colors.live }]} /> : null}
        {stalled?.tag ? <Text variant="tag" color={colors.liveText}>{stalled.tag}</Text> : null}
        <View style={[styles.clockRow, largeText ? styles.clockRowStacked : null]}>
          {clockLabel ? (
            <View ref={ringRef} collapsable={false}>
              <ClockRing
                label={clockLabel}
                secondsLeft={shownClock.secondsLeft}
                totalSeconds={room.pickSeconds}
                tone={clockRingTone(shownClock.kind)}
                textColor={clockRest}
                textAnimatedStyle={onTheClock ? clockInk : undefined}
              />
            </View>
          ) : null}
          {/* Board #call-draft-turn, B: someone else's turn reads round (the small label), headline, then ONE line about you; your own
              turn is as it was. The group is the round, the headline and the clock for VoiceOver; the line about you is its own
              element after it (it keeps its live region, so a pick landing is announced). */}
          <View style={[styles.clockText, largeText ? styles.clockTextStacked : null]}>
            <View style={styles.turnGroup} accessible accessibilityLabel={turnCardLabel(turn, headline, clockLabel)} accessibilityRole={onTheClock ? 'header' : undefined}>
              {turn.tag ? <Text variant="tag" tone="secondary" maxFontSizeMultiplier={CARD_LINE_MAX_SCALE} testID="turn-round-tag">{keepDots(turn.tag)}</Text> : null}
              {onTheClock ? (
                <Text variant="display" numberOfLines={2} style={styles.yourTurnTitle} color={titleRest} animatedStyle={titleInk}>{headline}</Text>
              ) : (
                <Text variant="headline" style={styles.headline}>{headline}</Text>
              )}
              {turn.roundUnder ? <Text variant="callout" maxFontSizeMultiplier={CARD_LINE_MAX_SCALE} style={styles.bold} animatedStyle={onTheClock ? bodyInk : undefined}>{keepDots(turn.roundUnder)}</Text> : null}
            </View>
            {turn.under ? (
              turn.under.mine ? (
                <Text variant="callout" maxFontSizeMultiplier={CARD_LINE_MAX_SCALE} color={colors.youText} style={styles.bold} accessibilityLiveRegion="polite" testID="turn-under-line">{keepDots(turn.under.text)}</Text>
              ) : (
                <Text variant="callout" maxFontSizeMultiplier={CARD_LINE_MAX_SCALE} tone="secondary" testID="turn-under-line">{keepDots(turn.under.text)}</Text>
              )
            ) : null}
          </View>
        </View>
        {waitingNow && isMyTurn ? <Text variant="caption" maxFontSizeMultiplier={CARD_LINE_MAX_SCALE} tone="secondary" animatedStyle={onTheClock ? captionInk : undefined}>{AUTO_PICK_WAITING_FOR_PRICES}</Text> : null}
      </Card>
      </View>

      <DraftBoard
        order={room.order}
        rounds={rounds}
        picks={room.picks}
        onClockPick={onClockPick}
        clock={clockLabel}
        names={room.names}
        myUserId={myUserId}
        categories={categories}
      />

      {/* Only on your RUNNING clock (draftOffered): never while auto-picking or stalled. */}
      {draftOffered(kind) ? (
        <Card style={[styles.card, styles.searchCard]}>
          <SymbolSearchField
            value={search}
            onChangeText={(t) => {
              setSearch(t);
              setSelected(null);
            }}
            onSelect={onSelect}
            selectedSymbol={selected ?? ''}
            ownedSymbols={owned}
            captureAction="type"
            // While your clock runs the field lands below the pinned clock, shown or not (the reveal is what scrolls the card away).
            revealMargin={clockRunning ? chipRevealBelow(chipHeight) : undefined}
          />
          {/* Nothing tappable does nothing: Draft shows once there's a stock to draft (the
              screen's one primary, the accent pill), and waits while the pick is sent. */}
          {selected || pending ? (
            <Button label={pending ? PICK_SENDING : 'Draft'} onPress={draft} disabled={pending} status={pending ? 'loading' : 'idle'} fullWidth />
          ) : null}
          {refusal ? (
            <View accessibilityLiveRegion="polite" style={styles.refusal}>
              <Text variant="callout">{refusal.line}</Text>
              {refusal.next ? <Text variant="caption" tone="secondary">{refusal.next}</Text> : null}
            </View>
          ) : null}
        </Card>
      ) : null}

      {/* Under the search results (board key screen 4). */}
      <TeamSoFarGrid title={YOUR_ROSTER} caption={keepMoney(keepDots(caption))} symbols={mine.symbols} numRounds={rounds} />

      {log.length > 0 ? (
        <Card style={styles.card}>
          <Text variant="tag" tone="secondary">Latest picks</Text>
          {log.map(([pick, p]) => {
            // G-4: your own auto-pick reads "from your queue".
            const row = pickRowView({ symbol: p.symbol, source: p.source }, managerAtPick(pick, room.order) === myUserId);
            // Latest picks at the large text sizes (DL P1, 2026-11-06): two lines, the number and ticker over the
            // label, every part capped at 1.3 (lib/game/pickLogRow.ts). Below the step, the one line as before.
            const twoLine = pickLogLayout(fontScale) === 'two-line';
            const number = <Text variant="caption" tone="secondary" maxFontSizeMultiplier={PICK_LOG_MAX_SCALE} style={styles.logPick}>{pick}</Text>;
            const ticker = <Text variant="ticker" maxFontSizeMultiplier={PICK_LOG_MAX_SCALE} style={twoLine ? undefined : styles.logTicker}>{row.symbolCell}</Text>;
            const who = row.label ? (
              <Text variant="caption" tone="secondary" maxFontSizeMultiplier={PICK_LOG_MAX_SCALE} style={twoLine ? undefined : styles.logWho}>
                {pickLogLabelText(row.label, twoLine ? 'two-line' : 'one-line')}
              </Text>
            ) : null;
            return twoLine ? (
              <View key={pick} style={styles.logRowStacked}>
                {number}
                <View style={styles.logStack}>
                  {ticker}
                  {who}
                </View>
              </View>
            ) : (
              <View key={pick} style={styles.logRow}>
                {number}
                {ticker}
                {who}
              </View>
            );
          })}
        </Card>
      ) : null}

      {/* Never seeded from a failed read (draftQueueRead.ts): the save replaces the whole list. */}
      {room.queue.status === 'ready' ? (
        <QueueEditor leagueId={leagueId} initial={room.queue.queue} onSaved={room.refresh} drafted={owned} />
      ) : null}
      {room.queue.status === 'error' ? (
        <Card style={styles.card}>
          <Text variant="callout">{QUEUE_LOAD_FAILED}</Text>
          <Button label="Try again" variant="secondary" size="sm" onPress={room.refresh} />
        </Card>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // The sp Card has no padding or radius of its own (callers set both; DraftCountdownCard's).
  card: { borderRadius: radius.lg, padding: space[5], gap: space[3] },
  // Your turn at rest: the 2 pt live edge (colour set inline, over the accent tint and the
  // card's rim, at the card's radius); the title at the board's 26/28 in ExtraBold (its 900
  // maps to 800: §9C Type).
  yourTurnEdge: { borderWidth: 2, borderRadius: radius.lg },
  yourTurnTitle: { fontSize: 26, lineHeight: 28, fontFamily: typeFontFamily.extraBold },
  headline: { fontFamily: typeFontFamily.extraBold },
  // The sp Card clips (overflow hidden), which cut the search's dropdown off at the card edge;
  // a search card lets it overflow, above the cards that follow it.
  searchCard: { overflow: 'visible', zIndex: 10 },
  // The board's Body gap: 16 between the room's blocks.
  stack: { gap: space[5] },
  refusal: { gap: space[1] },
  // The ring beside the headline (the board's 14 between them); stacked at large text.
  clockRow: { flexDirection: 'row', alignItems: 'center', gap: space[4] },
  clockRowStacked: { flexDirection: 'column', alignItems: 'flex-start' },
  turnGroup: { gap: space[1] },
  clockText: { flex: 1, gap: space[1], alignSelf: 'stretch', justifyContent: 'center' },
  // Stacked, the block is sized by its text: `flex: 1` in a column grew it into an empty gap (XL capture).
  clockTextStacked: { flex: 0 },
  bold: { fontFamily: typeFontFamily.bold },
  logRow: { flexDirection: 'row', alignItems: 'center', gap: space[3], minHeight: 32 },
  // Two lines (large text): the number beside the ticker's line, the label under the ticker.
  logRowStacked: { flexDirection: 'row', alignItems: 'baseline', gap: space[3], minHeight: 32 },
  logStack: { flex: 1 },
  logPick: { minWidth: 24, textAlign: 'right', fontVariant: ['tabular-nums'] },
  // Holds a five-letter ticker (GOOGL at 16/800) so the labels line up.
  logTicker: { minWidth: 64 },
  logWho: { flex: 1 },
});

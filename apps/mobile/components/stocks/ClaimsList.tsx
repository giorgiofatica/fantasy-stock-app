/* eslint-disable @typescript-eslint/no-use-before-define -- RN styles-at-bottom idiom: `styles` is declared below and only referenced inside the render, which runs after module init, so there is no TDZ. See CLAUDE.md ("ESLint (mobile)"). */
/**
 * ClaimsList: the Stocks tab's third view (boards #call-stocks-tab-lists section 5, #call-claims-order A).
 *
 * "You're 3rd of 6 in the waiver order" (a tap shows the whole order), then PENDING: your claims in YOUR order, 1 to 5, each "Buy X",
 * what pays and when it fills. With TWO OR MORE claims, a grip at the right: drag it, or press and hold anywhere on the row; the
 * numbers follow the row, and one write sets the whole order on the drop (lib/claims/claimsStore.ts). VoiceOver gets "Move up" and
 * "Move down". Only your own claims are ever here.
 *
 * NO CANCEL BUTTON (board #call-claims-swipe, Giorgio 2026-12-09, build 18): swipe a row left and a red block with a trash mark and
 * "Delete" follows it out; a tap on the block, or a full swipe, removes the claim at once, the rows below close up and renumber. No
 * undo. The first time a claim is here the row peeks once, showing the block as the swipe will (remembered on the phone), with no hint line. A locked claim does not move.
 * VoiceOver: "Delete" beside "Move up" / "Move down". The rules are pure, in lib/claims/claimRow.ts. A delete or a reorder refused
 * because that day's run has started brings the row back and shows the refusal in the panel.
 *
 * AFTER THE RUN a claim that did not fill is simply no longer here: no card, no line, no reason (Giorgio, 2026-11-23). What filled is in
 * League › Activity and the Claims report.
 */
import { useDeviceTimeZone } from '@/lib/time/useDeviceTimeZone';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import ReanimatedSwipeable, { type SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable';
import Animated, {
  Easing,
  ReduceMotion,
  runOnJS,
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withDelay,
  withSequence,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Haptics from 'expo-haptics';

import { LoadFailure } from '@/components/money/LoadFailure';
import { Skeleton } from '@/components/Skeleton';
import { Icon } from '@/components/sp/Icon';
import { Sheet } from '@/components/sp/Sheet';
import { Text } from '@/components/sp/Text';
import { TickerBadge } from '@/components/sp/gn/TickerBadge';
import { useTheme } from '@/components/sp/ThemeProvider';
import { WarnPanel } from '@/components/sp/WarnPanel';
import { WaiverOrderSheetBody } from '@/components/stocks/WaiverOrderSheetBody';
import { motion, radius, space } from '@/constants/tokens';
import { useMotion } from '@/components/sp/motion';
import { CLAIM_COPY } from '@/lib/claims/copy';
import { claimLocked, dragTarget, fillLabel, moveItem, myWaiverPlace, type PendingClaim } from '@/lib/claims/claims';
import {
  afterDelete,
  canSwipeDelete,
  deleteBlockWidth,
  deleteGroupTopPad,
  DELETE_OPEN_WIDTH,
  isFullSwipe,
  PEEK_SEEN_KEY,
  PEEK_WIDTH,
  rowActions,
  rowNumbers,
  peekRowIndex, shouldPeek,
  showGrip,
  type RowAction,
} from '@/lib/claims/claimRow';
import { serverNow } from '@/lib/market/marketWatch';
import type { ClaimRows } from '@/lib/claims/useClaimRows';
import { useWaiverOrder } from '@/lib/claims/useClaims';
import { useLeagueContext } from '@/lib/LeagueContext';
import { useSession } from '@/lib/SessionProvider';
import { keepDots, keepTime } from '@/lib/game/keepDots';
import { SEAM_ON } from '@/lib/game/devSeam';
import { SEAM_ME } from '@/lib/game/seamTables';
import { SEAM_CLAIM_HOLD_SLOW, SEAM_CLAIM_LOCKED_ROW, SEAM_CLAIM_PEEK_RESET } from '@/lib/game/seamCalls';
import { ordinal } from '@/lib/home/ordinal';
import { COPY } from '@/lib/money/moneyCopy';
import { ROW_TEXT_MAX_SCALE } from '@/lib/stocks/stocksList';

const EMPTY_TEXT_MAX_SCALE = 1.6;
/** How long a finger holds a row before it lifts. */
// The `holdslow` capture knob (seam only) lengthens it, so a stalled simulator touch is still a swipe, not a lift.
const HOLD_MS = SEAM_CLAIM_HOLD_SLOW ? 1500 : 250;
/**
 * Sideways travel at which the swipe takes the touch and the lift gives up. gesture-handler's swipe activates at this travel and, on iOS,
 * zeroes the pan's translation there (RNPanHandler.m: `setTranslation:0` on custom-criteria activation), so the row trails the finger by
 * exactly this much (its default, 10 pt, plus the step that crossed it). Kept small so the row stays under the thumb; kept above a
 * vertical scroll's own sideways drift (a few pt) so the swipe does not steal a scroll.
 */
const SWIPE_TAKES_OVER_PT = 5;
const HOLD_ONLY_DISTANCE = 10_000;

export function ClaimsList({ leagueId, rows, reads }: { leagueId: string | null; rows: ClaimRows; reads: number }) {
  const zone = useDeviceTimeZone(); // times read in the phone zone (plan 2026-11-10-local-time-zone)
  const { state, reload, cancel, reorder } = rows.claims;
  const { colors } = useTheme();
  const { user } = useSession();
  const { activeLeague, marketCalendar, market } = useLeagueContext();
  const order = useWaiverOrder(leagueId, reads);
  const mine = myWaiverPlace(order, SEAM_ON ? SEAM_ME : (user?.id ?? null));
  const [showOrder, setShowOrder] = useState(false);
  const budgetLeague = activeLeague?.stake_mode === 'budget_cap';
  // Once the run's open has passed the server refuses a cancel and a reorder: the drag and the swipe are not offered then (plan point 13).
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 15_000);
    return () => clearInterval(id);
  }, []);

  if (state.status === 'failed') return <LoadFailure title={COPY.stockSearchLoadTitle} message={COPY.loadRetryMessage} onRetry={reload} />;
  const loading = state.status !== 'ready';
  return (
    <View style={styles.body}>
      {mine ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${CLAIM_COPY.waiverRowBefore}${ordinal(mine.place)}${CLAIM_COPY.waiverRowAfter(mine.total)}`}
          onPress={() => setShowOrder(true)}
          style={[styles.position, { backgroundColor: colors.surface, borderColor: colors.rim }]}
          testID="claims-waiver-row"
        >
          <Text variant="callout" maxFontSizeMultiplier={ROW_TEXT_MAX_SCALE} style={styles.grow}>
            {CLAIM_COPY.waiverRowBefore}
            <Text variant="callout" maxFontSizeMultiplier={ROW_TEXT_MAX_SCALE} style={styles.extraBold}>{ordinal(mine.place)}</Text>
            {CLAIM_COPY.waiverRowAfter(mine.total)}
          </Text>
          <Icon name="chevronRight" size="callout" tone="text2" />
        </Pressable>
      ) : null}

      {state.notice ? <WarnPanel text={state.notice} /> : null}

      {loading ? (
        <View accessible accessibilityLabel="Loading" accessibilityState={{ busy: true }} testID="claims-skeleton" style={styles.skeletons}>
          {[0, 1, 2].map((i) => <Skeleton key={i} height={56} borderRadius={12} />)}
        </View>
      ) : state.claims.length === 0 ? (
        <View style={styles.empty} testID="claims-empty">
          <Text variant="headline" maxFontSizeMultiplier={EMPTY_TEXT_MAX_SCALE} style={[styles.center, styles.extraBold]}>{CLAIM_COPY.noClaimsPending}</Text>
        </View>
      ) : (
        <View>
          <Text variant="caption" tone="secondary" maxFontSizeMultiplier={ROW_TEXT_MAX_SCALE} style={styles.label} accessibilityRole="header">{CLAIM_COPY.pendingLabel}</Text>
          <DragList
            claims={state.claims}
            busy={state.busy}
            // The capture seam's `lockedrow` knob shows the first claim as locked (SEAM_ON only; false in a release build).
            lockedOf={(c) => (SEAM_CLAIM_LOCKED_ROW && c.symbol === state.claims[0]?.symbol) || claimLocked(c, marketCalendar, serverNow(market, now), rows.market)}
            subFor={(c) => {
              // A claim with no drop (an open spot, a free slot, an Equal stakes freed slot) says only when it fills; in a budget league its pay is the budget.
              const fund = c.sellSymbol ? CLAIM_COPY.sellingLine(c.sellSymbol) : budgetLeague ? CLAIM_COPY.fromBudget : null;
              const when = fillLabel(c.runDate, marketCalendar, rows.market, zone);
              return [fund, when ? CLAIM_COPY.fillsShort(when) : null].filter(Boolean).join(' · ');
            }}
            onReorder={(symbols) => void reorder(symbols)}
            onDelete={cancel}
          />
        </View>
      )}

      <Sheet visible={showOrder} onClose={() => setShowOrder(false)}>
        <WaiverOrderSheetBody order={order ?? []} onClose={() => setShowOrder(false)} />
      </Sheet>
    </View>
  );
}

/**
 * The rows, dragged in place: their order in the view never changes during a drag (re-parenting a view can drop its gesture), each one
 * is moved by a transform instead, and the numbers follow where it will land. The drop writes the whole order once.
 *
 * A delete (the swipe's red block, a full swipe, or VoiceOver's "Delete") hides the row at once: it slides out, the rows below close up
 * and renumber, and the cancel goes to the server. Taken: the store drops the claim and the row is gone. Refused or failed: the row
 * comes back, and the store's notice above the list says why (claimsStore.cancel; refusals.ts).
 */
function DragList({
  claims,
  busy,
  lockedOf,
  subFor,
  onReorder,
  onDelete,
}: {
  claims: PendingClaim[];
  busy: boolean;
  lockedOf: (c: PendingClaim) => boolean;
  subFor: (c: PendingClaim) => string;
  onReorder: (symbols: string[]) => void;
  onDelete: (symbol: string) => Promise<boolean | null>;
}) {
  const [drag, setDrag] = useState<{ symbol: string; dy: number } | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const heights = useRef(new Map<string, number>());
  const symbols = claims.map((c) => c.symbol);
  const heightList = symbols.map((s) => heights.current.get(s) ?? 0);
  const from = drag ? symbols.indexOf(drag.symbol) : -1;
  const to = from >= 0 && drag ? dragTarget(from, drag.dy, heightList) : -1;
  const preview = from >= 0 ? moveItem(symbols, from, to) : symbols;
  const numbers = rowNumbers(preview, removing);
  const { reduced } = useMotion();
  const [peekSeen, markPeekSeen] = usePeekSeen();
  const peekAt = peekRowIndex(claims.map(lockedOf));
  const peekSymbol = shouldPeek(peekSeen, claims.length, peekAt < 0, reduced) ? claims[peekAt].symbol : null;

  // The gesture callbacks are created once per row and read the latest list through this ref.
  const latest = useRef({ symbols, heightList, onReorder });
  latest.current = { symbols, heightList, onReorder };
  // One row open at a time: opening another, or lifting one to drag, closes the one that was open.
  const openRow = useRef<{ symbol: string; close: () => void } | null>(null);
  const closeOpen = (except?: string) => {
    if (openRow.current && openRow.current.symbol !== except) openRow.current.close();
    if (openRow.current?.symbol !== except) openRow.current = null;
  };

  const move = (symbol: string, by: number) => {
    const at = symbols.indexOf(symbol);
    if (busy || removing || at < 0 || at + by < 0 || at + by >= symbols.length) return;
    onReorder(moveItem(symbols, at, at + by));
  };
  const remove = (symbol: string) => {
    if (busy || removing) return;
    setRemoving(symbol);
    void onDelete(symbol).then(
      (result) => {
        // Taken: the store has already dropped the claim, so the row unmounts. Anything else: the row comes back.
        if (afterDelete(result) === 'restore') setRemoving(null);
      },
      () => setRemoving(null),
    );
  };
  // The store dropped the claim (taken): nothing is being removed any more.
  useEffect(() => {
    if (removing && !symbols.includes(removing)) setRemoving(null);
  }, [removing, symbols]);

  return (
    <View>
      {claims.map((c, i) => {
        const lifted = drag?.symbol === c.symbol;
        const locked = lockedOf(c);
        let shift = 0;
        if (from >= 0 && !lifted) {
          if (i > from && i <= to) shift = -(heightList[from] ?? 0);
          else if (i < from && i >= to) shift = heightList[from] ?? 0;
        }
        return (
          <ClaimRow
            key={c.symbol}
            claim={c}
            number={numbers.get(c.symbol) ?? i + 1}
            sub={subFor(c)}
            lifted={lifted}
            offset={lifted && drag ? drag.dy : shift}
            busy={busy || removing !== null}
            locked={locked}
            grip={showGrip(claims.length, locked)}
            actions={rowActions(claims.length, locked)}
            removing={removing === c.symbol}
            peek={peekSymbol === c.symbol}
            onPeeked={markPeekSeen}
            onHeight={(h) => heights.current.set(c.symbol, h)}
            onSwipeOpen={(close) => {
              closeOpen(c.symbol);
              openRow.current = { symbol: c.symbol, close };
            }}
            onLift={() => {
              closeOpen();
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
              setDrag({ symbol: c.symbol, dy: 0 });
            }}
            onMove={(dy) => setDrag({ symbol: c.symbol, dy })}
            onDrop={(dy) => {
              const now = latest.current;
              const start = now.symbols.indexOf(c.symbol);
              setDrag(null);
              if (start < 0) return;
              const end = dragTarget(start, dy, now.heightList);
              if (end !== start) now.onReorder(moveItem(now.symbols, start, end));
            }}
            onCancelDrag={() => setDrag(null)}
            onMoveUp={() => move(c.symbol, -1)}
            onMoveDown={() => move(c.symbol, 1)}
            onDelete={() => remove(c.symbol)}
          />
        );
      })}
    </View>
  );
}

// ── The one-time peek, remembered on the phone ───────────────────────────────────────

/** The stored flag, read once per app session: null until read (the peek never plays on a guess). */
let peekSeenCache: boolean | null = null;
// The `peekreset` capture knob: forget the stored flag once at launch, so the peek plays once for a recording.
if (SEAM_CLAIM_PEEK_RESET) AsyncStorage.removeItem(PEEK_SEEN_KEY).catch(() => {});

function usePeekSeen(): [boolean | null, () => void] {
  const [seen, setSeen] = useState<boolean | null>(peekSeenCache);
  useEffect(() => {
    if (peekSeenCache !== null) return;
    let live = true;
    AsyncStorage.getItem(PEEK_SEEN_KEY).then(
      (v) => {
        peekSeenCache = v !== null;
        if (live) setSeen(peekSeenCache);
      },
      // An unreadable flag reads as seen: a missed hint is better than one that plays on every visit.
      () => {
        peekSeenCache = true;
        if (live) setSeen(true);
      },
    );
    return () => {
      live = false;
    };
  }, []);
  const mark = useCallback(() => {
    peekSeenCache = true;
    setSeen(true);
    AsyncStorage.setItem(PEEK_SEEN_KEY, '1').catch(() => {});
  }, []);
  return [seen, mark];
}

interface DragCallbacks {
  onLift: () => void;
  onMove: (dy: number) => void;
  onDrop: (dy: number) => void;
  onCancelDrag: () => void;
}

/** A pan that runs on the JS thread. `holdMs`: press and hold before it lifts (the row); 0 lifts on the first movement (the grip). */
function dragGesture(holdMs: number, enabled: boolean, cb: { current: DragCallbacks }) {
  // Only a gesture that LIFTED the row may drop it back: the row's and the grip's pans are nested, so when one takes the touch the
  // other is cancelled, and that cancel must not end the drag the first one is running.
  let started = false;
  let pan = Gesture.Pan()
    .runOnJS(true)
    .enabled(enabled)
    .onStart(() => {
      started = true;
      cb.current.onLift();
    })
    .onUpdate((e) => cb.current.onMove(e.translationY))
    .onEnd((e) => cb.current.onDrop(e.translationY))
    .onFinalize((_e, success) => {
      if (started && !success) cb.current.onCancelDrag();
      started = false;
    });
  // The press-and-hold: a sideways move belongs to the row's swipe (it activates at the same distance), never to a lift, so a slow swipe
  // that lingers past the hold time is still a swipe. (The grip is a handle, not a row: it lifts at once, whichever way it is dragged.)
  // iOS only keeps a pan waiting for its hold when some activation criterion is set (without one, UIKit's own pan begins after ~10 pt and
  // the lift would not wait). A distance no finger reaches is that criterion: the hold alone lifts.
  pan = holdMs > 0
    ? pan.activateAfterLongPress(holdMs).minDistance(HOLD_ONLY_DISTANCE).failOffsetX([-SWIPE_TAKES_OVER_PT, SWIPE_TAKES_OVER_PT])
    : pan.minDistance(0);
  return pan;
}

// ── The row ───────────────────────────────────────────────────────────────────

/** The slide out on a delete, then the close-up (the board: "the rows below close up over 250 ms"). */
const SLIDE_OUT_MS = 200;
const CLOSE_UP_MS = 250;
/** The peek: out to 64 pt, a held beat, and back on the system spring (the board's loop: 0.38 s out, 0.32 s held). */
const PEEK_DELAY_MS = 450;
const PEEK_OUT_MS = 380;
const PEEK_HOLD_MS = 320;
/** "Delete" is capped at 1.3x (the board: 12 pt semibold, capped 1.3x); the trash mark is a fixed 22 pt. */
const DELETE_TEXT_MAX_SCALE = 1.3;
const TRASH_PT = 22;
/** An unconstrained maxHeight: the row at rest is its own height. */
const NO_MAX = 100000;
/** The system-feel spring the swipe itself settles with (gesture-handler's own), reused for the peek's return. */
const SETTLE_SPRING = { mass: 2, damping: 1000, stiffness: 700, overshootClamping: true, reduceMotion: ReduceMotion.System } as const;

function ClaimRow({
  claim,
  number,
  sub,
  lifted,
  offset,
  busy,
  locked,
  grip,
  actions,
  removing,
  peek,
  onPeeked,
  onHeight,
  onSwipeOpen,
  onMoveUp,
  onMoveDown,
  onDelete,
  ...callbacks
}: {
  claim: PendingClaim;
  number: number;
  sub: string;
  lifted: boolean;
  offset: number;
  busy: boolean;
  /** That day's run has started: no swipe, no drag. */
  locked: boolean;
  /** The grip and the press-and-hold drag (two or more claims, not locked). */
  grip: boolean;
  actions: RowAction[];
  /** This row's delete is in flight: slid out and closed up until the server answers. */
  removing: boolean;
  /** Play the one-time peek now. */
  peek: boolean;
  onPeeked: () => void;
  onHeight: (h: number) => void;
  onSwipeOpen: (close: () => void) => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onDelete: () => void;
} & DragCallbacks) {
  const { colors, elevation } = useTheme();
  const cb = useRef<DragCallbacks>(callbacks);
  cb.current = callbacks;
  const hold = useMemo(() => dragGesture(HOLD_MS, grip && !busy, cb), [grip, busy]);
  const gripPan = useMemo(() => dragGesture(0, grip && !busy, cb), [grip, busy]);
  const swipeOn = canSwipeDelete(locked, busy);
  const title = CLAIM_COPY.pendingTitle(claim.symbol);

  const swipe = useRef<SwipeableMethods>(null);
  const rowWidth = useSharedValue(0);
  const rowHeight = useSharedValue(0);
  /** The peek's own slide (the swipe's translation stays at rest during it). */
  const peekX = useSharedValue(0);
  /** 0..1: a delete slides the row the rest of the way out. */
  const slideOut = useSharedValue(0);
  /** 0..1: the row's height closing up. */
  const closeUp = useSharedValue(0);
  /** Past half the row: releasing now deletes. Set from the UI thread, read when the swipe releases. */
  const armed = useRef(false);
  const deleteRef = useRef(onDelete);
  deleteRef.current = onDelete;

  // A delete in flight: slide out, then close up. Refused (the parent clears `removing` with the row still here): open back up, slide in, shut.
  const wasRemoving = useRef(false);
  useEffect(() => {
    if (removing) {
      wasRemoving.current = true;
      slideOut.value = withTiming(1, { duration: SLIDE_OUT_MS, easing: Easing.bezier(...motion.ease.exit), reduceMotion: ReduceMotion.System });
      closeUp.value = withDelay(SLIDE_OUT_MS - 40, withTiming(1, { duration: CLOSE_UP_MS, easing: Easing.bezier(...motion.ease.settle), reduceMotion: ReduceMotion.System }));
    } else if (wasRemoving.current) {
      wasRemoving.current = false;
      closeUp.value = withTiming(0, { duration: CLOSE_UP_MS, easing: Easing.bezier(...motion.ease.settle), reduceMotion: ReduceMotion.System });
      slideOut.value = withDelay(CLOSE_UP_MS - 80, withTiming(0, { duration: SLIDE_OUT_MS + 40, easing: Easing.bezier(...motion.ease.settle), reduceMotion: ReduceMotion.System }));
      swipe.current?.close();
    }
  }, [removing, slideOut, closeUp]);

  // The one-time peek: out to 64 pt and back on the spring, once the row has a width. Marked seen as it starts, so it never plays twice.
  const [measured, setMeasured] = useState(false);
  useEffect(() => {
    if (!peek || !measured) return;
    onPeeked();
    peekX.value = withDelay(
      PEEK_DELAY_MS,
      withSequence(
        withTiming(-PEEK_WIDTH, { duration: PEEK_OUT_MS, easing: Easing.bezier(0.3, 0.7, 0.2, 1), reduceMotion: ReduceMotion.System }),
        withDelay(PEEK_HOLD_MS, withSpring(0, SETTLE_SPRING)),
      ),
    );
  }, [peek, measured, onPeeked, peekX]);

  const closeUpStyle = useAnimatedStyle(() => ({
    maxHeight: closeUp.value === 0 ? NO_MAX : rowHeight.value * (1 - closeUp.value),
  }));
  const contentStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: peekX.value - slideOut.value * rowWidth.value }],
  }));
  const peekWidth = useDerivedValue(() => deleteBlockWidth(peekX.value, 0, rowWidth.value));

  const onArm = useCallback((now: boolean) => {
    armed.current = now;
    if (now) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  }, []);

  return (
    <View
      onLayout={(e) => onHeight(e.nativeEvent.layout.height)}
      style={[{ transform: [{ translateY: offset }] }, lifted ? styles.liftedWrap : null]}
    >
      <Animated.View
        onLayout={(e) => {
          rowWidth.value = e.nativeEvent.layout.width;
          if (!measured && e.nativeEvent.layout.width > 0) setMeasured(true);
        }}
        style={[styles.clip, { borderBottomColor: lifted ? 'transparent' : colors.border }, lifted ? styles.unclipped : null, closeUpStyle]}
      >
        {/* The peek's block, behind the swipe (whose own actions stay hidden while its translation is at rest). */}
        <DeleteBlock width={peekWidth} rowWidth={rowWidth} />
        <View onLayout={(e) => (rowHeight.value = e.nativeEvent.layout.height)}>
          <ReanimatedSwipeable
            ref={swipe}
            enabled={swipeOn}
            friction={1}
            dragOffsetFromLeftEdge={SWIPE_TAKES_OVER_PT}
            dragOffsetFromRightEdge={SWIPE_TAKES_OVER_PT}
            overshootRight
            rightThreshold={DELETE_OPEN_WIDTH / 2}
            containerStyle={lifted ? styles.unclipped : null}
            renderRightActions={(_progress, translation) => (
              <SwipeActions translation={translation} slideOut={slideOut} rowWidth={rowWidth} onArm={onArm} onPress={() => deleteRef.current()} />
            )}
            onSwipeableOpenStartDrag={() => onSwipeOpen(() => swipe.current?.close())}
            onSwipeableWillOpen={() => {
              // Released past half the row: a full swipe deletes, as a tap on the block does.
              if (armed.current) deleteRef.current();
            }}
            testID={`claim-swipe-${claim.symbol}`}
          >
            <Animated.View style={[{ backgroundColor: colors.moneyBg }, contentStyle]}>
              <GestureDetector gesture={hold}>
                <View style={[styles.row, lifted ? [styles.lifted, { backgroundColor: colors.surface, borderColor: colors.rim }, elevation.sheet] : null]} testID={`claim-row-${claim.symbol}`}>
                  <View
                    style={styles.main}
                    accessible
                    accessibilityLabel={`${number}, ${title}, ${sub}`}
                    accessibilityActions={actions.map((name) => ({ name, label: name === 'delete' ? CLAIM_COPY.delete : name === 'moveUp' ? CLAIM_COPY.moveUp : CLAIM_COPY.moveDown }))}
                    onAccessibilityAction={(e) => {
                      if (e.nativeEvent.actionName === 'delete') onDelete();
                      else if (e.nativeEvent.actionName === 'moveUp') onMoveUp();
                      else if (e.nativeEvent.actionName === 'moveDown') onMoveDown();
                    }}
                  >
                    <Text variant="callout" tone="secondary" maxFontSizeMultiplier={ROW_TEXT_MAX_SCALE} style={styles.number}>{number}</Text>
                    <TickerBadge symbol={claim.symbol} />
                    <View style={styles.lead}>
                      <Text variant="callout" maxFontSizeMultiplier={ROW_TEXT_MAX_SCALE} style={styles.extraBold}>{title}</Text>
                      <Text variant="caption" tone="secondary" maxFontSizeMultiplier={ROW_TEXT_MAX_SCALE}>{keepDots(keepTime(sub))}</Text>
                    </View>
                  </View>
                  {/* The grip drags at once; VoiceOver reorders through the row's actions instead. Only with two or more claims. */}
                  {grip ? (
                    <GestureDetector gesture={gripPan}>
                      <View style={styles.grip} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" testID={`claim-grip-${claim.symbol}`}>
                        <Icon name="grip" size="body" tone="text2" />
                      </View>
                    </GestureDetector>
                  ) : null}
                </View>
              </GestureDetector>
            </Animated.View>
          </ReanimatedSwipeable>
        </View>
      </Animated.View>
    </View>
  );
}

/**
 * What the swipe uncovers. The spacer gives gesture-handler the 88 pt it settles open at; the red block is drawn over the whole row
 * and placed by transform so exactly the part the row has moved off shows (no per-frame layout). `onArm` reports crossing half the
 * row, with one light haptic on the way past.
 */
function SwipeActions({
  translation,
  slideOut,
  rowWidth,
  onArm,
  onPress,
}: {
  translation: SharedValue<number>;
  slideOut: SharedValue<number>;
  rowWidth: SharedValue<number>;
  onArm: (armed: boolean) => void;
  onPress: () => void;
}) {
  const width = useDerivedValue(() => deleteBlockWidth(translation.value, slideOut.value, rowWidth.value));
  useAnimatedReaction(
    () => isFullSwipe(translation.value, rowWidth.value),
    (now, before) => {
      if (before !== null && now !== before) runOnJS(onArm)(now);
    },
  );
  return (
    <>
      <View style={styles.openSpacer} pointerEvents="none" />
      <DeleteBlock width={width} rowWidth={rowWidth} onPress={onPress} />
    </>
  );
}

/**
 * The red block: the trash mark over "Delete" as ONE group, centred both ways in the part showing, at every width (his condition).
 * The one-time peek draws the same block at 64 pt, so it previews exactly what the swipe uncovers (the build note's "No words" means no hint line).
 */
function DeleteBlock({ width, rowWidth, onPress }: { width: SharedValue<number>; rowWidth: SharedValue<number>; onPress?: () => void }) {
  const { colors } = useTheme();
  const { fontScale } = useWindowDimensions();
  const blockStyle = useAnimatedStyle(() => ({
    opacity: rowWidth.value > 0 && width.value > 0 ? 1 : 0,
    transform: [{ translateX: rowWidth.value - width.value }],
  }));
  // The block's own centre sits half a row right of the showing part's centre: the group moves back by the difference.
  const groupStyle = useAnimatedStyle(() => ({ transform: [{ translateX: (width.value - rowWidth.value) / 2 }] }));
  return (
    <Animated.View style={[styles.block, { backgroundColor: colors.lossFill }, blockStyle]} pointerEvents={onPress ? 'box-none' : 'none'}>
      <Pressable
        onPress={onPress}
        disabled={!onPress}
        style={styles.blockPress}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        testID={onPress ? 'claim-delete' : undefined}
      >
        <Animated.View style={[styles.group, { paddingTop: deleteGroupTopPad(fontScale, DELETE_TEXT_MAX_SCALE) }, groupStyle]}>
          <Icon name="trash" size="body" pt={TRASH_PT} tone="onYou" />
          <Text variant="caption" color={colors.onYou} maxFontSizeMultiplier={DELETE_TEXT_MAX_SCALE} numberOfLines={1} style={styles.semibold}>{CLAIM_COPY.delete}</Text>
        </Animated.View>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  body: { gap: space[4] },
  position: { flexDirection: 'row', alignItems: 'center', gap: space[3], minHeight: 48, paddingVertical: space[4], paddingHorizontal: 14, borderRadius: radius.lg, borderWidth: 1 },
  grow: { flex: 1 },
  label: { fontWeight: '800', letterSpacing: 1, paddingBottom: space[2] },
  skeletons: { gap: space[3] },
  empty: { paddingVertical: space[9], alignItems: 'center' },
  // The row's divider sits on the clip, so the red block's top and bottom meet the dividers.
  clip: { overflow: 'hidden', borderBottomWidth: StyleSheet.hairlineWidth },
  unclipped: { overflow: 'visible' },
  row: { flexDirection: 'row', alignItems: 'center', gap: space[3], minHeight: 56, paddingVertical: space[3] },
  liftedWrap: { zIndex: 2 },
  lifted: { borderRadius: radius.lg, borderWidth: 1, paddingHorizontal: space[3], marginHorizontal: -space[3] },
  main: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: space[3] },
  number: { minWidth: 16, textAlign: 'center', fontWeight: '700', fontVariant: ['tabular-nums'] },
  lead: { flex: 1, minWidth: 0, gap: space[1] },
  grip: { width: 40, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  openSpacer: { width: DELETE_OPEN_WIDTH },
  block: { ...StyleSheet.absoluteFillObject },
  blockPress: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  // A fixed width, so the word never re-wraps while the block grows: it is clipped, not reflowed.
  group: { width: DELETE_OPEN_WIDTH, alignItems: 'center', gap: space[1] },
  semibold: { fontWeight: '600', textAlign: 'center' },
  extraBold: { fontWeight: '800' },
  center: { textAlign: 'center' },
});

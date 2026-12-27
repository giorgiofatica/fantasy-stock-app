/* eslint-disable @typescript-eslint/no-use-before-define -- RN styles-at-bottom idiom: `styles` is declared below and only referenced inside the render, which runs after module init, so there is no TDZ. See CLAUDE.md ("ESLint (mobile)"). */
/**
 * ClaimsList: the Stocks tab's third view (boards #call-stocks-tab-lists section 5, #call-claims-order A).
 *
 * A card of two rows, "Fills" with the time and "Waiver order" with "3rd of 6" (a tap shows the whole order), then your claims in
 * YOUR order, 1 to 5, each "Buy X" over "Sell Y". The time is said once, on the card; only when the claims' run dates differ does each
 * row show its own (lean screens, 2026-12-12: no "PENDING", no grey line). With TWO OR MORE claims, a grip at the right: drag it, or press and hold anywhere on the row; the
 * numbers follow the row, and one write sets the whole order on the drop (lib/claims/claimsStore.ts). VoiceOver gets "Move up" and
 * "Move down". Only your own claims are ever here.
 *
 * NO CANCEL BUTTON (board #call-claims-swipe, Giorgio 2026-12-09, build 18): swipe a row left and a red block with a trash mark and
 * "Delete" follows it out; a tap on the block, or a full swipe, removes the claim at once, the rows below close up and renumber. No
 * undo. A locked claim does not move.
 * VoiceOver: "Delete" beside "Move up" / "Move down". The rules are pure, in lib/claims/claimRow.ts. A delete or a reorder refused
 * because that day's run has started brings the row back and shows the refusal in the panel.
 *
 * AFTER THE RUN a claim that did not fill is simply no longer here: no card, no line, no reason (Giorgio, 2026-11-23). What filled is in
 * League › Activity and the Claims report.
 */
import { useDeviceTimeZone } from '@/lib/time/useDeviceTimeZone';
import { useLargeText } from '@/components/sp/useLargeText';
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
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';
import { useFocusEffect } from 'expo-router';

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
import { CLAIM_COPY, keepClaimsProcessing } from '@/lib/claims/copy';
import { liftHandlers, listTouchBegan, newLiftGuard, type LiftGuard, type LiftSource } from '@/lib/claims/liftGuard';
import { claimLocked, claimRowSpoken, claimRunTimes, dragTarget, fillLabel, moveItem, myWaiverPlace, rowRunTime, waiverCard, type PendingClaim } from '@/lib/claims/claims';
import {
  afterDelete,
  canSwipeDelete,
  deleteBlockWidth,
  deleteGroupTopPad,
  DELETE_OPEN_WIDTH,
  isFullSwipe,
  rowActions,
  rowNumbers,
  showGrip,
  type RowAction,
} from '@/lib/claims/claimRow';
import type { ClaimRows } from '@/lib/claims/useClaimRows';
import { claimsStore, useWaiverOrder } from '@/lib/claims/useClaims';
import { useLeagueContext } from '@/lib/LeagueContext';
import { useSession } from '@/lib/SessionProvider';
import { keepTime } from '@/lib/game/keepDots';
import { SEAM_ON } from '@/lib/game/devSeam';
import { SEAM_ME } from '@/lib/game/seamTables';
import { SEAM_CLAIM_HOLD_SLOW, SEAM_CLAIM_LOCKED_ROW } from '@/lib/game/seamCalls';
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
  const { activeLeague, marketCalendar } = useLeagueContext();
  const order = useWaiverOrder(leagueId, reads);
  const mine = myWaiverPlace(order ?? null, SEAM_ON ? SEAM_ME : (user?.id ?? null));
  const [showOrder, setShowOrder] = useState(false);
  const budgetLeague = activeLeague?.stake_mode === 'budget_cap';
  // A refusal is about the try just made: it goes when you leave Claims, by the switch above or for another tab.
  useFocusEffect(
    useCallback(() => () => {
      if (leagueId) claimsStore.clearNotice(leagueId);
    }, [leagueId]),
  );
  // The times, and the lock below, are read on rows.now (the server's clock, ticking in useClaimRows).
  const whenOf = (runDate: string) => fillLabel(runDate, marketCalendar, rows.market, zone, rows.now);

  if (state.status === 'failed') return <LoadFailure title={COPY.stockSearchLoadTitle} message={COPY.loadRetryMessage} onRetry={reload} />;
  const loading = state.status !== 'ready';
  const times = claimRunTimes(state.claims, whenOf);
  const card = waiverCard({ claimsReady: !loading, claimCount: state.claims.length, times, orderRead: order !== undefined, mine });
  return (
    <View style={styles.body}>
      {card.fills || card.order ? (
        <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.rim }]}>
          {card.fills ? (
            <View accessible accessibilityLabel={[CLAIM_COPY.fills, card.fills.value].filter(Boolean).join(' ')} style={styles.cardRow} testID="claims-fills-row">
              <CardText label={CLAIM_COPY.fills} value={card.fills.value === null ? null : keepTime(card.fills.value)} />
            </View>
          ) : null}
          {card.order ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={[CLAIM_COPY.waiverOrder, card.order.value].filter(Boolean).join(', ')}
              accessibilityState={{ disabled: card.order.value === null }}
              disabled={card.order.value === null}
              onPress={() => setShowOrder(true)}
              style={[styles.cardRow, card.fills ? { borderTopWidth: 1, borderTopColor: colors.rim } : null]}
              testID="claims-waiver-row"
            >
              <CardText label={CLAIM_COPY.waiverOrder} value={card.order.value} />
              <Icon name="chevronRight" size="callout" tone="text2" />
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {state.notice ? <WarnPanel text={keepClaimsProcessing(state.notice)} /> : null}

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
          <DragList
            claims={state.claims}
            busy={state.busy}
            // The capture seam's `lockedrow` knob shows the first claim as locked (SEAM_ON only; false in a release build).
            // Once the run's open has passed the server refuses a cancel and a reorder: the drag and the swipe are not offered then (plan point 13).
            lockedOf={(c) => (SEAM_CLAIM_LOCKED_ROW && c.symbol === state.claims[0]?.symbol) || claimLocked(c, marketCalendar, rows.now, rows.market)}
            budgetLeague={budgetLeague}
            // Only when the run dates differ: then each row says its own time (the card's "Fills" row is gone).
            whenFor={(c) => rowRunTime(times, c.runDate, whenOf)}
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
 * One card row's words: the name at the left, its value at the right. At large text the value goes under the name, so the row has
 * the same height before and after its read lands (a non-breaking space holds the value's line).
 */
function CardText({ label, value }: { label: string; value: string | null }) {
  const large = useLargeText();
  return (
    <View style={[styles.cardText, large ? styles.cardTextStacked : null]}>
      <Text variant="callout" maxFontSizeMultiplier={ROW_TEXT_MAX_SCALE} style={styles.semibold600}>{label}</Text>
      <Text variant="callout" maxFontSizeMultiplier={ROW_TEXT_MAX_SCALE} style={styles.extraBold}>{value ?? '\u00a0'}</Text>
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
  budgetLeague,
  whenFor,
  onReorder,
  onDelete,
}: {
  claims: PendingClaim[];
  busy: boolean;
  lockedOf: (c: PendingClaim) => boolean;
  budgetLeague: boolean;
  /** A row's own fill time, or null when the card says it for all of them. */
  whenFor: (c: PendingClaim) => string | null;
  onReorder: (symbols: string[]) => void;
  onDelete: (symbol: string) => Promise<boolean | null>;
}) {
  const [drag, setDrag] = useState<{ symbol: string; dy: number } | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const heights = useRef(new Map<string, number>());
  // Who lifted a row (lib/claims/liftGuard.ts): one object for the list, shared by every row's two pans.
  const liftGuard = useRef(newLiftGuard()).current;
  const symbols = claims.map((c) => c.symbol);
  const heightList = symbols.map((s) => heights.current.get(s) ?? 0);
  const from = drag ? symbols.indexOf(drag.symbol) : -1;
  const to = from >= 0 && drag ? dragTarget(from, drag.dy, heightList) : -1;
  const preview = from >= 0 ? moveItem(symbols, from, to) : symbols;
  const numbers = rowNumbers(preview, removing);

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
    // A touch landing anywhere on the list puts down a lift whose end never came: that touch cannot be the one that lifted it.
    <View onTouchStart={() => { if (listTouchBegan(liftGuard)) setDrag(null); }}>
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
            budgetLeague={budgetLeague}
            when={whenFor(c)}
            liftGuard={liftGuard}
            lifted={lifted}
            offset={lifted && drag ? drag.dy : shift}
            busy={busy || removing !== null}
            locked={locked}
            grip={showGrip(claims.length, locked)}
            actions={rowActions(claims.length, locked)}
            removing={removing === c.symbol}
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

interface DragCallbacks {
  onLift: () => void;
  onMove: (dy: number) => void;
  onDrop: (dy: number) => void;
  onCancelDrag: () => void;
}

/**
 * A pan that runs on the JS thread. `holdMs`: press and hold before it lifts (the row); 0 lifts on the first movement (the grip).
 * Every callback goes through the list's `LiftGuard` (lib/claims/liftGuard.ts): the guard is an OBJECT because gesture-handler's
 * callbacks are worklet-compiled and a closed-over primitive (the old `let started`) reads back false in the next callback.
 */
function dragGesture(source: LiftSource, symbol: string, holdMs: number, enabled: boolean, guard: LiftGuard, cb: { current: DragCallbacks }) {
  const lift = liftHandlers(guard, symbol, source, () => cb.current);
  let pan = Gesture.Pan()
    .runOnJS(true)
    .enabled(enabled)
    .onBegin(() => lift.onBegin())
    .onStart(() => lift.onStart())
    .onUpdate((e) => lift.onUpdate(e.translationY))
    .onEnd((e, success) => lift.onEnd(e.translationY, success))
    .onFinalize(() => lift.onFinalize());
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
/** "Delete" is capped at 1.3x (the board: 12 pt semibold, capped 1.3x); the trash mark is a fixed 22 pt. */
const DELETE_TEXT_MAX_SCALE = 1.3;
const TRASH_PT = 22;
/** An unconstrained maxHeight: the row at rest is its own height. */
const NO_MAX = 100000;
function ClaimRow({
  claim,
  number,
  budgetLeague,
  when,
  liftGuard,
  lifted,
  offset,
  busy,
  locked,
  grip,
  actions,
  removing,
  onHeight,
  onSwipeOpen,
  onMoveUp,
  onMoveDown,
  onDelete,
  ...callbacks
}: {
  claim: PendingClaim;
  number: number;
  budgetLeague: boolean;
  when: string | null;
  /** The list's one guard: who lifted a row, shared by this row's two pans. */
  liftGuard: LiftGuard;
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
  onHeight: (h: number) => void;
  onSwipeOpen: (close: () => void) => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onDelete: () => void;
} & DragCallbacks) {
  const { colors, elevation } = useTheme();
  const cb = useRef<DragCallbacks>(callbacks);
  cb.current = callbacks;
  const hold = useMemo(() => dragGesture('hold', claim.symbol, HOLD_MS, grip && !busy, liftGuard, cb), [claim.symbol, grip, busy, liftGuard]);
  const gripPan = useMemo(() => dragGesture('grip', claim.symbol, 0, grip && !busy, liftGuard, cb), [claim.symbol, grip, busy, liftGuard]);
  const swipeOn = canSwipeDelete(locked, busy);
  const title = CLAIM_COPY.pendingTitle(claim.symbol);
  const large = useLargeText();

  const swipe = useRef<SwipeableMethods>(null);
  const rowWidth = useSharedValue(0);
  const rowHeight = useSharedValue(0);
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

  const closeUpStyle = useAnimatedStyle(() => ({
    maxHeight: closeUp.value === 0 ? NO_MAX : rowHeight.value * (1 - closeUp.value),
  }));
  const contentStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: -slideOut.value * rowWidth.value }],
  }));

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
        onLayout={(e) => (rowWidth.value = e.nativeEvent.layout.width)}
        style={[styles.clip, { borderBottomColor: lifted ? 'transparent' : colors.border }, lifted ? styles.unclipped : null, closeUpStyle]}
      >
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
                    accessibilityLabel={claimRowSpoken(number, claim, { budgetLeague, when })}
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
                      {claim.sellSymbol ? <Text variant="callout" maxFontSizeMultiplier={ROW_TEXT_MAX_SCALE} style={styles.extraBold}>{CLAIM_COPY.sellLine(claim.sellSymbol)}</Text> : null}
                      {when && large ? <Text variant="caption" tone="secondary" maxFontSizeMultiplier={ROW_TEXT_MAX_SCALE}>{keepTime(when)}</Text> : null}
                    </View>
                    {when && !large ? <Text variant="caption" tone="secondary" maxFontSizeMultiplier={ROW_TEXT_MAX_SCALE} numberOfLines={1}>{keepTime(when)}</Text> : null}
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
  // The waiver card: its rows divided by a rim line.
  card: { paddingHorizontal: 14, borderRadius: radius.lg, borderWidth: 1 },
  cardRow: { flexDirection: 'row', alignItems: 'center', gap: space[3], minHeight: 50, paddingVertical: space[3] },
  cardText: { flex: 1, minWidth: 0, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: space[3] },
  cardTextStacked: { flexDirection: 'column', alignItems: 'flex-start', gap: space[1] },
  semibold600: { fontWeight: '600' },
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

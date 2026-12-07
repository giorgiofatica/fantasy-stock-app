/* eslint-disable @typescript-eslint/no-use-before-define -- RN styles-at-bottom idiom: `styles` is declared below and only referenced inside the render, which runs after module init, so there is no TDZ. See CLAUDE.md ("ESLint (mobile)"). */
/**
 * ClaimsList: the Stocks tab's third view (boards #call-stocks-tab-lists section 5, #call-claims-order A).
 *
 * "You're 3rd of 6 in the waiver order" (a tap shows the whole order), then PENDING: your claims in YOUR order, 1 to 5, each "Buy X",
 * what pays and when it fills, Cancel, and a grip at the right. Drag the grip, or press and hold anywhere on the row; the numbers follow
 * the row, and one write sets the whole order on the drop (lib/claims/claimsStore.ts). VoiceOver gets "Move up" and "Move down". Only
 * your own claims are ever here. A cancel or a reorder refused because that day's run has started shows the refusal in the panel.
 *
 * AFTER THE RUN a claim that did not fill is simply no longer here: no card, no line, no reason (Giorgio, 2026-11-23). What filled is in
 * League › Activity and the Claims report.
 */
import { useDeviceTimeZone } from '@/lib/time/useDeviceTimeZone';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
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
import { radius, space } from '@/constants/tokens';
import { CLAIM_COPY } from '@/lib/claims/copy';
import { claimLocked, dragTarget, fillLabel, moveItem, myWaiverPlace, type PendingClaim } from '@/lib/claims/claims';
import { serverNow } from '@/lib/market/marketWatch';
import type { ClaimRows } from '@/lib/claims/useClaimRows';
import { useWaiverOrder } from '@/lib/claims/useClaims';
import { useLeagueContext } from '@/lib/LeagueContext';
import { useSession } from '@/lib/SessionProvider';
import { keepDots, keepTime } from '@/lib/game/keepDots';
import { SEAM_ON } from '@/lib/game/devSeam';
import { SEAM_ME } from '@/lib/game/seamTables';
import { ordinal } from '@/lib/home/ordinal';
import { COPY } from '@/lib/money/moneyCopy';
import { ROW_TEXT_MAX_SCALE } from '@/lib/stocks/stocksList';

const EMPTY_TEXT_MAX_SCALE = 1.6;
/** How long a finger holds a row before it lifts. */
const HOLD_MS = 250;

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
  // Once the run's open has passed the server refuses a cancel and a reorder: the drag and Cancel are not offered then (plan point 13).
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
            lockedOf={(c) => claimLocked(c, marketCalendar, serverNow(market, now), rows.market)}
            subFor={(c) => {
              // A claim with no drop (an open spot, a free slot, an Equal stakes freed slot) says only when it fills; in a budget league its pay is the budget.
              const fund = c.sellSymbol ? CLAIM_COPY.sellingLine(c.sellSymbol) : budgetLeague ? CLAIM_COPY.fromBudget : null;
              const when = fillLabel(c.runDate, marketCalendar, rows.market, zone);
              return [fund, when ? CLAIM_COPY.fillsShort(when) : null].filter(Boolean).join(' · ');
            }}
            onReorder={(symbols) => void reorder(symbols)}
            onCancel={(symbol) => void cancel(symbol)}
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
 */
function DragList({
  claims,
  busy,
  lockedOf,
  subFor,
  onReorder,
  onCancel,
}: {
  claims: PendingClaim[];
  busy: boolean;
  lockedOf: (c: PendingClaim) => boolean;
  subFor: (c: PendingClaim) => string;
  onReorder: (symbols: string[]) => void;
  onCancel: (symbol: string) => void;
}) {
  const [drag, setDrag] = useState<{ symbol: string; dy: number } | null>(null);
  const heights = useRef(new Map<string, number>());
  const symbols = claims.map((c) => c.symbol);
  const heightList = symbols.map((s) => heights.current.get(s) ?? 0);
  const from = drag ? symbols.indexOf(drag.symbol) : -1;
  const to = from >= 0 && drag ? dragTarget(from, drag.dy, heightList) : -1;
  const preview = from >= 0 ? moveItem(symbols, from, to) : symbols;

  // The gesture callbacks are created once per row and read the latest list through this ref.
  const latest = useRef({ symbols, heightList, onReorder });
  latest.current = { symbols, heightList, onReorder };

  const move = (symbol: string, by: number) => {
    const at = symbols.indexOf(symbol);
    if (busy || at < 0 || at + by < 0 || at + by >= symbols.length) return;
    onReorder(moveItem(symbols, at, at + by));
  };

  return (
    <View>
      {claims.map((c, i) => {
        const lifted = drag?.symbol === c.symbol;
        let shift = 0;
        if (from >= 0 && !lifted) {
          if (i > from && i <= to) shift = -(heightList[from] ?? 0);
          else if (i < from && i >= to) shift = heightList[from] ?? 0;
        }
        return (
          <ClaimRow
            key={c.symbol}
            claim={c}
            number={preview.indexOf(c.symbol) + 1}
            sub={subFor(c)}
            lifted={lifted}
            offset={lifted && drag ? drag.dy : shift}
            busy={busy}
            locked={lockedOf(c)}
            onHeight={(h) => heights.current.set(c.symbol, h)}
            onLift={() => {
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
            onCancel={() => onCancel(c.symbol)}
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
  pan = holdMs > 0 ? pan.activateAfterLongPress(holdMs) : pan.minDistance(0);
  return pan;
}

function ClaimRow({
  claim,
  number,
  sub,
  lifted,
  offset,
  busy,
  locked,
  onHeight,
  onMoveUp,
  onMoveDown,
  onCancel,
  ...callbacks
}: {
  claim: PendingClaim;
  number: number;
  sub: string;
  lifted: boolean;
  offset: number;
  busy: boolean;
  /** That day's run has started: no drag, no Cancel. */
  locked: boolean;
  onHeight: (h: number) => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onCancel: () => void;
} & DragCallbacks) {
  const { colors, elevation } = useTheme();
  const cb = useRef<DragCallbacks>(callbacks);
  cb.current = callbacks;
  const hold = useMemo(() => dragGesture(HOLD_MS, !busy && !locked, cb), [busy, locked]);
  const grip = useMemo(() => dragGesture(0, !busy && !locked, cb), [busy, locked]);
  const title = CLAIM_COPY.pendingTitle(claim.symbol);
  return (
    <View
      onLayout={(e) => onHeight(e.nativeEvent.layout.height)}
      style={[{ transform: [{ translateY: offset }] }, lifted ? styles.liftedWrap : null]}
    >
      <GestureDetector gesture={hold}>
        <View style={[styles.row, { borderBottomColor: colors.border }, lifted ? [styles.lifted, { backgroundColor: colors.surface, borderColor: colors.rim }, elevation.sheet] : null]} testID={`claim-row-${claim.symbol}`}>
          <View
            style={styles.main}
            accessible
            accessibilityLabel={`${number}, ${title}, ${sub}`}
            accessibilityActions={locked ? [] : [{ name: 'moveUp', label: CLAIM_COPY.moveUp }, { name: 'moveDown', label: CLAIM_COPY.moveDown }]}
            onAccessibilityAction={(e) => {
              if (e.nativeEvent.actionName === 'moveUp') onMoveUp();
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
          {locked ? null : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${CLAIM_COPY.cancel} ${title}`}
              accessibilityState={{ disabled: busy }}
              disabled={busy}
              onPress={onCancel}
              hitSlop={4}
              style={styles.cancel}
              testID={`claim-cancel-${claim.symbol}`}
            >
              <Text variant="callout" color={colors.accent} maxFontSizeMultiplier={ROW_TEXT_MAX_SCALE} style={styles.bold}>{CLAIM_COPY.cancel}</Text>
            </Pressable>
          )}
          {/* The grip drags at once; VoiceOver reorders through the row's actions instead. */}
          {locked ? null : (
            <GestureDetector gesture={grip}>
              <View style={styles.grip} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" testID={`claim-grip-${claim.symbol}`}>
                <Icon name="grip" size="body" tone="text2" />
              </View>
            </GestureDetector>
          )}
        </View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: space[4] },
  position: { flexDirection: 'row', alignItems: 'center', gap: space[3], minHeight: 48, paddingVertical: space[4], paddingHorizontal: 14, borderRadius: radius.lg, borderWidth: 1 },
  grow: { flex: 1 },
  label: { fontWeight: '800', letterSpacing: 1, paddingBottom: space[2] },
  skeletons: { gap: space[3] },
  empty: { paddingVertical: space[9], alignItems: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: space[3], minHeight: 56, paddingVertical: space[3], borderBottomWidth: StyleSheet.hairlineWidth },
  liftedWrap: { zIndex: 2 },
  lifted: { borderRadius: radius.lg, borderWidth: 1, borderBottomWidth: 1, paddingHorizontal: space[3], marginHorizontal: -space[3] },
  main: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: space[3] },
  number: { minWidth: 16, textAlign: 'center', fontWeight: '700', fontVariant: ['tabular-nums'] },
  lead: { flex: 1, minWidth: 0, gap: space[1] },
  cancel: { minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'center' },
  grip: { width: 40, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  bold: { fontWeight: '700' },
  extraBold: { fontWeight: '800' },
  center: { textAlign: 'center' },
});

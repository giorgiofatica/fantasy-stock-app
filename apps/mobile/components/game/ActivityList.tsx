/* eslint-disable @typescript-eslint/no-use-before-define -- RN styles-at-bottom idiom: `styles` is declared below and only referenced inside the render, which runs after module init, so there is no TDZ. See CLAUDE.md ("ESLint (mobile)"). */
/**
 * ActivityList: League › Activity (board #call-league-activity, A; Giorgio 2026-11-23). The "Claims report" row, then every buy and
 * sell in the league, newest first, under its day; draft picks are left out by the server. A buy and a sale by one manager in the same
 * minute share a card. Nothing here says anything about a claim that did not go through, or one still pending. Failed: the row still sits at
 * the top too (the report reads separately), with the existing load-failed line and Try again under it. Empty: the row still sits at
 * the top ("A row at its top", PRODUCT_RULES 2026-11-23: the report opens from it whatever Activity holds) and "No buys or sells yet." is under
 * it. More rows load as the page nears its foot.
 */
import { useDeviceTimeZone } from '@/lib/time/useDeviceTimeZone';
import React, { useCallback, useEffect, useRef } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';

import { TradeCard } from '@/components/game/ActivityCards';
import { LoadFailed } from '@/components/league/LeagueStates';
import { useScrollFold } from '@/components/shell/scrollFold';
import { Skeleton } from '@/components/Skeleton';
import { Icon } from '@/components/sp/Icon';
import { Text } from '@/components/sp/Text';
import { useTheme } from '@/components/sp/ThemeProvider';
import { radius, space } from '@/constants/tokens';
import { activityState, groupActivity } from '@/lib/activity/activity';
import type { LeagueActivity } from '@/lib/activity/useLeagueActivity';
import { useManagerNames } from '@/lib/activity/useManagerNames';
import { CLAIM_COPY } from '@/lib/claims/copy';
import { COPY } from '@/lib/money/moneyCopy';
import { isNearEnd } from '@/lib/stocks/stocksList';

const TEXT_MAX_SCALE = 1.5;

export function ActivityList({ activity, onRetry }: { activity: LeagueActivity; onRetry: () => void }) {
  const zone = useDeviceTimeZone(); // times read in the phone zone (plan 2026-11-10-local-time-zone)
  const { colors } = useTheme();
  const router = useRouter();
  const names = useManagerNames();
  const fold = useScrollFold();
  const footRef = useRef<View>(null);
  const more = useRef(activity.loadMore);
  more.current = activity.loadMore;

  const measure = useCallback(() => {
    const vp = fold?.viewport() ?? null;
    if (!vp) return;
    footRef.current?.measureInWindow((_x, y) => {
      if (isNearEnd(y, vp)) more.current();
    });
  }, [fold]);
  useEffect(() => {
    measure();
    return fold?.subscribe(measure);
  }, [fold, measure, activity.rows.length]);

  const state = activityState(activity);
  if (state === 'loading') {
    return (
      <View accessible accessibilityLabel="Loading" accessibilityState={{ busy: true }} style={styles.stack} testID="activity-skeleton">
        {[0, 1, 2, 3].map((i) => <Skeleton key={i} height={72} borderRadius={12} />)}
      </View>
    );
  }
  return (
    <View style={styles.stack}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={CLAIM_COPY.claimsReport}
        onPress={() => router.push('/claims-report')}
        style={[styles.report, { backgroundColor: colors.surface, borderColor: colors.rim }]}
        testID="activity-claims-report"
      >
        <Icon name="report" size="body" tone="text" />
        <Text variant="body" maxFontSizeMultiplier={TEXT_MAX_SCALE} style={[styles.grow, styles.extraBold]}>{CLAIM_COPY.claimsReport}</Text>
        <Icon name="chevronRight" size="callout" tone="text2" />
      </Pressable>
      {state === 'failed' ? <LoadFailed line={CLAIM_COPY.activityLoadFailed} onRetry={onRetry} /> : null}
      {state === 'none' ? (
        <View style={styles.empty} testID="activity-empty">
          <Text variant="callout" tone="secondary" maxFontSizeMultiplier={TEXT_MAX_SCALE} style={styles.center}>{CLAIM_COPY.noBuysOrSells}</Text>
        </View>
      ) : null}
      {(state === 'some' ? groupActivity(activity.rows, zone) : []).map((day) => (
        <View key={day.date || 'no-date'} style={styles.day}>
          {day.label ? <Text variant="caption" tone="secondary" maxFontSizeMultiplier={TEXT_MAX_SCALE} accessibilityRole="header" style={styles.dayLabel}>{day.label}</Text> : null}
          {day.cards.map((c) => (
            <TradeCard key={c.key} name={names.nameOf(c.userId)} me={names.isMe(c.userId)} right={c.time} fills={[{ buy: c.buy, sell: c.sell }]} />
          ))}
        </View>
      ))}
      {state === 'some' ? (
        <View ref={footRef} collapsable={false}>
          {activity.moreFailed ? (
            <View style={styles.footFail}>
              <Text variant="callout" tone="secondary" maxFontSizeMultiplier={TEXT_MAX_SCALE} style={styles.center}>{COPY.loadRetryMessage}</Text>
              <Pressable accessibilityRole="button" onPress={activity.loadMore} hitSlop={8} style={styles.textButton} testID="activity-foot-retry">
                <Text variant="callout" maxFontSizeMultiplier={TEXT_MAX_SCALE} color={colors.accent} style={styles.extraBold}>{COPY.tryAgain}</Text>
              </Pressable>
            </View>
          ) : activity.hasMore ? (
            <Skeleton height={72} borderRadius={12} />
          ) : null}
        </View>
      ) : null}
      {!activity.hasMore && state === 'some' ? <Text variant="caption" tone="secondary" maxFontSizeMultiplier={TEXT_MAX_SCALE} style={styles.center}>{COPY.alpacaCredit}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: space[4] },
  day: { gap: space[3] },
  dayLabel: { fontWeight: '800', letterSpacing: 1 },
  report: { flexDirection: 'row', alignItems: 'center', gap: space[4], minHeight: 52, paddingVertical: space[4], paddingHorizontal: 14, borderRadius: radius.lg, borderWidth: 1 },
  grow: { flex: 1 },
  empty: { paddingVertical: space[9], alignItems: 'center' },
  footFail: { paddingVertical: space[4], gap: space[2], alignItems: 'center' },
  textButton: { minHeight: 44, justifyContent: 'center', paddingHorizontal: space[4] },
  center: { textAlign: 'center' },
  extraBold: { fontWeight: '800' },
});

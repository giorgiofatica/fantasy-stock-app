/* eslint-disable @typescript-eslint/no-use-before-define -- RN styles-at-bottom idiom: `styles` is declared below and only referenced inside the render, which runs after module init, so there is no TDZ. See CLAUDE.md ("ESLint (mobile)"). */
/**
 * ClaimsReportScreen: what the claims run filled, one day at a time (board #call-league-activity, A): "‹ League", the title, a day
 * picker, and one card per filled claim in the order served, "Priority: 1st", with Bought and Sold (Giorgio's pick of 2026-12-30: as ESPN's
 * report, a manager who won twice has two cards). A claim paid from cash has no Sold line. THE PICKER LISTS ONLY THE DAYS THE SERVER NAMES
 * (get_claims_report_days: days on which a claim filled), never a day the app works out. A claim that did not fill appears nowhere. Active members only (the server's gate).
 *
 * THE DAY PICKER (Giorgio's pick, 2026-12-01, the redrawn A): the date opens IN PLACE. A card grows from the date itself: its first row IS
 * the date, at exactly the date's position with the chevron flipped, and the other report days run down beneath it. No gap, nothing
 * floating, a light dim behind it. A tap on a day shows that day; a tap outside, or on the date, closes it.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { TradeCard } from '@/components/game/ActivityCards';
import { BackControl } from '@/components/game/SetupScaffold';
import { LoadFailed } from '@/components/league/LeagueStates';
import { Skeleton } from '@/components/Skeleton';
import { Icon } from '@/components/sp/Icon';
import { Text } from '@/components/sp/Text';
import { useTheme } from '@/components/sp/ThemeProvider';
import { space } from '@/constants/tokens';
import { dayCardMaxHeight, otherReportDays, readFor, reportCards, reportDateLabel, reportDay, reportState, type ReportDays, type ReportRow } from '@/lib/activity/activity';
import { readReport, readReportDays } from '@/lib/activity/activityApi';
import { useManagerNames } from '@/lib/activity/useManagerNames';
import { CLAIM_COPY } from '@/lib/claims/copy';
import { COPY } from '@/lib/money/moneyCopy';
import { useLeagueContext } from '@/lib/LeagueContext';

const TEXT_MAX_SCALE = 1.5;
/** The board's light dim behind the open list (its own value, not a token: the sheet scrim is far heavier). */
const DIM = 'rgba(8, 12, 28, 0.1)';
/** The open card reaches this far past the date on every side it grows from (the board's 12pt right, 8pt top). */
const CARD_BLEED_X = 12;
const CARD_BLEED_Y = 8;
const CARD_WIDTH = 220;
/** The open card keeps this far from the bottom of the window (plus the safe area); it shows at least its date and two days. */
const CARD_BOTTOM_MARGIN = 12;
const CARD_MIN_HEIGHT = 44 * 3;
/** The league tab's own name, for the way back. */
const BACK_LABEL = 'League';

export function ClaimsReportScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const { activeLeague } = useLeagueContext();
  const names = useManagerNames();
  const leagueId = activeLeague?.id ?? null;
  const back = () => (router.canGoBack() ? router.back() : router.replace('/(tabs)/league'));

  // Every read carries the league it was made for and is shown only for the league on screen (a switch never shows the last league's fills).
  // days: undefined = reading, null = the read failed.
  const [daysRead, setDaysRead] = useState<{ leagueId: string; read: ReportDays | null } | null>(null);
  const forLeague = readFor(daysRead, leagueId);
  const days: string[] | null | undefined = forLeague ? (forLeague.read?.days ?? null) : undefined;
  const filledOn = forLeague?.read?.filledOn ?? {};
  const [picked, setPicked] = useState<string | null>(null);
  const [report, setReport] = useState<{ leagueId: string; day: string; rows: ReportRow[] | null } | null>(null);
  // The open day list: where the date sits on screen (window coordinates) when it was opened, so the card grows from exactly there.
  const [open, setOpen] = useState<{ x: number; y: number; w: number } | null>(null);
  const dateRef = useRef<View>(null);
  const { width: windowWidth, height: windowHeight, fontScale } = useWindowDimensions();
  const openDays = () => dateRef.current?.measureInWindow((x, y, w) => setOpen({ x, y, w }));
  const [tries, setTries] = useState(0);
  const retry = useCallback(() => setTries((n) => n + 1), []);

  useEffect(() => {
    if (!leagueId) return;
    let live = true;
    void readReportDays(leagueId).then((d) => {
      if (live) setDaysRead({ leagueId, read: d });
    });
    return () => {
      live = false;
    };
  }, [leagueId, tries]);

  const day = days ? reportDay(days, picked) : null;
  useEffect(() => {
    if (!leagueId || !day) return;
    let live = true;
    setReport(null);
    void readReport(leagueId, day).then((rows) => {
      if (live) setReport({ leagueId, day, rows });
    });
    return () => {
      live = false;
    };
  }, [leagueId, day, tries]);

  const shown = report && report.leagueId === leagueId && report.day === day ? report : null;
  let body: React.ReactNode;
  // Three outcomes: the read FAILED (its line and Try again), none yet (only when the server answered with no day), some. A failed read is never "none yet".
  const state = reportState(days, shown ? shown.rows : undefined);
  if (state === 'failed') {
    body = <LoadFailed line={CLAIM_COPY.reportLoadFailed} onRetry={retry} />;
  } else if (state === 'none') {
    body = <Text variant="callout" tone="secondary" maxFontSizeMultiplier={TEXT_MAX_SCALE} style={styles.center}>{CLAIM_COPY.noReportYet}</Text>;
  } else if (state === 'loading') {
    body = (
      <View accessible accessibilityLabel="Loading" accessibilityState={{ busy: true }} style={styles.stack} testID="claims-report-skeleton">
        {[0, 1, 2].map((i) => <Skeleton key={i} height={92} borderRadius={12} />)}
      </View>
    );
  } else {
    body = (
      <View style={styles.stack}>
        {/* Keyed by place: one manager can have two cards, and the reply names no claim id. */}
        {reportCards(shown?.rows ?? []).map((c) => (
          <TradeCard key={c.place} name={names.nameOf(c.userId)} me={names.isMe(c.userId)} right={CLAIM_COPY.priority(c.place)} fills={[c.fill]} />
        ))}
        <Text variant="caption" tone="secondary" maxFontSizeMultiplier={TEXT_MAX_SCALE} style={styles.center}>{COPY.alpacaCredit}</Text>
      </View>
    );
  }

  return (
    <View style={[styles.screen, { backgroundColor: colors.bg, paddingTop: insets.top }]}>
      <View style={styles.topRow}>
        <View style={styles.side}>
          <BackControl label={BACK_LABEL} onPress={back} />
        </View>
        <Text variant="headline" maxFontSizeMultiplier={TEXT_MAX_SCALE} accessibilityRole="header" style={[styles.extraBold, styles.title]}>{CLAIM_COPY.claimsReport}</Text>
        {/* An invisible twin of the back control, so both sides are the same natural width and the title stays centred. */}
        <View style={styles.side} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <View style={styles.hidden}>
            <BackControl label={BACK_LABEL} onPress={back} />
          </View>
        </View>
      </View>
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: space[9] + insets.bottom }]}>
        {day ? (
          <Pressable
            ref={dateRef}
            collapsable={false}
            accessibilityRole="button"
            accessibilityLabel={reportDateLabel(filledOn, day) ?? day}
            accessibilityState={{ disabled: (days?.length ?? 0) < 2, expanded: open !== null }}
            disabled={(days?.length ?? 0) < 2}
            onPress={openDays}
            style={[styles.picker, open ? styles.hidden : null]}
            testID="claims-report-day"
          >
            <Text variant="callout" color={colors.accent} maxFontSizeMultiplier={TEXT_MAX_SCALE} style={styles.extraBold}>{reportDateLabel(filledOn, day)}</Text>
            {(days?.length ?? 0) > 1 ? <Icon name="chevronDown" size="caption" tone="accent" /> : null}
          </Pressable>
        ) : null}
        {body}
      </ScrollView>
      {/* The open day list: a light dim behind, and a card whose FIRST ROW is the date, where the date was; only report days beneath it. */}
      {open && day ? (
        <>
          <Pressable accessibilityLabel={reportDateLabel(filledOn, day) ?? day} accessibilityRole="button" onPress={() => setOpen(null)} style={[StyleSheet.absoluteFill, { backgroundColor: DIM }]} testID="claims-report-dim" />
          <View
            accessibilityViewIsModal
            style={[
              styles.card,
              { backgroundColor: colors.surface, borderColor: colors.rim, top: open.y - CARD_BLEED_Y, maxHeight: dayCardMaxHeight(windowHeight, open.y - CARD_BLEED_Y, insets.bottom, CARD_BOTTOM_MARGIN, CARD_MIN_HEIGHT), right: Math.max(0, windowWidth - (open.x + open.w)) - CARD_BLEED_X, width: Math.min(CARD_WIDTH * Math.min(fontScale, 1.5), windowWidth - 24) },
            ]}
          >
            <Pressable accessibilityRole="button" accessibilityLabel={reportDateLabel(filledOn, day) ?? day} accessibilityState={{ expanded: true }} onPress={() => setOpen(null)} style={styles.cardDate}>
              <Text variant="callout" color={colors.accent} maxFontSizeMultiplier={TEXT_MAX_SCALE} style={styles.extraBold}>{reportDateLabel(filledOn, day)}</Text>
              <Icon name="chevronUp" size="caption" tone="accent" />
            </Pressable>
            {/* The server names every day a claim filled, with no limit: the days scroll inside the card (it is capped to the room below the date). */}
            <ScrollView style={styles.cardList} testID="claims-report-days-list">
              {otherReportDays(days ?? [], day).map((d) => (
                <Pressable
                  key={d}
                  accessibilityRole="button"
                  onPress={() => {
                    setPicked(d);
                    setOpen(null);
                  }}
                  style={[styles.cardDay, { borderTopColor: colors.border }]}
                  testID={`claims-report-day-${d}`}
                >
                  <Text variant="body" maxFontSizeMultiplier={TEXT_MAX_SCALE}>{reportDateLabel(filledOn, d)}</Text>
                </Pressable>
              ))}
            </ScrollView>
          </View>
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  topRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space[4], minHeight: 48 },
  // Each side is at least the back control's own width (never squeezed under the title at the largest text size); the title shrinks and wraps instead.
  side: { flexGrow: 1, flexShrink: 0, flexBasis: 'auto', alignItems: 'flex-start' },
  title: { flexShrink: 1, textAlign: 'center' },
  content: { paddingHorizontal: space[6], paddingTop: space[3], gap: space[5] },
  picker: { alignSelf: 'flex-end', minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: space[2] },
  stack: { gap: space[4] },
  hidden: { opacity: 0 },
  // Grows from the date: top and right are set from where the date was measured; overflow clips the rows to the rounded card.
  card: { position: 'absolute', borderRadius: 14, borderWidth: 1, overflow: 'hidden', shadowColor: '#000', shadowOpacity: 0.22, shadowRadius: 20, shadowOffset: { width: 0, height: 10 }, elevation: 8 },
  // Takes what is left of the card's capped height under the date row, and scrolls past it.
  cardList: { flexShrink: 1, flexGrow: 0 },
  cardDate: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: space[2], paddingHorizontal: CARD_BLEED_X, paddingVertical: CARD_BLEED_Y },
  cardDay: { minHeight: 44, justifyContent: 'center', alignItems: 'flex-end', paddingHorizontal: CARD_BLEED_X, borderTopWidth: StyleSheet.hairlineWidth },
  center: { textAlign: 'center' },
  extraBold: { fontWeight: '800' },
});

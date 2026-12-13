/* eslint-disable @typescript-eslint/no-use-before-define -- RN styles-at-bottom idiom: `styles` is declared below and only referenced inside the render, which runs after module init, so there is no TDZ. See CLAUDE.md ("ESLint (mobile)"). */
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { Icon } from '@/components/sp/Icon';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';

import { radius, space, type as typeScale } from '@/constants/tokens';
import { clearOf } from '@/constants/tokens/color';
import { Card } from '@/components/sp/Card';
import { Text } from '@/components/sp/Text';
import { ListRow } from '@/components/sp/ListRow';
import { formatMoney, formatGainPair, isZeroMoney } from '@/components/sp/logic/money';
import { useTheme } from '@/components/sp/ThemeProvider';
import { useMotion } from '@/components/sp/motion';
import { seasonCompleteHead } from '@/lib/home/seasonComplete';
// `lively` (spring.lively) is scoped to game components by convention
// (§9: "importable only from game components"), but the spec explicitly
// calls for it here — "Season complete: the trophy springs in once
// (spring.lively)" — a one-shot celebration beat, the same family of
// motion as a lead-change overshoot, not a money-surface digit roll.
import { lively } from '@/components/sp/game/motion';
import { useSeasonResult } from '@/lib/home/useSeasonResult';
import {
  SEASON_COMPLETE_TITLE, CHAMPION_LABEL, wonLeagueLine, nonChampionLine, championAnnounceLine, SEE_FINAL_STANDINGS,
  HERO_SEASON_GAIN_LABEL,
} from '@/lib/home/homeCopy';
import { useBracket } from '@/lib/game/useBracket';
import { seasonCompletePlace } from '@/lib/game/finalStandings';

// Stockpile — <SeasonCompleteCard> (Phase 3b-2, state 8; the board's HomeComplete, Design
// Lead ruling 2026-09-30, B6). The place comes from the final standings and get_season_result
// (useSeasonResult); a season it cannot answer for shows no place.
//
// Home without the small lines (Giorgio, 2026-12-12, #call-lean-home-more): the medallion,
// "Champion" or your place, Home's own gain line, "See the final standings". No "Season
// complete" tag, no "You won …", no tiles: record and place are in the final standings, the
// weeks in Matchup's season recap. With no proved place, "Season complete" is the headline.
// No filled button: Run it back (commissioner) or the ask (member) is the screen's only
// primary (lib/home/calmHome seasonOverPrimary).
//
// Game Night (§9C, W4): the rimmed card; the champion's disc and wash in `medalGold` with
// its own `onMedal` ink (rule 4).

/** The hero line ("Champion", "2nd place") is the card's TAG: it takes the chips' own ceiling (type.tag.maxScale, as PhaseChip does), so it
 * shows whole at XXXL ("Champ…" at the old 2.4×). The line under it keeps growing, but only to SUBTITLE_MAX_SCALE: at the chip's 1.4× the
 * title is 39pt, and an uncapped callout (13pt × the system's 3.1× at XXXL) is 40pt, bigger than its own title (the S3 rule). Pinned as arithmetic. */
export const HERO_MAX_SCALE = typeScale.tag.maxScale;
export const SUBTITLE_MAX_SCALE = 2;

export interface SeasonCompleteCardProps {
  leagueId: string;
  leagueName: string;
  seasonNumber: number | null;
  /** Your REGULAR-SEASON rank. The headline's place is the final standings' (GS-4),
   * worked out here from the playoff result. */
  finalRank: number;
  myUserId: string;
  /** The regular-season standings (the seeding), for the final standings' order. */
  standings: { user_id: string; rank: number; display_name: string }[];
  wins: number;
  losses: number;
  ties: number;
  seasonGain: number;
  /** Null when the season's stake isn't known: the dollars stand alone, never "0.00%". */
  seasonGainPct: number | null;
  playoffTeams: number | null;
}

export function SeasonCompleteCard({
  leagueId, leagueName, seasonNumber, finalRank, myUserId, standings, wins, losses, ties, seasonGain, seasonGainPct, playoffTeams,
}: SeasonCompleteCardProps) {
  const { colors } = useTheme();
  const { reduced } = useMotion();
  const result = useSeasonResult(leagueId);
  // GS-4: the headline's place is the final standings' (League › Standings' order), so a
  // 1st seed who lost the Final reads "2nd place" here too, never "1st place".
  const bracket = useBracket(leagueId, playoffTeams, standings, true);
  const finalPlace = seasonCompletePlace({
    myUserId,
    regularRank: finalRank,
    standings,
    playoffTeams,
    playoffResult: result?.playoff_result ?? null,
    bracketStatus: bracket.status,
    playoffRows: bracket.rows,
  });
  const trophyScale = useSharedValue(0);

  // H6: the trophy springs in ONCE PER SEASON (a device-local flag,
  // keyed by league+season) — never on every Home open. Reduce Motion:
  // it just appears (final value, no spring, no glow).
  // The RPC's own season_number is the real key once it's loaded — using
  // only the prop-level `seasonNumber` (currently always null from the
  // caller) would collapse every completed season into the same "current"
  // AsyncStorage key, so the trophy would stop replaying after the FIRST
  // season this league ever completes, breaking H6's "once per season".
  const effectiveSeasonNumber = result?.season_number ?? seasonNumber;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const key = `home.trophy.${leagueId}.${effectiveSeasonNumber ?? 'current'}`;
      let already = false;
      try {
        already = (await AsyncStorage.getItem(key)) === '1';
      } catch {
        // Storage failure: play it once, harmlessly, rather than never.
      }
      if (cancelled) return;
      if (already || reduced) {
        trophyScale.value = 1;
        return;
      }
      trophyScale.value = withSpring(1, lively);
      try {
        await AsyncStorage.setItem(key, '1');
      } catch {
        // A failed write just means it may play again next time — safe.
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-runs once when the RPC's real season_number arrives (see effectiveSeasonNumber's doc); the AsyncStorage check itself is what keeps a slow-network double-run from double-writing.
  }, [leagueId, effectiveSeasonNumber, reduced]);

  const record = `${wins}–${losses}${ties ? `–${ties}` : ''}`;

  const trophyStyle = useAnimatedStyle(() => ({
    transform: [{ scale: trophyScale.value }],
    opacity: trophyScale.value,
  }));
  const isChampion = result?.playoff_result === 'champion';
  // Orchestrator ruling (2026-09-30), B6 edge case: a league member who
  // did not play this particular season (joined after it started, say)
  // still sees who won -- the podium/champion always renders -- but never
  // "You won" or any of the CALLER tiles (final_rank/wins/points_for/best
  // week are all meaningless for someone who wasn't in the standings).
  // Defaults to true when `result` hasn't loaded yet (or the honest-
  // minimum fallback is in play): both of those paths already assume the
  // caller participated, by construction.
  const participated = result ? result.caller_participated : true;
  const head = seasonCompleteHead({
    champion: isChampion,
    place: finalPlace,
    detail: isChampion ? wonLeagueLine(leagueName) : nonChampionLine(leagueName, record),
  });
  const gainColor = isZeroMoney(seasonGain) ? colors.zero : seasonGain > 0 ? colors.gain : colors.loss;
  const gainText = seasonGainPct === null ? formatMoney(seasonGain, { sign: 'always' }) : formatGainPair(seasonGain, seasonGainPct).text;
  // "season gain" never splits across two lines.
  const HERO_SEASON_GAIN_LABEL_GLUED = HERO_SEASON_GAIN_LABEL.replace(' ', '\u00A0');

  return (
    <Card style={styles.card}>
        {/* S8 (Design Lead, 2026-09-30): gold is a CHAMPION signal --
            a non-champion (2nd/3rd place) gets a neutral medallion, no
            live-gold wash or circle, so the color itself never implies
            a win that didn't happen. */}
        {/* The champion's gold wash fades out by the card's middle. */}
        {/* Game Night (W4): gold is `medalGold` now (§9C: "Medal disc, gold, season complete
            only") — W3 made `live` the cyan accent, so the old live-gold wash would have read
            as "live", not "champion". The wash is the gold at a low opacity, fading to the
            same gold at alpha 0 (never the transparent keyword, which is black at 0: a grey fade). */}
        {isChampion ? <LinearGradient colors={[colors.medalGold, clearOf(colors.medalGold)]} locations={[0, 0.5]} style={[styles.wash, styles.goldWash]} pointerEvents="none" /> : null}
        <View style={styles.medallionBlock}>
        {/* The medallion draws its own disc (§9B): a 30 pt glyph in a 60 pt disc, scaled with Dynamic Type. */}
        <Animated.View style={trophyStyle}>
          <Icon name="trophy" size="medallion" tone={isChampion ? 'onMedal' : 'surface'} discTone={isChampion ? 'medalGold' : 'text2'} discPt={60} />
        </Animated.View>
        {participated ? (
          <>
            {/* GS-4: a place is shown only once the playoff result proves it (never the regular-season rank). */}
            <Text variant="display" maxFontSizeMultiplier={HERO_MAX_SCALE} style={styles.headline} accessibilityLabel={head.spoken}>
              {head.headline}
            </Text>
            <Text variant="callout" maxFontSizeMultiplier={SUBTITLE_MAX_SCALE} style={styles.headline}>
              <Text variant="callout" maxFontSizeMultiplier={SUBTITLE_MAX_SCALE} style={{ color: gainColor, fontWeight: '700' }}>{gainText}</Text>
              <Text variant="callout" maxFontSizeMultiplier={SUBTITLE_MAX_SCALE} tone="secondary">{' '}{HERO_SEASON_GAIN_LABEL_GLUED}</Text>
            </Text>
          </>
        ) : (
          // Not drawn on the lean board (you did not play this season): as it was.
          <>
            <Text variant="tag" style={{ color: colors.liveText }}>
              {SEASON_COMPLETE_TITLE}
            </Text>
            {/* A name is not a chip: it wraps (numberOfLines 0) rather than truncating at the ceiling. */}
            <Text variant="score.lg" maxFontSizeMultiplier={HERO_MAX_SCALE} numberOfLines={0} style={styles.headline}>
              {result?.champion_display_name ?? CHAMPION_LABEL}
            </Text>
            <Text variant="callout" maxFontSizeMultiplier={SUBTITLE_MAX_SCALE}>{championAnnounceLine(leagueName)}</Text>
          </>
        )}
        </View>

      <View style={[styles.standings, { borderTopColor: colors.rim }]}>
        <ListRow title={SEE_FINAL_STANDINGS} wrapTitle onPress={() => router.push('/(tabs)/league')} />
      </View>
      {/* B4 (Design Lead gate, 2026-10-05): no "Start next season" here. The
       * start_new_league_season path is revoked, so a button for it is dead;
       * the "Run it back?" card (3c) owns the primary. */}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: {
    paddingTop: space[6],
    paddingHorizontal: space[6],
    paddingBottom: space[2],
    gap: space[4],
    borderRadius: radius.lg,
    overflow: 'hidden',
  },
  medallionBlock: {
    gap: space[2],
    alignItems: 'center',
  },
  wash: {
    ...StyleSheet.absoluteFillObject,
  },
  goldWash: {
    opacity: 0.22,
  },
  headline: {
    textAlign: 'center',
  },
  standings: {
    borderTopWidth: 1,
    // Edge to edge, the row kept on the card's inset.
    marginHorizontal: -space[6],
    paddingHorizontal: space[6],
  },
});

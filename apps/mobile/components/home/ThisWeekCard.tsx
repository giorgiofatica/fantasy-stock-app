/* eslint-disable @typescript-eslint/no-use-before-define -- RN styles-at-bottom idiom: `styles` is declared below and only referenced inside the render, which runs after module init, so there is no TDZ. See CLAUDE.md ("ESLint (mobile)"). */
import { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { router } from 'expo-router';

import { space } from '@/constants/tokens';
import { RIM_WIDTH } from '@/constants/tokens/elevation';
import { Text } from '@/components/sp/Text';
import { useTheme } from '@/components/sp/ThemeProvider';
import { useMotion } from '@/components/sp/motion';
import { formatMoney } from '@/components/sp/logic/money';
import { leaderOf, type Leader } from '@/components/sp/logic/tug';
import { HALF_PAD } from '@/components/sp/logic/scoreboardFit';
import { TugBar } from '@/components/sp/game/TugBar';
import { Scoreboard } from '@/components/sp/gn/Scoreboard';
import { keepTime } from '@/lib/game/keepDots';
import { TO_BE_DECIDED, YOU_LABEL, thisWeekAccessibilityLabel, sideUnpricedCaption } from '@/lib/home/homeCopy';
import { THIS_WEEK_HREF, OPENS_MATCHUP_HINT } from '@/lib/home/calmHome';

// Stockpile — <ThisWeekCard> (Home without the small lines, Giorgio, 2026-12-12: "there are too many extra little phrases and
// sub headers floating around ... I HATE THOSE"). Matchup's two halves (crest and total, the name on the outer edge) and the
// tug bar, in one card that is one button to Matchup. No heading, no chip, no chevron and no lines under the scores. What the
// eye no longer reads, VoiceOver still says: the week (and playoff round), both totals, who leads or won, and when the week
// ends or resumes. Before the season the week's opening stands where the bar does.

export interface ThisWeekCardProps {
  week: number;
  isLive: boolean;
  you: { gain: number; pct: number; unpriced?: string[] };
  opponent: { gain: number; pct: number; unpriced?: string[] };
  opponentName: string;
  /** The worn crests, from the same standings read as the names. */
  opponentCrestId?: string | null;
  youCrestId?: string | null;
  /** Your display name, for your crest's initials (the card itself says "You"). */
  youName?: string;
  /** The playoff round, spoken only: the week's tile names it for the eye. */
  round?: string | null;
  /** VoiceOver only: "Ends Fri 4:00 PM ET" / "Resumes Thu 9:30 AM ET" / when the next week starts. */
  rightLabel: string;
  /** VoiceOver only: "at Thursday's close", while the market is closed. */
  leadSuffix?: string;
  /** VoiceOver only: a scored week's result, said in place of who leads. */
  resultLine?: string;
  /** The week is being scored: grey blocks for the totals, no bar. */
  scoring?: boolean;
  /** Before the season: the two teams, no scores and no bar. */
  preSeason?: boolean;
  /** A playoff week whose opponent isn't set: your half, and a dashed circle "To be decided". */
  pending?: boolean;
  /** Pre-season only: the week's opening ("Mon 2:30 PM GMT"), shown where the bar stands. Null: the names alone. */
  opensAt?: string | null;
  /** VoiceOver only, for the three states with no scores: what the card used to print under them. */
  spokenMessage?: string | null;
}

export function ThisWeekCard({
  week, isLive, you, opponent, opponentName, opponentCrestId, youCrestId, youName, round, rightLabel, leadSuffix, resultLine,
  scoring = false, preSeason = false, pending = false, opensAt, spokenMessage,
}: ThisWeekCardProps) {
  const { colors } = useTheme();
  const { reduced, duration, easing, withTiming } = useMotion();
  const leader = leaderOf(you.gain, opponent.gain);
  const ahead = leader === 'you' || leader === 'tie';
  const gap = Math.abs(you.gain - opponent.gain);
  const bare = scoring || preSeason || pending;

  // A missing price is said once on the screen: yours under the hero's gain line. The card speaks up only for the opponent's
  // stock when all of yours have a price; never both (2026-12-12). VoiceOver hears each side.
  const youCaption = !bare ? sideUnpricedCaption(YOU_LABEL, you.unpriced ?? []) : null;
  const oppCaption = !bare ? sideUnpricedCaption(opponentName, opponent.unpriced ?? []) : null;
  const shownCaption = youCaption ? null : oppCaption;

  const captionA11y = [youCaption, oppCaption].filter(Boolean).join('. ');
  const a11yLabel = bare
    ? [`Week ${week}.`, round ? `${round}.` : null, `${YOU_LABEL} against ${pending ? TO_BE_DECIDED : opponentName}.`, spokenMessage].filter(Boolean).join(' ')
    : `${round ? `${round}. ` : ''}${thisWeekAccessibilityLabel(week, isLive, formatMoney(you.gain, { sign: 'always' }), opponentName, formatMoney(opponent.gain, { sign: 'always' }), `${gap.toString()}${leadSuffix ? ` ${leadSuffix}` : ''}`, ahead, rightLabel, resultLine)}${captionA11y ? `. ${captionA11y}` : ''}`;

  // H3: a leader change gets one accent wash (never a loop; no haptic —
  // this isn't user-initiated). Never on first paint — prevLeaderRef
  // starts at the CURRENT leader, so mount reads as "unchanged".
  const prevLeaderRef = useRef<Leader>(leader);
  const washOpacity = useSharedValue(0);
  useEffect(() => {
    if (prevLeaderRef.current !== leader && !bare) {
      if (reduced) {
        washOpacity.value = 0; // a one-shot fade is exactly the motion Reduce Motion removes
      } else {
        washOpacity.value = 0.35;
        washOpacity.value = withTiming(0, { duration: duration.base * 3, easing: easing.exit });
      }
    }
    prevLeaderRef.current = leader;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-running per `leader` change is the point; duration/easing/withTiming are stable per render from useMotion().
  }, [leader, bare, reduced]);
  const washStyle = useAnimatedStyle(() => ({ opacity: washOpacity.value }));

  let foot = null;
  if (preSeason) {
    foot = opensAt ? (
      <View style={[styles.opens, { borderTopColor: colors.rim }]} testID="this-week-opens">
        <Text variant="headline" maxFontSizeMultiplier={OPENS_MAX_SCALE} style={styles.opensText}>{keepTime(opensAt)}</Text>
      </View>
    ) : null;
  } else if (!bare) {
    foot = (
      <View style={styles.foot}>
        <TugBar you={you.gain} opponent={opponent.gain} opponentName={opponentName} height={TUG_HEIGHT} />
        {shownCaption ? (
          <Text variant="caption" tone="secondary">
            {shownCaption}
          </Text>
        ) : null}
      </View>
    );
  }

  return (
    <Scoreboard
      you={{ name: YOU_LABEL, avatarName: youName, crestId: youCrestId, gain: you.gain }}
      opponent={pending ? null : { name: opponentName, crestId: opponentCrestId, gain: opponent.gain }}
      blank={scoring ? 'skeleton' : preSeason || pending ? 'empty' : undefined}
      tbd={pending ? TO_BE_DECIDED : undefined}
      showLine={false}
      rollTotals
      foot={foot}
      underlay={<Animated.View style={[styles.wash, { backgroundColor: colors.accentWash }, washStyle]} pointerEvents="none" />}
      cardButton={{ label: a11yLabel, hint: OPENS_MATCHUP_HINT, onPress: () => router.push(THIS_WEEK_HREF) }}
    />
  );
}

// The board: a 6pt bar, 14pt above and below, ending on the halves' padding.
const TUG_HEIGHT = 6;
const FOOT_PAD = 14;
const OPENS_MAX_SCALE = 1.6;

const styles = StyleSheet.create({
  foot: {
    gap: space[3],
    paddingVertical: FOOT_PAD,
    paddingHorizontal: HALF_PAD,
  },
  opens: {
    borderTopWidth: RIM_WIDTH,
    padding: HALF_PAD,
    alignItems: 'center',
  },
  opensText: {
    fontWeight: '700',
    textAlign: 'center',
  },
  wash: {
    ...StyleSheet.absoluteFillObject,
  },
});

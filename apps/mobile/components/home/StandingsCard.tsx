/* eslint-disable @typescript-eslint/no-use-before-define -- RN styles-at-bottom idiom: `styles` is declared below and only referenced inside the render, which runs after module init, so there is no TDZ. See CLAUDE.md ("ESLint (mobile)"). */
import { StyleSheet, View } from 'react-native';
import Animated, { FadeInDown, ReduceMotion } from 'react-native-reanimated';
import { router } from 'expo-router';

import { radius, space } from '@/constants/tokens';
import { Card } from '@/components/sp/Card';
import { ManagerRow } from '@/components/sp/gn';
import { useMotion } from '@/components/sp/motion';
import { teamHref, teamLinkLabel } from '@/lib/game/teamLink';
import { useCaptureAction } from '@/lib/money/captureScript';
import { STANDINGS_CARD_TITLE } from '@/lib/home/homeCopy';

// Stockpile — <StandingsCard> (Phase 3b-2, board "Home"). Top 3 plus the
// caller's own row if outside it. Rank/record/gain come STRAIGHT from
// get_home_league's `standings` (league_standings_ranked server order) —
// this component never re-sorts (spec: "standings from SQL
// league_standings_ranked only, never re-sort on the client").
//
// H4: rows use `stagger.delayFor(i)` on enter (capped at 8, per the token).
//
// No header (Giorgio, 2026-12-12): "Standings", "Through Week N" and the chevron are gone. Each row opens
// that manager's team, and the League tab opens the table. VoiceOver keeps the name as a heading.
//
// Game Night (§9C, W4; the board's StandingsExcerpt): the rimmed card; the rows are the
// one manager row (ManagerRow, its Home excerpt: no movement column — movement is League's
// alone, S-10 — and a 24pt avatar), divided by space, never by rules.

export interface StandingRow {
  userId: string;
  rank: number;
  wins: number;
  losses: number;
  ties: number;
  pointsFor: number;
  displayName: string;
  /** The worn crest beside the name (null: none, a bot, a deleted manager). */
  crestId?: string | null;
  isBot: boolean;
  isYou: boolean;
}

export interface StandingsCardProps {
  rows: StandingRow[];
  /** True when this mount was caused by a LEAGUE SWITCH, not Home's first
   * open (H5, Design Lead ruling 2026-09-29, Blocking 1) — rows render at
   * their final position with no stagger to replay. */
  skipEntrance?: boolean;
}

function record(r: StandingRow): string {
  return `${r.wins}–${r.losses}${r.ties ? `–${r.ties}` : ''}`;
}

export function StandingsCard({ rows, skipEntrance = false }: StandingsCardProps) {
  // DEV capture only (captureScript): the same push an excerpt row's tap runs.
  useCaptureAction('hometeam', (id) => {
    const r = rows.find((x) => x.userId === id);
    const href = r ? teamHref({ userId: r.userId, name: r.displayName, isYou: r.isYou }) : null;
    if (href) router.push(href);
  });
  const { reduced, stagger, spring } = useMotion();

  // Top 3, plus the caller's own row if they're outside it.
  const top3 = rows.slice(0, 3);
  const mine = rows.find((r) => r.isYou);
  const showMineSeparately = mine && !top3.some((r) => r.userId === mine.userId);
  const displayed = showMineSeparately ? [...top3, mine] : top3;

  return (
    <Card style={styles.card}>
      {/* The list's spoken name. A sliver over the card's top padding: nothing is drawn and nothing moves. */}
      <View accessible accessibilityRole="header" accessibilityLabel={STANDINGS_CARD_TITLE} style={styles.spokenTitle} testID="standings-card-title" />
      <View style={styles.rows}>
        {displayed.map((r, i) => {
          const entering = reduced || skipEntrance
            ? undefined
            : FadeInDown.delay(stagger.delayFor(i))
                .springify()
                .damping(spring.snappy.damping)
                .stiffness(spring.snappy.stiffness)
                .reduceMotion(ReduceMotion.System);
          const href = teamHref({ userId: r.userId, name: r.displayName, isYou: r.isYou });
          return (
            <Animated.View key={r.userId} entering={entering}>
              {/* S-10 / §9C ManagerRow: your row on `youTint` with the 1.5pt `you` ring, your
                  name bold, no "(you)"; season gains carry their sign (U-50), by sign colour. */}
              <ManagerRow
                excerpt
                rank={r.rank}
                name={r.displayName}
                crestId={r.crestId}
                isYou={r.isYou}
                record={record(r)}
                seasonGain={r.pointsFor}
                onPress={href ? () => router.push(href) : undefined}
                hint={href ? teamLinkLabel({ name: r.displayName, isYou: r.isYou }) : undefined}
              />
            </Animated.View>
          );
        })}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  // The board's excerpt: the rows run nearly to the card's edge (8 all round).
  card: {
    padding: space[3],
    borderRadius: radius.lg,
  },
  spokenTitle: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: space[3],
  },
  // The rows sit 2pt apart (space, never a rule line, §9C rule 2).
  rows: {
    gap: space[1],
  },
});

/* eslint-disable @typescript-eslint/no-use-before-define -- RN styles-at-bottom idiom: `styles` is declared below and only referenced inside the render, which runs after module init, so there is no TDZ. See CLAUDE.md ("ESLint (mobile)"). */
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { router } from 'expo-router';

import { radius, space } from '@/constants/tokens';
import { Card } from '@/components/sp/Card';
import { Text } from '@/components/sp/Text';
import { Button } from '@/components/sp/Button';
import { useTheme } from '@/components/sp/ThemeProvider';
import { useDraftingData } from '@/lib/home/useDraftingData';
import { TeamSoFarGrid } from '@/components/home/TeamSoFarGrid';
import { currentPickerFor, picksUntilTurn } from '@/lib/home/draftTurn';
import {
  YOURE_ON_THE_CLOCK, onTheClockLine, pickClockText, upNextHeadline, upNextLine, GO_TO_DRAFT_ROOM, DRAFTING_TAG,
} from '@/lib/home/homeCopy';

// Stockpile — <DraftingCard> (Phase 3b-2, state 7 — "draft in progress").
// One fetch of get_draft_clock + get_draft_order on mount — no live
// polling (the draft room itself is where a manager picks). Home's job
// here is just "should I go to the draft room right now", not to BE the
// draft room. The fetch itself (and its DEV-ONLY fixture seam) lives in
// useDraftingData, not here — Design Lead ruling, 2026-09-30.
//
// Home without the small lines (Giorgio, 2026-12-12): no "Draft is live" tag or
// "Drafting" chip, no round-and-pick line. On your turn: "You're on the clock"
// and the clock, big (it counts down from the fetched deadline). Otherwise one
// headline, "You're up in 3 picks". VoiceOver still says the round and pick.

export interface DraftingCardProps {
  leagueId: string;
  myUserId: string;
  numRounds: number;
}

export function DraftingCard({ leagueId, myUserId, numRounds }: DraftingCardProps) {
  const { colors } = useTheme();
  const { clock, order, myPicks } = useDraftingData(leagueId, myUserId);
  const deadlineAt = clock?.deadlineAt ?? null;
  const serverNow = clock?.serverNow ?? null;
  // Seconds since this clock was read: the big figure counts down, never stands still.
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    setElapsed(0);
    if (!deadlineAt) return;
    const readAt = Date.now();
    const id = setInterval(() => setElapsed(Math.floor((Date.now() - readAt) / 1000)), 1000);
    return () => clearInterval(id);
  }, [deadlineAt, serverNow]);

  if (!clock || !order) {
    return (
      <Card style={styles.card}>
        <Text variant="tag" style={{ color: colors.liveText }}>{DRAFTING_TAG}</Text>
      </Card>
    );
  }

  const turn = currentPickerFor(order, clock.picksMade, numRounds);
  const isMyTurn = turn.pickerId === myUserId;
  const atRead = deadlineAt ? (new Date(deadlineAt).getTime() - new Date(clock.serverNow).getTime()) / 1000 : null;
  const secondsLeft = atRead != null ? Math.max(0, Math.round(atRead) - elapsed) : clock.pickSeconds;
  // -1: your last pick is made and the draft goes on. Nothing to count down to, so no headline.
  const away = isMyTurn ? 0 : picksUntilTurn(order, clock.picksMade, numRounds, myUserId);

  return (
    <>
      <Card style={styles.card}>
        {isMyTurn ? (
          <View accessible accessibilityLabel={`${YOURE_ON_THE_CLOCK}. ${onTheClockLine(turn.round, turn.overallPick, secondsLeft)}`}>
            {/* B5 (Design Lead, 2026-09-30): the board's "You're on the
                clock" is in the live-text colour, not accent blue. */}
            <Text variant="title" style={{ color: colors.liveText }}>
              {YOURE_ON_THE_CLOCK}
            </Text>
            <Text variant="score.xl" style={styles.clock}>{pickClockText(secondsLeft)}</Text>
          </View>
        ) : away > 0 ? (
          <Text variant="title" accessibilityLabel={upNextLine(turn.round, numRounds, turn.overallPick, away)}>
            {upNextHeadline(away)}
          </Text>
        ) : null}

        {/* 16 under the headline (the card's own gap is 8). */}
        <View style={styles.action}>
          <Button label={GO_TO_DRAFT_ROOM} onPress={() => router.push('/(tabs)/league')} variant="primary" />
        </View>
      </Card>

      <TeamSoFarGrid bare symbols={myPicks} numRounds={numRounds} />
    </>
  );
}

const styles = StyleSheet.create({
  card: {
    padding: space[6],
    gap: space[3],
  },
  action: {
    marginTop: space[5] - space[3],
    borderRadius: radius.lg,
  },
  clock: {
    fontVariant: ['tabular-nums'],
  },
});

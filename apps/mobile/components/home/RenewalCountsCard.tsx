/* eslint-disable @typescript-eslint/no-use-before-define -- RN styles-at-bottom idiom: `styles` is declared below and only referenced inside the render, which runs after module init, so there is no TDZ. See CLAUDE.md ("ESLint (mobile)"). */
import { keepName } from '@/lib/account/keepName';
import { View, StyleSheet } from 'react-native';
import { router } from 'expo-router';
import { Card } from '@/components/sp/Card';
import { Text } from '@/components/sp/Text';
import { Button } from '@/components/sp/Button';
import { radius, space } from '@/constants/tokens';
import { countsLine, waitingHeadline, waitingOnSentence } from '@/lib/game/renewal';
import type { RosterResult } from '@/lib/game/useRenewalRoster';

/** R4 (Home, the commissioner while replies come in): "Waiting on …" and [See who's in],
 * which opens the reconcile list on the League tab. The tag and the counts line are
 * spoken only (Giorgio, 2026-12-12); with no one left to answer the card goes. Render
 * only: Home reads the roster once and shares it with PreDraftCard (GS-11). */
export function RenewalCountsCard({ roster: r }: { roster: Extract<RosterResult, { full_list: true }> }) {
  const waiting = r.people.filter((p) => p.group === 'pending').map((p) => p.display_name);
  const headline = waitingHeadline(waiting.map((n) => keepName(n)));
  if (headline === null) return null;
  return (
    <Card style={styles.card}>
      <Text variant="title" accessibilityLabel={`Season 2 · running back. ${countsLine(r.counts)}. ${waitingOnSentence(waiting)}`}>{headline}</Text>
      <View style={styles.action}>
        <Button label="See who's in" variant="secondary" onPress={() => router.push('/(tabs)/league')} />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  // The sp Card has no padding or radius of its own (callers set both); bare, the
  // text sat flush on the card edge (final sweep S-1, seen in the capture pass).
  card: { borderRadius: radius.lg, padding: space[6], gap: space[2] },
  action: { marginTop: space[5] - space[2] }, // 16 under the headline
});

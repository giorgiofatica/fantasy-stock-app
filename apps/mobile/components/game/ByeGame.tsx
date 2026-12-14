/* eslint-disable @typescript-eslint/no-use-before-define -- RN styles-at-bottom idiom: `styles` is declared below and only referenced inside the render, which runs after module init, so there is no TDZ. See CLAUDE.md ("ESLint (mobile)"). */
import { StyleSheet } from 'react-native';

import { space } from '@/constants/tokens';
import { useTheme } from '@/components/sp/ThemeProvider';
import { Text } from '@/components/sp/Text';
import { Card } from '@/components/sp/Card';
import { Avatar } from '@/components/sp/Avatar';
import { Scoreboard } from '@/components/sp/gn/Scoreboard';
import { YOUR_NAME_WEIGHT } from '@/lib/game/managerRow';
import { COPY } from '@/lib/game/gameCopy';
import { BYE_HALF } from '@/lib/game/matchupRosterView';

/** All matchups' bye: the same card as every other game, "Bye week" in the other half (Giorgio, 2026-12-12).
 * No total and no line under it; VoiceOver keeps "Bye week · no result". */
export function ByeGame({ name, mine, crestId }: { name: string; mine: boolean; crestId?: string | null }) {
  return (
    <Scoreboard
      size="compact"
      mine={mine}
      you={{ name, crestId, gain: 0 }}
      opponent={null}
      bye={{ label: BYE_HALF, line: COPY.byeNoResult }}
      blank="empty"
      spoken={COPY.byeNoResult}
    />
  );
}

/** The season recap's bye row, as it was (the recap is not approved to change): the team (yours shaded) and COPY.byeNoResult. */
export function RecapByeGame({ name, mine, crestId }: { name: string; mine: boolean; crestId?: string | null }) {
  const line = COPY.byeNoResult;
  const { colors } = useTheme();
  return (
    <Card style={[styles.bye, mine ? { backgroundColor: colors.youTint } : null]} accessible accessibilityLabel={`${name}, ${line}`}>
      <Avatar name={name} crest={crestId} size={32} tone={mine ? 'you' : 'opp'} ring={mine} />
      <Text variant="callout" numberOfLines={1} style={[styles.byeName, mine ? styles.byeNameMine : null]}>{name}</Text>
      <Text variant="caption" tone="secondary" numberOfLines={1}>{line}</Text>
    </Card>
  );
}

const styles = StyleSheet.create({
  bye: { flexDirection: 'row', alignItems: 'center', gap: space[3], paddingHorizontal: space[5], paddingVertical: space[4] },
  byeName: { flex: 1, minWidth: 0, fontWeight: '600' },
  byeNameMine: { fontWeight: YOUR_NAME_WEIGHT },
});

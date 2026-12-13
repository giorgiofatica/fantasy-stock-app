/* eslint-disable @typescript-eslint/no-use-before-define -- RN styles-at-bottom idiom: `styles` is declared below and only referenced inside the render, which runs after module init, so there is no TDZ. See CLAUDE.md ("ESLint (mobile)"). */
import { PixelRatio, StyleSheet, View } from 'react-native';

import { radius, space } from '@/constants/tokens';
import { Card } from '@/components/sp/Card';
import { Text } from '@/components/sp/Text';
import { useTheme } from '@/components/sp/ThemeProvider';
import { YOUR_TEAM_SO_FAR, roundSlotLabel, teamSoFarCaption } from '@/lib/home/homeCopy';

// The picks grid (Phase 3b-2, board B5): a slot per round, filled with the symbol
// once drafted, shared by Home and the draft room (3c-2, UX rule 4). The room
// passes its own title and caption ("Your roster · 1 of 6 · $2,000 per slot") and
// its empty slots read "Rd N". Home passes `bare` (Giorgio, 2026-12-12): no header
// and nothing in an empty slot; VoiceOver still hears both.
//
// Game Night (§9C, W4): a drafted slot is YOUR fill (`you`, its own `onYou` ink: rule 4,
// "every fill has its own ink"); an empty one is a `sunken` cell (the empty draft cells'
// token) with its round in `text2`. No outlines: separation by surface, not rules.

export interface TeamSoFarGridProps {
  /** Home: the slots alone. */
  bare?: boolean;
  /** The header (the room: "Your roster"). */
  title?: string;
  /** The header's caption (the room: "1 of 6 · $2,000 per slot"). */
  caption?: string;
  /** Your drafted symbols, in pick order. */
  symbols: readonly string[];
  numRounds: number;
}

export function TeamSoFarGrid({ bare = false, title, caption, symbols, numRounds }: TeamSoFarGridProps) {
  const { colors } = useTheme();
  // XXXL (XL check, 2026-10-05): see styles.slotWide. Default font scale (1)
  // keeps the 3-across grid, so the default layout does not move.
  const twoAcross = PixelRatio.getFontScale() >= 1.5;
  const slots = Array.from({ length: numRounds }, (_, i) => symbols[i] ?? null);
  return (
    <Card style={styles.card}>
      {bare ? (
        // The grid's spoken name. A sliver over the card's top padding: nothing is drawn and nothing moves.
        <View accessible accessibilityRole="header" accessibilityLabel={`${YOUR_TEAM_SO_FAR}, ${teamSoFarCaption(symbols.length, numRounds)}`} style={styles.spokenTitle} />
      ) : (
        <View style={styles.header}>
          <Text variant="headline">{title}</Text>
          <Text variant="caption" tone="secondary" subOf="headline">{caption}</Text>
        </View>
      )}
      <View style={[styles.slotGrid, bare ? styles.bareGrid : null]}>
        {slots.map((symbol, i) => {
          // Home (`bare`): each slot sits in an equal cell, so the row fills the card. The room keeps its own widths.
          const size = bare ? styles.slotFill : twoAcross ? styles.slotWide : null;
          const slot = symbol ? (
            <View key={i} style={[styles.slot, size, { backgroundColor: colors.you }]}>
              <Text variant="callout" subOf={bare ? 'headline' : undefined} numberOfLines={1} style={{ color: colors.onYou, fontWeight: '700' }}>
                {symbol}
              </Text>
            </View>
          ) : (
            <View key={i} accessible={bare} accessibilityLabel={bare ? roundSlotLabel(i + 1) : undefined} style={[styles.slot, size, { backgroundColor: colors.sunken }]}>
              {bare ? null : (
                <Text variant="callout" tone="secondary" numberOfLines={1}>
                  {roundSlotLabel(i + 1)}
                </Text>
              )}
            </View>
          );
          if (!bare) return slot;
          return <View key={i} style={twoAcross ? styles.cellWide : styles.cell}>{slot}</View>;
        })}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: {
    padding: space[6],
    gap: space[3],
    borderRadius: radius.lg,
  },
  // P3 (2026-11-06, AX5): the room's "1 of 6 · $1,000 per slot" ran off the card's right edge.
  // The caption wraps onto its own line, to the left, the same as Home's Members header.
  header: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: space[3],
    rowGap: space[1],
  },
  spokenTitle: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: space[6],
  },
  slotGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space[2],
  },
  // Home's grid: the gaps are the cells' padding, pulled back at the edges.
  bareGrid: {
    gap: 0,
    margin: -space[1],
  },
  cell: {
    width: '33.333%',
    padding: space[1],
  },
  cellWide: {
    width: '50%',
    padding: space[1],
  },
  slotFill: {
    width: '100%',
    flexGrow: 1,
  },
  // XXXL (XL check, 2026-10-05): at large Dynamic Type a 3-across tile is too
  // narrow for a ticker like NVDA, so the grid drops to 2 across.
  slotWide: {
    width: '48%',
  },
  // G-5 (pass-2 gate): a fixed-ratio tile in a wrapping row over-allocated the
  // grid's height (empty space under the slots) and set labels low. The board's
  // slot is a 40 pt row with its label centred; minHeight keeps large text growing.
  slot: {
    width: '31%',
    minHeight: 44,
    paddingVertical: space[2],
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space[1],
  },
});

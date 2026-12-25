/* eslint-disable @typescript-eslint/no-use-before-define -- RN styles-at-bottom idiom: `styles` is declared below and only referenced inside the render, which runs after module init, so there is no TDZ. See CLAUDE.md ("ESLint (mobile)"). */
import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { radius, space } from '@/constants/tokens';
import { CrestMark } from '@/components/crests/CrestMark';
import { CrestSheet } from '@/components/crests/CrestSheet';
import { Text } from '@/components/sp/Text';
import { useTheme } from '@/components/sp/ThemeProvider';
import { LOCKED_A11Y_VALUE, crestSpokenName, type CrestId } from '@/lib/crests/catalog';
import { collectionGroups, wornTile, type CrestTile, type MyCrests } from '@/lib/crests/holdings';

// Crests: the collection, on its own screen (his pick, 2026-12-03: a "Crests" row on Profile that opens it; the worn crest large
// at the top). Crests only, grouped by kind under the four approved headings, held in colour and locked in grey, the worn one
// ringed; a crest's name and line are one tap away, in the sheet (crest-info-1130.jsx). Every crest is visible from the first
// day; Recruiter is drawn only when the server says it can be earned (lib/crests/catalog.ts, parseAwardable).

/** The tile is a fixed picture box (a crest is never text, so Dynamic Type cannot grow it); 50pt clears the 44pt tap target. */
const CELL = 50;
const CREST_IN_CELL = CELL - 16;
const WORN_SIZE = 78;
const HEADING_MAX_SCALE = 2;

export interface CrestsScreenProps {
  mine: MyCrests;
  /** The server said Recruiter can be earned: draw it too (otherwise it is not in the collection). */
  showRecruiter?: boolean;
  /** Wears a held crest; true only if the server accepted it. */
  onWear: (id: CrestId) => Promise<boolean>;
}

export function CrestsScreen({ mine, showRecruiter = false, onWear }: CrestsScreenProps) {
  const { colors } = useTheme();
  const groups = collectionGroups(mine, showRecruiter);
  const worn = wornTile(mine, showRecruiter);
  const [selected, setSelected] = useState<CrestId | null>(null);
  const [open, setOpen] = useState(false);

  // The sheet reads the tile from the live collection, so a crest worn inside it turns to "Wearing" at once.
  const tile: CrestTile | null = selected ? groups.flatMap((g) => g.tiles).find((t) => t.def.id === selected) ?? null : null;

  const show = useCallback((id: CrestId) => {
    setSelected(id);
    setOpen(true);
  }, []);

  return (
    <View style={styles.root}>
      {worn ? (
        <View style={styles.wornBlock}>
          <CrestMark id={worn.def.id} size={WORN_SIZE} accessibilityLabel={crestSpokenName(worn.def.id)} />
          <Text variant="tag" color={colors.youText} maxFontSizeMultiplier={HEADING_MAX_SCALE}>
            Wearing
          </Text>
        </View>
      ) : null}
      {groups.map((group) => (
        <View key={group.kind} style={styles.group}>
          <Text variant="tag" tone="secondary" accessibilityRole="header" numberOfLines={0} maxFontSizeMultiplier={HEADING_MAX_SCALE}>
            {group.heading}
          </Text>
          <View style={styles.tiles}>
            {group.tiles.map((t) => (
              <Pressable
                key={t.def.id}
                onPress={() => show(t.def.id)}
                accessibilityRole="button"
                accessibilityLabel={crestSpokenName(t.def.id)}
                accessibilityState={{ selected: t.worn }}
                accessibilityValue={t.held ? undefined : { text: LOCKED_A11Y_VALUE }}
                testID={`crest-tile-${t.def.id}`}
                style={[
                  styles.tile,
                  { backgroundColor: colors.surface, borderColor: t.worn ? colors.you : colors.rim, borderWidth: t.worn ? 2 : 1 },
                ]}
              >
                <CrestMark id={t.def.id} size={CREST_IN_CELL} locked={!t.held} />
              </Pressable>
            ))}
          </View>
        </View>
      ))}
      <CrestSheet
        tile={tile}
        visible={open}
        onClose={() => setOpen(false)}
        onClosed={() => setSelected(null)}
        onWear={(t) => onWear(t.def.id)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    gap: space[4],
  },
  wornBlock: {
    alignItems: 'center',
    gap: space[1],
  },
  group: {
    gap: space[2],
  },
  tiles: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space[2],
  },
  tile: {
    width: CELL,
    height: CELL,
    borderRadius: radius.row,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

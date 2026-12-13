/* eslint-disable @typescript-eslint/no-use-before-define -- RN styles-at-bottom idiom: `styles` is declared below and only referenced inside the render, which runs after module init, so there is no TDZ. See CLAUDE.md ("ESLint (mobile)"). */
import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, { FadeInDown, ReduceMotion } from 'react-native-reanimated';
import { router } from 'expo-router';

import { space } from '@/constants/tokens';
import { RIM_WIDTH } from '@/constants/tokens/elevation';
import { Avatar } from '@/components/sp/Avatar';
import { PressableScale } from '@/components/sp/PressableScale';
import { Text } from '@/components/sp/Text';
import { useTheme } from '@/components/sp/ThemeProvider';
import { useMotion } from '@/components/sp/motion';
import { toneOf } from '@/components/sp/logic/gameNight';
import { formatMoney } from '@/components/sp/logic/money';
import { fontScaleKey } from '@/components/sp/logic/remeasureKey';
import { resultLetterInk } from '@/lib/game/weekResult';
import { SEASON_TILE_BYE, SEASON_TILE_UNSCORED } from '@/lib/home/homeCopy';
import { SCHEDULE_HREF, THIS_WEEK_HREF } from '@/lib/home/calmHome';
import {
  anchorIndex, GLYPH_MAX_SCALE, LABEL_MAX_SCALE, openingLayout, ROW_LEAD, SCORE_MIN_FONT_SCALE, TILE_GAP, TILE_RADIUS,
  SCORE_LINE, SCORE_PT, TILE_PAD, seasonScoreFit, stripGains, tileBottomWord,
  tileHint, tileLabel, tileMinHeight, tileTargetsMatchup, tileWeekText, tileWidths, type SeasonResult, type SeasonTile,
} from '@/lib/home/yourSeason';

// Stockpile — <YourSeason> (Home, decided A, 2026-11-03; PRODUCT_RULES "No chart on Home"). One
// row of tiles, one per week, scrolling sideways: a played week shows "Wk N" (a playoff week, its
// round's name), W / L / T and YOUR score; this week is your tint and a 1.5pt outline in your colour
// and carries the week's state (Live, Closed, Scoring), then the letter and your amount once it is
// final (never a score while it runs); the weeks ahead show who you play. No title row
// (2026-12-12): every tile but this week's opens League › Schedule. The tiles come from
// lib/home/yourSeason, fed by the same matchup rows League › Schedule reads.
//
// The row bleeds to the screen's edges with a 20pt leading inset (Wk 1 lines up with the
// content). It opens with this week's tile in view at the right and the next one peeking.
// Dynamic Type: a tile is 72pt × min(fontScale, 2.1) wide (a playoff round's name may widen its own), the score is one
// line fitted by the number rule (components/sp/logic/numberFit.ts: all the scores one size, the widest one's; own size, then
// 80%, then the cents drop; 8pt from the letters to the tile's edge; money never wraps), the W / L / T caps at 2.0×. The root is keyed
// by the font scale (a live change leaves containers at the old layout, remeasureKey.ts).

export interface YourSeasonProps {
  tiles: SeasonTile[];
  /** A league switch mounted this Home body: the tiles are already in place, no entrance. */
  skipEntrance?: boolean;
}

/** The live / ring marker, scaled with the type like the board's. */
const DOT = 9;

export function YourSeason({ tiles, skipEntrance = false }: YourSeasonProps) {
  const { fontScale, width } = useWindowDimensions();
  const { reduced, stagger, spring } = useMotion();
  // The schedule read failed or has no row for you: nothing at all (no skeleton).
  if (tiles.length === 0) return null;

  // Every amount on the strip (played weeks, and this week once final) is ONE group: one size, the cents all or none (number fit).
  const scoreFit = seasonScoreFit(stripGains(tiles), fontScale);
  const scoreTextByWeek = new Map<number, string>();
  tiles
    .filter((t) => t.kind === 'played' || (t.kind === 'this' && t.gain != null))
    .forEach((t, i) => scoreTextByWeek.set(t.week, scoreFit.texts[i]));

  const widths = tileWidths(tiles, fontScale);
  const { offset, trailing } = openingLayout({ tileCount: tiles.length, anchorIndex: anchorIndex(tiles), fontScale, viewportWidth: width, widths });
  return (
    // The root carries the scale key; the ScrollView inside takes its initial offset on that
    // remount (a scale change recomputes it, nothing is persisted).
    <View key={fontScaleKey(fontScale)} testID="your-season">
      <ScrollView
        horizontal
        // Only the tab's one main scroll view answers a tap on the clock (scroll to top); a second one cancels it.
        scrollsToTop={false}
        showsHorizontalScrollIndicator={false}
        // No paging, no snapping: a plain strip. The offset is a mount-time value.
        contentOffset={{ x: offset, y: 0 }}
        style={styles.bleed}
        contentContainerStyle={[styles.row, { paddingRight: trailing }]}
        testID="your-season-row"
      >
        {tiles.map((tile, i) => {
          const entering = reduced || skipEntrance
            ? undefined
            : FadeInDown.delay(stagger.delayFor(i))
                .springify()
                .damping(spring.snappy.damping)
                .stiffness(spring.snappy.stiffness)
                .reduceMotion(ReduceMotion.System);
          return (
            <Animated.View key={tile.week} entering={entering}>
              <Tile tile={tile} width={widths[i]} fontScale={fontScale} scoreText={scoreTextByWeek.get(tile.week)} scorePt={scoreFit.fontPt} />
            </Animated.View>
          );
        })}
      </ScrollView>
    </View>
  );
}

function Tile({ tile, width, fontScale, scoreText, scorePt }: { tile: SeasonTile; width: number; fontScale: number; scoreText?: string; scorePt: number }) {
  const { colors } = useTheme();
  const dot = DOT * Math.min(Math.max(fontScale, 1), 2);
  // The W / L / T is bold in the normal ink; only the score keeps its sign colour (pick A, #call-result-colour).
  const letterInk = (r: SeasonResult) => resultLetterInk(r, colors, true);

  const isThis = tile.kind === 'this';
  const upcoming = tile.kind === 'upcoming';
  // Fill and edge: played / unscored / bye on the surface with the card rim; this week on your
  // tint with a 1.5pt outline in your colour; the weeks ahead no fill, a 1pt line.
  const fill = isThis ? colors.youTint : upcoming ? undefined : colors.surface;
  const edge = isThis ? { width: 1.5, color: colors.you } : upcoming ? { width: 1, color: colors.line } : { width: RIM_WIDTH, color: colors.rim };

  // Your amount under the letter. The fitted size, explicit (it already holds the phone's text scale and the cap): useAmountFit's props,
  // by hand, because the strip's group is fitted in the parent. One line (the Text primitive clips a score, never "…"); VoiceOver reads
  // the full amount from the tile.
  const score = (gain: number) => (
    <Text
      variant="score.sm"
      color={colors[toneOf(gain)]}
      style={[styles.score, { fontSize: scorePt, lineHeight: Math.round((SCORE_LINE * scorePt) / SCORE_PT) }]}
      allowFontScaling={false}
      numberOfLines={1}
    >
      {scoreText ?? formatMoney(gain, { sign: 'always' })}
    </Text>
  );

  let middle: ReactNode = null;
  let bottom: ReactNode = null;
  switch (tile.kind) {
    case 'played':
      middle = <Glyph letter={tile.result} color={letterInk(tile.result)} />;
      bottom = score(tile.gain);
      break;
    case 'unscored':
      // A past week with no score yet: a dash, no score, never a W / L.
      middle = <Text variant="caption" tone="secondary" style={styles.word} maxFontSizeMultiplier={GLYPH_MAX_SCALE}>{SEASON_TILE_UNSCORED}</Text>;
      break;
    case 'bye':
      middle = <Text variant="caption" tone="secondary" style={styles.word} maxFontSizeMultiplier={GLYPH_MAX_SCALE} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={SCORE_MIN_FONT_SCALE}>{SEASON_TILE_BYE}</Text>;
      break;
    case 'upcoming':
      middle = <Avatar name={tile.opponent} crest={tile.opponentCrestId} size={26} tone="opp" />;
      // One line, cut at the tail (the default); VoiceOver reads the full name from the tile's label.
      bottom = (
        <Text variant="caption" tone="secondary" numberOfLines={1} maxFontSizeMultiplier={LABEL_MAX_SCALE} style={styles.name}>
          {tile.opponent}
        </Text>
      );
      break;
    case 'this':
      if (tile.middle === 'live') middle = <View style={{ width: dot, height: dot, borderRadius: dot / 2, backgroundColor: colors.live }} />;
      else if (tile.middle === 'ring') middle = <View style={{ width: dot, height: dot, borderRadius: dot / 2, borderWidth: 1.5, borderColor: colors.text2 }} />;
      else if (tile.middle === 'bye') middle = <Text variant="headline" style={styles.thisBye} maxFontSizeMultiplier={GLYPH_MAX_SCALE} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={SCORE_MIN_FONT_SCALE}>{SEASON_TILE_BYE}</Text>;
      else if (tile.result) middle = <Glyph letter={tile.result} color={letterInk(tile.result)} />;
      // Once final, your amount; until then the week's state in a word, never a score.
      if (tile.gain != null) bottom = score(tile.gain);
      else {
        const state = tileBottomWord(tile);
        if (state) bottom = <Text variant="caption" color={tile.showLive ? colors.liveText : colors.text2} style={styles.state} maxFontSizeMultiplier={LABEL_MAX_SCALE} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={SCORE_MIN_FONT_SCALE}>{state}</Text>;
      }
      break;
  }

  return (
    <PressableScale
      onPress={() => router.push(tileTargetsMatchup(tile) ? THIS_WEEK_HREF : SCHEDULE_HREF)}
      accessibilityRole="button"
      accessibilityLabel={tileLabel(tile)}
      accessibilityHint={tileHint(tile)}
      style={[styles.tile, { width, minHeight: tileMinHeight(fontScale), backgroundColor: fill }]}
      testID={`season-tile-${tile.week}`}
    >
      <View pointerEvents="none" style={[styles.edge, { borderWidth: edge.width, borderColor: edge.color }]} />
      <Text variant="caption" tone="secondary" style={styles.weekText} maxFontSizeMultiplier={LABEL_MAX_SCALE} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={SCORE_MIN_FONT_SCALE}>{tileWeekText(tile)}</Text>
      <View style={styles.middle}>{middle}</View>
      {/* Every tile keeps the bottom line's height, so the middle sits at one height across the row. */}
      <View style={styles.bottom}>{bottom ?? <Text variant="caption" style={styles.spacer} maxFontSizeMultiplier={LABEL_MAX_SCALE}>{' '}</Text>}</View>
    </PressableScale>
  );
}

function Glyph({ letter, color }: { letter: SeasonResult; color: string }) {
  // "Score weight": 22pt, ExtraBold, capped at 2.0× (the cap is an explicit size, cappedType.ts).
  return (
    <Text variant="score.lg" color={color} maxFontSizeMultiplier={GLYPH_MAX_SCALE} style={styles.glyph}>
      {letter}
    </Text>
  );
}

const styles = StyleSheet.create({
  // The row runs to the screen's edges: the Home content has a 20pt gutter, undone here, and
  // the row's own leading inset puts Wk 1 back on it.
  bleed: {
    marginHorizontal: -space[6],
    flexGrow: 0,
  },
  row: {
    paddingLeft: ROW_LEAD,
    paddingRight: ROW_LEAD,
    columnGap: TILE_GAP,
  },
  // flexGrow: every tile fills the row's height (the tallest tile, an upcoming one at large
  // text, sets it), so the row reads as one strip of equal tiles.
  tile: {
    flexGrow: 1,
    borderRadius: TILE_RADIUS,
    paddingTop: space[2],
    paddingBottom: space[2],
    paddingHorizontal: TILE_PAD,
    alignItems: 'center',
    justifyContent: 'space-between',
    overflow: 'hidden',
  },
  edge: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: TILE_RADIUS,
  },
  weekText: {
    textAlign: 'center',
  },
  middle: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bottom: {
    alignItems: 'center',
    alignSelf: 'stretch',
  },
  glyph: {
    fontSize: 22,
    lineHeight: 26,
  },
  score: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
    textAlign: 'center',
    alignSelf: 'stretch',
  },
  word: {
    fontWeight: '700',
    textAlign: 'center',
  },
  // This week's "Bye" (2026-12-12): no card says it, so it is drawn as heavy as the week's letter, not as a grey caption.
  thisBye: {
    fontWeight: '800',
    textAlign: 'center',
  },
  name: {
    textAlign: 'center',
    alignSelf: 'stretch',
  },
  state: {
    fontWeight: '800',
    textAlign: 'center',
  },
  spacer: {
    opacity: 0,
  },
});

/* eslint-disable @typescript-eslint/no-use-before-define -- RN styles-at-bottom idiom: `styles` is declared below and only referenced inside the render, which runs after module init, so there is no TDZ. See CLAUDE.md ("ESLint (mobile)"). */
import { useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';

import { radius, space } from '@/constants/tokens';
import { RIM_WIDTH } from '@/constants/tokens/elevation';
import { PressableScale } from '@/components/sp/PressableScale';
import { Text } from '@/components/sp/Text';
import { useTheme } from '@/components/sp/ThemeProvider';
import { formatMoney, formatPercent } from '@/components/sp/logic/money';
import { rosterHalfLabel, rosterHalfParts, rosterHalfShow, rosterHalfSlots, toneOf, type RosterColumn, type RosterColumns } from '@/components/sp/logic/gameNight';
import { useLargeText } from '@/components/sp/useLargeText';
import { fitAmounts, fitGroup, ownSize } from '@/components/sp/logic/numberFit';

// Stockpile — <RosterRow> and <GroupHead>, Game Night (§9C; Giorgio's Matchup ruling: "it
// lists your stocks as if they are like a football roster … and it stacks them up").
//
// A row is two mirrored halves — yours left, theirs right — each: ticker + company, and the
// week gain in `score.md` + week %. The centre is an EMPTY gap (Giorgio took the Design
// Lead's "Empty" for unslotted leagues). YOUR half always sits on the slab in your colour
// (`youTint`), win or lose (Giorgio, 2026-10-12: no per-row winner lighting; who leads is
// the Scoreboard's job). The slab runs off the LEFT screen edge (pass the screen `gutter` so
// it bleeds past it) with only its inner corners rounded. No row lines: rows divide by
// space (rule 2).
// No sparkline (Giorgio, 2026-10-12: "I don't want that like line thing there visible").
//
// Tapping a stock opens its player card: pass `onPress` per half. A half without `onPress`
// isn't pressable at all (nothing tappable does nothing).

export interface RosterHalf {
  ticker: string;
  company: string;
  /** Null = unknown: the half carries no figures (never a stand-in $0.00). */
  weekGain: number | null;
  /** Week change in percent (2.5 = +2.50%); null = unknown, as above. */
  weekPct: number | null;
  onPress?: () => void;
  /** false = who held what, without figures (a final week whose per-stock results can't be
   * reconciled — Giorgio, #call-mx-withheld, B). */
  figures?: boolean;
}

export interface RosterRowProps {
  left: RosterHalf | null;
  right: RosterHalf | null;
  /** The opponent's name: VoiceOver says whose half it is ("Yours, NVDA …" /
   * "Gianluigi B., NKE …"), since the shading that says it is visual only. */
  opponentName: string;
  /** The screen gutter your shaded half bleeds past (20 on a phone screen). */
  gutter?: number;
  /** One column, your stocks only, full width (a bye week — #call-mx-bye, B). */
  single?: boolean;
  /** An unmatched half is an open SLOT (slotted leagues): drawn dashed with "Empty". In an
   * unslotted league there are no slots — a side with fewer stocks this week (a mid-week sale)
   * just leaves space. Default true. */
  markEmpty?: boolean;
  /** The roster's two columns as ONE group each (rosterColumns), and which row this is: every row of a column shares one size and one
   * cents choice (the Design Lead's ruling, 2026-12-11). Absent: the row fits on its own. */
  columns?: RosterColumns & { at: number };
}

/** Giorgio's approved copy (#call-mx-empty, B): an open slot reads "Empty". */
export const EMPTY_SLOT = 'Empty';

/** A half is half a phone wide: the stock's name caps at 1.6× (the app's row ceiling). */
const ROW_TEXT_MAX_SCALE = 1.6;
/** score.md: 17pt, capped at 1.3× (constants/tokens/type.ts). */
const SCORE_MD_PT = 17;
const SCORE_MD_MAX = 1.3;
const SCORE_MD_LINE = 22;
/** The percent under it: caption 12pt / 16. */
const CAPTION_PT = 12;
const CAPTION_LINE = 16;
/** The number slot is at most this share of its half (styles.num maxWidth '64%'). */
const NUM_SHARE = 0.64;
/** The week percent's ceiling: the gain's own (score.md caps at 1.3×). */
const PCT_MAX_SCALE = 1.3;

/** The empty centre column (the 4pt scale). */
const CENTRE_GAP = space[4];

export function RosterRow({ left, right, opponentName, gutter = space[6], single = false, markEmpty = true, columns }: RosterRowProps) {
  if (single) {
    return (
      <View style={styles.row}>
        <Half half={left} mirror={false} shaded gutter={gutter} whose="Yours" single column={columns && { ...columns.left, at: columns.at }} />
      </View>
    );
  }
  return (
    <View style={styles.row}>
      <Half half={left} mirror={false} shaded gutter={gutter} whose="Yours" markEmpty={markEmpty} column={columns && { ...columns.left, at: columns.at }} />
      <View style={{ width: CENTRE_GAP }} />
      <Half half={right} mirror shaded={false} gutter={gutter} whose={opponentName} markEmpty={markEmpty} column={columns && { ...columns.right, at: columns.at }} />
    </View>
  );
}

/** VoiceOver's label for a half: whose it is first, then the stock and its week. */
export { rosterHalfLabel };

function Half({ half, mirror, shaded, gutter, whose, single = false, markEmpty = true, column }: { half: RosterHalf | null; mirror: boolean; shaded: boolean; gutter: number; whose: string; single?: boolean; markEmpty?: boolean; column?: RosterColumn & { at: number } }) {
  const { colors } = useTheme();
  // At the large text sizes a half stacks: the stock over its week (side by side, a long
  // number left the ticker no room).
  const stacked = useLargeText();
  const { fontScale } = useWindowDimensions();
  const [numWidth, setNumWidth] = useState<number | null>(null);
  const [halfWidth, setHalfWidth] = useState<number | null>(null);
  const slab = [
    styles.half,
    // Off the OUTER edge: the half extends past the gutter, its padding keeps the text put.
    mirror ? { marginRight: -gutter, paddingRight: gutter, paddingLeft: space[4] } : { marginLeft: -gutter, paddingLeft: gutter, paddingRight: space[4] },
    mirror ? styles.innerCornersRight : styles.innerCornersLeft,
    shaded ? { backgroundColor: colors.youTint } : null,
    single ? styles.halfSingle : null,
  ];
  if (!half && !markEmpty) return <View style={slab} />;
  if (!half) {
    // An open slot: a dashed edge and "Empty", on either side (#call-mx-empty, B). Your side
    // keeps its tint; the edge is the line colour that reads on both fills.
    return (
      <View
        testID={shaded ? 'roster-empty-yours' : 'roster-empty-theirs'}
        style={[slab, styles.emptyHalf, { borderColor: colors.borderStrong }, mirror ? styles.alignEndRow : null]}
        accessible
        accessibilityLabel={`${whose}, ${EMPTY_SLOT}`}
      >
        <Text variant="callout" tone="secondary" maxFontSizeMultiplier={ROW_TEXT_MAX_SCALE} style={styles.emptyText}>{EMPTY_SLOT}</Text>
      </View>
    );
  }

  // The number slot: the week, the "–" for an unknown week (secondary, no percent), or nothing at
  // all for a withheld final (the half is the stock alone).
  const show = rosterHalfShow(half);
  const figs = show.kind === 'figures' ? show : null;
  // Stacked, an unknown week's "–" takes the dollar line at the column's size, and the percent's line stays (rosterHalfSlots).
  const slots = rosterHalfSlots(show, stacked);
  const gainText = show.kind === 'figures' ? formatMoney(show.gain, { sign: 'always' }) : show.kind === 'unknown' ? show.text : '';
  // The week's amount and its percent are FITTED by the number rule (numberFit.ts): own size, then 80% (never under 11pt), then the
  // cents drop (a percent only shrinks). Stacked, the number slot is the half's full width (measured); side by side it is at most
  // 64% of the half less its two paddings. Nothing is shrunk before a width is known, and never by iOS's adjustsFontSizeToFit.
  const numRoom = stacked ? numWidth : halfWidth === null ? null : NUM_SHARE * (halfWidth - gutter - space[4]);
  // A column is the group, not a row (the Design Lead's ruling, 2026-12-11): with `column`, every row of the column is fitted against all
  // of its amounts, so the column shares ONE size and ONE cents choice; the row takes its own slot's form.
  const gainOwn = ownSize(SCORE_MD_PT, fontScale, SCORE_MD_MAX);
  const pctOwn = ownSize(CAPTION_PT, fontScale, PCT_MAX_SCALE);
  const pctText = figs ? formatPercent(figs.pct, { sign: 'always' }) : '';
  const gainFit = column && slots.groupSized
    ? (() => { const g = fitGroup({ texts: column.gains, room: numRoom, ownPt: gainOwn, face: 'ExtraBold' }); return { fontPt: g.fontPt, texts: [g.texts[column.at] ?? gainText] }; })()
    : fitAmounts({ texts: [gainText], room: numRoom, ownPt: gainOwn, face: 'ExtraBold', dropCents: figs !== null });
  const pctFit = column && slots.groupSized
    ? (() => { const g = fitGroup({ texts: column.pcts, room: numRoom, ownPt: pctOwn, face: 'Bold', dropCents: false }); return { fontPt: g.fontPt, texts: [g.texts[column.at] ?? pctText] }; })()
    : fitAmounts({ texts: [pctText], room: numRoom, ownPt: pctOwn, face: 'Bold', dropCents: false });
  const toneColor = figs ? colors[toneOf(figs.gain)] : colors.text2;
  const pctLine = Math.round(ownSize(CAPTION_LINE, fontScale, PCT_MAX_SCALE) * (pctFit.fontPt / ownSize(CAPTION_PT, fontScale, PCT_MAX_SCALE)));
  const name = (
    <View style={[styles.name, slots.nameGrows ? null : styles.nameStacked, mirror ? styles.alignEnd : null]}>
      <Text variant="ticker" numberOfLines={1} maxFontSizeMultiplier={ROW_TEXT_MAX_SCALE}>{half.ticker}</Text>
      <Text variant="caption" tone="secondary" numberOfLines={1} maxFontSizeMultiplier={ROW_TEXT_MAX_SCALE}>{half.company}</Text>
    </View>
  );
  const num = (
    // Stacked (large text): both numbers on the half's OUTER edge, the full width theirs.
    // Side by side: the week keeps its size and the company truncates first.
    <View
      style={stacked ? [styles.numStacked, mirror ? styles.alignEnd : styles.alignStart] : [styles.num, mirror ? null : styles.alignEnd]}
      onLayout={stacked ? (e) => setNumWidth(e.nativeEvent.layout.width) : undefined}
    >
      {/* The week: the number rule's size and form, explicit (it holds the text scale and the cap), one line, never "…". */}
      <Text
        variant="score.md"
        color={toneColor}
        numberOfLines={1}
        allowFontScaling={false}
        style={[{ fontSize: gainFit.fontPt, lineHeight: Math.round(ownSize(SCORE_MD_LINE, fontScale, SCORE_MD_MAX) * (gainFit.fontPt / ownSize(SCORE_MD_PT, fontScale, SCORE_MD_MAX))) }, mirror ? styles.textEnd : null]}
      >
        {gainFit.texts[0]}
      </Text>
      {/* The percent caps at 1.3× — the gain (score.md, 1.3×) is never the smaller of the two. An
          unknown week has no percent line. */}
      {figs ? (
        <Text variant="caption" color={toneColor} style={[styles.pct, { fontSize: pctFit.fontPt, lineHeight: pctLine }]} numberOfLines={1} allowFontScaling={false}>{pctFit.texts[0]}</Text>
      ) : slots.holdPctLine ? (
        // Stacked, the percent's line held empty: the half keeps the height it has once the price arrives. Space only.
        <View testID="roster-pct-held" style={{ height: pctLine }} />
      ) : null}
    </View>
  );
  const a11y = rosterHalfLabel(whose, half);
  const content = rosterHalfParts({ figures: show.kind !== 'none', stacked, mirror }).map((p) => (p === 'name' ? name : num));
  const layout = stacked ? styles.contentStacked : styles.content;

  if (!half.onPress) {
    return (
      <View testID={shaded ? 'roster-yours' : undefined} style={[slab, layout]} accessible accessibilityLabel={a11y} onLayout={(e) => setHalfWidth(e.nativeEvent.layout.width)}>
        {content[0]}
        {content[1]}
      </View>
    );
  }
  return (
    <PressableScale testID={shaded ? 'roster-yours' : undefined} style={[slab, layout]} onPress={half.onPress} accessibilityRole="button" accessibilityLabel={a11y} onLayout={(e) => setHalfWidth(e.nativeEvent.layout.width)}>
      {content[0]}
      {content[1]}
    </PressableScale>
  );
}

export interface GroupHeadProps {
  /** The slot group, e.g. "Tech ×3" or "$100–$200" (the league's own slot labels). */
  label: string;
}

/** Slotted leagues: the slot group as a `tag` in an `inset` pill with a `rim`, centred across
 * both columns — the group IS the position label (Giorgio's row-order ruling). */
export function GroupHead({ label }: GroupHeadProps) {
  const { colors } = useTheme();
  return (
    <View style={styles.groupWrap} accessibilityRole="header">
      <View style={[styles.groupPill, { backgroundColor: colors.inset, borderColor: colors.rim }]}>
        <Text variant="tag">{label}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  // A single column (a bye week) runs to the RIGHT screen edge too: the row is the slab.
  halfSingle: {
    marginRight: 0,
  },
  emptyHalf: {
    borderWidth: 1.5,
    borderStyle: 'dashed',
    justifyContent: 'center',
  },
  alignEndRow: {
    alignItems: 'flex-end',
  },
  emptyText: {
    fontWeight: '600',
  },
  half: {
    flex: 1,
    minWidth: 0,
    minHeight: 64,
    paddingVertical: space[4],
  },
  content: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[3],
  },
  contentStacked: {
    gap: space[2],
  },
  // The week keeps its size; the company truncates first. Only a number wider than 64% of
  // the half (a seven-figure week) shrinks to fit.
  num: {
    flexShrink: 0,
    maxWidth: '64%',
  },
  numStacked: {
    alignSelf: 'stretch',
  },
  alignStart: {
    alignItems: 'flex-start',
  },
  innerCornersLeft: {
    borderTopRightRadius: radius.row,
    borderBottomRightRadius: radius.row,
  },
  innerCornersRight: {
    borderTopLeftRadius: radius.row,
    borderBottomLeftRadius: radius.row,
  },
  name: {
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
    gap: space[1],
  },
  // Stacked (a column): the name keeps its own height, so the week sits right under it (rosterHalfSlots).
  nameStacked: {
    flexGrow: 0,
  },
  alignEnd: {
    alignItems: 'flex-end',
  },
  pct: {
    fontWeight: '700',
  },
  textEnd: {
    textAlign: 'right',
  },
  groupWrap: {
    alignItems: 'center',
    paddingTop: space[4],
    paddingBottom: space[1],
  },
  groupPill: {
    borderRadius: radius.pill,
    borderWidth: RIM_WIDTH,
    paddingHorizontal: space[4],
    paddingVertical: space[2],
  },
});

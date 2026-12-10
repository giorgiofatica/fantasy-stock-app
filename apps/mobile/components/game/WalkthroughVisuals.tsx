/* eslint-disable @typescript-eslint/no-use-before-define -- RN styles-at-bottom idiom: `styles` is declared below and only referenced inside the render, which runs after module init, so there is no TDZ. See CLAUDE.md ("ESLint (mobile)"). */
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { radius, space } from '@/constants/tokens';
import { Text } from '@/components/sp/Text';
import { useTheme } from '@/components/sp/ThemeProvider';
import { keepTime } from '@/lib/game/keepDots';
import type { HiddenPicture } from '@/lib/game/walkthroughs';
import { weekPictureDays } from '@/lib/game/weekPicture';
import { useLeagueContext } from '@/lib/LeagueContext';
import { serverNow } from '@/lib/market/marketWatch';
import { marketOpensLabel } from '@/lib/money/marketOpensLabel';
import { nextOpening } from '@/lib/time/marketWeek';
import { useDeviceTimeZone } from '@/lib/time/useDeviceTimeZone';

// The walkthroughs' own pictures (the Design Lead's board, docs/design/screens/walkthroughs-1201.jsx, `Pic`): small, built
// from the app's own pieces (a stock row, a "+", chips, bars), example names and numbers only. The four FORMAT pictures
// (budget cap, price tiers, Equal stakes, the matchup) are not drawn here: those pages show Create league's own picture and
// its approved description (PICTURE_INFO). What is drawn here is NOT read aloud: the page's line carries the meaning (the
// popup hides this view from VoiceOver), so no picture has words of its own to approve. Labels inside a picture stop at 1.4x so a diagram keeps its shape at the
// accessibility sizes (like InfoVisuals); the page's line is the part that grows the whole way.

const VIS = 1.4;

function V({ children, bold, color, tone }: { children: ReactNode; bold?: boolean; color?: string; tone?: 'secondary' }) {
  return (
    <Text variant="callout" tone={tone} color={color} maxFontSizeMultiplier={VIS} style={bold ? styles.bold : undefined}>
      {children}
    </Text>
  );
}

/** The round glyph at the start of a row: a "+", a "−", or a number. */
function Dot({ bg, ink, glyph }: { bg: string; ink: string; glyph: string }) {
  return (
    <View style={[styles.dot, { backgroundColor: bg }]}>
      <Text variant="callout" color={ink} maxFontSizeMultiplier={VIS} style={styles.dotGlyph}>
        {glyph}
      </Text>
    </View>
  );
}

function Row({ lead, sym, right, faded }: { lead: ReactNode; sym: string; right?: ReactNode; faded?: boolean }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.row, { backgroundColor: colors.surface, borderColor: colors.border }, faded ? styles.faded : null]}>
      {lead}
      <V bold>{sym}</V>
      <View style={styles.grow} />
      {right}
    </View>
  );
}

function Chip({ children, tint, dashed }: { children: ReactNode; tint?: boolean; dashed?: boolean }) {
  const { colors } = useTheme();
  return (
    <View
      style={[
        styles.chip,
        { backgroundColor: dashed ? 'transparent' : tint ? colors.accentTint : colors.surface, borderColor: dashed ? colors.borderStrong : colors.border },
        dashed ? styles.dashed : null,
      ]}
    >
      <V bold tone={dashed ? 'secondary' : undefined}>{children}</V>
    </View>
  );
}

function Bar({ share }: { share: number }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.bar, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <View style={{ width: `${share * 100}%`, height: '100%', backgroundColor: colors.accent }} />
    </View>
  );
}

/** When a claim made now would fill: the next opening on the server's calendar, in the phone's zone. Nothing when unknown. */
function ClaimFills() {
  const { market, marketCalendar } = useLeagueContext();
  const zone = useDeviceTimeZone();
  const opens = marketOpensLabel(nextOpening(serverNow(market), marketCalendar), zone);
  if (!opens) return null;
  return (
    // On the square card the row can be too narrow for it: it wraps (never past the row, never "…"), and the time stays whole.
    <Text variant="caption" tone="secondary" maxFontSizeMultiplier={VIS} style={styles.fills}>
      {keepTime(`fills ${opens}`)}
    </Text>
  );
}

export function WalkthroughPictureView({ picture, weekWindow = null }: { picture: HiddenPicture; weekWindow?: { weekStart: string; weekEnd: string } | null }) {
  const { colors } = useTheme();
  const zone = useDeviceTimeZone(); // the week's days are read in the phone's zone, as the line's times are
  const plus = <Dot bg={colors.accent} ink={colors.onAccent} glyph="+" />;
  const claimPlus = <Dot bg={colors.claim} ink={colors.onClaim} glyph="+" />;
  const minus = <Dot bg={colors.lossFill} ink={colors.onYou} glyph="−" />;
  const num = (n: string) => <Dot bg={colors.inset} ink={colors.text} glyph={n} />;
  const price = <V bold>$187.20</V>;
  const wrap = (children: ReactNode) => <View style={[styles.box, { backgroundColor: colors.inset }]}>{children}</View>;

  switch (picture) {
    case 'buy':
      return wrap(<Row lead={plus} sym="AMGN" right={price} />);
    case 'sell':
      // The buy row with the sell mark (the red "−" Portfolio's sale pictures and the Stocks drop page already use).
      return wrap(<Row lead={minus} sym="AMGN" right={price} />);
    case 'claim':
      // No 1/2 numbers (Giorgio, 2026-12-01, "remove numbers"): each row leads with the claim's plus. The page's line already says
      // claims fill in waiver order, so the picture adds nothing the line lacks.
      return wrap(
        <>
          <Row lead={claimPlus} sym="AMGN" right={<ClaimFills />} />
          <Row lead={claimPlus} sym="SHOP" right={<ClaimFills />} />
        </>,
      );
    case 'drop':
      return wrap(
        <>
          <Row lead={claimPlus} sym="AMGN" />
          <Row lead={minus} sym="DIS" />
        </>,
      );
    case 'clock':
      return wrap(
        <View style={styles.clockRow}>
          <View style={[styles.ring, { borderColor: colors.lossFill }]}>
            <V bold>0:00</V>
          </View>
          <View style={styles.clockList}>
            <Row lead={num('1')} sym="NVDA" />
            <Row lead={num('2')} sym="AMD" faded />
          </View>
        </View>,
      );
    case 'week':
      return wrap(
        <View style={styles.cols}>
          {weekPictureDays(weekWindow, zone).map((d) => (
            <View key={d.label} style={[styles.col, { flex: d.weight }]}>
              <View style={[styles.day, { backgroundColor: colors.accent }]} />
              <Text variant="caption" maxFontSizeMultiplier={VIS} numberOfLines={1} style={styles.bold}>
                {d.label}
              </Text>
            </View>
          ))}
        </View>,
      );
    case 'saleBudget':
      return wrap(
        <>
          <Row lead={minus} sym="DIS" />
          <Bar share={0.58} />
        </>,
      );
    case 'saleTiers':
      return wrap(
        <>
          <Row lead={minus} sym="DIS" />
          <View style={styles.chips}>
            <Chip>$0–$100 · KO</Chip>
            <Chip dashed>$100–$200</Chip>
          </View>
        </>,
      );
    case 'saleEqual':
      return wrap(
        <>
          <Row lead={minus} sym="NVDA" />
          <View style={[styles.slot, { borderColor: colors.borderStrong }]}>
            <V bold tone="secondary">NVDA slot</V>
          </View>
        </>,
      );
  }
}

const styles = StyleSheet.create({
  box: { borderRadius: radius.lg, padding: space[4], gap: space[3] },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[3],
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingVertical: space[2],
    paddingHorizontal: space[3],
  },
  faded: { opacity: 0.5 },
  grow: { flex: 1 },
  fills: { flexShrink: 1, textAlign: 'right' },
  bold: { fontWeight: '700' },
  dot: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  dotGlyph: { fontWeight: '800' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
  chip: { borderRadius: radius.md, borderWidth: 1, paddingVertical: space[2], paddingHorizontal: space[3] },
  dashed: { borderStyle: 'dashed', borderWidth: 1.5 },
  bar: { height: 14, borderRadius: 7, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  cols: { flexDirection: 'row', gap: space[3] },
  col: { flex: 1, alignItems: 'center', gap: space[2] },
  day: { width: '100%', height: 28, borderRadius: radius.sm },
  clockRow: { flexDirection: 'row', alignItems: 'center', gap: space[4] },
  ring: { width: 56, height: 56, borderRadius: 28, borderWidth: 4, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  clockList: { flex: 1, gap: space[2] },
  slot: { borderRadius: radius.md, borderWidth: 1.5, borderStyle: 'dashed', paddingVertical: space[2], paddingHorizontal: space[3] },
});

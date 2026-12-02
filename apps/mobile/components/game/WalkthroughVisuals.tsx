/* eslint-disable @typescript-eslint/no-use-before-define -- RN styles-at-bottom idiom: `styles` is declared below and only referenced inside the render, which runs after module init, so there is no TDZ. See CLAUDE.md ("ESLint (mobile)"). */
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { radius, space } from '@/constants/tokens';
import { Text } from '@/components/sp/Text';
import { useTheme } from '@/components/sp/ThemeProvider';
import type { WalkthroughPicture } from '@/lib/game/walkthroughs';

// The walkthroughs' pictures (the Design Lead's board, docs/design/screens/walkthroughs-1201.jsx, `Pic`): small, built
// from the app's own pieces (a stock row, a "+", chips, bars), example names and numbers only. They are drawn for the
// eye and are NOT read aloud: the page's line carries the meaning (the popup hides this view from VoiceOver), so no
// picture has words of its own to approve. Labels inside a picture stop at 1.4x so a diagram keeps its shape at the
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

export function WalkthroughPictureView({ picture }: { picture: WalkthroughPicture }) {
  const { colors } = useTheme();
  const plus = <Dot bg={colors.accent} ink={colors.onAccent} glyph="+" />;
  // A claim's "+" is the amber one (the claims app's own colour is not on main yet; the warn tone is its stand-in).
  const claimPlus = <Dot bg={colors.warnText} ink={colors.surface} glyph="+" />;
  const minus = <Dot bg={colors.lossFill} ink={colors.onYou} glyph="−" />;
  const num = (n: string) => <Dot bg={colors.inset} ink={colors.text} glyph={n} />;
  const fills = (
    <Text variant="caption" tone="secondary" maxFontSizeMultiplier={VIS} numberOfLines={1}>
      fills Mon 9:30 AM ET
    </Text>
  );
  const price = <V bold>$187.20</V>;
  const wrap = (children: ReactNode) => <View style={[styles.box, { backgroundColor: colors.inset }]}>{children}</View>;

  switch (picture) {
    case 'buy':
      return wrap(<Row lead={plus} sym="AMGN" right={price} />);
    case 'claim':
      // No 1/2 numbers (Giorgio, 2026-12-01, "remove numbers"): each row leads with the claim's plus. The page's line already says
      // claims fill in waiver order, so the picture adds nothing the line lacks.
      return wrap(
        <>
          <Row lead={claimPlus} sym="AMGN" right={fills} />
          <Row lead={claimPlus} sym="SHOP" right={fills} />
        </>,
      );
    case 'drop':
      return wrap(
        <>
          <Row lead={claimPlus} sym="AMGN" />
          <Row lead={minus} sym="DIS" />
        </>,
      );
    case 'budget':
      return wrap(
        <>
          <Bar share={0.72} />
          <View style={styles.chips}>
            {['AMGN', 'DIS', 'KO', 'PYPL'].map((s) => (
              <Chip key={s}>{s}</Chip>
            ))}
          </View>
        </>,
      );
    case 'tiers':
    case 'tiersCat':
      return wrap(
        <View style={styles.chips}>
          <Chip>$0–$100</Chip>
          <Chip tint>$100–$200 · AMGN</Chip>
          {picture === 'tiersCat' ? (
            <>
              <Chip>Health</Chip>
              <Chip>Tech</Chip>
            </>
          ) : (
            <Chip>$200+</Chip>
          )}
        </View>,
      );
    case 'equal':
      return wrap(
        <View style={styles.cols}>
          {['NVDA', 'KO', 'AMGN'].map((s) => (
            <View key={s} style={styles.col}>
              <View style={[styles.stake, { backgroundColor: colors.accent }]} />
              <V bold>{s}</V>
            </View>
          ))}
        </View>,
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
          {['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].map((d) => (
            <View key={d} style={styles.col}>
              <View style={[styles.day, { backgroundColor: colors.accent }]} />
              <Text variant="caption" maxFontSizeMultiplier={VIS} style={styles.bold}>
                {d}
              </Text>
            </View>
          ))}
        </View>,
      );
    case 'match':
      return wrap(
        <>
          <Row lead={<Dot bg={colors.you} ink={colors.onYou} glyph="RB" />} sym="You" right={<V bold color={colors.gain}>+$412.30</V>} />
          <Row lead={<Dot bg={colors.inset} ink={colors.text} glyph="PM" />} sym="Paolo M." right={<V bold color={colors.gain}>+$268.10</V>} faded />
        </>,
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
  bold: { fontWeight: '700' },
  dot: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  dotGlyph: { fontWeight: '800' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
  chip: { borderRadius: radius.md, borderWidth: 1, paddingVertical: space[2], paddingHorizontal: space[3] },
  dashed: { borderStyle: 'dashed', borderWidth: 1.5 },
  bar: { height: 14, borderRadius: 7, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  cols: { flexDirection: 'row', gap: space[3] },
  col: { flex: 1, alignItems: 'center', gap: space[2] },
  stake: { width: '100%', height: 44, borderRadius: radius.sm },
  day: { width: '100%', height: 28, borderRadius: radius.sm },
  clockRow: { flexDirection: 'row', alignItems: 'center', gap: space[4] },
  ring: { width: 56, height: 56, borderRadius: 28, borderWidth: 4, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  clockList: { flex: 1, gap: space[2] },
  slot: { borderRadius: radius.md, borderWidth: 1.5, borderStyle: 'dashed', paddingVertical: space[2], paddingHorizontal: space[3] },
});

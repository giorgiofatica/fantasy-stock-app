/* eslint-disable @typescript-eslint/no-use-before-define -- RN styles-at-bottom idiom: `styles` is declared below and only referenced inside the render, which runs after module init, so there is no TDZ. See CLAUDE.md ("ESLint (mobile)"). */
import { useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';

import { radius, space } from '@/constants/tokens';
import { Icon } from '@/components/sp/Icon';
import { Text } from '@/components/sp/Text';
import { useTheme } from '@/components/sp/ThemeProvider';
import { keepTime } from '@/lib/game/keepDots';
import { MARK_FONT, RACE_MIN_HEIGHT, TRACK_START, raceColumns, raceGeometry } from '@/lib/game/raceGeometry';
import { CLAIM_SYMBOLS, LIST_ROWS, QUEUE_SYMBOLS, SALE, SWAP } from '@/lib/game/walkthroughExamples';
import type { HiddenPicture } from '@/lib/game/walkthroughs';
import { weekPictureDays } from '@/lib/game/weekPicture';
import { useLeagueContext } from '@/lib/LeagueContext';
import { serverNow } from '@/lib/market/marketWatch';
import { marketOpensLabel } from '@/lib/money/marketOpensLabel';
import { nextOpening } from '@/lib/time/marketWeek';
import { useDeviceTimeZone } from '@/lib/time/useDeviceTimeZone';

// The walkthroughs' own pictures (the Design Lead's board, docs/design/screens/walkthrough-fill-1210.jsx, `Pic`, approved by
// Giorgio 2026-12-10: every page FILLS the one square card). Each is drawn to fill the panel the popup gives it, built
// from the app's own pieces (a stock row, a "+", chips, bars), example names and numbers only. The four FORMAT pictures
// (budget cap, price tiers, Equal stakes, the matchup) are not drawn here: those pages show Create league's own picture and
// its approved description (PICTURE_INFO). What is drawn here is NOT read aloud: the page's line carries the meaning (the
// popup hides this view from VoiceOver), so no picture has words of its own to approve. Labels inside a picture stop at 1.4x so a diagram keeps its shape at the
// accessibility sizes (like InfoVisuals); the page's line is the part that grows the whole way.

const VIS = 1.4;

/** One label inside a picture. */
function V({ children, variant = 'callout', tone, color }: { children: ReactNode; variant?: 'callout' | 'caption' | 'body' | 'ticker' | 'title'; tone?: 'secondary'; color?: string }) {
  return (
    <Text variant={variant} tone={tone} color={color} maxFontSizeMultiplier={VIS} style={variant === 'caption' ? undefined : styles.bold}>
      {children}
    </Text>
  );
}

/** The round glyph at the start of a row: a "+", a "−", or a number. */
function Dot({ bg, ink, glyph, small }: { bg: string; ink: string; glyph: string; small?: boolean }) {
  return (
    <View style={[styles.dot, small && styles.dotSmall, { backgroundColor: bg }]}>
      <Text variant="body" color={ink} maxFontSizeMultiplier={VIS} style={styles.dotGlyph}>
        {glyph}
      </Text>
    </View>
  );
}

/** A stock's row: the lead glyph, the ticker (with the company under it when there is room for one), and what is on the right. */
function Row({ lead, sym, name, right, faded, short, dashed }: { lead: ReactNode; sym: string; name?: string; right?: ReactNode; faded?: boolean; short?: boolean; dashed?: boolean }) {
  const { colors } = useTheme();
  return (
    <View
      style={[
        styles.row,
        short && styles.rowShort,
        dashed ? [styles.dashed, { borderColor: colors.borderStrong }] : { backgroundColor: colors.surface, borderColor: colors.border },
        faded ? styles.faded : null,
      ]}
    >
      {lead}
      <View style={styles.names}>
        {dashed ? <V variant="body" tone="secondary">{sym}</V> : <V variant="ticker">{sym}</V>}
        {name ? <V variant="caption" tone="secondary">{name}</V> : null}
      </View>
      <View style={styles.grow} />
      {right}
    </View>
  );
}

function Amount({ children, tone }: { children: string; tone?: 'secondary' }) {
  return (
    <V variant="body" tone={tone}>
      {children}
    </V>
  );
}

/** "This pays for that", between the two rows of a sale or a swap. */
function Arrow() {
  return (
    <View style={styles.arrow}>
      <Icon name="arrowDown" size="headline" tone="text2" />
    </View>
  );
}

function Chip({ children, dashed }: { children: ReactNode; dashed?: boolean }) {
  const { colors } = useTheme();
  return (
    <View
      style={[
        styles.chip,
        { backgroundColor: dashed ? 'transparent' : colors.surface, borderColor: dashed ? colors.borderStrong : colors.border },
        dashed ? styles.dashed : null,
      ]}
    >
      <V tone={dashed ? 'secondary' : undefined}>{children}</V>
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

/** A disc at a line's end, or the W: fixed-size marks of the drawing, centred on a point. */
function Mark({ x, y, r, bg, ring, ink, label }: { x: number; y: number; r: number; bg: string; ring: string; ink: string; label: string }) {
  return (
    <View style={[styles.mark, { left: x - r, top: y - r, width: r * 2, height: r * 2, borderRadius: r, backgroundColor: bg, borderColor: ring }]}>
      <Text variant="caption" color={ink} allowFontScaling={false} style={styles.markText}>
        {label}
      </Text>
    </View>
  );
}

/**
 * The week as a race (lib/game/raceGeometry.ts): both lines from the week's first opening to a chequered line at its last close,
 * yours finishing higher with the W. The days under it are the ones the line above the picture names (weekPictureDays), in the
 * phone's zone. It takes whatever height the card leaves it.
 */
function Race({ weekWindow }: { weekWindow: { weekStart: string; weekEnd: string } | null }) {
  const { colors } = useTheme();
  const zone = useDeviceTimeZone(); // the week's days are read in the phone's zone, as the line's times are
  const days = weekPictureDays(weekWindow, zone);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const columns = size.width > 0 ? raceColumns(days, size.width) : [];
  const g = size.width > 0 && size.height > 0 ? raceGeometry(size.width, size.height) : null;
  return (
    <View style={styles.race}>
      <View style={styles.pitch} onLayout={(e) => setSize({ width: Math.round(e.nativeEvent.layout.width), height: Math.round(e.nativeEvent.layout.height) })}>
        {g ? (
          <>
            {columns.map((c, i) => (i % 2 ? <View key={c.label} style={[styles.band, { left: c.x, width: c.width, backgroundColor: colors.surface }]} /> : null))}
            <Svg width={size.width} height={size.height} style={StyleSheet.absoluteFill}>
              {g.flags.map((f) => (
                <Rect key={f.y} x={f.x} y={f.y} width={f.w} height={f.h} fill={colors.text} />
              ))}
              <Path d={g.opp} fill="none" stroke={colors.text2} strokeWidth={2.5} strokeLinecap="round" />
              <Path d={g.you} fill="none" stroke={colors.you} strokeWidth={4} strokeLinecap="round" />
            </Svg>
            <Mark x={g.oppEnd.x} y={g.oppEnd.y} r={g.discR} bg={colors.surface} ring={colors.text2} ink={colors.text} label="MR" />
            <Mark x={g.youEnd.x} y={g.youEnd.y} r={g.discR} bg={colors.you} ring={colors.surface} ink={colors.onYou} label="RB" />
            <Mark x={g.badge.x} y={g.badge.y} r={g.badge.r} bg={colors.gain} ring={colors.gain} ink={colors.surface} label="W" />
          </>
        ) : null}
      </View>
      <View style={styles.days}>
        {columns.map((c) => (
          <View key={c.label} style={[styles.dayLabel, { width: c.width }]}>
            <Text variant="callout" maxFontSizeMultiplier={VIS} numberOfLines={1} style={styles.bold}>
              {c.label}
            </Text>
          </View>
        ))}
      </View>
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
    <Text variant="callout" tone="secondary" maxFontSizeMultiplier={VIS} style={styles.fills}>
      {keepTime(`fills ${opens}`)}
    </Text>
  );
}

export function WalkthroughPictureView({ picture, weekWindow = null }: { picture: HiddenPicture; weekWindow?: { weekStart: string; weekEnd: string } | null }) {
  const { colors } = useTheme();
  const plus = <Dot bg={colors.accent} ink={colors.onAccent} glyph="+" />;
  const claimPlus = <Dot bg={colors.claim} ink={colors.onClaim} glyph="+" />;
  const minus = <Dot bg={colors.lossFill} ink={colors.onYou} glyph="−" />;
  // The buy and sell pictures: the list the line talks about, the first row in full.
  const list = (lead: ReactNode) =>
    LIST_ROWS.map((r, i) => <Row key={r.sym} lead={lead} sym={r.sym} name={r.name} right={<Amount>{r.price}</Amount>} faded={i > 0} />);
  const sold = <Row lead={minus} sym={SWAP.out.sym} name={SWAP.out.name} />;

  switch (picture) {
    case 'buy':
      return <>{list(plus)}</>;
    case 'sell':
      // The buy list with the sell mark (the red "−" Portfolio's sale pictures and the Stocks drop page already use).
      return <>{list(minus)}</>;
    case 'claim':
      // No 1/2 numbers (Giorgio, 2026-12-01, "remove numbers"): each row leads with the claim's plus. The page's line already says
      // claims fill in waiver order, so the picture adds nothing the line lacks.
      return (
        <>
          {CLAIM_SYMBOLS.map((sym) => (
            <Row key={sym} lead={claimPlus} sym={sym} right={<ClaimFills />} />
          ))}
        </>
      );
    case 'drop':
      // The drop first, an arrow, then the claim it pays for. No amounts: only Equal stakes moves the whole sale across.
      return (
        <>
          {sold}
          <Arrow />
          <Row lead={claimPlus} sym={SWAP.in.sym} name={SWAP.in.name} />
        </>
      );
    case 'dropEqual':
      return (
        <>
          <Row lead={minus} sym={SWAP.out.sym} name={SWAP.out.name} right={<Amount>{SWAP.amount}</Amount>} />
          <Arrow />
          <Row lead={claimPlus} sym={SWAP.in.sym} name={SWAP.in.name} right={<Amount>{SWAP.amount}</Amount>} />
        </>
      );
    case 'clock':
      return (
        <View style={styles.clockRow}>
          <View style={[styles.ring, { borderColor: colors.lossFill }]}>
            <V variant="title">0:00</V>
          </View>
          <View style={styles.clockList}>
            {QUEUE_SYMBOLS.map((sym, i) => (
              <Row key={sym} short lead={<Dot small bg={colors.inset} ink={colors.text} glyph={String(i + 1)} />} sym={sym} faded={i > 0} />
            ))}
          </View>
        </View>
      );
    case 'week':
      return <Race weekWindow={weekWindow} />;
    case 'saleBudget':
      return (
        <>
          {sold}
          <Arrow />
          <Bar share={0.58} />
        </>
      );
    case 'saleTiers':
      return (
        <>
          {sold}
          <Arrow />
          <View style={styles.chips}>
            <Chip>$0–$100 · KO</Chip>
            <Chip dashed>$100–$200</Chip>
          </View>
        </>
      );
    case 'saleEqual':
      return (
        <>
          <Row lead={minus} sym={SALE.sym} name={SALE.name} right={<Amount>{SALE.amount}</Amount>} />
          <Arrow />
          <Row dashed lead={<View style={styles.dot} />} sym={SALE.slot} right={<Amount tone="secondary">{SALE.amount}</Amount>} />
        </>
      );
  }
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[4],
    minHeight: 52,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    paddingVertical: space[2],
    paddingHorizontal: space[4],
  },
  rowShort: { minHeight: 44 },
  names: { flexShrink: 0 },
  faded: { opacity: 0.5 },
  grow: { flex: 1 },
  fills: { flexShrink: 1, textAlign: 'right' },
  bold: { fontWeight: '700' },
  dot: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  dotSmall: { width: 24, height: 24, borderRadius: 12 },
  dotGlyph: { fontWeight: '800' },
  arrow: { alignItems: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: space[3] },
  chip: { borderRadius: radius.md, borderWidth: 1, paddingVertical: space[4], paddingHorizontal: space[4] },
  dashed: { borderStyle: 'dashed', borderWidth: 1.5 },
  bar: { height: 24, borderRadius: radius.sm, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  clockRow: { flexDirection: 'row', alignItems: 'center', gap: space[5] },
  ring: { width: 84, height: 84, borderRadius: 42, borderWidth: 5, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  clockList: { flex: 1, gap: 10 },
  race: { flexGrow: 1 },
  pitch: { flexGrow: 1, minHeight: RACE_MIN_HEIGHT },
  band: { position: 'absolute', top: 0, bottom: 0, opacity: 0.7 },
  mark: { position: 'absolute', alignItems: 'center', justifyContent: 'center', borderWidth: 2 },
  markText: { fontSize: MARK_FONT, lineHeight: MARK_FONT + 3, fontWeight: '800' },
  days: { flexDirection: 'row', paddingLeft: TRACK_START, paddingTop: space[3] },
  dayLabel: { alignItems: 'center' },
});

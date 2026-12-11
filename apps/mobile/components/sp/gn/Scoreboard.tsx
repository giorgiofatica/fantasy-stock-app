/* eslint-disable @typescript-eslint/no-use-before-define -- RN styles-at-bottom idiom: `styles` is declared below and only referenced inside the render, which runs after module init, so there is no TDZ. See CLAUDE.md ("ESLint (mobile)"). */
import { useState, type ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View, type StyleProp, type ViewStyle } from 'react-native';

import { radius, space } from '@/constants/tokens';
import { Avatar, AVATAR_RING, AVATAR_RING_GAP } from '@/components/sp/Avatar';
import { useSeatInk } from '@/components/sp/useSeatInk';
import { Card } from '@/components/sp/Card';
import { PressableScale } from '@/components/sp/PressableScale';
import { Icon } from '@/components/sp/Icon';
import { keepMoney, keepOutcomeLine } from '@/lib/game/keepDots';
import { Text } from '@/components/sp/Text';
import { useTheme } from '@/components/sp/ThemeProvider';
import { formatMoney } from '@/components/sp/logic/money';
import { scoreboardTotalsFit, HALF_PAD, TOTAL_PT, TOTAL_MAX_SCALE } from '@/components/sp/logic/scoreboardFit';
import { NAME_MIN_SCALE, NAME_MIN_SCALE_COMPACT, nameBesideAvatar, scoreboardNameCap, scoreboardModel, type ScoreSide } from '@/components/sp/logic/gameNight';
import { YOUR_NAME_WEIGHT } from '@/lib/game/managerRow';
import { SEASON_TILE_UNSCORED } from '@/lib/home/homeCopy';
import type { ServerVerdict } from '@/lib/game/weekResult';
import type { RecordedOutcome } from '@/lib/game/outcomeLine';

// Stockpile — <Scoreboard>, Game Night (§9C "Scoreboard"; Giorgio, 2026-10-12: "I like the
// way that where you are is kind of shaded. And then I like the way that it says like the
// leads by"). The Matchup header, and nothing else (his Matchup ruling): two halves in one
// card, avatars (44) at the outer edges — yours ringed in `you` across a 2pt `bg` gap —
// names, the totals in `score.xl`. YOUR half is always shaded in your colour (`youTint`),
// win or lose (Giorgio's ruling, 2026-10-12, replacing §9C's leader wash); who leads is said
// by the totals and the one line under the card: "{name} leads by {margin}" (or "won by").
//
// The opponent is marked by POSITION (the right half), not colour: its avatar is the slate
// `opp`, its total plain `text` like yours. Beside the old components/sp/game/Scoreboard
// (Home's This week still uses that one); W4 moves Matchup onto this.

/** A WHOLE half as one button (the leaguemate team view; Design Lead, 2026-10-16): yours opens
 * your Portfolio, theirs opens their team. VoiceOver keeps the half's reading as its label
 * (name, total) and says what the tap does as the hint ("View Paolo M.'s team", the Planner's
 * words; yours "View your portfolio"). */
export interface ScoreboardOpen {
  hint: string;
  onPress: () => void;
}

export interface GnScoreboardProps {
  you: ScoreSide & { avatarUri?: string | null };
  /** null only with `bye` (a bye week has no opponent). */
  opponent: (ScoreSide & { avatarUri?: string | null }) | null;
  final?: boolean;
  /** 'hero' is Matchup's header; 'compact' is a game in All matchups (smaller avatars and
   * totals, the same two halves and the same line). */
  size?: 'hero' | 'compact';
  /** All matchups: a game you're NOT in has no "you" — neither half is shaded or ringed,
   * and the left side is just the first team. Default true (your game). */
  mine?: boolean;
  /** Before the season (both at $0.00, no game played) there's nobody leading or even: the
   * line is left off. Default true. */
  showLine?: boolean;
  /** A bye week (#call-mx-bye, B): no opponent. Their half reads `label` ("Bye week") and the
   * line under the card is `line` (the app's "Bye week · no result") — never a "leads by". */
  bye?: { label: string; line: string };
  /** Matchup's header only: each half is ONE button that opens that manager's team (yours: your
   * Portfolio). With either set the card is no longer ONE accessible element (a button inside
   * it would be hidden from VoiceOver): each half reads on its own, the leads-by line is its own
   * text, and a bye half stays inert. Absent (All matchups' compact boards), the card is inert
   * as before, with its single combined label. */
  openYou?: ScoreboardOpen;
  openOpponent?: ScoreboardOpen;
  /** The whole game opens something (the Matchup recap's All matchups: that week's game): the
   * card is one button with a trailing chevron. Not combined with openYou / openOpponent. */
  openGame?: ScoreboardOpen;
  /** A game whose gains never posted (the Matchup recap's All matchups, review 4633132087): both sides
   * as usual, each total drawn as the season tile's dash in text2, no line, nothing to tap. `gain` is
   * not read. */
  unscored?: boolean;
  /** Keep the chevron's column, EMPTY, on a card that opens nothing, so it lines up with the cards
   * around it that do (the recap's never-posted game among posted ones; DL P2, 2026-11-19). */
  chevronGutter?: boolean;
  /** A FINAL board's server verdict, from the `you` side ('me' = the left side won; weekResult's
   * serverVerdict). The final line's winner comes only from it (scoreboardModel); without it a final
   * board shows no line, never the dollars' winner. */
  verdict?: ServerVerdict;
  /** A FINAL board's stored reason (matchups.outcome_reason with the two stored percents, oriented to
   * the left side: lib/game/outcomeLine's recordedOutcome). The line under the card is keyed on it
   * (finalLine); without it, or with a reason it doesn't know, the line keeps #566's rule. */
  outcome?: RecordedOutcome;
}

/** The trailing chevron's column when the whole game opens (openGame). */
const GAME_CHEVRON_W = 28;

const AVATAR = { hero: 44, compact: 32 } as const;
/** The names' Dynamic Type ceiling (the headline's 1.6): beyond it two names can't share a card. */
const NAME_MAX_SCALE = 1.6;
/** Stacked (the name under its avatar, the total under it at XL): the name caps at 1.3× so a
 * total is never smaller than its own name (the W4 delta gate). */
export const NAME_STACKED_MAX_SCALE = 1.3;
// The totals (score.xl 32pt, compact score.lg 28pt, capped at 1.2×) are fitted by the number rule as ONE group
// (components/sp/logic/scoreboardFit.ts): the same size, the widest one's; own size, then 80%, then the cents drop; a near tie
// keeps them. The size is explicit (never iOS's shrink-to-fit).
/** The name's size per variant (body 15, callout 13), the half's padding and the who gap. */
const NAME_PT = { hero: 15, compact: 13 } as const;
const WHO_GAP = space[3];
/** The leads-by line under the card. */
export const LINE_MAX_SCALE = 1.3;

export function Scoreboard({ you, opponent, final = false, size = 'hero', mine = true, showLine: showLineProp = true, bye, openYou, openOpponent, openGame, unscored = false, chevronGutter = false, verdict, outcome }: GnScoreboardProps) {
  const { colors } = useTheme();
  const model = opponent ? scoreboardModel(you, opponent, final, verdict, outcome) : null;
  const line: string | null = bye || !model ? bye?.line ?? '' : model.line;
  // A never-posted game has no leader and no line: only the two sides and the dash. A final whose
  // server result the dollars can't honestly state has no line either (scoreboardModel: null).
  const showLine = showLineProp && !unscored && line !== null;
  // Each half's width, measured: decides whether a name fits beside its avatar.
  const [cardWidth, setCardWidth] = useState(0);
  const interactive = !!(openYou || openOpponent);
  // The chevron's column: drawn when the game opens, kept empty when asked (chevronGutter).
  const trailing = !!openGame || chevronGutter;
  const halfWidth = (cardWidth - (trailing ? GAME_CHEVRON_W : 0)) / 2;
  const { fontScale } = useWindowDimensions();
  // A side the server recorded as holding no stocks: its total is the dash, and VoiceOver reads the
  // name alone (the line says "had no stocks"), never "$0.00" (finalLine's noStocks).
  const noStocks = { you: !bye && !unscored && !!model?.noStocks?.you, opp: !bye && !unscored && !!model?.noStocks?.opp };
  const spokenSide = (name: string, gain: number, empty: boolean, isYou: boolean) => `${name}${isYou ? ', you' : ''}${empty ? '' : `, ${formatMoney(gain, { sign: 'always' })}`}.`;
  // The two totals, ONE group: a dash (never posted, or no stocks) is no amount and leaves the group.
  const totalsFit = scoreboardTotalsFit({
    size,
    fontScale,
    halfWidth,
    sides: [
      unscored || noStocks.you ? null : formatMoney(you.gain, { sign: 'always' }),
      bye || !opponent || unscored || noStocks.opp ? null : formatMoney(opponent.gain, { sign: 'always' }),
    ],
  });
  const label = unscored
    ? `${you.name}${mine ? ', you' : ''}. ${opponent?.name ?? ''}.`
    : bye
    ? `${you.name}, you, ${formatMoney(you.gain, { sign: 'always' })}. ${line}.`
    : `${spokenSide(you.name, you.gain, noStocks.you, mine)} ${spokenSide(opponent?.name ?? '', opponent?.gain ?? 0, noStocks.opp, false)}${showLine ? ` ${line}.` : ''}`;

  return (
    <View style={styles.wrap}>
      <GameBox open={openGame} label={label}>
        <Card style={styles.card} accessible={!interactive && !openGame} accessibilityLabel={interactive || openGame ? undefined : label} onLayout={(e) => setCardWidth(e.nativeEvent.layout.width)}>
          <Half side={mine ? 'you' : 'opp'} team={you} mirror={false} size={size} halfWidth={halfWidth} open={openYou} unscored={unscored} noStocks={noStocks.you} total={{ text: totalsFit.texts[0], fontPt: totalsFit.fontPt, lineHeight: totalsFit.lineHeight }} />
          {bye || !opponent ? (
            <View style={[styles.half, styles.byeHalf]} testID="scoreboard-bye">
              <Text variant="callout" color={colors.text2} maxFontSizeMultiplier={NAME_MAX_SCALE} style={styles.byeLabel}>{bye?.label ?? ''}</Text>
            </View>
          ) : (
            <Half side="opp" team={opponent} mirror size={size} halfWidth={halfWidth} open={openOpponent} unscored={unscored} noStocks={noStocks.opp} total={{ text: totalsFit.texts[1], fontPt: totalsFit.fontPt, lineHeight: totalsFit.lineHeight }} />
          )}
          {openGame ? (
            <View style={styles.gameChevron}>
              <Icon name="chevronRight" size="callout" tone="text2" />
            </View>
          ) : chevronGutter ? (
            <View style={styles.gameChevron} testID="scoreboard-chevron-gutter" />
          ) : null}
        </Card>
      </GameBox>
      {showLine ? (
        // Capped at 1.3× so the totals above stay the loudest thing on the card at XL.
        <Text variant="callout" tone="secondary" maxFontSizeMultiplier={LINE_MAX_SCALE} style={styles.line} importantForAccessibility={interactive ? 'auto' : 'no'} accessibilityElementsHidden={!interactive}>
          {keepMoney(model?.reasoned ? keepOutcomeLine(line ?? '') : line ?? '')}
        </Text>
      ) : null}
    </View>
  );
}

/** The whole card as one button when the game opens (openGame), else the card alone. */
function GameBox({ open, label, children }: { open?: ScoreboardOpen; label: string; children: ReactNode }) {
  if (!open) return <>{children}</>;
  return (
    <PressableScale accessibilityRole="button" accessibilityLabel={label} accessibilityHint={open.hint} onPress={open.onPress}>
      {children}
    </PressableScale>
  );
}

/** One half's box: a button (the whole half, press feedback only; its shading, ring and layout are
 * the plain half's) when it opens a team, else the plain View. */
function HalfBox({ open, label, style, testID, children }: { open?: ScoreboardOpen; label: string; style: StyleProp<ViewStyle>; testID?: string; children: ReactNode }) {
  if (!open) return <View testID={testID} style={style}>{children}</View>;
  return (
    <PressableScale testID={testID} accessibilityRole="button" accessibilityLabel={label} accessibilityHint={open.hint} onPress={open.onPress} style={style}>
      {children}
    </PressableScale>
  );
}

/** A half's total as the group fitted it (number fit): its text (null: the dash), and the ONE size both halves share. */
interface HalfTotal { text: string | null; fontPt: number; lineHeight: number }

function Half({ side, team, mirror, size, halfWidth, open, unscored = false, noStocks = false, total }: { side: 'you' | 'opp'; team: ScoreSide & { avatarUri?: string | null }; mirror: boolean; size: 'hero' | 'compact'; halfWidth: number; open?: ScoreboardOpen; unscored?: boolean; noStocks?: boolean; total: HalfTotal }) {
  const { colors } = useTheme();
  const { fontScale } = useWindowDimensions();
  const you = side === 'you';
  const seatInk = useSeatInk(team.name);
  // A name is ONE line, beside its avatar while it fits at ≥ 75% of its size; otherwise the
  // avatar stacks over it and the name takes the half's whole width (never "Gianluigi" / "B.").
  const fontPt = NAME_PT[size] * Math.min(fontScale, NAME_MAX_SCALE);
  const besideRoom = halfWidth - 2 * HALF_PAD - (AVATAR[size] + 2 * (AVATAR_RING + AVATAR_RING_GAP)) - WHO_GAP;
  const minScale = size === 'compact' ? NAME_MIN_SCALE_COMPACT : NAME_MIN_SCALE;
  const stacked = halfWidth > 0 && !nameBesideAvatar(team.name, besideRoom, fontPt, minScale);
  // Stacked, the name never outgrows the total under it (the W4 delta gate): its cap follows
  // the total's fitted size, at most NAME_STACKED_MAX_SCALE.
  // No figure (never posted, or recorded as holding no stocks): the season tile's dash in text2.
  const dashed = unscored || noStocks;
  const totalText = dashed ? SEASON_TILE_UNSCORED : formatMoney(team.gain, { sign: 'always' });
  // What is PRINTED: the fitted form (whole dollars when the group dropped its cents); the label above keeps the full amount.
  const printed = dashed ? SEASON_TILE_UNSCORED : total.text ?? totalText;
  const nameCap = scoreboardNameCap({
    // The name follows the total's FITTED size (already exact, so no further estimate: an infinite room).
    stacked, totalText: printed, totalPt: dashed ? TOTAL_PT[size] * Math.min(fontScale, TOTAL_MAX_SCALE) : total.fontPt, innerWidth: dashed ? halfWidth - 2 * HALF_PAD : Number.POSITIVE_INFINITY, namePt: NAME_PT[size],
  });
  return (
    <HalfBox
      open={open}
      label={noStocks ? `${team.name}${you ? ', you' : ''}` : `${team.name}${you ? ', you' : ''}, ${totalText}`}
      testID={you ? 'scoreboard-you' : undefined}
      style={[
        styles.half,
        size === 'compact' ? styles.halfCompact : null,
        mirror ? styles.halfRight : styles.halfLeft,
        you ? { backgroundColor: colors.youTint } : null,
      ]}
    >
      <View style={[styles.who, stacked ? (mirror ? styles.whoStackedMirror : styles.whoStacked) : mirror ? styles.whoMirror : null]}>
        {you ? (
          <Avatar name={team.name} uri={team.avatarUri} crest={team.crestId} size={AVATAR[size]} tone="you" ring />
        ) : (
          // The same footprint as your ringed avatar, so both totals sit on one line.
          <View style={styles.ringFootprint}>
            <Avatar name={team.name} uri={team.avatarUri} crest={team.crestId} size={AVATAR[size]} tone="opp" />
          </View>
        )}
        {/* The board's 15pt name (a 17pt headline cut "Roberto B." to "Robert…" beside the 44pt
            avatar on a 17e); a long name wraps to a second line before it truncates. */}
        <Text variant={size === 'compact' ? 'callout' : 'body'} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={minScale} maxFontSizeMultiplier={nameCap} color={seatInk} style={[styles.name, mirror ? styles.right : null, you ? { fontWeight: YOUR_NAME_WEIGHT } : styles.oppName]}>
          {team.name}
        </Text>
      </View>
      <Text
        variant={size === 'compact' ? 'score.lg' : 'score.xl'}
        color={dashed ? colors.text2 : undefined}
        // The fitted size is explicit and already holds the text scale and the cap; one line, clipped never "…".
        style={[mirror ? styles.right : null, dashed ? null : { fontSize: total.fontPt, lineHeight: total.lineHeight }]}
        allowFontScaling={dashed ? undefined : false}
        numberOfLines={1}
      >
        {printed}
      </Text>
    </HalfBox>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: space[4],
  },
  card: {
    flexDirection: 'row',
  },
  gameChevron: {
    width: GAME_CHEVRON_W,
    alignItems: 'flex-start',
    justifyContent: 'center',
  },
  half: {
    flex: 1,
    minWidth: 0,
    gap: space[3],
    paddingVertical: space[5],
    paddingHorizontal: HALF_PAD,
  },
  halfCompact: {
    gap: space[3],
    paddingVertical: space[4],
  },
  // Your half's shading follows the card radius on its OUTER corners only (§9C).
  halfLeft: {
    alignItems: 'flex-start',
    borderTopLeftRadius: radius.lg,
    borderBottomLeftRadius: radius.lg,
  },
  halfRight: {
    alignItems: 'flex-end',
    borderTopRightRadius: radius.lg,
    borderBottomRightRadius: radius.lg,
  },
  who: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: WHO_GAP,
    maxWidth: '100%',
  },
  whoMirror: {
    flexDirection: 'row-reverse',
  },
  whoStacked: {
    flexDirection: 'column',
    alignItems: 'flex-start',
  },
  whoStackedMirror: {
    flexDirection: 'column',
    alignItems: 'flex-end',
  },
  name: {
    flexShrink: 1,
  },
  oppName: {
    fontWeight: '600',
  },
  ringFootprint: {
    padding: AVATAR_RING + AVATAR_RING_GAP,
  },
  right: {
    textAlign: 'right',
  },
  line: {
    textAlign: 'center',
  },
  byeHalf: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  byeLabel: {
    fontWeight: '600',
  },
});

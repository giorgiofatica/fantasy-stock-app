/* eslint-disable @typescript-eslint/no-use-before-define -- RN styles-at-bottom idiom: `styles` is declared below and only referenced inside the render, which runs after module init, so there is no TDZ. See CLAUDE.md ("ESLint (mobile)"). */
import { useState, type ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View, type StyleProp, type ViewStyle } from 'react-native';

import { radius, space } from '@/constants/tokens';
import { Avatar, AVATAR_RING, AVATAR_RING_GAP } from '@/components/sp/Avatar';
import { useSeatInk } from '@/components/sp/useSeatInk';
import { ScoreDigits } from '@/components/sp/game/ScoreDigits';
import { Skeleton } from '@/components/Skeleton';
import { Card } from '@/components/sp/Card';
import { PressableScale } from '@/components/sp/PressableScale';
import { Icon } from '@/components/sp/Icon';
import { keepMoney, keepOutcomeLine } from '@/lib/game/keepDots';
import { RIM_WIDTH } from '@/constants/tokens/elevation';
import { ResultBadge } from '@/components/sp/gn/ResultBadge';
import { resultBadge, sideResults, type ResultBadgeLook } from '@/lib/game/resultBadge';
import { Text } from '@/components/sp/Text';
import { useTheme } from '@/components/sp/ThemeProvider';
import { formatMoney } from '@/components/sp/logic/money';
import { scoreboardTotalsFit, nameFit, nameRoom, splitNameEvenly, resultBadgeWidth, CREST, CREST_GAP, HALF_PAD, NAME_FLOOR_PT, TIE_GAP_GIVE } from '@/components/sp/logic/scoreboardFit';
import { heavyNameWidth } from '@/components/sp/logic/nameWidth';
import { cardLine, scoreboardModel, type ScoreSide } from '@/components/sp/logic/gameNight';
import { YOUR_NAME_WEIGHT } from '@/lib/game/managerRow';
import { SEASON_TILE_UNSCORED } from '@/lib/home/homeCopy';
import type { ServerVerdict } from '@/lib/game/weekResult';
import type { RecordedOutcome } from '@/lib/game/outcomeLine';

// Stockpile — <Scoreboard>, Game Night (§9C "Scoreboard"; Giorgio, 2026-10-12: "I like the
// way that where you are is kind of shaded"). The Matchup header, and nothing else (his Matchup
// ruling): two halves in one card. Each half is built the same (#call-score-sides-c, Giorgio 2026-12-11, his ESPN reference:
// "badge and score then the longer username below"): row 1 is the crest and the total (yours crest then total, theirs total then
// crest; yours ringed in `you` across a 2pt `bg` gap), row 2 the team name across the half on its OUTER edge, shrunk to fit down
// to 11pt and never cut with "…" (only a 20-letter all-capitals name goes onto two even lines). YOUR half is always shaded in your
// colour (`youTint`), win or lose (Giorgio's ruling, 2026-10-12, replacing §9C's leader wash); who leads is said by the totals.
//
// Without the small lines (Giorgio, 2026-12-12): nothing is written under the card but a finished week's tiebreak reason
// (gameNight's cardLine). A finished game carries a W / L / T badge beside each name instead. VoiceOver still hears who leads or
// won, and by how much, in the card's label (or, with tappable halves, in your half's).
//
// The opponent is marked by POSITION (the right half), not colour: its avatar is the slate
// `opp`, its total plain `text` like yours. Home's This week card draws these same halves,
// with its tug bar in `foot`.

/** A WHOLE half as one button (the leaguemate team view; Design Lead, 2026-10-16): yours opens
 * your Portfolio, theirs opens their team. VoiceOver keeps the half's reading as its label
 * (name, total) and says what the tap does as the hint ("View Paolo M.'s team", the Planner's
 * words; yours "View your portfolio"). */
export interface ScoreboardOpen {
  hint: string;
  onPress: () => void;
}

export interface GnScoreboardProps {
  /** `avatarName`: whose initials the crest falls back to, when `name` is a word like "You". */
  you: ScoreSide & { avatarUri?: string | null; avatarName?: string };
  /** null only with `bye` (a bye week has no opponent). */
  opponent: (ScoreSide & { avatarUri?: string | null }) | null;
  final?: boolean;
  /** 'hero' is Matchup's header; 'compact' is a game in All matchups (smaller avatars and
   * totals, the same two halves and the same line). */
  size?: 'hero' | 'compact';
  /** All matchups: a game you're NOT in has no "you" — neither half is shaded or ringed,
   * and the left side is just the first team. Default true (your game). */
  mine?: boolean;
  /** A bye week (#call-mx-bye, B): no opponent. Their half reads `label` ("Bye week"); `line` (the app's
   * "Bye week · no result") is VoiceOver's, never drawn. */
  bye?: { label: string; line: string };
  /** Matchup's header only: each half is ONE button that opens that manager's team (yours: your
   * Portfolio). With either set the card is no longer ONE accessible element (a button inside
   * it would be hidden from VoiceOver): each half reads on its own, the leads-by line is its own
   * text, and a bye half stays inert. Absent (All matchups' compact boards), the card is inert
   * as before, with its single combined label. */
  openYou?: ScoreboardOpen;
  openOpponent?: ScoreboardOpen;
  /** All matchups: this week's whole list of games is ONE group of totals (one size, one cents choice; the Design Lead's ruling,
   * 2026-12-11: a column is the group, not a row). Every card's two sides in order (gamesTotalsGroup), and where THIS card's pair
   * starts. Absent: the card's own two totals are the group. */
  totalsGroup?: { sides: readonly (string | null)[]; pairs: readonly (readonly [number, number])[]; at: number };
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
  /** Nothing to total yet: before the season ('empty') or while the week is being scored ('skeleton', grey blocks). The names and
   * crests stand alone; no amount is drawn or spoken, and no line. */
  blank?: 'empty' | 'skeleton';
  /** A playoff week whose opponent isn't set yet: their half is a dashed circle and this word, with no total. */
  tbd?: string;
  /** Under the two halves, inside the card (Home's tug bar; a time or "Scoring…"). */
  foot?: ReactNode;
  /** Behind the two halves (Home's lead-change wash). */
  underlay?: ReactNode;
  /** The whole card is one button with the caller's own reading, and no chevron (Home's This week card). */
  cardButton?: { label: string; hint: string; onPress: () => void };
  /** Added to the card's reading (with tappable halves, to yours): a fact the card shows only in its foot, or no longer shows. */
  spoken?: string | null;
  /** A finished week's once-only reveal (useRevealOnce): the badges wait for `decided`, then rise when `play`. Absent: simply there. */
  reveal?: { decided: boolean; play: boolean };
  /** Home: the totals' digits roll when they change (DESIGN_DIRECTION "Money value changes"). */
  rollTotals?: boolean;
  /** Matchup's season recap (not approved to change): the line stays drawn under the card, and no W / L / T badges. */
  keepsLine?: boolean;
}

/** The trailing chevron's column when the whole game opens (openGame). */
const GAME_CHEVRON_W = 28;

/** The name's Dynamic Type ceiling: 1.3× (the totals beside the crest stay the loudest thing on the card). */
const NAME_MAX_SCALE = 1.3;
// The totals (score.lg 28pt, capped at 1.2×) are fitted by the number rule as ONE group
// (components/sp/logic/scoreboardFit.ts): the same size, the widest one's; own size, then 80%, then the cents drop; a near tie
// keeps them. The size is explicit (never iOS's shrink-to-fit).
/** The name's size per variant (body 15, callout 13) and the gap between a half's two rows. */
const NAME_PT = { hero: 15, compact: 13 } as const;
/** The name's line height at its own size (the body / callout lines the Text variants carry). */
const NAME_LINE = { hero: 22, compact: 18 } as const;
const ROW_GAP = 10;
/** The grey block that stands for a total while the week is being scored. */
const BLOCK_W = 104;
const BLOCK_H = 26;
const BLOCK_RADIUS = 8;
const YOUR_BLOCK_ALPHA = 0.18;
const FOOT_LINE_MAX_SCALE = 1.6;
/** The line under the card (a tiebreak reason). */
export const LINE_MAX_SCALE = 1.3;

/** A card's two totals in FULL form (formatMoney, sign always), null where a side draws no amount: never posted, no stocks, a bye's
 * missing side. The same two the card fits, so a list can group them (gamesTotalsGroup). */
export function scoreboardTotalSides({ you, opponent, bye, unscored, noStocks }: {
  you: { gain: number };
  opponent: { gain: number } | null;
  bye?: unknown;
  unscored?: boolean;
  noStocks: { you: boolean; opp: boolean };
}): [string | null, string | null] {
  return [
    unscored || noStocks.you ? null : formatMoney(you.gain, { sign: 'always' }),
    bye || !opponent || unscored || noStocks.opp ? null : formatMoney(opponent.gain, { sign: 'always' }),
  ];
}

/** Which sides the server recorded as holding no stocks (a dash, never "$0.00"): from the final's model. */
export function scoreboardNoStocks(props: Pick<GnScoreboardProps, 'you' | 'opponent' | 'final' | 'verdict' | 'outcome' | 'bye' | 'unscored'>): { you: boolean; opp: boolean } {
  const model = props.opponent ? scoreboardModel(props.you, props.opponent, props.final ?? false, props.verdict, props.outcome) : null;
  return { you: !props.bye && !props.unscored && !!model?.noStocks?.you, opp: !props.bye && !props.unscored && !!model?.noStocks?.opp };
}

export function Scoreboard({ you, opponent, final = false, size = 'hero', mine = true, bye, openYou, openOpponent, openGame, totalsGroup, unscored = false, chevronGutter = false, verdict, outcome, blank, tbd, foot, underlay, cardButton, spoken, rollTotals = false, reveal, keepsLine = false }: GnScoreboardProps) {
  const { colors } = useTheme();
  const model = opponent ? scoreboardModel(you, opponent, final, verdict, outcome) : null;
  const line: string | null = bye || !model ? bye?.line ?? '' : model.line;
  // A never-posted game has no leader and no line: only the two sides and the dash. A final whose
  // server result the dollars can't honestly state has no line either (scoreboardModel: null).
  const hasLine = !unscored && !blank && !tbd && line !== null;
  // Only a tiebreak reason is drawn (cardLine); VoiceOver says every line either way.
  const drawn = hasLine && model ? cardLine(model, keepsLine) : null;
  // A finished game's results, left first: the badges and what VoiceOver calls each side.
  const results = final && !keepsLine && opponent && !unscored && !blank && !tbd && !bye ? sideResults(you.gain, opponent.gain, verdict) : null;
  const youBadge = results ? resultBadge(results[0], mine) : null;
  const oppBadge = results ? resultBadge(results[1], false) : null;
  // Each half's width, measured: decides whether a name fits beside its avatar.
  const [cardWidth, setCardWidth] = useState(0);
  const interactive = !!(openYou || openOpponent);
  // The chevron's column: drawn when the game opens, kept empty when asked (chevronGutter).
  const trailing = !!openGame || chevronGutter;
  const halfWidth = (cardWidth - (trailing ? GAME_CHEVRON_W : 0)) / 2;
  const { fontScale } = useWindowDimensions();
  // A side the server recorded as holding no stocks: its total is the dash, and VoiceOver reads the
  // name alone (the line says "had no stocks"), never "$0.00" (finalLine's noStocks).
  const noStocks = scoreboardNoStocks({ you, opponent, final, verdict, outcome, bye, unscored });
  const spokenSide = (name: string, gain: number, empty: boolean, isYou: boolean, badge: ResultBadgeLook | null) => `${name}${isYou ? ', you' : ''}${empty ? '' : `, ${formatMoney(gain, { sign: 'always' })}`}${badge ? `, ${badge.spoken}` : ''}.`;
  // The two totals, ONE group (or, in All matchups, one group with the whole list's): a dash (never posted, or no stocks) is no amount
  // and leaves the group.
  const ownSides: readonly (string | null)[] = blank || tbd ? [null, null] : scoreboardTotalSides({ you, opponent, bye, unscored, noStocks });
  const at = totalsGroup ? totalsGroup.at : 0;
  const groupFit = scoreboardTotalsFit({ size, fontScale, halfWidth, sides: totalsGroup ? totalsGroup.sides : ownSides, pairs: totalsGroup?.pairs });
  const totalsFit = { ...groupFit, texts: [groupFit.texts[at], groupFit.texts[at + 1]] };
  const names = `${you.name}${mine ? ', you' : ''}. ${tbd ?? opponent?.name ?? bye?.label ?? ''}.`;
  const base = unscored || blank || tbd
    ? names
    : bye
    ? `${you.name}, you, ${formatMoney(you.gain, { sign: 'always' })}. ${line}.`
    : `${spokenSide(you.name, you.gain, noStocks.you, mine, youBadge)} ${spokenSide(opponent?.name ?? '', opponent?.gain ?? 0, noStocks.opp, false, oppBadge)}${hasLine ? ` ${line}.` : ''}`;
  const label = spoken ? `${base} ${spoken}` : base;
  // Tappable halves: the card is no longer one element, so what isn't drawn is said by the first half (name, total, who leads).
  const spokenLine = interactive ? [hasLine && drawn === null ? `${line}.` : null, spoken].filter(Boolean).join(' ') || undefined : undefined;

  const stacked = !!(foot || underlay);
  const halves = (
    <>
      <Half side={mine ? 'you' : 'opp'} team={you} mirror={false} size={size} halfWidth={halfWidth} open={openYou} unscored={unscored} noStocks={noStocks.you} total={{ text: totalsFit.texts[0], fontPt: totalsFit.fontPt, lineHeight: totalsFit.lineHeight, tight: totalsFit.gapGivesWay }} spokenLine={spokenLine} blank={tbd ? 'empty' : blank} roll={rollTotals} footed={!!foot} badge={youBadge} reveal={reveal} />
      {tbd ? (
        <View style={[styles.half, size === 'compact' ? styles.halfCompact : null, styles.halfRight]} testID="scoreboard-tbd">
          <View style={styles.ringFootprint}>
            <View style={{ width: CREST[size], height: CREST[size], borderRadius: CREST[size] / 2, borderWidth: 1.5, borderStyle: 'dashed', borderColor: colors.text2 }} />
          </View>
          <Text variant={size === 'compact' ? 'callout' : 'body'} color={colors.text2} maxFontSizeMultiplier={NAME_MAX_SCALE} style={[styles.name, styles.right]}>{tbd}</Text>
        </View>
      ) : bye || !opponent ? (
        <View style={[styles.half, styles.byeHalf]} testID="scoreboard-bye">
          <Text variant="callout" color={colors.text2} maxFontSizeMultiplier={NAME_MAX_SCALE} style={styles.byeLabel}>{bye?.label ?? ''}</Text>
        </View>
      ) : (
        <Half side="opp" team={opponent} mirror size={size} halfWidth={halfWidth} open={openOpponent} unscored={unscored} noStocks={noStocks.opp} total={{ text: totalsFit.texts[1], fontPt: totalsFit.fontPt, lineHeight: totalsFit.lineHeight, tight: totalsFit.gapGivesWay }} blank={blank} roll={rollTotals} footed={!!foot} badge={oppBadge} reveal={reveal} />
      )}
      {openGame ? (
        <View style={styles.gameChevron}>
          <Icon name="chevronRight" size="callout" tone="text2" />
        </View>
      ) : chevronGutter ? (
        <View style={styles.gameChevron} testID="scoreboard-chevron-gutter" />
      ) : null}
    </>
  );
  const button = cardButton ?? (openGame ? { ...openGame, label } : undefined);

  return (
    <View style={styles.wrap}>
      <GameBox open={button} label={button?.label ?? label}>
        <Card style={stacked ? styles.cardStack : styles.card} accessible={!interactive && !button} accessibilityLabel={interactive || button ? undefined : label} onLayout={(e) => setCardWidth(e.nativeEvent.layout.width)}>
          {stacked ? (
            <>
              {underlay}
              <View style={styles.card}>{halves}</View>
              {foot}
            </>
          ) : halves}
        </Card>
      </GameBox>
      {drawn !== null ? (
        // Capped at 1.3× so the totals above stay the loudest thing on the card at XL.
        <Text variant="callout" tone="secondary" maxFontSizeMultiplier={LINE_MAX_SCALE} style={styles.line} importantForAccessibility={interactive ? 'auto' : 'no'} accessibilityElementsHidden={!interactive}>
          {keepMoney(keepOutcomeLine(drawn))}
        </Text>
      ) : null}
    </View>
  );
}

/** A time, or "Scoring…", in the card's foot. */
export function ScoreboardFootLine({ children, testID }: { children: ReactNode; testID?: string }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.footLine, { borderTopColor: colors.rim }]} testID={testID}>
      <Text variant="headline" maxFontSizeMultiplier={FOOT_LINE_MAX_SCALE} style={styles.footLineText}>{children}</Text>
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

/** A half's total as the group fitted it (number fit): its text (null: the dash), the ONE size both halves share, and whether a
 * near tie closed the crest-to-total gap (8 to 4pt) to keep its cents. */
interface HalfTotal { text: string | null; fontPt: number; lineHeight: number; tight: boolean }

function Half({ side, team, mirror, size, halfWidth, open, unscored = false, noStocks = false, total, spokenLine, blank, roll = false, footed = false, badge = null, reveal }: { side: 'you' | 'opp'; team: ScoreSide & { avatarUri?: string | null; avatarName?: string }; mirror: boolean; size: 'hero' | 'compact'; halfWidth: number; open?: ScoreboardOpen; unscored?: boolean; noStocks?: boolean; total: HalfTotal; spokenLine?: string; blank?: 'empty' | 'skeleton'; roll?: boolean; footed?: boolean; badge?: ResultBadgeLook | null; reveal?: { decided: boolean; play: boolean } }) {
  const { colors } = useTheme();
  const { fontScale } = useWindowDimensions();
  const you = side === 'you';
  const seatInk = useSeatInk(team.name);
  // No figure (never posted, or recorded as holding no stocks): the season tile's dash in text2.
  const dashed = unscored || noStocks;
  const totalText = dashed ? SEASON_TILE_UNSCORED : formatMoney(team.gain, { sign: 'always' });
  // What is PRINTED: the fitted form (whole dollars when the group dropped its cents); the label keeps the full amount.
  const printed = dashed ? SEASON_TILE_UNSCORED : total.text ?? totalText;
  // Row 2, the name: on its own line across the half, sized to fit down to 11pt, never "…"; only a name still too wide at 11pt (20
  // capitals) goes onto two even lines (scoreboardFit.nameFit says why the size is ours and not RN's shrink-to-fit).
  const scale = Math.min(fontScale, NAME_MAX_SCALE);
  const ownNamePt = NAME_PT[size] * scale;
  // A badge beside the name takes its width and the gap out of the name's room.
  const badgeRoom = badge ? resultBadgeWidth(badge.letter, scale) + space[3] : 0;
  const { fontPt: namePt, twoLines } = nameFit(team.name, ownNamePt, nameRoom(halfWidth, badge ? resultBadgeWidth(badge.letter, scale) : null), badge ? heavyNameWidth : undefined);
  const crest = CREST[size];
  const crestName = team.avatarName ?? team.name;
  const silent = noStocks || !!blank;
  const nameText = (
    <Text
      variant={size === 'compact' ? 'callout' : 'body'}
      numberOfLines={twoLines ? 2 : 1}
      // The explicit size already holds the text scale (capped) and the fit; the row's height stays the line's at its own size.
      allowFontScaling={false}
      // Not on a badged name: opened after My matchup, iOS shrank those to about 5pt and never grew them back (XXXL, AX5).
      // The size is already fitted (nameFit), from the face's own widths.
      adjustsFontSizeToFit={!badge}
      minimumFontScale={Math.min(1, NAME_FLOOR_PT / namePt)}
      ellipsizeMode="clip"
      color={seatInk}
      style={[badge ? [styles.nameBeside, halfWidth > 0 ? { maxWidth: halfWidth - 2 * HALF_PAD - badgeRoom } : null] : styles.name, { fontSize: namePt, lineHeight: Math.round(NAME_LINE[size] * scale) }, mirror ? styles.right : null, you ? { fontWeight: YOUR_NAME_WEIGHT } : styles.oppName]}
    >
      {twoLines ? splitNameEvenly(team.name) : team.name}
    </Text>
  );
  return (
    <HalfBox
      open={open}
      label={`${silent ? `${team.name}${you ? ', you' : ''}` : `${team.name}${you ? ', you' : ''}, ${totalText}`}${badge ? `, ${badge.spoken}` : ''}${spokenLine ? ` ${spokenLine}` : ''}`}
      testID={you ? 'scoreboard-you' : undefined}
      style={[
        styles.half,
        size === 'compact' ? styles.halfCompact : null,
        mirror ? styles.halfRight : styles.halfLeft,
        // With something under the halves, your shading ends on a straight edge.
        footed ? styles.halfFooted : null,
        you ? { backgroundColor: colors.youTint } : null,
      ]}
    >
      <View style={[styles.top, mirror ? styles.topMirror : null, total.tight ? { gap: CREST_GAP - TIE_GAP_GIVE } : null]}>
        {you ? (
          <Avatar name={crestName} uri={team.avatarUri} crest={team.crestId} size={crest} tone="you" ring />
        ) : (
          // The same footprint as your ringed crest, so both totals sit on one line.
          <View style={styles.ringFootprint}>
            <Avatar name={crestName} uri={team.avatarUri} crest={team.crestId} size={crest} tone="opp" />
          </View>
        )}
        {blank === 'skeleton' ? (
          // The board's colours (yours at 18%, theirs `inset`) under the shared pulse, which alone all but vanishes on Dark at its low point.
          <View style={styles.block}>
            <View style={[StyleSheet.absoluteFill, styles.blockBase, { backgroundColor: you ? colors.you : colors.inset, opacity: you ? YOUR_BLOCK_ALPHA : 1 }]} />
            <Skeleton width={BLOCK_W} height={BLOCK_H} borderRadius={BLOCK_RADIUS} />
          </View>
        ) : blank ? null : roll && !dashed ? (
          <ScoreDigits text={printed} variant="score.lg" fit={total} color={colors.text} />
        ) : (
          <Text
            variant="score.lg"
            color={dashed ? colors.text2 : undefined}
            // The fitted size is explicit and already holds the text scale and the cap; one line, clipped never "…".
            style={[styles.total, dashed ? null : { fontSize: total.fontPt, lineHeight: total.lineHeight }]}
            allowFontScaling={dashed ? undefined : false}
            numberOfLines={1}
          >
            {printed}
          </Text>
        )}
      </View>
      {badge ? (
        // Yours after the name, theirs before it. Until the reveal is decided the badge's place is held, empty.
        <View style={[styles.nameRow, mirror ? styles.topMirror : null]}>
          {nameText}
          {!reveal || reveal.decided ? <ResultBadge look={badge} scale={scale} play={!!reveal?.play} /> : <View style={{ width: resultBadgeWidth(badge.letter, scale) }} />}
        </View>
      ) : nameText}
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
  cardStack: {
    flexDirection: 'column',
  },
  gameChevron: {
    width: GAME_CHEVRON_W,
    alignItems: 'flex-start',
    justifyContent: 'center',
  },
  half: {
    flex: 1,
    minWidth: 0,
    gap: ROW_GAP,
    paddingVertical: space[5],
    paddingHorizontal: HALF_PAD,
  },
  halfCompact: {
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
  halfFooted: {
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 0,
  },
  // Row 1: the crest and the total (yours crest then total; theirs mirrored).
  top: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: CREST_GAP,
    maxWidth: '100%',
  },
  topMirror: {
    flexDirection: 'row-reverse',
  },
  total: {
    flexShrink: 1,
  },
  block: {
    flexShrink: 1,
  },
  blockBase: {
    borderRadius: BLOCK_RADIUS,
  },
  // Row 2: the name across the half, on its outer edge.
  name: {
    alignSelf: 'stretch',
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[3],
    alignSelf: 'stretch',
  },
  nameBeside: {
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
  footLine: {
    borderTopWidth: RIM_WIDTH,
    padding: HALF_PAD,
    alignItems: 'center',
  },
  footLineText: {
    fontWeight: '700',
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

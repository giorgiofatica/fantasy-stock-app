/* eslint-disable @typescript-eslint/no-use-before-define -- RN styles-at-bottom idiom: `styles` is declared below and only referenced inside the render, which runs after module init, so there is no TDZ. See CLAUDE.md ("ESLint (mobile)"). */
import { useEffect, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

import { radius, space, typeFontFamily } from '@/constants/tokens';
import { BUTTON_LABEL_MAX_SCALE, Button, type ButtonStatus } from '@/components/sp/Button';
import { buttonRadius } from '@/components/sp/logic/buttonStatus';
import { Card } from '@/components/sp/Card';
import { Text } from '@/components/sp/Text';
import { keepLastPair, keepTime } from '@/lib/game/keepDots';
import { useTheme } from '@/components/sp/ThemeProvider';
import { Stepper } from '@/components/game/Stepper';
import { InviteCodeText } from '@/components/game/InviteCodeText';
import { InviteCodeSkeleton } from '@/components/game/InviteCodeSkeleton';
import { codeLabelMaxScale } from '@/lib/game/codeLabel';
import {
  INVITE_SOMEONE_NEW,
  PICK_NEW_TIME,
  blockerTitle,
  blockersCardCopy,
  errorPlacement,
  keepDepartedNames,
  mergeBelowMin,
  moveForwardLabel,
  reconfirmView,
  showMoveForward,
  SUB_CARD_LINE_MAX_SCALE,
  type Blocker,
} from '@/lib/game/autoStart';
import { playoffStepperBounds, stepPlayoffTeams } from '@/lib/game/draftLobby';

// 3c-2 — the commissioner's blockers card (board #call-auto-start
// BlockersCard), what was the "Start the draft?" confirm: there is no Start
// button any more (the draft starts by itself). The warn-tint card says what
// stands in the way and by when (the room-open time, the real gate); each
// blocker has its fix: the reconfirm choices, the playoff-teams stepper, or
// the invite code. Postponed: the same blockers, then "Pick a new draft time",
// there only once nothing blocks.
//
// Two looks. The draft lobby: eyebrow, title, a sub-card per blocker. Home
// (`lean`, #call-lean-home-last, 2026-12-12): ONE card with one headline, at
// risk the deadline ("Needs you before 4:40 PM GMT"), and no sub-cards; the
// lobby is not approved to change.

export interface DraftBlockersCardProps {
  phase: 'risk' | 'postponed';
  /** "6:00 PM ET": the room-open time (risk) or the time it wasn't ready at (postponed). */
  deadlineLabel: string | null;
  /** The fixable blockers (autoStart.fixableBlockers), in the server's order. */
  blockers: Blocker[];
  memberCount: number;
  playoffTeams: number | null;
  onSetPlayoffTeams: (teams: number) => void;
  onReconfirm: (choice: 'move_forward' | 'invite') => void;
  /** The member's own code (personal invites); null while it loads or if it could not be read. */
  inviteCode: string | null;
  /** The code could not be read: the row shows the usual Try again where the code would be (never the league's code). */
  inviteFailed?: boolean;
  /** The code is being read: the row keeps its place with a skeleton where the code will be (it never pops in and pushes the card down). */
  inviteLoading?: boolean;
  onRetryInvite?: () => void;
  /** Null while Share is hidden (inviteShareShown: from the hour before the draft); the code still shows. */
  onShareInvite: (() => void) | null;
  onPickNewTime: () => void;
  busy?: boolean;
  /** A fix that didn't save. Shown inside the sub-card of `errorOwner`, else at the foot. */
  error?: string | null;
  /** The blocker code whose sub-card holds the control that caused `error` (FixOwner). */
  errorOwner?: string | null;
  /** Home's card (#call-lean-home-last). Without it, the draft lobby's. */
  lean?: boolean;
}

/**
 * The board's accent text action ("Move forward with N instead", board #call-leave ReconfirmCard 'inviting'):
 * semibold accent text, not a Button. A 44pt target (the craft floor) with the text at its TOP: the card's gap
 * above is cancelled by `marginTop`, so the target starts flush under what precedes it and the label's ink sits
 * ~13pt under the Share button (a centred label in a 44pt target sits 25pt under it, Design Lead gate on #356).
 * The target and the Share button's never overlap. A saving choice shows the same spinner a Button's `loading`
 * shows, and the label keeps its place.
 */
/** Home's one headline stops where the board draws it: larger, and a deadline with its zone and day outruns the card. */
const LEAN_HEADLINE_MAX_SCALE = 1.4;

function TextAction({ label, onPress, disabled, status, lean }: { label: string; onPress: () => void; disabled: boolean; status: ButtonStatus; lean: boolean }) {
  const { colors } = useTheme();
  const loading = status === 'loading';
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || loading}
      accessibilityRole="button"
      accessibilityState={{ disabled: disabled && !loading, busy: loading }}
      style={[styles.textAction, lean ? styles.leanTextAction : null, disabled && !loading ? styles.dim : null]}
    >
      {loading ? <ActivityIndicator size="small" color={colors.accent} /> : null}
      <Text variant="callout" color={colors.accent} maxFontSizeMultiplier={BUTTON_LABEL_MAX_SCALE} style={styles.semibold}>{label}</Text>
    </Pressable>
  );
}

export function DraftBlockersCard({
  phase, deadlineLabel, blockers, memberCount, playoffTeams, onSetPlayoffTeams, onReconfirm,
  inviteCode, inviteFailed = false, inviteLoading = false, onRetryInvite, onShareInvite, onPickNewTime, busy = false, error, errorOwner, lean = false,
}: DraftBlockersCardProps) {
  const { colors } = useTheme();
  const copy = blockersCardCopy(phase, deadlineLabel);
  // Below four, who left and "Fewer than 4 teams have joined." are ONE sub-card (rule B); from four up the list is as it came.
  const cards = mergeBelowMin(blockers, memberCount);
  const { min, max } = playoffStepperBounds(memberCount);
  const current = playoffTeams ?? 0;

  // Which reconfirm button was tapped, so ITS button shows the spinner while the choice saves (the other
  // just dims). `busy` is one flag for every fix; this is the card's own memory of which one it was.
  const [tapped, setTapped] = useState<'move_forward' | 'invite' | null>(null);
  useEffect(() => {
    if (!busy) setTapped(null);
  }, [busy]);
  const choose = (c: 'move_forward' | 'invite') => {
    setTapped(c);
    onReconfirm(c);
  };
  const statusOf = (c: 'move_forward' | 'invite') => (busy && tapped === c ? 'loading' : 'idle');

  // The code over its Share: the invite blocker and the not-enough-members one are the same row. On Home's card the code needs
  // no label over Share (#call-lean-home-last); VoiceOver still says "Invite code", and without Share the label is drawn.
  const codeUnlabelled = lean && !!onShareInvite;
  // Home's buttons are the board's full ones, and an outline one gets the surface under it (the warn tint showed through).
  const buttonSize = lean ? 'md' : 'sm';
  const onTint = (button: ReactNode) => (lean ? <View style={[styles.tintFill, { backgroundColor: colors.surface }]}>{button}</View> : button);
  const inviteRow = () =>
    inviteCode ? (
      <View style={styles.invite}>
        {codeUnlabelled ? null : <Text variant="caption" tone="secondary" maxFontSizeMultiplier={codeLabelMaxScale('headline')}>Invite code</Text>}
        <InviteCodeText variant="headline" selectable accessibilityLabel={codeUnlabelled ? `Invite code ${inviteCode}` : undefined} code={inviteCode} />
        {onShareInvite ? onTint(<Button label="Share invite code" variant="secondary" size={buttonSize} onPress={onShareInvite} />) : null}
      </View>
    ) : inviteFailed && onRetryInvite ? (
      <View style={styles.invite}>
        <Text variant="caption" tone="secondary" maxFontSizeMultiplier={codeLabelMaxScale('headline')}>Invite code</Text>
        {onTint(<Button label="Try again" variant="secondary" size={buttonSize} onPress={onRetryInvite} />)}
      </View>
    ) : inviteLoading ? (
      <View style={styles.invite}>
        {codeUnlabelled ? null : <Text variant="caption" tone="secondary" maxFontSizeMultiplier={codeLabelMaxScale('headline')}>Invite code</Text>}
        <InviteCodeSkeleton variant="headline" />
        {/* Share's space stays while the code loads, but only where the ready row shows Share (onShareInvite is null while hidden). */}
        {onShareInvite ? onTint(<Button label="Share invite code" variant="secondary" size={buttonSize} disabled onPress={onShareInvite} />) : null}
      </View>
    ) : null;

  const fixFor = (b: Blocker) => {
    if (b.code === 'roster_reconfirm_required') {
      const view = reconfirmView(b, memberCount);
      if (view.mode === 'below_min') {
        // No choice below four: the line, then the code and Share (the shared invite row; Share is null while hidden).
        return (
          <>
            <Text variant="caption" maxFontSizeMultiplier={SUB_CARD_LINE_MAX_SCALE}>{view.line}</Text>
            {inviteRow()}
          </>
        );
      }
      if (view.mode === 'inviting') {
        return (
          <>
            {inviteRow()}
            {showMoveForward(view.members) ? (
              <TextAction label={view.moveForward} onPress={() => choose('move_forward')} disabled={busy} status={statusOf('move_forward')} lean={lean} />
            ) : null}
          </>
        );
      }
      return (
        <View style={styles.actions}>
          {showMoveForward(view.members) ? (
            <Button label={moveForwardLabel(view.members)} size={buttonSize} onPress={() => choose('move_forward')} disabled={busy} status={statusOf('move_forward')} />
          ) : null}
          {onTint(<Button label={INVITE_SOMEONE_NEW} variant="secondary" size={buttonSize} onPress={() => choose('invite')} disabled={busy} status={statusOf('invite')} />)}
        </View>
      );
    }
    if (b.code === 'playoff_teams_exceeds_members') {
      const members = typeof b.members === 'number' ? b.members : memberCount;
      return (
        <>
          <Stepper
            label="Playoff teams"
            value={current}
            onStep={(d) => onSetPlayoffTeams(stepPlayoffTeams(current, d, members))}
            canDecrement={current > min}
            canIncrement={current < Math.min(max, members)}
            disabled={busy}
            emphasis="warn"
            labelMaxScale={SUB_CARD_LINE_MAX_SCALE}
          />
        </>
      );
    }
    if (b.code === 'not_enough_members') return inviteRow();
    return null;
  };

  const subCardTitle = (b: Blocker) => {
    if (b.code !== 'roster_reconfirm_required') return blockerTitle(b);
    const view = reconfirmView(b, memberCount);
    return keepDepartedNames(b, view.mode === 'inviting' ? view.title : blockerTitle(b));
  };
  // A refusal sits under the controls of the sub-card that caused it; the foot only when that sub-card is gone.
  const placement = errorPlacement(error, errorOwner, cards);
  const errorLine = error ? (
    <Text variant="callout" maxFontSizeMultiplier={SUB_CARD_LINE_MAX_SCALE} color={colors.danger} accessibilityLiveRegion="polite">
      {error}
    </Text>
  ) : null;
  const blocked = blockers.length > 0;

  // Home's blockers: each is its line and its control, no sub-card around it.
  const leanBlockers = cards.map((b, i) => (
    <View key={`${b.code}-${i}`} style={styles.leanBlocker}>
      <Text variant="headline">{keepLastPair(subCardTitle(b))}</Text>
      {fixFor(b)}
      {placement.subCard === i ? errorLine : null}
    </View>
  ));

  return (
    <View accessibilityRole="alert" style={[styles.card, lean ? styles.leanCard : null, { backgroundColor: colors.warnTint, borderColor: colors.warnLine }]}>
      {lean ? (
        <>
          <Text variant="title" maxFontSizeMultiplier={LEAN_HEADLINE_MAX_SCALE}>{keepLastPair(keepTime(copy.tag ?? copy.title))}</Text>
          {blocked ? <View style={styles.leanBlockers}>{leanBlockers}</View> : null}
        </>
      ) : (
        <>
          {copy.tag ? <Text variant="tag" color={colors.warnText}>{keepTime(copy.tag)}</Text> : null}
          <View style={styles.head}>
            <Text variant="headline" style={styles.bold}>{keepTime(copy.title)}</Text>
            {copy.line ? <Text variant="caption" subOf="headline">{keepTime(copy.line)}</Text> : null}
          </View>
          {cards.map((b, i) => (
            <Card key={`${b.code}-${i}`} style={styles.blocker}>
              <Text variant="callout" subOf="headline" style={styles.bold}>{subCardTitle(b)}</Text>
              {fixFor(b)}
              {placement.subCard === i ? errorLine : null}
            </Card>
          ))}
        </>
      )}
      {/* Rule 12 (row 1): "Pick a new draft time" is there only once nothing is left to fix, so the card never holds a button that does
          nothing; while something blocks, the sub-cards above are the whole card. The hour's notice is the time wheel's floor, and a refusal
          shows in place. */}
      {phase === 'postponed' && !blocked ? (
        <View style={[styles.actions, lean ? styles.leanActions : null]}>
          <Button label={PICK_NEW_TIME} onPress={onPickNewTime} disabled={busy} />
        </View>
      ) : null}
      {placement.foot ? errorLine : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderRadius: radius.lg,
    paddingHorizontal: space[5],
    paddingVertical: space[4],
    gap: space[4],
  },
  leanCard: {
    paddingHorizontal: space[6],
    paddingVertical: space[6],
    gap: space[3],
  },
  head: {
    gap: space[1],
  },
  blocker: {
    borderRadius: radius.md,
    paddingHorizontal: space[4],
    paddingVertical: space[3],
    gap: space[3],
  },
  // Two blockers on Home: each is its line and its control, 20pt apart.
  leanBlockers: {
    gap: space[6],
  },
  leanBlocker: {
    gap: space[4],
  },
  actions: {
    gap: space[3],
  },
  // Home: 16 from the headline to the button.
  leanActions: {
    marginTop: space[5] - space[3],
  },
  invite: {
    gap: space[2],
  },
  tintFill: {
    borderRadius: buttonRadius('secondary'),
  },
  bold: {
    fontFamily: typeFontFamily.bold,
  },
  semibold: {
    fontFamily: typeFontFamily.semiBold,
  },
  // 44pt target, label at its top; the negative margins cancel the card's gap above and its padding below.
  textAction: {
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'center',
    gap: space[2],
    minHeight: 44,
    paddingTop: 9,
    marginTop: -space[3],
    marginBottom: -space[3],
  },
  leanTextAction: {
    marginTop: -space[4],
    marginBottom: -space[4],
  },
  dim: {
    opacity: 0.5,
  },
});

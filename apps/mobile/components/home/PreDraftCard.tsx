/* eslint-disable @typescript-eslint/no-use-before-define -- RN styles-at-bottom idiom: `styles` is declared below and only referenced inside the render, which runs after module init, so there is no TDZ. See CLAUDE.md ("ESLint (mobile)"). */
import { useEffect, useState, type ReactNode } from 'react';
import { ActivityIndicator, Share, StyleSheet, useWindowDimensions, View } from 'react-native';
import { router } from 'expo-router';

import { radius, space, type as typeScale } from '@/constants/tokens';
import { Avatar } from '@/components/sp/Avatar';
import { Card } from '@/components/sp/Card';
import { Text } from '@/components/sp/Text';
import { keepTime } from '@/lib/game/keepDots';
import { Button } from '@/components/sp/Button';
import { useTheme } from '@/components/sp/ThemeProvider';
import { usePreDraftData } from '@/lib/home/usePreDraftData';
import { draftDateTimeLabel } from '@/lib/home/draftCountdown';
import { ordinal } from '@/lib/home/ordinal';
import { useAuth } from '@/lib/useAuth';
import { membersYouFirst } from '@/lib/home/preDraftMembers';
import { MEMBER_LABEL_MAX_SCALE, memberFirstName, memberLabelWidth } from '@/lib/crests/memberLabel';
import { useLeagueContext } from '@/lib/LeagueContext';
import { useDraftAutoStart } from '@/lib/game/useDraftAutoStart';
import { inviteShareDraftTime, inviteShareMessage, inviteShareShownFor } from '@/lib/game/leagueSettingsEntry';
import {
  COMMISSIONER_FALLBACK,
  NO_DATE_TITLE,
  countdownCopy,
  etWhenLabel,
  homeShowsDraftCard,
  homeView,
  memberPostponedCopy,
  noDateCopy,
  startClock,
  yourPickLine,
} from '@/lib/game/autoStart';
import { AutoStartBlockers } from '@/components/game/AutoStartBlockers';
import { FirstTimeTip } from '@/components/shell/FirstTimeTip';
import { DraftDateSheet } from '@/components/game/DraftDateSheet';
import { InviteCodeText } from '@/components/game/InviteCodeText';
import { InviteCodeSkeleton } from '@/components/game/InviteCodeSkeleton';
import { shareSlot } from '@/lib/game/myInvite';
import { SET_DRAFT_TIME, homeNoDateBlock, homeSetsDraftTime } from '@/lib/game/draftTimeSheet';
import {
  BUILD_YOUR_QUEUE, GO_TO_DRAFT_ROOM, PRE_DRAFT_TAG,
  MEMBERS_TITLE, membersJoinedCaption, membersNeededCaption, INVITE_CODE_LABEL,
  DRAFT_ORDER_WAITING_TAG, managersProgressCaption,
} from '@/lib/home/homeCopy';
import { preDraftBlocks, type PreDraftBlock } from '@/lib/home/calmHome';

// Stockpile — <PreDraftCard> (Phase 3b-2, states 6 — "before the draft" +
// "waiting for managers"). Rebuilt to match the board's HomePreDraft/
// OrderWaiting exactly (Design Lead ruling, 2026-09-30, B4) -- three
// cards (the draft card, a Members card, a note card), not one plain
// message card. get_draft_order's own fetch lives in usePreDraftData, not
// here (Design Lead ruling, 2026-09-30) -- this component is render only.
//
// 3c-2, draft auto-start: the draft card runs on the SAME hook and rules as
// the League tab's lobby (useDraftAutoStart, lib/game/autoStart homeView), so
// Home and the League tab never disagree: the countdown on the server's
// clock, "Draft room open · starts in" with your position, "Starting the
// draft" at 0:00, the commissioner's needs-you card when the draft is at risk
// (board ReconfirmHome: on top of the draft card), and postponed for everyone.
// Home never asks the server to start (the lobby does; the server does anyway).
//
// A calm Home (2026-10-12): two cards, not three. The countdown leads (score.xl, the
// screen's one big number), then the date (callout 700); the "Pre-draft" chip went
// ("Postponed" stays); the order line has no dot; the no-buying line is a centred
// caption under the button, inside the draft card (lib/home/calmHome preDraftBlocks).
//
// Game Night (§9C, W4): rimmed cards; the countdown in `score.xl` (the one big number);
// the managers' progress and your avatar in YOUR fill (`you`), the others on `inset`; the
// invite code on a `sunken` well; the one primary is the accent pill (sp Button).

export interface PreDraftCardProps {
  leagueId: string;
  /** league.draft_date, straight from the caller (the SAME value
   * get_draft_order itself reads) -- never re-fetched here. */
  draftDate: string | null;
  /** league.num_participants -- the league's full roster CAPACITY, a
   * different number from DraftOrderInfo.minMembers (the draft-order
   * threshold): the board's "6 of 8 joined" uses this one. */
  numParticipants: number;
  /** GS-11 (board RibHomeCounts): a renewed league's Season 1 players are still replying.
   * The draft block ("No draft time yet", "Pick a time…", Set draft time) goes until the
   * last reply lands; Build your queue, Members and the invite code stay (newcomers join
   * by code meanwhile). The counts card above carries the reason. */
  repliesPending?: boolean;
  /** Home's pull-to-refresh count: each pull re-reads the draft status, and with it the order. */
  pullKey?: number;
}

export function PreDraftCard({ leagueId, draftDate, numParticipants, repliesPending = false, pullKey = 0 }: PreDraftCardProps) {
  const { colors } = useTheme();
  const { fontScale } = useWindowDimensions();
  const { user } = useAuth();
  const { activeLeague } = useLeagueContext();
  const auto = useDraftAutoStart(leagueId, { kick: false });
  const { ds, phase, serverNow, reread } = auto;
  // The code shown and shared is the member's OWN (personal invites): never the league row's, no fallback (lib/game/myInvite.ts).
  const invite = auto.fixes.invite;
  const inviteCode = invite.code;
  // The order re-reads with the status (T-1h, T, the poll from T, a pull): set at T-1h, never stale "waiting".
  const { waiting, members, loading, memberCount, minMembers, orderRevealed } = usePreDraftData(leagueId, auto.statusKey);
  // Home's pull re-reads the status (the first value is the mount's own read).
  useEffect(() => {
    if (pullKey > 0) reread();
  }, [pullKey, reread]);
  const view = phase ? homeView(phase, ds.isCommissioner, auto.fixable.length) : null;
  const commissionerName = members.find((m) => m.userId === activeLeague?.commissioner_id)?.displayName || COMMISSIONER_FALLBACK;

  async function onShare() {
    if (!inviteCode) return;
    try {
      await Share.share({ message: inviteShareMessage(inviteCode) });
    } catch {
      // A dismissed share sheet is not an error.
    }
  }

  // S9 (Design Lead, 2026-09-30): while WAITING, the caption above is
  // about reaching the draft-order threshold ("3 joined · 4 needed to
  // draft"), not filling the whole roster -- the dashed avatar's own "+N"
  // must track the SAME milestone (minMembers), or it contradicts the
  // caption right next to it ("+3" toward an 8-seat league that hasn't
  // even started counting down yet, instead of "+1" until the order sets).
  // Once the order IS set, "+N" goes back to counting toward the full
  // roster (numParticipants) -- the board's "6 of 8 joined" case.
  const overflow = waiting
    ? Math.max(0, minMembers - members.length)
    : Math.max(0, numParticipants - members.length);
  // The server's draft time once the status is read; the league row's until then.
  const startsAt = ds.startsAt ?? (phase === null ? draftDate : null);
  const dateLabel = startsAt ? etWhenLabel(new Date(startsAt).getTime()) : draftDateTimeLabel(null);
  const countdown = view?.countdown && startsAt ? countdownCopy(view.countdown, startsAt, serverNow) : null;
  const clock = countdown ? countdown.clock : startsAt && phase === null ? startClock(new Date(startsAt).getTime() - serverNow) : null;
  // Once the room is open (room_open / starting): your position, and the button goes to the room.
  const roomOpen = view?.countdown === 'room_open' || view?.countdown === 'starting';
  const pick = roomOpen ? yourPickLine(orderRevealed, user?.id ?? '', ordinal) : null;
  const postponed = phase === 'postponed';
  // Share follows the one ruled condition (Giorgio, B, #call-share-locked): only before the draft,
  // hidden from the hour before it (room open) on; the code itself always shows.
  const shareShown = inviteShareShownFor(
    { seasonStatus: activeLeague?.season_status, draftStatus: activeLeague?.draft_status, draftDate: inviteShareDraftTime(phase !== null, ds.startsAt, draftDate) },
    serverNow,
  );
  // Share's space is kept while the code loads, under the SAME condition that shows Share when it is ready.
  const slot = shareSlot(invite.status, shareShown);
  // Ruling B (board #call-ux-pass1): the commissioner sets the time right here,
  // in the same Draft time sheet, opened in place (its own, so it never doubles
  // up with the blockers card's sheet). No Set later: there's no time yet.
  const setsTime = homeSetsDraftTime(!!view?.noDate, ds.isCommissioner, repliesPending);
  const [picking, setPicking] = useState(false);

  const blocks = preDraftBlocks({
    memberPostponed: !!view?.memberPostponed,
    noDate: !!view?.noDate,
    date: !!dateLabel,
    roomOpenTag: !!countdown && view?.countdown === 'room_open',
    countdown: !!clock,
    starting: !!countdown?.starting,
    pick: !!pick,
    waiting: !loading && !!waiting,
    buttons: !waiting,
  });

  function renderBlock(b: PreDraftBlock): ReactNode {
    switch (b) {
      case 'postponedTitle':
        return <Text variant="title">{memberPostponedCopy(commissionerName).title}</Text>;
      case 'noDate':
        // Rule 12 (the sweep, row 6): the commissioner's card is the title and "Set draft time" (the button says it); a member's line names
        // who sets it. GS-11: no draft block while a renewal's replies are pending (the counts card says why).
        return homeNoDateBlock(true, repliesPending) ? (
          <View style={styles.stack}>
            <Text variant="title">{NO_DATE_TITLE}</Text>
            {setsTime ? null : <Text variant="callout" tone="secondary" subOf="title">{noDateCopy(ds.isCommissioner, commissionerName)}</Text>}
          </View>
        ) : null;
      case 'roomOpenTag':
        return <Text variant="tag" style={{ color: colors.liveText }}>{countdown!.tag}</Text>;
      case 'countdown':
        return <Text variant="score.xl" style={styles.countdown}>{clock}</Text>;
      case 'date':
        return <Text variant="callout" style={styles.bold}>{keepTime(dateLabel!)}</Text>;
      case 'starting':
        return (
          <View style={styles.starting}>
            <ActivityIndicator color={colors.text} />
            <Text variant="callout" style={styles.bold}>{countdown!.starting}</Text>
          </View>
        );
      case 'pick':
        return <Text variant="callout" style={[styles.bold, { color: colors.youText }]}>{pick}</Text>;
      case 'waiting':
        return (
          <View style={[styles.orderWaiting, { backgroundColor: colors.inset }]}>
            <Text variant="tag" style={{ color: colors.liveText }}>
              {DRAFT_ORDER_WAITING_TAG}
            </Text>
            <View style={styles.progressRow} accessibilityLabel={`${memberCount} of ${minMembers} managers`}>
              {Array.from({ length: minMembers }, (_, i) => (
                <View key={i} style={[styles.progressSeg, { backgroundColor: i < memberCount ? colors.you : colors.track }]} />
              ))}
            </View>
            <Text variant="caption" style={styles.progressCaption}>
              {managersProgressCaption(memberCount, minMembers)}
            </Text>
          </View>
        );
      case 'buttons':
        return setsTime ? (
          <View style={styles.stack}>
            <Button label={SET_DRAFT_TIME} onPress={() => setPicking(true)} variant="primary" status={auto.fixes.busy ? 'loading' : 'idle'} />
            <Button label={BUILD_YOUR_QUEUE} onPress={() => router.push('/(tabs)/league')} variant="secondary" />
            {auto.fixes.fixError ? (
              <Text variant="callout" color={colors.danger} accessibilityLiveRegion="polite">{auto.fixes.fixError}</Text>
            ) : null}
          </View>
        ) : (
          <View style={styles.primary}>
            <Button label={roomOpen ? GO_TO_DRAFT_ROOM : BUILD_YOUR_QUEUE} onPress={() => router.push('/(tabs)/league')} variant="primary" />
          </View>
        );
    }
  }

  return (
    <>
      {/* Onboarding W4: the week window, taught once in place on the first pre-draft Home. */}
      <FirstTimeTip tip="weekWindow" />
      {view?.blockers ? (
        <AutoStartBlockers
          auto={auto}
          phase={view.blockers}
          playoffTeams={activeLeague?.playoff_teams ?? null}
        />
      ) : null}

      {/* Unknown status paints no draft card (never the plain one first); postponed (commissioner) is the blockers card. */}
      {homeShowsDraftCard(view, ds.status === 'error') ? (
      <Card style={styles.card}>
        <View style={styles.header}>
          <Text variant="tag" style={{ color: colors.liveText }}>
            {view?.memberPostponed ? memberPostponedCopy(commissionerName).tag : PRE_DRAFT_TAG}
          </Text>
        </View>
        {blocks.map((b) => <View key={b}>{renderBlock(b)}</View>)}
      </Card>
      ) : null}

      <Card style={styles.card}>
        <View style={styles.sectionHeader}>
          <Text variant="headline">{MEMBERS_TITLE}</Text>
          <Text variant="caption" tone="secondary" subOf="headline">
            {waiting ? membersNeededCaption(memberCount, minMembers) : membersJoinedCaption(members.length, numParticipants)}
          </Text>
        </View>
        <View style={styles.membersRow}>
          {/* S-3: you are marked by your own id and placed first, never "whoever the server listed first". */}
          {membersYouFirst(members, user?.id).map(({ member: m, isYou }) => (
            // §9C: yours on your fill (`you` + `onYou`), everyone else's on `inset` + `text`.
            // Crests (2026-11-25, "B, with names"): the crest, and the manager's first name under it, yours first and in your colour.
            <View key={m.userId} style={[styles.memberCell, { width: memberLabelWidth(fontScale) }]}>
              <Avatar name={m.displayName} crest={m.crestId} size={AVATAR} tone={isYou ? 'you' : 'neutral'} />
              <Text variant="caption" numberOfLines={1} maxFontSizeMultiplier={MEMBER_LABEL_MAX_SCALE} color={isYou ? colors.you : colors.text2} style={isYou ? styles.memberNameYou : styles.memberName}>
                {memberFirstName(m.displayName)}
              </Text>
            </View>
          ))}
          {overflow > 0 ? (
            <View style={[styles.plusDisc, { borderColor: colors.borderStrong }]}>
              <Text variant="callout" tone="secondary" maxFontSizeMultiplier={PLUS_MAX_SCALE}>
                +{overflow}
              </Text>
            </View>
          ) : null}
        </View>
        <View style={[styles.codeRow, { backgroundColor: colors.sunken }]}>
          <View style={styles.codeTexts}>
            <Text variant="caption" tone="secondary">
              {INVITE_CODE_LABEL}
            </Text>
            {/* One token, one line (Design Lead, 2026-11-01): never a lone "d" on its own line. */}
            {inviteCode ? <InviteCodeText variant="callout" style={styles.code} code={inviteCode} /> : invite.status === 'loading' ? <InviteCodeSkeleton variant="callout" letterSpacing={2} /> : null}
          </View>
          {slot === 'try_again' ? (
            <View style={styles.codeShare}>
              <Button label="Try again" onPress={invite.retry} variant="secondary" size="sm" />
            </View>
          ) : slot === 'share' || slot === 'share_disabled' ? (
            <View style={styles.codeShare}>
              <Button label="Share" onPress={onShare} variant="secondary" size="sm" disabled={!inviteCode} />
            </View>
          ) : null}
        </View>
      </Card>

      <DraftDateSheet
        visible={picking && setsTime}
        initial={null}
        onConfirm={(d) => void auto.fixes.saveDraftTime(d, { firstTime: true })}
        onClose={() => setPicking(false)}
      />

    </>
  );
}

const AVATAR = 36;
/** The "+N" disc's text takes the chips' own ceiling (type.tag.maxScale, as PhaseChip does). */
export const PLUS_MAX_SCALE = typeScale.tag.maxScale;

const styles = StyleSheet.create({
  card: {
    padding: space[6],
    gap: space[3],
    borderRadius: radius.lg,
  },
  stack: {
    gap: space[3],
  },
  // The board's button sits a little apart from the lines above it.
  primary: {
    marginTop: space[2],
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  countdown: {
    fontVariant: ['tabular-nums'],
  },
  starting: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[3],
  },
  bold: {
    fontWeight: '700',
  },
  orderWaiting: {
    padding: space[4],
    borderRadius: radius.md,
    gap: space[2],
  },
  progressRow: {
    flexDirection: 'row',
    gap: space[1],
  },
  progressSeg: {
    flex: 1,
    height: 6,
    borderRadius: 3,
  },
  progressCaption: {
    fontVariant: ['tabular-nums'],
  },
  // The label and its value share a line while they fit; when they don't (accessibility sizes) the value drops under the label, to the
  // left (a wrapped item on its own line starts at the left under space-between), instead of running past the card's edge.
  sectionHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    columnGap: space[3],
    rowGap: space[1],
  },
  membersRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: space[1],
    rowGap: space[3],
    alignItems: 'flex-start',
  },
  memberCell: {
    alignItems: 'center',
    gap: space[1],
  },
  memberName: { fontWeight: '600', maxWidth: '100%' },
  memberNameYou: { fontWeight: '800', maxWidth: '100%' },
  // The "+N" disc never clips its text: its text takes the chips' cap (PLUS_MAX_SCALE) and the disc is a MINIMUM size, so at the sizes where
  // "+2" fits in 36pt it is the same 36pt dashed circle as before, and where it does not the disc grows (into a pill) around it.
  plusDisc: {
    minWidth: AVATAR,
    minHeight: AVATAR,
    borderRadius: AVATAR / 2,
    paddingHorizontal: space[1],
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'transparent',
    borderWidth: 1.5,
    borderStyle: 'dashed',
  },
  // Wraps like League settings' invite row: at XXXL Share drops under the code instead of squeezing it.
  codeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space[3],
    borderRadius: radius.md,
    paddingHorizontal: space[4],
    paddingVertical: space[3],
  },
  // maxWidth: the code never runs past the row, so it fits itself to one line (InviteCodeText).
  codeTexts: {
    flexGrow: 1,
    flexShrink: 0,
    flexBasis: 'auto',
    maxWidth: '100%',
  },
  codeShare: {
    marginLeft: 'auto',
  },
  code: {
    fontVariant: ['tabular-nums'],
    fontWeight: '700',
    letterSpacing: 2,
  },
});

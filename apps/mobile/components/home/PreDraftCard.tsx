/* eslint-disable @typescript-eslint/no-use-before-define -- RN styles-at-bottom idiom: `styles` is declared below and only referenced inside the render, which runs after module init, so there is no TDZ. See CLAUDE.md ("ESLint (mobile)"). */
import { useEffect, useState, type ReactNode } from 'react';
import { ActivityIndicator, Share, StyleSheet, useWindowDimensions, View } from 'react-native';
import { router } from 'expo-router';

import { radius, space } from '@/constants/tokens';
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
import { membersYouFirst, preDraftCodeRow, preDraftMembersPlan } from '@/lib/home/preDraftMembers';
import { MEMBER_LABEL_MAX_SCALE, memberFirstName, memberLabelWidth } from '@/lib/crests/memberLabel';
import { useLeagueContext } from '@/lib/LeagueContext';
import { useDraftAutoStart } from '@/lib/game/useDraftAutoStart';
import { inviteShareDraftTime, inviteShareMessage, inviteShareShownFor } from '@/lib/game/leagueSettingsEntry';
import {
  COMMISSIONER_FALLBACK,
  NO_DATE_TITLE,
  countdownCopy,
  whenLabel,
  homeShowsDraftCard,
  homeView,
  memberPostponedCopy,
  noDateCopy,
  startClock,
  yourPickLine,
} from '@/lib/game/autoStart';
import { AutoStartBlockers } from '@/components/game/AutoStartBlockers';
import { DraftDateSheet } from '@/components/game/DraftDateSheet';
import { InviteCodeText } from '@/components/game/InviteCodeText';
import { InviteCodeSkeleton } from '@/components/game/InviteCodeSkeleton';
import { shareSlot } from '@/lib/game/myInvite';
import { SET_DRAFT_TIME, homeNoDateBlock, homeSetsDraftTime } from '@/lib/game/draftTimeSheet';
import {
  BUILD_YOUR_QUEUE, GO_TO_DRAFT_ROOM, INVITE_CODE_LABEL, draftDateLine,
} from '@/lib/home/homeCopy';
import { preDraftBlocks, type PreDraftBlock } from '@/lib/home/calmHome';

// Stockpile — <PreDraftCard> (Phase 3b-2, states 6 — "before the draft" +
// "waiting for managers"): the draft card and the Members card (Design Lead
// ruling, 2026-09-30, B4). get_draft_order's own fetch lives in usePreDraftData,
// not here -- this component is render only.
//
// 3c-2, draft auto-start: the draft card runs on the SAME hook and rules as
// the League tab's lobby (useDraftAutoStart, lib/game/autoStart homeView), so
// Home and the League tab never disagree: the countdown on the server's
// clock, "Draft room open · starts in" with your position, "Starting the
// draft" at 0:00, the commissioner's needs-you card when the draft is at risk
// (board ReconfirmHome: on top of the draft card), and postponed for everyone.
// Home never asks the server to start (the lobby does; the server does anyway).
//
// Home without the small lines (Giorgio, 2026-12-12; boards #call-lean-home-more and
// -last): the countdown (score.xl, the screen's one big number), "Draft {date}" and the
// button. No tag, no order box, no pick number. Members has no header: a crest per
// manager, a dashed circle per open seat, "4 needed to draft" only while short, and the
// invite code only beside Share. VoiceOver keeps what the screen drops.
//
// Game Night (§9C, W4): rimmed cards; your crest in YOUR fill (`you`) with your name in
// `youText`, the others on `inset`; the invite code on a `sunken` well; the one primary is
// the accent pill (sp Button).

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
  const { ds, phase, serverNow, reread, zone } = auto;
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

  // The server's draft time once the status is read; the league row's until then.
  const startsAt = ds.startsAt ?? (phase === null ? draftDate : null);
  const dateLabel = startsAt ? whenLabel(new Date(startsAt).getTime(), zone) : draftDateTimeLabel(null, zone);
  const countdown = view?.countdown && startsAt ? countdownCopy(view.countdown, startsAt, serverNow, zone) : null;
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

  // A seat can be taken exactly while a code can be shared (before the draft room opens).
  const membersPlan = preDraftMembersPlan({ loading, waiting: !!waiting, joined: waiting ? memberCount : members.length, minMembers, capacity: numParticipants, seatOpenable: shareShown });
  const codeRow = preDraftCodeRow(slot, shareShown);
  const noDateShown = !!view?.noDate && homeNoDateBlock(true, repliesPending);

  const blocks = preDraftBlocks({
    memberPostponed: !!view?.memberPostponed,
    // With "Set draft time" right there, the button says there is no time yet.
    noDate: noDateShown && (!setsTime || !!waiting),
    countdown: !!clock,
    date: !!dateLabel,
    starting: !!countdown?.starting,
    buttons: !waiting,
  });
  // A button that is all the card holds is drawn alone, like "Run it back".
  const loneButton = blocks.length === 1 && blocks[0] === 'buttons' && !setsTime;
  // What VoiceOver still hears where the screen dropped a line.
  const spokenClock = countdown ? [`${countdown.tag} ${clock}`, pick].filter(Boolean).join('. ') : undefined;

  function renderBlock(b: PreDraftBlock): ReactNode {
    switch (b) {
      case 'postponedTitle': {
        const c = memberPostponedCopy(commissionerName);
        return <Text variant="title" accessibilityLabel={`${c.tag}. ${c.title}`}>{c.tag}</Text>;
      }
      case 'noDate':
        // A member keeps the headline alone; VoiceOver still hears who sets it.
        return (
          <Text variant="title" accessibilityLabel={`${NO_DATE_TITLE}. ${noDateCopy(ds.isCommissioner, commissionerName)}`}>
            {NO_DATE_TITLE}
          </Text>
        );
      case 'countdown':
        return <Text variant="score.xl" style={styles.countdown} accessibilityLabel={spokenClock}>{clock}</Text>;
      case 'date':
        return <Text variant="callout" subOf="headline" style={styles.bold}>{keepTime(draftDateLine(dateLabel!))}</Text>;
      case 'starting':
        return (
          <View style={styles.starting}>
            <ActivityIndicator color={colors.text} />
            <Text variant="callout" style={styles.bold}>{countdown!.starting}</Text>
          </View>
        );
      case 'buttons':
        return setsTime ? (
          <View style={[styles.stack, styles.primary]}>
            <Button label={SET_DRAFT_TIME} onPress={() => setPicking(true)} variant="primary" status={auto.fixes.busy ? 'loading' : 'idle'} />
            <Button label={BUILD_YOUR_QUEUE} onPress={() => router.push('/(tabs)/league')} variant="secondary" />
            {auto.fixes.fixError ? (
              <Text variant="callout" color={colors.danger} accessibilityLiveRegion="polite">{auto.fixes.fixError}</Text>
            ) : null}
          </View>
        ) : (
          <View style={loneButton ? null : styles.primary}>
            <Button label={roomOpen ? GO_TO_DRAFT_ROOM : BUILD_YOUR_QUEUE} onPress={() => router.push('/(tabs)/league')} variant="primary" />
          </View>
        );
    }
  }

  return (
    <>
      {view?.blockers ? (
        <AutoStartBlockers
          lean
          auto={auto}
          phase={view.blockers}
          playoffTeams={activeLeague?.playoff_teams ?? null}
        />
      ) : null}

      {/* Unknown status paints no draft card (never the plain one first); postponed (commissioner) is the blockers card. */}
      {homeShowsDraftCard(view, ds.status === 'error') && blocks.length > 0 ? (
      <>
      {loneButton ? renderBlock('buttons') : (
      <Card style={styles.card}>
        {blocks.map((b) => <View key={b}>{renderBlock(b)}</View>)}
      </Card>
      )}
      </>
      ) : null}

      <Card style={styles.card}>
        {/* The card's spoken name. A sliver over the top padding: nothing is drawn and nothing moves. */}
        <View accessible accessibilityRole="header" accessibilityLabel={membersPlan.spoken} style={styles.spokenTitle} />
        <View style={styles.membersRow}>
          {/* S-3: you are marked by your own id and placed first, never "whoever the server listed first". */}
          {membersYouFirst(members, user?.id).map(({ member: m, isYou }) => (
            // §9C: yours on your fill (`you` + `onYou`), everyone else's on `inset` + `text`.
            // Crests (2026-11-25, "B, with names"): the crest, and the manager's first name under it, yours first and in your colour.
            <View key={m.userId} style={[styles.memberCell, { width: memberLabelWidth(fontScale) }]}>
              <Avatar name={m.displayName} crest={m.crestId} size={AVATAR} tone={isYou ? 'you' : 'neutral'} />
              <Text variant="caption" numberOfLines={1} maxFontSizeMultiplier={MEMBER_LABEL_MAX_SCALE} color={isYou ? colors.youText : colors.text2} style={isYou ? styles.memberNameYou : styles.memberName}>
                {memberFirstName(m.displayName)}
              </Text>
            </View>
          ))}
          {Array.from({ length: membersPlan.openSeats }, (_, i) => (
            <View key={`seat-${i}`} style={[styles.memberCell, { width: memberLabelWidth(fontScale) }]}>
              <View style={[styles.openSeat, { borderColor: colors.borderStrong }]} />
            </View>
          ))}
        </View>
        {membersPlan.line ? (
          <Text variant="callout" subOf="headline" style={styles.bold} accessibilityLabel={membersPlan.spokenLine ?? undefined}>{membersPlan.line}</Text>
        ) : null}
        {codeRow.row ? (
          <View style={[styles.codeRow, { backgroundColor: colors.sunken }]}>
            <View style={styles.codeTexts}>
              {codeRow.label ? (
                <Text variant="caption" tone="secondary">
                  {INVITE_CODE_LABEL}
                </Text>
              ) : null}
              {/* One token, one line (Design Lead, 2026-11-01): never a lone "d" on its own line. */}
              {inviteCode ? <InviteCodeText variant="callout" subOf="headline" style={styles.code} accessibilityLabel={`${INVITE_CODE_LABEL} ${inviteCode}`} code={inviteCode} /> : invite.status === 'loading' ? <InviteCodeSkeleton variant="callout" subOf="headline" letterSpacing={2} /> : null}
            </View>
            {slot === 'try_again' ? (
              <View style={styles.codeShare}>
                <Button label="Try again" onPress={invite.retry} variant="secondary" size="sm" />
              </View>
            ) : (
              <View style={styles.codeShare}>
                <Button label="Share" onPress={onShare} variant="secondary" size="sm" disabled={!inviteCode} />
              </View>
            )}
          </View>
        ) : null}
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

const styles = StyleSheet.create({
  card: {
    padding: space[6],
    gap: space[3],
    borderRadius: radius.lg,
  },
  stack: {
    gap: space[3],
  },
  // 16 from the headline to the button, as on every Home card (the card's own gap is 8).
  primary: {
    marginTop: space[5] - space[3],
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
  spokenTitle: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: space[6],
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
  openSeat: {
    width: AVATAR,
    height: AVATAR,
    borderRadius: AVATAR / 2,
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
    // 16 under the crests (the card's own gap is 8).
    marginTop: space[5] - space[3],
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

/* eslint-disable @typescript-eslint/no-use-before-define -- RN styles-at-bottom idiom: `styles` is declared below and only referenced inside the render, which runs after module init, so there is no TDZ. See CLAUDE.md ("ESLint (mobile)"). */
import { Pressable, StyleSheet, View } from 'react-native';
import { router, usePathname } from 'expo-router';

import { Avatar } from '@/components/sp/Avatar';
import { Icon } from '@/components/sp/Icon';
import { useMyCrests } from '@/lib/crests/myCrestsStore';
import { LeaguePill } from '@/components/shell/LeaguePill';
import { ScreenTitle } from '@/components/shell/ScreenTitle';
import { useScreenTopInset } from '@/components/shell/ScreenPresentation';
import { useLeagueContext } from '@/lib/LeagueContext';
import { useSession } from '@/lib/SessionProvider';
import { aboutLabel } from '@/lib/game/infoPopups';
import { profileFromPathname, profileHref } from '@/lib/shell/profileBack';
import { BAR_GAP, BAR_SIDE_PADDING, INFO_HIT_SLOP, INFO_SIZE, MARK_SIZE, TRAILING_GAP } from '@/lib/shell/shellBarLayout';
import { space } from '@/constants/tokens';

// Phase 3b-1 — every tab's header (spec row 10; DESIGN_DIRECTION §3 IA):
// the league pill on the left of every league-scoped header and the avatar
// on the right (Profile left the tab bar; the avatar is its entry). With no
// leagues there is nothing to scope, so the header shows the screen's title
// instead of a pill (board "Home with no leagues").
//
// The top bar (Giorgio, 2026-11-06, "A for both"): the SAME bar on every tab,
// Portfolio included, and no tab shows a phase chip in it (each tab's own
// content says the phase). It is the first thing inside the tab's scroll
// content (BarsRefresh's `header`), so it scrolls away with the page. A
// sub-screen with its own back control (Stock search, Trade history) passes
// no `showAvatar`: Profile is a tab-level entry, and the back control is there.
//
// The "i" (Giorgio, 2026-12-01, "info C"): on Stocks, Matchup, Portfolio and the draft room, an "i" just left of the mark brings
// back that screen's walkthrough (`info`). Home and League have none (a button that opened nothing would be a dead control).
// The league pill takes what is left and shrinks first; the trailing cluster never shrinks and ends with the mark, so the mark
// is in exactly the same place on every tab (lib/shell/shellBarLayout.ts holds the numbers and the test that sums them).

export interface ShellHeaderProps {
  /** Shown when there is no active league (zero leagues). */
  title: string;
  /** Every tab: the avatar that opens Profile. Omitted only on a sub-screen that has a back control. */
  showAvatar?: boolean;
  /** The screen's walkthrough: the "i" left of the mark, "About {title}" to VoiceOver. Omitted on Home and League. */
  info?: { title: string; onOpen: () => void } | { reserved: true };
}

export function ShellHeader({ title, showAvatar = false, info }: ShellHeaderProps) {
  // None inside an iOS page sheet (Trade history), which already starts below the status bar; a tab keeps it.
  const topInset = useScreenTopInset();
  const { activeLeague, leagues, loading } = useLeagueContext();
  const { username, user } = useSession();
  const displayName = username ?? user?.email ?? '';
  // The crest this manager wears stands in for the initials on every tab (the plan: the mark draws the worn crest).
  const { mine } = useMyCrests();
  // Profile's back link names the tab it came from (W8 F3): the pathname at the moment of the tap.
  const pathname = usePathname();

  return (
    <View style={[styles.header, { paddingTop: topInset + space[3] }]}>
      {activeLeague ? (
        <LeaguePill name={activeLeague.name} totalLeagues={leagues.length} />
      ) : loading ? (
        // Leagues still loading (e.g. right after sign-in): hold the pill's
        // place rather than flash the no-leagues title and swap it out.
        <View style={styles.pending} />
      ) : (
        <ScreenTitle style={styles.title}>{title}</ScreenTitle>
      )}
      {showAvatar ? (
        <View style={styles.trailing}>
          {info && 'reserved' in info ? (
            // The "i"'s place before its version is known (a tier league's slots are still being read): same box, invisible, not
            // tappable, hidden from VoiceOver, so the league pill is where it will stay when the "i" appears in place.
            <View style={[styles.info, styles.reserved]} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" testID="header-info-reserved">
              <Icon name="info" size="headline" tone="text2" />
            </View>
          ) : info ? (
            <Pressable
              onPress={info.onOpen}
              accessibilityRole="button"
              accessibilityLabel={aboutLabel(info.title)}
              hitSlop={INFO_HIT_SLOP}
              style={styles.info}
              testID="header-info"
            >
              <Icon name="info" size="headline" tone="text2" />
            </Pressable>
          ) : null}
          <Pressable
            onPress={() => router.push(profileHref(profileFromPathname(pathname)))}
            accessibilityRole="button"
            accessibilityLabel="Profile"
            hitSlop={4}
          >
            <Avatar name={displayName} crest={mine.worn} size={MARK_SIZE} />
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: BAR_GAP,
    paddingHorizontal: BAR_SIDE_PADDING,
    paddingBottom: space[4],
  },
  // The "i" (when there is one) and the mark. Never shrinks, and the mark is always last: the mark's place does not depend on the "i".
  trailing: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: TRAILING_GAP,
    flexShrink: 0,
  },
  info: {
    width: INFO_SIZE,
    height: INFO_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reserved: {
    opacity: 0,
  },
  title: {
    flexShrink: 1,
  },
  pending: {
    minHeight: 36,
  },
});

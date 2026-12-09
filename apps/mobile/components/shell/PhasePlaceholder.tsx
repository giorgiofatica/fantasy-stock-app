/* eslint-disable @typescript-eslint/no-use-before-define -- RN styles-at-bottom idiom: `styles` is declared below and only referenced inside the render, which runs after module init, so there is no TDZ. See CLAUDE.md ("ESLint (mobile)"). */
import { ReactNode, useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { space } from '@/constants/tokens';
import { EmptyState, type EmptyStateIconProps } from '@/components/sp/EmptyState';
import { useTheme } from '@/components/sp/ThemeProvider';
import { ShellHeader } from '@/components/shell/ShellHeader';
import { BarsRefresh } from '@/components/shell/BarsRefresh';
import { waitingSpinnerDelayMs } from '@/lib/invite/waitingSpinner';

// Phase 3b-1 — the honest placeholder for a tab whose real screen belongs to
// a later phase (spec row 16: Matchup → 3c, League → 3c, Portfolio → 3e,
// Home's league state → 3b-2). It says plainly that the screen is coming,
// shows the active league's phase through the shared PhaseChip, and keeps
// the shell (header, pill, tab bar) fully working around it. No old screen
// is restyled piecemeal.

export interface PhasePlaceholderProps {
  title: string;
  icon: (props: EmptyStateIconProps) => ReactNode;
  heading: string;
  /** Optional: a heading and its actions need no line under them (UX rule 12). */
  message?: string;
  actionLabel?: string;
  onAction?: () => void;
  secondaryActionLabel?: string;
  onSecondaryAction?: () => void;
  /** S5: pull to refresh with the rising bars. Without it the page still scrolls, with the top bar in it. */
  onRefresh?: () => Promise<void>;
  /** Drawn INSIDE a tab's own scroll content (Home's and Matchup's failed or not-started body): just the message, with no
   * bar and no scroll view of its own, because the tab already has both (a second bar would sit under the first). */
  embedded?: boolean;
  /** The header alone, no body: the same look as Home while its list loads. For NoLeagueState while an invite waits to be joined. */
  headerOnly?: boolean;
}

export function PhasePlaceholder({
  title,
  icon,
  heading,
  message,
  actionLabel,
  onAction,
  secondaryActionLabel,
  onSecondaryAction,
  onRefresh,
  embedded = false,
  headerOnly = false,
}: PhasePlaceholderProps) {
  const { colors } = useTheme();

  const body = (
    <EmptyState
      icon={icon}
      title={heading}
      message={message}
      actionLabel={actionLabel}
      onAction={onAction}
      secondaryActionLabel={secondaryActionLabel}
      onSecondaryAction={onSecondaryAction}
    />
  );

  if (embedded) return <View style={styles.embedded}>{body}</View>;

  if (headerOnly) {
    return (
      <View style={[styles.screen, { backgroundColor: colors.bg }]}>
        <ShellHeader title={title} showAvatar />
        <WaitingSpinner />
      </View>
    );
  }

  return (
    // The same top bar as every tab (the league pill, your avatar; no phase chip), scrolling away with the page
    // (the board's "A for both", 2026-11-06).
    <View style={[styles.screen, { backgroundColor: colors.bg }]}>
      <BarsRefresh onRefresh={onRefresh} header={<ShellHeader title={title} showAvatar />} contentContainerStyle={styles.content}>
        {body}
      </BarsRefresh>
    </View>
  );
}

/** The header-only state's spinner: nothing at first, then (after lib/invite/waitingSpinner.ts's delay) the app's centred spinner, no
 * words. It mounts with the header-only state and unmounts with it, so it is gone the moment the invite sheet or "You're in" takes over. */
function WaitingSpinner() {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const delay = waitingSpinnerDelayMs(0);
    if (delay === null) return;
    const id = setTimeout(() => setShown(true), delay);
    return () => clearTimeout(id);
  }, []);
  if (!shown) return null;
  return (
    <View style={styles.waiting} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <ActivityIndicator />
    </View>
  );
}

const styles = StyleSheet.create({
  waiting: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingBottom: space[10],
  },
  screen: {
    flex: 1,
  },
  embedded: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingBottom: space[10],
  },
  content: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: space[5],
    paddingBottom: space[10],
  },
});

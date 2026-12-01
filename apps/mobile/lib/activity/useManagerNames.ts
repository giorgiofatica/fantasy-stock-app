/**
 * useManagerNames: the league members' names for the waiver order, Activity and the Claims report, from the same league ledger the
 * stock sheet and Portfolio already read (shared and cached: no new request). A name it cannot resolve is the app's existing
 * "another manager" wording, never an id.
 */
import { useCallback } from 'react';

import { useLeagueContext } from '@/lib/LeagueContext';
import { useSession } from '@/lib/SessionProvider';
import { SEAM_ON } from '@/lib/game/devSeam';
import { SEAM_ME } from '@/lib/game/seamTables';
import { usePortfolioLedger } from '@/lib/money/usePortfolioLedger';

export const UNKNOWN_MANAGER = 'Another manager';

export function useManagerNames(): { nameOf: (userId: string) => string; isMe: (userId: string) => boolean } {
  const { activeLeague } = useLeagueContext();
  const { user } = useSession();
  const { ledger } = usePortfolioLedger(activeLeague?.id ?? null);
  const me = SEAM_ON ? SEAM_ME : (user?.id ?? null);
  const nameOf = useCallback((userId: string) => ledger?.members.find((m) => m.user_id === userId)?.display_name || UNKNOWN_MANAGER, [ledger]);
  const isMe = useCallback((userId: string) => userId === me, [me]);
  return { nameOf, isMe };
}

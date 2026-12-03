/**
 * The signed-in member's own invite code for one league (lib/game/myInvite.ts says why and how it is
 * read). `code` is null until it is `ready`; on `failed` the screen shows its usual retry state and
 * `retry` asks again. It never falls back to the league's code.
 *
 * Post-sign-in screens only: it goes through the capture seam (seamCalls), which no pre-sign-in screen
 * may import (supabase/tests/symbols_readers.test.ts).
 */
import { useCallback, useEffect, useState } from 'react';
import { seamRpc } from './seamCalls';
import { MY_INVITE_LOADING, fetchMyInvite, myInviteState, type MyInviteState } from './myInvite';

export type MyInviteView = MyInviteState & { retry: () => void };

export function useMyInvite(leagueId: string | null | undefined): MyInviteView {
  // The answer is keyed by the league it was asked for, so a league switch never shows the last league's code.
  const [held, setHeld] = useState<{ leagueId: string; state: MyInviteState } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!leagueId) return;
    let live = true;
    // The caller is the session's user: the server takes no user id (spec section 3), so the league id is the only argument.
    void fetchMyInvite(() => seamRpc('my_league_invite', { p_league_id: leagueId })).then((result) => {
      if (live) setHeld({ leagueId, state: myInviteState(result) });
    });
    return () => {
      live = false;
    };
  }, [leagueId, attempt]);

  const retry = useCallback(() => {
    // Back to "loading" while it asks again, so Try again is seen to do something.
    setHeld(null);
    setAttempt((n) => n + 1);
  }, []);

  const state = leagueId && held && held.leagueId === leagueId ? held.state : MY_INVITE_LOADING;
  return { ...state, retry };
}

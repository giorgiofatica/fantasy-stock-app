/**
 * useLeagueActivity: League › Activity's rows, newest first, a page at a time (the server's keyset cursor: the last row's time and id).
 * It reads only while the section is showing. A first read that fails is "error" (never "no buys or sells"); a later page that fails
 * keeps what is shown and offers the page again.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

import { appendActivity, hasMoreActivity, type ActivityRow } from './activity';
import { readActivityPage } from './activityApi';

export interface LeagueActivity {
  status: 'loading' | 'ready' | 'error';
  rows: ActivityRow[];
  hasMore: boolean;
  moreFailed: boolean;
  loadMore: () => void;
}

export function useLeagueActivity(leagueId: string | null, active: boolean, reload: number): LeagueActivity {
  const [state, setState] = useState<{ forLeague: string | null; status: LeagueActivity['status']; rows: ActivityRow[]; hasMore: boolean; moreFailed: boolean }>({ forLeague: null, status: 'loading', rows: [], hasMore: false, moreFailed: false });
  const busy = useRef(false);
  const generation = useRef(0);
  const latest = useRef(state);
  latest.current = state;

  useEffect(() => {
    if (!leagueId || !active) return;
    const mine = ++generation.current;
    busy.current = true;
    setState((s) => (s.forLeague === leagueId && s.status === 'ready' ? s : { forLeague: leagueId, status: 'loading', rows: [], hasMore: false, moreFailed: false }));
    void readActivityPage(leagueId, null).then((page) => {
      if (generation.current !== mine) return;
      busy.current = false;
      setState(page === null
        ? { forLeague: leagueId, status: 'error', rows: [], hasMore: false, moreFailed: false }
        : { forLeague: leagueId, status: 'ready', rows: page, hasMore: hasMoreActivity(page), moreFailed: false });
    });
  }, [leagueId, active, reload]);

  const loadMore = useCallback(() => {
    const s = latest.current;
    if (!leagueId || busy.current || s.forLeague !== leagueId || s.status !== 'ready' || !s.hasMore) return;
    const mine = generation.current;
    busy.current = true;
    setState((x) => ({ ...x, moreFailed: false }));
    void readActivityPage(leagueId, s.rows[s.rows.length - 1] ?? null).then((page) => {
      if (generation.current !== mine) return;
      busy.current = false;
      setState((x) => (page === null ? { ...x, moreFailed: true } : { ...x, rows: appendActivity(x.rows, page), hasMore: hasMoreActivity(page) }));
    });
  }, [leagueId]);

  const mine = state.forLeague === leagueId;
  return { status: mine ? state.status : 'loading', rows: mine ? state.rows : [], hasMore: mine && state.hasMore, moreFailed: mine && state.moreFailed, loadMore };
}

/**
 * useDraftAutoStart (3c-2): everything stateful about a league's draft
 * auto-start, shared by the League tab's lobby and Home's pre-draft card so
 * the two never disagree. The rules are lib/game/autoStart.ts (pure, tested);
 * this hook only wires them to the server:
 * - the draft-control status (start_state, starts_at, postponed, blockers),
 *   carried forward on the server's clock, ticking every second under two
 *   hours (else every 15 s), re-read at T−1h and T;
 * - at 0:00, when `kick` is on (the lobby only: both tabs stay mounted and one
 *   request per phone is enough), ONE start request per draft time; and, for
 *   both, a 3 s poll of the status and the league until it has started (the
 *   screens switch to the room) or been postponed;
 * - the commissioner's fixes: the playoff-teams stepper (lock first), the
 *   roster reconfirm, the invite share, and a draft time (a postponed draft's
 *   new one; Home's no-time card): the sheet holds it and "Set draft time"
 *   saves it here (the row checked, refusals mapped).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useDeviceTimeZone } from '../time/useDeviceTimeZone';
import { Share } from 'react-native';
import { useLeagueContext } from '../LeagueContext';
import { useDraftStatus } from './useDraftStatus';
import { useMyInvite } from './useMyInvite';
import { seamInvoke, seamUpdateLeague } from './seamCalls';
import { playoffTeamsSaveOutcome } from './playoffTeamsSave';
import { draftDateForSave, updatedOneRow } from './draftDateSave';
import { inviteShareDraftTime, inviteShareMessage, inviteShareShownFor } from './leagueSettingsEntry';
import { readFunctionRefusal } from '../functionRefusal';
import {
  DRAFT_TIME_NOT_SAVED,
  NEW_TIME_NOT_SAVED,
  confirmRosterRefusal,
  type FixOwner,
  draftTimeRefusal,
  deadlineLabel,
  timeLabel,
  fixableBlockers,
  lobbyPhase,
  lobbyView,
  nextBoundaryMs,
  phaseKnown,
  readSettled,
  SETTLE_CAP_MS,
  postponedAtMs,
  roomOpensAtMs,
  startKickOutcome,
} from './autoStart';

const TWO_HOURS = 2 * 60 * 60 * 1000;

export function useDraftAutoStart(leagueId: string, opts: { kick: boolean }) {
  const { activeLeague, refresh } = useLeagueContext();
  const [statusKey, setStatusKey] = useState(0);
  const zone = useDeviceTimeZone();

  const ds = useDraftStatus(leagueId, true, statusKey);
  // The key counter lives in a ref so a re-read can say WHICH read it asked for (the state's updater cannot return it).
  const keyRef = useRef(0);
  const rereadKey = useCallback(() => {
    keyRef.current += 1;
    setStatusKey(keyRef.current);
    return keyRef.current;
  }, []);
  const reread = useCallback(() => void rereadKey(), [rereadKey]);

  // The phase: the server's start_state on the server's clock. A re-read keeps
  // the last known phase while it loads, so cards never blink out.
  const [phoneNow, setPhoneNow] = useState(() => Date.now());
  const serverNow = phoneNow + ds.serverOffsetMs;
  const phase = phaseKnown(ds) ? lobbyPhase(ds, serverNow) : null;
  const fixable = fixableBlockers(ds.blockers);
  const view = phase ? lobbyView(phase, ds.isCommissioner, fixable.length) : null;

  const msLeft = ds.startsAt ? new Date(ds.startsAt).getTime() - serverNow : Number.POSITIVE_INFINITY;
  const fast = phase === 'starting' || msLeft < TWO_HOURS;
  useEffect(() => {
    const id = setInterval(() => setPhoneNow(Date.now()), fast ? 1000 : 15000);
    return () => clearInterval(id);
  }, [fast]);
  useEffect(() => {
    const boundary = nextBoundaryMs(ds.startsAt, Date.now() + ds.serverOffsetMs);
    if (boundary === null) return;
    const t = setTimeout(reread, Math.max(0, boundary - (Date.now() + ds.serverOffsetMs)) + 500);
    return () => clearTimeout(t);
  }, [ds.startsAt, ds.serverOffsetMs, reread]);

  // 0:00: one start request per draft time (the lobby), then poll (both).
  const kickedFor = useRef<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  useEffect(() => {
    if (!opts.kick || !view?.kick || !ds.startsAt || kickedFor.current === ds.startsAt) return;
    kickedFor.current = ds.startsAt;
    void (async () => {
      const { data: res, error } = await seamInvoke('draft-control', { body: { league_id: leagueId, action: 'start' } });
      const r = await readFunctionRefusal(res, error);
      const outcome = r.transport ? 'reread' : startKickOutcome(r.reason === null ? { ok: true } : { ok: false, reason: r.reason });
      setRetrying(outcome === 'retrying');
      reread();
      await refresh();
    })();
  }, [opts.kick, view?.kick, ds.startsAt, leagueId, refresh, reread]);
  useEffect(() => {
    if (phase !== 'starting' && phase !== 'started') return;
    const id = setInterval(() => {
      reread();
      void refresh();
    }, 3000);
    return () => clearInterval(id);
  }, [phase, refresh, reread]);

  // The commissioner's fixes.
  // A fix's refusal, with the sub-card that caused it (DraftBlockersCard shows it under that sub-card's controls).
  const [fixFailure, setFixFailure] = useState<{ message: string; owner: FixOwner } | null>(null);
  const fixError = fixFailure?.message ?? null;
  const setFixError = (message: string | null, owner: FixOwner) => setFixFailure(message === null ? null : { message, owner });
  const clearFixError = () => setFixFailure(null);
  const [busy, setBusy] = useState(false);

  // A saved fix holds `busy` (and the tapped button's spinner) until the status re-read behind it has landed
  // (readSettled), so the card never looks idle with the old blocker on it. Success or failure of the re-read both
  // end it, and SETTLE_CAP_MS ends it if a read never answers: never stuck busy.
  const [settleAt, setSettleAt] = useState<number | null>(null);
  useEffect(() => {
    if (settleAt === null) return;
    if (readSettled(ds.readKey, settleAt)) {
      setSettleAt(null);
      setBusy(false);
      return;
    }
    const t = setTimeout(() => {
      setSettleAt(null);
      setBusy(false);
    }, SETTLE_CAP_MS);
    return () => clearTimeout(t);
  }, [settleAt, ds.readKey]);
  const settleAfterSave = async () => {
    const target = rereadKey();
    try {
      await refresh();
    } finally {
      setSettleAt(target);
    }
  };

  const setPlayoffTeams = async (teams: number) => {
    setBusy(true);
    const res = await seamUpdateLeague(leagueId, { playoff_teams: teams });
    const outcome = playoffTeamsSaveOutcome(res);
    if (outcome.kind !== 'saved') {
      setFixError(outcome.line, 'playoff_teams_exceeds_members');
      // 'locked': the room opened under us, the card is about to change, so it holds busy for the re-read too.
      // Any other refusal changed nothing: nothing to wait for.
      if (outcome.kind === 'locked') await settleAfterSave();
      else setBusy(false);
      return;
    }
    clearFixError();
    await settleAfterSave();
  };

  const reconfirm = async (choice: 'move_forward' | 'invite') => {
    setBusy(true);
    const { data: res, error } = await seamInvoke('draft-control', { body: { league_id: leagueId, action: 'confirm_roster', choice } });
    // U-24: each refusal its own line (the audit's Rule 8 table); null when it saved.
    const refusal = confirmRosterRefusal(await readFunctionRefusal(res, error));
    setFixError(refusal, 'roster_reconfirm_required');
    if (refusal !== null) {
      // Refused: nothing changed, so nothing to wait for.
      setBusy(false);
      reread();
      await refresh();
      return;
    }
    await settleAfterSave();
  };

  // The blockers card's Share follows the one ruled condition (inviteShareShown): shown before the
  // draft (a postponed draft included: it has no draft time), hidden from the hour before it.
  const shareShown = inviteShareShownFor(
    {
      seasonStatus: activeLeague?.season_status,
      draftStatus: activeLeague?.draft_status,
      draftDate: inviteShareDraftTime(phase !== null, ds.startsAt, activeLeague?.draft_date),
    },
    serverNow,
  );
  // The code shown and shared is the MEMBER'S OWN (personal invites, lib/game/myInvite.ts), never the league's: no
  // fallback, so while it loads or if it fails there is no code and Share does nothing.
  const invite = useMyInvite(leagueId);
  const shareInvite = () => {
    const code = invite.code;
    if (code) void Share.share({ message: inviteShareMessage(code) });
  };

  // A draft time (a postponed draft's new one, the blockers card's sheet; or
  // Home's no-time card, its own sheet): the sheet holds it, "Set draft time" saves it.
  const [pickingTime, setPickingTime] = useState(false);
  const openPicker = () => {
    clearFixError();
    setPickingTime(true);
  };
  const closePicker = () => setPickingTime(false);
  // `firstTime`: Home's no-time card (its failure line has no "new"); otherwise a postponed draft's new time.
  const saveDraftTime = async (date: Date, opts: { firstTime?: boolean } = {}) => {
    setPickingTime(false);
    const value = draftDateForSave(false, date);
    if (!value.ok) {
      setFixError(value.error, 'draft_time');
      return;
    }
    setBusy(true);
    const res = await seamUpdateLeague(leagueId, { draft_date: value.value });
    setBusy(false);
    if (res.error || !updatedOneRow(res)) {
      setFixError(draftTimeRefusal(res.error) ?? (opts.firstTime ? DRAFT_TIME_NOT_SAVED : NEW_TIME_NOT_SAVED), 'draft_time');
      return;
    }
    clearFixError();
    reread();
    await refresh();
  };

  const postponedAt = postponedAtMs(ds.postponed);
  return {
    ds,
    phase,
    view,
    serverNow,
    /** The phone's zone: every draft time the lobby and Home print is in it (plan 2026-11-10-local-time-zone). */
    zone,
    retrying,
    reread,
    /** The status re-read counter (the T-1h and T boundaries, the poll from T, fixes, reread()). A read that must
     * follow the same moments keys on it: usePreDraftData's order (the stale "waiting" found on League B). */
    statusKey,
    fixable,
    // The commissioner's deadline names its day, in the phone's zone ("6:00 PM PT tomorrow"; Giorgio 2026-11-11, board #403 (b) B).
    roomLabel: ds.startsAt ? deadlineLabel(roomOpensAtMs(ds.startsAt), serverNow, zone) : null,
    postponedLabel: postponedAt !== null ? timeLabel(postponedAt, zone) : null,
    fixes: {
      busy, fixError, fixErrorOwner: fixFailure?.owner ?? null, setPlayoffTeams, reconfirm, shareInvite, shareShown, invite,
      pickingTime, openPicker, closePicker, saveDraftTime,
    },
  };
}

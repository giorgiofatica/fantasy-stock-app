/**
 * buildMatchupViewModel: the live numbers for the Matchup screen (3c).
 * It feeds the SAME inputs Home feeds liveWeekScore (get_home_league's
 * current_week ledgers, quotes, bars), so Matchup's live score is Home's
 * this-week number by construction. It adds the per-stock lineup rows and
 * the leader. It decides no phase: the caller picks the
 * view from homePhase (matchupPhase.ts).
 */
import { liveWeekScore } from '../home/liveWeekScore';
import { toLiveSnapshots, toLiveTrades, type GetHomeLeagueResult } from '../home/buildHomeViewModel';
import { lineupRows, pricedTotal, type LineupRow } from './lineupLedger';
import { leaderOf, type Leader } from './leadChange';
import { serverVerdict, weekResult, type ServerVerdict, type WeekResult } from './weekResult';

export interface MatchupInput {
  data: GetHomeLeagueResult;
  myUserId: string;
  quote: (symbol: string) => number | null;
  now: Date;
}

export interface SideView {
  userId: string;
  name: string;
  /** The worn crest, from the same standings row as the name. */
  crestId: string | null;
  isBot: boolean;
  gain: number;
  pct: number;
  unpriced: string[];
  lineup: LineupRow[];
  /** The side's live total as the Scoreboard shows it: the sum of the rows of the stocks that have
   * a live price (lineupLedger.pricedTotal). Always a number (Giorgio, PR #562); an unpriced stock is
   * "–" on its row and named in the price notice. */
  total: number;
}

export interface MatchupLiveViewModel {
  hasOpponent: boolean;
  me: SideView;
  opp: SideView | null;
  leader: Leader | null;
  /** Absolute dollar gap between the two totals; null with no opponent. */
  leadDollars: number | null;
}

export function nameOf(data: GetHomeLeagueResult, userId: string): { name: string; isBot: boolean; crestId: string | null } {
  const row = data.standings.find((s) => s.user_id === userId);
  // A manager with no standings row has no name to show. Don't invent one.
  return { name: row?.display_name ?? '', isBot: row?.is_bot ?? false, crestId: row?.crest_id ?? null };
}

function side(input: MatchupInput, userId: string, snapshots: GetHomeLeagueResult['current_week']['my_snapshots'], trades: GetHomeLeagueResult['current_week']['my_trades']): SideView {
  const snaps = toLiveSnapshots(snapshots);
  const tds = toLiveTrades(trades);
  const live = liveWeekScore(snaps, tds, input.quote);
  const { name, isBot, crestId } = nameOf(input.data, userId);
  const lineup = lineupRows(live.bySymbol, live.gain);
  return {
    userId,
    name,
    crestId,
    isBot,
    gain: live.gain,
    pct: live.pct,
    unpriced: live.unpriced,
    lineup,
    total: pricedTotal(lineup, live.unpriced),
  };
}

export function buildMatchupLive(input: MatchupInput): MatchupLiveViewModel {
  const { data, myUserId } = input;
  const cw = data.current_week;
  const matchup = data.matchups.find((m) => m.week_number === cw.week_number) ?? null;
  const oppUserId =
    matchup === null
      ? null
      : matchup.team1_user_id === myUserId
        ? matchup.team2_user_id
        : matchup.team2_user_id === myUserId
          ? matchup.team1_user_id
          : null;

  const me = side(input, myUserId, cw.my_snapshots, cw.my_trades);
  if (oppUserId === null) {
    return { hasOpponent: false, me, opp: null, leader: null, leadDollars: null };
  }
  const opp = side(input, oppUserId, cw.opponent_snapshots, cw.opponent_trades);
  // Who leads, from the two totals the Scoreboard shows (the priced sums).
  return {
    hasOpponent: true,
    me,
    opp,
    leader: leaderOf(me.total, opp.total),
    leadDollars: Math.abs(me.total - opp.total),
  };
}

/**
 * The stocks each side held at the week's open that have no week-start row yet (weekStartWaiting.ts),
 * folded into the live numbers. Such a stock is invisible to liveWeekScore (it reads holdings from the
 * rows), so on its own it would vanish from the roster and the notice. Merged into `unpriced`, it gets
 * every rule an unpriced stock already has (Giorgio, 2026-11-19, PR #562; docs/PRODUCT_RULES.md,
 * Prices): it keeps its slot with "–" (matchupRosterView), the notice names it (priceNotice), and the
 * total is the total without it — so any row it does have this week (a sale, or a buy after selling
 * it, priced from its purchase price, not a start) is left out of the total too, never a part shown as
 * the whole. Who leads is worked out again from those totals. `gain` and `pct` stay liveWeekScore's.
 * A side with nothing waiting is returned unchanged; `opp` is ignored with no opponent.
 */
export function withStartWaiting(
  live: MatchupLiveViewModel,
  waiting: { me: readonly string[]; opp: readonly string[] },
): MatchupLiveViewModel {
  const fold = (side: SideView, w: readonly string[]): SideView => {
    const unpriced = [...side.unpriced];
    for (const s of w) {
      const sym = s.toUpperCase();
      if (!unpriced.some((u) => u.toUpperCase() === sym)) unpriced.push(sym);
    }
    if (unpriced.length === side.unpriced.length) return side;
    return { ...side, unpriced, total: pricedTotal(side.lineup, unpriced) };
  };
  const me = fold(live.me, waiting.me);
  const opp = live.opp ? fold(live.opp, waiting.opp) : null;
  if (me === live.me && opp === live.opp) return live;
  if (!opp) return { ...live, me };
  return { ...live, me, opp, leader: leaderOf(me.total, opp.total), leadDollars: Math.abs(me.total - opp.total) };
}

/**
 * The scored week's gains, from the server's matchup row: the authoritative
 * numbers once both post (Matchup final), with the week's result from the one
 * decider (lib/game/weekResult). Null until both post: nothing reads final
 * before it is. My side is team1 or team2, whichever I am.
 */
/** The finished week's matchup row EXACTLY as get_home_league gave it (the one the card's winner and result come
 * from): its keys and its winner / tie. useFinalOutcome keys its second read on these, and the reason line shows
 * only when that read agrees with them (lib/game/outcomeLine agreedOutcome). Null when I am not on a row with a
 * team 1. `team2` is null for a bye or an unfilled playoff slot. */
export interface FinalCardRow {
  week: number;
  team1: string;
  team2: string | null;
  winner: string | null | undefined;
  isTie: boolean | null | undefined;
}
export function finalCardRow(data: GetHomeLeagueResult, myUserId: string): FinalCardRow | null {
  const cw = data.current_week;
  const m = data.matchups.find((row) => row.week_number === cw.week_number) ?? null;
  if (!m || m.team1_user_id === null || (m.team1_user_id !== myUserId && m.team2_user_id !== myUserId)) return null;
  return { week: m.week_number, team1: m.team1_user_id, team2: m.team2_user_id, winner: m.winner_user_id, isTie: m.is_tie };
}

export function finalGains(data: GetHomeLeagueResult, myUserId: string): { me: number; opp: number; result: WeekResult; verdict: ServerVerdict | undefined } | null {
  const cw = data.current_week;
  const m = data.matchups.find((row) => row.week_number === cw.week_number) ?? null;
  if (!m || (m.team1_user_id !== myUserId && m.team2_user_id !== myUserId)) return null;
  const isMe1 = m.team1_user_id === myUserId;
  const me = isMe1 ? m.team1_gain : m.team2_gain;
  const opp = isMe1 ? m.team2_gain : m.team1_gain;
  const verdict = serverVerdict(m, myUserId);
  const result = weekResult({ myGain: me, oppGain: opp, verdict });
  // The verdict rides along for the Scoreboard's final line (never the dollars' winner).
  return me === null || opp === null || result === null ? null : { me, opp, result, verdict };
}

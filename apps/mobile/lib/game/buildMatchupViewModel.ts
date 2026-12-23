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
  /** The stocks with NO live price (liveWeekScore's, plus a waiting stock that has none either): the
   * price notice names these, and only these. */
  unpriced: string[];
  /** The stocks held at the week's open with no week-start row yet (weekStartWaiting.ts), upper case, each
   * once. Their own list, never merged into `unpriced`: such a stock can have a live price (only its start is
   * missing), so the notice never names it for this (the Planner, 2026-12-21). It is "–" on its row and left
   * out of the total, like an unpriced one (dashedSymbols). [] when nothing waits (always under `regular`'s
   * complete weeks). */
  waiting: string[];
  lineup: LineupRow[];
  /** The side's live total as the Scoreboard shows it: the sum of the rows of the stocks that have
   * a live price and a start (lineupLedger.pricedTotal over dashedSymbols). Always a number (Giorgio,
   * PR #562); such a stock is "–" on its row, and an unpriced one is named in the price notice. */
  total: number;
}

/** The stocks a side's roster draws with "–" and its total leaves out: the unpriced ones and the waiting
 * ones, upper case, each once (unpriced first). */
export function dashedSymbols(side: Pick<SideView, 'unpriced' | 'waiting'>): string[] {
  const out: string[] = [];
  for (const s of [...side.unpriced, ...side.waiting]) {
    const sym = s.toUpperCase();
    if (!out.includes(sym)) out.push(sym);
  }
  return out;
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
    waiting: [],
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
 * rows), so on its own it would vanish from the roster. Giorgio's rule (docs/PRODUCT_RULES.md, Prices,
 * 2026-11-19: "row has the dash but up top accounts for total without that stock"; 2026-11-18: "A missing
 * number never shows as zero"): it keeps its slot with "–" and the total is the total without it, so any
 * row it does have this week (a sale, or a buy after selling it, priced from its purchase price, not a
 * start) is left out of the total too, never a part shown as the whole. Who leads is worked out again
 * from those totals. `gain` and `pct` stay liveWeekScore's.
 *
 * THE NOTICE IS NOT RAISED FOR IT (the Planner, 2026-12-21): a waiting stock can have a live price, so
 * "isn't loading" would be false, and it would show every Monday. The stocks stay in `waiting`, their own
 * list; only one that ALSO has no live price joins `unpriced` (the notice's list), as any stock with no
 * live price does. `noLivePrice` must answer true only when the app ASKED for the stock's price and got
 * none: a stock it never asked about (the opponent's, whose ledger get_home_league does not carry) is
 * not known to have no price, so it is never named on a guess.
 *
 * A side with nothing waiting is returned unchanged; `opp` is ignored with no opponent.
 */
export function withStartWaiting(
  live: MatchupLiveViewModel,
  waiting: { me: readonly string[]; opp: readonly string[] },
  noLivePrice: (symbol: string) => boolean,
): MatchupLiveViewModel {
  const fold = (side: SideView, w: readonly string[]): SideView => {
    const waits: string[] = [];
    for (const s of w) {
      const sym = s.toUpperCase();
      if (!waits.includes(sym)) waits.push(sym);
    }
    if (waits.length === 0) return side;
    const unpriced = [...side.unpriced];
    for (const sym of waits) {
      if (noLivePrice(sym) && !unpriced.some((u) => u.toUpperCase() === sym)) unpriced.push(sym);
    }
    return { ...side, unpriced, waiting: waits, total: pricedTotal(side.lineup, dashedSymbols({ unpriced, waiting: waits })) };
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

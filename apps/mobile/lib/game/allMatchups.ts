/**
 * allMatchups (3c): every game of the week, for the League-segment list on
 * Matchup. A live game is scored the same way as Matchup: liveWeekScore on
 * each manager's own ledger, with the same quotes. A posted game shows the
 * server's gains (final). A bye is one side. Names come from the standings,
 * never invented; a bot is marked by is_bot.
 */
import { liveWeekScore } from '../home/liveWeekScore';
import { lineupRows, pricedTotal } from './lineupLedger';
import { toLiveSnapshots, toLiveTrades, type HomeLedgerRow } from '../home/buildHomeViewModel';
import { serverVerdict, type ServerVerdict } from './weekResult';
import { recordedOutcome, type OutcomeColumns, type RecordedOutcome } from './outcomeLine';

export interface AllMatchupsInput {
  myUserId: string;
  week: number;
  matchups: {
    team1_user_id: string | null;
    team2_user_id: string | null;
    team1_gain: number | null;
    team2_gain: number | null;
    winner_user_id: string | null;
    is_tie: boolean;
    is_playoff: boolean;
    /** The stored reason and percents (20261208000000); absent on an older response = NULL. */
    outcome_reason?: OutcomeColumns['outcome_reason'];
    team1_percent_gain?: OutcomeColumns['team1_percent_gain'];
    team2_percent_gain?: OutcomeColumns['team2_percent_gain'];
  }[];
  /** Every manager's snapshot rows this week (user_id added to each). */
  snapshots: (HomeLedgerRow & { user_id: string })[];
  /** Every manager's trades in the week's window (user_id added to each). */
  trades: (HomeLedgerRow & { user_id: string })[];
  quote: (symbol: string) => number | null;
  names: { user_id: string; display_name: string; is_bot: boolean; crest_id?: string | null }[];
}

export interface AllMatchupSide {
  userId: string;
  name: string;
  isBot: boolean;
  /** The worn crest, from the same names read. */
  crestId?: string | null;
  /** Live: the sum of the stocks that have a live price (lineupLedger.pricedTotal, as Matchup's
   * Scoreboard); posted: the server's gain. */
  gain: number;
  pct: number | null;
}

export interface AllMatchupRow {
  a: AllMatchupSide;
  /** Null for a bye. */
  b: AllMatchupSide | null;
  /** True when this game involves the caller. */
  mine: boolean;
  /** True once the server has posted both gains (or the bye's one gain). */
  final: boolean;
  /** The server's verdict from side a, which is yours in your own game (posted games only): the Scoreboard's final line comes from it. */
  verdict?: ServerVerdict;
  /** The stored reason from side a (posted two-sided games only): the final line is keyed on it. */
  outcome?: RecordedOutcome;
}

function nameOf(names: AllMatchupsInput['names'], userId: string) {
  const n = names.find((x) => x.user_id === userId);
  return { name: n?.display_name ?? '', isBot: n?.is_bot ?? false, crestId: n?.crest_id ?? null };
}

function sideLive(input: AllMatchupsInput, userId: string): AllMatchupSide {
  const snaps = input.snapshots.filter((s) => s.user_id === userId);
  const trades = input.trades.filter((t) => t.user_id === userId);
  const live = liveWeekScore(toLiveSnapshots(snaps), toLiveTrades(trades), input.quote);
  const { name, isBot, crestId } = nameOf(input.names, userId);
  // The same total as Matchup's Scoreboard: the stocks with a live price, never a dash.
  return { userId, name, isBot, crestId, gain: pricedTotal(lineupRows(live.bySymbol, live.gain), live.unpriced), pct: live.pct };
}

export function buildAllMatchups(input: AllMatchupsInput): AllMatchupRow[] {
  // A row with no team 1 is skipped, never thrown on: one odd row must not
  // take the whole screen down.
  return input.matchups.flatMap((m): AllMatchupRow[] => {
    const t1 = m.team1_user_id;
    if (t1 === null) return [];
    const t2 = m.team2_user_id;
    const bye = t2 === null;
    const posted = m.team1_gain !== null && (bye || m.team2_gain !== null);
    const mine = t1 === input.myUserId || t2 === input.myUserId;
    // Your own game reads from your side: you are `a` whichever slot the schedule gave you. Every other game keeps the schedule's.
    const youAreTeam2 = t2 !== null && t2 === input.myUserId;
    const left = youAreTeam2 ? t2 : t1;
    const right = youAreTeam2 ? t1 : t2;
    if (posted) {
      const leftGain = youAreTeam2 ? m.team2_gain! : m.team1_gain!;
      const rightGain = youAreTeam2 ? m.team1_gain! : m.team2_gain!;
      const a: AllMatchupSide = { userId: left, ...nameOf(input.names, left), gain: leftGain, pct: null };
      const b: AllMatchupSide | null = right === null ? null : { userId: right, ...nameOf(input.names, right), gain: rightGain, pct: null };
      // The verdict and the outcome are asked from `a`'s side, so they turn with it.
      return [{ a, b, mine, final: true, verdict: bye ? undefined : serverVerdict(m, left), outcome: bye ? undefined : recordedOutcome(m, left) }];
    }
    return [{ a: sideLive(input, left), b: right === null ? null : sideLive(input, right), mine, final: false }];
  });
}

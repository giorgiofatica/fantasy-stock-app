/**
 * Week advance: the reads and the write that move leagues.current_week on, and
 * the heal pass that retries an advance an earlier run could not make.
 *
 * THE BUGS THIS FIXES (in the per-batch advance block of index.ts):
 *
 * 1. The "remaining matchups" read discarded its `{ error }` (CLAUDE.md "Success
 *    signals" #5: supabase-js resolves to `{ data, error }` and never throws on
 *    a Postgres error). On a failed read `data` is null, `!remainingMatchups` was
 *    true, and the league ADVANCED — or, in a playoff final week, went on to
 *    complete the season — with its matchups still unscored.
 * 2. The `leagues` re-read above it also discarded its error and defaulted
 *    current_week to 1.
 * 3. "Unscored" was `team1_gain IS NULL` alone, so a non-bye matchup with
 *    team1_gain set and team2_gain NULL counted as scored (CLAUDE.md "Guards
 *    here are keyed on ALL-OR-NOTHING state"). isMatchupScored is the
 *    both-halves predicate the claims reset already uses.
 * 4. Both `current_week + 1` updates discarded their `{ error }` and logged
 *    "Advanced ..." regardless.
 *
 * WHY A HEAL PASS IS PART OF THE FIX, not an extra: the in-loop advance is the
 * ONLY writer of current_week outside season transitions, and it runs only
 * inside a batch of PENDING matchups for the league's current week. Once a
 * week's games are scored they are never re-selected (`team1_gain IS NULL` is
 * the pending filter), and later weeks' batches never advance either (the
 * in-loop check requires batch week === current_week). So an advance refused
 * on a failed read — or a failed advance write — would strand the league at
 * that week for good. healMissedWeekAdvances re-checks every live league's
 * current week on every run and advances it when the week is fully scored,
 * which makes the refusal recoverable. It leaves the two cases that already
 * have their own heal alone: the last regular week (healRefusedTransitions)
 * and the playoff final (healUncompletedSeasons).
 *
 * The advance write is compare-and-set on the week it read (`.eq('current_week',
 * from)`), so the heal and the in-loop path can never advance a league twice.
 *
 * The pure parts (isMatchupScored, weekCompletion, decideMissedWeekAdvance) are
 * hermetic-tested in week-advance.test.ts; the DB helpers take the client as a
 * parameter so a fake stands in for supabase-js.
 */

/** A matchup row as the advance check reads it. */
export interface WeekRow {
  id: string;
  is_playoff?: boolean | null;
  playoff_round_number?: number | null;
  team1_user_id?: string | null;
  team2_user_id: string | null;
  team1_gain: number | null;
  team2_gain: number | null;
}

export const WEEK_ROW_COLUMNS =
  'id, is_playoff, playoff_round_number, team1_user_id, team2_user_id, team1_gain, team2_gain';

function present(v: unknown): boolean {
  return v !== null && v !== undefined;
}

/**
 * A game is scored only when BOTH halves are written: team1_gain is set AND
 * (it is a regular-season bye OR team2 is present with team2_gain set). Same
 * both-halves rule as the claims reset.
 *
 * The bye exception is keyed on `team2_user_id IS NULL AND NOT is_playoff`,
 * never on the NULL team2 alone (CLAUDE.md "overloaded NULLs are type tags";
 * the discriminator is documented at playoff-progression.ts, bye_no_result):
 * - a regular-season bye's team2_gain stays NULL by design (index.ts writes
 *   `team2_gain: isByeWeek ? null : team2Gain`, with
 *   `isByeWeek = !matchup.team2_user_id && !matchup.is_playoff`), so it must
 *   not hold a week open;
 * - a playoff row with a NULL slot is a placeholder awaiting its feeder's
 *   winner. isScoreableNow never selects one for scoring (DEFECT 4), and top
 *   seeds' byes are not rows: the bye seed waits in a round-2 row whose other
 *   slot is NULL until the feeder advances. So the current scorer cannot
 *   produce a SCORED playoff row without an opponent; one that exists is
 *   legacy (pre-DEFECT 4 walkover) or hand-written, and is not trusted.
 */
export function isMatchupScored(r: WeekRow): boolean {
  if (!present(r.team1_gain)) return false;
  if (r.is_playoff === true) return present(r.team2_user_id) && present(r.team2_gain);
  return !present(r.team2_user_id) || present(r.team2_gain);
}

/** team1 written, a real opponent, team2 not written: the partial state. */
export function isHalfScored(r: WeekRow): boolean {
  return present(r.team1_gain) && present(r.team2_user_id) && !present(r.team2_gain);
}

/**
 * A playoff row carrying a result but no opponent. The current scorer cannot
 * write one (see isMatchupScored), so it is refused by name, never counted as
 * a finished game nor left to wait silently.
 */
export function isScoredPlayoffWithoutOpponent(r: WeekRow): boolean {
  return r.is_playoff === true && present(r.team1_gain) && !present(r.team2_user_id);
}

export interface WeekCompletion {
  /** Every row of the week is scored. False for a week with no rows at all. */
  complete: boolean;
  total: number;
  unscored: number;
  /** Ids of rows that are half-written (never re-selected by the pending query). */
  halfScored: string[];
  /** Ids of playoff rows with a result but no opponent (legacy or hand-written). */
  playoffWithoutOpponent: string[];
}

/**
 * Compare a count against the whole week, per row. A week with NO rows is not
 * complete: absence of a schedule is not evidence the week is over.
 */
export function weekCompletion(rows: WeekRow[]): WeekCompletion {
  const unscored = rows.filter((r) => !isMatchupScored(r)).length;
  return {
    complete: rows.length > 0 && unscored === 0,
    total: rows.length,
    unscored,
    halfScored: rows.filter(isHalfScored).map((r) => r.id),
    playoffWithoutOpponent: rows.filter(isScoredPlayoffWithoutOpponent).map((r) => r.id),
  };
}

function errText(e: { message?: string } | null | undefined): string {
  return e?.message ?? JSON.stringify(e);
}

export type LeagueWeekRead =
  | { ok: true; currentWeek: number; seasonStatus: string | null }
  | { ok: false; reason: string };

/**
 * Re-read the league's current_week and season_status. A failed read, a
 * missing league, or a NULL current_week is a refusal — never a default week.
 */
// deno-lint-ignore no-explicit-any
export async function readLeagueWeek(supabase: any, leagueId: string): Promise<LeagueWeekRead> {
  const { data, error } = await supabase
    .from('leagues')
    .select('current_week, season_status')
    .eq('id', leagueId)
    .single();
  if (error) return { ok: false, reason: `week_advance_league_read_failed: ${errText(error)}` };
  if (!data) return { ok: false, reason: 'week_advance_league_missing' };
  if (typeof data.current_week !== 'number') {
    return { ok: false, reason: `week_advance_current_week_invalid: ${String(data.current_week)}` };
  }
  return { ok: true, currentWeek: data.current_week, seasonStatus: data.season_status ?? null };
}

export type WeekRowsRead = { ok: true; rows: WeekRow[] } | { ok: false; reason: string };

/** Every matchup row of one league-week. A failed read is a refusal, never "none left". */
// deno-lint-ignore no-explicit-any
export async function readWeekRows(supabase: any, leagueId: string, week: number): Promise<WeekRowsRead> {
  const { data, error } = await supabase
    .from('matchups')
    .select(WEEK_ROW_COLUMNS)
    .eq('league_id', leagueId)
    .eq('week_number', week);
  if (error) return { ok: false, reason: `week_advance_matchups_read_failed: ${errText(error)}` };
  if (!Array.isArray(data)) return { ok: false, reason: 'week_advance_matchups_read_empty_result' };
  return { ok: true, rows: data as WeekRow[] };
}

export type AdvanceWrite =
  | { ok: true; advanced: boolean }
  | { ok: false; reason: string };

/**
 * current_week: from -> from + 1, compare-and-set on `from`. `advanced: false`
 * means the league was no longer at `from` (another path already moved it):
 * not an error, and not a claim that THIS call advanced anything.
 */
// deno-lint-ignore no-explicit-any
export async function advanceCurrentWeek(supabase: any, leagueId: string, from: number): Promise<AdvanceWrite> {
  const { data, error } = await supabase
    .from('leagues')
    .update({ current_week: from + 1 })
    .eq('id', leagueId)
    .eq('current_week', from)
    .select('id');
  if (error) return { ok: false, reason: `week_advance_write_failed: ${errText(error)}` };
  return { ok: true, advanced: Array.isArray(data) && data.length === 1 };
}

// ---------------------------------------------------------------------------
// The per-batch advance (index.ts calls this after scoring a league-week batch)
// ---------------------------------------------------------------------------

export type Outcome = { ok: true } | { ok: false; reason: string };

export interface Refusal { league_id: string; week_number: number; reason: string }

/** A row of the batch just scored, as the advance needs it. */
export interface BatchRow {
  id: string;
  is_playoff?: boolean | null;
  playoff_round_number?: number | null;
  team1_user_id: string | null;
  team2_user_id: string | null;
}

export interface AdvanceAfterBatchArgs {
  leagueId: string;
  weekNumber: number;
  /** leagues.num_weeks as joined on the batch (0 when missing, as before). */
  numWeeks: number;
  playoffTeams: number | null;
  /** The batch's rows (one league-week). */
  batch: BatchRow[];
  /** The winner THIS run recorded for a matchup, if it scored it. */
  winnerOf: (matchupId: string) => string | null | undefined;
  /** playoffShape(p).weeks for a valid P, else null. */
  playoffWeeksFor: (playoffTeams: number | null) => number | null;
  /**
   * Why this league's standings may not be used, or null when they match its scored games
   * (standings-sync.ts StandingsState). The playoffs are seeded from them and a finished season keeps
   * them, so neither step runs while this is set; a mid-season advance does not read them.
   */
  standingsProblem: string | null;
}

export interface AdvanceDeps {
  transitionAfterRegularSeason: (
    // deno-lint-ignore no-explicit-any
    supabase: any, leagueId: string, numWeeks: number, playoffTeams: number | null, currentWeek: number,
  ) => Promise<Outcome>;
  completeLeagueSeason: (
    // deno-lint-ignore no-explicit-any
    supabase: any, leagueId: string, championUserId: string, runnerUpUserId: string,
  ) => Promise<Outcome>;
}

/**
 * After a league-week batch is scored: if that week is now the league's
 * current week and fully scored, advance it (mid-season / non-final playoff
 * round), transition (last regular week), or complete the season (final).
 *
 * Returns the refusals for skipped[]; the caller counts each one as a refused
 * transition, so a run with any is never reported as a clean success. Every
 * refusal writes nothing, and a heal pass retries it on the next run
 * (healMissedWeekAdvances, healRefusedTransitions, healUncompletedSeasons).
 */
export async function advanceAfterBatch(
  // deno-lint-ignore no-explicit-any
  supabase: any,
  args: AdvanceAfterBatchArgs,
  deps: AdvanceDeps,
): Promise<Refusal[]> {
  const { leagueId, weekNumber } = args;
  const refusals: Refusal[] = [];
  const refuse = (reason: string) => {
    console.error(`REFUSED week advance for league ${leagueId} week ${weekNumber}: ${reason}`);
    refusals.push({ league_id: leagueId, week_number: weekNumber, reason });
  };

  // Re-read current_week from DB (may have changed from a prior batch). A failed
  // read used to default current_week to 1 and fall through.
  const league = await readLeagueWeek(supabase, leagueId);
  if (!league.ok) {
    refuse(league.reason);
    return refusals;
  }
  const currentWeek = league.currentWeek;

  // Skip advancement if the season is already done, or if this batch is not the
  // league's current week (e.g. an earlier week was skipped by the stale guard,
  // so the league must not advance past it).
  if (league.seasonStatus === 'completed' || weekNumber !== currentWeek) return refusals;

  // Is every matchup of this week scored? A failed read is a refusal: it used to
  // read as "none remaining" and ADVANCE (or complete the season) over unscored
  // games. "Scored" is both halves: a half-written non-bye game keeps it open.
  const week = await readWeekRows(supabase, leagueId, currentWeek);
  if (!week.ok) {
    refuse(week.reason);
    return refusals;
  }
  if (!weekCompletion(week.rows).complete) return refusals;

  if (args.batch.some((m) => m.is_playoff)) {
    // Was this the final? Keyed on the ADDRESS (round W of W), never on the
    // playoff_round label. An invalid P finds no final here; its advance already
    // refused in the caller and is reported in skipped[].
    const playoffWeeks = args.playoffWeeksFor(args.playoffTeams);
    const finals = args.batch.find((m) => m.playoff_round_number === playoffWeeks);
    if (finals) {
      // Finals completed — complete the season (do NOT advance current_week).
      const winner = args.winnerOf(finals.id);
      if (!winner) {
        // Reported, not just logged, so the run is never a clean success;
        // healUncompletedSeasons re-checks the final on the next run.
        refuse(`finals_no_winner: matchup ${finals.id}`);
        return refusals;
      }
      if (args.standingsProblem !== null) {
        refuse(`season_not_completed_standings_behind: ${args.standingsProblem}`);
        return refusals;
      }
      const loser = finals.team1_user_id === winner ? finals.team2_user_id : finals.team1_user_id;
      // The game IS scored; only the completion write can still fail (a bad rpc
      // `{ error }`, checked inside — CLAUDE.md "Success signals" #5). Retried by
      // healUncompletedSeasons on the next run.
      const completion = await deps.completeLeagueSeason(supabase, leagueId, winner, loser as string);
      if (completion.ok) console.log(`Season completed for league ${leagueId} - Champion: ${winner}`);
      else refuse(completion.reason);
      return refusals;
    }
    // Non-finals playoff round — advance for the next round.
    const adv = await advanceCurrentWeek(supabase, leagueId, currentWeek);
    if (!adv.ok) refuse(adv.reason);
    else if (adv.advanced) console.log(`Advanced playoff week for league ${leagueId} to ${currentWeek + 1}`);
    else console.log(`Playoff week for league ${leagueId} already moved past ${currentWeek}; not advanced again`);
    return refusals;
  }

  if (currentWeek >= args.numWeeks) {
    if (args.standingsProblem !== null) {
      refuse(`playoffs_not_started_standings_behind: ${args.standingsProblem}`);
      return refusals;
    }
    // Last regular-season week just completed. A refusal writes nothing, so the
    // heal pass at the top of the next run retries it.
    const transition = await deps.transitionAfterRegularSeason(
      supabase, leagueId, args.numWeeks, args.playoffTeams, currentWeek,
    );
    if (!transition.ok) refuse(transition.reason);
    return refusals;
  }

  // Mid-season — advance normally.
  const adv = await advanceCurrentWeek(supabase, leagueId, currentWeek);
  if (!adv.ok) refuse(adv.reason);
  else if (adv.advanced) console.log(`Advanced league ${leagueId} to week ${currentWeek + 1}`);
  else console.log(`League ${leagueId} already moved past week ${currentWeek}; not advanced again`);
  return refusals;
}

// ---------------------------------------------------------------------------
// Heal pass
// ---------------------------------------------------------------------------

export interface HealLeagueContext {
  seasonStatus: string | null;
  currentWeek: number;
  numWeeks: number | null;
  /** playoffShape(playoff_teams).weeks, or null when playoff_teams is invalid. */
  playoffWeeks: number | null;
}

export type MissedAdvanceDecision =
  | { kind: 'advance' }
  /** Not done yet (or nothing scheduled): nothing to do, nothing to report. */
  | { kind: 'wait' }
  /** Done, but another heal owns this week (season transition / completion). */
  | { kind: 'owned_elsewhere' }
  | { kind: 'refuse'; reason: string };

/**
 * Should a league whose current week looks finished be advanced? Mirrors the
 * in-loop branches exactly: mid-season and non-final playoff weeks advance;
 * the last regular week belongs to healRefusedTransitions and the final to
 * healUncompletedSeasons. Anything inconsistent is refused, never guessed.
 */
export function decideMissedWeekAdvance(ctx: HealLeagueContext, rows: WeekRow[]): MissedAdvanceDecision {
  const c = weekCompletion(rows);
  if (c.halfScored.length > 0) {
    return { kind: 'refuse', reason: `week_half_scored: week ${ctx.currentWeek} matchups ${c.halfScored.join(',')}` };
  }
  if (c.playoffWithoutOpponent.length > 0) {
    return {
      kind: 'refuse',
      reason: `week_playoff_result_without_opponent: week ${ctx.currentWeek} matchups ${c.playoffWithoutOpponent.join(',')}`,
    };
  }
  if (!c.complete) return { kind: 'wait' };

  const playoffRows = rows.filter((r) => r.is_playoff === true).length;
  if (ctx.seasonStatus === 'active') {
    if (playoffRows > 0) {
      return { kind: 'refuse', reason: `week_advance_playoff_rows_in_active_league: week ${ctx.currentWeek}` };
    }
    // Same branch order as the in-loop path: `|| 0` there sends a missing
    // num_weeks to the transition branch, which owns it.
    if (!ctx.numWeeks || ctx.currentWeek >= ctx.numWeeks) return { kind: 'owned_elsewhere' };
    return { kind: 'advance' };
  }
  if (ctx.seasonStatus === 'playoffs') {
    if (playoffRows !== rows.length) {
      return { kind: 'refuse', reason: `week_advance_regular_rows_in_playoff_week: week ${ctx.currentWeek}` };
    }
    // An invalid P is already refused by healMissedAdvances/healUncompletedSeasons.
    if (ctx.playoffWeeks === null) return { kind: 'owned_elsewhere' };
    if (rows.some((r) => r.playoff_round_number === ctx.playoffWeeks)) return { kind: 'owned_elsewhere' };
    return { kind: 'advance' };
  }
  return { kind: 'wait' };
}

/** Upper bound on advances per league per run (a league stranded for weeks catches up in one run). */
export const MAX_HEAL_STEPS = 40;

/**
 * For every live matchup league, advance current_week past any week that is
 * fully scored and that no other heal owns. Runs before the pending-matchup
 * query, so it also runs on weeks with nothing to score. Returns refusals
 * (skipped[] entries); a failed read is a refusal too, so a run that could not
 * check is never reported clean. Never throws.
 *
 * `playoffWeeksFor` is injected (playoffShape(...).weeks or null for an
 * invalid P) so this module does not re-derive the bracket shape.
 */
export async function healMissedWeekAdvances(
  // deno-lint-ignore no-explicit-any
  supabase: any,
  leagueIdFilter: string | null,
  playoffWeeksFor: (playoffTeams: unknown) => number | null,
  /** Called once per week actually advanced: real work, for the run's status row. */
  onHealed: () => void = () => {},
): Promise<Array<{ league_id?: string; week_number?: number; reason: string }>> {
  const refusals: Array<{ league_id?: string; week_number?: number; reason: string }> = [];
  try {
    let lq = supabase
      .from('leagues')
      .select('id, season_status, current_week, num_weeks, playoff_teams')
      .eq('league_type', 'matchup')
      .in('season_status', ['active', 'playoffs'])
      .not('current_week', 'is', null);
    if (leagueIdFilter) lq = lq.eq('id', leagueIdFilter);
    const { data: leagues, error: leaguesErr } = await lq;
    if (leaguesErr) {
      console.error('Week-advance heal: failed to read leagues:', leaguesErr);
      refusals.push({ reason: `week_advance_heal_leagues_read_failed: ${errText(leaguesErr)}` });
      return refusals;
    }

    for (const league of (leagues ?? []) as Array<{
      id: string; season_status: string | null; current_week: number; num_weeks: number | null; playoff_teams: unknown;
    }>) {
      let week = league.current_week;
      for (let step = 0; step < MAX_HEAL_STEPS; step++) {
        const read = await readWeekRows(supabase, league.id, week);
        if (!read.ok) {
          console.error(`Week-advance heal: league ${league.id} week ${week}: ${read.reason}`);
          refusals.push({ league_id: league.id, week_number: week, reason: read.reason });
          break;
        }
        const decision = decideMissedWeekAdvance({
          seasonStatus: league.season_status,
          currentWeek: week,
          numWeeks: league.num_weeks,
          playoffWeeks: playoffWeeksFor(league.playoff_teams),
        }, read.rows);
        if (decision.kind === 'refuse') {
          console.error(`Week-advance heal: league ${league.id}: ${decision.reason}`);
          refusals.push({ league_id: league.id, week_number: week, reason: decision.reason });
          break;
        }
        if (decision.kind !== 'advance') break;

        const write = await advanceCurrentWeek(supabase, league.id, week);
        if (!write.ok) {
          console.error(`Week-advance heal: league ${league.id} week ${week}: ${write.reason}`);
          refusals.push({ league_id: league.id, week_number: week, reason: write.reason });
          break;
        }
        if (!write.advanced) break; // moved under us; the next run re-checks
        onHealed();
        console.log(`Week-advance heal: advanced league ${league.id} from week ${week} to ${week + 1}`);
        week += 1;
      }
    }
  } catch (e) {
    console.error('Week-advance heal threw:', e);
    refusals.push({ reason: `week_advance_heal_threw: ${String(e)}` });
  }
  return refusals;
}

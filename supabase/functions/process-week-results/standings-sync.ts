/**
 * league_standings, DERIVED from the scored games instead of added to.
 *
 * THE BUG THIS REPLACES: index.ts saved a matchup's result and then ADDED the week to
 * league_standings in a second request. A scored matchup is never selected again (`team1_gain IS
 * NULL` is the pending filter), so when that second request failed the week was missing from the
 * standings for good, the run said success, and the playoffs were seeded from the wrong table. The
 * read before it dropped its error too, so a failed read looked like "no row yet".
 *
 * THE FIX: public.league_standings_ranked(p_league_id, p_through_week) (20261112000000) derives
 * every manager's totals from the scored regular-season games. syncLeagueStandings writes those
 * ABSOLUTE totals wherever the stored row differs, so it can be repeated any number of times: no
 * week is ever counted twice, and a write that failed is repaired by the next run. It runs
 *   - as a heal pass at the top of every run, for every league in season (healStandings), and
 *   - after each batch is scored, before anything that reads the standings.
 *
 * WHO READS THEM: starting the playoffs seeds from them, and complete_league_season freezes them as
 * the season's final standings (a completed season is never touched again, so a wrong table would be
 * permanent). Both steps ask StandingsState first and refuse while a league's standings are not
 * known to be right. The refusal writes nothing and the next run retries it.
 *
 * Every read and write checks its { error } (supabase-js does not throw on a Postgres error), and
 * anything that could not be done is a reason in the caller's skipped[], never silence.
 */

/** Past any week a season can have: league_standings_ranked then counts every scored regular game. */
export const WHOLE_SEASON = 2_147_483_647;

const TOTALS = ['wins', 'losses', 'ties', 'points_for', 'points_against'] as const;
type Total = typeof TOTALS[number];

export type StandingsSync = { ok: true; written: number } | { ok: false; reason: string };

export interface StandingsRefusal { league_id?: string; week_number?: number; reason: string }

function errText(e: { message?: string } | null | undefined): string {
  return e?.message ?? JSON.stringify(e);
}

/** A numeric column as PostgREST may send it: a number or its text. Anything else is null, never 0. */
export function numeric(v: unknown): number | null {
  if (typeof v !== 'number' && (typeof v !== 'string' || v.trim() === '')) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** Equal to the hundredth, which is all these columns store (numeric(5,1) and numeric(12,2)). */
export function sameTotal(a: unknown, b: unknown): boolean {
  const x = numeric(a), y = numeric(b);
  return x !== null && y !== null && Math.round(x * 100) === Math.round(y * 100);
}

/**
 * Bring one league's league_standings up to its scored games. Writes only the rows that differ, so a
 * league already right costs three reads and no write.
 *
 * The derived set takes its managers from league_standings, so someone who has played but has no row
 * is absent from it (that function's known gap). Every manager of a scored game is therefore looked up
 * by name, and a missing one gets a zero row first (the finalizer's own insert) and then the same
 * derived totals as everyone else. The games are read AFTER the rows: a team taken over in between is
 * then seen under its new id, whose row already exists, and the insert does nothing.
 */
export async function syncLeagueStandings(
  // deno-lint-ignore no-explicit-any
  supabase: any,
  leagueId: string,
): Promise<StandingsSync> {
  try {
    for (const lastTry of [false, true]) {
      const { data: derived, error: deriveErr } = await supabase
        .rpc('league_standings_ranked', { p_league_id: leagueId, p_through_week: WHOLE_SEASON });
      if (deriveErr) return { ok: false, reason: `standings_derive_failed: ${errText(deriveErr)}` };
      if (!Array.isArray(derived)) return { ok: false, reason: 'standings_derive_unexpected_reply' };

      const { data: stored, error: storedErr } = await supabase
        .from('league_standings')
        .select('user_id, wins, losses, ties, points_for, points_against')
        .eq('league_id', leagueId);
      if (storedErr) return { ok: false, reason: `standings_read_failed: ${errText(storedErr)}` };
      if (!Array.isArray(stored)) return { ok: false, reason: 'standings_read_unexpected_reply' };

      const { data: games, error: gamesErr } = await supabase
        .from('matchups')
        .select('id, is_playoff, team1_user_id, team2_user_id, team2_gain')
        .eq('league_id', leagueId)
        .not('team1_gain', 'is', null);
      if (gamesErr) return { ok: false, reason: `standings_games_read_failed: ${errText(gamesErr)}` };
      if (!Array.isArray(games)) return { ok: false, reason: 'standings_games_read_unexpected_reply' };

      const regular = games.filter((g) => g.is_playoff !== true);
      // One side written: its totals would count the other side's gain as 0. The scorer writes both
      // sides in one update, so this is a hand-made row; the week-advance heal refuses it by name too.
      const half = regular.filter((g) => g.team2_user_id != null && g.team2_gain == null);
      if (half.length > 0) return { ok: false, reason: `standings_game_half_scored: ${half.map((g) => g.id).join(',')}` };

      const rowOf = new Map(stored.map((r) => [r.user_id as string, r]));
      const missing = [...new Set(regular.flatMap((g) => [g.team1_user_id, g.team2_user_id]))]
        .filter((id): id is string => id != null && !rowOf.has(id));
      if (missing.length > 0) {
        if (lastTry) return { ok: false, reason: `standings_rows_missing: ${missing.join(',')}` };
        const { error } = await supabase
          .from('league_standings')
          .upsert(missing.map((user_id) => ({ league_id: leagueId, user_id })), {
            onConflict: 'league_id,user_id', ignoreDuplicates: true,
          });
        if (error) return { ok: false, reason: `standings_insert_failed: ${errText(error)}` };
        console.error(`Standings: league ${leagueId}: added the missing row of ${missing.join(', ')}`);
        continue; // derive again, now with everyone in it
      }

      // Per person, both ways: a verdict on the league needs every row, not some of them.
      const derivedIds = new Set(derived.map((d) => d.user_id));
      if (derivedIds.size !== derived.length || derivedIds.size !== rowOf.size || [...rowOf.keys()].some((id) => !derivedIds.has(id))) {
        return { ok: false, reason: `standings_managers_differ: ${derived.length} derived, ${stored.length} stored` };
      }

      let written = 0;
      const failed: string[] = [];
      for (const d of derived) {
        const row = rowOf.get(d.user_id)!;
        const totals = Object.fromEntries(TOTALS.map((k) => [k, numeric(d[k])])) as Record<Total, number | null>;
        if (TOTALS.some((k) => totals[k] === null)) {
          failed.push(`${d.user_id} (unreadable derived total)`);
          continue;
        }
        if (TOTALS.every((k) => sameTotal(totals[k], row[k]))) continue;
        const { data: updated, error } = await supabase
          .from('league_standings')
          .update({ ...totals, updated_at: new Date().toISOString() })
          .eq('league_id', leagueId)
          .eq('user_id', d.user_id)
          .select('user_id');
        if (error) failed.push(`${d.user_id} (${errText(error)})`);
        else if (!Array.isArray(updated) || updated.length !== 1) failed.push(`${d.user_id} (no row updated)`);
        else written++;
      }
      if (failed.length > 0) return { ok: false, reason: `standings_write_failed: ${failed.join('; ')}` };
      return { ok: true, written };
    }
    return { ok: false, reason: 'standings_rows_missing' }; // not reached: the last try returns above
  } catch (e) {
    return { ok: false, reason: `standings_sync_threw: ${String(e)}` };
  }
}

/**
 * What this run knows of each league's standings. A league nobody checked is a problem too: "not
 * checked" must never read as "right" by a step that is about to use them.
 */
export class StandingsState {
  private readonly checked = new Map<string, string | null>();
  /** Record a sync's result; the newest one stands. */
  set(leagueId: string, result: StandingsSync): void {
    this.checked.set(leagueId, result.ok ? null : result.reason);
  }
  /** Why the league's standings may not be used, or null when they are up to its scored games. */
  problem(leagueId: string): string | null {
    const known = this.checked.get(leagueId);
    return known === undefined ? 'standings_not_checked' : known;
  }
}

/**
 * Heal pass, first in every run: bring every league in season up to its scored games, repairing what
 * an earlier run could not write. Completed seasons are never read or written: old ones hold bye wins
 * under an earlier rule, on purpose. Never throws.
 */
export async function healStandings(
  // deno-lint-ignore no-explicit-any
  supabase: any,
  leagueIdFilter: string | null,
  /** Called once per league repaired: real work, for the run's status row. */
  onHealed: () => void,
): Promise<{ refusals: StandingsRefusal[]; state: StandingsState }> {
  const refusals: StandingsRefusal[] = [];
  const state = new StandingsState();
  try {
    let lq = supabase
      .from('leagues')
      .select('id')
      .eq('league_type', 'matchup')
      .in('season_status', ['active', 'playoffs']);
    if (leagueIdFilter) lq = lq.eq('id', leagueIdFilter);
    const { data: leagues, error } = await lq;
    if (error) {
      console.error('Standings heal: failed to read leagues:', error);
      refusals.push({ reason: `standings_heal_leagues_read_failed: ${errText(error)}` });
      return { refusals, state };
    }
    for (const { id } of (leagues ?? []) as Array<{ id: string }>) {
      const r = await syncLeagueStandings(supabase, id);
      state.set(id, r);
      if (!r.ok) {
        console.error(`Standings heal: league ${id}: ${r.reason}`);
        refusals.push({ league_id: id, reason: r.reason });
      } else if (r.written > 0) {
        console.log(`Standings heal: league ${id}: ${r.written} row(s) brought up to the scored games`);
        onHealed();
      }
    }
  } catch (e) {
    console.error('Standings heal threw:', e);
    refusals.push({ reason: `standings_heal_threw: ${String(e)}` });
  }
  return { refusals, state };
}

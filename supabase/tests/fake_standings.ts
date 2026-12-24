/**
 * The requests process-week-results makes to keep league_standings in step with the scored games
 * (../functions/process-week-results/standings-sync.ts), answered for the handler tests whose fake
 * PostgREST is written by hand (shared helper, not a test). It keeps the table and derives the totals
 * from the results the test's fake holds. The real SQL and every failure of these requests are in
 * standings_from_games.pglite.test.ts; here they only have to work.
 */
// deno-lint-ignore no-explicit-any
type Json = any;
/** A scored regular-season game: a matchups row with its result. */
export interface ScoredGame { team1_user_id: string; team2_user_id: string | null; team1_gain: number; team2_gain: number | null; winner_user_id: string | null }

const KEYS = ['wins', 'losses', 'ties', 'points_for', 'points_against'] as const;
const zero = (): Record<string, number> => Object.fromEntries(KEYS.map((k) => [k, 0]));

export class FakeStandings {
  /** Every row written, in order: `{ user_id, wins, ..., points_against }`. */
  writes: Json[] = [];
  private rows = new Map<string, Record<string, number>>();
  /** `people(league)`: the managers with a row. `games(league)`: its scored regular-season games. */
  constructor(private people: (leagueId: string) => string[] = () => [], private games: (leagueId: string) => ScoredGame[] = () => []) {}

  private derived(leagueId: string): Json[] {
    const t = new Map(this.people(leagueId).map((id) => [id, zero()]));
    const add = (id: string, other: string | null, won: string | null, pf: number, pa: number) => {
      const r = t.get(id)!;
      if (other !== null) r[won === id ? 'wins' : won === other ? 'losses' : 'ties']++;
      r.points_for += pf;
      r.points_against += pa;
    };
    for (const g of this.games(leagueId)) {
      add(g.team1_user_id, g.team2_user_id, g.winner_user_id, g.team1_gain, g.team2_gain ?? 0);
      if (g.team2_user_id !== null) add(g.team2_user_id, g.team1_user_id, g.winner_user_id, g.team2_gain!, g.team1_gain);
    }
    return [...t].map(([user_id, r], i) => ({ user_id, rank: i + 1, ...r }));
  }

  /** The answer's JSON, or undefined when the request is not one of these. */
  answer(method: string, url: URL, body: Json): Json | undefined {
    const p = url.pathname, select = (url.searchParams.get('select') ?? '').replaceAll(' ', '');
    if (p === '/rest/v1/rpc/league_standings_ranked' && body?.p_through_week !== undefined) return this.derived(body.p_league_id);
    const leagueId = (url.searchParams.get('league_id') ?? '').replace('eq.', '');
    if (p === '/rest/v1/matchups' && method === 'GET' && select === 'id,is_playoff,team1_user_id,team2_user_id,team2_gain') {
      return this.games(leagueId).map((g, i) => ({ id: `g${i}`, is_playoff: false, ...g }));
    }
    if (p !== '/rest/v1/league_standings') return undefined;
    if (method === 'GET') return this.people(leagueId).map((user_id) => ({ user_id, ...(this.rows.get(user_id) ?? zero()) }));
    if (method !== 'PATCH') return undefined;
    const user_id = (url.searchParams.get('user_id') ?? '').replace('eq.', '');
    const row = Object.fromEntries(KEYS.map((k) => [k, body[k]]));
    this.rows.set(user_id, row);
    this.writes.push({ user_id, ...row });
    return [{ user_id }];
  }
}

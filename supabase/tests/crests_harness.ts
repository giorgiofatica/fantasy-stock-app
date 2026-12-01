/**
 * Shared fixtures for the crests suites (20261213000000-07). Not a test.
 *
 * Everything runs on the WHOLE migration chain (full_chain.ts), so every other trigger
 * in the live schema (draft-status gates, league lineage, the signup trigger) is in play.
 * Users are real auth.users rows, so the signup trigger makes each profile and, since
 * 20261213000002, its standard crest.
 */
import { PGlite } from 'npm:@electric-sql/pglite@0.2';
import { loadChain } from './full_chain.ts';

// deno-lint-ignore no-explicit-any
export type Row = any;

export const uid = (n: number) => `${n.toString(16).padStart(8, '0')}-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
export const lid = (n: number) => `1eea${n.toString(16).padStart(4, '0')}-0000-4000-8000-000000000000`;

export type Side = { u: string; g: number; pct?: number | null };
export type Game = {
  week: number;
  t1: Side;
  t2?: Side | null; // null/undefined: a bye
  scored?: boolean; // default true
  reason?: string; // default: worked out
  playoff?: { round: number; pos: number; seed1?: number; seed2?: number };
};

export async function crestsDb(opts: { untilBefore?: string } = {}) {
  const db = new PGlite();
  await loadChain(db, opts);
  const q = async (s: string, p: unknown[] = []) => (await db.query<Row>(s, p)).rows;
  const one = async (s: string, p: unknown[] = []) => (await q(s, p))[0];
  const as = async <T>(role: string, sub: string | null, fn: () => Promise<T>): Promise<T> => {
    await db.exec(`set role ${role}`);
    await db.query(`select set_config('request.jwt.claims', $1, false)`, [JSON.stringify(sub ? { sub, role } : { role })]);
    try {
      return await fn();
    } finally {
      await db.exec('reset role').catch(() => {});
      await db.query(`select set_config('request.jwt.claims', '', false)`);
    }
  };

  /** An account made long before any fixture league (so no seat reads as "taken over" by its account age). */
  const user = async (id: string, name: string, createdAt = `now() - interval '400 days'`) =>
    q(`insert into auth.users (id, raw_user_meta_data, created_at) values ($1, $2, ${createdAt})`, [id, { username: name }]);

  /** A matchup league whose draft is completed, with a season row. Members joined in list order. */
  const league = async (id: string, comm: string, members: string[], o: {
    weeks?: number; playoffTeams?: number; previous?: string; seasonNumber?: number; picksAt?: string;
  } = {}) => {
    const prev = o.previous ?? null;
    // A renewal as renew_league writes it: lineage = the root's id, the next season number.
    await q(`insert into leagues (id, name, commissioner_id, invite_code, num_participants, league_type, num_weeks,
               playoff_teams, previous_league_id, lineage_id, season_number)
             select $1::uuid, 'L-' || left($1::text, 8), $2, upper(substr(md5($1::text), 1, 10)), 8, 'matchup', $3, $4, $5::uuid,
                    (select coalesce(p.lineage_id, p.id) from leagues p where p.id = $5::uuid),
                    coalesce((select p.season_number + 1 from leagues p where p.id = $5::uuid), 1)`,
      [id, comm, o.weeks ?? 3, o.playoffTeams ?? 2, prev]);
    let i = 0;
    for (const m of members) {
      await q(`insert into league_members (league_id, user_id, role, joined_at)
               values ($1, $2, $3, now() - interval '30 days' + ($4 || ' minutes')::interval)`,
        [id, m, m === comm ? 'commissioner' : 'member', String(i++)]);
    }
    await q(`update leagues set draft_status = 'in_progress', draft_started_at = now() - interval '20 days' where id = $1`, [id]);
    let pick = 1;
    for (const m of members) {
      await q(`insert into drafts (league_id, user_id, symbol, entry_price, quantity, round, pick_number, recorded_at, pick_source)
               values ($1, $2, 'SPY', 1, 1, 1, $3, ${o.picksAt ?? "now() - interval '20 days'"}, 'manual')`, [id, m, pick++]);
    }
    await q(`update leagues set draft_status = 'completed', league_start_date = now() - interval '19 days',
               league_end_date = now() + interval '30 days' where id = $1`, [id]);
    const sn = (await one(`select season_number from leagues where id = $1`, [id])).season_number;
    await q(`insert into league_seasons (league_id, season_number, started_at) values ($1, $2, now() - interval '19 days')`, [id, sn]);
    await q(`update leagues set current_season_id = (select id from league_seasons where league_id = $1) where id = $1`, [id]);
  };

  /** Week N starts N*7+? days ago: week 1 is the oldest. */
  const weekStart = (week: number) => `now() - interval '${(10 - week) * 7} days'`;

  const reasonOf = (g: Game) => {
    if (g.reason) return g.reason;
    if (!g.t2) return g.playoff ? 'playoff_no_opponent' : 'bye_no_result';
    if (g.t1.g === g.t2.g) return g.playoff ? 'playoff_seed_tiebreak' : 'regular_season_true_tie';
    return 'dollar_gain';
  };
  const winnerOf = (g: Game) => {
    if (!g.t2) return g.playoff ? g.t1.u : null;
    if (g.t1.g === g.t2.g) return g.playoff ? g.t1.u : null;
    return g.t1.g > g.t2.g ? g.t1.u : g.t2.u;
  };

  const game = async (lg: string, g: Game) => {
    const scored = g.scored !== false;
    const isTie = scored && !!g.t2 && g.t1.g === g.t2.g && !g.playoff;
    const r = await one(`insert into matchups (league_id, week_number, team1_user_id, team2_user_id, team1_gain, team2_gain,
               winner_user_id, week_start, week_end, is_playoff, playoff_round_number, bracket_position, team1_seed, team2_seed,
               is_tie, outcome_reason, team1_percent_gain, team2_percent_gain)
             values ($1, $2, $3, $4, $5, $6, $7, ${weekStart(g.week)}, ${weekStart(g.week)} + interval '5 days',
                     $8, $9, $10, $11, $12, $13, $14, $15, $16) returning id`,
      [lg, g.week, g.t1.u, g.t2?.u ?? null,
        scored ? g.t1.g : null, scored && g.t2 ? g.t2.g : null,
        scored ? winnerOf(g) : null,
        !!g.playoff, g.playoff?.round ?? null, g.playoff?.pos ?? null, g.playoff?.seed1 ?? null, g.playoff?.seed2 ?? null,
        isTie, scored ? reasonOf(g) : null,
        scored ? (g.t1.pct === undefined ? g.t1.g / 1000 : g.t1.pct) : null,
        scored && g.t2 ? (g.t2.pct === undefined ? g.t2.g / 1000 : g.t2.pct) : null]);
    return r.id as string;
  };

  /** Score an unscored row (through an UPDATE, so the enqueue trigger fires as in prod). */
  const score = async (matchupId: string, g1: number, g2: number | null, winner: string | null, reason = 'dollar_gain') =>
    q(`update matchups set team1_gain = $2, team2_gain = $3, winner_user_id = $4, outcome_reason = $5,
              is_tie = ($4::text is null and $3::numeric is not null),
              team1_percent_gain = $2::numeric / 1000, team2_percent_gain = $3::numeric / 1000 where id = $1`,
      [matchupId, g1, g2, winner, reason]);

  /** Complete the season as complete_league_season does: final_standings from the ranking, champion = final winner. */
  const complete = async (lg: string, champion: string, runnerUp: string, standings?: unknown[]) => {
    await q(`update leagues set season_status = 'playoffs' where id = $1 and season_status = 'active'`, [lg]);
    const fs = standings ?? (await q(`select user_id, rank, wins, losses, ties, points_for
                                        from public._crest_rank($1, (select max(week_number) from matchups
                                                                     where league_id = $1 and not is_playoff))`, [lg]));
    await q(`update league_seasons set completed_at = now(), champion_user_id = $2, runner_up_user_id = $3,
               final_standings = $4::jsonb where league_id = $1`, [lg, champion, runnerUp, JSON.stringify(fs)]);
    await q(`update leagues set season_status = 'completed' where id = $1`, [lg]);
  };

  const award = async (lg: string, backfill = false) => (await one(`select public.award_crests($1, $2) r`, [lg, backfill])).r;
  const crestsOf = async (u: string) =>
    (await q(`select crest_id from crest_holdings where user_id = $1 order by crest_id`, [u])).map((r: Row) => r.crest_id);
  const holders = async (crest: string) =>
    (await q(`select user_id from crest_holdings where crest_id = $1 order by user_id`, [crest])).map((r: Row) => r.user_id);
  const count = async () => Number((await one(`select count(*) n from crest_holdings`)).n);

  return { db, q, one, as, user, league, game, score, complete, award, crestsOf, holders, count, weekStart };
}

/** The canonical 4-manager season used by several suites (see crests_award.pglite.test.ts for the expected crests). */
export async function canonicalSeason(h: Awaited<ReturnType<typeof crestsDb>>, L: string, [A, B, C, D]: string[]) {
  await h.league(L, A, [A, B, C, D]);
  // W1: A beats B by 50, D beats C by 50. Best A, worst C, margin A & D.
  await h.game(L, { week: 1, t1: { u: A, g: 100 }, t2: { u: B, g: 50 } });
  await h.game(L, { week: 1, t1: { u: C, g: 30 }, t2: { u: D, g: 80 } });
  // W2: first after W1 is A (1-0, $100). C beats A. B beats D by 240. Best B, worst D, margin B.
  await h.game(L, { week: 2, t1: { u: A, g: 10 }, t2: { u: C, g: 20 } });
  await h.game(L, { week: 2, t1: { u: B, g: 200 }, t2: { u: D, g: -40 } });
  // W3: first after W2 is B (all 1-1; season gain $250). A beats D by 10; B and C tie at $5,
  // percents split the worst week: B is lower.
  await h.game(L, { week: 3, t1: { u: A, g: 60 }, t2: { u: D, g: 50 } });
  await h.game(L, { week: 3, t1: { u: B, g: 5, pct: 0.004 }, t2: { u: C, g: 5, pct: 0.006 } });
  // Standings: A 2-1 ($170) 1st, B 1-1-1 ($255) 2nd, C 1-1-1 ($55) 3rd, D 1-2 ($90) 4th.
  await h.q(`update leagues set season_status = 'playoffs' where id = $1`, [L]);
  // Final (2-team bracket): seed 2 B beats seed 1 A.
  await h.game(L, { week: 4, t1: { u: A, g: 10 }, t2: { u: B, g: 40 }, playoff: { round: 1, pos: 0, seed1: 1, seed2: 2 } });
}

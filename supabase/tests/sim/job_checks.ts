/**
 * J2: a job that had work to do and left any of it undone is recorded as a failure, not a success.
 *
 * What was left undone is worked out from the DATA after the run (the games, the week's price rows, the claims, the
 * deletion ledger), never from the job's own message or its list of refusals: those are what the rule is about.
 * Work that is only waiting is not undone: a week that has not closed, a stock with no trade yet inside its deadline
 * (first open + 10 minutes, schedules other than `regular`), a claim inside the 10 minutes trading is held for.
 *
 * The status is read from the job's row for the day. A run that writes nothing is held to the row that stands, because
 * a run that leaves work undone always writes one (../../functions/_shared/job-status.ts).
 */
import { events, type Rubric } from './rubric_checks.ts';
import { etDate, instant, isSession, sessionBounds } from './price_world.ts';
import type { JobRun } from './scheduler.ts';
import type { World } from './world.ts';

const MIN = 60_000, DAY = 86_400_000;
export const DEADLINE = 10 * MIN;

/** A game, as far as this rule needs it. `scored` is whether its gains are saved. */
export interface JobGame { week: number; playoff: boolean; round: number | null; t1: string | null; t2: string | null; scored: boolean; winner: string | null; start: number; end: number }
export interface PriceRow { user: string; symbol: string; week: number; mid: boolean; start: number | null; close: number | null }
export interface Trade { t: number; user: string; symbol: string; qty: number }
export interface JobLeague {
  id: string; status: string; week: number; playoffTeams: number; games: JobGame[]; rows: PriceRow[];
  /** Picks and buys with their shares, sells with minus their shares, oldest first. */ trades: Trade[];
  /** Pending claims: the session date each is due on. */ claims: Array<{ user: string; symbol: string; due: string }>;
}

/** The sessions a game's week holds: its first open and its last close. */
export function weekSessions(g: { start: number; end: number }): { open: number; close: number } | null {
  const days: string[] = [];
  for (let t = g.start; t <= g.end + DAY; t += DAY / 2) {
    const d = etDate(t);
    if (days.at(-1) === d || !isSession(d)) continue;
    const b = sessionBounds(d);
    if (b.open >= g.start && b.close <= g.end) days.push(d);
  }
  return days.length ? { open: sessionBounds(days[0]).open, close: sessionBounds(days.at(-1)!).close } : null;
}

const ready = (g: JobGame) => g.t1 !== null && (g.t2 !== null || !g.playoff);
const last4 = (u: string) => u.slice(-4);

/** What a scoring run at `now` had to do and did not: games of closed weeks, and season steps that were due. */
export function undoneScoring(l: JobLeague, now: number): string[] {
  const out: string[] = [];
  if (!l.games.length) return out;
  for (const g of l.games) {
    const s = weekSessions(g);
    if (ready(g) && !g.scored && g.end < now && s && s.close <= now) out.push(`week ${g.week}: ${last4(g.t1!)} against ${g.t2 ? last4(g.t2) : 'nobody'} is not scored`);
  }
  const all = (xs: JobGame[]) => xs.length > 0 && xs.every((g) => g.scored);
  const regular = l.games.filter((g) => !g.playoff), playoffs = l.games.filter((g) => g.playoff), over = l.status === 'completed';
  const rounds = Math.max(0, ...playoffs.map((g) => g.round ?? 0)), final = playoffs.filter((g) => g.round === rounds);
  if (all(regular) && !over) {
    if (l.playoffTeams >= 2 && !playoffs.length) out.push('the playoffs have not started');
    if (l.playoffTeams < 2) out.push('the season is not completed');
  }
  if (all(final) && !over) out.push('the final is scored and the season is not completed');
  for (const g of playoffs) {
    if (g.winner === null || (g.round ?? 0) >= rounds) continue;
    if (!playoffs.some((n) => n.round === g.round! + 1 && [n.t1, n.t2].includes(g.winner))) out.push(`playoff round ${g.round}: the winner ${last4(g.winner)} is not in the next round`);
  }
  if (!over && all(l.games.filter((g) => g.week === l.week && ready(g))) && l.games.some((g) => g.week > l.week)) out.push(`the league is still in week ${l.week}, which is fully scored`);
  return out;
}

const holding = (l: JobLeague, user: string, before: number) => {
  const m = new Map<string, number>();
  for (const e of l.trades) if (e.user === user && e.t < before) m.set(e.symbol, (m.get(e.symbol) ?? 0) + e.qty);
  return [...m].filter(([, q]) => q > 1e-6).map(([s]) => s).sort();
};
/** The managers' unscored games: a scored one needs no price any more. */
const open = (l: JobLeague) => l.games.filter((g) => !g.scored).flatMap((g) => [g.t1, g.t2].filter((u): u is string => u !== null).map((user) => ({ g, user })));

/** What a week-start run at `now` had to do and did not: an opening price for every stock held into a week that has begun. */
export function undoneWeekStart(l: JobLeague, now: number, waits = false): string[] {
  return open(l).flatMap(({ g, user }) => {
    const s = weekSessions(g);
    if (!s || now < s.open + (waits ? DEADLINE : 0)) return [];
    const have = new Set(l.rows.filter((r) => r.user === user && r.week === g.week && !r.mid && (r.start ?? 0) > 0).map((r) => r.symbol));
    return holding(l, user, g.start).filter((x) => !have.has(x)).map((x) => `week ${g.week}: ${last4(user)}'s ${x} has no week-start price`);
  });
}

/** What a week-end run at `now` had to do and did not: a closing price for every stock held at the close of a week. */
export function undoneWeekEnd(l: JobLeague, now: number): string[] {
  return open(l).flatMap(({ g, user }) => {
    const s = weekSessions(g);
    if (!s || now < s.close) return [];
    const have = new Set(l.rows.filter((r) => r.user === user && r.week === g.week && (r.close ?? 0) > 0).map((r) => r.symbol));
    return holding(l, user, g.end + 1).filter((x) => !have.has(x)).map((x) => `week ${g.week}: ${last4(user)}'s ${x} has no closing price`);
  });
}

/** What a claims run at `now` had to do and did not: a claim due today or earlier that is still waiting once the hold is over. */
export function undoneClaims(l: JobLeague, now: number): string[] {
  const d = etDate(now), b = isSession(d) ? sessionBounds(d) : null;
  if (!b || now < b.open + DEADLINE || now >= b.close) return [];
  return l.claims.filter((c) => c.due <= d).map((c) => `${last4(c.user)}'s claim for ${c.symbol}, due ${c.due}, is still waiting`);
}

export const JUDGED: Record<string, (l: JobLeague, now: number, waits: boolean) => string[]> = {
  'process-week-results': undoneScoring, 'snapshot-week-start': undoneWeekStart, 'snapshot-week-end': undoneWeekEnd, 'claims-run': undoneClaims,
};

export async function readJobLeagues(w: World): Promise<JobLeague[]> {
  const q = async <T>(sql: string, p: unknown[] = []) => (await w.sqlOwner.query<T>(sql, p)).rows;
  const n = (v: string | null) => (v === null ? null : Number(v));
  const out: JobLeague[] = [];
  for (const l of await q<{ id: string; status: string; week: number; teams: number }>(
    `select id::text id, season_status status, current_week week, playoff_teams teams from leagues where league_type = 'matchup' and draft_status = 'completed' order by created_at, id`)) {
    const games = await q<Record<string, string | null>>(`select week_number::text week, coalesce(is_playoff, false)::text playoff, playoff_round_number::text round, team1_user_id::text t1, team2_user_id::text t2,
        team1_gain::text g1, winner_user_id::text winner, week_start::text a, week_end::text b from matchups where league_id = $1`, [l.id]);
    const rows = await q<Record<string, string | null>>(`select user_id::text u, symbol, week_number::text week, entered_mid_week::text mid, week_start_price::text a, week_end_price::text b from week_snapshots where league_id = $1`, [l.id]);
    const claims = await q<{ user: string; symbol: string; due: string }>(`select user_id::text "user", symbol, run_date::text due from claims where league_id = $1 and status = 'pending'`, [l.id]);
    out.push({
      id: l.id, status: l.status, week: Number(l.week), playoffTeams: Number(l.teams ?? 0), claims,
      games: games.map((g) => ({ week: Number(g.week), playoff: g.playoff === 'true', round: n(g.round), t1: g.t1, t2: g.t2, scored: g.g1 !== null, winner: g.winner, start: instant(g.a), end: instant(g.b) })),
      rows: rows.map((r) => ({ user: r.u!, symbol: r.symbol!, week: Number(r.week), mid: r.mid === 'true', start: n(r.a), close: n(r.b) })),
      trades: (await events(w, l.id)).map((e) => ({ t: e.t, user: e.user, symbol: e.symbol, qty: e.kind === 'sell' ? -e.qty : e.qty })),
    });
  }
  return out;
}

/** After a job's run: whatever it left undone, its row for the day must not say `success`. */
export async function checkJobHonest(w: World, r: Rubric, run: JobRun) {
  const undone = run.fn ? JUDGED[run.fn] : undefined;
  if (!undone) return;
  const day = new Date(run.at).toISOString().split('T')[0];
  const row = (await w.sqlOwner.query<{ status: string; error_message: string | null }>(`select status, error_message from cron_job_status where job_name = $1 and run_date = $2`, [run.fn, day])).rows[0];
  const waits = (await w.sqlOwner.query<{ s: string }>('select schedule s from trading_schedule_in_force')).rows[0]?.s !== 'regular';
  for (const l of await readJobLeagues(w)) {
    const left = undone(l, run.at, waits);
    r.examined('J2');
    if (!left.length || row?.status !== 'success') continue;
    r.fail({
      rule: 'J2', league: l.id, at: run.at, what: `Job ${run.job} (${run.fn}) left work undone and its status row for ${day} says success.`,
      expected: 'failed (or retrying, with another attempt booked)', found: `success, "${row.error_message ?? ''}", with ${left.length} undone: ${left.slice(0, 3).join('; ')}`,
    });
  }
}

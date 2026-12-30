/**
 * J2, J3 and J4: what the jobs leave undone, whether it is repaired, and whether a repaired season is the same season.
 *
 * J2: a job that had work to do and left any of it undone is recorded as a failure, not a success.
 *
 * What was left undone is worked out from the DATA after the run (the games, the week's price rows, the claims, the
 * deletion ledger), never from the job's own message or its list of refusals: those are what the rule is about.
 * Work that is only waiting is not undone: a week that has not closed, a stock with no trade yet inside its deadline
 * (the 23-hour day: until the first regular open + 10 minutes, read 20 minutes later). Which waiting claims a run had to
 * end is worked out run by run by claim_checks.ts, from the written rules and the prices of that minute.
 *
 * The status is read from the job's row for the day. A run that writes nothing is held to the row that stands, because
 * a run that leaves work undone always writes one (../../functions/_shared/job-status.ts).
 */
import { events, keepsStatus, type Rubric } from './rubric_checks.ts';
import { etDate, instant, isSession, sessionBounds } from './price_world.ts';
import { type AddedHours, EDGE_READ } from './added_hours.ts';
import type { JobRun } from './scheduler.ts';
import type { World } from './world.ts';
import type { Outcome } from './scenario_faults.ts';

const DAY = 86_400_000;
/** The added hours, if a week that began then was traded on them (PriceWorld.addedFor). */
export type AddedFor = (weekStart: number) => AddedHours | undefined;

/** A game, as far as this rule needs it. `scored` is whether its gains are saved. */
export interface JobGame { week: number; playoff: boolean; round: number | null; t1: string | null; t2: string | null; scored: boolean; winner: string | null; start: number; end: number }
export interface PriceRow { user: string; symbol: string; week: number; mid: boolean; start: number | null; close: number | null }
export interface Trade { t: number; user: string; symbol: string; qty: number }
export interface JobLeague {
  id: string; status: string; week: number; playoffTeams: number; games: JobGame[]; rows: PriceRow[];
  /** How many results each manager's standings hold (won, lost and tied). */ results: Record<string, number>;
  /** Picks and buys with their shares, sells with minus their shares, oldest first. */ trades: Trade[];
}

/**
 * The sessions a game's week holds: its first open and its last close, and from when every opening and closing price
 * should be there. On the 23-hour day (`addedFor`) the week's edges are read 20 minutes after they happen, and a stock
 * may wait for its first trade until ten minutes past the first regular open.
 */
export function weekSessions(g: { start: number; end: number }, addedFor?: AddedFor): { open: number; close: number; startDue: number; endDue: number } | null {
  const days: string[] = [], added = addedFor?.(g.start);
  // a week still to come keeps the old hours' window until the first run after a change of hours writes the new one
  const first = added?.window(etDate(g.start)), last = added?.window(etDate(g.end));
  if (first && g.start === sessionBounds(etDate(g.start)).open) g = { ...g, start: first[0] };
  if (last && g.end === sessionBounds(etDate(g.end)).close) g = { ...g, end: last[1] };
  const bounds = (d: string) => { const w = added?.window(d); return w ? { open: w[0], close: w[1] } : sessionBounds(d); };
  for (let t = g.start; t <= g.end + DAY; t += DAY / 2) {
    const d = etDate(t);
    if (days.at(-1) === d || !isSession(d)) continue;
    const b = bounds(d);
    if (b.open >= g.start && b.close <= g.end) days.push(d);
  }
  if (!days.length) return null;
  const { open } = bounds(days[0]), { close } = bounds(days.at(-1)!);
  return { open, close, startDue: added ? added.startDeadline(open) + EDGE_READ : open, endDue: added ? close + EDGE_READ : close };
}

const ready = (g: JobGame) => g.t1 !== null && (g.t2 !== null || !g.playoff);
const last4 = (u: string) => u.slice(-4);

/** What a scoring run at `now` had to do and did not: games of closed weeks, and season steps that were due. */
export function undoneScoring(l: JobLeague, now: number, added?: AddedFor): string[] {
  const out: string[] = [];
  if (!l.games.length) return out;
  for (const g of l.games) {
    const s = weekSessions(g, added);
    if (ready(g) && !g.scored && g.end < now && s && s.close <= now) out.push(`week ${g.week}: ${last4(g.t1!)} against ${g.t2 ? last4(g.t2) : 'nobody'} is not scored`);
  }
  const all = (xs: JobGame[]) => xs.length > 0 && xs.every((g) => g.scored);
  const regular = l.games.filter((g) => !g.playoff), playoffs = l.games.filter((g) => g.playoff), over = l.status === 'completed';
  // a bye is no result
  const played = regular.filter((g) => g.scored && g.t1 && g.t2);
  for (const u of [...new Set(played.flatMap((g) => [g.t1!, g.t2!]))].sort()) {
    const want = played.filter((g) => [g.t1, g.t2].includes(u)).length, got = l.results[u] ?? 0;
    if (got !== want) out.push(`${last4(u)}'s standings hold ${got} of their ${want} results`);
  }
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
export function undoneWeekStart(l: JobLeague, now: number, addedFor?: AddedFor): string[] {
  return open(l).flatMap(({ g, user }) => {
    const s = weekSessions(g, addedFor), added = addedFor?.(g.start);
    if (!s || now < s.open) return [];
    const have = new Set(l.rows.filter((r) => r.user === user && r.week === g.week && !r.mid && (r.start ?? 0) > 0).map((r) => r.symbol));
    // a stock that has traded since the open is not waiting, once that trade can be read: not while the supplier leaves it out
    const due = (x: string) => now >= s.startDue || (!!added && !added.leftOut(x, now) && added.firstTrade(x, s.open, now - EDGE_READ) !== null);
    return holding(l, user, g.start).filter((x) => !have.has(x) && due(x)).map((x) => `week ${g.week}: ${last4(user)}'s ${x} has no week-start price`);
  });
}

/** What a week-end run at `now` had to do and did not: a closing price for every stock held at the close of a week. */
export const undoneWeekEnd = (l: JobLeague, now: number, added?: AddedFor): string[] => unsavedCloses(l, now, added).map((x) => `week ${x.week}: ${last4(x.user)}'s ${x.symbol} has no closing price`);
export interface Unsaved { week: number; user: string; symbol: string }
export function unsavedCloses(l: JobLeague, now: number, added?: AddedFor): Unsaved[] {
  return open(l).flatMap(({ g, user }) => {
    const s = weekSessions(g, added);
    if (!s || now < s.endDue) return [];
    const have = new Set(l.rows.filter((r) => r.user === user && r.week === g.week && (r.close ?? 0) > 0).map((r) => r.symbol));
    return holding(l, user, g.end + 1).filter((x) => !have.has(x)).map((symbol) => ({ week: g.week, user, symbol }));
  });
}

export const JUDGED: Record<string, (l: JobLeague, now: number, added?: AddedFor) => string[]> = {
  'process-week-results': undoneScoring, 'snapshot-week-start': undoneWeekStart, 'snapshot-week-end': undoneWeekEnd,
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
    const table = await q<{ u: string; n: string }>(`select user_id::text u, (wins + losses + ties)::text n from league_standings where league_id = $1`, [l.id]);
    out.push({
      results: Object.fromEntries(table.map((x) => [x.u, Number(x.n)])),
      id: l.id, status: l.status, week: Number(l.week), playoffTeams: Number(l.teams ?? 0),
      games: games.map((g) => ({ week: Number(g.week), playoff: g.playoff === 'true', round: n(g.round), t1: g.t1, t2: g.t2, scored: g.g1 !== null, winner: g.winner, start: instant(g.a), end: instant(g.b) })),
      rows: rows.map((r) => ({ user: r.u!, symbol: r.symbol!, week: Number(r.week), mid: r.mid === 'true', start: n(r.a), close: n(r.b) })),
      trades: (await events(w, l.id)).map((e) => ({ t: e.t, user: e.user, symbol: e.symbol, qty: e.kind === 'sell' ? -e.qty : e.qty })),
    });
  }
  return out;
}

/** The account deletions a run left part of the way (never by name: a count). One asked for in the last ten minutes may still be under way. */
async function undoneDeletions(w: World, now: number): Promise<string[]> {
  const n = Number((await w.sqlOwner.query<{ n: string }>(`select count(*)::text n from account_deletions where stage = 'scrubbed' or (stage = 'requested' and updated_at < to_timestamp($1::double precision / 1000) - interval '10 minutes')`, [now])).rows[0].n);
  return n ? [`${n} account deletions are not finished`] : [];
}

const dayOf = (t: number) => new Date(t).toISOString().split('T')[0];
/** The Monday (UTC) a time's week began: a retry belongs to the week of the run that booked it. */
const weekOf = (t: number) => Math.floor((t - Date.parse('2027-01-04T00:00:00Z')) / (7 * DAY));
interface Booked { at: number; job: string; left: string[] }

/** What a job keeps no status row for, and which rules judge it by its effect instead (RUBRIC.md, "which jobs they judge"). */
const BY_EFFECT: Record<string, string> = {
  'draft-autopick-sweep': 'its effect is judged by D1, D3 and D8',
  'draft-order-notify': 'opening rooms is judged by D1 and setting orders by D6; sending the notices to phones is not judged here, it is held by the job\'s own tests, draft-order-notify/run.test.ts',
};
/** Every job played that J1 and J2 did not judge, and why: worked out from the runs, so a new job cannot pass unseen. */
export function notJudged(runs: JobRun[], keeps = keepsStatus): Record<string, string> {
  const out: Record<string, string> = {};
  for (const job of [...new Set(runs.filter((r) => r.kind !== 'skipped').map((r) => r.job))].sort()) {
    const fn = runs.find((r) => r.job === job && r.fn && r.kind !== 'skipped')?.fn;
    if (!fn) out[job] = 'its SQL called no function, so there is no status row: J6 says whether it failed';
    else if (!keeps(fn)) out[job] = `keeps no status row; ${BY_EFFECT[fn] ?? 'NOT JUDGED BY ANY RULE'}`;
    else if (!JUDGED[fn] && fn !== DELETIONS && fn !== CLAIMS) out[job] = 'J1 only: what it leaves undone is not worked out yet';
  }
  return out;
}
const DELETIONS = 'heal-account-deletions', CLAIMS = 'claims-run';

/** Whose work a job has to wait for: its own two firings (J3) are counted once these have left nothing undone. */
const AFTER: Record<string, string[]> = { 'snapshot-week-end': ['snapshot-week-start'], 'process-week-results': ['snapshot-week-start', 'snapshot-week-end'] };

/** The whole season: each run against its status row and its booked retry (J2), and each piece of work left undone until it is done (J3). */
export class JobTape {
  /** Every run that left work undone, so a scenario can tell that its fault did something. */
  seen: Array<{ fn: string; at: number }> = [];
  /** The jobs judged, by their own names. */
  judged = new Set<string>();
  /** Work seen undone, and how often its job has fired since nothing stood in its way. */
  private undone = new Map<string, { fn: string; league?: string; item: string; since: number; fired: number; told: boolean }>();
  private booked = new Map<string, Booked>();
  /** The claims job's runs, each with the row that stood after it: judged once its claims have been walked through. */
  private claimRuns: Array<{ no?: number; at: number; job: string; status?: string; message: string }> = [];
  constructor(private w: World, private r: Rubric) {}

  /** After a job's run: whatever it left undone, its row for the day must not say `success`. */
  async after(run: JobRun) {
    const { w, r } = this, fn = run.kind === 'handler' ? run.fn : undefined;
    if (!fn || !(JUDGED[fn] || fn === DELETIONS || fn === CLAIMS)) return;
    this.judged.add(run.job);
    this.settle(fn, run.at);
    const day = dayOf(run.at);
    const row = (await w.sqlOwner.query<{ status: string; error_message: string | null }>(`select status, error_message from cron_job_status where job_name = $1 and run_date = $2`, [fn, day])).rows[0];
    if (fn === CLAIMS) { this.claimRuns.push({ no: run.no, at: run.at, job: run.job, status: row?.status, message: row?.error_message ?? '' }); return; }
    const left: Array<{ league?: string; items: string[] }> = [];
    if (fn === DELETIONS) left.push({ items: await undoneDeletions(w, run.at) });
    else {
      for (const l of await readJobLeagues(w)) left.push({ league: l.id, items: JUDGED[fn](l, run.at, this.w.prices.addedFor) });
    }
    this.honest(run, fn, left, row?.status, row?.error_message ?? '');
    await this.repair(fn, run.at, left);
    const items = left.flatMap((x) => x.items);
    if (items.length) this.seen.push({ fn, at: run.at });
    if (items.length && row?.status === 'retrying') this.booked.set(fn, { at: run.at, job: run.job, left: items });
  }

  /** The claims job, once every league's claims have been walked through: what each run left undone, against its row. */
  async claims(walks: Array<{ leagueId: string; undone: Map<number, string[]> }>) {
    for (const run of this.claimRuns.splice(0)) {
      const left = walks.map((x) => ({ league: x.leagueId, items: x.undone.get(run.no ?? run.at) ?? [] }));
      this.honest(run, CLAIMS, left, run.status, run.message);
      await this.repair(CLAIMS, run.at, left);
      if (left.some((x) => x.items.length)) this.seen.push({ fn: CLAIMS, at: run.at });
    }
  }
  private honest(run: { at: number; job: string }, fn: string, left: Array<{ league?: string; items: string[] }>, status: string | undefined, message: string) {
    for (const { league, items } of left) {
      this.r.examined('J2');
      if (!items.length || status !== 'success') continue;
      this.r.fail({
        rule: 'J2', league, at: run.at, what: `Job ${run.job} (${fn}) left work undone and its status row for ${dayOf(run.at)} says success.`,
        expected: 'failed, or a retry that then runs', found: `success, "${message}", with ${items.length} undone: ${items.slice(0, 3).join('; ')}`,
      });
    }
  }

  /** A run of `fn` at `at`: the retry that was booked has run, if this is still its week. */
  private settle(fn: string, at: number) {
    const b = this.booked.get(fn);
    if (!b) return;
    this.booked.delete(fn);
    this.r.examined('J2');
    if (weekOf(at) !== weekOf(b.at)) this.lost(fn, b);
  }
  private lost(fn: string, b: Booked) {
    this.r.fail({
      rule: 'J2', at: b.at, what: `Job ${b.job} (${fn}) left work undone and booked a retry that never ran.`,
      expected: 'another run of the job in the same week', found: `retrying was its last word for the week, with ${b.left.length} undone: ${b.left.slice(0, 3).join('; ')}`,
    });
  }
  /** J3: work still undone after its job has fired twice with no fault on, nothing before it missing, and its week's own hours in force. */
  private async repair(fn: string, at: number, left: Array<{ league?: string; items: string[] }>) {
    const { r, w } = this, key = (l: string | undefined, x: string) => `${fn}|${l}|${x}`;
    const still = new Set(left.flatMap(({ league, items }) => items.map((x) => key(league, x))));
    for (const [k, u] of this.undone) if (u.fn === fn && !still.has(k)) { this.undone.delete(k); r.examined('J3'); } // done, in time
    for (const { league, items } of left) {
      for (const item of items) if (!this.undone.has(key(league, item))) this.undone.set(key(league, item), { fn, league, item, since: at, fired: 0, told: false });
    }
    if (!still.size || w.faultOn(at)) return;
    const leagues = JUDGED[fn] ? await readJobLeagues(w) : [];
    // a week's prices are not to be written while other hours are in force than those it was traded on (W2)
    const caught = (u: { league?: string; item: string }) => {
      const week = Number(/^week (\d+):/.exec(u.item)?.[1]), g = leagues.find((l) => l.id === u.league)?.games.find((x) => x.week === week);
      return fn !== 'process-week-results' && !!g && w.prices.caught(g.start, at);
    };
    for (const u of this.undone.values()) {
      if (u.fn !== fn || caught(u) || (AFTER[fn] ?? []).some((f) => leagues.some((l) => l.id === u.league && JUDGED[f](l, at, this.w.prices.addedFor).length))) continue;
      if (++u.fired < 2 || u.told) continue;
      u.told = true;
      this.stuck(u, at, `${u.fired} runs of the job since nothing stood in its way`);
    }
  }
  private stuck(u: { fn: string; league?: string; item: string; since: number }, at: number, why: string) {
    this.r.examined('J3');
    this.r.fail({
      rule: 'J3', league: u.league, at, what: `Work of ${u.fn} is still undone after its cause is gone: ${u.item}.`,
      expected: 'done within two firings of the job', found: `undone since ${new Date(u.since).toISOString()}, ${why}`,
    });
  }

  /** At the end of play: a retry still booked is lost, unless the play stopped before it could run; and work nobody repaired. */
  async finish(now: number) {
    const leagues = this.undone.size ? await readJobLeagues(this.w) : [];
    for (const u of this.undone.values()) {
      if (u.told || this.w.faultOn(now)) continue;
      const l = leagues.find((x) => x.id === u.league);
      if (l && JUDGED[u.fn] && !JUDGED[u.fn](l, now, this.w.prices.addedFor).includes(u.item)) { this.r.examined('J3'); continue; }
      this.stuck(u, now, 'and the season is over');
    }
    this.undone.clear();
    for (const [fn, b] of this.booked) {
      if (weekOf(now) !== weekOf(b.at)) { this.r.examined('J2'); this.lost(fn, b); }
      else this.r.notes.push(`J2 was not judged for the last retry ${b.job} booked: the play stopped in the same week.`);
    }
    this.booked.clear();
  }
}

/** J4: a season with faults against the same season without them. Only when the managers' own doings came out the same. */
export function checkSameSeason(r: Rubric, league: string, faulted: Outcome, clean: Outcome) {
  const other = faulted.did.findIndex((x, i) => x !== clean.did[i]);
  if (other >= 0 || faulted.did.length !== clean.did.length) {
    r.notes.push(`J4 was not judged: the faults changed what the managers did ("${faulted.did[other] ?? 'nothing'}" against "${clean.did[other] ?? 'nothing'}" without them).`);
    return;
  }
  for (const k of new Set([...Object.keys(clean.came), ...Object.keys(faulted.came)])) {
    r.examined('J4');
    if (faulted.came[k] === clean.came[k]) continue;
    r.fail({ rule: 'J4', league, what: `After its faults were over, the season's ${k} is not what it is without them.`, expected: clean.came[k] ?? 'nothing', found: faulted.came[k] ?? 'nothing' });
  }
}

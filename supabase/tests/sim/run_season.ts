/**
 * One season, end to end (not a test): build the world from a seed, play a scenario, run the checks,
 * and hand back everything the reporter needs. Used by run.ts (CLI) and sim_smoke.test.ts.
 *
 * Scenarios: 'week' (stage 1: one league, one scored week) and 'season' (stage 2: a whole season to a
 * champion, with every bot action), 'trading' (stage 2: one week in a league of each stake rule),
 * 'claims' (stage 2: the same leagues, claiming on four nights), 'waits' (the same, for stocks without a price), 'outage' (that week, with the supplier failing) and 'scoring' (stage 2: two whole seasons
 * with level weeks, byes and a manager who holds nothing).
 */
import './boot.ts';
import { clock } from './boot.ts';
import { World } from './world.ts';
import { playOneLeague, WEEK_JOBS } from './scenario_one_league.ts';
import { FROM, playSeason, SEASON_JOBS } from './scenario_season.ts';
import { playTrading } from './scenario_trading.ts';
import { playClaims } from './scenario_claims.ts';
import { playWaits } from './scenario_waits.ts';
import { playScoring } from './scenario_scoring.ts';
import { playDrafts } from './scenario_draft.ts';
import { FAULT_JOBS, outcome, playFaults } from './scenario_faults.ts';
import { playAccess } from './scenario_access.ts';
import { playSwitch, type Way } from './scenario_switch.ts';
import { playNight } from './scenario_night.ts';
import { playEvening } from './scenario_evening.ts';
import { playHanging } from './scenario_hanging_week.ts';
import { Doors } from './access_checks.ts';
import { untriedFor } from './claim_checks.ts';
import type { Answers, Hours } from './added_hours.ts';
import { checkDraft, type DraftBook, readDraft } from './draft_checks.ts';
import { checkScores, type Met, ScoreTape } from './score_checks.ts';
import { checkTrading, readLedger, tradeCalls } from './trading_checks.ts';
import { type Blind, checkBlind, checkBlocks, checkClaims, checkOneTradeEach, claimCalls, type ClaimBook, readClaims, type Walk } from './claim_checks.ts';
import { judgeReport } from './report_checks.ts';
import { checkSameSeason, JobTape, notJudged } from './job_checks.ts';
import { checkGateway, checkHoldings, checkJobEnded, checkNoServerError, checkOneOwner, checkReadsTrusted, checkScoredOnce, checkSeasonEnded, checkSqlJobs, checkWeekGains, Rubric } from './rubric_checks.ts';
import type { SeasonResult } from './report.ts';
import { markKnown } from './known_failures.ts';
import { useRealCalendar } from './market_days.ts';

export type Scenario = 'week' | 'season' | 'trading' | 'claims' | 'waits' | 'outage' | 'scoring' | 'draft' | 'access' | 'faults' | 'winter' | 'spring' | 'autumn' | 'night' | 'evening' | 'hanging' | 'hanging-opens' | keyof typeof SWITCH;
const SWITCH = { switch: 'clean', 'switch-playoffs': 'playoffs', 'switch-caught': 'caught' } as const satisfies Record<string, Way>;
const switches = (s: Scenario): s is keyof typeof SWITCH => s in SWITCH;
const PLAYS: Record<Scenario, string> = { hanging: 'one week in which prices hang', 'hanging-opens': 'one week that begins with no opening prices', week: 'one league, one scored week', season: 'a whole season to a champion', trading: 'one week of trading in three kinds of league', claims: 'one week of claims in three kinds of league', waits: 'one week of claims that wait for a price', outage: 'the same week while the price supplier fails', scoring: 'two whole seasons with level weeks and byes', draft: 'six drafts, from a saved order to one that cannot start', access: 'who can do what in one league', faults: 'a whole season with something broken every week', winter: 'a whole season with two Monday holidays', spring: 'a whole season from a Monday holiday to Good Friday, over the March clock change', autumn: 'a whole season over the November clock change and Thanksgiving, with a half day', evening: 'three weeks of trades, claims and a draft at the minutes the 23-hour day opens and closes', night: 'two weeks of evenings on which prices fail or the claims job stops', switch: 'three seasons, the hours changed over a weekend', 'switch-playoffs': 'a whole season, the hours changed before a late-scored semifinal was in', 'switch-caught': 'a whole season, the hours changed with a week not closed yet' };
/** A whole season played by playSeason(): on ordinary weeks, or from a real date on the real calendar. */
const wholeSeason = (s: Scenario): s is 'season' | keyof typeof FROM => s === 'season' || s in FROM;
export interface Played { leagueId: string; /** every league played, when there is more than one */ leagueIds?: string[]; weeks: number[]; steps: string[]; surprises: Array<{ what: string; expected: string; found: string; at: number; week?: number }>; actions: Map<string, { ok: number; refused: number }>; /** what a manager could read before and after someone else's claim (C3) */ looks?: Blind[]; /** situations the scenario was meant to bring about and did not */ missing?: string[]; /** planned moves nobody could make in one league (the report names them) */ notPlayed?: string[]; /** the weeks each league played, when they differ */ weeksOf?: Record<string, number[]>; /** scoring situations this scenario must bring about */ mustMeet?: Met[]; /** drafts as they stood at a moment that later passes (a postponement that is put right) */ drafts?: Array<{ book: DraftBook; now: number }> }
export interface Kept { w: World; facts: { leagueId: string; week: number; weeks: number[]; steps: string[] } }

async function play(w: World, scenario: Scenario, rubric: Rubric): Promise<Played> {
  if (wholeSeason(scenario)) return await playSeason(w, scenario === 'season' ? undefined : FROM[scenario]);
  if (scenario === 'night') return await playNight(w);
  if (scenario === 'evening') return await playEvening(w);
  if (scenario === 'hanging' || scenario === 'hanging-opens') return await playHanging(w, scenario === 'hanging-opens');
  if (switches(scenario)) return await playSwitch(w, SWITCH[scenario]);
  if (scenario === 'trading') return await playTrading(w);
  if (scenario === 'claims') return await playClaims(w);
  if (scenario === 'waits' || scenario === 'outage') return await playWaits(w, scenario === 'outage');
  if (scenario === 'scoring') return await playScoring(w);
  if (scenario === 'draft') return await playDrafts(w);
  if (scenario === 'faults') return await playFaults(w, true);
  if (scenario === 'access') return await playAccess(w, new Doors(w, rubric));
  const f = await playOneLeague(w);
  return { leagueId: f.leagueId, weeks: [f.week], steps: f.steps, surprises: f.surprises ?? [], actions: new Map(), missing: f.missing };
}

/** Play one season. With `keep`, the world stays open (the caller closes it) so checks can be re-run on tampered data. */
export async function runSeason(seed: number, outDir = '', keep?: (k: Kept) => void | Promise<void>, scenario: Scenario = 'week', hours: Hours = 'regular', answers: Answers = 'usual'): Promise<SeasonResult> {
  if (!(scenario in PLAYS)) throw new Error(`no scenario is called ${scenario}`);
  const t0 = performance.now();
  useRealCalendar(scenario in FROM);
  // J4: the same season with nothing broken, played to its end first (two worlds cannot share the clock)
  let clean: Awaited<ReturnType<typeof outcome>>[] | undefined; // league by league, in the order they were made
  if (scenario === 'faults') {
    const twin = await World.create({ seed, outDir: '', hours, answers, include: FAULT_JOBS });
    try { clean = []; for (const l of (await playFaults(twin, false)).leagueIds) clean.push(await outcome(twin, l)); } finally { await twin.close(); }
  }
  const w = await World.create({ seed, outDir, hours, answers, include: wholeSeason(scenario) || scenario === 'claims' || scenario === 'waits' || scenario === 'outage' || scenario === 'access' ? SEASON_JOBS : scenario === 'faults' || scenario === 'night' || scenario === 'evening' || switches(scenario) ? FAULT_JOBS : WEEK_JOBS });
  const hoursUnread = (t: number) => w.prices.hoursAt(t) === 'extended' && w.dbFaults.some((f) => t >= f.from && t < f.to && f.match.test('/rest/v1/rpc/trading_window_status'));
  const rubric = new Rubric(), jobs = new JobTape(w, rubric), tape = new ScoreTape(w), met = new Set<Met>(), judged = new Set<string>(), traded = new Set<string>();
  const walks: Walk[] = [], stopped = { buys: 0, sales: 0 };
  const claimRuns = () => w.scheduler.runs.filter((r) => (r.kind === 'handler' || r.kind === 'lost') && r.fn === 'claims-run').map((r) => {
    // only what the scenario planted excuses a run: its call was lost, or a planted fault hit it. A call the function turned away by itself is `refused`
    const no = r.status! >= 300, planted = r.kind === 'lost' || (r.faulted === true && (no || w.dbFaults.some((f) => r.at >= f.from && r.at < f.to)));
    return { at: r.at, no: r.no, wrote: r.kind === 'lost' ? [0, 0] as [number, number] : r.wrote, able: !planted, refused: no && !planted };
  });
  const judgeTrades = async (league: string) => {
    const l = await readLedger(w, league), trades = tradeCalls(w, league);
    traded.add(league);
    checkTrading(rubric, l, trades, w.prices.forTrades);
    const gone = (await w.sqlOwner.query<{ u: string }>(`select m.user_id::text u from league_members m left join auth.users u on u.id::text = m.user_id::text where m.league_id = $1 and u.id is null`, [league])).rows.map((x) => x.u);
    const claims = await readClaims(w, l, gone, clock.now());
    const walk = checkClaims(rubric, claims, claimCalls(w, league), w.prices, claimRuns(), untriedFor(w.scheduler.stops));
    walks.push(walk);
    const by = checkBlocks(rubric, l, trades, walk, w.prices);
    stopped.buys += by.buys; stopped.sales += by.sales;
    checkOneTradeEach(rubric, l, claims, trades);
    return claims;
  };
  const judge = async (league: string) => { const b = await tape.book(league); judged.add(league); checkScores(rubric, b, w.prices, met); };
  // every league there is, one that never started included
  const judgeDrafts = async () => {
    for (const { id } of (await w.sqlOwner.query<{ id: string }>('select id from leagues order by created_at, id')).rows) {
      checkDraft(rubric, await readDraft(w, id), w.prices, { now: clock.now(), blocked: w.cannotStart.get(id), hoursUnread });
    }
  };
  const load: SeasonResult['load'] = { supplierPerRun: 0, supplierJob: '', dbPerRun: 0, dbJob: '', jobRuns: 0 };
  let sup0 = 0, db0 = 0;
  const origDeliver = w.scheduler['hooks'].deliver;
  w.scheduler['hooks'].deliver = async (u, h, b, no) => {
    sup0 = w.prices.requests.length; db0 = w.rest.calls.length;
    const r = await origDeliver(u, h, b, no);
    const fn = /\/functions\/v1\/([\w-]+)/.exec(u)?.[1] ?? u;
    const sup = w.prices.requests.length - sup0, dbn = w.rest.calls.length - db0;
    if (sup > load.supplierPerRun) { load.supplierPerRun = sup; load.supplierJob = fn; }
    if (dbn > load.dbPerRun) { load.dbPerRun = dbn; load.dbJob = fn; }
    return r;
  };
  // J1, J2 and J5 after every handler run
  w.afterJob.push(async (r) => {
    if (r.kind !== 'handler') return;
    await checkJobEnded(w, rubric, r.job, r.fn, r.at);
    checkNoServerError(rubric, r.job, r.fn ?? '?', r.status ?? 0, r.at, r.faulted === true);
    checkReadsTrusted(rubric, r);
    await jobs.after(r);
  });
  // C11, C12, C13 and P2 while claims still wait: after each run of the claims job that ended one, by what everybody is shown then
  const told = new Set<string>();
  w.afterJob.push(async (r) => {
    if (r.fn !== 'claims-run' || !r.wrote || r.wrote[1] <= r.wrote[0]) return;
    const ended = await w.sqlOwner.query<{ l: string }>(`select distinct league_id::text l from sim_audit_claims where id > $1 and id <= $2 and kind = 'claim' and now->>'status' not in ('pending', 'waiting') order by 1`, r.wrote);
    for (const { l } of ended.rows) await judgeReport(w, rubric, l, told, r.at - 86_400_000);
  });
  let facts: Played | undefined;
  try {
    facts = await play(w, scenario, rubric);
    for (const s of facts.surprises) rubric.fail({ rule: 'ACT', what: s.what, expected: s.expected, found: s.found, at: s.at, week: s.week });
    for (const [, v] of facts.actions) rubric.examined('ACT', v.ok + v.refused);
    // J5 also for the calls the managers' own clients made
    for (const c of w.doorCalls) checkNoServerError(rubric, 'app call', c.fn, c.status, c.at, c.faulted);
    await checkJobEnded(w, rubric, '(end of season)', undefined, clock.now());
    const books: ClaimBook[] = [];
    for (const L of facts.leagueIds ?? [facts.leagueId]) {
      // every seat, a deleted account's too: the seat and its history stay, so its weeks are still checked
      const seats = (await w.sqlOwner.query<{ user_id: string; gone: boolean }>(
        `select m.user_id::text user_id, u.id is null gone from league_members m left join auth.users u on u.id::text = m.user_id::text where m.league_id = $1 order by 1`, [L])).rows;
      const uids = seats.map((s) => s.user_id), gone = seats.filter((s) => s.gone).map((s) => s.user_id);
      await checkScoredOnce(w, rubric, L, clock.now());
      const weeks = facts.weeksOf?.[L] ?? facts.weeks;
      for (const wk of weeks) await checkWeekGains(w, rubric, L, wk);
      for (const wk of weeks) await checkHoldings(w, rubric, L, wk, uids, gone);
      await judge(L);
      await checkOneOwner(w, rubric, L);
      books.push(await judgeTrades(L));
      await judgeReport(w, rubric, L, told);
    }
    if (books.some((b) => b.events.some((e) => !('line' in e)))) checkBlind(rubric, books, facts.looks ?? [], w.replies);
    await jobs.claims(walks);
    await judgeDrafts();
    for (const d of facts.drafts ?? []) checkDraft(rubric, d.book, w.prices, { now: d.now, blocked: w.cannotStart.get(d.book.leagueId), hoursUnread });
    if (clean) {
      const f = facts as Awaited<ReturnType<typeof playFaults>>;
      for (const [i, l] of f.leagueIds.entries()) checkSameSeason(rubric, l, await outcome(w, l), clean[i]);
      const idle = f.breaks.filter((b) => !b.hits() || !jobs.seen.some((s) => s.fn === b.fn && s.at >= b.from && s.at < b.to));
      f.steps.push(...f.breaks.map((b) => `broke ${b.what}: ${b.hits()} requests failed`));
      f.missing.push(...idle.map((b) => `a break that left work undone (${b.what}: ${b.hits()} requests failed)`));
    }
    if (wholeSeason(scenario)) await checkSeasonEnded(w, rubric, facts.leagueId);
    if (scenario === 'scoring' || scenario === 'faults' || switches(scenario)) for (const L of facts.leagueIds!) await checkSeasonEnded(w, rubric, L);
    const never = (facts.mustMeet ?? []).filter((m) => !met.has(m));
    if (never.length) facts.missing = [...(facts.missing ?? []), ...never.map((m) => `the situation "${m}"`)];
    // C9 has two halves, and one count for both: a refused sale must not hide that no buy was ever tried
    if (scenario === 'waits') facts.missing = [...(facts.missing ?? []), ...(stopped.buys ? [] : ['a live buy that only a waiting claim stopped']), ...(stopped.sales ? [] : ['a live sale that only a waiting claim stopped'])];
    else if (stopped.sales && !stopped.buys) rubric.notes.push('C9 was tried on sales only: no live buy was refused for nothing but a claim that waited.');
    // a week scored on the 23-hour day had its prices read that way: a count of none means the runs stopped saying
    if ((hours === 'extended' || switches(scenario)) && rubric.counts.get('W3') && !rubric.counts.get('READ')) facts.missing = [...(facts.missing ?? []), 'a week job that said how it read its prices'];
    // last, so that a rule broken on the way there is named too: a situation nobody met is not a pass
    for (const m of facts.notPlayed ?? []) rubric.notes.push(`Not played: ${m}.`);
    for (const m of facts.missing ?? []) rubric.fail({ rule: 'RUN', what: `The season never had ${m}, so that rule was not played.`, expected: m, found: 'none' });
  } catch (e) {
    rubric.fail({ rule: 'RUN', what: `The season could not be played to its end: ${(e as Error).message}`, expected: 'a played season', found: String((e as Error).stack ?? e).slice(0, 400) });
    // what was played is still judged: the rule that broke may be why it stopped
    if (!rubric.counts.has('D1')) await judgeDrafts().catch((x) => rubric.notes.push(`The draft rules were not judged after the season stopped: ${(x as Error).message}`));
    for (const { id } of (await w.sqlOwner.query<{ id: string }>('select id from leagues order by created_at')).rows) {
      if (!judged.has(id)) await judge(id).catch((x) => rubric.notes.push(`The scoring rules were not judged after the season stopped: ${(x as Error).message}`));
      if (!traded.has(id)) await judgeTrades(id).catch((x) => rubric.notes.push(`The trading rules were not judged after the season stopped: ${(x as Error).message}`));
    }
  }
  // also after a season that stopped early
  await jobs.claims(walks);
  checkSqlJobs(rubric, w.scheduler.runs);
  await jobs.finish(clock.now());
  checkGateway(rubric, w.rest);
  load.jobRuns = w.scheduler.runs.length;
  const late = new Set((await w.sqlOwner.query<{ k: string }>(`select distinct s.league_id || '#' || s.week_number k from (
      select league_id, user_id, week_number, min(created_at) at from week_snapshots where not entered_mid_week group by 1, 2, 3) s
    join matchups m on m.league_id = s.league_id and m.week_number = s.week_number and s.at > m.week_end`)).rows.map((x) => x.k));
  markKnown(rubric.violations, { sessionAt: (t) => w.prices.sessionAt(t), openedLate: (league, week) => late.has(`${league}#${week}`) });
  // each violation carries the steps just before it
  for (const v of rubric.violations) v.before = (facts?.steps ?? w.log.lines).slice(-12);
  const res: SeasonResult = {
    seed, scenario: PLAYS[scenario], hours: switches(scenario) ? (hours === 'extended' ? "23-hour, then today's" : "today's, then 23-hour") : hours === 'extended' ? '23-hour' : "today's",
    flags: `${scenario === 'week' ? '' : ` --scenario ${scenario}`}${hours === 'extended' ? ' --hours extended' : ''}${answers === 'usual' ? '' : ` --supplier ${answers}`}`, answers,
    violations: rubric.violations, counts: Object.fromEntries(rubric.counts), steps: facts?.steps ?? [], text: w.log.lines, jsonl: w.log.jsonl,
    load, notFired: [...w.scheduler.notFired], skipped: Object.fromEntries(w.scheduler.skipped), seconds: (performance.now() - t0) / 1000, notes: rubric.notes, notJudged: notJudged(w.scheduler.runs), judged: [...jobs.judged].sort(), leftUndone: jobs.seen.length, w4Gaps: rubric.w4Gaps, w4CentGaps: rubric.w4CentGaps,
    fired: countBy(w.scheduler.runs.map((r) => r.job)), actions: Object.fromEntries(facts?.actions ?? []),
  };
  if (keep && facts) await keep({ w, facts: { ...facts, week: facts.weeks[0] ?? 1 } });
  await w.close();
  return res;
}
const countBy = (xs: string[]) => xs.reduce((m, x) => ((m[x] = (m[x] ?? 0) + 1), m), {} as Record<string, number>);

/**
 * One season, end to end (not a test): build the world from a seed, play the scenario, run the five
 * checks, and hand back everything the reporter needs. Used by run.ts (CLI) and sim_smoke.test.ts.
 */
import './boot.ts';
import { clock } from './boot.ts';
import { World } from './world.ts';
import { playOneLeague, WEEK_JOBS } from './scenario_one_league.ts';
import { checkHoldings, checkJobEnded, checkOneOwner, checkScoredOnce, checkWeekGains, Rubric } from './rubric_checks.ts';
import type { SeasonResult } from './report.ts';

export interface Kept { w: World; facts: Awaited<ReturnType<typeof playOneLeague>> }
/** Play one season. With `keep`, the world stays open (the caller closes it) so checks can be re-run on tampered data. */
export async function runSeason(seed: number, outDir = '', keep?: (k: Kept) => void | Promise<void>): Promise<SeasonResult> {
  const t0 = performance.now();
  const w = await World.create({ seed, outDir, include: WEEK_JOBS });
  const rubric = new Rubric();
  const load: SeasonResult['load'] = { supplierPerRun: 0, supplierJob: '', dbPerRun: 0, dbJob: '', jobRuns: 0 };
  let sup0 = 0, db0 = 0;
  const origDeliver = w.scheduler['hooks'].deliver;
  w.scheduler['hooks'].deliver = async (u, h, b) => {
    sup0 = w.prices.requests.length; db0 = w.rest.calls.length;
    const r = await origDeliver(u, h, b);
    const fn = /\/functions\/v1\/([\w-]+)/.exec(u)?.[1] ?? u;
    const sup = w.prices.requests.length - sup0, dbn = w.rest.calls.length - db0;
    if (sup > load.supplierPerRun) { load.supplierPerRun = sup; load.supplierJob = fn; }
    if (dbn > load.dbPerRun) { load.dbPerRun = dbn; load.dbJob = fn; }
    return r;
  };
  // J1 after every handler run
  w.afterJob.push(async (r) => { if (r.kind === 'handler') await checkJobEnded(w, rubric, r.job, r.fn, r.at); });
  let facts;
  try {
    facts = await playOneLeague(w);
    const uids = (await w.sqlOwner.query<{ user_id: string }>(`select user_id from league_members where league_id = $1 order by user_id`, [facts.leagueId])).rows.map((r) => r.user_id);
    await checkJobEnded(w, rubric, '(end of season)', undefined, clock.now());
    await checkScoredOnce(w, rubric, facts.leagueId, clock.now());
    await checkWeekGains(w, rubric, facts.leagueId, facts.week);
    await checkHoldings(w, rubric, facts.leagueId, facts.week, uids);
    await checkOneOwner(w, rubric, facts.leagueId);
  } catch (e) {
    rubric.fail({ rule: 'RUN', what: `The season could not be played to its end: ${(e as Error).message}`, expected: 'a played season', found: String((e as Error).stack ?? e).slice(0, 400) });
  }
  load.jobRuns = w.scheduler.runs.length;
  // each violation carries the steps just before it
  for (const v of rubric.violations) v.before = (facts?.steps ?? w.log.lines).slice(-12);
  const res: SeasonResult = {
    seed, scenario: 'one league, one scored week', hours: "today's",
    violations: rubric.violations, counts: Object.fromEntries(rubric.counts), steps: facts?.steps ?? [], text: w.log.lines, jsonl: w.log.jsonl,
    load, notFired: [...w.scheduler.notFired], skipped: Object.fromEntries(w.scheduler.skipped), seconds: (performance.now() - t0) / 1000, notes: rubric.notes, w4Gaps: rubric.w4Gaps, w4CentGaps: rubric.w4CentGaps,
  };
  if (keep && facts) await keep({ w, facts });
  await w.close();
  return res;
}

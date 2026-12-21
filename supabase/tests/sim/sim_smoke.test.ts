/**
 * The pull-request smoke set (plan section 6) and the checker's own proof. One league, one scored
 * week, today's hours. Slow (about a minute), so it runs only when SIM_RUN is set (ci.yml's smoke step
 * and the nightly workflow set it); the default `deno test supabase/` skips it.
 *
 *   SIM_RUN=1 deno test --frozen --allow-read --allow-env --allow-write=local/test-reports --allow-run=git supabase/tests/sim/sim_smoke.test.ts
 *
 * 1. The five rules (W1, W4, J1, O7, O1) hold for the played season, and the report folder is written
 *    when the run may write files.
 * 2. A checker that has never failed proves nothing: each of the five is fed deliberately broken data
 *    and must report a violation of ITS rule.
 * 3. (SIM_DETERMINISM=1, the nightly run) The same seed gives the same season twice.
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { runSeason } from './run_season.ts';
import { writeRun } from './report.ts';
import { checkHoldings, checkJobEnded, checkOneOwner, checkScoredOnce, checkWeekGains, Rubric } from './rubric_checks.ts';
import { MANAGERS } from './scenario_one_league.ts';
import { clock } from './boot.ts';

const OPTS = { sanitizeResources: false, sanitizeOps: false, ignore: !Deno.env.get('SIM_RUN') };
const realNow = () => performance.timeOrigin + performance.now();
const canWrite = () => Deno.permissions.querySync({ name: 'write', path: 'local/test-reports' }).state === 'granted';

Deno.test({ ...OPTS, name: 'one league, one scored week: W1, W4, J1, O7 and O1 hold, and the checker fails on broken data' }, async () => {
  const started = realNow();
  const bites: string[] = [];
  const season = await runSeason(1, '', async ({ w, facts }) => {
    const L = facts.leagueId;
    const uids = MANAGERS.map((m) => m.id);
    const run = async (rule: string, tamper: () => Promise<unknown>, check: (r: Rubric) => Promise<void>) => {
      await tamper();
      const r = new Rubric();
      await check(r);
      const got = r.violations.filter((v) => v.rule === rule).length;
      assert(got > 0, `${rule}: the checker did not fail on deliberately broken data`);
      bites.push(`${rule} fails on broken data (${got} violation${got === 1 ? '' : 's'})`);
    };
    // W4: a stored gain $25 off the independent calculation
    await run('W4', () => w.sqlOwner.exec(`update matchups set team1_gain = team1_gain + 25 where league_id = '${L}' and week_number = 1`),
      (r) => checkWeekGains(w, r, L, facts.week));
    // W4: one cent off must fail too (the tolerance is half a cent)
    await run('W4', () => w.sqlOwner.exec(`update matchups set team1_gain = team1_gain - 25 + 0.01, team2_gain = coalesce(team2_gain, 0) + 0.01 where league_id = '${L}' and week_number = 1`),
      (r) => checkWeekGains(w, r, L, facts.week));
    // W1: a matchup scored twice (the audit sees a write over an earlier score), and one never scored
    await run('W1', async () => {
      await w.sqlOwner.exec(`update matchups set team1_gain = 1 where league_id = '${L}' and week_number = 1`);
      await w.sqlOwner.exec(`update matchups set team1_gain = 2 where league_id = '${L}' and week_number = 1`);
    }, (r) => checkScoredOnce(w, r, L, clock.now()));
    await run('W1', () => w.sqlOwner.exec(`update matchups set team1_gain = null where league_id = '${L}' and week_number = 1`),
      (r) => checkScoredOnce(w, r, L, clock.now()));
    // J1: a job status row left at running
    await run('J1', () => w.sqlOwner.exec(`insert into cron_job_status (job_name, run_date, status, attempt_number) values ('process-week-results', '2027-01-15', 'running', 1)`),
      (r) => checkJobEnded(w, r, 'sim', undefined, clock.now()));
    // O1: a second manager buys a stock the first still holds
    await run('O1', async () => {
      const held = (await w.sqlOwner.query<{ symbol: string }>(`select symbol from drafts where league_id = $1 and user_id = $2 limit 1`, [L, uids[2]])).rows[0].symbol;
      await w.sqlOwner.exec(`set session_replication_role = replica; insert into trades (league_id, user_id, symbol, action, quantity, price, total_value, created_at)
        values ('${L}', '${uids[0]}', '${held}', 'buy', 1, 10, 10, now()); set session_replication_role = origin;`);
    }, (r) => checkOneOwner(w, r, L));
    // O7: a snapshot row for a manager's holding goes missing
    await run('O7', () => w.sqlOwner.exec(`delete from week_snapshots where ctid in (select ctid from week_snapshots where league_id = '${L}' and user_id = '${uids[1]}' limit 1)`),
      (r) => checkHoldings(w, r, L, facts.week, uids));
  });

  // 1. the rules held for the played season (the tampering above ran after the season's own checks)
  const dir = Deno.env.get('SIM_REPORT_DIR') ?? 'local/test-reports';
  if (canWrite()) {
    const where = await writeRun({
      kind: Deno.env.get('SIM_KIND') ?? 'smoke', code: Deno.env.get('SIM_CODE') ?? 'working tree', startedAtReal: started,
      seconds: (realNow() - started) / 1000, seasons: [season], root: dir,
      replayPrefix: 'deno run --frozen --allow-all supabase/tests/sim/run.ts',
    });
    console.log(`report folder: ${where}`);
  }
  console.log(bites.join('\n'));
  assertEquals(season.violations.map((v) => `${v.rule}: ${v.what}`), [], 'a rule broke in the played season');
  for (const rule of ['W1', 'W4', 'J1', 'O7', 'O1']) assert((season.counts[rule] ?? 0) > 0, `${rule} was never checked`);
});

Deno.test({ ...OPTS, ignore: !Deno.env.get('SIM_RUN') || !Deno.env.get('SIM_DETERMINISM'), name: 'the same seed gives the same season twice' }, async () => {
  const a = await runSeason(7);
  const b = await runSeason(7);
  assertEquals(b.text, a.text, 'the plain-words log differs between two runs of one seed');
  assertEquals(b.counts, a.counts);
  assertEquals(a.violations, b.violations);
});

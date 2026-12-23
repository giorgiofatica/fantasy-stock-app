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
import { checkGateway, checkHoldings, checkJobEnded, checkNoServerError, checkOneOwner, checkSeasonEnded, checkScoredOnce, checkSqlJobs, checkWeekGains, expectedWeekGain, Rubric } from './rubric_checks.ts';
import { checkTrading, readLedger, tradeCalls } from './trading_checks.ts';
import { MANAGERS } from './scenario_one_league.ts';
import { clock } from './boot.ts';

const OPTS = { sanitizeResources: false, sanitizeOps: false, ignore: !Deno.env.get('SIM_RUN') };
const realNow = () => performance.timeOrigin + performance.now();
const canWrite = () => Deno.permissions.querySync({ name: 'write', path: 'local/test-reports' }).state === 'granted';

Deno.test({ ...OPTS, name: 'one league, one scored week: W1, W4, J1, O7 and O1 hold, and the checker fails on broken data' }, async () => {
  const started = realNow();
  const bites: string[] = [];
  let answered = 0;
  const season = await runSeason(1, '', async ({ w, facts }) => {
    const L = facts.leagueId;
    const uids = MANAGERS.map((m) => m.id);
    // J5 looks at each handler run once and at each manager's own call once (checked after the season)
    answered = w.scheduler.runs.filter((x) => x.kind === 'handler').length + w.doorCalls.length;
    // J5 excuses only a call whose own request an injected fault broke, not every call of that season
    {
      const quote = async (symbol: string) => {
        const n = w.doorCalls.length;
        await w.as(uids[0]).functions.invoke('quote', { body: { symbol } });
        assertEquals(w.doorCalls.length, n + 1, 'one call by a manager is recorded once');
        return w.doorCalls[n];
      };
      const always = { from: 0, to: Number.MAX_SAFE_INTEGER };
      w.prices.faults.push({ kind: 'timeout', match: /nothing-asks-for-this/, ...always });
      assertEquals((await quote('SBA')).faulted, false, 'a fault elsewhere excuses nothing');
      w.prices.faults.push({ kind: 'timeout', ...always });
      assertEquals((await quote('SBB')).faulted, true, 'the call that met the fault is excused');
      w.prices.faults.length = 0;
      assertEquals((await quote('SBC')).faulted, false, 'nor does a fault that is over');
      const n = w.doorCalls.length;
      await w.invoke('quote');
      assertEquals(w.doorCalls.length, n, "a call with the scheduler's key is not a manager's");
    }
    const run = async (rule: string, tamper: () => Promise<unknown>, check: (r: Rubric) => Promise<void>, about?: string) => {
      await tamper();
      const r = new Rubric();
      await check(r);
      // `about`: the violation must be THIS break's (an earlier tamper may still fail the same rule)
      const got = r.violations.filter((v) => v.rule === rule && (about === undefined || v.what.includes(about))).length;
      assert(got > 0, `${rule}: the checker did not fail on deliberately broken data`);
      bites.push(`${rule} fails on broken data (${got} violation${got === 1 ? '' : 's'})`);
    };
    // O7 on the untouched week first: a snapshot row the real week-end job wrote is taken away, and it must
    // fail for that row. mgr1's swap left a mid-week row; mgr3 sold a stock and bought it back, which has
    // only its week-start row. Each row is put back afterwards.
    for (const [who, midWeek, about] of [[uids[0], true, 'mid-week purchases'], [uids[2], false, 'week-start snapshot']] as const) {
      const symbol = (await w.sqlOwner.query<{ symbol: string }>(
        midWeek ? `select symbol from week_snapshots where league_id = $1 and user_id::text = $2 and entered_mid_week`
          : `select symbol from trades where league_id = $1 and user_id::text = $2 and action = 'buy'`, [L, who])).rows[0].symbol;
      const its = `league_id = '${L}' and user_id = '${who}' and symbol = '${symbol}'`;
      const rows = (await w.sqlOwner.query<{ m: boolean }>(`select entered_mid_week m from week_snapshots where ${its}`)).rows;
      assertEquals(rows.map((x) => x.m), [midWeek], `O7 probe: ${symbol} has one row of the expected kind`);
      const clean = new Rubric();
      await checkHoldings(w, clean, L, facts.week, uids);
      assertEquals(clean.violations, [], 'O7 holds before the break');
      await w.sqlOwner.exec(`create table sim_kept as select * from week_snapshots where ${its}`);
      await run('O7', () => w.sqlOwner.exec(`delete from week_snapshots where ${its}`), (r) => checkHoldings(w, r, L, facts.week, uids), about);
      await w.sqlOwner.exec(`insert into week_snapshots select * from sim_kept; drop table sim_kept`);
    }
    // CLOSE: the real close of mgr3's bought-back stock is taken off its week-start row
    {
      const its = `league_id = '${L}' and user_id = '${uids[2]}' and not entered_mid_week and symbol in (select symbol from trades where league_id = '${L}' and user_id::text = '${uids[2]}' and action = 'buy')`;
      await w.sqlOwner.exec(`create table sim_kept as select id, week_end_price p from week_snapshots where ${its}`);
      await run('CLOSE', () => w.sqlOwner.exec(`update week_snapshots set week_end_price = null where ${its}`), (r) => checkHoldings(w, r, L, facts.week, uids));
      await w.sqlOwner.exec(`update week_snapshots s set week_end_price = k.p from sim_kept k where k.id = s.id; drop table sim_kept`);
    }
    // O2 to O6 and O8: the week's own trade rows, broken one at a time and put back (trading_checks.test.ts
    // has the finer cases; this proves the checks read the real tables and the real price world)
    {
      const trading = async (r: Rubric) => checkTrading(r, await readLedger(w, L), tradeCalls(w, L), w.prices);
      const clean = new Rubric();
      await trading(clean);
      assertEquals(clean.violations, [], 'the trading rules hold before the breaks');
      const sold = `(select id from trades where league_id = '${L}' and action = 'sell' order by created_at, symbol limit 1)`;
      const bought = `(select id from trades where league_id = '${L}' and action = 'buy' order by created_at, symbol limit 1)`;
      const breaks: Array<[string, string]> = [
        ['O2', `update trades set quantity = quantity / 2 where id = ${sold}`],
        ['O3', `update trades set total_value = total_value + 0.01 where id = ${bought}`],
        ['O5', `update trades set price = price + 0.01 where id = ${bought}`],
        ['O6', `update trades set created_at = created_at + interval '8 hours' where id = ${bought}`],
        ['O8', `update leagues set num_rounds = 2 where id = '${L}'`],
      ];
      for (const [rule, sql] of breaks) {
        await w.sqlOwner.exec(`create table sim_kept as select * from trades where league_id = '${L}'; create table sim_rounds as select num_rounds n from leagues where id = '${L}'`);
        await run(rule, () => w.sqlOwner.exec(`set session_replication_role = replica; ${sql}; set session_replication_role = origin;`), trading);
        await w.sqlOwner.exec(`set session_replication_role = replica; delete from trades where league_id = '${L}'; insert into trades select * from sim_kept;
          update leagues set num_rounds = (select n from sim_rounds) where id = '${L}'; drop table sim_kept; drop table sim_rounds; set session_replication_role = origin;`);
      }
      // O4: say afterwards that a traded stock had no price that day
      const s = (await w.sqlOwner.query<{ symbol: string }>(`select symbol from trades where id = ${bought}`)).rows[0].symbol;
      await run('O4', () => Promise.resolve(w.prices.faults.push({ kind: 'unpriced', from: 0, to: Number.MAX_SAFE_INTEGER, symbols: [s] })), trading);
      w.prices.faults.length = 0;
      const after = new Rubric();
      await trading(after);
      assertEquals(after.violations, [], 'every break was put back');
    }
    // J6: a scheduled job whose SQL raises, run by the real scheduler
    await run('J6', () => w.scheduler.runJob({ jobname: 'sim_broken', command: 'select 1/0' }), (r) => Promise.resolve(checkSqlJobs(r, w.scheduler.runs)), 'sim_broken');
    // GATE: each kind of request the stand-in cannot answer, sent through the app's own client or fetch
    {
      const app = w.as(uids[0]);
      const gaps: Array<[string, () => PromiseLike<unknown>]> = [
        ['unsupported filter', () => app.from('leagues').select('id').textSearch('name', 'x')],
        ['unsupported PUT', () => fetch('http://stub.supabase.test/rest/v1/leagues', { method: 'PUT', body: '{}' })],
        ['column "no_such_column" does not exist', () => app.from('user_profiles').select('no_such_column')],
        ['no such database function', () => app.rpc('no_such_function')],
        ['nothing answers this address', () => fetch('https://example.test/x').catch(() => null)],
        ['the price world does not serve it', () => fetch('https://data.alpaca.markets/v9/nothing')],
      ];
      for (const [says, send] of gaps) {
        w.rest.gaps = [];
        await send();
        const r = new Rubric();
        checkGateway(r, w.rest);
        assertEquals(r.violations.map((v) => v.rule), ['GATE'], `GATE: ${says}: one gap, found ${JSON.stringify(w.rest.gaps)}`);
        assert(r.violations[0].found.includes(says), `GATE: expected "${says}", found ${r.violations[0].found}`);
        bites.push(`GATE fails on: ${says}`);
      }
      // a refusal production would give too is an answer, and so is the one named exception (push.ts)
      w.rest.gaps = [];
      await app.rpc('renew_league', { p_league_id: '00000000-0000-4000-8000-0000000000ff' });
      await w.as(uids[1]).from('leagues').delete().eq('id', L);
      await app.from('user_profiles').select('expo_push_token');
      assertEquals(w.rest.gaps, [], 'GATE: a real refusal is not a gap');
    }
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
    // W1: a matchup scored for one side only (team 2's gain still empty) is not scored
    await run('W1', () => w.sqlOwner.exec(`update matchups set team1_gain = 5, team2_gain = null where league_id = '${L}' and week_number = 1 and team2_user_id is not null`),
      (r) => checkScoredOnce(w, r, L, clock.now()), 'one side only');
    // J1: a status-writing job whose day has no status row at all (its writes were lost)
    await run('J1', async () => {
      const day = (await w.sqlOwner.query<{ d: string }>(`select run_date::text d from cron_job_status where job_name = 'process-week-results' limit 1`)).rows[0].d;
      await w.sqlOwner.exec(`delete from cron_job_status where job_name = 'process-week-results'`);
      (globalThis as Record<string, unknown>).__simJ1Day = day;
    }, (r) => checkJobEnded(w, r, 'sim', 'process-week-results', Date.parse(`${(globalThis as Record<string, unknown>).__simJ1Day}T12:00:00Z`)), 'missing');
    // O1: a partial sale leaves the seller the owner; a second manager buying the stock then is a violation
    {
      const pick = (await w.sqlOwner.query<{ symbol: string; quantity: string }>(
        `select d.symbol, d.quantity::text from drafts d where d.league_id = $1 and d.user_id = $2
           and not exists (select 1 from trades t where t.league_id = d.league_id and t.user_id::text = d.user_id and t.symbol = d.symbol)
           and not exists (select 1 from trades t where t.league_id = d.league_id and t.symbol = d.symbol and t.user_id::text <> d.user_id)
         order by d.symbol limit 1`, [L, uids[1]])).rows[0];
      assert(pick && Number(pick.quantity) > 0, 'O1 probe: manager 2 still holds a drafted stock nobody else has traded');
      await run('O1', () => w.sqlOwner.exec(`set session_replication_role = replica;
        insert into trades (league_id, user_id, symbol, action, quantity, price, total_value, created_at)
          values ('${L}', '${uids[1]}', '${pick.symbol}', 'sell', ${Number(pick.quantity) / 2}, 10, 10, now()),
                 ('${L}', '${uids[2]}', '${pick.symbol}', 'buy', 1, 10, 10, now() + interval '1 second');
        set session_replication_role = origin;`), (r) => checkOneOwner(w, r, L), pick.symbol);
    }
    // W4: a partial sale values only the sold shares at the sale price; the rest stay at the close
    {
      const m = (await w.sqlOwner.query<{ week_start: string; week_end: string; symbol: string }>(
        `select m.week_start, m.week_end, (select symbol from drafts where league_id = m.league_id order by symbol limit 1) symbol
           from matchups m where league_id = $1 and week_number = 1 limit 1`, [L])).rows[0];
      const ws = Date.parse(m.week_start), we = Date.parse(m.week_end);
      const pick = { t: ws - 86_400_000, user: 'w4probe', symbol: m.symbol, kind: 'pick', qty: 10, price: 1, tie: 1 };
      const sell = (qty: number) => ({ t: ws + 3_600_000, user: 'w4probe', symbol: m.symbol, kind: 'sell', qty, price: 123.45, tie: 0 });
      // deno-lint-ignore no-explicit-any
      const g = (ev: any[]) => expectedWeekGain(w, ev, 'w4probe', ws, we);
      const kept = g([pick]), all = g([pick, sell(10)]), part = g([pick, sell(4)]);
      assert(Math.abs(part - (0.4 * all + 0.6 * kept)) < 1e-9, `W4: a sale of 4 of 10 shares is 4 sold + 6 held (got ${part}, want ${0.4 * all + 0.6 * kept})`);
      assert(Math.abs(part - all) > 1e-6, 'W4: the partial-sale case must differ from selling everything');
      bites.push('W4 values a partial sale as sold shares + held shares');
    }
    // O7: a snapshot row for a manager's holding goes missing
    await run('O7', () => w.sqlOwner.exec(`delete from week_snapshots where ctid in (select ctid from week_snapshots where league_id = '${L}' and user_id = '${uids[1]}' limit 1)`),
      (r) => checkHoldings(w, r, L, facts.week, uids));
    // J5: a handler run that answered 500 with no fault injected (and not one with a fault injected)
    await run('J5', () => Promise.resolve(), (r) => Promise.resolve(checkNoServerError(r, 'sim', 'probe', 500, clock.now(), false)));
    {
      const r = new Rubric();
      checkNoServerError(r, 'sim', 'probe', 500, clock.now(), true);
      checkNoServerError(r, 'sim', 'probe', 404, clock.now(), false);
      assertEquals(r.violations.length, 0, 'J5: an injected fault or a 4xx is not a server error to report');
    }
    // S2: a finished season with no record, then with champion and runner-up the wrong way round
    await run('S2', () => w.sqlOwner.exec(`set session_replication_role = replica;
      insert into matchups (league_id, week_number, week_start, week_end, team1_user_id, team2_user_id, team1_gain, team2_gain, winner_user_id, is_playoff, playoff_round_number, bracket_position)
        values ('${L}', 9, '2027-03-01T14:30:00Z', '2027-03-05T21:00:00Z', '${uids[0]}', '${uids[1]}', 2, 1, '${uids[0]}', true, 1, 1);
      set session_replication_role = origin;`), (r) => checkSeasonEnded(w, r, L), 'No champion');
    await run('S2', () => w.sqlOwner.exec(`set session_replication_role = replica;
      insert into league_seasons (league_id, season_number, champion_user_id, runner_up_user_id) values ('${L}', 1, '${uids[1]}', '${uids[0]}') on conflict (league_id, season_number) do update set champion_user_id = excluded.champion_user_id, runner_up_user_id = excluded.runner_up_user_id;
      set session_replication_role = origin;`), (r) => checkSeasonEnded(w, r, L), 'winner and loser');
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
  for (const rule of ['W1', 'W4', 'J1', 'O1', 'O2', 'O3', 'O4', 'O5', 'O6', 'O7', 'O8', 'D1', 'D2', 'D3', 'D4', 'D6', 'J5', 'J6', 'GATE', 'CLOSE']) assert((season.counts[rule] ?? 0) > 0, `${rule} was never checked`);
  assertEquals(season.counts.J5, answered, 'J5: every handler run and every manager call, each once');
  // the week scenario has no finished season: S2 must not count as checked (it is named as not covered)
  assertEquals(season.counts.S2 ?? 0, 0);
});

Deno.test({ ...OPTS, ignore: !Deno.env.get('SIM_RUN') || !Deno.env.get('SIM_DETERMINISM'), name: 'the same seed gives the same season twice' }, async () => {
  const a = await runSeason(7);
  const b = await runSeason(7);
  assertEquals(b.text, a.text, 'the plain-words log differs between two runs of one seed');
  const first = a.jsonl.findIndex((l, i) => l !== b.jsonl[i]);
  assertEquals(b.jsonl[first], a.jsonl[first], `the full log differs between two runs of one seed, first at line ${first + 1}`);
  assertEquals(b.jsonl.length, a.jsonl.length);
  assertEquals(b.counts, a.counts);
  assertEquals(a.violations, b.violations);
});

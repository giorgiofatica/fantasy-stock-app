/**
 * A SEASON WHERE SOMETHING BREAKS EVERY WEEK (not a test), stage 2 part 4: J2 (a job that left work undone does not
 * say success), J3 (nothing is refused forever) and J4 (after the fault, the same season as without it).
 *
 * A league of four, four weeks and playoffs for all four, so two games a week, and beside it a quiet league of the same
 * four, who only draft there: a job that saves one league and not the other has done part of its work.
 *
 *   week 1  the supplier leaves one stock out on Monday, from before the open to 6 PM ET, so no week-start prices can be saved;
 *           on Friday the standings cannot be worked out at the first run, nor read at the second
 *   week 2  on Wednesday an account deletion cannot be finished, nor repaired, for two hours; the whole supplier is down
 *           on Friday from the close for an hour and a half; and early on Saturday, when the games are scored, one
 *           manager's standings cannot be saved, and at the next run who has played cannot be read
 *   week 3  on Monday one league's week-start prices cannot be saved for an hour, and the other's can; a claim due at Thursday's open cannot be saved for 20
 *           minutes; on Friday the database refuses to save ONE of the two games: one scored, one not
 *   week 4  on Friday nobody's standings can be saved, then the leagues to repair cannot be read, then the playoffs
 *           cannot be started
 *   week 5  on Friday ONE stock's closing price cannot be saved for half an hour, and all the others can; in the same half
 *           hour a semifinal's winner cannot be moved into the final
 *   week 6  the season cannot be completed on Friday, and early on Saturday the scorer cannot read the final either
 *
 * On the 23-hour day (winter: the week closes Friday 8:00 PM ET) the closing prices are read at 8:25, 8:30 and 8:35 PM and then
 * on Saturday and Sunday at 9:35 AM, and the week is scored at 8:45 PM and on both days at 10 AM. Each evening break of the
 * scoring is at 8:45 PM, and some of the breaks above are left out. Week 2's price outage is 20 minutes, from 8:20 PM: the
 * week is then scored on Saturday.
 *
 * Every break ends while the job still has firings left that week. The same season is played first with nothing broken
 * (J4). A break that hit nothing, or left no work undone, is reported: the rules would not have been played. So is a
 * "part of it" break that left all of the work or none of it. Such a run cannot come from a price that is missing for
 * one stock: under today's hours that holds the whole league back (snapshot-week-start and snapshot-week-end, step 7).
 */
import { clock } from './boot.ts';
import { SYMBOLS, type World } from './world.ts';
import { SIM_PASSWORD } from './harness.ts';
import { playDraft, WEEK_JOBS } from './scenario_one_league.ts';
import { makeAct, type Reply, type Surprise } from './scenario_season.ts';

export const FAULT_MANAGERS = [1, 2, 3, 4].map((i) => ({ id: `00000000-0000-4000-8000-00000000004${i}`, name: `mgr${i}` }));
/** The jobs this season plays: a week's, the claims' and the account repair (the crest sweep and the purges fire so often that they would take minutes). */
export const FAULT_JOBS = (j: string, w: World) => WEEK_JOBS(j, w) || j.startsWith('claims_') || j === 'heal_account_deletions';
/** Somebody in no league, who deletes their account in week 2. */
const LEAVER = { id: '00000000-0000-4000-8000-000000000049', name: 'leaver' };
const H = 3_600_000, D = 24 * H, WEEKS = 6;
const WEEK1_MONDAY = Date.parse('2027-01-04T00:00:00Z');
const WRITE = /^(POST|PATCH|PUT|DELETE)$/;
const DRAFT_AT = '2027-01-03T15:00:00Z';

/** A planned break: `fn` is the job it must leave with work undone. */
export interface Break { what: string; fn: string; from: number; to: number; hits: () => number }
export interface FaultFacts {
  leagueId: string; leagueIds: string[]; weeks: number[]; missing: string[]; steps: string[]; surprises: Surprise[]; actions: Map<string, { ok: number; refused: number }>; breaks: Break[];
}

export async function playFaults(w: World, broken: boolean): Promise<FaultFacts> {
  const facts: FaultFacts = { leagueId: '', leagueIds: [], weeks: [], missing: [], steps: [], surprises: [], actions: new Map(), breaks: [] };
  const say = (t: string) => { w.log.say(t); facts.steps.push(t); };
  let week = 0;
  const act = makeAct(facts, say, () => week);
  const rows = async <T>(sql: string, p: unknown[] = []) => (await w.sqlOwner.query<T>(sql, p)).rows;
  const call = (uid: string, fn: string, body: Record<string, unknown>) => () => w.as(uid).functions.invoke(fn, { body }) as PromiseLike<Reply>;
  const [boss] = FAULT_MANAGERS;

  clock.set('2027-01-03T13:30:00Z'); // Sunday 8:30 AM ET, before the draft room opens
  await w.seedMarket('2026-12-01', '2027-06-30');
  for (const m of [...FAULT_MANAGERS, LEAVER]) await w.signUp(m.id, m.name);
  const create = async (name: string) => {
    const c = await w.as(boss.id).from('leagues').insert({
      name: `${name} ${w.opts.seed}`, commissioner_id: boss.id, invite_code: 'SIMXXX', num_participants: 4, num_rounds: 3, stake_mode: 'fixed_notional', notional_per_slot: 10000,
      allow_undraftable: false, league_type: 'matchup', duration_days: 30, num_weeks: 4, playoff_teams: 4, draft_status: 'not_started', draft_date: DRAFT_AT,
    }).select().single();
    if (c.error || !c.data) throw new Error(`create league refused: ${c.error?.message}`);
    const l = c.data as { id: string; invite_code: string };
    facts.leagueIds.push(l.id);
    const seat = await w.as(boss.id).from('league_members').insert({ league_id: l.id, user_id: boss.id, role: 'commissioner' });
    if (seat.error) throw new Error(`commissioner seat refused: ${seat.error.message}`);
    for (const m of FAULT_MANAGERS.slice(1)) {
      clock.set(clock.now() + 1_000); // who joined first is part of the ranking rule
      await act('join', `${m.name} joins ${name}`, 'ok', call(m.id, 'join-league', { code: l.invite_code }));
    }
    return l;
  };
  const league = await create('Sim Faults'), quiet = await create('Sim Quiet');
  facts.leagueId = league.id;
  await w.scheduler.runUntil(Date.parse(DRAFT_AT) + 30_000);
  for (const l of [league, quiet]) {
    await playDraft(w, l.id, FAULT_MANAGERS, '', say);
    const st = (await rows<{ s: string }>(`select draft_status s from leagues where id = $1`, [l.id]))[0].s;
    if (st !== 'completed') throw new Error(`the draft did not finish (status ${st})`);
  }
  w.phase = 'season';
  say('draft over');

  const held = async (uid: string) => (await rows<{ symbol: string }>(
    `select symbol from (select symbol, quantity::numeric q from drafts where league_id = $1 and user_id::text = $2
       union all select symbol, case when action = 'sell' then -quantity::numeric else quantity::numeric end from trades where league_id = $1 and user_id::text = $2) x
     group by symbol having sum(q) > 0.000001 order by symbol`, [league.id, uid])).map((r) => r.symbol);

  /** Take prices away from `from` to `to`: every request refused, or (naming stocks) every request answered without those stocks. */
  const prices = (what: string, fn: string, from: number, to: number, symbols?: string[]) => {
    if (!broken) return;
    w.prices.faults.push({ kind: symbols ? 'left_out' : 'refuse', from, to, symbols });
    facts.breaks.push({ what, fn, from, to, hits: () => w.prices.broken.filter((b) => b.at >= from && b.at < to && (!symbols || b.symbols.some((s) => symbols.includes(s)))).length });
  };
  /** Break one kind of database request the server itself makes. */
  const database = (what: string, fn: string, from: number, to: number, ...ways: Array<[method: string | RegExp, match: RegExp]>) => {
    if (!broken) return;
    const fs = ways.map(([method, match]) => ({ from, to, method, match, hits: 0, standings: /standings/.test(what) }));
    w.dbFaults.push(...fs);
    facts.breaks.push({ what, fn, from, to, hits: () => fs.reduce((n, f) => n + f.hits, 0) });
  };

  /** The break must leave PART of the work done at `t`: with all or none of it, "a partly done job is no success" is not played. */
  const partly = async (what: string, t: number, sql: string, p: unknown[]) => {
    if (!broken) return;
    await w.scheduler.runUntil(t);
    const { done, not } = (await rows<{ done: number; not: number }>(sql, p))[0];
    say(`${what}: ${done} saved, ${not} not`);
    if (!done || !not) facts.missing.push(`a job that did part of its work (${what}: ${done} saved, ${not} not)`);
  };

  const long = w.prices.hours === 'extended', MIN = 60_000;
  for (week = 1; week <= WEEKS; week++) {
    const monday = WEEK1_MONDAY + (week - 1) * 7 * D, friday = monday + 4 * D + 21 * H, saturday = monday + 5 * D;
    const close = saturday + H; // of the 23-hour week
    /** On the 23-hour day: the scoring run at 8:45 PM ET, and nothing after it. */
    const scoring = (what: string, ...ways: Array<[method: string | RegExp, match: RegExp]>) => database(what, 'process-week-results', close + 40 * MIN, close + H, ...ways);
    facts.weeks.push(week);
    await w.scheduler.runUntil(monday - 2 * H); // Sunday evening
    say(`── week ${week} ──`);
    const who = FAULT_MANAGERS[(w.opts.seed + week) % 4], mine = await held(who.id);
    if (long && week === 1) scoring('working out the standings', ['POST', /\/rpc\/league_standings_ranked .*"p_through_week":/]);
    if (!long && week === 1) {
      // with the league alone the same function seeds the playoffs: not this break's
      database('working out the standings', 'process-week-results', friday, friday + H / 2, ['POST', /\/rpc\/league_standings_ranked .*"p_through_week":/]);
      database('reading the saved standings', 'process-week-results', friday + H / 2, friday + 1.5 * H, ['GET', /\/v1\/league_standings\?/]);
    }
    if (week === 1) prices(`${mine[0]}'s prices on Monday`, 'snapshot-week-start', monday + (long ? 1 : 14) * H, monday + 23 * H, [mine[0]]);
    if (week === 2) prices('every price on Friday evening', 'snapshot-week-end', long ? close + 20 * MIN : friday, long ? close + 40 * MIN : friday + 1.5 * H);
    if (!long && week === 2) { // with no prices on Friday, this week's games are scored early on Saturday
      const one = (await rows<{ u: string }>(`select team1_user_id::text u from matchups where league_id = $1 and week_number = 2 order by team1_user_id`, [league.id]))[w.opts.seed % 2].u;
      database("saving a manager's standings", 'process-week-results', saturday, saturday + H, [WRITE, new RegExp(`/v1/league_standings[? ].*${one}`)]);
      database('reading who has played, for the standings', 'process-week-results', saturday + H, saturday + 2 * H, ['GET', /\/matchups\?select=id,is_playoff,team1_user_id,team2_user_id,team2_gain&/]);
    }
    if (week === 3) { // Monday 9:35 AM ET is the first run after the open (on the 23-hour day Sunday, 9:25 PM)
      const first = long ? monday + 2 * H : monday + 14 * H;
      database("saving one league's week-start prices", 'snapshot-week-start', first, first + H, ['POST', new RegExp(`/v1/week_snapshots.*${league.id}`)]);
      await partly("the leagues' week-start prices on Monday", first + (long ? 26 : 36) * MIN,
        `select count(*) filter (where got)::int done, count(*) filter (where not got)::int not from (select exists (select 1 from week_snapshots s where s.league_id = l.id and s.week_number = 3) got from leagues l) x`, []);
    }
    if (week === 3) {
      const games = await rows<{ id: string }>(`select id::text id from matchups where league_id = $1 and week_number = 3 order by team1_user_id`, [league.id]);
      const way: [string, RegExp] = ['PATCH', new RegExp(`/matchups\\?.*id=eq\\.${games[w.opts.seed % 2].id}`)];
      if (long) scoring('saving one of the two games', way);
      else database('saving one of the two games', 'process-week-results', friday, friday + H / 2, way);
    }
    if (long && week === 4) scoring('starting the playoffs', ['POST', /\/rpc\/start_league_playoffs/]);
    if (!long && week === 4) {
      database("saving everybody's standings", 'process-week-results', friday, friday + H / 2, [WRITE, /\/v1\/league_standings[? ]/]);
      database('reading which leagues need their standings repaired', 'process-week-results', friday + H / 2, friday + 1.5 * H, ['GET', /\/leagues\?select=id&/]);
      database('starting the playoffs', 'process-week-results', friday + 1.5 * H, saturday + 1.25 * H, ['POST', /\/rpc\/start_league_playoffs/]);
    }
    if (long && week === 5) scoring("moving a semifinal's winner on", ['PATCH', /\/matchups\?.*playoff_round_number=eq\.2/]);
    if (!long && week === 5) database("moving a semifinal's winner on", 'process-week-results', friday, friday + H / 2, ['PATCH', /\/matchups\?.*playoff_round_number=eq\.2/]);
    if (long && week === 6) scoring('completing the season', ['POST', /\/rpc\/complete_league_season/]);
    if (!long && week === 6) {
      database('completing the season', 'process-week-results', friday, saturday + 20 * 60_000, ['POST', /\/rpc\/complete_league_season/]);
      database('reading the final to complete the season', 'process-week-results', saturday + 20 * 60_000, saturday + 2 * H, ['GET', /\/matchups\?.*select=id,playoff_round_number/]);
    }

    await w.scheduler.runUntil(monday + 2 * D + 16 * H); // Wednesday 11 AM ET, long after Monday's break
    if (week === 2) {
      database('finishing an account deletion', 'heal-account-deletions', clock.now(), clock.now() + 2 * H, ['POST', /\/rpc\/(scrub_deleted_manager|heal_account_deletions)( |$)/]);
      await act('delete account', `${LEAVER.name} deletes their account`, broken ? 'refused' : 'ok', call(LEAVER.id, 'delete-account', { proof: { kind: 'password', password: SIM_PASSWORD } }));
    }
    if (week <= 3) {
      const taken = new Set((await Promise.all(FAULT_MANAGERS.map((m) => held(m.id)))).flat());
      const free = SYMBOLS.filter((s) => !taken.has(s))[(w.opts.seed * 7 + week) % 5];
      const trader = FAULT_MANAGERS[(w.opts.seed + week + 1) % 4], sell = (await held(trader.id))[0];
      await act('swap', `${trader.name} swaps ${sell} for ${free}`, 'ok', call(trader.id, 'record-trade', { league_id: league.id, action: 'swap', symbol: free, sell_symbol: sell }));
      if (week === 3) { // the stock just sold waits for claims until tomorrow's open
        const open = monday + 3 * D + (long ? 2 : 14.5) * H;
        database('saving a claim', 'claims-run', open, open + H / 3, ['POST', /\/rpc\/commit_claims_run/]);
        const wants = FAULT_MANAGERS[(w.opts.seed + week + 2) % 4], drop = (await held(wants.id))[0];
        await w.scheduler.runUntil(long ? open - H / 2 : monday + 2 * D + 22 * H); // the evening (8:30 PM ET on the 23-hour day): a claim is only taken while the market is closed
        await act('claim', `${wants.name} claims ${sell}, dropping ${drop}`, 'ok', () => w.as(wants.id).rpc('place_claim', { p_league_id: league.id, p_symbol: sell, p_sell_symbol: drop }) as unknown as PromiseLike<Reply>);
      }
    }
    if (week === 5) { // Friday 4:05 PM ET is the first run after the close; the other semifinal is scored on time
      const row = (await rows<{ id: string }>(`select id::text id from week_snapshots where league_id = $1 and week_number = 5 and user_id::text = $2 order by symbol limit 1`, [league.id, who.id]))[0] as { id: string } | undefined;
      // no row: the season never came to its playoffs. The rules say why, and the break is reported as not played
      if (!row) facts.missing.push("a job that did part of its work (closing prices on Friday: nobody has a week 5 to close)");
      else {
        database("saving one stock's closing price", 'snapshot-week-end', long ? close + 20 * MIN : friday, long ? close + 28 * MIN : friday + H / 2, ['PATCH', new RegExp(`/week_snapshots\\?.*id=eq\\.${row.id}`)]);
        await partly('closing prices on Friday', long ? close + 26 * MIN : friday + 6 * MIN,
          `select count(week_end_price)::int done, (count(*) - count(week_end_price))::int not from week_snapshots where league_id = $1 and week_number = 5`, [league.id]);
      }
    }
    await w.scheduler.runUntil(saturday + 17 * H); // Saturday noon ET: every firing of the week has been
    say(`week ${week} closed`);
  }
  week = 0;
  await w.scheduler.runUntil(WEEK1_MONDAY + WEEKS * 7 * D + 2 * D); // the week after: Monday's and Tuesday's repair runs
  for (const l of [league, quiet]) say(`season ${(await rows<{ s: string }>(`select season_status s from leagues where id = $1`, [l.id]))[0].s}`);
  return facts;
}

/** What a season came to, and what the managers did in it, by manager and never by the database's own ids.
 *  Percents to six decimals: the app adds a week's stocks in the order it reads them, which moves the 15th digit. */
export interface Outcome { did: string[]; came: Record<string, string> }
export async function outcome(w: World, league: string): Promise<Outcome> {
  const lines = async (sql: string) => (await w.sqlOwner.query<{ x: string }>(sql, [league])).rows.map((r) => r.x);
  const did = [
    ...await lines(`select concat_ws(' ', 'pick', user_id, symbol, quantity) x from drafts where league_id = $1 order by coalesce(recorded_at, created_at), symbol`),
    ...await lines(`select concat_ws(' ', 'trade', user_id, action, symbol, quantity) x from trades where league_id = $1 order by created_at, action, symbol`),
    ...await lines(`select concat_ws(' ', 'claim', user_id, symbol, run_date, status) x from claims where league_id = $1 order by run_date, user_id, symbol`),
  ];
  const came: Record<string, string> = {};
  for (const g of (await w.sqlOwner.query<{ k: string; x: string }>(`select concat_ws(' ', 'week', week_number, 'game', coalesce(bracket_position::text, team1_user_id::text)) k,
      concat_ws(' ', team1_user_id, team1_gain, round(team1_percent_gain::numeric, 6), 'against', team2_user_id, team2_gain, round(team2_percent_gain::numeric, 6), 'winner', winner_user_id, 'tie', is_tie) x
      from matchups where league_id = $1 order by week_number, bracket_position, team1_user_id`, [league])).rows) came[g.k] = g.x;
  came.standings = (await lines(`select concat_ws(' ', s.user_id, s.wins, s.losses, s.ties, s.points_for) x from league_standings_ranked($1::uuid) r join league_standings s on s.user_id = r.user_id and s.league_id = $1 order by r.rank`)).join('; ');
  came.season = (await lines(`select concat_ws(' ', l.season_status, 'champion', s.champion_user_id, 'runner-up', s.runner_up_user_id) x from leagues l left join league_seasons s on s.league_id = l.id where l.id = $1`)).join();
  return { did, came };
}

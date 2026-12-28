/**
 * THE HOURS CHANGE WITH A SEASON RUNNING (not a test). Four managers; over one weekend the two statements Giorgio would
 * make change the hours in force, and every season goes on to a champion. A play that starts on today's hours goes to the
 * 23-hour day; one that starts on the 23-hour day (`--hours extended`) goes back.
 *
 *  - `switch`: after week 2, Saturday noon ET. Three leagues: one with its season running, one that drafts that
 *    morning, before the change, and one that drafts on the Sunday after it.
 *  - `switch-playoffs`: after week 5, the semifinals. Their closing prices were saved on Friday but the scoring could not
 *    save: they are scored after the change, from those prices.
 *  - `switch-caught`: Friday's closing prices could not be saved, and the hours change on Saturday at 8:00 AM ET. That day's
 *    closing and scoring runs meet the week on the wrong hours and must write nothing. On Sunday at 8:00 AM the hours are put
 *    back, the week is closed and scored that morning, and at 5:00 PM the hours change again.
 *
 * What the rules of RUBRIC.md see (prices, claims, scores, by the hours in force at each moment) is judged by them. What
 * only this scenario knows is an expectation of its own: `expect`, reported under ACT.
 */
import { clock } from './boot.ts';
import { SYMBOLS, type World } from './world.ts';
import { playDraft } from './scenario_one_league.ts';
import { makeAct, type Reply, type Surprise } from './scenario_season.ts';

export type Way = 'clean' | 'playoffs' | 'caught';
export const SWITCH_MANAGERS = [1, 2, 3, 4].map((i) => ({ id: `00000000-0000-4000-8000-00000000006${i}`, name: `mgr${i}` }));
const MIN = 60_000, H = 60 * MIN, D = 24 * H, WEEK1_MONDAY = Date.parse('2027-01-04T00:00:00Z');
const iso = (t: number) => new Date(t).toISOString();

export interface SwitchFacts {
  leagueId: string; leagueIds: string[]; weeks: number[]; weeksOf: Record<string, number[]>; missing: string[]; steps: string[]; surprises: Surprise[]; actions: Map<string, { ok: number; refused: number }>;
}

export async function playSwitch(w: World, way: Way): Promise<SwitchFacts> {
  const facts: SwitchFacts = { leagueId: '', leagueIds: [], weeks: [], weeksOf: {}, missing: [], steps: [], surprises: [], actions: new Map() };
  const say = (t: string) => { w.log.say(t); facts.steps.push(t); };
  let week = 0; // of the running league, and of the calendar after it
  const act = makeAct(facts, say, () => week);
  const expect = (what: string, expected: unknown, found: unknown) => {
    const [a, b] = [expected, found].map((x) => JSON.stringify(x)), c = facts.actions.get('expected of the change') ?? { ok: 0, refused: 0 };
    c[a === b ? 'ok' : 'refused']++;
    facts.actions.set('expected of the change', c);
    say(`${what}: ${a === b ? 'yes' : `NO, ${b}`}`);
    if (a !== b) facts.surprises.push({ what, expected: a, found: b, at: clock.now(), week });
  };
  const rows = async <T>(sql: string, p: unknown[] = []) => (await w.sqlOwner.query<T>(sql, p)).rows;
  const call = (uid: string, fn: string, body: Record<string, unknown>) => () => w.as(uid).functions.invoke(fn, { body }) as PromiseLike<Reply>;
  const [boss] = SWITCH_MANAGERS, before = w.prices.hours, after = before === 'regular' ? 'extended' : 'regular';
  if (way === 'caught' && before !== 'regular') throw new Error('switch-caught starts on today\'s hours');
  const turn = way === 'playoffs' ? 5 : 2, WEEKS = way === 'clean' ? 8 : 6;
  const saturday = WEEK1_MONDAY + (turn - 1) * 7 * D + 5 * D, sunday = saturday + D, opening = sunday + D + (after === 'extended' ? 2 : 14.5) * H;
  const changeAt = saturday + (way === 'caught' ? 13 : 17) * H;

  // ── the leagues ─────────────────────────────────────────────────────────────────────────────
  clock.set('2027-01-03T13:30:00Z'); // Sunday 8:30 AM ET, before the first draft room opens
  await w.seedMarket('2026-12-01', '2027-06-30');
  for (const m of SWITCH_MANAGERS) await w.signUp(m.id, m.name);
  const create = async (name: string, draftAt: number) => {
    const c = await w.as(boss.id).from('leagues').insert({
      name: `${name} ${w.opts.seed}`, commissioner_id: boss.id, invite_code: 'SIMXXX', num_participants: 4, num_rounds: 3, stake_mode: 'fixed_notional', notional_per_slot: 10000,
      allow_undraftable: false, league_type: 'matchup', duration_days: 30, num_weeks: 4, playoff_teams: 4, draft_status: 'not_started', draft_date: iso(draftAt),
    }).select().single();
    if (c.error || !c.data) throw new Error(`create league refused: ${c.error?.message}`);
    const l = c.data as { id: string; invite_code: string };
    facts.leagueIds.push(l.id);
    const seat = await w.as(boss.id).from('league_members').insert({ league_id: l.id, user_id: boss.id, role: 'commissioner' });
    if (seat.error) throw new Error(`commissioner seat refused: ${seat.error.message}`);
    for (const m of SWITCH_MANAGERS.slice(1)) {
      clock.set(clock.now() + 1_000); // who joined first is part of the ranking rule
      await act('join', `${m.name} joins ${name}`, 'ok', call(m.id, 'join-league', { code: l.invite_code }));
    }
    return { id: l.id, name, draftAt };
  };
  const draft = async (l: { id: string; name: string; draftAt: number }) => {
    if (l.draftAt - 2 * H > clock.now()) await w.scheduler.runUntil(l.draftAt - 2 * H);
    w.phase = 'draft'; // the job that opens draft rooms
    await w.scheduler.runUntil(l.draftAt + 30_000);
    await playDraft(w, l.id, SWITCH_MANAGERS, '', say);
    w.phase = 'season';
    const st = (await rows<{ s: string }>(`select draft_status s from leagues where id = $1`, [l.id]))[0].s;
    if (st !== 'completed') throw new Error(`${l.name}'s draft did not finish (status ${st})`);
    say(`${l.name}: draft over`);
  };
  const main = await create('Sim Running', Date.parse('2027-01-03T15:00:00Z'));
  const early = way === 'clean' ? await create('Sim Before', saturday + 14.5 * H) : null, late = way === 'clean' ? await create('Sim After', sunday + 15 * H) : null;
  facts.leagueId = main.id;
  await draft(main);

  // ── what the scenario knows ─────────────────────────────────────────────────────────────────
  const held = async (league: string, uid: string) => (await rows<{ symbol: string }>(
    `select symbol from (select symbol, quantity::numeric q from drafts where league_id = $1 and user_id::text = $2
       union all select symbol, case when action = 'sell' then -quantity::numeric else quantity::numeric end from trades where league_id = $1 and user_id::text = $2) x
     group by symbol having sum(q) > 0.000001 order by symbol`, [league, uid])).map((r) => r.symbol);
  const busy = (s: string) => w.prices.added.kind(s) === 'busy';
  /** Stocks nobody holds or claims there, in an order of the seed's and the week's. */
  const free = async (league: string) => {
    const taken = new Set((await Promise.all(SWITCH_MANAGERS.map((m) => held(league, m.id)))).flat());
    for (const c of await rows<{ symbol: string }>(`select symbol from claims where league_id = $1 and status = 'pending'`, [league])) taken.add(c.symbol);
    const list = SYMBOLS.filter((s) => !taken.has(s)), from = (w.opts.seed * 7 + week * 13) % list.length;
    return [...list.slice(from), ...list.slice(0, from)];
  };
  const who = (i: number) => SWITCH_MANAGERS[(w.opts.seed + week + i) % 4];
  /** The leagues with a game in the week that holds `t`. */
  const playing = async (t: number) => (await rows<{ id: string }>(`select distinct league_id::text id from matchups where team1_user_id is not null and team2_user_id is not null and week_start < $1 and week_end > $2`,
    [iso(t + 3 * D), iso(t)])).map((r) => r.id).filter((id) => facts.leagueIds.includes(id)).sort((a, b) => facts.leagueIds.indexOf(a) - facts.leagueIds.indexOf(b));
  /** A swap of two stocks, busy ones first: with a live price now when it must go through, any at all when it must not. */
  const swap = async (kind: string, league: string, when: string, want: 'ok' | 'refused') => {
    const fit = (s: string) => want === 'refused' || w.prices.live(s, clock.now()), pledged = new Set((await rows<{ s: string }>(`select sell_symbol s from claims where league_id = $1 and status = 'pending'`, [league])).map((r) => r.s));
    const first = (list: string[]) => list.find((s) => fit(s) && busy(s)) ?? list.find(fit), target = first(await free(league));
    for (let i = 0; i < 4; i++) {
      const m = who(i), mine = first((await held(league, m.id)).filter((s) => !pledged.has(s)));
      if (!mine || !target) continue;
      return await act(kind, `${m.name} ${want === 'ok' ? 'swaps' : 'tries to swap'} ${mine} for ${target} ${when}`, want, call(m.id, 'record-trade', { action: 'swap', league_id: league, symbol: target, sell_symbol: mine }));
    }
    facts.missing.push(`two stocks to swap ${when}`);
  };
  const placed: string[] = [];
  /** A claim; `quiet`: paid for with a stock that trades little at night, so that it waits there. */
  const claim = async (league: string, i: number, when: string, o: { symbol?: string; quiet?: boolean } = {}) => {
    const m = who(i), mine = await held(league, m.id), drop = mine.find((s) => busy(s) !== !!o.quiet) ?? mine[0], symbol = o.symbol ?? (await free(league)).find(busy)!;
    const ok = await act('claim', `${m.name} claims ${symbol}, dropping ${drop}, ${when}`, 'ok', () => w.as(m.id).rpc('place_claim', { p_league_id: league, p_symbol: symbol, p_sell_symbol: drop }) as unknown as PromiseLike<Reply>);
    if (ok) placed.push(`${league} ${m.id} ${symbol}`);
    return symbol;
  };
  /** When each claim of that weekend ended, and how (null: it still waits). */
  const ended = async () => {
    const all = await rows<{ k: string; at: Date | string; status: string; reason: string | null }>(`select concat_ws(' ', now->>'league_id', now->>'user_id', now->>'symbol') k, at, now->>'status' status, now->>'reason' reason
      from sim_audit_claims where kind = 'claim' and now->>'status' <> 'pending' and at > $1 order by id`, [iso(saturday - 12 * H)]);
    return placed.map((k) => { const e = all.find((x) => x.k === k); return e ? { at: new Date(e.at).getTime(), how: e.status, why: e.reason } : null; });
  };
  /** Everything a finished week came to in the running league. */
  const came = async () => JSON.stringify([
    await rows(`select week_number, team1_user_id, team1_gain, team1_percent_gain, team2_user_id, team2_gain, team2_percent_gain, winner_user_id, week_start, week_end from matchups where league_id = $1 and week_number <= $2 order by week_number, bracket_position, team1_user_id`, [main.id, turn]),
    await rows(`select user_id, wins, losses, ties, points_for from league_standings where league_id = $1 order by user_id`, [main.id]),
    await rows(`select user_id, position from waiver_order where league_id = $1 order by position`, [main.id]),
    await rows(`select user_id, symbol, week_number, week_start_price, week_end_price from week_snapshots where league_id = $1 and week_number <= $2 order by 1, 2, 3`, [main.id, turn]),
  ]);
  /** Closing prices saved and games scored, of the running league's week before the change. */
  const done = async () => {
    const s = (await rows<{ saved: number; all: number }>(`select count(week_end_price)::int saved, count(*)::int as all from week_snapshots where league_id = $1 and week_number = $2`, [main.id, turn]))[0];
    const g = (await rows<{ scored: number; all: number }>(`select count(team1_gain)::int scored, count(*)::int as all from matchups where league_id = $1 and week_number = $2 and team1_user_id is not null and team2_user_id is not null`, [main.id, turn]))[0];
    if (!s.all || !g.all) throw new Error(`scenario: week ${turn} of the running league has no rows to look at`);
    const part = (n: number, all: number) => (n === 0 ? 'none' : n === all ? 'all' : `${n} of ${all}`);
    return { closing: part(s.saved, s.all), scored: part(g.scored, g.all) };
  };
  const change = async (hours: typeof before) => { await w.setHours(hours); say(`THE HOURS CHANGE: ${hours === 'extended' ? 'the 23-hour day' : "today's hours"} from now on`); };

  for (week = 1; week <= WEEKS; week++) {
    const monday = WEEK1_MONDAY + (week - 1) * 7 * D;
    facts.weeks.push(week);
    say(`── week ${week} ──`);
    await w.scheduler.runUntil(monday + 15.5 * H); // Monday 10:30 AM ET: past the opening under both hours
    const long = w.prices.hours === 'extended', leagues = await playing(monday + 15.5 * H);
    for (const l of leagues) {
      const g = (await rows<{ a: string; b: string }>(`select distinct week_start a, week_end b from matchups where league_id = $1 and week_start < $2 and week_end > $2`, [l, iso(monday + 15.5 * H)])).map((x) => [x.a, x.b].map((t) => iso(new Date(t).getTime())));
      expect(`the week of league ${facts.leagueIds.indexOf(l) + 1} runs from its opening to its close`, [long ? [iso(monday + 2 * H), iso(monday + 5 * D + H)] : [iso(monday + 14.5 * H), iso(monday + 4 * D + 21 * H)]], g);
    }
    await w.scheduler.runUntil(monday + 2 * D + 17 * H); // Wednesday noon ET
    for (const l of leagues) await midweek(l);
    if (week === turn) { await weekend(); continue; }
    await w.scheduler.runUntil(monday + 5 * D + 19 * H); // Saturday 2:00 PM ET
    for (const l of await playing(monday + 7 * D + 16 * H)) await claim(l, 1, 'on Saturday');
  }
  week = 0;
  for (const l of facts.leagueIds) {
    const st = (await rows<{ s: string }>(`select season_status s from leagues where id = $1`, [l]))[0].s;
    say(`league ${facts.leagueIds.indexOf(l) + 1}: season ${st}`);
    facts.weeksOf[l] = (await rows<{ n: number }>(`select distinct week_number n from matchups where league_id = $1 order by 1`, [l])).map((r) => r.n);
  }
  return facts;

  /** Wednesday noon ET: a stock sold and another bought. */
  async function midweek(l: string) {
    const m = who(0), mine = (await held(l, m.id))[0], target = (await free(l)).find((s) => w.prices.live(s, clock.now()));
    if (mine && target) await act('swap', `${m.name} swaps ${mine} for ${target}`, 'ok', call(m.id, 'record-trade', { action: 'swap', league_id: l, symbol: target, sell_symbol: mine }));
  }

  /** The weekend of the change, from Friday's close to Monday's. */
  async function weekend() {
    placed.length = 0; // only what is claimed from here on
    const friday = saturday - D, close = before === 'extended' ? saturday + H : friday + 21 * H;
    if (way === 'caught') w.prices.faults.push({ kind: 'refuse', from: close, to: saturday + 12 * H }); // Friday's closing runs and every retry of theirs
    const noScore = way === 'playoffs' ? { from: close, to: saturday + 16.5 * H, method: 'PATCH', match: /\/matchups\?/, hits: 0 } : null;
    if (noScore) w.dbFaults.push(noScore);

    await w.scheduler.runUntil(close + 1.5 * H); // Friday evening, the market shut
    const hot = await claim(main.id, 0, 'on Friday evening');
    await w.scheduler.runUntil(changeAt - 5 * H); // before that morning's draft room opens
    await claim(main.id, 1, 'on Saturday morning');
    if (early) await draft(early);
    await w.scheduler.runUntil(changeAt - 5 * MIN);
    await swap('trade on a Saturday', main.id, 'on Saturday, before the change', 'refused');
    if (way === 'playoffs' && !noScore!.hits) facts.missing.push('a scoring run that could not save');
    expect(`week ${turn}, before the change`, way === 'clean' ? { closing: 'all', scored: 'all' } : way === 'playoffs' ? { closing: 'all', scored: 'none' } : { closing: 'none', scored: 'none' }, await done());
    const was = await came();

    await w.scheduler.runUntil(changeAt);
    await change(after);
    await w.scheduler.runUntil(changeAt + 30 * MIN);
    await swap('trade on a Saturday', main.id, 'on Saturday, after the change', 'refused');
    await claim(main.id, 2, 'on Saturday, after the change', { quiet: true });
    await claim(main.id, 3, 'on Saturday, after the change', { symbol: hot });
    if (early) await claim(early.id, 0, 'before the first week of its league');

    if (way === 'caught') {
      await w.scheduler.runUntil(saturday + 15 * H + 10 * MIN); // the closing run of 14:35Z and the scoring run of 15:00Z have been
      expect(`week ${turn}, caught on the wrong hours`, { closing: 'none', scored: 'none' }, await done());
      const said = await rows<{ j: string; s: string }>(`select job_name j, status s from cron_job_status where run_date = $1 and job_name in ('snapshot-week-end', 'process-week-results') order by 1`, [iso(saturday).slice(0, 10)]);
      say(`the two jobs said: ${said.map((x) => `${x.j} ${x.s}`).join(', ')}`);
      expect('both jobs met the week, and neither calls that a success', ['process-week-results', 'snapshot-week-end'], said.filter((x) => x.s !== 'success').map((x) => x.j));
      await w.scheduler.runUntil(sunday + 13 * H);
      await change(before);
      await w.scheduler.runUntil(sunday + 14 * H + 50 * MIN);
      expect(`week ${turn}, closed by Sunday morning's run`, { closing: 'all', scored: 'none' }, await done());
      await w.scheduler.runUntil(sunday + 15 * H + 10 * MIN);
      expect(`week ${turn}, scored that morning`, { closing: 'all', scored: 'all' }, await done());
      await w.scheduler.runUntil(sunday + 22 * H);
      await change(after);
    }
    if (late) await draft(late);
    await w.scheduler.runUntil(sunday + D + 1.9 * H); // Sunday 8:54 PM ET: every job of the weekend has been
    if (way === 'clean') expect(`week ${turn}, its standings and the claim order are as they were before the change`, was, await came());
    else expect(`week ${turn}, before the next one opens`, { closing: 'all', scored: 'all' }, await done());
    if (way === 'playoffs') expect('the final has its two managers', 1, (await rows(`select 1 from matchups where league_id = $1 and week_number = $2 and team1_user_id is not null and team2_user_id is not null and bracket_position = 0`, [main.id, turn + 1])).length);

    await w.scheduler.runUntil(sunday + D + 2 * H + 5 * MIN); // Sunday 9:05 PM ET
    await swap('trade on Sunday evening', main.id, 'on Sunday at 9:05 PM', after === 'extended' ? 'ok' : 'refused');
    if (after === 'regular') {
      expect('no claim has run on Sunday evening', placed.map(() => null), await ended());
      await w.scheduler.runUntil(opening + 5 * MIN);
      await swap('trade on Monday morning', main.id, 'on Monday at 9:35 AM', 'ok');
    }
    const first = await ended();
    say(`claims five minutes after the opening: ${first.map((x) => (x ? x.how : 'waiting')).join(', ')}`);
    if (!first.some((x) => x?.how === 'won')) facts.missing.push('a claim placed that weekend and filled at the first opening after it');
    expect('no claim ended before the opening, and none for a day it missed', [], first.filter((x) => x && (x.at < opening || x.why === 'missed_run')));
  }
}

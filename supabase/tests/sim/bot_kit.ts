/**
 * What the small seasons share (not a test): managers who found a league, draft in it and look at what everyone holds.
 * One fixed kind of league: equal stakes, three stocks each, four weeks and a four-team playoff.
 */
import { clock } from './boot.ts';
import { SYMBOLS, type World } from './world.ts';
import { playDraft } from './scenario_one_league.ts';
import { makeAct, type Reply, type SeasonFacts } from './scenario_season.ts';

const H = 3_600_000;
export const iso = (t: number) => new Date(t).toISOString();
export type Manager = { id: string; name: string };

export function botKit(w: World, managers: Manager[], facts: Pick<SeasonFacts, 'actions' | 'surprises' | 'steps'> & { leagueIds: string[] }, week: () => number) {
  const [boss] = managers;
  const say = (t: string) => { w.log.say(t); facts.steps.push(t); };
  const act = makeAct(facts, say, week);
  /** Something only the scenario knows must be so: reported under ACT when it is not. */
  const expect = (what: string, expected: unknown, found: unknown) => {
    const [a, b] = [expected, found].map((x) => JSON.stringify(x)), c = facts.actions.get('expected') ?? { ok: 0, refused: 0 };
    c[a === b ? 'ok' : 'refused']++;
    facts.actions.set('expected', c);
    say(`${what}: ${a === b ? 'yes' : `NO, ${b}`}`);
    if (a !== b) facts.surprises.push({ what, expected: a, found: b, at: clock.now(), week: week() || undefined });
  };
  const rows = async <T>(sql: string, p: unknown[] = []) => (await w.sqlOwner.query<T>(sql, p)).rows;
  const call = (uid: string, fn: string, body: Record<string, unknown>) => () => w.as(uid).functions.invoke(fn, { body }) as PromiseLike<Reply>;
  const create = async (name: string, draftAt: number, rounds = 3) => {
    const c = await w.as(boss.id).from('leagues').insert({
      name: `${name} ${w.opts.seed}`, commissioner_id: boss.id, invite_code: 'SIMXXX', num_participants: 4, num_rounds: rounds, stake_mode: 'fixed_notional', notional_per_slot: 10000,
      allow_undraftable: false, league_type: 'matchup', duration_days: 30, num_weeks: 4, playoff_teams: 4, draft_status: 'not_started', draft_date: iso(draftAt),
    }).select().single();
    if (c.error || !c.data) throw new Error(`create league refused: ${c.error?.message}`);
    const l = c.data as { id: string; invite_code: string };
    facts.leagueIds.push(l.id);
    const seat = await w.as(boss.id).from('league_members').insert({ league_id: l.id, user_id: boss.id, role: 'commissioner' });
    if (seat.error) throw new Error(`commissioner seat refused: ${seat.error.message}`);
    for (const m of managers.slice(1)) {
      clock.set(clock.now() + 1_000); // who joined first is part of the ranking rule
      await act('join', `${m.name} joins ${name}`, 'ok', call(m.id, 'join-league', { code: l.invite_code }));
    }
    return { id: l.id, name, draftAt };
  };
  /** `from`: nobody picks before it, so the app picks for them whenever a turn's time is up. */
  const draft = async (l: { id: string; name: string; draftAt: number }, from = l.draftAt + 30_000) => {
    if (l.draftAt - 2 * H > clock.now()) await w.scheduler.runUntil(l.draftAt - 2 * H);
    w.phase = 'draft'; // the job that opens draft rooms
    await w.scheduler.runUntil(from);
    await playDraft(w, l.id, managers, '', say);
    w.phase = 'season';
    const st = (await rows<{ s: string }>(`select draft_status s from leagues where id = $1`, [l.id]))[0].s;
    if (st !== 'completed') throw new Error(`${l.name}'s draft did not finish (status ${st})`);
    say(`${l.name}: draft over`);
  };
  const held = async (league: string, uid: string) => (await rows<{ symbol: string }>(
    `select symbol from (select symbol, quantity::numeric q from drafts where league_id = $1 and user_id::text = $2
       union all select symbol, case when action = 'sell' then -quantity::numeric else quantity::numeric end from trades where league_id = $1 and user_id::text = $2) x
     group by symbol having sum(q) > 0.000001 order by symbol`, [league, uid])).map((r) => r.symbol);
  const busy = (s: string) => w.prices.added.kind(s) === 'busy';
  /** Stocks nobody holds or claims there, in an order of the seed's and the week's. */
  const free = async (league: string) => {
    const taken = new Set((await Promise.all(managers.map((m) => held(league, m.id)))).flat());
    for (const c of await rows<{ symbol: string }>(`select symbol from claims where league_id = $1 and status = 'pending'`, [league])) taken.add(c.symbol);
    const list = SYMBOLS.filter((s) => !taken.has(s)), from = (w.opts.seed * 7 + week() * 13) % list.length;
    return [...list.slice(from), ...list.slice(0, from)];
  };
  return { say, act, expect, rows, call, create, draft, held, busy, free };
}

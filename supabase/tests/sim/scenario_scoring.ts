/**
 * TWO WHOLE SEASONS WITH LEVEL WEEKS (not a test), stage 2 part 2: the situations the scoring and season
 * rules turn on, which prices drawn at random never bring about. Side by side, to their champions:
 *
 *   odd   five managers, a budget league (one share a pick), five weeks, three playoff teams: a bye every
 *         week, and a first-round playoff bye
 *   even  four managers, equal stakes (fractions of a share), four weeks, all four in the playoffs
 *
 * On the Sunday before a week, some stocks are given that week's prices (`PriceWorld.pin`), worked out from
 * what the two managers hold so that their game comes out as planned:
 *
 *   week 1  even: the same dollars to the cent, the hidden fraction and the percent favouring different managers
 *   week 2  odd: the same dollars, different percents
 *   week 3  odd: the same dollars and the same percent as shown (the third decimal differs): a tie
 *   week 4  odd: a manager who sold everything the week before, against one who loses money
 *   week 5  even, semifinals: the bottom seed wins one; the other is level on everything
 *   week 6  even, final: level on everything, with the better seed listed second
 *
 * Around them: a swap, a stock sold and another bought and sold again in one week, buys back from cash, and
 * managers trying to leave in the hour before the draft, in the season, in the playoffs and after it.
 */
import { clock } from './boot.ts';
import { SYMBOLS, type World } from './world.ts';
import { playDraft } from './scenario_one_league.ts';
import { makeAct, type Reply, type Surprise } from './scenario_season.ts';
import { etDate, sessionBounds } from './price_world.ts';
import { type Met, shown } from './score_checks.ts';

export const PLAYERS = [1, 2, 3, 4, 5].map((i) => ({ id: `00000000-0000-4000-8000-00000000003${i}`, name: `mgr${i}` }));
const H = 3_600_000, D = 24 * H;
const WEEK1_MONDAY = Date.parse('2027-01-04T00:00:00Z');
const KINDS = [
  { key: 'odd', name: 'odd league', players: 5, draftAt: '2027-01-03T15:00:00Z', row: { stake_mode: 'budget_cap', budget_amount: 5000, num_weeks: 5, playoff_teams: 3 } },
  { key: 'even', name: 'even league', players: 4, draftAt: '2027-01-03T17:00:00Z', row: { stake_mode: 'fixed_notional', notional_per_slot: 10000, num_weeks: 4, playoff_teams: 4 } },
];
/** What this scenario exists to bring about; a run where one of these never came up is reported, not passed. */
export const MUST_MEET: Met[] = ['percent', 'hidden cents', 'tie', 'hidden percent', 'seed', 'cash', 'bye', 'playoff bye', 'bought mid-week', 'bought and sold in one week', 'season gain'];

export interface ScoringFacts {
  leagueId: string; leagueIds: string[]; weeks: number[]; weeksOf: Record<string, number[]>;
  steps: string[]; surprises: Surprise[]; actions: Map<string, { ok: number; refused: number }>; mustMeet: Met[];
}

export async function playScoring(w: World): Promise<ScoringFacts> {
  const facts: ScoringFacts = { leagueId: '', leagueIds: [], weeks: [], weeksOf: {}, steps: [], surprises: [], actions: new Map(), mustMeet: MUST_MEET };
  const say = (t: string) => { w.log.say(t); facts.steps.push(t); };
  let week = 0;
  const act = makeAct(facts, say, () => week);
  const rows = async <T>(sql: string, p: unknown[] = []) => (await w.sqlOwner.query<T>(sql, p)).rows;
  const call = (uid: string, fn: string, body: Record<string, unknown>) => () => w.as(uid).functions.invoke(fn, { body }) as PromiseLike<Reply>;
  const name = (uid: string) => PLAYERS.find((p) => p.id === uid)!.name;
  const [boss, two, three, four] = PLAYERS;

  // ── two leagues ─────────────────────────────────────────────────────────────────────────────
  clock.set('2027-01-03T13:30:00Z'); // Sunday 8:30 AM ET, before the first draft room opens
  await w.seedMarket('2026-12-01', '2027-06-30');
  for (const m of PLAYERS) await w.signUp(m.id, m.name);
  const made: Record<string, { id: string; invite_code: string }> = {};
  for (const k of KINDS) {
    const c = await w.as(boss.id).from('leagues').insert({
      name: `Sim ${k.name} ${w.opts.seed}`, commissioner_id: boss.id, invite_code: 'SIMXXX', num_participants: k.players, num_rounds: 3, ...k.row,
      allow_undraftable: false, league_type: 'matchup', duration_days: 30, draft_status: 'not_started', draft_date: k.draftAt,
    }).select().single();
    if (c.error || !c.data) throw new Error(`create ${k.name} refused: ${c.error?.message}`);
    made[k.key] = c.data as { id: string; invite_code: string };
    const seat = await w.as(boss.id).from('league_members').insert({ league_id: made[k.key].id, user_id: boss.id, role: 'commissioner' });
    if (seat.error) throw new Error(`commissioner seat refused: ${seat.error.message}`);
    for (const m of PLAYERS.slice(1, k.players)) {
      clock.set(clock.now() + 1_000); // who joined first is part of the ranking rule, so no two join at one instant
      await act('join', `${m.name} joins the ${k.name}`, 'ok', call(m.id, 'join-league', { code: made[k.key].invite_code }));
    }
    facts.leagueIds.push(made[k.key].id);
  }
  const odd = made.odd.id, even = made.even.id;
  facts.leagueId = odd;
  const leave = (uid: string, league: string) => call(uid, 'leave-league', { action: 'leave', league_id: league });

  // 9:20 AM ET: the odd league drafts in 40 minutes, the even one in 2 hours 40
  await w.scheduler.runUntil(Date.parse('2027-01-03T14:20:00Z'));
  await act('leave in the last hour', `${three.name} tries to leave the odd league 40 minutes before its draft`, 'refused', leave(three.id, odd));
  await act('leave before the draft', `${three.name} leaves the even league, more than an hour before its draft`, 'ok', leave(three.id, even));
  await act('join', `${three.name} joins the even league again`, 'ok', call(three.id, 'join-league', { code: made.even.invite_code }));

  for (const k of KINDS) {
    const id = made[k.key].id;
    await w.scheduler.runUntil(Date.parse(k.draftAt) + 30_000);
    await playDraft(w, id, PLAYERS.slice(0, k.players), '', say);
    const st = (await rows<{ s: string }>(`select draft_status s from leagues where id = $1`, [id]))[0].s;
    if (st !== 'completed') throw new Error(`the ${k.name}'s draft did not finish (status ${st})`);
    say(`${k.name}: draft over`);
  }
  w.phase = 'season';

  // ── what the scenario knows ─────────────────────────────────────────────────────────────────
  type Held = { symbol: string; qty: number };
  const held = async (league: string, uid: string) => (await rows<{ symbol: string; q: string }>(
    `select symbol, sum(q)::text q from (select symbol, quantity::numeric q from drafts where league_id = $1 and user_id::text = $2
       union all select symbol, case when action = 'sell' then -quantity::numeric else quantity::numeric end from trades where league_id = $1 and user_id::text = $2) x
     group by symbol having sum(q) > 0.000001 order by symbol`, [league, uid])).map((r): Held => ({ symbol: r.symbol, qty: Number(r.q) }));
  /** A stock nobody holds in either league, so its price is never one of the week's planned ones. */
  const free = async () => {
    const taken = new Set((await Promise.all(facts.leagueIds.flatMap((l) => PLAYERS.map((p) => held(l, p.id))))).flat().map((h) => h.symbol));
    return SYMBOLS.filter((s) => !taken.has(s))[(w.opts.seed * 7 + week) % 5];
  };
  type Pair = { t1: string; t2: string; s1: number | null; s2: number | null; pos: number | null };
  const games = (league: string, wk: number) => rows<Pair>(
    `select team1_user_id::text t1, team2_user_id::text t2, team1_seed s1, team2_seed s2, bracket_position pos from matchups
      where league_id = $1 and week_number = $2 and team1_user_id is not null and team2_user_id is not null order by bracket_position, team1_user_id`, [league, wk]);
  const trade = (kind: string, uid: string, league: string, body: Record<string, unknown>, label: string) =>
    act(kind, `${name(uid)} ${label}`, 'ok', call(uid, 'record-trade', { league_id: league, ...body }));

  /** This week's prices for some stocks: one price until 3 PM ET on Friday, then another to the close. Cents. */
  const price = (monday: number, plan: Array<[string, number, number]>) => {
    const regular = sessionBounds(etDate(monday + 12 * H)).open, turn = regular + 4 * D + 5.5 * H;
    const open = w.prices.hours === 'extended' ? w.prices.nextSession(monday - 2 * H).open : regular; // Sunday, 9 PM ET
    for (const [symbol, from, to] of plan) {
      w.prices.pin(symbol, open, turn, from / 100);
      w.prices.pin(symbol, turn, open + 7 * D, to / 100);
    }
  };
  /** The same opening price for all of a manager's stocks, and the first one moving by `move` cents. */
  const flat = (hs: Held[], open: number, move = 0): Array<[string, number, number]> => hs.map((h, i) => [h.symbol, open, open + (i === 0 ? move : 0)]);
  const nobodyShort = (...hs: Held[][]) => { if (hs.some((h) => h.length < 2)) throw new Error('scenario: a manager with a planned week holds too few stocks'); };

  let away = ''; // the manager who sells everything
  for (week = 1; week <= 7; week++) {
    const monday = WEEK1_MONDAY + (week - 1) * 7 * D;
    facts.weeks.push(week);
    for (const l of facts.leagueIds) if ((await games(l, week)).length) (facts.weeksOf[l] ??= []).push(week);
    say(`── week ${week} ──`);
    await w.scheduler.runUntil(monday - 2 * H); // Sunday evening: this week's games and holdings are known, no price of it is
    const g = await games(odd, week), e = await games(even, week);

    if (week === 1) {
      const a = await held(even, e[0].t1), b = await held(even, e[0].t2);
      nobodyShort(a, b);
      const m = levelCents(a, b);
      price(monday, [...a.map((h, i): [string, number, number] => [h.symbol, m.openA, m.openA + (m.a[i] ?? 0)]), ...b.map((h, i): [string, number, number] => [h.symbol, m.openB, m.openB + (m.b[i] ?? 0)])]);
      say(`even league: ${name(e[0].t1)} and ${name(e[0].t2)} will be level to the cent`);
    }
    if (week === 2) {
      const a = await held(odd, g[0].t1), b = await held(odd, g[0].t2);
      nobodyShort(a, b);
      price(monday, [...flat(a, 6000, 300), ...flat(b, 5000, 300)]);
      say(`odd league: ${name(g[0].t1)} and ${name(g[0].t2)} will be level on dollars, not on percent`);
    }
    if (week === 3) {
      const a = await held(odd, g[0].t1), b = await held(odd, g[0].t2);
      nobodyShort(a, b);
      // $3.00 on $150.00 and on $150.20: 2.0000% and 1.9973%, both shown as +2.00%
      const y = flat(b, 5000, 300);
      y[y.length - 1] = [y[y.length - 1][0], 5020, 5020];
      price(monday, [...flat(a, 5000, 300), ...y]);
      say(`odd league: ${name(g[0].t1)} and ${name(g[0].t2)} will be level on both figures as shown`);
      // Thursday, somebody outside that game who plays next week sells everything
      const next = (await games(odd, 4)).flatMap((x) => [x.t1, x.t2]);
      away = next.find((u) => ![g[0].t1, g[0].t2].includes(u))!;
    }
    if (week === 4) {
      const game = g.find((x) => [x.t1, x.t2].includes(away))!, rival = game.t1 === away ? game.t2 : game.t1;
      price(monday, flat(await held(odd, rival), 6000, -200));
      say(`odd league: ${name(away)} holds nothing, ${name(rival)} will lose money`);
    }
    if (week === 5) {
      // first game: the seed that is worse wins; second game: level on everything
      const plan: Array<[string, number, number]> = [];
      for (const x of e) {
        const a = await held(even, x.t1), b = await held(even, x.t2);
        nobodyShort(a, b);
        if (x.pos === 0) plan.push(...flat(a, 6000, x.s1! < x.s2! ? -200 : 200), ...flat(b, 6000, x.s1! < x.s2! ? 200 : -200));
        else plan.push(...flat(a, 6000), ...flat(b, 7000));
      }
      price(monday, plan);
      say('even league, semifinals: the lower seed will win the first, the second will be level');
    }
    if (week === 6) {
      const a = await held(even, e[0].t1), b = await held(even, e[0].t2);
      price(monday, [...flat(a, 6000), ...flat(b, 7000)]);
      say(`even league, final: seed ${e[0].s1} (${name(e[0].t1)}) and seed ${e[0].s2} (${name(e[0].t2)}) will be level`);
    }

    // Tuesday to Thursday, 11 AM ET: trades by managers whose game is not a planned one
    const day = (i: number) => w.scheduler.runUntil(monday + i * D + 16 * H);
    await day(1);
    if (week === 1) {
      const uid = g[0].t1, mine = await held(odd, uid);
      await trade('swap', uid, odd, { action: 'swap', symbol: await free(), sell_symbol: mine[0].symbol }, `swaps ${mine[0].symbol} in the odd league`);
      await act('leave mid-season', `${two.name} tries to leave the odd league`, 'refused', leave(two.id, odd));
      await act('commissioner leaves', `${boss.name} (commissioner) tries to leave the odd league`, 'refused', leave(boss.id, odd));
    }
    if (week === 2) {
      // sold on Tuesday, another bought on Wednesday and sold on Thursday, a third bought with that
      const uid = e[0].t1, mine = await held(even, uid);
      await trade('sell', uid, even, { action: 'sell', symbol: mine[0].symbol }, `sells ${mine[0].symbol} in the even league`);
      await day(2);
      const quick = await free();
      await trade('buy', uid, even, { action: 'buy', symbol: quick }, `buys ${quick}`);
      await day(3);
      await trade('sell', uid, even, { action: 'sell', symbol: quick }, `sells ${quick} again`);
      await trade('buy', uid, even, { action: 'buy', symbol: await free() }, 'buys another');
    }
    if (week === 3) {
      await day(3);
      for (const h of await held(odd, away)) await trade('sell', away, odd, { action: 'sell', symbol: h.symbol }, `sells ${h.symbol}, to hold nothing`);
    }
    if (week === 5) for (let i = 0; i < 3; i++) { const s = await free(); await trade('buy', away, odd, { action: 'buy', symbol: s }, `buys ${s}, back from holding nothing`); }
    if (week === 6) await act('leave in the playoffs', `${four.name} tries to leave the odd league during its playoffs`, 'refused', leave(four.id, odd));

    await w.scheduler.runUntil(monday + 5 * D + 17 * H); // Saturday: the week is over and scored
    say(`week ${week} closed`);
    if (week === 6) await after();
  }
  week = 0;
  for (const l of facts.leagueIds) {
    const st = (await rows<{ s: string }>(`select season_status s from leagues where id = $1`, [l]))[0].s;
    say(`${l === odd ? 'odd' : 'even'} league: season ${st}`);
  }
  return facts;

  /** The even league's season is over: who may leave, and who may run it back. */
  async function after() {
    const later = () => clock.set(clock.now() + 60_000); // each at its own time, so who was commissioner when is never in doubt
    await act('leave after the season', `${four.name} leaves the finished even league`, 'ok', leave(four.id, even));
    await act('commissioner leaves', `${boss.name} (commissioner) tries to leave the finished even league`, 'refused', leave(boss.id, even));
    later();
    await act('renew by member', `${two.name} (not the commissioner) tries to run it back`, 'refused', () => w.as(two.id).rpc('renew_league', { p_league_id: even }) as unknown as PromiseLike<Reply>);
    later();
    await act('hand over', `${boss.name} hands the even league to ${two.name}`, 'ok', call(boss.id, 'leave-league', { action: 'transfer', league_id: even, new_commissioner_id: two.id }));
    later();
    await act('leave after handing over', `${boss.name} leaves the even league`, 'ok', leave(boss.id, even));
    await act('renew by member', `${boss.name} (no longer the commissioner) tries to run it back`, 'refused', () => w.as(boss.id).rpc('renew_league', { p_league_id: even }) as unknown as PromiseLike<Reply>);
    await act('renew', `${two.name} runs it back`, 'ok', () => w.as(two.id).rpc('renew_league', { p_league_id: even }) as unknown as PromiseLike<Reply>);
  }
}

/**
 * Two managers' opening prices, and moves of their first two stocks, in whole cents a share, that give the
 * same dollars to the cent, with the first manager ahead by a fraction nobody sees and the second ahead on
 * percent as shown: a scorer that compared the hidden fraction would name the wrong winner. The first opens
 * with twice the second's money in stocks, whatever number of shares each of them holds.
 */
export function levelCents(a: Array<{ qty: number }>, b: Array<{ qty: number }>): { openA: number; openB: number; a: number[]; b: number[] } {
  const shares = (h: Array<{ qty: number }>) => h.reduce((n, x) => n + x.qty, 0);
  const openB = 6000, openA = Math.ceil(2 * openB * shares(b) / shares(a));
  const percent = (dollars: number, h: Array<{ qty: number }>, open: number) => shown(dollars / (shares(h) * open / 100) * 100);
  const sums = (h: Array<{ qty: number }>) => {
    const out: Array<{ exact: number; move: number[] }> = [];
    for (let i = 1; i <= 80; i++) for (let j = 1; j <= 80; j++) out.push({ exact: (h[0].qty * i + h[1].qty * j) / 100, move: [i, j] });
    return out;
  };
  // well inside the cent, so that no rounding of the shares moves either across its edge
  const safe = (x: number) => { const c = x * 100; return Math.abs(c - Math.round(c)) < 0.4; };
  const byCent = new Map<number, Array<{ exact: number; move: number[] }>>();
  for (const x of sums(b)) if (safe(x.exact)) { const c = Math.round(x.exact * 100); byCent.set(c, [...(byCent.get(c) ?? []), x]); }
  for (const x of sums(a)) {
    if (!safe(x.exact)) continue;
    const y = byCent.get(Math.round(x.exact * 100))?.find((z) => x.exact - z.exact > 0.001 && percent(z.exact, b, openB) > percent(x.exact, a, openA));
    if (y) return { openA, openB, a: x.move, b: y.move };
  }
  throw new Error('scenario: no moves leave these two level to the cent');
}

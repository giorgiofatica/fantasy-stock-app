/**
 * THE MINUTES AROUND 8:00 AND 9:00 PM (not a test): the 23-hour day (`--hours extended`) shuts at 8:00 PM and opens again
 * at 9:00 PM, Eastern time. Three weeks of one league, each step at the moment that is hardest to get right.
 *
 *  Week 1  Sunday     a sale at 8:59:30 PM is refused. A stock held at 9:00 PM is sold at 9:00:03, before its starting price
 *                     is saved, and another is bought at 9:00:10: the first is in the new week, the second a mid-week buy
 *          Monday     8:30 PM: nobody can trade, although the overnight quotes have begun. Claims are placed, put in order and
 *                     cancelled, and run at 9:00 PM. One waits for a price; its league trades on
 *          Tuesday    that one is moved at 8:00 PM, and runs at 9:00 PM like any other
 *          Thursday   a run of the claims job starts at 7:59:58 PM and has its prices at 8:00:01, when a fresh overnight
 *                     quote is there: it fills nothing
 *          Friday     the claim order's weekly reset cannot be saved, not at the weekend either: it comes next Friday at 4:15 PM
 *  Week 2  Sunday     a second league drafts from 8:45 PM on, across the opening
 *          Friday     that late reset changes the claim order while a claim waits. (A week that is SCORED that late breaks W3, so it is not
 *                     played: after Sunday morning no scoring job fires until Friday at 4:15 PM.)
 *  Week 3  Monday     a holiday: the week opens on Monday at 9:00 PM, with week 2 closed and scored before it
 */
import { clock } from './boot.ts';
import type { World } from './world.ts';
import { botKit, iso } from './bot_kit.ts';
import type { Reply, Surprise } from './scenario_season.ts';

export const EVENING_MANAGERS = [1, 2, 3, 4].map((i) => ({ id: `00000000-0000-4000-8000-00000000008${i}`, name: `mgr${i}` }));
const SEC = 1000, MIN = 60 * SEC, H = 60 * MIN, D = 24 * H;

export interface EveningFacts {
  leagueId: string; leagueIds: string[]; weeks: number[]; weeksOf: Record<string, number[]>; missing: string[]; steps: string[]; surprises: Surprise[]; actions: Map<string, { ok: number; refused: number }>;
}

export async function playEvening(w: World): Promise<EveningFacts> {
  if (w.prices.hours !== 'extended') throw new Error('the evening season is played on the 23-hour day: --hours extended');
  const facts: EveningFacts = { leagueId: '', leagueIds: [], weeks: [1, 2, 3], weeksOf: {}, missing: [], steps: [], surprises: [], actions: new Map() };
  let week = 1;
  const { say, act, expect, rows, call, create, draft, held, busy, free } = botKit(w, EVENING_MANAGERS, facts, () => week);
  w.prices.added.busy = 16; // every step needs stocks with a price at night

  clock.set('2027-01-03T13:30:00Z'); // Sunday 8:30 AM
  await w.seedMarket('2026-12-01', '2027-06-30');
  for (const m of EVENING_MANAGERS) await w.signUp(m.id, m.name);
  const main = await create('Sim Evening', Date.parse('2027-01-03T15:00:00Z')), L = main.id;
  facts.leagueId = L;
  await draft(main);

  const until = (t: number) => w.scheduler.runUntil(t), window = (day: string) => w.prices.added.window(day)!;
  let cast = [0, 1, 2, 3].map((i) => EVENING_MANAGERS[(w.opts.seed + i) % 4]);
  const who = (i: number) => cast[i], live = (s: string, t = clock.now()) => w.prices.added.live(s, t) !== null;
  const unpriced = (symbol: string, from: number, to: number) => w.prices.faults.push({ kind: 'unpriced', from, to, symbols: [symbol] });
  const claimsOf = (symbol: string) => rows<{ u: string; status: string; day: string }>(`select user_id::text u, status, run_date::text as day from claims where league_id = $1 and symbol = $2 order by user_id`, [L, symbol]);
  const states = async (symbol: string) => (await claimsOf(symbol)).map((c) => c.status).sort();
  let kept = ''; // the stock bought in the opening's first minute is not sold again
  /** A stock of this manager's that trades at night and pays for no claim. */
  const mine = async (m: { id: string }) => {
    const pledged = new Set((await rows<{ s: string }>(`select sell_symbol s from claims where league_id = $1 and status = 'pending'`, [L])).map((r) => r.s));
    return (await held(L, m.id)).filter((s) => busy(s) && !pledged.has(s) && s !== kept);
  };
  /** Whoever has the most such stocks takes part 0, the next part 3, then 1 and 2. */
  const parts = async () => {
    const has = (await Promise.all(cast.map(async (m) => ({ m, n: (await mine(m)).length })))).toSorted((a, b) => b.n - a.n).map((x) => x.m);
    cast = [has[0], has[2], has[3], has[1]];
  };
  const claim = async (i: number, symbol: string) => {
    const m = who(i), drop = (await mine(m))[0];
    if (!drop) throw new Error(`scenario: ${m.name} holds no stock that trades at night, so the claim on ${symbol} could not be filled`);
    await until(clock.now() + 2 * SEC);
    await act('claim', `${m.name} claims ${symbol}, dropping ${drop}`, 'ok', () => w.as(m.id).rpc('place_claim', { p_league_id: L, p_symbol: symbol, p_sell_symbol: drop }) as unknown as PromiseLike<Reply>);
    return { m, drop };
  };
  /** Busy stocks nobody holds or has ever claimed, in either league: one of them is without a price for days, and a league that holds it cannot close its week. */
  const open = async (n: number) => {
    const before = new Set((await rows<{ s: string }>(`select distinct symbol s from claims where league_id = $1`, [L])).map((r) => r.s));
    const all = await Promise.all(facts.leagueIds.map((l) => free(l))), list = all[0].filter((s) => busy(s) && !before.has(s) && all.every((x) => x.includes(s)));
    if (list.length < n) throw new Error(`scenario: fewer than ${n} busy stocks are free`);
    return list;
  };
  const order = async () => (await rows<{ u: string }>(`select user_id::text u from waiver_order where league_id = $1 order by position`, [L])).map((r) => r.u.slice(-1)).join('');
  /** How far a week has come. */
  const done = async (n: number) => (await rows(`select (select count(*) from week_snapshots where league_id = $1 and week_number = $2 and week_end_price is null)::int unclosed,
    (select count(*) from matchups where league_id = $1 and week_number = $2 and team1_user_id is not null and team2_user_id is not null and team1_gain is null)::int unscored`, [L, n]))[0];

  const later: Array<() => Promise<void>> = [];
  { // Sunday 8:59:30 to 9:00:10 PM
    const o = window('2027-01-04')[0], m = (await Promise.all([0, 1, 2, 3].map(async (i) => ({ m: who(i), has: await mine(who(i)) })))).toSorted((a, b) => b.has.length - a.has.length)[0]; // whoever has the most to spare
    if (!m.has.length) throw new Error('scenario: nobody holds a busy stock');
    const [x] = m.has, y = (await open(1))[0], send = (action: string, symbol: string) => call(m.m.id, 'record-trade', { action, league_id: L, symbol });
    await until(o - 30 * SEC);
    say('── Sunday, the opening ──');
    await act('sell while closed', `${m.m.name} tries to sell ${x} at 8:59:30 PM`, 'refused', send('sell', x));
    await until(o + 3 * SEC);
    expect(`no starting price of ${x} is saved yet`, 0, (await rows(`select 1 from week_snapshots where league_id = $1 and user_id = $2 and symbol = $3`, [L, m.m.id, x])).length);
    await act('sell', `${m.m.name} sells ${x} at 9:00:03 PM`, 'ok', send('sell', x));
    await until(o + 10 * SEC);
    await act('buy', `${m.m.name} buys ${y} at 9:00:10 PM`, 'ok', send('buy', y));
    kept = y;
    await until(o + 20 * H); // Monday 5:00 PM: every run that saves starting prices is over
    const row = (s: string) => rows<{ mid: boolean }>(`select entered_mid_week mid from week_snapshots where league_id = $1 and user_id = $2 and symbol = $3 and week_number = 1`, [L, m.m.id, s]);
    expect(`${x}, sold three seconds into the week, has its starting price`, [{ mid: false }], await row(x));
    later.push(async () => expect(`${y}, bought ten seconds into the week, counts once, as a mid-week buy`, [{ mid: true }], await row(y)));
  }
  { // Monday 8:30 PM to Tuesday 9:00 PM
    const [o, close] = window('2027-01-05'), next = window('2027-01-06')[0];
    await until(o - 30 * MIN);
    say('── Monday, the hour the market is shut ──');
    await parts();
    const [p, q, r, z] = await open(4), trader = who(3), has = (await mine(trader)).filter((s) => live(s)), target = (await free(L)).filter((s) => ![p, q, r, z].includes(s) && live(s));
    if (!has.length || !target.length) facts.missing.push('two stocks with a fresh overnight quote at 8:30 PM');
    else await act('swap while closed', `${trader.name} tries to swap ${has[0]} for ${target[0]} at 8:30 PM; both have a fresh overnight quote`, 'refused', call(trader.id, 'record-trade', { action: 'swap', league_id: L, symbol: target[0], sell_symbol: has[0] }));
    unpriced(z, o - 10 * MIN, next - 30 * MIN);
    const { m: a } = await claim(0, p);
    await claim(0, q);
    await act('claim order', `${a.name} puts ${q} ahead of ${p}`, 'ok', () => w.as(a.id).rpc('set_claim_order', { p_league_id: L, p_symbols: [q, p] }) as unknown as PromiseLike<Reply>);
    const { m: b } = await claim(1, r);
    await act('cancel claim', `${b.name} cancels the claim on ${r}`, 'ok', () => w.as(b.id).rpc('cancel_claim', { p_league_id: L, p_symbol: r }) as unknown as PromiseLike<Reply>);
    await claim(1, z);
    await claim(2, z);
    await until(o - SEC);
    expect('at 8:59:59 PM every claim still waits', [['pending'], ['pending'], ['cancelled'], ['pending', 'pending']], await Promise.all([p, q, r, z].map(states)));
    await until(o + 90 * SEC);
    expect('at 9:01:30 PM the claims of the evening are filled, and those on the stock with no price wait', [['won'], ['won'], ['cancelled'], ['pending', 'pending']], await Promise.all([p, q, r, z].map(states)));
    const now = (await mine(trader)).find((s) => live(s)), then = (await open(1)).find((s) => s !== z && live(s));
    if (!now || !then) facts.missing.push('a live trade while a claim of the league waits');
    else await act('swap', `${trader.name} swaps ${now} for ${then} while the claims on ${z} wait`, 'ok', call(trader.id, 'record-trade', { action: 'swap', league_id: L, symbol: then, sell_symbol: now }));
    await until(close + 5 * MIN);
    expect(`at 8:05 PM on Tuesday the claims on ${z} have moved to the next opening`, ['pending 2027-01-06', 'pending 2027-01-06'], (await claimsOf(z)).map((c) => `${c.status} ${c.day}`));
    await until(next - SEC);
    const line = await order(), asked = (await claimsOf(z)).map((c) => c.u);
    await until(next + 90 * SEC);
    const got = (await claimsOf(z)).find((c) => c.status === 'won')?.u.slice(-1);
    expect('that opening gives it to the first in the order of that moment', [...line].find((x) => asked.some((u) => u.endsWith(x))), got);
  }
  { // Thursday 7:59:58 PM
    const [o, close] = window('2027-01-07');
    await until(o - 20 * MIN);
    say('── Thursday, a run that starts two seconds before the close ──');
    await parts();
    const v = (await open(1)).find((s) => live(s, close + SEC));
    if (!v) throw new Error('scenario: no busy stock is quoted at 8:00:01 PM');
    unpriced(v, o - 10 * MIN, close - MIN);
    await claim(0, v);
    await until(close - 2 * SEC);
    expect(`at 7:59:58 PM the claim on ${v} waits`, ['pending'], await states(v));
    const slow = w.prices.slow = { from: close - 2 * SEC, to: close, ms: 3 * SEC, hits: 0 };
    await w.scheduler.fire('claims_run');
    w.prices.slow = null;
    if (!slow.hits || clock.now() < close || !live(v)) facts.missing.push('a run of the claims job that had a fresh price after the close');
    say(`the run was over at ${iso(clock.now()).slice(11, 19)} UTC`);
    expect('it filled nothing', ['pending'], await states(v));
    await until(close + H + 90 * SEC);
    expect('the next opening fills the claim', ['won'], await states(v));
  }
  // Friday: the claim order's weekly reset cannot be saved until Sunday noon
  const shut = window('2027-01-08')[1], noReset = { from: shut, to: shut + 40 * H, method: 'POST', match: /\/rpc\/reset_due_waiver_orders/, hits: 0 };
  w.dbFaults.push(noReset);
  await until(shut + 40 * H);
  say('── the weekend: the claim order could not be reset ──');
  say('only the request that resets the order fails (reset_due_waiver_orders); the week is closed and scored on time, as the next line shows');
  for (const f of later) await f();
  if (!noReset.hits) facts.missing.push('a claim order that could not be reset');
  expect('week 1 is closed and scored', { unclosed: 0, unscored: 0 }, await done(1));
  week = 2;
  const second = await create('Sim Crossing', window('2027-01-11')[0] - 15 * MIN, 5);
  { // Sunday 8:45 PM: a draft across the opening
    const o = window('2027-01-11')[0];
    await draft(second, o + 5 * SEC); // everybody comes late: the app picks until then
    const picks = (await rows<{ at: Date | string }>(`select created_at at from drafts where league_id = $1`, [second.id])).map((r) => new Date(r.at).getTime());
    say(`${picks.filter((t) => t < o).length} picks before 9:00 PM and ${picks.filter((t) => t >= o).length} after`);
    if (!picks.some((t) => t < o) || !picks.some((t) => t >= o)) facts.missing.push('a draft with picks on both sides of the opening');
    const first = (await rows<{ a: Date | string; b: Date | string }>(`select distinct week_start a, week_end b from matchups where league_id = $1 and week_number = 1`, [second.id]))[0];
    say(`its first week runs from ${iso(new Date(first.a).getTime())} to ${iso(new Date(first.b).getTime())}`);
  }
  { // Friday 4:15 PM: week 1's reset of the claim order, while a claim waits
    const [o, close] = window('2027-01-15'), next = window('2027-01-19')[0];
    await until(o - 20 * MIN);
    say('── Friday, a late reset while a claim waits ──');
    await parts();
    const u = (await open(1))[0];
    unpriced(u, o - 10 * MIN, next - 30 * MIN);
    await claim(0, u);
    await claim(3, u);
    await until(close - 4 * H); // 4:00 PM
    const before = await order();
    await until(close - 3.5 * H);
    expect('the claims still wait', ['pending', 'pending'], await states(u));
    say(`the claim order was ${before} at 4:00 PM and is ${await order()} at 4:30 PM`);
    if (await order() === before) facts.missing.push('a claim order that changed while a claim waited');
    // Monday is a holiday: the next opening is on Monday at 9:00 PM
    await until(next - 10 * MIN);
    expect('week 2 is closed and scored before the next opening', { unclosed: 0, unscored: 0 }, await done(2));
    const sum = (await rows<{ n: number }>(`select sum(wins + losses + ties)::int n from league_standings where league_id = $1`, [L]))[0].n;
    expect('the standings have both weeks', 8, sum);
    const line = await order(), asked = (await claimsOf(u)).map((c) => c.u);
    await until(next + 90 * SEC);
    expect('that opening goes by the order of that moment', [...line].find((x) => asked.some((id) => id.endsWith(x))), (await claimsOf(u)).find((c) => c.status === 'won')?.u.slice(-1));
  }
  week = 3;
  {
    const g = (await rows<{ a: Date | string; b: Date | string }>(`select distinct week_start a, week_end b from matchups where league_id = $1 and week_number = 1`, [second.id]))[0];
    say(`Sim Crossing's first week ran from ${iso(new Date(g.a).getTime())} to ${iso(new Date(g.b).getTime())}`);
  }
  await until(Date.parse('2027-01-24T17:00:00Z')); // Sunday noon: week 3 is over and scored
  for (const l of facts.leagueIds) facts.weeksOf[l] = (await rows<{ n: number }>(`select distinct week_number n from matchups where league_id = $1 and week_end < $2 order by 1`, [l, iso(clock.now())])).map((r) => r.n);
  return facts;
}

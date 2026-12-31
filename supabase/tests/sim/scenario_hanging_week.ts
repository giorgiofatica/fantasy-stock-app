/**
 * ONE WEEK IN WHICH PRICES HANG (not a test): the supplier takes a request and never answers. `LEAGUES` leagues
 * of the same four managers, equal stakes, and one that drafts while prices hang. Every request waits out its own limit, the
 * jobs overlap, and the server stops a run that lives too long (hanging.ts: SERVER_CUT_MS, an assumption).
 *   Sunday     a draft: a manager is up while prices hang and is refused; the next one never shows up, and their turn waits for
 *              prices while sweep after sweep comes by;
 *   Monday     prices hang over the opening and the first retry: every league gets Monday's opening prices all the same;
 *   Wednesday  a manager's trade: refused while prices hang, taken once they are back; another's sale the same;
 *   Friday     prices hang from before the close until after the third and last retry: the evening jobs repair it.
 */
import { clock } from './boot.ts';
import type { World } from './world.ts';
import { playDraft } from './scenario_one_league.ts';
import { makeAct, type Reply, type Surprise } from './scenario_season.ts';
import { bookOf, TRADERS } from './scenario_trading.ts';
import { deadlineOf, orderOf, pickerAt, readDraft } from './draft_checks.ts';
import { manyLeagues, MON } from './scenario_hanging.ts';

const MIN = 60_000, WED = '2027-01-06T16:00:00Z', FRI = '2027-01-08';
/** Enough that a run asking for each league in turn, 10 seconds each, would outlive the server's limit. */
export const LEAGUES = 16;

export interface HangingFacts {
  leagueId: string; leagueIds: string[]; weeks: number[]; steps: string[]; surprises: Surprise[];
  actions: Map<string, { ok: number; refused: number }>; missing: string[];
}

interface Kit {
  say: (t: string) => void; act: ReturnType<typeof makeAct>; need: (what: string, met: boolean) => void;
  ask: (m: { id: string }, fn: string, body: Record<string, unknown>) => () => Promise<Reply>;
}
/**
 * The first two turns of a draft that has just started. Turn 1: the manager is there, and gets no price; their clock runs out too.
 * Turn 2: the manager is away and left a queue of three stocks. Prices come back `one` and `two` ms after each clock has run out.
 */
export async function hangingDraft(w: World, league: string, { say, act, need, ask }: Kit, one: number, two: number) {
  const h = w.hanging!, until = (t: number) => w.scheduler.runUntil(t), from = h.runs.length;
  let b = await readDraft(w, league);
  const order = orderOf(b), who = (n: number) => TRADERS.find((m) => m.id === pickerAt(order, n))!, seed = w.opts.seed;
  const first = who(1), away = who(2), all = [...b.stocks.keys()].sort(), wish = all[seed % 20];
  // the smallest companies: never what the auto-pick takes for want of a queue
  const queue = all.sort((x, y) => (b.stocks.get(x)!.cap ?? 0) - (b.stocks.get(y)!.cap ?? 0)).slice(0, 3);
  await act('save a draft queue', `${away.name} saves a queue: ${queue.join(', ')}`, 'ok', () => w.as(away.id).rpc('set_draft_queue', { p_league_id: league, p_symbols: queue }) as unknown as PromiseLike<Reply>);
  const filled = async (n: number, end: number, back: number) => {
    await until(back);
    for (let i = 0; i < 90 && (b = await readDraft(w, league)).picks.length < n; i++) await until(clock.now() + 1_000);
    const p = b.picks[n - 1];
    if (!p) throw new Error(`pick ${n} was never made`);
    say(`pick ${n}: ${who(n).name}'s clock ran out, prices came back ${(back - end) / 1000} s later, and ${p.symbol} was picked ${(p.at - back) / 1000} s after that (${p.source})`);
    need(`turn ${n} missed while prices hang`, p.at >= back && p.source.startsWith('auto_'));
  };
  const end1 = deadlineOf(b, 1);
  w.hangs(clock.now(), end1 + one);
  await act('pick while prices hang', `${first.name} picks ${wish} while prices hang`, 'refused', ask(first, 'validate-and-record-pick', { league_id: league, action: 'pick', symbol: wish }));
  await filled(1, end1, end1 + one);
  const end2 = deadlineOf(b, 2);
  w.hangs(end2 - 3_000, end2 + two);
  await filled(2, end2, end2 + two);
  const sweeps = h.runs.slice(from).filter((r) => r.fn === 'draft-autopick-sweep');
  need('a sweep that hung while others came by', sweeps.some((a) => a.hung > 0 && sweeps.some((x) => x !== a && x.at > a.at && x.at < (a.ended ?? Infinity))));
}

/**
 * `noOpens`: prices hang from the week's open until Tuesday's last retry, so leagues are left without opening prices. With an even seed they
 * hang past Wednesday's repair run too, and two managers trade before Thursday's saves what everybody held at the open.
 */
export async function playHanging(w: World, noOpens = false): Promise<HangingFacts> {
  const facts: HangingFacts = { leagueId: '', leagueIds: [], weeks: noOpens ? [1, 2] : [1], steps: [], surprises: [], actions: new Map(), missing: [] };
  const say = (t: string) => { w.log.say(t); facts.steps.push(t); };
  const act = makeAct(facts, say, () => (w.phase === 'draft' ? 0 : 1));
  const one = async (sql: string, p: unknown[] = []) => (await w.sqlOwner.query<{ n: number }>(sql, p)).rows[0].n;
  const need = (what: string, met: boolean) => { if (met) say(`came up: ${what}`); else facts.missing.push(what); };
  const none = { data: null, error: { message: 'the server stopped it' } } as unknown as Reply;
  /** A manager's request. The app always has to answer it itself: one the server stopped is no refusal, whatever the play expected. */
  const ask = (m: { id: string }, fn: string, body: Record<string, unknown>) => async () => {
    const at = clock.now(), r = await w.asks(fn, () => w.as(m.id).functions.invoke(fn, { body }) as PromiseLike<Reply>);
    if (r === null) facts.surprises.push({ what: `A manager's request (${fn}) was never answered: the server stopped it.`, expected: 'an answer, yes or no', found: `none after ${(clock.now() - at) / 1000} s`, at });
    return r ?? none;
  };
  const until = (t: number) => w.scheduler.runUntil(t);

  const ids = await manyLeagues(w, LEAGUES, say, true), last = ids.at(-1)!;
  facts.leagueIds = ids;
  facts.leagueId = ids[0];
  const h = w.letHang();
  /** What the runs of a job did since the `from`th. */
  const runs = (fn: string, from: number) => h.runs.slice(from).filter((r) => r.fn === fn);

  // ── Sunday: the last league drafts, and prices hang from its first turn on ─────────────────
  await hangingDraft(w, last, { say, act, need, ask }, 22_500, 31_500 + (w.opts.seed % 10) * 1_000);
  await playDraft(w, last, TRADERS, '', say);
  w.phase = 'season';
  if (await one(`select count(*)::int n from leagues where draft_status = 'completed'`) !== ids.length) throw new Error('the draft did not finish');

  // ── Monday: from a minute before the open until after the first retry ──────────────────────
  {
    const open = w.prices.regular(MON).open, from = h.runs.length;
    // on the 23-hour day the week opens the evening before, and one run asks for all the leagues at once: there prices hang past the last retry
    const long = w.prices.hours === 'extended';
    w.hangs((long ? Date.parse('2027-01-04T02:00:00Z') : open) - MIN, open + (!noOpens ? 12 * MIN : w.opts.seed % 2 === 0 ? 49 * 60 * MIN : 24 * 60 * MIN + (long ? 52 * MIN : 47 * MIN + 40_000)));
    await until(open + (noOpens ? 26 * 60 * MIN : 40 * MIN));
    const starts = runs('snapshot-week-start', from);
    need('two week-start runs that hung', starts.filter((r) => r.hung > 0).length >= 2);
    const have = await one('select count(distinct league_id)::int n from week_snapshots where week_number = 1');
    if (noOpens) need('leagues without opening prices', have < ids.length);
    say(`opening prices of ${have} of ${ids.length} leagues are saved by ${new Date(clock.now()).toISOString()}`);
  }

  // ── Wednesday 11:00 AM ET: two managers trade while prices hang, and once more after ────────
  await until(Date.parse(WED));
  if (noOpens && w.opts.seed % 2 === 0) need('no repair before the trades', await one('select count(distinct league_id)::int n from week_snapshots where week_number = 1') === 0);
  {
    const [a, b] = TRADERS, x = await bookOf(w, ids[0]);
    const swap = { league_id: ids[0], action: 'swap', symbol: x.free[w.opts.seed % x.free.length], sell_symbol: x.of(a.id).stocks[0] };
    const sale = { league_id: ids[1], action: 'sell', symbol: (await bookOf(w, ids[1])).of(b.id).stocks[0] };
    w.hangs(clock.now(), clock.now() + 2 * MIN);
    await act('swap while prices hang', `${a.name} swaps ${swap.sell_symbol} for ${swap.symbol} while prices hang`, 'refused', ask(a, 'record-trade', swap));
    await act('sell while prices hang', `${b.name} sells ${sale.symbol} while prices hang`, 'refused', ask(b, 'record-trade', sale));
    need('trades that waited for a price', runs('record-trade', 0).filter((r) => r.hung > 0).length === 2);
    await until(Date.parse(WED) + 3 * MIN);
    await act('swap', `${a.name} asks for the same swap again`, 'ok', ask(a, 'record-trade', swap));
    await act('sell', `${b.name} asks for the same sale again`, 'ok', ask(b, 'record-trade', sale));
  }

  // ── Friday: from a minute before the close until every retry is used up ─────────────────────
  {
    const long = w.prices.hours === 'extended', close = long ? Date.parse('2027-01-09T01:00:00Z') : w.prices.regular(FRI).close; // 8 PM ET there
    await until(close - 5 * MIN);
    const from = h.runs.length;
    if (!noOpens) w.hangs(close - MIN, close + (long ? 50 : 30) * MIN);
    await until(close + 90 * MIN);
    const ends = runs('snapshot-week-end', from), saved = () => one('select count(*)::int n from week_snapshots where week_number = 1 and week_end_price is not null');
    if (!noOpens) need('three week-end runs that hung', ends.length >= 3 && ends.every((r) => r.hung > 0));
    if (!noOpens) need('no closing price while they hang', await saved() === 0);
    await until(close + (long ? 18 : 12) * 60 * MIN);
    say(`${await saved()} closing prices are saved, and ${await one('select count(*)::int n from matchups where week_number = 1 and team1_gain is not null')} games scored, by ${new Date(clock.now()).toISOString()}`);
  }
  if (noOpens) { // two weeks more: do the weeks after it go on?
    for (const day of ['2027-01-12T05:00:00Z', '2027-01-16T05:00:00Z', '2027-01-19T05:00:00Z', '2027-01-23T05:00:00Z']) {
      await until(Date.parse(day));
      const { rows } = await w.sqlOwner.query<{ week_number: number; done: number; n: number }>(`select week_number, count(team1_gain)::int done, count(*)::int n from matchups where week_number <= 3 group by 1 order by 1`);
      say(`by ${day}: ${rows.map((r) => `week ${r.week_number}: ${r.done} of ${r.n} games scored`).join(', ')}`);
    }
  }
  for (const fn of new Set(h.runs.map((r) => r.fn))) {
    const xs = h.runs.filter((r) => r.fn === fn);
    say(`${fn}: ${xs.length} runs, ${xs.filter((r) => r.hung).length} of them waited for a price, the longest ${Math.max(...xs.map((r) => ((r.ended ?? clock.now()) - r.at) / 1000))} s, ${xs.filter((r) => r.cut).length} stopped by the server`);
  }
  const open = [...new Set(h.runs.flatMap((r) => r.unlimited.map((x) => `${r.fn} ${x}`)))];
  if (open.length) facts.surprises.push({ what: 'A price request has no limit of its own.', expected: 'every request ends by itself', found: open.join(', '), at: clock.now() });
  return facts;
}

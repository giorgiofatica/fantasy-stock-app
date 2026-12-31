/**
 * WHAT BREAKS WHILE NOBODY IS AWAKE (not a test): one league on the 23-hour day (`--hours extended`), two weeks in which
 * something fails on most evenings, each with claims waiting for the 9:00 PM opening. Times are Eastern.
 *
 *  Week 1  Sunday     all three claims jobs stand still from 8:50 to 9:10 PM: the first run after that fills the claims
 *          Monday     every price request fails from 8:58 to 9:12 PM, across the opening
 *          Tuesday    the overnight quotes are refused from 11:00 PM to midnight, while a claim waits for one
 *          Wednesday  the supplier leaves one claimed stock out of every answer until midnight; another claim fills at 9:00
 *          Friday     the price history fails from 8:20 to 8:40 PM, over the week's closing runs
 *  Week 2  Sunday     `claims_run` alone stands still until Monday 8:00 PM: 15 minutes after the opening `claims_run_check`
 *                     finds the league late and calls the claims function itself. A claim with no price at that minute is
 *                     tried again every 5 minutes, because the same check sees that nobody tries it
 *          Monday     no request reaches the claims function until Tuesday 8:00 PM: every claim is moved to the next
 *                     opening, none ends, and that opening fills them
 *
 * Whether an outcome is RIGHT is claim_checks.ts's and job_checks.ts's business. Here is only when a claim must have ended.
 */
import { clock } from './boot.ts';
import type { World } from './world.ts';
import { botKit, iso } from './bot_kit.ts';
import type { Reply, Surprise } from './scenario_season.ts';

export const NIGHT_MANAGERS = [1, 2, 3, 4].map((i) => ({ id: `00000000-0000-4000-8000-00000000007${i}`, name: `mgr${i}` }));
const MIN = 60_000, H = 60 * MIN, D = 24 * H;
const CLAIM_JOBS = ['claims_run', 'claims_run_check', 'claims_move_unrun'];

export interface NightFacts {
  leagueId: string; leagueIds: string[]; weeks: number[]; missing: string[]; steps: string[]; surprises: Surprise[]; actions: Map<string, { ok: number; refused: number }>;
}

export async function playNight(w: World): Promise<NightFacts> {
  if (w.prices.hours !== 'extended') throw new Error('the night season is played on the 23-hour day: --hours extended');
  const facts: NightFacts = { leagueId: '', leagueIds: [], weeks: [1, 2], missing: [], steps: [], surprises: [], actions: new Map() };
  let week = 1;
  const { say, act, expect, rows, call, create, draft, held, free } = botKit(w, NIGHT_MANAGERS, facts, () => week);
  // every evening needs four stocks with a price at the opening
  w.prices.added.busy = 13;

  clock.set('2027-01-03T13:30:00Z'); // Sunday 8:30 AM
  await w.seedMarket('2026-12-01', '2027-06-30');
  for (const m of NIGHT_MANAGERS) await w.signUp(m.id, m.name);
  const league = await create('Sim Night', Date.parse('2027-01-03T15:00:00Z'));
  facts.leagueId = league.id;
  await draft(league);

  const until = (t: number) => w.scheduler.runUntil(t);
  const claims = () => rows<{ u: string; symbol: string; status: string; day: string }>(`select user_id::text u, symbol, status, run_date::text as day from claims where league_id = $1 order by placed_at`, [league.id]);
  interface Asked { u: string; symbol: string }
  /** Two managers claim one stock, and a third another: all with a price at the opening and for a while after it, unless `hush` says when the third's gets one. */
  const evening = async (day: string, name: string, hush?: number): Promise<{ open: number; both: Asked[]; other: Asked }> => {
    const open = w.prices.added.window(day)![0];
    await until(open - 30 * MIN); // 8:30 PM: the market is shut until 9:00
    say(`── ${name} ──`);
    const quoted = (s: string) => Array.from({ length: 25 }, (_, i) => open + i * MIN).every((t) => w.prices.live(s, t));
    const list = (await free(league.id)).filter(quoted), who: Array<{ m: typeof NIGHT_MANAGERS[number]; drop: string }> = [];
    for (let i = 0; i < 4 && who.length < 3; i++) {
      const m = NIGHT_MANAGERS[(w.opts.seed + week + new Date(day).getUTCDay() + i) % 4], drop = (await held(league.id, m.id)).find(quoted);
      if (drop) who.push({ m, drop });
    }
    if (list.length < 2 || who.length < 3) throw new Error(`scenario: too few stocks with a price at the opening of ${day}`);
    if (hush) w.prices.faults.push({ kind: 'unpriced', from: open, to: open + hush * MIN, symbols: [list[1]] });
    const claim = async (x: typeof who[number], symbol: string): Promise<Asked> => {
      await until(clock.now() + 3_000);
      await act('claim', `${x.m.name} claims ${symbol}, dropping ${x.drop}`, 'ok', () => w.as(x.m.id).rpc('place_claim', { p_league_id: league.id, p_symbol: symbol, p_sell_symbol: x.drop }) as unknown as PromiseLike<Reply>);
      return { u: x.m.id, symbol };
    };
    return { open, both: [await claim(who[0], list[0]), await claim(who[1], list[0])], other: await claim(who[2], list[1]) };
  };
  /** The claims ended, at the earliest `from` and at the latest `to` minutes after the opening, and somebody got each stock. */
  const settled = async (what: string, open: number, asked: Asked[], from: number, to: number) => {
    const ends = await rows<{ u: string; symbol: string; status: string; at: Date | string }>(`select now->>'user_id' u, now->>'symbol' symbol, now->>'status' status, at from sim_audit_claims
      where kind = 'claim' and league_id = $1 and now->>'status' in ('won', 'lost', 'failed') and was->>'status' = 'pending' and at >= $2 order by id`, [league.id, iso(open - H)]);
    const mine = asked.map((a) => ends.find((e) => e.u === a.u && e.symbol === a.symbol)), minutes = mine.map((e) => (e ? Math.floor((new Date(e.at).getTime() - open) / MIN) : null));
    say(`${what}: ${mine.map((e, i) => (e ? `${asked[i].symbol} ${e.status} after ${minutes[i]} minutes` : `${asked[i].symbol} still waits`)).join(', ')}`);
    expect(`${what}: ended ${from === to ? `${from}` : `${from} to ${to}`} minutes after the opening`, asked.map(() => true), minutes.map((x) => x !== null && x >= from && x <= to));
    expect(`${what}: somebody got the stock`, true, mine.some((e) => e?.status === 'won'));
  };
  const waits = async (what: string, asked: Asked[], day?: string) => {
    const all = await claims();
    expect(what, asked.map((a) => `${a.symbol} pending${day ? ` ${day}` : ''}`), asked.map((a) => { const c = all.findLast((x) => x.u === a.u && x.symbol === a.symbol)!; return `${c.symbol} ${c.status}${day ? ` ${c.day}` : ''}`; }));
  };
  const row = async () => (await rows<{ status: string; m: string | null }>(`select status, error_message m from cron_job_status where job_name = 'claims-run' and run_date = $1`, [iso(clock.now()).slice(0, 10)]))[0];
  /** A first run ten minutes or more after the opening says that it was late, and is no success (Rules, the push for a claim that fills later). */
  const saidLate = async (what: string) => {
    const s = await row();
    expect(`${what}: the run says it was late`, ['failed', true], [s?.status, /; late 1 /.test(s?.m ?? '')]);
  };
  const late = async (day: string) => (await rows<{ worked: boolean | null }>(`select worked from repair_log where kind = 'claims_run_late' and league_id = $1 and trading_day = $2`, [league.id, day])).map((r) => r.worked);
  const stop = (what: { job?: string; fn?: string }, from: number, to: number) => { const s = { ...what, from, to, hits: 0 }; w.scheduler.stops.push(s); return s; };
  const hit = (what: string, n: number) => { if (!n) facts.missing.push(what); };
  const broken = (from: number, to: number) => w.prices.broken.filter((b) => b.at >= from && b.at < to).length;
  const opens = (day: string) => w.prices.added.window(day)![0];

  { // Sunday: nothing of the claims runs from 8:50 to 9:10 PM
    const o = opens('2027-01-04'), stops = CLAIM_JOBS.map((job) => stop({ job }, o - 10 * MIN, o + 10 * MIN));
    const e = await evening('2027-01-04', 'Sunday: the claims jobs stand still from 8:50 to 9:10 PM');
    await until(o + 9.5 * MIN);
    await waits('at 9:09 PM every claim still waits', [...e.both, e.other]);
    await until(o + 15 * MIN);
    await settled('the jobs back', o, [...e.both, e.other], 10, 11);
    await saidLate('the jobs back');
    hit('a claims job that did not fire', stops[0].hits);
  }
  { // Monday: every price request fails from 8:58 to 9:12 PM
    const o = opens('2027-01-05');
    w.prices.faults.push({ kind: 'timeout', from: o - 2 * MIN, to: o + 12 * MIN });
    const e = await evening('2027-01-05', 'Monday: every price request fails from 8:58 to 9:12 PM');
    await until(o + 11.5 * MIN);
    await waits('at 9:11 PM every claim still waits', [...e.both, e.other]);
    expect('the job calls it no success while no price can be read', 'failed', (await row())?.status); // (its opening run came on time, so nothing is late)
    await until(o + 20 * MIN);
    await settled('the prices back', o, [...e.both, e.other], 12, 13);
    hit('an opening whose prices could not be read', broken(o, o + 12 * MIN));
  }
  { // Tuesday: the overnight quotes are refused from 11 PM to midnight, while a claim waits for one that would have come at 11:10
    const o = opens('2027-01-06');
    w.prices.faults.push({ kind: 'refuse', from: o + 2 * H, to: o + 3 * H, match: /quotes\/latest/ });
    const e = await evening('2027-01-06', 'Tuesday: the overnight quotes are refused from 11 PM to midnight', 130);
    await until(o + 5 * MIN);
    await settled('the stock with a price', o, e.both, 0, 1);
    await until(o + 3 * H - MIN / 2);
    await waits('at 11:59 PM the other claim still waits', [e.other]);
    const back = Array.from({ length: 7 * 60 }, (_, i) => o + 3 * H + i * MIN).find((t) => w.prices.live(e.other.symbol, t));
    if (back === undefined) throw new Error('scenario: the claimed stock has no live price after midnight');
    await until(back + 5 * MIN);
    await settled('the quotes back', o, [e.other], (back - o) / MIN, (back - o) / MIN + 1);
    hit('an overnight quote that was refused while a claim waited', broken(o + 2 * H, o + 3 * H));
  }
  { // Wednesday: one stock is left out of every answer until midnight
    const e = await evening('2027-01-07', 'Wednesday: the supplier leaves one claimed stock out until midnight'), o = e.open;
    w.prices.faults.push({ kind: 'left_out', from: o - 5 * MIN, to: o + 3 * H, symbols: [e.other.symbol] });
    await until(o + 5 * MIN);
    await settled('the stock beside it', o, e.both, 0, 1);
    await until(o + 3 * H - MIN / 2);
    await waits('at 11:59 PM the claim on it still waits', [e.other]);
    const back = Array.from({ length: 7 * 60 }, (_, i) => o + 3 * H + i * MIN).find((t) => w.prices.live(e.other.symbol, t))!;
    await until(back + 5 * MIN);
    await settled('the stock back', o, [e.other], (back - o) / MIN, (back - o) / MIN + 1);
  }
  { // Friday: the history the closing prices come from fails from 8:20 to 8:40 PM
    const close = w.prices.added.window('2027-01-08')![1];
    w.prices.faults.push({ kind: 'refuse', from: close + 20 * MIN, to: close + 40 * MIN, match: /\/bars$/ });
    await until(close + 40 * MIN);
    say('── Friday: the price history fails from 8:20 to 8:40 PM ──');
    hit('a closing run whose prices could not be read', broken(close + 20 * MIN, close + 40 * MIN));
    await until(opens('2027-01-11') - 40 * MIN);
    const left = await rows<{ n: number }>(`select (select count(*) from week_snapshots where league_id = $1 and week_number = 1 and week_end_price is null)::int + (select count(*) from matchups where league_id = $1 and week_number = 1 and team1_gain is null)::int n`, [league.id]);
    expect('week 1 is closed and scored before Sunday 9:00 PM', 0, left[0].n);
  }
  week = 2;
  { // Sunday: claims_run alone stands still for the whole window
    const o = opens('2027-01-11'), shut = w.prices.added.window('2027-01-11')![1], s = stop({ job: 'claims_run' }, o - 10 * MIN, shut);
    const e = await evening('2027-01-11', 'Sunday: the claims job stands still until Monday 8:00 PM, its check does not', 130);
    await until(o + 14.5 * MIN);
    await waits('at 9:14 PM every claim still waits', [...e.both, e.other]);
    await until(o + 25 * MIN);
    await settled('called by the late-run check', o, e.both, 15, 16);
    await saidLate('called by the late-run check');
    expect('the late run is on record, and the repair worked', [true], await late('2027-01-11'));
    hit('a claims job that did not fire for a whole window', s.hits);
    // The third claim has no price until 11:10 PM. Nobody tries it while its job stands still, so the check calls the function for it every 5 minutes.
    const back = Array.from({ length: 7 * 60 }, (_, i) => o + (130 + i) * MIN).find((t) => w.prices.live(e.other.symbol, t))!;
    await until(back - MIN / 2);
    await waits('until its stock has a price, the third claim waits', [e.other], '2027-01-11');
    await until(back + 12 * MIN);
    await settled('called by the check for claims nobody tries', o, [e.other], (back - o) / MIN, (back - o) / MIN + 5);
    const stale = (await rows<{ worked: boolean | null; posts: number | null }>(`select worked, (detail->>'posts')::int posts from repair_log where league_id = $1 and kind = 'claims_wait_stale' and trading_day = '2027-01-11'`, [league.id]))[0];
    say(`the check called the claims function ${stale?.posts ?? 0} times for it`);
    expect('that nobody tried it is on record, and the repair worked', [true, true], [stale?.worked ?? null, (stale?.posts ?? 0) > 0]);
  }
  { // Monday: the claims function cannot be reached for the whole window
    const o = opens('2027-01-12'), shut = w.prices.added.window('2027-01-12')![1], s = stop({ fn: 'claims-run' }, o - 10 * MIN, shut);
    const e = await evening('2027-01-12', 'Monday: no request reaches the claims function until Tuesday 8:00 PM'), asked = [...e.both, e.other];
    await until(shut - 5 * MIN);
    await waits('at 7:55 PM on Tuesday every claim still waits', asked);
    expect('the late run is on record', 1, (await late('2027-01-12')).length);
    await until(opens('2027-01-13') - 5 * MIN);
    await waits('at 8:55 PM each has moved to the next opening', asked, '2027-01-13');
    await until(opens('2027-01-13') + 10 * MIN);
    // the league's other stocks may have no price tonight: what must not happen is an end before this opening
    const all = await claims(), now = asked.map((a) => all.findLast((x) => x.u === a.u && x.symbol === a.symbol)!);
    say(`on Tuesday at 9:10 PM: ${now.map((c) => `${c.symbol} ${c.status}`).join(', ')}`);
    expect('a claim that was moved is filled at the next opening', true, now.some((c) => c.status === 'won'));
    hit('a request to the claims function that never arrived', s.hits);
  }
  await until(Date.parse('2027-01-16T17:00:00Z')); // Saturday noon: week 2 is over and scored
  return facts;
}

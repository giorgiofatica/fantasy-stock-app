/**
 * A WEEK OF CLAIMS IN EACH KIND OF LEAGUE (not a test), stage 2 part 2: the four managers and three leagues
 * of scenario_trading.ts, claiming stocks on four nights. Between them the runs settle: two managers on
 * one stock (the one further back asked first), a second claim judged from the back of the line after a
 * fill, two claims paid by one sale, a claim its league's rule refuses with the next in line taking the
 * stock, a claim paid from an earlier sale, a stock whose first price comes two minutes after the open (as
 * the one bought, and as the one sold), and a run after the weekly reset to reverse standings.
 *
 * Whether an outcome is RIGHT is claim_checks.ts's business. This file only makes the situations. Who plays
 * which part depends on what everyone holds: the first choice of managers that can make the move does. A move
 * nobody can make in one league is named in the report as not played; a situation that came up in no league at
 * all is a finding: a rule nobody exercised must not read as a pass.
 */
import { clock } from './boot.ts';
import type { World } from './world.ts';
import { makeAct, type Reply, type Surprise } from './scenario_season.ts';
import { bookOf, BUDGET, openLeagues, TRADERS, type OpenLeague } from './scenario_trading.ts';
import { readLedger, slotTakes } from './trading_checks.ts';
import type { Blind } from './claim_checks.ts';

export interface ClaimFacts {
  leagueId: string;
  leagueIds: string[];
  weeks: number[];
  steps: string[];
  surprises: Surprise[];
  actions: Map<string, { ok: number; refused: number }>;
  looks: Blind[];
  /** Planned moves nobody could make in one league, and what the week was meant to bring about and did not. */
  notPlayed: string[];
  missing: string[];
}

export async function playClaims(w: World): Promise<ClaimFacts> {
  const facts: ClaimFacts = { leagueId: '', leagueIds: [], weeks: [1], steps: [], surprises: [], actions: new Map(), looks: [], notPlayed: [], missing: [] };
  const say = (t: string) => { w.log.say(t); facts.steps.push(t); };
  const act = makeAct(facts, say, () => 1);
  const name = (uid: string) => TRADERS.find((m) => m.id === uid)!.name;
  const NEEDED = ['two managers claiming one stock', "a claim its league's rule refuses, with someone behind it", 'two claims for one free place', 'a stock that opens late'];
  const played = new Set<string>();
  const did = (what: string) => { played.add(what); };
  /** A planned move with nobody to make it: named in the report, never left out in silence. */
  const skip = (what: string, l: OpenLeague) => { facts.notPlayed.push(`${what} (${l.name})`); say(`not played: ${what} (${l.name})`); };

  const leagues = await openLeagues(w, say, act);
  facts.leagueIds = leagues.map((l) => l.id);
  facts.leagueId = facts.leagueIds[0];

  /** Run the clock on. On the 23-hour day the market opens at 9 PM ET and is closed from 8 to 9 PM: `added` is the same moment there. */
  const extended = w.prices.hours === 'extended';
  const until = (iso: string, added = iso) => w.scheduler.runUntil(Date.parse(extended ? added : iso));
  const rpc = (uid: string, fn: string, args: Record<string, unknown>) => () => w.as(uid).rpc(fn, args) as unknown as PromiseLike<Reply>;
  const trade = (uid: string, l: OpenLeague, body: Record<string, unknown>) =>
    () => w.as(uid).functions.invoke('record-trade', { body: { league_id: l.id, ...body } }) as PromiseLike<Reply>;
  const place = (l: OpenLeague, uid: string, symbol: string, sell: string | null, want: 'ok' | 'refused' = 'ok', kind = 'claim') =>
    act(kind, `${name(uid)} claims ${symbol}${sell ? `, dropping ${sell}` : ', with a slot already free'} (${l.name})`, want, rpc(uid, 'place_claim', { p_league_id: l.id, p_symbol: symbol, p_sell_symbol: sell }));
  /** A few seconds go by: two managers never ask at one instant, or "whoever asked first wins" could not show as a fault. */
  const pause = () => w.scheduler.runUntil(clock.now() + 3_000);
  const claim: typeof place = async (l, uid, symbol, sell, want, kind) => {
    if (want !== 'refused') await pause();
    return await place(l, uid, symbol, sell, want, kind);
  };
  const cancel = (l: OpenLeague, uid: string, symbol: string) =>
    act('cancel claim', `${name(uid)} cancels the claim on ${symbol} (${l.name})`, 'ok', rpc(uid, 'cancel_claim', { p_league_id: l.id, p_symbol: symbol }));
  /** The claim order, front first, as a member reads it. */
  const line = async (l: OpenLeague) => ((await w.as(TRADERS[0].id).from('waiver_order').select('user_id, position').eq('league_id', l.id).order('position')).data ?? []).map((x: { user_id: string }) => x.user_id);

  // ── what a manager can read: every table and every read-only function open to a signed-in user ──
  const tables = (await w.sqlOwner.query<{ t: string; cols: string }>(
    `select c.relname t, string_agg(quote_ident(a.attname), ',' order by a.attnum) cols from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
      where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','v','m','p') and has_column_privilege('authenticated', c.oid, a.attnum, 'select') group by 1 order by 1`)).rows;
  const reads = (await w.sqlOwner.query<{ f: string }>(
    `select p.proname f from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and p.provolatile <> 'v'
        and has_function_privilege('authenticated', p.oid, 'execute') and p.proargnames[1] = 'p_league_id' and p.pronargs - p.pronargdefaults = 1 order by 1`)).rows;
  say(`what a manager can read: ${tables.length} tables, ${reads.length} league functions, and the trade preview`);
  const look = async (l: OpenLeague, uid: string, symbol: string) => {
    const seen = new Map<string, string>();
    const rows = (d: unknown) => (Array.isArray(d) ? d.map((x) => JSON.stringify(x)).sort().join('\n') : JSON.stringify(d));
    for (const { t, cols } of tables) {
      const r = await w.as(uid).from(t).select(cols);
      seen.set(t, r.error ? `refused: ${r.error.message}` : rows(r.data));
    }
    for (const { f } of reads) {
      const r = await w.as(uid).rpc(f, { p_league_id: l.id });
      seen.set(`${f}()`, r.error ? `refused: ${r.error.message}` : rows(r.data));
    }
    const p = await trade(uid, l, { action: 'preview', symbol })();
    seen.set('the trade preview', JSON.stringify(p.data ?? String(p.error)));
    return seen;
  };
  /** Do something with a claim, and keep what `reader` could read just before and just after it. */
  const watched = async (l: OpenLeague, reader: string, symbol: string, did: string, thing: () => Promise<unknown>) => {
    await pause(); // before the first look, not between the two: some answers carry the time
    const before = await look(l, reader, symbol);
    await thing();
    facts.looks.push({ at: clock.now(), league: l.id, reader, did, before, after: await look(l, reader, symbol) });
  };

  // ── picking claims that a league's rule allows (or refuses) at the next opening's price ────────
  const at = (date: string) => (s: string) => w.prices.dailyOpen(s, date);
  const cents = (n: number) => Math.round(n * 100) / 100;
  /** Would the league let `uid` have `s` by dropping `drop`, on what they hold tonight? */
  const allows = async (l: OpenLeague, P: (s: string) => number) => {
    const b = await bookOf(w, l.id);
    const { slots } = await readLedger(w, l.id);
    const ok = (uid: string, drop: string, s: string) => {
      const x = b.of(uid);
      if (l.mode === 'budget_cap') return cents(x.spent - P(drop) + P(s)) <= BUDGET;
      if (l.mode === 'price_tiers') return slotTakes(slots.find((y) => y.id === x.slotOf.get(drop))!, P(s));
      return true;
    };
    return { ok, free: b.free, of: b.of };
  };
  type Allows = Awaited<ReturnType<typeof allows>>;
  /** One stock that both managers may have, and what each would drop for it. */
  const contest = (a: Allows, u: string, v: string, not: string[] = []): { s: string; u: string; v: string } | null => {
    for (const s of a.free) {
      if (not.includes(s)) continue;
      const du = a.of(u).stocks.find((d) => !not.includes(d) && a.ok(u, d, s)), dv = a.of(v).stocks.find((d) => !not.includes(d) && a.ok(v, d, s));
      if (du && dv) return { s, u: du, v: dv };
    }
    return null;
  };
  /** Every pair of a line, the one nearer the front first: [front, back] before the others. */
  const pairs = (order: string[]) => order.flatMap((x, i) => order.slice(i + 1).reverse().map((y): [string, string] => [x, y]));
  /** Two managers on one stock, the one further back asking first. */
  const race = async (l: OpenLeague, order: string[], P: (s: string) => number) => {
    const a = await allows(l, P);
    for (const [ahead, behind] of pairs(order)) {
      const c = contest(a, behind, ahead);
      if (!c) continue;
      await claim(l, behind, c.s, c.u);
      await claim(l, ahead, c.s, c.v);
      return did(NEEDED[0]);
    }
    skip(NEEDED[0], l);
  };
  /** The first of a manager's stocks that at least `n` free stocks could replace, and those stocks. */
  const dropFor = (a: Allows, u: string, n: number, not: string[] = [], stocks = a.of(u).stocks) => {
    for (const drop of stocks) {
      const can = a.free.filter((x) => !not.includes(x) && a.ok(u, drop, x));
      if (can.length >= n) return { drop, can };
    }
    return null;
  };

  // ── Sunday 6:00 PM ET: the first night, in reverse draft order ────────────────────────────────
  await until('2027-01-03T23:00:00Z');
  for (const l of leagues) {
    const order = await line(l), a = await allows(l, at('2027-01-04'));
    say(`${l.name}: the line is ${order.map(name).join(', ')}`);
    // Four parts. `ahead` stands in front of `back` and of `second`; `third` names one sale in two claims.
    const casts = order.flatMap((ahead, i) => {
      const [x, y, z] = order.filter((u) => u !== ahead);
      return [[ahead, z, x, y], [ahead, z, y, x], [ahead, y, x, z], [ahead, y, z, x], [ahead, x, y, z], [ahead, x, z, y]]
        .filter(([, back, second]) => order.indexOf(back) > i && order.indexOf(second) > i);
    });
    const night = casts.map(([ahead, back, second, third]) => {
      const hot = contest(a, back, ahead);
      const next = hot && contest(a, ahead, second, [hot.s, hot.u, hot.v]);
      const sale = next && dropFor(a, third, 3, [hot.s, next.s]);
      return sale ? { front: ahead, back, second, third, hot, next, sale } : null;
    }).find((x) => x);
    if (!night) { skip('the first night of claims', l); continue; }
    const { front, back, second, third, hot, next, sale: { drop, can: [first, then, other] } } = night;
    did(NEEDED[0]);
    // two on one stock: the one further back asks first
    await watched(l, third, hot.s, `${name(back)} claimed ${hot.s}`, () => place(l, back, hot.s, hot.u));
    await watched(l, third, hot.s, `${name(front)} claimed ${hot.s} too`, () => place(l, front, hot.s, hot.v));
    // the winner's second claim meets the first claim of someone who stood behind them
    await claim(l, front, next.s, next.u);
    await claim(l, second, next.s, next.v);
    // one sale named by two claims
    const used = [hot.s, next.s];
    await claim(l, third, first, drop);
    await claim(l, third, then, drop);
    await claim(l, third, first, a.of(third).stocks.find((s) => s !== drop)!, 'refused', 'claim twice');
    await claim(l, third, a.of(back).stocks[0], drop, 'refused', 'claim owned');
    await claim(l, third, other, a.of(back).stocks[0], 'refused', 'claim for a stock not held');
    if (l.mode !== 'fixed_notional') continue;
    // five may wait, not six; then one goes to the top of its manager's list and the rest are cancelled
    const more = a.free.filter((s) => ![...used, first, then].includes(s)).slice(0, 5);
    for (const s of more.slice(0, 4)) await claim(l, back, s, hot.u);
    await claim(l, back, more[4], hot.u, 'refused', 'claim limit');
    await watched(l, front, more[3], `${name(back)} cancelled a claim`, () => cancel(l, back, more[3]));
    await cancel(l, back, more[2]);
    await watched(l, front, more[1], `${name(back)} moved a claim to the top`, () => act('claim order', `${name(back)} puts ${more[1]} first (${l.name})`, 'ok', rpc(back, 'set_claim_order', { p_league_id: l.id, p_symbols: [more[1], hot.s, more[0]] })));
    await cancel(l, back, more[1]);
  }

  // ── Monday, half a minute before the open and seconds after it ──────────────────────────────
  await until('2027-01-04T14:29:30Z', '2027-01-04T01:59:30Z');
  for (const l of leagues) {
    const order = await line(l), a = await allows(l, at('2027-01-04'));
    const waiting = (await w.sqlOwner.query<{ symbol: string }>(`select symbol from claims where league_id = $1 and status = 'pending'`, [l.id])).rows.map((x) => x.symbol);
    const who = [order[1], order[0], order[2], order[3]].map((u) => ({ u, d: dropFor(a, u, 1, waiting, [...a.of(u).stocks].reverse()) })).find((x) => x.d);
    if (who) await claim(l, who.u, who.d!.can[0], who.d!.drop);
    else skip('a claim half a minute before the open', l);
  }
  await until('2027-01-04T14:30:10Z', '2027-01-04T02:00:10Z');
  for (const l of leagues) {
    const [front, , third] = await line(l), a = await allows(l, at('2027-01-04'));
    await claim(l, front, a.free[0], a.of(front).stocks[0], 'refused', 'claim while open');
    // trading in a league waits until its claims are done. At night they are done in the opening minute, and only a stock without a price, or one that pays for a claim still waiting, is kept
    const mine = a.of(third).stocks[2], kept = !extended || !w.prices.live(mine, clock.now()) || (await w.sqlOwner.query(`select 1 from claims where league_id = $1 and user_id::text = $2 and sell_symbol = $3 and status = 'pending'`, [l.id, third, mine])).rows.length > 0;
    await act('trade while claims run', `${name(third)} tries to sell ${extended ? 'seconds after the opening' : 'while the claims are being processed'} (${l.name})`, kept ? 'refused' : 'ok', trade(third, l, { action: 'sell', symbol: mine }));
  }
  await until('2027-01-04T14:36:00Z');
  for (const l of leagues) await settled(l, 'Monday');

  // ── Monday 7:00 PM ET: a claim the rule refuses, with someone behind it ───────────────────────
  await until('2027-01-05T00:00:00Z', '2027-01-05T01:30:00Z');
  for (const l of leagues) {
    const order = await line(l);
    if (l.mode === 'fixed_notional') { await race(l, order, at('2027-01-05')); continue; } // nothing is too dear here: a plain contest in the new order
    const a = await allows(l, at('2027-01-05'));
    let found = false;
    for (const [ahead, behind] of order.flatMap((x, i) => order.slice(i + 1).map((y) => [x, y]))) {
      for (const s of a.free) {
        const no = a.of(ahead).stocks.find((d) => !a.ok(ahead, d, s)), yes = a.of(behind).stocks.find((d) => a.ok(behind, d, s));
        if (!no || !yes) continue;
        await claim(l, ahead, s, no);
        await claim(l, behind, s, yes);
        found = true;
        break;
      }
      if (found) break;
    }
    if (found) did(NEEDED[1]);
    else skip(NEEDED[1], l);
  }
  await until('2027-01-05T14:36:00Z');
  for (const l of leagues) await settled(l, 'Tuesday');

  // ── Wednesday 11:00 AM ET: a sale; 7:00 PM ET: a claim paid from it, and two late openers ─────
  await until('2027-01-06T16:00:00Z');
  const sold = new Map<string, { uid: string; symbol: string }>();
  for (const l of leagues) {
    // the first in line whose sale leaves room for two free stocks at Thursday's opening prices
    const b = await bookOf(w, l.id), P = at('2027-01-07'), { slots } = await readLedger(w, l.id);
    const sale = (await line(l)).flatMap((uid) => b.of(uid).stocks.map((symbol) => ({ uid, symbol }))).find(({ uid, symbol }) => {
      const x = b.of(uid), left = BUDGET - x.spent + w.prices.priceAt(symbol, clock.now()) - 10;
      return b.free.filter((s) => (l.mode === 'budget_cap' ? P(s) <= left : l.mode === 'price_tiers' ? slotTakes(slots.find((y) => y.id === x.slotOf.get(symbol))!, P(s)) : true)).length >= 2;
    });
    if (!sale) { skip(NEEDED[2], l); continue; }
    await act('sell', `${name(sale.uid)} sells ${sale.symbol} (${l.name})`, 'ok', trade(sale.uid, l, { action: 'sell', symbol: sale.symbol }));
    sold.set(l.id, sale);
  }
  await until('2027-01-07T00:00:00Z', '2027-01-07T01:30:00Z');
  const late: string[] = [], secondClaims: Array<[string, string]> = [];
  for (const l of leagues) {
    const P = at('2027-01-07'), b = await bookOf(w, l.id), claimed: string[] = [], sale = sold.get(l.id);
    if (sale) {
      const { uid, symbol } = sale, x = b.of(uid);
      const freed = (await readLedger(w, l.id)).slots.find((y) => y.id === x.slotOf.get(symbol));
      const fits = b.free.filter((s) => (l.mode === 'budget_cap' ? cents(x.spent + P(s)) <= BUDGET - 5 : l.mode === 'price_tiers' ? slotTakes(freed!, P(s)) : true));
      if (fits.length < 2) skip(NEEDED[2], l);
      else {
        // the second is for the same place: the first takes it, so this one finds the roster full
        for (const s of fits.slice(0, 2)) { await claim(l, uid, s, null); claimed.push(s); }
        secondClaims.push([l.id, fits[1]]);
        did(NEEDED[2]);
      }
    }
    if (l.mode === 'price_tiers') continue; // this league's prices are all there at the open
    // the stock claimed has no trade until 9:32 in one league; the stock sold for it in the other
    const a = await allows(l, P);
    const other = (await line(l)).filter((u) => u !== sale?.uid).map((u) => ({ u, d: dropFor(a, u, 1, [...claimed, ...late], a.of(u).stocks.filter((s) => !late.includes(s))) })).find((x) => x.d);
    if (!other) { skip(NEEDED[3], l); continue; }
    const { drop, can: [s] } = other.d!;
    await claim(l, other.u, s, drop);
    late.push(l.mode === 'fixed_notional' ? s : drop);
    did(NEEDED[3]);
  }
  const [from, to] = extended ? ['2027-01-07T01:50:00Z', '2027-01-07T02:02:00Z'] : ['2027-01-07T14:20:00Z', '2027-01-07T14:32:00Z'];
  w.prices.faults.push({ kind: 'unpriced', from: Date.parse(from), to: Date.parse(to), symbols: late });
  say(`${late.join(' and ')} will not trade until ${extended ? '9:02 PM on Wednesday' : '9:32 on Thursday'}`);
  await until('2027-01-07T14:46:00Z');
  for (const l of leagues) await settled(l, 'Thursday');
  for (const [id, s] of secondClaims) {
    const c = (await w.sqlOwner.query<{ reason: string }>(`select reason from claims where league_id = $1 and symbol = $2 and run_date = '2027-01-07'`, [id, s])).rows[0];
    // (at night the first may still be waiting, and then the budget can be the reason too: C6 judges which was true)
    if (c?.reason !== 'roster_full' && !(extended && c?.reason === 'over_budget')) facts.missing.push(`a second claim on one free place that found the roster full (${s}: ${c?.reason ?? 'no claim'})`);
  }

  // ── Saturday 1:00 PM ET: week 1 is scored, the order starts over from the standings ─────────────
  await until('2027-01-09T18:00:00Z');
  for (const l of leagues) {
    say(`${l.name}: after week 1 the line is ${(await line(l)).map(name).join(', ')}`);
    await race(l, await line(l), at('2027-01-11'));
  }
  await until('2027-01-11T14:36:00Z');
  for (const l of leagues) await settled(l, 'the second Monday');

  // every situation, and every way a claim can end, came up in the run as a whole
  facts.missing.push(...NEEDED.filter((x) => !played.has(x)));
  const n = new Map((await w.sqlOwner.query<{ status: string; n: number }>(`select status, count(*)::int n from claims group by 1`)).rows.map((x) => [x.status, x.n]));
  for (const s of ['won', 'lost', 'failed', 'void', 'cancelled']) if (!n.get(s)) facts.missing.push(`a claim that ended ${s}`);
  return facts;

  async function settled(l: OpenLeague, day: string) {
    const c = (await w.sqlOwner.query<{ user_id: string; symbol: string; status: string; reason: string | null }>(
      `select user_id, symbol, status, reason from claims where league_id = $1 and status <> 'cancelled' and run_date = $2 order by outcome ->> 'served', user_id, symbol`,
      [l.id, new Date(clock.now()).toISOString().slice(0, 10)])).rows;
    if (!c.length) return skip(`any claim due on ${day}`, l);
    say(`${day} (${l.name}): ${c.map((x) => `${name(x.user_id)} ${x.symbol} ${x.status}${x.reason ? ` (${x.reason})` : ''}`).join('; ')}`);
  }
}

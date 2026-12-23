/**
 * A WEEK OF CLAIMS IN EACH KIND OF LEAGUE (not a test), stage 2 part 2: the four managers and three leagues
 * of scenario_trading.ts, claiming stocks on four nights. Between them the runs settle: two managers on
 * one stock (the one further back asked first), a second claim judged from the back of the line after a
 * fill, two claims paid by one sale, a claim its league's rule refuses with the next in line taking the
 * stock, a claim paid from an earlier sale, a stock whose first price comes two minutes after the open (as
 * the one bought, and as the one sold), and a run after the weekly reset to reverse standings.
 *
 * Whether an outcome is RIGHT is claim_checks.ts's business. This file only makes the situations, and stops
 * the run if one of them did not come up: a rule nobody exercised must not read as a pass.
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
  /** What this week was meant to bring about and did not. */
  missing: string[];
}

export async function playClaims(w: World): Promise<ClaimFacts> {
  const facts: ClaimFacts = { leagueId: '', leagueIds: [], weeks: [1], steps: [], surprises: [], actions: new Map(), looks: [], missing: [] };
  const say = (t: string) => { w.log.say(t); facts.steps.push(t); };
  const act = makeAct(facts, say, () => 1);
  const name = (uid: string) => TRADERS.find((m) => m.id === uid)!.name;

  const leagues = await openLeagues(w, say, act);
  facts.leagueIds = leagues.map((l) => l.id);
  facts.leagueId = facts.leagueIds[0];

  const until = (iso: string) => w.scheduler.runUntil(Date.parse(iso));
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
  const contest = (a: Allows, u: string, v: string, not: string[]): { s: string; u: string; v: string } => {
    for (const s of a.free) {
      if (not.includes(s)) continue;
      const du = a.of(u).stocks.find((d) => !not.includes(d) && a.ok(u, d, s)), dv = a.of(v).stocks.find((d) => !not.includes(d) && a.ok(v, d, s));
      if (du && dv) return { s, u: du, v: dv };
    }
    throw new Error(`scenario: no stock that ${name(u)} and ${name(v)} could both claim`);
  };
  const one = (a: Allows, u: string, drop: string, not: string[]) => {
    const s = a.free.find((x) => !not.includes(x) && a.ok(u, drop, x));
    if (!s) throw new Error(`scenario: nothing for ${name(u)} to claim for ${drop}`);
    return s;
  };

  // ── Sunday 6:00 PM ET: the first night, in reverse draft order ────────────────────────────────
  await until('2027-01-03T23:00:00Z');
  for (const l of leagues) {
    const [front, second, third, back] = await line(l);
    const a = await allows(l, at('2027-01-04'));
    say(`${l.name}: the line is ${[front, second, third, back].map(name).join(', ')}`);
    // two on one stock: the last in line asks first
    const hot = contest(a, back, front, []);
    await watched(l, third, hot.s, `${name(back)} claimed ${hot.s}`, () => place(l, back, hot.s, hot.u));
    await watched(l, third, hot.s, `${name(front)} claimed ${hot.s} too`, () => place(l, front, hot.s, hot.v));
    // the front manager's second claim meets the second manager's first
    const next = contest(a, front, second, [hot.s, hot.u, hot.v]);
    await claim(l, front, next.s, next.u);
    await claim(l, second, next.s, next.v);
    // one sale named by two claims
    const used = [hot.s, next.s], drop = a.of(third).stocks[0];
    const first = one(a, third, drop, used), then = one(a, third, drop, [...used, first]);
    await claim(l, third, first, drop);
    await claim(l, third, then, drop);
    await claim(l, third, first, a.of(third).stocks[1], 'refused', 'claim twice');
    await claim(l, third, a.of(back).stocks[0], drop, 'refused', 'claim owned');
    await claim(l, third, one(a, third, drop, [...used, first, then]), a.of(back).stocks[0], 'refused', 'claim for a stock not held');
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
  await until('2027-01-04T14:29:30Z');
  for (const l of leagues) {
    const [, second] = await line(l), a = await allows(l, at('2027-01-04'));
    const waiting = (await w.sqlOwner.query<{ symbol: string }>(`select symbol from claims where league_id = $1 and status = 'pending'`, [l.id])).rows.map((x) => x.symbol);
    const drop = a.of(second).stocks[2];
    await claim(l, second, one(a, second, drop, waiting), drop);
  }
  await until('2027-01-04T14:30:10Z');
  for (const l of leagues) {
    const [front, , third] = await line(l), a = await allows(l, at('2027-01-04'));
    await claim(l, front, a.free[0], a.of(front).stocks[0], 'refused', 'claim while open');
    // trading in a league waits until its claims are done
    await act('trade while claims run', `${name(third)} tries to sell while the claims are being processed (${l.name})`, 'refused', trade(third, l, { action: 'sell', symbol: a.of(third).stocks[2] }));
  }
  await until('2027-01-04T14:36:00Z');
  for (const l of leagues) await settled(l, 'Monday');

  // ── Monday 7:00 PM ET: a claim the rule refuses, with someone behind it ───────────────────────
  await until('2027-01-05T00:00:00Z');
  for (const l of leagues) {
    const [front, second, third] = await line(l);
    const a = await allows(l, at('2027-01-05'));
    if (l.mode === 'fixed_notional') { // nothing is too dear here: a plain contest in the new order
      const c = contest(a, front, second, []);
      await claim(l, second, c.s, c.v);
      await claim(l, front, c.s, c.u);
      continue;
    }
    let found = false;
    for (const behind of [second, third]) {
      for (const s of a.free) {
        const no = a.of(front).stocks.find((d) => !a.ok(front, d, s)), yes = a.of(behind).stocks.find((d) => a.ok(behind, d, s));
        if (!no || !yes) continue;
        await claim(l, front, s, no);
        await claim(l, behind, s, yes);
        found = true;
        break;
      }
      if (found) break;
    }
    if (!found) throw new Error(`scenario: no stock in the ${l.name} league that only the manager behind could have`);
  }
  await until('2027-01-05T14:36:00Z');
  for (const l of leagues) await settled(l, 'Tuesday');

  // ── Wednesday 11:00 AM ET: a sale; 7:00 PM ET: a claim paid from it, and two late openers ─────
  await until('2027-01-06T16:00:00Z');
  const sold = new Map<string, { uid: string; symbol: string }>();
  for (const l of leagues) {
    const [front] = await line(l), symbol = (await bookOf(w, l.id)).of(front).stocks[0];
    await act('sell', `${name(front)} sells ${symbol} (${l.name})`, 'ok', trade(front, l, { action: 'sell', symbol }));
    sold.set(l.id, { uid: front, symbol });
  }
  await until('2027-01-07T00:00:00Z');
  const late: string[] = [], secondClaims: Array<[string, string]> = [];
  for (const l of leagues) {
    const { uid, symbol } = sold.get(l.id)!;
    const P = at('2027-01-07'), b = await bookOf(w, l.id);
    const freed = (await readLedger(w, l.id)).slots.find((x) => x.id === b.of(uid).slotOf.get(symbol));
    const buy = b.free.find((s) => (l.mode === 'budget_cap' ? cents(b.of(uid).spent + P(s)) <= BUDGET - 5 : l.mode === 'price_tiers' ? slotTakes(freed!, P(s)) : true));
    if (!buy) throw new Error(`scenario: nothing for ${name(uid)} to claim with a free slot (${l.name})`);
    await claim(l, uid, buy, null);
    // and a second one for the same place: the first takes it, so this one finds the roster full
    const second = b.free.find((s) => s !== buy)!;
    await claim(l, uid, second, null);
    secondClaims.push([l.id, second]);
    if (l.mode === 'price_tiers') continue; // this league's prices are all there at the open
    // the stock claimed has no trade until 9:32 in one league; the stock sold for it in the other
    const a = await allows(l, P), other = (await line(l)).find((u) => u !== uid)!, drop = a.of(other).stocks[0];
    const s = one(a, other, drop, [buy, second, ...late]);
    await claim(l, other, s, drop);
    late.push(l.mode === 'fixed_notional' ? s : drop);
  }
  w.prices.faults.push({ kind: 'unpriced', from: Date.parse('2027-01-07T14:20:00Z'), to: Date.parse('2027-01-07T14:32:00Z'), symbols: late });
  say(`${late.join(' and ')} will not trade until 9:32 on Thursday`);
  await until('2027-01-07T14:46:00Z');
  for (const l of leagues) await settled(l, 'Thursday');
  for (const [id, s] of secondClaims) {
    const c = (await w.sqlOwner.query<{ reason: string }>(`select reason from claims where league_id = $1 and symbol = $2 and run_date = '2027-01-07'`, [id, s])).rows[0];
    if (c?.reason !== 'roster_full') facts.missing.push(`a second claim on one free place that found the roster full (${s}: ${c?.reason ?? 'no claim'})`);
  }

  // ── Saturday 1:00 PM ET: week 1 is scored, the order starts over from the standings ─────────────
  await until('2027-01-09T18:00:00Z');
  for (const l of leagues) {
    const [front, , , back] = await line(l);
    say(`${l.name}: after week 1 the line is ${(await line(l)).map(name).join(', ')}`);
    const c = contest(await allows(l, at('2027-01-11')), back, front, []);
    await claim(l, back, c.s, c.u);
    await claim(l, front, c.s, c.v);
  }
  await until('2027-01-11T14:36:00Z');
  for (const l of leagues) await settled(l, 'the second Monday');

  // every way a claim can end came up, in the run as a whole
  const n = new Map((await w.sqlOwner.query<{ status: string; n: number }>(`select status, count(*)::int n from claims group by 1`)).rows.map((x) => [x.status, x.n]));
  for (const s of ['won', 'lost', 'failed', 'void', 'cancelled']) if (!n.get(s)) facts.missing.push(`a claim that ended ${s}`);
  return facts;

  async function settled(l: OpenLeague, day: string) {
    const c = (await w.sqlOwner.query<{ user_id: string; symbol: string; status: string; reason: string | null }>(
      `select user_id, symbol, status, reason from claims where league_id = $1 and status <> 'cancelled' and run_date = $2 order by outcome ->> 'served', user_id, symbol`,
      [l.id, new Date(clock.now()).toISOString().slice(0, 10)])).rows;
    if (!c.length) throw new Error(`scenario: no claims were due on ${day} (${l.name})`);
    say(`${day} (${l.name}): ${c.map((x) => `${name(x.user_id)} ${x.symbol} ${x.status}${x.reason ? ` (${x.reason})` : ''}`).join('; ')}`);
  }
}

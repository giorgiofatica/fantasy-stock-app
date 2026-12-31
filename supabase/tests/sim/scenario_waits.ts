/**
 * A WEEK OF CLAIMS THAT WAIT (not a test): the four managers and three leagues of scenario_trading.ts claim stocks that
 * have no price when their claims come up, on five openings and the one after the week is scored. On the 23-hour day a
 * stock is quiet because the overnight feed does not quote it; under today's hours, because it does not trade at 9:30.
 *
 * Whether an outcome is RIGHT is claim_checks.ts's business (C2, C4, C6, C8, C9, C10). This file only brings the
 * situations about, and says at the end which of them came up: one that came up in no league is a finding, because a rule
 * nobody exercised must not read as a pass. Who plays which part depends on what everyone holds.
 */
import { clock } from './boot.ts';
import type { World } from './world.ts';
import { makeAct, type Reply } from './scenario_season.ts';
import { bookOf, BUDGET, openLeagues, TRADERS, type OpenLeague } from './scenario_trading.ts';
import type { ClaimFacts } from './scenario_claims.ts';
import { readLedger, slotTakes } from './trading_checks.ts';

const MIN = 60_000, HOUR = 60 * MIN;
const MON = '2027-01-04', TUE = '2027-01-05', WED = '2027-01-06', THU = '2027-01-07', FRI = '2027-01-08', NEXT = '2027-01-11';

/** Every situation the week is meant to bring about, in some league. */
const NEEDED = {
  both: 'a claim whose two stocks both have a price at the opening',
  quiet: 'a claim on a quiet stock, paid by a busy one its manager then cannot sell',
  sale: 'a claim on a busy stock, paid by a quiet one, with others trying to buy it live',
  noSlot: 'a claim no price could save, on a stock others can then buy',
  behind: 'a manager who could have a stock now, behind one whose claim on it waits',
  sameSale: 'a first and a second choice paid by the same sale',
  lostFirst: 'a second choice that runs because someone else got the first',
  noWorse: 'a second choice that costs the first nothing, and runs at once',
  worse: 'a second choice that could cost the first its fill, and waits',
  fallbackSold: 'a second choice that someone else buys live while it waits',
  onePlace: 'two claims with no sale for one open place',
  noMoney: 'a claim with no sale from a manager with no place',
  room: 'a second choice with clearly room for the first as well',
  noRoom: 'a second choice with no telling whether there is room for the first',
  needsFirst: "a second choice that can only be paid once the first one's sale is made",
  notDraftable: "a first choice whose stock leaves the league's list while it waits",
  secondGone: 'a second choice that another manager wins in the same run',
  behindWins: 'a second choice that waits, won by a manager behind',
  notTogether: 'two stocks that each get a price, but not at the same time',
  lateTrade: 'a stock that first trades at 9:43',
  narrow: 'a stock with no trade and a narrow quote',
  narrowLater: 'a stock with no trade whose quote turns narrow at 9:50',
  elsewhere: 'a stock that trades only on the other exchanges',
  carried: 'a claim that finds no price all day and is moved to the next opening',
} as const;
/** Only the 23-hour day has these. */
const NIGHT_ONLY = 'a claim on a stock whose overnight quote fails one test only';

/** The same week while the price supplier fails (`outage`): these have to come up, and the ones above only may. */
const DOWN = {
  held: 'an opening held back for minutes because no price could be read, then settled',
  late: 'an opening whose prices could not be read for more than ten minutes',
  woke: 'a claim that waits, whose stock gets its price while the supplier is down',
  ahead: 'a claim first in line whose read alone fails, with someone behind who could have the stock',
  capped: 'more quiet stocks than one run may look up in the history, so some wait for the next run',
  alone: 'a league beside it, settled on time although one name spoils the shared request',
  firstLate: 'a stock that first trades at 9:31, filled at that opening price while others have none',
  inTime: 'a stock that first trades just as the history requests run out, and is filled at once',
  unsaved: 'an opening that cannot be saved until 9:50, with a stock that first trades at 9:43',
} as const;
/** On the 23-hour day the opening is at 9 PM and fills at the live price, so three of them are different and two (an opening price, the history) do not exist. */
const DOWN_AT_NIGHT = { ...DOWN, held: 'an evening opening at which no price can be read for four minutes', late: 'an evening opening at which no price can be read for fifteen minutes', unsaved: 'an evening opening that cannot be saved for twenty minutes' };

export async function playWaits(w: World, outage = false): Promise<ClaimFacts> {
  const facts: ClaimFacts = { leagueId: '', leagueIds: [], weeks: [1], steps: [], surprises: [], actions: new Map(), looks: [], notPlayed: [], missing: [] };
  const say = (t: string) => { w.log.say(t); facts.steps.push(t); };
  const act = makeAct(facts, say, () => 1);
  const name = (uid: string) => TRADERS.find((m) => m.id === uid)!.name;
  const extended = w.prices.hours === 'extended';
  // these claims need four or five stocks a league each night that have a price at 9 PM; the quiet ones are made quiet
  w.prices.added.busy = 13;
  /** What came up: by itself (in some league), and with the league's name after it. */
  const came = new Set<string>();
  const inLeague = (what: string, l: OpenLeague) => `${what} (${l.name})`;

  const leagues = await openLeagues(w, say, act);
  facts.leagueIds = leagues.map((l) => l.id);
  facts.leagueId = facts.leagueIds[0];
  const [E, B, T] = leagues;

  const reg = (day: string) => w.prices.regular(day).open;
  /** When a day's trading window opens under the hours in force. */
  const opens = (day: string) => (extended ? w.prices.added.window(day)![0] : reg(day));
  /** When the breaks of an outage begin: at the opening of the hours in force. */
  const zero = (day: string) => (outage ? opens(day) : reg(day));
  const fails: Record<keyof typeof DOWN, string> = extended ? DOWN_AT_NIGHT : DOWN;
  const until = (t: number) => w.scheduler.runUntil(t);
  const rpc = (uid: string, fn: string, args: Record<string, unknown>) => () => w.as(uid).rpc(fn, args) as unknown as PromiseLike<Reply>;
  const trade = (uid: string, l: OpenLeague, body: Record<string, unknown>) =>
    () => w.as(uid).functions.invoke('record-trade', { body: { league_id: l.id, ...body } }) as PromiseLike<Reply>;
  const claim = async (l: OpenLeague, uid: string, symbol: string, sell: string | null) => {
    await until(clock.now() + 3_000); // two managers never ask at one instant
    await act('claim', `${name(uid)} claims ${symbol}${sell ? `, dropping ${sell}` : ', with no sale'} (${l.name})`, 'ok', rpc(uid, 'place_claim', { p_league_id: l.id, p_symbol: symbol, p_sell_symbol: sell }));
  };
  const cancel = (l: OpenLeague, uid: string, symbol: string, want: 'ok' | 'refused') =>
    act('cancel claim', `${name(uid)} cancels the claim on ${symbol} (${l.name})`, want, rpc(uid, 'cancel_claim', { p_league_id: l.id, p_symbol: symbol }));
  const swap = (l: OpenLeague, uid: string, symbol: string, sell: string, want: 'ok' | 'refused', kind = 'swap') =>
    act(kind, `${name(uid)} swaps ${sell} for ${symbol} (${l.name})`, want, trade(uid, l, { action: 'swap', symbol, sell_symbol: sell }));
  const sell = (l: OpenLeague, uid: string, symbol: string, want: 'ok' | 'refused', kind = 'sell') =>
    act(kind, `${name(uid)} sells ${symbol} (${l.name})`, want, trade(uid, l, { action: 'sell', symbol }));
  const lineOf = async (l: OpenLeague) => ((await w.as(TRADERS[0].id).from('waiver_order').select('user_id, position').eq('league_id', l.id).order('position')).data ?? []).map((x: { user_id: string }) => x.user_id);

  // ── which stocks are quiet at an opening, and which have a price: one market, so the same in every league ────────
  let day = MON;
  const quiet = new Set<string>(), busy = new Set<string>();
  /** Stocks that have left the list of those that can be drafted. */
  const gone = new Set<string>();
  const kind = (s: string) => w.prices.added.kind(s);
  /** Has it a price at the opening and for the minutes the managers trade in after it? */
  const quoted = (s: string) => Array.from({ length: 13 }, (_, i) => opens(day) + i * MIN).every((t) => w.prices.live(s, t));
  const canBeBusy = (s: string) => !quiet.has(s) && (!extended || quoted(s));
  const canBeQuiet = (s: string) => !busy.has(s) && !quiet.has(s) && !keep.has(s);
  /** Stocks that must trade as ever: a week's first and last prices are read from them that day, and those have checks of their own. */
  const keep = new Set<string>();
  const isBusy = (s: string) => { busy.add(s); return s; };
  /** No price from the opening until `minutes` after 9:30 AM. */
  const hush = (s: string, minutes: number, how: { quote: 'none' | 'narrow' | 'wide'; elsewhere: boolean } = { quote: 'wide', elsewhere: false }) => {
    quiet.add(s);
    // a stock the night never quotes is quiet by itself; any other is left without a price until the regular open
    if (extended && !['rare', 'day'].includes(kind(s))) w.prices.faults.push({ kind: 'unpriced', from: opens(day), to: reg(day), symbols: [s] });
    if (minutes) w.prices.quiet({ symbols: [s], from: reg(day), to: reg(day) + minutes * MIN, ...how });
    say(`${s} has no price until ${minutes} minutes after 9:30 AM on ${day}`);
    return s;
  };
  const P = (s: string) => w.prices.tape(s, reg(day));

  // ── who can play which part, on what everyone holds tonight ──────────────────────────────────────────────────────
  const cast = async (l: OpenLeague) => {
    const b = await bookOf(w, l.id), { slots } = await readLedger(w, l.id), order = await lineOf(l);
    const used = new Set<string>(), claimed = new Set<string>();
    const near = (id: string | null, s: string) => { const x = slots.find((y) => y.id === id)!; return slotTakes(x, P(s) * 0.98) && slotTakes(x, P(s) * 1.02); };
    const freeSlots = (u: string) => slots.filter((x) => ![...b.of(u).stocks].some((s) => b.of(u).slotOf.get(s) === x.id));
    const cost = (u: string, s: string, drop: string | null) => b.of(u).spent - (drop ? P(drop) : 0) + P(s);
    /** Would the league let them have it, and not by a hair? */
    const fits = (u: string, s: string, drop: string | null) => l.mode === 'budget_cap' ? cost(u, s, drop) <= BUDGET - 6
      : l.mode === 'price_tiers' ? (drop ? near(b.of(u).slotOf.get(drop)!, s) : freeSlots(u).some((x) => near(x.id, s))) : true;
    return {
      l, order, slots, used, claimed, fits, cost, near, freeSlots,
      spent: (u: string) => b.of(u).spent, places: (u: string) => 3 - b.of(u).stocks.length,
      slotOf: (u: string, s: string) => b.of(u).slotOf.get(s)!,
      managers: () => order.filter((u) => !used.has(u)),
      held: (u: string) => b.of(u).stocks,
      free: () => b.free.filter((s) => !claimed.has(s) && !gone.has(s)),
    };
  };
  type Cast = Awaited<ReturnType<typeof cast>>;
  /** The first way to choose one of each list that `ok` accepts; each list may depend on what was chosen before it. */
  const choose = <T extends string[]>(lists: Array<(got: string[]) => string[]>, ok: (...got: T) => boolean): T | null => {
    let tries = 0;
    const go = (got: string[]): string[] | null => {
      if (got.length === lists.length) return ++tries < 200_000 && ok(...got as T) ? got : null;
      for (const x of lists[got.length](got)) if (!got.includes(x)) { const r = go([...got, x]); if (r) return r; if (tries >= 200_000) return null; }
      return null;
    };
    return go([]) as T | null;
  };
  const skip = (what: string, l: OpenLeague) => { facts.notPlayed.push(`${what} (${l.name})`); say(`not played: ${what} (${l.name})`); };
  const take = (c: Cast, users: string[], stocks: string[]) => { users.forEach((u) => c.used.add(u)); stocks.forEach((s) => c.claimed.add(s)); };

  // ── what each claim was meant to come to: only to know that its situation came up ────────────────────────────────
  type Want = { l: OpenLeague; uid: string; symbol: string; is: string[]; when?: 'opening' | 'later'; /** in minutes after the opening in force: the first it may end in, and the last */ within?: [number, number]; /** ... after 9:30 AM, whatever the hours */ byDay?: boolean };
  const wants: Array<{ day: string; what: string; claims: Want[] }> = [];
  const plan = (what: string, ...claims: Want[]) => { wants.push({ day, what, claims }); };
  const settled = async (of: string) => {
    for (const x of wants.filter((y) => y.day === of)) {
      const out: string[] = [];
      let good = true;
      for (const c of x.claims) {
        const row = (await w.sqlOwner.query<{ status: string; reason: string | null; at: string | null }>(
          `select c.status, c.reason, (select extract(epoch from a.at)::text from sim_audit_claims a where a.kind = 'claim' and a.now ->> 'id' = c.id::text and a.now ->> 'status' <> 'pending' order by a.id limit 1) at
             from claims c where c.league_id = $1 and c.user_id::text = $2 and c.symbol = $3 order by c.placed_at desc limit 1`, [c.l.id, c.uid, c.symbol])).rows[0];
        const at = row?.at ? Number(row.at) * 1000 : null, early = at !== null && at < opens(of) + 5 * MIN;
        const got = `${row?.status ?? 'no claim'}${row?.reason ? `:${row.reason}` : ''}`;
        if (!c.is.some((y) => got === y || got.startsWith(`${y}:`)) || (c.when && !outage && (c.when === 'opening') !== early)) good = false;
        const from = c.byDay ? reg(of) : zero(of);
        if (c.within && (at === null || at < from + c.within[0] * MIN || at >= from + (c.within[1] + 1) * MIN)) good = false;
        out.push(`${name(c.uid)} ${c.symbol} ${got}${at ? ` at ${new Date(at).toISOString().slice(5, 16)}` : ''}`);
      }
      say(`${good ? 'came up' : 'DID NOT COME UP'}: ${x.what} (${x.claims[0].l.name}): ${out.join('; ')}`);
      if (good) came.add(x.what).add(inLeague(x.what, x.claims[0].l));
      else facts.notPlayed.push(`${x.what} (${x.claims[0].l.name}, ${of}): ${out.join('; ')}`);
    }
  };
  /** The evening before a day's opening: claims are taken, stocks of the day before are free to be anything again. */
  const evening = async (d: string) => {
    day = d;
    quiet.clear();
    busy.clear();
    keep.clear();
    if (d === FRI || (d === MON && !extended)) for (const l of leagues) for (const m of TRADERS) for (const s of (await bookOf(w, l.id)).of(m.id).stocks) keep.add(s);
    // and those sold since Monday: the week-end job asks for their closing price too
    if (d === FRI) for (const x of (await w.sqlOwner.query<{ symbol: string }>(`select distinct symbol from week_snapshots union select distinct symbol from trades`)).rows) keep.add(x.symbol);
    await until(extended ? opens(d) - 30 * MIN : reg(d) - 14.5 * HOUR);
    say(`the evening before ${d}`);
  };

  /** The supplier fails from `from` to `to` minutes after 9:30 AM, or after the opening in force: every request, or those whose path matches. */
  const down = (from: number, to: number, kind: 'timeout' | 'refuse' = 'timeout', match?: RegExp, base = reg(day)) => {
    if (!outage) return;
    w.prices.faults.push({ kind, from: base + from * MIN, to: base + to * MIN, match });
    say(`the price supplier ${kind === 'timeout' ? 'does not answer' : 'refuses'} ${match ? `requests for ${match.source}` : 'any request'} from ${from} to ${to} minutes after ${base === reg(day) ? '9:30 AM on' : 'the evening opening of'} ${day}`);
  };

  // ── the pairs of claims that come back in more than one league ───────────────────────────────────────────────────
  /** A first choice that is quiet and a second that is not, paid by one sale. */
  const pair = async (c: Cast, what: string, minutes: number, ok: (u: string, q: string, r: string, d: string) => boolean = () => true) => {
    const got = choose<[string, string, string, string]>([() => c.managers(), ([u]) => c.held(u).filter(canBeBusy), () => c.free().filter(canBeQuiet), () => c.free().filter(canBeBusy)],
      (u, d, q, r) => c.fits(u, q, d) && c.fits(u, r, d) && ok(u, q, r, d));
    if (!got) { skip(what, c.l); return null; }
    const [u, d, q, r] = got;
    take(c, [u], [q, r]);
    isBusy(d); isBusy(r); hush(q, minutes);
    await claim(c.l, u, q, d);
    await claim(c.l, u, r, d);
    return { u, d, q, r };
  };
  /** The same, each paid by a sale of its own. */
  const apart = async (c: Cast, what: string, minutes: number, ok: (u: string, q: string, r: string, dq: string, dr: string) => boolean) => {
    const got = choose<[string, string, string, string, string]>([() => c.managers(), ([u]) => c.held(u).filter(canBeBusy), ([u]) => c.held(u).filter(canBeBusy), () => c.free().filter(canBeQuiet), () => c.free().filter(canBeBusy)],
      (u, dq, dr, q, r) => c.fits(u, q, dq) && ok(u, q, r, dq, dr));
    if (!got) { skip(what, c.l); return null; }
    const [u, dq, dr, q, r] = got;
    take(c, [u], [q, r]);
    isBusy(dq); isBusy(dr); isBusy(r); hush(q, minutes);
    await claim(c.l, u, q, dq);
    await claim(c.l, u, r, dr);
    return { u, q, r };
  };
  /** Two claims with no sale: the first quiet, the second as asked. */
  const bare = async (c: Cast, what: string, places: number, minutes: number, second: 'busy' | 'quiet', ok: (u: string, q: string, r: string) => boolean = () => true, who = c.managers()) => {
    const got = choose<[string, string, string]>([() => who.filter((u) => !c.used.has(u) && c.places(u) === places), () => c.free().filter(canBeQuiet), () => c.free().filter(second === 'busy' ? canBeBusy : canBeQuiet)],
      (u, q, r) => c.fits(u, q, null) && c.fits(u, r, null) && ok(u, q, r));
    if (!got) { skip(what, c.l); return null; }
    const [u, q, r] = got;
    take(c, [u], [q, r]);
    hush(q, minutes);
    if (second === 'busy') isBusy(r); else hush(r, minutes + 30);
    await claim(c.l, u, q, null);
    await claim(c.l, u, r, null);
    return { u, q, r };
  };

  /** Longer hours: a claim on a stock whose quote fails one of the three tests, and passes the others. */
  const nearMiss = async (cs: Cast[]) => {
    if (!extended) return;
    for (const c of cs) {
      const x = choose<[string, string, string]>([() => c.managers(), ([u]) => c.held(u).filter(canBeBusy), () => c.free().filter((s) => canBeQuiet(s) && !!w.prices.added.failsOnly(s, opens(day)))], (u, d, s) => c.fits(u, s, d));
      if (!x) continue;
      const [u, d, s] = x;
      take(c, [u], [s]); isBusy(d); quiet.add(s);
      say(`${s}'s quote at 9 PM fails one test only: ${w.prices.added.failsOnly(s, opens(day))!.test}`);
      await claim(c.l, u, s, d);
      plan(NIGHT_ONLY, { l: c.l, uid: u, symbol: s, is: ['won'] });
    }
  };

  /** Budget: a second choice whose manager has the money for it only once the first one's sale is made. */
  const paidByFirst = async (c: Cast) => {
    if (came.has(NEEDED.needsFirst)) return;
    const x = await apart(c, NEEDED.needsFirst, 30, (u, q, r, dq, dr) => c.cost(u, r, dr) > BUDGET + 6 && c.cost(u, r, dr) - P(dq) + P(q) <= BUDGET - 6);
    if (x) plan(NEEDED.needsFirst, { l: c.l, uid: x.u, symbol: x.q, is: ['won'], when: 'later' }, { l: c.l, uid: x.u, symbol: x.r, is: ['won'], when: 'later' });
  };

  /** One claim on one stock, paid by a busy one. */
  const one = (c: Cast, ok: (s: string) => boolean) => choose<[string, string, string]>([() => c.managers(), ([u]) => c.held(u).filter(canBeBusy), () => c.free().filter(ok)], (u, d, s) => c.fits(u, s, d));

  /** The one ahead takes the first choice, so the second one runs. */
  const beatenTo = async (cs: Cast[]) => {
    if (came.has(NEEDED.lostFirst)) return;
    for (const c of cs) {
      const beaten = choose<[string, string, string, string, string, string]>([() => c.managers(), ([y]) => c.managers().filter((x) => c.order.indexOf(x) > c.order.indexOf(y)), ([y]) => c.held(y).filter(canBeBusy), ([, x]) => c.held(x).filter(canBeBusy), () => c.free().filter(canBeQuiet), () => c.free().filter(canBeBusy)],
        (y, x, dy, dx, q, r) => c.fits(y, q, dy) && c.fits(x, q, dx) && c.fits(x, r, dx));
      if (beaten) {
        const [y, x, dy, dx, q, r] = beaten;
        take(c, [y, x], [q, r]); [dy, dx, r].forEach(isBusy); hush(q, 30);
        await claim(c.l, x, q, dx);
        await claim(c.l, x, r, dx);
        await claim(c.l, y, q, dy);
        plan(NEEDED.lostFirst, { l: c.l, uid: y, symbol: q, is: ['won'], when: 'later' }, { l: c.l, uid: x, symbol: q, is: ['lost'], when: 'later' }, { l: c.l, uid: x, symbol: r, is: ['won'], when: 'later' });
        return;
      }
    }
    skip(NEEDED.lostFirst, cs[0].l);
  };

  /**
   * The one ahead waits with both choices; the one behind can have the second, which waits for no price, at once. Budget is
   * tried until it came up there, whatever the other leagues had: there, money decides who can have the stock.
   */
  const behindWins = async (all: Cast[]) => {
    for (const cs of [all.filter((c) => c.l === B && !came.has(inLeague(NEEDED.behindWins, B))), all.filter((c) => c.l !== B && !came.has(NEEDED.behindWins))]) if (cs.length) await behindWinsIn(cs);
  };
  const behindWinsIn = async (cs: Cast[]) => {
    for (const c of cs) {
      const got = choose<[string, string, string, string, string, string]>([() => c.managers(), ([x]) => c.managers().filter((y) => c.order.indexOf(y) > c.order.indexOf(x)), ([x]) => c.held(x).filter(canBeBusy), ([, y]) => c.held(y).filter(canBeBusy), () => c.free().filter(canBeQuiet), () => c.free().filter(canBeBusy)],
        (x, y, dx, dy, q, r) => c.fits(x, q, dx) && c.fits(x, r, dx) && c.fits(y, r, dy));
      if (!got) continue;
      const [x, y, dx, dy, q, r] = got;
      take(c, [x, y], [q, r]); [dx, dy, r].forEach(isBusy); hush(q, 30);
      await claim(c.l, x, q, dx);
      await claim(c.l, x, r, dx);
      await claim(c.l, y, r, dy);
      plan(NEEDED.behindWins, { l: c.l, uid: y, symbol: r, is: ['won'], when: 'opening' }, { l: c.l, uid: x, symbol: r, is: ['lost'], when: 'opening' }, { l: c.l, uid: x, symbol: q, is: ['won'], when: 'later' });
      return;
    }
    skip(NEEDED.behindWins, cs[0].l);
  };

  // ── Monday's opening: first and second choices ──────────────────────────────────────────────────────────────────
  await evening(MON);
  down(0, 4, 'timeout', undefined, zero(MON));
  down(25, 35, 'refuse');
  const e2 = await cast(E), b2 = await cast(B), t2 = await cast(T);
  await beatenTo([b2, t2, e2]);
  // equal stakes: one that fills at once
  const atOnce = choose<[string, string, string]>([() => e2.managers(), ([u]) => e2.held(u).filter(canBeBusy), () => e2.free().filter(canBeBusy)], () => true);
  if (atOnce) {
    const [u, d, s] = atOnce;
    take(e2, [u], [s]); isBusy(d); isBusy(s);
    await claim(E, u, s, d);
    plan(NEEDED.both, { l: E, uid: u, symbol: s, is: ['won'], when: 'opening' });
    if (outage) plan(fails.held, { l: E, uid: u, symbol: s, is: ['won'], within: [4, 5] });
  } else skip(NEEDED.both, E);
  const both = await pair(e2, NEEDED.sameSale, 30);
  if (both && outage) plan(fails.woke, { l: E, uid: both.u, symbol: both.q, is: ['won'], within: [35, 36], byDay: true });
  if (both) plan(NEEDED.sameSale, { l: E, uid: both.u, symbol: both.q, is: ['won'], when: 'later' }, { l: E, uid: both.u, symbol: both.r, is: ['void'], when: 'later' });
  const dear = await apart(b2, NEEDED.worse, 30, (u, q, r, _dq, dr) => P(r) > P(dr) * 1.03 && b2.fits(u, r, dr) && BUDGET - b2.cost(u, r, dr) < 1.8 * P(q));
  if (dear) plan(NEEDED.worse, { l: B, uid: dear.u, symbol: dear.q, is: ['won'], when: 'later' }, { l: B, uid: dear.u, symbol: dear.r, is: ['won', 'failed'], when: 'later' });
  const costsNothing = (c: Cast) => (u: string, _q: string, r: string, _dq: string, dr: string) => c.l.mode === 'budget_cap' ? P(r) < P(dr) * 0.97 : c.fits(u, r, dr);
  for (const c of [e2, t2, b2]) {
    const x = await apart(c, NEEDED.noWorse, 30, costsNothing(c));
    if (x) plan(NEEDED.noWorse, { l: c.l, uid: x.u, symbol: x.r, is: ['won'], when: 'opening' }, { l: c.l, uid: x.u, symbol: x.q, is: ['won'], when: 'later' });
  }
  const tier = await pair(t2, NEEDED.sameSale, 30);
  if (tier) plan(NEEDED.sameSale, { l: T, uid: tier.u, symbol: tier.q, is: ['won'], when: 'later' }, { l: T, uid: tier.u, symbol: tier.r, is: ['void'], when: 'later' });
  await nearMiss([t2, b2, e2]);
  await until(reg(MON) + 60 * MIN);
  await settled(MON);

  // ── Tuesday's opening: quiet sales, and what others can do meanwhile ─────────────────────────────────────────────────────────────────────────────────────────────
  await evening(TUE);
  down(35, 50);
  const e1 = await cast(E), b1 = await cast(B), t1 = await cast(T);
  // price tiers: a busy stock, paid by a quiet one; and one that fits none of its manager's slots
  const live = choose<[string, string, string, string, string]>([() => t1.managers(), ([u]) => t1.held(u).filter(canBeQuiet), () => t1.free().filter(canBeBusy), ([u]) => t1.managers().filter((x) => x !== u), ([, , , v]) => t1.held(v).filter(canBeBusy)],
    (u, d, s, v, dv) => t1.fits(u, s, d) && t1.fits(v, s, dv));
  if (live) {
    const [u, d, s, v, dv] = live;
    take(t1, [u, v], [s]);
    isBusy(s); isBusy(dv); hush(d, 60);
    await claim(T, u, s, d);
    plan(NEEDED.sale, { l: T, uid: u, symbol: s, is: ['won'], when: 'later' });
  } else skip(NEEDED.sale, T);
  const hopeless = choose<[string, string, string]>([() => t1.managers(), ([u]) => t1.held(u).filter(canBeQuiet), () => t1.free().filter(canBeBusy)],
    (u, d, s) => { const x = t1.slots.find((y) => y.id === t1.slotOf(u, d))!; return !slotTakes(x, P(s) * 0.97) && !slotTakes(x, P(s) * 1.03) && t1.managers().some((v) => v !== u && t1.held(v).some((dv) => canBeBusy(dv) && dv !== d && t1.fits(v, s, dv))); });
  let after: { v: string; s: string; dv: string } | null = null;
  if (hopeless) {
    const [u, d, s] = hopeless, v = t1.managers().find((x) => x !== u && t1.held(x).some((dv) => canBeBusy(dv) && dv !== d && t1.fits(x, s, dv)))!;
    after = { v, s, dv: t1.held(v).find((dv) => canBeBusy(dv) && dv !== d && t1.fits(v, s, dv))! };
    take(t1, [u, v], [s]);
    isBusy(s); isBusy(after.dv); hush(d, 60);
    await claim(T, u, s, d);
    plan(NEEDED.noSlot, { l: T, uid: u, symbol: s, is: ['failed:no_eligible_slot'], when: 'opening' });
  } else skip(NEEDED.noSlot, T);
  // budget: the one ahead waits for the stock they sell, the one behind could pay now
  const two = choose<[string, string, string, string, string]>([() => b1.order, ([a]) => b1.order.slice(b1.order.indexOf(a) + 1), ([a]) => b1.held(a).filter(canBeQuiet), ([, z]) => b1.held(z).filter(canBeBusy), () => b1.free().filter(canBeBusy)],
    (a, z, da, dz, s) => b1.fits(a, s, da) && b1.fits(z, s, dz));
  if (two) {
    const [a, z, da, dz, s] = two;
    take(b1, [a, z], [s]);
    isBusy(dz); isBusy(s); hush(da, 45);
    await claim(B, z, s, dz);
    await claim(B, a, s, da);
    plan(NEEDED.behind, { l: B, uid: a, symbol: s, is: ['won'], when: 'later' }, { l: B, uid: z, symbol: s, is: ['lost'], when: 'later' });
  } else skip(NEEDED.behind, B);
  await paidByFirst(b1);
  // equal stakes: one that waits while its sale is locked; and a second choice someone else buys
  const locked = choose<[string, string, string, string]>([() => e1.managers(), ([u]) => e1.held(u).filter(canBeBusy), () => e1.free().filter(canBeQuiet), () => e1.free().filter(canBeBusy)], () => true);
  if (locked) {
    const [m2, d, q, f] = locked;
    take(e1, [m2], [q, f]); isBusy(d); isBusy(f); hush(q, 60);
    await claim(E, m2, q, d);
    plan(NEEDED.quiet, { l: E, uid: m2, symbol: q, is: ['won'], when: 'later' });
  } else skip(NEEDED.quiet, E);
  const fallback = await pair(e1, NEEDED.fallbackSold, 30, (u) => e1.managers().some((v) => v !== u && e1.held(v).some(canBeBusy)));
  const buyer = fallback && e1.managers().map((v) => ({ v, d: e1.held(v).find(canBeBusy) })).find((x) => x.d);
  if (fallback && buyer) {
    e1.used.add(buyer.v);
    isBusy(buyer.d!);
    plan(NEEDED.fallbackSold, { l: E, uid: fallback.u, symbol: fallback.q, is: ['won'], when: 'later' }, { l: E, uid: fallback.u, symbol: fallback.r, is: ['failed:symbol_owned'], when: 'later' });
  }
  const m3 = e1.managers().find((u) => e1.held(u).some(canBeBusy));
  await behindWins([b1]);
  await nearMiss([t1, b1]);
  const shape = (r: Reply, s: string) => JSON.stringify(r.data ?? String(r.error)).replaceAll(s, 'S').replace(/-?\d+(\.\d+)?/g, 'n').replace(/"n-n-nT[^"]*"/g, '"t"');
  /** Everything a buyer can try while the stock is claimed. */
  const tryIt = async (first: boolean) => {
    if (live) {
      const [u, , s, v, dv] = live;
      await swap(T, v, s, dv, 'refused', 'buy what waits');
      await swap(T, v, s, t1.held(u)[0], 'refused', 'buy what waits');
      // a preview is free, so it may not tell: the same answer as for a stock nobody claimed
      const other = t1.free().find((x) => canBeBusy(x) && x !== after?.s)!;
      if (other) for (const body of [(x: string) => ({ action: 'preview', symbol: x }), (x: string) => ({ action: 'preview', rows: [{ symbol: x, price: 50 }] })]) {
        const [a, o] = [shape(await trade(v, T, body(s))(), s), shape(await trade(v, T, body(other))(), other)];
        if (a !== o) facts.surprises.push({ week: 1, at: clock.now(), what: `A preview of ${s}, which a waiting claim holds, differs from one of ${other}, which nobody claimed.`, expected: o.slice(0, 300), found: a.slice(0, 300) });
      }
      const de = m3 && e1.held(m3).find((x) => canBeBusy(x));
      if (first && de && e1.free().includes(s)) { isBusy(de); await swap(E, m3, s, de, 'ok'); }
    }
    if (locked) {
      const [m2, d, q, f] = locked;
      await sell(E, m2, d, 'refused', 'sell what pays');
      await swap(E, m2, f, d, 'refused', 'sell what pays');
      await cancel(E, m2, q, 'refused');
    }
  };
  await until(opens(TUE) + 10_000);
  if (locked) await sell(E, locked[0], locked[1], 'refused', 'sell what pays');
  await until(opens(TUE) + 5 * MIN + 10_000);
  if (two) {
    // the one ahead waits for a price, the one behind for them: neither can read why, and all they can read is the same
    const [a, z, , , s] = two;
    const read = async (u: string) => {
      const own = async (cols: string) => { const r = await w.as(u).from('claims').select(cols).eq('league_id', B.id).eq('symbol', s).eq('user_id', u); return r.error ? (r.error.code === '42501' ? 'refused' : `another error: ${r.error.code}`) : JSON.stringify(r.data); }; // (42501: no right to read it)
      return new Map([['their own claim that waits', await own('status, stage, waiting_since, reason, run_date')], ['why it waits', await own('wait_reason')]]);
    };
    const first = await read(a);
    if (!first.get('their own claim that waits')!.includes('"waiting"')) throw new Error(`the claim of ${name(a)} on ${s} should be one that waits: ${first.get('their own claim that waits')}`);
    first.set('why it waits', 'refused');
    for (const u of [a, z]) facts.looks.push({ at: clock.now(), league: B.id, reader: u, did: u === a ? 'a claim began to wait' : 'a manager ahead claimed the same stock and waits for its price', before: first, after: await read(u) });
  }
  await tryIt(true);
  if (after) await swap(T, after.v, after.s, after.dv, 'ok');
  if (fallback && buyer) await swap(E, buyer.v, fallback.r, buyer.d!, 'ok');
  if (extended) { await until(opens(TUE) + 6 * HOUR + 10_000); await tryIt(false); }
  await until(reg(TUE) + 30 * MIN + 10_000);
  await tryIt(false);
  await until(reg(TUE) + 80 * MIN);
  await settled(TUE);

  // ── Tuesday late morning: places are opened for Wednesday ────────────────────────────────────────────────────────
  const soldAt = reg(TUE) + 92 * MIN, sellers = await cast(E);
  // equal stakes: two sales that bring in the same amount (each at what was paid for it), two that do not, and one
  const rows = (await readLedger(w, E.id)).rows, paid = (u: string, s: string) => rows.filter((x) => x.user === u && x.symbol === s && x.kind !== 'sell').pop()!;
  const cents = (u: string, s: string) => Math.round(paid(u, s).qty * paid(u, s).price * 100);
  const same = choose<[string, string, string]>([() => sellers.managers(), ([u]) => sellers.held(u), ([u]) => sellers.held(u)], (u, x, y) => cents(u, x) === cents(u, y));
  if (same) for (const s of same.slice(1)) w.prices.pin(s, soldAt - 2 * MIN, soldAt + 20 * MIN, paid(same[0], s).price);
  await until(soldAt + 5_000);
  const equal = same ? same[0] : null, rest = sellers.managers().filter((u) => u !== equal && sellers.held(u).length === 3);
  if (same) for (const s of same.slice(1)) await sell(E, equal!, s, 'ok');
  if (rest[0]) for (const s of sellers.held(rest[0]).slice(0, 2)) await sell(E, rest[0], s, 'ok');
  if (rest[1]) await sell(E, rest[1], sellers.held(rest[1])[0], 'ok');
  const inB = await cast(B), inT = await cast(T);
  const byRest = (c: Cast, u: string) => Math.min(...c.held(u).map((s) => P(s)));
  const poorest = [...inB.managers()].filter((u) => inB.held(u).length === 3).sort((x, y) => byRest(inB, x) - byRest(inB, y));
  for (const u of poorest.slice(0, 2)) for (const s of [...inB.held(u)].sort((x, y) => P(y) - P(x)).slice(0, 2)) await sell(B, u, s, 'ok');
  const tierSellers = inT.managers().filter((u) => inT.held(u).length === 3);
  if (tierSellers[0]) for (const s of inT.held(tierSellers[0]).slice(0, 2)) await sell(T, tierSellers[0], s, 'ok');
  if (tierSellers[1]) await sell(T, tierSellers[1], inT.held(tierSellers[1])[0], 'ok');

  // ── Wednesday's opening: open places, and room for the first choice ──────────────────────────────────────────────
  await evening(WED);
  down(0, 15, 'timeout', undefined, zero(WED));
  down(28, 38, 'refuse', /trades\/latest/);
  const e3 = await cast(E), b3 = await cast(B), t3 = await cast(T);
  if (equal) {
    const x = await bare(e3, NEEDED.room, 2, 30, 'busy', undefined, [equal]);
    if (x) plan(NEEDED.room, { l: E, uid: x.u, symbol: x.r, is: ['won'], when: 'opening' }, { l: E, uid: x.u, symbol: x.q, is: ['won'], when: 'later' });
  } else skip(NEEDED.room, E);
  const unequal = await bare(e3, NEEDED.noRoom, 2, 30, 'busy');
  if (unequal) plan(NEEDED.noRoom, { l: E, uid: unequal.u, symbol: unequal.q, is: ['won'], when: 'later' }, { l: E, uid: unequal.u, symbol: unequal.r, is: ['won'], when: 'later' });
  const single = await bare(e3, NEEDED.onePlace, 1, 30, 'quiet');
  if (single) plan(NEEDED.onePlace, { l: E, uid: single.u, symbol: single.q, is: ['won'], when: 'later' }, { l: E, uid: single.u, symbol: single.r, is: ['failed:roster_full', 'failed:no_proceeds'], when: 'later' });
  const full = choose<[string, string]>([() => e3.managers().filter((u) => e3.places(u) === 0), () => e3.free().filter(canBeQuiet)], () => true);
  if (full) {
    const [u, q] = full;
    take(e3, [u], [q]); hush(q, 30);
    await claim(E, u, q, null);
    plan(NEEDED.noMoney, { l: E, uid: u, symbol: q, is: ['failed:no_proceeds', 'failed:roster_full'], when: 'opening' });
  } else skip(NEEDED.noMoney, E);
  // budget: money for a little over, and a little under, twice the first choice's price
  const left = (u: string, q: string, r: string) => (BUDGET - b3.cost(u, r, null)) / P(q);
  const over = await bare(b3, NEEDED.room, 2, 30, 'busy', (u, q, r) => left(u, q, r) > 2.05 && left(u, q, r) < 2.3);
  if (over) plan(NEEDED.room, { l: B, uid: over.u, symbol: over.r, is: ['won'], when: 'opening' }, { l: B, uid: over.u, symbol: over.q, is: ['won'], when: 'later' });
  const under = await bare(b3, NEEDED.noRoom, 2, 30, 'busy', (u, q, r) => left(u, q, r) < 1.95 && left(u, q, r) > 1.6);
  if (under) plan(NEEDED.noRoom, { l: B, uid: under.u, symbol: under.q, is: ['won'], when: 'later' }, { l: B, uid: under.u, symbol: under.r, is: ['won'], when: 'later' });
  await paidByFirst(b3);
  // price tiers: a slot with a price range is never clearly room
  const ranged = await bare(t3, NEEDED.noRoom, 2, 30, 'busy');
  if (ranged) plan(NEEDED.noRoom, { l: T, uid: ranged.u, symbol: ranged.r, is: ['won', 'failed'], when: 'later' });
  const moves = await apart(t3, NEEDED.worse, 30, (u, _q, r, _dq, dr) => t3.places(u) === 1 && t3.freeSlots(u).some((x) => t3.near(x.id, r)) && !slotTakes(t3.slots.find((x) => x.id === t3.slotOf(u, dr))!, P(r)));
  if (moves) plan(NEEDED.worse, { l: T, uid: moves.u, symbol: moves.q, is: ['won'], when: 'later' }, { l: T, uid: moves.u, symbol: moves.r, is: ['won'], when: 'later' });
  const past = outage && one(b3, canBeBusy);
  if (past) {
    const [u, d, x] = past;
    take(b3, [u], [x]); isBusy(d); isBusy(x);
    await claim(B, u, x, d);
    plan(fails.late, { l: B, uid: u, symbol: x, is: ['won'], within: [15, 16] });
  }
  await behindWins([t3, e3, b3]);
  await nearMiss([t3, b3]);
  await until(reg(WED) + 90 * MIN);
  await settled(WED);

  // ── Thursday's opening: where the first price of the day comes from ──────────────────────────────────────────────
  await evening(THU);
  const e4 = await cast(E), b4 = await cast(B), t4 = await cast(T);
  if (outage) {
    down(18, 26, 'refuse', /quotes\/latest/);
    down(15, 25, 'timeout', /stocks\/[^/]+\/bars$/);
    // the supplier stops taking one name, for an hour: the stock that pays for the claim of the one ahead
    const x = choose<[string, string, string, string, string]>([() => t4.managers(), ([a]) => t4.managers().filter((z) => t4.order.indexOf(z) > t4.order.indexOf(a)), ([a]) => t4.held(a).filter((s) => !busy.has(s) && (!extended || (kind(s) === 'busy' && !quiet.has(s)))), ([, z]) => t4.held(z).filter(canBeBusy), () => t4.free().filter((s) => canBeBusy(s) && (!extended || kind(s) === 'busy'))],
      (a, z, da, dz, s) => t4.fits(a, s, da) && t4.fits(z, s, dz));
    if (x) {
      const [a, z, da, dz, s] = x;
      take(t4, [a, z], [s]); quiet.add(da); isBusy(dz); isBusy(s);
      w.prices.faults.push({ kind: 'bad', from: zero(THU), to: zero(THU) + 60 * MIN, symbols: [da] });
      say(`the price supplier takes no request with ${da} in it for the first hour of ${THU}${extended ? ', from 9:00 PM on' : ''}`);
      await claim(T, z, s, dz);
      await claim(T, a, s, da);
      plan(fails.ahead, { l: T, uid: a, symbol: s, is: ['won'], within: [60, 61] }, { l: T, uid: z, symbol: s, is: ['lost'], within: [60, 61] });
    } else skip(DOWN.ahead, T);
  }
  const beside = outage && one(e4, canBeBusy);
  if (beside) {
    const [u, d, x] = beside;
    take(e4, [u], [x]); isBusy(d); isBusy(x);
    await claim(E, u, x, d);
    plan(fails.alone, { l: E, uid: u, symbol: x, is: ['won'], within: [extended ? 0 : 1, 3] });
  }
  await paidByFirst(b4);
  // budget: the second choice goes to someone ahead in the same run
  const taken = choose<[string, string, string, string, string, string]>([() => b4.managers(), ([y]) => b4.managers().filter((x) => b4.order.indexOf(x) > b4.order.indexOf(y)), ([y]) => b4.held(y).filter(canBeBusy), ([, x]) => b4.held(x).filter(canBeBusy), () => b4.free().filter(canBeQuiet), () => b4.free().filter(canBeBusy)],
    (y, x, dy, dx, q, r) => b4.fits(y, r, dy) && b4.fits(x, q, dx) && b4.fits(x, r, dx));
  if (taken) {
    const [y, x, dy, dx, q, r] = taken;
    take(b4, [y, x], [q, r]); [dy, dx, r].forEach(isBusy); hush(q, 30);
    await claim(B, x, q, dx);
    await claim(B, x, r, dx);
    await claim(B, y, r, dy);
    plan(NEEDED.secondGone, { l: B, uid: y, symbol: r, is: ['won'], when: 'opening' }, { l: B, uid: x, symbol: r, is: ['lost'], when: 'opening' }, { l: B, uid: x, symbol: q, is: ['won'], when: 'later' });
  } else skip(NEEDED.secondGone, B);
  let leaves: { u: string; q: string; r: string } | null = null;
  for (const c of [b4, t4, e4]) {
    leaves = await pair(c, NEEDED.notDraftable, 30);
    if (leaves) { plan(NEEDED.notDraftable, { l: c.l, uid: leaves.u, symbol: leaves.q, is: ['failed:not_draftable'] }, { l: c.l, uid: leaves.u, symbol: leaves.r, is: ['won'] }); break; }
  }
  // two stocks that each have a price for ten minutes of the night, an hour apart; by day, from different minutes
  const blink = choose<[string, string, string]>([() => e4.managers(), ([u]) => e4.held(u).filter((s) => canBeQuiet(s) && canBeBusy(s)), () => e4.free().filter((s) => canBeQuiet(s) && canBeBusy(s))], () => true);
  if (blink) {
    const [u, d, s] = blink;
    take(e4, [u], [s]);
    for (const [x, from, minutes] of [[s, 60, 10], [d, 120, 20]] as const) {
      quiet.add(x);
      if (extended) w.prices.faults.push({ kind: 'unpriced', from: opens(THU), to: opens(THU) + from * MIN, symbols: [x] }, { kind: 'unpriced', from: opens(THU) + (from + 10) * MIN, to: reg(THU), symbols: [x] });
      w.prices.quiet({ symbols: [x], from: reg(THU), to: reg(THU) + minutes * MIN, quote: 'wide', elsewhere: false });
    }
    say(`${s} and ${d} never have a price at the same time before ${extended ? 'the morning' : '9:50'}`);
    await claim(E, u, s, d);
    plan(NEEDED.notTogether, { l: E, uid: u, symbol: s, is: ['won'], when: 'later' });
  } else skip(NEEDED.notTogether, E);
  const sources: Array<[string, number, { quote: 'none' | 'narrow' | 'wide'; elsewhere: boolean }, Cast[]]> = [
    [NEEDED.lateTrade, 13, { quote: 'wide', elsewhere: false }, [e4, t4]],
    [NEEDED.narrowLater, 20, { quote: 'wide', elsewhere: false }, [e4]],
    [NEEDED.narrow, 60, { quote: 'narrow', elsewhere: false }, [t4, b4]],
    [NEEDED.elsewhere, 90, { quote: 'wide', elsewhere: true }, [e4, t4]],
  ];
  for (const [what, minutes, how, where] of sources) {
    for (const c of where) {
      const x = one(c, canBeQuiet);
      if (!x) { skip(what, c.l); continue; }
      const [u, d, s] = x;
      take(c, [u], [s]); isBusy(d); hush(s, minutes, how);
      if (what === NEEDED.narrowLater) w.prices.quiet({ symbols: [s], from: reg(THU) + 20 * MIN, to: reg(THU) + 70 * MIN, quote: 'narrow', elsewhere: false });
      await claim(c.l, u, s, d);
      plan(what, { l: c.l, uid: u, symbol: s, is: ['won'] });
    }
  }
  await beatenTo([b4, t4, e4]);
  await behindWins([t4, b4, e4]);
  await nearMiss([t4, b4, e4]);
  await until(opens(THU) + 10 * MIN + 10_000);
  // as the nightly refresh of the stock list would: this stock no longer qualifies
  if (leaves) { gone.add(leaves.q); await w.leaveList(leaves.q); say(`${leaves.q} leaves the list of stocks that can be drafted`); }
  await until(reg(THU) + 100 * MIN);
  await settled(THU);

  // ── Friday: no price all day; then the weekend, a new claim order, and Monday ────────────────────────────────────
  await evening(FRI);
  const e5 = await cast(E), t5 = await cast(T);
  const allDay = (w.prices.regular(FRI).close - reg(FRI)) / MIN;
  const never = choose<[string, string, string, string, string]>([() => e5.managers(), () => e5.managers(), ([u]) => e5.held(u).filter(canBeBusy), ([, v]) => e5.held(v).filter(canBeBusy), () => e5.free().filter(canBeQuiet)], () => true);
  const dropped = one(t5, (s) => canBeQuiet(s) && s !== never?.[4]);
  if (never) {
    const [u, v, du, dv, q] = never;
    isBusy(du); isBusy(dv); hush(q, allDay);
    await claim(E, u, q, du);
    await claim(E, v, q, dv);
  } else skip(NEEDED.carried, E);
  if (dropped) { isBusy(dropped[1]); hush(dropped[2], allDay); await claim(T, dropped[0], dropped[2], dropped[1]); }
  await until(reg(FRI) + 2 * HOUR + 10_000);
  if (dropped) await cancel(T, dropped[0], dropped[2], 'refused');
  await until(reg(NEXT) - 45.5 * HOUR); // Saturday, noon ET
  for (const l of leagues) say(`${l.name}: after week 1 the line is ${(await lineOf(l)).map(name).join(', ')}`);
  if (dropped) await cancel(T, dropped[0], dropped[2], 'ok');
  await until(reg(NEXT) + 30 * MIN);
  if (never) {
    const got = (await w.sqlOwner.query<{ status: string; run_date: string }>(`select status, run_date::text from claims where league_id = $1 and symbol = $2 and run_date = $3 order by status`, [E.id, never[4], NEXT])).rows;
    const text = got.map((x) => `${x.status} ${x.run_date}`).join(', ');
    say(`the claims carried over the weekend: ${text}`);
    if (text === `lost ${NEXT}, won ${NEXT}`) came.add(NEEDED.carried); else facts.notPlayed.push(`${NEEDED.carried}: ${text}`);
  }

  if (outage) {
    // ── a quiet Tuesday: over twenty claimed stocks do not trade on our feed ──────────────────────────────
    await evening('2027-01-12');
    let n = 0;
    const casts = [await cast(E), await cast(B), await cast(T)];
    for (const [what, minutes, within] of [[DOWN.inTime, 17, [17, 17]], [DOWN.firstLate, 1, [3, 3]]] as Array<[string, number, [number, number]]>) {
      const c = casts.find((x) => one(x, canBeQuiet));
      if (!c) { skip(what, E); continue; }
      const [u, d, s] = one(c, canBeQuiet)!;
      take(c, [u], [s]); isBusy(d); hush(s, minutes);
      await claim(c.l, u, s, d); // their first choice
      plan(what, { l: c.l, uid: u, symbol: s, is: ['won'], within });
    }
    for (const c of casts) {
      const l = c.l;
      for (const u of c.order) {
        const d = c.held(u).find(canBeBusy);
        if (!d) continue;
        isBusy(d);
        const list = c.free().filter((x) => (canBeQuiet(x) || quiet.has(x)) && c.fits(u, x, d)).sort((a, b) => Number(quiet.has(a)) - Number(quiet.has(b)));
        // One of each manager's trades on the other exchanges: the LAST by name, and their first claim. A run reads by
        // name, so this is the stock it would starve; and only a first claim cannot wait for one of their own.
        const far = l === E ? undefined : list.filter((x) => !quiet.has(x)).sort().pop();
        for (const s of [...(far ? [far] : []), ...list.filter((x) => x !== far)].slice(0, c.used.has(u) ? 4 : 5)) {
          c.claimed.add(s);
          if (!quiet.has(s)) { hush(s, 60, { quote: 'wide', elsewhere: s === far }); n++; } // most of them trade nowhere: asking for those again and again must not keep the others waiting
          await claim(l, u, s, d);
        }
      }
    }
    await until(reg(day) + 30 * MIN);
    const over = w.scheduler.runs.filter((r) => r.fn === 'claims-run' && r.at >= reg(day) + 15 * MIN && r.at < reg(day) + 25 * MIN && [...quiet].some((s) => w.prices.leftUnread(s, r.at, false, { run: r.no }))).map((r) => r.at);
    say(`${n} quiet stocks claimed; the runs that left some unread: ${over.map((t) => new Date(t).toISOString().slice(11, 16)).join(', ') || 'none'}`);
    if (over.length) came.add(fails.capped);
    await settled(day);

    // ── Wednesday: no run can save anything until 9:50. That minute has two when claims_run_check comes first: it calls the
    // job as well, every five minutes while a league is late. The first run settles the opening, and the second fills what that
    // one left waiting. When claims_run comes first no league is late any more, and the next run is 9:51's ──────────────────────
    await evening('2027-01-13');
    const e = await cast(E), t = await cast(T);
    const on = one(e, canBeBusy);
    if (on) { take(e, [on[0]], [on[2]]); isBusy(on[1]); isBusy(on[2]); await claim(E, on[0], on[2], on[1]); }
    const late = one(e, canBeQuiet);
    if (late) { take(e, [late[0]], [late[2]]); isBusy(late[1]); hush(late[2], 13); await claim(E, late[0], late[2], late[1]); }
    if (extended && on) plan(fails.unsaved, { l: E, uid: on[0], symbol: on[2], is: ['won'], within: [20, 20] });
    else if (on && late) plan(DOWN.unsaved, { l: E, uid: on[0], symbol: on[2], is: ['won'], within: [20, 20] }, { l: E, uid: late[0], symbol: late[2], is: ['won'], within: [20, 21] });
    else skip(DOWN.unsaved, E);
    w.dbFaults.push({ from: zero(day), to: zero(day) + 20 * MIN, method: 'POST', match: /\/rpc\/commit_claims_run/, hits: 0 });
    say(`no claims run can save anything for the first 20 minutes of ${day}`);
    // the hold is for the league with claims, and for ten minutes; a league with none trades from the open
    const inE = one(e, canBeBusy), inT = one(t, canBeBusy);
    await until(zero(day) + 5 * MIN + 10_000);
    if (inE) await swap(E, inE[0], inE[2], inE[1], 'refused', 'swap in the hold');
    if (inT) await swap(T, inT[0], inT[2], inT[1], 'ok');
    await until(zero(day) + 12 * MIN + 10_000);
    if (inE) await swap(E, inE[0], inE[2], inE[1], 'ok');
    await until(reg(day) + 30 * MIN);
    await settled(day);
    if (!extended && on && late) {
      // and those runs did share the minute (or, in the other order, one had it to itself): else the scene was not played
      const at = w.scheduler.runs.filter((r) => r.at === reg(day) + 20 * MIN), place = (job: string) => at.findIndex((r) => r.job === job);
      const runs = at.filter((r) => r.fn === 'claims-run').length, want = place('claims_run_check') < place('claims_run') ? 2 : 1;
      say(`runs of the claims job at 9:50: ${runs}`);
      if (runs !== want) facts.missing.push(`${want} runs of the claims job at 9:50, the first minute one could be saved (there were ${runs})`);
    }
  }

  const wanted: string[] = outage ? Object.entries(fails).filter(([k]) => !extended || (k !== 'firstLate' && k !== 'inTime')).map(([, what]) => what) : [...Object.values(NEEDED) as string[], ...(extended ? [NIGHT_ONLY] : [])];
  facts.missing.push(...wanted.filter((x) => !came.has(x)));
  if (!outage && !came.has(inLeague(NEEDED.behindWins, B))) facts.missing.push(inLeague(NEEDED.behindWins, B)); // money decides there, so another league's does not stand for it
  // a try that found nobody for it says nothing when a later one, in the same league, did
  facts.notPlayed = [...new Set(facts.notPlayed)].filter((x) => !came.has(x));
  return facts;
}

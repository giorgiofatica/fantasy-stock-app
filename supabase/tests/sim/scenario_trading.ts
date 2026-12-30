/**
 * ONE WEEK OF TRADING IN EACH KIND OF LEAGUE (not a test), stage 2 part 2: the same four managers play an
 * equal-stakes league, a budget league and a price-tier league side by side. Each drafts, trades through
 * one scored week, and is refused what its rules refuse: a stock over the budget, a stock outside the free
 * slot's prices, a buy with no slot free, a stock that has no price, and any trade while the market is
 * closed (before Monday's open, in the evening, and seconds after Friday's close).
 *
 * What a request should get is worked out here from the price world and the raw rows, before it is sent.
 */
import { clock } from './boot.ts';
import type { QuoteTest } from './added_hours.ts';
import { SYMBOLS, type World } from './world.ts';
import { playDraft } from './scenario_one_league.ts';
import { makeAct, type Reply, type Surprise } from './scenario_season.ts';
import { readLedger, type Slot, slotTakes } from './trading_checks.ts';

export const TRADERS = [1, 2, 3, 4].map((i) => ({ id: `00000000-0000-4000-8000-00000000002${i}`, name: `mgr${i}` }));
export const BUDGET = 300;
/** Three places, one each: up to $80, $80 to $140, and $140 up. */
export const TIERS = [{ price_min: null, price_max: 80 }, { price_min: 80, price_max: 140 }, { price_min: 140, price_max: null }];

const KINDS = [
  { mode: 'fixed_notional', name: 'equal stakes', draftAt: '2027-01-03T15:00:00Z', stake: { notional_per_slot: 10000 } },
  { mode: 'budget_cap', name: 'budget', draftAt: '2027-01-03T17:00:00Z', stake: { budget_amount: BUDGET } },
  { mode: 'price_tiers', name: 'price tiers', draftAt: '2027-01-03T19:00:00Z', stake: {} },
];

/** The ways a stock can miss a live price at night by one test alone, and a quote for a handful of shares, which is a live price. */
const ONE_TEST: Array<{ test: QuoteTest | 'handful'; name: string }> = [
  { test: 'wide', name: 'a swap for a stock whose quote is only too wide' },
  { test: 'old', name: 'a swap for a stock whose quote is only too old' },
  { test: 'empty', name: 'a swap for a stock whose quote has nothing on one side' },
  { test: 'handful', name: 'a swap for a stock whose quote is for a handful of shares' },
];

export interface TradingFacts {
  leagueId: string;
  leagueIds: string[];
  weeks: number[];
  steps: string[];
  surprises: Surprise[];
  actions: Map<string, { ok: number; refused: number }>;
  /** Planned moves nobody could make in one league, and what the week was meant to bring about and did not. */
  notPlayed: string[];
  missing: string[];
}

export interface OpenLeague { id: string; mode: string; name: string; draftAt: string }

/** Sign the four managers up and play the three leagues' drafts (Sunday 10 AM, noon and 2 PM ET). */
export async function openLeagues(w: World, say: (t: string) => void, act: ReturnType<typeof makeAct>): Promise<OpenLeague[]> {
  const m1 = TRADERS[0];
  clock.set('2027-01-03T13:30:00Z'); // Sunday 8:30 AM ET, before the first draft room opens
  w.prices.spreadPrices(SYMBOLS); // every price range has enough stocks, whatever the seed
  await w.seedMarket('2026-12-01', '2027-03-31');
  for (const m of TRADERS) await w.signUp(m.id, m.name);

  // ── three leagues, each created as the app creates it ───────────────────────────────────────
  const leagues: OpenLeague[] = [];
  for (const k of KINDS) {
    const boss = w.as(m1.id);
    const made = await boss.from('leagues').insert({
      name: `Sim ${k.name} ${w.opts.seed}`, commissioner_id: m1.id, invite_code: 'SIMXXX', num_participants: 4, num_rounds: 3,
      stake_mode: k.mode, ...k.stake, allow_undraftable: false, league_type: 'matchup',
      duration_days: 30, num_weeks: 4, playoff_teams: 2, draft_status: 'not_started', draft_date: k.draftAt,
    }).select().single();
    if (made.error || !made.data) throw new Error(`create ${k.name} league refused: ${made.error?.message}`);
    const league = made.data as { id: string; invite_code: string };
    const seat = await boss.from('league_members').insert({ league_id: league.id, user_id: m1.id, role: 'commissioner' });
    if (seat.error) throw new Error(`commissioner seat refused: ${seat.error.message}`);
    if (k.mode === 'price_tiers') {
      const slots = await boss.from('league_draft_slots').insert(TIERS.map((t, i) => ({ league_id: league.id, slot_index: i, slot_count: 1, ...t, category_id: null })));
      if (slots.error) throw new Error(`price tiers refused: ${slots.error.message}`);
    }
    for (const m of TRADERS.slice(1)) {
      await act('join', `${m.name} joins the ${k.name} league`, 'ok', () => w.as(m.id).functions.invoke('join-league', { body: { code: league.invite_code } }) as PromiseLike<Reply>);
    }
    leagues.push({ id: league.id, ...k });
  }

  for (const l of leagues) {
    await w.scheduler.runUntil(Date.parse(l.draftAt) + 30_000);
    await playDraft(w, l.id, TRADERS, '', say);
    const st = (await w.sqlOwner.query<{ s: string; n: number }>(
      `select draft_status s, (select count(*)::int from drafts where league_id = $1) n from leagues where id = $1`, [l.id])).rows[0];
    if (st.s !== 'completed' || st.n !== 12) throw new Error(`the ${l.name} draft did not finish (status ${st.s}, ${st.n} picks)`);
    say(`${l.name} draft over`);
  }
  w.phase = 'season';
  return leagues;
}

/** What the managers know of a league: the raw rows. */
export async function bookOf(w: World, leagueId: string) {
  const by = new Map(TRADERS.map((m) => [m.id, { stocks: [] as string[], spent: 0, slotOf: new Map<string, string | null>() }]));
  for (const e of (await readLedger(w, leagueId)).rows) {
    const x = by.get(e.user)!;
    x.spent += (e.kind === 'sell' ? -1 : 1) * e.qty * e.price;
    x.stocks = e.kind === 'sell' ? x.stocks.filter((s) => s !== e.symbol) : [...x.stocks, e.symbol];
    if (e.kind !== 'sell') x.slotOf.set(e.symbol, e.slot);
  }
  const taken = new Set([...by.values()].flatMap((x) => x.stocks));
  return { of: (uid: string) => by.get(uid)!, free: SYMBOLS.filter((s) => !taken.has(s)) };
}

export async function playTrading(w: World): Promise<TradingFacts> {
  const facts: TradingFacts = { leagueId: '', leagueIds: [], weeks: [1], steps: [], surprises: [], actions: new Map(), notPlayed: [], missing: [] };
  const say = (t: string) => { w.log.say(t); facts.steps.push(t); };
  const act = makeAct(facts, say, () => 1);
  const [m1, m2, m3, m4] = TRADERS;

  const leagues = await openLeagues(w, say, act);
  facts.leagueIds = leagues.map((l) => l.id);
  facts.leagueId = facts.leagueIds[0];
  const book = (leagueId: string) => bookOf(w, leagueId);
  const price = (s: string) => w.prices.priceAt(s, clock.now());
  const byPrice = (xs: string[]) => [...xs].sort((a, b) => price(a) - price(b) || (a < b ? -1 : 1));
  const trade = (m: { id: string }, leagueId: string, body: Record<string, unknown>) =>
    () => w.as(m.id).functions.invoke('record-trade', { body: { league_id: leagueId, ...body } }) as PromiseLike<Reply>;
  const extended = w.prices.hours === 'extended';
  /** Run the clock on; `added` is the same moment on the 23-hour day, which opens at 9 PM ET. */
  const until = (iso: string, added = iso) => w.scheduler.runUntil(Date.parse(extended ? added : iso));
  /** The slot a manager's stock sat in, as its row says (a price on a tier's edge fits two of them). */
  const slotOf = async (leagueId: string, uid: string, symbol: string): Promise<Slot> => {
    const L = await readLedger(w, leagueId);
    const row = L.rows.filter((e) => e.user === uid && e.symbol === symbol && e.kind !== 'sell').pop();
    const slot = L.slots.find((s) => s.id === row?.slot);
    if (!slot) throw new Error(`scenario: ${symbol} sits in no slot of the league`);
    return slot;
  };
  const range = (s: Slot) => (s.min == null ? `up to $${s.max}` : s.max == null ? `$${s.min} up` : `$${s.min} to $${s.max}`);
  const NEEDED = ['a buy over the budget', "a buy outside the free slot's prices", 'a buy with only the number of slots in the way', 'a swap seconds before the close', ...(extended ? ['a swap in the night', ...ONE_TEST.map((x) => x.name)] : [])];
  const played = new Set<string>();
  /** A planned move with nobody to make it: named in the report, never left out in silence. */
  const skip = (what: string, l: OpenLeague) => { facts.notPlayed.push(`${what} (${l.name})`); say(`not played: ${what} (${l.name})`); };

  // ── Monday, half a minute before the open: closed ───────────────────────────────────────────
  await until('2027-01-04T14:29:30Z', '2027-01-04T01:59:30Z');
  for (const l of leagues) {
    const b = await book(l.id);
    await act('sell while closed', `${m4.name} tries to sell ${b.of(m4.id).stocks[0]} before the open (${l.name})`, 'refused', trade(m4, l.id, { action: 'sell', symbol: b.of(m4.id).stocks[0] }));
  }

  // ── Wednesday 11:00 ET ──────────────────────────────────────────────────────────────────────
  await until('2027-01-06T16:00:00Z');
  // For ten minutes one free stock and one held stock per league have no price at all.
  const dark = new Map<string, { free: string; held: string }>();
  for (const l of leagues) {
    const b = await book(l.id);
    dark.set(l.id, { free: b.free[(w.opts.seed * 5) % b.free.length], held: b.of(m3.id).stocks[0] });
  }
  w.prices.faults.push({ kind: 'unpriced', from: clock.now(), to: clock.now() + 600_000, symbols: [...dark.values()].flatMap((d) => [d.free, d.held]) });
  const priced = (s: string) => w.prices.hasPrice(s, clock.now());
  for (const l of leagues) {
    const d = dark.get(l.id)!, b = await book(l.id);
    const other = b.free.find(priced)!, mine = b.of(m3.id).stocks.find(priced);
    await act('buy with no price', `${m3.name} tries to buy ${d.free}, which has no price (${l.name})`, 'refused', trade(m3, l.id, { action: 'buy', symbol: d.free }));
    await act('sell with no price', `${m3.name} tries to sell ${d.held}, which has no price (${l.name})`, 'refused', trade(m3, l.id, { action: 'sell', symbol: d.held }));
    await act('swap with no price', `${m3.name} tries to swap ${d.held}, which has no price, for ${other} (${l.name})`, 'refused', trade(m3, l.id, { action: 'swap', symbol: other, sell_symbol: d.held }));
    if (mine) await act('swap with no price', `${m3.name} tries to swap ${mine} for ${d.free}, which has no price (${l.name})`, 'refused', trade(m3, l.id, { action: 'swap', symbol: d.free, sell_symbol: mine }));
  }

  // ── Wednesday 11:20 ET: every stock has a price again ───────────────────────────────────────
  await until('2027-01-06T16:20:00Z');
  for (const l of leagues) {
    // the stock that had no price sells now
    await act('sell', `${m3.name} sells ${dark.get(l.id)!.held} (${l.name})`, 'ok', trade(m3, l.id, { action: 'sell', symbol: dark.get(l.id)!.held }));
    // a full roster: a plain buy has no slot to go into; a stock someone else holds, or one not held, is refused
    let b = await book(l.id);
    await act('buy with no free slot', `${m1.name} tries to buy ${byPrice(b.free)[0]} with every slot taken (${l.name})`, 'refused', trade(m1, l.id, { action: 'buy', symbol: byPrice(b.free)[0] }));
    await act('sell unheld', `${m1.name} tries to sell ${b.of(m2.id).stocks[0]}, which ${m2.name} holds (${l.name})`, 'refused', trade(m1, l.id, { action: 'sell', symbol: b.of(m2.id).stocks[0] }));

    // one manager sells a stock, then buys: first what the league's rule refuses, then what it allows. It is the first
    // manager and the first of their stocks, cheapest first, whose sale leaves both to try: mgr2 if they can.
    const seller = async () => {
      if (l.mode === 'fixed_notional') return { m: m2, gone: byPrice(b.of(m2.id).stocks)[0] };
      // in the price-tier league mgr3 has a second slot free already, so nothing would be refused for the one just freed
      for (const m of l.mode === 'budget_cap' ? [m2, m1, m4, m3] : [m2, m1, m4]) {
        for (const x of byPrice(b.of(m.id).stocks)) {
          if (l.mode === 'budget_cap') {
            // a little over is not enough: a price can move before the request is sent. What the sale brought always buys the stock back.
            if (b.free.some((f) => price(f) > (BUDGET - b.of(m.id).spent + price(x)) * 1.02)) return { m, gone: x };
          } else {
            const slot = await slotOf(l.id, m.id, x);
            if (b.free.some((f) => slotTakes(slot, price(f))) && b.free.some((f) => !slotTakes(slot, price(f)))) return { m, gone: x };
          }
        }
      }
      return { m: m2, gone: byPrice(b.of(m2.id).stocks)[0] };
    };
    const { m, gone } = await seller();
    await act('sell', `${m.name} sells ${gone} (${l.name})`, 'ok', trade(m, l.id, { action: 'sell', symbol: gone }));
    b = await book(l.id);
    const left = Math.round((BUDGET - b.of(m.id).spent) * 100) / 100;
    const cheap = byPrice(b.free);
    let target: string | undefined = cheap[Math.floor(cheap.length / 2)];
    if (l.mode === 'budget_cap') {
      const over = cheap.find((s) => price(s) > left);
      if (!over) skip(NEEDED[0], l);
      else played.add(NEEDED[0]);
      if (over) await act('buy over budget', `${m.name} tries to buy ${over} at $${price(over)} with $${left} left`, 'refused', trade(m, l.id, { action: 'buy', symbol: over }));
      target = cheap.filter((s) => price(s) <= left).pop(); // the dearest one the budget covers
    }
    if (l.mode === 'price_tiers') {
      // the slot a held stock sits in was set when it came in
      const freed = await slotOf(l.id, m.id, gone);
      const wrong = b.free.find((s) => !slotTakes(freed, price(s)));
      if (!wrong) skip(NEEDED[1], l);
      else played.add(NEEDED[1]);
      if (wrong) await act('buy outside the slot', `${m.name} tries to buy ${wrong} at $${price(wrong)} into the slot for ${range(freed)}`, 'refused', trade(m, l.id, { action: 'buy', symbol: wrong }));
      target = b.free.find((s) => slotTakes(freed, price(s)));
    }
    if (!target) skip('a buy into the slot just freed', l);
    else await act('buy', `${m.name} buys ${target} (${l.name})`, 'ok', trade(m, l.id, { action: 'buy', symbol: target }));
  }

  // The number of slots, on its own: in the budget league a manager with every slot taken trades a stock, dearest
  // first, for the cheapest free one, so there is money left. Only the slot limit can refuse one more.
  {
    const l = leagues.find((x) => x.mode === 'budget_cap')!;
    let b = await book(l.id);
    const [c0, c1] = byPrice(b.free);
    const fits = (m: { id: string }, x: string) => BUDGET - b.of(m.id).spent + price(x) - price(c0) > price(c1) * 1.02;
    const move = [m4, m1, m2, m3].filter((m) => b.of(m.id).stocks.length === 3)
      .flatMap((m) => byPrice(b.of(m.id).stocks).reverse().map((dear) => ({ m, dear }))).find((x) => fits(x.m, x.dear));
    if (!move) skip(NEEDED[2], l);
    else {
      const { m, dear } = move;
      await act('swap', `${m.name} swaps ${dear} for ${c0} (${l.name})`, 'ok', trade(m, l.id, { action: 'swap', symbol: c0, sell_symbol: dear }));
      b = await book(l.id);
      const more = byPrice(b.free)[0], left = Math.round((BUDGET - b.of(m.id).spent) * 100) / 100;
      if (price(more) > left) skip(NEEDED[2], l);
      else {
        played.add(NEEDED[2]);
        await act('buy a stock too many', `${m.name} tries to buy ${more} at $${price(more)} with every slot taken and $${left} left`, 'refused', trade(m, l.id, { action: 'buy', symbol: more }));
      }
    }
  }

  // ── Wednesday 8:00 PM ET: closed ────────────────────────────────────────────────────────────
  await until('2027-01-07T01:00:00Z');
  for (const l of leagues) {
    const b = await book(l.id);
    await act('buy while closed', `${m3.name} tries to buy ${b.free[0]} in the evening (${l.name})`, 'refused', trade(m3, l.id, { action: 'buy', symbol: b.free[0] }));
  }

  // ── on the 23-hour day, Thursday 2:00 AM ET: a stock with a live price trades in the night, one without does not ──
  if (extended) {
    await until('2027-01-07T07:00:00Z');
    const live = (s: string) => w.prices.live(s, clock.now());
    for (const l of leagues) {
      const b = await book(l.id);
      let move: { m: typeof m1; mine: string; target: string } | undefined;
      for (const m of TRADERS) for (const mine of b.of(m.id).stocks.filter(live)) {
        const left = BUDGET - b.of(m.id).spent + price(mine);
        const sits = l.mode === 'price_tiers' ? await slotOf(l.id, m.id, mine) : null;
        const target = b.free.filter(live).find((s) => l.mode === 'budget_cap' ? price(s) * 1.02 <= left : sits ? slotTakes(sits, price(s)) : true);
        if (target) move ??= { m, mine, target };
      }
      if (!move) { skip(NEEDED[4], l); continue; }
      const asleep = b.free.find((s) => !live(s))!, held = TRADERS.flatMap((m) => b.of(m.id).stocks.filter((s) => !live(s)).map((s) => ({ m, s })))[0];
      const { m, mine, target } = move;
      await act('swap with no live price', `${m.name} tries to swap ${mine} for ${asleep}, which has no live price, in the night (${l.name})`, 'refused', trade(m, l.id, { action: 'swap', symbol: asleep, sell_symbol: mine }));
      if (held) await act('sell with no live price', `${held.m.name} tries to sell ${held.s}, which has no live price, in the night (${l.name})`, 'refused', trade(held.m, l.id, { action: 'sell', symbol: held.s }));
      await act('swap in the night', `${m.name} swaps ${mine} for ${target} in the night (${l.name})`, 'ok', trade(m, l.id, { action: 'swap', symbol: target, sell_symbol: mine }));
      played.add(NEEDED[4]);
    }
    // One test at a time. The league's rules allow the swap, the market is open and the other stock is live, so only
    // that one test of the wanted stock's quote stands in the way: were it not made, the swap would go through. With a
    // quote for a handful of shares nothing does, and it goes through.
    for (const [i, { test, name }] of ONE_TEST.entries()) {
      const moves: Array<{ l: OpenLeague; m: typeof m1; mine: string; free: string[]; left: number; sits: Slot | null }> = [];
      const owned: Array<{ l: OpenLeague; m: typeof m1; s: string }> = [];
      for (const l of [...leagues.slice((w.opts.seed + i) % 3), ...leagues.slice(0, (w.opts.seed + i) % 3)]) {
        const b = await book(l.id);
        for (const m of TRADERS) for (const mine of b.of(m.id).stocks) {
          owned.push({ l, m, s: mine });
          moves.push({ l, m, mine, free: b.free, left: BUDGET - b.of(m.id).spent, sits: l.mode === 'price_tiers' ? await slotOf(l.id, m.id, mine) : null });
        }
      }
      const only = (s: string, t: number, past = Infinity) => { if (test === 'handful') return w.prices.added.handful(s, t) ? w.prices.added.live(s, t) : null; const x = w.prices.added.failsOnly(s, t); return x?.test === test && x.past <= past ? x : null; };
      const at = (t: number, past: number) => {
        for (const x of moves) {
          const mine = w.prices.added.live(x.mine, t);
          if (!mine) continue;
          const target = x.free.find((s) => { const p = only(s, t, past)?.price; return p != null && (x.l.mode === 'budget_cap' ? p * 1.02 <= x.left + mine.price : x.sits ? slotTakes(x.sits, p) : true); });
          if (target) return { ...x, target };
        }
      };
      // the first minute that has one: for half an hour only a quote within twice the limit will do, so that a limit
      // loosened a little shows too, then any; the overnight quotes stop at 4 AM
      const from = Math.floor(clock.now() / 60_000) * 60_000 + 65_000, end = Date.parse('2027-01-07T08:59:00Z'), minutes: Array<[number, number]> = [];
      for (let t = from; t < Math.min(end, from + 30 * 60_000); t += 60_000) minutes.push([t, 2]);
      for (let t = from; t < end; t += 60_000) minutes.push([t, Infinity]);
      for (const [t, past] of minutes) {
        if (t <= clock.now() || !at(t, past)) continue;
        await w.scheduler.runUntil(t);
        const x = at(clock.now(), past);
        if (!x) continue;
        await act(test === 'handful' ? 'swap in the night' : 'swap with no live price', `${x.m.name} tries to swap ${x.mine} for ${x.target}: ${name} (${x.l.name})`, test === 'handful' ? 'ok' : 'refused', trade(x.m, x.l.id, { action: 'swap', symbol: x.target, sell_symbol: x.mine }));
        const h = test === 'handful' ? undefined : owned.find((o) => only(o.s, clock.now()));
        if (h) await act('sell with no live price', `${h.m.name} tries to sell ${h.s}, whose quote fails the same one test (${h.l.name})`, 'refused', trade(h.m, h.l.id, { action: 'sell', symbol: h.s }));
        played.add(name);
        break;
      }
    }
  }

  // ── Friday, half a minute before the close and half a minute after it ───────────────────────
  await until('2027-01-08T20:59:30Z');
  for (const l of leagues) {
    const b = await book(l.id);
    // mgr1 swaps their cheapest; if nothing free may take its place, the next stock, then the next manager
    let move: { m: typeof m1; mine: string; target: string } | undefined;
    for (const m of [m1, m2, m3, m4]) {
      for (const mine of byPrice(b.of(m.id).stocks)) {
        const left = BUDGET - b.of(m.id).spent + price(mine);
        const sits = l.mode === 'price_tiers' ? await slotOf(l.id, m.id, mine) : null;
        const target = byPrice(b.free).find((s) => l.mode === 'budget_cap' ? price(s) <= left : sits ? slotTakes(sits, price(s)) : true);
        if (target) { move = { m, mine, target }; break; }
      }
      if (move) break;
    }
    if (!move) { skip(NEEDED[3], l); continue; }
    played.add(NEEDED[3]);
    const { m, mine, target } = move;
    await act('swap', `${m.name} swaps ${mine} for ${target} seconds before the close (${l.name})`, 'ok', trade(m, l.id, { action: 'swap', symbol: target, sell_symbol: mine }));
  }
  await until('2027-01-08T21:00:30Z');
  for (const l of leagues) {
    const mine = (await book(l.id)).of(m4.id).stocks[0];
    await act('sell while closed', `${m4.name} tries to sell ${mine} seconds after the close (${l.name})`, 'refused', trade(m4, l.id, { action: 'sell', symbol: mine }));
  }

  if (extended) {
    await until('2027-01-09T01:00:30Z'); // Friday 8:00:30 PM ET: the week is over
    const l = leagues[0], mine = (await book(l.id)).of(m4.id).stocks[0];
    await act('sell while closed', `${m4.name} tries to sell ${mine} seconds after the week ends (${l.name})`, 'refused', trade(m4, l.id, { action: 'sell', symbol: mine }));
  }
  await until('2027-01-09T17:00:00Z'); // past scoring and the Saturday heal
  say('week 1 closed and scored in all three leagues');
  facts.missing.push(...NEEDED.filter((x) => !played.has(x)));
  return facts;
}

/**
 * The trading rules of docs/testing/RUBRIC.md (not a test): O2, O3, O4, O5, O6 and O8.
 *
 * One league's picks and trades are replayed in time order as plain rows (`Ledger`), next to the price
 * world and the calls the managers' own clients made. `checkTrading` is pure, so trading_checks.test.ts
 * can hand it broken rows; `readLedger` fills it from the run's database. Nothing here asks the app what
 * a manager holds, has spent or may buy: it is all added up again from the rows.
 */
import type { World } from './world.ts';
import type { Rubric } from './rubric_checks.ts';
import { instant } from './price_world.ts';
import { SKIP_SYMBOL } from '../../functions/_shared/draft-validation.ts';

export interface Slot { id: string; count: number; min: number | null; max: number | null }
export interface LedgerRow {
  id: string; t: number; user: string; symbol: string; kind: 'pick' | 'buy' | 'sell';
  qty: number; price: number;
  /** The row's stored total (trades only). */
  total?: number;
  slot: string | null;
  /** A buy's sale, by trade id. */
  fundedBy?: string | null;
  /** Written by the claims run, not by a manager's tap. */
  claim?: boolean;
}
export interface Ledger {
  leagueId: string;
  mode: string | null;
  rounds: number;
  budget: number | null;
  slots: Slot[];
  rows: LedgerRow[];
}
/** A call to record-trade that a manager's own client made. */
export interface TradeCall { at: number; user?: string; action: string; symbol: string; sellSymbol?: string; /** The sale a buy names to pay for it, by trade id. */ sale?: string; status: number; ok: boolean; reason?: string }
/** What the checks ask of the price world. */
export interface Tape { priceAt(symbol: string, ms: number): number; hasPrice(symbol: string, ms: number): boolean; marketOpen(ms: number): boolean }

/** Does a slot take a stock at this price? Both ends of its range are in it (the server's slotAccepts). */
export const slotTakes = (s: Pick<Slot, 'min' | 'max'>, price: number) => (s.min == null || price >= s.min) && (s.max == null || price <= s.max);
/** The most stocks a roster may hold: the league's rounds, and in a league with slots no more than its slots add up to. */
export const rosterCap = (L: Pick<Ledger, 'rounds' | 'slots'>) => (L.slots.length ? Math.min(L.rounds, L.slots.reduce((n, s) => n + s.count, 0)) : L.rounds);

const num = (v: unknown) => Number(v);
const cents = (n: number) => Math.round(n * 100);
const usd = (n: number) => `$${n.toFixed(2)}`;
/** Shares are stored to six decimals. */
const SHARE = 1e-6;
export const NO_PRICE = ['no_price', 'no_live_price'];

export async function readLedger(w: World, leagueId: string): Promise<Ledger> {
  const q = async <T>(sql: string) => (await w.sqlOwner.query<T>(sql, [leagueId])).rows;
  const lg = (await q<{ stake_mode: string | null; num_rounds: number; budget_amount: string | null }>(
    `select stake_mode, num_rounds, budget_amount from leagues where id = $1`))[0];
  const slots = await q<{ id: string; slot_count: number; price_min: string | null; price_max: string | null }>(
    `select id, slot_count, price_min, price_max from league_draft_slots where league_id = $1 order by slot_index`);
  const d = await q<Record<string, string>>(
    `select id::text, coalesce(recorded_at, created_at) t, user_id, symbol, quantity, entry_price, slot_id::text from drafts where league_id = $1`);
  const t = await q<Record<string, string>>(
    `select t.id::text, t.created_at t, t.user_id::text user_id, t.symbol, t.action, t.quantity, t.price, t.total_value, t.slot_id::text, t.funded_by_trade_id::text,
            exists (select 1 from claims c where t.id in (c.buy_trade_id, c.sell_trade_id)) claim
       from trades t where t.league_id = $1`);
  const order = { sell: 0, pick: 1, buy: 1 };
  return {
    leagueId, mode: lg.stake_mode, rounds: num(lg.num_rounds), budget: lg.budget_amount == null ? null : num(lg.budget_amount),
    slots: slots.map((s) => ({ id: s.id, count: num(s.slot_count), min: s.price_min == null ? null : num(s.price_min), max: s.price_max == null ? null : num(s.price_max) })),
    rows: [
      // a forfeited draft turn is stored as a pick of SKIP, quantity 0: nobody holds it
      ...d.filter((x) => x.symbol.toUpperCase() !== SKIP_SYMBOL).map((x): LedgerRow => ({ id: x.id, t: instant(x.t), user: x.user_id, symbol: x.symbol, kind: 'pick', qty: num(x.quantity), price: num(x.entry_price), slot: x.slot_id })),
      ...t.map((x): LedgerRow => ({
        id: x.id, t: instant(x.t), user: x.user_id, symbol: x.symbol, kind: x.action === 'sell' ? 'sell' : 'buy', qty: num(x.quantity), price: num(x.price),
        total: num(x.total_value), slot: x.slot_id, fundedBy: x.funded_by_trade_id, claim: x.claim as unknown as boolean,
      })),
      // at the same instant a sell comes before a buy (a swap writes both at one time)
    ].sort((a, b) => a.t - b.t || order[a.kind] - order[b.kind]),
  };
}

/** The buys, sales and swaps the managers' own clients asked for in this league. */
export function tradeCalls(w: World, leagueId: string): TradeCall[] {
  const out: TradeCall[] = [];
  for (const c of w.doorCalls) {
    const b = (c.req ?? {}) as Record<string, unknown>;
    if (c.fn !== 'record-trade' || b.league_id !== leagueId || !['buy', 'sell', 'swap'].includes(String(b.action))) continue;
    const r = (c.res ?? {}) as { ok?: boolean; reason?: string };
    out.push({ at: c.at, user: c.user, action: String(b.action), symbol: String(b.symbol), sellSymbol: b.sell_symbol as string | undefined, sale: b.sold_trade_id as string | undefined, status: c.status, ok: r.ok === true, reason: r.reason });
  }
  return out;
}

export function checkTrading(r: Rubric, L: Ledger, calls: TradeCall[], tape: Tape) {
  /** Is the refusal another rule's, and true of this trade then? It may come before the missing price (O4). */
  const otherRule = (c: TradeCall) => {
    // the league's hold and a manager's own waiting claim: claim_checks.ts checkBlocks holds these two to their moment
    if (c.reason === 'claims_processing' || c.reason === 'claim_locked') return true;
    const has = new Map<string, string>(), sells = c.action === 'swap' ? c.sellSymbol : c.action === 'sell' ? c.symbol : undefined;
    for (const e of L.rows) if (e.t < c.at) { if (e.kind === 'sell') has.delete(e.symbol); else has.set(e.symbol, e.user); }
    if (c.reason === 'not_owned') return !!sells && has.get(sells) !== c.user;
    if (c.reason === 'symbol_owned') return c.action !== 'sell' && has.has(c.symbol);
    return c.reason === 'roster_full' && c.action === 'buy' && [...has.values()].filter((u) => u === c.user).length >= rosterCap(L);
  };
  const league = L.leagueId;
  /** user -> stock -> shares and the slot it sits in */
  const held = new Map<string, Map<string, { qty: number; slot: string | null }>>();
  const spent = new Map<string, number>();
  const sales = new Map<string, LedgerRow>();
  const used = new Set<string>();
  const slots = new Map(L.slots.map((s) => [s.id, s]));
  const cap = rosterCap(L);

  for (const e of L.rows) {
    const mine = held.get(e.user) ?? new Map<string, { qty: number; slot: string | null }>();
    held.set(e.user, mine);
    const fail = (rule: string, what: string, expected: string, found: string) => r.fail({ rule, league, user: e.user, at: e.t, what, expected, found });

    if (e.kind !== 'pick') {
      // O6: inside the trading hours, by the simulator's own sessions
      r.examined('O6');
      if (!tape.marketOpen(e.t)) fail('O6', `A ${e.kind} of ${e.symbol} went through while the market was closed.`, 'no trade outside the trading hours', `written at ${new Date(e.t).toISOString()}`);
      // O4: there was a price; O5: and it is the one the trade filled at
      r.examined('O4');
      if (!tape.hasPrice(e.symbol, e.t)) {
        fail('O4', `A ${e.kind} of ${e.symbol} went through while the stock had no price.`, 'the trade is refused', `filled at ${usd(e.price)}`);
      } else if (!e.claim) {
        // a claim's price is C8's (claim_checks.ts)
        r.examined('O5');
        const p = tape.priceAt(e.symbol, e.t);
        if (cents(p) !== cents(e.price)) fail('O5', `A ${e.kind} of ${e.symbol} did not fill at the stock's price at that moment.`, usd(p), usd(e.price));
      }
    }

    if (e.kind === 'sell') {
      r.examined('O2');
      const have = mine.get(e.symbol)?.qty ?? 0;
      if (have < SHARE) fail('O2', `${e.symbol} was sold by a manager who did not hold it.`, 'a sale of a stock they hold', `sold ${e.qty}, held none`);
      else if (Math.abs(have - e.qty) > SHARE) fail('O2', `A sale of ${e.symbol} was not the whole position.`, `${have} shares`, `${e.qty} shares`);
      mine.delete(e.symbol);
      sales.set(e.id, e);
      spent.set(e.user, (spent.get(e.user) ?? 0) - e.qty * e.price);
      continue;
    }

    spent.set(e.user, (spent.get(e.user) ?? 0) + e.qty * e.price);
    if (e.kind === 'buy') {
      r.examined('O3');
      if (L.mode === 'fixed_notional') {
        const sale = e.fundedBy ? sales.get(e.fundedBy) : undefined;
        if (!sale || sale.user !== e.user) fail('O3', `The buy of ${e.symbol} is not paid for by a sale of the manager's own.`, 'an earlier sale by the same manager', String(e.fundedBy ?? 'no sale named'));
        else if (used.has(sale.id)) fail('O3', `The buy of ${e.symbol} spends a sale that another buy already spent.`, 'each sale spent once', `the sale of ${sale.symbol} again`);
        else {
          // the stored totals, and shares times price: both to the cent
          const cost = e.qty * e.price;
          if (cents(cost) !== cents(sale.total!) || cents(e.total!) !== cents(sale.total!)) {
            fail('O3', `The buy of ${e.symbol} did not spend exactly what the sale of ${sale.symbol} brought in.`, usd(sale.total!), `${usd(cost)} (stored total ${usd(e.total!)})`);
          }
        }
        if (sale) used.add(sale.id);
      } else {
        if (Math.abs(e.qty - 1) > SHARE) fail('O3', `The buy of ${e.symbol} was not one share.`, '1 share', `${e.qty} shares`);
        if (L.mode === 'budget_cap' && cents(spent.get(e.user)!) > cents(L.budget ?? 0)) {
          fail('O3', `The buy of ${e.symbol} went over the manager's budget.`, `at most ${usd(L.budget ?? 0)} spent`, `${usd(spent.get(e.user)!)} spent`);
        }
      }
      if (L.slots.length) {
        const s = e.slot ? slots.get(e.slot) : undefined;
        if (!s) fail('O3', `The buy of ${e.symbol} names no slot of the league.`, "one of the league's slots", String(e.slot ?? 'none'));
        else {
          if (!slotTakes(s, e.price)) {
            fail('O3', `The buy of ${e.symbol} does not fit its slot's prices.`, `${s.min == null ? 'any price' : usd(s.min)} to ${s.max == null ? 'any price' : usd(s.max)}`, usd(e.price));
          }
          const inIt = [...mine].filter(([, h]) => h.slot === s.id).map(([sym]) => sym);
          if (inIt.length >= s.count) fail('O3', `The buy of ${e.symbol} took a slot that was not free.`, `a free place in the slot (it has ${s.count})`, `it already held ${inIt.join(', ')}`);
        }
      }
    }
    mine.set(e.symbol, { qty: (mine.get(e.symbol)?.qty ?? 0) + e.qty, slot: e.slot });
    // O8: counted after every stock that comes in
    r.examined('O8');
    if (mine.size > cap) fail('O8', "A manager held more stocks than the league's slots.", `at most ${cap}`, `${mine.size}: ${[...mine.keys()].join(', ')}`);
  }

  // What the managers asked for and were refused (or should have been)
  for (const c of calls) {
    const label = c.action === 'swap' ? `swap ${c.sellSymbol} for ${c.symbol}` : `${c.action} ${c.symbol}`;
    const answer = c.ok ? 'it went through' : `refused: ${c.reason ?? `HTTP ${c.status}`}`;
    if (!tape.marketOpen(c.at)) {
      r.examined('O6');
      if (c.ok || c.reason !== 'market_closed') r.fail({ rule: 'O6', league, user: c.user, at: c.at, what: `A manager asked to ${label} while the market was closed.`, expected: 'refused: market_closed', found: answer });
      continue;
    }
    const without = [c.symbol, c.sellSymbol].filter((s): s is string => !!s && !tape.hasPrice(s, c.at));
    if (!without.length) continue;
    // `no_price` is the answer under today's hours, `no_live_price` the one under any others.
    r.examined('O4');
    if (c.ok || !(NO_PRICE.includes(c.reason ?? '') || otherRule(c))) {
      r.fail({ rule: 'O4', league, user: c.user, at: c.at, what: `A manager asked to ${label} while ${without.join(' and ')} had no price.`, expected: 'refused: the stock has no live price', found: answer });
    }
  }
}

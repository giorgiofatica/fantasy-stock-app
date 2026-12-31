/**
 * WHAT A CLAIMS RUN MUST DO (not a test): one run of one league, worked out from the written rules
 * (docs/testing/RUBRIC.md, C2, C4, C6, C8 and C10; docs/PRODUCT_RULES.md, "The waiver wire: daily claims";
 * docs/plans/2026-12-18-claims-wait-at-regular-open-plan.md, sections 2.2 and 2.4). It never calls claims-run: a
 * check that shared its code would agree with its mistakes. Nor does it look at `wait_reason` or `stage`: a wrong label
 * must not make a wrong result look right.
 */
import { type Ledger, type LedgerRow, type Slot, slotTakes } from './trading_checks.ts';

export interface Claim {
  id: string; user: string; symbol: string; sell: string | null; runDate: string; status: string; reason: string | null;
  /** `waiting` once an opening has been settled without ending it. Read only to see THAT a run settled the league, never what a claim should come to. */
  stage?: string;
  /** The claim's place in its manager's own list while it waits (1 = first). */
  order: number | null;
  buy: string | null; sale: string | null;
}
/** What the checks ask of the price world. */
export interface ClaimTape {
  marketOpen(ms: number): boolean;
  /** The trading day whose window is open at `ms`. */
  sessionAt(ms: number): { date: string; open: number; close: number } | null;
  /** The first window that opens after `ms`. */
  nextSession(ms: number): { date: string; open: number };
  /** A trading day's regular session, whatever the hours in force. */
  regular(date: string): { open: number; close: number };
  /** The stock's first real price of that day's session. A price of zero, or one that rounds to it, is none. */
  firstPrice(symbol: string, date: string): { at: number; price: number } | null;
  /** Its last trade on the exchange the app reads live, however old. */
  lastTradeAt(symbol: string, ms: number): { at: number; price: number } | null;
  /** The middle of its quote there, when that quote is of this moment and its sides are within 2%. */
  middle(symbol: string, ms: number): number | null;
  /** The close of its newest minute on all exchanges that starts in [from, to]. */
  minuteClose(symbol: string, from: number, to: number): { at: number; price: number } | null;
  /** Its live quote outside the regular session. */
  liveQuote(symbol: string, ms: number): number | null;
  /** The price the app has stored for it, at most about two trading days old. */
  savedPrice(symbol: string, ms: number): number | null;
  /** Did an injected fault break a request for this stock's price in [from, to] (`run`: one that run of the job made)? */
  readBroken(symbol: string, from: number, to: number, run?: number): boolean;
  /** Did a run at `at` leave the stock unread: one bad name in a shared request, or a cap? `of`: which run, and every stock its league's claims need. */
  leftUnread?(symbol: string, at: number, opening: boolean, of?: { run?: number; stocks?: string[] }): boolean;
  /** Does the supplier leave the stock out of its answers then, as if it had no price? Nobody who asks can tell the two apart. */
  leftOut?(symbol: string, ms: number): boolean;
  /** Could a live trade have had a price for the stock then, whoever claimed it? */
  tradable?(symbol: string, ms: number): boolean;
  /** The price a live trade fills at then. */
  priceAt(symbol: string, ms: number): number;
}

const MIN = 60_000;
const cents = (n: number) => Math.round(n * 100);
const usd = (n: number) => `$${n.toFixed(2)}`;
/** A quote is not used in the first two minutes of the regular session. */
const QUOTE_FROM = 2 * MIN;
/** The all-exchange history is 15 minutes behind, and a minute is read once it is whole: the newest one started 17 minutes ago. */
const HISTORY_FROM = 17 * MIN;
/** The 9:30 opening waits this long for a stock's opening price before it settles the claims that have theirs. */
export const OPENING_WAIT = 3 * MIN;
/** It waits this long for a read that failed, and no price from after it is an opening price, however late the run. */
export const HOLD = 10 * MIN;

export interface Found { at: number; price: number }
const real = (p: Found | null) => (p && cents(p.price) > 0 ? p : null);
/** Does this trading day open on the evening before it (the 23-hour day), and not at 9:30 AM? */
export const byEvening = (tape: Pick<ClaimTape, 'regular'>, day: { date: string; open: number }) => day.open < tape.regular(day.date).open;
/** The price a run at `t` finds for a stock (C8), or null: then its claim waits. */
export function runPrice(tape: ClaimTape, sym: string, t: number, day: { date: string; open: number }, opening: boolean): Found | null {
  const reg = tape.regular(day.date), morning = opening && !byEvening(tape, day);
  /** The 9:30 opening takes nothing from after 9:40. */
  const until = morning ? reg.open + HOLD : Infinity;
  if (morning) {
    // the 9:30 opening: the stock's opening price that day, once its minute is whole
    const first = real(tape.firstPrice(sym, day.date));
    if (first && first.at <= until && first.at + MIN <= t) return first;
  }
  if (t < reg.open || t >= reg.close) {
    const q = tape.liveQuote(sym, t);
    return q === null ? null : real({ at: t, price: q });
  }
  if (morning && t < reg.open + QUOTE_FROM) return null;
  const last = real(tape.lastTradeAt(sym, t));
  if (last && last.at >= reg.open && last.at <= until) return last;
  // (a quote is of the minute it is read in)
  const mid = t >= reg.open + QUOTE_FROM && Math.floor(t / MIN) * MIN <= until ? tape.middle(sym, t) : null;
  if (mid !== null) return real({ at: t, price: mid });
  return !opening && t >= reg.open + HISTORY_FROM ? real(tape.minuteClose(sym, reg.open, t - HISTORY_FROM)) : null;
}

// ── one run ─────────────────────────────────────────────────────────────────────────────────
interface Holding { qty: number; slot: string | null }
export type Why = 'price' | 'claim_ahead' | 'own_claim';
export interface Verdict {
  claim: Claim; status: 'won' | 'lost' | 'failed' | 'void' | 'waiting'; why: string;
  /** For `failed`: every reason that was true. */
  reasons: string[];
  /** For `waiting`: what it waits for. */
  wait?: Why;
}

/** What a manager holds, has spent and has sold but not spent, from the rows before `t`. */
export function replay(L: Ledger, t: number) {
  const held = new Map<string, Map<string, Holding>>(), spent = new Map<string, number>(), sales = new Map<string, LedgerRow[]>();
  const of = (u: string) => held.get(u) ?? held.set(u, new Map()).get(u)!;
  const paid = new Set(L.rows.filter((e) => e.t < t && e.fundedBy).map((e) => e.fundedBy!));
  for (const e of L.rows) {
    if (e.t >= t) continue;
    spent.set(e.user, (spent.get(e.user) ?? 0) + (e.kind === 'sell' ? -1 : 1) * e.qty * e.price);
    if (e.kind === 'sell') {
      of(e.user).delete(e.symbol);
      if (!paid.has(e.id)) sales.set(e.user, [...(sales.get(e.user) ?? []), e]);
    } else of(e.user).set(e.symbol, { qty: e.qty, slot: e.slot });
  }
  return { of, spent, sales, ownerOf: (s: string) => [...held].find(([, h]) => h.has(s))?.[0] };
}

/** One manager's own position: what C10 compares before a later claim and after it. */
interface Position { held: Map<string, Holding>; spent: number; sales: Array<{ total?: number }> }
const anyPrice = (s: Slot | undefined) => !!s && s.min == null && s.max == null;
const inSlot = (p: Position, id: string) => [...p.held.values()].filter((h) => h.slot === id).length;

/**
 * C10: may this later claim, which could fill now, run while these earlier ones of its manager wait? Null when it may;
 * otherwise what stands in its way. First: does it leave the manager no worse off for them? Then: is there clearly room?
 */
export function heldByOwn(L: Ledger, c: Claim, earlier: Claim[], before: Position, after: Position, saved: (s: string) => number | null): string | null {
  if (c.sell && earlier.some((e) => e.sell === c.sell)) return `an earlier claim of theirs sells ${c.sell} too`;
  if (L.slots.length && [...before.held.values()].some((h) => h.slot === null)) return 'the slot of a stock they hold was not recorded';
  const sum = (p: Position) => p.sales.map((s) => cents(s.total ?? 0)).join();
  const noWorse = after.held.size <= before.held.size && L.slots.every((s) => inSlot(after, s.id) === inSlot(before, s.id)) &&
    (L.mode !== 'budget_cap' || cents(after.spent) <= cents(before.spent)) && (L.mode !== 'fixed_notional' || sum(after) === sum(before));
  if (noWorse) return null;
  const bare = earlier.filter((e) => !e.sell).length;
  if (L.rounds - after.held.size < bare) return 'no place would be left for their earlier claims';
  if (L.slots.length) {
    const need = earlier.filter((e) => !e.sell || !anyPrice(L.slots.find((s) => s.id === before.held.get(e.sell!)?.slot))).length;
    const free = L.slots.filter(anyPrice).reduce((n, s) => n + Math.max(0, s.count - inSlot(after, s.id)), 0);
    if (free < need) return 'no slot that takes any price would be left for their earlier claims';
  }
  if (L.mode === 'budget_cap') {
    const costs = earlier.map((e) => saved(e.symbol));
    if (costs.some((p) => p === null)) return 'an earlier claim of theirs has no saved price to go by';
    const left = (L.budget ?? 0) - after.spent, twice = 2 * costs.reduce<number>((n, p) => n + p!, 0);
    if (cents(left) < cents(twice)) return `they would have ${usd(left)} left, less than twice the ${usd(twice / 2)} their earlier claims cost`;
  }
  if (L.mode === 'fixed_notional' && bare) {
    const need = bare + (c.sell ? 0 : 1), next = before.sales.slice(0, need).map((s) => cents(s.total ?? 0));
    if (next.length < need || next.some((x) => x !== next[0])) return 'the money their earlier claims would get is not the same';
  }
  return null;
}

/**
 * Who gets what: the manager nearest the front who still has a claim to judge has the first claim in their own list
 * judged; one that fills sends them to the back at once; one that ends otherwise, or waits, moves nobody.
 */
export function workOut(
  L: Ledger, claims: Claim[], line: string[], t: number, price: (s: string) => number | null,
  saved: (s: string) => number | null = () => null,
  /** Has the stock left the list of those that can be bought? */ offList: (s: string) => boolean = () => false,
): { verdicts: Verdict[]; line: string[] } {
  const st = replay(L, t);
  const queue = [...line, ...[...new Set(claims.map((c) => c.user))].filter((u) => !line.includes(u)).sort()];
  const lists = new Map(queue.map((u) => [u, claims.filter((c) => c.user === u).sort((a, b) => (a.order ?? 99) - (b.order ?? 99))]));
  const wonBy = new Map<string, string>(), usedSale = new Set<string>();
  const verdicts: Verdict[] = [];
  const waits = () => verdicts.filter((v) => v.status === 'waiting');
  for (let u = queue.find((x) => lists.get(x)!.length); u; u = queue.find((x) => lists.get(x)!.length)) {
    const c = lists.get(u)!.shift()!, me = u;
    const end = (status: Verdict['status'], why: string, reasons: string[] = []) => { verdicts.push({ claim: c, status, why, reasons }); };
    const wait = (w: Why, why: string) => { verdicts.push({ claim: c, status: 'waiting', why, reasons: [], wait: w }); };
    const mine = st.of(me);
    if (c.sell && usedSale.has(`${me}|${c.sell}`)) { end('void', `the sale of ${c.sell} already paid for an earlier claim`); continue; }
    if (wonBy.has(c.symbol)) { end('lost', `${wonBy.get(c.symbol)!.slice(-2)} was served first`); continue; }
    const p = price(c.symbol), sp = c.sell ? price(c.sell) : 0;
    const lacks = p === null ? c.symbol : sp === null ? c.sell : null;
    // every refusal that is known to be true of this buy, not only the first: the app may name any of them
    const no = new Map<string, string>();
    if (st.ownerOf(c.symbol)) no.set('symbol_owned', `${c.symbol} already has an owner`);
    if (offList(c.symbol)) no.set('not_draftable', `${c.symbol} has left the league's list`);
    const drop = c.sell ? mine.get(c.sell) : undefined;
    if (c.sell && !drop) no.set('not_owned', `they no longer hold ${c.sell}`);
    const left = new Map(mine);
    if (c.sell) left.delete(c.sell);
    const brings = drop && sp !== null ? cents(drop.qty * sp) / 100 : 0;
    const freed = st.sales.get(me) ?? [], spent = st.spent.get(me) ?? 0;
    let qty = 1, slot: string | null = null;
    if (left.size >= L.rounds) no.set('roster_full', 'the roster is full');
    if (L.mode === 'fixed_notional') {
      const cash = c.sell ? brings : freed[0]?.total;
      // `proceeds_unavailable` is about a sale the buy named, and a claim names none but its own: never true here
      if (cash === undefined) no.set('no_proceeds', 'no sale pays for it');
      else if (p !== null) qty = cash / p;
    } else if (L.mode === 'budget_cap' && lacks === null && cents(spent - brings + p!) > cents(L.budget ?? 0)) {
      no.set('over_budget', `it costs ${usd(p!)}, over their budget`);
    }
    if (L.slots.length && p !== null) {
      const free = L.slots.find((s) => slotTakes(s, p) && [...left.values()].filter((h) => h.slot === s.id).length < s.count);
      if (free) slot = free.id;
      else no.set('no_eligible_slot', `no free slot takes a stock at ${usd(p)}`);
    }
    const failed = () => end('failed', [...new Set(no.values())].join(', and '), [...no.keys()]);
    const earlier = waits().filter((v) => v.claim.user === me).map((v) => v.claim);
    // no price could change these, so the claim does not wait for one
    if (['symbol_owned', 'not_draftable', 'not_owned'].some((x) => no.has(x))) { failed(); continue; }
    if (!earlier.length && (no.has('no_eligible_slot') || (!c.sell && (no.has('roster_full') || no.has('no_proceeds'))))) { failed(); continue; }
    const after = { held: new Map(left).set(c.symbol, { qty, slot }), spent: spent - brings + qty * (p ?? 0), sales: !c.sell && L.mode === 'fixed_notional' ? freed.slice(1) : freed };
    if (earlier.length) {
      const by = lacks ? `${lacks} has no price yet, and an earlier claim of theirs waits`
        : no.size ? `an earlier claim of theirs waits, and now ${[...no.values()][0]}`
        : heldByOwn(L, c, earlier, { held: mine, spent, sales: freed }, after, saved);
      if (by) { wait('own_claim', by); continue; }
    }
    const ahead = waits().find((v) => v.claim.symbol === c.symbol && v.wait === 'price' && queue.indexOf(v.claim.user) < queue.indexOf(me));
    if (ahead) { wait('claim_ahead', `${ahead.claim.user.slice(-2)} is ahead and waits for a price`); continue; }
    if (lacks) { wait('price', `${lacks} has no price yet`); continue; }
    if (no.size) { failed(); continue; }
    end('won', 'first in line who could have it');
    if (c.sell) { mine.delete(c.sell); usedSale.add(`${me}|${c.sell}`); }
    mine.set(c.symbol, { qty, slot });
    st.sales.set(me, after.sales);
    st.spent.set(me, after.spent);
    wonBy.set(c.symbol, me);
    // a claim already left waiting for this stock has lost it now
    for (const v of waits()) if (v.claim.symbol === c.symbol) { v.status = 'lost'; v.why = `${me.slice(-2)} was served first`; delete v.wait; }
    queue.splice(queue.indexOf(me), 1);
    queue.push(me);
  }
  return { verdicts, line: queue };
}

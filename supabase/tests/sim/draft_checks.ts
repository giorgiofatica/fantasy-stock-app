/**
 * The draft rules of docs/testing/RUBRIC.md (not a test): D1 to D9.
 *
 * One league's draft is read as plain rows (`DraftBook`), next to the price world and the calls the
 * managers' own clients made. `checkDraft` is pure, so draft_checks.test.ts can hand it broken rows;
 * `readDraft` fills it from the run's database. Whose turn it is, when a turn's clock runs out, which
 * slot takes a stock, what is left of a budget and which stock an auto-pick should take are all worked
 * out here, never asked of the app.
 */
import type { World } from './world.ts';
import type { HangingRun } from './hanging.ts';
import type { Rubric } from './rubric_checks.ts';
import { instant } from './price_world.ts';

export interface DraftSlot { id: string; count: number; min: number | null; max: number | null; category: string | null }
export interface DraftPick { n: number; round: number; user: string; symbol: string; price: number; qty: number; slot: string | null; source: string; at: number }
/** A pick a manager's own client asked for. */
export interface PickCall { at: number; user: string; symbol: string; ok: boolean; reason?: string }
export interface DraftBook {
  leagueId: string;
  name: string;
  stake: string | null;
  rounds: number;
  budget: number | null;
  notional: number | null;
  pickSeconds: number;
  orderMode: string;
  status: string;
  startedAt: number | null;
  /** Every draft date the league has had, and when it was set (null: cleared). */
  dates: Array<{ at: number; date: number | null }>;
  postponed: { from: number; at: number; told: string[] } | null;
  /** Everyone who had a seat when the draft started (or who has one now, if it has not). */
  seats: string[];
  /** Every order the league has had, with the time it was written. */
  orders: Array<{ at: number; order: string[] }>;
  /** Orders the commissioner sent and the app accepted. */
  saved: Array<{ at: number; order: string[] }>;
  slots: DraftSlot[];
  picks: DraftPick[];
  calls: PickCall[];
  /** Stocks a draft may use, and the categories each belongs to. */
  stocks: Map<string, { draftable: boolean; categories: string[]; /** its market cap, if the app knows one */ cap?: number | null }>;
  anyStock: boolean;
  /** Queues the managers' own clients saved and the app accepted, whole lists in the order they were saved. */
  queues: Array<{ at: number; user: string; symbols: string[] }>;
  /** By pick: the stocks the search that made it asked for and never got an answer about (hanging.ts). */
  silent?: Map<number, string[]>;
}
/**
 * `silent` of one league. A price request does not say which league it is for, and one sweep can search for several leagues side by
 * side. So a run that took up the turns of more than one league excuses nothing: D7 then fails a pick it might have to allow, never
 * the other way round. No scenario drafts two leagues while prices hang; one that does has to tell the searches apart first.
 */
export const silentIn = (runs: Array<Pick<HangingRun, 'quiet' | 'answered' | 'picks' | 'turns'>>, leagueId: string): Map<number, string[]> =>
  new Map(runs.filter((x) => x.turns.size < 2).flatMap((x) => x.picks.filter((k) => k.startsWith(`${leagueId}#`))
    .map((k) => [Number(k.split('#')[1]), [...x.quiet].filter((s) => !x.answered.has(s))] as [number, string[]])));
export interface DraftTape {
  priceAt(symbol: string, ms: number): number;
  hasPrice(symbol: string, ms: number): boolean;
  /** Could the app get the stock's price at `ms`, one way or another? (The supplier may fail one kind of request only.) */
  canPrice(symbol: string, ms: number): boolean;
  /** When the supplier's last failure in between ended (null: it had none). */
  downUntil(from: number, to: number): number | null;
}
export interface DraftOpts {
  now: number;
  /** Why this league must be postponed, when the scenario made it so on purpose. */
  blocked?: string;
  /** Could the app not read which hours are in force at `ms`? It then prices a pick from the regular feed, so that the draft does not stop. */
  hoursUnread?(ms: number): boolean;
}

export const GRACE_MS = 2_000;
/** D8: how long after the clock an auto-pick may take, and after a price outage it had to wait for. */
export const AUTO_PICK_MS = 4_000, AFTER_OUTAGE_MS = 20_000;
const HOUR = 3_600_000;
export const MIN_MANAGERS = 4;
const SHARE = 1e-6;
const cents = (n: number) => Math.round(n * 100);
const usd = (n: number) => `$${n.toFixed(2)}`;
const when = (ms: number) => new Date(ms).toISOString();
const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
const isAuto = (p: DraftPick) => p.source.startsWith('auto_');
const isSkip = (p: DraftPick) => p.symbol.toUpperCase() === 'SKIP';

/** The order a started draft was played in: the last one written by the time it started. */
export const orderOf = (b: DraftBook): string[] => b.orders.filter((x) => x.at <= (b.startedAt ?? -Infinity) && x.order.length).pop()?.order ?? [];

/**
 * Everyone who had a seat when the draft started. Nobody may be read from the order alone: a manager the app left out
 * of it would then be missing from both sides. So: the order (some of them may have left since), and every member of
 * today who joined before the start.
 */
export function seatsAt(startedAt: number | null, order: string[], members: Array<{ user: string; joinedAt: number }>): string[] {
  if (startedAt == null) return members.map((m) => m.user);
  return [...new Set([...order, ...members.filter((m) => m.joinedAt <= startedAt).map((m) => m.user)])];
}

/** Who picks at pick `n` (from 1): down the order in odd rounds, back up it in even ones. */
export function pickerAt(order: string[], n: number): string {
  const round = Math.floor((n - 1) / order.length), i = (n - 1) % order.length;
  return order[round % 2 ? order.length - 1 - i : i];
}
/** When the clock of pick `n` runs out: the draft's start, or the pick before it, plus the pick clock. */
export function deadlineOf(b: Pick<DraftBook, 'startedAt' | 'picks' | 'pickSeconds'>, n: number): number {
  const before = b.picks.filter((p) => p.n < n).map((p) => p.at);
  return Math.max(b.startedAt ?? 0, ...before) + b.pickSeconds * 1000;
}
/** The date that counted at `ms`, if one was set. */
export function dateAt(b: Pick<DraftBook, 'dates'>, ms: number): number | null {
  return b.dates.filter((d) => d.at <= ms).pop()?.date ?? null;
}

/**
 * What a budget must keep back for `k` more stocks (cents, `prices` cheapest first), while the other managers
 * still have `others` to buy: they take the cheapest first (Rules, "Draft budget: no cushion, never stuck",
 * "Which prices"). When the list is shorter than that, its dearest stock counts.
 */
const keepBack = (prices: number[], k: number, others: number) => Array.from({ length: k }, (_, i) => prices[Math.min(others + i, prices.length - 1)] ?? Infinity).reduce((t, x) => t + x, 0);
/** How much too little `money` is for that. A pick may not make it worse. */
const shortBy = (prices: number[], k: number, others: number, money: number) => Math.max(0, keepBack(prices, k, others) - money);

/** Stock by slot, as many as can be filled at once (each open place takes one stock, each stock one place). */
function filled(places: DraftSlot[], stocks: string[], fits: (s: DraftSlot, symbol: string) => boolean): number {
  const by = new Map<string, number>(); // stock -> the place it fills
  const place = (i: number, seen: Set<string>): boolean => stocks.some((x) => {
    if (seen.has(x) || !fits(places[i], x)) return false;
    seen.add(x);
    const other = by.get(x);
    if (other !== undefined && !place(other, seen)) return false;
    by.set(x, i);
    return true;
  });
  return places.filter((_, i) => place(i, new Set())).length;
}

/**
 * What the rules say the auto-pick at pick `n` takes, at the prices of the moment `at`: the first stock of
 * the manager's queue that is legal, or the legal stock with the largest market cap. Legal: nobody has it, the
 * league may draft it, it has a price, an open slot of the manager takes it without leaving some slot of the
 * league that no stock can fill any more, and in a budget league it costs no more than the budget left and
 * keeps back enough for the manager's other slots (or does not widen a gap already there).
 */
export function choiceAt(b: DraftBook, tape: DraftTape, order: string[], n: number, at: number) {
  const user = pickerAt(order, n), before = b.picks.filter((p) => p.n < n && !isSkip(p));
  const own = before.filter((p) => p.user === user), taken = new Set(before.map((p) => p.symbol));
  const free = [...b.stocks.keys()].filter((s) => !taken.has(s) && (b.anyStock || b.stocks.get(s)!.draftable) && tape.hasPrice(s, at));
  const cost = new Map(free.map((s) => [s, cents(tape.priceAt(s, at))]));
  const fits = (slot: DraftSlot, s: string) => (slot.min == null || cost.get(s)! >= cents(slot.min)) && (slot.max == null || cost.get(s)! <= cents(slot.max)) &&
    (slot.category == null || b.stocks.get(s)!.categories.includes(slot.category));
  const open = (u: string) => b.slots.flatMap((slot) => Array<DraftSlot>(Math.max(0, slot.count - before.filter((p) => p.user === u && p.slot === slot.id).length)).fill(slot));
  const others = order.filter((u) => u !== user).flatMap(open), places = open(user);
  const could = b.slots.length ? filled([...others, ...places], free, fits) : 0, wanted = others.length + places.length;
  // `indexOf`: a slot with room for several is in `places` once for each, all alike, so its first copy speaks for them
  const goesIn = (s: string, slot: DraftSlot, i: number) => places.indexOf(slot) === i && fits(slot, s) &&
    (wanted - 1) - filled([...others, ...places.filter((_, j) => j !== i)], free.filter((x) => x !== s), fits) <= wanted - could;
  const slotted = (s: string) => !b.slots.length || places.some((slot, i) => goesIn(s, slot, i));
  const left = cents(b.budget ?? 0) - own.reduce((t, p) => t + cents(p.qty * p.price), 0), cheap = [...free].sort((x, y) => cost.get(x)! - cost.get(y)!);
  const toBuy = b.rounds - own.length, theirs = order.length * b.rounds - before.length - toBuy, prices = (without?: string) => cheap.filter((x) => x !== without).map((x) => cost.get(x)!);
  const affordable = (s: string) => b.stake !== 'budget_cap' || (cost.get(s)! <= left && shortBy(prices(s), toBuy - 1, theirs, left - cost.get(s)!) <= shortBy(prices(), toBuy, theirs, left));
  const cap = (s: string) => b.stocks.get(s)!.cap ?? -1;
  const legal = free.filter((s) => affordable(s) && slotted(s)), top = Math.max(...legal.map(cap));
  const queue = b.queues.filter((q) => q.user === user && q.at < at).pop()?.symbols ?? [];
  const first = queue.findIndex((s) => legal.includes(s));
  const passed = first >= 0 ? queue.slice(0, first) : [...queue, ...free.filter((s) => cap(s) > top)];
  return {
    legal, queue, from: first >= 0 ? 'queue' as const : 'largest' as const,
    take: first >= 0 ? [queue[first]] : legal.filter((s) => cap(s) === top),
    /** whether a stock may go in this slot: it fits, and every other slot of the league can still be filled */
    mayGoIn: (s: string, id: DraftPick['slot']) => !b.slots.length || places.some((slot, i) => slot.id === id && goesIn(s, slot, i)),
    /** what stood before it: queued stocks, or larger ones, that may not be taken */
    passed: first >= 0 ? passed : free.filter((s) => cap(s) > top),
    /** those of them with only this against them: they fit an open slot, and taking one leaves some slot nothing can fill */
    strands: passed.filter((s) => cost.has(s) && affordable(s) && !slotted(s) && places.some((slot) => fits(slot, s))),
  };
}

export function checkDraft(r: Rubric, b: DraftBook, tape: DraftTape, o: DraftOpts) {
  const fail = (rule: string, what: string, expected: string, found: string, at?: number, user?: string) =>
    r.fail({ rule, league: b.leagueId, what: `${b.name}: ${what}`, expected, found, at, user });

  // ── D1: it starts by itself at its time, or it is postponed and stays unstarted ─────────────
  // The dates that came due: a date still in force when it passed, and one a postponement cleared.
  const due = b.dates.flatMap((d, i) => {
    const end = b.dates[i + 1]?.at ?? Infinity;
    if (d.date == null) return [];
    return d.date <= Math.min(o.now, end) || b.postponed?.from === d.date || (b.startedAt != null && d.date <= b.startedAt && end > b.startedAt) ? [d.date] : [];
  });
  const last = due[due.length - 1];
  if (last !== undefined) {
    r.examined('D1');
    const few = b.seats.length < MIN_MANAGERS;
    const why = few ? `only ${b.seats.length} managers` : o.blocked;
    if (b.startedAt != null) {
      // his words: "it should be something that starts at the minute that is selected"
      const late = b.startedAt - last;
      if (why) fail('D1', `the draft started although it could not be played (${why}).`, 'postponed, not started', `started at ${when(b.startedAt)}`, b.startedAt);
      else if (late < 0) fail('D1', 'the draft started before its set time.', when(last), when(b.startedAt), b.startedAt);
      else if (late >= 60_000) fail('D1', 'the draft did not start in the minute it was set for.', when(last), when(b.startedAt), b.startedAt);
    } else if (!why) {
      fail('D1', `the draft has ${b.seats.length} managers and did not start at its set time.`, `started at ${when(last)}`, b.postponed ? 'postponed' : `status ${b.status}`, last);
    } else {
      if (!b.postponed) fail('D1', `the draft could not be played (${why}) and was not postponed.`, 'postponed', `status ${b.status}`, last);
      else {
        // the rules: decided when the room would open, an hour before (the app looks up to a minute earlier)
        if (b.postponed.at > last - HOUR + 60_000) fail('D1', 'the draft was postponed later than an hour before its set time.', `by ${when(last - HOUR)}`, when(b.postponed.at), b.postponed.at);
        const untold = b.seats.filter((u) => !b.postponed!.told.includes(u));
        if (untold.length) fail('D1', 'a manager was not told the draft was postponed.', 'everyone in the league is told', `${untold.length} of ${b.seats.length} not told`, b.postponed.at, untold[0]);
      }
    }
  }
  if (b.startedAt == null) return;

  // ── D6: the order, and who picked ───────────────────────────────────────────────────────────
  const order = orderOf(b);
  r.examined('D6');
  if (!same([...order].sort(), [...b.seats].sort())) {
    fail('D6', "the draft's order is not each manager once.", `${b.seats.length} managers, once each`, `${order.length} places, ${new Set(order).size} managers`, b.startedAt);
    for (const u of b.seats.filter((x) => !order.includes(x))) fail('D2', 'a manager has no place in the draft order, so no turn to fill a roster.', 'a turn in every round', 'none', b.startedAt, u);
    return; // no turn can be worked out without an order
  }
  const lockAt = (dateAt(b, b.startedAt) ?? b.startedAt) - HOUR;
  // a random order does not exist before the room opens
  const eve = b.orders.filter((x) => x.at < lockAt).pop();
  if (b.orderMode === 'random' && eve?.order.length) fail('D6', 'a random order existed before the draft room opened.', `not before ${when(lockAt)}`, when(eve.at), eve.at);
  // and once it is locked (at the hour, or when the league first has one after it) it never changes
  const after = b.orders.filter((x) => x.at >= lockAt);
  const locked = eve?.order.length && b.orderMode !== 'random' ? eve : after.find((x) => x.order.length);
  const moved = after.find((x) => locked && x.at > locked.at && !same(x.order, locked.order));
  if (moved) fail('D6', 'the draft order changed after it was locked.', locked!.order.join(', '), moved.order.join(', ') || 'no order', moved.at);
  const saved = b.saved.filter((x) => x.at < lockAt).pop();
  if (b.orderMode === 'manual' && saved && !same(saved.order, order)) fail('D6', "the draft did not use the commissioner's order.", saved.order.join(', '), order.join(', '), b.startedAt);

  const picks = [...b.picks].sort((x, y) => x.n - y.n);
  const slot = new Map(b.slots.map((s) => [s.id, s]));
  const mine = new Map<string, DraftPick[]>(b.seats.map((u) => [u, []]));
  const taken = new Set<string>();
  const allowed = (s: string) => b.anyStock || b.stocks.get(s)?.draftable === true;

  for (const [i, p] of picks.entries()) {
    const own = mine.get(p.user) ?? [];
    r.examined('D6');
    const turn = pickerAt(order, p.n);
    if (p.n !== i + 1) fail('D6', `pick ${i + 1} is missing or was made twice.`, `pick ${i + 1}`, `pick ${p.n}`, p.at);
    else if (p.user !== turn) fail('D6', `pick ${p.n} was made for a manager whose turn it was not.`, turn, p.user, p.at, p.user);

    // ── D3: the clock ─────────────────────────────────────────────────────────────────────────
    r.examined('D3');
    const end = deadlineOf({ ...b, picks }, p.n);
    if (isAuto(p) && p.at < end) fail('D3', `pick ${p.n} was made for the manager before their clock ran out.`, `not before ${when(end)}`, when(p.at), p.at, p.user);
    if (!isAuto(p) && p.at > end + GRACE_MS) fail('D3', `pick ${p.n} is the manager's own, made after their clock ran out.`, `by ${when(end + GRACE_MS)}`, when(p.at), p.at, p.user);

    // ── D2: a turn is never thrown away ───────────────────────────────────────────────────────
    r.examined('D2');
    if (isSkip(p)) { fail('D2', `pick ${p.n} is empty.`, 'a stock', 'SKIP', p.at, p.user); mine.set(p.user, [...own, p]); continue; }

    const cost = p.qty * p.price, spent = own.reduce((n, x) => n + x.qty * x.price, 0);
    // ── D10: the price of every pick ──────────────────────────────────────────────────────────
    const clean = r.violations.length, whose = isAuto(p) ? 'the auto-pick' : "a manager's own pick";
    if (o.hoursUnread?.(p.at)) r.notes.push(`D10 not judged for pick ${p.n} of ${b.name}: the app could not read which hours are in force.`);
    else {
      r.examined('D10');
      if (!tape.canPrice(p.symbol, p.at)) fail('D10', `${whose} of ${p.symbol} (pick ${p.n}) was made while nothing could give the stock's price.`, 'no pick at an older price', usd(p.price), p.at, p.user);
      else if (cents(tape.priceAt(p.symbol, p.at)) !== cents(p.price)) fail('D10', `${whose} of ${p.symbol} (pick ${p.n}) is not at the stock's price at that moment.`, usd(tape.priceAt(p.symbol, p.at)), usd(p.price), p.at, p.user);
    }
    // ── D4: an auto-pick obeys what a manual pick must ────────────────────────────────────────
    if (isAuto(p)) {
      r.examined('D4');
      const bad = (what: string, expected: string, found: string) => fail('D4', `the auto-pick of ${p.symbol} (pick ${p.n}) ${what}.`, expected, found, p.at, p.user);
      if (taken.has(p.symbol)) bad('is a stock another manager has', 'a stock nobody has', p.symbol);
      if (!allowed(p.symbol)) bad('is a stock this league may not draft', 'a stock on the list', p.symbol);
      const shares = b.stake === 'fixed_notional' ? (b.notional ?? 0) / p.price : 1;
      if (Math.abs(p.qty - shares) > SHARE) bad('is not the number of shares the league gives a pick', shares.toFixed(6), String(p.qty));
      if (b.slots.length) {
        const s = p.slot == null ? undefined : slot.get(p.slot);
        if (!s) bad('sits in no slot of the league', 'one of its slots', 'none');
        else {
          if ((s.min != null && p.price < s.min) || (s.max != null && p.price > s.max)) bad("is outside its slot's prices", `${s.min ?? 0} to ${s.max ?? 'any'}`, usd(p.price));
          if (s.category != null && !b.stocks.get(p.symbol)?.categories.includes(s.category)) bad("is not in its slot's category", s.category, b.stocks.get(p.symbol)?.categories.join(', ') || 'no category');
          if (own.filter((x) => x.slot === s.id).length >= s.count) bad('sits in a slot that was already full', `${s.count} in the slot`, `${s.count + 1}`);
        }
      }
      if (b.stake === 'budget_cap' && cents(cost) > cents((b.budget ?? 0) - spent)) bad('costs more than the budget left', usd((b.budget ?? 0) - spent), usd(cost));

      // ── D7: which stock ─────────────────────────────────────────────────────────────────────
      // A stock whose price never answered in the very search that made this pick is no first legal stock (RUBRIC.md, "D7, a queued
      // stock whose price did not answer"). One that did answer, or failed in an earlier search, still is.
      const silent = b.silent?.get(p.n) ?? [];
      const choice = choiceAt({ ...b, picks }, silent.length ? { ...asTape(tape), hasPrice: (s, at) => !silent.includes(s) && tape.hasPrice(s, at) } : tape, order, p.n, p.at);
      if (silent.length && choice.take.includes(p.symbol)) {
        const usual = choiceAt({ ...b, picks }, tape, order, p.n, p.at).take;
        if (!usual.includes(p.symbol)) r.notes.push(`D7: the auto-pick (pick ${p.n}) of ${b.name} took ${p.symbol} and passed over ${usual.join(' or ')}, whose price did not answer during that search (allowed).`);
      }
      if (b.stake === 'budget_cap' && b.slots.length) r.notes.push(`D7 was not judged for pick ${p.n} of ${b.name}: a budget league with slots is not worked out here.`);
      else if (r.violations.length === clean) { // a pick another rule already refuses has no right choice to compare with
        r.examined('D7');
        const size = (s: string) => `market cap ${b.stocks.get(s)?.cap ?? 'unknown'}`;
        if (!choice.take.includes(p.symbol)) {
          fail('D7', choice.from === 'queue' ? `the auto-pick (pick ${p.n}) did not take the first stock it may take from the manager's queue.` : `the auto-pick (pick ${p.n}) did not take the largest company it may take.`,
            choice.from === 'queue' ? `${choice.take[0]}, number ${choice.queue.indexOf(choice.take[0]) + 1} in the queue` : choice.take.map((s) => `${s} (${size(s)})`).join(' or ') || 'no pick: no stock fits', `${p.symbol} (${size(p.symbol)}, ${p.source})`, p.at, p.user);
        } else if (!choice.mayGoIn(p.symbol, p.slot)) {
          fail('D7', `the auto-pick of ${p.symbol} (pick ${p.n}) went into a slot that leaves some slot of the league no stock can fill.`, 'a slot that leaves every other slot a stock', `slot ${p.slot}`, p.at, p.user);
        }
      }

      // ── D8: how soon ────────────────────────────────────────────────────────────────────────
      const wait = p.at - end, back = wait > AUTO_PICK_MS ? tape.downUntil(end, p.at) : null;
      if (wait > AUTO_PICK_MS && !choiceAt({ ...b, picks }, tape, order, p.n, end).legal.length) r.notes.push(`D8 was not judged for pick ${p.n} of ${b.name}: no stock fitted when the clock ran out.`);
      else {
        r.examined('D8');
        const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
        if (back != null) {
          if (p.at - back > AFTER_OUTAGE_MS) fail('D8', `the auto-pick (pick ${p.n}) took too long once prices were back.`, `within ${secs(AFTER_OUTAGE_MS)}`, secs(p.at - back), p.at, p.user);
        } else if (wait > AUTO_PICK_MS) fail('D8', `the auto-pick (pick ${p.n}) took too long once the clock ran out.`, `within ${secs(AUTO_PICK_MS)}`, secs(wait), p.at, p.user);
      }
    }

    // ── D5: the budget ────────────────────────────────────────────────────────────────────────
    if (b.stake === 'budget_cap') {
      r.examined('D5');
      const left = (b.budget ?? 0) - spent;
      if (cents(cost) > cents(left)) fail('D5', `pick ${p.n} (${p.symbol}) costs more than the budget left.`, `at most ${usd(left)}`, usd(cost), p.at, p.user);
      else if (!b.slots.length) {
        // it keeps back enough for the slots still open, or does not widen a gap already there
        const open = b.rounds - own.length, theirs = order.length * b.rounds - picks.slice(0, i).filter((x) => !isSkip(x)).length - open;
        const free = [...b.stocks.keys()].filter((s) => allowed(s) && !taken.has(s) && tape.hasPrice(s, p.at)).map((s) => ({ s, c: cents(tape.priceAt(s, p.at)) })).sort((x, y) => x.c - y.c);
        const prices = (without?: string) => free.filter((x) => x.s !== without).map((x) => x.c);
        const before = shortBy(prices(), open, theirs, cents(left)), after = shortBy(prices(p.symbol), open - 1, theirs, cents(left - cost));
        if (after > before) fail('D5', `pick ${p.n} (${p.symbol}) left too little for the manager's other slots.`, `${usd(keepBack(prices(p.symbol), open - 1, theirs) / 100)} for ${open - 1} more`, usd(left - cost), p.at, p.user);
      }
    }
    taken.add(p.symbol);
    mine.set(p.user, [...own, p]);
  }

  // ── D3, the other half: what a manager's own pick was answered ──────────────────────────────
  for (const c of b.calls) {
    // the turn at that moment; a pick written at the same instant makes it unclear whose turn it was
    // (a manager asking too often is turned away before anyone looks at the clock)
    if (c.ok || c.reason === 'rate_limited' || c.at < b.startedAt || picks.some((p) => p.at === c.at)) continue;
    const n = picks.filter((p) => p.at < c.at).length + 1;
    if (n > order.length * b.rounds || pickerAt(order, n) !== c.user) continue;
    r.examined('D3');
    const end = deadlineOf({ ...b, picks }, n), over = c.at > end + GRACE_MS;
    if (over && c.reason !== 'pick_clock_expired') fail('D3', `a pick made after the clock ran out was not refused for that (${c.symbol}, pick ${n}).`, 'pick_clock_expired', c.reason ?? 'no reason', c.at, c.user);
    // the very instant the grace ends may go either way
    if (c.at < end + GRACE_MS && c.reason === 'pick_clock_expired') fail('D3', `a pick made in time was refused as late (${c.symbol}, pick ${n}).`, `accepted until ${when(end + GRACE_MS)}`, when(c.at), c.at, c.user);
  }

  // ── D9: one price for both kinds of pick ────────────────────────────────────────────────────
  for (const c of b.calls) {
    if (c.at < b.startedAt || !(c.ok || c.reason === 'no_price')) continue;
    const n = picks.filter((p) => p.at < c.at).length + 1;
    // not their turn, or too late: a refusal for that is D3's and D6's
    if (n > order.length * b.rounds || pickerAt(order, n) !== c.user || c.at >= deadlineOf({ ...b, picks }, n) + GRACE_MS) continue;
    r.examined('D9');
    if (!c.ok && tape.canPrice(c.symbol, c.at)) fail('D9', `a manager's own pick of ${c.symbol} (pick ${n}) was refused for having no price, when the app could price it for an auto-pick.`, 'the pick is made', 'refused: no_price', c.at, c.user);
  }

  // ── D2: every slot of every manager ─────────────────────────────────────────────────────────
  for (const u of b.seats) {
    r.examined('D2');
    const own = (mine.get(u) ?? []).filter((p) => !isSkip(p));
    if (own.length !== b.rounds) fail('D2', 'a manager ended the draft without a full roster.', `${b.rounds} stocks`, `${own.length} stocks (draft ${b.status})`, o.now, u);
    else for (const s of b.slots) {
      const n = own.filter((p) => p.slot === s.id).length;
      if (n !== s.count) fail('D2', 'a manager ended the draft with a slot not filled as it should be.', `${s.count} in the slot`, `${n}`, o.now, u);
    }
  }
  const all = picks.length >= order.length * b.rounds;
  if (b.status !== 'completed') fail('D2', 'the draft started and never finished.', 'completed', `${b.status}, ${picks.length} of ${order.length * b.rounds} picks`, o.now);
  if (!all && b.stake === 'budget_cap') fail('D5', 'a draft in a budget league got stuck.', `${order.length * b.rounds} picks`, `${picks.length}`, o.now);
}

// ── reading a league ────────────────────────────────────────────────────────────────────────────
const num = (v: unknown) => Number(v);
const orNull = (v: unknown) => (v == null ? null : Number(v));

/** The tape's questions as plain functions, so that one of them can be answered otherwise. */
const asTape = (t: DraftTape): DraftTape => ({ hasPrice: (s, at) => t.hasPrice(s, at), canPrice: (s, at) => t.canPrice(s, at), priceAt: (s, at) => t.priceAt(s, at), downUntil: (a, b) => t.downUntil(a, b) });

export async function readDraft(w: World, leagueId: string): Promise<DraftBook> {
  const q = async <T = Record<string, string>>(sql: string, p: unknown[] = [leagueId]) => (await w.sqlOwner.query<T>(sql, p)).rows;
  const l = (await q(`select name, stake_mode, num_rounds, budget_amount, notional_per_slot, pick_seconds, draft_order_mode, draft_status, draft_started_at, allow_undraftable from leagues where id = $1`))[0];
  const order = (await q(`select user_id from league_draft_order where league_id = $1 order by position`)).map((x) => x.user_id);
  const members = (await q(`select user_id::text user_id, joined_at from league_members where league_id = $1`)).map((x) => ({ user: x.user_id, joinedAt: instant(x.joined_at) }));
  const startedAt = l.draft_started_at ? instant(l.draft_started_at) : null;
  const post = (await q(`select postponed_from, postponed_at from draft_postponements where league_id = $1`))[0];
  const told = post ? (await q(`select user_id::text user_id from league_notifications where league_id = $1 and kind = 'draft_postponed'`)).map((x) => x.user_id) : [];
  const audit = await q<{ at: string; line: string[] | null }>(`select at, line from sim_audit_draft_order where league_id = $1 order by id`);
  const stocks = await q<{ symbol: string; is_draftable: boolean; cap: string | null; cats: string[] | null }>(
    `select s.symbol, s.is_draftable, s.market_cap::text cap, coalesce(
        (select array_agg(o.category_id::text) from symbol_category_overrides o where o.symbol = s.symbol),
        (select array_agg(c.category_id::text) from category_rules c where c.gics_industry = s.gics_industry)) cats
       from symbols s where s.active`, []);
  return {
    leagueId, name: l.name, stake: l.stake_mode, rounds: num(l.num_rounds), budget: orNull(l.budget_amount), notional: orNull(l.notional_per_slot),
    pickSeconds: num(l.pick_seconds), orderMode: l.draft_order_mode, status: l.draft_status, startedAt,
    dates: (await q(`select at, draft_date from sim_audit_draft_date where league_id = $1 order by id`)).map((x) => ({ at: instant(x.at), date: x.draft_date ? instant(x.draft_date) : null })),
    postponed: post ? { from: instant(post.postponed_from), at: instant(post.postponed_at), told } : null,
    seats: seatsAt(startedAt, order, members),
    // rewritten in one go, an order is deleted and written again at one instant: only what it became counts
    orders: audit.map((x) => ({ at: instant(x.at), order: x.line ?? [] })).filter((x, i, all) => all[i + 1]?.at !== x.at),
    saved: w.rpcCalls.filter((c) => c.fn === 'set_draft_order' && c.req.p_league_id === leagueId && (c.res as { ok?: boolean } | undefined)?.ok === true).map((c) => ({ at: c.at, order: c.req.p_user_ids as string[] })),
    slots: (await q(`select id::text, slot_count, price_min, price_max, category_id::text from league_draft_slots where league_id = $1 order by slot_index`))
      .map((s) => ({ id: s.id, count: num(s.slot_count), min: orNull(s.price_min), max: orNull(s.price_max), category: s.category_id })),
    picks: (await q(`select pick_number, round, user_id, symbol, entry_price, quantity, slot_id::text, pick_source, recorded_at from drafts where league_id = $1 order by pick_number`))
      .map((p) => ({ n: num(p.pick_number), round: num(p.round), user: p.user_id, symbol: p.symbol, price: num(p.entry_price), qty: num(p.quantity), slot: p.slot_id, source: p.pick_source, at: instant(p.recorded_at) })),
    calls: w.doorCalls.flatMap((c) => {
      const x = (c.req ?? {}) as Record<string, unknown>, a = (c.res ?? {}) as { ok?: boolean; reason?: string };
      return c.fn === 'validate-and-record-pick' && x.league_id === leagueId && (x.action ?? 'pick') === 'pick' && !x.user_id
        ? [{ at: c.at, user: c.user, symbol: String(x.symbol), ok: a.ok === true, reason: a.reason }] : [];
    }),
    stocks: new Map(stocks.map((s) => [s.symbol, { draftable: s.is_draftable, categories: s.cats ?? [], cap: orNull(s.cap) }])),
    silent: silentIn(w.hanging?.runs ?? [], leagueId),
    anyStock: l.allow_undraftable as unknown as boolean,
    queues: w.rpcCalls.filter((c) => c.fn === 'set_draft_queue' && c.req.p_league_id === leagueId && (c.res as { ok?: boolean } | undefined)?.ok === true).map((c) => ({ at: c.at, user: c.user, symbols: c.req.p_symbols as string[] })),
  };
}

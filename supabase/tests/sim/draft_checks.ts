/**
 * The draft rules of docs/testing/RUBRIC.md (not a test): D1 to D6.
 *
 * One league's draft is read as plain rows (`DraftBook`), next to the price world and the calls the
 * managers' own clients made. `checkDraft` is pure, so draft_checks.test.ts can hand it broken rows;
 * `readDraft` fills it from the run's database. Whose turn it is, when a turn's clock runs out, which
 * slot takes a stock and what is left of a budget are all worked out here, never asked of the app.
 */
import type { World } from './world.ts';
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
  stocks: Map<string, { draftable: boolean; categories: string[] }>;
  anyStock: boolean;
}
export interface DraftTape { priceAt(symbol: string, ms: number): number; hasPrice(symbol: string, ms: number): boolean }
export interface DraftOpts {
  now: number;
  /** Why this league must be postponed, when the scenario made it so on purpose. */
  blocked?: string;
}

export const GRACE_MS = 2_000;
const HOUR = 3_600_000;
export const MIN_MANAGERS = 4;
const SHARE = 1e-6;
const cents = (n: number) => Math.round(n * 100);
const usd = (n: number) => `$${n.toFixed(2)}`;
const when = (ms: number) => new Date(ms).toISOString();
const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
const isAuto = (p: DraftPick) => p.source.startsWith('auto_');
const isSkip = (p: DraftPick) => p.symbol.toUpperCase() === 'SKIP';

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
  const order = b.orders.filter((x) => x.at <= b.startedAt! && x.order.length).pop()?.order ?? [];
  r.examined('D6');
  if (!same([...order].sort(), [...b.seats].sort())) {
    fail('D6', "the draft's order is not each manager once.", `${b.seats.length} managers, once each`, `${order.length} places, ${new Set(order).size} managers`, b.startedAt);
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
    // ── D4: an auto-pick obeys what a manual pick must ────────────────────────────────────────
    if (isAuto(p)) {
      r.examined('D4');
      const bad = (what: string, expected: string, found: string) => fail('D4', `the auto-pick of ${p.symbol} (pick ${p.n}) ${what}.`, expected, found, p.at, p.user);
      if (taken.has(p.symbol)) bad('is a stock another manager has', 'a stock nobody has', p.symbol);
      if (!allowed(p.symbol)) bad('is a stock this league may not draft', 'a stock on the list', p.symbol);
      if (!tape.hasPrice(p.symbol, p.at)) bad('is a stock with no price', 'a stock with a price', 'none');
      else if (cents(tape.priceAt(p.symbol, p.at)) !== cents(p.price)) bad("is not at the stock's price at that moment", usd(tape.priceAt(p.symbol, p.at)), usd(p.price));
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
    }

    // ── D5: the budget ────────────────────────────────────────────────────────────────────────
    if (b.stake === 'budget_cap') {
      r.examined('D5');
      const left = (b.budget ?? 0) - spent;
      if (cents(cost) > cents(left)) fail('D5', `pick ${p.n} (${p.symbol}) costs more than the budget left.`, `at most ${usd(left)}`, usd(cost), p.at, p.user);
      else if (!b.slots.length) {
        // it leaves enough for the slots still open at the cheapest prices there are, or does not widen a gap already there
        const open = b.rounds - own.length;
        const free = [...b.stocks.keys()].filter((s) => allowed(s) && !taken.has(s) && tape.hasPrice(s, p.at)).map((s) => ({ s, c: cents(tape.priceAt(s, p.at)) })).sort((x, y) => x.c - y.c);
        const cheapest = (n: number, without?: string) => free.filter((x) => x.s !== without).slice(0, n).reduce((t, x) => t + x.c, 0);
        const before = Math.max(0, cheapest(open) - cents(left)), after = Math.max(0, cheapest(open - 1, p.symbol) - cents(left - cost));
        if (after > before) fail('D5', `pick ${p.n} (${p.symbol}) left too little for the manager's other slots.`, `${usd(cheapest(open - 1, p.symbol) / 100)} for ${open - 1} more`, usd(left - cost), p.at, p.user);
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

export async function readDraft(w: World, leagueId: string): Promise<DraftBook> {
  const q = async <T = Record<string, string>>(sql: string, p: unknown[] = [leagueId]) => (await w.sqlOwner.query<T>(sql, p)).rows;
  const l = (await q(`select name, stake_mode, num_rounds, budget_amount, notional_per_slot, pick_seconds, draft_order_mode, draft_status, draft_started_at, allow_undraftable from leagues where id = $1`))[0];
  const order = (await q(`select user_id from league_draft_order where league_id = $1 order by position`)).map((x) => x.user_id);
  const members = (await q(`select user_id::text user_id from league_members where league_id = $1`)).map((x) => x.user_id);
  const startedAt = l.draft_started_at ? instant(l.draft_started_at) : null;
  const post = (await q(`select postponed_from, postponed_at from draft_postponements where league_id = $1`))[0];
  const told = post ? (await q(`select user_id::text user_id from league_notifications where league_id = $1 and kind = 'draft_postponed'`)).map((x) => x.user_id) : [];
  const audit = await q<{ at: string; line: string[] | null }>(`select at, line from sim_audit_draft_order where league_id = $1 order by id`);
  const stocks = await q<{ symbol: string; is_draftable: boolean; cats: string[] | null }>(
    `select s.symbol, s.is_draftable, coalesce(
        (select array_agg(o.category_id::text) from symbol_category_overrides o where o.symbol = s.symbol),
        (select array_agg(c.category_id::text) from category_rules c where c.gics_industry = s.gics_industry)) cats
       from symbols s where s.active`, []);
  return {
    leagueId, name: l.name, stake: l.stake_mode, rounds: num(l.num_rounds), budget: orNull(l.budget_amount), notional: orNull(l.notional_per_slot),
    pickSeconds: num(l.pick_seconds), orderMode: l.draft_order_mode, status: l.draft_status, startedAt,
    dates: (await q(`select at, draft_date from sim_audit_draft_date where league_id = $1 order by id`)).map((x) => ({ at: instant(x.at), date: x.draft_date ? instant(x.draft_date) : null })),
    postponed: post ? { from: instant(post.postponed_from), at: instant(post.postponed_at), told } : null,
    seats: startedAt == null ? members : order.length ? order : members,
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
    stocks: new Map(stocks.map((s) => [s.symbol, { draftable: s.is_draftable, categories: s.cats ?? [] }])),
    anyStock: l.allow_undraftable as unknown as boolean,
  };
}

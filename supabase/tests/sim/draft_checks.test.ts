/**
 * The draft checks on small, hand-made drafts (no database, so the default `deno test supabase/` runs it).
 * Every correct draft must pass, and every broken one must fail for its own rule and no other.
 */
import { assertEquals } from 'jsr:@std/assert';
import { Rubric } from './rubric_checks.ts';
import { checkDraft, choiceAt, type DraftBook, type DraftOpts, type DraftPick, type DraftTape, pickerAt, seatsAt, silentIn } from './draft_checks.ts';
import { type Fault, instant, PriceWorld } from './price_world.ts';
import { fetchFillPrice } from '../../functions/_shared/alpaca-price.ts';
import { alpacaGetter, fetchDataPrice } from '../../functions/_shared/price-state.ts';
import { secondPrice } from '../../functions/validate-and-record-pick/second-price.ts';

const H = 3_600_000, S = 1_000;
const AT = Date.parse('2027-01-03T15:00:00Z');
const NOW = AT + 2 * H;
const SEATS = ['u1', 'u2', 'u3', 'u4'];
const STOCKS = Array.from({ length: 12 }, (_, i) => `S${i + 1}`); // S1 costs $10, S2 $20, up to S12 at $120
const price = (s: string) => Number(s.slice(1)) * 10;
const tape: DraftTape = { priceAt: price, hasPrice: (s) => s !== 'S12', canPrice: (s) => s !== 'S12', downUntil: () => null };

/** Four managers, two rounds, ten seconds between picks, the stocks in `take` order. */
function draft(take = STOCKS.slice(0, 8), over: Partial<DraftBook> = {}, each: (p: DraftPick, i: number) => Partial<DraftPick> = () => ({})): DraftBook {
  const b: DraftBook = {
    leagueId: 'L', name: 'league', stake: 'fixed_notional', rounds: 2, budget: null, notional: 1000, pickSeconds: 30, orderMode: 'random', status: 'completed',
    startedAt: AT, dates: [{ at: AT - 5 * H, date: AT }], postponed: null, seats: SEATS, orders: [{ at: AT - H, order: SEATS }], saved: [], slots: [], picks: [], calls: [], queues: [],
    stocks: new Map(STOCKS.map((s, i) => [s, { draftable: s !== 'S11', categories: i % 2 ? ['tech'] : [] }])), anyStock: false, ...over,
  };
  b.picks = take.map((symbol, i) => {
    const p: DraftPick = { n: i + 1, round: Math.floor(i / 4) + 1, user: pickerAt(SEATS, i + 1), symbol, price: price(symbol), qty: b.stake === 'fixed_notional' ? 1000 / price(symbol) : 1, slot: null, source: 'manual', at: AT + (i + 1) * 10 * S };
    return { ...p, ...each(p, i) };
  });
  return b;
}
const found = (b: DraftBook, o: Partial<DraftOpts> = {}) => {
  const r = new Rubric();
  checkDraft(r, b, tape, { now: NOW, ...o });
  return r.violations.map((v) => `${v.rule}: ${v.what.replace('league: ', '')}`);
};
const pick = (n: number, over: Partial<DraftPick>) => draft(undefined, {}, (_, i) => (i === n - 1 ? over : {}));

Deno.test('a draft played by the rules breaks none', () => {
  assertEquals(found(draft()), []);
  assertEquals(['u1', 'u2', 'u3', 'u4', 'u4', 'u3', 'u2', 'u1', 'u1'], Array.from({ length: 9 }, (_, i) => pickerAt(SEATS, i + 1)));
});

Deno.test('a time out of the database keeps its milliseconds', () => {
  assertEquals([instant(new Date(AT + 485)), instant('2027-01-03 15:00:00.485+00')], [AT + 485, AT + 485]);
});

// ── D1 ─────────────────────────────────────────────────────────────────────────────────────────
const unstarted: Partial<DraftBook> = { startedAt: null, status: 'not_started', orders: [] };
const putOff = (over: Partial<NonNullable<DraftBook['postponed']>> = {}): Partial<DraftBook> => ({
  ...unstarted, dates: [{ at: AT - 5 * H, date: AT }, { at: AT - H, date: null }], postponed: { from: AT, at: AT - H, told: SEATS, ...over },
});
Deno.test('D1: a draft that starts late, early, or not at all fails', () => {
  assertEquals(found(draft(undefined, { startedAt: AT + 59 * S }, (p) => ({ at: p.at + 59 * S }))), []);
  assertEquals(found(draft(undefined, { startedAt: AT + 60 * S }, (p) => ({ at: p.at + 60 * S }))), ['D1: the draft did not start in the minute it was set for.']);
  assertEquals(found(draft(undefined, { startedAt: AT - S })), ['D1: the draft started before its set time.']);
  assertEquals(found(draft([], unstarted)), ['D1: the draft has 4 managers and did not start at its set time.']);
  assertEquals(found(draft([], putOff())), ['D1: the draft has 4 managers and did not start at its set time.']);
});
Deno.test('D1: a draft that is not due yet, or has no date, is not judged', () => {
  assertEquals(found(draft([], unstarted), { now: AT - 1 }), []);
  assertEquals(found(draft([], { ...unstarted, dates: [{ at: AT - 5 * H, date: AT }, { at: AT - 3 * H, date: null }] })), []);
});
Deno.test('D1: a draft that cannot be played is postponed an hour before, everyone is told, and it never starts', () => {
  const three = SEATS.slice(0, 3);
  assertEquals(found(draft([], { ...putOff({ told: three }), seats: three })), []);
  assertEquals(found(draft([], putOff()), { blocked: 'no stock fits' }), []);
  assertEquals(found(draft([], { ...unstarted, seats: three })), ['D1: the draft could not be played (only 3 managers) and was not postponed.']);
  assertEquals(found(draft([], putOff({ told: ['u1', 'u2', 'u3'] })), { blocked: 'no stock fits' }), ['D1: a manager was not told the draft was postponed.']);
  assertEquals(found(draft([], putOff({ at: AT })), { blocked: 'no stock fits' }), ['D1: the draft was postponed later than an hour before its set time.']);
  assertEquals(found(draft(), { blocked: 'no stock fits' }), ['D1: the draft started although it could not be played (no stock fits).']);
});
Deno.test('D1: after a postponement the new time counts', () => {
  const dates = [{ at: AT - 9 * H, date: AT - 3 * H }, { at: AT - 4 * H, date: null }, { at: AT - 3 * H, date: AT }];
  assertEquals(found(draft(undefined, { dates })), []);
});

// ── D2 ─────────────────────────────────────────────────────────────────────────────────────────
Deno.test('D2: an empty turn, a short roster and a draft left open fail', () => {
  assertEquals(found(pick(8, { symbol: 'SKIP', price: 0, qty: 0, source: 'auto_skip', at: AT + 101 * S })), ['D2: pick 8 is empty.', 'D2: a manager ended the draft without a full roster.']);
  assertEquals(found(draft(STOCKS.slice(0, 7), { status: 'in_progress' })), ['D2: a manager ended the draft without a full roster.', 'D2: the draft started and never finished.']);
});

// ── D3 ─────────────────────────────────────────────────────────────────────────────────────────
Deno.test('D3: the grace is two seconds, and the auto-pick waits for the clock', () => {
  const last = AT + 70 * S, end = last + 30 * S; // pick 8's clock runs from pick 7
  assertEquals(found(pick(8, { at: end + 2 * S })), []);
  assertEquals(found(pick(8, { at: end + 2 * S + 1 })), ["D3: pick 8 is the manager's own, made after their clock ran out."]);
  assertEquals(found(pick(8, { at: end, source: 'auto_best' })), []);
  assertEquals(found(pick(8, { at: end - 1, source: 'auto_queue' })), ['D3: pick 8 was made for the manager before their clock ran out.']);
});
Deno.test('D3: a late pick is refused as late, and one in time is not', () => {
  const end = AT + 100 * S;
  const asked = (at: number, reason: string, user = 'u1') => found({ ...pick(8, { at: end + 4 * S, source: 'auto_best' }), calls: [{ at, user, symbol: 'S9', ok: false, reason }] });
  assertEquals(asked(end + 3 * S, 'pick_clock_expired'), []);
  assertEquals(asked(end + 3 * S, 'not_your_turn', 'u2'), []);
  assertEquals(asked(end + 3 * S, 'no_price'), ['D3: a pick made after the clock ran out was not refused for that (S9, pick 8).']);
  for (const answer of ['pick_clock_expired', 'no_price']) assertEquals(asked(end + 2 * S, answer), []); // the instant the grace ends
  assertEquals(asked(end + S, 'pick_clock_expired'), ['D3: a pick made in time was refused as late (S9, pick 8).']);
});

// ── D4 ─────────────────────────────────────────────────────────────────────────────────────────
const auto = (over: Partial<DraftPick>) => found(pick(8, { source: 'auto_best', at: AT + 101 * S, ...over }));
const stock = (symbol: string): Partial<DraftPick> => ({ symbol, price: price(symbol), qty: 1000 / price(symbol) });
Deno.test('D4: an auto-pick no manager could have made fails', () => {
  assertEquals(auto({}), []);
  assertEquals(auto(stock('S3')), ['D4: the auto-pick of S3 (pick 8) is a stock another manager has.']);
  assertEquals(auto(stock('S11')), ['D4: the auto-pick of S11 (pick 8) is a stock this league may not draft.']);
  assertEquals(auto({ qty: 1 }), ['D4: the auto-pick of S8 (pick 8) is not the number of shares the league gives a pick.']);
});
Deno.test('D4: an auto-pick fits its slot: the prices, the category, and the room in it', () => {
  const slots = [{ id: 'low', count: 1, min: null, max: 80, category: null }, { id: 'tech', count: 1, min: null, max: null, category: 'tech' }];
  // round one fills `low`, round two `tech` (S2, S4, S6 and S8 are in it)
  const take = ['S1', 'S3', 'S5', 'S7', 'S2', 'S4', 'S6', 'S8'];
  const play = (over: Partial<DraftPick>) => found(draft(take, { stake: 'price_tiers', slots }, (_, i) => ({ slot: i < 4 ? 'low' : 'tech', ...(i === 7 ? { source: 'auto_best', at: AT + 101 * S, ...over } : {}) })));
  assertEquals(play({}), []);
  assertEquals(play({ symbol: 'S9', price: 90 }), ["D4: the auto-pick of S9 (pick 8) is not in its slot's category."]);
  assertEquals(play({ slot: 'low' }), ['D4: the auto-pick of S8 (pick 8) sits in a slot that was already full.', ...Array(2).fill('D2: a manager ended the draft with a slot not filled as it should be.')]);
  assertEquals(play({ slot: null }), ['D4: the auto-pick of S8 (pick 8) sits in no slot of the league.', 'D2: a manager ended the draft with a slot not filled as it should be.']);
  const dear = found(draft(['S9', ...take.slice(1)], { stake: 'price_tiers', slots }, (_, i) => ({ slot: i < 4 ? 'low' : 'tech', ...(i === 0 ? { source: 'auto_best', at: AT + 30 * S } : { at: AT + (30 + i) * S }) })));
  assertEquals(dear, ["D4: the auto-pick of S9 (pick 1) is outside its slot's prices."]);
});

// ── D5 ─────────────────────────────────────────────────────────────────────────────────────────
Deno.test('D5: a pick over the budget left, or one that leaves too little, fails', () => {
  const money = (budget: number, take = ['S5', 'S6', 'S7', 'S8', 'S1', 'S2', 'S3', 'S4']) => found(draft(take, { stake: 'budget_cap', notional: null, budget }));
  // at pick 3 the others still have four to buy and take S1 to S4: u3's last stock is then S8, so S7 needs $70 + $80
  assertEquals(money(150), []);
  // S9 instead leaves $60, and S7 would be the cheapest left ($70)
  assertEquals(money(150, ['S5', 'S6', 'S9', 'S8', 'S1', 'S2', 'S3', 'S4']), ["D5: pick 3 (S9) left too little for the manager's other slots."]);
  // on today's cheapest prices alone ($10 for S1) that pick would have passed: the others may take S1 first
  assertEquals(money(160, ['S5', 'S6', 'S9', 'S8', 'S1', 'S2', 'S3', 'S4']), []);
  // u4 takes S8 and S9 on $160: the second costs more than the $80 left
  assertEquals(money(160, ['S5', 'S6', 'S7', 'S8', 'S9', 'S2', 'S3', 'S4']), ['D5: pick 5 (S9) costs more than the budget left.']);
});
Deno.test('D5: when what is left is already too little, the cheapest stock is still allowed', () => {
  // S1 to S3 go to others, u4 has $35 left: the cheapest free stock costs $40, whatever u4 did
  const b = draft(['S1', 'S2', 'S3', 'S5'], { stake: 'budget_cap', notional: null, budget: 85, status: 'in_progress' });
  assertEquals(found(b).filter((x) => x.includes('left too little')), []);
  assertEquals(found(b).filter((x) => x.startsWith('D5')), ['D5: a draft in a budget league got stuck.']);
});

// ── D6 ─────────────────────────────────────────────────────────────────────────────────────────
Deno.test('D6: a pick on somebody else\'s turn, a pick left out, and an order that is not everyone once fail', () => {
  assertEquals(found(draft(undefined, {}, (_, i) => (i === 4 ? { user: 'u1' } : i === 7 ? { user: 'u4' } : {}))),
    ['D6: pick 5 was made for a manager whose turn it was not.', 'D6: pick 8 was made for a manager whose turn it was not.']);
  assertEquals(found(pick(8, { n: 9 }))[0], 'D6: pick 8 is missing or was made twice.');
  assertEquals(found(draft(undefined, { orders: [{ at: AT - H, order: ['u1', 'u2', 'u3', 'u3'] }] })), ["D6: the draft's order is not each manager once.", 'D2: a manager has no place in the draft order, so no turn to fill a roster.']);
});
Deno.test('D6: the order locks an hour before, and a random one does not exist sooner', () => {
  const other = ['u4', 'u1', 'u2', 'u3'];
  assertEquals(found(draft(undefined, { orders: [{ at: AT - H - 1, order: SEATS }] })), ['D6: a random order existed before the draft room opened.']);
  assertEquals(found(draft(undefined, { orders: [{ at: AT - H, order: other }, { at: AT - H + 1, order: SEATS }] })), ['D6: the draft order changed after it was locked.']);
  // a commissioner's own order may change until the lock
  const manual = (orders: DraftBook['orders'], saved: DraftBook['saved']) => found(draft(undefined, { orderMode: 'manual', orders, saved }));
  assertEquals(manual([{ at: AT - 3 * H, order: other }, { at: AT - 2 * H, order: SEATS }], [{ at: AT - 2 * H, order: SEATS }]), []);
  assertEquals(manual([{ at: AT - 3 * H, order: other }, { at: AT - H + 1, order: SEATS }], []), ['D6: the draft order changed after it was locked.']);
  assertEquals(manual([{ at: AT - 3 * H, order: SEATS }], [{ at: AT - 2 * H, order: other }]), ["D6: the draft did not use the commissioner's order."]);
});

// ── D7 ─────────────────────────────────────────────────────────────────────────────────────────
/** Every stock with a size: `big` first, then the rest in the order of STOCKS. */
const sized = (big: string[], over: Partial<DraftBook['stocks'] extends Map<string, infer V> ? V : never> = {}): DraftBook['stocks'] =>
  new Map(STOCKS.map((s, i) => [s, { draftable: s !== 'S11', categories: i % 2 ? ['tech'] : [], cap: big.includes(s) ? 1000 - big.indexOf(s) : 100 - i, ...over }]));
const LATE = { source: 'auto_best', at: AT + 101 * S };
const queue = (symbols: string[], at = AT, user = 'u1') => ({ at, user, symbols });
Deno.test('D7: with no queue the auto-pick takes the largest company it may take', () => {
  const eighth = (symbol: string, stocks = sized(['S11', 'S12', 'S3', 'S9']), over: Partial<DraftBook> = {}) =>
    found(draft(undefined, { stocks, ...over }, (_, i) => (i === 7 ? { ...stock(symbol), ...LATE } : {})));
  // S11 may not be drafted, S12 has no price and S3 is taken: S9 is the largest left
  assertEquals(eighth('S9'), []);
  assertEquals(eighth('S10'), ['D7: the auto-pick (pick 8) did not take the largest company it may take.']);
  // two of one size: either will do; a company of unknown size comes last
  assertEquals(['S8', 'S9', 'S10'].map((s) => eighth(s, sized([], { cap: 5 }))), [[], [], []]);
  const unknown = sized(['S9']);
  unknown.get('S9')!.cap = null;
  assertEquals([eighth('S9', unknown).length, eighth('S8', unknown).length], [1, 0]);
});
Deno.test('D7: the queue comes first, in its order, and a stock that may not be taken is stepped over', () => {
  const eighth = (symbol: string, queues: DraftBook['queues']) => found(draft(undefined, { stocks: sized(['S9']), queues }, (_, i) => (i === 7 ? { ...stock(symbol), ...LATE } : {})));
  const not = "D7: the auto-pick (pick 8) did not take the first stock it may take from the manager's queue.";
  assertEquals(eighth('S10', [queue(['S10', 'S8'])]), []);
  assertEquals(eighth('S8', [queue(['S10', 'S8'])]), [not]);
  assertEquals(eighth('S9', [queue(['S10', 'S8'])]), [not]);
  assertEquals(eighth('S8', [queue(['S3', 'S11', 'S12', 'S8'])]), []); // taken, barred, no price
  assertEquals(eighth('S9', [queue(['S3', 'S11'])]), []); // nothing in it may be taken: the largest
  assertEquals(eighth('S10', [queue(['S8']), queue(['S10'], AT + S)]), []); // the last list saved counts
  assertEquals(eighth('S9', [queue(['S8'], AT, 'u2'), queue(['S8'], AT + 200 * S)]), []); // not another manager's, not a later one
});
Deno.test('D7: a stock whose price did not answer in that very search is passed over, and only that one', () => {
  const eighth = (symbol: string, queued: string[], silent: Map<number, string[]>) =>
    found(draft(undefined, { stocks: sized(['S9', 'S10']), queues: queued.length ? [queue(queued)] : [], silent }, (_, i) => (i === 7 ? { ...stock(symbol), ...LATE } : {}))).length;
  const quiet = (n: number, ...s: string[]) => new Map([[n, s]]);
  assertEquals([eighth('S8', ['S10', 'S8'], quiet(8, 'S10')), eighth('S10', [], quiet(8, 'S9'))], [0, 0]); // the next in the queue; the next largest
  assertEquals([eighth('S8', ['S10', 'S8'], quiet(7, 'S10')), eighth('S10', [], quiet(7, 'S9'))], [1, 1]); // an earlier search excuses nothing
  assertEquals([eighth('S8', ['S10', 'S9', 'S8'], quiet(8, 'S10')), eighth('S8', [], quiet(8, 'S9'))], [1, 1]); // S9 in the queue, S10 by size: it answered
  assertEquals(eighth('S10', ['S10', 'S8'], quiet(8)), 0);
});
Deno.test('D7: a run that searched for two leagues excuses no pick, as nobody can tell whose search went unanswered', () => {
  const run = (...turns: string[]) => ({ quiet: new Set(['S9', 'S10']), answered: new Set(['S9']), picks: ['A#8', 'B#3'], turns: new Set(turns) });
  assertEquals([...silentIn([run('A')], 'A')], [[8, ['S10']]]); // S9 was asked for again, and answered
  assertEquals([...silentIn([run('A', 'B')], 'A')], []);
  assertEquals([...silentIn([run('A', 'B'), { ...run('B'), picks: ['B#4'] }], 'B')], [[4, ['S10']]]); // each run is judged by itself
});
Deno.test('D7: a budget rules out what is too dear and what leaves too little', () => {
  // u4 picks fourth and fifth, the others have three more to buy and take S1 to S3: u4 must keep $40 for S4
  const fourth = (symbol: string, budget: number, big: string[]) => found(draft(['S5', 'S6', 'S7', symbol, 'S1', 'S2', 'S3', 'S4'], { stake: 'budget_cap', notional: null, budget, stocks: sized(big) },
    (_, i) => ({ at: AT + (i < 3 ? (i + 1) * 10 : 61 + (i - 3) * 10) * S, ...(i === 3 ? { source: 'auto_best' } : {}) }))).filter((x) => x.startsWith('D7'));
  assertEquals(fourth('S10', 140, ['S10', 'S9']), []);
  assertEquals(fourth('S9', 140, ['S10', 'S9']), ['D7: the auto-pick (pick 4) did not take the largest company it may take.']);
  assertEquals(fourth('S9', 139, ['S10', 'S9']), []); // S10 would leave $39
});
Deno.test('D7: a stock that would leave a slot nobody can fill is not a legal choice', () => {
  const slots = [{ id: 'any', count: 1, min: null, max: null, category: null }, { id: 'tech', count: 1, min: null, max: null, category: 'tech' }];
  // six stocks are in the category, S12 has no price: after S2 four are left for four managers, and S4 is the largest
  const order = ['u1', 'u2', 'u3', 'u4'], stocks = sized(['S4', 'S5']);
  const b = draft(['S1', 'S2'], { stake: 'price_tiers', slots, stocks }, () => ({ slot: 'any' }));
  assertEquals(choiceAt(b, tape, order, 3, AT + 60 * S).take, ['S4']); // it can go in u3's tech slot
  const full = draft(['S1', 'S2', 'S3', 'S5', 'S4'], { stake: 'price_tiers', slots, stocks: sized(['S6', 'S7']) }, (_, i) => ({ slot: i < 4 ? 'any' : 'tech' }));
  assertEquals(choiceAt(full, tape, order, 6, AT + 90 * S).take, ['S6']);
  // already one stock short: a pick that makes it no worse is still legal
  const last = draft(['S1', 'S2'], { stake: 'price_tiers', slots, stocks: sized(['S4', 'S7']) }, () => ({ slot: 'any' }));
  last.stocks.get('S10')!.draftable = false; // S4, S6 and S8 are left for four tech slots
  assertEquals(choiceAt(last, tape, order, 3, AT + 60 * S).take, ['S4']);
  const mine = draft(['S2', 'S1', 'S3', 'S5'], { stake: 'price_tiers', slots, stocks: sized(['S4', 'S7']) }, (_, i) => ({ slot: i ? 'any' : 'tech' }));
  mine.stocks.get('S10')!.draftable = false; // three tech stocks for the other three, and u1's own open slot is `any`
  const eighth = choiceAt(mine, tape, order, 8, AT + 90 * S);
  assertEquals([eighth.take, eighth.passed, eighth.strands], [['S7'], ['S4'], ['S4']]);
});
Deno.test('D7: the right stock in a slot that leaves another one nobody can fill', () => {
  const slots = [{ id: 'any', count: 1, min: null, max: null, category: null }, { id: 'tech', count: 1, min: null, max: null, category: 'tech' }];
  // after S2 the category has four left (S4, S6, S8, S10) for the four `tech` slots: u3 may take S4, but not in `any`
  const third = (slot: string) => found(draft(['S1', 'S2', 'S4'], { stake: 'price_tiers', status: 'in_progress', slots, stocks: sized(['S4']) },
    (_, i) => (i === 2 ? { slot, source: 'auto_best', at: AT + 51 * S } : { slot: 'any' }))).filter((x) => x.startsWith('D7'));
  assertEquals(third('tech'), []);
  assertEquals(third('any'), ['D7: the auto-pick of S4 (pick 3) went into a slot that leaves some slot of the league no stock can fill.']);
});
Deno.test('D7: one slot with room for two is judged as two slots of the same kind', () => {
  const slot = (id: string, count: number) => ({ id, count, min: null, max: null, category: 'tech' });
  const at = (slots: DraftBook['slots'], n: number) => {
    // u1 has filled one place by pick 8, the other three both of theirs
    const b = draft(STOCKS.slice(0, n - 1), { stake: 'price_tiers', slots, stocks: sized(['S10', 'S2']) }, (_, i) => ({ slot: slots.length === 1 || i < 4 ? 'tech' : 'tech2' }));
    const c = choiceAt(b, tape, SEATS, n, AT + 90 * S);
    return [c.legal, c.take, c.legal.map((s) => slots.some((x) => c.mayGoIn(s, x.id)))];
  };
  assertEquals(at([slot('tech', 2)], 1), [['S2', 'S4', 'S6', 'S8', 'S10'], ['S10'], Array(5).fill(true)]);
  assertEquals(at([slot('tech', 2)], 8), [['S8', 'S10'], ['S10'], [true, true]]);
  for (const n of [1, 8]) assertEquals(at([slot('tech', 2)], n), at([slot('tech', 1), slot('tech2', 1)], n));
});

// ── D8 ─────────────────────────────────────────────────────────────────────────────────────────
Deno.test('D8: the auto-pick is made within 4 seconds, or 20 after an outage it waited for', () => {
  const end = AT + 100 * S;
  const run = (after: number, back: number | null = null, over: Partial<DraftBook> = {}) => {
    const r = new Rubric();
    checkDraft(r, { ...pick(8, { source: 'auto_best', at: end + after }), ...over }, { ...tape, downUntil: () => (back == null ? null : end + back) }, { now: NOW });
    return [r.violations.map((v) => `${v.rule}: ${v.found}`), r.counts.get('D8') ?? 0, r.notes.length];
  };
  assertEquals(run(4 * S), [[], 1, 0]);
  assertEquals(run(4 * S + 100), [['D8: 4.1 s'], 1, 0]);
  assertEquals(run(80 * S, 60 * S), [[], 1, 0]);
  assertEquals(run(80 * S + 100, 60 * S), [['D8: 20.1 s'], 1, 0]);
});
Deno.test('D8: the answer "no trade" is not an outage, so it excuses no late auto-pick', () => {
  const end = AT + 100 * S;
  const late = (kind: Fault['kind'], match?: RegExp) => {
    const p = new PriceWorld(1, () => end), r = new Rubric();
    p.faults.push({ kind, match, symbols: kind === 'unpriced' ? ['S9'] : undefined, from: end - S, to: end + 10 * S });
    checkDraft(r, pick(8, { source: 'auto_best', at: end + 12 * S }), { ...tape, downUntil: (a, b) => p.downUntil(a, b) }, { now: NOW });
    return r.violations.map((v) => `${v.rule}: ${v.found}`);
  };
  assertEquals([late('refuse'), late('timeout')], [[], []]); // 2 seconds after prices came back
  assertEquals([late('no_trade', /trades\/latest$/), late('no_trade'), late('unpriced')], [['D8: 12.0 s'], ['D8: 12.0 s'], ['D8: 12.0 s']]);
});
Deno.test('D6: a manager the app left out of the order is seen, and one who left the league later is not missed', () => {
  const at = (users: string[], joinedAt = AT - H) => users.map((user) => ({ user, joinedAt }));
  const three = SEATS.slice(0, 3);
  assertEquals(seatsAt(AT, three, at(SEATS)), SEATS); // left out: they joined before the start
  assertEquals(seatsAt(AT, SEATS, at(three)), SEATS); // left later: the order still has them
  assertEquals(seatsAt(AT, SEATS, [...at(three), ...at(['u9'], AT + H)]), SEATS); // took over a team later: no seat in the draft
  assertEquals(seatsAt(null, [], at(three)), three);
  assertEquals(found(draft([], { orders: [{ at: AT - H, order: three }] })), ["D6: the draft's order is not each manager once.", 'D2: a manager has no place in the draft order, so no turn to fill a roster.']);
});

// ── D10 ─────────────────────────────────────────────────────────────────────────────────
Deno.test("D10: a pick at any price but the stock's own just then fails, whoever made it", () => {
  const wrong = { price: 80.01, qty: 1000 / 80.01 };
  assertEquals(auto(wrong), ["D10: the auto-pick of S8 (pick 8) is not at the stock's price at that moment."]);
  assertEquals(found(pick(8, wrong)), ["D10: a manager's own pick of S8 (pick 8) is not at the stock's price at that moment."]);
  assertEquals(found(pick(8, { price: 80.004, qty: 1000 / 80.004 })), []); // the same to the cent
  assertEquals(auto(stock('S12')), ["D10: the auto-pick of S12 (pick 8) was made while nothing could give the stock's price."]);
  assertEquals(found(pick(8, stock('S12'))), ["D10: a manager's own pick of S12 (pick 8) was made while nothing could give the stock's price."]);
});
Deno.test('D10: a pick made while the hours could not be read is not judged, and the report says so', () => {
  const r = new Rubric(), b = pick(8, { price: 80.01, qty: 1000 / 80.01 }), at = b.picks[7].at;
  checkDraft(r, b, tape, { now: NOW, hoursUnread: (t) => t === at });
  assertEquals([r.violations.length, r.counts.get('D10'), r.notes], [0, 7, ['D10 not judged for pick 8 of league: the app could not read which hours are in force.']]);
});

// ── D9 ─────────────────────────────────────────────────────────────────────────────────────────
Deno.test("D9: a manager's own pick is not refused for a price the app could get", () => {
  const end = AT + 100 * S; // pick 8 is u1's; the app makes it after their clock ran out
  const asked = (symbol: string, over: Partial<DraftBook['calls'][number]> = {}, canPrice = tape.canPrice) => {
    const r = new Rubric();
    checkDraft(r, { ...pick(8, { at: end + 4 * S, source: 'auto_best' }), calls: [{ at: end - S, user: 'u1', symbol, ok: false, reason: 'no_price', ...over }] }, { ...tape, canPrice }, { now: NOW });
    return r.violations.filter((v) => v.rule === 'D9').map((v) => v.what);
  };
  const broken = ["league: a manager's own pick of S9 (pick 8) was refused for having no price, when the app could price it for an auto-pick."];
  assertEquals(asked('S9'), broken);
  assertEquals(asked('S9', {}, () => false), []); // nothing could price it just then
  assertEquals(asked('S12'), []); // it has no price at all
  assertEquals(asked('S9', { at: end + 3 * S }), []); // too late: D3 judges that answer
  assertEquals(asked('S9', { user: 'u2' }), []); // not their turn
  assertEquals(asked('S9', { reason: 'symbol_owned' }), []);
});
Deno.test('D9: a stock can be priced while any one way to its price still answers', () => {
  let now = AT;
  const world = (over: Partial<Fault>) => {
    const p = new PriceWorld(1, () => now);
    p.faults.push({ kind: 'refuse', from: AT, to: AT + 10 * S, ...over });
    return p.canPrice('SAA', now);
  };
  assertEquals(world({}), false); // everything fails
  assertEquals(world({ match: /\/stocks\/(?!snapshots)[^/]+\/(trades|quotes|bars)/ }), true); // one stock at a time fails
  assertEquals(world({ match: /\/stocks\/snapshots/ }), true); // only the request for many fails
  assertEquals([world({ symbols: ['SAA'] }), world({ symbols: ['SAB'] })], [false, true]);
  assertEquals(world({ kind: 'unpriced', symbols: ['SAA'] }), false);
  now = AT + 10 * S;
  assertEquals(world({}), true); // it is over
});
Deno.test("D9: canPrice says what the app's own price code finds, whichever requests fail", async () => {
  const one = /\/stocks\/(?!snapshots)[^/]+\/(trades|quotes|bars)/, latest = /\/latest$/, daily = /\/bars$/, many = /\/stocks\/snapshots/;
  const cases: Array<[string, boolean, Array<Partial<Fault>>]> = [
    ['nothing fails', true, []],
    ['everything fails', false, [{}]],
    ['only the latest trade says "no trade"', true, [{ kind: 'no_trade', match: /trades\/latest$/ }]],
    ['every latest request says "no trade": the daily close is left', true, [{ kind: 'no_trade' }]],
    ['every latest request fails: the daily close is left', true, [{ match: latest }]],
    ['one stock at a time fails: the request for many is left', true, [{ match: one }]],
    ['"no trade", the daily close times out: the request for many is left', true, [{ kind: 'timeout', match: daily }, { kind: 'no_trade', match: latest }]],
    ['"no trade", and the daily close and the request for many fail', false, [{ match: daily }, { match: many }, { kind: 'no_trade', match: latest }]],
    ['the stock has no price at all', false, [{ kind: 'unpriced', symbols: ['SAA'] }]],
    ['the supplier answers and leaves the stock out', false, [{ kind: 'left_out', symbols: ['SAA'] }]],
    ['the supplier leaves another stock out', true, [{ kind: 'left_out', symbols: ['SBB'] }]],
  ];
  const original = globalThis.fetch, said = console.error;
  console.error = () => {};
  try {
    for (const [name, expected, faults] of cases) {
      const p = new PriceWorld(1, () => AT);
      p.faults.push(...faults.map((f) => ({ kind: 'refuse' as const, from: AT, to: AT + 10 * S, ...f })));
      globalThis.fetch = ((u: string | URL) => Promise.resolve().then(() => p.alpaca(new URL(String(u))))) as typeof fetch;
      const fill = await fetchFillPrice('SAA', 'k', 's', new Date(AT));
      const app = fill.price ?? await secondPrice('SAA', fill, 'k', 's');
      assertEquals([name, app != null, p.canPrice('SAA', AT)], [name, expected, expected]);
    }
  } finally {
    globalThis.fetch = original;
    console.error = said;
  }
});
Deno.test("D9: on the 23-hour day canPrice says what the app's own price code finds outside the regular session", async () => {
  const one = /\/stocks\/(?!snapshots)[^/]+\/(trades|quotes|bars)/, trade = /\/trades\/latest$/, history = /\/trades$/, quote = /\/quotes\/latest$/, daily = /\/bars$/, many = /\/stocks\/snapshots/;
  const night = Date.parse('2027-01-04T03:00:00Z'); // Sunday 10 PM ET, with the night market open
  const stocks = Array.from({ length: 26 }, (_, i) => `SA${String.fromCharCode(65 + i)}`);
  const lively = new PriceWorld(1, () => night, 'extended'), live = stocks.find((s) => lively.live(s, night))!, still = stocks.find((s) => !lively.live(s, night))!;
  const cases: Array<[string, string, number, boolean, Array<Partial<Fault>>]> = [
    ['nothing fails', still, AT, true, []],
    ['everything fails', still, AT, false, [{}]],
    ['one stock at a time fails: the request for many does not stand in', still, AT, false, [{ match: one }]],
    ['only the request for many fails', still, AT, true, [{ match: many }]],
    ['the latest trades fail: the history has one', still, AT, true, [{ match: trade }]],
    ['the history fails: the latest trade is there', still, AT, true, [{ match: history }]],
    ['every trade request fails: a close is left', still, AT, true, [{ match: trade }, { match: history }]],
    ['every trade request and the close fail', still, AT, false, [{ match: trade }, { match: history }, { match: daily }]],
    ['the same at night, for a stock with no live quote', still, night, false, [{ match: trade }, { match: history }, { match: daily }]],
    ['the same at night, for a stock with a live quote', live, night, true, [{ match: trade }, { match: history }, { match: daily }]],
    ['every quote and trade request fails: the close is not asked for', live, night, false, [{ match: trade }, { match: history }, { match: quote }]],
    ['"no trade", and the history fails: a close is left', still, AT, true, [{ kind: 'no_trade', match: trade }, { match: history }, { match: quote }]],
    ['the stock has no price at all', still, AT, false, [{ kind: 'unpriced', symbols: [still] }]],
    ['the supplier answers and leaves the stock out', still, AT, false, [{ kind: 'left_out', symbols: [still] }]],
  ];
  const original = globalThis.fetch, said = console.error;
  console.error = () => {};
  try {
    for (const [name, symbol, at, expected, faults] of cases) {
      const p = new PriceWorld(1, () => at, 'extended');
      p.faults.push(...faults.map((f) => ({ kind: 'refuse' as const, from: at, to: at + 10 * S, ...f })));
      globalThis.fetch = ((u: string | URL) => Promise.resolve().then(() => p.alpaca(new URL(String(u))))) as typeof fetch;
      const read = await fetchDataPrice(symbol, new Date(at), alpacaGetter('k', 's'), () => 0);
      assertEquals([name, read.ok, p.canPrice(symbol, at)], [name, expected, expected]);
    }
  } finally {
    globalThis.fetch = original;
    console.error = said;
  }
});

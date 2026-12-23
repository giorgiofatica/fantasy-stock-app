/**
 * The draft checks on small, hand-made drafts (no database, so the default `deno test supabase/` runs it).
 * Every correct draft must pass, and every broken one must fail for its own rule and no other.
 */
import { assertEquals } from 'jsr:@std/assert';
import { Rubric } from './rubric_checks.ts';
import { checkDraft, type DraftBook, type DraftOpts, type DraftPick, type DraftTape, pickerAt } from './draft_checks.ts';
import { instant } from './price_world.ts';

const H = 3_600_000, S = 1_000;
const AT = Date.parse('2027-01-03T15:00:00Z');
const NOW = AT + 2 * H;
const SEATS = ['u1', 'u2', 'u3', 'u4'];
const STOCKS = Array.from({ length: 12 }, (_, i) => `S${i + 1}`); // S1 costs $10, S2 $20, up to S12 at $120
const price = (s: string) => Number(s.slice(1)) * 10;
const tape: DraftTape = { priceAt: price, hasPrice: (s) => s !== 'S12' };

/** Four managers, two rounds, ten seconds between picks, the stocks in `take` order. */
function draft(take = STOCKS.slice(0, 8), over: Partial<DraftBook> = {}, each: (p: DraftPick, i: number) => Partial<DraftPick> = () => ({})): DraftBook {
  const b: DraftBook = {
    leagueId: 'L', name: 'league', stake: 'fixed_notional', rounds: 2, budget: null, notional: 1000, pickSeconds: 30, orderMode: 'random', status: 'completed',
    startedAt: AT, dates: [{ at: AT - 5 * H, date: AT }], postponed: null, seats: SEATS, orders: [{ at: AT - H, order: SEATS }], saved: [], slots: [], picks: [], calls: [],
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
  const asked = (at: number, reason: string, user = 'u1') => found({ ...pick(8, { at: end + 20 * S, source: 'auto_best' }), calls: [{ at, user, symbol: 'S9', ok: false, reason }] });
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
  assertEquals(auto(stock('S12')), ['D4: the auto-pick of S12 (pick 8) is a stock with no price.']);
  assertEquals(auto({ price: 80.01, qty: 1000 / 80.01 }), ["D4: the auto-pick of S8 (pick 8) is not at the stock's price at that moment."]);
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
  assertEquals(money(90), []);
  // everyone spends $90: a dollar less and u4's first pick leaves too little, and each second pick is over
  assertEquals(money(89), ["D5: pick 4 (S8) left too little for the manager's other slots.", ...[[5, 'S1'], [6, 'S2'], [7, 'S3'], [8, 'S4']].map(([n, s]) => `D5: pick ${n} (${s}) costs more than the budget left.`)]);
  // u4 takes S10 and has $10 left; S1 is the cheapest stock still free and costs just that
  assertEquals(money(110, ['S5', 'S6', 'S7', 'S10', 'S1', 'S2', 'S3', 'S4']), []);
  assertEquals(money(105, ['S5', 'S6', 'S7', 'S10', 'S1', 'S2', 'S3', 'S4']), ["D5: pick 4 (S10) left too little for the manager's other slots.", 'D5: pick 5 (S1) costs more than the budget left.']);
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
  assertEquals(found(draft(undefined, { orders: [{ at: AT - H, order: ['u1', 'u2', 'u3', 'u3'] }] })), ["D6: the draft's order is not each manager once."]);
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

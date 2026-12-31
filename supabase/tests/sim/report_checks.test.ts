/** C11, C12, C13 and P2's part of the Claims report, on made-up reports: a right one passes, and each way of being wrong is named by its rule. */
import { assertEquals } from 'jsr:@std/assert';
import { checkReport, type Reading, type ReportRow, type Won } from './report_checks.ts';
import { Rubric } from './rubric_checks.ts';

const at = Date.parse;
// the 23-hour day: Sunday 9:00 PM ET, two minutes past midnight, Monday 10:15 AM, and Monday 9:00 PM ET
const [SUN, MIDNIGHT, MORNING, EVENING] = ['2027-01-11T02:00:10Z', '2027-01-11T05:02:00Z', '2027-01-11T15:15:00Z', '2027-01-12T02:00:10Z'].map(at);
const win = (id: string, user: string, symbol: string, t: number, more: Partial<Won> = {}): Won => ({ id, user, symbol, sell: null, at: t, buy: { symbol, qty: 2, price: 50.25 }, sale: null, ...more });
const WON: Won[] = [
  win('1', 'ann', 'SAA', SUN, { sell: 'SBB', sale: { symbol: 'SBB', qty: 1.5, price: 67 } }),
  win('2', 'bob', 'SCC', MIDNIGHT),
  win('3', 'ann', 'SDD', MORNING),
  win('4', 'bob', 'SEE', EVENING),
];
const line = (w: Won): ReportRow => ({ user_id: w.user, symbol: w.symbol, quantity: w.buy!.qty, price: w.buy!.price, sell_symbol: w.sale?.symbol ?? null, sell_quantity: w.sale?.qty ?? null, sell_price: w.sale?.price ?? null });
const [SUNDAY, MONDAY, TUESDAY] = ['2027-01-10', '2027-01-11', '2027-01-12'];
/** What a member is shown when all is right; Tuesday is a date somebody lost a claim on. */
const right = (): Reading => ({ user: 'cal', member: true, days: [MONDAY, SUNDAY], rows: new Map([[SUNDAY, [line(WON[0])]], [MONDAY, WON.slice(1).map(line)], [TUESDAY, []]]) });
const judge = (readings: Reading[], won = WON) => { const r = new Rubric(); checkReport(r, 'L', won, readings, EVENING, new Set()); return r; };
const broken = (change: (x: Reading) => void, won = WON) => { const x = right(); change(x); return [...new Set(judge([x], won).violations.map((v) => v.rule))].sort(); };

Deno.test('a right report passes: each claim under the New York date it filled, two runs on one date', () => {
  const r = judge([right()]);
  assertEquals(r.violations, []);
  assertEquals([r.counts.get('C11')! > 0, r.counts.get('C12'), r.counts.get('C13'), r.counts.get('P2')], [true, 4, 2, undefined]);
});

Deno.test('C11: a claim under the wrong date, missing, twice, or one that was not won', () => {
  const lost = line(win('9', 'cal', 'SZZ', MORNING));
  const cases: Array<[string, (x: Reading) => void]> = [
    ["Monday morning's fill under the Sunday its run belongs to", (x) => { x.rows.get(SUNDAY)!.push(x.rows.get(MONDAY)!.splice(1, 1)[0]); }],
    ["the evening's fill under its UTC date", (x) => { x.rows.get(TUESDAY)!.push(x.rows.get(MONDAY)!.pop()!); x.days.unshift(TUESDAY); }],
    ['a claim that is nowhere', (x) => { x.rows.get(MONDAY)!.pop(); }],
    ['a claim listed twice', (x) => { x.rows.get(MONDAY)!.push(line(WON[1])); }],
    ['a claim that lost', (x) => { x.rows.get(MONDAY)!.push(lost); }],
    ['a claim that lost, on a date with nothing else', (x) => { x.rows.get(TUESDAY)!.push(lost); }],
    ['a date on which nothing filled', (x) => { x.days.push(TUESDAY); }],
    ['a date left out', (x) => { x.days.pop(); }],
    ['a date offered twice', (x) => { x.days.push(MONDAY); }],
    ['a date with fills and no answer', (x) => { x.rows.delete(MONDAY); }],
    ['a reading that failed', (x) => { x.error = 'permission denied'; }],
  ];
  for (const [what, change] of cases) assertEquals(broken(change), ['C11'], what);
});

Deno.test("C12: each line is what the claim's own trades record", () => {
  const first = (x: Reading) => x.rows.get(SUNDAY)![0];
  const cases: Array<[string, (x: Reading) => void]> = [
    ['shares', (x) => { first(x).quantity = 3; }],
    ['price', (x) => { first(x).price = 50.26; }],
    ['no price', (x) => { first(x).price = null; }],
    ['the stock sold', (x) => { first(x).sell_symbol = 'SXX'; }],
    ['shares sold', (x) => { first(x).sell_quantity = 1; }],
    ['price of the sale', (x) => { first(x).sell_price = 66; }],
    ['no line for the sale', (x) => { Object.assign(first(x), { sell_symbol: null, sell_quantity: null, sell_price: null }); }],
    ['a sale nobody named', (x) => { Object.assign(x.rows.get(MONDAY)![0], { sell_symbol: 'SBB', sell_quantity: 1, sell_price: 9 }); }],
  ];
  for (const [what, change] of cases) assertEquals(broken(change), ['C12'], what);
  // a won claim without its trade cannot be right, whatever is shown; nor one whose trade is of another stock
  for (const x of [{ buy: null }, { sale: null }, { buy: { ...WON[0].buy!, symbol: 'SQQ' } }]) assertEquals(broken(() => {}, [{ ...WON[0], ...x }, ...WON.slice(1)]), ['C12']);
});

Deno.test('C13: a date lists its claims in the order they were filled', () => {
  const monday = (x: Reading) => x.rows.get(MONDAY)!;
  const cases: Array<[string, (x: Reading) => void]> = [
    ['last first', (x) => { monday(x).reverse(); }],
    ["the evening run's before the morning's", (x) => { monday(x).unshift(monday(x).pop()!); }],
    ['two of one run changed about', (x) => { monday(x).splice(0, 2, monday(x)[1], monday(x)[0]); }],
  ];
  for (const [what, change] of cases) assertEquals(broken(change), ['C13'], what);
  // a line that is missing or wrong is that rule's own fault, and says nothing about the order of the others
  assertEquals(broken((x) => { monday(x).splice(1, 1); }), ['C11']);
  assertEquals(broken((x) => { monday(x)[1].price = 1; }), ['C12']);
  // and it does not hide a wrong order
  assertEquals(broken((x) => { monday(x).reverse()[1].price = 1; }), ['C12', 'C13']);
  // one line alone has no order to judge
  const one = judge([{ user: 'cal', member: true, days: [SUNDAY], rows: new Map([[SUNDAY, [line(WON[0])]]]) }], [WON[0]]);
  assertEquals([one.violations.length, one.counts.get('C13')], [0, undefined]);
});

Deno.test('one stock won twice on one date by one manager: each claim has its own line, the first before the second', () => {
  const won = [win('1', 'ann', 'SAA', MIDNIGHT), win('2', 'ann', 'SAA', EVENING, { buy: { symbol: 'SAA', qty: 1, price: 80 } })];
  const shown = (rows: ReportRow[]) => judge([{ user: 'cal', member: true, days: [MONDAY], rows: new Map([[MONDAY, rows]]) }], won).violations.map((v) => v.rule);
  assertEquals(shown(won.map(line)), []);
  assertEquals(shown(won.map(line).reverse()), ['C13']);
  assertEquals(shown([line(won[0])]), ['C11']);
  assertEquals(shown([line(won[0]), line(won[0])]), ['C12']);
});

Deno.test('P2: someone with no seat in the league any more gets nothing, and an empty report proves nothing', () => {
  const out = (x: Partial<Reading>): Reading => ({ user: 'gone', member: false, days: [], rows: new Map([[MONDAY, []]]), ...x });
  assertEquals([judge([out({})]).violations.length, judge([out({})]).counts.get('P2')], [0, 1]);
  assertEquals(judge([out({ days: [MONDAY] })]).violations.map((v) => v.rule), ['P2']);
  assertEquals(judge([out({ rows: new Map([[MONDAY, [line(WON[1])]]]) })]).violations.map((v) => v.rule), ['P2']);
  assertEquals(judge([out({ error: 'permission denied' })]).violations, []); // turned away is as good as nothing
  assertEquals(judge([out({})], []).counts.get('P2'), undefined);
});

Deno.test('one fault is told once, however many people and moments show it', () => {
  const r = new Rubric(), said = new Set<string>(), wrong = () => { const x = right(); x.days.push(TUESDAY); return x; };
  for (const t of [MORNING, EVENING]) checkReport(r, 'L', WON, [wrong(), { ...wrong(), user: 'dee' }], t, said);
  assertEquals(r.violations.length, 1);
});

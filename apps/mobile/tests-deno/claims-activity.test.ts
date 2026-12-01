/**
 * League › Activity and the Claims report (board #call-league-activity, A), the pure rules.
 *
 *   cd apps/mobile/tests-deno && deno test .
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { SOURCES } from './sourceManifest.generated.ts';
import { ACTIVITY_PAGE, activityArgs, appendActivity, dayLabel, groupActivity, otherReportDays, hasMoreActivity, parseActivity, parseReport, parseReportDays, reportCards, reportDay, type ActivityRow } from '../lib/activity/activity.ts';

const row = (id: string, userId: string, action: 'buy' | 'sell', symbol: string, createdAt: string | null): ActivityRow => ({ id, userId, symbol, action, price: 1, createdAt });

Deno.test('activity rows: a draft pick or a malformed row makes the page a failed read', () => {
  const ok = { id: '1', user_id: 'u', symbol: 'A', action: 'buy', price: '187.2', created_at: '2026-11-23T15:02:00Z' };
  assertEquals(parseActivity([ok])?.[0].price, 187.2);
  assertEquals(parseActivity([ok, { ...ok, action: 'draft' }]), null);
  assertEquals(parseActivity({}), null);
  assertEquals(parseActivity([]), []);
});

Deno.test('days are New York days, newest first as the server sends them, labelled "MON, NOV 23"', () => {
  const days = groupActivity([
    row('1', 'a', 'buy', 'X', '2026-11-24T03:30:00Z'), // Mon 10:30 PM ET, still Nov 23
    row('2', 'a', 'buy', 'Y', '2026-11-20T20:48:00Z'),
  ]);
  assertEquals(days.map((d) => [d.date, d.label, d.cards.length]), [['2026-11-23', 'MON, NOV 23', 1], ['2026-11-20', 'FRI, NOV 20', 1]]);
  assertEquals(days[0].cards[0].time, '10:30 PM ET');
});

Deno.test('a buy and a sale by one manager in the same minute share a card; two buys never do', () => {
  const days = groupActivity([
    row('1', 'a', 'buy', 'AMGN', '2026-11-23T14:30:40Z'),
    row('2', 'b', 'sell', 'NKE', '2026-11-23T14:30:30Z'),
    row('3', 'a', 'sell', 'DIS', '2026-11-23T14:30:10Z'),
    row('4', 'a', 'buy', 'LOW', '2026-11-23T14:30:05Z'),
  ]);
  const cards = days[0].cards.map((c) => [c.userId, c.buy?.symbol ?? null, c.sell?.symbol ?? null]);
  assertEquals(cards, [['a', 'AMGN', 'DIS'], ['b', null, 'NKE'], ['a', 'LOW', null]]);
});

Deno.test('a pair split by a page boundary joins once the next page lands; a repeated row never shows twice', () => {
  const first = [row('1', 'a', 'buy', 'AMGN', '2026-11-23T14:30:40Z')];
  const second = [row('1', 'a', 'buy', 'AMGN', '2026-11-23T14:30:40Z'), row('3', 'a', 'sell', 'DIS', '2026-11-23T14:30:10Z')];
  const all = appendActivity(first, second);
  assertEquals(all.length, 2);
  assertEquals(groupActivity(all)[0].cards.length, 1);
});

Deno.test('paging: the cursor is the last row (time and id); a short page is the end', () => {
  assertEquals(activityArgs('L', null), { p_league_id: 'L', p_before_at: null, p_before_id: null, p_limit: ACTIVITY_PAGE });
  assertEquals(activityArgs('L', row('9', 'a', 'buy', 'X', '2026-11-23T14:30:00Z')), { p_league_id: 'L', p_before_at: '2026-11-23T14:30:00Z', p_before_id: '9', p_limit: ACTIVITY_PAGE });
  assertEquals(activityArgs('L', row('9', 'a', 'buy', 'X', null)).p_before_id, '9', 'a row with no time still pages');
  assert(hasMoreActivity(Array.from({ length: ACTIVITY_PAGE }, (_, i) => row(String(i), 'a', 'buy', 'X', null))));
  assert(!hasMoreActivity([row('1', 'a', 'buy', 'X', null)]));
});

Deno.test('the day picker lists ONLY the days the server names; the shown day is one of them', () => {
  assertEquals(parseReportDays([{ run_date: '2026-11-23' }, { run_date: '2026-11-19' }]), ['2026-11-23', '2026-11-19']);
  assertEquals(parseReportDays([]), []);
  assertEquals(parseReportDays([{ run_date: 'yesterday' }]), null);
  assertEquals(parseReportDays(null), null);
  const days = ['2026-11-23', '2026-11-19'];
  assertEquals(reportDay(days, null), '2026-11-23');
  assertEquals(reportDay(days, '2026-11-19'), '2026-11-19');
  assertEquals(reportDay(days, '2026-11-20'), '2026-11-23', 'a day the server did not name is never shown');
  assertEquals(reportDay([], null), null);
  assertEquals(dayLabel('2026-11-23'), 'Mon, Nov 23');
  // The date opens in place: its first row IS the shown day, then every OTHER report day the server named, in the server's order.
  assertEquals(otherReportDays(days, '2026-11-23'), ['2026-11-19']);
  assertEquals(otherReportDays(days, '2026-11-19'), ['2026-11-23']);
  assertEquals(otherReportDays(['2026-11-23'], '2026-11-23'), [], 'one day: nothing to open');
  assertEquals(otherReportDays([], null), []);
});

Deno.test('the report: cards in the order served with the served place, and no Sold line for a claim paid from cash', () => {
  const r = (served: number, position: number | null, user: string, sym: string, sell: string | null) => ({ served, position, user_id: user, symbol: sym, price: 10, sell_symbol: sell, sell_price: sell ? 9 : null });
  const cards = reportCards(parseReport([r(1, 1, 'p', 'AMD', 'QCOM'), r(2, 3, 'me', 'AMGN', null), r(3, 11, 'l', 'ABNB', 'TGT'), r(4, 12, 'p', 'LOW', null)])!);
  assertEquals(cards.map((c) => [c.userId, c.place]), [['p', '1st'], ['me', '3rd'], ['l', '11th']]);
  assertEquals(cards[1].fills, [{ buy: { symbol: 'AMGN', price: 10 }, sell: null }]);
  assertEquals(cards[0].fills.map((f) => f.buy.symbol), ['AMD', 'LOW'], 'one card per manager');
  assertEquals(reportCards(parseReport([r(1, 21, 'a', 'X', null)])!)[0].place, '21st');
  assertEquals(reportCards(parseReport([r(1, null, 'a', 'X', null)])!)[0].place, null, 'no place is guessed');
  assertEquals(parseReport([{ user_id: 'a' }]), null);
});

Deno.test('the day picker is the in-place list (Giorgio, 2026-12-01, the redrawn A): no sheet, a light dim, the date as the first row, only the server\'s days', () => {
  const src = SOURCES['components/game/ClaimsReportScreen.tsx'].replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  assert(!/<Sheet\b|components\/sp\/Sheet/.test(src), 'no bottom sheet');
  assert(src.includes("const DIM = 'rgba(8, 12, 28, 0.1)'"), 'a light dim behind');
  assert(src.includes('otherReportDays(days ?? [], day)'), 'beneath the date: only the days the server named');
  assert(src.includes('chevronDown') && src.includes('chevronUp'), 'the chevron flips when it opens');
  assert(/open\.y - CARD_BLEED_Y/.test(src), 'the card grows from where the date was measured');
});

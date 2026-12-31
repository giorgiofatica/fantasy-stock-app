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
  ], 'America/New_York');
  assertEquals(days.map((d) => [d.date, d.label, d.cards.length]), [['2026-11-23', 'MON, NOV 23', 1], ['2026-11-20', 'FRI, NOV 20', 1]]);
  assertEquals(days[0].cards[0].time, '10:30 PM ET');
});

Deno.test('a buy and a sale by one manager in the same minute share a card; two buys never do', () => {
  const days = groupActivity([
    row('1', 'a', 'buy', 'AMGN', '2026-11-23T14:30:40Z'),
    row('2', 'b', 'sell', 'NKE', '2026-11-23T14:30:30Z'),
    row('3', 'a', 'sell', 'DIS', '2026-11-23T14:30:10Z'),
    row('4', 'a', 'buy', 'LOW', '2026-11-23T14:30:05Z'),
  ], 'America/New_York');
  const cards = days[0].cards.map((c) => [c.userId, c.buy?.symbol ?? null, c.sell?.symbol ?? null]);
  assertEquals(cards, [['a', 'AMGN', 'DIS'], ['b', null, 'NKE'], ['a', 'LOW', null]]);
});

Deno.test('a pair split by a page boundary joins once the next page lands; a repeated row never shows twice', () => {
  const first = [row('1', 'a', 'buy', 'AMGN', '2026-11-23T14:30:40Z')];
  const second = [row('1', 'a', 'buy', 'AMGN', '2026-11-23T14:30:40Z'), row('3', 'a', 'sell', 'DIS', '2026-11-23T14:30:10Z')];
  const all = appendActivity(first, second);
  assertEquals(all.length, 2);
  assertEquals(groupActivity(all, 'America/New_York')[0].cards.length, 1);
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

Deno.test('the report: one card per filled claim, numbered by its place in the list, and no Sold line for a claim paid from cash', () => {
  const r = (position: number | null, user: string, sym: string, sell: string | null) => ({ position, user_id: user, symbol: sym, price: 10, sell_symbol: sell, sell_price: sell ? 9 : null });
  // Two managers served as 1st in the waiver order, one manager twice with another in between, and a row with no position.
  const cards = reportCards(parseReport([r(1, 'p', 'AMD', 'QCOM'), r(1, 'me', 'AMGN', null), r(11, 'p', 'LOW', 'TGT'), r(null, 'l', 'ABNB', null)])!);
  assertEquals(cards.map((c) => [c.place, c.userId, c.fill.buy.symbol, c.fill.sell?.symbol ?? null]), [
    ['1st', 'p', 'AMD', 'QCOM'],
    ['2nd', 'me', 'AMGN', null],
    ['3rd', 'p', 'LOW', 'TGT'],
    ['4th', 'l', 'ABNB', null],
  ], 'the number is the place in the list, whatever position says');
  assertEquals(cards[1].fill, { buy: { symbol: 'AMGN', price: 10 }, sell: null });
  const many = reportCards(parseReport(Array.from({ length: 22 }, (_, i) => r(1, 'p', `S${i}`, null)))!);
  assertEquals([many.length, new Set(many.map((c) => c.place)).size, many[10].place, many[20].place], [22, 22, '11th', '21st'], 'no number repeats');
  assertEquals(reportCards([]), []);
  assertEquals(parseReport([{ user_id: 'a' }]), null);
});

Deno.test('the report screen keys its cards by place: one manager can have two', () => {
  const src = SOURCES['components/game/ClaimsReportScreen.tsx'];
  assert(src.includes('<TradeCard key={c.place}') && !src.includes('key={c.userId}'));
});

Deno.test('the day picker is the in-place list (Giorgio, 2026-12-01, the redrawn A): no sheet, a light dim, the date as the first row, only the server\'s days', () => {
  const src = SOURCES['components/game/ClaimsReportScreen.tsx'].replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  assert(!/<Sheet\b|components\/sp\/Sheet/.test(src), 'no bottom sheet');
  assert(src.includes("const DIM = 'rgba(8, 12, 28, 0.1)'"), 'a light dim behind');
  assert(src.includes('otherReportDays(days ?? [], day)'), 'beneath the date: only the days the server named');
  assert(src.includes('chevronDown') && src.includes('chevronUp'), 'the chevron flips when it opens');
  assert(/open\.y - CARD_BLEED_Y/.test(src), 'the card grows from where the date was measured');
});

// ── Three states on each screen: failed, none yet, some (the Planner, 2026-12-01: no board) ─────────────────────────

import { activityState, readActivityReply, readReportDaysReply, readReportReply, reportState } from '../lib/activity/activity.ts';
import { CLAIM_COPY } from '../lib/claims/copy.ts';

Deno.test('the three strings are the Planner\'s, and nothing is pending', () => {
  assertEquals(CLAIM_COPY.activityLoadFailed, "Your league's activity didn't load.");
  assertEquals(CLAIM_COPY.reportLoadFailed, "The claims report didn't load.");
  assertEquals(CLAIM_COPY.noReportYet, 'No claims report yet.');
  assertEquals(CLAIM_COPY.noBuysOrSells, 'No buys or sells yet.');
});

Deno.test('a read FAILED only when its { error } is set (supabase-js does not throw), never because it is empty', () => {
  const err = { message: 'x' };
  assertEquals(readActivityReply({ data: null, error: err }), null);
  assertEquals(readActivityReply({ data: [{ id: '1', user_id: 'u', symbol: 'A', action: 'buy', price: 1, created_at: null }], error: err }), null, 'an error wins over any data');
  assertEquals(readActivityReply({ data: [], error: null }), [], 'an empty page is not a failure');
  assertEquals(readActivityReply({ data: { not: 'a page' }, error: null }), null);
  assertEquals(readReportDaysReply({ data: null, error: err }), null);
  assertEquals(readReportDaysReply({ data: [{ run_date: '2026-11-23' }], error: err }), null);
  assertEquals(readReportDaysReply({ data: [], error: null }), { days: [], filledOn: {} }, 'no day yet is an answer');
  assertEquals(readReportReply({ data: null, error: err }), null);
  assertEquals(readReportReply({ data: [], error: null }), []);
});

Deno.test('Activity: failed, none yet, some (and loading)', () => {
  assertEquals(activityState({ status: 'error', rows: [] }), 'failed');
  assertEquals(activityState({ status: 'ready', rows: [] }), 'none');
  assertEquals(activityState({ status: 'ready', rows: [{}] }), 'some');
  assertEquals(activityState({ status: 'loading', rows: [] }), 'loading');
  // The reads, end to end through the reply readers.
  const stateOf = (r: { data: unknown; error: unknown }) => { const rows = readActivityReply(r); return activityState(rows === null ? { status: 'error', rows: [] } : { status: 'ready', rows }); };
  assertEquals(stateOf({ data: null, error: { message: 'x' } }), 'failed');
  assertEquals(stateOf({ data: [], error: null }), 'none');
  assertEquals(stateOf({ data: [{ id: '1', user_id: 'u', symbol: 'A', action: 'buy', price: 1, created_at: null }], error: null }), 'some');
});

Deno.test('Claims report: failed, none yet, some; "No claims report yet." NEVER shows when the days read FAILED', () => {
  assertEquals(reportState(undefined, undefined), 'loading');
  assertEquals(reportState(null, undefined), 'failed', 'the days read failed: failed, never none');
  assertEquals(reportState(null, null), 'failed');
  assertEquals(reportState(null, []), 'failed');
  assertEquals(reportState([], undefined), 'none');
  assertEquals(reportState(['2026-11-23'], null), 'failed', 'a day listed but its report failed to read');
  assertEquals(reportState(['2026-11-23'], undefined), 'loading');
  assertEquals(reportState(['2026-11-23'], []), 'some');
  assertEquals(reportState(['2026-11-23'], [{}]), 'some');
  // End to end: an error on the days read is failed; an empty answer is none.
  const days = (r: { data: unknown; error: unknown }) => reportState(readReportDaysReply(r)?.days ?? null, undefined);
  assertEquals(days({ data: null, error: { message: 'x' } }), 'failed');
  assertEquals(days({ data: [], error: null }), 'none');
  assertEquals(days({ data: [{ run_date: '2026-11-23' }], error: null }), 'loading');
});

Deno.test('the screens use those states and those strings, and the failed ones offer Try again (source guard)', () => {
  const league = SOURCES['app/(tabs)/league.tsx'];
  assert(league.includes('<ActivityList activity={activity} onRetry={retry} />'), 'the list takes the retry; a failed read no longer replaces it (the Claims report row stays)');
  const list = SOURCES['components/game/ActivityList.tsx'];
  assert(list.includes("state === 'failed'") && list.includes('CLAIM_COPY.activityLoadFailed') && list.includes('onRetry={onRetry}'));
  assert(list.includes("state === 'none'") && list.includes('CLAIM_COPY.noBuysOrSells'));
  const report = SOURCES['components/game/ClaimsReportScreen.tsx'];
  assert(report.includes("state === 'failed'") && report.includes('CLAIM_COPY.reportLoadFailed') && report.includes('onRetry={retry}'));
  assert(report.includes("state === 'none'") && report.includes('CLAIM_COPY.noReportYet'));
  const api = SOURCES['lib/activity/activityApi.ts'];
  assert(api.includes('readActivityReply(') && api.includes('readReportDaysReply(') && api.includes('readReportReply('), 'every read goes through the { error } check');
  for (const f of ['app/(tabs)/league.tsx', 'components/game/ActivityList.tsx', 'components/game/ClaimsReportScreen.tsx', 'lib/activity/activityApi.ts']) {
    assert(!SOURCES[f].includes('CLAIM_COPY_PENDING'), `${f} has no pending string`);
  }
});

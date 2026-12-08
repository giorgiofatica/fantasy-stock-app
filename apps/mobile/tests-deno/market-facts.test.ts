// market-facts (hours plan, workstream 4): the windows read's parser, "did anything change", and the sheet rows that follow the
// market row without a reload of every league fact.
import { assert, assertEquals, assertStrictEquals } from 'jsr:@std/assert';

import { CALENDAR_LOOKBACK_DAYS, calendarSince, needsCalendarRead, parseCalendarReply, rereadCounts, fullReadCounts } from '../lib/market/calendarRead.ts';
import { sameMarketFacts, sheetForMarket } from '../lib/market/marketFacts.ts';

const row = (d: string, over: Record<string, unknown> = {}) => ({
  session_date: d,
  open_et: '09:30:00',
  close_et: '16:00:00',
  opens_at: `${d}T14:30:00+00:00`,
  closes_at: `${d}T21:00:00+00:00`,
  schedule: 'regular',
  ...over,
});
const reply = (rows: unknown, count: number | null = Array.isArray(rows) ? rows.length : null, error: unknown = null) => ({ data: rows, count, error });

Deno.test('the calendar read: sessions, their windows and the schedule, as one snapshot', () => {
  const read = parseCalendarReply(reply([row('2026-12-07'), row('2026-12-08')]));
  assertEquals(read, {
    schedule: 'regular',
    sessions: [
      { sessionDate: '2026-12-07', openEt: '09:30:00', closeEt: '16:00:00', opensAt: '2026-12-07T14:30:00+00:00', closesAt: '2026-12-07T21:00:00+00:00' },
      { sessionDate: '2026-12-08', openEt: '09:30:00', closeEt: '16:00:00', opensAt: '2026-12-08T14:30:00+00:00', closesAt: '2026-12-08T21:00:00+00:00' },
    ],
  });
});

Deno.test('a day with no bounds stays unknown on its own: never filled from open_et / close_et, never spread to its neighbours', () => {
  const read = parseCalendarReply(reply([row('2026-12-07', { opens_at: null, closes_at: null }), row('2026-12-08', { closes_at: 'soon' })]))!;
  assertEquals(read.sessions.map((s) => [s.opensAt, s.closesAt]), [[null, null], ['2026-12-08T14:30:00+00:00', null]]);
});

Deno.test('a read that cannot be trusted as complete is a FAILED read', () => {
  const two = [row('2026-12-07'), row('2026-12-08')];
  // Before the push the function refuses the app.
  assertEquals(parseCalendarReply(reply(null, null, { code: '42501' })), null);
  assertEquals(parseCalendarReply(reply(two, 3)), null, 'PostgREST returned fewer rows than it counted');
  assertEquals(parseCalendarReply(reply(two, null)), null, 'no count: completeness cannot be shown');
  assertEquals(parseCalendarReply(reply({}, 0)), null);
  assertEquals(parseCalendarReply(reply([row('2026-12-07', { session_date: 'Monday' })])), null);
  assertEquals(parseCalendarReply(reply([row('2026-12-07', { open_et: null })])), null);
  assertEquals(parseCalendarReply(reply([row('2026-12-07'), row('2026-12-08', { schedule: 'extended' })])), null, 'two schedules in one snapshot');
  // An empty calendar is an answer, not a failure.
  assertEquals(parseCalendarReply(reply([], 0)), { schedule: null, sessions: [] });
});

Deno.test('the read is bounded: about 13 months back plus the 90 days ahead, far under the 1000-row cap', () => {
  assertEquals(CALENDAR_LOOKBACK_DAYS, 400);
  assertEquals(calendarSince(new Date('2026-12-07T12:00:00Z')), '2025-11-02');
});

Deno.test('the calendar is read again when it is missing or the schedule has been switched, else left alone', () => {
  const m = { schedule: 'regular' };
  assert(needsCalendarRead(m, { count: 0, schedule: null }));
  assert(needsCalendarRead({ schedule: 'extended' }, { count: 300, schedule: 'regular' }));
  assert(!needsCalendarRead(m, { count: 300, schedule: 'regular' }));
  assert(!needsCalendarRead({ schedule: null }, { count: 300, schedule: 'regular' }), 'an answer that names no schedule says nothing');
  assert(!needsCalendarRead(null, { count: 0, schedule: null }));
});

const facts = {
  coverage_through: '2027-03-07',
  status: 'open' as const, reason: 'regular_session', session_open_at: '2026-12-07T14:30:00Z', session_close_at: '2026-12-07T21:00:00Z',
  next_open_at: null, schedule: 'regular', trading_day: '2026-12-07', next_trading_day: null, as_of: '2026-12-07T15:00:00Z', skew_ms: 40,
};

Deno.test('a re-read that says the same thing is the same row: coming back to the app does not reload Home', () => {
  assert(sameMarketFacts(facts, { ...facts, as_of: '2026-12-07T18:00:00Z', skew_ms: -900 }));
  assert(!sameMarketFacts(null, facts));
  assert(!sameMarketFacts(facts, null));
  assert(sameMarketFacts(null, null));
  for (const over of [
    { status: 'closed' }, { reason: 'after_hours' }, { session_close_at: '2026-12-07T18:00:00Z' }, { next_open_at: 'x' },
    { schedule: 'extended' }, { trading_day: '2026-12-08' }, { next_trading_day: '2026-12-08' }, { session_open_at: 'x' },
    { skew_ms: 600_000 }, // the phone's clock was changed
  ]) {
    assert(!sameMarketFacts(facts, { ...facts, ...over } as typeof facts), JSON.stringify(over));
  }
});

const league = (over: Record<string, unknown> = {}) => ({
  id: 'L1', draft_status: 'completed', season_status: 'active', current_week: 1, num_weeks: 6, league_start_date: '2026-12-08T14:30:00Z', ...over,
// deno-lint-ignore no-explicit-any
}) as any;
// deno-lint-ignore no-explicit-any
const sheetRow = (over: Record<string, unknown> = {}) => ({ id: 'L1', name: 'A', seasonPhase: 'pre_season', marketOpen: false, seasonLabel: 'Starts Mon, Dec 7', ...over }) as any;
const week = [{ sessionDate: '2026-12-07', openEt: '09:30:00', closeEt: '16:00:00', opensAt: '2026-12-07T14:30:00Z', closesAt: '2026-12-07T21:00:00Z' }];

Deno.test('at the opening the sheet row goes live and the season starts, from the market row alone', () => {
  const out = sheetForMarket([sheetRow()], [league()], { status: 'open' }, week, new Date('2026-12-07T14:30:01Z'));
  assertEquals([out[0].marketOpen, out[0].seasonPhase, out[0].seasonLabel], [true, 'regular', '']);
});

Deno.test('at the close it goes back to closed; unknown is never open', () => {
  const live = sheetRow({ seasonPhase: 'regular', marketOpen: true, seasonLabel: '' });
  for (const status of ['closed', 'unknown'] as const) {
    assertEquals(sheetForMarket([live], [league()], { status }, week, new Date('2026-12-07T21:00:01Z'))[0].marketOpen, false, status);
  }
});

Deno.test('nothing to change keeps the same array; no market row, or a row with no league, is left as it was read', () => {
  const rows = [sheetRow({ seasonPhase: 'regular', marketOpen: true, seasonLabel: '' })];
  assertStrictEquals(sheetForMarket(rows, [league()], { status: 'open' }, week, new Date('2026-12-07T15:00:00Z')), rows);
  assertStrictEquals(sheetForMarket(rows, [league()], null, week, new Date()), rows);
  assertStrictEquals(sheetForMarket(rows, [], { status: 'closed' }, week, new Date()), rows);
});

// The wiring, read from the source (these run in React Native, which Deno cannot mount).
const source = (path: string) => Deno.readTextFileSync(new URL(`../${path}`, import.meta.url));

Deno.test('LeagueContext: one market-only read through the watch, the full read takes its ticket, sign-out stops it', () => {
  const ctx = source('lib/LeagueContext.tsx');
  assert(ctx.includes("supabase.rpc('trading_window_status')"));
  assert(ctx.includes("supabase.rpc('trading_calendar_windows', {}, { count: 'exact' }).gte('session_date', calendarSince(new Date()))"));
  assert(!ctx.includes('market_session_status') && !ctx.includes("from('market_calendar')"));
  // HOURS_KNOB is null outside a DEV capture (hours-capture-knob.test.ts): the app's read is the market row alone.
  assert(ctx.includes('read: HOURS_KNOB ? HOURS_KNOB.read : readMarketRow,'), 'the watch re-reads the market row only, never the league facts');
  assert(ctx.includes('fetchSheetFacts(userId, list, watch.begin())'), 'a full read can never put an older market row back');
  assert(/applyCalendar\(facts\.calendar\);\s*facts\.settleMarket\(\);/.test(ctx));
  assertEquals(ctx.match(/stopWatching\(\);/g)?.length, 2, 'both the failed/empty league read and sign-out');
  assert(/state === 'background'[\s\S]{0,80}watch\.pause\(\)/.test(ctx) && /state === 'active' && away[\s\S]{0,80}watch\.resume\(\)/.test(ctx));
  assert(ctx.includes('sheetLeagues: shownSheet,'));
});

Deno.test('Home reads the server clock, and a read overtaken by the open or the close is dropped', () => {
  const hook = source('lib/home/useHomeLeague.ts');
  assert(hook.includes('const now = serverNow(market);'));
  assert(hook.includes('bars, marketCalendar, now };'));
  assert(hook.includes('if (seq < shownSeqRef.current) return;') && hook.includes('shownSeqRef.current = seq;'));
});

// The watch re-reads the calendar behind the screen. `epoch` moves when a newer read is applied and at sign-out.
Deno.test('a calendar re-read counts only if it answered and nothing has overtaken it', () => {
  const read = { sessions: [], schedule: 'regular' };
  assert(rereadCounts(read, 3, 3));
  assert(!rereadCounts(read, 3, 4), 'a newer calendar, or a sign-out, came first');
  assert(!rereadCounts(null, 3, 3), 'a failed re-read keeps what is held');
  const context = Deno.readTextFileSync(new URL('../lib/LeagueContext.tsx', import.meta.url));
  assert(context.includes('const { epoch } = calendarHeld.current;\n'), 'taken before the read');
  assert(context.includes('if (rereadCounts(read, epoch, calendarHeld.current.epoch)) applyCalendar(read);'));
  // Both things that overtake a re-read move the epoch.
  assertEquals(context.split('epoch: calendarHeld.current.epoch + 1').length - 1, 2);
});

// Copilot on #701: the full league read (a pull to refresh) put its calendar on top of one the watch had read while it was away.
Deno.test('the full league read\'s calendar gives way to one applied while it was in flight', () => {
  assert(fullReadCounts(3, { count: 340, epoch: 3 }), 'nothing came in between');
  assert(!fullReadCounts(3, { count: 340, epoch: 4 }), 'a re-read landed first: it stays');
  assert(fullReadCounts(3, { count: 0, epoch: 4 }), 'nothing is held: any answer is better');
  const context = Deno.readTextFileSync(new URL('../lib/LeagueContext.tsx', import.meta.url));
  const taken = context.indexOf('const calendarAskedAt = calendarHeld.current.epoch;');
  const asked = context.indexOf('fetchSheetFacts(userId, list, watch.begin())');
  assert(taken > 0 && taken < asked, 'taken before the read');
  assert(context.includes('if (fullReadCounts(calendarAskedAt, calendarHeld.current)) applyCalendar(facts.calendar);'));
});

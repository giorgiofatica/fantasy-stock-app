// home-official-closes (Giorgio, 2026-12-10, "yes"; PRODUCT_RULES, Trading, "Home and the stock sheet use the same official close";
// price spec section 3, the DECIDED paragraph): on the longer hours Home's "today" and "since the close" read the official closes the
// batch `quote` carries in `closes: { SYM: [{ date, close }, ...] }`, the same two-newest-first list the single `quote` (the stock sheet)
// reads, so the two screens agree to the cent. A symbol the reply carried no closes for is priced from the daily bars exactly as before.
// The choice is made A SYMBOL AT A TIME, never by whether any symbol has closes (CLAUDE.md, the partial-state family).
import { assert, assertEquals } from 'jsr:@std/assert';

import { buildHomeViewModel } from '../lib/home/buildHomeViewModel.ts';
import { officialCloseBefore, officialCloseOn } from '../lib/home/sinceClose.ts';
import { parseQuoteCloses, type OfficialClose } from '../lib/money/quoteState.ts';
import { playoffRoundLabelForWeek } from '../lib/playoffs.ts';
import { etWallClockToUtcIso } from '../lib/time/marketWeek.ts';
import { calendarFor } from './hours-fixtures.ts';

const regular = calendarFor('regular');
const extended = calendarFor('extended');
const at = (d: string, t: string) => new Date(etWallClockToUtcIso(d, `${t}:00`)!);

const THU = '2026-12-03';
const FRI = '2026-12-04';
const MON = '2026-12-07';
const TUE = '2026-12-08';

// The chart's bars (one small exchange's close) and the official closes differ by cents, as measured (1 to 22 cents). Quarter-dollar
// figures keep the sums exact.
const BARS = {
  AAPL: [{ date: THU, close: 99 }, { date: FRI, close: 100 }, { date: MON, close: 110 }],
  MSFT: [{ date: THU, close: 399 }, { date: FRI, close: 400 }, { date: MON, close: 410 }],
};
const OFFICIAL: Record<string, OfficialClose[]> = {
  AAPL: [{ date: MON, close: 110.5 }, { date: FRI, close: 100.25 }],
  MSFT: [{ date: MON, close: 409.75 }, { date: FRI, close: 400.5 }],
};
const LIVE: Record<string, number> = { AAPL: 112, MSFT: 415 };

const input = (now: Date, extra: Record<string, unknown> = {}, calendar = extended) => ({
  now,
  meta: { myUserId: 'me', draftStatus: 'completed', leagueStartDate: '2026-11-02T14:30:00Z', seasonStatus: 'active', currentWeek: 6, numWeeks: 14, playoffTeams: 6, stakeMode: 'fixed_notional', notionalPerSlot: 1000, numRounds: 2, draftOrderWaiting: false },
  market: { status: 'open', reason: 'extended', nextOpenAt: null },
  data: {
    my_ledger: {
      drafts: [
        { symbol: 'AAPL', entry_price: 100, quantity: 10, created_at: '2026-10-01T15:00:00Z' },
        { symbol: 'MSFT', entry_price: 400, quantity: 5, created_at: '2026-10-01T15:00:00Z' },
      ],
      trades: [],
    },
    current_week: {
      week_number: 6,
      my_snapshots: [
        { symbol: 'AAPL', quantity: 10, week_start_price: 105, entered_mid_week: false, created_at: '2026-12-07T02:00:00Z' },
        { symbol: 'MSFT', quantity: 5, week_start_price: 405, entered_mid_week: false, created_at: '2026-12-07T02:00:00Z' },
      ],
      my_trades: [], opponent_snapshots: [], opponent_trades: [],
    },
    matchups: [{ week_number: 6, week_start: etWallClockToUtcIso('2026-12-06', '21:00:00'), week_end: etWallClockToUtcIso('2026-12-11', '20:00:00'), is_playoff: false, team1_user_id: 'me', team2_user_id: 'you', team1_gain: null, team2_gain: null }],
    standings: [
      { user_id: 'me', rank: 1, wins: 4, losses: 1, ties: 0, points_for: 10, display_name: 'Me', is_bot: false },
      { user_id: 'you', rank: 2, wins: 1, losses: 4, ties: 0, points_for: -10, display_name: 'You', is_bot: false },
    ],
  },
  quote: (s: string) => LIVE[s] ?? null,
  bars: BARS,
  playoffRoundLabelForWeek,
  marketCalendar: calendar,
  ...extra,
} as unknown as Parameters<typeof buildHomeViewModel>[0]);
const hero = (now: Date, extra: Record<string, unknown> = {}, calendar = extended) => buildHomeViewModel(input(now, extra, calendar)).hero!;
const closesFor = (map: Record<string, OfficialClose[]>) => (s: string) => map[s] ?? null;

const NIGHT = at(MON, '23:00');
// From the bars alone (today's behaviour): today = 10 x (110-100) + 5 x (410-400); since = 10 x (112-110) + 5 x (415-410).
const BARS_TODAY = 150;
const BARS_SINCE = 45;
// From the official closes: today = 10 x (110.5-100.25) + 5 x (409.75-400.5); since = 10 x (112-110.5) + 5 x (415-409.75).
const OFFICIAL_TODAY = 102.5 + 46.25;
const OFFICIAL_SINCE = 15 + 26.25;

// ── the batch reply's `closes` ────────────────────────────────────────────────────────────────────────────────────────────────────

Deno.test('parseQuoteCloses: each symbol\'s list whole, newest first', () => {
  assertEquals(parseQuoteCloses({ AAPL: [{ date: MON, close: 110.5 }, { date: FRI, close: 100.25 }] }), { AAPL: OFFICIAL.AAPL });
});

Deno.test('parseQuoteCloses: a malformed list is dropped for that symbol alone, never read as zero, and the others are kept', () => {
  const parsed = parseQuoteCloses({
    AAPL: OFFICIAL.AAPL,
    ZERO: [{ date: MON, close: 0 }, { date: FRI, close: 100 }],
    NEG: [{ date: MON, close: -1 }],
    STR: [{ date: MON, close: '110.5' }],
    NAN: [{ date: MON, close: Number.NaN }],
    BADDATE: [{ date: '12/07/2026', close: 110 }],
    ORDER: [{ date: FRI, close: 100 }, { date: MON, close: 110 }],
    DUP: [{ date: MON, close: 110 }, { date: MON, close: 111 }],
    HALF: [{ date: MON, close: 110 }, null],
    EMPTY: [],
    NOTLIST: { date: MON, close: 110 },
    NUL: null,
  });
  assertEquals(parsed, { AAPL: OFFICIAL.AAPL });
});

Deno.test('parseQuoteCloses: no map (every server before the price work), or not a plain object, reads as empty', () => {
  for (const raw of [undefined, null, 'closes', 7, [], [OFFICIAL.AAPL]]) assertEquals(parseQuoteCloses(raw), {}, String(raw));
});

Deno.test('officialCloseOn: the close dated exactly that day, or null: an older close never stands in', () => {
  assertEquals(officialCloseOn(OFFICIAL.AAPL, MON), 110.5);
  assertEquals(officialCloseOn(OFFICIAL.AAPL, FRI), 100.25);
  assertEquals(officialCloseOn(OFFICIAL.AAPL, TUE), null, 'Monday\'s close is not Tuesday\'s');
  assertEquals(officialCloseOn(OFFICIAL.AAPL, THU), null);
});

Deno.test('officialCloseBefore: the newest close strictly before the day', () => {
  assertEquals(officialCloseBefore(OFFICIAL.AAPL, MON), 100.25);
  assertEquals(officialCloseBefore(OFFICIAL.AAPL, TUE), 110.5);
  assertEquals(officialCloseBefore(OFFICIAL.AAPL, FRI), null, 'nothing older in the list');
});

// ── Home on the longer hours ──────────────────────────────────────────────────────────────────────────────────────────────────────

Deno.test('closes for none: identical to today\'s output, whether the field is absent, null or an empty list', () => {
  const base = hero(NIGHT);
  assertEquals([base.today, base.sinceClose], [BARS_TODAY, BARS_SINCE], 'the bars, as before');
  assertEquals(hero(NIGHT, { officialCloses: () => null }), base);
  assertEquals(hero(NIGHT, { officialCloses: () => [] }), base);
});

Deno.test('closes for all: today and since the close read the official closes', () => {
  const h = hero(NIGHT, { officialCloses: closesFor(OFFICIAL) });
  assertEquals(h.today, OFFICIAL_TODAY);
  assertEquals(h.sinceClose, OFFICIAL_SINCE);
  assertEquals(h.unpricedToday, []);
});

Deno.test('closes for some: a symbol at a time, the official close for AAPL and the bars for MSFT', () => {
  const h = hero(NIGHT, { officialCloses: closesFor({ AAPL: OFFICIAL.AAPL }) });
  assertEquals(h.today, 10 * (110.5 - 100.25) + 5 * (410 - 400));
  assertEquals(h.sinceClose, 10 * (112 - 110.5) + 5 * (415 - 410));
  assertEquals(h.unpricedToday, [], 'MSFT is priced from its bars, never left out because AAPL had closes');
  const other = hero(NIGHT, { officialCloses: closesFor({ MSFT: OFFICIAL.MSFT }) });
  assertEquals(other.today, 10 * (110 - 100) + 5 * (409.75 - 400.5));
  assertEquals(other.sinceClose, 10 * (112 - 110) + 5 * (415 - 409.75));
});

Deno.test('the official close wins over a bar close that differs by cents', () => {
  const bar = hero(NIGHT, { officialCloses: closesFor({}) });
  const official = hero(NIGHT, { officialCloses: closesFor(OFFICIAL) });
  assert(bar.today !== official.today && bar.sinceClose !== official.sinceClose, 'the fixture\'s two sources differ');
  assertEquals([official.today, official.sinceClose], [OFFICIAL_TODAY, OFFICIAL_SINCE]);
});

Deno.test('malformed closes in the reply are ignored for that symbol: it falls back to its bars', () => {
  const parsed = parseQuoteCloses({ AAPL: [{ date: MON, close: 0 }, { date: FRI, close: 100.25 }], MSFT: OFFICIAL.MSFT });
  const h = hero(NIGHT, { officialCloses: (s: string) => parsed[s] ?? null });
  assertEquals(h.today, 10 * (110 - 100) + 5 * (409.75 - 400.5), 'AAPL from the bars, never a zero close');
  assertEquals(h.sinceClose, 10 * (112 - 110) + 5 * (415 - 409.75));
});

Deno.test('a symbol whose closes lack the close\'s own date is unpriced: an older official close never stands in, and neither does a bar', () => {
  // The reply carried AAPL's closes, but they stop at Friday: Friday's close is not Monday's. The bars do hold Monday, but mixing a
  // bar into a symbol the reply priced officially would put the two screens out of step again, so AAPL is named, not counted.
  const stale = { AAPL: [{ date: FRI, close: 100.25 }, { date: THU, close: 99.5 }], MSFT: OFFICIAL.MSFT };
  const h = hero(NIGHT, { officialCloses: closesFor(stale) });
  assertEquals(h.today, 5 * (409.75 - 400.5), 'MSFT alone');
  assertEquals(h.sinceClose, 5 * (415 - 409.75));
  assertEquals(h.unpricedToday, ['AAPL']);
});

Deno.test('Sunday once the window is open: since the close alone, from Friday\'s official close', () => {
  const friday = { AAPL: [{ date: FRI, close: 100.25 }, { date: THU, close: 99.5 }], MSFT: [{ date: FRI, close: 400.5 }, { date: THU, close: 399.25 }] };
  const h = hero(at('2026-12-06', '22:00'), { officialCloses: closesFor(friday) });
  assertEquals(h.today, null);
  assertEquals(h.sinceClose, 10 * (112 - 100.25) + 5 * (415 - 400.5));
});

Deno.test('a waiting stock is still left out of "since the close" when the reply carries closes (#714)', () => {
  const h = hero(NIGHT, { officialCloses: closesFor(OFFICIAL), quoteState: (s: string) => (s === 'AAPL' ? 'waiting' : 'live_trade') });
  assertEquals(h.sinceClose, 5 * (415 - 409.75), 'MSFT alone');
  assertEquals(h.today, OFFICIAL_TODAY, 'today is close against close and keeps the waiting stock');
  assertEquals(h.unpricedToday, ['AAPL']);
});

// ── nothing else moves ────────────────────────────────────────────────────────────────────────────────────────────────────────────

Deno.test('during a regular session, and on today\'s hours, the closes are not read: Home\'s one "today" is unchanged', () => {
  const cases: [Date, typeof extended][] = [[at(TUE, '11:00'), extended], [at(MON, '17:00'), regular], [at(TUE, '11:00'), regular]];
  for (const [now, calendar] of cases) {
    const without = hero(now, {}, calendar);
    const withCloses = hero(now, { officialCloses: closesFor({ AAPL: [{ date: MON, close: 1 }, { date: FRI, close: 1 }], MSFT: [{ date: MON, close: 1 }, { date: FRI, close: 1 }] }) }, calendar);
    assertEquals(withCloses, without, now.toISOString());
    assertEquals(without.sinceClose, null);
  }
});

Deno.test('wiring: the hook reads the batch `closes` and hands them to the view model a symbol at a time', () => {
  const src = Deno.readTextFileSync(new URL('../lib/home/useHomeLeague.ts', import.meta.url));
  assert(src.includes('parseQuoteCloses(quoteData?.closes)'), 'parsed from the batch reply');
  assert(/officialCloses: \(sym: string\) => quoteCloses\[sym\] \?\? null/.test(src), 'looked up per symbol');
});

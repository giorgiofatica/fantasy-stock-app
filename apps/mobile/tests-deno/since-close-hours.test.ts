// since-close-hours (hours plan, workstream 4, part 2, item 1): "+$96.10 today" is the regular session's change, fixed at the official
// close, and from the close until the next regular open a second figure, "+$8.40 since the close", counts from it (Giorgio, 2026-12-05,
// board #call-hours-today, "B"). Under `regular`, and during a regular session, nothing changes: one "today".
import { assert, assertEquals } from 'jsr:@std/assert';

import { afterCloseFigures, closeMode, positionsAt, sinceCloseLabel } from '../lib/home/sinceClose.ts';
import { buildHomeViewModel } from '../lib/home/buildHomeViewModel.ts';
import { playoffRoundLabelForWeek } from '../lib/playoffs.ts';
import { etWallClockToUtcIso } from '../lib/time/marketWeek.ts';
import { calendarFor } from './hours-fixtures.ts';
import { heroAccessibilityLabel } from '../lib/home/homeCopy.ts';

const regular = calendarFor('regular');
const extended = calendarFor('extended');
const at = (d: string, t: string) => new Date(etWallClockToUtcIso(d, `${t}:00`)!);

Deno.test('under today\'s hours there is never a "since the close": the window is the session', () => {
  for (const [d, t] of [['2026-12-07', '10:00'], ['2026-12-07', '17:00'], ['2026-12-07', '23:00'], ['2026-12-08', '03:00'], ['2026-12-12', '12:00']]) {
    assertEquals(closeMode(at(d, t), regular), null, `${d} ${t}`);
  }
});

Deno.test('the longer hours: from the 4:00 PM close until the next 9:30 AM open it is "since the close" (the pause and the night too)', () => {
  const mondayClose = etWallClockToUtcIso('2026-12-07', '16:00:00');
  for (const [d, t] of [['2026-12-07', '16:00'], ['2026-12-07', '18:00'], ['2026-12-07', '20:30'], ['2026-12-07', '23:00'], ['2026-12-08', '03:00'], ['2026-12-08', '09:29']]) {
    const m = closeMode(at(d, t), extended);
    assertEquals(m?.closeAt, mondayClose, `${d} ${t}`);
    assertEquals(m?.closeDate, '2026-12-07');
    assertEquals(m?.previousCloseAt, etWallClockToUtcIso('2026-12-04', '16:00:00'));
    assertEquals(m?.previousCloseDate, '2026-12-04');
  }
});

Deno.test('the longer hours, during the regular session: one "today", as before', () => {
  for (const [d, t] of [['2026-12-08', '09:30'], ['2026-12-08', '12:00'], ['2026-12-08', '15:59']]) assertEquals(closeMode(at(d, t), extended), null, `${d} ${t}`);
});

Deno.test('a half day closes at 1:00 PM: the figure is fixed at that close', () => {
  const m = closeMode(at('2026-12-24', '15:00'), extended);
  assertEquals(m?.closeAt, etWallClockToUtcIso('2026-12-24', '13:00:00'));
});

Deno.test('a calendar that cannot judge the window, or has no next open, draws no second figure', () => {
  const unjudged = extended.map((s) => ({ ...s, opensAt: null, closesAt: null }));
  assertEquals(closeMode(at('2026-12-07', '23:00'), unjudged), null);
  assertEquals(closeMode(at('2026-12-07', '23:00'), extended.filter((s) => s.sessionDate <= '2026-12-07')), null, 'no next open: nothing bounds the stretch');
  assertEquals(closeMode(at('2026-12-07', '23:00'), []), null);
});

// ── the figures ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────

const mode = closeMode(at('2026-12-07', '23:00'), extended)!;
const FRI = '2026-12-04';
const MON = '2026-12-07';
const CLOSES: Record<string, Record<string, number>> = {
  AAPL: { [FRI]: 100, [MON]: 110 },
  TSLA: { [FRI]: 190, [MON]: 205 },
  NVDA: { [FRI]: 48, [MON]: 49 },
};
const closeOn = (s: string, d: string) => CLOSES[s]?.[d] ?? null;
const closeBefore = (s: string, d: string) => {
  const dates = Object.keys(CLOSES[s] ?? {}).filter((x) => x < d).sort();
  return dates.length ? CLOSES[s][dates[dates.length - 1]] : null;
};
const LIVE: Record<string, number> = { AAPL: 112, TSLA: 207, NVDA: 52 };
const trade = (symbol: string, action: 'buy' | 'sell', quantity: number, price: number, d: string, t: string) => ({ symbol, action, quantity, price, createdAt: at(d, t) });
const figures = (drafts: { symbol: string; quantity: number }[], trades: ReturnType<typeof trade>[], live: (s: string) => number | null = (s) => LIVE[s] ?? null) =>
  afterCloseFigures({ mode, drafts, trades, quote: live, closeOn, closeBefore });

Deno.test('a position held through: today is close minus the close before, fixed; since the close is the live price minus the close', () => {
  const f = figures([{ symbol: 'AAPL', quantity: 10 }], []);
  assertEquals(f.today.total, 100);
  assertEquals(f.since.total, 20);
  assertEquals(f.today.unpriced, []);
  assertEquals(f.since.unpriced, []);
});

Deno.test('today never moves with the night: the same day at two live prices', () => {
  const a = figures([{ symbol: 'AAPL', quantity: 10 }], [], () => 111);
  const b = figures([{ symbol: 'AAPL', quantity: 10 }], [], () => 90);
  assertEquals([a.today.total, b.today.total], [100, 100]);
  assertEquals([a.since.total, b.since.total], [10, -200]);
});

Deno.test('bought during the regular day: today counts from the buy price; bought after the close: it counts only in "since the close"', () => {
  const f = figures(
    [{ symbol: 'AAPL', quantity: 10 }],
    [trade('TSLA', 'buy', 4, 200, MON, '11:00'), trade('NVDA', 'buy', 5, 50, MON, '22:00')],
  );
  // today: AAPL 10 x (110-100) + TSLA 4 x (205-200); the night buy is not today's.
  assertEquals(f.today.total, 100 + 20);
  // since: AAPL 10 x (112-110) + TSLA 4 x (207-205) + NVDA 5 x (52-50).
  assertEquals(f.since.total, 20 + 8 + 10);
});

Deno.test('sold during the regular day: the proceeds against the close before; sold after the close: against the close', () => {
  const f = figures([{ symbol: 'AAPL', quantity: 10 }], [trade('AAPL', 'sell', 2, 108, MON, '12:00'), trade('AAPL', 'sell', 1, 111, MON, '21:00')]);
  // today: 8 still held x (110-100) + the sale 2 x (108-100); the night sale is not part of the day.
  // since: 7 still held x (112-110); the night sale 1 x (111-110), proceeds minus the close.
  assertEquals(f.today.total, 8 * 10 + 2 * 8);
  assertEquals(f.since.total, 7 * 2 + 1 * (111 - 110));
});

Deno.test('a stock with no close, or no price, is named, never counted as zero', () => {
  const f = figures([{ symbol: 'AAPL', quantity: 10 }, { symbol: 'ZZZZ', quantity: 3 }], []);
  assertEquals(f.today.unpriced, ['ZZZZ']);
  assertEquals(f.since.unpriced, ['ZZZZ']);
  assertEquals(f.today.total, 100);
  const none = figures([{ symbol: 'ZZZZ', quantity: 3 }], []);
  assertEquals([none.today.total, none.since.total], [null, null]);
  const noLive = figures([{ symbol: 'AAPL', quantity: 10 }], [], () => null);
  assertEquals(noLive.today.total, 100, 'the day\'s own figure needs no live price');
  assertEquals(noLive.since.total, null);
});

Deno.test('positionsAt: the drafts, and every trade at or before the instant', () => {
  const trades = [trade('AAPL', 'buy', 5, 100, FRI, '10:00'), trade('AAPL', 'sell', 2, 105, MON, '11:00'), trade('AAPL', 'buy', 9, 111, MON, '22:00')];
  const q = (cut: Date) => positionsAt([{ symbol: 'AAPL', quantity: 10 }], trades, cut).find((p) => p.symbol === 'AAPL')?.quantityBeforeToday;
  assertEquals(q(at(FRI, '09:00')), 10);
  assertEquals(q(at(FRI, '16:00')), 15);
  assertEquals(q(new Date(mode.closeAt)), 13);
  assertEquals(q(at('2026-12-08', '01:00')), 22);
});

Deno.test('the words: "since the close" is the approved phrase, nothing else', () => {
  assertEquals(sinceCloseLabel, 'since the close');
});

// ── Home: the view model ─────────────────────────────────────────────────────────────────────────────────────────────────────────

const homeInput = (now: Date, calendar = extended, withBars = true) => ({
  now,
  meta: { myUserId: 'me', draftStatus: 'completed', leagueStartDate: '2026-11-02T14:30:00Z', seasonStatus: 'active', currentWeek: 6, numWeeks: 14, playoffTeams: 6, stakeMode: 'fixed_notional', notionalPerSlot: 1000, numRounds: 1, draftOrderWaiting: false },
  market: { status: 'open', reason: 'extended', nextOpenAt: null },
  data: {
    my_ledger: { drafts: [{ symbol: 'AAPL', entry_price: 100, quantity: 10, created_at: '2026-10-01T15:00:00Z' }], trades: [] },
    current_week: {
      week_number: 6,
      my_snapshots: [{ symbol: 'AAPL', quantity: 10, week_start_price: 105, entered_mid_week: false, created_at: '2026-12-07T02:00:00Z' }],
      my_trades: [], opponent_snapshots: [], opponent_trades: [],
    },
    matchups: [{ week_number: 6, week_start: etWallClockToUtcIso('2026-12-06', '21:00:00'), week_end: etWallClockToUtcIso('2026-12-11', '20:00:00'), is_playoff: false, team1_user_id: 'me', team2_user_id: 'you', team1_gain: null, team2_gain: null }],
    standings: [
      { user_id: 'me', rank: 1, wins: 4, losses: 1, ties: 0, points_for: 10, display_name: 'Me', is_bot: false },
      { user_id: 'you', rank: 2, wins: 1, losses: 4, ties: 0, points_for: -10, display_name: 'You', is_bot: false },
    ],
  },
  quote: (s: string) => LIVE[s] ?? null,
  bars: withBars ? { AAPL: [{ date: FRI, close: 100 }, { date: MON, close: 110 }] } : {},
  playoffRoundLabelForWeek,
  marketCalendar: calendar,
} as unknown as Parameters<typeof buildHomeViewModel>[0]);
const home = (now: Date, calendar = extended, withBars = true) => buildHomeViewModel(homeInput(now, calendar, withBars));

Deno.test('Home on the longer hours at 11:00 PM Monday: today fixed at the close, and since the close', () => {
  const hero = home(at(MON, '23:00')).hero!;
  assertEquals(hero.today, 100);
  assertEquals(hero.sinceClose, 20);
});

Deno.test('Home during the regular session, or on today\'s hours: one "today" and no second figure', () => {
  const during = home(at('2026-12-08', '11:00')).hero!;
  assertEquals(during.sinceClose, null);
  assertEquals(during.today, 10 * (112 - 110), 'the live price against Monday\'s close');
  const todays = home(at(MON, '17:00'), regular).hero!;
  assertEquals(todays.sinceClose, null);
  assertEquals(todays.today, 10 * (112 - 100), 'unchanged: live against the close before today');
});

Deno.test('Home with the closes unread says nothing second: never a wrong figure', () => {
  const hero = home(at(MON, '23:00'), extended, false).hero!;
  assertEquals(hero.sinceClose, null);
  assertEquals(hero.today, null);
});

Deno.test('wiring: Home draws the figure only from the view model, and the label is the approved phrase', () => {
  const src = (f: string) => Deno.readTextFileSync(new URL(`../${f}`, import.meta.url));
  assert(src('components/home/HomeHero.tsx').includes('sinceClose'));
  assert(src('app/(tabs)/index.tsx').includes('sinceClose={heroVm.sinceClose}'));
});

Deno.test('Home with the Monday close unread never lets an older bar stand in for it', () => {
  const hero = buildHomeViewModel({ ...homeInput(at(MON, '23:00')), bars: { AAPL: [{ date: '2026-12-03', close: 99 }, { date: FRI, close: 100 }] } } as never).hero!;
  assertEquals(hero.sinceClose, null, 'Friday\'s close is not Monday\'s');
  assertEquals(hero.today, null);
});

// A day with no session (Giorgio, 2026-12-09): no figures on Saturday, and on Sunday until the week's window opens; once it is OPEN
// (Pacific Sunday 6:00 PM, 9:00 PM New York, on the longer hours) "since the close" ALONE, counting from Friday's close, and no "today".
const barsFriSat = { AAPL: [{ date: '2026-12-03', close: 99 }, { date: FRI, close: 100 }] };
const homeAt = (now: Date) => buildHomeViewModel({ ...homeInput(now), bars: barsFriSat } as never).hero!;

Deno.test('Saturday on the longer hours: no figures, though the bars could price them', () => {
  for (const t of ['00:30', '12:00', '23:30']) {
    const hero = homeAt(at('2026-12-05', t));
    assertEquals([hero.today, hero.sinceClose], [null, null], t);
  }
});

Deno.test('Sunday before the window opens (9:00 PM New York): no figures', () => {
  for (const t of ['00:00', '12:00', '20:59']) {
    const hero = homeAt(at('2026-12-06', t));
    assertEquals([hero.today, hero.sinceClose], [null, null], t);
  }
});

Deno.test('Sunday once the window is open: since the close alone, from Friday\'s close, and no today', () => {
  for (const t of ['21:00', '22:00', '23:59']) {
    const hero = homeAt(at('2026-12-06', t));
    assertEquals(hero.today, null, `${t}: no today`);
    assertEquals(hero.sinceClose, 10 * (112 - 100), `${t}: live against Friday's close`);
  }
});

Deno.test('the same Sunday evening on a London clock is Monday there: the same figure (the market\'s day, not the phone\'s)', () => {
  // 22:00 New York Sunday = 3:00 AM Monday in London = 7:00 PM Sunday in Pacific. The view model never reads the phone zone.
  const hero = homeAt(new Date('2026-12-07T03:00:00Z'));
  assertEquals([hero.today, hero.sinceClose], [null, 120]);
});

Deno.test('on today\'s hours a weekend has no figures at all: there is no window past the session', () => {
  const hero = buildHomeViewModel({ ...homeInput(at('2026-12-06', '22:00'), regular), bars: barsFriSat } as never).hero!;
  assertEquals([hero.today, hero.sinceClose], [null, null]);
});

Deno.test('the window\'s own edge: open from the first instant, not a minute before', () => {
  const mode = (t: string) => closeMode(at('2026-12-06', t), extended)?.windowOpen;
  assertEquals(mode('20:59'), false);
  assertEquals(mode('21:00'), true);
});

Deno.test('the second figure is spoken after today, or alone when there is no today', () => {
  assertEquals(heroAccessibilityLabel('$1,000.00', '+$5.00, +0.50%', null, null, '+$8.40'), 'Your team, $1,000.00. +$5.00, +0.50% season gain. +$8.40 since the close.');
  assertEquals(
    heroAccessibilityLabel('$1,000.00', '+$5.00, +0.50%', '+$96.10', null, '+$8.40'),
    'Your team, $1,000.00. +$5.00, +0.50% season gain. +$96.10 today. +$8.40 since the close.',
  );
  assertEquals(heroAccessibilityLabel('$1,000.00', '+$5.00, +0.50%', '+$96.10', null, null), 'Your team, $1,000.00. +$5.00, +0.50% season gain. +$96.10 today.');
  const hero = Deno.readTextFileSync(new URL('../components/home/HomeHero.tsx', import.meta.url));
  assert(hero.includes('const sinceText = sinceClose != null'), 'the amount is drawn whenever the view model has one');
  assert(!hero.includes('today != null && sinceClose != null'));
});

// ── waiting stocks (Copilot on #710; spec section 3) ─────────────────────────────────────────────────────────────────────────────
// A `waiting` stock carries its LAST trade as `price`. That trade can be hours old, so it must never be the "now" end of "since the
// close": the stock is named in `unpriced` instead. "today" is fixed at the official close and never reads a live price, so a waiting
// stock's day figure is still right and stays.

const waitingOf = (...syms: string[]) => (s: string) => syms.includes(s);

Deno.test('afterCloseFigures: a waiting stock is left out of "since the close" and named unpriced, not counted at its last trade', () => {
  const f = afterCloseFigures({
    mode, drafts: [{ symbol: 'AAPL', quantity: 10 }, { symbol: 'TSLA', quantity: 4 }], trades: [],
    quote: (s) => LIVE[s] ?? null, closeOn, closeBefore, isWaiting: waitingOf('TSLA'),
  });
  assertEquals(f.since.total, 10 * (112 - 110), 'only AAPL counts');
  assertEquals(f.since.unpriced, ['TSLA']);
  assertEquals(f.today.total, 10 * 10 + 4 * 15, 'the day\'s figure is the close against the close: a stale last trade never enters it');
});

Deno.test('afterCloseFigures: every held stock waiting means no figure, never $0', () => {
  const f = afterCloseFigures({
    mode, drafts: [{ symbol: 'AAPL', quantity: 10 }], trades: [], quote: (s) => LIVE[s] ?? null, closeOn, closeBefore, isWaiting: waitingOf('AAPL'),
  });
  assertEquals(f.since.total, null);
  assertEquals(f.since.unpriced, ['AAPL']);
});

Deno.test('afterCloseFigures: a night buy of a waiting stock is unpriced too (the trade path, not only the held path)', () => {
  const f = afterCloseFigures({
    mode, drafts: [{ symbol: 'AAPL', quantity: 10 }], trades: [trade('NVDA', 'buy', 5, 50, MON, '22:00')],
    quote: (s) => LIVE[s] ?? null, closeOn, closeBefore, isWaiting: waitingOf('NVDA'),
  });
  assertEquals(f.since.total, 20);
  assertEquals(f.since.unpriced, ['NVDA']);
});

Deno.test('afterCloseFigures: with no state read (isWaiting absent) nothing changes', () => {
  const f = afterCloseFigures({ mode, drafts: [{ symbol: 'AAPL', quantity: 10 }], trades: [], quote: (s) => LIVE[s] ?? null, closeOn, closeBefore });
  assertEquals(f.since.total, 20);
});

const withStates = (now: Date, quoteState: (s: string) => string | null) => buildHomeViewModel({ ...homeInput(now), quoteState } as never).hero!;

Deno.test('Home on the longer hours: a waiting stock is out of "since the close" and named in unpricedToday', () => {
  const hero = withStates(at(MON, '23:00'), (s) => (s === 'AAPL' ? 'waiting' : 'live_trade'));
  assertEquals(hero.sinceClose, null, 'the only holding is waiting: no figure, not a stale one');
  assertEquals(hero.today, 100, 'today is fixed at the close and still shows');
  assertEquals(hero.unpricedToday, ['AAPL']);
});

Deno.test('Home on the longer hours: live and from-quotes stocks count as before', () => {
  for (const state of ['live_trade', 'from_quotes']) {
    const hero = withStates(at(MON, '23:00'), () => state);
    assertEquals([hero.today, hero.sinceClose, hero.unpricedToday], [100, 20, []], state);
  }
});

Deno.test('Home on the longer hours, Sunday evening: a waiting stock leaves "since the close" alone empty', () => {
  const hero = buildHomeViewModel({ ...homeInput(at('2026-12-06', '22:00')), bars: barsFriSat, quoteState: () => 'waiting' } as never).hero!;
  assertEquals([hero.today, hero.sinceClose], [null, null]);
  assertEquals(hero.unpricedToday, ['AAPL']);
});

Deno.test('under today\'s hours and in a regular session the state is not read: Home\'s one "today" is unchanged', () => {
  const during = withStates(at('2026-12-08', '11:00'), () => 'waiting');
  assertEquals(during.today, 10 * (112 - 110));
  assertEquals(during.unpricedToday, []);
  const todays = buildHomeViewModel({ ...homeInput(at(MON, '17:00'), regular), quoteState: () => 'waiting' } as never).hero!;
  assertEquals(todays.today, 10 * (112 - 100));
});

Deno.test('wiring: the hook reads the batch `states` and hands them to the view model', () => {
  const src = Deno.readTextFileSync(new URL('../lib/home/useHomeLeague.ts', import.meta.url));
  assert(src.includes('parseQuoteStates'));
  assert(src.includes('quoteState'));
});

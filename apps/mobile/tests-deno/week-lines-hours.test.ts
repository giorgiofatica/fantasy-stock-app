// week-lines-hours (hours plan, workstream 4, item 4): Giorgio's two lines (PRODUCT_RULES, Trading, 2026-12-05, "A") carry the
// week's first opening and last close as the server gives them, in the phone's zone. No day or time is typed in the app.
import { assert, assertEquals } from 'jsr:@std/assert';

import { heldLineProps, matchupWeekLine } from '../lib/game/weekLine.ts';
import { walkthroughPages } from '../lib/game/walkthroughs.ts';
import { buildHomeViewModel } from '../lib/home/buildHomeViewModel.ts';
import { cardBodyShown, cardMessage, preSeasonStartsLabel, SCORING_MESSAGE, scoringStartsLine } from '../lib/home/homeCopy.ts';
import { playoffRoundLabelForWeek } from '../lib/playoffs.ts';
import { BEST_PERFORMANCE_WINS } from '../lib/shell/firstTimeTipPolicy.ts';
import { formatLocalSpan } from '../lib/time/localTime.ts';
import { etWallClockToUtcIso, nextOrdinaryWeek, type MarketCalendarSession } from '../lib/time/marketWeek.ts';
import { calendarFor, dayAfter } from './hours-fixtures.ts';

const regular = calendarFor('regular');
const extended = calendarFor('extended');
const PT = 'America/Los_Angeles';
const ET = 'America/New_York';
const TOKYO = 'Asia/Tokyo';
const at = (d: string, t: string) => new Date(etWallClockToUtcIso(d, `${t}:00`)!);
const line = (calendar: MarketCalendarSession[], now: Date, anchor: string | null = null, zone = PT) =>
  matchupWeekLine({ anchor, calendar, now, zone, loading: false }).text;
const says = (span: string) => `Your week runs ${span}. Best performance wins.`;

Deno.test('an undrafted league on an ordinary week: the next week that has not opened, today and on the longer hours', () => {
  const now = at('2026-12-02', '12:00');
  assertEquals(line(regular, now), says('Mon 6:30 AM to Fri 1:00 PM PT'));
  assertEquals(line(extended, now), says('Sun 6:00 PM to Fri 5:00 PM PT'), 'the approved words, to the letter');
  assertEquals(line(extended, now, null, ET), says('Sun 9:00 PM to Fri 8:00 PM ET'));
  assertEquals(line(regular, now, null, TOKYO), says('Mon 11:30 PM to Sat 6:00 AM GMT+9'));
});

Deno.test('the next ordinary week skips Thanksgiving, holiday Mondays, half days and the Christmas and New Year weeks', () => {
  const week = (now: Date, calendar = regular) => nextOrdinaryWeek(now, calendar)?.weekStart.slice(0, 10) ?? null;
  assertEquals(week(at('2026-11-18', '12:00')), '2026-11-30', 'the week before Thanksgiving week');
  assertEquals(week(at('2027-01-13', '12:00')), '2027-01-25', 'a holiday Monday');
  assertEquals(week(at('2027-02-10', '12:00')), '2027-02-22');
  assertEquals(week(at('2026-12-16', '12:00')), '2027-01-04', 'Christmas (half day and holiday) and New Year');
  assertEquals(week(at('2026-12-16', '12:00'), extended), '2027-01-04', 'its window opens Sunday 9 PM ET, still Jan 4 UTC');
});

Deno.test('a half day alone disqualifies a week that has all five of its days, wherever in the week it falls', () => {
  // The shared calendar's two half days sit in weeks that also have a holiday, so they prove nothing about this rule by themselves.
  const now = at('2026-12-02', '12:00');
  for (const day of ['2026-12-07', '2026-12-09', '2026-12-11']) {
    for (const calendar of [regular, extended]) {
      const shortened = calendar.map((s) => (s.sessionDate === day ? { ...s, closeEt: '13:00:00' } : s));
      assertEquals(nextOrdinaryWeek(now, shortened)!.weekStart.slice(0, 10), '2026-12-14', day);
    }
  }
});

Deno.test('"not yet opened" is judged by the week\'s own first opening: Sunday evening under the longer hours is already this week', () => {
  assertEquals(nextOrdinaryWeek(at('2026-12-06', '20:59'), extended)!.weekStart, etWallClockToUtcIso('2026-12-06', '21:00:00'));
  assertEquals(nextOrdinaryWeek(at('2026-12-06', '21:00'), extended)!.weekStart, etWallClockToUtcIso('2026-12-13', '21:00:00'));
  assertEquals(nextOrdinaryWeek(at('2026-12-07', '09:29'), regular)!.weekStart, etWallClockToUtcIso('2026-12-07', '09:30:00'));
});

Deno.test('a week with any unreadable day is skipped, not patched; no ordinary week, or no calendar, leaves the line alone', () => {
  const now = at('2026-12-02', '12:00');
  for (const key of ['opensAt', 'closesAt'] as const) {
    const blind = regular.map((s) => (s.sessionDate === '2026-12-09' ? { ...s, [key]: null } : s));
    assertEquals(nextOrdinaryWeek(now, blind)!.weekStart, etWallClockToUtcIso('2026-12-14', '09:30:00'), key);
  }
  const cutMidWeek = regular.filter((s) => s.sessionDate <= '2026-12-09');
  assertEquals(nextOrdinaryWeek(now, cutMidWeek), null, 'coverage that ends on a Wednesday');
  assertEquals(line(cutMidWeek, now), BEST_PERFORMANCE_WINS);
  assertEquals(line(regular, at('2027-03-17', '12:00')), BEST_PERFORMANCE_WINS, 'the end of the calendar: its last week has a holiday');
  assertEquals(line([], now), BEST_PERFORMANCE_WINS);
});

Deno.test('once there is a week 1 (or a week on screen), its own times, holidays and half days included', () => {
  const now = at('2026-11-18', '12:00');
  const anchor = (friday: string) => `${friday}T21:00:00Z`;
  assertEquals(line(regular, now, anchor('2026-11-27')), says('Mon 6:30 AM to Fri 10:00 AM PT'), 'a half-day Friday is that week\'s own');
  assertEquals(line(regular, now, anchor('2027-01-22')), says('Tue 6:30 AM to Fri 1:00 PM PT'), 'a holiday Monday');
  assertEquals(line(extended, now, anchor('2027-01-22')), says('Mon 6:00 PM to Fri 5:00 PM PT'));
  assertEquals(line(extended, now, anchor('2026-11-27')), says('Sun 6:00 PM to Fri 2:00 PM PT'));
});

Deno.test('both clock changes: the phone reads its own clock for each instant', () => {
  const now = at('2026-10-27', '12:00');
  for (const friday of ['2026-11-06', '2027-03-19']) {
    assertEquals(line(extended, now, `${friday}T21:00:00Z`), says('Sun 6:00 PM to Fri 5:00 PM PT'), friday);
  }
  assertEquals(line(extended, now, '2026-10-30T20:00:00Z', TOKYO), says('Mon 10:00 AM to Sat 9:00 AM GMT+9'), 'before the US change');
  assertEquals(line(extended, now, '2026-11-06T21:00:00Z', TOKYO), says('Mon 11:00 AM to Sat 10:00 AM GMT+9'), 'after it');
});

Deno.test('a span whose two ends carry different labels names both; an unreadable end is no span', () => {
  assertEquals(formatLocalSpan('2027-03-27T12:00:00Z', '2027-03-29T12:00:00Z', 'Europe/London'), 'Sat 12:00 PM GMT to Mon 1:00 PM GMT+1');
  assertEquals(formatLocalSpan('2026-12-07T14:30:00Z', 'nonsense', PT), null);
});

Deno.test('while still loading the line holds its place unseen; it never shows the next week\'s times first', () => {
  const held = matchupWeekLine({ anchor: null, calendar: regular, now: at('2026-12-02', '12:00'), zone: PT, loading: true });
  assertEquals(held.held, true);
  assert(held.text.startsWith('Your week runs ') && held.text.endsWith(' Best performance wins.'), 'the same shape, so the same height');
  assertEquals(matchupWeekLine({ anchor: null, calendar: [], now: new Date(0), zone: PT, loading: false }), { text: BEST_PERFORMANCE_WINS, held: false, window: null });
});

Deno.test('Matchup walkthrough page 1 is the line it is given', () => {
  assertEquals(walkthroughPages('matchup', 'all', says('X'))[0].lines, [says('X')]);
  assertEquals(walkthroughPages('matchup', 'all')[0].lines, [BEST_PERFORMANCE_WINS], 'no times given: the cut line, never a typed day');
});

Deno.test('Home before the season: "Scoring starts ..." from week 1\'s first opening; unknown draws nothing', () => {
  assertEquals(scoringStartsLine(etWallClockToUtcIso('2026-12-06', '21:00:00'), PT), 'Scoring starts Sun 6:00 PM PT.');
  assertEquals(scoringStartsLine(etWallClockToUtcIso('2026-12-07', '09:30:00'), PT), 'Scoring starts Mon 6:30 AM PT.');
  assertEquals(scoringStartsLine(null, PT), null);
});

Deno.test('the view model hands Home week 1\'s real opening, never the stored nominal instant', () => {
  const vm = (calendar: MarketCalendarSession[], leagueStartDate: string | null = '2027-01-19T14:30:00Z') => buildHomeViewModel({
    now: at('2027-01-12', '12:00'),
    meta: { myUserId: 'me', draftStatus: 'completed', leagueStartDate, seasonStatus: 'regular', currentWeek: 1, numWeeks: 10, playoffTeams: 4, draftOrderWaiting: false },
    market: { status: 'closed', reason: 'after_hours', nextOpenAt: null },
    data: {
      my_ledger: { drafts: [], trades: [] },
      current_week: { week_number: 1, my_snapshots: [], my_trades: [], opponent_snapshots: [], opponent_trades: [] },
      matchups: [{ week_number: 1, week_start: '2027-01-19T14:30:00Z', week_end: '2027-01-22T21:00:00Z', is_playoff: false, team1_user_id: 'me', team2_user_id: 'you', team1_gain: null, team2_gain: null }],
      standings: [],
    },
    quote: () => null,
    bars: {},
    playoffRoundLabelForWeek,
    marketCalendar: calendar,
  } as unknown as Parameters<typeof buildHomeViewModel>[0]);
  assertEquals(vm(regular).phase.kind, 'pre_season');
  assertEquals(vm(regular).scoringStartsAt, etWallClockToUtcIso('2027-01-19', '09:30:00'));
  assertEquals(vm(extended).scoringStartsAt, etWallClockToUtcIso('2027-01-18', '21:00:00'), 'a holiday Monday: Tuesday\'s window opens Monday evening');
  assertEquals(vm([]).scoringStartsAt, null, 'no calendar: no time');
  assertEquals(vm([]).phase.kind, 'pre_season', 'the phase still reads the stored start date, which is never nulled');
  assertEquals(vm(regular, null).scoringStartsAt, etWallClockToUtcIso('2027-01-19', '09:30:00'), 'no start date: week 1\'s own row anchors it');
});

Deno.test('"Season starts" never falls back to the stored nominal date: unreadable calendar says "Season starts soon"', () => {
  const vm = (calendar: MarketCalendarSession[]) => buildHomeViewModel({
    now: at('2027-01-12', '12:00'),
    meta: { myUserId: 'me', draftStatus: 'completed', leagueStartDate: '2027-01-19T14:30:00Z', seasonStatus: 'regular', currentWeek: 1, numWeeks: 10, playoffTeams: 4, draftOrderWaiting: false },
    market: { status: 'closed', reason: 'after_hours', nextOpenAt: null },
    data: {
      my_ledger: { drafts: [], trades: [] },
      current_week: { week_number: 1, my_snapshots: [], my_trades: [], opponent_snapshots: [], opponent_trades: [] },
      matchups: [{ week_number: 1, week_start: '2027-01-19T14:30:00Z', week_end: '2027-01-22T21:00:00Z', is_playoff: false, team1_user_id: 'me', team2_user_id: 'you', team1_gain: null, team2_gain: null }],
      standings: [],
    },
    quote: () => null,
    bars: {},
    playoffRoundLabelForWeek,
    marketCalendar: calendar,
  } as unknown as Parameters<typeof buildHomeViewModel>[0]);
  const label = (calendar: MarketCalendarSession[], zone = PT) => {
    const p = vm(calendar).phase;
    return preSeasonStartsLabel(p.kind === 'pre_season' ? p.seasonStartsAt : 'not pre-season', zone);
  };
  assertEquals(label(regular), 'Season starts Tue 6:30 AM PT', 'a holiday Monday: Tuesday\'s open, the server\'s');
  assertEquals(label(extended), 'Season starts Mon 6:00 PM PT');
  assertEquals(label([]), 'Season starts soon', 'the stored 14:30Z would have printed Tue 6:30 AM PT');
  const p = vm([]).phase;
  assertEquals(p.kind === 'pre_season' ? p.seasonStartsAt : 'x', null);
});

Deno.test('wiring: the screens pass the server\'s times, and no day or time is typed', () => {
  const src = (f: string) => Deno.readTextFileSync(new URL(`../${f}`, import.meta.url));
  for (const f of ['lib/shell/firstTimeTipPolicy.ts', 'lib/home/homeCopy.ts', 'lib/game/weekLine.ts', 'lib/game/walkthroughs.ts']) {
    assert(!/Monday['’]s open|Mon 6:30|Sun 6:00|9:30 AM/.test(src(f).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')), f);
  }
  assert(src('app/(tabs)/index.tsx').includes('scoringMessage={scoringStartsLine(viewModel.scoringStartsAt, zone)}'));
  const matchup = src('app/(tabs)/matchup.tsx');
  assert(matchup.includes("const drafted = activeLeague?.draft_status === 'completed';"), 'before the draft there is no week 1, whatever an old start date says');
  assert(matchup.includes('anchor: drafted ? m.derived?.weekEnd ?? activeLeague?.league_start_date ?? null : null,'));
  assert(matchup.includes('loading: m.status === \'loading\','));
  assert(matchup.includes('card.live, weekLine);'));
  assert(src('lib/game/useWalkthrough.ts').includes('useInfoPopup(week)'));
  const popup = src('components/game/InfoPopup.tsx');
  assert(popup.includes('walkthroughPages(spec.screen, spec.version, week?.text)'));
  assert(popup.includes('week?.held && w.picture === \'week\''));
});

Deno.test('the times never break inside themselves (the W4 checklist, "Wrapping at XL"), and no lone last word', () => {
  const src = (f: string) => Deno.readTextFileSync(new URL(`../${f}`, import.meta.url));
  const popup = src('components/game/InfoPopup.tsx');
  assert(popup.includes('{large ? keepTime(line) : keepDayTime(keepTime(line))}') && popup.includes("lineBreakStrategyIOS={w.picture === 'week' ? 'push-out' : undefined}"));
  const card = src('components/home/ThisWeekCard.tsx');
  assert(card.includes('{keepTime(message)}') && card.includes("lineBreakStrategyIOS={preSeason ? 'push-out' : undefined}"));
});

// Both of these were right in the code and guarded by nothing (the Orchestrator's mutants, 2026-12-08).
Deno.test('the card\'s one line: no line is NOT the Friday message (week 1\'s opening unread before the season)', () => {
  assertEquals(cardMessage(undefined), SCORING_MESSAGE, 'a week being scored gives none of its own');
  assertEquals(cardMessage(null), null, 'no line at all');
  assertEquals(cardMessage('Scoring starts Sun 6:00 PM PT.'), 'Scoring starts Sun 6:00 PM PT.');
  const card = Deno.readTextFileSync(new URL('../components/home/ThisWeekCard.tsx', import.meta.url));
  assert(card.includes('const message = cardMessage(scoringMessage);'));
  const code = card.split('\n').filter((l) => !/^\s*(\*|\/\*|\/\/)/.test(l)).join('\n');
  assert(!code.includes('SCORING_MESSAGE'), 'the card chooses no message of its own');
});

Deno.test('a line still waiting for its times is unseen AND unspoken; a read one is neither', () => {
  assertEquals(heldLineProps(true), { style: { opacity: 0 }, accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' });
  assertEquals(heldLineProps(false), { style: undefined, accessibilityElementsHidden: false, importantForAccessibility: 'auto' });
  const popup = Deno.readTextFileSync(new URL('../components/game/InfoPopup.tsx', import.meta.url));
  assert(popup.includes('const held = !!(week?.held && w.picture === \'week\');'));
  assert(popup.includes('<Text key={line} variant="body" selectable={false} {...heldLineProps(held)} lineBreakStrategyIOS='), 'nothing after the spread but the line break');
});

Deno.test('a week card with no line draws no body at all, so it ends at its own 16 pt padding, not 28 (the empty footer\'s gap)', () => {
  // Before the season or while scoring, the body holds only the message. With none, an empty container still cost the card's 12 pt gap.
  assertEquals(cardBodyShown({ bare: true, message: null }), false);
  assertEquals(cardBodyShown({ bare: true, message: 'Scoring starts Sun 6:00 PM PT.' }), true);
  assertEquals(cardBodyShown({ bare: true, message: SCORING_MESSAGE }), true);
  // A live or scored card always has its tug bar or footer row, whatever else is missing.
  assertEquals(cardBodyShown({ bare: false, message: null }), true);
  const card = Deno.readTextFileSync(new URL('../components/home/ThisWeekCard.tsx', import.meta.url));
  assert(card.includes('cardBodyShown({ bare: scoring || preSeason, message })'), 'the card asks the rule');
  assert(card.includes('{bodyShown ? ('), 'and draws the body only when it says so');
});

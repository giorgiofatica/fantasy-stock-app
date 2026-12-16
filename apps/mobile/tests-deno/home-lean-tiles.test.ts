/**
 * Home without the small lines (Giorgio, 2026-12-12, "yes to home" and "yes to the rest of home"; boards lean-screens-1212 and
 * lean-home-more-1212): the week tiles now carry what the card's header and lines used to say. This week's tile says the state
 * ("Live" / "Closed" / "Scoring"), then the letter and your amount; a playoff tile is named after its round; and on a bye or after a
 * playoff loss that tile is the ONLY thing that says so, so the strip must open with it in view at every text size.
 * Run: `cd apps/mobile/tests-deno && deno test .`
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import {
  anchorIndex, buildSeasonTiles, openingLayout, seasonScoreFit, stripGains, tileBottomWord, tileLabel, tileWeekText, tileWidth, tileWidths,
  LABEL_MAX_SCALE, ROW_LEAD, TILE_GAP, TILE_PAD, type SeasonMatchupRow, type SeasonTile, type SeasonWeeklyResult,
} from '../lib/home/yourSeason.ts';
import { playoffRoundLabelForWeek } from '../lib/playoffs.ts';
import type { PhaseResult } from '../lib/home/homePhase.ts';
import { MONEY_EM } from '../components/sp/logic/numberFit.ts';
import { type as typeTokens } from '../constants/tokens/type.ts';

const ME = 'me';
const base = { numWeeks: 11 as number | null };
const roundOf = (week: number) => playoffRoundLabelForWeek(week, 11, 4); // 4 teams: weeks 12 Semifinals, 13 Final
const row = (week: number, opp: string | null, mine: number | null, theirs: number | null, playoff = false): SeasonMatchupRow => ({
  week_number: week, is_playoff: playoff, team1_user_id: ME, team2_user_id: opp, team1_gain: mine, team2_gain: theirs,
});
const res = (week: number, result: SeasonWeeklyResult['result'], gain: number): SeasonWeeklyResult => ({ week, gain, result });

const regular = Array.from({ length: 11 }, (_, i) => row(i + 1, 'opp', i % 2 ? 40 : -40, 1));
const regularResults = regular.map((m) => res(m.week_number, m.team1_gain! > 1 ? 'W' : 'L', m.team1_gain!));

function build(phase: PhaseResult, rows: SeasonMatchupRow[], results: SeasonWeeklyResult[], currentWeek: number) {
  return buildSeasonTiles({ myUserId: ME, phase, currentWeek, matchups: rows, weeklyResults: results, nameOf: () => 'SavvyCondor997', roundOf });
}
const thisTileOf = (t: SeasonTile[]) => t.find((x) => x.kind === 'this') as Extract<SeasonTile, { kind: 'this' }>;

// ── What this week's tile says ──────────────────────────────────────────────
const live: PhaseResult = { kind: 'live_open', week: 4, isPlayoff: false, round: null, weekEnd: '', ...base };
const closed: PhaseResult = { kind: 'live_closed', week: 4, isPlayoff: false, round: null, reason: 'after_hours', resumesAt: null, weekEnd: '', lastCloseAt: null, ...base };
const scoring: PhaseResult = { kind: 'scoring', week: 4, isPlayoff: false, round: null, weekEnd: '', ...base };
const scored: PhaseResult = { kind: 'scored', week: 4, result: 'L', isPlayoff: false, round: null, nextStart: null, ...base };
const fourRows = [...regular.slice(0, 3), row(4, 'opp', null, null), row(5, 'opp', null, null)];
const threeResults = regularResults.slice(0, 3);

Deno.test('this week: "Live", "Closed", "Scoring" under its marker, and nothing under a final letter but the amount', () => {
  assertEquals(tileBottomWord(thisTileOf(build(live, fourRows, threeResults, 4))), 'Live');
  assertEquals(tileBottomWord(thisTileOf(build(closed, fourRows, threeResults, 4))), 'Closed');
  assertEquals(tileBottomWord(thisTileOf(build(scoring, fourRows, threeResults, 4))), 'Scoring');
  const final = thisTileOf(build(scored, fourRows, [...threeResults, res(4, 'L', -345.68)], 4));
  assertEquals(tileBottomWord(final), null);
  assertEquals([final.result, final.gain], ['L', -345.68]);
});

Deno.test('this week carries an amount only once it is final: never while it runs, is closed or is being scored', () => {
  for (const phase of [live, closed, scoring]) {
    // Even with a gain already on the row, a week that is not scored shows none.
    const t = thisTileOf(build(phase, [...regular.slice(0, 3), row(4, 'opp', 12, null)], [...threeResults, res(4, 'W', 12)], 4));
    assertEquals(t.gain, null, phase.kind);
  }
});

Deno.test('the final amount joins the played weeks in the one number-fit group: same size, cents all or none', () => {
  const big = [...regularResults.slice(0, 3), res(4, 'W', 123456.78)];
  const tiles = build({ ...scored, result: 'W' }, fourRows, big, 4);
  assertEquals(stripGains(tiles), [-40, 40, -40, 123456.78]);
  const fit = seasonScoreFit(stripGains(tiles), 1);
  assertEquals(fit.texts.length, 4);
  // One seven-figure amount drops everyone's cents together, never one tile alone.
  assert(fit.texts.every((s) => !s.includes('.')), fit.texts.join(' '));
});

Deno.test('a bye and a playoff bye: the tile says "Bye"; the bye tile carries no word and no amount', () => {
  const bye = thisTileOf(build({ kind: 'bye', week: 4, nextStart: null, ...base }, [...regular.slice(0, 3), row(4, null, null, null)], threeResults, 4));
  assertEquals([bye.middle, tileBottomWord(bye), bye.gain], ['bye', null, null]);
});

Deno.test('a playoff opponent not named yet: the ring and no word (never "Live")', () => {
  const pending = thisTileOf(build({ kind: 'playoff_pending', week: 13, round: 'Final', previousRound: 'Semifinals', ...base }, [...regular, row(12, 'opp', 64, 1, true), row(13, null, null, null, true)], [...regularResults, res(12, 'W', 64)], 13));
  assertEquals([pending.middle, pending.showLive, tileBottomWord(pending)], ['ring', false, null]);
});

// ── Playoff tiles are named after the round ─────────────────────────────────
Deno.test('playoff tiles carry the round\'s name, this week and past; regular weeks keep "Wk N"', () => {
  const rows = [...regular, row(12, 'opp', 64.2, 21, true), row(13, 'opp', null, null, true)];
  const t = build({ kind: 'live_open', week: 13, isPlayoff: true, round: 'Final', weekEnd: '', ...base }, rows, [...regularResults, res(12, 'W', 64.2)], 13);
  assertEquals(t.map(tileWeekText).slice(-3), ['Wk 11', 'Semifinals', 'Final']);
});

Deno.test('the week you sit out names its round: "Wild card" over "Bye"', () => {
  const six = (week: number) => playoffRoundLabelForWeek(week, 11, 6);
  const t = buildSeasonTiles({ myUserId: ME, phase: { kind: 'playoff_bye', week: 13, round: 'Semifinals', ...base }, currentWeek: 12, matchups: [...regular, row(13, null, null, null, true)], weeklyResults: regularResults, nameOf: () => 'x', roundOf: six });
  const sit = thisTileOf(t);
  assertEquals([tileWeekText(sit), sit.middle, sit.week], ['Wild card', 'bye', 12]);
});

Deno.test('eliminated: the last tile is the playoff loss, named after its round, with its L', () => {
  const t = build({ kind: 'eliminated', round: 'Semifinals', ...base }, [...regular, row(12, 'opp', -88.45, 1, true)], [...regularResults, res(12, 'L', -88.45)], 13);
  const last = t[t.length - 1];
  assert(last.kind === 'played' && last.result === 'L');
  assertEquals(tileWeekText(last), 'Semifinals');
  assertEquals(anchorIndex(t), t.length - 1);
});

Deno.test('VoiceOver says the round, and the final amount of this week', () => {
  assertEquals(tileLabel({ kind: 'played', week: 12, result: 'W', gain: 64.2, round: 'Semifinals' }), 'Week 12, Semifinals, won, +$64.20');
  assertEquals(tileLabel({ kind: 'this', week: 4, middle: 'result', result: 'L', reason: 'scored', showLive: false, gain: -345.68 }), 'Week 4, this week, lost, −$345.68');
});

// ── A tile is as wide as its round's name ───────────────────────────────────
// Archivo Medium's advance widths in em (the tile's "Wk N" line is `caption`: Medium 12).
const NAME_EM: Record<string, number> = { 'Wild card': 4.205, Semifinals: 4.738, Final: 2.21, Quarterfinals: 5.874, 'Round of 16': 5.437 };

Deno.test('a tile widens to hold its round name with 8pt a side, at every text size; a short name keeps the common width', () => {
  assert(MONEY_EM.Medium.digit > 0);
  for (const fs of [1, 1.353, 2.1, 3.118]) {
    const pt = typeTokens.caption.fontSize * Math.min(fs, LABEL_MAX_SCALE);
    for (const [name, em] of Object.entries(NAME_EM)) {
      const [w] = tileWidths([{ kind: 'played', week: 12, result: 'W', gain: 1, round: name }], fs);
      assert(w >= em * pt + 2 * TILE_PAD, `${name} at ${fs}: ${w} < ${em * pt + 2 * TILE_PAD}`);
      assert(w >= tileWidth(fs), `${name} at ${fs} is narrower than a plain tile`);
    }
    assertEquals(tileWidths([{ kind: 'played', week: 1, result: 'W', gain: 1 }, { kind: 'played', week: 13, result: 'W', gain: 1, round: 'Final' }], fs), [tileWidth(fs), tileWidth(fs)]);
  }
  assert(tileWidths([{ kind: 'played', week: 12, result: 'W', gain: 1, round: 'Semifinals' }], 1)[0] > tileWidth(1), 'Semifinals does not fit 72pt at Large');
});

// ── The strip opens with the tile that says the state ───────────────────────
function inView(tiles: SeasonTile[], fontScale: number, viewportWidth: number): { left: number; right: number; offset: number } {
  const widths = tileWidths(tiles, fontScale);
  const a = anchorIndex(tiles);
  const { offset, trailing } = openingLayout({ tileCount: tiles.length, anchorIndex: a, fontScale, viewportWidth, widths });
  const left = ROW_LEAD + widths.slice(0, a).reduce((s, w) => s + w, 0) + a * TILE_GAP - offset;
  // The opening is reachable: the content with its trailing padding is wide enough.
  const content = ROW_LEAD + widths.reduce((s, w) => s + w, 0) + (tiles.length - 1) * TILE_GAP + trailing;
  assert(content >= offset + viewportWidth - 1e-6, `offset ${offset} is past the content ${content}`);
  return { left, right: left + widths[a], offset };
}

const bracketRows = [...regular, row(12, 'opp', 64.2, 21, true), row(13, 'opp', null, null, true)];
const bracketResults = [...regularResults, res(12, 'W', 64.2)];
const STATES: [string, SeasonTile[]][] = [
  ['live week 4', build(live, fourRows, threeResults, 4)],
  ['closed week 11', build({ ...closed, week: 11 }, regular.map((m) => (m.week_number === 11 ? row(11, 'opp', null, null) : m)), regularResults.slice(0, 10), 11)],
  ['bye week 9', build({ kind: 'bye', week: 9, nextStart: null, ...base }, [...regular.slice(0, 8), row(9, null, null, null), row(10, 'opp', null, null)], regularResults.slice(0, 8), 9)],
  ['playoff bye', buildSeasonTiles({ myUserId: ME, phase: { kind: 'playoff_bye', week: 13, round: 'Semifinals', ...base }, currentWeek: 12, matchups: [...regular, row(13, null, null, null, true)], weeklyResults: regularResults, nameOf: () => 'x', roundOf: (w) => playoffRoundLabelForWeek(w, 11, 6) })],
  ['eliminated', build({ kind: 'eliminated', round: 'Semifinals', ...base }, [...regular, row(12, 'opp', -88.45, 1, true)], [...regularResults, res(12, 'L', -88.45)], 13)],
  ['missed playoffs', build({ kind: 'missed_playoffs', ...base }, regular, regularResults, 13)],
  ['the final', build({ kind: 'live_open', week: 13, isPlayoff: true, round: 'Final', weekEnd: '', ...base }, bracketRows, bracketResults, 13)],
  ['week 1', build({ ...live, week: 1 }, [row(1, 'opp', null, null), ...regular.slice(1).map((m) => row(m.week_number, 'opp', null, null))], [], 1)],
];

Deno.test('this week\'s tile, or the last one played, is fully in view when Home opens: L, XXXL and AX5, on 375 to 440pt screens', () => {
  for (const [name, tiles] of STATES) {
    for (const fs of [1, 1.353, 3.118]) {
      for (const vw of [375, 390, 393, 402, 440]) {
        const { left, right } = inView(tiles, fs, vw);
        assert(left >= -1e-6 && right <= vw + 1e-6, `${name} at ${fs} on ${vw}: tile spans ${left}..${right}`);
      }
    }
  }
});

Deno.test('the opening still shows no fragment of an earlier tile, with tiles of different widths', () => {
  for (const [name, tiles] of STATES) {
    for (const fs of [1, 3.118]) {
      const widths = tileWidths(tiles, fs);
      const { offset } = inView(tiles, fs, 390);
      if (offset === 0) continue;
      // Every tile is either wholly left of the screen's edge or starts at or right of the lead.
      let x = ROW_LEAD - offset;
      for (const w of widths) {
        assert(x + w <= 1e-6 || x >= TILE_GAP - 1e-6, `${name} at ${fs}: a tile spans ${x}..${x + w}`);
        x += w + TILE_GAP;
      }
    }
  }
});

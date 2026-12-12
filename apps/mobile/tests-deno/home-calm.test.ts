/**
 * A calm Home (Giorgio, option A, 2026-10-12; PRODUCT_RULES "A calm Home"; build spec
 * in docs/design/reviews/ux-audit-2026-10.md). Pure rules (lib/home/calmHome.ts) and the
 * source guards that keep each one wired: team value is the ONE standout number; This
 * week and Standings tap through; one primary when the season is over; the countdown
 * leads before the draft; the hero's sub-line is unchanged. The 24pt gap is pinned in
 * home-section-gap.test.ts, the chart's marks in home-week-marks.test.ts.
 * Run: `cd apps/mobile/tests-deno && deno test .`
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import {
  THIS_WEEK_HREF, STANDINGS_HREF, OPENS_MATCHUP_HINT, leagueSegmentFromParam, seasonOverPrimary,
} from '../lib/home/calmHome.ts';
import { HERO_SEASON_GAIN_LABEL, HERO_TODAY_LABEL, LIVE_CHIP } from '../lib/home/homeCopy.ts';
import { SOURCES } from './sourceManifest.generated.ts';

const home = SOURCES['app/(tabs)/index.tsx'];
const code = (src: string) => src.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
const variants = (src: string, v: string) => (code(src).match(new RegExp(`variant="${v.replace('.', '\\.')}"|size="${v.replace('.', '\\.')}"`, 'g')) ?? []).length;

// ── One big number ─────────────────────────────────────────────────────────

Deno.test('in season, team value is the only big number: This week scores are the shared score.lg (28pt) halves in every state', () => {
  // The card draws no amount of its own (2026-12-12): both totals come from Matchup's halves.
  const card = SOURCES['components/home/ThisWeekCard.tsx'];
  for (const v of ['score.lg', 'score.md', 'score.xl', 'hero']) assertEquals(variants(card, v), 0, v);
  assert(card.includes('<Scoreboard') && card.includes('rollTotals'));
  const board = SOURCES['components/sp/gn/Scoreboard.tsx'];
  assert(board.includes('<ScoreDigits text={printed} variant="score.lg" fit={total} color={colors.text} />'));
  assertEquals(variants(board, 'score.xl') + variants(board, 'hero'), 0);
  // Standings has no score type at all ("Your season" sets its own 22pt glyph, never a hero-size number).
  for (const f of ['components/home/StandingsCard.tsx']) {
    assertEquals(variants(SOURCES[f], 'score.md') + variants(SOURCES[f], 'score.lg') + variants(SOURCES[f], 'score.xl'), 0, f);
  }
  // The hero's value is the one `hero` (46/800, §9C), and nothing else on Home uses it.
  assertEquals(variants(SOURCES['components/home/HomeHero.tsx'], 'hero'), 1);
  assertEquals(variants(SOURCES['components/home/HomeHero.tsx'], 'score.xl'), 0);
  for (const f of Object.keys(SOURCES).filter((p) => p.startsWith('components/home/') && p !== 'components/home/HomeHero.tsx')) {
    assertEquals(variants(SOURCES[f], 'hero'), 0, f);
  }
});

Deno.test('before the draft, the countdown is the one big number (score.xl); the date is callout 700', () => {
  const card = SOURCES['components/home/PreDraftCard.tsx'];
  assert(card.includes("case 'countdown':\n        return <Text variant=\"score.xl\" style={styles.countdown} accessibilityLabel={spokenClock}>{clock}</Text>;"));
  assert(card.includes("case 'date':\n        return <Text variant=\"callout\" subOf=\"headline\" style={styles.bold}>{keepTime(draftDateLine(dateLabel!))}</Text>;"));
  assertEquals(variants(card, 'score.xl'), 1);
  assertEquals(variants(card, 'score.lg') + variants(card, 'score.md'), 0);
});

// ── The hero is unchanged ──────────────────────────────────────────────────

Deno.test('the hero sub-line: "+$X (+Y%) season gain · +$Z today", the brackets with the percent', () => {
  assertEquals(HERO_SEASON_GAIN_LABEL, 'season gain');
  assertEquals(HERO_TODAY_LABEL, 'today');
  const hero = SOURCES['components/home/HomeHero.tsx'];
  // Game Night (the board's HeroText): the numbers at 700 in their sign's colour, the words at 500 in text2.
  const subLine = [
    '<RollingMoney text={gainDollarsText} size="callout" color={gainColor} rollKey={leagueId} fontWeight="700" />',
    '<Text variant="callout" style={{ color: gainColor, fontWeight: \'700\' }}>{GAIN_PAIR_OPEN}</Text>',
    '<RollingMoney text={gainPctText} size="callout" color={gainColor} rollKey={leagueId} fontWeight="700" />',
    '<Text variant="callout" style={{ color: gainColor, fontWeight: \'700\' }}>{GAIN_PAIR_CLOSE}</Text>',
    '<Text variant="callout" tone="secondary">{HERO_SEASON_GAIN_LABEL}</Text>',
    '<Text variant="callout" tone="secondary">{HERO_DOT}</Text>',
    '<RollingMoney text={todayText} size="callout" color={todayColor} rollKey={leagueId} fontWeight="700" />',
    '<Text variant="callout" tone="secondary">{HERO_TODAY_LABEL}</Text>',
  ];
  let at = 0;
  for (const piece of subLine) {
    const i = hero.indexOf(piece, at);
    assert(i > at, `hero sub-line piece missing or out of order: ${piece}`);
    at = i;
  }
  assert(hero.includes('<RollingMoney text={valueText} size="hero" rollKey={leagueId} />'));
  // The weight reaches the face: RollingMoney resolves it as the sp Text does (iOS ignores fontWeight on a named face).
  // Resolved once, used by both the rolling digits and the large-text single Text.
  const rolling = SOURCES['components/home/RollingMoney.tsx'];
  assert(rolling.includes('const fontFamily = resolveFontFamily(typeStyle.fontFamily, fontWeight);'));
  assert(rolling.includes('fontFamily={fontFamily}'));
  assert(rolling.includes('style={{ alignSelf: alignSelfFor(align), fontFamily, fontSize'));
});

Deno.test('Home, in season: the hero stands alone, then This week, then Your season, then Standings; no chart', () => {
  const hero = home.indexOf('      {hero}\n');
  const mid = home.indexOf('{middleCard ? <PhaseTransition');
  const season = home.indexOf('<YourSeason tiles={seasonTiles}');
  const standings = home.indexOf('<StandingsCard rows={standingRows}');
  assert(hero > 0 && hero < mid && mid < season && season < standings, 'hero, This week, Your season, Standings');
  // The chart and its block are gone, and so is the grouping View that held the hero to it.
  assert(!home.includes('HomeSeason') && !home.includes('SeasonChart') && !home.includes('space[3]'));
  assert(!('components/home/HomeSeason.tsx' in SOURCES) && !('components/home/SeasonChart.tsx' in SOURCES));
  // Not before the season, nor in the draft or after it: those Homes return above or skip the strip.
  assert(home.includes('const showSeason = seasonStripShown(phase.kind);'));
  assert(!home.includes('SeasonCard'));
});

// ── Tap through ────────────────────────────────────────────────────────────

Deno.test('This week opens Matchup: the whole card, one button with the hint, and no chevron or chip', () => {
  assertEquals(THIS_WEEK_HREF, '/(tabs)/matchup');
  assertEquals(OPENS_MATCHUP_HINT, 'Opens Matchup');
  const card = SOURCES['components/home/ThisWeekCard.tsx'];
  assert(card.includes('cardButton={{ label: a11yLabel, hint: OPENS_MATCHUP_HINT, onPress: () => router.push(THIS_WEEK_HREF) }}'));
  assert(!card.includes('chevronRight') && !card.includes('chipLook'));
  const board = SOURCES['components/sp/gn/Scoreboard.tsx'];
  assert(board.includes('const button = cardButton ?? (openGame ? { ...openGame, label } : undefined);'));
  assert(board.includes('<GameBox open={button} label={button?.label ?? label}>'), 'the press wraps the whole card, foot included');
  assert(board.indexOf('{foot}') > board.indexOf('<GameBox open={button}') && board.indexOf('{foot}') < board.indexOf('</GameBox>'));
});

Deno.test('Standings has no header (2026-12-12): no title, no "Through Week N", no chevron; each row opens its team', () => {
  assertEquals(STANDINGS_HREF, { pathname: '/(tabs)/league', params: { segment: 'standings' } });
  const card = SOURCES['components/home/StandingsCard.tsx'];
  assert(!card.includes('standingsThroughWeekCaption') && !card.includes('<Icon') && !card.includes('standings-card-header'));
  assert(card.indexOf('testID="standings-card-title"') < card.indexOf('<ManagerRow'), 'VoiceOver meets the name before the rows');
});

Deno.test("League reads ?segment= (as Matchup reads 'all') and clears it, so a second tap lands too", () => {
  assertEquals(leagueSegmentFromParam('standings'), 'standings');
  assertEquals(leagueSegmentFromParam(['schedule']), 'schedule');
  assertEquals(leagueSegmentFromParam(undefined), null);
  assertEquals(leagueSegmentFromParam('nope'), null);
  const league = SOURCES['app/(tabs)/league.tsx'];
  assert(league.includes('const { segment: segmentParam } = useLocalSearchParams<{ segment?: string }>();'));
  assert(league.includes('const s = leagueSegmentFromParam(segmentParam);'));
  assert(league.includes('setSegment(s);\n    router.setParams({ segment: undefined });'));
  assert(league.includes('}, [segmentParam]);'));
});

// ── The live chip ──────────────────────────────────────────────────────────

Deno.test('"Live" is said once, on this week\'s tile: no chip on the card', () => {
  assertEquals(LIVE_CHIP, 'Live');
  assert(!home.includes('LIVE_CHIP'));
  assert(SOURCES['lib/home/yourSeason.ts'].includes("case 'live': return LIVE_CHIP;"));
  assert(!SOURCES['lib/home/homeCopy.ts'].includes('PLAYOFF_LIVE_CHIP'));
});

// ── Season over: one primary ───────────────────────────────────────────────

Deno.test('season over: Run it back (commissioner) or the ask (member) is the only primary; none with the switch off', () => {
  assertEquals(seasonOverPrimary({ runItBackOn: true, isCommissioner: true, hasSuccessor: false }), 'run_it_back');
  assertEquals(seasonOverPrimary({ runItBackOn: true, isCommissioner: true, hasSuccessor: true }), 'run_it_back');
  assertEquals(seasonOverPrimary({ runItBackOn: true, isCommissioner: false, hasSuccessor: true }), 'renewal_ask');
  assertEquals(seasonOverPrimary({ runItBackOn: true, isCommissioner: false, hasSuccessor: false }), null);
  assertEquals(seasonOverPrimary({ runItBackOn: false, isCommissioner: true, hasSuccessor: true }), null);
  assert(home.includes("{primary === 'run_it_back' ? <RunItBackCard /> : null}"));
  assert(home.includes("{primary === 'renewal_ask' && league?.successor_league_id ? ("));
});

Deno.test('the season-over card has no filled button: "See the final standings" is a row with a chevron, inside the one card', () => {
  const card = SOURCES['components/home/SeasonCompleteCard.tsx'];
  assert(!code(card).includes('<Button'), 'no Button in the season-over card');
  assert(card.includes("<ListRow title={SEE_FINAL_STANDINGS} wrapTitle onPress={() => router.push('/(tabs)/league')} />"));
  // One card: the medallion block, then the row under a rim (the tiles went, 2026-12-12).
  assertEquals((code(card).match(/<Card\b/g) ?? []).length, 1);
  assert(!code(card).includes('styles.hairline') && !code(card).includes('colors.line'));
  const order = ['<View style={styles.medallionBlock}>', '<View style={[styles.standings, { borderTopColor: colors.rim }]}>', '<ListRow'];
  let at = 0;
  for (const piece of order) {
    const i = card.indexOf(piece, at);
    assert(i >= at, `out of order: ${piece}`);
    at = i + 1;
  }
  // The disc is 60pt; the champion's wash fades out by the middle. Gold is `medalGold` with
  // its own `onMedal` ink (W3 made `live` the cyan accent; a champion is never "live").
  assert(card.includes('discPt={60}'));
  assert(card.includes("locations={[0, 0.5]}"));
  assert(card.includes("tone={isChampion ? 'onMedal' : 'surface'} discTone={isChampion ? 'medalGold' : 'text2'}"));
  // The fade ends on the SAME gold at alpha 0 (W4 gate: 'transparent' faded through grey).
  assert(card.includes('colors={[colors.medalGold, clearOf(colors.medalGold)]}'));
  assert(!code(card).includes("'transparent'"));
  assert(!code(card).includes('liveGlow'));
});

// ── Before the draft ───────────────────────────────────────────────────────

Deno.test('the draft card renders in preDraftBlocks\' order, with no chip and none of the lines the sweep cut', () => {
  const card = SOURCES['components/home/PreDraftCard.tsx'];
  assert(!card.includes('PRE_DRAFT_CHIP') && !SOURCES['lib/home/homeCopy.ts'].includes('PRE_DRAFT_CHIP'));
  assert(!/Postponed\s*<\/Text>/.test(card), 'no "Postponed" chip text');
  assert(!card.includes('styles.dot'));
  assert(card.includes('{blocks.map((b) => <View key={b}>{renderBlock(b)}</View>)}'));
  for (const gone of ['NO_BUYING_BEFORE_DRAFT', 'pickClockLine', 'orderSetLine', 'orderWaitingLine', 'PICK_A_TIME_HOME', 'styles.noBuying', 'preDraftChipShown']) {
    assert(!card.includes(gone), `${gone} is still on the card`);
  }
  assert(card.includes('buttons: !waiting,'));
});

// ── Found in the capture pass ─────────────────────────────────────────────

Deno.test("the static end dot is never clipped: the Game Night Chart keeps its whole halo on screen", () => {
  // W4: Home's line is the gn <Chart>; its end dot (r 4.5 + the 9pt halo) is clamped inside
  // the chart's width, and the plot pads its right edge by the halo.
  const chart = SOURCES['components/sp/gn/Chart.tsx'];
  assert(chart.includes('const PAD = { top: HALO_R + 3, bottom: HALO_R, left: 2, right: HALO_R + 3 };'));
  assert(chart.includes('x: Math.min(Math.max(geometry.end.x, HALO_R + 1), width - HALO_R - 1)'));
});

Deno.test('a bye, a playoff bye and elimination draw no card on Home (2026-12-12); only "Missed the playoffs" keeps one', () => {
  const index = SOURCES['app/(tabs)/index.tsx'];
  for (const k of ['bye', 'playoff_bye', 'eliminated']) assert(!index.includes(`phase.kind === '${k}'`), k);
  assert(index.includes('<PhaseMessageCard lines={[MISSED_PLAYOFFS_MESSAGE]} />'));
  assertEquals((index.match(/<PhaseMessageCard/g) ?? []).length, 1);
});

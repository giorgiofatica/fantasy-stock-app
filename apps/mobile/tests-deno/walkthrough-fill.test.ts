/**
 * Every walkthrough page FILLS the one card (Giorgio, 2026-12-10: "there shouldnt be weird white space. we need to design and
 * fit these cards so all of take up roughly the same amount of space on the card"; then "yes, ok to drop the headings" on the
 * Design Lead's board `#call-walkthrough-fill`, docs/design/screens/walkthrough-fill-1210.jsx).
 *
 * What is pinned: the picture panel takes all the height the words leave; each picture is the board's (three rows, an arrow,
 * the week as a race); Matchup's two small headings are cut IN THE WALKTHROUGH ONLY (the "i" pop-ups are a later change); the
 * race picture's days come from the same week the line over it prints.
 */
import { assert, assertEquals, assertFalse } from 'jsr:@std/assert';

import { SOURCES } from './sourceManifest.generated.ts';
import { squareFrame, squareIsSnug, squareIsTight, SQUARE_MAX_SHARE, titleScrollsWithPage, topFadeOpacity } from '../lib/game/infoPopups.ts';
import { keepDayTime } from '../lib/game/keepDots.ts';
import { FINISH_ROOM, MARK_FONT, RACE_MIN_HEIGHT, TRACK_START, raceColumns, raceGeometry } from '../lib/game/raceGeometry.ts';
import { walkthroughPages } from '../lib/game/walkthroughs.ts';
import { CLAIM_SYMBOLS, LIST_ROWS, QUEUE_SYMBOLS, SALE, SWAP } from '../lib/game/walkthroughExamples.ts';
import { matchupWeekLine } from '../lib/game/weekLine.ts';
import { weekPictureDays } from '../lib/game/weekPicture.ts';
import { etWallClockToUtcIso } from '../lib/time/marketWeek.ts';
import { calendarFor } from './hours-fixtures.ts';

const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const popup = () => code(SOURCES['components/game/InfoPopup.tsx']);
const visuals = () => code(SOURCES['components/game/WalkthroughVisuals.tsx']);
const info = () => code(SOURCES['components/game/InfoVisuals.tsx']);

// ── The card on shorter phones ──────────────────────────────────────────────────────────────────
Deno.test('fill: the card stays a square and never passes its share of a short screen', () => {
  const short = squareFrame({ screenWidth: 402, screenHeight: 560, gutter: 16 });
  assertEquals(short.height, Math.round(560 * SQUARE_MAX_SHARE));
  assertEquals(short.width, short.height, 'still square');
  assert(Math.abs(short.left + short.width / 2 - 201) <= 1, 'still centred');
  // No iPhone is short enough: the cap never changes a real phone's card.
  for (const [w, h] of [[375, 667], [375, 812], [390, 844], [402, 874], [430, 932]]) {
    assertEquals(squareFrame({ screenWidth: w, screenHeight: h, gutter: 16 }).width, w - 32, `${w}x${h}`);
  }
});

// Measured on the simulator at iPhone SE size (a 343 pt card): Matchup 2 ran 32 pt over, Stocks 2 and 4 about 10.
Deno.test('fill: only a narrow phone\'s card (375 pt wide) is drawn tighter; 390 pt and up are not', () => {
  for (const [w, tight] of [[375, true], [390, false], [402, false], [430, false]] as const) {
    assertEquals(squareIsTight(squareFrame({ screenWidth: w, screenHeight: 874, gutter: 16 }).width), tight, `${w} pt`);
  }
  assert(popup().includes('const tight = fixedSquare && squareIsTight(square.width);'));
  assert(/panelTight: \{[^}]*padding: space\[3\][^}]*marginTop: 0/.test(popup()));
});

// Measured at 390 pt (a 358 pt card): Matchup 2 alone ran 17 pt over.
Deno.test('fill: under a 370 pt card Matchup 2\'s score rows are shorter; nothing else changes there', () => {
  for (const [w, snug] of [[375, true], [390, true], [393, true], [402, false], [430, false]] as const) {
    assertEquals(squareIsSnug(squareFrame({ screenWidth: w, screenHeight: 874, gutter: 16 }).width), snug, `${w} pt`);
  }
  assert(popup().includes('const snug = fixedSquare && squareIsSnug(square.width);'));
  assert(popup().includes('<InfoPicture info={info} walkthrough snug={snug} />'));
  assert(info().includes('snug && styles.matchRowSnug'), 'the score rows give their height back');
  // Seen on the same stills: "Final" dropped to a second line there. The bracket stays one row.
  assert(info().includes('const oneRow = snug && !large;'), 'large text may wrap: a forced row would split a name');
  assert(info().includes('<View style={[styles.bracketRow, oneRow && styles.bracketRowSnug]}>'));
  assertEquals((info().match(/style=\{\[styles\.pairBox, oneRow && styles\.pairBoxSnug\]\}/g) ?? []).length, 2);
  assert(info().includes('oneRow && styles.finalChipSnug'));
  assert(/bracketRowSnug: \{[^}]*flexWrap: 'nowrap'/.test(info()), 'one row, never two');
});

// ── The panel takes the rest of the card ────────────────────────────────────────────────────────
Deno.test('fill: the grow rule is on every link from the scroll content to the picture panel', () => {
  const src = popup();
  assert(src.includes('contentContainerStyle={fixedSquare ? styles.grow : undefined}'), 'the scroll content');
  assert(src.includes('style={[styles.pageContent, fixedSquare && styles.pageContentSquare]}'), 'the page');
  assert(/pageContentSquare: \{[^}]*flexGrow: 1/.test(src), 'the page grows');
  assert(src.includes('<View key={i} style={[styles.pageStack, styles.pageStackSquare, tight && styles.pageStackTight]}>'), 'the words-and-picture stack');
  assert(/pageStackSquare: \{[^}]*flexGrow: 1/.test(src), 'the stack grows');
  assert(src.includes('<View style={[styles.grow, held && styles.heldPicture]}>'), 'the picture holder grows');
  assert(/\n {2}panel: \{[^}]*flexGrow: 1[^}]*justifyContent: 'center'/.test(src), 'the panel grows and centres its picture');
  assert(/grow: \{\s*flexGrow: 1,?\s*\}/.test(src));
});

Deno.test('fill: one panel for every walkthrough picture, spoken or hidden', () => {
  const src = popup();
  const fn = src.slice(src.indexOf('function WalkthroughPicture('), src.indexOf('function PageDots'));
  assert(fn.includes('const panel = [styles.panel, tight && styles.panelTight, { backgroundColor: colors.inset }];'));
  assertEquals((fn.match(/<View style=\{panel\}/g) ?? []).length, 2);
  assert(fn.includes('<InfoPicture info={info} walkthrough snug={snug} />'));
  assertFalse(/backgroundColor: colors\.inset/.test(visuals().slice(visuals().indexOf('export function WalkthroughPictureView'), visuals().indexOf('const styles'))) &&
    /styles\.box\b/.test(visuals()), 'the pictures draw no second box inside the panel');
});

Deno.test('fill: the "i" pop-ups are untouched: their picture asks for no walkthrough variant', () => {
  assert(popup().includes('<InfoPicture info={spec.info} />'));
});

// ── The pictures on the board ───────────────────────────────────────────────────────────────────
Deno.test('fill: three stocks with + and −, three claims, three in the queue', () => {
  assertEquals(LIST_ROWS.map((r) => [r.sym, r.name, r.price]), [['AMGN', 'Amgen', '$187.20'], ['KO', 'Coca-Cola', '$62.14'], ['NVDA', 'NVIDIA', '$186.42']]);
  assertEquals([...CLAIM_SYMBOLS], ['AMGN', 'SHOP', 'KO']);
  assertEquals([...QUEUE_SYMBOLS], ['NVDA', 'AMD', 'AMGN']);
  const v = visuals();
  assertEquals((v.match(/LIST_ROWS\.map/g) ?? []).length, 1, 'buy and sell share one list');
  assert(v.includes('CLAIM_SYMBOLS.map') && v.includes('QUEUE_SYMBOLS.map'));
  assert(v.includes('<V variant="title">0:00</V>'), 'a bigger clock: the figure is title size');
});

Deno.test('fill: Equal stakes draws the whole sale going into the new stock; the other formats show no amounts', () => {
  assertEquals(walkthroughPages('stocks', 'equal')[2].picture, 'dropEqual');
  for (const version of ['budget', 'tiers', 'tiers-cat'] as const) assertEquals(walkthroughPages('stocks', version)[2].picture, 'drop', version);
  assertEquals([SWAP.out.sym, SWAP.in.sym, SWAP.amount], ['DIS', 'AMGN', '$2,012.40']);
  assertEquals([SALE.sym, SALE.amount, SALE.slot], ['NVDA', '$2,194.91', 'NVDA slot']);
});

Deno.test('fill: a sale and a swap are joined by an arrow', () => {
  const v = visuals();
  for (const pic of ['dropEqual', 'saleEqual', 'saleBudget', 'saleTiers']) {
    const from = v.indexOf(`case '${pic}':`);
    assert(from > 0, pic);
    const next = v.indexOf('case ', from + 10);
    assert(v.slice(from, next > 0 ? next : v.indexOf('const styles')).includes('<Arrow />'), `${pic} has no arrow`);
  }
});

Deno.test('fill: Matchup 2 drops its two headings in the walkthrough, and only there', () => {
  const src = info();
  const match = src.slice(src.indexOf('function MatchupPicture('), src.indexOf('function EqualPicture('));
  const walk = match.slice(match.indexOf('if (walkthrough)'), match.indexOf('<V variant="tag"'));
  assert(walk.length > 100, 'the walkthrough has its own layout');
  assertFalse(/Week 3|After the regular season/.test(walk), 'no headings');
  assert(walk.includes('Final'), 'score box and bracket stay');
  assert(match.includes('<V variant="tag" tone="secondary">Week 3</V>'), 'the "i" pop-up keeps its heading until its own change');
});

// ── The week as a race ──────────────────────────────────────────────────────────────────────────
Deno.test('fill: both lines start together, run to the finish line, and yours ends higher', () => {
  for (const [width, height] of [[306, RACE_MIN_HEIGHT], [306, 190], [279, 150]]) {
    const g = raceGeometry(width, height);
    assertEquals(g.start.x, TRACK_START);
    assertEquals(g.finishX, width - FINISH_ROOM);
    assert(g.you.startsWith(`M${g.start.x} ${g.start.y} `) && g.opp.startsWith(`M${g.start.x} ${g.start.y} `), 'one start');
    assertEquals([g.youEnd.x, g.oppEnd.x], [g.finishX, g.finishX]);
    assert(g.you.endsWith(`${g.youEnd.x} ${g.youEnd.y}`) && g.opp.endsWith(`${g.oppEnd.x} ${g.oppEnd.y}`));
    assert(g.youEnd.y < g.oppEnd.y - 40, 'yours finishes clearly higher');
    assert(g.badge.x + g.badge.r <= width, 'the W stays inside the picture');
    assert(g.badge.y - g.badge.r >= 0, 'the W is not clipped at the top');
    assert(g.oppEnd.y + g.discR <= height, 'the lower disc stays inside');
    for (const flag of g.flags) assert(flag.x >= g.finishX - 4 && flag.x + flag.w <= g.finishX + 4 && flag.y + flag.h <= height);
    assert(g.flags.length >= 6, 'a chequered line, not a bar');
  }
});

Deno.test('fill: the initials and the W are at least 11 pt', () => {
  assert(MARK_FONT >= 11);
});

Deno.test('fill: the day columns share the track, from the start to the finish line', () => {
  const days = weekPictureDays(null, 'America/New_York');
  const cols = raceColumns(days, 306);
  assertEquals(cols.map((c) => c.label), ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']);
  assertEquals(cols[0].x, TRACK_START);
  assert(Math.abs(cols[4].x + cols[4].width - (306 - FINISH_ROOM)) < 0.01);
  for (const c of cols) assert(Math.abs(c.width - cols[0].width) < 0.01);
});

const at = (d: string, t: string) => new Date(etWallClockToUtcIso(d, `${t}:00`)!);
const drawn = (calendar: ReturnType<typeof calendarFor>, zone: string, now: Date, anchor: string | null) =>
  raceColumns(weekPictureDays(matchupWeekLine({ anchor, calendar, now, zone, loading: false }).window, zone), 306);

Deno.test('fill: a holiday-Monday week races from Tuesday, the day the line over it names', () => {
  const cols = drawn(calendarFor('regular'), 'America/Los_Angeles', at('2027-01-12', '12:00'), '2027-01-20T18:00:00Z');
  assertEquals(cols.map((c) => c.label), ['Tue', 'Wed', 'Thu', 'Fri']);
  assertEquals(cols[0].x, TRACK_START);
  assert(Math.abs(cols[3].x + cols[3].width - (306 - FINISH_ROOM)) < 0.01, 'four columns fill the track');
});

Deno.test('fill: on the longer hours a week that opens on Sunday races from a short Sunday', () => {
  const cols = drawn(calendarFor('extended'), 'America/Los_Angeles', at('2026-12-02', '12:00'), null);
  assertEquals(cols.map((c) => c.label), ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri']);
  assert(Math.abs(cols[0].width / cols[1].width - 0.7) < 0.001);
});

Deno.test('fill: the race replaces the day bars and asks the week the line prints', () => {
  const v = visuals();
  assert(v.includes('weekPictureDays(weekWindow, zone)'));
  assert(v.includes('raceColumns(') && v.includes('raceGeometry('));
  assertFalse(/styles\.day\b|styles\.col\b/.test(v), 'no day bars left');
});

// ── Above the default size nothing is pinned but the x (DL gate 2026-12-10; his 11-12 "b") ─────
// Seen on the stills at the largest size: the words scrolled under the held title and showed as cut fragments below it.
Deno.test('title: above the default size it is part of each page, so it scrolls away; at the default it holds still', () => {
  for (const fontScale of [1.118, 1.235, 1.353, 1.786, 3.571]) assert(titleScrollsWithPage({ fixedSquare: true, fontScale }), `${fontScale}`);
  for (const fontScale of [1, 0.941, 0.823, NaN]) assertFalse(titleScrollsWithPage({ fixedSquare: true, fontScale }), `${fontScale}`);
  assertFalse(titleScrollsWithPage({ fixedSquare: false, fontScale: 3.571 }), 'the "i" pop-ups are unchanged on this branch');
});

Deno.test('title: one title, drawn above the pages or at the top of each page, never both', () => {
  const src = popup();
  assert(src.includes('const titleScrolls = titleScrollsWithPage({ fixedSquare, fontScale });'));
  assertEquals((src.match(/variant="title"/g) ?? []).length, 1, 'written once');
  // No pinned band when it scrolls, only the rim's own row: the card draws its rim UNDER its children, and on the first
  // re-shoot the top fade, starting at the card's very top, erased the rim there.
  assert(/\{titleScrolls \? \(\s*<View style=\{styles\.rimRow\} onLayout=\{\(e\) => setHeaderHeight\(Math\.ceil\(e\.nativeEvent\.layout\.height\)\)\} \/>\s*\) : \(\s*<View\s*style=\{\[styles\.header, fixedSquare && styles\.headerSquare\]\}/.test(src), 'a rim row or the header, never both');
  assert(/rimRow: \{\s*height: RIM_WIDTH,\s*\}/.test(src));
  const pageAt = src.indexOf('style={[styles.pageContent, fixedSquare && styles.pageContentSquare]}');
  const inPage = src.indexOf('{titleScrolls ? <View style={styles.titleInPage}>{heading}</View> : null}');
  assert(pageAt > 0 && inPage > pageAt && inPage < src.indexOf('{content}', pageAt), 'inside the measured page, above its words');
  assert(/titleInPage: \{\s*paddingTop: space\[5\],\s*paddingBottom: space\[3\],\s*\}/.test(src), 'the same space the header gave it');
  // The top fade can now sit on the card's top edge: it follows the card's rounded corners.
  assert(/fadeTop: \{\s*top: 0,\s*borderTopLeftRadius: radius\.xl - RIM_WIDTH,\s*borderTopRightRadius: radius\.xl - RIM_WIDTH,\s*\}/.test(src));
});

Deno.test('week line: the day stays with its time, until the text is too large for the pair to fit a line', () => {
  const line = 'Your week runs Mon 2:30 PM to Fri 9:00 PM GMT+1. Best performance wins.';
  const kept = keepDayTime(line);
  assert(kept.includes('Mon 2:30') && kept.includes('Fri 9:00'));
  assertEquals(kept.replace(/ /g, ' '), line, 'the words are the same');
  assertEquals(keepDayTime('Fri wins. Mon trades.'), 'Fri wins. Mon trades.', 'only before a time');
  assert(popup().includes('{large ? keepTime(line) : keepDayTime(keepTime(line))}'));
});

Deno.test('cap picture: in the walkthrough, the "i" board\'s sizes and a two-by-two key; the "i" pop-up is unchanged', () => {
  const src = info();
  assert(src.includes('walkthrough && styles.capTotal'));
  assert(/capTotal: \{ fontSize: 20, lineHeight: 26 \}/.test(src));
  assert(src.includes('walkthrough && styles.capBarTall'));
  assert(/capBarTall: \{ height: 28 \}/.test(src));
  assert(src.includes("const keyVariant = walkthrough ? 'callout' : 'caption';"));
  assertEquals((src.match(/variant=\{keyVariant\}/g) ?? []).length, 2, 'the ticker and its price');
  assert(src.includes('walkthrough && styles.legendHalf'));
  assert(/legendHalf: \{ flexBasis: '45%', flexGrow: 1 \}/.test(src));
});

// Design Lead re-gate, 2026-12-10: the floating x sat over words that were still crisp ("and", scrolled to the end).
Deno.test('top fade: where the title scrolls it covers the x\'s row and comes in as the page leaves the top', () => {
  for (const [offset, opacity] of [[undefined, 0], [0, 0], [-20, 0], [12, 0.5], [24, 1], [400, 1]] as const) {
    assertEquals(topFadeOpacity(offset), opacity, `${offset}`);
  }
  const src = popup();
  assert(src.includes('underClose={titleScrolls ? topFadeOpacity(offsets[i]) : null}'));
  assert(src.includes('const CLOSE_ROW = space[3] + 44;'), 'the x\'s own row: its top inset and its 44 pt target');
  assert(/fadeUnderClose: \{\s*height: CLOSE_ROW - RIM_WIDTH,\s*\}/.test(src));
  assert(src.includes('colors={[color, color, clearOf(color)]}') && src.includes('locations={[0, 0.5, 1]}'), 'solid behind the x, then soft');
  assert(src.includes('style={[styles.fade, styles.fadeTop, styles.fadeUnderClose, { opacity: underClose }]}'));
});

// Same re-gate: at the large sizes "Final" dropped a line and left the arrow behind, pointing at nothing.
Deno.test('bracket: the arrow and "Final" wrap as one piece', () => {
  const src = info();
  const lead = src.indexOf('<View style={[styles.finalLead, oneRow && styles.finalLeadSnug]}>');
  assert(lead > 0);
  const block = src.slice(lead, src.indexOf('Final</Strong>', lead));
  assert(block.includes('<Icon name="chevronRight"') && block.includes('styles.finalChip'));
  assert(/finalLead: \{ flexDirection: 'row', alignItems: 'center', gap: space\[3\] \}/.test(src), 'the row\'s own spacing: nothing moves where it fits');
  assert(/finalLeadSnug: \{ gap: space\[2\] \}/.test(src));
});

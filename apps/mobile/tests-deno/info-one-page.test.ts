/**
 * An "i" popup beside a choice is ONE page in the walkthroughs' square card (Giorgio, 2026-12-10, picking A on
 * `#call-info-fill`: "A, i hate the fact that B is just all words"): the option's name, his line of 2026-11-11, then the
 * picture filling the rest. No dots, nothing to swipe. The build note: docs/design/screens/info-fill-1210.jsx.
 *
 *   deno test apps/mobile/tests-deno/info-one-page.test.ts
 */
import { assert, assertEquals, assertFalse } from 'jsr:@std/assert';

import { INFO_KEYS, INFO_POPUPS, pageRoom, parseInfoFixture, squareFrame, titleScrollsWithPage } from '../lib/game/infoPopups.ts';
import { NBSP, keepLastPair } from '../lib/game/keepDots.ts';
import { SOURCES } from './sourceManifest.generated.ts';

const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"])\/\/.*$/gm, '$1');
const popup = () => code(SOURCES['components/game/InfoPopup.tsx']);
const pics = () => code(SOURCES['components/game/InfoVisuals.tsx']);
/** One picture's own function. */
const picture = (name: string) => {
  const src = pics();
  const from = src.indexOf(`function ${name}(`);
  assert(from > 0, `${name} not found`);
  const next = src.slice(from + 10).search(/\n(function |const PICTURES)/);
  return src.slice(from, from + 10 + next);
};
/** The "i" branch of the card's pages. */
const infoPages = () => {
  const src = popup();
  return src.slice(src.indexOf("spec.kind === 'info'\n      ? ["), src.indexOf(': walkthroughPages(spec.screen'));
};

Deno.test('one page: the line and then the picture, together, with its spoken description', () => {
  const page = infoPages();
  assertEquals((page.match(/key="/g) ?? []).length, 1, 'one page, not two');
  assert(page.includes('<View key="one" style={[styles.pageStack, tight && styles.pageStackTight]}>'), 'a narrow phone tightens it, as a walkthrough page');
  const line = page.indexOf('keepLastPair(INFO_POPUPS[spec.info].line)}');
  const art = page.indexOf('<InfoPicture info={spec.info} snug={snug} />');
  assert(line > 0 && art > line, 'the line, then the picture under it');
  assert(page.includes('accessible accessibilityLabel={INFO_POPUPS[spec.info].voice}'), 'the 11-11 description, read on this page');
  assert(page.includes('style={[styles.panel, tight && styles.panelTight, { backgroundColor: colors.inset }]}'), 'the walkthroughs\' panel: it takes the height left');
});

Deno.test('one page: the line never leaves one word alone at its end, until the text is too large for a pair', () => {
  assert(infoPages().includes('<Text variant="body" selectable={false}>{large ? INFO_POPUPS[spec.info].line : keepLastPair(INFO_POPUPS[spec.info].line)}</Text>'));
  for (const key of INFO_KEYS) {
    const kept = keepLastPair(INFO_POPUPS[key].line);
    assertEquals(kept.replaceAll(NBSP, ' '), INFO_POPUPS[key].line, `${key}: the words are the same`);
    assertEquals(kept.split(NBSP).length, 2, `${key}: one join`);
    assertFalse(kept.slice(kept.indexOf(NBSP)).includes(' '), `${key}: between the last two words`);
  }
  assertEquals(keepLastPair('The best records make the playoffs.'), `The best records make the${NBSP}playoffs.`);
  assertEquals(keepLastPair('playoffs.'), 'playoffs.');
});

Deno.test('one page: no dots and no "Page 1 of N" for it; a walkthrough keeps both', () => {
  const src = popup();
  assert(src.includes('const paged = total > 1;'));
  assert(/\{paged \? <PageDots page=\{page\} total=\{total\} onTurn=\{goTo\}[^>]*\/> : <View style=\{styles\.bottomEdge\} \/>\}/.test(src));
  assertEquals((src.match(/<PageDots/g) ?? []).length, 1);
  assert(src.includes('scrollEnabled={paged}'), 'nothing to swipe');
});

Deno.test('one page: it goes down to 20 pt above the card\'s bottom edge, where the dots would have been', () => {
  const src = popup();
  assert(src.includes('const BOTTOM_EDGE = space[6];'));
  assert(src.includes('const dotsRow = paged ? DOTS_ROW : BOTTOM_EDGE;'));
  assert(/bottomEdge: \{\s*height: BOTTOM_EDGE,\s*\}/.test(src));
  // On his phone the "i" therefore has 24 pt more room than a walkthrough page.
  const card = squareFrame({ screenWidth: 402, screenHeight: 874, gutter: 16 }).height;
  assertEquals(pageRoom({ maxCard: card, headerHeight: 52, dotsRow: 20 }) - pageRoom({ maxCard: card, headerHeight: 52, dotsRow: 44 }), 24);
});

Deno.test('one card: every popup is the square; nothing is left that grows to fit its words', () => {
  const src = popup();
  assert(src.includes('style={[styles.card, { borderRadius: radius.xl, top: square.top, left: square.left, width: square.width, height: square.height }]}'));
  assertFalse(/maxHeight|TOP_SHARE|usesFixedSquare|fixedSquare|popupPagerHeight|useSafeAreaInsets/.test(src));
  assert(src.includes('const pageWidth = square.width;'));
});

Deno.test('one card: the title rule is the walkthroughs\' too (it scrolls with the page above the default size)', () => {
  assert(titleScrollsWithPage(1.118) && titleScrollsWithPage(3.571));
  assertFalse(titleScrollsWithPage(1) || titleScrollsWithPage(NaN));
  assert(popup().includes('const titleScrolls = titleScrollsWithPage(fontScale);'));
});

Deno.test('words: the seven lines and descriptions are untouched, Matchup\'s still says week 3 and the regular season', () => {
  assertEquals(INFO_KEYS.length, 7, 'Duration stays hidden');
  assert(INFO_POPUPS.matchup.voice.includes('in week 3') && INFO_POPUPS.matchup.voice.includes('After the regular season'));
});

Deno.test('pictures: Matchup draws no headings anywhere now; the voice keeps them', () => {
  assertFalse(/Week 3|After the regular season/.test(pics()));
  assertFalse(/if \(walkthrough\)/.test(pics()), 'one Matchup drawing for both cards');
});

Deno.test('pictures: the board\'s sizes (bars 24, total 20, bar 28, key 13 two by two)', () => {
  assert(/stakeBar: \{ minHeight: 24,/.test(pics()));
  const cap = picture('CapPicture');
  assert(cap.includes('styles.capTotal') && cap.includes('styles.capBar,') && cap.includes('styles.legendItem'));
  assertFalse(/walkthrough/.test(cap) || /walkthrough/.test(picture('EqualPicture')), 'the same in both cards');
  assert(/capBar: \{ height: 28,/.test(pics()));
  assert(/legendItem: \{ flexBasis: '45%', flexGrow: 1,/.test(pics()));
});

Deno.test('pictures: Price tiers\' three slot rows are 52 pt in the "i"; the walkthrough keeps its tighter ones', () => {
  const tiers = picture('TiersPicture');
  assert(tiers.includes('walkthrough ? styles.tierRowTight : styles.tierRowTall'));
  assert(/tierRowTall: \{ minHeight: 52 \}/.test(pics()));
  assert(tiers.includes("const name = walkthrough ? 'callout' : 'body';") && tiers.includes("const detail = walkthrough ? 'caption' : 'callout';"));
});

Deno.test('pictures: Draft order is two rounds of 38 pt discs with a rule between', () => {
  const order = picture('OrderPicture');
  assert(order.includes('size={38}'));
  const one = order.indexOf("{round('Round 1', 1)}");
  const rule = order.indexOf('<View style={[styles.rule, { backgroundColor: colors.border }]} />');
  assert(one > 0 && rule > one && order.indexOf("{round('Round 2', -1)}") > rule);
});

Deno.test('pictures: Non-draftable\'s dashed box fills the panel, with 14 pt chips', () => {
  assert(/dashed: \{ flexGrow: 1, justifyContent: 'center',/.test(pics()));
  assertEquals((picture('DraftablePicture').match(/styles\.chipText/g) ?? []).length, 2, 'both kinds of chip');
  assert(/chipText: \{ fontSize: 14, lineHeight: 18 \}/.test(pics()));
});

// Seen on the simulator at 375 pt wide: the "Off" tag and the grey chips each wrapped, and the last chip was cut off.
Deno.test('narrow phone: Non-draftable gives padding back, so its tag and its chips keep one line each', () => {
  const d = picture('DraftablePicture');
  assert(d.includes('function DraftablePicture({ snug }: PictureProps)'));
  assert(d.includes('[styles.dashed, snug && styles.dashedSnug,'));
  assert(d.includes('[styles.draftableInner, snug && styles.draftableInnerSnug,'));
  assert(/dashedSnug: \{ padding: space\[3\] \}/.test(pics()) && /draftableInnerSnug: \{ padding: space\[3\] \}/.test(pics()));
});

// Design Lead, 2026-12-10: F at 0.4% of the cap had no segment at all, so the key listed a stock the bar did not show.
Deno.test('cap bar: every held stock shows 3 pt of colour beside its 2 pt white gap, and no other segment shrinks for it', () => {
  const cap = picture('CapPicture');
  assert(cap.includes('width: `${(EXAMPLE_PRICES[t] / EXAMPLE_CAP) * 100}%`, minWidth: SEGMENT_MIN + SEGMENT_GAP,'));
  assert(cap.includes('borderRightWidth: SEGMENT_GAP,'));
  assert(pics().includes('const SEGMENT_MIN = 3;') && pics().includes('const SEGMENT_GAP = 2;'));
  // React Native does not shrink a child unless asked: the extra room comes out of the empty track alone.
  assertFalse(/flexShrink|flexBasis: 0|flex: /.test(cap));
});

// Design Lead, 2026-12-10: stacked, the wild card's four tiles wrapped three and one, and the last pairing sat alone.
Deno.test('playoffs stacked: each bye sits beside the match whose winner it meets', () => {
  const p = picture('PlayoffsPicture');
  const from = p.indexOf('const wildCard = [');
  assert(from > 0);
  const list = p.slice(from, p.indexOf('const col', from) > from ? p.indexOf('const col', from) : p.indexOf('return (', from));
  const at = ['1 · bye', 'Elena M.', '2 · bye', 'Marco R.'].map((w) => list.indexOf(w));
  assert(at.every((i) => i > 0) && at.join() === [...at].sort((a, b) => a - b).join(), `order: ${at}`);
  assert(p.includes("{col('Wild card', stacked ? wildCard.map((match, i) => <View key={i} style={styles.byeRow}>{match}</View>) : wildCard.flat())}"));
  assert(/byeRow: \{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, width: '100%' \}/.test(pics()));
});

Deno.test('the DEV capture knob names a popup only: there is no page to pick any more', () => {
  assertEquals(parseInfoFixture(true, 'matchup'), { info: 'matchup' });
  assertEquals(parseInfoFixture(true, 'matchup:2'), null);
  assertEquals(parseInfoFixture(false, 'matchup'), null);
});

/**
 * The walkthrough card is ONE square (Giorgio, 2026-12-10, from his build 18 recording): "one glaring thing is the intro cards
 * look weird when you swipe and the size changes. we should have it be one consistent square pop up and not shift ssizes. i
 * want the cards to be more square and take up the middle third of the screen".
 *
 *   deno test apps/mobile/tests-deno/walkthrough-square.test.ts
 */
import { assert, assertEquals, assertFalse } from 'jsr:@std/assert';
import {
  arrivalCue,
  pageRoom,
  popupFit,
  popupPagerHeight,
  scrollFades,
  squareFrame,
  usesFixedSquare,
} from '../lib/game/infoPopups.ts';
import { walkthroughPages, type WalkthroughScreen, type WalkthroughVersion } from '../lib/game/walkthroughs.ts';
import { SOURCES } from './sourceManifest.generated.ts';

/** Source without comments, so a guard never passes on a comment that names the thing. */
function code(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"])\/\/.*$/gm, '$1');
}
const popupSrc = () => code(SOURCES['components/game/InfoPopup.tsx']);

const PHONES = [
  { name: '390x844', screenWidth: 390, screenHeight: 844 },
  { name: '430x932', screenWidth: 430, screenHeight: 932 },
];
const GUTTER = 16;

/** Every walkthrough there is: [screen, version, number of pages]. */
function allWalkthroughs(): [WalkthroughScreen, WalkthroughVersion, number][] {
  const out: [WalkthroughScreen, WalkthroughVersion, number][] = [];
  for (const screen of ['stocks', 'draft', 'matchup', 'portfolio'] as WalkthroughScreen[]) {
    const versions: WalkthroughVersion[] =
      screen === 'matchup' ? ['all'] : screen === 'portfolio' ? ['budget', 'tiers', 'equal'] : ['budget', 'tiers', 'tiers-cat', 'equal'];
    for (const version of versions) {
      out.push([screen, version, walkthroughPages(screen, version, 'Your week runs Mon 9:30 AM to Fri 4:00 PM ET.').length]);
    }
  }
  return out;
}

Deno.test('square: about a third of the screen height, near square, inside the side margins', () => {
  for (const { name, screenWidth, screenHeight } of PHONES) {
    const f = squareFrame({ screenWidth, screenHeight, gutter: GUTTER });
    const share = f.height / screenHeight;
    assert(share >= 0.31 && share <= 0.36, `${name}: ${f.height} pt is ${share.toFixed(3)} of the height, not about a third`);
    const ratio = f.width / f.height;
    assert(ratio >= 0.95 && ratio <= 1.15, `${name}: ${f.width}x${f.height} is not near square`);
    assert(f.width <= screenWidth - GUTTER * 2, `${name}: wider than the margins allow`);
  }
});

Deno.test('square: centred on the screen, both ways', () => {
  for (const { name, screenWidth, screenHeight } of PHONES) {
    const f = squareFrame({ screenWidth, screenHeight, gutter: GUTTER });
    assert(Math.abs(f.top + f.height / 2 - screenHeight / 2) <= 1, `${name}: not centred vertically`);
    assert(Math.abs(f.left + f.width / 2 - screenWidth / 2) <= 1, `${name}: not centred horizontally`);
  }
});

Deno.test('square: a narrow screen is held to the side margins and stays centred', () => {
  const f = squareFrame({ screenWidth: 280, screenHeight: 932, gutter: GUTTER });
  assertEquals(f.width, 248);
  assertEquals(f.left, GUTTER);
});

Deno.test('square: the size is identical on every page of every walkthrough, whatever the page holds', () => {
  const walks = allWalkthroughs();
  assertEquals(walks.length, 12, 'all four walkthroughs, every version');
  for (const { name, screenWidth, screenHeight } of PHONES) {
    const frame = squareFrame({ screenWidth, screenHeight, gutter: GUTTER });
    const room = pageRoom({ maxCard: frame.height, headerHeight: 56, dotsRow: 44 });
    const seen = new Set<number>();
    for (const [screen, version, pages] of walks) {
      // Every page a different content height, from a short line to far longer than the card.
      for (let page = 0; page < pages; page++) {
        const pageHeight = 60 + 173 * page + screen.length * 11 + version.length;
        const fit = popupFit({ pageHeight, available: room });
        const pager = popupPagerHeight({ fixedSquare: true, fit, room });
        assert(pager !== null, `${screen}/${version} p${page + 1}: the pager must have a set height`);
        seen.add(56 + pager + 44);
      }
    }
    assertEquals([...seen], [frame.height], `${name}: one card height across all walkthroughs`);
  }
});

Deno.test('square: unmeasured (the first frame) is already the fixed size, not the content\'s', () => {
  const fit = popupFit({ pageHeight: undefined, available: 180 });
  assertEquals(popupPagerHeight({ fixedSquare: true, fit, room: 180 }), 180);
});

Deno.test('the switch: walkthroughs are square; the "i" pop-ups are not, and fit their content as before', () => {
  assertEquals(usesFixedSquare('walkthrough'), true);
  assertEquals(usesFixedSquare('info'), false, 'the "i" is not in scope (the Planner is asking Giorgio)');
  for (const pageHeight of [undefined, 120, 400, 900]) {
    const fit = popupFit({ pageHeight, available: 600 });
    assertEquals(popupPagerHeight({ fixedSquare: false, fit, room: 600 }), fit.height, 'the "i" keeps popupFit exactly');
  }
});

Deno.test('large text: the card keeps its size and the page scrolls inside it, with the arrival flash', () => {
  const frame = squareFrame({ screenWidth: 390, screenHeight: 844, gutter: GUTTER });
  const room = pageRoom({ maxCard: frame.height, headerHeight: 70, dotsRow: 44 });
  const fit = popupFit({ pageHeight: 1400, available: room }); // AX5: far longer than the card
  assertEquals(popupPagerHeight({ fixedSquare: true, fit, room }), room);
  assert(fit.scrolls);
  assert(arrivalCue({ pageHeight: 1400, available: room }).flash);
  // And the frame does not take a text size at all.
  assertEquals(squareFrame({ screenWidth: 390, screenHeight: 844, gutter: GUTTER }), frame);
});

Deno.test('soft edges: only on a page that scrolls; the top once scrolled, the bottom while there is more below', () => {
  const room = 200;
  const edges = (offset: number | undefined, pageHeight: number | undefined) => scrollFades({ offset, pageHeight, room });
  assertEquals(edges(0, 180), { top: false, bottom: false }, 'a page that fits is never dimmed');
  assertEquals(edges(40, 180), { top: false, bottom: false }, 'nor while it is bounced');
  assertEquals(edges(0, undefined), { top: false, bottom: false }, 'unmeasured');
  assertEquals(edges(0, 345), { top: false, bottom: true }, 'at the top: more below, nothing above');
  assertEquals(edges(undefined, 345), { top: false, bottom: true });
  assertEquals(edges(60, 345), { top: true, bottom: true }, 'in the middle');
  assertEquals(edges(145, 345), { top: true, bottom: false }, 'at the end: nothing left below');
  assertEquals(edges(144.5, 345), { top: true, bottom: false }, 'a rounding pixel is the end');
  assertEquals(edges(-30, 345), { top: false, bottom: true }, 'a bounce past the top');
});

Deno.test('popup source: the square card draws the soft edges over each page, inside the rim, never with `transparent`', () => {
  const src = popupSrc();
  assert(src.includes('{fixedSquare ? <SoftEdges edges={scrollFades({ offset: offsets[i], pageHeight: heights[i], room })} color={colors.surface} /> : null}'), 'per page, square only');
  assert(src.includes('onScroll={fixedSquare ? (e) => setOffset(i, Math.round(e.nativeEvent.contentOffset.y)) : undefined}'), 'the offset is read');
  assert(src.includes('colors={[color, clearOf(color)]}') && src.includes('colors={[clearOf(color), color]}'), 'the surface into itself at alpha 0');
  assert(/fade: \{\s*position: 'absolute',\s*left: RIM_WIDTH,\s*right: RIM_WIDTH,/.test(src), 'the card\'s rim stays unbroken');
  assertEquals((src.match(/pointerEvents="none" testID="info-fade-/g) ?? []).length, 2, 'a fade never takes a touch');
});

Deno.test('popup source: the square is fixed (a height, not a maximum), centred, and switched on by the walkthrough path', () => {
  const src = popupSrc();
  assert(src.includes('const fixedSquare = usesFixedSquare(spec.kind);'), 'one switch, from the kind of popup');
  assert(src.includes('const square = squareFrame({ screenWidth: width, screenHeight: height, gutter: GUTTER });'));
  assert(src.includes('fixedSquare ? { top: square.top, left: square.left, width: square.width, height: square.height }'), 'a fixed box');
  assert(src.includes('const maxCard = fixedSquare ? square.height : height - top - Math.max(insets.bottom, space[5]);'));
  assert(src.includes('const pageWidth = fixedSquare ? square.width : width - GUTTER * 2;'), 'a swipe moves by the card\'s own width');
  assert(src.includes('const pagerHeight = popupPagerHeight({ fixedSquare, fit, room });'));
  assertEquals((src.match(/pagerHeight !== null \? \{ height: pagerHeight \}/g) ?? []).length, 2, 'the pager and each page take it');
  assertFalse(/\{ height: fit\.height \}/.test(src), 'nothing sizes from the page\'s own height any more');
});

Deno.test('popup source: the title, the x and the dots are outside the scrolling pages; no line is truncated', () => {
  const src = popupSrc();
  const pagerOpen = src.indexOf('ref={pager}');
  const pagerEnd = src.indexOf('<PageDots');
  const inside = src.slice(pagerOpen, pagerEnd);
  assert(pagerOpen > 0 && pagerEnd > pagerOpen);
  assertFalse(/info-close|variant="title"|<PageDots/.test(inside), 'nothing pinned is inside the pager');
  assertFalse(/numberOfLines|ellipsizeMode/.test(src), 'no words are cut with "…"');
});

Deno.test('claim picture: the fill time wraps inside its row on the narrower card, never cut and never split mid-time', () => {
  const src = code(SOURCES['components/game/WalkthroughVisuals.tsx']);
  const fills = src.slice(src.indexOf('function ClaimFills'), src.indexOf('export function WalkthroughPictureView'));
  assert(fills.includes('style={styles.fills}') && /fills: \{ flexShrink: 1, textAlign: 'right' \}/.test(src), 'it may shrink and wrap');
  assertFalse(/numberOfLines|ellipsizeMode/.test(fills), 'one forced line would run past the row or end in "…"');
  assert(fills.includes('{keepTime(`fills ${opens}`)}'), 'the clock time stays whole');
});

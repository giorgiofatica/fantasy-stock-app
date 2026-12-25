/**
 * Crest inset (his "yes", 2026-12-11, #call-crest-inset): every crest symbol's ink stays at least 1.5 grid units (of 24)
 * inside the shield's border at every size; the six that broke it (Top Scorer, Draft Day, Wooden Spoon, Veteran, First
 * Win, Playoff Bound) take the board's per-icon scale and lift; the other 14 are unchanged.
 *
 * The measure (crestInk.ts) reads the icons as data (lib/crests/crestIcons.ts) and measures each one's ink against the
 * gold rim's inner edge with no renderer, so a FUTURE icon cannot break the rule unnoticed: this test fails for it.
 * Run: `cd apps/mobile/tests-deno && deno test .`
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { CRESTS, type CrestIconKey } from '../lib/crests/catalog.ts';
import { CREST_INSET_MIN, ICON_FIT, ICON_SCALE, ICON_CENTRE_Y, iconTransform } from '../lib/crests/crestArt.ts';
import { crestIconShapes } from '../lib/crests/crestIcons.ts';
import { DEFAULT_FIT, inkClearance } from './crestInk.ts';
import { SOURCES } from './sourceManifest.generated.ts';

/** The board measured in headless Chrome at 20 px per grid unit, so a reading is good to about 0.05 unit (one pixel). */
const MEASURE_TOLERANCE = 0.05;
const ICONS = [...new Set(CRESTS.map((c) => c.icon))]; // White and Navy share the one 'mark'
const SIX: CrestIconKey[] = ['summit', 'gavel', 'spoon', 'chevrons', 'flag', 'ladder'];

Deno.test('the six take the board\'s per-icon fit (docs/design/screens/crest-inset-1211.jsx FIT), and only those six', () => {
  assertEquals(ICON_FIT, {
    summit: { s: 0.47, dy: -1 }, // the board's 0.48 left 1.47: under the ruled 1.5 minimum (Orchestrator, 2026-12-11)
    gavel: { s: 0.49, dy: -1 },
    spoon: { s: 0.52, dy: -1 },
    chevrons: { s: 0.52, dy: -1 },
    flag: { s: 0.55, dy: -0.75 },
    ladder: { s: 0.56, dy: -0.5 },
  });
  assertEquals(iconTransform('summit'), 'translate(12 11.3) scale(0.47) translate(-12 -12)');
  assertEquals(iconTransform('flag'), 'translate(12 11.55) scale(0.55) translate(-12 -12)');
  assertEquals(iconTransform('ladder'), 'translate(12 11.8) scale(0.56) translate(-12 -12)');
});

Deno.test('the other icons are unchanged: the one transform every icon had', () => {
  assertEquals([ICON_SCALE, ICON_CENTRE_Y], [0.56, 12.3]);
  for (const k of ICONS.filter((k) => !SIX.includes(k))) {
    assertEquals(iconTransform(k), 'translate(12 12.3) scale(0.56) translate(-12 -12)', k);
  }
});

Deno.test('every icon\'s ink is at least 1.5 grid units inside the border (all 21, the hidden Recruiter too)', () => {
  assertEquals(ICONS.length, 21);
  for (const k of ICONS) {
    const c = inkClearance(k);
    assert(c >= CREST_INSET_MIN, `${k}: ink ${c.toFixed(2)} units inside the border, needs ${CREST_INSET_MIN}`);
  }
});

Deno.test('the measure is real: it reproduces the board\'s own readings of the six at their old fit (they broke the rule)', () => {
  // Board: summit crosses the rim, gavel 0.10, spoon 0.35, chevrons 0.42, flag 0.92, ladder 1.29 (grid units).
  const board: Record<string, number> = { gavel: 0.10, spoon: 0.35, chevrons: 0.42, flag: 0.92, ladder: 1.29 };
  assert(inkClearance('summit', DEFAULT_FIT) < 0, 'summit crosses the border at the default fit');
  for (const [k, want] of Object.entries(board)) {
    const got = inkClearance(k as CrestIconKey, DEFAULT_FIT);
    assert(Math.abs(got - want) <= 0.06, `${k}: measured ${got.toFixed(2)}, the board read ${want}`);
    assert(got < CREST_INSET_MIN - MEASURE_TOLERANCE, `${k} at the default fit must break the rule`);
  }
  // And the 14 that were never moved clear it by the board's 1.7 to 2.8.
  for (const k of ICONS.filter((k) => !SIX.includes(k))) {
    const c = inkClearance(k);
    assert(c >= 1.65 && c <= 2.85, `${k}: ${c.toFixed(2)}`);
  }
});

Deno.test('a future icon cannot break the rule: an oversize one is measured and refused', () => {
  // The same drawing, drawn too big (as a new icon at the default fit would be), fails the measure.
  assert(inkClearance('summit', { s: 0.56, y: 12.3 }) < CREST_INSET_MIN - MEASURE_TOLERANCE);
  assert(inkClearance('ladder', { s: 0.62, y: 12.3 }) < CREST_INSET_MIN - MEASURE_TOLERANCE);
});

Deno.test('every icon but the standard crest\'s has a drawing (the data CrestMark draws and the test measures)', () => {
  for (const k of ICONS) assert(k === 'mark' ? crestIconShapes(k).length === 0 : crestIconShapes(k).length > 0, k);
});

Deno.test('wiring: CrestMark places each icon by its own fit and draws the data the test measures', () => {
  const mark = SOURCES['components/crests/CrestMark.tsx'];
  assert(mark.includes('<G transform={iconTransform(def.icon)}>'));
  assert(mark.includes('crestIconShapes(def.icon)'));
  assert(!mark.includes('ICON_TRANSFORM'));
  assert(!SOURCES['lib/crests/crestArt.ts'].includes('export const ICON_TRANSFORM'));
});

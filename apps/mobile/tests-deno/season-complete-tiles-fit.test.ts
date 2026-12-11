/**
 * The season-over card's two money tiles under the NUMBER FIT rule (Copilot, PR #730, Money.tsx): <Money> used `adjustsFontSizeToFit`
 * with a 0.7 floor and `ellipsizeMode="clip"`, so a seven-figure amount at the largest text sizes was cut ("+$1,233,153.0"). The tiles
 * are now ONE group on the explicit-size ladder: one size, cents all or none, never clipped.
 * Run: `cd apps/mobile/tests-deno && deno test .`
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { amountWidth, faceOfFamily, FIT_FLOOR_PT } from '../components/sp/logic/numberFit.ts';
import { formatMoney } from '../components/sp/logic/money.ts';
import { seasonTilesFit, seasonTilesRoom } from '../lib/home/seasonCompleteTiles.ts';
import { type as TYPE } from '../constants/tokens/type.ts';
import { SOURCES } from './sourceManifest.generated.ts';

const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');
const AX5 = 3.1;
const M = (v: number) => formatMoney(v, { sign: 'always' });
const FACE = faceOfFamily(TYPE.headline.fontFamily);
const widthAt = (text: string, pt: number) => amountWidth(text, FACE, pt, TYPE.headline.letterSpacing);

// The tile's width: two across just under the stacking scale (1.35) each tile is at least 130pt (styles.tile minWidth); stacked, from 1.35 up,
// a tile is the whole inset panel, about 262pt on a 390pt phone (screen gutters, card padding, panel padding).
const NARROW = 130;
const STACKED = 262;
const JUST_UNDER_STACK = 1.34;

Deno.test('a big season gain in the narrow two-across tile keeps every digit and drops the cents; the old 0.7 shrink would have clipped it', () => {
  const gain = 123315300; // nine figures: "+$123,315,300.00"
  const full = M(gain);
  assertEquals(full, '+$123,315,300.00');
  // What <Money> did: shrink to at most 0.7 of the capped size, then clip. Wider than the tile, so the tail was cut.
  const own = TYPE.headline.fontSize * Math.min(JUST_UNDER_STACK, TYPE.headline.maxScale ?? 1);
  assert(widthAt(full, own * 0.7) > NARROW, `the old floor (0.7) cannot hold it: ${widthAt(full, own * 0.7).toFixed(0)}pt in ${NARROW}pt`);
  const fit = seasonTilesFit({ gain, bestGain: null, fontScale: JUST_UNDER_STACK, seasonW: NARROW, bestW: null });
  assertEquals(fit.texts[0], '+$123,315,300', 'all digits, the cents dropped');
  assertEquals(fit.step, 'dollars');
  assert(widthAt(fit.texts[0], fit.fontPt) <= NARROW + 0.01, `inside the tile: ${widthAt(fit.texts[0], fit.fontPt).toFixed(1)} vs ${NARROW}`);
  assert(fit.fontPt >= FIT_FLOOR_PT, 'never under 11pt');
});

Deno.test('a seven-figure gain: at AX5 in the stacked tile it fits whole (cents kept); in the narrow tile it drops the cents', () => {
  const stacked = seasonTilesFit({ gain: 1233153, bestGain: null, fontScale: AX5, seasonW: STACKED, bestW: null });
  assertEquals(stacked.texts[0], '+$1,233,153.00');
  assertEquals(stacked.step, 'own');
  const narrow = seasonTilesFit({ gain: 1233153, bestGain: null, fontScale: JUST_UNDER_STACK, seasonW: NARROW, bestW: null });
  assert(!narrow.texts[0].includes('.') && narrow.texts[0] === '+$1,233,153', `narrow: ${narrow.texts[0]}`);
});

Deno.test('the two tiles are ONE group: one size, cents all or none, across both', () => {
  // A small season gain beside an 8-figure best week in the narrow tiles: the best week's width sets the size and the cents for both.
  const fit = seasonTilesFit({ gain: 214.6, bestGain: 12331530, fontScale: JUST_UNDER_STACK, seasonW: NARROW, bestW: NARROW });
  assertEquals(fit.texts, ['+$215', '+$12,331,530'], 'cents all or none, across the two tiles');
  assert(widthAt(fit.texts[1]!, fit.fontPt) <= NARROW + 0.01);
  // The room is the narrowest tile shown (the best-week row wraps, so its room is its tile\'s, never less the prefix).
  assertEquals(seasonTilesRoom({ seasonW: 262, bestW: 140 }, true), 140);
  assertEquals(seasonTilesRoom({ seasonW: 120, bestW: 262 }, true), 120);
  assertEquals(seasonTilesRoom({ seasonW: 262, bestW: null }, false), 262, 'no best week: the season tile alone');
  assertEquals(seasonTilesRoom({ seasonW: 262, bestW: null }, true), null, 'not measured yet');
  // Same size for both, whatever each one's own width.
  const small = seasonTilesFit({ gain: 12.5, bestGain: 3.25, fontScale: 1, seasonW: 160, bestW: 160 });
  assertEquals(small.texts, ['+$12.50', '+$3.25']);
  assertEquals(small.step, 'own');
});

Deno.test('unmeasured: both keep their own size and their cents, never shrunk on a guess', () => {
  const fit = seasonTilesFit({ gain: 1233153, bestGain: 5.5, fontScale: AX5, seasonW: null, bestW: null });
  assertEquals(fit.step, 'unmeasured');
  assertEquals(fit.texts, ['+$1,233,153.00', '+$5.50']);
  assertEquals(fit.fontPt, TYPE.headline.fontSize * Math.min(AX5, TYPE.headline.maxScale ?? 1));
});

Deno.test('<Money> no longer shrinks-to-fit and clips; the season-over card passes both tiles the group\'s fit', () => {
  const money = strip(SOURCES['components/sp/Money.tsx']);
  assert(!money.includes('adjustsFontSizeToFit') && !money.includes('minimumFontScale') && !money.includes('minFontScale'), '<Money> has no shrink-to-fit');
  assert(money.includes('fit ? { fontSize: fit.fontPt, lineHeight: fit.lineHeight } : capped.style') && money.includes('allowFontScaling={fit ? false : capped.allowFontScaling}'));
  const card = strip(SOURCES['components/home/SeasonCompleteCard.tsx']);
  assert(card.includes('const tilesFit = seasonTilesFit({ gain: core.seasonGain, bestGain, fontScale,'));
  assertEquals((card.match(/<Money\b[^>]*\bfit=\{moneyFit\(tilesFit\.texts\[[01]\]\)\}/g) ?? []).length, 2, 'both Money tiles take the group\'s fit');
  assert(card.includes('onLayout={measure(\'season\')}') && card.includes('onLayout={measure(\'best\')}'), 'the room is measured: both tiles');
});

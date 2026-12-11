/**
 * NUMBER FIT, the surfaces (Giorgio, 2026-12-11, #call-number-fit "B"). number-fit.test.ts pins the ladder itself; this file pins
 * that each audited surface USES it, and the group fits the surfaces compute (season tiles, scoreboard totals) at 5-digit amounts.
 * Run: `cd apps/mobile/tests-deno && deno test --allow-read .`
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { NUMBER_GAP, amountWidth, FIT_FLOOR_PT } from '../components/sp/logic/numberFit.ts';
import { formatMoney } from '../components/sp/logic/money.ts';
import { scoreboardTotalsFit, HALF_PAD, TOTAL_PT } from '../components/sp/logic/scoreboardFit.ts';
import { SCORE_PT, TILE_PAD, TILE_WIDTH, seasonScoreFit, tileWidth } from '../lib/home/yourSeason.ts';
import { formatSignedCurrency } from '../lib/weekStatus.ts';
import { SOURCES } from './sourceManifest.generated.ts';

const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');
const src = (p: string) => strip(SOURCES[p]);
const M = (v: number) => formatMoney(v, { sign: 'always' });

// ── the groups the surfaces compute ───────────────────────────────────────────────────────

Deno.test('Home Your season: tiles are 72 wide with 8 a side, and a 5-digit score never comes within 8pt of the tile edge', () => {
  assertEquals([TILE_WIDTH, TILE_PAD], [72, NUMBER_GAP]);
  for (const gains of [[-793.32, 1128.5], [12793.32, -4.1], [-12793.32, 98765.43, 5], [88888.88]]) {
    const fit = seasonScoreFit(gains, 1);
    for (const text of fit.texts) {
      const w = amountWidth(text, 'Bold', fit.fontPt);
      assert(w <= tileWidth(1) - 2 * TILE_PAD + 1e-6, `${text} at ${fit.fontPt}pt is ${w}pt, over the ${tileWidth(1) - 2 * TILE_PAD}pt room`);
    }
    assert(fit.fontPt >= FIT_FLOOR_PT || fit.fontPt === SCORE_PT);
    const cents = fit.texts.map((t) => t.includes('.'));
    assert(cents.every(Boolean) || cents.every((c) => !c), 'cents all or none across the strip');
  }
});

Deno.test('Home Your season: one size for every played tile, the widest one\'s', () => {
  const a = seasonScoreFit([5.5, -3.2], 1);
  const b = seasonScoreFit([5.5, -3.2, -12793.32], 1);
  assert(b.fontPt <= a.fontPt, 'a wide amount joining the strip can only shrink the others');
  assertEquals(a.fontPt, SCORE_PT, 'amounts that fit keep their own size');
});

Deno.test('Scoreboard: a 5-digit pair at hero and compact fits its half with 8pt of room, one size, cents together', () => {
  for (const size of ['hero', 'compact'] as const) {
    for (const fontScale of [1, 1.35, 2.35]) {
      const half = 187;
      const fit = scoreboardTotalsFit({ size, fontScale, halfWidth: half, sides: [M(12345.67), M(-98765.43)] });
      const room = half - 2 * Math.max(HALF_PAD, NUMBER_GAP);
      for (const t of fit.texts) {
        assert(t !== null);
        assert(amountWidth(t, 'ExtraBold', fit.fontPt) <= room + 1e-6 || fit.fontPt <= FIT_FLOOR_PT, `${size} @${fontScale}: ${t} at ${fit.fontPt}`);
      }
      assert(fit.texts.every((t) => t!.includes('.')) || fit.texts.every((t) => !t!.includes('.')), 'cents all or none');
    }
  }
});

Deno.test('Scoreboard: a side with no amount (the dash, a bye) leaves the group and prints nothing', () => {
  const fit = scoreboardTotalsFit({ size: 'compact', fontScale: 1, halfWidth: 187, sides: [M(12.5), null] });
  assertEquals(fit.texts[1], null);
  assertEquals(fit.texts[0], M(12.5));
  assertEquals(fit.fontPt, TOTAL_PT.compact);
});

Deno.test('Scoreboard: the amount stays on ITS side when the other side prints none (the dash on the left, a bye on the right)', () => {
  const left = scoreboardTotalsFit({ size: 'hero', fontScale: 1, halfWidth: 187, sides: [null, M(-9.5)] });
  assertEquals(left.texts, [null, M(-9.5)]);
  const both = scoreboardTotalsFit({ size: 'hero', fontScale: 1, halfWidth: 187, sides: [M(3.25), M(-9.5)] });
  assertEquals(both.texts, [M(3.25), M(-9.5)]);
});

Deno.test('Scoreboard: a near tie keeps its cents even where the room forces the smaller size', () => {
  const fit = scoreboardTotalsFit({ size: 'hero', fontScale: 1.2, halfWidth: 190, sides: [M(12345.31), M(12345.12)] });
  assert(fit.texts.every((t) => t!.includes('.')), 'dropping the cents would hide who leads');
});

Deno.test('formatSignedCurrency: the real minus (U+2212), not the ASCII hyphen', () => {
  assertEquals(formatSignedCurrency(-12.5), '−$12.50');
  assertEquals(formatSignedCurrency(12.5), '+$12.50');
  assert(!formatSignedCurrency(-1).includes('-'));
});

// ── the common cause, fixed once ───────────────────────────────────────────────────────────

Deno.test('the primitive: money text variants clip, never "…"; <Money> has its size cap and never shows "…"', () => {
  const text = src('components/sp/Text.tsx');
  assert(/NUMBER_VARIANTS/.test(text) && text.includes("ellipsizeMode={NUMBER_VARIANTS.has(variant) ? 'clip' : undefined}"), 'number variants clip');
  const decl = text.slice(text.indexOf('const NUMBER_VARIANTS'), text.indexOf(']);', text.indexOf('const NUMBER_VARIANTS')));
  for (const v of ["'hero'", "'money'", "'score.xl'", "'score.lg'", "'score.md'", "'score.sm'"]) assert(decl.includes(v), `${v} is a number variant`);
  const money = src('components/sp/Money.tsx');
  assert(money.includes('cappedTextProps(typeStyle, fontScale, typeStyle.maxScale)'), '<Money> follows the variant\'s Dynamic Type cap');
  assert(money.includes('ellipsizeMode="clip"'));
  assert(!money.includes('ellipsizeMode="tail"'));
});

// ── each audited surface draws its amounts through the rule ────────────────────────────────

const FITTED: Record<string, string> = {
  'components/home/YourSeason.tsx': 'seasonScoreFit(',
  'components/sp/gn/Scoreboard.tsx': 'scoreboardTotalsFit(',
  'components/home/ThisWeekCard.tsx': 'fitAmounts(',
  'components/sp/gn/RosterRow.tsx': 'fitAmounts(',
  'components/sp/gn/PlayerCard.tsx': 'fitAmounts(',
  'components/money/StockSheetBody.tsx': 'fitAmounts(',
  'components/money/HoldingRow.tsx': 'fitAmounts(',
  'components/money/PortfolioScreen.tsx': 'useAmountFit(',
  'components/money/TradeHistoryScreen.tsx': 'useAmountFit(',
};

Deno.test('every audited surface calls the fit (a change that drops it fails here)', () => {
  for (const [file, call] of Object.entries(FITTED)) assert(src(file).includes(call), `${file} must call ${call}`);
});

Deno.test('a fitted amount is an explicit size with font scaling off, never iOS\'s adjustsFontSizeToFit', () => {
  // The total / value / figure Texts: the files may still use adjustsFontSizeToFit for NAMES and labels, so each check is the
  // amount's own Text.
  assert(!/<Text\b[^>]*\bfontSize: gainFit[\s\S]*?adjustsFontSizeToFit/.test(src('components/sp/gn/RosterRow.tsx')));
  const sheet = src('components/money/StockSheetBody.tsx');
  const figure = sheet.slice(sheet.indexOf('function Figure('), sheet.indexOf('const styles = StyleSheet.create'));
  assert(figure.includes('allowFontScaling={false}') && !figure.includes('adjustsFontSizeToFit'));
  const card = src('components/sp/gn/PlayerCard.tsx');
  const cardFigure = card.slice(card.indexOf('function Figure('));
  assert(cardFigure.includes('allowFontScaling={false}'));
  const row = src('components/money/HoldingRow.tsx');
  assert(row.includes('allowFontScaling={false} numberOfLines={1} style={[styles.money, { fontSize: valueFit.fontPt'));
  const score = src('components/sp/game/ScoreDigits.tsx');
  assert(score.includes('adjustsFontSizeToFit={!fitted}'), 'a fitted score never shrinks per digit');
  const board = src('components/sp/gn/Scoreboard.tsx');
  assert(board.includes('allowFontScaling={dashed ? undefined : false}'));
  const tiles = src('components/home/YourSeason.tsx');
  assert(tiles.includes('paddingHorizontal: TILE_PAD'), 'the tile pads 8 a side');
});

Deno.test('the full amount stays for VoiceOver and the week\'s own screen: labels are built from the unfitted text', () => {
  assert(src('components/money/HoldingRow.tsx').includes('${row.valueText}${row.todayText'));
  assert(src('components/money/StockSheetBody.tsx').includes('const spoken = [texts[0], texts[1], texts[2], pair.spoken];'));
  assert(src('components/money/PortfolioScreen.tsx').includes('accessibilityLabel={`${COPY.cashFromSales}, ${valueText}`}'));
  assert(src('components/money/TradeHistoryScreen.tsx').includes('formatMoney(total)}` : \'\'}`}'));
});

Deno.test('the claims badge grows with its text (min height, 8pt a side); the league pill\'s "+N" never shrinks', () => {
  const seg = src('components/sp/SegmentedControl.tsx');
  const badge = seg.slice(seg.indexOf('badge: {'), seg.indexOf('badgeText:'));
  assert(badge.includes('minHeight: 18') && !/\bheight: 18/.test(badge), 'a fixed 18pt height clipped the digits');
  assert(badge.includes('paddingHorizontal: space[3]'));
  const pill = src('components/shell/LeaguePill.tsx');
  const pillBadge = pill.slice(pill.indexOf('badge: {'), pill.indexOf('badgeText:'));
  assert(pillBadge.includes('paddingHorizontal: space[3]') && pillBadge.includes('flexShrink: 0'));
});

Deno.test('the rooms: every box leaves the rule\'s 8pt either side of its glyphs (the formulas, pinned)', () => {
  assert(src('components/money/StockSheetBody.tsx').includes('room: width === null ? null : width / 2 - NUMBER_GAP'), 'two neighbours never touch: half the grid less 8');
  const card = src('components/sp/gn/PlayerCard.tsx');
  assert(card.includes('const STRIP_PAD = space[3];'), 'the figure strip pads 8 a side (space[3])');
  assert(card.includes('(stripWidth - 2 * STRIP_PAD) / figures - (figures === 2 ? NUMBER_GAP : 0)'));
  assert(src('components/money/TradeHistoryScreen.tsx').includes('const TOTAL_ROW_SHARE = 0.45;'));
  assert(src('components/money/TradeHistoryScreen.tsx').includes('rowWidth * TOTAL_ROW_SHARE'));
  assert(src('components/sp/logic/holdingFit.ts').includes('export const TRAIL_SHARE = 0.45;'));
});

/**
 * NUMBER FIT, the surfaces (Giorgio, 2026-12-11, #call-number-fit "B"). number-fit.test.ts pins the ladder itself; this file pins
 * that each audited surface USES it, and the group fits the surfaces compute (season tiles, scoreboard totals) at 5-digit amounts.
 * Run: `cd apps/mobile/tests-deno && deno test --allow-read .`
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { NUMBER_GAP, amountWidth, FIT_FLOOR_PT, fitGroup } from '../components/sp/logic/numberFit.ts';
import { formatMoney } from '../components/sp/logic/money.ts';
import { estimateNameWidth, rosterColumns } from '../components/sp/logic/gameNight.ts';
import { scoreboardTotalsFit, gamesTotalsGroup, nameFit, nameNeedsTwoLines, splitNameEvenly, crestFootprint, CREST, CREST_GAP, HALF_PAD, TIE_GAP_GIVE, TOTAL_PT } from '../components/sp/logic/scoreboardFit.ts';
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
      const room = half - 2 * Math.max(HALF_PAD, NUMBER_GAP) - crestFootprint(size) - CREST_GAP;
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

// ── the Matchup scoreboard, crest and score then the name (#call-score-sides-c) ────────────────────────────────────────────

Deno.test('scoreboard rows: crest 32 (ring footprint 40) at the hero, 8 between crest and total, 12 a side; room = half less all of it', () => {
  assertEquals([CREST.hero, crestFootprint('hero'), CREST_GAP, HALF_PAD, TIE_GAP_GIVE], [32, 40, 8, 12, 4]);
  // The board's own number: a 402 pt phone, half = (402 - 40) / 2 = 181; room = 181 - 24 - 40 - 8 = 109.
  const fit = scoreboardTotalsFit({ size: 'hero', fontScale: 1, halfWidth: 181, sides: [M(-123456.78), M(-5.5)] });
  assert(amountWidth(fit.texts[0]!, 'ExtraBold', fit.fontPt) <= 109 + 4 + 1e-6);
});

Deno.test('scoreboard names: one line down to 11pt; only a 20-capital name splits, in two even lines; never "…"', () => {
  const inner = 181 - 2 * HALF_PAD;
  assert(!nameNeedsTwoLines('FearlessMongoose999', inner), 'the longest real name fits on one line (shrunk)');
  assert(nameNeedsTwoLines('MAMMOTHWOMBATWARLORD', inner));
  assertEquals(splitNameEvenly('MAMMOTHWOMBATWARLORD'), 'MAMMOTHWOM\nBATWARLORD');
  assertEquals(splitNameEvenly('ABCDEFGHIJKLMNOPQRST').split('\n').map((l) => l.length), [10, 10]);
  assertEquals(splitNameEvenly('ABCDEFGHIJKLMNOPQRSTU').split('\n').map((l) => l.length), [11, 10], 'an odd count: the first line is the longer');
  assert(!nameNeedsTwoLines('Anything', 0), 'not laid out yet: one line');
  const sb = src('components/sp/gn/Scoreboard.tsx');
  assert(!sb.includes("'…'") && !sb.includes('\u2026'));
});

Deno.test('scoreboard layout: row 1 crest then total (theirs mirrored), the name on row 2 on the outer edge', () => {
  const sb = src('components/sp/gn/Scoreboard.tsx');
  const half = sb.slice(sb.indexOf('function Half('), sb.indexOf('const styles = StyleSheet.create'));
  assert(half.indexOf('<Avatar') < half.indexOf('variant="score.lg"') && half.indexOf('variant="score.lg"') < half.indexOf('numberOfLines={twoLines ? 2 : 1}'), 'crest, total, name in that order');
  assert(half.includes('mirror ? styles.topMirror : null'), 'theirs: total then crest');
  assert(half.includes('mirror ? styles.right : null'), 'their name hugs the right edge');
  assert(half.includes('total.tight ? { gap: CREST_GAP - TIE_GAP_GIVE } : null'), 'a near tie that cannot fit closes the gap 8 to 4');
});

Deno.test('Matchup\'s live card draws no "leads by" line, and VoiceOver still says it (in your half)', () => {
  const m = src('app/(tabs)/matchup.tsx');
  assert(/lineSpokenOnly\n\s+openYou=\{openTeam\(user\.id, youName, true\)\}/.test(m));
  const sb = src('components/sp/gn/Scoreboard.tsx');
  assert(sb.includes('const showLine = hasLine && !lineSpokenOnly;'));
  assert(sb.includes('const spokenLine = interactive && lineSpokenOnly && hasLine && line ? `${line}.` : undefined;'));
  // Finished weeks and All matchups keep their line (not ruled yet).
  assert(!/lineSpokenOnly/.test(m.slice(m.indexOf('function AllMatchupsList('), m.indexOf('interface BodyProps {'))));
});

// ── the search fields' clear (x) (Giorgio, 2026-12-11: "a way to clear the text") ────────────────────────────────────────────

Deno.test('every search field has the clear (x): Stocks, and the shared field the draft room and queue use', () => {
  const found: string[] = [];
  for (const [file, text] of Object.entries(SOURCES)) {
    if (!/^(app|components)\//.test(file)) continue;
    const s = strip(text);
    // A search TextInput is one that carries the shared search placeholder or the search-field testID.
    for (const m of s.matchAll(/<TextInput\b[\s\S]*?\/>/g)) {
      if (/stockSearchPlaceholder|placeholder=\{placeholder\}|stocks-search-field/.test(m[0])) {
        found.push(file);
        // iOS's native x keeps the size it had when the text size changes under a FOCUSED field (live L to AX5 left a speck, AX5 to L a disc
        // bigger than the field), so the clear is our own view (SearchClearButton.tsx), shown while the field has text and focus.
        assert(!/clearButtonMode/.test(s), `${file}: iOS's own clear button does not follow a live text-size change`);
        assert(s.includes('<SearchClearButton'), `${file}: a search field without a clear (x)`);
        assert(/onChange(Text)?\(''\)/.test(s) && s.includes('inputRef.current?.focus()'), `${file}: the x empties the text and keeps the focus`);
      }
    }
  }
  assertEquals(found.sort(), ['components/SymbolSearchField.tsx', 'components/stocks/StocksScreen.tsx']);
});

Deno.test('the clear (x): labelled, 44 pt to touch, and the field leaves it room', () => {
  const b = src('components/sp/SearchClearButton.tsx');
  assert(b.includes('accessibilityLabel={COPY.searchClear}') && b.includes('export const SEARCH_CLEAR_HIT = 44;'));
  assert(b.includes('width: SEARCH_CLEAR_HIT, height: SEARCH_CLEAR_HIT'));
  assert(src('lib/money/moneyCopy.ts').includes("searchClear: 'Clear search',"));
  const f = src('components/SymbolSearchField.tsx');
  assert(f.includes('showClear && styles.textInputWithClear') && f.includes('paddingRight: SEARCH_CLEAR_HIT + 4'), 'typed text never runs under the x');
  assert(f.includes('value.length > 0 && inputRemount.focused'), 'the x shows while the field has text and focus');
  assert(src('components/stocks/StocksScreen.tsx').includes('focused && query.length > 0 && ('));
});

Deno.test('the loading spinner sits left of the clear (x) in the shared search field', () => {
  const f = src('components/SymbolSearchField.tsx');
  assert(f.includes('const SPINNER_RIGHT = SEARCH_CLEAR_HIT;') && f.includes('right: SPINNER_RIGHT,'));
  // Both are children of the input's own box, so they sit on the input's edge, not the results list's.
  const wrap = f.slice(f.indexOf('<View style={styles.inputWrap}>'), f.indexOf('{visible && results.length > 0'));
  assert(wrap.includes('<ActivityIndicator') && wrap.includes('<SearchClearButton'));
});

Deno.test('names are sized by us: down to 11pt in the half\'s room, never wider than it, two lines only past 11pt (AX5: RN\'s shrink did nothing)', () => {
  const inner = 150; // a 390pt phone's half less its two 12pt pads is about this
  // Fits at its own size: untouched.
  assertEquals(nameFit('Roberto B.', 19.5, inner), { fontPt: 19.5, twoLines: false });
  // The longest real username at AX5's 19.5pt: shrunk onto one line, never under 11pt.
  const long = nameFit('FearlessMongoose999', 19.5, inner);
  assert(!long.twoLines && long.fontPt >= 11 && long.fontPt < 19.5, `FearlessMongoose999 at ${long.fontPt}`);
  assert(estimateNameWidth('FearlessMongoose999', long.fontPt) <= inner + 1e-9, 'never wider than the room');
  // A 20-capital name: two even lines, each fitted; never under 11pt.
  const caps = nameFit('MAMMOTHWOMBATWARLORD', 19.5, inner);
  assert(caps.twoLines && caps.fontPt >= 11);
  for (const l of splitNameEvenly('MAMMOTHWOMBATWARLORD').split('\n')) assert(estimateNameWidth(l, caps.fontPt) <= inner + 1e-9);
  // Every size and width: the drawn width never exceeds the room, the size never leaves 11 .. own.
  for (const name of ['Gianluigi B.', 'FearlessMongoose999', 'MAMMOTHWOMBATWARLORD', 'Wwwwwwwwwwwwwwwwwwww']) {
    for (const own of [13, 15, 17.5, 19.5]) {
      for (const room of [100, 130, 150, 170]) {
        const r = nameFit(name, own, room);
        assert(r.fontPt >= Math.min(11, own) && r.fontPt <= own, `${name} ${own}/${room}: ${r.fontPt}`);
        const widest = Math.max(...(r.twoLines ? splitNameEvenly(name).split('\n') : [name]).map((l) => estimateNameWidth(l, r.fontPt)));
        assert(widest <= room + 1e-9 || r.fontPt === 11, `${name} ${own}/${room}: ${widest} > ${room} at ${r.fontPt}`);
      }
    }
  }
  // Room unknown (not laid out): its own size.
  assertEquals(nameFit('FearlessMongoose999', 19.5, 0), { fontPt: 19.5, twoLines: false });
});

// ── a COLUMN is the group, not a row (the Design Lead's ruling at 42099c7f, 2026-12-11) ──────────────────────────────────────────

Deno.test('All matchups: every total in the week\'s list is ONE group: one size, one cents choice (never "+$214 / +$90" over "+$33.80 / +$24.75")', () => {
  const half = 195;
  const games: [string, string][] = [[M(213.6), M(90.45)], [M(33.8), M(24.75)], [M(-24), M(15)], [M(98765.43), M(1234.5)]];
  const group = gamesTotalsGroup(games);
  assertEquals(group.sides.length, 8);
  assertEquals(group.pairs, [[0, 1], [2, 3], [4, 5], [6, 7]]);
  const fit = scoreboardTotalsFit({ size: 'compact', fontScale: 3.1, halfWidth: half, sides: group.sides, pairs: group.pairs });
  const printed = fit.texts.filter((t): t is string => t !== null);
  assertEquals(printed.length, 8);
  assert(printed.every((t) => t.includes('.')) || printed.every((t) => !t.includes('.')), `mixed cents: ${printed.join(' ')}`);
  // Each card, fitted on its own, would differ: the list does not.
  const own0 = scoreboardTotalsFit({ size: 'compact', fontScale: 3.1, halfWidth: half, sides: [games[0][0], games[0][1]] });
  const own1 = scoreboardTotalsFit({ size: 'compact', fontScale: 3.1, halfWidth: half, sides: [games[1][0], games[1][1]] });
  assert(own0.fontPt !== own1.fontPt || own0.texts[0] !== own1.texts[0], 'precondition: cards fitted alone would differ');
  // The list as a whole reads the same for every card: pick any card's slots and they equal the group's.
  assert(fit.fontPt <= own0.fontPt && fit.fontPt <= own1.fontPt, 'the widest total of the list sets the size');
  // The card reads its own slots (at) out of the group, never its neighbours'.
  const src = (f: string) => SOURCES[f];
  const sb = strip(src('components/sp/gn/Scoreboard.tsx'));
  assert(sb.includes('const at = totalsGroup ? totalsGroup.at : 0;') && sb.includes('texts: [groupFit.texts[at], groupFit.texts[at + 1]]'));
  const m = strip(src('app/(tabs)/matchup.tsx'));
  assert(m.includes('const group = gamesTotalsGroup(games.map(') && m.includes('totalsGroup={{ ...group, at: 2 * gameIndex++ }}'));
  // A bye draws no total and is not in the group.
  assert(m.includes('const games = state.rows.filter((r) => r.b);'));
});

Deno.test('Matchup\'s stock rows: each column is ONE group of gains and ONE of percents (one size, one cents choice down the column)', () => {
  const rows = [
    { left: { weekGain: 1915.12, weekPct: 15.92 }, right: { weekGain: 302.33, weekPct: 7.7 } },
    { left: { weekGain: 123456.78, weekPct: 3.5 }, right: null },
    { left: { weekGain: null, weekPct: null }, right: { weekGain: 202.4, weekPct: 1.2 } },
    { left: { weekGain: 5, weekPct: 1, figures: false }, right: { weekGain: -9.5, weekPct: -0.3 } },
  ];
  const cols = rosterColumns(rows);
  assertEquals(cols.left.gains, [M(1915.12), M(123456.78), null, null], 'an unknown week and a withheld one are no amount');
  assertEquals(cols.right.gains, [M(302.33), null, M(202.4), M(-9.5)]);
  assertEquals(cols.left.pcts.length, 4);
  assertEquals(cols.left.pcts[2], null);
  // The row that is not the widest still takes the widest's size and form.
  const room = 90;
  const g = fitGroup({ texts: cols.left.gains, room, ownPt: 22, face: 'ExtraBold' });
  const alone = fitGroup({ texts: [cols.left.gains[0]], room, ownPt: 22, face: 'ExtraBold' });
  assert(g.fontPt < alone.fontPt || g.texts[0] !== alone.texts[0], 'row 1 follows the column\'s widest');
  assertEquals(g.texts[1] === null, false);
  const row = strip(SOURCES['components/sp/gn/RosterRow.tsx']);
  assert(row.includes('const gainFit = column && figs') && row.includes('const pctFit = column && figs'), 'the week gain and the percent are each a column group');
  assert(row.includes('texts: [g.texts[column.at] ?? gainText]') && row.includes('texts: [g.texts[column.at] ?? pctText]'));
  const ros = strip(SOURCES['components/game/MatchupRoster.tsx']);
  assert(ros.includes('const columns = rosterColumns(allRows);') && ros.includes('columns={{ ...columns, at: rowAt++ }}'), 'across the slot groups too');
});

Deno.test('the clear (x) disc follows the typed text, capped at 1.4x; the touch area stays 44', () => {
  const b = src('components/sp/SearchClearButton.tsx');
  assert(b.includes('export const SEARCH_CLEAR_MAX_SCALE = 1.4;') && b.includes('DISC * Math.min(Math.max(fontScale, 1), SEARCH_CLEAR_MAX_SCALE)'));
  assert(b.includes('width: disc, height: disc, borderRadius: disc / 2') && b.includes('width: SEARCH_CLEAR_HIT, height: SEARCH_CLEAR_HIT'));
});

Deno.test('All matchups: ONE near-tie game keeps the cents for the WHOLE list, one size, nothing under 11pt, then the 8 to 4pt gap (Design Lead, 2026-12-11)', () => {
  // AX5: a 5-digit list with a near tie (−$12,128.10 vs −$12,128.40) in game 2 only.
  const games: [string, string][] = [[M(12345.67), M(23456.78)], [M(-12128.1), M(-12128.4)], [M(54321.09), M(9876.54)], [M(15000.5), M(-8000.25)]];
  const group = gamesTotalsGroup(games);
  for (const half of [195, 170, 150, 135, 125]) {
    const fit = scoreboardTotalsFit({ size: 'compact', fontScale: 3.1, halfWidth: half, sides: group.sides, pairs: group.pairs });
    const printed = fit.texts.filter((t): t is string => t !== null);
    assertEquals(printed.length, 8);
    assert(printed.every((t) => t.includes('.')), `every card keeps its cents at half ${half}: ${printed.join(' ')}`);
    assertEquals(printed, group.sides, 'the full forms, untouched');
    assert(fit.fontPt >= 11, `never under 11pt at half ${half}: ${fit.fontPt}`);
  }
  // It shrinks together toward 11pt, then the inner gap gives way (8 to 4pt).
  const wide = scoreboardTotalsFit({ size: 'compact', fontScale: 3.1, halfWidth: 195, sides: group.sides, pairs: group.pairs });
  const narrow = scoreboardTotalsFit({ size: 'compact', fontScale: 3.1, halfWidth: 135, sides: group.sides, pairs: group.pairs });
  const floor = scoreboardTotalsFit({ size: 'compact', fontScale: 3.1, halfWidth: 125, sides: group.sides, pairs: group.pairs });
  assert(wide.fontPt > narrow.fontPt && narrow.fontPt >= floor.fontPt);
  assertEquals(floor.fontPt, 11);
  assertEquals([wide.gapGivesWay, narrow.gapGivesWay, floor.gapGivesWay], [false, false, true]);
  // The same five-digit list WITHOUT the near tie drops the cents for everybody (nothing to hide), so the near-tie game is what keeps them.
  const noTie = gamesTotalsGroup([[M(12345.67), M(23456.78)], [M(-12128.1), M(-9000.4)], [M(54321.09), M(9876.54)], [M(15000.5), M(-8000.25)]]);
  const dropped = scoreboardTotalsFit({ size: 'compact', fontScale: 3.1, halfWidth: 125, sides: noTie.sides, pairs: noTie.pairs });
  assert(dropped.texts.every((t) => t !== null && !t.includes('.')), `no near tie: whole dollars ${dropped.texts.join(' ')}`);
  // The capture knob is dev-only.
  assert(strip(SOURCES['lib/shell/captureQtyScale.ts']).includes('= __DEV__ ? process.env.EXPO_PUBLIC_CAPTURE_QTY_SCALE'));
});

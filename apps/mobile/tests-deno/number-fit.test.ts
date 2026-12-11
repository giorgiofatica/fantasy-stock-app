/**
 * NUMBER FIT (Giorgio, 2026-12-11, #call-number-fit, his pick "B"): nothing inside a box comes closer than 8pt to its edge,
 * measured from the letters; amounts in like boxes share ONE size; money never wraps and is never cut with "…"; the ladder
 * for an amount that does not fit is its own size, then 80% (never under 11pt), then the cents drop (rounded to the dollar);
 * cents are ALL or NONE within a group; a near tie keeps its cents. Pure: components/sp/logic/numberFit.ts.
 * Run: `cd apps/mobile/tests-deno && deno test .`
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import {
  FIT_FLOOR_PT, FIT_SHRINK, MONEY_EM, NUMBER_GAP, amountEm, amountWidth, faceOfFamily, faceOfWeight, fitAmounts, fitGroup, hidesLeader,
} from '../components/sp/logic/numberFit.ts';
import { formatMoney, wholeDollarMoney } from '../components/sp/logic/money.ts';

const M = (v: number) => formatMoney(v, { sign: 'always' });

Deno.test('the rule\'s constants: 8pt from the letters, 11pt floor, 80%', () => {
  assertEquals([NUMBER_GAP, FIT_FLOOR_PT, FIT_SHRINK], [8, 11, 0.8]);
});

Deno.test('advance widths: tabular, every digit one width, read from the Archivo faces', () => {
  for (const face of Object.keys(MONEY_EM) as (keyof typeof MONEY_EM)[]) {
    assert(MONEY_EM[face].digit > 0.55 && MONEY_EM[face].digit < 0.65, face);
    assert(Math.abs(amountEm('0123456789', face) - 10 * MONEY_EM[face].digit) < 1e-9);
  }
  // ExtraBold "−$12,793.32": minus .649, $ .579, five... digits 7: 1,2,7,9,3,3,2 = 7 digits, comma and point .318 each.
  assert(Math.abs(amountEm('−$12,793.32', 'ExtraBold') - (0.649 + 0.579 + 7 * 0.627 + 2 * 0.318)) < 1e-9);
  assertEquals(faceOfFamily('Archivo-ExtraBold'), 'ExtraBold');
  assertEquals(faceOfFamily('Archivo-Medium'), 'Medium');
  assertEquals(faceOfFamily('Something-Else'), 'ExtraBold');
  assertEquals(faceOfWeight('700', 'ExtraBold'), 'Bold');
  assertEquals(faceOfWeight(undefined, 'Medium'), 'Medium');
  assert(Math.abs(amountWidth('$1', 'Bold', 10, 0.5) - (0.556 * 10 + 0.598 * 10 + 1)) < 1e-9);
});

// ── the whole-dollar form ─────────────────────────────────────────────────────

Deno.test('whole dollars: the cents drop and the figure ROUNDS to the dollar, the sign kept', () => {
  assertEquals(wholeDollarMoney('−$12,793.32'), '−$12,793');
  assertEquals(wholeDollarMoney('−$12,793.52'), '−$12,794');
  assertEquals(wholeDollarMoney('+$1,128.50'), '+$1,129');
  assertEquals(wholeDollarMoney('+$1,128.49'), '+$1,128');
  assertEquals(wholeDollarMoney('+$999.50'), '+$1,000');
  assertEquals(wholeDollarMoney('$4,109.14'), '$4,109');
});

Deno.test('whole dollars: a sign never stands in front of zero; text that is not an amount is left alone', () => {
  assertEquals(wholeDollarMoney('−$0.30'), '$0');
  assertEquals(wholeDollarMoney('+$0.49'), '$0');
  assertEquals(wholeDollarMoney('—'), '—');
  assertEquals(wholeDollarMoney('+12.3%'), '+12.3%');
  assertEquals(wholeDollarMoney('+$1,128'), '+$1,128'); // already whole: idempotent
  assertEquals(wholeDollarMoney(wholeDollarMoney('−$12,793.32')), '−$12,793');
  // A gain pair keeps its percent: only the dollars round.
  assertEquals(wholeDollarMoney('+$1,128.50 (+12.34%)'), '+$1,129 (+12.34%)');
  assertEquals(wholeDollarMoney('−$12,793.32 (−4.10%)'), '−$12,793 (−4.10%)');
  assertEquals(wholeDollarMoney('$4,109.14x'), '$4,109.14x'); // an amount must end or be followed by a space
});

// ── the ladder (B) ────────────────────────────────────────────────────────────

const own = 12;
const bold = { face: 'Bold' as const, ownPt: own };

Deno.test('step 1: an amount that fits keeps its own size and its cents (never enlarged)', () => {
  const r = fitAmounts({ ...bold, texts: [M(-72.1)], room: 56 });
  assertEquals(r.step, 'own');
  assertEquals(r.fontPt, own);
  assertEquals(r.texts, [M(-72.1)]);
  // A roomy box never takes the amount past its own size.
  assertEquals(fitAmounts({ ...bold, texts: [M(5)], room: 400 }).fontPt, own);
});

Deno.test('season tile at 72 wide, 8 a side: "−$793.32" fits at 12pt with its cents; "−$12,793.32" becomes "−$12,793"', () => {
  const room = 72 - 2 * NUMBER_GAP;
  const a = fitAmounts({ ...bold, texts: [M(-793.32)], room });
  assertEquals([a.step, a.fontPt, a.texts], ['own', 12, [M(-793.32)]]);
  const b = fitAmounts({ ...bold, texts: [M(-12793.32)], room });
  assertEquals(b.texts, ['−$12,793']);
  assertEquals(b.step, 'dollars');
});

Deno.test('step 2: smaller, down to 80% (never under 11pt), before any cent drops', () => {
  // 20pt Bold "−$1,234.56" is 2.0% wider than a 100pt room allows at 20pt: it shrinks, and keeps its cents.
  const text = M(-1234.56);
  const w20 = amountWidth(text, 'Bold', 20);
  const r = fitAmounts({ face: 'Bold', ownPt: 20, texts: [text], room: w20 * 0.9 });
  assertEquals(r.step, 'shrunk');
  assertEquals(r.texts, [text]);
  assert(Math.abs(r.fontPt - 18) < 1e-9, `${r.fontPt}`);
  // Its width at the fitted size is the room, no more.
  assert(amountWidth(text, 'Bold', r.fontPt) <= w20 * 0.9 + 1e-9);
});

Deno.test('step 2 never goes under 11pt: at a 12pt own size the floor is 11 (not 80% = 9.6)', () => {
  const text = M(-793.32);
  const w = amountWidth(text, 'Bold', 12);
  // Just under 11/12 of its width: step 2 cannot reach it, so the cents drop.
  const r = fitAmounts({ face: 'Bold', ownPt: 12, texts: [text], room: w * (10.9 / 12) });
  assertEquals(r.step, 'dollars');
  assert(r.fontPt >= FIT_FLOOR_PT);
  // Just over it: shrinks to 11 or more with its cents.
  const ok = fitAmounts({ face: 'Bold', ownPt: 12, texts: [text], room: w * (11.2 / 12) });
  assertEquals(ok.step, 'shrunk');
  assertEquals(ok.texts, [text]);
  assert(ok.fontPt >= FIT_FLOOR_PT && ok.fontPt < 12);
});

Deno.test('step 3: past 80% the cents drop (rounded), and the whole-dollar form is fitted again at its own size when it fits', () => {
  const text = M(-12793.32);
  const wFull = amountWidth(text, 'ExtraBold', 28);
  const wDollar = amountWidth('−$12,793', 'ExtraBold', 28);
  // A room that takes the dollars at the full 28pt but not the cents at 80%.
  const room = (wDollar + wFull * 0.8) / 2;
  assert(room > wDollar && room < wFull * 0.8);
  const r = fitAmounts({ face: 'ExtraBold', ownPt: 28, texts: [text], room });
  assertEquals(r.step, 'dollars');
  assertEquals(r.texts, ['−$12,793']);
  assertEquals(r.fontPt, 28);
});

Deno.test('an amount never ends under 11pt, even when it cannot fit at all', () => {
  const r = fitAmounts({ face: 'ExtraBold', ownPt: 28, texts: [M(-12793.32)], room: 20 });
  assertEquals(r.fontPt, FIT_FLOOR_PT);
});

Deno.test('one size for the group: the widest amount sets it, for both', () => {
  const room = 120;
  const wide = M(-12793.32);
  const narrow = M(41.1);
  const group = fitAmounts({ face: 'ExtraBold', ownPt: 28, texts: [wide, narrow], room });
  const alone = fitAmounts({ face: 'ExtraBold', ownPt: 28, texts: [wide], room });
  assertEquals(group.fontPt, alone.fontPt);
  assert(group.fontPt < 28);
});

Deno.test('cents are ALL or NONE: if one amount drops them, the whole group does (the narrow one too)', () => {
  const room = 100;
  const r = fitAmounts({ face: 'ExtraBold', ownPt: 28, texts: [M(-12793.32), M(41.1)], room });
  assertEquals(r.step, 'dollars');
  assertEquals(r.texts, ['−$12,793', '+$41']);
  // The narrow one alone would have kept its cents.
  assertEquals(fitAmounts({ face: 'ExtraBold', ownPt: 28, texts: [M(41.1)], room }).texts, [M(41.1)]);
});

Deno.test('a near tie keeps its cents: dropping them would hide who leads, so BOTH keep them at the smaller size', () => {
  const a = M(-12128.1);
  const b = M(-12128.4);
  assertEquals(wholeDollarMoney(a), wholeDollarMoney(b));
  assert(hidesLeader([a, b], [wholeDollarMoney(a), wholeDollarMoney(b)]));
  const r = fitAmounts({ face: 'ExtraBold', ownPt: 28, texts: [a, b], room: 120, compare: true });
  assertEquals(r.texts, [a, b]);
  assertEquals(r.step, 'shrunk');
  assert(r.fontPt >= FIT_FLOOR_PT && r.fontPt < 28 * FIT_SHRINK, `${r.fontPt}`); // continues below 80%
  // Not a compared group (season tiles): the same two amounts DO drop.
  assertEquals(fitAmounts({ face: 'ExtraBold', ownPt: 28, texts: [a, b], room: 120 }).step, 'dollars');
});

Deno.test('a real tie, or totals that differ by a dollar or more, still drop together', () => {
  const same = fitAmounts({ face: 'ExtraBold', ownPt: 28, texts: [M(-12128.1), M(-12128.1)], room: 120, compare: true });
  assertEquals(same.step, 'dollars');
  const apart = fitAmounts({ face: 'ExtraBold', ownPt: 28, texts: [M(-12128.1), M(-12931.7)], room: 120, compare: true });
  assertEquals(apart.texts, ['−$12,128', '−$12,932']);
});

Deno.test('a percent (nothing to drop) only shrinks, to the floor', () => {
  const r = fitAmounts({ face: 'Medium', ownPt: 12, texts: ['+1,234.56%'], room: 30, dropCents: false });
  assertEquals(r.texts, ['+1,234.56%']);
  assertEquals(r.fontPt, FIT_FLOOR_PT);
});

Deno.test('not laid out yet (room null): full size, full text, never a guess', () => {
  const r = fitAmounts({ ...bold, texts: [M(-12793.32)], room: null });
  assertEquals([r.step, r.fontPt, r.texts], ['unmeasured', own, [M(-12793.32)]]);
  assertEquals(fitAmounts({ ...bold, texts: [M(-12793.32)], room: 0 }).step, 'unmeasured');
  assertEquals(fitAmounts({ ...bold, texts: [], room: 50 }).texts, []);
});

Deno.test('letter-spacing is in the width: a tracked amount shrinks sooner', () => {
  const text = M(-1234.56);
  const room = amountWidth(text, 'Medium', 44);
  assertEquals(fitAmounts({ face: 'Medium', ownPt: 44, texts: [text], room }).step, 'own');
  assert(fitAmounts({ face: 'Medium', ownPt: 44, texts: [text], room, letterSpacing: 2 }).fontPt < 44);
});

Deno.test('the fitted amount, at its size, is never wider than the room (every step, many widths)', () => {
  for (const v of [5, -41.1, 793.32, -12793.32, 112345.67, -1234567.89]) {
    for (const room of [40, 56, 90, 135, 200]) {
      for (const face of ['Bold', 'ExtraBold'] as const) {
        const r = fitAmounts({ face, ownPt: 16, texts: [M(v)], room });
        if (r.fontPt > FIT_FLOOR_PT) assert(amountWidth(r.texts[0], face, r.fontPt) <= room + 1e-9, `${v} ${room} ${face}`);
      }
    }
  }
});

Deno.test('a near tie that cannot fit at 11pt closes the inner gap (8 to 4pt) instead: still both cents, still one line, never under 11pt', () => {
  const pair = [M(-123456.3), M(-123456.1)]; // both round to -$123,456: dropping the cents would hide who leads
  const w11 = amountWidth(pair[0], 'ExtraBold', 11);
  // Room just under the 11pt width: without slack the pair would draw wider than its room.
  const room = w11 - 2;
  const noGive = fitAmounts({ texts: pair, room, ownPt: 28, face: 'ExtraBold', compare: true });
  assertEquals([noGive.fontPt, noGive.gapGivesWay], [FIT_FLOOR_PT, undefined]);
  const give = fitAmounts({ texts: pair, room, ownPt: 28, face: 'ExtraBold', compare: true, tieSlack: 4 });
  assertEquals(give.texts, pair, 'both keep their cents');
  assertEquals(give.gapGivesWay, true);
  assert(give.fontPt > FIT_FLOOR_PT + 0.1, 'the 4pt the gap gave buys a slightly larger size than the floor');
  assert(amountWidth(pair[0], 'ExtraBold', give.fontPt) <= room + 4 + 1e-6, 'it fits once the gap has given 4pt');
  // Room for the 11pt width: the gap does not move.
  const fits = fitAmounts({ texts: pair, room: w11 + 1, ownPt: 28, face: 'ExtraBold', compare: true, tieSlack: 4 });
  assertEquals(fits.gapGivesWay, undefined);
  // Not a near tie (the dollars differ): the cents drop, the gap never gives way.
  const far = fitAmounts({ texts: [M(-123456.3), M(-9876.1)], room, ownPt: 28, face: 'ExtraBold', compare: true, tieSlack: 4 });
  assertEquals(far.step, 'dollars');
  assertEquals(far.gapGivesWay, undefined);
});

// ── a COLUMN is the group, not a row (the Design Lead's ruling, 2026-12-11) ────────────────────────────────────────────────────────

Deno.test('fitGroup: nulls leave the group; ONE size and ONE cents choice for every slot, whatever its own width', () => {
  const texts = [M(213.6), null, M(90.45), M(12345.67)];
  const room = 150;
  const g = fitGroup({ texts, room, ownPt: 28, face: 'ExtraBold' });
  assertEquals(g.texts[1], null);
  // The widest amount sets it for everybody; the narrow ones are not left at their own, larger size.
  const alone = fitAmounts({ texts: [M(213.6)], room, ownPt: 28, face: 'ExtraBold' });
  assert(g.fontPt < alone.fontPt, 'a short amount shares the long one\'s size');
  // All or none: a short amount does not keep cents while the long one drops them.
  const forms = g.texts.filter((t): t is string => t !== null);
  assert(forms.every((t) => t.includes('.')) || forms.every((t) => !t.includes('.')), `mixed forms: ${forms.join(' ')}`);
  // Without the long one the short ones keep their cents at a bigger size.
  const small = fitGroup({ texts: [M(213.6), null, M(90.45)], room, ownPt: 28, face: 'ExtraBold' });
  assert(small.fontPt > g.fontPt && small.texts[0] === M(213.6));
});

Deno.test('fitGroup: only the listed pairs can hide a leader (a list of games compares a game\'s two totals, never one game\'s with another\'s)', () => {
  // Game 1: 12,345.31 vs 12,345.12 (a near tie). Game 2: 12,345.60 vs 99.00. Across games 12,345.12 and 12,345.60 round to the same dollar.
  const texts = [M(12345.31), M(12345.12), M(9000.6), M(99)];
  const pairs = [[0, 1], [2, 3]] as const;
  const g = fitGroup({ texts, room: 105, ownPt: 28, face: 'ExtraBold', compare: true, pairs });
  assertEquals(g.texts[0], M(12345.31), 'game 1 is a near tie: its cents stay, so the whole group keeps them');
  // Same list with NO near tie inside a game, but two different games that round alike: drops cents (nothing to hide).
  const across = fitGroup({ texts: [M(12345.31), M(99), M(12345.12), M(5)], room: 105, ownPt: 28, face: 'ExtraBold', compare: true, pairs });
  assert(across.texts.every((t) => t !== null && !t.includes('.')), `across games is no tie: ${across.texts.join(' ')}`);
  // hidesLeader with pairs looks only at them.
  assert(!hidesLeader(['$1.10', '$2.00', '$1.20', '$9.00'], ['$1', '$2', '$1', '$9'], [[0, 1], [2, 3]]));
  assert(hidesLeader(['$1.10', '$1.20', '$3.00', '$9.00'], ['$1', '$1', '$3', '$9'], [[0, 1], [2, 3]]));
});

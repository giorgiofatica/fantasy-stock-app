/**
 * The Design Lead's follow-up 1 (2026-12-22, the waiting-stock gate, largest text): in the STACKED half an unknown week's "–" sat at
 * the half's foot (AX5 still: company to dash 160 px at 3x, company to a figure 92 px). The half is a column, the row stretches both
 * halves to the taller one (the figures half, with its percent line), and the name grew DOWN into the space the missing percent left.
 * Now, stacked: the name keeps its height (the "–" takes the dollar line, at the same gap a figure gets), the "–" is drawn at the
 * column's one size (the gain's), and the percent's line is held empty (space only) so nothing jumps when the price arrives.
 * Side by side: exactly as before. Nothing new is spoken.
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { rosterHalfLabel, rosterHalfShow, rosterHalfSlots, WEEK_UNKNOWN } from '../components/sp/logic/gameNight.ts';
import { SOURCES } from './sourceManifest.generated.ts';

const strip = (src: string) => src.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*|\{\/\*)/.test(l)).join('\n');
const h = { ticker: 'AAPL', company: 'Apple' };
const unknown = rosterHalfShow({ ...h, weekGain: null, weekPct: null });
const figures = rosterHalfShow({ ...h, weekGain: 62.4, weekPct: 6.05 });
const none = rosterHalfShow({ ...h, weekGain: 62.4, weekPct: 6.05, figures: false });

Deno.test('stacked, an unknown week: the "–" on the dollar line (the name does not grow), at the column\'s size, the percent line held', () => {
  assertEquals(unknown, { kind: 'unknown', text: WEEK_UNKNOWN });
  assertEquals(rosterHalfSlots(unknown, true), { nameGrows: false, holdPctLine: true, groupSized: true });
});

Deno.test('stacked figures: right under the name too, at the column size, with their own percent line (nothing held)', () => {
  assertEquals(rosterHalfSlots(figures, true), { nameGrows: false, holdPctLine: false, groupSized: true });
  assertEquals(rosterHalfSlots(none, true), { nameGrows: false, holdPctLine: false, groupSized: false }, 'a withheld final: the stock alone');
});

Deno.test('side by side: exactly as before (the name grows across; the "–" keeps its own size; no held line)', () => {
  assertEquals(rosterHalfSlots(unknown, false), { nameGrows: true, holdPctLine: false, groupSized: false });
  assertEquals(rosterHalfSlots(figures, false), { nameGrows: true, holdPctLine: false, groupSized: true });
  assertEquals(rosterHalfSlots(none, false), { nameGrows: true, holdPctLine: false, groupSized: false });
});

Deno.test('RosterRow draws by rosterHalfSlots: the stacked name stops growing, the "–" takes the column size, the held line is space only', () => {
  const row = strip(SOURCES['components/sp/gn/RosterRow.tsx']);
  assert(row.includes('const slots = rosterHalfSlots(show, stacked);'));
  assert(row.includes('<View style={[styles.name, slots.nameGrows ? null : styles.nameStacked, mirror ? styles.alignEnd : null]}>'));
  assert(row.includes('nameStacked: {\n    flexGrow: 0,\n  },'), 'stacked, the name keeps its own height');
  assert(row.includes('const gainFit = column && slots.groupSized') && row.includes('const pctFit = column && slots.groupSized'));
  assert(row.includes(') : slots.holdPctLine ? (\n        <View testID="roster-pct-held" style={{ height: pctLine }} />\n      ) : null}'), 'a bare View: no text, no label');
  // The held line is the percent's own line height (the figures' percent uses the same pctLine).
  assert(row.includes("style={[styles.pct, { fontSize: pctFit.fontPt, lineHeight: pctLine }]}"));
  // Side by side unchanged: the row's own layout, and the side-by-side num box.
  assert(row.includes('const layout = stacked ? styles.contentStacked : styles.content;'));
  assert(row.includes('stacked ? [styles.numStacked, mirror ? styles.alignEnd : styles.alignStart] : [styles.num, mirror ? null : styles.alignEnd]'));
});

Deno.test('VoiceOver: nothing new — the "–" and the held line are unspoken (the half says whose, ticker, company)', () => {
  assertEquals(rosterHalfLabel('Yours', { ...h, weekGain: null, weekPct: null }), 'Yours, AAPL, Apple');
  const row = SOURCES['components/sp/gn/RosterRow.tsx'];
  const held = row.slice(row.indexOf('slots.holdPctLine ?'), row.indexOf(') : null}', row.indexOf('slots.holdPctLine ?')));
  assert(!/accessib|<Text/.test(held), 'the held line is neither text nor an accessibility element');
});

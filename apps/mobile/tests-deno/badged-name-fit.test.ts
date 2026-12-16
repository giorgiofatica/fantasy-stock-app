// A name beside a W / L / T badge is sized by the app (iOS's shrink-to-fit is off there). DL gate P2, 2026-12-12: a flat 10% margin put
// 76 of the app's own gamertags on two lines beside a W. The widths are now the face's own.
import { assert, assertEquals } from 'jsr:@std/assert';
import { nameFit, nameRoom, resultBadgeWidth, HALF_PAD } from '../components/sp/logic/scoreboardFit.ts';
import { heavyNameWidth } from '../components/sp/logic/nameWidth.ts';
import { ADJECTIVES, ANIMALS } from '../lib/shell/gamertag.ts';

const HALF = 181;
const tags = ADJECTIVES.flatMap((a) => ANIMALS.map((b) => `${a}${b}997`));

Deno.test('the widths are Archivo Bold\'s own advances; an unknown letter counts wide', () => {
  // unitsPerEm advances read from assets/fonts/archivo/Archivo-Bold.ttf.
  assertEquals([heavyNameWidth('W', 1000), heavyNameWidth('M', 1000), heavyNameWidth('i', 1000), heavyNameWidth('0', 1000), heavyNameWidth('.', 1000)].map(Math.round), [964, 872, 267, 595, 307]);
  assertEquals(heavyNameWidth('é', 100), heavyNameWidth('e', 100));
  assertEquals(heavyNameWidth('日', 100), 100);
});

Deno.test('beside a badge, the app\'s own gamertags stay on one line', () => {
  for (const [scale, most] of [[1, 2], [1.3, 8]] as const) {
    const room = nameRoom(HALF, resultBadgeWidth('W', scale));
    const split = tags.filter((t) => nameFit(t, 15 * scale, room, heavyNameWidth).twoLines);
    assert(split.length <= most, `${split.length} of ${tags.length} split at ${scale}: ${split.slice(0, 3)}`);
  }
});

Deno.test('and no name is ever wider than what is left beside the badge', () => {
  for (const scale of [1, 1.3]) {
    const badge = resultBadgeWidth('W', scale);
    const left = HALF - 2 * HALF_PAD - badge - 8;
    const room = nameRoom(HALF, badge);
    for (const t of [...tags.filter((_, i) => i % 7 === 0), 'WWWWWWWWWW', 'MAMMOTHWOMBATWARLORD', 'WWWWWWWWWWWWWWWWWWWW']) {
      const fit = nameFit(t, 15 * scale, room, heavyNameWidth);
      const lines = fit.twoLines ? [t.slice(0, Math.ceil(t.length / 2)), t.slice(Math.ceil(t.length / 2))] : [t];
      for (const l of lines) assert(heavyNameWidth(l, fit.fontPt) <= left, `${l} at ${fit.fontPt} is ${heavyNameWidth(l, fit.fontPt)} in ${left}`);
    }
  }
});

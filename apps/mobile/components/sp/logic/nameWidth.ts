// A name's drawn width in the face names are set in, for the one place the app sizes a name with no shrink-to-fit behind it: beside
// a W / L / T badge (Scoreboard). gameNight.estimateNameWidth's round numbers run up to a sixth wide on lower case, which put ordinary
// gamertags on two lines there. Pure, for tests-deno.

/** Archivo Bold's advances for U+0020 to U+007E, in thousandths of an em (read from assets/fonts/archivo/Archivo-Bold.ttf). Bold is
 * the heaviest a name is drawn (yours, 700). Kerning, which mostly tightens, is left out. */
const ADVANCE = [
  196, 301, 456, 600, 556, 973, 764, 253, 364, 364, 407, 641, 307, 333, 307, 300,
  595, 596, 596, 596, 597, 595, 596, 596, 596, 595, 335, 335, 641, 641, 641, 613,
  1001, 724, 722, 733, 739, 683, 622, 802, 754, 301, 603, 725, 591, 872, 754, 793,
  681, 793, 730, 679, 641, 748, 694, 964, 706, 699, 653, 350, 300, 350, 641, 518,
  228, 580, 608, 573, 608, 584, 325, 607, 602, 267, 264, 570, 267, 891, 602, 613,
  608, 608, 380, 556, 342, 601, 547, 798, 572, 547, 519, 393, 253, 393, 641,
];

/** The width of `name` at `fontPt`. An accented letter counts as its base; anything else outside the table counts a whole em. */
export function heavyNameWidth(name: string, fontPt: number): number {
  let units = 0;
  for (const ch of name.normalize('NFD').replace(/\p{M}/gu, '')) units += ADVANCE[ch.charCodeAt(0) - 32] ?? 1000;
  return (units / 1000) * fontPt;
}

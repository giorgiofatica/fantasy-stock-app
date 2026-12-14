/**
 * The pre-draft Home's Members card at XXXL. It has no header and no "+N" disc since
 * 2026-12-12 (both clipped there once, DL P2 2026-10-19): a crest or a dashed circle per
 * seat, in a row that wraps, and one line that wraps too. Source pins; the layout needs a
 * device.
 * Run: `cd apps/mobile/tests-deno && deno test --allow-read .`
 */
import { assert } from 'jsr:@std/assert';
import { SOURCES } from './sourceManifest.generated.ts';

/** Source without comments, so a pin never passes on a comment that names the thing. */
function code(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"])\/\/.*$/gm, '$1');
}
const card = code(SOURCES['components/home/PreDraftCard.tsx']);

/** The body of one `name: { ... }` entry of the card's StyleSheet. */
function style(name: string): string {
  const at = card.indexOf(`  ${name}: {`);
  assert(at >= 0, `a ${name} style`);
  return card.slice(at, card.indexOf('\n  },', at));
}

Deno.test('the seats wrap onto a second row instead of running off the card', () => {
  assert(/flexWrap: 'wrap'/.test(style('membersRow')));
});

Deno.test('an open seat is a dashed circle with no text in it, so nothing in it can clip', () => {
  const seat = style('openSeat');
  assert(/borderStyle: 'dashed'/.test(seat) && /borderWidth: 1\.5/.test(seat));
  assert(/width: AVATAR/.test(seat) && /height: AVATAR/.test(seat) && /borderRadius: AVATAR \/ 2/.test(seat));
  assert(card.includes('<View style={[styles.openSeat, { borderColor: colors.borderStrong }]} />'));
});

Deno.test('the line under the seats is never truncated or shrunk', () => {
  const at = card.indexOf('{membersPlan.line ? (');
  assert(at > 0);
  assert(!/numberOfLines|adjustsFontSizeToFit/.test(card.slice(at, card.indexOf('{codeRow.row ?', at))));
});

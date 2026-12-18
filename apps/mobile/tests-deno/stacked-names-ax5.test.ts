/**
 * Stacked manager names at AX5 (STATUS item 57, Design Lead P3 of 2026-12-03): a name on its own line (Home's stacked
 * excerpt, League's stacked standings) got the queue rows' treatment: keepName (a short name moves whole, never
 * "Roberto / B.") and the same 1.3x size cap (ORDER_NAME_CAP). Source guard on both render sites.
 * Run: `cd apps/mobile/tests-deno && deno test .`
 */
import { assert } from 'jsr:@std/assert';
import { SOURCES } from './sourceManifest.generated.ts';

const src = SOURCES['components/sp/gn/ManagerRow.tsx'];

function branch(marker: string): string {
  const i = src.indexOf(marker);
  assert(i >= 0, `marker not found: ${marker}`);
  return src.slice(i, src.indexOf('</View>', i));
}

Deno.test('Home excerpt stacked name: keepName + ORDER_NAME_CAP', () => {
  const b = branch("Home's excerpt at large text");
  assert(b.includes('keepName(name)'), 'keepName missing');
  assert(b.includes('maxFontSizeMultiplier={ORDER_NAME_CAP}'), 'cap missing');
});

Deno.test('League stacked name: keepName, cap never above ORDER_NAME_CAP', () => {
  const b = branch('League at large text (the open P2)');
  assert(b.includes('keepName(name)'), 'keepName missing');
  assert(b.includes('Math.min(textCap ?? ORDER_NAME_CAP, ORDER_NAME_CAP)'), 'cap missing');
});

Deno.test('Home excerpt stacked record takes the same cap: no line of the row is larger than its gain (Design Lead gate, 2026-12-17)', () => {
  const b = branch("Home's excerpt at large text");
  assert(
    b.includes('<Text variant="callout" tone="secondary" maxFontSizeMultiplier={ORDER_NAME_CAP} style={styles.record}>{record}</Text>'),
    'the record is capped like the name and the gain (score.sm is 1.3)',
  );
});

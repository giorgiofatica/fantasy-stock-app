/**
 * Copilot's final review of PR #730: (1) the global "clip" on the number variants (components/sp/Text.tsx) meant the Portfolio's two
 * plain hero values, still on adjustsFontSizeToFit with a 0.7 floor, could silently lose trailing digits; no sp <Text> number variant may
 * rely on adjustsFontSizeToFit now. (2) "Cash from sales" shares a wrapping row with its label: the amount keeps the whole row as its room
 * because an amount that does not fit beside the label wraps whole onto its own line. (3) VoiceOver must say a cut "leads by" line ONCE.
 * Run: `cd apps/mobile/tests-deno && deno test .`
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { amountWidth, faceOfFamily, fitAmounts, ownSize } from '../components/sp/logic/numberFit.ts';
import { type as TYPE } from '../constants/tokens/type.ts';
import { SOURCES } from './sourceManifest.generated.ts';

const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');
const src = (p: string) => strip(SOURCES[p]);

Deno.test('no sp <Text> number variant relies on adjustsFontSizeToFit (the number variants clip, so a shrink floor would lose digits)', () => {
  const NUMBER = /<Text\b[^>]*\bvariant="(hero|money|score\.(?:xl|lg|md|sm))"[^>]*>/g;
  const offenders: string[] = [];
  for (const [file, text] of Object.entries(SOURCES)) {
    if (!/\.(tsx)$/.test(file) || file.includes('__tests__')) continue;
    for (const m of strip(text).match(NUMBER) ?? []) if (m.includes('adjustsFontSizeToFit')) offenders.push(`${file}: ${m.slice(0, 90)}`);
  }
  assertEquals(offenders, []);
});

Deno.test('the Portfolio hero values (final season, a player\'s) go through the ladder: one explicit size, font scaling off, the room measured', () => {
  const hero = src('components/money/FittedHeroValue.tsx');
  assert(hero.includes("useAmountFit({ variant: 'money', texts: [text] })") && hero.includes('{...fit.textProps} style={fit.textStyle}') && hero.includes('onLayout={fit.onLayout}'));
  assert(!hero.includes('adjustsFontSizeToFit'));
  for (const f of ['components/money/PortfolioScreen.tsx', 'components/money/PlayerPortfolioScreen.tsx']) {
    const s = src(f);
    assert(s.includes('<FittedHeroValue text={v.valueText}'), `${f} draws its value through FittedHeroValue`);
    assert(!/variant="money"[^>]*adjustsFontSizeToFit/.test(s), `${f}: no shrink-to-fit on the money value`);
  }
  // Behaviour at AX5 in a 350pt text column: own size while it fits, then 80% (never less), then whole dollars; every digit kept.
  const t = TYPE.money;
  const face = faceOfFamily(t.fontFamily);
  const own = ownSize(t.fontSize, 3.1, t.maxScale ?? 1);
  const at = (text: string) => fitAmounts({ texts: [text], room: 350, ownPt: own, face, letterSpacing: t.letterSpacing });
  assertEquals(at('$1,233,153.00').texts[0], '$1,233,153.00');
  const nine = at('$123,456,789.00');
  assertEquals(nine.step, 'shrunk');
  assert(nine.fontPt >= own * 0.8 - 0.01, 'never below 80% before the cents go');
  const twelve = at('$12,345,678,901.00');
  assertEquals(twelve.texts[0], '$12,345,678,901', 'all digits, the cents dropped');
  assert(amountWidth(twelve.texts[0], face, twelve.fontPt, t.letterSpacing) <= 350);
});

Deno.test('Cash from sales: the amount\'s room is its row (a wrapping row: an amount too wide beside the label drops to its own line, never clipped)', () => {
  const s = src('components/money/PortfolioScreen.tsx');
  assert(s.includes("factRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between'"), 'the row wraps');
  assert(s.includes("useAmountFit({ variant: 'score.sm', texts: [valueText], weight: '700', maxScale: ROW_TEXT_MAX_SCALE })") && s.includes('onLayout={fit.onLayout}'));
});

Deno.test('VoiceOver says a cut "leads by" line ONCE: only the first half carries spokenLine', () => {
  const sb = src('components/sp/gn/Scoreboard.tsx');
  const halves = sb.match(/<Half\b[^>]*\/>/g) ?? [];
  assertEquals(halves.length, 2);
  assertEquals(halves.filter((h) => h.includes('spokenLine={spokenLine}')).length, 1, 'exactly one half says the line');
  assert(halves[0]!.includes('spokenLine={spokenLine}') && halves[0]!.includes('team={you}'), 'the first (you) half');
  assert(!halves[1]!.includes('spokenLine'), 'the opponent half never repeats it');
});

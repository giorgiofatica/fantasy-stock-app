// Portfolio without the small lines (Giorgio, 2026-12-12, "yes"; board #call-lean-portfolio). Two screens stay as they are:
// a finished season's Portfolio and a leaguemate's team.
import { assert } from 'jsr:@std/assert';
import { SOURCES } from './sourceManifest.generated.ts';

const own = SOURCES['components/money/PortfolioScreen.tsx'];
const team = SOURCES['components/money/PlayerPortfolioScreen.tsx'];

Deno.test('live Portfolio: the value stands alone (VoiceOver keeps its label), and Holdings has no heading row', () => {
  assert(own.includes(`            {over ? (
              <View style={styles.captionRow}>
                <Text variant="caption" tone="secondary" maxFontSizeMultiplier={HERO_LINE_MAX_SCALE}>{v.valueLabel}</Text>
                <PhaseChip phase="season_complete" label="Final" />
              </View>
            ) : null}`), 'the label and the chip are the finished season\'s only');
  assert(own.includes('accessibilityRole="header" accessibilityLabel={`${v.valueLabel}, ${v.valueText}`}'));
  assert(/\{over \? \(\s*<View style=\{styles\.listHead\}>\s*<Text variant="headline"[^>]*>\{COPY\.holdingsHeading\}<\/Text>/.test(own));
  assert(!own.includes('Value · today') && !own.includes('perSlot'));
  assert(!SOURCES['lib/money/moneyCopy.ts'].includes('per slot at the draft'), 'the dead copy goes with it');
});

Deno.test('a finished season and a team view keep their label, "Holdings" and value column', () => {
  assert(own.includes("{v.rows.length ? <Text variant=\"caption\" tone=\"secondary\" maxFontSizeMultiplier={ROW_TEXT_MAX_SCALE}>Value</Text> : null}"));
  assert(team.includes('{v.valueLabel}</Text>') && team.includes('{COPY.holdingsHeading}</Text>'));
  assert(team.includes("{finished ? 'Value' : 'Value · today'}"));
});

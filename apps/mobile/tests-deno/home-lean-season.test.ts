/**
 * Home without the small lines, after the season (Giorgio, 2026-12-12; boards
 * #call-lean-home-more and -last): the season-over card is a headline and Home's own gain
 * line, the next-season cards lose their tags, and VoiceOver keeps what the screen drops.
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { seasonCompleteHead } from '../lib/home/seasonComplete.ts';
import { waitingHeadline } from '../lib/game/renewal.ts';
import { SOURCES } from './sourceManifest.generated.ts';

const card = SOURCES['components/home/SeasonCompleteCard.tsx'];
const index = SOURCES['app/(tabs)/index.tsx'];

Deno.test('the headline is Champion or your place; "Season complete" is spoken only', () => {
  assertEquals(seasonCompleteHead({ champion: true, place: 1, detail: 'You won League B' }), {
    headline: 'Champion', spoken: 'Season complete. Champion. You won League B.',
  });
  assertEquals(seasonCompleteHead({ champion: false, place: 2, detail: 'League B · 8–3' }), {
    headline: '2nd place', spoken: 'Season complete. 2nd place. League B · 8–3.',
  });
});

Deno.test('no proved place: "Season complete" IS the headline, and it is not said twice', () => {
  assertEquals(seasonCompleteHead({ champion: false, place: null, detail: 'League B · 8–3' }), {
    headline: 'Season complete', spoken: 'Season complete. League B · 8–3.',
  });
});

Deno.test('the season-over card: no tiles, the season gain as Home\'s gain line, then the final standings', () => {
  for (const gone of ['tilesGrid', 'BEST_WEEK_TILE_TITLE', 'PLAYOFFS_TILE_TITLE', 'coreCompleteTiles', 'seasonTilesFit']) {
    assert(!card.includes(gone), `${gone} is still on the card`);
  }
  assert(card.includes('{HERO_SEASON_GAIN_LABEL_GLUED}'));
  assert(card.indexOf('{HERO_SEASON_GAIN_LABEL_GLUED}') < card.indexOf('<ListRow title={SEE_FINAL_STANDINGS}'));
});

Deno.test('Run it back is the button alone, and VoiceOver still says which season', () => {
  const run = SOURCES['components/home/RunItBackCard.tsx'];
  assert(!run.includes('<Card') && !run.includes('<Text'));
  assert(run.includes('accessibilityLabel="Season 2. Run it back"'));
});

Deno.test('the ask on Home: no "Season 2" tag, no "You\'re out" chip; the League tab\'s is unchanged', () => {
  assert(/<HomeRenewalAsk\s+lean\s/.test(index));
  assert(!/<HomeRenewalAsk\s+lean/.test(SOURCES['app/(tabs)/league.tsx']));
  const ask = SOURCES['components/game/RenewalAsk.tsx'];
  assert(ask.includes('{lean ? null : ('), 'the tag and the chip are one block, left out on Home');
});

Deno.test('who is still to answer is the headline, in the app\'s own words past two names', () => {
  assertEquals(waitingHeadline(['BraveLynx31']), 'Waiting on BraveLynx31');
  assertEquals(waitingHeadline(['Andrea P.', 'Sam']), 'Waiting on Andrea P., Sam');
  // More than two: the app's own line, names and all. The build note's "Waiting on 3 managers" is not approved (2026-12-12).
  assertEquals(waitingHeadline(['a', 'b', 'c']), 'Waiting on a, b, c.');
  assertEquals(waitingHeadline(['a', 'b', 'Sam P.']), 'Waiting on a, b, Sam P.');
  assertEquals(waitingHeadline([]), null);
});

Deno.test('the counts card: no tag and no counts line on screen; with no one left to answer, no card', () => {
  const counts = SOURCES['components/home/RenewalCountsCard.tsx'];
  assert(!counts.includes('variant="tag"') && !counts.includes('{countsLine(r.counts)}</Text>'));
  assert(counts.includes('if (headline === null) return null;'));
  assert(counts.includes('countsLine(r.counts)'), 'VoiceOver keeps the counts');
});

Deno.test('the season-over gain divides by the season\'s stake, and shows dollars alone when there is none', () => {
  const home = SOURCES['app/(tabs)/index.tsx'];
  assert(home.includes('seasonGainPct={viewModel.stake > 0 ? seasonGain([gain], null, viewModel.stake).pct : null}'));
  const card = SOURCES['components/home/SeasonCompleteCard.tsx'];
  assert(card.includes("const gainText = seasonGainPct === null ? formatMoney(seasonGain, { sign: 'always' }) : formatGainPair(seasonGain, seasonGainPct).text;"));
});

Deno.test('this week\'s "Bye" is the one thing that says it: 17 heavy in the text ink, up to 2x (DL gate P2)', () => {
  const strip = SOURCES['components/home/YourSeason.tsx'];
  assert(strip.includes("else if (tile.middle === 'bye') middle = <Text variant=\"headline\" style={styles.thisBye} maxFontSizeMultiplier={GLYPH_MAX_SCALE} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={SCORE_MIN_FONT_SCALE}>{SEASON_TILE_BYE}</Text>;"));
  assert(/thisBye: \{\s*fontWeight: '800',\s*textAlign: 'center',\s*\},/.test(strip));
  // Other weeks' byes stay the grey caption.
  assert(strip.includes('middle = <Text variant="caption" tone="secondary" style={styles.word} maxFontSizeMultiplier={GLYPH_MAX_SCALE} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={SCORE_MIN_FONT_SCALE}>{SEASON_TILE_BYE}</Text>;'));
  // The empty bottom line stops where the real words do, so the middle sits level across the row.
  assert(strip.includes("<Text variant=\"caption\" style={styles.spacer} maxFontSizeMultiplier={LABEL_MAX_SCALE}>{' '}</Text>"));
});

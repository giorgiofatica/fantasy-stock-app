/**
 * The top bar's "i" and the manager's mark (Giorgio, 2026-12-01, "info C"; the Planner's reading: the league on the left and the
 * mark on the right stay in the same place on every tab, whether the "i" is there or not).
 *
 * Two layers, no layout engine: (1) the numbers in lib/shell/shellBarLayout.ts summed by hand at the narrow, common and wide phone
 * widths, and (2) a check that ShellHeader is built from those numbers the way the sum assumes (the pill shrinks, the trailing
 * cluster never does, the mark is the cluster's LAST child), and that all five tabs draw the same bar.
 *
 *   deno test apps/mobile/tests-deno/shell-bar-mark.test.ts --allow-read
 */
import { assert, assertEquals, assertFalse } from 'jsr:@std/assert';
import {
  BAR_GAP,
  BAR_SIDE_PADDING,
  INFO_HIT_SLOP,
  INFO_SIZE,
  MARK_SIZE,
  TRAILING_GAP,
  infoLeft,
  markLeft,
  pillRoom,
  trailingWidth,
} from '../lib/shell/shellBarLayout.ts';
import { SOURCES } from './sourceManifest.generated.ts';

function code(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"])\/\/.*$/gm, '$1');
}

const WIDTHS = [375, 393, 402, 430, 440];

Deno.test('the numbers: 16 pt sides, a 12 pt gap, a 36 pt mark, a 36 pt "i" with a 4 pt slop (the 44 pt target), 8 pt between', () => {
  assertEquals([BAR_SIDE_PADDING, BAR_GAP, MARK_SIZE, INFO_SIZE, INFO_HIT_SLOP, TRAILING_GAP], [16, 12, 36, 36, 4, 8]);
  assertEquals(INFO_SIZE + INFO_HIT_SLOP * 2, 44, 'the "i" is a 44 pt target');
  assert(INFO_SIZE <= MARK_SIZE, 'the "i" is no taller than the mark, so the bar is the same height with or without it');
});

Deno.test('the mark is in EXACTLY the same place with or without the "i", at every phone width (hand-computed)', () => {
  // width - 16 (side) - 36 (mark): 375 -> 323, 393 -> 341, 402 -> 350, 430 -> 378, 440 -> 388.
  const expected: Record<number, number> = { 375: 323, 393: 341, 402: 350, 430: 378, 440: 388 };
  for (const w of WIDTHS) {
    assertEquals(markLeft(w, false), expected[w], `no "i" at ${w}`);
    assertEquals(markLeft(w, true), expected[w], `with the "i" at ${w}`);
    assertEquals(markLeft(w, true), markLeft(w, false));
    // The mark ends the row at the same right padding on every tab.
    assertEquals(w - (markLeft(w, true) + MARK_SIZE), BAR_SIDE_PADDING);
  }
});

Deno.test('the draft starts and ends: the "i" appears and disappears and the mark does not move, nor does the bar change height', () => {
  // The League tab has no "i" while there is no draft; the draft room brings one in; when the draft ends the room goes and so does the "i".
  const states = [false, true, false, true, false]; // no draft, draft starts, draft ends, a second league drafts, ends
  for (const w of WIDTHS) {
    const marks = states.map((hasInfo) => markLeft(w, hasInfo));
    assertEquals(new Set(marks).size, 1, `the mark stays put at ${w}`);
  }
  assert(INFO_SIZE <= MARK_SIZE, 'the bar is as tall with the "i" as without: nothing below the bar shifts when it comes or goes');
  // Both League states draw the SAME header with the same props apart from `info`, and the mark is not keyed on it.
  const league = code(SOURCES['app/(tabs)/league.tsx']);
  const room = league.slice(league.indexOf('function LeagueDraftRoom'), league.indexOf('function LeagueLobby'));
  const withI = room.match(/<ShellHeader\b[^>]*\/>/)![0];
  assertEquals(withI.replace(/\s*info=\{walkthrough\.info\}/, ''), '<ShellHeader title="League" showAvatar />', 'the draft room\'s bar is the League bar plus `info`');
  assert(!/key=\{[^}]*info/.test(code(SOURCES['components/shell/ShellHeader.tsx'])), 'no key on the info that would remount the mark');
});

Deno.test('the lobby\'s bar is the League bar plus the same "i": lobby to live room, the mark does not move', () => {
  const league = code(SOURCES['app/(tabs)/league.tsx']);
  const lobby = league.slice(league.indexOf('function LeagueLobby'), league.indexOf('const styles = StyleSheet.create'));
  const bar = lobby.match(/<ShellHeader\b[^>]*\/>/)![0];
  assertEquals(bar, '<ShellHeader title="League" showAvatar info={walkthrough.info} />', 'the lobby draws the same bar as the live room');
  // Lobby (i), live room (i), the draft ending (no i): the mark is in the same place in every state.
  for (const w of WIDTHS) assertEquals(new Set([true, true, false].map((i) => markLeft(w, i))).size, 1);
});

Deno.test('the "i" sits just left of the mark and costs the league pill exactly its own width plus the gap, nothing else', () => {
  assertEquals(infoLeft(375, false), null);
  assertEquals(infoLeft(375, true), 279, '323 - 8 - 36');
  for (const w of WIDTHS) {
    assertEquals(infoLeft(w, true)! + INFO_SIZE + TRAILING_GAP, markLeft(w, true), 'the "i" is right beside the mark');
    assertEquals(pillRoom(w, false) - pillRoom(w, true), INFO_SIZE + TRAILING_GAP, 'the pill gives up 44 pt');
    assertEquals(trailingWidth(false), MARK_SIZE);
    assertEquals(trailingWidth(true), INFO_SIZE + TRAILING_GAP + MARK_SIZE);
  }
  // On the narrowest phone the league pill still has room for a name: 375 - 32 - 12 - 80 = 251.
  assertEquals(pillRoom(375, true), 251);
  assertEquals(pillRoom(375, false), 295);
});

Deno.test('ShellHeader is built the way the sum assumes: the pill shrinks, the cluster never does, the mark is last', () => {
  const src = code(SOURCES['components/shell/ShellHeader.tsx']);
  // Built from the shared numbers, not private ones.
  for (const name of ['BAR_GAP', 'BAR_SIDE_PADDING', 'INFO_HIT_SLOP', 'INFO_SIZE', 'MARK_SIZE', 'TRAILING_GAP']) assert(src.includes(name), name);
  // The trailing cluster never shrinks; the avatar's size is the mark's, with or without the "i".
  assert(/trailing:\s*\{[^}]*flexShrink:\s*0/.test(src), 'the cluster does not shrink');
  // The mark wears the manager's crest (crest app, #686); its size is still the mark's.
  assert(src.includes('<Avatar name={displayName} crest={mine.worn} size={MARK_SIZE} />'), 'the mark is always the same size, crest and all');
  // The mark is the cluster's LAST child, after the "i".
  const cluster = src.slice(src.indexOf('<View style={styles.trailing}>'));
  assert(cluster.indexOf('testID="header-info"') > -1 && cluster.indexOf('testID="header-info"') < cluster.indexOf('accessibilityLabel="Profile"'), 'the "i" comes before the mark');
  assertEquals((cluster.match(/accessibilityLabel="Profile"/g) ?? []).length, 1, 'one mark, never conditional on the "i"');
  // The "i" is conditional; the mark is conditional only on showAvatar.
  assert(src.includes(") : info ? ("), 'the "i" is conditional (after the reserved place)');
  assert(src.includes('{showAvatar ? ('));
  assertFalse(/info\s*&&\s*showAvatar|showAvatar\s*&&\s*info/.test(src));
  // The league pill (or the title) is the thing that gives: the row spreads its two sides, the pill takes flexShrink.
  assert(/justifyContent:\s*'space-between'/.test(src));
  assert(/maxWidth:\s*260[\s\S]*?flexShrink:\s*1/.test(code(SOURCES['components/shell/LeaguePill.tsx'])) || code(SOURCES['components/shell/LeaguePill.tsx']).includes('flexShrink: 1'), 'the pill shrinks');
  // The "i": the same glyph and size as every other "i", and "About {Screen}" to VoiceOver.
  assert(src.includes('<Icon name="info" size="headline" tone="text2" />'));
  assert(src.includes('accessibilityLabel={aboutLabel(info.title)}'));
  assert(src.includes('hitSlop={INFO_HIT_SLOP}'));
});

Deno.test('the draft room\'s "i" is the same control as the tabs\': the shared bar, the same glyph and size', () => {
  const infoPopup = code(SOURCES['components/game/InfoPopup.tsx']);
  const header = code(SOURCES['components/shell/ShellHeader.tsx']);
  // InfoButton (Create league) and the bar's "i" draw the same glyph at the same size and tone.
  assert(infoPopup.includes('<Icon name="info" size="headline" tone="text2" />'));
  assert(header.includes('<Icon name="info" size="headline" tone="text2" />'));
  // The draft room's header is the SAME ShellHeader as the tabs' (League), with the "i" passed in.
  const league = code(SOURCES['app/(tabs)/league.tsx']);
  const room = league.slice(league.indexOf('function LeagueDraftRoom'), league.indexOf('function LeagueLobby'));
  assert(/<ShellHeader title="League" showAvatar info=\{walkthrough\.info\} \/>/.test(room));
});

Deno.test('all five tabs draw the same bar: league pill left, the mark right (showAvatar on every one)', () => {
  const tabs: Record<string, string> = {
    Home: 'app/(tabs)/index.tsx',
    Matchup: 'app/(tabs)/matchup.tsx',
    League: 'app/(tabs)/league.tsx',
    Portfolio: 'components/money/PortfolioScreen.tsx',
    Stocks: 'components/stocks/StocksScreen.tsx',
  };
  for (const [name, path] of Object.entries(tabs)) {
    const uses = code(SOURCES[path]).match(/<ShellHeader\b[^>]*\/>/g) ?? [];
    assert(uses.length >= 1, `${name} draws the bar`);
    for (const u of uses) assert(/\bshowAvatar\b/.test(u), `${name}: ${u} shows the mark`);
  }
  // No tab draws its own mark or its own "i": the bar is the one place.
  for (const path of Object.values(tabs)) {
    assertFalse(/testID="header-info"/.test(code(SOURCES[path])), `${path} draws a bar of its own`);
  }
});

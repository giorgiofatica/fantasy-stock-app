/**
 * The lean screens cut small lines only where Giorgio approved a board (2026-12-12). The draft lobby, Matchup's season recap and
 * loading screens share components with the screens that changed, and are NOT approved to change: these pin that they didn't.
 * Run: `cd apps/mobile/tests-deno && deno test .`
 */
import { assert, assertEquals, assertFalse } from 'jsr:@std/assert';
import { SOURCES } from './sourceManifest.generated.ts';
import { cardLine, scoreboardModel } from '../components/sp/logic/gameNight.ts';
import { blockersCardCopy } from '../lib/game/autoStart.ts';

/** Code lines only: a comment may quote a cut phrase. */
const code = (path: string): string => SOURCES[path].split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*|\{\/\*)/.test(l)).join('\n');
const tags = (path: string, name: string): string[] => code(path).match(new RegExp(`<${name}\\b[\\s\\S]*?/>`, 'g')) ?? [];

Deno.test('the draft lobby keeps its blockers card: only Home asks for the one-headline card', () => {
  const lobby = tags('app/(tabs)/league.tsx', 'AutoStartBlockers');
  assertEquals(lobby.length, 1);
  assertFalse(/\blean\b/.test(lobby[0]), lobby[0]);
  const home = tags('components/home/PreDraftCard.tsx', 'AutoStartBlockers');
  assertEquals(home.length, 1);
  assert(/\blean\b/.test(home[0]), home[0]);
  assert(code('components/game/AutoStartBlockers.tsx').includes('lean={lean}'));
});

Deno.test('the lobby\'s card still has its eyebrow, title, sub-cards and the code\'s label', () => {
  assertEquals(blockersCardCopy('risk', '6:00 PM ET'), { tag: 'Needs you before 6:00 PM ET', title: 'The draft can’t start yet', line: null });
  const card = code('components/game/DraftBlockersCard.tsx');
  assert(card.includes('<Text variant="tag" color={colors.warnText}>{keepTime(copy.tag)}</Text>'));
  assert(card.includes('<Text variant="headline" style={styles.bold}>{keepTime(copy.title)}</Text>'));
  assert(card.includes('<Card key={`${b.code}-${i}`} style={styles.blocker}>'));
  // The label goes only on Home's card, and only with Share under the code.
  assert(card.includes('const codeUnlabelled = lean && !!onShareInvite;'));
});

Deno.test('Home\'s blockers card is one headline: the deadline at risk, the postponed words after', () => {
  const card = code('components/game/DraftBlockersCard.tsx');
  assert(card.includes('<Text variant="title" maxFontSizeMultiplier={LEAN_HEADLINE_MAX_SCALE}>{keepLastPair(keepTime(copy.tag ?? copy.title))}</Text>'));
});

Deno.test('the season recap keeps its lines and draws no badges', () => {
  const model = scoreboardModel({ name: 'Ann', gain: 20 }, { name: 'Bo', gain: 5 }, true, 'me');
  assertEquals(cardLine(model), null);
  assertEquals(cardLine(model, true), model.line);
  assert(model.line !== null);
  const boards = tags('components/game/SeasonRecap.tsx', 'Scoreboard').filter((t) => /\bfinal\b/.test(t));
  assertEquals(boards.length, 1);
  assert(/\bkeepsLine\b/.test(boards[0]), boards[0]);
  // Every other finished board takes the badges.
  for (const f of ['app/(tabs)/matchup.tsx', 'components/game/FinishedWeek.tsx']) assertFalse(code(f).includes('keepsLine'), f);
  assert(code('components/sp/gn/Scoreboard.tsx').includes('final && !keepsLine &&'));
});

Deno.test('the recap\'s bye row is the old one; the tab\'s is the card', () => {
  assertEquals(tags('components/game/SeasonRecap.tsx', 'ByeGame').length, 0);
  assertEquals(tags('components/game/SeasonRecap.tsx', 'RecapByeGame').length, 1);
  assertEquals(tags('app/(tabs)/matchup.tsx', 'RecapByeGame').length, 0);
  assert(code('components/game/ByeGame.tsx').includes('{line}'), 'the old row still draws "Bye week · no result"');
});

Deno.test('the drafting card loads as it did', () => {
  assert(code('components/home/DraftingCard.tsx').includes('{DRAFTING_TAG}'));
  assertFalse(code('components/home/DraftingCard.tsx').includes('Skeleton'));
});

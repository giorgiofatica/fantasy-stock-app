/**
 * W4 (plan docs/plans/2026-10-12-visual-language-reset.md; gate docs/design/reviews/
 * w4-gate-checklist.md): Home on the Game Night primitives and tokens (DESIGN_DIRECTION
 * §9C), both themes. Source guards for the rules a capture shows but a reskin can quietly
 * undo: your half shaded (never the leader's), every fill reading its own ink, tokens only.
 * Run: `cd apps/mobile/tests-deno && deno test .`
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { SOURCES } from './sourceManifest.generated.ts';

const code = (src: string) => src.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*|\{\/\*)/.test(l)).join('\n');
const HOME_FILES = ['app/(tabs)/index.tsx', ...Object.keys(SOURCES).filter((p) => p.startsWith('components/home/'))];

Deno.test('shading B on This week: YOUR half is youTint in every state; the opponent half has no fill', () => {
  const card = code(SOURCES['components/home/ThisWeekCard.tsx']);
  // The halves are Matchup's; the card is always your game (`mine` defaults to true).
  assert(card.includes('<Scoreboard') && !card.includes('mine='));
  assert(!card.includes('youTint') && !card.includes('colors.lit'), 'no shade of the card\'s own');
  const board = code(SOURCES['components/sp/gn/Scoreboard.tsx']);
  assert(board.includes('you ? { backgroundColor: colors.youTint } : null,'));
  assert(!/leader\s*===?\s*'you'\s*\?\s*\{?\s*backgroundColor/.test(board), 'not whoever is winning');
});

Deno.test('This week: your crest ringed in `you` (your initials, under "You"), theirs the slate `opp` in the same footprint', () => {
  const card = SOURCES['components/home/ThisWeekCard.tsx'];
  assert(card.includes('you={{ name: YOU_LABEL, avatarName: youName, crestId: youCrestId, gain: you.gain }}'));
  const board = SOURCES['components/sp/gn/Scoreboard.tsx'];
  assert(board.includes('<Avatar name={crestName} uri={team.avatarUri} crest={team.crestId} size={crest} tone="you" ring />'));
  assert(board.includes('<Avatar name={crestName} uri={team.avatarUri} crest={team.crestId} size={crest} tone="opp" />'));
  assert(board.includes('padding: AVATAR_RING + AVATAR_RING_GAP,'));
  assert(card.includes('const TUG_HEIGHT = 6;'));
});

Deno.test('no state chip on Home\'s week or draft cards (2026-12-12: the card and the tiles say the state)', () => {
  for (const f of ['components/home/ThisWeekCard.tsx', 'components/home/DraftingCard.tsx', 'components/home/PreDraftCard.tsx']) {
    assert(!SOURCES[f].includes('chipLook(') && !SOURCES[f].includes('styles.chip'), f);
  }
});

Deno.test('every fill reads its own ink (§9C rule 4): your fills are `you` + `onYou`', () => {
  const grid = SOURCES['components/home/TeamSoFarGrid.tsx'];
  assert(grid.includes('{ backgroundColor: colors.you }'));
  assert(grid.includes('color: colors.onYou'));
  assert(!grid.includes('colors.youText, borderColor') && !grid.includes('color: colors.surface'));
  const pre = SOURCES['components/home/PreDraftCard.tsx'];
  assert(pre.includes("<Avatar name={m.displayName} crest={m.crestId} size={AVATAR} tone={isYou ? 'you' : 'neutral'} />"));
});

Deno.test('Home uses tokens only: no colour literals, no text-transform style, no 999 or 14 radius literals', () => {
  for (const f of HOME_FILES) {
    const src = code(SOURCES[f]);
    assert(!/#[0-9A-Fa-f]{3,8}\b/.test(src), `${f}: a hex colour literal`);
    assert(!src.includes('rgba('), `${f}: an rgba literal`);
    assert(!src.includes('textTransform'), `${f}: textTransform (uppercase in JS)`);
    assert(!/borderRadius: (999|14|10),/.test(src), `${f}: a radius literal (radius.pill / .lg / .md)`);
  }
});


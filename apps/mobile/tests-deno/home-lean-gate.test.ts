// The Design Lead's gate on lean hand-off 1 (2026-12-12): lone last words, the invite code's ceiling, Home's picks grid and
// card spacing. Source pins; the breaks themselves are checked by still.
import { assert, assertEquals } from 'jsr:@std/assert';
import { SOURCES } from './sourceManifest.generated.ts';
import { codeSkeletonSize } from '../lib/game/inviteCodeSkeleton.ts';

const card = () => SOURCES['components/home/PreDraftCard.tsx'];

Deno.test('a lone last word: names stay whole, and the deadline, the blocker and the no-draft heading keep their last pair', () => {
  const counts = SOURCES['components/home/RenewalCountsCard.tsx'];
  assert(counts.includes('const headline = waitingHeadline(waiting.map((n) => keepName(n)));'));
  // VoiceOver keeps the plain names.
  assert(counts.includes('${waitingOnSentence(waiting)}'));
  const blockers = SOURCES['components/game/DraftBlockersCard.tsx'];
  assert(blockers.includes('<Text variant="title" maxFontSizeMultiplier={LEAN_HEADLINE_MAX_SCALE}>{keepLastPair(keepTime(copy.tag ?? copy.title))}</Text>'));
  assert(blockers.includes('<Text variant="headline">{keepLastPair(subCardTitle(b))}</Text>'));
  // The board's ceiling on that headline: at 1.6 "1:40 PM GMT today" is wider than the card and "today" drops alone.
  assert(blockers.includes('const LEAN_HEADLINE_MAX_SCALE = 1.4;'));
  assert(SOURCES['app/(tabs)/matchup.tsx'].includes('heading={keepLastPair("Your matchups start when the draft is done.")}'));
});

Deno.test('a lone last word: "today" stays with its figure on Home\'s gain line', () => {
  const hero = SOURCES['components/home/HomeHero.tsx'];
  assert(/<View style=\{\[styles\.unit, \{ columnGap: gap \}\]\}>\s*<RollingMoney text=\{todayText\}[^\n]*\/>\s*<Text variant="callout" tone="secondary">\{HERO_TODAY_LABEL\}<\/Text>\s*<\/View>/.test(hero));
});

Deno.test('the invite code cannot outgrow the countdown, and its loading block stops at the same size', () => {
  assert(card().includes('<InviteCodeText variant="callout" subOf="headline" style={styles.code}'));
  assert(card().includes('<InviteCodeSkeleton variant="callout" subOf="headline" letterSpacing={2} />'));
  assert(codeSkeletonSize('callout', 3.1, 2, 'headline').height < codeSkeletonSize('callout', 3.1, 2).height);
  assertEquals(codeSkeletonSize('callout', 1, 2, 'headline'), codeSkeletonSize('callout', 1, 2));
});

Deno.test('the code row sits 16 under the crests', () => {
  assert(/codeRow: \{[^}]*marginTop: space\[5\] - space\[3\],/.test(card()));
});

Deno.test('a button that is all a draft card holds is drawn without the card', () => {
  assert(card().includes("const loneButton = blocks.length === 1 && blocks[0] === 'buttons' && !setsTime;"));
  assert(card().includes('{loneButton ? renderBlock(\'buttons\') : ('));
  assert(card().includes('<View style={loneButton ? null : styles.primary}>'));
  assert(SOURCES['components/home/RenewalCountsCard.tsx'].includes('padding: space[6]'));
});

Deno.test('Home\'s picks grid fills its row, and its ticker stops at a headline\'s size; the draft room\'s does not move', () => {
  const grid = SOURCES['components/home/TeamSoFarGrid.tsx'];
  assert(grid.includes('<View key={i} style={twoAcross ? styles.cellWide : styles.cell}>{slot}</View>'));
  assert(grid.includes('bare ? styles.bareGrid : null'));
  assert(grid.includes("subOf={bare ? 'headline' : undefined}"));
  assert(/bareGrid: \{\s*gap: 0,\s*margin: -space\[1\],/.test(grid));
  assert(/slot: \{\s*width: '31%',/.test(grid));
});

Deno.test('the scoring blocks keep a colour of their own under the pulse, on this card only', () => {
  const board = SOURCES['components/sp/gn/Scoreboard.tsx'];
  assert(board.includes('{ backgroundColor: you ? colors.you : colors.inset, opacity: you ? YOUR_BLOCK_ALPHA : 1 }'));
  assert(board.includes('const YOUR_BLOCK_ALPHA = 0.18;'));
  assert(!SOURCES['components/Skeleton.tsx'].includes('inset'));
});

Deno.test('one headline-to-button gap (16), one "Missed the playoffs" size, and a divider edge to edge', () => {
  assert(/primary: \{\s*marginTop: space\[5\] - space\[3\],/.test(card()));
  assert(card().includes('<View style={[styles.stack, styles.primary]}>'));
  assert(SOURCES['components/home/RenewalCountsCard.tsx'].includes('action: { marginTop: space[5] - space[2] },'));
  assert(SOURCES['components/game/DraftBlockersCard.tsx'].includes('<View style={[styles.actions, lean ? styles.leanActions : null]}>'));
  assert(SOURCES['components/home/DraftingCard.tsx'].includes('<View style={styles.action}>'));
  assert(SOURCES['components/home/PhaseMessageCard.tsx'].includes('maxFontSizeMultiplier={i === 0 ? ROW_TEXT_CAP : undefined}'));
  assert(/standings: \{[^}]*marginHorizontal: -space\[6\],\s*paddingHorizontal: space\[6\],/.test(SOURCES['components/home/SeasonCompleteCard.tsx']));
});

// The re-gate (2026-12-13): Home's blockers card at the board's size.
Deno.test('Home\'s blocker card has full buttons; the lobby\'s card keeps its small ones', () => {
  const blockers = SOURCES['components/game/DraftBlockersCard.tsx'];
  assert(blockers.includes("const buttonSize = lean ? 'md' : 'sm';"));
  assert(!blockers.includes('size="sm"'));
  // Move forward, invite someone new, the code's Share (ready and loading) and its Try again.
  assertEquals(blockers.split('size={buttonSize}').length - 1, 5);
});

Deno.test('every outline button on Home\'s blocker card sits on the surface fill, not on the warn tint', () => {
  const blockers = SOURCES['components/game/DraftBlockersCard.tsx'];
  assert(blockers.includes('const onTint = (button: ReactNode) => (lean ? <View style={[styles.tintFill, { backgroundColor: colors.surface }]}>{button}</View> : button);'));
  assertEquals(blockers.match(/variant="secondary"/g)?.length, blockers.match(/onTint\(<Button [^\n]*variant="secondary"/g)?.length);
  assert(/tintFill: \{\s*borderRadius: buttonRadius\('secondary'\),/.test(blockers));
});

Deno.test('Home\'s price note is plain grey text, with no info mark', () => {
  const hero = SOURCES['components/home/HomeHero.tsx'];
  assert(!hero.includes('name="info"'));
  assert(hero.includes('<Text variant="caption" tone="secondary">{caption}</Text>'));
});

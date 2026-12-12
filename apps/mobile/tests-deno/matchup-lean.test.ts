/**
 * Matchup without the small lines (Giorgio, 2026-12-12: "i liked the cleaned up version presented"; "yes" for the rest of the tab,
 * the shorter missing-price notice included). Boards #call-lean-matchup and #call-lean-matchup-more.
 * Run: `cd apps/mobile/tests-deno && deno test .`
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { SOURCES } from './sourceManifest.generated.ts';
import { resultBadge, sideResults } from '../lib/game/resultBadge.ts';
import { cardLine, scoreboardModel } from '../components/sp/logic/gameNight.ts';
import { resultBadgeWidth, nameFit, nameRoom, HALF_PAD } from '../components/sp/logic/scoreboardFit.ts';
import { priceNoticeText } from '../lib/game/priceNotice.ts';

/** Code lines only: a comment may quote a cut phrase. */
const code = (path: string): string => SOURCES[path].split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*|\{\/\*)/.test(l)).join('\n');
const TAB = 'app/(tabs)/matchup.tsx';

Deno.test('the badges come from the one decider: the server\'s verdict, never the two totals', () => {
  // An empty portfolio loses even with the higher total.
  assertEquals(sideResults(0, -40, 'opponent'), ['L', 'W']);
  assertEquals(sideResults(10, 10, 'me'), ['W', 'L']);
  assertEquals(sideResults(10, 10, 'nobody'), ['T', 'T']);
  // No verdict (an older read): weekResult's own dollar rule.
  assertEquals(sideResults(5, 1, undefined), ['W', 'L']);
});

Deno.test('only a winner is filled, blue for your own win; a loss and a tie are outlines', () => {
  assertEquals(resultBadge('W', true), { letter: 'W', fill: 'you', spoken: 'Win' });
  assertEquals(resultBadge('W', false), { letter: 'W', fill: 'text', spoken: 'Win' });
  assertEquals(resultBadge('L', true), { letter: 'L', fill: null, spoken: 'Loss' });
  assertEquals(resultBadge('T', true), { letter: 'T', fill: null, spoken: 'Tie' });
});

Deno.test('the badge takes its width, and its gap, out of the name\'s room', () => {
  assert(resultBadgeWidth('W', 1) > resultBadgeWidth('L', 1), 'W is the widest letter');
  assert(resultBadgeWidth('L', 1) >= 16 + 6, '8pt each side plus the letter');
  assert(resultBadgeWidth('W', 1.4) > resultBadgeWidth('W', 1));
  assert(SOURCES['components/sp/gn/Scoreboard.tsx'].includes('nameFit(team.name, ownNamePt, nameRoom(halfWidth, badge ? resultBadgeWidth(badge.letter, scale) : null))'));
});

Deno.test('the only sentence still drawn under a card is a tiebreak (all four), on a finished week', () => {
  const you = { name: 'Gio', gain: 10 };
  const opp = { name: 'Paolo', gain: 10 };
  const level = (reason: string) => cardLine(scoreboardModel(you, opp, true, 'me', { reason, leftIs: 'team1', leftPercent: 2, rightPercent: 1 }));
  assertEquals(level('percent_tiebreak'), 'Gio won the tiebreak, +2.00% to +1.00%');
  assertEquals(level('team2_empty_auto_loss'), 'Gio won. Paolo had no stocks');
  assertEquals(level('playoff_seed_tiebreak'), 'Tied. Gio advances as the higher seed');
  assertEquals(level('both_empty_playoff_seed_tiebreak'), 'No stocks on either side. Gio advances as the higher seed');
  // "won by", "leads by" and "Dead even" are not drawn.
  const ahead = { name: 'Gio', gain: 30 };
  assertEquals(cardLine(scoreboardModel(ahead, opp, true, 'me')), null);
  assertEquals(cardLine(scoreboardModel(ahead, opp, false)), null);
  assertEquals(cardLine(scoreboardModel(you, opp, true, 'nobody')), null);
});

Deno.test('Scoreboard has no switch to draw the other lines back', () => {
  const board = code('components/sp/gn/Scoreboard.tsx');
  assert(!board.includes('lineSpokenOnly') && !board.includes('showLine?:'), 'the two props are gone');
  // The one switch is the season recap's (lean-untouched.test.ts).
  assert(board.includes('const drawn = hasLine && model ? cardLine(model, keepsLine) : null;'));
});

Deno.test('the winner band is gone; a finished week says the same words to VoiceOver', () => {
  assertEquals(SOURCES['components/game/FinalBanner.tsx'], undefined);
  assert(!code(TAB).includes('<FinalBanner'));
  const week = code('components/game/FinishedWeek.tsx');
  assert(!week.includes('<FinalBanner'));
  assert(week.includes('spoken={model.a11yLabel}') && week.includes('reveal={reveal}'), 'the words and the reveal move to the Scoreboard');
});

Deno.test('the once-only reveal plays on the badges, still under Reduce Motion', () => {
  const badge = code('components/sp/gn/ResultBadge.tsx');
  assert(badge.includes('useSharedValue(play && !reduced ? 0 : 1)'));
  assert(badge.includes('if (!play || reduced) return;'));
});

Deno.test('before the season: crests and names, the opening time in the card, "Season starts" spoken only', () => {
  const tab = code(TAB);
  const branch = tab.slice(tab.indexOf("if (view.kind === 'pre_season') {"), tab.indexOf("if (view.kind === 'bye') {"));
  assert(branch.includes('blank="empty"'), 'no $0.00');
  assert(branch.includes('weekOpensTime('), 'the time alone');
  assert(branch.includes('spoken={preSeasonStartsLabel('), 'VoiceOver keeps "Season starts"');
  assert(!branch.includes('<Text'), 'nothing under the card');
});

Deno.test('a bye: "Bye week" in the other half, no line drawn, VoiceOver keeps "no result"', () => {
  assert(code(TAB).includes('bye={{ label: BYE_HALF, line: COPY.byeNoResult }}'));
  const bye = code('components/game/ByeGame.tsx');
  assert(bye.includes('<Scoreboard') && bye.includes('blank="empty"'), 'the same card as every other game, no total');
  assert(bye.includes('spoken={COPY.byeNoResult}'));
});

Deno.test('the states with no game to score are drawn as cards', () => {
  const tab = code(TAB);
  assert(tab.includes('blank="skeleton"') && tab.includes('{COPY.scoringLabel}</ScoreboardFootLine>'), 'scoring: grey blocks, "Scoring…" once');
  assert(tab.includes('tbd={TO_BE_DECIDED}') && tab.includes('spoken={playoffPendingLine(view.round)}'), 'pending: dashed circle, the round spoken');
  assert(tab.includes('bye={{ label: BYE_HALF, line: byeToRoundLabel(view.round) }}'), 'playoff bye: "Bye week", the round spoken');
  assert(tab.includes('view.kind === \'eliminated\' ? eliminatedLabel(view.round) : MISSED_PLAYOFFS_MESSAGE'), "Home's words");
  assert(!tab.includes("You didn't make the playoffs."));
});

Deno.test('before the draft: one line, no heading', () => {
  const tab = code(TAB);
  assert(!tab.includes('Not started yet'));
  assert(tab.includes('heading="Your matchups start when the draft is done."'));
});

Deno.test('the missing-price notice is its first sentence, word for word', () => {
  assertEquals(priceNoticeText(['TEM']), "The price for TEM isn't loading right now.");
  assertEquals(priceNoticeText(['AAPL', 'JPM']), "Prices for AAPL and JPM aren't loading right now.");
  assertEquals(priceNoticeText(['A', 'B', 'C']), "Prices for multiple stocks aren't loading right now.");
});

Deno.test('the header "i" stays: its first page is where the week\'s hours live now', () => {
  assert(code(TAB).includes('info={blank ? undefined : walkthrough.info}'));
});

Deno.test('a badged name fits without iOS\'s shrink-to-fit, which collapsed it to about 5pt after a tab switch', () => {
  const board = code('components/sp/gn/Scoreboard.tsx');
  assert(board.includes('adjustsFontSizeToFit={!badge}'), 'no shrink-to-fit on a badged name');
  assert(board.includes('nameFit(team.name, ownNamePt, nameRoom(halfWidth, badge ? resultBadgeWidth(badge.letter, scale) : null))'));
  // So our own size must leave room for the widest glyph: a W runs about 1.05em in the heavy face, more than the estimate's 0.95.
  const badgeW = resultBadgeWidth('L', 1);
  const half = 185;
  const real = half - 2 * HALF_PAD - badgeW - 8;
  const wide = 'WWWWWWWWWW';
  assert(nameFit(wide, 13, nameRoom(half, badgeW)).fontPt * 1.05 * wide.length <= real);
  // An ordinary name is not shrunk by the margin.
  assertEquals(nameFit('BraveLynx31', 13, nameRoom(half, badgeW)).fontPt, 13);
  // Without a badge the room is the half less its padding, as before; unmeasured stays unmeasured.
  assertEquals(nameRoom(half, null), half - 2 * HALF_PAD);
  assert(nameRoom(0, badgeW) <= 0);
});

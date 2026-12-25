/**
 * Crests (workstream 4, the app): the catalogue the app knows (21, shows 20), the hidden Recruiter flag, the approved line for a
 * held and a locked crest, the worn-crest mapping, the reveal's choices, the capture fixture, and source scans that every
 * entry point is mounted. Pure modules only, plus the source manifest. Run: `cd apps/mobile/tests-deno && deno test .`
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import type { CrestId } from '../lib/crests/catalog.ts';
import {
  CREST_IDS, CRESTS, KIND_HEADING, LOCKED_A11Y_VALUE, RECRUITER_ID, crestDef, crestGroups, crestLine, crestSpokenName, crestTotal, drawableCrest, isCrestId, isHiddenCrest, parseAwardable, visibleCrests,
} from '../lib/crests/catalog.ts';
import {
  canWear, collectionGroups, collectionTotal, crestCountText, crestCountLabel, crestsToRevealNow, earnedDateText, earnedLine, earnedLineDisplay, heldCount, parseMyCrests, parseUnrevealed, standardRevealPending, stampRevealed, wornTile, NO_CRESTS,
} from '../lib/crests/holdings.ts';
import { memberFirstName, memberLabelWidth, MEMBER_LABEL_MAX_SCALE } from '../lib/crests/memberLabel.ts';
import { WEAR_LINE_INITIAL, WEAR_REFUSED_LINE, runWear, wearLineReduce, wearRefusedDisplay } from '../lib/crests/wearRefusal.ts';
import { PLAY_ROUTES, crestRevealAllowed, holdRevealSuppression, revealHeld, routePlaysReveal, subscribeRevealHolds } from '../lib/crests/revealPlacement.ts';
import { REVEAL_BEZIER, REVEAL_DIM, REVEAL_SEGMENTS, revealHasRing, segmentDelayMs, segmentDoneAtStart, segmentDurationMs } from '../lib/crests/revealTimeline.ts';
import { beginMark, createMarksHolder, createRevealMarks, marksForUser, endMark, markShown, retryUnmarked, withoutUnmarked } from '../lib/crests/revealMarks.ts';
import { holdInlineReveal, inlineRevealActive, subscribeInlineReveal } from '../lib/crests/revealGate.ts';
import { CREST_FIXTURES, createCrestFixtureState, crestFixtureRpc, fixtureCrestOf, parseCrestFixture, withFixtureCrests } from '../lib/crests/crestFixture.ts';
import { KIND_FIELD, STANDARD_ART, standardArt, STANDARD_BARS, chevronPath, star7Path, toGrey } from '../lib/crests/crestArt.ts';
import { SOURCES } from './sourceManifest.generated.ts';

// ── The catalogue ────────────────────────────────────────────────────────────────

Deno.test('catalogue: the app knows 21 crests (the standard one twice), one drawing each, and the collection counts 20', () => {
  assertEquals(CREST_IDS.length, 22);
  assertEquals(CRESTS.length, 22);
  assertEquals(new Set(CRESTS.map((c) => c.icon)).size, 21, 'one icon each; only White and Navy share one');
  assertEquals(crestTotal(), 20);
  assertEquals(collectionTotal(), 20);
  assertEquals(visibleCrests().length, 21, 'the standard crest is two rows, counted once');
});

Deno.test('catalogue: Recruiter is KNOWN (name, icon, both lines) but hidden unless the server says it is awardable', () => {
  const r = crestDef('friend_joined');
  assertEquals(RECRUITER_ID, 'friend_joined');
  assertEquals(r.name, 'Recruiter');
  assertEquals(r.icon, 'rings');
  assertEquals(r.held, 'A friend joined from your invite.');
  assertEquals(r.locked, 'Have a friend join from your invite.');
  assert(isHiddenCrest('friend_joined'));
  assert(isHiddenCrest('friend_joined', false));
  assert(!isHiddenCrest('friend_joined', true));
  assert(!visibleCrests().some((c) => c.id === 'friend_joined'));
  assert(!crestGroups().some((g) => g.crests.some((c) => c.id === 'friend_joined')));
  assertEquals(CRESTS.filter((c) => isHiddenCrest(c.id)).length, 1, 'only Recruiter is hidden');
});

Deno.test('Recruiter shown: the collection draws it (Firsts has five) and counts 21', () => {
  assertEquals(crestTotal(true), 21);
  assertEquals(visibleCrests(true).length, 22);
  assertEquals(crestGroups(true).map((g) => g.crests.length), [2, 5, 4, 7, 4]);
  assert(crestGroups(true)[1].crests.some((c) => c.id === 'friend_joined'));
  assertEquals(collectionTotal(true), 21);
  assertEquals(crestCountLabel(NO_CRESTS, true), '0\u00a0of\u00a021');
  const held = parseMyCrests([{ crest_id: 'friend_joined', earned_at: '', revealed_at: null, is_worn: false }]);
  assertEquals(heldCount(held), 0);
  assertEquals(heldCount(held, true), 1);
  assertEquals(collectionGroups(held, true).flatMap((g) => g.tiles).length, 21);
});

Deno.test('crests_awardable: Recruiter shows ONLY on an array containing friend_joined; every other answer, error or missing function hides it', () => {
  // contains
  assertEquals(parseAwardable(['friend_joined'], null), true);
  assertEquals(parseAwardable(['x', 'friend_joined'], null), true);
  // absent
  assertEquals(parseAwardable([], null), false);
  assertEquals(parseAwardable(['x'], null), false);
  // error / the function does not exist yet (Postgres 42883, PostgREST PGRST202)
  assertEquals(parseAwardable(null, { message: 'function public.crests_awardable() does not exist', code: '42883' }), false);
  assertEquals(parseAwardable(null, { code: 'PGRST202' }), false);
  // an error wins even over data that would say yes
  assertEquals(parseAwardable(['friend_joined'], { message: 'boom' }), false);
  // not an array
  assertEquals(parseAwardable(null, null), false);
  assertEquals(parseAwardable(undefined, null), false);
  assertEquals(parseAwardable('friend_joined', null), false);
  assertEquals(parseAwardable({ friend_joined: true }, null), false);
  assertEquals(parseAwardable(true, null), false);
});

Deno.test('catalogue: the approved names, in the server order', () => {
  assertEquals(
    CRESTS.map((c) => c.name),
    [
      'Rookie', 'Rookie',
      'Draft Day', 'First Win', 'Off the Wire', 'Founder', 'Recruiter',
      'Bull Run', 'Blowout', 'Underdog', 'Bear Week',
      'Champion', 'Runner-Up', 'Playoff Bound', 'Top Seed', 'Top Scorer', 'Unbeaten', 'Wooden Spoon',
      'Back to Back', 'Veteran', 'Globetrotter', 'Mag 7',
    ],
  );
});

Deno.test('lines: a held crest says why you have it, a locked one says what earns it; the same for everyone', () => {
  assertEquals(crestLine('first_week_won', true), 'You won your first week.');
  assertEquals(crestLine('first_week_won', false), 'Win a week.');
  assertEquals(crestLine('mag7', true), "You've held every Mag 7 stock.");
  assertEquals(crestLine('mag7', false), 'Hold all seven: Apple, Microsoft, Alphabet, Amazon, Nvidia, Meta, Tesla.');
  assertEquals(crestLine('top_seed', false), 'Finish the regular season with the best record.');
  assertEquals(crestLine('standard', true), 'You made your account.');
  assertEquals(crestLine('standard', false), null, 'the standard crest is never locked');
  // Held and locked are different words for every crest that can be locked (a swapped choice would show).
  for (const c of CRESTS) if (c.locked !== null) assert(c.held !== c.locked, c.id);
});

Deno.test('collection: all five approved headings, in order ("Standard" is approved, 2026-12-03)', () => {
  assertEquals(crestGroups().map((g) => g.heading), ['Standard', 'Firsts', 'In season', 'End of season', 'Across seasons']);
  assertEquals(crestGroups().map((g) => g.crests.length), [2, 4, 4, 7, 4]);
  assertEquals(KIND_HEADING.first, 'Firsts');
  assertEquals(KIND_HEADING.across_seasons, 'Across seasons');
});

Deno.test('drawableCrest: only a slug this build knows; anything else keeps today\'s mark', () => {
  assertEquals(drawableCrest('champion'), 'champion');
  assertEquals(drawableCrest('crest_from_the_future'), null);
  assertEquals(drawableCrest(null), null);
  assertEquals(drawableCrest(undefined), null);
  assertEquals(drawableCrest(''), null);
  assertEquals(drawableCrest(7), null);
  assert(isCrestId('standard') && !isCrestId('nope'));
});

// ── What the server returns about the caller ─────────────────────────────────────

const rows = [
  { crest_id: 'standard', earned_at: '2026-10-20T12:00:00Z', revealed_at: '2026-10-20T12:01:00Z', is_worn: false },
  { crest_id: 'beat_first_place', earned_at: '2026-11-23T21:15:00Z', revealed_at: null, is_worn: true },
  { crest_id: 'crest_from_the_future', earned_at: '2026-11-24T00:00:00Z', revealed_at: null, is_worn: false },
];

Deno.test('worn crest: the row flagged is_worn is the one worn; a row this build cannot draw is left out', () => {
  const mine = parseMyCrests(rows);
  assertEquals(mine.worn, 'beat_first_place');
  assertEquals(mine.held.map((h) => h.id), ['standard', 'beat_first_place']);
  assertEquals(mine.held[1].revealedAt, null);
  assertEquals(parseMyCrests(null), NO_CRESTS);
  assertEquals(parseMyCrests('x'), NO_CRESTS);
  // Wearing a crest this build cannot draw is "wearing none", never a made-up crest.
  assertEquals(parseMyCrests([{ crest_id: 'crest_from_the_future', earned_at: '', revealed_at: null, is_worn: true }]).worn, null);
});

Deno.test('worn crest: the tile marks only a held crest, and the big one on top is the worn tile', () => {
  const mine = parseMyCrests(rows);
  assertEquals(wornTile(mine)?.def.id, 'beat_first_place');
  assertEquals(wornTile(NO_CRESTS), null);
  // A worn id that is not held is never marked worn.
  const odd = { held: [], worn: 'champion' as const };
  assertEquals(wornTile(odd), null);
  assert(canWear(mine, 'standard'), 'held and not worn: Wear');
  assert(!canWear(mine, 'beat_first_place'), 'worn: Wearing, no button');
  assert(!canWear(mine, 'champion'), 'locked: no button');
});

Deno.test('collection: held in colour, locked in grey, the count is of the 20', () => {
  const mine = parseMyCrests(rows);
  const tiles = collectionGroups(mine).flatMap((g) => g.tiles);
  assertEquals(tiles.length, 20);
  assertEquals(tiles.filter((t) => t.held).map((t) => t.def.id), ['standard', 'beat_first_place']);
  assertEquals(tiles.filter((t) => t.worn).map((t) => t.def.id), ['beat_first_place']);
  assertEquals(tiles.find((t) => t.def.id === 'standard')?.earnedAt, '2026-10-20T12:00:00Z');
  assertEquals(tiles.find((t) => t.def.id === 'champion')?.earnedAt, null);
  assertEquals(heldCount(mine), 2);
  assertEquals(crestCountLabel(mine), '2\u00a0of\u00a020');
  assertEquals(crestCountLabel(NO_CRESTS), '0\u00a0of\u00a020');
});

Deno.test('collection: a held Recruiter does not count toward the 20 while it is hidden', () => {
  const mine = parseMyCrests([{ crest_id: 'friend_joined', earned_at: '', revealed_at: null, is_worn: false }, { crest_id: 'standard', earned_at: '', revealed_at: null, is_worn: false }]);
  assertEquals(heldCount(mine), 1);
  assert(!collectionGroups(mine).flatMap((g) => g.tiles).some((t) => t.def.id === 'friend_joined'));
});

Deno.test('earned date: "Earned Nov 9, 2026", the year ALWAYS shown (this year included); a locked crest has no date', () => {
  assertEquals(earnedDateText('2026-11-09T15:00:00Z', 'America/New_York'), 'Nov 9, 2026');
  assertEquals(earnedDateText('2025-01-05T15:00:00Z', 'America/New_York'), 'Jan 5, 2025');
  const thisYear = new Date().getFullYear();
  assertEquals(earnedDateText(`${thisYear}-06-15T15:00:00Z`, 'UTC'), `Jun 15, ${thisYear}`, 'a date this year still shows the year');
  assertEquals(earnedLine({ held: true, earnedAt: '2026-11-09T15:00:00Z' }, 'America/New_York'), 'Earned Nov 9, 2026');
  assertEquals(earnedLine({ held: false, earnedAt: '2026-11-09T15:00:00Z' }, 'America/New_York'), null, 'locked: no date');
  assertEquals(earnedLine({ held: false, earnedAt: null }), null);
  assertEquals(earnedLine({ held: true, earnedAt: null }), null, 'a held crest with no readable date shows no date line');
  assertEquals(earnedDateText('not a date', 'UTC'), null);
  assertEquals(earnedDateText('', 'UTC'), null);
  assertEquals(earnedDateText(null, 'UTC'), null);
});

Deno.test('earned date: the manager\'s OWN day (an earned_at near midnight UTC reads as their local day)', () => {
  const t = '2026-11-09T23:30:00Z';
  assertEquals(earnedDateText(t, 'UTC'), 'Nov 9, 2026');
  assertEquals(earnedDateText(t, 'America/Los_Angeles'), 'Nov 9, 2026'); // 15:30 on the 9th
  assertEquals(earnedDateText(t, 'Pacific/Auckland'), 'Nov 10, 2026'); // 12:30 on the 10th
  assertEquals(earnedDateText('2026-01-01T00:30:00Z', 'America/New_York'), 'Dec 31, 2025', 'across a year edge too');
});

Deno.test('earned date: one string that cannot break inside itself ("Earned" never alone, "Nov 9," never apart from "2026")', () => {
  const line = earnedLine({ held: true, earnedAt: '2026-11-09T15:00:00Z' }, 'UTC')!;
  const shown = earnedLineDisplay(line);
  assertEquals(shown.replace(/\u00a0/g, ' '), line);
  assert(!shown.includes(' '), 'no breakable space is left');
  assertEquals(shown.split('\u00a0').length, 4);
});

// ── The reveal's choices ─────────────────────────────────────────────────────────

Deno.test('reveal: unshown crests play oldest first; Recruiter never; the standard crest waits for a first league', () => {
  const unrevealed = parseUnrevealed([
    { crest_id: 'standard', earned_at: '2026-10-20T12:00:00Z' },
    { crest_id: 'friend_joined', earned_at: '2026-11-01T12:00:00Z' },
    { crest_id: 'best_week', earned_at: '2026-11-30T12:00:00Z' },
    { crest_id: 'crest_from_the_future', earned_at: '2026-12-01T12:00:00Z' },
  ]);
  assertEquals(unrevealed.map((u) => u.id), ['standard', 'friend_joined', 'best_week'], 'an unknown slug is never listed (so never marked shown)');
  assertEquals(crestsToRevealNow(unrevealed, true), ['standard', 'best_week']);
  assertEquals(crestsToRevealNow(unrevealed, false), ['best_week']);
  assert(standardRevealPending(unrevealed));
  assert(!standardRevealPending(unrevealed.filter((u) => u.id !== 'standard')));
});

Deno.test('reveal gate: the host stands down while an inline reveal holds, and wakes when it is released', () => {
  assert(!inlineRevealActive());
  let woke = 0;
  const off = subscribeInlineReveal(() => { woke++; });
  const release = holdInlineReveal();
  const release2 = holdInlineReveal();
  assert(inlineRevealActive());
  release();
  assert(inlineRevealActive(), 'two holds: still held');
  release();
  assert(inlineRevealActive(), 'releasing twice frees only one hold');
  release2();
  assert(!inlineRevealActive());
  assertEquals(woke, 4, 'one wake per hold taken and per hold actually released');
  off();
});

// ── The labels and the art ───────────────────────────────────────────────────────

Deno.test('members row: the first name under the crest, never new words; the cell grows only to the board\'s cap', () => {
  assertEquals(memberFirstName('Roberto B.'), 'Roberto');
  assertEquals(memberFirstName('roberto_b'), 'roberto_b');
  assertEquals(memberFirstName('  Luca V. '), 'Luca');
  assertEquals(memberLabelWidth(1), 52);
  assertEquals(memberLabelWidth(3.1), Math.round(52 * MEMBER_LABEL_MAX_SCALE));
  assertEquals(memberLabelWidth(NaN), 52);
});

Deno.test('art: the standard crest is the white shield with three bars; the kinds colour the rest; grey is by luminance', () => {
  assertEquals(STANDARD_ART.standard.field, '#FFFFFF');
  assertEquals(new Set([STANDARD_ART.standard.field, ...Object.values(KIND_FIELD)]).size, 5);
  assertEquals(STANDARD_BARS.length, 3);
  assertEquals(toGrey('#FFFFFF'), '#ffffff');
  assertEquals(toGrey('#000000'), '#000000');
  assertEquals(toGrey('nope'), 'nope');
  assert(star7Path().startsWith('M') && star7Path().split('L').length === 14);
  assert(chevronPath(0) !== chevronPath(4));
});

// ── The capture fixture ──────────────────────────────────────────────────────────

Deno.test('fixture: the knob parses, and the four reads answer from memory the way the server does', () => {
  assertEquals(parseCrestFixture('held'), 'held');
  assertEquals(parseCrestFixture('bogus'), null);
  assertEquals(parseCrestFixture(undefined), null);
  for (const v of CREST_FIXTURES) assert(createCrestFixtureState(v), v);
  const s = createCrestFixtureState('earned');
  const unrevealed = crestFixtureRpc(s, 'get_unrevealed_crests', {})!.data as { crest_id: string }[];
  assertEquals(unrevealed.map((r) => r.crest_id), ['best_week']);
  crestFixtureRpc(s, 'mark_crests_revealed', { p_crest_ids: ['best_week'] });
  assertEquals((crestFixtureRpc(s, 'get_unrevealed_crests', {})!.data as unknown[]).length, 0);
  assertEquals(crestFixtureRpc(s, 'set_worn_crest', { p_crest_id: 'champion' })!.error?.code, 'P0001', 'wearing a crest not held is refused');
  assertEquals(crestFixtureRpc(s, 'set_worn_crest', { p_crest_id: 'standard' })!.error, null);
  assertEquals(parseMyCrests(crestFixtureRpc(s, 'get_my_crests', {})!.data).worn, 'standard');
  assertEquals(crestFixtureRpc(s, 'get_league_standings', {}), null, 'any other call is not the crest fixture\'s');
  // crests_awardable: the error a missing function gives (build 18), unless the recruiter variant lists it.
  assertEquals(parseAwardable(crestFixtureRpc(s, 'crests_awardable', {})!.data, crestFixtureRpc(s, 'crests_awardable', {})!.error), false);
  const r = crestFixtureRpc(createCrestFixtureState('recruiter'), 'crests_awardable', {})!;
  assertEquals(parseAwardable(r.data, r.error), true);
  assertEquals(parseMyCrests(crestFixtureRpc(createCrestFixtureState('all'), 'get_my_crests', {})!.data).held.length, 21, 'all 20 crests, the standard one in both colourings');
});

Deno.test('fixture: every manager id gets a crest beside it, the way the real reads carry crest_id; bots and the unknown wear none', () => {
  const s = createCrestFixtureState('held');
  const out = withFixtureCrests(
    { data: [{ user_id: 'paolo', display_name: 'Paolo M.' }, { user_id: 'someone', display_name: 'X' }, { user_id: 'b1', is_bot: true, display_name: 'Bot' }], champion_user_id: 'luca', commissioner_id: 'marco', team1_user_id: '00000000-0000-4000-8000-00000000f1c5' },
    s,
  ) as Record<string, unknown>;
  const data = out.data as { crest_id: string | null }[];
  assertEquals(data.map((d) => d.crest_id), ['champion', null, null]);
  assertEquals(out.champion_crest_id, 'first_draft');
  assertEquals(out.commissioner_crest_id, 'best_week');
  assertEquals(out.team1_crest_id, 'beat_first_place', 'the viewer wears what the collection says');
  assertEquals(fixtureCrestOf('00000000-0000-4000-8000-00000000f1c5', s), s.worn);
  // A row that already carries its crest is left alone.
  assertEquals((withFixtureCrests({ user_id: 'paolo', crest_id: 'mag7' }, s) as { crest_id: string }).crest_id, 'mag7');
});

// ── Entry points: mounted AND reachable ──────────────────────────────────────────

const code = (path: string) => SOURCES[path].split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');

Deno.test('mounted: Profile has the Crests row and opens the screen; the route is registered for a signed-in manager', () => {
  const view = code('components/shell/ProfileView.tsx');
  assert(view.includes('label="Crests"') && view.includes('onPress={onCrests}'));
  assert(code('app/profile.tsx').includes("router.push('/crests')"));
  assert(code('app/_layout.tsx').includes('<Stack.Screen name="crests" />'));
  // Inside the signed-in, username-picked guard, beside Profile.
  const layout = code('app/_layout.tsx');
  assert(layout.indexOf('name="crests"') > layout.indexOf('guard={!needsUsername}'));
  assert(code('app/crests.tsx').includes('<CrestsScreen mine={mine} showRecruiter={showRecruiter} onWear={wear} />'));
});

Deno.test('mounted: the reveal host is in the tabs layout; the join and created screens reveal inline', () => {
  assert(code('app/(tabs)/_layout.tsx').includes('<CrestRevealHost />'));
  assert(code('app/join-league.tsx').includes('useInlineStandardReveal()') && code('app/join-league.tsx').includes('<CrestReveal id="standard" fromTick'));
  assert(code('app/create-league.tsx').includes('useInlineStandardReveal()') && code('app/create-league.tsx').includes('<CrestReveal id="standard"'));
  // The host hears the inline reveal and the app coming back to the front, and holds the standard crest until a league.
  const host = code('components/crests/CrestRevealHost.tsx');
  // It stands down while an inline reveal holds, both before it asks and again after the read comes back.
  assert(host.includes('|| inlineRevealActive() || queueRef'), 'no check while an inline reveal holds');
  assert(host.includes('if (inlineRevealActive()) return;'), 'and none after a read that raced one');
  assert(host.includes('subscribeInlineReveal') && host.includes("AppState.addEventListener('change'") && host.includes('crestsToRevealNow(unrevealed, inLeague, myCrestsSnapshot().recruiter)'));
});

Deno.test('mounted: the mark draws the worn crest where a name is shown; the header and Profile wear their own', () => {
  const avatar = code('components/sp/Avatar.tsx');
  assert(avatar.includes('drawableCrest(crest)') && avatar.includes('<CrestMark id={crestId}'));
  assert(avatar.indexOf('drawableCrest(crest)') < avatar.indexOf('discInitials('), 'a crest comes before the initials fallback');
  assert(code('components/shell/ShellHeader.tsx').includes('crest={mine.worn}'));
  assert(code('components/shell/ProfileView.tsx').includes('crest={wornCrest}'));
  assert(code('components/sp/gn/PlayerCard.tsx').includes('crest={owner.crestId}'));
  assert(code('components/game/DraftBoard.tsx').includes('crest={names[manager]?.crestId}'));
});

Deno.test('server calls: every crest call checks the resolved error (supabase-js resolves on a Postgres error, it does not throw)', () => {
  const api = code('lib/crests/crestApi.ts');
  // Built from two halves so the architecture scanner does not read this test as a call site itself.
  const all = api.split(`await crest${'Rpc'}('`).slice(1);
  assertEquals(all.length, 5);
  // crests_awardable has its own test below (it answers by parseAwardable, never throws, and fails towards hidden).
  const calls = all.filter((c) => !c.startsWith('crests_awardable'));
  assertEquals(calls.length, 4);
  for (const c of calls) assert(/\{[^}]*\berror\b[^}]*\}\s*=\s*$/.test(api.slice(0, api.indexOf(c)).split('\n').slice(-1)[0] ?? '') || c.includes('if (error)'), c.slice(0, 40));
  assert((api.match(/if \(error\)/g) ?? []).length >= 4);
  // Wearing changes the held copy only when the server accepted it.
  assert(code('lib/crests/myCrestsStore.ts').includes('if (ok && state.userId === userId)'));
});

Deno.test('copy: the new surfaces say only approved words (names, lines and headings come from the catalogue)', () => {
  const sheet = code('components/crests/CrestSheet.tsx');
  assert(sheet.includes('label="Wear"') && sheet.includes('Wearing'));
  const screen = code('components/crests/CrestsScreen.tsx');
  assert(screen.includes('Wearing'));
  assert(code('app/crests.tsx').includes('<ScreenTitle>Crests</ScreenTitle>'));
});

Deno.test('Recruiter: the answer is read once per load, fails towards hidden, and reaches every list and count', () => {
  const api = code('lib/crests/crestApi.ts');
  const fn = api.slice(api.indexOf('export async function fetchRecruiterAwardable'), api.indexOf('export async function fetchUnrevealedCrests'));
  assert(fn.includes("crest" + "Rpc('crests_awardable', {})") && fn.includes('{ data, error }') && fn.includes('parseAwardable(data, error)'));
  assert(fn.includes('catch {') && fn.includes('return false;'), 'a throw is hidden too');
  const store = code('lib/crests/myCrestsStore.ts');
  assert(store.includes('Promise.all([fetchMyCrests(), fetchRecruiterAwardable()])'));
  assert(store.includes('recruiter: false'), 'a new user, and a cleared store, start hidden');
  // The last answer is REPLACED, never kept: an error on a later read hides Recruiter again (fail towards hidden).
  assert(store.includes('if (mine) set({ userId, mine, loaded: true, recruiter });'));
  assert(store.includes('else if (state.recruiter !== recruiter) set({ ...state, recruiter });'));
  assert(code('app/profile.tsx').includes('crestCountLabel(mine, showRecruiter)'));
  assert(code('app/crests.tsx').includes('showRecruiter={showRecruiter}'));
  assert(code('components/crests/CrestsScreen.tsx').includes('collectionGroups(mine, showRecruiter)'));
  assert(code('components/crests/CrestRevealHost.tsx').includes('crestsToRevealNow(unrevealed, inLeague, myCrestsSnapshot().recruiter)'));
});

Deno.test('line breaks: the sheet\'s line and its earned date push a lone word out of the last line', () => {
  const sheet = code('components/crests/CrestSheet.tsx');
  assertEquals((sheet.match(/lineBreakStrategyIOS="push-out"/g) ?? []).length, 3, 'the line, the date, and the refused-Wear line');
  assert(sheet.includes('earnedLineDisplay(when)') && sheet.includes('accessibilityLabel={when}'), 'VoiceOver reads the plain line');
});

// ── The Planner's items: "Locked", the count, a refused Wear ────────────────────────

Deno.test('VoiceOver: a LOCKED tile reads "Locked" after its name; a held tile adds nothing; the worn one is "selected"', () => {
  assertEquals(LOCKED_A11Y_VALUE, 'Locked');
  const screen = code('components/crests/CrestsScreen.tsx');
  assert(screen.includes('accessibilityLabel={crestSpokenName(t.def.id)}'), 'the name stays the label (the standard pair add their colour)');
  assert(screen.includes('accessibilityValue={t.held ? undefined : { text: LOCKED_A11Y_VALUE }}'), 'only a locked tile has a value');
  assert(screen.includes('accessibilityState={{ selected: t.worn }}'), 'worn = the system selected trait');
  assert(code('components/crests/CrestSheet.tsx').includes('accessibilityLabel="Close"'), 'the sheet\'s x says Close (the earned-later reveal is this sheet)');
});

Deno.test('count: "N of M" (his "A"), M is the screen\'s own total (20, or 21 with Recruiter), and it never breaks across lines', () => {
  const NB = ' ';
  assertEquals(crestCountText(3, 20), '3' + NB + 'of' + NB + '20');
  assertEquals(crestCountText(3, 20).replace(/ /g, ' '), '3 of 20');
  assert(!/ /.test(crestCountText(12, 21)), 'no breakable space anywhere in the count');
  const mine = { held: [{ id: 'standard' as const, earnedAt: '', revealedAt: null }, { id: 'first_draft' as const, earnedAt: '', revealedAt: null }, { id: 'friend_joined' as const, earnedAt: '', revealedAt: null }], worn: null };
  assertEquals(crestCountLabel(mine, false), '2' + NB + 'of' + NB + '20', 'a held Recruiter does not count while it is hidden');
  assertEquals(crestCountLabel(mine, true), '3' + NB + 'of' + NB + '21');
  assertEquals(crestCountLabel(NO_CRESTS, false), '0' + NB + 'of' + NB + '20');
  assertEquals(crestCountLabel(NO_CRESTS, true), '0' + NB + 'of' + NB + '21');
  const h = code('lib/crests/holdings.ts');
  assert(h.includes('crestCountText(heldCount(mine, showRecruiter), collectionTotal(showRecruiter))'));
  assert(h.includes("return held + NBSP + 'of' + NBSP + total;"), 'the spaces are no-break spaces');
  assert(!SOURCES['lib/crests/holdings.ts'].includes('TODO(copy, Giorgio)'), 'final copy: no TODO left');
  assert(!/of 2[01]['"`]/.test(h), 'no literal total in code');
});

Deno.test('Wear: nothing flips before the server answers', () => {
  const store = code('lib/crests/myCrestsStore.ts');
  const fn = store.slice(store.indexOf('const wear = useCallback('), store.indexOf('// A store for another user'));
  const call = fn.indexOf('await wearCrest(id)');
  const flip = fn.indexOf('worn: id');
  assert(call > 0 && flip > call, 'the worn crest is set only AFTER the awaited answer');
  assert(fn.includes('if (ok && state.userId === userId)'), 'and only on success');
  assertEquals((fn.match(/worn:/g) ?? []).length, 1, 'the only place worn changes');
  const api = code('lib/crests/crestApi.ts');
  const wearFn = api.slice(api.indexOf('export async function wearCrest'));
  assert(wearFn.includes('if (error)') && wearFn.includes('return false;'), 'an error resolves false');
  assert(wearFn.includes('catch {') && wearFn.includes('return false;'), 'a throw resolves false');
});

Deno.test('refused Wear: the line is his "A" word for word, "Try again." cannot sit alone, announced to VoiceOver', () => {
  assertEquals(WEAR_REFUSED_LINE, "Couldn't wear this crest. Try again.");
  assertEquals(wearRefusedDisplay(), "Couldn't wear this crest. Try again.");
  assertEquals(wearRefusedDisplay().replace(/ /g, ' '), WEAR_REFUSED_LINE);
  const sheet = code('components/crests/CrestSheet.tsx');
  assert(!SOURCES['lib/crests/wearRefusal.ts'].includes('TODO'), 'final copy: no TODO left');
  assert(sheet.includes('{wearRefusedDisplay(WEAR_REFUSED_LINE)}'));
  assert(sheet.includes('if (showRefused) AccessibilityInfo.announceForAccessibility(') && sheet.includes('}, [showRefused]);') && sheet.includes('accessibilityLiveRegion="polite"'));
  const refusedText = sheet.slice(sheet.indexOf('{showRefused ? (\n              <Text'), sheet.indexOf('{wearRefusedDisplay(WEAR_REFUSED_LINE)}'));
  assert(refusedText.includes('lineBreakStrategyIOS="push-out"'));
  // Between the date and the button: in the body after the date; the button stays in the footer.
  assert(sheet.indexOf('{earnedLineDisplay(when)}') < sheet.indexOf('{wearRefusedDisplay(WEAR_REFUSED_LINE)}'));
  assert(sheet.includes('<Button label="Wear"') && sheet.indexOf('<Button label="Wear"') < sheet.indexOf('{earnedLineDisplay(when)}'), 'the button is still drawn (in the footer), never replaced');
  assert(sheet.includes('refused && visible && !!tile && !tile.worn'), 'closed or now-worn shows none');
});

Deno.test('refused Wear: shown on a returned error, a refused status and a throw; cleared on the next tap and on close; worn unchanged', async () => {
  // runWear: true only for a clean true; everything else (a false from an error or refused status, a throw) is a failure.
  assertEquals(await runWear(() => Promise.resolve(true)), true);
  assertEquals(await runWear(() => Promise.resolve(false)), false, 'a returned error / refused status (wearCrest resolves false)');
  assertEquals(await runWear(() => Promise.reject(new Error('network'))), false, 'a throw');
  assertEquals(await runWear(() => { throw new Error('sync'); }), false, 'a synchronous throw');
  // C5: success is ONLY a resolved `true`. Anything else that could come back (undefined, null, a truthy non-boolean) is a failure,
  // so a wear() that forgets to answer can never flip the worn crest.
  for (const v of [undefined, null, 0, 1, 'true', 'ok', {}, [], NaN]) {
    assertEquals(await runWear(() => Promise.resolve(v as unknown as boolean)), false, 'a resolved ' + String(v === null ? 'null' : typeof v === 'object' ? JSON.stringify(v) : v) + ' is a failure');
  }
  // The line over time.
  let st = WEAR_LINE_INITIAL;
  assertEquals(st.refused, false);
  st = wearLineReduce(st, 'tap');
  st = wearLineReduce(st, 'failed');
  assertEquals(st.refused, true, 'shown after a failure');
  assertEquals(wearLineReduce(st, 'tap').refused, false, 'cleared on the next tap');
  assertEquals(wearLineReduce(st, 'closed').refused, false, 'cleared when the sheet closes');
  assertEquals(wearLineReduce(st, 'crest-changed').refused, false, 'and when another crest shows');
  assertEquals(wearLineReduce(st, 'succeeded').refused, false, 'a success clears it');
  assertEquals(wearLineReduce(WEAR_LINE_INITIAL, 'succeeded'), WEAR_LINE_INITIAL);
  // The sheet wires it: failures and successes both go through runWear; close and crest change are dispatched; a late answer is dropped.
  const sheet = code('components/crests/CrestSheet.tsx');
  assert(sheet.includes("dispatchLine('tap');") && sheet.includes("const ok = await runWear(() => onWear(tile));"));
  assert(sheet.includes("dispatchLine(ok ? 'succeeded' : 'failed')") && sheet.includes('if (epoch.current === mine)'));
  assert(sheet.includes("dispatchLine(visible ? 'crest-changed' : 'closed');"));
  // Worn unchanged: the sheet never touches worn itself; only the store, after a clean answer (see "Wear: nothing flips").
  assert(!sheet.includes('worn:') && !sheet.includes('setWorn'));
});

// ── Where the reveal may play ───────────────────────────────────────────────────

Deno.test('placement (ruled): plays ONLY on Home, League and Profile; holds on every other screen', () => {
  assertEquals([...PLAY_ROUTES], ['/', '/league', '/profile']);
  for (const r of ['/', '/league', '/profile', '/league/', '/profile/']) assert(crestRevealAllowed(r, false), 'plays on ' + r);
  // Matchup, Portfolio and Stocks keep holding, and so does everything else (a new screen holds by default).
  for (const r of ['/matchup', '/portfolio', '/stocks', '/crests', '/draft', '/matchup-week', '/league-settings', '/player-portfolio', '/trade-history',
    '/takeover', '/create-league', '/join-league', '/notifications-ask', '/appearance', '/username', '/change-password', '/delete-account', '/login', '/onboarding', '/invite', '/leagues', '/league-settings/x', '/profile-x', '/league-x']) {
    assertEquals(crestRevealAllowed(r, false), false, 'holds on ' + r);
  }
  assertEquals(routePlaysReveal(null), false, 'an unknown screen holds');
  assertEquals(routePlaysReveal(undefined), false);
  assertEquals(routePlaysReveal(''), true, 'an empty path is the root, Home');
});

Deno.test('placement (ruled): a hold (draft room, sheet, popup, flow) over Home, League or Profile suppresses; releasing plays', () => {
  assertEquals(revealHeld(), false);
  assert(crestRevealAllowed('/', revealHeld()));
  let woke = 0;
  const off = subscribeRevealHolds(() => { woke += 1; });
  const release = holdRevealSuppression();
  assert(revealHeld());
  for (const r of PLAY_ROUTES) assertEquals(crestRevealAllowed(r, revealHeld()), false, 'a sheet open over ' + r + ' holds');
  const release2 = holdRevealSuppression();
  release();
  release(); // twice is safe
  assert(revealHeld(), 'the second hold still stands');
  assertEquals(crestRevealAllowed('/league', revealHeld()), false);
  release2();
  assertEquals(revealHeld(), false);
  for (const r of PLAY_ROUTES) assert(crestRevealAllowed(r, revealHeld()), 'plays again on ' + r);
  assertEquals(woke, 4, 'two takes and two releases');
  off();
});

Deno.test('placement: the draft room, every sp/Sheet, every InfoPopup and the shell league sheet take a hold; the host honours it and keeps its queue', () => {
  assert(code('components/game/DraftRoom.tsx').includes('useRevealSuppression(true);'), 'the draft room');
  assert(code('components/sp/Sheet.tsx').includes('useRevealSuppression(holdsReveal && (mounted || visible));'), 'sheets (the stock sheet and its buy/sell review, the player card, the crest sheet)');
  assert(code('components/sp/Sheet.tsx').includes('holdsReveal = true'), 'every sheet holds by default');
  assert(code('components/game/InfoPopup.tsx').includes('useRevealSuppression(visible);'), 'info popups');
  assert(code('components/shell/ShellOverlay.tsx').includes('useRevealSuppression(sheetOpen);'), 'the league sheet, drawn in the shell overlay');
  // The trade review lives inside the stock sheet (an sp/Sheet), so it is held with it.
  assert(code('components/money/MoneyHost.tsx').includes('<Sheet'), 'the buy/sell review is in a sheet');
  const host = code('components/crests/CrestRevealHost.tsx');
  assert(host.includes('crestRevealAllowed(pathname, held)'));
  assert(host.includes('visible={allowed && !dismissed}'), 'a held crest is not drawn');
  assert(host.includes('if (!allowed || checking.current === userId || inlineRevealActive() || queueRef.current.some((p) => p.userId === userId)) return;'), 'no new check while held');
  assert(host.includes('[userId, loading, inLeague, allowed, refresh]'), 'the check runs again when the hold lifts');
  assert(!host.includes('setQueue([])'), 'the queue is never dropped for a hold');
  assert(host.includes('if (!dismissedRef.current) return;'), 'a sheet that left because a hold began keeps its crest');
});

Deno.test('placement (ruled): a crest is marked shown only after it has been shown, never while held, and once', () => {
  const host = code('components/crests/CrestRevealHost.tsx');
  assertEquals((host.match(/markShown\(/g) ?? []).length, 1, 'one place marks a crest it has just shown');
  const closeFn = host.slice(host.indexOf('const close = useCallback('), host.indexOf('const afterClosed'));
  assert(closeFn.includes('markShown(marksForUser(marksHolder.current, uid), cur.id, markCrestsRevealed)'), 'it is marked in close(), after the sheet was shown');
  assert(closeFn.indexOf('setDismissed(true)') < closeFn.indexOf('markShown('));
  const checkFn = host.slice(host.indexOf('const check = useCallback('), host.indexOf('useEffect(() => {\n    void check();'));
  assert(!checkFn.includes('markShown'), 'checking (and holding) marks no crest as shown');
  assert(checkFn.includes('retryUnmarked(marksForUser(marksHolder.current, userId), markCrestsRevealed)'), 'it only re-sends marks for crests already shown');
  assert(host.includes('queueRef.current.some((p) => p.userId === userId)'), 'one queue: a crest is never asked for twice while it waits');
});

// ── A failed mark never loses the reveal (Copilot review of #686) ──────────────────────

/** A mark that answers from a script: each call takes the next answer; `throw` throws. */
function scriptedMark(answers: unknown[]) {
  const calls: CrestId[][] = [];
  const mark = (ids: readonly CrestId[]) => {
    calls.push([...ids]);
    const a = answers.shift();
    if (a === 'throw') return Promise.reject(new Error('network'));
    return Promise.resolve(a as boolean); // not always a boolean: a bad answer must still count as failure
  };
  return { calls, mark };
}

Deno.test('failed mark: false, a throw, or any non-true answer is a FAILURE and keeps the crest on the book', async () => {
  for (const bad of [false, 'throw', undefined, null, 1, 'ok', {}] as const) {
    const m = createRevealMarks();
    const { mark } = scriptedMark([bad]);
    assertEquals(await markShown(m, 'best_week', mark), false, `${String(bad)} is not success`);
    assertEquals([...m.unmarked], ['best_week'], `${String(bad)}: kept for a retry`);
    assertEquals(m.inFlight.size, 0, 'nothing is left in flight');
  }
  const m = createRevealMarks();
  assertEquals(await markShown(m, 'best_week', scriptedMark([true]).mark), true);
  assertEquals(m.unmarked.size, 0, 'only a clean true takes it off the book');
  // The retry holds the same line: a truthy non-true answer is not an acceptance.
  const r = createRevealMarks();
  const { mark: odd } = scriptedMark([false, 1, true]);
  await markShown(r, 'mag7', odd);
  assertEquals(await retryUnmarked(r, odd), [], 'a retry answered 1 is not accepted');
  assertEquals([...r.unmarked], ['mag7']);
  assertEquals(await retryUnmarked(r, odd), ['mag7']);
});

Deno.test('failed mark: it fails, then a later check re-sends it and it is marked ONCE (no further calls after success)', async () => {
  const m = createRevealMarks();
  const { calls, mark } = scriptedMark([false, true]);
  await markShown(m, 'best_week', mark);
  assertEquals(await retryUnmarked(m, mark), ['best_week'], 'the retry reports what the server accepted');
  assertEquals(calls, [['best_week'], ['best_week']], 'one failed write, one retry');
  assertEquals(m.unmarked.size, 0);
  assertEquals(await retryUnmarked(m, mark), [], 'nothing left to send');
  assertEquals(calls.length, 2, 'marked once: no third call');
});

Deno.test('failed mark: a retry that fails too keeps the crest for the next check; a retry throw does not strand the lock', async () => {
  const m = createRevealMarks();
  const { calls, mark } = scriptedMark([false, 'throw', false, true]);
  await markShown(m, 'mag7', mark);
  assertEquals(await retryUnmarked(m, mark), [], 'throw: nothing accepted');
  assertEquals(m.retrying, false, 'the retry lock is released even when the call threw');
  assertEquals(await retryUnmarked(m, mark), [], 'false: nothing accepted');
  assertEquals([...m.unmarked], ['mag7']);
  assertEquals(await retryUnmarked(m, mark), ['mag7']);
  assertEquals(calls.length, 4);
});

Deno.test('failed mark: no replay loop. The crest the person just saw is filtered out of every later read, in flight or failed', async () => {
  const m = createRevealMarks();
  let during: CrestId[] = [];
  const mark = (_ids: readonly CrestId[]) => {
    // A check that runs while the write is out (the unrevealed read still lists the crest).
    during = withoutUnmarked<CrestId>(m, ['best_week', 'mag7']);
    return Promise.resolve(false);
  };
  await markShown(m, 'best_week', mark);
  assertEquals(during, ['mag7'], 'in flight: not offered again');
  assertEquals(withoutUnmarked(m, ['best_week', 'mag7']), ['mag7'], 'after the failure: still not offered again');
  assertEquals(withoutUnmarked(m, [{ id: 'best_week' as CrestId }, { id: 'mag7' as CrestId }]), [{ id: 'mag7' }], 'works on rows with an id too');
  endMark(m, 'best_week', true);
  assertEquals(withoutUnmarked<CrestId>(m, ['best_week']), ['best_week'], 'accepted: the server no longer lists it, the book lets go');
});

Deno.test('failed mark: the NEXT queued crest still plays; only the failed crest\'s mark is retried, as one call', async () => {
  const m = createRevealMarks();
  const { calls, mark } = scriptedMark([false, true, true]);
  const queue: CrestId[] = ['best_week', 'mag7'];
  await markShown(m, queue[0], mark); // first crest: its mark fails
  const next = withoutUnmarked(m, queue.slice(1));
  assertEquals(next, ['mag7'], 'the second crest is still queued to play');
  await markShown(m, 'mag7', mark); // second crest plays and is marked
  assertEquals([...m.unmarked], ['best_week'], 'only the first is still owed');
  assertEquals(await retryUnmarked(m, mark), ['best_week']);
  assertEquals(calls, [['best_week'], ['mag7'], ['best_week']]);
});

Deno.test('failed mark: a write in flight is never re-sent, and two retries never overlap', async () => {
  const m = createRevealMarks();
  beginMark(m, 'best_week');
  const { calls, mark } = scriptedMark([true]);
  assertEquals(await retryUnmarked(m, mark), [], 'its own write is out: leave it');
  assertEquals(calls.length, 0);
  endMark(m, 'best_week', false);
  let release: (v: boolean) => void = () => {};
  const slow = (ids: readonly CrestId[]) => { calls.push([...ids]); return new Promise<boolean>((r) => { release = r; }); };
  const first = retryUnmarked(m, slow);
  assertEquals(await retryUnmarked(m, slow), [], 'a second check while the retry is out sends nothing');
  release(true);
  assertEquals(await first, ['best_week']);
  assertEquals(calls.length, 1, 'one call for one crest');
});

Deno.test('failed mark: the host keeps the queue moving, retries marks BEFORE its screen gate, filters the read, and resets per person', () => {
  const host = code('components/crests/CrestRevealHost.tsx');
  const afterFn = host.slice(host.indexOf('const afterClosed'), host.indexOf('if (!current) return null;'));
  assert(afterFn.includes('setQueue((q) => q.slice(1));') && !afterFn.includes('markShown') && !afterFn.includes('ok'), 'advancing never waits on the mark');
  const checkFn = host.slice(host.indexOf('const check = useCallback('), host.indexOf('useEffect(() => {\n    void check();'));
  assert(checkFn.indexOf('retryUnmarked(') > -1 && checkFn.indexOf('retryUnmarked(') < checkFn.indexOf('!allowed'), 'a retry needs no screen: it is sent before the placement gate');
  assert(checkFn.includes('markRevealedLocally(accepted, userId)'), 'an accepted retry updates the store, for the person it was sent for');
  assert(checkFn.includes('withoutUnmarked(marksForUser(marksHolder.current, userId), crestsToRevealNow('), 'the unrevealed read never brings back a crest just shown');
  assert(host.includes('marksForUser(marksHolder.current, userId)') && !host.includes('marksRef'), 'another person never inherits unsent marks');
  assert(code('lib/crests/crestApi.ts').includes('markCrestsRevealed'), 'the one writer is unchanged');
});

// ── One person's crests never reach the next (Copilot review 2 of #686) ──────────────────

Deno.test('person switch: each person has their own book of unsent marks, and signing back in does not resurrect the old one', () => {
  const h = createMarksHolder('a');
  const a = marksForUser(h, 'a');
  beginMark(a, 'best_week');
  assertEquals(marksForUser(h, 'a'), a, 'the same person keeps the same book');
  const b = marksForUser(h, 'b');
  assert(b !== a && b.unmarked.size === 0, "B starts empty: A's unsent mark is neither sent nor filtered for B");
  assertEquals(withoutUnmarked(b, ['best_week'] as CrestId[]), ['best_week'], "A's crest is still B's to see if B earns it");
  assertEquals(marksForUser(h, 'a').unmarked.size, 0, 'back to A: a fresh book too (the host forgets, the server still holds the row)');
  assertEquals(marksForUser(createMarksHolder(null), null).unmarked.size, 0);
});

Deno.test('person switch: the host drops work that started for another person after EACH await, tags the queue, and clears it on a switch', () => {
  const host = code('components/crests/CrestRevealHost.tsx');
  assert(host.includes('userIdRef.current = userId;'), 'the current person is read from a ref kept in step during render');
  const checkFn = host.slice(host.indexOf('const check = useCallback('), host.indexOf('useEffect(() => {\n    void check();'));
  const guard = 'if (userIdRef.current !== userId) return;';
  // One guard after each of the three awaits, before anything is queued or stamped.
  for (const awaited of ['await retryUnmarked(', 'await fetchUnrevealedCrests()', 'await refresh()']) {
    const at = checkFn.indexOf(awaited);
    assert(at > -1, awaited);
    const rest = checkFn.slice(at + awaited.length);
    const nextAwait = rest.indexOf('await ');
    const segment = nextAwait === -1 ? rest : rest.slice(0, nextAwait);
    assert(segment.includes(guard), `a guard follows ${awaited}`);
  }
  assert(checkFn.includes('setQueue(ids.map((id) => ({ id, earnedAt: unrevealed.find((u) => u.id === id)?.earnedAt ?? \'\', userId })));'), 'each queued crest carries its owner');
  assert(checkFn.includes('checking.current === userId') && checkFn.includes('if (checking.current === userId) checking.current = null;'), "A's pending check never blocks B's");
  assert(host.includes('setQueue((q) => (q.length > 0 ? [] : q));') && host.includes('setDismissed(false);\n  }, [userId]);'), 'the queue and the dismissed state are dropped when the person changes');
  assert(host.includes('queue[0] && queue[0].userId === userId ? queue[0] : null'), "another person's crest is never drawn, even for the render before the clear");
  const closeFn = host.slice(host.indexOf('const close = useCallback('), host.indexOf('const afterClosed'));
  assert(closeFn.includes('cur.userId !== uid'), "close() never marks a crest for someone it does not belong to");
  assert(closeFn.includes('markRevealedLocally([cur.id], uid)'), 'a mark is stamped for the person it was sent for');
  assert(!host.includes('setQueue([])'), 'the queue is never dropped for a hold');
});

Deno.test('person switch: stampRevealed (the store\'s own guard) stamps for the person the mark was sent for and for no one else', () => {
  const held = (id: CrestId, revealedAt: string | null) => ({ id, earnedAt: '2026-12-01T00:00:00Z', revealedAt });
  const stateOf = (userId: string | null) => ({ userId, loaded: true, mine: { held: [held('best_week', null), held('mag7', null), held('standard', '2026-11-01T00:00:00Z')], worn: null as CrestId | null } });
  const stamp = '2026-12-03T12:00:00Z';
  // The positive case: the person it was sent for.
  const a = stateOf('A');
  const stamped = stampRevealed(a, ['best_week'], 'A', stamp);
  assertEquals(stamped.mine.held.map((h) => h.revealedAt), [stamp, null, '2026-11-01T00:00:00Z'], 'only the asked crest, only if unshown, keeping an earlier date');
  assertEquals(a.mine.held[0].revealedAt, null, 'the input is not mutated');
  // A mark that resolves after a switch to B (or a sign-out) changes nothing, and says so by returning the same object.
  for (const now of ['B', null]) {
    const s = stateOf(now);
    assert(stampRevealed(s, ['best_week', 'mag7'], 'A', stamp) === s, `signed in as ${String(now)}: untouched, same object`);
    assertEquals(s.mine.held.map((h) => h.revealedAt), [null, null, '2026-11-01T00:00:00Z']);
  }
  // Re-stamping a stamped crest keeps its first date.
  assertEquals(stampRevealed(stamped, ['best_week'], 'A', '2027-01-01T00:00:00Z').mine.held[0].revealedAt, stamp);
});

Deno.test('person switch: markRevealedLocally ignores a mark that resolves for someone no longer signed in; every caller passes its person', () => {
  const store = code('lib/crests/myCrestsStore.ts');
  const fn = store.slice(store.indexOf('export function markRevealedLocally'), store.indexOf('export interface MyCrestsApi'));
  assert(fn.includes('(ids: readonly CrestId[], userId: string): void') && fn.includes('stampRevealed(state, ids, userId, new Date().toISOString())'), 'the store stamps through the tested helper, for the person given');
  assert(fn.includes('if (next !== state) set(next);'), 'an ignored mark makes no write and wakes no listener');
  const inline = code('lib/crests/useInlineReveal.ts');
  assert(inline.includes('const uid = userIdRef.current;') && inline.includes("if (ok && uid) markRevealedLocally(['standard'], uid);"), 'the inline reveal passes the person it marked for');
  assert(inline.indexOf('const uid = userIdRef.current;') < inline.indexOf("await markCrestsRevealed(['standard'])"), 'read BEFORE the await, not after');
  assert(!/markRevealedLocally\(\[[^\]]*\]\)/.test(code('components/crests/CrestRevealHost.tsx') + inline), 'no caller leaves the person out');
});

Deno.test('import chain: crestApi stays off the general capture seam (join-league reaches it before sign-in; the seam reads symbols)', () => {
  const api = code('lib/crests/crestApi.ts');
  assert(!api.includes('seamCalls') && !api.includes('seamFixtures'), 'no import of the general seam');
  assert(api.includes("import { supabase } from '../supabase';") && api.includes('return supabase.' + 'rpc(name, args);'), 'the real call is direct');
  assert(api.includes('crestFixtureRpc(crestState, name, args)') && api.includes('if (SEAM_ON) {'), 'the crest capture fixture still answers, seam only');
});

// ── The reveal's feel (Design Lead, 2026-12-04) ─────────────────────────────────

Deno.test('reveal: one curve on every segment, the dim, no ring for the standard crest', () => {
  assertEquals([...REVEAL_BEZIER], [0.2, 0.8, 0.2, 1]);
  assertEquals(REVEAL_DIM, 0.45);
  assertEquals(REVEAL_SEGMENTS.turnOut, [0.35, 0.6]);
  assertEquals(REVEAL_SEGMENTS.turnIn, [0.601, 0.9]);
  assertEquals(REVEAL_SEGMENTS.ring, [0.9, 1.4]);
  assertEquals(revealHasRing('standard'), false);
  assertEquals(revealHasRing('first'), true);
  // Started from the tick already on screen: the tick's own pop is done, the turn starts at once.
  assert(segmentDoneAtStart('tickIn', 0.35) && !segmentDoneAtStart('turnOut', 0.35));
  assertEquals(segmentDelayMs('turnOut', 0.35), 0);
  assertEquals(Math.round(segmentDurationMs('turnOut', 0.35)), 250);
  assertEquals(Math.round(segmentDelayMs('ring', 0)), 900);
  const src = code('components/crests/CrestReveal.tsx');
  assert(src.includes('Easing.bezier(REVEAL_BEZIER[0], REVEAL_BEZIER[1], REVEAL_BEZIER[2], REVEAL_BEZIER[3])'));
  assert(!src.includes('Easing.linear') && !src.includes('interpolate('), 'no linear segment');
  assertEquals((src.match(/easing: EASE/g) ?? []).length, 1, 'one withTiming per segment, in the loop');
  assert(src.includes('{ring ? ('), 'the ring is drawn only for an earned crest');
  assert(src.includes('REVEAL_DIM * turnOut.value') && src.includes('REVEAL_DIM * (1 - turnIn.value)'), 'the dim rises as the face turns edge-on and falls as the crest turns in');
  assert(src.includes('<Path d={SHIELD_PATH} fill="#000" />'), 'the crest is dimmed by its own shield shape');
});

Deno.test('reveal: Reduce Motion shows the crest simply, with no dim, and KEEPS the tap', () => {
  const src = code('components/crests/CrestReveal.tsx');
  const reducedBranch = src.slice(src.indexOf('if (reduced) {'), src.indexOf('return undefined;'));
  assert(reducedBranch.includes('tap();') && reducedBranch.includes('finish();'));
  const render = src.slice(src.indexOf('{reduced ? ('), src.indexOf('<CrestMark id={id} size={size} />\n      ) : ('));
  assert(!render.includes('crest-reveal-dim'), 'no dim without the turn');
  assert(src.includes('ImpactFeedbackStyle.Medium'));
});

// ── A crest earned later: the crest sheet opens by itself (his "B", 2026-12-03) ────────

Deno.test('earned later: the SAME crest sheet opens by itself, in reveal mode; no new full-screen moment, no Modal of its own', () => {
  const host = code('components/crests/CrestRevealHost.tsx');
  assert(host.includes('<CrestSheet') && host.includes('reveal\n') && host.includes('onWear={(t) => wear(t.def.id)}'));
  assert(!host.includes('<Modal') && !host.includes('Pressable') && !host.includes('StyleSheet'), 'no scrim of its own, no new frame');
  assert(!host.includes('FadeIn') && !host.includes('<Text'), 'no words of its own: the sheet draws them');
  // Several crests play one after another: the next opens only after this sheet has finished leaving.
  assert(host.includes('onClosed={afterClosed}') && host.includes('setQueue((q) => q.slice(1));'));
  // Closing marks it shown at once (a failed mark is kept and retried, never replayed: revealMarks.ts).
  assert(host.includes('markShown(marksForUser(marksHolder.current, uid), cur.id, markCrestsRevealed)'));
  // The reveal's own sheet must not hold the reveal back from itself.
  assert(host.includes('holdsReveal={false}'));
  assert(code('components/sp/Sheet.tsx').includes('holdsReveal && (mounted || visible)'));
});

Deno.test('earned later: the crest turns from its grey LOCKED face to the earned face, in the crest slot, with the same curve and dim', () => {
  const reveal = code('components/crests/CrestReveal.tsx');
  assert(reveal.includes("face = 'tick'") && reveal.includes("face === 'locked'"));
  assert(reveal.includes('<CrestMark id={id} size={size} locked />'), 'the front face is the crest, locked (grey)');
  assert(reveal.includes("const ring = face === 'tick' && revealHasRing(def.kind);"), 'the locked face has no ring (the board draws none)');
  // The dim over the locked face is its own shield shape, driven by the same turn as the tick's disc.
  const front = reveal.slice(reveal.indexOf("{face === 'locked' ? ("), reveal.indexOf('</Animated.View>', reveal.indexOf("{face === 'locked' ? (")));
  assert(front.includes('crest-reveal-dim-front') && front.includes('SHIELD_PATH') && front.includes('frontDimStyle'));
  assert(reveal.includes('REVEAL_DIM * turnOut.value'), 'one dim for both faces');
  const sheet = code('components/crests/CrestSheet.tsx');
  assert(sheet.includes('<CrestReveal key={def.id} id={def.id} size={CREST_SIZE - 8} face="locked"'), 'in the crest slot, the same size as a tapped crest');
});

Deno.test('earned later: the words, the date and Wear wait for the turn; a tap skips it; a sheet that is not a reveal has no wait', () => {
  const sheet = code('components/crests/CrestSheet.tsx');
  assert(sheet.includes('const ended = !reveal || (crestId !== null && endedFor === crestId);'), 'a tapped crest has no turn');
  assert(sheet.includes('onPress={() => setSkipFor(def.id)} disabled={!reveal || ended}'), 'a tap skips the turn');
  assert(sheet.includes('skip={skipFor === def.id}') && sheet.includes('onDone={() => setEndedFor(def.id)}'));
  // Words and the footer (Wear) fade in after the turn, and cannot be tapped or read before it.
  assert(sheet.includes("pointerEvents={ended ? 'auto' : 'none'}"));
  assert((sheet.match(/accessibilityElementsHidden=\{!ended\}/g) ?? []).length, 'hidden from VoiceOver until the turn ends');
  assert(sheet.includes('footer={reveal && footer ? ('));
  // The state belongs to one crest and one opening: the next crest starts from nothing.
  assert(sheet.includes('setEndedFor(null);') && sheet.includes('setSkipFor(null);') && sheet.includes('onClosed={closed}'));
  // Reduce Motion: simply there (CrestReveal finishes at once and keeps one haptic; the words need no fade).
  assert(sheet.includes('reduced || !reveal ? to :'));
  assert(code('components/crests/CrestReveal.tsx').includes('tap();\n      finish();'));
  // The same words as a tapped crest: nothing new is written for the reveal.
  assert(!/Earned |Couldn't|You won/.test(code('components/crests/CrestRevealHost.tsx')));
});

Deno.test('earned later: the host holds no timer and no cooldown; where it plays is lib/crests/revealPlacement.ts alone', () => {
  const host = code('components/crests/CrestRevealHost.tsx');
  assert(host.includes('crestRevealAllowed(pathname, held)'));
  assert(!/setTimeout|delay|cooldown/i.test(host.replace(/\/\/.*$/gm, '')), 'no timing in the host');
  assert(!host.includes("'/league'") && !host.includes("'/profile'"), 'the screen list lives in one place');
});

// ── DEV capture fixtures: several unrevealed crests, a failing Wear, and the crest on Home and League ──────────────

Deno.test('fixture earned2: two crests earned and not yet shown, oldest first; the rest as held', () => {
  const st = createCrestFixtureState('earned2');
  const un = crestFixtureRpc(st, 'get_unrevealed_crests', {});
  assertEquals((un?.data as { crest_id: string }[]).map((r) => r.crest_id), ['best_week', 'mag7']);
  assertEquals(st.worn, 'beat_first_place');
  // marking one leaves the other waiting
  crestFixtureRpc(st, 'mark_crests_revealed', { p_crest_ids: ['best_week'] });
  assertEquals((crestFixtureRpc(st, 'get_unrevealed_crests', {})?.data as { crest_id: string }[]).map((r) => r.crest_id), ['mag7']);
});

Deno.test('fixture wearfail: set_worn_crest answers an error and the worn crest never changes', () => {
  const st = createCrestFixtureState('wearfail');
  const r = crestFixtureRpc(st, 'set_worn_crest', { p_crest_id: 'standard' });
  assert(r?.error, 'an error comes back');
  assertEquals(st.worn, 'beat_first_place', 'the worn crest is unchanged');
  const read = crestFixtureRpc(st, 'get_my_crests', {});
  assertEquals((read?.data as { crest_id: string; is_worn: boolean }[]).filter((x) => x.is_worn).map((x) => x.crest_id), ['beat_first_place']);
  // the other variants still wear
  const held = createCrestFixtureState('held');
  assertEquals(crestFixtureRpc(held, 'set_worn_crest', { p_crest_id: 'standard' })?.error, null);
  assertEquals(held.worn, 'standard');
});

Deno.test('fixture crests reach Home and League: both read their fixture data through crestifyFixture, from the one state', () => {
  const home = code('lib/home/useHomeLeague.ts');
  assert(home.includes("import { crestifyFixture } from '../crests/devCrestFixture';"));
  assert(home.includes('const r = { ...raw, data: crestifyFixture(raw.data) };'), 'fixtureHomeLeague carries the crests (Home and League both read it)');
  const seam = code('lib/game/seamCalls.ts');
  assert(seam.includes("import { crestState, crestifyFixture } from '../crests/devCrestFixture';"), 'one state shared with the crest reads');
  assert(seam.includes('seatify(crestifyFixture(f), DELETED_SEAT)'));
  assert(!seam.includes('createCrestFixtureState('), 'the state is made in one place');
  const dev = code('lib/crests/devCrestFixture.ts');
  assert(dev.includes('SEAM_ON ? parseCrestFixture(process.env.EXPO_PUBLIC_CREST_FIXTURE) : null'), 'seam only');
  assert(dev.includes('return crestState ? withFixtureCrests(value, crestState) : value;'), 'unchanged when the knob is off');
  // The Home fixture's manager ids are the ones the crest fixture knows, so every name gets a crest.
  for (const id of ['paolo', 'luca', 'marco', 'chiara', 'gianluigi']) assert(fixtureCrestOf(id, createCrestFixtureState('held')) !== null, id);
});

// ── The standard crest in White and in Navy (plan 2026-12-25) ─────────────────────

const holding = (ids: CrestId[], worn: CrestId | null) => ({ held: ids.map((id) => ({ id, earnedAt: '2026-10-20T12:00:00Z', revealedAt: null })), worn });
const tileIds = (mine: Parameters<typeof collectionGroups>[0]) => collectionGroups(mine).flatMap((g) => g.tiles).map((t) => t.def.id);
const fixtureMine = (v: 'white' | 'navy') => parseMyCrests(crestFixtureRpc(createCrestFixtureState(v), 'get_my_crests', {})!.data);

Deno.test('Navy: the catalogue knows it as a second standard crest, and an unknown id still draws nothing', () => {
  assert(isCrestId('standard_navy'));
  assertEquals(drawableCrest('standard_navy'), 'standard_navy');
  assertEquals(drawableCrest('standard_green'), null);
  const [white, navy] = [crestDef('standard'), crestDef('standard_navy')];
  assertEquals({ ...navy, id: 'standard' }, { ...white }, 'same kind, icon, name and line; never locked');
  assertEquals(crestGroups()[0].crests.map((c) => c.id), ['standard', 'standard_navy'], 'White first, both under Standard');
});

Deno.test('Navy: the pair is one crest in the count, whichever is held or worn (20, or 21 with Recruiter)', () => {
  for (const worn of ['standard', 'standard_navy'] as const) {
    const mine = holding(['standard', 'standard_navy', 'first_draft'], worn);
    assertEquals(crestCountLabel(mine), '2\u00a0of\u00a020', worn);
    assertEquals(crestCountLabel(mine, true), '2\u00a0of\u00a021', worn);
  }
  assertEquals(crestCountLabel(holding(['standard'], 'standard')), '1\u00a0of\u00a020');
  assertEquals(crestCountLabel(holding(['standard_navy'], 'standard_navy')), '1\u00a0of\u00a020');
});

Deno.test('Navy: never offered to the reveal, in a league or not', () => {
  const unrevealed = parseUnrevealed([{ crest_id: 'standard', earned_at: '' }, { crest_id: 'standard_navy', earned_at: '' }]);
  assertEquals(crestsToRevealNow(unrevealed, true), ['standard']);
  assertEquals(crestsToRevealNow(unrevealed, false), []);
  assert(!standardRevealPending(unrevealed.filter((u) => u.id === 'standard_navy')));
});

Deno.test('Navy: no tile without a holding (a server without the row), and never drawn locked', () => {
  for (const mine of [NO_CRESTS, holding(['standard'], 'standard')]) {
    assert(!tileIds(mine).includes('standard_navy'));
    assertEquals(tileIds(mine).length, 20);
  }
  const both = collectionGroups(holding(['standard', 'standard_navy'], 'standard'))[0].tiles;
  assertEquals(both.map((t) => [t.def.id, t.held]), [['standard', true], ['standard_navy', true]]);
});

Deno.test('VoiceOver: "Rookie, White" and "Rookie, Navy" on the tile, the large worn crest and the sheet; the screen says "Rookie"', () => {
  for (const [variant, id, spoken] of [['white', 'standard', 'Rookie, White'], ['navy', 'standard_navy', 'Rookie, Navy']] as const) {
    const mine = fixtureMine(variant);
    const tile = collectionGroups(mine).flatMap((g) => g.tiles).find((t) => t.def.id === id)!;
    assertEquals(crestSpokenName(tile.def.id), spoken, 'tile');
    assertEquals(crestSpokenName(wornTile(mine)!.def.id), spoken, 'large worn crest');
    assertEquals(crestSpokenName(crestDef(id).id), spoken, 'sheet name');
    assertEquals(tile.def.name, 'Rookie', 'the visible name');
  }
  // Every other crest is spoken by its name, as before.
  for (const c of CRESTS) if (c.kind !== 'standard') assertEquals(crestSpokenName(c.id), c.name);
  // The three places use it, and the sheet's visible text is still the name.
  const screen = code('components/crests/CrestsScreen.tsx');
  assert(screen.includes('accessibilityLabel={crestSpokenName(t.def.id)}'), 'tile');
  assert(screen.includes('accessibilityLabel={crestSpokenName(worn.def.id)}'), 'large worn crest');
  const sheet = code('components/crests/CrestSheet.tsx');
  assert(/accessibilityLabel=\{crestSpokenName\(def\.id\)\}[^>]*>\s*\{def\.name\}/.test(sheet), 'sheet name: spoken label, visible name');
});

Deno.test('art: the two colourings as drawn; only Navy\'s edge follows the theme; the green is gone', () => {
  assertEquals(standardArt('standard'), { field: '#FFFFFF', bars: ['#505B72', '#505B72', '#00708E'], edge: { light: 'rgba(0,0,0,.28)', dark: 'rgba(0,0,0,.28)' } });
  assertEquals(standardArt('standard_navy'), { field: '#060A1F', bars: ['#98A8C5', '#98A8C5', '#35EEFF'], edge: { light: '#58698C', dark: '#98A8C5' } });
  assertEquals(standardArt('champion'), null);
  for (const [file, src] of Object.entries(SOURCES)) {
    assert(!/#10b881|#0faf84|#0ea288|STANDARD_BAR_COLOURS|STANDARD_OUTLINE/i.test(src), `${file} still has the green crest`);
  }
});

Deno.test('art: CrestMark looks the colours up by crest id and passes its own theme to the edge', () => {
  const mark = code('components/crests/CrestMark.tsx');
  assert(mark.includes('const { resolvedTheme } = useTheme();'));
  assert(mark.includes('const art = standardArt(id);'));
  assert(mark.includes('stroke={art ? tone(art.edge[resolvedTheme]) : CREST_OUTLINE}'));
  assert(mark.includes('fill={tone(art.bars[i])}') && mark.includes('art ? art.field : KIND_FIELD'));
});

Deno.test('grey screen: the White and Navy shields stay at least 7 to 1 apart in lightness', () => {
  const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [hi, lo] = [luminance(STANDARD_ART.standard.field), luminance(STANDARD_ART.standard_navy.field)].sort((a, b) => b - a);
  const ratio = (hi + 0.05) / (lo + 0.05);
  assert(ratio >= 7, ratio.toFixed(2));
});

Deno.test('fixtures white and navy: wearing each, both held, counted once; Navy can be worn from White', () => {
  assertEquals(fixtureMine('white').worn, 'standard');
  assertEquals(fixtureMine('navy').worn, 'standard_navy');
  assertEquals(crestCountLabel(fixtureMine('navy')), '4\u00a0of\u00a020');
  assert(canWear(fixtureMine('white'), 'standard_navy'), 'the Navy sheet shows Wear');
  const st = createCrestFixtureState('navy');
  assertEquals((withFixtureCrests({ user_id: '00000000-0000-4000-8000-00000000f1c5' }, st) as { crest_id?: string }).crest_id, 'standard_navy', 'Home draws Navy beside the viewer');
});

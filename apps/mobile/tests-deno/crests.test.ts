/**
 * Crests (workstream 4, the app): the catalogue the app knows (21, shows 20), the hidden Recruiter flag, the approved line for a
 * held and a locked crest, the worn-crest mapping, the reveal's choices, the capture fixture, and source scans that every
 * entry point is mounted. Pure modules only, plus the source manifest. Run: `cd apps/mobile/tests-deno && deno test .`
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import {
  CREST_IDS, CRESTS, KIND_HEADING, RECRUITER_ID, crestDef, crestGroups, crestLine, crestTotal, drawableCrest, isCrestId, isHiddenCrest, parseAwardable, visibleCrests,
} from '../lib/crests/catalog.ts';
import {
  canWear, collectionGroups, collectionTotal, crestCountLabel, crestsToRevealNow, earnedDateText, earnedLine, earnedLineDisplay, heldCount, parseMyCrests, parseUnrevealed, standardRevealPending, wornTile, NO_CRESTS,
} from '../lib/crests/holdings.ts';
import { memberFirstName, memberLabelWidth, MEMBER_LABEL_MAX_SCALE } from '../lib/crests/memberLabel.ts';
import { holdInlineReveal, inlineRevealActive, subscribeInlineReveal } from '../lib/crests/revealGate.ts';
import { CREST_FIXTURES, createCrestFixtureState, crestFixtureRpc, fixtureCrestOf, parseCrestFixture, withFixtureCrests } from '../lib/crests/crestFixture.ts';
import { KIND_FIELD, STANDARD_BARS, chevronPath, star7Path, toGrey } from '../lib/crests/crestArt.ts';
import { SOURCES } from './sourceManifest.generated.ts';

// ── The catalogue ────────────────────────────────────────────────────────────────

Deno.test('catalogue: the app knows 21 crests, one drawing each, and the collection counts 20', () => {
  assertEquals(CREST_IDS.length, 21);
  assertEquals(CRESTS.length, 21);
  assertEquals(new Set(CRESTS.map((c) => c.icon)).size, 21, 'one icon each, none shared');
  assertEquals(crestTotal(), 20);
  assertEquals(collectionTotal(), 20);
  assertEquals(visibleCrests().length, 20);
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
  assertEquals(visibleCrests(true).length, 21);
  assertEquals(crestGroups(true).map((g) => g.crests.length), [1, 5, 4, 7, 4]);
  assert(crestGroups(true)[1].crests.some((c) => c.id === 'friend_joined'));
  assertEquals(collectionTotal(true), 21);
  assertEquals(crestCountLabel(NO_CRESTS, true), '0 of 21');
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
      'Rookie',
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
  assertEquals(crestGroups().map((g) => g.crests.length), [1, 4, 4, 7, 4]);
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
  assertEquals(crestCountLabel(mine), '2 of 20');
  assertEquals(crestCountLabel(NO_CRESTS), '0 of 20');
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
  assertEquals(KIND_FIELD.standard, '#FFFFFF');
  assertEquals(new Set(Object.values(KIND_FIELD)).size, 5);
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
  assertEquals(parseMyCrests(crestFixtureRpc(createCrestFixtureState('all'), 'get_my_crests', {})!.data).held.length, 20);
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
  const all = api.split(`await seam${'Rpc'}('`).slice(1);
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
  assert(fn.includes("seam" + "Rpc('crests_awardable', {})") && fn.includes('{ data, error }') && fn.includes('parseAwardable(data, error)'));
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
  assertEquals((sheet.match(/lineBreakStrategyIOS="push-out"/g) ?? []).length, 2);
  assert(sheet.includes('earnedLineDisplay(when)') && sheet.includes('accessibilityLabel={when}'), 'VoiceOver reads the plain line');
  assert(code('components/crests/CrestRevealHost.tsx').includes('lineBreakStrategyIOS="push-out"'));
});

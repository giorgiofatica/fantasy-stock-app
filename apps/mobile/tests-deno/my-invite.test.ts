/**
 * Personal invites, the app side (build 18; plan 2026-12-03-personal-invites 2e, build spec section 10).
 *
 * Share sends, and the screens show, the signed-in member's OWN invite code: `my_league_invite(p_league_id)`.
 * Pinned here:
 *  - the answer is read strictly: `{ data, error }` checked (supabase-js .rpc() does not throw on a Postgres
 *    error), `data.status === 'ok'` checked, anything else is "could not be read";
 *  - there is NO fallback to the league's own code, anywhere: none of the four Share call sites, nor any other
 *    file, reads `invite_code` off a league row to show or share it (source guards, with the uses that remain
 *    named and justified);
 *  - the four call sites each go through the member's code;
 *  - the capture seam answers the call, so the dev fixtures keep drawing a code.
 * Run: `cd apps/mobile/tests-deno && deno test --allow-read --allow-env --allow-sys --allow-run .`
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import {
  MY_INVITE_LOADING, fetchMyInvite, heldAfterRetry, heldFor, inviteViewFor, myInviteState, readMyInvite, shareSlot, type RpcResult,
} from '../lib/game/myInvite.ts';
import { SEAM_NEW_LEAGUE_ID, fixtureFor } from '../lib/game/seamFixtures.ts';
import { INVITE_SLOW_MS, parseInviteCapture } from '../lib/game/devSeamGate.ts';
import { CODE_GLYPH_EM, CODE_SKELETON_RADIUS, INVITE_CODE_LENGTH, codeSkeletonSize, drawnScale } from '../lib/game/inviteCodeSkeleton.ts';
import { radius } from '../constants/tokens/radius.ts';
import { type } from '../constants/tokens/type.ts';
import { inviteShareMessage } from '../lib/invite/inviteLink.ts';
import { SOURCES } from './sourceManifest.generated.ts';

const CODE = 'K7Q2XRM4HB';
const OK: RpcResult = { data: { status: 'ok', code: CODE }, error: null };

// ── readMyInvite: the answer, strictly ──────────────────────────────────────────────────────────────

Deno.test('a clean { status: ok, code } answer is the member\'s code', () => {
  assertEquals(readMyInvite(OK), { ok: true, code: CODE });
});

Deno.test('a Postgres error resolves with `error` set (supabase-js does not throw): not a code, even beside an ok-looking body', () => {
  assertEquals(readMyInvite({ data: null, error: { message: 'boom', code: '42501' } }), { ok: false });
  // The error wins over data: an answer that carries both is a failure.
  assertEquals(readMyInvite({ data: { status: 'ok', code: CODE }, error: { message: 'boom' } }), { ok: false });
});

Deno.test('a refusal (a normal 200 answer) is not a code, even if it carries one', () => {
  assertEquals(readMyInvite({ data: { status: 'refused', reason: 'not_member' }, error: null }), { ok: false });
  assertEquals(readMyInvite({ data: { status: 'refused', reason: 'not_eligible' }, error: null }), { ok: false });
  // Only `status === 'ok'` opens it: a body with a code and any other status is refused.
  assertEquals(readMyInvite({ data: { status: 'refused', code: CODE }, error: null }), { ok: false });
  assertEquals(readMyInvite({ data: { code: CODE }, error: null }), { ok: false });
  assertEquals(readMyInvite({ data: { status: 'OK', code: CODE }, error: null }), { ok: false });
});

Deno.test('anything else is not a code: no answer, a non-object, an ok without a usable code', () => {
  assertEquals(readMyInvite(null), { ok: false });
  assertEquals(readMyInvite(undefined), { ok: false });
  assertEquals(readMyInvite({ data: null, error: null }), { ok: false });
  assertEquals(readMyInvite({ data: CODE, error: null }), { ok: false });
  assertEquals(readMyInvite({ data: [CODE], error: null }), { ok: false });
  assertEquals(readMyInvite({ data: { status: 'ok' }, error: null }), { ok: false });
  assertEquals(readMyInvite({ data: { status: 'ok', code: null }, error: null }), { ok: false });
  assertEquals(readMyInvite({ data: { status: 'ok', code: '' }, error: null }), { ok: false });
  assertEquals(readMyInvite({ data: { status: 'ok', code: '   ' }, error: null }), { ok: false });
  assertEquals(readMyInvite({ data: { status: 'ok', code: 12345 }, error: null }), { ok: false });
});

// ── fetchMyInvite: the call ─────────────────────────────────────────────────────────────────────────

Deno.test('it settles the call it is given: an ok answer is the code', async () => {
  assertEquals(await fetchMyInvite(() => Promise.resolve(OK)), { ok: true, code: CODE });
});

Deno.test('a rejected call (a transport failure) is a failure, not a throw', async () => {
  assertEquals(await fetchMyInvite(() => Promise.reject(new Error('network down'))), { ok: false });
});

Deno.test('an error answer is a failure and never produces a code', async () => {
  assertEquals(await fetchMyInvite(() => Promise.resolve({ data: null, error: { message: 'x' } })), { ok: false });
});

Deno.test('a refusal answer is a failure (and a code beside a refusal is never used)', async () => {
  assertEquals(await fetchMyInvite(() => Promise.resolve({ data: { status: 'refused', reason: 'not_member', code: CODE }, error: null })), { ok: false });
});

Deno.test('what a screen holds: loading has no code, ready has it, failed has none', () => {
  assertEquals(MY_INVITE_LOADING, { status: 'loading', code: null });
  assertEquals(myInviteState({ ok: true, code: CODE }), { status: 'ready', code: CODE });
  assertEquals(myInviteState({ ok: false }), { status: 'failed', code: null });
});

// ── what the hook holds: the answer is for ONE league ────────────────────────────────────────────────

Deno.test('a read that comes back is kept under the league it was asked for', () => {
  assertEquals(heldFor('league-1', { ok: true, code: CODE }), { leagueId: 'league-1', state: { status: 'ready', code: CODE } });
  assertEquals(heldFor('league-1', { ok: false }), { leagueId: 'league-1', state: { status: 'failed', code: null } });
});

Deno.test('the held answer shows for its own league', () => {
  const held = heldFor('league-1', { ok: true, code: CODE });
  assertEquals(inviteViewFor(held, 'league-1'), { status: 'ready', code: CODE });
  assertEquals(inviteViewFor(heldFor('league-1', { ok: false }), 'league-1'), { status: 'failed', code: null });
});

Deno.test('after a league switch the OTHER league\'s code never shows (nor goes out through Share): it is loading until the new read lands', () => {
  const held = heldFor('league-1', { ok: true, code: CODE });
  assertEquals(inviteViewFor(held, 'league-2'), MY_INVITE_LOADING);
  assertEquals(inviteViewFor(held, 'league-2').code, null);
  // A failure belongs to its league too: it does not follow the person into the next one.
  assertEquals(inviteViewFor(heldFor('league-1', { ok: false }), 'league-2'), MY_INVITE_LOADING);
});

Deno.test('no answer yet, or no league, is loading (even with a held answer)', () => {
  assertEquals(inviteViewFor(null, 'league-1'), MY_INVITE_LOADING);
  const held = heldFor('league-1', { ok: true, code: CODE });
  assertEquals(inviteViewFor(held, null), MY_INVITE_LOADING);
  assertEquals(inviteViewFor(held, undefined), MY_INVITE_LOADING);
  assertEquals(inviteViewFor(held, ''), MY_INVITE_LOADING);
});

Deno.test('Try again drops the held answer, so the screen goes back to loading while it asks again', () => {
  assertEquals(heldAfterRetry(), null);
  assertEquals(inviteViewFor(heldAfterRetry(), 'league-1'), MY_INVITE_LOADING);
});

Deno.test('the link Share sends is unchanged in shape: the sentence, then /join/{code}', () => {
  assertEquals(inviteShareMessage(CODE), `Join my league with code ${CODE}\nhttps://fantasy-stock-app.vercel.app/join/${CODE}`);
});

// ── the capture seam ────────────────────────────────────────────────────────────────────────────────

Deno.test('the dev seam answers my_league_invite in the real answer\'s shape (so captures keep drawing a code)', () => {
  const home = fixtureFor('my_league_invite', { p_league_id: 'any-fixture-league' });
  assertEquals(home?.error, null);
  assertEquals(readMyInvite(home), { ok: true, code: 'SCUD26' });
  // The Create league done screen keeps its board code.
  assertEquals(readMyInvite(fixtureFor('my_league_invite', { p_league_id: SEAM_NEW_LEAGUE_ID })), { ok: true, code: 'SERIEA7' });
});

// ── no fallback to the league's code (source guards) ────────────────────────────────────────────────

const src = (path: string) => {
  const s = SOURCES[path];
  assert(s !== undefined, `${path} is in the source manifest`);
  return s;
};
/** Source without comment lines, so a sentence that NAMES the league's code in a comment is not read as code. */
const code = (path: string) => src(path).split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');

Deno.test('nothing in the app reads a league row\'s invite_code except the uses named here', () => {
  // Each remaining use, and why it is not a show or a Share of the league's code:
  const ALLOWED: Record<string, number> = {
    // the League type (the row the server returns)
    'lib/LeagueContext.tsx': 1,
    // the DEV capture fixture's league row
    'lib/shell/devFixture.ts': 1,
    // the INSERT: the phone still sends a code, and the server always replaces it with its own (build spec 2d)
    'app/create-league.tsx': 1,
    // the renewal screen passes it to RenewalReview, whose `inviteCode` prop is never read or shown
    'app/(tabs)/league.tsx': 1,
    // the renew_league fixture answer (the server's reply shape)
    'lib/game/seamFixtures.ts': 1,
  };
  const found: Record<string, number> = {};
  for (const path of Object.keys(SOURCES)) {
    if (!/^(app|components|lib)\//.test(path)) continue;
    if (path === 'lib/game/myInvite.ts' || path === 'lib/game/useMyInvite.ts') continue; // they NAME the column in prose
    const n = (code(path).match(/invite_code/g) ?? []).length;
    if (n > 0) found[path] = n;
  }
  assertEquals(found, ALLOWED);
});

Deno.test('the four Share call sites each go through the member\'s own code (no league-row code)', () => {
  // 1. Create league's done screen
  const create = code('app/create-league.tsx');
  assert(create.includes('useMyInvite(created.leagueId)'));
  assert(create.includes('const inviteCode = invite.code;'));
  assert(create.includes('Share.share({ message: inviteShareMessage(inviteCode) })'));
  assert(!create.includes('league.invite_code,') && !/inviteCode:\s*league\./.test(create), 'the just-inserted row\'s code is not kept for display');
  // 2. League settings' invite row (the commissioner's and the member's)
  const settings = code('app/league-settings.tsx');
  assert(settings.includes('useMyInvite(leagueId)'));
  assert(settings.includes('const code = invite.code;'));
  assert(settings.includes('Share.share({ message: inviteShareMessage(code) })'));
  assert(!settings.includes('invite_code'));
  assert(!/<InviteRow code=/.test(settings), 'the row takes a league id, not a code');
  // 3. Home's pre-draft card
  const card = code('components/home/PreDraftCard.tsx');
  assert(card.includes('const invite = auto.fixes.invite;'));
  assert(card.includes('const inviteCode = invite.code;'));
  assert(card.includes('Share.share({ message: inviteShareMessage(inviteCode) })'));
  assert(!card.includes('invite_code') && !/inviteCode: string/.test(card), 'the card takes no code from the league row');
  // 4. The draft's auto-start helper (the blockers card's Share)
  const hook = code('lib/game/useDraftAutoStart.ts');
  assert(hook.includes('const invite = useMyInvite(leagueId);'));
  assert(hook.includes('const code = invite.code;'));
  assert(hook.includes('Share.share({ message: inviteShareMessage(code) })'));
  assert(hook.includes('shareShown, invite,'), 'the hook hands its screens the member\'s code state');
  assert(!hook.includes('invite_code'));
});

Deno.test('the blockers card is fed the member\'s code and its failure, by both screens that mount it', () => {
  const blockers = code('components/game/AutoStartBlockers.tsx');
  assert(blockers.includes('inviteCode={f.invite.code}'));
  assert(blockers.includes("inviteFailed={f.invite.status === 'failed'}"));
  assert(blockers.includes('onRetryInvite={f.invite.retry}'));
  assert(!/inviteCode:/.test(blockers), 'AutoStartBlockers takes no code from its callers');
  for (const path of ['app/(tabs)/league.tsx', 'components/home/PreDraftCard.tsx']) {
    const s = code(path);
    const open = s.indexOf('<AutoStartBlockers');
    assert(open >= 0, path);
    const tag = s.slice(open, s.indexOf('/>', open));
    assert(!tag.includes('inviteCode='), `${path} passes the blockers card no code`);
  }
});

Deno.test('a code that cannot be read shows the usual Try again where the code and Share would be, on every surface', () => {
  assert(code('components/home/PreDraftCard.tsx').includes('<Button label="Try again" onPress={invite.retry}'));
  assert(code('app/league-settings.tsx').includes('<Button label="Try again" variant="secondary" size="sm" onPress={invite.retry} />'));
  assert(code('app/create-league.tsx').includes('<Button label="Try again" variant="secondary" size="sm" onPress={invite.retry} />'));
  const card = code('components/game/DraftBlockersCard.tsx');
  assert(card.includes('inviteFailed && onRetryInvite'));
  assert(card.includes('<Button label="Try again" variant="secondary" size={buttonSize} onPress={onRetryInvite} />'));
});

Deno.test('Share is offered only once there is a code to send, on every surface', () => {
  assert(code('components/home/PreDraftCard.tsx').includes('<Button label="Share" onPress={onShare} variant="secondary" size="sm" disabled={!inviteCode} />'));
  assert(code('app/league-settings.tsx').includes('disabled={!code} onPress={() => { if (code) void Share.share('));
  // Create league's done screen: Share is its main action, so it keeps its place and is DISABLED until there is a code (DL, #691).
  const done = code('app/create-league.tsx');
  assert(done.includes('<Button label="Share" variant="secondary" size="sm" disabled={!inviteCode} onPress={() => void share()} />'));
  assert(done.includes('const share = async () => {\n    if (!inviteCode) return;'), 'a press with no code sends nothing');
});

Deno.test('the hook asks for the caller\'s code in one league, through the capture seam, with the league id and no user id', () => {
  const hook = code('lib/game/useMyInvite.ts');
  assert(hook.includes("from './seamCalls'"));
  assert(hook.includes("fetchMyInvite(() => seamRpc('my_league_invite', { p_league_id: leagueId }))"));
  // The hook's own decisions are the pure ones tested above (a league switch, a retry): nothing re-decides them inline.
  assert(hook.includes('setHeld(heldFor(leagueId, result))'));
  assert(hook.includes('setHeld(heldAfterRetry())'));
  assert(hook.includes('inviteViewFor(held, leagueId)'));
  assert(!hook.includes('held.leagueId') && !hook.includes('setHeld(null)'), 'no inline copy of the league / retry decisions');
  assert(!/p_user_id|user_id/.test(hook), 'the server takes the caller from the session (spec section 3)');
});

Deno.test('the hook is imported only by post-sign-in screens', () => {
  for (const path of Object.keys(SOURCES)) {
    if (!SOURCES[path].includes('useMyInvite')) continue;
    assert(
      ['app/create-league.tsx', 'app/league-settings.tsx', 'lib/game/useDraftAutoStart.ts', 'lib/game/useMyInvite.ts'].includes(path),
      `${path} uses the member's-code hook: confirm it is a post-sign-in screen (the seam may not reach pre-sign-in ones)`,
    );
  }
});

// ── loading: a skeleton in the code's slot (Design Lead, #691) ──────────────────────────────────────

const AX5 = 53 / 17;
const XXXL = 23 / 17;

Deno.test('the code skeleton is the code\'s line height at the current font scale, capped where the code is', () => {
  // callout (League settings, Home): uncapped, so the height follows the scale all the way.
  assertEquals(codeSkeletonSize('callout', 1).height, type.callout.lineHeight);
  assertEquals(codeSkeletonSize('callout', AX5).height, Math.round(type.callout.lineHeight * AX5));
  // title (Create league) and headline (blockers card) stop at their own cap (1.6), exactly where the code stops.
  assertEquals(drawnScale('title', AX5), type.title.maxScale);
  assertEquals(codeSkeletonSize('title', AX5).height, Math.round(type.title.lineHeight * (type.title.maxScale ?? 1)));
  assertEquals(codeSkeletonSize('headline', AX5).height, Math.round(type.headline.lineHeight * (type.headline.maxScale ?? 1)));
  assertEquals(codeSkeletonSize('title', 1).height, type.title.lineHeight);
  assertEquals(codeSkeletonSize('headline', XXXL).height, Math.round(type.headline.lineHeight * XXXL));
});

Deno.test('the code skeleton is about one code wide: ten glyphs plus the letter spacing, and grows with the drawn scale', () => {
  const w = (v: 'callout' | 'title' | 'headline', s: number, ls = 0) => codeSkeletonSize(v, s, ls).width;
  assertEquals(w('callout', 1), Math.round(INVITE_CODE_LENGTH * CODE_GLYPH_EM * type.callout.fontSize));
  // Home and Create league track their code at 2pt: every glyph gap adds.
  assertEquals(w('callout', 1, 2), w('callout', 1) + INVITE_CODE_LENGTH * 2);
  assert(w('callout', AX5) > w('callout', 1));
  // A capped code stops growing where its cap stops it.
  assertEquals(w('title', AX5), w('title', 3));
  assert(w('callout', 1) > 60 && w('callout', 1) < 140, 'a believable code width at Large');
});

Deno.test('the code skeleton\'s radius is the small-bar radius the other skeletons use', () => {
  assertEquals(CODE_SKELETON_RADIUS, radius.sm);
  assertEquals(codeSkeletonSize('callout', 1).borderRadius, radius.sm);
});

Deno.test('every surface draws the skeleton in the code\'s slot while loading, with the code\'s own variant', () => {
  assert(code('components/home/PreDraftCard.tsx').includes(`invite.status === 'loading' ? <InviteCodeSkeleton variant="callout" subOf="headline" letterSpacing={2} />`));
  assert(code('app/league-settings.tsx').includes(`invite.status === 'loading' ? <InviteCodeSkeleton variant="callout" />`));
  assert(code('app/create-league.tsx').includes(`invite.status === 'loading' ? <InviteCodeSkeleton variant="title" letterSpacing={2} />`));
  const card = code('components/game/DraftBlockersCard.tsx');
  assert(card.includes(': inviteLoading ? ('));
  assert(card.includes('<InviteCodeSkeleton variant="headline" />'));
  assert(code('components/game/AutoStartBlockers.tsx').includes("inviteLoading={f.invite.status === 'loading'}"));
  // The component itself uses the shared Skeleton (Dark and Reduce Motion handled there), sized by the pure function.
  const comp = code('components/game/InviteCodeSkeleton.tsx');
  assert(comp.includes("import { Skeleton } from '@/components/Skeleton';"));
  assert(comp.includes('codeSkeletonSize(variant, fontScale, letterSpacing, subOf)'));
});

Deno.test('the blockers card keeps its row while loading: label plus skeleton, not an absent row', () => {
  const card = code('components/game/DraftBlockersCard.tsx');
  const loading = card.slice(card.indexOf(': inviteLoading ? ('));
  const row = loading.slice(0, loading.indexOf(') : null;'));
  assert(row.includes('>Invite code</Text>'), 'the label stays');
  assert(row.includes('<InviteCodeSkeleton'), 'the skeleton stands where the code goes');
});

// ── DEV capture knob for the loading look (seam only) ───────────────────────────────────────────────

Deno.test('EXPO_PUBLIC_CAPTURE_INVITE: pending / slow with the seam on, nothing otherwise, nothing at all in production', () => {
  assertEquals(parseInviteCapture(true, 'pending'), 'pending');
  assertEquals(parseInviteCapture(true, 'slow'), 'slow');
  assertEquals(parseInviteCapture(true, undefined), null);
  assertEquals(parseInviteCapture(true, 'ready'), null);
  assertEquals(parseInviteCapture(false, 'pending'), null);
  assertEquals(parseInviteCapture(false, 'slow'), null);
  assert(INVITE_SLOW_MS >= 1000, 'long enough to be shot, and to prove Try again visibly responds');
});

Deno.test('the knob acts only in the seam, only on my_league_invite, and never on a production path', () => {
  const calls = code('lib/game/seamCalls.ts');
  const seam = calls.slice(calls.indexOf('export async function seamRpc'), calls.indexOf('return supabase.rpc'));
  assert(seam.includes("name === 'my_league_invite' && CAPTURE_INVITE === 'pending'"));
  assert(seam.includes("name === 'my_league_invite' && CAPTURE_INVITE === 'slow'"));
  // Both sit inside `if (SEAM_ON) {`, before the real call.
  assert(seam.indexOf('if (SEAM_ON) {') >= 0 && seam.indexOf('CAPTURE_INVITE') > seam.indexOf('if (SEAM_ON) {'));
  assert(!code('lib/game/useMyInvite.ts').includes('CAPTURE_INVITE') && !code('lib/game/myInvite.ts').includes('CAPTURE_INVITE'), 'no production file reads the knob');
});

// ── Share keeps its space while the code loads, under each surface's OWN show condition (DL ruling, 2026-12-03) ─────────

Deno.test('shareSlot: loading reserves Share (disabled) only where the ready row would show Share; failed is always Try again', () => {
  assertEquals(shareSlot('loading', true), 'share_disabled');
  assertEquals(shareSlot('loading', false), 'none', 'Share hidden when ready: nothing is reserved while loading either');
  assertEquals(shareSlot('ready', true), 'share');
  assertEquals(shareSlot('ready', false), 'none');
  assertEquals(shareSlot('failed', true), 'try_again');
  assertEquals(shareSlot('failed', false), 'try_again');
});

Deno.test('the three surfaces tie the disabled Share to the SAME condition that shows the real one', () => {
  // League settings: inviteShareShown(window); Home's card: its shareShown; the blockers card: onShareInvite (null in the hour before the draft).
  assert(code('app/league-settings.tsx').includes('const slot = shareSlot(invite.status, inviteShareShown(window));'));
  assert(code('components/home/PreDraftCard.tsx').includes('const slot = shareSlot(invite.status, shareShown);'));
  const card = code('components/game/DraftBlockersCard.tsx');
  const loading = card.slice(card.indexOf('<InviteCodeSkeleton variant="headline" />'));
  assert(loading.includes('{onShareInvite ? onTint(<Button label="Share invite code" variant="secondary" size={buttonSize} disabled onPress={onShareInvite} />) : null}'));
  const ready = card.slice(card.indexOf('<InviteCodeText variant="headline"'), card.indexOf('<InviteCodeSkeleton variant="headline" />'));
  assert(ready.includes('{onShareInvite ? onTint(<Button label="Share invite code"'), 'the ready row uses the very same condition');
  assert(code('components/game/AutoStartBlockers.tsx').includes('onShareInvite={f.shareShown ? f.shareInvite : null}'));
  // A press with no code sends nothing, on every surface.
  assert(code('lib/game/useDraftAutoStart.ts').includes('if (code) void Share.share('));
  assert(code('components/home/PreDraftCard.tsx').includes('if (!inviteCode) return;'));
});

Deno.test('the code skeleton tells VoiceOver it is loading: one busy element, the house "Loading" word (Copilot #692)', () => {
  const src = code('components/game/InviteCodeSkeleton.tsx');
  assert(src.includes("const LOADING = 'Loading';"), 'the house word, no new spoken copy');
  assert(src.includes('<View accessible accessibilityLabel={LOADING} accessibilityState={{ busy: true }}'), 'one accessible busy element');
});

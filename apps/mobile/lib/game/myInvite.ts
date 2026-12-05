/**
 * The member's OWN invite code (personal invites, 2026-12-03; plan 2e, build spec section 10).
 *
 * Every place that shows or shares an invite code asks the server for the signed-in member's code in
 * that league: `my_league_invite(p_league_id)` answers `{"status":"ok","code":"..."}` or
 * `{"status":"refused","reason":...}`. A join through that code credits the member who shared it
 * (Recruiter); a join through the league's own code credits nobody.
 *
 * THE RULE THIS FILE EXISTS TO KEEP: there is NO fallback to `leagues.invite_code`. If the member's
 * code cannot be read, the screen shows its usual retry state; it never shows or sends the league's
 * code, because that would look like success and credit nobody.
 *
 * Pure (the call is injected), so it is tested without a phone. Two things are checked, both:
 *  - `{ data, error }`: supabase-js `.rpc()` does NOT throw on a Postgres error, it resolves with
 *    `error` set (CLAUDE.md, success signals #5), so a `try/catch` alone would treat a failure as ok;
 *  - `data.status === 'ok'`: a refusal ("not_member", "not_eligible") is a normal 200 answer.
 */

/** The member's code, or "could not be read" (which the screens show as their retry state). */
export type MyInvite = { ok: true; code: string } | { ok: false };

/** What `supabase.rpc()` resolves with (and the seam's fixtures). */
export interface RpcResult {
  data: unknown;
  error: unknown;
}

/** Reads one `my_league_invite` answer. Anything but a clean `{ status: 'ok', code }` is `{ ok: false }`. */
export function readMyInvite(res: RpcResult | null | undefined): MyInvite {
  if (!res || res.error) return { ok: false };
  const data = res.data;
  if (typeof data !== 'object' || data === null) return { ok: false };
  const answer = data as { status?: unknown; code?: unknown };
  if (answer.status !== 'ok') return { ok: false };
  if (typeof answer.code !== 'string' || answer.code.trim() === '') return { ok: false };
  return { ok: true, code: answer.code };
}

/**
 * Settles one `my_league_invite` call into a result. The call itself is passed in (the hook makes it through the capture
 * seam, with the league id as its only argument; a fake in tests). A call that rejects (a transport failure) is a failure too.
 */
export async function fetchMyInvite(ask: () => PromiseLike<RpcResult>): Promise<MyInvite> {
  try {
    return readMyInvite(await ask());
  } catch {
    return { ok: false };
  }
}

/** What a screen holds: nothing yet, the code, or "could not be read". */
export type MyInviteState =
  | { status: 'loading'; code: null }
  | { status: 'ready'; code: string }
  | { status: 'failed'; code: null };

export const MY_INVITE_LOADING: MyInviteState = { status: 'loading', code: null };

export function myInviteState(result: MyInvite): MyInviteState {
  return result.ok ? { status: 'ready', code: result.code } : { status: 'failed', code: null };
}

/**
 * What the hook keeps: the answer together with the league it was asked for. Keeping the league beside the answer is what stops
 * a league switch from showing (and Share from sending) the PREVIOUS league's code while the new read is on its way.
 * The two decisions that guard it are here, pure, so they are tested without a phone.
 */
export type HeldInvite = { leagueId: string; state: MyInviteState };

/** A read for `leagueId` has come back: keep its answer under that league. */
export function heldFor(leagueId: string, result: MyInvite): HeldInvite {
  return { leagueId, state: myInviteState(result) };
}

/** What the screen shows: the held answer only when it is for THIS league; another league's answer, none, or no league is "loading". */
export function inviteViewFor(held: HeldInvite | null, leagueId: string | null | undefined): MyInviteState {
  return leagueId && held && held.leagueId === leagueId ? held.state : MY_INVITE_LOADING;
}

/** Try again: the held answer is dropped, so the screen goes back to "loading" while it asks again (it is seen to do something). */
export function heldAfterRetry(): HeldInvite | null {
  return null;
}

/**
 * What stands where Share does, beside the code. `shownWhenReady` is the surface's OWN show condition for Share (League settings'
 * inviteShareShown, the blockers card's and Home's shareShown); the loading state reserves Share's space only where the ready
 * state would show Share, so a code arriving never makes the row jump either way (Design Lead, 2026-12-03). A failed read offers
 * Try again where Share would be. A disabled Share sends nothing.
 */
export type ShareSlot = 'try_again' | 'share' | 'share_disabled' | 'none';

export function shareSlot(status: MyInviteState['status'], shownWhenReady: boolean): ShareSlot {
  if (status === 'failed') return 'try_again';
  if (!shownWhenReady) return 'none';
  return status === 'ready' ? 'share' : 'share_disabled';
}

/**
 * Crests: the four calls the app may make about the CALLER'S OWN crests (migration 20261216000005). Nothing here takes a user
 * id: the caller is always auth.uid(). Every call destructures `{ data, error }` and checks `error`: supabase-js `.rpc()`
 * resolves on a Postgres error instead of throwing, so a bare try/catch would report success on a refusal (CLAUDE.md,
 * "Success signals ... are unreliable", instance 5).
 *
 * These calls do NOT go through the general capture seam (lib/game/seamCalls.ts): that module imports every capture fixture,
 * including the Stocks list's search fixture, and join-league reaches this file (useInlineReveal), so routing through it made a
 * pre-sign-in screen reach a symbols read (supabase/tests/symbols_readers.test.ts). `crestRpc` below is the whole seam these four
 * calls need: the crest capture fixture when its knob is on (DEV, seam only), the real call otherwise.
 */
import { supabase } from '../supabase';
import { SEAM_ON, captureFailsOnce } from '../game/devSeam';
import { crestFixtureRpc } from './crestFixture';
import { crestState } from './devCrestFixture';
import { parseMyCrests, parseUnrevealed, type MyCrests, type UnrevealedCrest } from './holdings';
import { parseAwardable, type CrestId } from './catalog';

/** One crest RPC: the in-memory capture fixture when EXPO_PUBLIC_CREST_FIXTURE is on (seam only), else the real call. */
async function crestRpc(name: string, args: Record<string, unknown>) {
  if (SEAM_ON) {
    if (captureFailsOnce(name)) return { data: null, error: { message: 'fixture: this read fails once (EXPO_PUBLIC_CAPTURE_FAIL_ONCE)', code: 'FIXTURE' } };
    if (crestState) {
      const c = crestFixtureRpc(crestState, name, args);
      if (c) return c;
    }
  }
  return supabase.rpc(name, args);
}

/** The caller's collection and the crest they wear. Null when the read failed (the caller keeps what it has). */
export async function fetchMyCrests(): Promise<MyCrests | null> {
  try {
    const { data, error } = await crestRpc('get_my_crests', {});
    if (error) {
      console.warn('[crests] get_my_crests failed', error.message);
      return null;
    }
    return parseMyCrests(data);
  } catch (e) {
    console.warn('[crests] get_my_crests threw', e instanceof Error ? e.message : String(e));
    return null;
  }
}

/**
 * Whether Recruiter is shown and counted (`crests_awardable()`): true ONLY when the call answered without an error with an array
 * containing 'friend_joined'. Any error (the function does not exist until the personal-invites migration ships, so in build 18 it
 * usually will not), a throw, or any other answer is false: fail towards hidden (the collection counts 20).
 */
export async function fetchRecruiterAwardable(): Promise<boolean> {
  try {
    const { data, error } = await crestRpc('crests_awardable', {});
    return parseAwardable(data, error);
  } catch {
    return false;
  }
}

/** The held crests not yet shown, oldest first. Null when the read failed: nothing is revealed, nothing is marked. */
export async function fetchUnrevealedCrests(): Promise<UnrevealedCrest[] | null> {
  try {
    const { data, error } = await crestRpc('get_unrevealed_crests', {});
    if (error) {
      console.warn('[crests] get_unrevealed_crests failed', error.message);
      return null;
    }
    return parseUnrevealed(data);
  } catch (e) {
    console.warn('[crests] get_unrevealed_crests threw', e instanceof Error ? e.message : String(e));
    return null;
  }
}

/** Marks crests as shown. True only if the server answered without an error; a failure only means the reveal may play again. */
export async function markCrestsRevealed(ids: readonly CrestId[]): Promise<boolean> {
  if (ids.length === 0) return true;
  try {
    const { error } = await crestRpc('mark_crests_revealed', { p_crest_ids: [...ids] });
    if (error) {
      console.warn('[crests] mark_crests_revealed failed', error.message);
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/** Wears a crest the caller holds. True only on a clean answer; the database itself refuses a crest not held. */
export async function wearCrest(id: CrestId): Promise<boolean> {
  try {
    const { error } = await crestRpc('set_worn_crest', { p_crest_id: id });
    if (error) {
      console.warn('[crests] set_worn_crest failed', error.message);
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

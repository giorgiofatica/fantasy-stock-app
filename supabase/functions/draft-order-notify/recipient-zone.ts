/**
 * The recipient's time zone for a push (local time W2). PRIVATE to draft-order-notify on purpose: a change to the shared code
 * every function imports would redeploy them all, so the one function that needs the read owns it (_shared/local-time.ts is
 * imported by this function and _shared/renewal-copy.ts only).
 *
 * The zone lives in push_tokens.time_zone (20261223000000), an owner-only row the edge function reads with the service role,
 * inside the function, like the token itself (_shared/push.ts getTargetToken). It is never logged and never sent anywhere.
 * `pushZone` (_shared/local-time.ts) turns whatever is stored into a zone the formatter can use: NULL, '' or a name this
 * runtime does not know all read as Eastern ("ET"), the push as it was before local times.
 *
 * Three outcomes, kept apart:
 *   - a zone, or none on file (no row, NULL)  -> { zone, lookupFailed: false }
 *   - the COLUMN does not exist yet (this function deployed before `db push`: 42703, or PGRST204 through PostgREST)
 *     -> Eastern, NOT a failure, so deploying in either order sends no failed pushes
 *   - any other error                          -> lookupFailed: true. The row retries (and settles 'failed' after the attempt
 *     budget) like a failed token read; it is never worded as ET on a guess, because a push to a Pacific phone that wrongly
 *     says ET is the very thing this change exists to stop.
 */
import { MARKET_ZONE, pushZone } from '../_shared/local-time.ts';

// deno-lint-ignore no-explicit-any
type Admin = any;

export interface RecipientZone {
  zone: string;
  lookupFailed: boolean;
}

// deno-lint-ignore no-explicit-any
const isMissingColumn = (e: any) => e?.code === 'PGRST204' || e?.code === '42703';
// deno-lint-ignore no-explicit-any
const isMissingRelation = (e: any) => e?.code === 'PGRST205' || e?.code === '42P01';

/** Pure: what a resolved push_tokens read means. `data` is the row (or null), `error` the resolved { error } (or null). */
// deno-lint-ignore no-explicit-any
export function recipientZoneFrom(data: any, error: any): RecipientZone {
  if (error) {
    if (isMissingColumn(error) || isMissingRelation(error)) return { zone: MARKET_ZONE, lookupFailed: false };
    return { zone: MARKET_ZONE, lookupFailed: true };
  }
  return { zone: pushZone(data?.time_zone), lookupFailed: false };
}

/** Read one recipient's zone. supabase-js RESOLVES a Postgres error to { error } (CLAUDE.md #5): destructured and checked, and a
 * throw is a failed lookup too. */
export async function getRecipientZone(admin: Admin, userId: string): Promise<RecipientZone> {
  try {
    const { data, error } = await admin.from('push_tokens').select('time_zone').eq('user_id', userId).maybeSingle();
    const out = recipientZoneFrom(data, error);
    if (out.lookupFailed) console.error('push_tokens time_zone lookup failed:', error?.code);
    return out;
  } catch (e) {
    console.error('push_tokens time_zone lookup threw:', e instanceof Error ? e.name : 'error'); // never the message
    return { zone: MARKET_ZONE, lookupFailed: true };
  }
}

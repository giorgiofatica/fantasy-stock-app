/**
 * The push token's two database operations (F8, `20261017000000`): the token lives in the owner-scoped `push_tokens`
 * table and nowhere else; `user_profiles.expo_push_token` is DROPPED, so there is no second store to write or clear.
 *
 * supabase-js RESOLVES a failed write to `{ error }`; it does not throw. So both operations check the resolved error
 * (a `try/catch` alone read every failure as success), and log a constant line with the error CODE only: an error's
 * message or details can echo the row, and the token is a bearer for the device's pushes.
 *
 * Pure: the client is passed in, no RN or Expo import, so Deno tests it with a fake client.
 */
interface ErrorLike {
  code?: string | null;
}

/** What the phone knows of its own zone (lib/time/deviceZone.ts DeviceZoneRead, restated so this file imports nothing). */
export interface PushZone {
  zone: string;
  /** 'fallback' = neither the calendar nor Intl gave a usable zone; `zone` is then only the market's, not the phone's. */
  source: 'calendar' | 'intl' | 'fallback';
}

export interface PushTokenRow {
  user_id: string;
  token: string;
  updated_at: string;
  /** Present ONLY when the phone's zone was read. Absent, the upsert leaves a stored zone alone (see pushTokenRow). */
  time_zone?: string;
}

export interface PushTokenClient {
  from(table: 'push_tokens'): {
    upsert(row: PushTokenRow, options: { onConflict: string }): PromiseLike<{ error: ErrorLike | null }>;
    delete(): { eq(column: 'user_id', value: string): PromiseLike<{ error: ErrorLike | null }> };
  };
}

const codeOf = (e: ErrorLike | null | undefined): string => e?.code || 'unknown';

/**
 * The row to upsert. `time_zone` is a key of the row ONLY when the phone's zone was actually read (calendar or Intl): an
 * unreadable zone omits the key instead of sending null or the market's zone, because the upsert (INSERT ... ON CONFLICT DO
 * UPDATE) sets only the columns in the payload, so an omitted key leaves a good stored zone untouched. Builds before this one
 * never send the key at all, which is the same contract (supabase/tests/push_tokens_time_zone.pglite.test.ts). Pure.
 */
export function pushTokenRow(userId: string, token: string, nowIso: string, zone: PushZone | null | undefined): PushTokenRow {
  const row: PushTokenRow = { user_id: userId, token, updated_at: nowIso };
  if (zone && zone.source !== 'fallback' && typeof zone.zone === 'string' && zone.zone.length > 0) row.time_zone = zone.zone;
  return row;
}

/** Postgres check_violation: the zone string failed push_tokens_time_zone_shape (a malformed name; should be never). */
const CHECK_VIOLATION = '23514';

/**
 * Upsert this user's token (with the phone's zone when it was read). False (after one constant log line) when the write
 * failed or threw. A zone the database refuses as malformed (23514) must not cost the TOKEN: the write is retried ONCE
 * without the zone, which leaves any stored zone alone and, worst case, leaves pushes naming ET.
 */
export async function upsertPushToken(client: PushTokenClient, userId: string, token: string, zone?: PushZone | null): Promise<boolean> {
  try {
    const nowIso = new Date().toISOString();
    const row = pushTokenRow(userId, token, nowIso, zone);
    let { error } = await client.from('push_tokens').upsert(row, { onConflict: 'user_id' });
    if (error && row.time_zone !== undefined && error.code === CHECK_VIOLATION) {
      console.warn('[push] the time zone was refused; saving the token without it:', CHECK_VIOLATION);
      ({ error } = await client.from('push_tokens').upsert(pushTokenRow(userId, token, nowIso, null), { onConflict: 'user_id' }));
    }
    if (error) {
      console.error('[push] saving the push token failed:', codeOf(error));
      return false;
    }
    return true;
  } catch {
    console.error('[push] saving the push token failed: threw');
    return false;
  }
}

/** Delete this user's token. Best-effort (sign-out proceeds either way) but no longer silent: false after one constant log line. */
export async function deletePushToken(client: PushTokenClient, userId: string): Promise<boolean> {
  try {
    const { error } = await client.from('push_tokens').delete().eq('user_id', userId);
    if (error) {
      console.warn('[push] removing the push token failed:', codeOf(error));
      return false;
    }
    return true;
  } catch {
    console.warn('[push] removing the push token failed: threw');
    return false;
  }
}

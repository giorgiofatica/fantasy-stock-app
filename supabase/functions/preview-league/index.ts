import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { lookupInviter, inviterReader } from './inviter.ts';
import { previewJoinReason } from './reason.ts';
import { previewLeagueBody } from './shape.ts';

// ---- CORS / response helpers (same pattern as place-order) -----------------
function isAllowedOrigin(origin: string): boolean {
  if (!origin) return false;
  if (origin.endsWith('.vercel.app') && origin.startsWith('https://')) return true;
  if (origin.startsWith('http://localhost:')) return true;
  return false;
}
function getCorsHeaders(origin: string) {
  const allowedOrigin = isAllowedOrigin(origin) ? origin : 'https://fantasy-stock-app.vercel.app';
  return {
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
  };
}
let requestOrigin = '';
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...getCorsHeaders(requestOrigin) },
  });
}

// ---- Fail-open rate limit: per-user (10/min) + per-IP (30/min) --------------
async function rateLimitOk(admin: any, bucket: string, userId: string, ip: string): Promise<boolean> {
  try {
    const calls = [
      admin.rpc('check_and_bump_rate_limit', { p_bucket: bucket, p_subject: `user:${userId}`, p_limit: 10 }),
    ];
    if (ip) {
      calls.push(admin.rpc('check_and_bump_rate_limit', { p_bucket: bucket, p_subject: `ip:${ip}`, p_limit: 30 }));
    }
    const results = await Promise.all(calls);
    return results.every((r: any) => r.data !== false);   // any false = over limit
  } catch {
    return true;   // FAIL-OPEN: a limiter error must not block legitimate users
  }
}

Deno.serve(async (req: Request) => {
  requestOrigin = req.headers.get('Origin') || '';
  if (req.method === 'OPTIONS') return new Response('ok', { headers: getCorsHeaders(requestOrigin) });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
  const PUBLISHABLE_KEY = Deno.env.get('SB_PUBLISHABLE_KEY')!;
  const SECRET_KEY = Deno.env.get('SB_SECRET_KEY_INTERNAL')!;

  // Authed client -> resolve caller identity from the JWT.
  const authed = createClient(SUPABASE_URL, PUBLISHABLE_KEY, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
  });
  // Admin client (secret key) -> RLS-bypassing by-code lookup.
  const admin = createClient(SUPABASE_URL, SECRET_KEY);

  try {
    const { data: auth } = await authed.auth.getUser();
    const user = auth?.user;
    // `?.id`, not just truthiness: supabase-js getUser() returns `data.user ?? data`, so a 200
    // with no user id yields a truthy user with id undefined (handler_auth_boundary.test.ts).
    if (!user?.id) return json({ error: 'not_authenticated', message: 'Please sign in to view this league.' }, 401);

    const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim();
    if (!(await rateLimitOk(admin, 'preview-league', user.id, ip))) {
      return json({ error: 'rate_limited', message: 'Too many attempts. Please wait a minute.' }, 429);
    }

    const body = await req.json().catch(() => ({}));
    const code = String(body.code ?? '').trim().toUpperCase();
    if (!code) return json({ error: 'bad_request', message: 'code required' }, 400);

    // Resolve code: leagues.invite_code FIRST, else league_invites.code.
    // Every read below checks its { error }: supabase-js resolves a PostgREST error and does not throw
    // (CLAUDE.md, success signals #5), so an unchecked read turns an outage into a normal-looking answer
    // ("invalid code", "0 members, joinable", "not a member"). A failed read is this function's generic 500;
    // only a read that SUCCEEDS and finds no row keeps today's answer.
    const { data: byCode, error: byCodeErr } = await admin.from('leagues').select('*').eq('invite_code', code).maybeSingle();
    if (byCodeErr) throw new Error('league by invite_code read failed');
    let league = byCode;
    let invite: any = null;
    if (!league) {
      // kind = 'invite' ONLY: league_invites also holds takeover codes (a bearer capability for a
      // deleted manager's seat), and a takeover code pasted into the join preview must read exactly like
      // an unknown code, not reveal that league's name and member count. W2 adds the same filter to
      // join_league_by_code and invite_preview_lookup in SQL.
      const { data: inv, error: invErr } = await admin.from('league_invites').select('*').eq('code', code).eq('kind', 'invite').maybeSingle();
      if (invErr) throw new Error('league_invites read failed');
      if (inv) {
        invite = inv;
        const { data: lg, error: lgErr } = await admin.from('leagues').select('*').eq('id', inv.league_id).maybeSingle();
        if (lgErr) throw new Error('invite league read failed');
        league = lg;
      }
    }
    // Personal invites (20261221000000): a member's own code, the third kind, in the same order as the SQL
    // resolver. The service key cannot read league_member_invites (on purpose), so the database answers:
    // { league_id, owner_id } when the owner is a LIVE member of that league, else null (a dead member's
    // code reads exactly like an unknown one). supabase-js resolves an rpc error into `error` and does not
    // throw (CLAUDE.md, success signals #5): an error is this function's generic 500, never "invalid code".
    let ownerId: string | null = null;
    if (!league && !invite) {
      const { data: m, error: mErr } = await admin.rpc('member_invite_resolve', { p_code: code });
      if (mErr) throw new Error('member_invite_resolve failed');
      if (m && typeof m === 'object' && typeof m.league_id === 'string' && typeof m.owner_id === 'string') {
        ownerId = m.owner_id;
        // The same rule for the read that follows: a failed read is the generic 500, never "invalid code".
        // Only a read that succeeds and finds no row (the league was deleted in between) is invalid_code.
        const { data: lg, error: lgErr } = await admin.from('leagues').select('*').eq('id', m.league_id).maybeSingle();
        if (lgErr) throw new Error('member league read failed');
        league = lg;
      }
    }
    if (!league) return json({ found: false, reason: 'invalid_code' }, 200);

    // Before 2026-10-14 this response named nobody (Giorgio, 2026-10-11, board #call-join-commissioner A).
    // Since then it names the INVITER only (decision 7), looked up in ./inviter.ts, the one profile read in
    // this function. Since personal invites (2026-12-03) the inviter is the OWNER of a member's code, the one
    // person who sent it; a league's own code or an old invite row has no known sender and names nobody,
    // never the commissioner ("the inviter only, nobody else"). The handler itself still looks no one up
    // (supabase/tests/preview_league_names_nobody.test.ts).

    // Current member count.
    const { count: memberCount, error: countErr } = await admin
      .from('league_members').select('*', { count: 'exact', head: true }).eq('league_id', league.id);
    if (countErr) throw new Error('member count read failed');

    // Already a member?
    const { data: existing, error: existingErr } = await admin
      .from('league_members').select('user_id').eq('league_id', league.id).eq('user_id', user.id).maybeSingle();
    if (existingErr) throw new Error('existing member read failed');

    // joinable + reason. draft_started is now a HARD block (matches
    // join_league_by_code's refusal in 20260930000000) — a user should never
    // be shown a Join button the RPC will then refuse. Since 20261123000000 it
    // also covers an open draft room (T-1h), from the same draft_date.
    const current = memberCount ?? 0;
    const { joinable, reason } = previewJoinReason({
      isExistingMember: !!existing,
      seasonStatus: league.season_status,
      draftStatus: league.draft_status,
      draftDate: league.draft_date ?? null,
      invite: invite ? { status: invite.status, expiresAt: invite.expires_at } : null,
      currentMembers: current,
      numParticipants: league.num_participants,
    });

    // Only a member's code has a sender; it reached here only with a live owner (member_invite_resolve).
    const inviter = ownerId === null ? null : await lookupInviter(ownerId, inviterReader(admin));

    // Return ONLY the displayed fields (explicit pick list in shape.ts) — no
    // id / commissioner_id / invite_code.
    return json(previewLeagueBody(league, current, { joinable, reason }, inviter), 200);
  } catch (_e) {
    return json({ error: 'unhandled', message: 'Something went wrong. Please try again.' }, 500);
  }
});

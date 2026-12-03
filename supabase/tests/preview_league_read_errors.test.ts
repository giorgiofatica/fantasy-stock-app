/**
 * preview-league: every database read checks its { error } (CLAUDE.md, "Success signals", #5).
 *
 * supabase-js resolves a PostgREST error into `{ data: null, error }` (or `{ count: null, error }`) and does not
 * throw. Before this test, five reads in index.ts kept only `data`, so an outage or an RLS refusal came back as a
 * normal-looking answer instead of the handler's generic 500:
 *   1. leagues by invite_code         -> fell through to "invalid code"
 *   2. league_invites (kind 'invite') -> fell through to "invalid code"
 *   3. leagues by id after an invite  -> "invalid code"
 *   4. the member count (HEAD)        -> `null ?? 0`: "0 members", so a full league read as joinable
 *   5. the caller's own member row    -> "not a member", so a member was offered a Join button
 * The read after member_invite_resolve (#685) is covered in preview_league_member_code.test.ts.
 *
 * The REAL index.ts runs with Deno.serve captured; its fetch is answered by an in-memory PostgREST stand-in in
 * which each of the five reads can be switched to 'fail' (a PostgREST 500) or 'empty' (a read that succeeds and
 * finds nothing). A failed read must be the generic 500; an empty read must keep today's answer.
 *
 *   deno test --frozen --allow-read --allow-env supabase/tests/preview_league_read_errors.test.ts
 */
import { assert, assertEquals } from 'jsr:@std/assert';

const FAKE_ENV: Record<string, string> = {
  SUPABASE_URL: 'http://stub.supabase.test',
  SB_PUBLISHABLE_KEY: 'test-publishable-not-a-secret',
  SB_SECRET_KEY_INTERNAL: 'test-internal-key-not-a-secret',
};
const SAVED_ENV = new Map(Object.keys(FAKE_ENV).map((k) => [k, Deno.env.get(k)]));
for (const [k, v] of Object.entries(FAKE_ENV)) Deno.env.set(k, v);

type Handler = (req: Request) => Promise<Response>;
let handler: Handler | undefined;
async function load(): Promise<Handler> {
  if (handler) return handler;
  let captured: Handler | undefined;
  const original = Deno.serve;
  // deno-lint-ignore no-explicit-any
  (Deno as any).serve = (h: Handler) => { captured = h; return {}; };
  try {
    await import(new URL('../functions/preview-league/index.ts', import.meta.url).href);
  } finally {
    Deno.serve = original;
  }
  assert(captured, 'index.ts did not call Deno.serve');
  handler = captured;
  return handler;
}

const VIEWER = '00000000-0000-4000-8000-000000000077';
const MEMBERS = ['00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000003'];
const LEAGUE_ID = '00000000-0000-4000-8000-0000000000a1';
const LEAGUE = {
  id: LEAGUE_ID, name: 'Read Errors League', invite_code: 'LEAGUECODE', commissioner_id: MEMBERS[0],
  league_type: 'matchup', num_participants: 3, budget_mode: null, budget_amount: null, stake_mode: 'fixed_notional',
  notional_per_slot: 1000, duration_days: null, num_weeks: 8, draft_date: null, draft_status: 'not_started',
  season_status: 'active',
};
const INVITE = { id: 'inv-1', league_id: LEAGUE_ID, code: 'INVITECODE', kind: 'invite', status: 'pending', expires_at: null };

type Read = 'leagueByCode' | 'invite' | 'inviteLeague' | 'count' | 'existing';
type Mode = 'ok' | 'fail' | 'empty';
const mode: Record<Read, Mode> = { leagueByCode: 'ok', invite: 'ok', inviteLeague: 'ok', count: 'ok', existing: 'ok' };
let members = [...MEMBERS];

const GENERIC_500 = { status: 500, body: { error: 'unhandled', message: 'Something went wrong. Please try again.' } };
const INVALID = { status: 200, body: { found: false, reason: 'invalid_code' } };

const json = (b: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json', ...extra } });
const pgError = () => json({ code: '57014', message: 'canceling statement due to statement timeout' }, 500);
const eq = (u: URL, col: string) => {
  const v = u.searchParams.get(col);
  return v?.startsWith('eq.') ? v.slice(3) : null;
};

async function stubFetch(input: Request | URL | string, init?: RequestInit): Promise<Response> {
  const req = input instanceof Request ? input : new Request(String(input), init);
  const url = new URL(req.url);
  const method = req.method.toUpperCase();
  if (url.pathname === '/auth/v1/user') return json({ id: VIEWER, aud: 'authenticated' });
  if (url.pathname === '/rest/v1/rpc/check_and_bump_rate_limit') return json(true);
  // No member's code in this fixture: the resolver finds nothing (null), as it does for an unknown code.
  if (url.pathname === '/rest/v1/rpc/member_invite_resolve') return json(null);
  if (url.pathname === '/rest/v1/leagues') {
    const code = eq(url, 'invite_code'), id = eq(url, 'id');
    const read: Read = code !== null ? 'leagueByCode' : 'inviteLeague';
    if (mode[read] === 'fail') return pgError();
    if (mode[read] === 'empty') return json([]);
    return json(code !== null ? (code === LEAGUE.invite_code ? [LEAGUE] : []) : (id === LEAGUE.id ? [LEAGUE] : []));
  }
  if (url.pathname === '/rest/v1/league_invites') {
    assertEquals(eq(url, 'kind'), 'invite', 'invite rows only, never takeover codes');
    if (mode.invite === 'fail') return pgError();
    if (mode.invite === 'empty') return json([]);
    return json(eq(url, 'code') === INVITE.code ? [INVITE] : []);
  }
  if (url.pathname === '/rest/v1/league_members') {
    assertEquals(eq(url, 'league_id'), LEAGUE.id);
    if (method === 'HEAD') {
      // A real HEAD error carries no body.
      if (mode.count === 'fail') return new Response(null, { status: 500 });
      const n = mode.count === 'empty' ? 0 : members.length;
      return new Response(null, { status: 200, headers: { 'content-range': `*/${n}` } });
    }
    if (mode.existing === 'fail') return pgError();
    if (mode.existing === 'empty') return json([]);
    const user = eq(url, 'user_id');
    return json(members.includes(user ?? '') ? [{ user_id: user }] : []);
  }
  throw new Error(`unexpected request ${method} ${url.pathname}${url.search}`);
}

async function preview(code: string) {
  const hd = await load();
  const o = { log: console.log, error: console.error };
  console.log = console.error = () => {};
  try {
    const res = await hd(new Request('http://localhost/fn', {
      method: 'POST',
      headers: { 'content-type': 'application/json', Authorization: 'Bearer test.jwt.token' },
      body: JSON.stringify({ code }),
    }));
    return { status: res.status, body: await res.json() };
  } finally {
    Object.assign(console, o);
  }
}

/** Runs `fn` with one read switched to `m`, then puts everything back. */
async function withRead(read: Read, m: Mode, fn: () => Promise<void>) {
  mode[read] = m;
  try {
    await fn();
  } finally {
    mode[read] = 'ok';
    members = [...MEMBERS];
  }
}

Deno.test({
  name: 'preview-league: a failed read is the generic 500; a read that finds nothing keeps today\'s answer',
  sanitizeResources: false,
  sanitizeOps: false,
  async fn(t) {
    const original = globalThis.fetch;
    globalThis.fetch = stubFetch as typeof fetch;
    try {
      await t.step('baseline: today\'s answers with every read working', async () => {
        for (const code of ['LEAGUECODE', 'INVITECODE', 'leaguecode']) {
          const r = await preview(code);
          assertEquals([r.status, r.body.found, r.body.league.name, r.body.league.current_members], [200, true, 'Read Errors League', 3], code);
          assertEquals([r.body.joinable, r.body.reason], [false, 'league_full'], code);
        }
        assertEquals(await preview('NOSUCHCODE'), INVALID);
        members = [...MEMBERS.slice(0, 2), VIEWER];
        assertEquals((await preview('LEAGUECODE')).body.reason, 'already_member');
        members = [...MEMBERS];
      });

      await t.step('1. leagues by invite_code', async () => {
        await withRead('leagueByCode', 'fail', async () => {
          assertEquals(await preview('LEAGUECODE'), GENERIC_500);
          assertEquals(await preview('NOSUCHCODE'), GENERIC_500, 'every code takes this read first');
        });
        await withRead('leagueByCode', 'empty', async () => {
          assertEquals(await preview('LEAGUECODE'), INVALID, 'no row: on to the next kind of code, then unknown');
          assertEquals((await preview('INVITECODE')).body.found, true, 'an invite code still resolves');
        });
      });

      await t.step('2. league_invites (kind \'invite\')', async () => {
        await withRead('invite', 'fail', async () => {
          assertEquals(await preview('INVITECODE'), GENERIC_500);
          assertEquals(await preview('NOSUCHCODE'), GENERIC_500);
          assertEquals((await preview('LEAGUECODE')).status, 200, 'a league\'s own code never takes this read');
        });
        await withRead('invite', 'empty', async () => {
          assertEquals(await preview('INVITECODE'), INVALID);
        });
      });

      await t.step('3. leagues by id after an invite row', async () => {
        await withRead('inviteLeague', 'fail', async () => {
          assertEquals(await preview('INVITECODE'), GENERIC_500);
          assertEquals((await preview('LEAGUECODE')).status, 200, 'a league\'s own code never takes this read');
        });
        await withRead('inviteLeague', 'empty', async () => {
          assertEquals(await preview('INVITECODE'), INVALID, 'the league was deleted in between: unknown code');
        });
      });

      await t.step('4. the member count', async () => {
        await withRead('count', 'fail', async () => {
          // Unchecked, `count ?? 0` read this full league as empty and joinable.
          assertEquals(await preview('LEAGUECODE'), GENERIC_500);
          assertEquals(await preview('INVITECODE'), GENERIC_500);
        });
        await withRead('count', 'empty', async () => {
          const r = await preview('LEAGUECODE');
          assertEquals([r.status, r.body.league.current_members, r.body.joinable, r.body.reason], [200, 0, true, null]);
        });
      });

      await t.step('5. the caller\'s own member row', async () => {
        members = [...MEMBERS.slice(0, 2), VIEWER];
        await withRead('existing', 'fail', async () => {
          // Unchecked, a member read as a stranger.
          assertEquals(await preview('LEAGUECODE'), GENERIC_500);
          assertEquals(await preview('INVITECODE'), GENERIC_500);
        });
        members = [...MEMBERS.slice(0, 2), VIEWER];
        await withRead('existing', 'empty', async () => {
          const r = await preview('LEAGUECODE');
          assertEquals([r.status, r.body.found, r.body.reason], [200, true, 'league_full'], 'no row: not a member');
        });
      });

      await t.step('and back: every read working again gives today\'s answers', async () => {
        assertEquals((await preview('LEAGUECODE')).body.reason, 'league_full');
        assertEquals((await preview('INVITECODE')).body.league.current_members, 3);
        assertEquals(await preview('NOSUCHCODE'), INVALID);
      });
    } finally {
      globalThis.fetch = original;
    }
  },
});

Deno.test('restore env', () => {
  for (const [k, v] of SAVED_ENV) {
    if (v === undefined) Deno.env.delete(k);
    else Deno.env.set(k, v);
  }
});

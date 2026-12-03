/**
 * preview-league (signed in) and personal invites (20261221000000; build spec section 6b and section 8, "The invite
 * page" and parity). The REAL index.ts runs with Deno.serve captured, and its fetch is answered by a tiny PostgREST
 * stand-in over a REAL database: the whole migration chain on PGlite. So the codes, the member list and
 * member_invite_resolve are the real ones, and parity with join_league_by_code and invite_preview_lookup is checked
 * against the same rows.
 *
 *   deno test --frozen --allow-read --allow-env --allow-sys --allow-run --no-check supabase/tests/preview_league_member_code.test.ts
 *
 * What it proves:
 *   - a member's code names THAT member; a league's own code and an old invite row name nobody (no longer the
 *     commissioner);
 *   - a dead member's code (owner left / seat deleted) reads exactly like an unknown code, doing the same work;
 *   - an error from member_invite_resolve is the generic 500, never "invalid code" (CLAUDE.md success signals #5);
 *   - the league object carries no field beyond today's (no crest);
 *   - parity: each kind of code gives the same league or the same refusal from preview-league, invite_preview_lookup
 *     and join_league_by_code.
 */
import { assert, assertEquals, assertFalse } from 'jsr:@std/assert';
import { crestsDb, lid, type Row, uid } from './crests_harness.ts';

const FAKE_ENV: Record<string, string> = {
  SUPABASE_URL: 'http://stub.supabase.test',
  SB_PUBLISHABLE_KEY: 'test-publishable-not-a-secret',
  SB_SECRET_KEY_INTERNAL: 'test-internal-key-not-a-secret',
};
const SAVED_ENV = new Map(Object.keys(FAKE_ENV).map((k) => [k, Deno.env.get(k)]));
for (const [k, v] of Object.entries(FAKE_ENV)) Deno.env.set(k, v);

const SALT = 'test-salt-0123456789abcdef-not-a-real-one';
const VIEWER = uid(77);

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

Deno.test({
  name: 'preview-league: personal invites (a PostgREST stand-in over the PGlite chain)',
  sanitizeResources: false,
  sanitizeOps: false,
  async fn(t) {
    const h = await crestsDb();
    const { q, one, as } = h;
    await q(`select vault.create_secret($1, 'invite_preview_ip_salt')`, [SALT]);
    const [A, B, C] = [1, 2, 3].map(uid);
    for (const [u, n] of [[A, 'ann'], [B, 'bob'], [C, 'cat'], [VIEWER, 'viv']]) await h.user(u, n);
    const L = lid(201), LT = lid(202);
    await q(`insert into leagues (id, name, commissioner_id, invite_code, num_participants, league_type)
             values ($1, 'Preview League', $2, 'PREVIEWLG2', 8, 'matchup')`, [L, A]);
    for (const [m, role] of [[A, 'commissioner'], [B, 'member'], [C, 'member']]) {
      await q(`insert into league_members (league_id, user_id, role) values ($1, $2, $3)`, [L, m, role]);
    }
    await q(`insert into league_invites (league_id, inviter_id, invited_identifier, code, status)
             values ($1, $2, 'x', 'PREVIEWIN2', 'pending')`, [L, A]);
    const codeOf = async (u: string) =>
      (await as('authenticated', u, () => one(`select public.my_league_invite($1) r`, [L]))).r.code as string;
    const codeB = await codeOf(B), codeC = await codeOf(C);
    // A takeover code in another (drafted) league.
    await h.league(LT, A, [A, B, C, uid(4)]);
    await q(`update league_members set deleted_at = now() where league_id = $1 and user_id = $2`, [LT, uid(4)]);
    const takeover = (await as('authenticated', A, () => one(`select public.create_takeover_invite($1, $2) r`, [LT, uid(4)]))).r.code;

    // ---- the PostgREST stand-in ----------------------------------------------------------------------
    let rpcFails = false;
    /** The by-id leagues read (after member_invite_resolve): 'fail' = a PostgREST error, 'empty' = no row. */
    let leaguesById: 'ok' | 'fail' | 'empty' = 'ok';
    const requests: string[] = [];
    const json = (b: unknown, status = 200, extra: Record<string, string> = {}) =>
      new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json', ...extra } });
    const eq = (u: URL, col: string) => {
      const v = u.searchParams.get(col);
      return v?.startsWith('eq.') ? v.slice(3) : null;
    };
    const original = globalThis.fetch;
    globalThis.fetch = (async (input: Request | URL | string, init?: RequestInit) => {
      const req = input instanceof Request ? input : new Request(String(input), init);
      const url = new URL(req.url);
      const method = req.method.toUpperCase();
      requests.push(`${method} ${url.pathname}`);
      if (url.pathname === '/auth/v1/user') return json({ id: VIEWER, aud: 'authenticated' });
      if (url.pathname === '/rest/v1/rpc/check_and_bump_rate_limit') return json(true);
      if (url.pathname === '/rest/v1/rpc/member_invite_resolve') {
        if (rpcFails) return json({ code: '57014', message: 'canceling statement due to statement timeout' }, 500);
        const body = await req.json();
        return json((await one(`select public.member_invite_resolve($1) r`, [body.p_code])).r);
      }
      if (url.pathname === '/rest/v1/leagues') {
        const code = eq(url, 'invite_code'), id = eq(url, 'id');
        if (id !== null && leaguesById === 'fail') {
          return json({ code: '57014', message: 'canceling statement due to statement timeout' }, 500);
        }
        if (id !== null && leaguesById === 'empty') return json([]);
        return json(code !== null ? await q(`select * from leagues where invite_code = $1`, [code])
          : await q(`select * from leagues where id = $1`, [id]));
      }
      if (url.pathname === '/rest/v1/league_invites') {
        return json(await q(`select * from league_invites where code = $1 and kind = $2`, [eq(url, 'code'), eq(url, 'kind')]));
      }
      if (url.pathname === '/rest/v1/league_members') {
        const league = eq(url, 'league_id'), user = eq(url, 'user_id');
        if (method === 'HEAD') {
          const n = Number((await one(`select count(*) n from league_members where league_id = $1`, [league])).n);
          return new Response(null, { status: 200, headers: { 'content-range': `*/${n}` } });
        }
        return json(await q(`select user_id from league_members where league_id = $1 and user_id = $2`, [league, user]));
      }
      if (url.pathname === '/rest/v1/user_profiles') {
        assertEquals(url.searchParams.get('select'), 'username', 'one column');
        return json(await q(`select username from user_profiles where id = $1`, [eq(url, 'id')]));
      }
      throw new Error(`unexpected request ${method} ${url.pathname}${url.search}`);
    }) as typeof fetch;

    const preview = async (code: string) => {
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
    };
    const work = async (code: string) => {
      requests.length = 0;
      await preview(code);
      return [...requests];
    };

    try {
      await t.step('a member\'s code names that member, and nobody else', async () => {
        const r = await preview(codeB);
        assertEquals(r.status, 200);
        assertEquals(r.body.found, true);
        assertEquals(r.body.league.name, 'Preview League');
        assertEquals(r.body.league.inviter, 'bob');
        assertEquals((await preview(codeC.toLowerCase())).body.league.inviter, 'cat', 'the handler upper-cases');
      });

      await t.step('a league\'s own code and an old invite row name nobody (no longer the commissioner)', async () => {
        for (const code of ['PREVIEWLG2', 'PREVIEWIN2']) {
          const r = await preview(code);
          assertEquals([r.status, r.body.found, r.body.league.name, r.body.league.inviter], [200, true, 'Preview League', null], code);
        }
        assertFalse((await work('PREVIEWLG2')).includes('GET /rest/v1/user_profiles'), 'no profile read at all');
      });

      await t.step('the league object carries no field beyond today\'s (no crest)', async () => {
        const r = await preview(codeB);
        assertEquals(Object.keys(r.body).sort(), ['found', 'joinable', 'league', 'reason']);
        assertEquals(Object.keys(r.body.league).sort(), ['budget_amount', 'budget_mode', 'current_members', 'draft_date',
          'draft_status', 'duration_days', 'inviter', 'league_type', 'name', 'notional_per_slot', 'num_participants', 'num_weeks',
          'stake_mode']);
      });

      await t.step('a dead member\'s code reads exactly like an unknown code, doing the same work', async () => {
        await q(`update league_members set deleted_at = now() where league_id = $1 and user_id = $2`, [L, C]);
        const dead = await preview(codeC), unknown = await preview('NOSUCHCODE');
        assertEquals(dead, unknown);
        assertEquals(dead, { status: 200, body: { found: false, reason: 'invalid_code' } });
        assertEquals(await work(codeC), await work('NOSUCHCODE'));
        assertFalse((await work(codeC)).some((r) => r.includes('league_members') || r.includes('user_profiles')));
        // The owner who left (row gone) is the same.
        await q(`delete from league_members where league_id = $1 and user_id = $2`, [L, C]);
        assertEquals(await preview(codeC), unknown);
        await q(`insert into league_members (league_id, user_id, role) values ($1, $2, 'member')`, [L, C]);
        assertEquals((await preview(codeC)).body.league.inviter, 'cat', 'back in the league, the same code works');
      });

      await t.step('a takeover code is still unknown here', async () => {
        assertEquals(await preview(takeover), { status: 200, body: { found: false, reason: 'invalid_code' } });
      });

      await t.step('an error from member_invite_resolve is the generic 500, never "invalid code"', async () => {
        rpcFails = true;
        try {
          const r = await preview('NOSUCHCODE');
          assertEquals(r, { status: 500, body: { error: 'unhandled', message: 'Something went wrong. Please try again.' } });
          // A league's code never reaches the rpc, so it still answers.
          assertEquals((await preview('PREVIEWLG2')).status, 200);
        } finally {
          rpcFails = false;
        }
      });

      await t.step('the league read after member_invite_resolve: an error is the generic 500, no row is invalid_code', async () => {
        // Copilot on #685: the read's { error } was dropped, so a failed read fell through to "invalid code"
        // (CLAUDE.md, success signals #5).
        try {
          leaguesById = 'fail';
          assertEquals(await preview(codeB), { status: 500, body: { error: 'unhandled', message: 'Something went wrong. Please try again.' } });
          // A league's own code never takes that read, so it still answers.
          assertEquals((await preview('PREVIEWLG2')).status, 200);
          // A read that succeeds and finds no row (the league deleted in between) is an unknown code.
          leaguesById = 'empty';
          assertEquals(await preview(codeB), { status: 200, body: { found: false, reason: 'invalid_code' } });
        } finally {
          leaguesById = 'ok';
        }
        assertEquals((await preview(codeB)).body.league.inviter, 'bob', 'and back');
      });

      await t.step('parity: each kind of code, the same league or refusal from preview-league, the no-sign-in page and the join', async () => {
        await q(`delete from invite_preview_limits`);
        await q(`update league_members set deleted_at = now() where league_id = $1 and user_id = $2`, [L, C]);
        const cases: [string, boolean][] = [
          ['PREVIEWLG2', true], ['PREVIEWIN2', true], [codeB, true], [codeC, false], [takeover, false], ['NOSUCHCODE', false],
        ];
        let n = 300;
        for (const [code, found] of cases) {
          const p = await preview(code);
          const page = (await one(`select public.invite_preview_lookup($1, '203.0.113.50') r`, [code])).r;
          const j = (await one(`select public.join_league_by_code($1, $2) r`, [code, uid(n++)])).r;
          if (found) {
            assertEquals(p.body.league.name, 'Preview League', code);
            assertEquals([page.status, page.name], ['found', 'Preview League'], code);
            assertEquals(j, { ok: true, league: { id: L, name: 'Preview League' } }, code);
            assertEquals(p.body.league.inviter, page.inviter, `${code}: the same inviter on both pages`);
          } else {
            assertEquals(p.body, { found: false, reason: 'invalid_code' }, code);
            assertEquals(page, { status: 'not_found' }, code);
            assertEquals(j, { ok: false, reason: 'invalid_code' }, code);
          }
        }
        assertEquals((await q(`select inviter_id from league_invite_credits where league_id = $1`, [L])).map((r: Row) => r.inviter_id), [B],
          'one credit: the member\'s code only');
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

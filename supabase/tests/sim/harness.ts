/**
 * Doors for the simulator (not a test): a PostgREST over PGlite (each request runs as service_role,
 * one at a time) and a fake Alpaca, installed over globalThis.fetch, plus a loader that captures a
 * real handler's Deno.serve callback. Lifted from snapshot_window_handlers.pglite.test.ts (that file
 * keeps its own copy; this one is the simulator's).
 */
import type { PGlite } from 'npm:@electric-sql/pglite@0.2';
import { assert } from 'jsr:@std/assert';

export type Row = Record<string, unknown>;
const ident = (s: string) => `"${s.trim().replaceAll('"', '').replaceAll('""', '"')}"`;
const JSON_H = { 'content-type': 'application/json' };

/** One `col.op.value` term (the part after `col=`) as SQL; `p` binds a parameter. */
function termSql(col: string, raw: string, p: (v: unknown) => string): string {
  let v = raw;
  let neg = false;
  if (v.startsWith('not.')) { neg = true; v = v.slice(4); }
  const dot = v.indexOf('.');
  const op = v.slice(0, dot), arg = v.slice(dot + 1);
  const c = ident(col);
  let sql: string;
  switch (op) {
    // A boolean literal goes in as SQL: PGlite will not bind the TEXT 'false' to a boolean column
    // (the same rule as snapshot_window_handlers.pglite.test.ts). Handlers filter `.eq('is_playoff', false)`.
    case 'eq': sql = arg === 'true' || arg === 'false' ? `${c} = ${arg}` : `${c} = ${p(arg)}`; break;
    case 'neq': sql = arg === 'true' || arg === 'false' ? `${c} <> ${arg}` : `${c} <> ${p(arg)}`; break;
    case 'lt': sql = `${c} < ${p(arg)}`; break;
    case 'lte': sql = `${c} <= ${p(arg)}`; break;
    case 'gt': sql = `${c} > ${p(arg)}`; break;
    case 'gte': sql = `${c} >= ${p(arg)}`; break;
    case 'like': sql = `${c}::text like ${p(arg.replaceAll('*', '%'))}`; break;
    case 'ilike': sql = `${c}::text ilike ${p(arg.replaceAll('*', '%'))}`; break;
    case 'is': sql = `${c} is ${arg === 'null' ? 'null' : arg === 'true' ? 'true' : 'false'}`; break;
    case 'in': {
      const items = arg.replace(/^\(|\)$/g, '').split(',').map((s) => s.replace(/^"|"$/g, ''));
      sql = `${c} in (${items.map(p).join(', ')})`;
      break;
    }
    default: throw new Error(`fake PostgREST: unsupported filter ${col}=${raw}`);
  }
  return neg ? `not (${sql})` : sql;
}

/** Split `a.eq.1,and(b.eq.2,c.lt.3)` on top-level commas. */
function splitTop(s: string): string[] {
  const out: string[] = [];
  let depth = 0, cur = '';
  for (const ch of s) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { out.push(cur); cur = ''; } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

/** PostgREST's or=(...) / and=(...) group (also nested `and(...)` / `or(...)`), as SQL. */
function groupSql(kind: 'or' | 'and', inner: string, p: (v: unknown) => string): string {
  const terms = splitTop(inner).map((t) => {
    const g = /^(or|and)\((.*)\)$/.exec(t);
    if (g) return groupSql(g[1] as 'or' | 'and', g[2], p);
    const i = t.indexOf('.');
    return termSql(t.slice(0, i), t.slice(i + 1), p);
  });
  return `(${terms.join(kind === 'or' ? ' or ' : ' and ')})`;
}

function whereOf(url: URL, params: unknown[]): string {
  const skip = new Set(['select', 'order', 'limit', 'offset', 'on_conflict', 'columns']);
  const parts: string[] = [];
  const p = (v: unknown) => { params.push(v); return `$${params.length}`; };
  for (const [col, raw] of url.searchParams) {
    if (skip.has(col) || col.includes('.')) continue; // `rel.col` filters belong to an embedded resource (selectOf)
    if (col === 'or' || col === 'and') { parts.push(groupSql(col, raw.replace(/^\(|\)$/g, ''), p)); continue; }
    parts.push(termSql(col, raw, p));
  }
  return parts.length ? ` where ${parts.join(' and ')}` : '';
}

/**
 * The select list, with PostgREST's to-one embeds: `rel(a,b)` or `rel!inner(a,b)`, joined on
 * `<singular rel>_id` of the base table = rel.id (leagues -> league_id). `!inner` also keeps only
 * base rows whose related row passes the `rel.col=op.val` filters in the query string.
 */
function selectOf(url: URL, table: string, params: unknown[]): { sel: string; inner: string[] } {
  const p = (v: unknown) => { params.push(v); return `$${params.length}`; };
  const raw = (url.searchParams.get('select') ?? '*').replace(/\s+/g, ' ').trim();
  const cols: string[] = [];
  const inner: string[] = [];
  for (const tok of splitTop(raw)) {
    const t = tok.trim();
    const m = /^(\w+)(!inner)?\((.*)\)$/.exec(t);
    if (!m) { cols.push(t === '*' ? '*' : ident(t)); continue; }
    const [, rel, isInner, list] = m;
    const fk = `${rel.replace(/s$/, '')}_id`;
    const inList = splitTop(list).map((c) => (c.trim() === '*' ? '*' : ident(c))).join(', ');
    cols.push(`(select to_jsonb(e) from (select ${inList} from public.${ident(rel)} where ${ident(rel)}."id" = ${table}.${ident(fk)}) e) as ${ident(rel)}`);
    if (isInner) {
      const terms: string[] = [];
      for (const [key, val] of url.searchParams) {
        if (key.startsWith(`${rel}.`)) terms.push(termSql(key.slice(rel.length + 1), val, p));
      }
      inner.push(`exists (select 1 from public.${ident(rel)} where ${ident(rel)}."id" = ${table}.${ident(fk)}${terms.map((x) => ` and ${x}`).join('')})`);
    }
  }
  return { sel: cols.join(', '), inner };
}

function orderOf(url: URL): string {
  const o = url.searchParams.get('order');
  if (!o) return '';
  return ' order by ' + o.split(',').map((t) => {
    const [c, ...mods] = t.split('.');
    return `${ident(c)} ${mods.filter((m) => m === 'asc' || m === 'desc').join(' ')} ${mods.includes('nullsfirst') ? 'nulls first' : mods.includes('nullslast') ? 'nulls last' : ''}`;
  }).join(', ');
}

/**
 * The one request that asks for something the database no longer has ON PURPOSE: push.ts looks for a
 * token in the column 20261017000000 dropped, and treats "no such column" as "no token" (its own
 * comment says so). One exact request, never a kind of error: anything else is a gap.
 */
const KNOWN_MISSING = (method: string, url: URL, code: string) =>
  method === 'GET' && url.pathname === '/rest/v1/user_profiles' && url.searchParams.get('select') === 'expo_push_token' && code === '42703';

export class Rest {
  calls: string[] = [];
  /**
   * Requests this stand-in could not answer as production would: a shape it does not know, an address
   * it does not serve, or a column, table or function the database does not have. The caller only sees a
   * refusal and may carry on, so each is kept here and fails the run (rubric_checks.ts, checkGateway).
   */
  gaps: string[] = [];
  /** A table whose PATCH fails (a resolved PostgREST error, as a real write failure would be). */
  failPatchOn: string | null = null;
  private chain: Promise<unknown> = Promise.resolve();
  constructor(readonly db: PGlite) {}

  /** Run `fn` after every queued request and before any later one (direct SQL as the table owner). */
  exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn);
    this.chain = run.catch(() => {});
    return run;
  }
  /** Resolves when no request is queued or running, letting fire-and-forget work a handler started finish first. */
  async idle() { for (let i = 0; i < 5; i++) { await new Promise((r) => setTimeout(r, 0)); await this.chain; } }

  /** One request at a time: each runs as service_role, like the handlers' secret key. */
  handle(method: string, url: URL, headers: Headers, body: unknown): Promise<Response> {
    const run = this.chain.then(async () => {
      const who = identify(headers);
      if (who.role === 'service_role') await this.db.exec('set role service_role');
      else {
        await this.db.query(`select set_config('request.jwt.claims', $1, false)`, [who.claims]);
        await this.db.exec(`set role ${who.role}`);
      }
      try {
        return await this.dispatch(method, url, headers, body);
      } catch (e) {
        const own = (e as { code?: string }).code; // none: this file threw it, the database did not
        const code = String(own ?? 'XX000');
        // class 42 is "syntax error or no such thing"; 42501 is a permission refusal, which is an answer
        if (own === undefined || (code.startsWith('42') && code !== '42501' && !KNOWN_MISSING(method, url, code))) {
          this.gaps.push(`${method} ${url.pathname}: ${String((e as Error).message ?? e)}`);
        }
        const status = code === '42501' ? (who.role === 'anon' ? 401 : 403) : code.startsWith('23') ? 409 : 400;
        return new Response(JSON.stringify({ message: String((e as Error).message ?? e), code }), { status, headers: JSON_H });
      } finally {
        await this.db.exec('reset role');
        if (who.role !== 'service_role') await this.db.exec(`select set_config('request.jwt.claims', '', false)`);
      }
    });
    this.chain = run.catch(() => {});
    return run;
  }

  private async rows(sql: string, params: unknown[]): Promise<Row[]> {
    const r = await this.db.query<{ j: Row[] }>(sql, params);
    return r.rows[0]?.j ?? [];
  }

  private reply(rows: Row[], headers: Headers, status: number, total: number | null): Response {
    const h: Record<string, string> = { ...JSON_H };
    if (total !== null) h['content-range'] = rows.length ? `0-${rows.length - 1}/${total}` : `*/${total}`;
    if ((headers.get('accept') ?? '').includes('vnd.pgrst.object')) {
      if (rows.length !== 1) return new Response(JSON.stringify({ message: 'not one row', code: 'PGRST116' }), { status: 406, headers: h });
      return new Response(JSON.stringify(rows[0]), { status, headers: h });
    }
    return new Response(JSON.stringify(rows), { status, headers: h });
  }

  private async dispatch(method: string, url: URL, headers: Headers, body: unknown): Promise<Response> {
    const prefer = headers.get('prefer') ?? '';
    const wantCount = prefer.includes('count=exact');
    const wantRows = prefer.includes('return=representation');
    const path = url.pathname.replace(/^\/rest\/v1\//, '');
    this.calls.push(`${method} ${path}`);

    if (path.startsWith('rpc/')) {
      const fn = path.slice(4);
      const args = (body ?? {}) as Record<string, unknown>;
      const params: unknown[] = [];
      const named = Object.entries(args).map(([k, v]) => { params.push(v); return `${ident(k)} => $${params.length}`; }).join(', ');
      const meta = (await this.db.query<Row>(
        `select p.proretset, p.prorettype::regtype::text as rt from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname = $1`, [fn])).rows[0];
      if (!meta) this.gaps.push(`${method} ${url.pathname}: no such database function`);
      if (!meta) return new Response(JSON.stringify({ message: `function ${fn} not found`, code: 'PGRST202' }), { status: 404, headers: JSON_H });
      if (meta.proretset) {
        const rows = await this.rows(`select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) as j from public.${ident(fn)}(${named}) x`, params);
        return this.reply(rows, headers, 200, wantCount ? rows.length : null);
      }
      const r = await this.db.query<{ j: unknown }>(`select to_jsonb(public.${ident(fn)}(${named})) as j`, params);
      return new Response(meta.rt === 'void' ? 'null' : JSON.stringify(r.rows[0]?.j ?? null), { status: 200, headers: JSON_H });
    }

    const table = `public.${ident(path)}`;
    if (method === 'GET' || method === 'HEAD') {
      const params: unknown[] = [];
      const { sel, inner } = selectOf(url, table, params);
      let where = whereOf(url, params);
      if (inner.length) where += (where ? ' and ' : ' where ') + inner.join(' and ');
      const lim = url.searchParams.get('limit');
      const off = url.searchParams.get('offset');
      const rows = await this.rows(
        `select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) as j from (select ${sel} from ${table}${where}${orderOf(url)}` +
          `${lim ? ` limit ${Number(lim)}` : ''}${off ? ` offset ${Number(off)}` : ''}) x`, params);
      let total: number | null = null;
      if (wantCount) {
        const cp: unknown[] = [];
        total = Number((await this.db.query<Row>(`select count(*)::int as n from ${table}${whereOf(url, cp)}`, cp)).rows[0].n);
      }
      return this.reply(method === 'HEAD' ? [] : rows, headers, 200, total);
    }
    if (method === 'PATCH') {
      if (path === this.failPatchOn) {
        return new Response(JSON.stringify({ message: 'injected write failure', code: '57014' }), { status: 500, headers: JSON_H });
      }
      const params: unknown[] = [];
      const sets = Object.entries(body as Row).map(([k, v]) => { params.push(v); return `${ident(k)} = $${params.length}`; }).join(', ');
      const where = whereOf(url, params);
      const rows = await this.rows(`with x as (update ${table} set ${sets}${where} returning *) select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) as j from x`, params);
      return wantRows ? this.reply(rows, headers, 200, wantCount ? rows.length : null) : new Response(null, { status: 204 });
    }
    if (method === 'DELETE') {
      const params: unknown[] = [];
      const where = whereOf(url, params);
      // as production (pg-safeupdate): a delete with no filter is refused
      if (!where) return new Response(JSON.stringify({ message: 'DELETE requires a WHERE clause', code: '21000' }), { status: 400, headers: JSON_H });
      const rows = await this.rows(`with x as (delete from ${table}${where} returning *) select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) as j from x`, params);
      return wantRows ? this.reply(rows, headers, 200, wantCount ? rows.length : null) : new Response(null, { status: 204 });
    }
    if (method === 'POST') {
      const list = (Array.isArray(body) ? body : [body]) as Row[];
      const cols = url.searchParams.get('columns')?.split(',').map((c) => c.replaceAll('"', '').trim())
        ?? [...new Set(list.flatMap((r) => Object.keys(r)))];
      const colSql = cols.map(ident).join(', ');
      let conflict = '';
      const onConflict = url.searchParams.get('on_conflict');
      if (onConflict && prefer.includes('resolution=merge-duplicates')) {
        conflict = ` on conflict (${onConflict.split(',').map(ident).join(', ')}) do update set ` +
          cols.map((c) => `${ident(c)} = excluded.${ident(c)}`).join(', ');
      } else if (onConflict && prefer.includes('resolution=ignore-duplicates')) {
        conflict = ` on conflict (${onConflict.split(',').map(ident).join(', ')}) do nothing`;
      }
      const rows = await this.rows(
        `with x as (insert into ${table} (${colSql}) select ${colSql} from jsonb_populate_recordset(null::${table}, $1::jsonb)${conflict} returning *)
         select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) as j from x`, [JSON.stringify(list)]);
      return wantRows ? this.reply(rows, headers, 201, null) : new Response(null, { status: 201 });
    }
    throw new Error(`fake PostgREST: unsupported ${method} ${path}`);
  }
}

/** Every Alpaca URL the last firing requested (for the regular-unchanged and edge-path checks below). */
export let alpacaCalls: string[] = [];

/**
 * Alpaca: every requested symbol has a daily bar on the requested session (open 100, close 110),
 * and (the history read of a non-regular schedule's week edges, ../functions/_shared/week-edge-price.ts)
 * a 1-minute bar at the START of any asked range (open 101, close 999) and in the minute of its END
 * (open 999, close 110). So the open of the first bar at or after the window open is 101 and the
 * close of the last bar before the window close is 110; a 999 anywhere means the wrong field was read.
 */
export function alpaca(url: URL): Response {
  alpacaCalls.push(url.href);
  const history = /^\/v2\/stocks\/([^/]+)\/bars$/.exec(url.pathname);
  if (history) {
    const desc = url.searchParams.get('sort') === 'desc';
    const at = Date.parse(url.searchParams.get(desc ? 'end' : 'start')!);
    const t = new Date(Math.floor(at / 60_000) * 60_000).toISOString();
    const bar = desc ? { t, o: 999, h: 999, l: 110, c: 110, v: 100 } : { t, o: 101, h: 999, l: 101, c: 999, v: 100 };
    return new Response(JSON.stringify({ bars: [bar], symbol: history[1], next_page_token: null }), { status: 200, headers: JSON_H });
  }
  if (url.pathname === '/v2/stocks/bars') {
    const symbols = (url.searchParams.get('symbols') ?? '').split(',').filter(Boolean);
    const start = url.searchParams.get('start')!;
    const bars = Object.fromEntries(symbols.map((s) => [s, [{ t: `${start}T05:00:00Z`, o: 100, h: 111, l: 99, c: 110, v: 1000 }]]));
    return new Response(JSON.stringify({ bars, next_page_token: null }), { status: 200, headers: JSON_H });
  }
  if (url.pathname.endsWith('/trades/latest')) return new Response(JSON.stringify({ trades: {} }), { status: 200, headers: JSON_H });
  if (url.pathname.endsWith('/quotes/latest')) return new Response(JSON.stringify({ quotes: {} }), { status: 200, headers: JSON_H });
  return new Response('{}', { status: 404, headers: JSON_H });
}

export interface Gateway {
  /** Answer a data.alpaca.markets request (defaults to the small stub above). */
  alpaca?: (url: URL, signal?: AbortSignal | null) => Response | Promise<Response>;
  /** Around every request (hanging.ts: a run the server stopped is not answered any more). */
  around?: (work: () => Promise<Response>) => Promise<Response>;
  /** Called once per request through the gateway (the simulator advances its clock 1 ms here). */
  onRequest?: () => void;
  /** Does an injected fault break this database request? It is then answered 503 and never reaches the database. */
  breaks?: (method: string, url: URL, headers: Headers, body: string) => boolean;
  /** Handler instance tag (see load). */
  tag?: string;
  /** Called for every request and reply (the full log). */
  log?: (e: { method: string; url: string; status: number; reqBody?: unknown; resBody?: string; /** The signed-in manager who sent it, if one did. */ user?: string; /** What `mark` said when the request came in. */ since?: number }) => void;
  /** Read as each request comes in and handed to `log` with its reply (the simulator counts injected faults here). */
  mark?: () => number;
}

/** A signed-in manager's token in this world: `sim.<uuid>`; the gateway turns it into claims. */
export const userToken = (uid: string) => `sim.${uid}`;
export const PUBLISHABLE = 'sim-publishable-key-not-a-secret';
export const SIM_PASSWORD = 'sim-password-not-a-secret';
const authUser = (uid: string) => ({
  id: uid, aud: 'authenticated', role: 'authenticated', email: `${uid}@sim.test`,
  app_metadata: { provider: 'email', providers: ['email'] }, user_metadata: {},
  identities: [{ id: uid, identity_id: uid, user_id: uid, provider: 'email' }],
});
/**
 * Who a request is, from its Authorization (else apikey) header, as the real gateway does:
 * a user token -> role authenticated with that user's claims (row rules in force); a secret key ->
 * service_role; anything else (the publishable key) -> anon.
 */
export function identify(headers: Headers): { role: 'service_role' | 'authenticated' | 'anon'; claims: string; uid?: string } {
  const bearer = (headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '') || (headers.get('apikey') ?? '');
  const secrets = [FAKE_ENV.SB_SECRET_KEY_CRON, FAKE_ENV.SB_SECRET_KEY_INTERNAL];
  if (secrets.includes(bearer) || secrets.includes(headers.get('apikey') ?? '') && !bearer.startsWith('sim.')) return { role: 'service_role', claims: '' };
  if (bearer.startsWith('sim.')) {
    const uid = bearer.slice(4);
    return { role: 'authenticated', uid, claims: JSON.stringify({ sub: uid, role: 'authenticated', aud: 'authenticated' }) };
  }
  return { role: 'anon', claims: JSON.stringify({ role: 'anon' }) };
}

export function install(rest: Rest, gw: Gateway = {}): () => void {
  const original = globalThis.fetch;
  const answer = async (input: Request | URL | string, init?: RequestInit): Promise<Response> => {
    gw.onRequest?.();
    const since = gw.mark?.();
    const req = input instanceof Request ? input : null;
    const url = new URL(req ? req.url : String(input));
    const method = (req?.method ?? init?.method ?? 'GET').toUpperCase();
    const headers = new Headers(req ? req.headers : init?.headers);
    const raw = req ? await req.text() : (init?.body as string | undefined);
    const body = raw ? JSON.parse(raw) : undefined;
    const done = async (r: Response | Promise<Response>) => {
      const res = await r;
      if (gw.log) gw.log({ method, url: url.href, status: res.status, reqBody: body, resBody: (await res.clone().text()).slice(0, 4000), user: identify(headers).uid, since });
      return res;
    };
    if (url.hostname === 'data.alpaca.markets') {
      const res = await (gw.alpaca ?? alpaca)(url, init?.signal);
      if (res.status === 404 && (await res.clone().text()).includes('no such endpoint')) rest.gaps.push(`${method} ${url.pathname}: the price world does not serve it`);
      return done(res);
    }
    if (url.pathname.startsWith('/rest/v1/') && gw.breaks?.(method, url, headers, raw ?? '')) return done(new Response(JSON.stringify({ code: 'SIM503', message: 'injected fault' }), { status: 503, headers: JSON_H }));
    if (url.pathname.startsWith('/rest/v1/')) return done(rest.handle(method, url, headers, body));
    if (url.pathname === '/auth/v1/user') {
      const who = identify(headers);
      if (who.role !== 'authenticated') return done(new Response(JSON.stringify({ message: 'invalid JWT', code: 401 }), { status: 401, headers: JSON_H }));
      return done(new Response(JSON.stringify(authUser(who.uid!)), { status: 200, headers: JSON_H }));
    }
    // a password sign-in (the account-deletion proof): every simulated account's password is SIM_PASSWORD
    if (url.pathname === '/auth/v1/token' && url.searchParams.get('grant_type') === 'password') {
      const email = String((body as { email?: string } | undefined)?.email ?? '');
      const uid = email.replace(/@sim\.test$/, '');
      const good = email.endsWith('@sim.test') && (body as { password?: string }).password === SIM_PASSWORD;
      return done(new Response(JSON.stringify(good
        ? { access_token: userToken(uid), token_type: 'bearer', expires_in: 3600, refresh_token: 'sim-refresh', user: authUser(uid) }
        : { error: 'invalid_grant', error_description: 'Invalid login credentials' }), { status: good ? 200 : 400, headers: JSON_H }));
    }
    if (url.pathname === '/auth/v1/logout') return done(new Response(null, { status: 204 }));
    const adminUser = /^\/auth\/v1\/admin\/users\/([0-9a-f-]+)$/.exec(url.pathname);
    if (adminUser) {
      if (identify(headers).role !== 'service_role') return done(new Response(JSON.stringify({ message: 'not admin' }), { status: 401, headers: JSON_H }));
      if (method === 'DELETE') {
        await rest.exclusive(() => rest.db.query(`delete from auth.users where id = $1`, [adminUser[1]]));
        return done(new Response('{}', { status: 200, headers: JSON_H }));
      }
      return done(new Response(JSON.stringify(authUser(adminUser[1])), { status: 200, headers: JSON_H }));
    }
    if (url.pathname.startsWith('/functions/v1/')) {
      // The door the app uses (supabase.functions.invoke): the real handler, in-process, with the
      // caller's own headers. The handler's own fetches come back through this same gateway.
      const fn = url.pathname.slice('/functions/v1/'.length).split('/')[0];
      const handler = await load(fn, gw.tag ?? '');
      return done(handler(new Request(url, { method, headers, body: raw })));
    }
    if (url.hostname === 'exp.host') return done(new Response(JSON.stringify({ data: [{ status: 'ok', id: 'sim-ticket' }] }), { status: 200, headers: JSON_H }));
    rest.gaps.push(`${method} ${url.origin}${url.pathname}: nothing answers this address`);
    throw new Error(`unexpected fetch ${url}`);
  };
  globalThis.fetch = ((input: Request | URL | string, init?: RequestInit) => gw.around ? gw.around(() => answer(input, init)) : answer(input, init)) as typeof fetch;
  return () => { globalThis.fetch = original; };
}


export const CRON_KEY = 'test-cron-key-not-a-secret';
export const FAKE_ENV: Record<string, string> = {
  SB_SECRET_KEY_CRON: CRON_KEY,
  SUPABASE_URL: 'http://stub.supabase.test',
  SB_SECRET_KEY_INTERNAL: 'test-internal-key-not-a-secret',
  SB_PUBLISHABLE_KEY: 'sim-publishable-key-not-a-secret',
  ALPACA_API_KEY: 'test-alpaca-id',
  ALPACA_API_SECRET: 'test-alpaca-secret',
};
export function setFakeEnv() { for (const [k, v] of Object.entries(FAKE_ENV)) Deno.env.set(k, v); }

export type Handler = (req: Request) => Promise<Response>;
const handlers = new Map<string, Handler>();
/**
 * Load a real handler (its index.ts, unchanged). `tag` gives the entry module its OWN instance
 * (`index.ts?sim=<tag>`): module-level state in the entry file (the quote cache, symbols-search's
 * PriceCache) is then per tag, so two worlds in one process never share a cached price. Modules the
 * entry imports (`_shared/...`) are still shared; world_isolation.test.ts checks what that leaves.
 */
export async function load(fn: string, tag = ''): Promise<Handler> {
  const key = `${tag}:${fn}`;
  const cached = handlers.get(key);
  if (cached) return cached;
  let captured: Handler | undefined;
  const original = Deno.serve;
  // deno-lint-ignore no-explicit-any
  (Deno as any).serve = (h: Handler) => { captured = h; return {}; };
  try {
    await import(new URL(`../../functions/${fn}/index.ts${tag ? `?sim=${tag}` : ''}`, import.meta.url).href);
  } finally {
    Deno.serve = original;
  }
  assert(captured, `${fn}: index.ts did not call Deno.serve`);
  handlers.set(key, captured);
  return captured;
}

/** Fire one handler as the cron job would; returns its JSON body and console.error lines. */
export async function fire(
  db: PGlite, fn: string, opts: { gw?: Gateway; headers?: Record<string, string>; body?: unknown; method?: string } = {},
): Promise<{ body: Row; errors: string[]; rest: Rest; status: number }> {
  const h = await load(fn, opts.gw?.tag ?? '');
  alpacaCalls = [];
  const rest = new Rest(db);
  const restore = install(rest, opts.gw);
  const o = { log: console.log, error: console.error, warn: console.warn };
  const errors: string[] = [];
  console.log = console.warn = () => {};
  console.error = (...a: unknown[]) => { errors.push(a.map(String).join(' ')); };
  try {
    const res = await h(new Request('http://localhost/fn', {
      method: opts.method ?? 'POST', headers: opts.headers ?? { apikey: CRON_KEY, 'content-type': 'application/json' },
      body: JSON.stringify(opts.body ?? {}),
    }));
    const text = await res.text();
    let parsed: Row;
    try { parsed = JSON.parse(text); } catch { parsed = { _raw: text }; }
    return { body: parsed, errors, rest, status: res.status };
  } finally {
    Object.assign(console, o);
    restore();
  }
}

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

function whereOf(url: URL, params: unknown[]): string {
  const skip = new Set(['select', 'order', 'limit', 'offset', 'on_conflict', 'columns']);
  const parts: string[] = [];
  const p = (v: unknown) => { params.push(v); return `$${params.length}`; };
  for (const [col, raw] of url.searchParams) {
    if (skip.has(col)) continue;
    let v = raw;
    let neg = false;
    if (v.startsWith('not.')) { neg = true; v = v.slice(4); }
    const dot = v.indexOf('.');
    const op = v.slice(0, dot), arg = v.slice(dot + 1);
    let sql: string;
    switch (op) {
      case 'eq': sql = `${ident(col)} = ${p(arg)}`; break;
      case 'neq': sql = `${ident(col)} <> ${p(arg)}`; break;
      case 'lt': sql = `${ident(col)} < ${p(arg)}`; break;
      case 'lte': sql = `${ident(col)} <= ${p(arg)}`; break;
      case 'gt': sql = `${ident(col)} > ${p(arg)}`; break;
      case 'gte': sql = `${ident(col)} >= ${p(arg)}`; break;
      case 'is': sql = `${ident(col)} is ${arg === 'null' ? 'null' : arg === 'true' ? 'true' : 'false'}`; break;
      case 'in': {
        const items = arg.replace(/^\(|\)$/g, '').split(',').map((s) => s.replace(/^"|"$/g, ''));
        sql = `${ident(col)} in (${items.map(p).join(', ')})`;
        break;
      }
      default: throw new Error(`fake PostgREST: unsupported filter ${col}=${raw}`);
    }
    parts.push(neg ? `not (${sql})` : sql);
  }
  return parts.length ? ` where ${parts.join(' and ')}` : '';
}

function orderOf(url: URL): string {
  const o = url.searchParams.get('order');
  if (!o) return '';
  return ' order by ' + o.split(',').map((t) => {
    const [c, ...mods] = t.split('.');
    return `${ident(c)} ${mods.filter((m) => m === 'asc' || m === 'desc').join(' ')} ${mods.includes('nullsfirst') ? 'nulls first' : mods.includes('nullslast') ? 'nulls last' : ''}`;
  }).join(', ');
}

export class Rest {
  calls: string[] = [];
  /** A table whose PATCH fails (a resolved PostgREST error, as a real write failure would be). */
  failPatchOn: string | null = null;
  private chain: Promise<unknown> = Promise.resolve();
  constructor(private db: PGlite) {}

  /** One request at a time: each runs as service_role, like the handlers' secret key. */
  handle(method: string, url: URL, headers: Headers, body: unknown): Promise<Response> {
    const run = this.chain.then(async () => {
      await this.db.exec('set role service_role');
      try {
        return await this.dispatch(method, url, headers, body);
      } catch (e) {
        return new Response(JSON.stringify({ message: String((e as Error).message ?? e), code: 'XX000' }), { status: 400, headers: JSON_H });
      } finally {
        await this.db.exec('reset role');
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
      const where = whereOf(url, params);
      const sel = (url.searchParams.get('select') ?? '*').split(',').map((c) => (c.trim() === '*' ? '*' : ident(c))).join(', ');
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

export function install(rest: Rest): () => void {
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: Request | URL | string, init?: RequestInit) => {
    const req = input instanceof Request ? input : null;
    const url = new URL(req ? req.url : String(input));
    const method = (req?.method ?? init?.method ?? 'GET').toUpperCase();
    const headers = new Headers(req ? req.headers : init?.headers);
    const raw = req ? await req.text() : (init?.body as string | undefined);
    const body = raw ? JSON.parse(raw) : undefined;
    if (url.hostname === 'data.alpaca.markets') return alpaca(url);
    if (url.pathname.startsWith('/rest/v1/')) return rest.handle(method, url, headers, body);
    throw new Error(`unexpected fetch ${url}`);
  }) as typeof fetch;
  return () => { globalThis.fetch = original; };
}


export const CRON_KEY = 'test-cron-key-not-a-secret';
export const FAKE_ENV: Record<string, string> = {
  SB_SECRET_KEY_CRON: CRON_KEY,
  SUPABASE_URL: 'http://stub.supabase.test',
  SB_SECRET_KEY_INTERNAL: 'test-internal-key-not-a-secret',
  ALPACA_API_KEY: 'test-alpaca-id',
  ALPACA_API_SECRET: 'test-alpaca-secret',
};
export function setFakeEnv() { for (const [k, v] of Object.entries(FAKE_ENV)) Deno.env.set(k, v); }

export type Handler = (req: Request) => Promise<Response>;
const handlers = new Map<string, Handler>();
export async function load(fn: string): Promise<Handler> {
  const cached = handlers.get(fn);
  if (cached) return cached;
  let captured: Handler | undefined;
  const original = Deno.serve;
  // deno-lint-ignore no-explicit-any
  (Deno as any).serve = (h: Handler) => { captured = h; return {}; };
  try {
    await import(new URL(`../../functions/${fn}/index.ts`, import.meta.url).href);
  } finally {
    Deno.serve = original;
  }
  assert(captured, `${fn}: index.ts did not call Deno.serve`);
  handlers.set(fn, captured);
  return captured;
}

/** Fire one handler as the cron job would; returns its JSON body and console.error lines. */
export async function fire(db: PGlite, fn: string): Promise<{ body: Row; errors: string[]; rest: Rest }> {
  const h = await load(fn);
  alpacaCalls = [];
  const rest = new Rest(db);
  const restore = install(rest);
  const o = { log: console.log, error: console.error, warn: console.warn };
  const errors: string[] = [];
  console.log = console.warn = () => {};
  console.error = (...a: unknown[]) => { errors.push(a.map(String).join(' ')); };
  try {
    const res = await h(new Request('http://localhost/fn', {
      method: 'POST', headers: { apikey: CRON_KEY, 'content-type': 'application/json' }, body: '{}',
    }));
    return { body: await res.json(), errors, rest };
  } finally {
    Object.assign(console, o);
    restore();
  }
}

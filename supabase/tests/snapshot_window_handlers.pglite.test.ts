/**
 * The REAL snapshot-week-start and snapshot-week-end handlers (index.ts, not a copy) run against the
 * WHOLE migration chain in PGlite (full_chain.ts): the trading windows come from the real
 * trading_calendar_windows / trading_window_bounds under the schedule in force, and every read and
 * write the handlers make lands in the real tables (week_snapshots constraints included).
 *
 * HOW: Deno.serve is replaced during each import so the handler is captured, and globalThis.fetch is
 * replaced by (a) a small PostgREST over the PGlite database (each request runs as service_role, one
 * at a time) and (b) a fake Alpaca that prices every requested symbol. The handlers run on the real
 * clock, so each case uses a week two weeks back, with the calendar built around it.
 *
 * WHY THIS FILE EXISTS (review of #681, Copilot): "a valid mid-week-only portfolio" under a
 * non-regular schedule. If no snapshot row exists for a league-week, nothing has ever been written
 * against its stored window, yet snapshot-week-end refused it as stale (S12) whenever the stored
 * window was not the cut, and week-end never rewrote the window, so a mid-week buy could never be
 * closed or scored. Two ways to get there:
 *   - Copilot's case: everyone in cash at the week-start cut. That one does NOT strand: week-start
 *     rewrites the window BEFORE its "no holdings" exit (pinned below, so moving that exit up is
 *     caught);
 *   - no week-start run gets past the open while the week is live (a Monday and Tuesday market
 *     closure: every week-start firing, Monday and Tuesday, finds the week not yet due), or a calendar
 *     correction moves the cut after week-start rewrote an all-cash week. Those DID strand under
 *     `extended`, and week-end now rewrites the window itself when no row exists, the same rule
 *     week-start uses (planWeekWindow: rewrite only while no week_snapshots row exists).
 * Once rows exist, or once any matchup of the week is scored (process-week-results reads the stored
 * window, and an all-cash pair needs no row), a stored window that is not the cut is still refused
 * (the week was already measured on it). Under `regular` the nominal window is not stale, so week-end neither rewrites nor refuses it:
 * main's behaviour, pinned by the regular twin.
 *
 * Run: deno test --allow-read --allow-env supabase/tests/snapshot_window_handlers.pglite.test.ts
 */
import { assert, assertEquals, assertNotEquals } from 'jsr:@std/assert';
import { PGlite } from 'npm:@electric-sql/pglite@0.2';
import { loadChain } from './full_chain.ts';
import { etWallClockToUtc } from '../functions/_shared/week-window.ts';
import { weekWindow as nominalWeekWindow } from '../functions/_shared/schedule.ts';
import { EDGE_READ_BUDGET, EDGE_RUN_START_BY_MS, edgeRunClock, firingOffset } from '../functions/_shared/week-edge-price.ts';

const CRON_KEY = 'test-cron-key-not-a-secret';
const FAKE_ENV: Record<string, string> = {
  SB_SECRET_KEY_CRON: CRON_KEY,
  SUPABASE_URL: 'http://stub.supabase.test',
  SB_SECRET_KEY_INTERNAL: 'test-internal-key-not-a-secret',
  ALPACA_API_KEY: 'test-alpaca-id',
  ALPACA_API_SECRET: 'test-alpaca-secret',
};
const SAVED_ENV = new Map(Object.keys(FAKE_ENV).map((k) => [k, Deno.env.get(k)]));
for (const [k, v] of Object.entries(FAKE_ENV)) Deno.env.set(k, v);

type Row = Record<string, unknown>;
const DAY = 86_400_000;
const LEAGUE = '00000000-0000-4000-8000-0000000000a1';
const U1 = '00000000-0000-4000-8000-0000000000b1';
const U2 = '00000000-0000-4000-8000-0000000000b2';
const U3 = '00000000-0000-4000-8000-0000000000b3';
const U4 = '00000000-0000-4000-8000-0000000000b4';

// ---------------------------------------------------------------------------
// Dates: the target week W is the week two weeks before the real today.
// ---------------------------------------------------------------------------
const dateOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const todayMs = Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate());
const MON = todayMs - (((new Date(todayMs).getUTCDay() + 6) % 7) + 14) * DAY; // Monday of W, 00:00Z
const d = (offsetDays: number) => dateOf(MON + offsetDays * DAY); // 0 = Monday .. 4 = Friday
const at = (offsetDays: number, hourZ: number) => new Date(MON + offsetDays * DAY + hourZ * 3_600_000).toISOString();
const FLOOR = at(-1, 15); // the draft: Sunday before W, 15:00Z. Nominal week 1 = Tue..Fri of W.
const NOMINAL = nominalWeekWindow(new Date(FLOOR), 1);
const COVER_FROM = dateOf(MON - 28 * DAY);
const COVER_THROUGH = dateOf(MON + 42 * DAY);
const et = (date: string, time: string) => etWallClockToUtc(date, time).toISOString();
/** The cut's instants, judged from the schedules' own definitions (20261218000000). */
const regularCut = (openDay: string, closeDay: string) => [et(openDay, '09:30'), et(closeDay, '16:00')];
const extendedCut = (openDay: string, closeDay: string) => {
  const prev = dateOf(Date.parse(`${openDay}T00:00:00Z`) - DAY);
  return [et(prev, '21:00'), et(closeDay, '20:00')];
};
const isoOf = (v: unknown) => new Date(String(v)).toISOString();

// ---------------------------------------------------------------------------
// The database: the chain once, then a fresh copy per case.
// ---------------------------------------------------------------------------
let BASE: File | Blob | null = null;
async function freshDb(): Promise<PGlite> {
  if (!BASE) {
    const db0 = new PGlite();
    await loadChain(db0);
    BASE = await db0.dumpDataDir();
    await db0.close();
  }
  const db = new PGlite({ loadDataDir: BASE });
  await db.exec(`set timezone = 'UTC'`);
  return db;
}

interface Case {
  schedule: 'regular' | 'extended';
  closed?: string[]; // session dates with no trading (a closure)
  holderU2?: boolean; // U2 keeps a drafted position through the open (so week-start writes a row)
  holderU1?: boolean; // U1 keeps its drafted AAA through the open too
  scoredPair?: boolean; // a second matchup (U3 v U4, both in cash) already scored by process-week-results
}

async function seed(db: PGlite, c: Case) {
  const q = (s: string, p: unknown[] = []) => db.query(s, p);
  await db.exec(`delete from market_calendar; delete from market_calendar_coverage;`);
  await q(`insert into market_calendar_coverage (covered_from, covered_through) values ($1, $2)`, [COVER_FROM, COVER_THROUGH]);
  await q(`insert into market_calendar (session_date, open_et, close_et)
           select g::date, '09:30', '16:00' from generate_series($1::date, $2::date, interval '1 day') g
            where extract(isodow from g) between 1 and 5 and not (g::date = any($3::date[]))`,
    [COVER_FROM, COVER_THROUGH, c.closed ?? []]);
  await q(`update trading_schedules set price_ready = true where name = 'extended'`);
  await q(`update trading_schedule_in_force set schedule = $1`, [c.schedule]);
  // Seed rows as the app's own writers would leave them; their insert triggers (draft and trade
  // guards) are not what is under test.
  await db.exec(`set session_replication_role = replica`);
  await q(`insert into leagues (id, name, commissioner_id, invite_code, num_participants, league_type,
                                draft_status, season_status, current_week, num_weeks)
           values ($1, 'Window league', $2, 'WIN001', 4, 'matchup', 'completed', 'active', 1, 1)`, [LEAGUE, U1]);
  await q(`insert into matchups (league_id, week_number, team1_user_id, team2_user_id, week_start, week_end, created_at)
           values ($1, 1, $2, $3, $4, $5, $6)`, [LEAGUE, U1, U2, NOMINAL.start.toISOString(), NOMINAL.end.toISOString(), FLOOR]);
  if (c.scoredPair) {
    await q(`insert into matchups (league_id, week_number, team1_user_id, team2_user_id, week_start, week_end, created_at,
                                   team1_gain, team2_gain, winner_user_id)
             values ($1, 1, $2, $3, $4, $5, $6, 0, 0, null)`, [LEAGUE, U3, U4, NOMINAL.start.toISOString(), NOMINAL.end.toISOString(), FLOOR]);
  }
  await q(`insert into drafts (league_id, user_id, symbol, entry_price, quantity, round, pick_number, created_at)
           values ($1, $2, 'AAA', 100, 10, 1, 1, $4), ($1, $3, 'BBB', 100, 10, 1, 2, $4)`, [LEAGUE, U1, U2, at(-1, 14)]);
  // Everyone sells out before any cut can open (Sunday 16:00Z), except U2 when holderU2.
  if (!c.holderU1) {
    await q(`insert into trades (league_id, user_id, symbol, action, quantity, price, total_value, created_at)
             values ($1, $2, 'AAA', 'sell', 10, 100, 1000, $3)`, [LEAGUE, U1, at(-1, 16)]);
  }
  if (!c.holderU2) {
    await q(`insert into trades (league_id, user_id, symbol, action, quantity, price, total_value, created_at)
             values ($1, $2, 'BBB', 'sell', 10, 100, 1000, $3)`, [LEAGUE, U2, at(-1, 16)]);
  }
  await db.exec(`set session_replication_role = origin`);
}

/** The mid-week buy: U1 buys CCC on Wednesday 16:00Z, inside every cut used here. */
async function midWeekBuy(db: PGlite) {
  await db.exec(`set session_replication_role = replica`);
  await db.query(`insert into trades (league_id, user_id, symbol, action, quantity, price, total_value, created_at)
                  values ($1, $2, 'CCC', 'buy', 5, 50, 250, $3)`, [LEAGUE, U1, at(2, 16)]);
  await db.exec(`set session_replication_role = origin`);
}

async function storedWindow(db: PGlite): Promise<string[]> {
  const r = (await db.query<Row>(`select week_start, week_end from matchups where league_id = $1 and week_number = 1`, [LEAGUE])).rows[0];
  return [isoOf(r.week_start), isoOf(r.week_end)];
}
async function snapshots(db: PGlite): Promise<Row[]> {
  return (await db.query<Row>(
    `select user_id, symbol, quantity::float8 as quantity, week_start_price::float8 as week_start_price,
            week_end_price::float8 as week_end_price, entered_mid_week
       from week_snapshots where league_id = $1 and week_number = 1 order by user_id, symbol`, [LEAGUE])).rows;
}

// ---------------------------------------------------------------------------
// PostgREST over PGlite (the subset supabase-js uses in these two handlers)
// ---------------------------------------------------------------------------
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
      // A boolean literal goes in as SQL (PGlite will not bind the TEXT 'false' to a boolean parameter).
      case 'eq': sql = arg === 'true' || arg === 'false' ? `${ident(col)} = ${arg}` : `${ident(col)} = ${p(arg)}`; break;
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

class Rest {
  calls: string[] = [];
  /** A table whose PATCH fails (a resolved PostgREST error, as a real write failure would be). */
  failPatchOn: string | null = null;
  /** Runs just before a POST to this table is applied: a concurrent writer landing between a job's read and its write. */
  beforePost: { table: string; run: (db: PGlite) => Promise<unknown> } | null = null;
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
    // One embedded resource, `<rel>!inner(<cols>)` (process-week-results' pending-matchups read:
    // `leagues!inner(...)` filtered by `leagues.league_type`): the related row as a JSON object,
    // and only rows that have one passing the relation's filters.
    const embedded = method === 'GET' ? /(\w+)!inner\(([^)]*)\)/.exec(url.searchParams.get('select') ?? '') : null;
    if (embedded) {
      const [whole, rel, relCols] = embedded;
      const fk = ({ leagues: 'league_id' } as Record<string, string>)[rel];
      if (!fk) throw new Error(`fake PostgREST: unsupported embed ${rel}`);
      const baseUrl = new URL(url.href);
      const relUrl = new URL('http://embed.local/');
      for (const [k, v] of [...url.searchParams]) {
        if (k.startsWith(`${rel}.`)) { baseUrl.searchParams.delete(k); relUrl.searchParams.append(k.slice(rel.length + 1), v); }
      }
      const params: unknown[] = [];
      const relWhere = whereOf(relUrl, params).replace(/^ where /, ' and ');
      const where = whereOf(baseUrl, params);
      const baseSel = (url.searchParams.get('select') ?? '').replace(whole, '').split(',').map((c) => c.trim()).filter(Boolean)
        .map((c) => (c === '*' ? `${table}.*` : `${table}.${ident(c)}`)).join(', ');
      const relSel = relCols.split(',').map((c) => ident(c)).join(', ');
      const relFrom = `from public.${ident(rel)} r where r.id = ${table}.${ident(fk)}${relWhere}`;
      const rows = await this.rows(
        `select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) as j from (select ${baseSel},
           (select to_jsonb(y) from (select ${relSel} ${relFrom}) y) as ${ident(rel)}
           from ${table}${where}${where ? ' and' : ' where'} exists (select 1 ${relFrom})${orderOf(url)}) x`, params);
      return this.reply(rows, headers, 200, null);
    }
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
    if (method === 'POST' && this.beforePost?.table === path) {
      const hook = this.beforePost;
      this.beforePost = null; // once
      await hook.run(this.db);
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
let alpacaCalls: string[] = [];

/**
 * Alpaca: every requested symbol has a daily bar on the requested session (open 100, close 110),
 * and (the history read of a non-regular schedule's week edges, ../functions/_shared/week-edge-price.ts)
 * a 1-minute bar at the START of any asked range (open 101, close 999) and in the minute of its END
 * (open 999, close 110). So the open of the first bar at or after the window open is 101 and the
 * close of the last bar before the window close is 110; a 999 anywhere means the wrong field was read.
 */
const THIN = /^TH/;
/** A stock whose every read fails (a single read answers 500; the batch has no bar for it). */
const BAD = /^BAD/;
/** When BAD stocks fail: 'all' reads, or only the END edge's (sort=desc) reads, so a league can open and then fail every close. */
let badFails: 'all' | 'end' = 'all';
/** When true, the batch's reply carries a stock nobody asked for: the batch must distrust it. */
let batchStranger = false;
const minuteOf = (ms: number) => new Date(Math.floor(ms / 60_000) * 60_000).toISOString();
/**
 * A stock with NO TRADE until `noTradeUntilMs` (NT...): a thin stock on Sunday night. Its first
 * 1-minute bar is stamped at that instant (open 55); every later bar opens at 66, so a run that
 * priced it at the run's time instead of its FIRST trade would read 66. Never before that
 * instant, in the batch or a single read. +Infinity: it never trades.
 */
const NO_TRADE = /^NT/;
const BAD_BATCH = /^BADB/;
let noTradeUntilMs = Number.POSITIVE_INFINITY;
function noTradeReply(sym: string, fromMs: number, toMs: number, desc: boolean): Response {
  const first = Math.max(fromMs, noTradeUntilMs);
  const bars = first > toMs ? null : desc
    ? [{ t: minuteOf(toMs), o: 66, h: 66, l: 66, c: 66, v: 1 }]
    : [{ t: minuteOf(first), o: 55, h: 55, l: 55, c: 55, v: 1 }, ...(minuteOf(toMs) !== minuteOf(first) ? [{ t: minuteOf(toMs), o: 66, h: 66, l: 66, c: 66, v: 1 }] : [])];
  return new Response(JSON.stringify({ bars, symbol: sym, next_page_token: null }), { status: 200, headers: JSON_H });
}
function alpaca(url: URL): Response {
  alpacaCalls.push(url.href);
  const history = /^\/v2\/stocks\/([^/]+)\/bars$/.exec(url.pathname);
  if (history && NO_TRADE.test(decodeURIComponent(history[1]))) {
    return noTradeReply(decodeURIComponent(history[1]), Date.parse(url.searchParams.get('start')!), Date.parse(url.searchParams.get('end')!),
      url.searchParams.get('sort') === 'desc');
  }
  if (history) {
    // A THIN stock (TH...) first trades 90 minutes after the start of the asked range and last
    // trades 90 minutes before its end: outside the batch read's 60-minute window, so only a
    // single read finds it.
    const desc = url.searchParams.get('sort') === 'desc';
    if (BAD.test(decodeURIComponent(history[1])) && (badFails === 'all' || desc)) {
      return new Response('{"message":"internal error"}', { status: 500, headers: JSON_H });
    }
    const shift = THIN.test(decodeURIComponent(history[1])) ? (desc ? -90 : 90) * 60_000 : 0;
    const t = minuteOf(Date.parse(url.searchParams.get(desc ? 'end' : 'start')!) + shift);
    const bar = desc ? { t, o: 999, h: 999, l: 110, c: 110, v: 100 } : { t, o: 101, h: 999, l: 101, c: 999, v: 100 };
    return new Response(JSON.stringify({ bars: [bar], symbol: history[1], next_page_token: null }), { status: 200, headers: JSON_H });
  }
  if (url.pathname === '/v2/stocks/bars' && url.searchParams.get('timeframe') === '1Min') {
    // The multi-symbol read (sort=asc, one page): every non-thin stock has a bar at the
    // window's first minute (open 101, close 999) and at its last (open 999, close 110). The stocks come
    // out of name order, as the supplier sends them (seen live 2026-12-28); that is never a reason to distrust it.
    const symbols = [...new Set((url.searchParams.get('symbols') ?? '').split(',').filter(Boolean))].sort();
    // A BADB stock fails the multi-symbol read too (a 500 for the whole read), so its single read,
    // which also fails, is what answers for it: a failed read, never "no trade".
    if (symbols.some((x) => BAD_BATCH.test(x))) return new Response('{"message":"internal error"}', { status: 500, headers: JSON_H });
    const from = minuteOf(Date.parse(url.searchParams.get('start')!));
    const to = minuteOf(Date.parse(url.searchParams.get('end')!));
    const bars: Record<string, unknown[]> = {};
    for (const sym of [...symbols].reverse().filter((x) => !THIN.test(x) && !BAD.test(x) && !NO_TRADE.test(x))) {
      bars[sym] = [{ t: from, o: 101, h: 999, l: 101, c: 999, v: 100 }, ...(to !== from ? [{ t: to, o: 999, h: 999, l: 110, c: 110, v: 100 }] : [])];
    }
    if (batchStranger) bars.NOTASKED = [{ t: from, o: 1, h: 1, l: 1, c: 1, v: 1 }];
    return new Response(JSON.stringify({ bars, next_page_token: null }), { status: 200, headers: JSON_H });
  }
  if (url.pathname === '/v2/stocks/bars') {
    // A NOPX stock has no daily bar at all (no open, no previous close): unpriced under `regular`.
    const symbols = (url.searchParams.get('symbols') ?? '').split(',').filter(Boolean).filter((x) => !/^NOPX/.test(x));
    const start = url.searchParams.get('start')!, end = url.searchParams.get('end')!;
    // NTOLD: a quiet stock. It traded two Fridays before the week (closed 40) and on the week's Thursday (closed 44), no other day.
    const quiet = [[d(-10), 40], [d(3), 44]].filter(([on]) => on >= start && on <= end).map(([on, c]) => ({ t: `${on}T05:00:00Z`, o: c, h: c, l: c, c, v: 5 }));
    const bars = Object.fromEntries(symbols.map((s) => [s, s === 'NTOLD' ? quiet : [{ t: `${start}T05:00:00Z`, o: 100, h: 111, l: 99, c: 110, v: 1000 }]]));
    return new Response(JSON.stringify({ bars, next_page_token: null }), { status: 200, headers: JSON_H });
  }
  if (url.pathname.endsWith('/trades/latest')) return new Response(JSON.stringify({ trades: {} }), { status: 200, headers: JSON_H });
  if (url.pathname.endsWith('/quotes/latest')) return new Response(JSON.stringify({ quotes: {} }), { status: 200, headers: JSON_H });
  return new Response('{}', { status: 404, headers: JSON_H });
}

function install(rest: Rest): () => void {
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

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------
type Handler = (req: Request) => Promise<Response>;
const handlers = new Map<string, Handler>();
async function load(fn: string): Promise<Handler> {
  const cached = handlers.get(fn);
  if (cached) return cached;
  let captured: Handler | undefined;
  const original = Deno.serve;
  // deno-lint-ignore no-explicit-any
  (Deno as any).serve = (h: Handler) => { captured = h; return {}; };
  try {
    await import(new URL(`../functions/${fn}/index.ts`, import.meta.url).href);
  } finally {
    Deno.serve = original;
  }
  assert(captured, `${fn}: index.ts did not call Deno.serve`);
  handlers.set(fn, captured);
  return captured;
}

/** Run one handler firing against `db`; returns its JSON body and its console.error lines. */
async function fire(
  db: PGlite, fn: 'snapshot-week-start' | 'snapshot-week-end' | 'process-week-results',
  opts: { failPatchOn?: string; attempt?: number; body?: string; beforePost?: Rest['beforePost'] } = {},
): Promise<{ body: Row; errors: string[]; status: number; rpcs: string[] }> {
  const h = await load(fn);
  alpacaCalls = [];
  const rest = new Rest(db);
  rest.failPatchOn = opts.failPatchOn ?? null;
  rest.beforePost = opts.beforePost ?? null;
  const restore = install(rest);
  const o = { log: console.log, error: console.error, warn: console.warn };
  const errors: string[] = [];
  console.log = console.warn = () => {};
  console.error = (...a: unknown[]) => { errors.push(a.map(String).join(' ')); };
  try {
    const res = await h(new Request('http://localhost/fn', {
      method: 'POST',
      headers: { apikey: CRON_KEY, 'content-type': 'application/json', ...(opts.attempt ? { 'X-Retry-Attempt': String(opts.attempt) } : {}) },
      body: opts.body ?? '{}',
    }));
    return { body: await res.json(), errors, status: res.status, rpcs: rest.calls.filter((c) => c.includes('rpc/schedule_snapshot_retry')) };
  } finally {
    Object.assign(console, o);
    restore();
  }
}

const stale = (errors: string[]) => errors.some((e) => e.includes('refusing to close against a stale window') || e.includes('refusing to heal against a stale window'));
const OPTS = { sanitizeResources: false, sanitizeOps: false };

// ---------------------------------------------------------------------------
// Cases
// ---------------------------------------------------------------------------

Deno.test({ ...OPTS, name: "Copilot's case under extended: all in cash at the open; week-start rewrites the window BEFORE its no-holdings exit, then week-end closes the mid-week buy" }, async () => {
  const db = await freshDb();
  try {
    await seed(db, { schedule: 'extended' });
    const cut = extendedCut(d(0), d(4)); // Sunday 21:00 ET .. Friday 20:00 ET
    assertNotEquals([NOMINAL.start.toISOString(), NOMINAL.end.toISOString()], cut);
    const ws = await fire(db, 'snapshot-week-start');
    assertEquals(await snapshots(db), [], 'nothing held at the open: no baseline rows');
    assertEquals(await storedWindow(db), cut, `week-start itself rewrote the window (${ws.errors.join(' | ')})`);
    await midWeekBuy(db);
    const we = await fire(db, 'snapshot-week-end');
    assert(!stale(we.errors), we.errors.join(' | '));
    assertEquals(await snapshots(db), [
      { user_id: U1, symbol: 'CCC', quantity: 5, week_start_price: 50, week_end_price: 110, entered_mid_week: true },
    ]);
    assertEquals(await storedWindow(db), cut);
  } finally {
    await db.close();
  }
});

Deno.test({ ...OPTS, name: 'regular twin of the case above: the same chain ends the same way (week-start rewrites to the regular cut, week-end closes)' }, async () => {
  const db = await freshDb();
  try {
    await seed(db, { schedule: 'regular' });
    const cut = regularCut(d(0), d(4));
    await fire(db, 'snapshot-week-start');
    assertEquals(await storedWindow(db), cut);
    await midWeekBuy(db);
    const we = await fire(db, 'snapshot-week-end');
    assert(!stale(we.errors), we.errors.join(' | '));
    assertEquals((await snapshots(db)).map((r) => [r.symbol, r.week_end_price, r.entered_mid_week]), [['CCC', 110, true]]);
  } finally {
    await db.close();
  }
});

Deno.test({ ...OPTS, name: 'the stranding case under extended: Monday and Tuesday closed, so no week-start run gets past the open; week-end rewrites the window (no rows yet) and closes the mid-week buy' }, async () => {
  const db = await freshDb();
  try {
    await seed(db, { schedule: 'extended', closed: [d(0), d(1)] });
    const cut = extendedCut(d(2), d(4)); // Tuesday 21:00 ET .. Friday 20:00 ET
    // Every week-start firing of the week (Mon/Tue 01:05Z, 02:05Z, 14:35Z) is before this open, so
    // none rewrote the window: it is still the nominal one when week-end runs.
    await midWeekBuy(db);
    const we = await fire(db, 'snapshot-week-end');
    assert(!stale(we.errors), `refused as stale: ${we.errors.join(' | ')}`);
    assertEquals(await storedWindow(db), cut, 'week-end canonicalized the window before its first write');
    assertEquals(await snapshots(db), [
      { user_id: U1, symbol: 'CCC', quantity: 5, week_start_price: 50, week_end_price: 110, entered_mid_week: true },
    ]);
    // A second firing finds the window canonical and the close complete: nothing changes.
    const again = await fire(db, 'snapshot-week-end');
    assertEquals(again.errors, []);
    assertEquals(await storedWindow(db), cut);
    assertEquals((await snapshots(db)).length, 1);
  } finally {
    await db.close();
  }
});

Deno.test({ ...OPTS, name: "regular twin of the stranding case: the nominal window is not stale under regular, so week-end closes WITHOUT rewriting it (main's behaviour)" }, async () => {
  const db = await freshDb();
  try {
    await seed(db, { schedule: 'regular', closed: [d(0), d(1)] });
    await midWeekBuy(db);
    const we = await fire(db, 'snapshot-week-end');
    assert(!stale(we.errors), we.errors.join(' | '));
    assertEquals(await storedWindow(db), [NOMINAL.start.toISOString(), NOMINAL.end.toISOString()], 'unchanged under regular');
    assertEquals((await snapshots(db)).map((r) => [r.symbol, r.week_end_price, r.entered_mid_week]), [['CCC', 110, true]]);
  } finally {
    await db.close();
  }
});

Deno.test({ ...OPTS, name: 'rewritten, then a calendar correction moves the cut while rows exist: week-end still refuses (stale), writes nothing, leaves the window' }, async () => {
  const db = await freshDb();
  try {
    await seed(db, { schedule: 'extended', holderU2: true });
    await fire(db, 'snapshot-week-start');
    const cut = extendedCut(d(0), d(4));
    assertEquals(await storedWindow(db), cut);
    assertEquals((await snapshots(db)).map((r) => [r.user_id, r.symbol, r.week_end_price]), [[U2, 'BBB', null]], 'the baseline row');
    // The correction: Friday was not a session after all, so the week now closes Thursday.
    await db.query(`delete from market_calendar where session_date = $1`, [d(4)]);
    await midWeekBuy(db);
    const we = await fire(db, 'snapshot-week-end');
    assert(stale(we.errors), `expected a stale refusal: ${we.errors.join(' | ')}`);
    assertEquals(await storedWindow(db), cut, 'the window is left as written');
    assertEquals((await snapshots(db)).map((r) => [r.user_id, r.symbol, r.week_end_price]), [[U2, 'BBB', null]], 'nothing written');
  } finally {
    await db.close();
  }
});

Deno.test({ ...OPTS, name: 'rewritten, then a calendar correction moves the cut while NO row exists: week-end re-canonicalizes (nothing was written against the old cut) and closes' }, async () => {
  const db = await freshDb();
  try {
    await seed(db, { schedule: 'extended' });
    await fire(db, 'snapshot-week-start');
    assertEquals(await storedWindow(db), extendedCut(d(0), d(4)));
    await db.query(`delete from market_calendar where session_date = $1`, [d(4)]);
    await midWeekBuy(db);
    const we = await fire(db, 'snapshot-week-end');
    assert(!stale(we.errors), we.errors.join(' | '));
    assertEquals(await storedWindow(db), extendedCut(d(0), d(3)), 'the corrected cut: Sunday 21:00 ET .. Thursday 20:00 ET');
    assertEquals((await snapshots(db)).map((r) => [r.symbol, r.week_end_price, r.entered_mid_week]), [['CCC', 110, true]]);
  } finally {
    await db.close();
  }
});

Deno.test({ ...OPTS, name: 'a PARTLY scored week is never re-windowed: one pair already scored on the stored window, so the stale window is refused, not rewritten' }, async () => {
  const db = await freshDb();
  try {
    await seed(db, { schedule: 'extended', closed: [d(0), d(1)], scoredPair: true });
    await midWeekBuy(db);
    const we = await fire(db, 'snapshot-week-end');
    assert(stale(we.errors), `expected a stale refusal: ${we.errors.join(' | ')}`);
    assertEquals(await storedWindow(db), [NOMINAL.start.toISOString(), NOMINAL.end.toISOString()], 'the scored window is left alone');
    assertEquals(await snapshots(db), [], 'nothing written');
  } finally {
    await db.close();
  }
});

Deno.test({ ...OPTS, name: 'regular, rewritten, then a calendar correction with NO row: week-end rewrites to the corrected cut and closes (main closed at the new cut and left the old window: the one regular change, review of #681)' }, async () => {
  const db = await freshDb();
  try {
    await seed(db, { schedule: 'regular' });
    await fire(db, 'snapshot-week-start');
    assertEquals(await storedWindow(db), regularCut(d(0), d(4)));
    await db.query(`delete from market_calendar where session_date = $1`, [d(4)]);
    await midWeekBuy(db);
    const we = await fire(db, 'snapshot-week-end');
    assert(!stale(we.errors), we.errors.join(' | '));
    assertEquals(await storedWindow(db), regularCut(d(0), d(3)));
    assertEquals((await snapshots(db)).map((r) => [r.symbol, r.week_end_price, r.entered_mid_week]), [['CCC', 110, true]]);
  } finally {
    await db.close();
  }
});

Deno.test({ ...OPTS, name: 'a failed window rewrite aborts loudly: nothing closed, the window left as it was, the run incomplete' }, async () => {
  const db = await freshDb();
  try {
    await seed(db, { schedule: 'extended', closed: [d(0), d(1)] });
    await midWeekBuy(db);
    const we = await fire(db, 'snapshot-week-end', { failPatchOn: 'matchups' });
    assert(we.errors.some((e) => e.includes('failed to rewrite matchups window')), we.errors.join(' | '));
    assertEquals(await storedWindow(db), [NOMINAL.start.toISOString(), NOMINAL.end.toISOString()]);
    assertEquals(await snapshots(db), [], 'never closed against a window the columns do not carry');
    // The next firing (write healthy again) rewrites and closes.
    await fire(db, 'snapshot-week-end');
    assertEquals(await storedWindow(db), extendedCut(d(2), d(4)));
    assertEquals((await snapshots(db)).length, 1);
  } finally {
    await db.close();
  }
});

for (const schedule of ['extended', 'regular'] as const) {
  Deno.test({ ...OPTS, name: `KNOWN GAP, pinned (not changed here; main is the same under regular): ${schedule}, Monday and Tuesday closed, a holder AT the open has no baseline and week-end refuses it` }, async () => {
    const db = await freshDb();
    try {
      await seed(db, { schedule, closed: [d(0), d(1)], holderU2: true });
      const before = await storedWindow(db);
      const we = await fire(db, 'snapshot-week-end');
      assert(we.errors.some((e) => e.includes('have no baseline row')), we.errors.join(' | '));
      assertEquals(await storedWindow(db), before, 'refused before any window decision');
      assertEquals(await snapshots(db), []);
    } finally {
      await db.close();
    }
  });
}

// ---------------------------------------------------------------------------
// The week's first and last price (price spec section 7, ../functions/_shared/week-edge-price.ts)
// ---------------------------------------------------------------------------

const prices = async (db: PGlite) => (await snapshots(db)).map((r) => [r.user_id, r.symbol, r.week_start_price, r.week_end_price]);
const paths = () => [...new Set(alpacaCalls.map((u) => new URL(u).pathname.replace(/\/stocks\/[^/]+\/bars$/, '/stocks/{symbol}/bars')))];

Deno.test({ ...OPTS, name: 'regular is unchanged at the handlers: both edges read only the session 1Day bar on iex (open 100, close 110), never 1Min history' }, async () => {
  const db = await freshDb();
  try {
    await seed(db, { schedule: 'regular', holderU1: true, holderU2: true });
    const ws = await fire(db, 'snapshot-week-start');
    assertEquals(ws.errors, []);
    assertEquals(paths(), ['/v2/stocks/bars']);
    for (const u of alpacaCalls) {
      const q = new URL(u).searchParams;
      assertEquals([q.get('timeframe'), q.get('feed'), q.get('start'), q.get('end')], ['1Day', 'iex', d(0), d(0)]);
    }
    assertEquals(await prices(db), [[U1, 'AAA', 100, null], [U2, 'BBB', 100, null]]);
    const we = await fire(db, 'snapshot-week-end');
    assertEquals(we.errors, []);
    assertEquals(paths(), ['/v2/stocks/bars']);
    for (const u of alpacaCalls) assertEquals(new URL(u).searchParams.get('start'), d(4));
    assertEquals(await prices(db), [[U1, 'AAA', 100, 110], [U2, 'BBB', 100, 110]]);
  } finally {
    await db.close();
  }
});

Deno.test({ ...OPTS, name: 'extended: the open of the first sip 1Min bar at or after the window open and the close of the last one before its close, ONE multi-symbol read per edge; no daily bar, no latest endpoint' }, async () => {
  const db = await freshDb();
  try {
    await seed(db, { schedule: 'extended', holderU1: true, holderU2: true });
    const [open, close] = extendedCut(d(0), d(4));
    const ws = await fire(db, 'snapshot-week-start');
    assertEquals(ws.errors, []);
    assertEquals(paths(), ['/v2/stocks/bars']);
    assertEquals(alpacaCalls.length, 1, 'both stocks in one request');
    for (const u of alpacaCalls) {
      const q = new URL(u).searchParams;
      assertEquals([q.get('symbols'), q.get('timeframe'), q.get('start'), q.get('end'), q.get('sort'), q.get('limit'), q.get('feed')],
        ['AAA,BBB', '1Min', open, new Date(Date.parse(open) + 3_600_000 - 1).toISOString(), 'asc', '10000', 'sip']);
    }
    assertEquals(await prices(db), [[U1, 'AAA', 101, null], [U2, 'BBB', 101, null]]);
    assertEquals(ws.body.edgeReadBudget, { limit: 120, spent: 1, rateLimited: false, timeBound: false, unreadSymbols: 0, leaguesNotStarted: 0, distrustedBatches: 0 });
    const we = await fire(db, 'snapshot-week-end');
    assertEquals(we.errors, []);
    assertEquals(paths(), ['/v2/stocks/bars']);
    assertEquals(alpacaCalls.length, 1);
    for (const u of alpacaCalls) {
      const q = new URL(u).searchParams;
      assertEquals([q.get('timeframe'), q.get('start'), q.get('end'), q.get('sort'), q.get('feed')],
        ['1Min', new Date(Date.parse(close) - 3_600_000).toISOString(), new Date(Date.parse(close) - 1).toISOString(), 'asc', 'sip']);
    }
    assertEquals(await prices(db), [[U1, 'AAA', 101, 110], [U2, 'BBB', 101, 110]]);
  } finally {
    await db.close();
  }
});

Deno.test({ ...OPTS, name: 'extended, a partial set heals per participant: only the missing baseline and the open close are written; the rows already there are not touched' }, async () => {
  const db = await freshDb();
  try {
    await seed(db, { schedule: 'extended', holderU1: true, holderU2: true });
    const [open, close] = extendedCut(d(0), d(4));
    // An earlier run baselined U2 only (and canonicalized the window): the league-week is PARTIAL.
    await db.query(`update matchups set week_start = $2, week_end = $3 where league_id = $1`, [LEAGUE, open, close]);
    await db.exec(`set session_replication_role = replica`);
    await db.query(`insert into week_snapshots (league_id, user_id, week_number, symbol, quantity, week_start_price, entered_mid_week)
                    values ($1, $2, 1, 'BBB', 10, 77, false)`, [LEAGUE, U2]);
    await db.exec(`set session_replication_role = origin`);
    const ws = await fire(db, 'snapshot-week-start');
    assertEquals(ws.errors, []);
    assertEquals(await prices(db), [[U1, 'AAA', 101, null], [U2, 'BBB', 77, null]], 'U1 healed at the first trade; U2 left as written');
    assertEquals(alpacaCalls.map((u) => [new URL(u).pathname, new URL(u).searchParams.get('symbols')]), [['/v2/stocks/bars', 'AAA']], 'only the missing participant\'s symbol is read');
    // A week-end run closed U2 and stopped: the next run closes U1 only.
    await db.query(`update week_snapshots set week_end_price = 99 where league_id = $1 and user_id = $2`, [LEAGUE, U2]);
    const we = await fire(db, 'snapshot-week-end');
    assertEquals(we.errors, []);
    assertEquals(await prices(db), [[U1, 'AAA', 101, 110], [U2, 'BBB', 77, 99]]);
    // Complete now: a further firing writes nothing and reads no price.
    await fire(db, 'snapshot-week-end');
    assertEquals(alpacaCalls, []);
    assertEquals(await prices(db), [[U1, 'AAA', 101, 110], [U2, 'BBB', 77, 99]]);
  } finally {
    await db.close();
  }
});

// ---------------------------------------------------------------------------
// The edge read budget (price spec section 7: "a run that cannot finish must still leave LESS
// to do for the next one"). Two leagues, each with more thin stocks than one run's budget can
// read (every thin stock costs a single read). The first league to read finishes and writes;
// the other is left unread FOR THE BUDGET and the run says so. The next firing skips the written
// league at its per-participant gate before any read, and finishes the other.
// ---------------------------------------------------------------------------
const LEAGUE_A = '00000000-0000-4000-8000-0000000000a2';
const LEAGUE_B = '00000000-0000-4000-8000-0000000000a3';
const THIN_PER_LEAGUE = EDGE_READ_BUDGET; // + 2 batch pages per league: past the budget on its own

async function seedBudgetLeagues(db: PGlite) {
  await seed(db, { schedule: 'extended' }); // the base league: everyone in cash, nothing to read
  await db.exec(`set session_replication_role = replica`);
  for (const [i, id] of [LEAGUE_A, LEAGUE_B].entries()) {
    const tag = i === 0 ? 'A' : 'B';
    await db.query(`insert into leagues (id, name, commissioner_id, invite_code, num_participants, league_type,
                                         draft_status, season_status, current_week, num_weeks)
                    values ($1, $2, $3, $4, 4, 'matchup', 'completed', 'active', 1, 1)`, [id, `Budget ${tag}`, U1, `BUD00${tag}`]);
    await db.query(`insert into matchups (league_id, week_number, team1_user_id, team2_user_id, week_start, week_end, created_at)
                    values ($1, 1, $2, $3, $4, $5, $6)`, [id, U1, U2, NOMINAL.start.toISOString(), NOMINAL.end.toISOString(), FLOOR]);
    // U1 holds THIN_PER_LEAGUE thin stocks; U2 one liquid stock. Distinct per league (no shared cache).
    await db.query(`insert into drafts (league_id, user_id, symbol, entry_price, quantity, round, pick_number, created_at)
                    select $1::uuid, $2::text, 'TH' || $4::text || lpad(g::text, 3, '0'), 100, 1, g + 1, g + 1, $5::timestamptz
                      from generate_series(0, $6::int - 1) g
                    union all select $1::uuid, $3::text, 'LIQ' || $4::text, 100, 2, 999, 999, $5::timestamptz`,
      [id, U1, U2, tag, at(-1, 14), THIN_PER_LEAGUE]);
  }
  await db.exec(`set session_replication_role = origin`);
}

/** Per league and participant: [rows, rows with a start price, rows with an end price]. */
async function coverage(db: PGlite): Promise<Record<string, number[]>> {
  const r = await db.query<Row>(
    `select l.name || ':' || case when s.user_id = $1 then 'U1' else 'U2' end as k, count(*)::int as n,
            count(s.week_start_price)::int as started, count(s.week_end_price)::int as ended
       from week_snapshots s join leagues l on l.id = s.league_id
      where s.week_number = 1 group by 1 order by 1`, [U1]);
  return Object.fromEntries(r.rows.map((x) => [String(x.k), [Number(x.n), Number(x.started), Number(x.ended)]]));
}
async function jobMessage(db: PGlite, job: string): Promise<string> {
  const r = await db.query<Row>(`select status, error_message from cron_job_status where job_name = $1 order by updated_at desc limit 1`, [job]);
  return `${r.rows[0]?.status} ${r.rows[0]?.error_message}`;
}

Deno.test({ ...OPTS, name: "THE PLANNER'S TEST: more stocks than one run can read; two firings per edge; each firing leaves less, says so, and the rows end complete per participant" }, async () => {
  const db = await freshDb();
  try {
    await seedBudgetLeagues(db);
    const full = { 'Budget A:U1': THIN_PER_LEAGUE, 'Budget A:U2': 1, 'Budget B:U1': THIN_PER_LEAGUE, 'Budget B:U2': 1 };
    const done = (n: Record<string, number>, ended: boolean, which: string[]) =>
      Object.fromEntries(Object.entries(n).filter(([k]) => which.some((w) => k.startsWith(w))).map(([k, v]) => [k, [v, v, ended ? v : 0]]));

    for (const [fn, ended] of [['snapshot-week-start', false], ['snapshot-week-end', true]] as const) {
      // Firing 1: the first league to read finishes and writes; the other is left for the budget.
      const f1 = await fire(db, fn);
      const after1 = await coverage(db);
      const written = Object.keys(after1).filter((k) => after1[k][ended ? 2 : 1] > 0).map((k) => k.split(':')[0]);
      const first = [...new Set(written)];
      assertEquals(first.length, 1, `${fn}: exactly one league finished in firing 1 (${JSON.stringify(after1)})`);
      const other = first[0] === 'Budget A' ? 'Budget B' : 'Budget A';
      const budget = f1.body.edgeReadBudget as Row;
      assertEquals(budget.unreadSymbols, THIN_PER_LEAGUE + 1, `${fn}: the other league's every stock was left unread`);
      assertEquals(budget.spent, THIN_PER_LEAGUE + 2, `${fn}: one league's reads (2 batch pages + ${THIN_PER_LEAGUE} single reads), no more`);
      assert(f1.errors.some((e) => e.includes(`edge read budget bound: ${THIN_PER_LEAGUE + 1} symbol(s) left unread`)), f1.errors.join(' | '));
      const status1 = await jobMessage(db, fn);
      assert(status1.startsWith('retrying ') && status1.includes('edge read budget bound'), `${fn}: never a clean success: ${status1}`);
      assertNotEquals(f1.body.message, fn === 'snapshot-week-start' ? 'Snapshot complete' : 'Week end snapshot complete');

      // Firing 2: the finished league costs nothing (its gate skips it); the other finishes.
      const f2 = await fire(db, fn);
      assertEquals(f2.errors, [], `${fn} firing 2`);
      assert(!alpacaCalls.some((u) => new URL(u).searchParams.get('symbols')?.includes(`LIQ${first[0].slice(-1)}`)),
        `${fn}: the league written in firing 1 is not read again`);
      assertEquals((f2.body.edgeReadBudget as Row).unreadSymbols, 0);
      assertEquals((f2.body.edgeReadBudget as Row).spent, THIN_PER_LEAGUE + 2);
      assert((await jobMessage(db, fn)).startsWith('success '), await jobMessage(db, fn));
      const after2 = await coverage(db);
      assertEquals(after2, done(full, ended, ['Budget A', 'Budget B']), `${fn}: complete per participant`);
      // Firing 1's league is unchanged by firing 2 (rows written once).
      for (const k of Object.keys(after1).filter((k) => k.startsWith(first[0]))) assertEquals(after2[k], after1[k]);
      assert(other !== first[0]);
    }
    // The prices are the edge bars: thin stocks from their single read, liquid ones from the batch.
    const p = (await db.query<Row>(`select distinct week_start_price::float8 as s, week_end_price::float8 as e from week_snapshots`)).rows;
    assertEquals(p, [{ s: 101, e: 110 }]);
  } finally {
    await db.close();
  }
});

// ---------------------------------------------------------------------------
// The firing's league order, the wall clock, re-price, and a distrusted batch (Planner, 2026-12-21)
// ---------------------------------------------------------------------------
const realClock = edgeRunClock.now;
async function withClock<T>(now: () => number, f: () => Promise<T>): Promise<T> {
  edgeRunClock.now = now;
  try {
    return await f();
  } finally {
    edgeRunClock.now = realClock;
  }
}
/** U1 of league `id` holds these drafted stocks (on top of seedBudgetLeagues' holdings). */
async function addHoldings(db: PGlite, id: string, symbols: string[]) {
  await db.exec(`set session_replication_role = replica`);
  for (const [i, sym] of symbols.entries()) {
    await db.query(`insert into drafts (league_id, user_id, symbol, entry_price, quantity, round, pick_number, created_at)
                    values ($1, $2, $3, 100, 1, 500 + $4::int, 500 + $4::int, $5)`, [id, U1, sym, i, at(-1, 14)]);
  }
  await db.exec(`set session_replication_role = origin`);
}
const leagueWritten = async (db: PGlite, id: string) =>
  Number((await db.query<Row>(`select count(*)::int as n from week_snapshots where league_id = $1`, [id])).rows[0].n) > 0;

Deno.test({ ...OPTS, name: '2a: a league that fails EVERY firing and spends the budget cannot starve the league behind it: the firing order rotates, statelessly, by the firing minute' }, async () => {
  const db = await freshDb();
  try {
    await seedBudgetLeagues(db);
    // League A also holds a stock whose read always fails: A never completes, and costs its 122 reads every
    // firing. Since the week start is written per STOCK off `regular` (price spec section 7, second ruling of
    // 2026-12-21), a priced stock is written on the first firing and never read again, so A's thin stocks are
    // made failing reads too (BAD...): they are read singly, fail, and are read again on every firing. U1 also
    // holds one liquid stock (LIQAX), which is written while U1's failing stocks are not.
    await addHoldings(db, LEAGUE_A, ['BADA', 'LIQAX']);
    await db.query(`update drafts set symbol = 'BAD' || symbol where league_id = $1 and symbol like 'TH%'`, [LEAGUE_A]);
    // League B is made cheap: only its liquid stock.
    await db.query(`delete from drafts where league_id = $1 and symbol like 'TH%'`, [LEAGUE_B]);
    const targets = [LEAGUE, LEAGUE_A, LEAGUE_B]; // the leagues' read order (insertion order), checked below
    const base = Date.parse('2026-12-21T01:05:00Z');
    // A firing whose rotation keeps that order (A before B): B is starved in it.
    let m = 0;
    while (firingOffset(base + m * 60_000, 3) !== 0) m++;
    const starved = await withClock(() => base + m * 60_000, () => fire(db, 'snapshot-week-start'));
    assertEquals((starved.body.results as Row[]).map((r) => r.leagueId), targets, 'the unrotated order is A before B');
    assertEquals(await leagueWritten(db, LEAGUE_B), false, 'B is behind A and A spent the budget');
    assertEquals((starved.body.edgeReadBudget as Row).unreadSymbols, 1);
    // Later firings (+5 min retries, then the next hour's firing): within a few, B goes first and is written.
    let firings = 1;
    for (const step of [5, 10, 60, 65, 70, 120, 125, 130]) {
      if (await leagueWritten(db, LEAGUE_B)) break;
      await withClock(() => base + (m + step) * 60_000, () => fire(db, 'snapshot-week-start'));
      firings++;
    }
    assertEquals(await leagueWritten(db, LEAGUE_B), true, `B written within ${firings} firings`);
    // A's failing stocks still have no row (A is never complete). Per stock: every PRICED stock in A is
    // written, U1's liquid one included; the hold spreads neither to U2 nor to U1's other stocks.
    const aRows = (await db.query<Row>(`select user_id, symbol from week_snapshots where league_id = $1 order by user_id, symbol`, [LEAGUE_A])).rows
      .map((r) => [r.user_id, r.symbol]);
    assertEquals(aRows, [[U1, 'LIQAX'], [U2, 'LIQA']].sort((x, y) => (x[0] < y[0] ? -1 : 1)), 'A: only the priced stocks are written; no failing stock has a row');
  } finally {
    await db.close();
  }
});

Deno.test({ ...OPTS, name: '2a (regular): both jobs start at the league the firing minute names, on the regular hours too, so the run limit never leaves the same leagues for last' }, async () => {
  const db = await freshDb();
  try {
    await seedBudgetLeagues(db);
    await db.query(`update trading_schedule_in_force set schedule = 'regular'`);
    await db.query(`delete from drafts where symbol like 'TH%'`);
    let minute = Date.parse('2026-12-21T15:05:00Z');
    while (firingOffset(minute, 3) !== 2) minute += 60_000; // the third league first, then the first two
    for (const fn of ['snapshot-week-start', 'snapshot-week-end'] as const) {
      const r = await withClock(() => minute, () => fire(db, fn));
      const order = (r.body.results as Row[]).map((x) => x.leagueId);
      assertEquals([order[0], order.at(-1)], [LEAGUE_B, LEAGUE_A], `${fn}: ${JSON.stringify(order)}`);
    }
    assertEquals(await coverage(db), { 'Budget A:U2': [1, 1, 1], 'Budget B:U2': [1, 1, 1] });
  } finally {
    await db.close();
  }
});

Deno.test({ ...OPTS, name: '2a (week END): a league that fails EVERY close and spends the budget cannot starve the league behind it: the firing order rotates' }, async () => {
  const db = await freshDb();
  badFails = 'end';
  try {
    await seedBudgetLeagues(db);
    // League A also holds a stock whose END read always fails: A opens, then never closes, and costs
    // its 123 reads every week-end firing. League B is made cheap: only its liquid stock.
    await addHoldings(db, LEAGUE_A, ['BADA']);
    await db.query(`delete from drafts where league_id = $1 and symbol like 'TH%'`, [LEAGUE_B]);
    for (let i = 0; i < 3; i++) await fire(db, 'snapshot-week-start');
    const opened = await coverage(db);
    assertEquals([opened['Budget A:U1'], opened['Budget B:U2']], [[THIN_PER_LEAGUE + 1, THIN_PER_LEAGUE + 1, 0], [1, 1, 0]], 'both leagues opened');
    const closedAll = async (name: string) =>
      Object.entries(await coverage(db)).filter(([k]) => k.startsWith(name)).every(([, v]) => v[2] === v[0]);
    const base = Date.parse('2026-12-21T01:05:00Z');
    // A firing whose rotation keeps the leagues' own order (base, A, B): A reads first.
    let m = 0;
    while (firingOffset(base + m * 60_000, 3) !== 0) m++;
    const starved = await withClock(() => base + m * 60_000, () => fire(db, 'snapshot-week-end'));
    const b0 = starved.body.edgeReadBudget as Row;
    assertEquals([b0.spent, b0.unreadSymbols], [THIN_PER_LEAGUE + 3, 1], 'A spent its 123 reads; B\'s one stock was left unread');
    assertEquals(await closedAll('Budget B'), false, 'B is behind A and A spent the budget');
    let firings = 1;
    for (const step of [5, 10, 60, 65, 70, 120, 125, 130]) {
      if (await closedAll('Budget B')) break;
      await withClock(() => base + (m + step) * 60_000, () => fire(db, 'snapshot-week-end'));
      firings++;
    }
    assertEquals(await closedAll('Budget B'), true, `B closed within ${firings} firings`);
    assertEquals(await closedAll('Budget A'), false, 'A still refuses (its failing stock), as before');
  } finally {
    badFails = 'all';
    await db.close();
  }
});

Deno.test({ ...OPTS, name: '2a (re-price): re-price has no gate that skips a repaired league, so an expensive league read first every run would starve the one behind it; the order rotates, and both get repaired' }, async () => {
  const db = await freshDb();
  try {
    await seedBudgetLeagues(db);
    await db.query(`delete from drafts where league_id = $1 and symbol like 'TH%'`, [LEAGUE_B]); // B: one stock, A: 121
    for (let i = 0; i < 3; i++) await fire(db, 'snapshot-week-start');
    await db.query(`update week_snapshots set week_start_price = 77`);
    const at101 = async (id: string) =>
      Number((await db.query<Row>(`select count(*)::int as n from week_snapshots where league_id = $1 and week_start_price = 101`, [id])).rows[0].n);
    const body = JSON.stringify({ mode: 'reprice_week_start', session_date: d(0), dry_run: false });
    const midWeek = MON + 2 * DAY + 12 * 3_600_000;
    const lefts: string[][] = [];
    for (let k = 0; k < 12 && (await at101(LEAGUE_B)) === 0; k++) {
      const r = await withClock(() => midWeek + k * 5 * 60_000, () => fire(db, 'snapshot-week-start', { body }));
      lefts.push(r.body.left_for_budget as string[]);
    }
    assert(lefts.some((l) => l.includes(LEAGUE_B)), `a run read A first and left B for the budget: ${JSON.stringify(lefts)}`);
    assertEquals([await at101(LEAGUE_A), await at101(LEAGUE_B)], [THIN_PER_LEAGUE + 1, 1], `both repaired, without league_ids, within ${lefts.length} runs`);
  } finally {
    await db.close();
  }
});

// `regular` too (simulator rule J1, 2026-12-30): there each league waits for its own daily-bar request, so a
// supplier that hangs got the run stopped by the platform, its status stranded and its retry never scheduled.
for (const schedule of ['extended', 'regular'] as const) Deno.test({ ...OPTS, name: `3 (${schedule}): a SLOW run stops starting leagues at the time budget and ENDS with a written status (retrying, then failed on the last attempt), never stranded at running` }, async () => {
  const db = await freshDb();
  try {
    await seedBudgetLeagues(db);
    await db.query(`update trading_schedule_in_force set schedule = $1`, [schedule]);
    // Both leagues cheap (their liquid stock only): only the clock can bind.
    await db.query(`delete from drafts where symbol like 'TH%'`);
    // Every supplier request takes "100 s" on the run clock: after the first league's read the run
    // is past EDGE_RUN_START_BY_MS, so no further league starts.
    const t0 = Date.parse('2026-12-21T01:05:00Z');
    const clock = () => t0 + alpacaCalls.length * 100_000;
    assert(100_000 > EDGE_RUN_START_BY_MS);
    for (const [fn, attempt, status] of [['snapshot-week-start', 1, 'retrying'], ['snapshot-week-end', 3, 'failed']] as const) {
      await db.query(`delete from cron_job_status`);
      const r = await withClock(clock, () => fire(db, fn, { attempt }));
      if (schedule === 'extended') {
        const budget = r.body.edgeReadBudget as Row;
        assertEquals([budget.timeBound, budget.leaguesNotStarted], [true, 1], `${fn}: one league read, the other not started`);
      }
      assertEquals((r.body.results as Row[]).filter((x) => x.skipped === 'run_time_budget').length, 1, JSON.stringify(r.body.results));
      assertEquals(r.rpcs.length, attempt < 3 ? 1 : 0, `${fn}: the retry is scheduled, while there is one left`);
      const row = (await db.query<Row>(`select status, error_message from cron_job_status where job_name = $1`, [fn])).rows;
      assertEquals(row.length, 1);
      assertEquals(row[0].status, status, `${fn}: an ending status was written`);
      assert(String(row[0].error_message).includes('1 league-week(s) not started'), String(row[0].error_message));
      assert(String(row[0].error_message).includes('run time budget'), String(row[0].error_message));
    }
    // The next firing, at a normal pace, finishes the rest (both edges complete per participant).
    await fire(db, 'snapshot-week-start');
    await fire(db, 'snapshot-week-end');
    await fire(db, 'snapshot-week-end');
    assertEquals(await coverage(db), { 'Budget A:U2': [1, 1, 1], 'Budget B:U2': [1, 1, 1] });
  } finally {
    await db.close();
  }
});

Deno.test({ ...OPTS, name: '4: re-price under the budget converges: run 1 repairs one league and NAMES the other (left_for_budget, written nothing); run 2 on that list repairs it' }, async () => {
  const db = await freshDb();
  try {
    await seedBudgetLeagues(db);
    await fire(db, 'snapshot-week-start');
    await fire(db, 'snapshot-week-start');
    assertEquals((await db.query<Row>(`select count(*)::int as n from week_snapshots where week_start_price = 101`)).rows[0].n, 2 * (THIN_PER_LEAGUE + 1));
    // The prices go wrong (the case re-price exists for); re-price runs while the week is live.
    await db.query(`update week_snapshots set week_start_price = 77`);
    const midWeek = MON + 2 * DAY + 12 * 3_600_000; // Wednesday of W, 12:00Z
    const body = (ids?: string[]) => JSON.stringify({ mode: 'reprice_week_start', session_date: d(0), dry_run: false, ...(ids ? { league_ids: ids } : {}) });
    const r1 = await withClock(() => midWeek, () => fire(db, 'snapshot-week-start', { body: body() }));
    const left = r1.body.left_for_budget as string[];
    assertEquals(left.length, 1, JSON.stringify(r1.body.league_weeks));
    const done = left[0] === LEAGUE_A ? LEAGUE_B : LEAGUE_A;
    const at101 = async (id: string) => Number((await db.query<Row>(`select count(*)::int as n from week_snapshots where league_id = $1 and week_start_price = 101`, [id])).rows[0].n);
    assertEquals([await at101(done), await at101(left[0])], [THIN_PER_LEAGUE + 1, 0], 'one league repaired, the other untouched');
    assertEquals((r1.body.league_weeks as Row[]).filter((x) => x.league_id === left[0]).map((x) => x.status), ['edge_budget'], 'named once, and not planned');
    assertEquals([(r1.body.totals as Row).reprice, (r1.body.totals as Row).no_bar], [THIN_PER_LEAGUE + 1, 0], 'nothing planned for the league left over');
    const r2 = await withClock(() => midWeek, () => fire(db, 'snapshot-week-start', { body: body(left) }));
    assertEquals(r2.body.left_for_budget, []);
    assertEquals([await at101(done), await at101(left[0])], [THIN_PER_LEAGUE + 1, THIN_PER_LEAGUE + 1], 'converged');
  } finally {
    await db.close();
  }
});

Deno.test({ ...OPTS, name: '5: a batch that distrusts its reply falls to single reads and SAYS so: the success status names it and the body counts it' }, async () => {
  const db = await freshDb();
  try {
    await seed(db, { schedule: 'extended', holderU1: true, holderU2: true });
    batchStranger = true;
    let ws: { body: Row; errors: string[] };
    try {
      ws = await fire(db, 'snapshot-week-start');
    } finally {
      batchStranger = false;
    }
    assertEquals(await prices(db), [[U1, 'AAA', 101, null], [U2, 'BBB', 101, null]], 'priced by single reads');
    assertEquals(paths().sort(), ['/v2/stocks/bars', '/v2/stocks/{symbol}/bars']);
    assertEquals((ws.body.edgeReadBudget as Row).distrustedBatches, 1);
    const row = (await db.query<Row>(`select status, error_message from cron_job_status where job_name = 'snapshot-week-start'`)).rows[0];
    assertEquals(row.status, 'success');
    assert(String(row.error_message).includes('edge batch read distrusted 1 time(s)'), String(row.error_message));
  } finally {
    await db.close();
  }
});

// ---------------------------------------------------------------------------
// A week start that is only WAITING (price spec section 7, 2026-12-21; rubric J2/J5). Off
// `regular`, a stock with no trade yet holds back only ITSELF (second ruling of 2026-12-21: each
// stock's starting price is written when it arrives), and waiting is not failing. The clock below is the edge read's (edgeRunClock); the week is W, so its open is
// Sunday 21:00 ET and its deadline is Monday's regular 9:30 ET open + 10 minutes.
// ---------------------------------------------------------------------------
const MIN = 60_000;
const W_OPEN = () => Date.parse(extendedCut(d(0), d(4))[0]);
const W_REG_OPEN = () => Date.parse(et(d(0), '09:30'));
const W_DEADLINE = () => W_REG_OPEN() + 10 * MIN;
const SUNDAY_NIGHT = () => W_OPEN() + 25 * MIN; // the window firing: the first readable run
/** U1 holds AAA and U2 holds BBB (seed), plus `extra` per user, all drafted before the open. */
async function seedWaiting(db: PGlite, extra: Record<string, string[]>) {
  await seed(db, { schedule: 'extended', holderU1: true, holderU2: true });
  await db.exec(`set session_replication_role = replica`);
  for (const [uid, syms] of Object.entries(extra)) {
    for (const [i, sym] of syms.entries()) {
      await db.query(`insert into drafts (league_id, user_id, symbol, entry_price, quantity, round, pick_number, created_at)
                      values ($1, $2, $3, 100, 3, 700 + $4::int, 700 + $4::int, $5)`, [LEAGUE, uid, sym, i + (uid === U1 ? 0 : 50), at(-1, 14)]);
    }
  }
  await db.exec(`set session_replication_role = origin`);
}
async function statusRow(db: PGlite): Promise<Row> {
  const r = (await db.query<Row>(`select status, error_message from cron_job_status where job_name = 'snapshot-week-start'`)).rows;
  assertEquals(r.length, 1, 'one status row for the day');
  return r[0];
}
async function fireAt(db: PGlite, ms: number, opts: { attempt?: number; body?: string } = {}) {
  return await withClock(() => ms, () => fire(db, 'snapshot-week-start', opts));
}
const leagueResults = (body: Row) => (body.results as Row[]).filter((r) => r.leagueId === LEAGUE);

Deno.test({ ...OPTS, name: 'waiting 1: Sunday night, one stock with no trade yet holds back ONLY ITSELF (its manager\'s other stock is written); the run is a finished success (200, no retry) that names what waits and until when; a later run writes ONLY that stock at its FIRST trade, never rebuilding a written row' }, async () => {
  const db = await freshDb();
  noTradeUntilMs = W_REG_OPEN() + MIN; // NTX first trades at 9:31 ET
  try {
    await seedWaiting(db, { [U2]: ['NTX'] });
    const r1 = await fireAt(db, SUNDAY_NIGHT());
    assertEquals(r1.status, 200, 'waiting is never a server error (J5)');
    assertEquals(r1.rpcs, [], 'waiting schedules no retry');
    assertEquals(r1.errors, [], 'nothing failed');
    // Per stock: U1's AAA and U2's BBB are written; U2's NTX has NO row (no NULL, no stand-in price).
    assertEquals(await prices(db), [[U1, 'AAA', 101, null], [U2, 'BBB', 101, null]]);
    const row1 = await statusRow(db);
    assertEquals(row1.status, 'success', 'a finished run: never retrying (no retry is scheduled), never failed');
    const msg1 = String(row1.error_message);
    assert(msg1.startsWith('work=2 waiting for a first trade'), msg1);
    assert(msg1.includes('1 manager(s) in 1 league-week(s)'), msg1);
    assert(msg1.includes(`until ${new Date(W_DEADLINE()).toISOString()}`), msg1);
    assertEquals(r1.body.waiting, { managers: 1, leagueWeeks: 1, until: new Date(W_DEADLINE()).toISOString(), readWholeFrom: new Date(W_DEADLINE() + 20 * MIN).toISOString() });
    // The league-week is never reported complete while a stock is unwritten (the "baseline complete" point).
    assertEquals(leagueResults(r1.body).map((r) => [r.snapshots, r.incomplete, r.waiting, r.heldUsers, r.missingSymbols]), [[2, true, true, 1, ['NTX']]]);

    // Both written rows are moved off the edge price, as if written at another moment: a rebuild would show.
    await db.query(`update week_snapshots set week_start_price = 77`);
    // Monday, after NTX's first trade and before the deadline is read whole: ONLY NTX is written, at its
    // FIRST trade (55), not the later bar near the run's time (66); neither written stock is read or rebuilt.
    const r2 = await fireAt(db, W_REG_OPEN() + 26 * MIN);
    assertEquals([r2.status, r2.rpcs, r2.errors], [200, [], []]);
    assertEquals(await prices(db), [[U1, 'AAA', 77, null], [U2, 'BBB', 77, null], [U2, 'NTX', 55, null]]);
    const readSymbols = alpacaCalls.map((u) => new URL(u).searchParams.get('symbols') ?? new URL(u).pathname);
    assert(!readSymbols.some((x) => /AAA|BBB/.test(x)), `a written stock is not read again: ${readSymbols.join(' | ')}`);
    assert(!alpacaCalls.some((u) => /latest/.test(u)), 'never a latest price');
    // work>0 then heal: the heal's success (work=1) replaces the waiting run's success (work=2).
    const row2 = await statusRow(db);
    assertEquals(row2.status, 'success');
    assert(String(row2.error_message).startsWith('work=1 not yet due'), String(row2.error_message));
    assertEquals(leagueResults(r2.body).map((r) => [r.snapshots, r.incomplete ?? false]), [[1, false]]);
    // Complete: a further firing writes nothing and reads nothing.
    const r3 = await fireAt(db, W_REG_OPEN() + 31 * MIN);
    assertEquals([r3.status, r3.errors, alpacaCalls], [200, [], []]);
    assertEquals(leagueResults(r3.body).map((r) => r.skipped), ['already_complete']);
  } finally {
    noTradeUntilMs = Number.POSITIVE_INFINITY;
    await db.close();
  }
});

Deno.test({ ...OPTS, name: 'waiting 2: every stock waits, so nothing is written (work=0): still a finished success, no retry, no 5xx, on EVERY attempt; the heal after the deadline writes them (work=0 then heal)' }, async () => {
  const db = await freshDb();
  noTradeUntilMs = W_REG_OPEN() + MIN;
  try {
    await seedWaiting(db, { [U1]: ['NTA'], [U2]: ['NTB'] });
    await db.query(`delete from drafts where symbol in ('AAA', 'BBB')`); // only the waiting stocks are held
    for (const attempt of [1, 3]) {
      const r = await fireAt(db, SUNDAY_NIGHT(), { attempt });
      assertEquals([r.status, r.rpcs, r.errors], [200, [], []], `attempt ${attempt}`);
      assertEquals(await prices(db), []);
      const row = await statusRow(db);
      assertEquals(row.status, 'success', `attempt ${attempt}: not failed, not retrying`);
      assert(String(row.error_message).startsWith('work=0 waiting for a first trade') && String(row.error_message).includes('2 manager(s) in 1 league-week(s)'), String(row.error_message));
    }
    // After the deadline is read whole: nothing waits any more; both stocks are written at the first trade.
    const r = await fireAt(db, W_DEADLINE() + 25 * MIN);
    assertEquals([r.status, r.rpcs, r.errors], [200, [], []]);
    assertEquals(await prices(db), [[U1, 'NTA', 55, null], [U2, 'NTB', 55, null]]);
    const row = await statusRow(db);
    assertEquals(row.status, 'success');
    assert(String(row.error_message).startsWith('work=2 not yet due'), String(row.error_message));
    assertEquals(r.body.waiting, undefined);
  } finally {
    noTradeUntilMs = Number.POSITIVE_INFINITY;
    await db.close();
  }
});

Deno.test({ ...OPTS, name: 'waiting 2b: a manager whose stocks are partly in waits only for the rest, on every attempt; a later attempt before the first trade writes nothing and rewrites nothing' }, async () => {
  const db = await freshDb();
  noTradeUntilMs = W_REG_OPEN() + MIN;
  try {
    await seedWaiting(db, { [U1]: ['NTA'], [U2]: ['NTB'] });
    const r1 = await fireAt(db, SUNDAY_NIGHT(), { attempt: 1 });
    assertEquals([r1.status, r1.rpcs, r1.errors], [200, [], []]);
    assertEquals(await prices(db), [[U1, 'AAA', 101, null], [U2, 'BBB', 101, null]]);
    assert(String((await statusRow(db)).error_message).startsWith('work=2 waiting for a first trade'));
    await db.query(`update week_snapshots set week_start_price = 77`);
    const r3 = await fireAt(db, SUNDAY_NIGHT() + 5 * MIN, { attempt: 3 });
    assertEquals([r3.status, r3.rpcs, r3.errors], [200, [], []], 'the last attempt still only waits');
    assertEquals(await prices(db), [[U1, 'AAA', 77, null], [U2, 'BBB', 77, null]], 'nothing rewritten');
    assertEquals(leagueResults(r3.body).map((r) => [r.snapshots, r.waiting, r.missingSymbols]), [[0, true, ['NTA', 'NTB']]]);
    // The same-day rule: the work=0 waiting success does not replace the work=2 one.
    const row = await statusRow(db);
    assertEquals(row.status, 'success');
    assert(String(row.error_message).startsWith('work=2 waiting for a first trade'), String(row.error_message));
  } finally {
    noTradeUntilMs = Number.POSITIVE_INFINITY;
    await db.close();
  }
});

Deno.test({ ...OPTS, name: 'waiting 3: after the deadline nothing waits: a stock that never traded falls to its previous close and its manager is written' }, async () => {
  const db = await freshDb();
  try {
    await seedWaiting(db, { [U2]: ['NTX'] }); // never trades
    const r = await fireAt(db, W_DEADLINE() + 25 * MIN);
    assertEquals([r.status, r.rpcs, r.errors], [200, [], []]);
    assertEquals(await prices(db), [[U1, 'AAA', 101, null], [U2, 'BBB', 101, null], [U2, 'NTX', 110, null]]);
    assertEquals((await statusRow(db)).status, 'success');
  } finally {
    await db.close();
  }
});

Deno.test({ ...OPTS, name: 'waiting 4: a FAILED read is not waiting: the run retries (retrying), then ends failed with a 500 on the last attempt, as today; the stocks whose prices are in are still written' }, async () => {
  const db = await freshDb();
  try {
    await seedWaiting(db, { [U2]: ['BADBX'] });
    const r1 = await fireAt(db, SUNDAY_NIGHT(), { attempt: 1 });
    assertEquals(r1.status, 200);
    assertEquals(r1.rpcs.length, 1, "a retry is scheduled");
    assertEquals((await statusRow(db)).status, 'retrying');
    assertEquals(await prices(db), [[U1, 'AAA', 101, null], [U2, 'BBB', 101, null]], 'every priced stock is written; only the failed read (BADBX) has no row');
    assert(r1.errors.some((e) => e.includes('BADBX:edge_fetch_failed')), r1.errors.join(' | '));
    assertEquals(r1.body.waiting, undefined, 'a failed read is never counted as waiting');
    const r3 = await fireAt(db, SUNDAY_NIGHT(), { attempt: 3 });
    assertEquals(r3.status, 500);
    assertEquals(r3.rpcs, []);
    assertEquals((await statusRow(db)).status, 'failed');
  } finally {
    await db.close();
  }
});

Deno.test({ ...OPTS, name: 'waiting 5: a manager who waits AND a manager with a failed read: the failure wins (retry, then failed), and the message still names what waits' }, async () => {
  const db = await freshDb();
  noTradeUntilMs = W_REG_OPEN() + MIN;
  try {
    await seedWaiting(db, { [U1]: ['NTA'], [U2]: ['BADBX'] });
    const r1 = await fireAt(db, SUNDAY_NIGHT(), { attempt: 1 });
    assertEquals([r1.status, r1.rpcs.length], [200, 1]);
    const row = await statusRow(db);
    assertEquals(row.status, 'retrying');
    assert(String(row.error_message).includes('waiting for a first trade'), String(row.error_message));
    assertEquals(await prices(db), [[U1, 'AAA', 101, null], [U2, 'BBB', 101, null]], 'the priced stocks are written; NTA and BADBX are not');
    // One manager with BOTH a waiting and a failed stock is failing, not waiting.
    await db.query(`delete from drafts where symbol = 'NTA'`);
    await seedWaitingExtra(db, U2, ['NTB']);
    const r3 = await fireAt(db, SUNDAY_NIGHT(), { attempt: 3 });
    assertEquals([r3.status, (await statusRow(db)).status], [500, 'failed']);
    assertEquals(await prices(db), [[U1, 'AAA', 101, null], [U2, 'BBB', 101, null]]);
  } finally {
    noTradeUntilMs = Number.POSITIVE_INFINITY;
    await db.close();
  }
});
async function seedWaitingExtra(db: PGlite, uid: string, syms: string[]) {
  await db.exec(`set session_replication_role = replica`);
  for (const [i, sym] of syms.entries()) {
    await db.query(`insert into drafts (league_id, user_id, symbol, entry_price, quantity, round, pick_number, created_at)
                    values ($1, $2, $3, 100, 3, 800 + $4::int, 800 + $4::int, $5)`, [LEAGUE, uid, sym, i, at(-1, 14)]);
  }
  await db.exec(`set session_replication_role = origin`);
}

Deno.test({ ...OPTS, name: 'waiting 6 (re-price): re-price never writes a row, so a waiting stock stays unwritten and only the written rows are repaired' }, async () => {
  const db = await freshDb();
  noTradeUntilMs = W_REG_OPEN() + MIN;
  try {
    await seedWaiting(db, { [U2]: ['NTX'] });
    await fireAt(db, SUNDAY_NIGHT());
    await db.query(`update week_snapshots set week_start_price = 77`);
    const body = JSON.stringify({ mode: 'reprice_week_start', session_date: d(0), dry_run: false });
    const r = await fireAt(db, SUNDAY_NIGHT() + 5 * MIN, { body });
    assertEquals(r.status, 200);
    assertEquals(await prices(db), [[U1, 'AAA', 101, null], [U2, 'BBB', 101, null]], 'both written rows repaired at the edge; no row created for the waiting NTX');
  } finally {
    noTradeUntilMs = Number.POSITIVE_INFINITY;
    await db.close();
  }
});

Deno.test({ ...OPTS, name: 'waiting 7 (week END): a week is never closed while a stock held at the open has no starting price; the refusal clears by itself once the heal writes it' }, async () => {
  const db = await freshDb();
  noTradeUntilMs = W_REG_OPEN() + MIN;
  try {
    await seedWaiting(db, { [U2]: ['NTX'] });
    await fireAt(db, SUNDAY_NIGHT());
    assertEquals(await prices(db), [[U1, 'AAA', 101, null], [U2, 'BBB', 101, null]]);
    // Past the close, the week end runs before any heal: U2 has a row, but not for every stock held at
    // the open, so NOTHING is closed (not U1, not U2's BBB) and the run is incomplete.
    const we1 = await fire(db, 'snapshot-week-end');
    assert(we1.errors.some((e) => e.includes('1 position(s) held at the open have no baseline row')), we1.errors.join(' | '));
    assertEquals(await prices(db), [[U1, 'AAA', 101, null], [U2, 'BBB', 101, null]], 'no week_end_price written');
    const res1 = (we1.body.results as Row[]).filter((r) => r.leagueId === LEAGUE);
    assertEquals(res1.map((r) => [r.incomplete, r.baselineRefused]), [[true, 'refuse_no_baseline']]);
    // The heal writes the missing start (NTX at its first trade); the next week end closes every row.
    const ws = await fire(db, 'snapshot-week-start');
    assertEquals(ws.errors, []);
    const we2 = await fire(db, 'snapshot-week-end');
    assertEquals(we2.errors, []);
    const after = await prices(db);
    assertEquals(after.map((r) => [r[0], r[1], r[2]]), [[U1, 'AAA', 101], [U2, 'BBB', 101], [U2, 'NTX', 55]]);
    assert(after.every((r) => typeof r[3] === 'number' && (r[3] as number) > 0), JSON.stringify(after));
  } finally {
    noTradeUntilMs = Number.POSITIVE_INFINITY;
    await db.close();
  }
});

// ---------------------------------------------------------------------------
// A manager with SOME start rows and one held stock with none heals with no person involved, under
// either schedule, planted twice (the Planner's condition, spec section 7, 2026-12-21):
//   (i)  before the week's close;
//   (ii) after the other rows already carry their closing prices.
// The missing start is read for the week's own open (from history) and written BESIDE the rows that
// exist, which are never rewritten; the close then closes the new row; the scorer scores the whole
// portfolio. Planted rows carry odd prices (91 / 97) so any rewrite would show.
// ---------------------------------------------------------------------------
for (const schedule of ['regular', 'extended'] as const) {
  Deno.test({ ...OPTS, name: `${schedule}: the week-start write is INSERT-ONLY: a row another firing wrote between this run's coverage read and its write keeps the first writer's price` }, async () => {
    const db = await freshDb();
    try {
      await seed(db, { schedule, holderU1: true, holderU2: true });
      // An overlapping firing writes U1's AAA at 99 after this run read coverage (both missing) and before it writes.
      const ws = await fire(db, 'snapshot-week-start', {
        beforePost: {
          table: 'week_snapshots',
          run: (d) => d.query(`insert into week_snapshots (league_id, user_id, week_number, symbol, quantity, week_start_price, entered_mid_week)
                               values ($1, $2, 1, 'AAA', 10, 99, false)`, [LEAGUE, U1]),
        },
      });
      assertEquals(ws.errors, []);
      const open = schedule === 'regular' ? 100 : 101;
      assertEquals(await prices(db), [[U1, 'AAA', 99, null], [U2, 'BBB', open, null]], 'the first price stands; the missing row is written');
    } finally {
      await db.close();
    }
  });
}

Deno.test({ ...OPTS, name: 'waiting 7b (week END, review of #768): a stock held at the open still WAITING and bought again mid-week gets NO row from week-end (the close is refused whole); the heal writes its start row; the close then closes it and the score counts both lots' }, async () => {
  const db = await freshDb();
  noTradeUntilMs = W_REG_OPEN() + MIN;
  try {
    await seedWaiting(db, { [U2]: ['NTX'] }); // U2 holds BBB (10) and NTX (3) at the open; NTX has no trade yet
    await fireAt(db, SUNDAY_NIGHT());
    assertEquals(await prices(db), [[U1, 'AAA', 101, null], [U2, 'BBB', 101, null]]);
    // U2 buys 2 more NTX on Wednesday at 50: a mid-week buy of a symbol already held at the open.
    await db.exec(`set session_replication_role = replica`);
    await db.query(`insert into trades (league_id, user_id, symbol, action, quantity, price, total_value, created_at)
                    values ($1, $2, 'NTX', 'buy', 2, 50, 100, $3)`, [LEAGUE, U2, at(2, 16)]);
    await db.exec(`set session_replication_role = origin`);
    // Week-end: the per-(holder, symbol) baseline gate refuses the WHOLE close before any mid-week insert.
    const we1 = await fire(db, 'snapshot-week-end');
    assert(we1.errors.some((e) => e.includes('1 position(s) held at the open have no baseline row')), we1.errors.join(' | '));
    assertEquals(await snapshots(db).then((r) => r.map((x) => [x.user_id, x.symbol, x.entered_mid_week, x.week_end_price])),
      [[U1, 'AAA', false, null], [U2, 'BBB', false, null]], 'no NTX row of any kind, nothing closed');
    // The heal writes NTX's START row (the open quantity, 3, at its first trade), not a mid-week row.
    const ws = await fire(db, 'snapshot-week-start');
    assertEquals(ws.errors, []);
    const healed = (await snapshots(db)).find((x) => x.symbol === 'NTX')!;
    assertEquals([healed.quantity, healed.week_start_price, healed.entered_mid_week, healed.week_end_price], [3, 55, false, null]);
    // The close closes every row; the scorer scores the whole portfolio, the mid-week lot included.
    const we2 = await fire(db, 'snapshot-week-end');
    assertEquals(we2.errors, []);
    const rows = await snapshots(db);
    assert(rows.every((x) => typeof x.week_end_price === 'number'), JSON.stringify(rows));
    assertEquals(rows.filter((x) => x.entered_mid_week), [], 'the mid-week buy of an open-held symbol adds no row');
    const ps = await fire(db, 'process-week-results');
    const m = (await db.query<Row>(`select team1_gain::float8 as g1, team2_gain::float8 as g2 from matchups where league_id = $1`, [LEAGUE])).rows[0];
    const end = (sym: string) => rows.find((x) => x.symbol === sym)!.week_end_price as number;
    const g1 = 10 * (end('AAA') - 101);
    const g2 = 10 * (end('BBB') - 101) + 3 * (end('NTX') - 55) + 2 * (end('NTX') - 50);
    assertEquals([m.g1, m.g2], [Math.round(g1 * 100) / 100, Math.round(g2 * 100) / 100], JSON.stringify({ body: ps.body, rows }));
  } finally {
    noTradeUntilMs = Number.POSITIVE_INFINITY;
    await db.close();
  }
});

for (const schedule of ['regular', 'extended'] as const) {
  for (const closedFirst of [false, true]) {
    const label = closedFirst ? '(ii) after the other rows are closed' : '(i) before the close';
    Deno.test({ ...OPTS, name: `${schedule} heal ${label}: the missing start is written beside the rows, the week closes, the whole portfolio is scored` }, async () => {
      const db = await freshDb();
      try {
        await seed(db, { schedule, holderU1: true, holderU2: true });
        await seedWaitingExtra(db, U2, ['CCC']); // U2 held BBB (10) and CCC (3) at the open
        const [open, close] = schedule === 'regular' ? regularCut(d(0), d(4)) : extendedCut(d(0), d(4));
        await db.query(`update matchups set week_start = $2, week_end = $3 where league_id = $1`, [LEAGUE, open, close]);
        await db.exec(`set session_replication_role = replica`);
        const endPrice = closedFirst ? 97 : null;
        await db.query(`insert into week_snapshots (league_id, user_id, week_number, symbol, quantity, week_start_price, week_end_price, entered_mid_week)
                        values ($1, $2, 1, 'AAA', 10, 91, $4, false), ($1, $3, 1, 'BBB', 10, 91, $4, false)`, [LEAGUE, U1, U2, endPrice]);
        await db.exec(`set session_replication_role = origin`);

        // Before the heal, the scorer refuses U2 (CCC held at the open, no start row): nothing scored.
        const ps0 = await fire(db, 'process-week-results');
        assertEquals((await db.query<Row>(`select team1_gain from matchups where league_id = $1`, [LEAGUE])).rows[0].team1_gain, null, JSON.stringify(ps0.body));
        assertEquals((ps0.body.skipped as Row[]).map((x) => x.reason), ['unscoreable_participant_no_start_price'], JSON.stringify(ps0.body));

        const ws = await fire(db, 'snapshot-week-start');
        assertEquals(ws.errors, [], `week-start heals (${schedule}) ${label}`);
        const startCCC = schedule === 'regular' ? 100 : 101; // the week's own open, read from history
        assertEquals(await prices(db), [[U1, 'AAA', 91, endPrice], [U2, 'BBB', 91, endPrice], [U2, 'CCC', startCCC, null]], 'only CCC written; the rows that exist untouched');
        const we = await fire(db, 'snapshot-week-end');
        assertEquals(we.errors, []);
        const rows = await prices(db);
        assertEquals(rows.map((r) => [r[0], r[1], r[2]]), [[U1, 'AAA', 91], [U2, 'BBB', 91], [U2, 'CCC', startCCC]]);
        if (closedFirst) assertEquals([rows[0][3], rows[1][3]], [97, 97], 'a closed row is never re-closed');
        assert(rows.every((r) => typeof r[3] === 'number'), JSON.stringify(rows));

        const ps = await fire(db, 'process-week-results');
        const m = (await db.query<Row>(`select team1_gain::float8 as g1, team2_gain::float8 as g2 from matchups where league_id = $1`, [LEAGUE])).rows[0];
        const gain = (u: string) => rows.filter((r) => r[0] === u).reduce((n, r) => n + (r[1] === 'AAA' || r[1] === 'BBB' ? 10 : 3) * ((r[3] as number) - (r[2] as number)), 0);
        assertEquals([m.g1, m.g2], [Math.round(gain(U1) * 100) / 100, Math.round(gain(U2) * 100) / 100], JSON.stringify(ps.body));
      } finally {
        await db.close();
      }
    });
  }
}

for (const schedule of ['regular', 'extended'] as const) {
  Deno.test({ ...OPTS, name: `${schedule}: the re-baseline refusal still protects a partly CLOSED week (every open position has a row); with one position missing too, ONLY that row is written` }, async () => {
    const db = await freshDb();
    try {
      await seed(db, { schedule, holderU1: true, holderU2: true });
      const [open, close] = schedule === 'regular' ? regularCut(d(0), d(4)) : extendedCut(d(0), d(4));
      await db.query(`update matchups set week_start = $2, week_end = $3 where league_id = $1`, [LEAGUE, open, close]);
      await db.exec(`set session_replication_role = replica`);
      // AAA closed, BBB not yet closed: a partly closed week with every open position baselined.
      await db.query(`insert into week_snapshots (league_id, user_id, week_number, symbol, quantity, week_start_price, week_end_price, entered_mid_week)
                      values ($1, $2, 1, 'AAA', 10, 91, 97, false), ($1, $3, 1, 'BBB', 10, 91, null, false)`, [LEAGUE, U1, U2]);
      await db.exec(`set session_replication_role = origin`);
      const ws1 = await fire(db, 'snapshot-week-start');
      assert(ws1.errors.some((e) => e.includes('partly end-priced but not fully closed — refusing to re-baseline a closed week')), ws1.errors.join(' | '));
      assertEquals((ws1.body.results as Row[]).filter((r) => r.leagueId === LEAGUE).map((r) => r.windowRefused), ['end_priced_incomplete']);
      assertEquals(alpacaCalls, [], 'no price read');
      assertEquals(await prices(db), [[U1, 'AAA', 91, 97], [U2, 'BBB', 91, null]]);
      // Now U2 also held CCC at the open with no row: only CCC is written; BBB keeps its start and stays unclosed.
      await seedWaitingExtra(db, U2, ['CCC']);
      const ws2 = await fire(db, 'snapshot-week-start');
      assertEquals(ws2.errors, []);
      assertEquals(await prices(db), [[U1, 'AAA', 91, 97], [U2, 'BBB', 91, null], [U2, 'CCC', schedule === 'regular' ? 100 : 101, null]]);
    } finally {
      await db.close();
    }
  });
}

Deno.test({ ...OPTS, name: "regular pin: one manager's stock has no price, so the LEAGUE writes nothing for either manager, the run is incomplete and retries, then fails on the last attempt; body and status exactly as before the per-manager path existed" }, async () => {
  const db = await freshDb();
  try {
    await seed(db, { schedule: 'regular', holderU1: true, holderU2: true });
    await seedWaitingExtra(db, U2, ['NOPX']);
    const expectedResults = [{ leagueId: LEAGUE, week: 1, users: 2, snapshots: 0, incomplete: true, missingSymbols: ['NOPX'] }];
    const r1 = await fire(db, 'snapshot-week-start', { attempt: 1 });
    assertEquals(r1.status, 200);
    assertEquals(r1.rpcs.length, 1, 'the retry is scheduled');
    assertEquals(await prices(db), [], 'U1 (AAA priced) is NOT written: under regular the hold is league-wide');
    assertEquals(r1.body, {
      message: 'Snapshot incomplete — retry scheduled', totalSnapshots: 0, results: expectedResults, retryScheduled: true, attempt: 1,
    });
    assert(r1.errors.some((e) => e.includes('no price for 1 symbol(s) [NOPX] — refusing partial snapshot, will retry.')), r1.errors.join(' | '));
    const row1 = (await db.query<Row>(`select status, error_message from cron_job_status where job_name = 'snapshot-week-start'`)).rows[0];
    assertEquals([row1.status, row1.error_message], ['retrying', 'Incomplete: missing prices or failed reads for some leagues']);
    const r3 = await fire(db, 'snapshot-week-start', { attempt: 3 });
    assertEquals(r3.status, 500);
    assertEquals(r3.rpcs, []);
    assertEquals(await prices(db), []);
    assertEquals(r3.body, { message: 'Snapshot incomplete after max retries', totalSnapshots: 0, results: expectedResults, incomplete: true });
    const row3 = (await db.query<Row>(`select status, error_message from cron_job_status where job_name = 'snapshot-week-start'`)).rows[0];
    assertEquals([row3.status, row3.error_message], ['failed', 'Incomplete: league-weeks still refused or incomplete after this run; see results']);
  } finally {
    await db.close();
  }
});

for (const schedule of ['regular', 'extended'] as const) {
  Deno.test({ ...OPTS, name: `${schedule}: a stock with no trade on the open day or the 5 sessions before takes its last real close once that day is past, and the run names it with the date` }, async () => {
    const db = await freshDb();
    noTradeUntilMs = Number.POSITIVE_INFINITY;
    try {
      await seed(db, { schedule, holderU1: true, holderU2: true });
      await seedWaitingExtra(db, U2, ['NTOLD']);
      const ws = await fire(db, 'snapshot-week-start');
      assertEquals([ws.status, ws.errors], [200, []], JSON.stringify(ws.body));
      assertEquals((await prices(db)).map((r) => r[1]), ['AAA', 'BBB', 'NTOLD'], 'every manager of the league has rows');
      assertEquals((await prices(db)).find((r) => r[1] === 'NTOLD')![2], 40);
      const row = (await db.query<Row>(`select status, error_message from cron_job_status where job_name = 'snapshot-week-start'`)).rows[0];
      assertEquals(row.status, 'success');
      assert(String(row.error_message).includes(`opening price from an older close: NTOLD ${d(-10)}`), String(row.error_message));
      if (schedule === 'extended') return; // this fake stock has no 1-minute bar in the week, so nothing there closes it
      // The week then closes and is scored: U1 AAA +100; U2 BBB +100 and 3 NTOLD from 40 to 44.
      assertEquals((await fire(db, 'snapshot-week-end')).errors, []);
      const scored = await fire(db, 'process-week-results');
      const m = (await db.query<Row>(`select team1_gain::float8 as g1, team2_gain::float8 as g2 from matchups where league_id = $1`, [LEAGUE])).rows[0];
      assertEquals([m.g1, m.g2], [100, 112], JSON.stringify(scored.body));
    } finally {
      await db.close();
    }
  });
}

Deno.test({ ...OPTS, name: 'regular, week 1 refused for missing opening prices recovers BY ITSELF past the 72-hour limit: refused, then stale, then week-start and week-end write the rows and the next run scores it once' }, async () => {
  const db = await freshDb();
  const result = async () => (await db.query<Row>(
    `select team1_gain::float8 as g1, team2_gain::float8 as g2, week_end from matchups where league_id = $1`, [LEAGUE])).rows[0];
  const standings = async () => (await db.query<Row>(
    `select user_id, points_for::float8 as pf from league_standings where league_id = $1 and (wins + losses + ties) > 0 order by user_id`, [LEAGUE])).rows.map((r) => [r.user_id, r.pf]);
  const reasons = (b: Row) => (b.skipped as Row[]).map((x) => x.reason);
  try {
    // No week-start run ever wrote this week's rows; both managers hold at the open and at the close.
    await seed(db, { schedule: 'regular', holderU1: true, holderU2: true });
    const nominalEnd = (await result()).week_end;
    // Inside 72 hours: refused, though every price could be read now. Nothing written, no price asked for.
    await db.query(`update matchups set week_end = $2 where league_id = $1`, [LEAGUE, new Date(Date.now() - 3_600_000).toISOString()]);
    const first = await fire(db, 'process-week-results');
    assertEquals([reasons(first.body), alpacaCalls], [['unscoreable_participant_no_snapshot'], []], JSON.stringify(first.body));
    // Past it the batch guard refuses instead. Still pending.
    await db.query(`update matchups set week_end = $2 where league_id = $1`, [LEAGUE, nominalEnd]);
    assertEquals(reasons((await fire(db, 'process-week-results')).body), ['stale_no_snapshots']);
    assertEquals([(await result()).g1, await standings()], [null, []]);
    // The Monday and Tuesday firings still target the past, unscored week and read ITS session prices.
    assertEquals((await fire(db, 'snapshot-week-start')).errors, []);
    assertEquals((await fire(db, 'snapshot-week-end')).errors, []);
    assertEquals(await prices(db), [[U1, 'AAA', 100, 110], [U2, 'BBB', 100, 110]]);
    const scored = await fire(db, 'process-week-results');
    assertEquals([(await result()).g1, (await result()).g2], [100, 100], JSON.stringify(scored.body));
    assertEquals(await standings(), [[U1, 100], [U2, 100]]);
    await fire(db, 'process-week-results');
    assertEquals(await standings(), [[U1, 100], [U2, 100]], 'counted once');
  } finally {
    await db.close();
  }
});

// ---------------------------------------------------------------------------
// A week-end run stopped between its two writes (2026-12-24): the mid-week buys' rows go in FIRST.
// The scorer can only check the rows that exist, so closing the week's other rows before a buy has
// its row left a week that looked finished, and the buy was left out of the score for good.
// ---------------------------------------------------------------------------
for (const schedule of ['regular', 'extended'] as const) {
  for (const broken of ['the mid-week rows', 'the closing prices'] as const) {
    Deno.test({ ...OPTS, name: `${schedule}: week-end fails writing ${broken}: the week is NOT scored without the mid-week buy; the next run closes it and the buy counts` }, async () => {
      const db = await freshDb();
      try {
        await seed(db, { schedule, holderU1: true, holderU2: true });
        await midWeekBuy(db); // U1 also buys 5 CCC at 50 on Wednesday
        const ws = await fire(db, 'snapshot-week-start');
        assertEquals(ws.errors, []);

        const we1 = await fire(db, 'snapshot-week-end', broken === 'the closing prices'
          ? { failPatchOn: 'week_snapshots' }
          : { beforePost: { table: 'week_snapshots', run: () => Promise.reject(new Error('injected write failure')) } });
        assert(we1.errors.some((e) => e.includes('Failed to')), we1.errors.join(' | '));
        assertEquals(we1.rpcs.length, 1, 'an unfinished close asks for its retry');
        const half = await snapshots(db);
        assert(half.some((r) => r.user_id === U1 && r.week_end_price === null), `U1 must look unfinished: ${JSON.stringify(half)}`);

        // The scorer runs in the gap: it must refuse, never score U1 without CCC.
        const ps1 = await fire(db, 'process-week-results');
        const scored = async () => (await db.query<Row>(`select team1_gain::float8 as g1, team2_gain::float8 as g2 from matchups where league_id = $1`, [LEAGUE])).rows[0];
        assertEquals(await scored(), { g1: null, g2: null }, JSON.stringify(ps1.body));
        assertEquals((ps1.body.skipped as Row[]).map((x) => x.reason), ['unscoreable_participant_no_close_price'], JSON.stringify(ps1.body));

        // Healthy again: the close finishes and the whole portfolio is scored.
        const we2 = await fire(db, 'snapshot-week-end');
        assertEquals(we2.errors, []);
        const rows = await snapshots(db);
        assertEquals(rows.map((r) => [r.user_id, r.symbol, r.entered_mid_week]), [[U1, 'AAA', false], [U1, 'CCC', true], [U2, 'BBB', false]]);
        assert(rows.every((r) => r.week_end_price === 110), JSON.stringify(rows));
        await fire(db, 'process-week-results');
        const start = schedule === 'regular' ? 100 : 101;
        assertEquals(await scored(), { g1: 10 * (110 - start) + 5 * (110 - 50), g2: 10 * (110 - start) });
      } finally {
        await db.close();
      }
    });
  }
}

Deno.test('restore env', () => {
  for (const [k, v] of SAVED_ENV) {
    if (v === undefined) Deno.env.delete(k);
    else Deno.env.set(k, v);
  }
});

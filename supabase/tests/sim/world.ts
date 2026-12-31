/**
 * The world (not a test): one throwaway database built from every migration, ONE clock, the price
 * world, the doors (a gateway that serves PostgREST, GoTrue's user lookup and the edge functions
 * in-process) and the scheduler. A run plays through `World`; the checker and reporter read it.
 *
 * Import order matters: `./boot.ts` first (installs the sim clock before any handler loads).
 */
import { namedIn } from './price_world.ts';
import { Hanging, type HangingRun } from './hanging.ts';
import { clock, seedRandom } from './boot.ts';
import { PGlite } from 'npm:@electric-sql/pglite@0.2';
import { createClient, type SupabaseClient } from 'jsr:@supabase/supabase-js@2';
import { loadChain } from '../full_chain.ts';
import { CRON_KEY, FAKE_ENV, identify, install, PUBLISHABLE, Rest, userToken } from './harness.ts';
import { etDate, isSession, marketCap, PriceWorld } from './price_world.ts';
import { halfDays, holidays } from './market_days.ts';
import { Scheduler, SWEEP } from './scheduler.ts';
import { SimLog } from './simlog.ts';
import type { Answers, Hours } from './added_hours.ts';

export const SUPABASE_URL = FAKE_ENV.SUPABASE_URL;
let BASE: File | Blob | null = null;

const SYMBOL_COUNT = 60;
export const SYMBOLS = Array.from({ length: SYMBOL_COUNT }, (_, i) => `S${String.fromCharCode(65 + Math.floor(i / 26))}${String.fromCharCode(65 + (i % 26))}`);

/** What every run starts from: the chain, plus the stand-ins' extra rows (once per process). */
async function baseDb(): Promise<File | Blob> {
  if (BASE) return BASE;
  // a fixed stream, the same in every process: some migrations fill tables with random row ids (the stock
  // categories), and a manager can read those, so they are part of the log. World.create seeds again after.
  seedRandom(0);
  const db0 = new PGlite();
  await loadChain(db0);
  await db0.exec(`set timezone = 'UTC'`);
  await db0.exec(`
    create table net.sim_outbox (id bigserial primary key, url text, headers jsonb, body jsonb, at timestamptz default now());
    create or replace function net.http_post(url text, body jsonb default '{}', params jsonb default '{}',
      headers jsonb default '{}', timeout_milliseconds int default 5000) returns bigint
      language plpgsql as $$ declare v bigint; begin
        insert into net.sim_outbox (url, headers, body) values (url, headers, body) returning id into v; return v; end $$;
    -- pg_cron's own column (the owner of the job), which the shared stand-in table lacks; purge_cron_run_details reads it
    alter table cron.job add column username text not null default current_user;
    insert into vault.secrets (name, secret) values ('cron_apikey', '${CRON_KEY}'), ('invite_preview_ip_salt', 'sim-salt-not-a-secret');
    -- OBSERVATION ONLY (this throwaway database, never a migration): every change to a matchup's score.
    create table public.sim_audit_matchup (id bigserial primary key, matchup_id uuid, at timestamptz default now(),
      old_gain1 numeric, new_gain1 numeric, old_winner text, new_winner text);
    create function public.sim_audit_matchup_fn() returns trigger language plpgsql security definer set search_path = public, pg_temp as $f$ begin
      insert into public.sim_audit_matchup (matchup_id, old_gain1, new_gain1, old_winner, new_winner)
      values (new.id, old.team1_gain, new.team1_gain, old.winner_user_id, new.winner_user_id); return new; end $f$;
    create trigger sim_audit_matchup after update on public.matchups for each row
      when (old.team1_gain is distinct from new.team1_gain or old.team2_gain is distinct from new.team2_gain
            or old.winner_user_id is distinct from new.winner_user_id)
      execute function public.sim_audit_matchup_fn();
    -- and every change to a claim, and every state of the claim order (the app overwrites both in place)
    create table public.sim_audit_claims (id bigserial primary key, at timestamptz default now(), kind text, league_id uuid, now jsonb, was jsonb, line text[]);
    create index sim_audit_claims_ended on public.sim_audit_claims (league_id) where now->>'status' <> 'pending';
    create function public.sim_audit_claim_fn() returns trigger language plpgsql security definer set search_path = public, pg_temp as $f$ begin
      insert into public.sim_audit_claims (kind, league_id, now, was) values ('claim', coalesce(new.league_id, old.league_id), to_jsonb(new), to_jsonb(old)); return null; end $f$;
    create trigger sim_audit_claim after insert or update or delete on public.claims for each row execute function public.sim_audit_claim_fn();
    create function public.sim_audit_line_fn() returns trigger language plpgsql security definer set search_path = public, pg_temp as $f$ begin
      insert into public.sim_audit_claims (kind, league_id, line)
        select 'line', l, (select array_agg(w.user_id order by w.position) from public.waiver_order w where w.league_id = l)
          from (select distinct league_id l from touched) x order by l; return null; end $f$;
    create trigger sim_audit_line_new after insert on public.waiver_order referencing new table as touched for each statement execute function public.sim_audit_line_fn();
    create trigger sim_audit_line_set after update on public.waiver_order referencing new table as touched for each statement execute function public.sim_audit_line_fn();
    -- and every draft date a league has had (the app clears it when a manager leaves)
    create table public.sim_audit_draft_date (id bigserial primary key, at timestamptz default now(), league_id uuid, draft_date timestamptz);
    create function public.sim_audit_draft_date_fn() returns trigger language plpgsql security definer set search_path = public, pg_temp as $f$ begin
      insert into public.sim_audit_draft_date (league_id, draft_date) values (new.id, new.draft_date); return null; end $f$;
    create trigger sim_audit_draft_date after insert or update of draft_date on public.leagues for each row execute function public.sim_audit_draft_date_fn();
    -- and every draft order a league has had (the app rewrites it in place until it locks)
    create table public.sim_audit_draft_order (id bigserial primary key, at timestamptz default now(), league_id uuid, line text[]);
    create function public.sim_audit_draft_order_fn() returns trigger language plpgsql security definer set search_path = public, pg_temp as $f$ begin
      insert into public.sim_audit_draft_order (league_id, line)
        select l, (select array_agg(o.user_id order by o.position) from public.league_draft_order o where o.league_id = l)
          from (select distinct league_id l from touched) x order by l; return null; end $f$;
    create trigger sim_audit_draft_order_new after insert on public.league_draft_order referencing new table as touched for each statement execute function public.sim_audit_draft_order_fn();
    create trigger sim_audit_draft_order_set after update on public.league_draft_order referencing new table as touched for each statement execute function public.sim_audit_draft_order_fn();
    create trigger sim_audit_draft_order_gone after delete on public.league_draft_order referencing old table as touched for each statement execute function public.sim_audit_draft_order_fn();
    revoke all on public.sim_audit_matchup, public.sim_audit_claims, public.sim_audit_draft_date, public.sim_audit_draft_order from public, anon, authenticated, service_role;
    revoke all on function public.sim_audit_matchup_fn(), public.sim_audit_claim_fn(), public.sim_audit_line_fn(), public.sim_audit_draft_date_fn(), public.sim_audit_draft_order_fn() from public, anon, authenticated, service_role;
  `);
  BASE = await db0.dumpDataDir();
  await db0.close();
  return BASE;
}

/** The largest reply that is still safe: PGlite 0.2's buffer is 16 MB, and a larger reply damages the database's memory without saying so. */
export const REPLY_LIMIT = 15 * 1024 * 1024;
/** From the first reply over the limit on, every statement fails with the name of the one that was too large. */
export function limitReplies(db: PGlite) {
  type Raw = { execProtocolRaw: (message: Uint8Array, options?: unknown) => Promise<Uint8Array>; close: () => Promise<void> };
  const d = db as unknown as Raw, send = d.execProtocolRaw.bind(db), close = d.close.bind(db);
  let asked = '', broken: Error | null = null;
  d.execProtocolRaw = async (message, options) => {
    if (broken) throw broken;
    // a statement is parsed ('P') and then executed: the reply comes with the later message
    if (message[0] === 80 || message[0] === 81) asked = new TextDecoder().decode(message.slice(5, 400)).replace(/[^\x20-\x7e]+/g, ' ').trim();
    const tooLarge = (how: string) => broken = new Error(`the simulator read too much at once (${how}; the limit is ${REPLY_LIMIT / 1048576} MB): read it in parts. The statement: ${asked}`);
    try {
      const reply = await send(message, options);
      if (reply.length > REPLY_LIMIT) throw tooLarge(`${(reply.length / 1048576).toFixed(1)} MB`);
      return reply;
    } catch (e) {
      throw e instanceof WebAssembly.RuntimeError ? tooLarge('the database died of it') : e;
    }
  };
  d.close = async () => { if (!broken) await close(); };
}

let WORLDS = 0;
export interface WorldOpts { seed: number; outDir: string; /** The schedule in force in this world's own database (default: today's hours). */ hours?: Hours; /** What the supplier answers on the 23-hour day where nobody has measured it. */ answers?: Answers; /** Share handler instances (and their caches) with other worlds: only for the isolation control. */ sharedHandlers?: boolean; include?: (job: string, w: World) => boolean }

export class World {
  db!: PGlite;
  rest!: Rest;
  prices: PriceWorld;
  log: SimLog;
  /**
   * Every edge function call the app made (a manager's own client, `as`), with what it sent, what it was answered,
   * and whether an injected fault broke a request it made. The scheduler's calls are not here: they are its runs.
   */
  doorCalls: Array<{ fn: string; status: number; at: number; user: string; faulted: boolean; req?: unknown; res?: unknown }> = [];
  /** Every database function a manager's own client called. */
  rpcCalls: Array<{ fn: string; at: number; user: string; req: Record<string, unknown>; res?: unknown }> = [];
  /** Every answer a manager's own client was given (its first 4,000 characters). */
  replies: Array<{ at: number; user: string; what: string; body: string }> = [];
  /** Stocks that have left the list of those that can be bought, and when. */
  readonly offList = new Map<string, number>();
  /** As the nightly refresh of the stock list would: this stock no longer qualifies. */
  async leaveList(symbol: string) {
    await this.sqlOwner.query(`update symbols set is_draftable = false where symbol = $1`, [symbol]);
    this.offList.set(symbol, clock.now());
  }
  /** Leagues a scenario sets up so that their draft cannot start, and why (D1). */
  cannotStart = new Map<string, string>();
  /** Database requests of the server's own that fail for a while (prices have theirs: `prices.faults`). */
  dbFaults: Array<{ from: number; to: number; method: string | RegExp; match: RegExp; hits: number; /** It keeps the standings from being worked out or saved. */ standings?: boolean }> = [];
  /** Every request an injected fault has broken so far, of prices or of the database. */
  get faultHits(): number { return this.prices.faultHits + this.dbFaults.reduce((n, f) => n + f.hits, 0); }
  /** Is a fault on at `t`? (A stock without a price is no fault.) */
  faultOn(t: number): boolean { return [...this.prices.faults.filter((f) => f.kind !== 'unpriced'), ...this.dbFaults].some((f) => t >= f.from && t < f.to); }
  /** 'draft' until the draft is over, then 'season' (a run's own phase; jobs may be scoped by it). */
  phase: 'draft' | 'season' = 'draft';
  /** Callbacks run after every job run, once its handler has answered and its background work finished. */
  afterJob: Array<(r: import('./scheduler.ts').JobRun) => Promise<void>> = [];
  /** Callbacks run just before the hours change with a season running. */
  beforeHours: Array<() => Promise<void>> = [];
  scheduler!: Scheduler;
  /** Price requests that hang (hanging.ts), once a scenario has asked for them: runs of jobs can overlap from then on. */
  hanging: Hanging | null = null;
  letHang(cutMs?: number): Hanging { return this.hanging = new Hanging(() => this.rest.idle(), cutMs); }
  private answers = new Map<HangingRun, Promise<unknown>>();
  /** Every price request hangs from `from` to `to`, and the checks know it. */
  hangs(from: number, to: number) { this.hanging!.spells.push({ from, to }); this.prices.faults.push({ kind: 'hangs', from, to }); }
  /** A manager's own request while prices may hang: the clock and the jobs go on until it is answered. Null: the server stopped it. */
  async asks<T>(fn: string, call: () => PromiseLike<T>): Promise<T | null> {
    const { run, done } = await this.hanging!.start(-1, fn, async () => await call());
    while (run.ended === undefined) await this.scheduler.runUntil(Math.min(clock.now() + 1_000, Math.max(clock.now(), this.hanging!.next())));
    return await done;
  }
  private restore: (() => void) | null = null;
  /** Direct SQL as the table owner, queued behind every gateway request (one connection, one role at a time). */
  sqlOwner = {
    query: <T = Record<string, unknown>>(text: string, params?: unknown[]) => this.rest.exclusive(() => this.db.query<T>(text, params)),
    exec: (text: string) => this.rest.exclusive(() => this.db.exec(text)),
  } as unknown as Pick<PGlite, 'query' | 'exec'>;
  private clients = new Map<string, SupabaseClient>();
  constructor(readonly opts: WorldOpts) {
    this.prices = new PriceWorld(opts.seed, () => clock.now(), opts.hours);
    this.prices.listed = new Set(SYMBOLS);
    this.prices.sleep = (ms) => clock.set(clock.now() + ms);
    this.prices.added.answers = opts.answers ?? 'usual';
    this.log = new SimLog(opts.outDir, () => clock.now());
  }

  static async create(opts: WorldOpts): Promise<World> {
    const w = new World(opts);
    // The base database is built once per process and consumes randomness the first time: build it BEFORE
    // seeding, so the first world of a process and every later one start from the same random stream.
    const base = await baseDb();
    w.db = new PGlite({ loadDataDir: base });
    limitReplies(w.db);
    seedRandom(opts.seed);
    await w.db.exec(`set timezone = 'UTC'`);
    // Postgres's random() (the draft's random order, among others) is seeded from the run's seed.
    await w.db.query(`select setseed($1)`, [((opts.seed % 1000) + 1) / 1001]);
    w.rest = new Rest(w.db);
    w.restore = install(w.rest, {
      alpaca: (url, signal) => {
        const hung = w.hanging?.request(url, signal);
        if (hung) return w.hanging!.asleep(hung);
        const run = w.hanging?.current();
        if (run) for (const s of namedIn(url)) run.answered.add(s);
        if (run) w.prices.during({ no: run.no, fn: run.fn }); // runs overlap: each request is its own run's
        try { return w.prices.alpaca(url); } finally { if (run) w.prices.during(null); }
      },
      around: (work) => w.hanging ? w.hanging.around(work) : work(),
      tag: opts.sharedHandlers ? 'shared' : `w${++WORLDS}`,
      mark: () => w.faultHits,
      breaks: (method, url, headers, body) => {
        if (identify(headers).role !== 'service_role') return false; // the server's own requests, never a manager's
        const t = clock.now(), f = w.dbFaults.find((x) => t >= x.from && t < x.to && (x.method instanceof RegExp ? x.method.test(method) : x.method === method)
          && x.match.test(`${decodeURIComponent(url.pathname + url.search)} ${body}`)); // an insert names its rows in the body
        if (f) f.hits++;
        return f !== undefined;
      },
      log: (e) => {
        w.log.request({ method: e.method, url: e.url, status: e.status, reqBody: e.reqBody, resBody: e.resBody });
        const [, kind, fn] = /\/(functions\/v1|rest\/v1\/rpc|rest\/v1)\/([\w-]+)/.exec(e.url) ?? [];
        if (w.hanging && kind === 'rest/v1' && fn === 'drafts' && e.method === 'POST' && e.status === 201) {
          for (const x of [e.reqBody].flat() as Array<{ league_id: string; pick_number: number }>) w.hanging.current()?.picks.push(`${x.league_id}#${x.pick_number}`);
        }
        if (fn === 'claim_draft_turn_lease') w.hanging?.current()?.turns.add((e.reqBody as { p_league_id: string }).p_league_id);
        if (!fn || !e.user) return;
        w.replies.push({ at: clock.now(), user: e.user, what: fn, body: e.resBody ?? '' });
        if (kind === 'rest/v1') return;
        let res: unknown;
        try { res = JSON.parse(e.resBody ?? ''); } catch { /* not JSON, or cut short */ }
        if (kind !== 'functions/v1') {
          w.rpcCalls.push({ fn, at: clock.now(), user: e.user, req: (e.reqBody ?? {}) as Record<string, unknown>, res });
          return;
        }
        w.doorCalls.push({ fn, status: e.status, at: clock.now(), user: e.user, faulted: w.faultHits > (e.since ?? 0), req: e.reqBody, res });
      },
    });
    w.scheduler = new Scheduler(w.sqlOwner, clock, {
      include: opts.include ? (j: string) => opts.include!(j, w) : undefined,
      // A draft is "open" while one is in progress, or is due to start within two hours either way
      // (the start, watch and room-opening passes of the sweep all live in that window).
      draftOpen: async () => (await w.sqlOwner.query(`select 1 from leagues where draft_status = 'in_progress'
          or (draft_status = 'not_started' and draft_date is not null and (
                abs(extract(epoch from (draft_date - now()))) < 90                         -- the start pass
             or abs(extract(epoch from (draft_date - interval '1 hour' - now()))) < 90))   -- the room-opening gate
          limit 1`)).rows.length > 0,
      draftOpensAt: async () => {
        // the next instant a draft's fast window opens: 90 s before its room-opening gate or its start
        const r = (await w.sqlOwner.query<{ t: string | null }>(`select (extract(epoch from min(t)) * 1000)::bigint::text t from (
            select draft_date - interval '1 hour' - interval '90 seconds' t from leagues where draft_status = 'not_started' and draft_date is not null
            union all select draft_date - interval '90 seconds' from leagues where draft_status = 'not_started' and draft_date is not null) x
          where t > now()`)).rows[0];
        return r?.t ? Number(r.t) : null;
      },
      // Claims: "busy" while any claim is still pending and the market is open (or opens within two
      // minutes); the next such window is two minutes before the next open. And while the check has a repair
      // on record that its next run can settle: a stall of waiting claims, or a late run that has since run.
      claimsBusy: async () => (await w.sqlOwner.query(`select 1 from claims c, lateral public.trading_window_status(now()) t
          where c.status = 'pending' and (t.status = 'open' or t.next_open_at - now() <= interval '2 minutes')
        union all select 1 from repair_log g where g.worked is null and (g.kind = 'claims_wait_stale'
          or (g.kind = 'claims_run_late' and exists (select 1 from claims_runs r where r.league_id = g.league_id and r.run_date = g.trading_day))) limit 1`)).rows.length > 0,
      claimsOpensAt: async () => {
        const r = (await w.sqlOwner.query<{ t: string | null }>(`select (extract(epoch from t.next_open_at - interval '2 minutes') * 1000)::bigint::text t
            from public.trading_window_status(now()) t where t.status = 'closed' and exists (select 1 from claims where status = 'pending')`)).rows[0];
        return r?.t ? Number(r.t) : null;
      },
      deliver: async (url, headers, body, no) => {
        const hits = w.faultHits, fn = /\/functions\/v1\/([\w-]+)/.exec(url)?.[1] ?? '';
        // two runs of the claims job can share a minute: what each wrote, and what each asked for, tells them apart
        const last = async () => Number((await w.sqlOwner.query<{ n: string }>(`select coalesce(max(id), 0)::text n from sim_audit_claims`)).rows[0].n);
        const from = fn === 'claims-run' ? await last() : null;
        const post = () => fetch(url.replace(/^https:\/\/[^/]+/, SUPABASE_URL), {
          method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body ?? {}),
        });
        if (w.hanging) {
          const before = from, { run, done } = await w.hanging.start(no, fn, post);
          const answer = async (r: Response | null) => {
            if (!r) return { cut: true, faulted: true };
            let b: unknown = null; try { b = await r.json(); } catch { /* none */ }
            return { status: r.status, faulted: run.hung > 0 || w.faultHits > hits, wrote: before === null ? undefined : [before, await last()] as [number, number],
              distrusted: (b as { edgeReadBudget?: { distrustedBatches?: number } } | null)?.edgeReadBudget?.distrustedBatches };
          };
          if (run.ended === undefined) { const later = done.then(answer); w.answers.set(run, later); return { status: 0, body: null, later }; }
          return { status: 0, body: null, ...await answer(await done) };
        }
        w.prices.during({ no, fn });
        const res = await post();
        let b: unknown = null; try { b = await res.json(); } catch { /* none */ }
        await w.rest.idle(); // work a handler left running after it answered finishes before the next step
        w.prices.during(null);
        return { status: res.status, body: b, faulted: w.faultHits > hits, wrote: from === null ? undefined : [from, await last()],
          distrusted: (b as { edgeReadBudget?: { distrustedBatches?: number } } | null)?.edgeReadBudget?.distrustedBatches };
      },
      wakesAt: () => w.hanging?.next() ?? Infinity,
      wake: async () => { // a run that ends now has told the scheduler so before anything else happens
        await w.hanging!.wake();
        for (const [run, later] of w.answers) if (run.ended !== undefined) { w.answers.delete(run); await later; }
      },
      onRun: (r) => w.log.job(r),
      after: async (r) => { await w.savePrices(); for (const f of w.afterJob) await f(r); },
    });
    return w;
  }

  /** Call a function once as the cron does (its key), outside the scheduler. */
  async invoke(fn: string): Promise<{ status: number; body: unknown }> {
    const res = await fetch(`${SUPABASE_URL}/functions/v1/${fn}`, { method: 'POST', headers: { 'content-type': 'application/json', apikey: CRON_KEY }, body: '{}' });
    let body: unknown = null; try { body = await res.json(); } catch { /* none */ }
    await this.rest.idle();
    return { status: res.status, body };
  }

  async close() { this.restore?.(); seedRandom(null); await this.db.close(); }

  /** The app's own client for a signed-in manager: their JWT, the publishable key, rules in force. */
  as(uid: string): SupabaseClient {
    let c = this.clients.get(uid);
    if (!c) {
      c = createClient(SUPABASE_URL, PUBLISHABLE, {
        global: { headers: { Authorization: `Bearer ${userToken(uid)}` } },
        auth: { persistSession: false, autoRefreshToken: false },
      });
      this.clients.set(uid, c);
    }
    return c;
  }

  /**
   * Seed the market: weekdays as sessions (holidays and half days only with the real calendar), coverage, symbols, and the schedule in force. `extended` is
   * switched on as Giorgio would do it, in this throwaway database only: `price_ready` first, because the row in force
   * may only name a schedule that is ready, then the switch itself.
   */
  async seedMarket(fromDate: string, throughDate: string) {
    const q = (s: string, p: unknown[] = []) => this.db.query(s, p);
    await this.db.exec(`delete from market_calendar; delete from market_calendar_coverage;`);
    await q(`insert into market_calendar_coverage (covered_from, covered_through) values ($1, $2)`, [fromDate, throughDate]);
    await q(`insert into market_calendar (session_date, open_et, close_et)
             select g::date, '09:30', '16:00' from generate_series($1::date, $2::date, interval '1 day') g
              where extract(isodow from g) between 1 and 5`, [fromDate, throughDate]);
    if (holidays().length) {
      await q(`delete from market_calendar where session_date = any($1::date[])`, [holidays()]);
      await q(`update market_calendar set close_et = '13:00' where session_date = any($1::date[])`, [halfDays()]);
    }
    const hours = this.prices.hours;
    await this.writeHours(hours);
    for (const s of SYMBOLS) {
      await q(`insert into symbols (symbol, name, exchange, is_etf, active, is_draftable, last_price, last_price_at, enriched_at, market_cap)
               values ($1, $2, 'NASDAQ', false, true, true, $3, now(), now(), $4) on conflict (symbol) do nothing`,
        [s, `Sim ${s} Inc`, this.prices.priceAt(s, clock.now()), marketCap(this.opts.seed, s)]);
    }
    this.pricesSaved = this.prices.lastClosedDay(clock.now());
    this.prices.noteSaved(new Map(SYMBOLS.map((s) => [s, this.prices.priceAt(s, clock.now())])));
  }
  /** Change the hours with a season running, by the two statements Giorgio would make (in this throwaway database only). */
  async setHours(hours: Hours) { for (const f of this.beforeHours) await f(); this.prices.switchHours(hours); await this.writeHours(hours); }
  private async writeHours(hours: Hours) {
    if (hours === 'extended') await this.db.query(`update trading_schedules set price_ready = true where name = 'extended'`);
    await this.db.query(`update trading_schedule_in_force set schedule = $1`, [hours]);
  }
  /** The trading day whose close the saved prices are, or are newer than. */
  private pricesSaved: string | null = null;
  /**
   * The saved prices (`symbols.last_price`), once each trading day: the last `iex` trade, at the first job after the
   * regular close. It stands in for enrich-symbols, which the simulator does not run: that job goes round all the
   * stocks in about two trading days and, like this, writes the price without stamping `last_price_at`.
   */
  async savePrices() {
    const now = clock.now(), day = this.prices.lastClosedDay(now);
    if (this.pricesSaved === null || day <= this.pricesSaved) return;
    this.pricesSaved = day;
    const known = SYMBOLS.filter((s) => this.prices.hasPrice(s, now)); // one without a price keeps its last one
    this.prices.noteSaved(new Map(known.map((s) => [s, this.prices.lastTrade(s, now).p])));
    await this.sqlOwner.query(`update symbols s set last_price = x.p, enriched_at = now() from unnest($1::text[], $2::numeric[]) x(s, p) where s.symbol = x.s`,
      [known, known.map((s) => this.prices.lastTrade(s, now).p)]);
  }

  /** Create a signed-up manager (auth.users + profile), as sign-up leaves them. */
  async signUp(uid: string, username: string) {
    await this.db.query(`insert into auth.users (id, email, aud, role) values ($1, $2, 'authenticated', 'authenticated') on conflict do nothing`, [uid, `${username}@sim.test`]);
    await this.db.query(`insert into user_profiles (id, username) values ($1, $2) on conflict (id) do update set username = excluded.username`, [uid, username]);
  }
}
export { SWEEP, etDate, isSession };

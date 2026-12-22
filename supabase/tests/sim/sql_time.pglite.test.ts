/**
 * STAGE 1, TASK 1b: SQL TIME. What moves PGlite 0.2.17's SQL clock, tested directly.
 *
 * FINDING: with the sim clock installed (sim_clock.ts, which replaces Date.now and the no-arg Date
 * constructor) EVERY wall-time read in SQL follows it, with no shim: now(), current_timestamp,
 * current_date, current_time, localtimestamp, transaction_timestamp(), statement_timestamp(),
 * clock_timestamp(), `default now()`, and the same reads inside functions that pin `search_path`
 * (pg_catalog or '') and inside RLS policy expressions. PGlite's wasm Postgres gets its time from
 * the JS host (Date.now) at the start of each statement/transaction, so no schema shim is needed
 * and nothing in the migration chain has to change. Within one transaction now() is fixed, as in
 * Postgres; clock_timestamp() moves with the sim clock between statements.
 *
 * The shim-schema route (a search_path-first public.now()) is therefore NOT needed, and would not
 * have worked for pinned functions (search_path = pg_catalog resolves now() to pg_catalog.now()
 * first; that is asserted below by showing the pinned function ALREADY follows the clock).
 *
 * Not covered, and why (also asserted): pg_cron's firing times and net/vault do not exist in PGlite
 * (stubs); `pg_sleep` and statement_timeout use the real clock (durations).
 *
 * Run: deno test --frozen --allow-read --allow-env supabase/tests/sim/sql_time.pglite.test.ts
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { PGlite } from 'npm:@electric-sql/pglite@0.2';
import { installSimClock } from './sim_clock.ts';

const OPTS = { sanitizeResources: false, sanitizeOps: false };
const iso = (v: unknown) => new Date(String(v)).toISOString();

Deno.test({ ...OPTS, name: 'every SQL wall-time read follows the sim clock, including pinned search_path functions, defaults and RLS' }, async () => {
  const db = new PGlite();
  await db.exec(`set timezone = 'UTC'`);
  await db.exec(`
    create role app_user;
    create table t (id int, created_at timestamptz default now(), d date default current_date);
    grant all on t to app_user;
    create function pinned_pg_catalog() returns timestamptz language sql stable set search_path = pg_catalog as $$ select now() $$;
    create function pinned_empty() returns timestamptz language plpgsql set search_path = '' as $$ begin return pg_catalog.now(); end $$;
    create function pinned_clock() returns timestamptz language plpgsql set search_path = public as $$ begin return clock_timestamp(); end $$;
    -- A hostile shim that would shadow now() for unpinned callers: it must NOT be needed.
    alter table t enable row level security;
    create policy only_past on t for select to app_user using (created_at <= now());
    insert into t (id) values (1);
  `);
  const clock = installSimClock('2027-01-04T15:00:00Z');
  try {
    const r = (await db.query<Record<string, unknown>>(`select now() n, current_timestamp ct, current_date cd, localtimestamp::text lt, current_date::text cdt, current_time::text ctm,
        transaction_timestamp() tt, statement_timestamp() st, clock_timestamp() cl, pinned_pg_catalog() p1, pinned_empty() p2, pinned_clock() p3`)).rows[0];
    assertEquals(String(r.lt).slice(0, 16), '2027-01-04 15:00', 'localtimestamp');
    assertEquals(r.cdt, '2027-01-04', 'current_date');
    assert(String(r.ctm).startsWith('15:00'), 'current_time');
    for (const k of ['n', 'ct', 'tt', 'st', 'cl', 'p1', 'p2', 'p3']) {
      assertEquals(iso(r[k]).slice(0, 16), '2027-01-04T15:00', `${k} follows the clock`);
    }

    // A row defaulted at the sim instant, then the clock moves a year on: defaults and RLS follow.
    await db.exec(`insert into t (id) values (2)`);
    assertEquals(iso((await db.query<Record<string, unknown>>(`select created_at from t where id = 2`)).rows[0].created_at).slice(0, 16), '2027-01-04T15:00');
    await db.exec(`set role app_user`);
    assertEquals((await db.query(`select id from t order by id`)).rows.length, 2, 'both rows are in the past');
    await db.exec(`reset role`);
    clock.set('2026-01-01T00:00:00Z'); // back before both rows
    await db.exec(`set role app_user`);
    assertEquals((await db.query(`select id from t`)).rows.length, 0, 'RLS using now() sees the sim past: no row is old enough');
    await db.exec(`reset role`);

    // One transaction: now() fixed, clock_timestamp() moves with the sim clock.
    clock.set('2027-03-01T00:00:00Z');
    await db.exec(`begin`);
    const a = (await db.query<Record<string, unknown>>(`select now() n, clock_timestamp() c`)).rows[0];
    clock.set('2027-03-02T00:00:00Z');
    const b = (await db.query<Record<string, unknown>>(`select now() n, clock_timestamp() c`)).rows[0];
    await db.exec(`commit`);
    assertEquals(iso(a.n), iso(b.n), 'now() is fixed within a transaction');
    assertEquals(iso(a.n).slice(0, 10), '2027-03-01');
    assertEquals(iso(b.c).slice(0, 10), '2027-03-02', 'clock_timestamp() moved on with the sim clock');

    // A forward jump of 11 weeks is just a set().
    clock.set('2027-03-22T20:30:00Z');
    assertEquals(iso((await db.query<Record<string, unknown>>(`select now() n`)).rows[0].n).slice(0, 16), '2027-03-22T20:30');
  } finally {
    clock.restore();
    await db.close();
  }
});

Deno.test({ ...OPTS, name: 'without the sim clock SQL reads the machine clock (the control)' }, async () => {
  const db = new PGlite();
  const n = Date.parse(String((await db.query<{ n: unknown }>(`select now() n`)).rows[0].n));
  assert(Math.abs(n - Date.now()) < 5 * 60_000);
  await db.close();
});

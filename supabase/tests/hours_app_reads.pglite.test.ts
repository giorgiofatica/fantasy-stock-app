/**
 * 20261221500000_hours_app_reads on the full migration chain (market hours plan, workstream 4).
 *
 * Two reads the app needs and the server did not offer:
 *   A. trading_calendar_windows() is executable by authenticated (anon and public stay out, the
 *      weekly jobs' service_role grant stays). It is SECURITY INVOKER, so this also proves the
 *      signed-in role can read every table it draws from and gets the SAME rows as the jobs.
 *   B. get_claims_report_days also returns filled_at, the first fill of that league's run day, so
 *      the report can name the day the claim filled. The member gate and the run_date key are
 *      unchanged. A new return column needs DROP + CREATE, which RESETS privileges to Supabase's
 *      defaults (anon and service_role included), so the ACL is asserted here and not assumed.
 *
 * Also pinned, because the app's week edges depend on it: the function answers under the schedule in
 * force NOW, so a switch redraws days that are already over.
 *
 * Run: deno test --allow-read --allow-env supabase/tests/hours_app_reads.pglite.test.ts
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { PGlite } from 'npm:@electric-sql/pglite@0.2';
import { applyFrom, loadChain } from './full_chain.ts';

const VERSION = '20261221500000';
const CHECKS_URL = new URL('../../docs/security/2026-12-21-hours-app-reads-checks.sql', import.meta.url);

const A = '00000000-0000-4000-8000-0000000000a1';
const B = '00000000-0000-4000-8000-0000000000b2';
const X = '00000000-0000-4000-8000-0000000000d4'; // outsider
const L1 = '00000000-0000-4000-8000-000000048a01';
const L2 = '00000000-0000-4000-8000-000000048a02';

// deno-lint-ignore no-explicit-any
type Row = any;
type Role = 'anon' | 'authenticated' | 'service_role';

Deno.test({
  name: 'hours app reads: the calendar windows grant and the claims report day',
  sanitizeResources: false,
  sanitizeOps: false,
  async fn(t) {
    const db = new PGlite();
    const q = async (s: string, p: unknown[] = []) => (await db.query<Row>(s, p)).rows;
    const one = async (s: string, p: unknown[] = []) => (await q(s, p))[0];
    async function as<T>(role: Role, sub: string | null, fn: () => Promise<T>): Promise<T> {
      await db.exec(`set role ${role}`);
      await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [sub ?? '']);
      try {
        return await fn();
      } finally {
        await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`).catch(() => {});
      }
    }
    async function refusedCode(fn: () => Promise<unknown>): Promise<string> {
      try {
        await fn();
      } catch (e) {
        return (e as Row).code;
      }
      return 'answered';
    }
    const windowsSql = `select session_date::text d, open_et::text o, close_et::text c,
                               to_json(opens_at) #>> '{}' opens, to_json(closes_at) #>> '{}' closes, schedule
                          from public.trading_calendar_windows() order by session_date`;
    const aclOf = (name: string) =>
      one(`select proacl::text acl, prosecdef, provolatile, proconfig::text cfg
             from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and proname = $1`, [name]);

    await loadChain(db, { untilBefore: VERSION });
    await db.exec(`set timezone = 'UTC'`);
    await db.exec(`delete from market_calendar; delete from market_calendar_coverage;`);
    await q(`insert into market_calendar_coverage (covered_from, covered_through) values ('2027-01-01', '2027-03-31')`);
    // Three weeks of sessions around the March 2027 spring-forward (Sun Mar 14).
    await q(`insert into market_calendar (session_date, open_et, close_et)
             select d::date, '09:30', '16:00' from generate_series('2027-03-01'::date, '2027-03-19'::date, interval '1 day') d
              where extract(isodow from d) between 1 and 5`);

    await t.step('before: the app is refused the windows, and the report days carry only run_date', async () => {
      assertEquals(await refusedCode(() => as('authenticated', A, () => q(windowsSql))), '42501');
      const cols = await one(`select pg_get_function_result('public.get_claims_report_days(uuid)'::regprocedure) r`);
      assertEquals(cols.r, 'TABLE(run_date date)');
    });

    // Only THIS migration: a later one (e.g. 20261223000000, push_tokens.time_zone) is not this test's business, and an
    // open-ended apply made the assertion below fail for every migration added after it.
    const applied = await applyFrom(db, VERSION, { untilBefore: `${Number(VERSION) + 1}` });
    assertEquals(applied, [`${VERSION}_hours_app_reads.sql`]);

    await t.step('A: authenticated and service_role may execute the windows, anon and public may not', async () => {
      const f = await aclOf('trading_calendar_windows');
      assertEquals(f.acl, '{postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}');
      assertEquals([f.prosecdef, f.provolatile, f.cfg], [false, 's', '{"search_path=public, pg_temp"}']);
      assertEquals(await refusedCode(() => as('anon', null, () => q(windowsSql))), '42501');
    });

    await t.step('A: a signed-in player reads the SAME rows as the jobs, bounds and schedule included', async () => {
      const mine = await as('authenticated', A, () => q(windowsSql));
      const jobs = await as('service_role', null, () => q(windowsSql));
      assertEquals(mine, jobs);
      assertEquals(mine.length, 15);
      assert(mine.every((r: Row) => r.opens && r.closes && r.schedule === 'regular'), JSON.stringify(mine[0]));
      assertEquals([mine[0].opens, mine[0].closes], ['2027-03-01T14:30:00+00:00', '2027-03-01T21:00:00+00:00']);
    });

    await t.step('A: a switch redraws days already over (so a past week must use its STORED window)', async () => {
      await q(`update trading_schedules set price_ready = true where name = 'extended'`);
      await q(`update trading_schedule_in_force set schedule = 'extended'`);
      try {
        const rows = await as('authenticated', A, () => q(windowsSql));
        // Monday Mar 1, long over: its window now starts Sunday 9 PM ET, which it never traded.
        assertEquals([rows[0].d, rows[0].opens, rows[0].schedule], ['2027-03-01', '2027-03-01T02:00:00+00:00', 'extended']);
      } finally {
        await q(`update trading_schedule_in_force set schedule = 'regular'`);
      }
    });

    // ---- the report days ---------------------------------------------------------------------------
    for (const u of [A, B, X]) await q(`insert into auth.users (id, email) values ($1, $2)`, [u, `${u.slice(-2)}@example.test`]);
    let code = 0;
    for (const lg of [L1, L2]) {
      await q(`insert into leagues (id, name, commissioner_id, invite_code, num_participants, league_type, num_weeks, playoff_teams, stake_mode, budget_amount, num_rounds)
               values ($1, 'League', $2, $3, 8, 'matchup', 2, 2, 'budget_cap', 10000, 3)`, [lg, A, `HOURS0${++code}`]);
      await q(`insert into league_members (league_id, user_id, role) values ($1, $2, 'commissioner'), ($1, $3, 'member')`, [lg, A, B]);
    }
    /** One claim, placed then ended. `at` null leaves it pending. */
    async function claim(lg: string, user: string, symbol: string, runDate: string, status: string, at: string | null) {
      await q(`insert into claims (league_id, user_id, symbol, funded_by, run_date) values ($1, $2, $3, 'cash', $4)`, [lg, user, symbol, runDate]);
      if (at === null) return;
      await q(`update claims set status = $4, pending_slot = null, resolved_at = $5::timestamptz,
                     reason = case when $4 = 'won' then null else 'test' end,
                     buy_trade_id = case when $4 = 'won' then gen_random_uuid() else null end
                where league_id = $1 and user_id = $2 and symbol = $3 and status = 'pending'`, [lg, user, symbol, status, at]);
    }
    // 2027-03-08: two fills and an earlier LOSS. filled_at is the first FILL, not the first end.
    await claim(L1, A, 'AAA', '2027-03-08', 'lost', '2027-03-08T01:00:00Z');
    await claim(L1, B, 'BBB', '2027-03-08', 'won', '2027-03-08T02:00:40Z');
    await claim(L1, A, 'CCC', '2027-03-08', 'won', '2027-03-08T02:00:10Z');
    await claim(L1, A, 'DDD', '2027-03-15', 'won', '2027-03-15T13:31:00Z');
    // A day where nothing filled, and a still-pending claim: neither is a report day.
    await claim(L1, A, 'EEE', '2027-03-11', 'lost', '2027-03-11T14:30:00Z');
    await claim(L1, A, 'FFF', '2027-03-18', 'pending', null);
    // Another league's fill on the same run day, earlier than anything in L1.
    await claim(L2, A, 'AAA', '2027-03-08', 'won', '2027-03-08T00:00:00Z');

    const days = (role: Role, sub: string | null, lg: string) =>
      as(role, sub, () => q(`select run_date::text run_date, to_json(filled_at) #>> '{}' filled_at from public.get_claims_report_days($1)`, [lg]));

    await t.step('B: the run days with a fill, newest first, each with its first fill; run_date is still the key', async () => {
      assertEquals(await days('authenticated', B, L1), [
        { run_date: '2027-03-15', filled_at: '2027-03-15T13:31:00+00:00' },
        { run_date: '2027-03-08', filled_at: '2027-03-08T02:00:10+00:00' },
      ]);
      const cols = await one(`select pg_get_function_result('public.get_claims_report_days(uuid)'::regprocedure) r`);
      assertEquals(cols.r, 'TABLE(run_date date, filled_at timestamp with time zone)');
      // The report itself is still asked for by the server's own run_date.
      const report = await as('authenticated', B, () => q(`select symbol from public.get_claims_report($1, '2027-03-08') order by symbol`, [L1]));
      assertEquals(report.map((r: Row) => r.symbol), ['BBB', 'CCC']);
    });

    await t.step('B: an ACTIVE seat only: an outsider, a hidden seat and a deleted seat read nothing', async () => {
      assertEquals(await days('authenticated', X, L1), []);
      await q(`update league_members set hidden_at = now() where league_id = $1 and user_id = $2`, [L1, B]);
      assertEquals(await days('authenticated', B, L1), []);
      await q(`update league_members set hidden_at = null, deleted_at = now() where league_id = $1 and user_id = $2`, [L1, B]);
      assertEquals(await days('authenticated', B, L1), []);
      assertEquals((await days('authenticated', A, L1)).length, 2);
    });

    await t.step('B: the recreated function is the signed-in player\'s only (DROP + CREATE reset the defaults)', async () => {
      const f = await aclOf('get_claims_report_days');
      assertEquals(f.acl, '{postgres=X/postgres,authenticated=X/postgres}');
      assertEquals([f.prosecdef, f.provolatile, f.cfg], [true, 's', '{"search_path=public, pg_temp"}']);
      for (const role of ['anon', 'service_role'] as const) {
        assertEquals(await refusedCode(() => days(role, A, L1)), '42501', role);
      }
    });

    await t.step('the checks file reads as documented, and its effect block ends in RAISE ... PASS', async () => {
      const sql = await Deno.readTextFile(CHECKS_URL);
      const doAt = sql.search(/^do \$effect\$/m);
      assert(doAt > 0, 'the checks file has an effect block');
      const stripComments = (x: string) => x.split('\n').filter((l) => !/^\s*--/.test(l)).join('\n');
      const selects = stripComments(sql.slice(0, doAt)).split(/;\s*\n/).map((x) => x.trim()).filter(Boolean);
      assertEquals(selects.length, 1);
      const acls = await q(selects[0]);
      assertEquals(acls.map((r: Row) => [r.proname, r.proacl, r.prosecdef]), [
        ['get_claims_report_days', ['postgres=X/postgres', 'authenticated=X/postgres'], true],
        ['trading_calendar_windows', ['postgres=X/postgres', 'service_role=X/postgres', 'authenticated=X/postgres'], false],
      ]);
      const effect = sql.slice(doAt).trim();
      let msg = '';
      try {
        await db.exec(effect);
      } catch (e) {
        msg = (e as Error).message;
      }
      await db.exec('rollback; reset role;').catch(() => {});
      assert(msg.startsWith('HOURS APP READS EFFECT TEST: PASS'), msg);
    });
  },
});

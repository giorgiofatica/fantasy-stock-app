/**
 * 20270104000000_claims_report_fill_day.sql on the whole migration chain: the Claims report lists each claim
 * under the Eastern date it filled.
 *   1. The old functions and the new ones over the SAME rows: identical wherever every fill was on its run
 *      date; and exactly what differs for the ones that filled on another date.
 *   2. The longer hours through the real resolver and commit: Sunday evening, Monday morning, Monday evening.
 *   3. The gate, the grants, midnight and daylight saving, and the checks file (it fails before the push).
 *
 *   deno test --frozen --allow-read --allow-env --allow-sys --allow-run supabase/tests/claims_report_fill_day.pglite.test.ts
 */
import { assertEquals } from 'jsr:@std/assert';
import { A, B, C, claimsWaitDb, LG, type Role, type Row, VERSION as WAIT } from './claims_wait_harness.ts';
import { applyFrom, migrationFiles } from './full_chain.ts';
import { installVirtualClock } from './virtual_clock.ts';

const VERSION = '20270104000000';
const CHECKS = new URL('../../docs/security/2027-01-04-claims-report-fill-day-checks.sql', import.meta.url);
const [L1, L2, L3, L4] = [LG(1), LG(2), LG(3), LG(4)];
const X = '00000000-0000-4000-8000-0000000000d4'; // outsider
const [SUN, MON, TUE] = ['2027-02-07', '2027-02-08', '2027-02-09'];
const ACL = '{postgres=X/postgres,authenticated=X/postgres}';

Deno.test({
  name: 'the Claims report by the Eastern date a claim filled',
  sanitizeResources: false,
  sanitizeOps: false,
  async fn(t) {
    const clock = installVirtualClock('2027-02-07T18:00:00Z'); // Sun 1 PM ET
    try {
      const h = await claimsWaitDb(4, { upgrade: true });
      const { db, q, one, as } = h;
      await applyFrom(db, WAIT, { untilBefore: VERSION });
      await q(`insert into auth.users (id, email) values ($1, 'd4@example.test')`, [X]);

      const days = (lg: string, sub: string | null = A, role: Role = 'authenticated') =>
        as(role, sub, () => q(`select run_date::text run_date, to_json(filled_at) #>> '{}' filled_at from public.get_claims_report_days($1)`, [lg]));
      const report = (lg: string, day: string, sub: string | null = A, role: Role = 'authenticated') =>
        as(role, sub, () => q(`select * from public.get_claims_report($1, $2::date)`, [lg, day]));
      /** What the app shows: every day listed, and the report it asks for with that day sent back. */
      const shown = async (lg: string) => {
        const out = [];
        for (const d of await days(lg)) out.push({ ...d, rows: await report(lg, d.run_date) });
        return out;
      };
      const symbolsByDay = async (lg: string) => (await shown(lg)).map((d) => [d.run_date, d.rows.map((r: Row) => r.symbol).join(' ')]);

      /** A claim ended by hand, as the owner, with its trade. `at` is the instant it ended. */
      const ended = async (lg: string, user: string, symbol: string, runDate: string, at: string, outcome: Row = {}, status = 'won') => {
        const trade = status !== 'won' ? null : (await one(`insert into trades (league_id, user_id, symbol, action, quantity, price, total_value, created_at)
          values ($1, $2, $3, 'buy', 2, 10, 20, $4) returning id::text`, [lg, user, symbol, at])).id;
        await q(`insert into claims (league_id, user_id, symbol, funded_by, run_date) values ($1, $2, $3, 'cash', $4)`, [lg, user, symbol, runDate]);
        await q(`update claims set status = $4, pending_slot = null, resolved_at = $5, outcome = $6, buy_trade_id = $7, reason = case when $4 = 'won' then null else 'test' end
                  where league_id = $1 and user_id = $2 and symbol = $3 and status = 'pending'`, [lg, user, symbol, status, at, JSON.stringify(outcome), trade]);
      };

      // L1: every fill on its run date, in both halves of the year. Served against the order placed, a late
      // fill, two managers from one place, and claims from before `served` was kept.
      await ended(L1, B, 'S2', '2027-01-20', '2027-01-20T14:31:00Z', { served: 2, position: 2 });
      await ended(L1, C, 'S1', '2027-01-20', '2027-01-20T14:31:00Z', { served: 1, position: 2 });
      await ended(L1, A, 'S3', '2027-01-20', '2027-01-20T20:59:00Z', { served: 3, position: 1 });
      await ended(L1, A, 'LOST', '2027-01-20', '2027-01-20T14:31:00Z', { position: 3 }, 'lost');
      await ended(L1, B, 'P2', '2026-07-15', '2026-07-15T13:31:00Z', { position: 2 });
      await ended(L1, A, 'P1', '2026-07-15', '2026-07-15T13:31:00Z', { position: 1 });
      await ended(L1, C, 'NONE', '2026-07-15', '2026-07-15T13:31:00Z');
      await ended(L1, A, 'LOST', '2027-01-21', '2027-01-21T14:31:00Z', {}, 'failed');
      // L2: just before and just after midnight Eastern, in winter (UTC-5) and in summer (UTC-4).
      await ended(L2, A, 'W1', '2027-01-20', '2027-01-21T04:59:59Z', { served: 1 });
      await ended(L2, A, 'W2', '2027-01-20', '2027-01-21T05:00:00Z', { served: 2 });
      await ended(L2, A, 'Z1', '2026-07-15', '2026-07-16T03:59:59Z', { served: 1 });
      await ended(L2, A, 'Z2', '2026-07-15', '2026-07-16T04:00:00Z', { served: 2 });

      const checksSql = await Deno.readTextFile(CHECKS);
      const check = async () => (await q(checksSql))[0].check_result;
      await db.exec(`create schema if not exists supabase_migrations;
                     create table if not exists supabase_migrations.schema_migrations (version text primary key)`);
      const facts = (name: string) =>
        one(`select proacl::text acl, prosecdef, provolatile, proconfig::text cfg, pg_get_function_result(oid) result, pg_get_function_arguments(oid) args
               from pg_proc where pronamespace = 'public'::regnamespace and proname = $1`, [name]);
      const READS = ['get_claims_report', 'get_claims_report_days'];
      const factsBefore = await Promise.all(READS.map(facts));

      const [regularBefore, midnightBefore] = [await shown(L1), await symbolsByDay(L2)];

      await t.step('before the migration the checks file fails, even with the version recorded', async () => {
        assertEquals((await check()).pass, false);
        await q(`insert into supabase_migrations.schema_migrations values ($1)`, [VERSION]);
        const r = await check();
        assertEquals([r.pass, r.recorded, r.functions.map((f: Row) => f.new_body)], [false, 1, [false, false]]);
      });

      assertEquals(await applyFrom(db, VERSION, { untilBefore: `${Number(VERSION) + 1}` }), [`${VERSION}_claims_report_fill_day.sql`]);

      await t.step('every fill on its run date: the days, their times, the rows and their order are identical', async () => {
        assertEquals(regularBefore.map((d) => [d.run_date, d.rows.map((r: Row) => r.symbol).join(' ')]), [['2027-01-20', 'S1 S2 S3'], ['2026-07-15', 'P1 P2 NONE']]);
        assertEquals(Number(regularBefore[0].rows[0].price), 10, 'the rows carry their trades');
        assertEquals(await shown(L1), regularBefore);
      });

      await t.step('midnight Eastern splits the days, winter and summer', async () => {
        assertEquals(midnightBefore, [['2027-01-20', 'W1 W2'], ['2026-07-15', 'Z1 Z2']], 'before: the run date, whatever the clock said');
        assertEquals(await symbolsByDay(L2), [['2027-01-21', 'W2'], ['2027-01-20', 'W1'], ['2026-07-16', 'Z2'], ['2026-07-15', 'Z1']]);
      });

      await t.step('the longer hours, through the real run: Sunday evening, Monday morning, then Monday evening\'s run', async () => {
        await db.exec(`delete from waiver_order where league_id = '${L3}'`);
        await q(`insert into waiver_order (league_id, user_id, position) values ($1, 'bot-1', 1), ($1, $2, 2), ($1, $3, 3), ($1, $4, 4)`, [L3, C, B, A]);
        await h.schedule('extended');
        clock.set('2027-02-07T18:00:00Z');
        await h.claim(L3, C, 'XA', MON);
        const waits = await h.claim(L3, B, 'XB', MON);
        clock.set('2027-02-08T02:00:30Z'); // Sun 9:00 PM ET: Monday's window opens
        assertEquals((await h.commit(L3, MON, await h.plan(L3, MON, { XA: 50 }, { [waits]: 'price' }))).won, 1);
        assertEquals(await symbolsByDay(L3), [[SUN, 'XA']]);
        clock.set('2027-02-08T14:31:00Z'); // Mon 9:31 AM ET
        assertEquals((await h.commit(L3, MON, await h.waitPlan(L3, MON, { XB: 60 }))).won, 1);
        assertEquals(await symbolsByDay(L3), [[MON, 'XB'], [SUN, 'XA']]);
        clock.set('2027-02-09T01:30:00Z'); // Mon 8:30 PM ET, between the windows
        await h.claim(L3, A, 'XC', TUE);
        clock.set('2027-02-09T02:00:30Z'); // Mon 9:00 PM ET: Tuesday's window opens
        assertEquals((await h.commit(L3, TUE, await h.plan(L3, TUE, { XC: 70 }))).won, 1);
        // Monday holds the end of Monday's run (served 2nd in it), then Tuesday's run (its 1st).
        const monday = await report(L3, MON);
        assertEquals(monday.map((r: Row) => [r.symbol, r.served]), [['XB', 2], ['XC', 1]], 'by run, then served');
        assertEquals(await symbolsByDay(L3), [[MON, 'XB XC'], [SUN, 'XA']]);
        // The app labels a day by filled_at's Eastern date (activity.ts, reportDateLabel): the date listed.
        for (const lg of [L1, L2, L3]) {
          for (const d of await days(lg)) {
            assertEquals((await one(`select ($1::timestamptz at time zone 'America/New_York')::date::text d`, [d.filled_at])).d, d.run_date);
          }
        }
      });

      await t.step('blind: a day with no fill is not listed, and a claim that waits, lost or failed is in no report', async () => {
        await ended(L4, A, 'XD', TUE, '2027-02-09T14:31:00Z', {}, 'lost');
        clock.set('2027-02-08T23:00:00Z');
        const id = await h.claim(L4, B, 'XE', TUE);
        clock.set('2027-02-09T02:00:30Z');
        await h.commit(L4, TUE, await h.plan(L4, TUE, {}, { [id]: 'price' }));
        assertEquals((await h.claimRow(id)).stage, 'waiting');
        for (const sub of [A, B]) assertEquals([await days(L4, sub), await report(L4, MON, sub), await report(L4, TUE, sub)], [[], [], []]);
        // Every filled claim is in exactly one listed report, and nothing else is.
        for (const lg of [L1, L2, L3]) {
          assertEquals((await shown(lg)).flatMap((d) => d.rows.map((r: Row) => r.symbol)).sort(),
            (await q(`select symbol from claims where league_id = $1 and status = 'won'`, [lg])).map((r: Row) => r.symbol).sort());
        }
      });

      await t.step('a won claim with no fill time cannot be written', async () => {
        const r = await h.refusal(() => q(`update claims set resolved_at = null where league_id = $1 and symbol = 'S1'`, [L1]));
        assertEquals([r.code, r.message.includes('claims_resolved_shape')], ['23514', true]);
      });

      await t.step('an active seat only: an outsider, nobody, a hidden seat and a deleted seat read nothing', async () => {
        const both = async (sub: string | null) => [(await days(L1, sub)).length, (await report(L1, '2027-01-20', sub)).length];
        assertEquals([await both(B), await both(X), await both(null)], [[2, 3], [0, 0], [0, 0]]);
        for (const col of ['hidden_at', 'deleted_at']) {
          await db.exec('begin');
          await q(`update league_members set ${col} = now() where league_id = $1 and user_id = $2`, [L1, B]);
          assertEquals(await both(B), [0, 0], col);
          await db.exec('rollback');
        }
      });

      await t.step('signatures, columns, search_path, definer and grants are what they were', async () => {
        const now = await Promise.all(READS.map(facts));
        assertEquals(now, factsBefore);
        for (const f of now) assertEquals([f.acl, f.prosecdef, f.provolatile, f.cfg], [ACL, true, 's', '{"search_path=public, pg_temp"}']);
        for (const role of ['anon', 'service_role'] as const) {
          assertEquals((await h.refusal(() => days(L1, A, role))).code, '42501', role);
          assertEquals((await h.refusal(() => report(L1, '2027-01-20', A, role))).code, '42501', role);
        }
      });

      await t.step('the checks file passes after the migration and the later ones, and fails for each thing it checks', async () => {
        const r = await check();
        assertEquals([r.pass, r.won, r.filled_another_date], [true, 13, 4], JSON.stringify(r));
        // A later migration must not undo this one.
        const later = (await migrationFiles()).filter((f) => f >= `${Number(VERSION) + 1}`);
        assertEquals(await applyFrom(db, `${Number(VERSION) + 1}`), later);
        assertEquals((await check()).pass, true);
        const breaks = [
          `delete from supabase_migrations.schema_migrations where version = '${VERSION}'`,
          `alter table claims drop constraint claims_resolved_shape`,
          `create function get_claims_report(p point) returns int language sql as 'select 1'`,
        ];
        for (const sig of ['get_claims_report(uuid, date)', 'get_claims_report_days(uuid)']) {
          for (const role of ['anon', 'service_role', 'public']) breaks.push(`grant execute on function ${sig} to ${role}`);
          breaks.push(`revoke execute on function ${sig} from authenticated`, `alter function ${sig} reset search_path`,
            `alter function ${sig} security invoker`, `alter function ${sig} volatile`, `drop function ${sig}`);
        }
        for (const sql of breaks) {
          await db.exec('begin');
          await db.exec(sql);
          assertEquals((await check()).pass, false, sql);
          await db.exec('rollback');
        }
      });
    } finally {
      clock.restore();
    }
  },
});

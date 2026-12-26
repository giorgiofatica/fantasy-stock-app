/**
 * docs/security/2027-01-03-claims-wait-checks.sql on the whole migration chain: the query passes, and fails for
 * each thing it checks; the effect block says PASS and keeps nothing, and names what is wrong when a body is.
 * PGlite has no pg_cron, pg_net or vault: the cron job here is the row the migration stored in a stub table.
 *
 *   deno test --frozen --allow-read --allow-env --allow-sys --allow-run supabase/tests/claims_wait_checks.pglite.test.ts
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { migrationFiles, readMigration } from './full_chain.ts';
import { claimsWaitDb, type Row } from './claims_wait_harness.ts';
import { installVirtualClock } from './virtual_clock.ts';

const CHECKS = new URL('../../docs/security/2027-01-03-claims-wait-checks.sql', import.meta.url);
const MINE = '20270103000000_claims_wait_at_open.sql';
const PASS = 'PASS -- claims wait effect test, rolled back';

Deno.test({
  name: 'claims wait: the checks file',
  sanitizeResources: false,
  sanitizeOps: false,
  async fn(t) {
    const clock = installVirtualClock('2027-02-03T21:30:00Z'); // Wed 1:30 PM PT, the market closed: when it is to be run
    try {
      const h = await claimsWaitDb(1);
      const { db, q, one } = h;
      const [query, effect] = (await Deno.readTextFile(CHECKS)).split('-- ---- 2. EFFECT BLOCK ----');
      await db.exec(`create schema if not exists supabase_migrations;
                     create table if not exists supabase_migrations.schema_migrations (version text primary key)`);
      for (const f of await migrationFiles()) {
        await q(`insert into supabase_migrations.schema_migrations values ($1) on conflict do nothing`, [f.slice(0, 14)]);
      }
      const run = async () => (await q(query))[0].check_result;
      /** Run `fn` after `breakIt`, in a transaction that is rolled back. */
      const after = async (breakIt: string, fn: () => Promise<void>) => {
        await db.exec('begin');
        try {
          await db.exec(breakIt);
          await fn();
        } finally {
          await db.exec('rollback');
        }
      };

      await t.step('the query passes on the chain as pushed', async () => {
        const r = await run();
        assertEquals(r.pass, true, JSON.stringify(r));
        assertEquals([r.recorded, r.columns, r.constraints, r.repair_kinds, r.waiting_claims, r.stalls], [2, 11, 4, true, 0, 0]);
        assertEquals(r.functions.map((f: Row) => [f.name, f.new_body]).sort(), [
          ['_claims_move_league', true], ['_claims_wait_stale_leagues', true], ['claims_before_update', true], ['claims_hold_active', null],
          ['claims_run_check', true], ['claims_run_day', true], ['claims_run_state', true], ['claims_trade_hold', true], ['commit_claims_run', true],
        ]);
        assertEquals(r.claims_access, { table_select: false, wrong_columns: null, can_write: false, anon: false, service_role: true });
        assertEquals(r.cron, { jobs: 1, every_minute: true, counts_waiting: true, key_from_vault: true, timeout_180000: true });
      });

      await t.step('the query fails for each thing it checks', async () => {
        const breaks: Array<[string, (r: Row) => unknown, unknown]> = [
          [`delete from supabase_migrations.schema_migrations where version = '20270103000000'`, (r) => r.recorded, 1],
          [`delete from supabase_migrations.schema_migrations where version = '20270103000001'`, (r) => r.recorded, 1],
          [`alter table claims_runs drop column wait_longest_bad`, (r) => r.columns, 10],
          [`alter table repair_log drop constraint repair_log_kind_check;
            alter table repair_log add constraint repair_log_kind_check check (kind in ('claims_moved', 'claims_run_late', 'claims_move_failed', 'claims_wait_stale'))`,
            (r) => r.repair_kinds, false],
          [`grant select on claims to authenticated`, (r) => r.claims_access.table_select, true],
          [`grant select (wait_reason) on claims to authenticated`, (r) => r.claims_access.wrong_columns, 'wait_reason'],
          [`revoke select (stage) on claims from authenticated`, (r) => r.claims_access.wrong_columns, 'stage'],
          [`grant update (run_date) on claims to authenticated`, (r) => r.claims_access.can_write, true],
          [`grant delete on claims to authenticated`, (r) => r.claims_access.can_write, true],
          [`grant select (symbol) on claims to anon`, (r) => r.claims_access.anon, true],
          [`revoke select on claims from service_role`, (r) => r.claims_access.service_role, false],
          [`delete from cron.job where jobname = 'claims_run'`, (r) => r.cron.jobs, 0],
          [`update cron.job set active = false where jobname = 'claims_run'`, (r) => r.cron.every_minute, false],
          [`update cron.job set schedule = '*/5 * * * *' where jobname = 'claims_run'`, (r) => r.cron.every_minute, false],
          [`update cron.job set command = replace(command, ' or jsonb_array_length(d -> ''waiting'') > 0', '') where jobname = 'claims_run'`, (r) => r.cron.counts_waiting, false],
          [`update cron.job set command = replace(command, 'cron_apikey', 'other') where jobname = 'claims_run'`, (r) => r.cron.key_from_vault, false],
          [`update cron.job set command = replace(command, '180000', '5000') where jobname = 'claims_run'`, (r) => r.cron.timeout_180000, false],
        ];
        for (const c of ['claims_stage_check', 'claims_wait_reason_check', 'claims_waiting_is_pending', 'claims_waiting_shape']) {
          breaks.push([`alter table claims drop constraint ${c}`, (r) => r.constraints, 3]);
        }
        for (const { name } of (await run()).functions as Row[]) {
          const sig = (await one(`select oid::regprocedure::text s from pg_proc where proname = $1`, [name])).s;
          const f = (r: Row) => r.functions.find((x: Row) => x.name === name);
          const definer = name !== '_claims_wait_stale_leagues';
          const acl = f(await run()).proacl;
          for (const role of ['anon', 'authenticated', 'public']) {
            breaks.push([`grant execute on function ${sig} to ${role}`, (r) => f(r).proacl !== acl, true]);
          }
          breaks.push([`revoke execute on function ${sig} from postgres`, (r) => f(r).proacl !== acl, true]);
          breaks.push([`alter function ${sig} reset search_path`, (r) => f(r).config, null]);
          breaks.push([`alter function ${sig} security ${definer ? 'invoker' : 'definer'}`, (r) => f(r).definer, !definer]);
          breaks.push([`create function ${name}(p_decoy point) returns int language sql as 'select 1'`, (r) => f(r).overloads, 2]);
        }
        for (const [sql, read, want] of breaks) {
          await after(sql, async () => {
            const r = await run();
            assertEquals([r.pass, read(r)], [false, want], sql);
          });
        }
        assertEquals((await run()).pass, true, 'the breaks were rolled back');
      });

      await t.step('an old body, and an old body that only names the new code in comments, are not the new one', async () => {
        const MOVE = '20261224000000_claims_run_check_and_move.sql';
        for (const [n, source] of [
          ['commit_claims_run', '20261225000000_commit_claims_run_league_lock.sql'], ['claims_run_day', '20261219000000_claims_on_instants.sql'],
          ['claims_run_state', MOVE], ['_claims_move_league', MOVE], ['claims_run_check', MOVE], ['claims_before_update', '20261212300000_claims_order.sql'],
        ]) {
          const body = async (f: string) => {
            const s = await readMigration(f);
            const i = s.indexOf(`create or replace function public.${n}(`);
            return s.slice(i, s.indexOf('\n$$;', i) + 4);
          };
          const old = await body(source);
          const comments = (await body(MINE)).split('$$')[1].split('\n').map((l) => `-- ${l}`).join('\n');
          for (const b of [old, `${old.slice(0, -'$$;'.length)}${comments}\n$$;`]) {
            await after(b, async () => {
              const r = await run();
              assertEquals([r.pass, r.functions.filter((f: Row) => f.new_body === false).map((f: Row) => f.name)], [false, [n]], n);
            });
          }
        }
      });

      const kept = () =>
        one(`select (select count(*)::int from claims) c, (select count(*)::int from claims_runs) r, (select count(*)::int from repair_log) g,
                    (select count(*)::int from league_notifications) n, (select md5(string_agg(m::text, '|' order by session_date)) from market_calendar m) cal`);
      const answer = async () => (await h.refusal(() => db.exec(effect))).message;

      await t.step('the effect block says PASS and keeps nothing', async () => {
        const before = await kept();
        assertEquals(await answer(), PASS);
        assertEquals(await kept(), before);
        // The last minute it may be run (5:00 PM PT), and a league that already ran today.
        clock.set('2027-02-04T00:59:00Z');
        await q(`insert into claims_runs (league_id, run_date) select id, '2027-02-03' from leagues`);
        assertEquals(await answer(), PASS);
        await q(`delete from claims_runs`);
        clock.set('2027-02-03T21:30:00Z');
      });

      await t.step('the effect block names what is wrong', async () => {
        const replaceIn = async (n: string, a: string, b: string) => {
          const def = (await one(`select pg_get_functiondef(oid) d from pg_proc where proname = $1`, [n])).d as string;
          assert(def.includes(a), `${n}: ${a}`);
          return def.replace(a, b);
        };
        for (const [sql, part] of [
          [await replaceIn('commit_claims_run', `coalesce(o ->> 'why', '') not in ('price', 'claim_ahead', 'own_claim')`, 'false'), 'claims_waiting_shape'],
          [await replaceIn('commit_claims_run', `s.status = 'open' and s.trading_day = p_run_date`, 'true'), ' g:after-close'],
          [await replaceIn('commit_claims_run', `claims_waiting   = v_waiting,`, ''), ' d:record'],
          [await replaceIn('claims_run_day', `and exists (select 1 from public.claims_runs`, `and not exists (select 1 from public.claims_runs`), ' a:not-listed-waiting'],
          [`grant select on claims to authenticated`, ' b:wait-reason-readable b:select-star-allowed'],
          [`grant execute on function claims_trade_hold(uuid, text, text, text) to authenticated`, ' b:hold-callable-by-member'],
          [await replaceIn('claims_trade_hold', `and c.wait_reason = 'price'`, ''), ' e:trade-hold(buy sale buy)'],
          [await replaceIn('_claims_wait_stale_leagues', `c.stage = 'waiting'`, `c.stage = 'queued'`), ' f:not-stale'],
          [await replaceIn('_claims_move_league', `where s.stage = 'waiting'`, 'where false'), ' g:carry-log'],
        ]) {
          await after(sql, async () => {
            const m = await answer();
            assert(m.includes(part) && !m.startsWith('PASS'), `${part}: ${m}`);
          });
        }
        await after(`delete from trading_schedule_in_force`, async () => assert((await answer()).startsWith('SETUP FAIL -- the trading window')));
        await after(`update leagues set season_status = 'completed'`, async () => assert((await answer()).startsWith('SETUP FAIL -- no drafted')));
      });
    } finally {
      clock.restore();
    }
  },
});

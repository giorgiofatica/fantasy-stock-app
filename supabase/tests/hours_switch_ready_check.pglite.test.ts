/**
 * docs/security/hours-switch-ready-check.sql on the whole migration chain: it says ok on a weekend with nothing
 * left over, and stops, naming the reason, for each thing that would strand a week or a claim across the switch.
 *
 *   deno test --frozen --allow-read --allow-env --allow-sys --allow-run supabase/tests/hours_switch_ready_check.pglite.test.ts
 */
import { assertEquals } from 'jsr:@std/assert';
import { A, B, C, claimsWaitDb, LG, type Row } from './claims_wait_harness.ts';
import { installVirtualClock } from './virtual_clock.ts';

const CHECK = new URL('../../docs/security/hours-switch-ready-check.sql', import.meta.url);
const SAT = '2027-02-06T18:00:00Z'; // Saturday 10 AM PT
const L = LG(1);

Deno.test({
  name: 'the hours switch: is it safe right now?',
  sanitizeResources: false,
  sanitizeOps: false,
  async fn(t) {
    const clock = installVirtualClock(SAT);
    try {
      const h = await claimsWaitDb(1);
      const { db, q } = h;
      const sql = await Deno.readTextFile(CHECK);
      // The query reads now(); the clock under test is a function in front of it.
      await db.exec(`create schema test_clock; create table test_clock.t (at timestamptz);
                     insert into test_clock.t values ('${SAT}');`);
      const text = sql.replace('SELECT now() AS t, (now() AT', 'SELECT (SELECT at FROM test_clock.t) AS t, ((SELECT at FROM test_clock.t) AT');
      assertEquals(text.split('now()').length, 1, 'every now() is under the test clock');
      const run = async (): Promise<Row> => (await q(text))[0].check_result;
      /** The answer after `sql`, in a transaction that is rolled back. */
      const after = async (change: string): Promise<Row> => {
        await db.exec('begin');
        try {
          await db.exec(change);
          return await run();
        } finally {
          await db.exec('rollback');
        }
      };

      // A league between two weeks: week 1 played, closed and scored, week 2 starting Monday.
      await db.exec(`
        update trading_schedules set price_ready = true where name = 'extended';
        update matchups set week_start = '2027-02-01T14:30Z', week_end = '2027-02-05T21:00Z', team1_gain = 1, team2_gain = 2 where week_number = 1;
        update matchups set week_start = '2027-02-08T14:30Z', week_end = '2027-02-12T21:00Z', team1_gain = null, team2_gain = null where week_number = 2;
        insert into week_snapshots (league_id, user_id, symbol, week_number, week_start_price, week_end_price, quantity)
          values ('${L}', '${A}', 'AAA', 1, 100, 101, 1), ('${L}', '${B}', 'BBB', 1, 100, 101, 1), ('${L}', '${C}', 'CCC', 1, 100, 101, 1);`);
      await h.claim(L, A, 'XA', '2027-02-08'); // pending for Monday: normal

      await t.step('a clean Saturday: ok, and it looked at both weeks', async () => {
        const r = await run();
        assertEquals([r.ok_to_switch, r.stop, r.weeks, r.claims_unfinished], [true, [], [], 0], JSON.stringify(r));
        assertEquals([r.league_weeks_looked_at, r.in_force], [2, 'regular']);
        assertEquals(r.next_open_on_the_longer_hours_pacific, 'Sun 2027-02-07 18:00');
      });

      await t.step('a week that would be stranded stops it, whichever part of it is missing', async () => {
        const week = 'a week is not finished with';
        const cases: Array<[string, string, number, string]> = [
          ['the whole week unscored', `update matchups set team1_gain = null, team2_gain = null where week_number = 1`, 1, 'finished, not scored yet'],
          ['one game of two unscored', `update matchups set team1_gain = null, team2_gain = null where week_number = 1 and team1_user_id = '${A}'`, 1, 'finished, not scored yet'],
          ['one SIDE of one game unscored', `update matchups set team2_gain = null where week_number = 1 and team1_user_id = '${A}'`, 1, 'NEEDS A PERSON: only one side of a game is scored'],
          ['unscored with no saved rows at all', `delete from week_snapshots; update matchups set team1_gain = null, team2_gain = null where week_number = 1`, 1, 'finished, not scored yet'],
          ['an old week no job will reach', `update matchups set team1_gain = null, team2_gain = null, week_start = '2027-01-25T14:30Z', week_end = '2027-01-29T21:00Z'
             where week_number = 1`, 1, 'NEEDS A PERSON: finished over 3 days ago, not scored'],
          ['next week already has a starting price', `insert into week_snapshots (league_id, user_id, symbol, week_number, week_start_price, quantity)
             values ('${L}', '${A}', 'AAA', 2, 100, 1)`, 2, 'starting prices already saved'],
          ['a week under way', `update matchups set week_start = '2027-02-05T14:30Z' where week_number = 2`, 2, 'still being played'],
        ];
        for (const [name, change, no, why] of cases) {
          const r = await after(change);
          assertEquals([r.ok_to_switch, r.stop, r.weeks.length], [false, [week], 1], `${name}: ${JSON.stringify(r)}`);
          assertEquals([r.weeks[0].week, r.weeks[0].why], [no, why], name);
        }
        const open = await after(`update matchups set team1_gain = null where week_number = 1; update week_snapshots set week_end_price = null where symbol = 'AAA'`);
        assertEquals([open.weeks[0].saved, open.weeks[0].unclosed], [3, 1]);
      });

      await t.step('a bye and an empty playoff place are waiting for nothing', async () => {
        const bye = await after(`update matchups set team2_user_id = null, team2_gain = null where week_number = 1 and team1_user_id = '${A}'`);
        assertEquals(bye.stop, [], JSON.stringify(bye));
        const empty = await after(`update matchups set team1_user_id = null, team2_user_id = null, team1_gain = null, team2_gain = null
                                    where week_number = 1 and team1_user_id = '${A}'`);
        assertEquals(empty.stop, [], JSON.stringify(empty));
      });

      await t.step('claims: one still waiting for a price, or one whose day has passed, stops it', async () => {
        const said = ['a claim is still being processed'];
        assertEquals((await after(`update claims set run_date = '2027-02-05'`)).stop, said);
        assertEquals((await after(`update claims set stage = 'waiting', wait_reason = 'price', waiting_since = '2027-02-05T14:30Z'`)).stop, said);
      });

      await t.step('a half day, a Monday holiday and the clock change move the hours', async () => {
        const at = (iso: string, more = '') => after(`update test_clock.t set at = '${iso}'; update matchups set team1_gain = 1, team2_gain = 1; delete from claims; ${more}`);
        const next = 'next_open_on_the_longer_hours_pacific';
        const half = `update market_calendar set close_et = '13:00' where session_date = '2027-02-05'`;
        assertEquals((await at('2027-02-05T21:30:00Z', half)).stop, ['the market is open']); // 4:30 PM ET: the longer hours end at 5 on a half day
        assertEquals((await at('2027-02-05T22:00:00Z', half)).stop, []);
        const holiday = await at('2027-02-15T02:30:00Z'); // Sunday 9:30 PM ET before Presidents' Day: nothing opens tonight
        assertEquals([holiday.stop, holiday[next]], [[], 'Mon 2027-02-15 18:00']);
        const spring = await at('2027-03-14T18:00:00Z'); // the Sunday the clocks change
        assertEquals([spring.stop, spring[next]], [[], 'Sun 2027-03-14 18:00']);
        assertEquals((await at('2027-03-15T01:00:00Z')).stop, ['the market is open']); // 9 PM in summer time
      });

      await t.step('the hours: when it may be run, and what must be in place', async () => {
        const at = (iso: string) => after(`update test_clock.t set at = '${iso}'`);
        assertEquals((await at('2027-02-05T22:00:00Z')).stop, ['the market is open']); // Fri 5 PM ET: over today, open on the longer hours
        assertEquals((await at('2027-02-06T01:00:00Z')).stop, []); // Fri 8 PM ET sharp: closed under both
        assertEquals((await at('2027-02-08T01:00:00Z')).stop, []); // Sun 8 PM ET: an hour left
        assertEquals((await at('2027-02-08T01:00:01Z')).stop, ['less than 60 minutes to the next opening, or no opening known']);
        assertEquals((await at('2027-02-08T02:00:00Z')).stop, ['the market is open']); // Sun 9 PM ET
        assertEquals((await after(`update trading_schedules set price_ready = false where name = 'extended'`)).stop, ['extended is not price_ready']);
        assertEquals((await after(`update trading_schedule_in_force set schedule = 'extended'`)).stop, ['hours in force are not regular']);
        assertEquals((await after(`delete from trading_schedule_in_force`)).stop, ['hours in force are not regular']);
        assertEquals((await after(`update market_calendar_coverage set covered_through = '2027-02-13'`)).stop, ['calendar does not cover the next 8 days']);
        assertEquals((await after(`delete from market_calendar_coverage`)).stop, ['calendar does not cover the next 8 days']);
        assertEquals((await after(`delete from market_calendar`)).stop, ['less than 60 minutes to the next opening, or no opening known']);
      });
    } finally {
      clock.restore?.();
    }
  },
});

/**
 * The trading-hours switch, pull request 3: the scored week follows the window (20261220000000,
 * 20261220000001; build spec docs/plans/2026-12-02-market-hours-switch-build-spec.md section 4,
 * tests 4a and 4d), on the WHOLE migration chain (full_chain.ts), so the windows come from the real
 * trading_window_bounds / trading_window_status of 20261218000000 and the crons from the real cron
 * migrations.
 *
 * What it proves:
 *   - THE INVARIANT (4a), for `regular`, `extended` AND a third made-up schedule inserted here: for
 *     every week of a 13.5-month fixture calendar, the cut's open is the start of the week's first
 *     trading window and its close the end of its last, judged by the OTHER code path,
 *     trading_window_status: one second before the open it is closed and names the open as the next
 *     opening (of the week's first trading day); at the open it is open; one second before the close it
 *     is open and names the close as its end; at the close no window of the week is open. A checker
 *     self-test proves a cut one minute narrower (or wider) at either end fails it.
 *   - `regular` changes nothing (4d): the new weekCut, fed SQL's windows, equals the OLD weekCut
 *     (tests/legacy_week_cut.ts, pinned by SHA-256) for every week, anchor Monday..Saturday and floor,
 *     refusals included. The one intended difference, tested both ways: a SUNDAY anchor used to map to
 *     the previous week and now maps to the next.
 *   - the fixpoint on every schedule: weekCut(cut.open) = cut, Sunday-evening anchors included.
 *   - `extended` cases with literal expected instants: a normal week (Sunday 21:00 to Friday 20:00), a
 *     Monday holiday (opens Monday 21:00), a Friday holiday (closes Thursday 20:00), a half-day Friday
 *     (17:00), a floor inside the week, both clock-change weekends.
 *   - a trade at each edge lands in exactly one week (one second before the open, at it, one second
 *     before the close, at it), by the predicates the jobs use.
 *   - the jobs at the cron firings (4b): with the crons as the migrations leave them, every week under
 *     `regular` and `extended` has a week-start firing within 70 minutes after its open and a week-end
 *     firing after its close; every firing before the moment is 'not_due', every one after proceeds;
 *     scoring refuses before the close (an `extended` winter Friday 21:15Z with a nominal week_end is
 *     'week_not_closed'), and under `regular` the scoring guard refuses no week the old code scored.
 *   - a rerun after a PARTIAL write at the new moments: week start, and week end on BOTH write paths
 *     (closing a Monday row, inserting a mid-week buy). The rerun completes the league, never skips
 *     it; a league that cannot be completed (a missing price) stays 'incomplete' for the next run.
 *   - S12: a week created under one schedule and snapshotted under another gets the right cut; one
 *     whose cut moved after its first snapshot is recognised as stale (storedWindowMatches), and the
 *     snapshot handlers refuse to write into it (source check below).
 *   - access: trading_calendar_windows is executable by service_role only (proacl), and the test-only
 *     window builder (week-window.testkit.ts) equals SQL's `regular` windows and is imported by no
 *     deployed file.
 *   - docs/security/2026-12-20-scored-week-window-checks.sql reads as documented and its effect block
 *     ends in RAISE ... PASS.
 *
 * Run: deno test --allow-read --allow-env supabase/tests/scored_week_window.pglite.test.ts
 */
import { assert, assertEquals, assertNotEquals } from 'jsr:@std/assert';
import { PGlite } from 'npm:@electric-sql/pglite@0.2';
import { loadChain } from './full_chain.ts';
import { etWallClockToUtc, weekCut, type CalendarSession, type Coverage, type TradingWindow, type WeekCutResult } from '../functions/_shared/week-window.ts';
import { regularWindows } from '../functions/_shared/week-window.testkit.ts';
import { parseTradingCalendarRows, type TradingCalendarRow } from '../functions/_shared/trading-calendar.ts';
import { weekCut as legacyWeekCut } from './legacy_week_cut.ts';
import { classifyCoverage, selectMissingHoldings, buildPricedRows, planWeekWindow } from '../functions/snapshot-week-start/plan.ts';
import { buildCloseWork, classifyCloseCoverage, planCloseWindow, type ExistingSnapshot } from '../functions/snapshot-week-end/close.ts';
import { decideWeekClosed } from '../functions/process-week-results/week-closed.ts';
import { decideMatchupScoring, decideUserScorer, MATCHUP_REFUSAL_REASON, userWeekEndPricesComplete } from '../functions/process-week-results/scoring-eligibility.ts';
import { instantAtOrBefore, instantBefore, storedWindowMatches, storedWindowStale } from '../functions/_shared/week-select.ts';
import { snapshotHoldings } from '../functions/_shared/snapshot-holdings.ts';
import { weekWindow as nominalWeekWindow } from '../functions/_shared/schedule.ts';

const NY = 'America/New_York';
const LEGACY_URL = new URL('./legacy_week_cut.ts', import.meta.url);
const LEGACY_SHA256 = 'c10132eeea536deadd3b53097ca5edb7819d6d8e49be99b2ff87a8050afd979e';
const CHECKS_URL = new URL('../../docs/security/2026-12-20-scored-week-window-checks.sql', import.meta.url);
const FUNCTIONS_DIR = new URL('../functions/', import.meta.url);

// ---- the fixture calendar: the same NYSE-shaped calendar as trading_schedule_switch.pglite.test.ts ---
const COVER_FROM = '2026-10-26';
const COVER_THROUGH = '2027-12-10';
const HOLIDAYS = [
  '2026-11-26', '2026-12-25', '2027-01-01', '2027-01-18', '2027-02-15', '2027-03-26',
  '2027-05-31', '2027-06-18', '2027-07-05', '2027-09-06', '2027-11-25',
];
const HALF_DAYS = ['2026-11-27', '2026-12-24', '2027-11-26'];
// A third schedule, made up here, so the invariant is proven for "any schedule", not "these two".
const MADEUP = { name: 'madeup', open: '23:30', close: '18:45', early: '14:15' };
type Sched = 'regular' | 'extended' | 'madeup';
const SCHEDULES: Sched[] = ['regular', 'extended', 'madeup'];

// deno-lint-ignore no-explicit-any
type Row = any;

const addDays = (d: string, n: number) => {
  const [y, m, dd] = d.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, dd) + n * 86_400_000).toISOString().slice(0, 10);
};
const et = (date: string, time: string) => etWallClockToUtc(date, time);
const sec = (d: Date, n: number) => new Date(d.getTime() + n * 1000);
const iso = (d: Date | null | undefined) => (d ? new Date(d).toISOString() : null);
const cutJson = (r: WeekCutResult) =>
  r.ok ? { ok: true, open: iso(r.open), close: iso(r.close), o: r.openSessionDate, c: r.closeSessionDate } : r;

/** Every Monday whose week (Mon..Fri) lies inside coverage. */
function mondays(from = COVER_FROM, through = COVER_THROUGH): string[] {
  const out: string[] = [];
  for (let m = from; addDays(m, 4) <= through; m = addDays(m, 7)) out.push(m);
  return out;
}

// ---------------------------------------------------------------------------------------------------
// The invariant's checker: does trading_window_status agree that [open, close] is the week's window?
// Pure over the status rows, so its self-test can feed it a narrowed or widened cut.
// ---------------------------------------------------------------------------------------------------
interface Edge {
  before: Row; // status at open - 1s
  at: Row; // at open
  last: Row; // at close - 1s
  end: Row; // at close
}
function checkCut(friday: string, cut: { open: Date; close: Date; openSessionDate: string; closeSessionDate: string }, e: Edge): string[] {
  const p: string[] = [];
  const same = (a: unknown, b: Date) => a !== null && a !== undefined && new Date(a as string).getTime() === b.getTime();
  if (!(e.before.status === 'closed' && same(e.before.next_open_at, cut.open) && e.before.next_trading_day === cut.openSessionDate)) {
    p.push(`open-1s: ${JSON.stringify(e.before)}`);
  }
  if (!(e.at.status === 'open' && same(e.at.session_open_at, cut.open) && e.at.trading_day === cut.openSessionDate)) {
    p.push(`open: ${JSON.stringify(e.at)}`);
  }
  if (!(e.last.status === 'open' && same(e.last.session_close_at, cut.close) && e.last.trading_day === cut.closeSessionDate)) {
    p.push(`close-1s: ${JSON.stringify(e.last)}`);
  }
  // At the close no window of this week is open, and none of its trading days opens later.
  const endOk = e.end.status === 'unknown'
    || (e.end.status === 'closed' && (e.end.next_trading_day === null || e.end.next_trading_day > friday))
    || (e.end.status === 'open' && e.end.trading_day > friday);
  if (!endOk) p.push(`close: ${JSON.stringify(e.end)}`);
  return p;
}

Deno.test({
  name: 'the scored week follows the trading window (full chain)',
  sanitizeResources: false,
  sanitizeOps: false,
  async fn(t) {
    const db = new PGlite();
    const q = async (s: string, p: unknown[] = []) => (await db.query<Row>(s, p)).rows;
    const one = async (s: string, p: unknown[] = []) => (await q(s, p))[0];
    async function as<T>(role: 'anon' | 'authenticated' | 'service_role', fn: () => Promise<T>): Promise<T> {
      await db.exec(`set role ${role}`);
      try {
        return await fn();
      } finally {
        await db.exec(`reset role`).catch(() => {});
      }
    }

    await loadChain(db);
    await db.exec(`set timezone = 'UTC'`);
    await db.exec(`delete from market_calendar; delete from market_calendar_coverage;`);
    await q(`insert into market_calendar_coverage (covered_from, covered_through) values ($1, $2)`, [COVER_FROM, COVER_THROUGH]);
    await q(`insert into market_calendar (session_date, open_et, close_et)
             select d::date, '09:30', case when d::date = any($4::date[]) then '13:00'::time else '16:00'::time end
               from generate_series($1::date, $2::date, interval '1 day') d
              where extract(isodow from d) between 1 and 5 and not (d::date = any($3::date[]))`,
      [COVER_FROM, COVER_THROUGH, HOLIDAYS, HALF_DAYS]);
    await q(`update trading_schedules set price_ready = true where name = 'extended'`);
    await q(`insert into trading_schedules (name, follows_scored_day, open_prev_day_et, close_et, early_close_et, price_ready)
             values ($1, false, $2, $3, $4, true)`, [MADEUP.name, MADEUP.open, MADEUP.close, MADEUP.early]);
    const coverage: Coverage = { from: COVER_FROM, through: COVER_THROUGH };

    async function setSchedule(name: Sched) {
      await q(`update trading_schedule_in_force set schedule = $1`, [name]);
    }
    /** The calendar exactly as the three edge functions read it (service role, PostgREST-shaped JSON). */
    async function readCalendar(): Promise<{ sessions: CalendarSession[]; windows: TradingWindow[]; schedule: string | null }> {
      const rows = await as('service_role', () =>
        q(`select session_date::text as session_date, open_et::text as open_et, close_et::text as close_et,
                  to_json(opens_at) #>> '{}' as opens_at, to_json(closes_at) #>> '{}' as closes_at, schedule
             from public.trading_calendar_windows()`));
      return parseTradingCalendarRows(rows as TradingCalendarRow[]);
    }
    /** trading_window_status at many instants in ONE round trip. */
    async function statusAt(instants: Date[]): Promise<Row[]> {
      if (instants.length === 0) return [];
      const values = instants.map((d, i) => `(${i}, '${d.toISOString()}'::timestamptz)`).join(',');
      const rows = await q(`select x.i, w.status, w.session_open_at, w.session_close_at, w.next_open_at,
                                   w.trading_day::text as trading_day, w.next_trading_day::text as next_trading_day
                              from (values ${values}) as x(i, t), lateral public.trading_window_status(x.t) w
                             order by x.i`);
      return rows;
    }

    const calendars = new Map<Sched, { sessions: CalendarSession[]; windows: TradingWindow[]; schedule: string | null }>();
    for (const s of SCHEDULES) {
      await setSchedule(s);
      calendars.set(s, await readCalendar());
      // The schedule's name comes back in the same statement as the windows it drew.
      assertEquals(calendars.get(s)!.schedule, s);
    }
    await setSchedule('regular');
    const { sessions } = calendars.get('regular')!;
    const nSessions = sessions.length;
    assert(nSessions > 270, `sessions: ${nSessions}`);

    // 20261221500000 later granted authenticated (the app reads the windows); anon stays out.
    await t.step('access: trading_calendar_windows (proacl): the service role and a signed-in player, never anon', async () => {
      const r = await one(`select proacl::text acl, prosecdef, provolatile, proconfig::text cfg
                             from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                            where n.nspname = 'public' and proname = 'trading_calendar_windows'`);
      assertEquals(r.acl, '{postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}');
      assertEquals([r.prosecdef, r.provolatile, r.cfg], [false, 's', '{"search_path=public, pg_temp"}']);
      const priv = await one(`select has_function_privilege('anon', 'public.trading_calendar_windows()', 'execute') a,
                                     has_function_privilege('authenticated', 'public.trading_calendar_windows()', 'execute') u,
                                     has_function_privilege('service_role', 'public.trading_calendar_windows()', 'execute') s`);
      assertEquals(priv, { a: false, u: true, s: true });
      for (const role of ['anon'] as const) {
        let code = '';
        try {
          await as(role, () => q(`select * from public.trading_calendar_windows()`));
        } catch (e) {
          code = (e as Row).code;
        }
        assertEquals(code, '42501', `${role} must be refused`);
      }
      assertEquals(calendars.get('regular')!.windows.length, nSessions, 'one row per trading day');
    });

    await t.step('the test-only builder equals SQL\'s `regular` windows, and no deployed file imports it', async () => {
      const sql = calendars.get('regular')!.windows.map((w) => [w.tradingDay, iso(w.opensAt), iso(w.closesAt)]);
      const kit = regularWindows(sessions).map((w) => [w.tradingDay, iso(w.opensAt), iso(w.closesAt)]);
      assertEquals(kit, sql);
      const offenders: string[] = [];
      for await (const fn of Deno.readDir(FUNCTIONS_DIR)) {
        if (!fn.isDirectory) continue;
        for await (const f of Deno.readDir(new URL(`${fn.name}/`, FUNCTIONS_DIR))) {
          if (!f.isFile || !f.name.endsWith('.ts') || /\.test\.ts$/.test(f.name) || f.name.endsWith('.testkit.ts')) continue;
          const src = await Deno.readTextFile(new URL(`${fn.name}/${f.name}`, FUNCTIONS_DIR));
          if (src.includes('week-window.testkit')) offenders.push(`${fn.name}/${f.name}`);
        }
      }
      assertEquals(offenders, []);
      // And no deployed file converts market_calendar times into a cut of its own: the only
      // production etWallClockToUtc callers are PRICE bounds, never a week cut: close.ts sessionOpenMs;
      // _shared/price-state.ts (the trading day's regular session, which picks the price rule, and a day's
      // regular close, after which its daily bar is an official close: price spec sections 3 and 4); and
      // _shared/week-edge-price.ts (the open session's regular open as the first-trade deadline, and the
      // fixed 4:00 AM / 8:00 PM ET history-feed stretches; price spec section 7).
      const callers: string[] = [];
      for await (const fn of Deno.readDir(FUNCTIONS_DIR)) {
        if (!fn.isDirectory) continue;
        for await (const f of Deno.readDir(new URL(`${fn.name}/`, FUNCTIONS_DIR))) {
          if (!f.isFile || !f.name.endsWith('.ts') || /\.test\.ts$/.test(f.name) || f.name.endsWith('.testkit.ts')) continue;
          const src = await Deno.readTextFile(new URL(`${fn.name}/${f.name}`, FUNCTIONS_DIR));
          if (/etWallClockToUtc\(/.test(src) && !(fn.name === '_shared' && f.name === 'week-window.ts')) callers.push(`${fn.name}/${f.name}`);
        }
      }
      assertEquals(callers.sort(), ['_shared/price-state.ts', '_shared/week-edge-price.ts', 'snapshot-week-end/close.ts']);
    });

    // The cut, per schedule and week (no floor), and the status edges that judge it.
    const cuts = new Map<Sched, Map<string, WeekCutResult>>();
    for (const s of SCHEDULES) {
      const m = new Map<string, WeekCutResult>();
      for (const mon of mondays()) m.set(mon, weekCut(et(addDays(mon, 2), '12:00'), null, calendars.get(s)!.windows, coverage));
      cuts.set(s, m);
    }

    await t.step('4a THE INVARIANT under regular, extended and a made-up schedule: open = first window start, close = last window end, by trading_window_status', async () => {
      let weeksChecked = 0;
      for (const s of SCHEDULES) {
        await setSchedule(s);
        // The first week under a schedule opening the evening before starts on a day outside
        // coverage (Sunday 2026-10-25), where the status function answers unknown by its rule 3.
        const weeks = mondays().filter((m) => s === 'regular' || addDays(m, -1) >= COVER_FROM);
        const instants: Date[] = [];
        for (const mon of weeks) {
          const c = cuts.get(s)!.get(mon)!;
          assert(c.ok, `${s} ${mon}: ${JSON.stringify(c)}`);
          instants.push(sec(c.open, -1), c.open, sec(c.close, -1), c.close);
        }
        const st = await statusAt(instants);
        const narrowedFail = { open: 0, close: 0, widenedOpen: 0, widenedClose: 0 };
        weeks.forEach((mon, i) => {
          const c = cuts.get(s)!.get(mon)! as Extract<WeekCutResult, { ok: true }>;
          const e: Edge = { before: st[4 * i], at: st[4 * i + 1], last: st[4 * i + 2], end: st[4 * i + 3] };
          assertEquals(checkCut(addDays(mon, 4), c, e), [], `${s} week ${mon}`);
          weeksChecked++;
        });
        // Checker self-test: a cut one minute narrower or wider at either end must fail it.
        const variants: Array<[keyof typeof narrowedFail, (c: Extract<WeekCutResult, { ok: true }>) => Extract<WeekCutResult, { ok: true }>]> = [
          ['open', (c) => ({ ...c, open: sec(c.open, 60) })],
          ['close', (c) => ({ ...c, close: sec(c.close, -60) })],
          ['widenedOpen', (c) => ({ ...c, open: sec(c.open, -60) })],
          ['widenedClose', (c) => ({ ...c, close: sec(c.close, 60) })],
        ];
        for (const [k, f] of variants) {
          const vInstants: Date[] = [];
          const vCuts = weeks.map((mon) => f(cuts.get(s)!.get(mon)! as Extract<WeekCutResult, { ok: true }>));
          for (const c of vCuts) vInstants.push(sec(c.open, -1), c.open, sec(c.close, -1), c.close);
          const vst = await statusAt(vInstants);
          vCuts.forEach((c, i) => {
            const e: Edge = { before: vst[4 * i], at: vst[4 * i + 1], last: vst[4 * i + 2], end: vst[4 * i + 3] };
            if (checkCut(addDays(weeks[i], 4), c, e).length > 0) narrowedFail[k]++;
          });
        }
        assertEquals(narrowedFail, { open: weeks.length, close: weeks.length, widenedOpen: weeks.length, widenedClose: weeks.length },
          `${s}: every one-minute narrowing or widening must fail the checker`);
      }
      await setSchedule('regular');
      assert(weeksChecked > 170, `weeks checked: ${weeksChecked}`);
      console.log(`4a: ${weeksChecked} schedule-weeks checked against trading_window_status`);
    });

    await t.step('4d regular: the new cut equals the OLD weekCut for every week, anchor Mon..Sat and floor (refusals included)', async () => {
      const src = await Deno.readTextFile(LEGACY_URL);
      const body = src.slice(src.indexOf('export interface CalendarSession {'));
      const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body))))
        .map((b) => b.toString(16).padStart(2, '0')).join('');
      assertEquals(digest, LEGACY_SHA256, 'tests/legacy_week_cut.ts is no longer the verbatim old code');

      const { windows } = calendars.get('regular')!;
      let compared = 0;
      // Two weeks either side of coverage too, so the refusals are compared as well.
      for (let mon = addDays(COVER_FROM, -14); mon <= addDays(COVER_THROUGH, 14); mon = addDays(mon, 7)) {
        const anchors = [
          et(mon, '00:01'), et(mon, '09:29'), et(mon, '09:30'), et(mon, '23:59'),
          new Date(`${addDays(mon, 1)}T14:30:00.000Z`), // the nominal anchor (_shared/schedule.ts)
          et(addDays(mon, 2), '12:00'), et(addDays(mon, 4), '16:00'), et(addDays(mon, 4), '23:59'),
          et(addDays(mon, 5), '00:00'), et(addDays(mon, 5), '23:59'),
        ];
        const floors: Array<Date | null> = [
          null, et(mon, '08:00'), et(mon, '09:30'), et(mon, '11:00'), sec(et(addDays(mon, 1), '09:30'), 1),
          et(addDays(mon, 4), '17:00'), et(addDays(mon, -3), '12:00'),
        ];
        for (const a of anchors) {
          for (const f of floors) {
            assertEquals(cutJson(weekCut(a, f, windows, coverage)), cutJson(legacyWeekCut(a, f, sessions, coverage)),
              `anchor ${a.toISOString()} floor ${iso(f)}`);
            compared++;
          }
        }
        // The one intended difference, both ways: a Sunday anchor.
        const sunday = et(addDays(mon, -1), '12:00');
        assertEquals(cutJson(legacyWeekCut(sunday, null, sessions, coverage)),
          cutJson(legacyWeekCut(et(addDays(mon, -6), '12:00'), null, sessions, coverage)), 'old: a Sunday belonged to the previous week');
        assertEquals(cutJson(weekCut(sunday, null, windows, coverage)),
          cutJson(weekCut(et(mon, '12:00'), null, windows, coverage)), 'new: a Sunday belongs to the next week');
      }
      assert(compared > 4000, `compared ${compared}`);
      console.log(`4d regular: ${compared} (anchor, floor) pairs equal to the old weekCut`);
    });

    await t.step('fixpoint on every schedule: weekCut(cut.open) = cut, with and without a floor; Sunday-evening anchors resolve forward', () => {
      for (const s of SCHEDULES) {
        const { windows } = calendars.get(s)!;
        for (const mon of mondays()) {
          for (const floor of [null, et(mon, '11:00')]) {
            const c = weekCut(et(addDays(mon, 2), '12:00'), floor, windows, coverage);
            assert(c.ok, `${s} ${mon}`);
            assertEquals(cutJson(weekCut(c.open, floor, windows, coverage)), cutJson(c), `${s} ${mon} fixpoint (open)`);
            assertEquals(cutJson(weekCut(c.close, floor, windows, coverage)), cutJson(c), `${s} ${mon} fixpoint (close)`);
            assertEquals(cutJson(weekCut(et(addDays(mon, -1), '20:59'), floor, windows, coverage)), cutJson(c), `${s} ${mon} Sunday evening`);
          }
        }
      }
    });

    await t.step('4d extended: literal cases (normal week, Monday holiday, Friday holiday, half day, floor, both clock changes)', () => {
      const { windows } = calendars.get('extended')!;
      const cut = (anchor: string, floor: string | null = null) => cutJson(weekCut(new Date(anchor), floor ? new Date(floor) : null, windows, coverage));
      const expect = (open: string, close: string, o: string, c: string) => ({ ok: true, open, close, o, c });
      // A normal winter week: Sunday 21:00 EST .. Friday 20:00 EST.
      assertEquals(cut('2027-02-02T14:30:00Z'), expect('2027-02-01T02:00:00.000Z', '2027-02-06T01:00:00.000Z', '2027-02-01', '2027-02-05'));
      // The fixpoint on the Sunday-evening anchor itself.
      assertEquals(cut('2027-02-01T02:00:00Z'), expect('2027-02-01T02:00:00.000Z', '2027-02-06T01:00:00.000Z', '2027-02-01', '2027-02-05'));
      // Monday holiday (MLK 2027-01-18): opens Monday 21:00 EST, Tuesday's window.
      assertEquals(cut('2027-01-19T14:30:00Z'), expect('2027-01-19T02:00:00.000Z', '2027-01-23T01:00:00.000Z', '2027-01-19', '2027-01-22'));
      // Friday holiday (Good Friday 2027-03-26, EDT): closes Thursday 20:00 EDT.
      assertEquals(cut('2027-03-23T14:30:00Z'), expect('2027-03-22T01:00:00.000Z', '2027-03-26T00:00:00.000Z', '2027-03-22', '2027-03-25'));
      // Half-day Friday (2026-11-27, after Thanksgiving): closes 17:00 EST.
      assertEquals(cut('2026-11-24T14:30:00Z'), expect('2026-11-23T02:00:00.000Z', '2026-11-27T22:00:00.000Z', '2026-11-23', '2026-11-27'));
      // A floor inside the week (Monday 11:00 EST): the first window starting at or after it is
      // Tuesday's, opening Monday 21:00 EST.
      assertEquals(cut('2027-02-02T14:30:00Z', '2027-02-01T16:00:00Z'),
        expect('2027-02-02T02:00:00.000Z', '2027-02-06T01:00:00.000Z', '2027-02-02', '2027-02-05'));
      // Spring forward (Sunday 2027-03-14): the week opens Sunday 21:00 EDT; the week before closed
      // Friday 20:00 EST.
      assertEquals(cut('2027-03-16T14:30:00Z'), expect('2027-03-15T01:00:00.000Z', '2027-03-20T00:00:00.000Z', '2027-03-15', '2027-03-19'));
      assertEquals(cut('2027-03-09T14:30:00Z'), expect('2027-03-08T02:00:00.000Z', '2027-03-13T01:00:00.000Z', '2027-03-08', '2027-03-12'));
      // Fall back (Sunday 2027-11-07): the week opens Sunday 21:00 EST; the week before closed
      // Friday 20:00 EDT.
      assertEquals(cut('2027-11-09T14:30:00Z'), expect('2027-11-08T02:00:00.000Z', '2027-11-13T01:00:00.000Z', '2027-11-08', '2027-11-12'));
      assertEquals(cut('2027-11-02T14:30:00Z'), expect('2027-11-01T01:00:00.000Z', '2027-11-06T00:00:00.000Z', '2027-11-01', '2027-11-05'));
      // And 2026-11-01 (fall back): the week of 2026-11-02 opens Sunday 21:00 EST.
      assertEquals(cut('2026-11-03T14:30:00Z'), expect('2026-11-02T02:00:00.000Z', '2026-11-07T01:00:00.000Z', '2026-11-02', '2026-11-06'));
    });

    await t.step('a trade at each edge lands in exactly one week (the jobs\' own predicates)', () => {
      for (const s of SCHEDULES) {
        const weeks = mondays().map((m) => cuts.get(s)!.get(m)! as Extract<WeekCutResult, { ok: true }>);
        // In-week = [open, close] (week-end: created_at <= close; process-week-results: gte week_start,
        // lte week_end); baseline of week W = created_at strictly before W's open.
        const inWeek = (tIso: string, w: { open: Date; close: Date }) => !instantBefore(tIso, w.open.getTime()) && instantAtOrBefore(tIso, w.close.getTime());
        for (let i = 1; i < weeks.length; i++) {
          const w = weeks[i];
          assert(weeks[i - 1].close.getTime() < w.open.getTime(), `${s}: week ${i} overlaps the week before`);
          for (const [label, tm] of [['open-1s', sec(w.open, -1)], ['open', w.open], ['close-1s', sec(w.close, -1)], ['close', w.close]] as const) {
            const tIso = tm.toISOString();
            const homes = weeks.filter((v) => inWeek(tIso, v));
            if (label === 'open-1s') {
              // Between two weeks: in no week's in-week window, and before W's open (W's baseline).
              assertEquals(homes.length, 0, `${s} ${label} ${tIso}`);
              assert(instantBefore(tIso, w.open.getTime()) && !instantAtOrBefore(tIso, weeks[i - 1].close.getTime()));
            } else {
              assertEquals(homes, [w], `${s} ${label} ${tIso}`);
            }
          }
        }
      }
    });

    // The crons exactly as the migrations leave them (pg_cron runs in GMT).
    const jobs = new Map<string, string>((await q(`select jobname, schedule from cron.job`)).map((r: Row) => [r.jobname, r.schedule]));
    function firings(names: string[], from: Date, to: Date): Date[] {
      const out: Date[] = [];
      for (const name of names) {
        const sched = jobs.get(name);
        assert(sched, `cron job ${name} is not scheduled`);
        const [min, hour, dom, mon, dow] = sched.split(/\s+/);
        assertEquals([dom, mon], ['*', '*'], sched);
        const list = (f: string) => f.split(',').map(Number);
        for (let d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate())); d <= to; d = new Date(d.getTime() + 86_400_000)) {
          if (!list(dow).includes(d.getUTCDay())) continue;
          for (const h of list(hour)) for (const m of list(min)) {
            const at = new Date(d.getTime() + (h * 60 + m) * 60_000);
            if (at >= from && at <= to) out.push(at);
          }
        }
      }
      return out.sort((a, b) => a.getTime() - b.getTime());
    }
    const START_JOBS = ['snapshot-week-start', 'snapshot-week-start-window', 'snapshot-week-start-1505z'];
    const END_JOBS = ['snapshot-week-end', 'snapshot-week-end-window', 'snapshot-week-end-heal'];
    const SCORE_JOBS = ['process-weekly-matchups', 'process-weekly-matchups-heal-2200z', 'process-weekly-matchups-heal-sat', 'process-weekly-matchups-window'];

    await t.step('4b the crons serve BOTH schedules with no edit: a firing soon after every open and close; each job decides from the cut', () => {
      let scoringRefusedBeforeClose = 0;
      for (const s of ['regular', 'extended'] as const) {
        const { windows } = calendars.get(s)!;
        for (const mon of mondays().slice(1, -1)) {
          const nominal = nominalWeekWindow(new Date(`${addDays(mon, -1)}T12:00:00Z`), 1); // the Tuesday-anchored nominal window (base: the Sunday before)
          assertEquals(nominal.start.toISOString().slice(0, 10), addDays(mon, 1));
          const c = cuts.get(s)!.get(mon)! as Extract<WeekCutResult, { ok: true }>;
          const span = firings([...START_JOBS], sec(c.open, -3 * 86400), sec(c.open, 2 * 86400));
          // How soon after the moment a firing must come: today's jobs serve `regular` (an EDT open is
          // 13:30Z, its job 14:35Z), the window firings serve `extended` within half an hour: after the
          // 20-minute history wait of the week's edge prices (20261231000000, price spec section 7).
          const lag = (s === 'regular' ? 70 : 30) * 60_000;
          const firstStart = span.find((f) => f >= c.open);
          assert(firstStart && firstStart.getTime() - c.open.getTime() <= lag, `${s} ${mon}: no week-start firing within ${lag / 60_000} min of ${iso(c.open)}`);
          for (const f of span) {
            const plan = planWeekWindow(f, nominal.start, null, windows, coverage, nominal.start.toISOString(), nominal.end.toISOString(), 0);
            assertEquals(plan.action, f < c.open ? 'not_due' : 'proceed', `${s} ${mon} week start at ${iso(f)}`);
          }
          const endSpan = firings([...END_JOBS], sec(c.close, -2 * 86400), sec(c.close, 4 * 86400));
          const firstEnd = endSpan.find((f) => f >= c.close)!;
          const nextOpen = (cuts.get(s)!.get(addDays(mon, 7)) as Extract<WeekCutResult, { ok: true }>).open;
          assert(firstEnd && firstEnd < nextOpen, `${s} ${mon}: no week-end firing between the close and next week's open`);
          // A full-day Friday close is followed within 70 minutes. A half-day Friday (today: 13:00 ET,
          // closed by the 21:05Z job as now) and a Thursday close (Friday holiday) only need a firing
          // before the next week opens, which the line above proves.
          if (c.closeSessionDate === addDays(mon, 4) && !HALF_DAYS.includes(c.closeSessionDate)) {
            assert(firstEnd.getTime() - c.close.getTime() <= lag, `${s} ${mon}: week-end ${iso(firstEnd)} more than ${lag / 60_000} min after ${iso(c.close)}`);
            // Scoring follows: within 80 minutes under regular (an EDT close is 20:00Z, scoring 21:15Z),
            // within 50 under extended (00:45Z / 01:45Z, after the week-end firing and its two retries).
            const firstScoreAfterClose = firings([...SCORE_JOBS], c.close, sec(c.close, 86400))[0];
            assert(firstScoreAfterClose && firstScoreAfterClose.getTime() - c.close.getTime() <= (s === 'regular' ? 80 : 50) * 60_000,
              `${s} ${mon}: scoring ${iso(firstScoreAfterClose)} too long after the close ${iso(c.close)}`);
            // The window firing waits out the week-end firing and its two +5 min retries (today's
            // 21:15Z run coincides with the last retry; its 22:00Z heal follows, unchanged).
            if (s !== 'regular') assert(firstScoreAfterClose.getTime() - firstEnd.getTime() >= 20 * 60_000,
              `${s} ${mon}: scoring ${iso(firstScoreAfterClose)} does not clear the week-end firing ${iso(firstEnd)} and its two +5 min retries`);
          }
          for (const f of endSpan) {
            assertEquals(planCloseWindow(f, nominal.start, null, windows, coverage).action, f < c.close ? 'not_due' : 'proceed', `${s} ${mon} week end at ${iso(f)}`);
          }
          // Scoring: decided from the cut, even over a nominal (never rewritten) week_end.
          for (const f of firings([...SCORE_JOBS], sec(c.close, -2 * 86400), sec(c.close, 2 * 86400))) {
            const d = decideWeekClosed(f, nominal.start.toISOString(), { windows, coverage });
            assertEquals(d.closed, f >= c.close, `${s} ${mon} scoring at ${iso(f)}`);
            if (!d.closed) {
              assertEquals(d.reason, 'week_not_closed');
              if (f > nominal.end) scoringRefusedBeforeClose++; // the stored week_end had passed: the old code would have scored
            }
          }
          const firstScore = firings([...SCORE_JOBS], firstEnd, sec(firstEnd, 86400))[0];
          assert(firstScore, `${s} ${mon}: no scoring firing after the week-end firing`);
          if (s === 'regular') {
            // Inert under regular: the nominal week_end is never before the close.
            assert(nominal.end >= c.close, `regular ${mon}: nominal ${iso(nominal.end)} before close ${iso(c.close)}`);
          }
        }
      }
      assert(scoringRefusedBeforeClose > 0, 'the extended winter Friday 21:15Z case must occur in the fixture');
      console.log(`4b: ${scoringRefusedBeforeClose} scoring firings refused as week_not_closed over a passed nominal week_end (extended)`);
    });

    await t.step('scoring guard: the exact spec case, a calendar that cannot be read, and a week certainly over', () => {
      const ext = { windows: calendars.get('extended')!.windows, coverage };
      // extended, winter: Friday 2027-02-05 21:15Z is 16:15 EST, before the 20:00 close.
      const nominalStart = '2027-02-02T14:30:00.000Z';
      assertEquals(decideWeekClosed(new Date('2027-02-05T21:15:00Z'), nominalStart, ext),
        { closed: false, reason: 'week_not_closed', closeAt: '2027-02-06T01:00:00.000Z' });
      assertEquals(decideWeekClosed(new Date('2027-02-06T01:00:00Z'), nominalStart, ext), { closed: true, basis: 'cut' });
      // No calendar: a current week is refused, an old one (certainly over) still scores.
      const noCal = decideWeekClosed(new Date('2027-02-05T21:15:00Z'), nominalStart, null);
      assertEquals(noCal.closed, false);
      assertEquals(decideWeekClosed(new Date('2027-02-06T05:00:00Z'), nominalStart, null), { closed: true, basis: 'surely_over' });
      // Past coverage: the cut refuses, the week is long over, so it is scored as before.
      assertEquals(decideWeekClosed(new Date('2026-09-30T00:00:00Z'), '2026-09-01T13:30:00Z', ext), { closed: true, basis: 'surely_over' });
      assertEquals(decideWeekClosed(new Date('2027-02-05T21:15:00Z'), 'not a time', ext).closed, false);
    });

    await t.step('4d a rerun after a PARTIAL write at the new moments: week start, then week end on both write paths', () => {
      const { windows } = calendars.get('extended')!;
      // Week of 2027-02-01 (EST): opens Sunday 21:00 EST = Mon 02:00Z; closes Friday 20:00 EST = Sat 01:00Z.
      const anchor = new Date('2027-02-02T14:30:00Z');
      const stored = ['2027-02-02T14:30:00.000Z', '2027-02-05T21:00:00.000Z'] as const;
      const drafts = [
        { user_id: 'u1', symbol: 'AAPL', quantity: 10 },
        { user_id: 'u2', symbol: 'MSFT', quantity: 5 },
        { user_id: 'u3', symbol: 'TSLA', quantity: 2 },
      ];
      // ---- week start: the Mon 01:05Z firing is before the open; 02:05Z is after.
      assertEquals(planWeekWindow(new Date('2027-02-01T01:05:00Z'), anchor, null, windows, coverage, stored[0], stored[1], 0).action, 'not_due');
      const sp = planWeekWindow(new Date('2027-02-01T02:05:00Z'), anchor, null, windows, coverage, stored[0], stored[1], 0);
      assert(sp.action === 'proceed' && sp.rewrite, 'the first run rewrites the stored (nominal) window to the cut');
      const holdings = new Map(['u1', 'u2', 'u3'].map((u) => [u, snapshotHoldings(u, drafts, [])]));
      // A partial write: only u1 has a row.
      const covered = new Set(['u1']);
      assertEquals(classifyCoverage(holdings, covered), 'incomplete', 'a partial week start is NOT complete');
      // The next firing: a missing price aborts the league (all-or-nothing), which stays incomplete for the one after.
      let missing = selectMissingHoldings(holdings, covered);
      assertEquals([...missing.keys()].sort(), ['u2', 'u3']);
      const noTsla = buildPricedRows('L', 1, missing, new Map([['MSFT', 400]]));
      assertEquals(noTsla.missingSymbols, ['TSLA']);
      assertEquals(classifyCoverage(holdings, covered), 'incomplete', 'still repairable by the next run');
      // The run after that, with every price: writes exactly the missing two, and the league is complete.
      missing = selectMissingHoldings(holdings, covered);
      const priced = buildPricedRows('L', 1, missing, new Map([['MSFT', 400], ['TSLA', 250]]));
      assertEquals(priced.missingSymbols, []);
      assertEquals(priced.rows.map((r) => r.user_id).sort(), ['u2', 'u3']);
      for (const r of priced.rows) covered.add(r.user_id);
      assertEquals(classifyCoverage(holdings, covered), 'complete');
      // A rewritten league-week: the stored window is now the cut, so the stale guard passes.
      assert(storedWindowMatches(sp.open.toISOString(), sp.close.toISOString(), sp.open, sp.close));

      // ---- week end: the Sat 00:05Z firing is before the close (19:05 EST); 01:05Z is after.
      const storedCut = [sp.open.toISOString(), sp.close.toISOString()] as const;
      assertEquals(planCloseWindow(new Date('2027-02-06T00:05:00Z'), sp.open, null, windows, coverage).action, 'not_due');
      const ep = planCloseWindow(new Date('2027-02-06T01:05:00Z'), sp.open, null, windows, coverage);
      assert(ep.action === 'proceed');
      // u3 buys NVDA mid-week (Wednesday): the second write path (an insert with entered_mid_week).
      const trades = [{ user_id: 'u3', symbol: 'NVDA', action: 'buy', quantity: 3, price: 120, created_at: '2027-02-03T17:00:00.000Z' }];
      const closeHoldings = new Map(['u1', 'u2', 'u3'].map((u) => [u, snapshotHoldings(u, drafts, trades.filter((x) => instantAtOrBefore(x.created_at, ep.close.getTime())))]));
      // A partial close: u1's row closed, u2's not (kind 1), u3's NVDA has no row (kind 2).
      let existing: ExistingSnapshot[] = [
        { id: 'r1', user_id: 'u1', symbol: 'AAPL', quantity: 10, week_start_price: 200, week_end_price: 210 },
        { id: 'r2', user_id: 'u2', symbol: 'MSFT', quantity: 5, week_start_price: 400, week_end_price: null },
        { id: 'r3', user_id: 'u3', symbol: 'TSLA', quantity: 2, week_start_price: 250, week_end_price: 260 },
      ];
      assertEquals(classifyCloseCoverage(closeHoldings, existing), 'incomplete', 'a partial week end is NOT complete');
      // Scoring meanwhile refuses the matchup with the unclosed participant (per participant, never a batch flag).
      const u2Kind = decideUserScorer({ hasSnapshot: true, hasWeekEndPrices: userWeekEndPricesComplete([{ weekEndPrice: null }]), weekNumber: 2 });
      assertEquals(u2Kind, 'close_incomplete');
      assertEquals(decideMatchupScoring('u1', 'u2', new Map([['u2', MATCHUP_REFUSAL_REASON.UNSCOREABLE_PARTICIPANT_NO_CLOSE_PRICE]])).action, 'refuse');
      // A missing NVDA close: nothing may be written, and the next run still sees 'incomplete'.
      const noNvda = buildCloseWork('L', 1, closeHoldings, existing, new Map([['AAPL', 211], ['MSFT', 410], ['TSLA', 261]]), trades, ep.open.toISOString());
      assertEquals(noNvda.missingSymbols, ['NVDA']);
      assertEquals(classifyCloseCoverage(closeHoldings, existing), 'incomplete');
      // With every price: the rerun closes u2's Monday row and inserts u3's mid-week buy, and only those.
      const work = buildCloseWork('L', 1, closeHoldings, existing, new Map([['AAPL', 211], ['MSFT', 410], ['TSLA', 261], ['NVDA', 130]]), trades, ep.open.toISOString());
      assertEquals(work.missingSymbols, []);
      assertEquals(work.updates.map((u) => u.id), ['r2']);
      assertEquals(work.inserts.map((r) => [r.user_id, r.symbol, r.entered_mid_week]), [['u3', 'NVDA', true]]);
      existing = existing.map((r) => (r.id === 'r2' ? { ...r, week_end_price: 410 } : r));
      for (const r of work.inserts) existing.push({ id: `n-${r.symbol}`, user_id: r.user_id, symbol: r.symbol, quantity: r.quantity, week_start_price: r.week_start_price, week_end_price: r.week_end_price, entered_mid_week: true });
      assertEquals(classifyCloseCoverage(closeHoldings, existing), 'complete');
      assert(storedWindowMatches(storedCut[0], storedCut[1], ep.open, ep.close));
    });

    await t.step('S12: a week created under one schedule and snapshotted under another gets the right cut; a cut that moved after the first snapshot is stale', () => {
      const reg = calendars.get('regular')!.windows, ext = calendars.get('extended')!.windows;
      const anchor = new Date('2027-02-02T14:30:00Z'); // the nominal week_start written at draft completion
      const nominal = ['2027-02-02T14:30:00.000Z', '2027-02-05T21:00:00.000Z'];
      // Created (nominal) under regular, snapshotted under extended: the first run rewrites to extended's cut.
      const p = planWeekWindow(new Date('2027-02-01T02:05:00Z'), anchor, null, ext, coverage, nominal[0], nominal[1], 0);
      assert(p.action === 'proceed' && p.rewrite);
      assertEquals([iso(p.open), iso(p.close)], ['2027-02-01T02:00:00.000Z', '2027-02-06T01:00:00.000Z']);
      // Snapshotted under regular (stored = regular's cut), then the schedule changes under it: the
      // week-end's cut differs from the stored window, which the snapshot handlers refuse to write into.
      const r = planWeekWindow(new Date('2027-02-01T14:35:00Z'), anchor, null, reg, coverage, nominal[0], nominal[1], 0);
      assert(r.action === 'proceed' && r.rewrite);
      const e = planCloseWindow(new Date('2027-02-06T01:05:00Z'), r.open, null, ext, coverage);
      assert(e.action === 'proceed');
      assertEquals(storedWindowMatches(r.open.toISOString(), r.close.toISOString(), e.open, e.close), false, 'stale, never silently kept');
      // Re-planned with rows present, the week start never rewrites over written rows.
      const again = planWeekWindow(new Date('2027-02-02T14:35:00Z'), r.open, null, ext, coverage, r.open.toISOString(), r.close.toISOString(), 3);
      assert(again.action === 'proceed' && !again.rewrite);
      assertNotEquals(iso(again.open), iso(r.open));
      assertEquals(storedWindowMatches('garbage', r.close.toISOString(), r.open, r.close), false, 'unparseable is not a match');
      // The refusal, keyed on the schedule SQL read with the windows: under extended every stored window
      // that is not the cut is stale, the nominal instants included.
      const extName = calendars.get('extended')!.schedule, regName = calendars.get('regular')!.schedule;
      assertEquals(storedWindowStale(r.open.toISOString(), r.close.toISOString(), e.open, e.close, extName), true);
      assertEquals(storedWindowStale(nominal[0], nominal[1], e.open, e.close, extName), true);

      // THE #681 REVIEW CASE, on the real windows. A league drafted on Monday 2027-02-01 after the open
      // (11:00 EST): its regular cut opens at Tuesday's open and is EXACTLY the nominal instants.
      const floor = new Date('2027-02-01T16:00:00Z');
      const rf = planWeekWindow(new Date('2027-02-02T14:35:00Z'), anchor, floor, reg, coverage, nominal[0], nominal[1], 0);
      assert(rf.action === 'proceed');
      assertEquals([iso(rf.open), iso(rf.close)], nominal, 'the real regular cut has the nominal instants');
      assert(!rf.rewrite, 'so it is left stored as is');
      // The schedule then changes to extended under the live week: the week end's cut is Monday 21:00 EST ..
      // Friday 20:00 EST, and writing at it while scoring reads the stored window would split the week.
      const ef = planCloseWindow(new Date('2027-02-06T01:05:00Z'), anchor, floor, ext, coverage);
      assert(ef.action === 'proceed');
      assertEquals([iso(ef.open), iso(ef.close)], ['2027-02-02T02:00:00.000Z', '2027-02-06T01:00:00.000Z']);
      assertEquals(storedWindowStale(nominal[0], nominal[1], ef.open, ef.close, extName), true, 'refused, not split');
      // Under regular the same stored window is the cut: nothing refused.
      assertEquals(storedWindowStale(nominal[0], nominal[1], rf.open, rf.close, regName), false);
      // Under regular the refusal can never fire on a stored window main writes: for every week,
      // with the nominal window or the cut stored, it is not stale.
      for (const mon of mondays()) {
        const n = nominalWeekWindow(new Date(`${addDays(mon, -1)}T12:00:00Z`), 1);
        const c = cuts.get('regular')!.get(mon)! as Extract<WeekCutResult, { ok: true }>;
        for (const [s0, e0] of [[n.start.toISOString(), n.end.toISOString()], [c.open.toISOString(), c.close.toISOString()]]) {
          assertEquals(storedWindowStale(s0, e0, c.open, c.close, regName), false, `regular ${mon} ${s0}`);
        }
      }
    });

    await t.step('no window, no cut: no schedule in force refuses every week (never a guessed time)', async () => {
      await q(`delete from trading_schedule_in_force`);
      try {
        const { windows, schedule } = await readCalendar();
        assert(windows.every((w) => w.opensAt === null && w.closesAt === null));
        assertEquals(schedule, null, 'no schedule in force reads as null, never a default');
        assertEquals(cutJson(weekCut(new Date('2027-02-02T14:30:00Z'), null, windows, coverage)), { ok: false, reason: 'no_window' });
        assertEquals(planCloseWindow(new Date('2027-02-06T01:05:00Z'), new Date('2027-02-02T14:30:00Z'), null, windows, coverage),
          { action: 'refuse', reason: 'no_window' });
        assertEquals(decideWeekClosed(new Date('2027-02-05T21:15:00Z'), '2027-02-02T14:30:00Z', { windows, coverage }).closed, false);
      } finally {
        await q(`insert into trading_schedule_in_force (id, schedule) values (true, 'regular')`);
      }
    });

    await t.step('the checks file reads as documented, and its effect block ends in RAISE ... PASS', async () => {
      const sql = await Deno.readTextFile(CHECKS_URL);
      // The read-only SELECTs come first, each ending in ';' at a line end; the DO block is last.
      const doAt = sql.search(/^do \$effect\$/m);
      assert(doAt > 0, 'the checks file has an effect block');
      const stripComments = (x: string) => x.split('\n').filter((l) => !/^\s*--/.test(l)).join('\n');
      const selects = stripComments(sql.slice(0, doAt)).split(/;\s*\n/).map((x) => x.trim()).filter(Boolean);
      assertEquals(selects.length, 2);
      const [acl] = await q(selects[0]);
      assertEquals([acl.proname, acl.proacl, acl.prosecdef],
        ['trading_calendar_windows', ['postgres=X/postgres', 'service_role=X/postgres', 'authenticated=X/postgres'], false]);
      const cronRows = await q(selects[1]);
      // Moved by 20261231000000 (price spec section 7: after the 20-minute history wait).
      assertEquals(cronRows.map((r: Row) => [r.jobname, r.schedule, r.active]), [
        ['process-weekly-matchups-window', '45 0,1 * * 6', true],
        ['snapshot-week-end-window', '25 0,1 * * 6', true],
        ['snapshot-week-start-1505z', '5 15 * * 1,2', true],
        ['snapshot-week-start-window', '25 1,2 * * 1,2', true],
      ]);
      const effect = sql.slice(doAt).trim();
      let msg = '';
      try {
        await db.exec(effect);
      } catch (e) {
        msg = (e as Error).message;
      }
      console.log(msg);
      assert(!/FAIL/.test(msg), `effect block: ${msg}`);
      assert(/SCORED WEEK EFFECT TEST: PASS/.test(msg), `effect block: ${msg}`);
      // It rolled back: the in-force row still says regular.
      assertEquals((await one(`select schedule from trading_schedule_in_force`)).schedule, 'regular');
    });
  },
});

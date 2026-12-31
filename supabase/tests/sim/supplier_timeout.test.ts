/**
 * A supplier that does not answer (Planner addition 2, plan section 4). The price world's `timeout`
 * fault rejects at once with a TimeoutError, never sleeps. Here the real snapshot-week-start runs
 * against it on Monday's open and must:
 *   1. treat it as a FAILED read: no price invented, no week_snapshots row written;
 *   2. come back without a real sleep (bounded with performance.now());
 *   3. recover on a later run once the fault is cleared (prices = the world's own opening prices).
 *
 * Run: SIM_RUN=1 deno test --frozen --allow-read --allow-env supabase/tests/sim/supplier_timeout.test.ts
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { clock } from './boot.ts';
import { World } from './world.ts';
import { playOneLeague, WEEK_JOBS } from './scenario_one_league.ts';

const OPTS = { sanitizeResources: false, sanitizeOps: false, ignore: !Deno.env.get('SIM_RUN') };

Deno.test({ ...OPTS, name: 'supplier timeout on week-start: failed read, nothing invented, no real sleep, recovers when cleared' }, async () => {
  const w = await World.create({ seed: 1, outDir: '', include: WEEK_JOBS });
  try {
    let at = 0;
    const facts = await playOneLeague(w, {
      stopThere: true,
      beforeWeekStart: (_w, _l, wkStart) => { at = wkStart; return Promise.resolve(); },
    });
    const L = facts.leagueId;
    const snaps = async () => Number((await w.sqlOwner.query<{ n: string }>(`select count(*) n from week_snapshots where league_id = $1`, [L])).rows[0].n);
    assertEquals(await snaps(), 0, 'no snapshots before Monday');

    // Monday, after the open: the supplier times out for everything
    clock.set(Math.max(at, Date.parse('2027-01-04T14:30:00Z')) + 6 * 60_000);
    w.prices.faults.push({ kind: 'timeout', from: 0, to: Number.MAX_SAFE_INTEGER });
    const before = w.prices.requests.length;
    const t0 = performance.now();
    const r = await w.invoke('snapshot-week-start');
    const took = performance.now() - t0;
    assert(took < 5000, `answered in ${Math.round(took)} ms real time (a real sleep would show here)`);
    assert(w.prices.requests.length > before, 'the handler did ask the supplier (so the fault was hit)');
    assertEquals(await snaps(), 0, 'a timed-out read wrote no snapshot row (no price invented)');
    // The incomplete run answers 200 and says so in its status row: `retrying` (a retry is scheduled),
    // never `success` (nothing was written) and never left at `running` (J1).
    // This day's row only: the midweek repair job already ran in the week before, with nothing to do.
    const today = new Date(clock.now()).toISOString().slice(0, 10);
    assertEquals(r.status, 200, 'the handler answered normally');
    const st = (await w.sqlOwner.query<{ status: string }>(`select status from cron_job_status where job_name = 'snapshot-week-start' and run_date = $1`, [today])).rows.map((x) => x.status);
    assertEquals(st, ['retrying'], 'the timed-out run recorded itself as retrying, not success, not running');

    // Cleared: a later run recovers, with the world's own opening prices
    w.prices.faults.length = 0;
    clock.set(Math.max(at, Date.parse('2027-01-04T14:30:00Z')) + 12 * 60_000);
    await w.invoke('snapshot-week-start');
    const rows = (await w.sqlOwner.query<{ symbol: string; week_start_price: string }>(
      `select symbol, week_start_price from week_snapshots where league_id = $1`, [L])).rows;
    assert(rows.length > 0, 'the cleared run wrote the week-start snapshots');
    // the first successful run rewrites the matchup window to the real cut; the open's day is its start
    const cut = (await w.sqlOwner.query<{ s: string }>(`select week_start s from matchups where league_id = $1 and week_number = 1 limit 1`, [L])).rows[0].s;
    const etDay = new Date(cut).toISOString().slice(0, 10);
    for (const x of rows) assertEquals(Number(x.week_start_price), w.prices.dailyOpen(x.symbol, etDay), `${x.symbol} priced at the world's own open`);
  } finally {
    await w.close();
  }
});

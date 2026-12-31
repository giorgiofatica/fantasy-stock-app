/**
 * The checker on small, hand-made weeks (no database, so the default `deno test supabase/` runs it).
 *
 * O7's snapshot half. The app keeps ONE week_snapshots row per league, manager, week and stock: a stock
 * held entering the week has its week-start row, and only a stock held at the close that was NOT held
 * at the open gets a mid-week row. Season 6 of the first check of stage 2 failed because the checker
 * expected a second row for a stock sold on Monday and bought back on Thursday. Each correct week below
 * must pass, and each broken one must fail for its own reason.
 */
import { assertEquals } from 'jsr:@std/assert';
import { checkGateway, checkHoldings, checkReadsTrusted, checkSeasonEnded, checkSqlJobs, Rubric } from './rubric_checks.ts';
import { PriceWorld } from './price_world.ts';
import type { World } from './world.ts';
import type { JobRun } from './scheduler.ts';

const U = 'u1', L = 'league';
const OPEN = '2027-02-01T14:30:00Z', CLOSE = '2027-02-05T21:00:00Z';
const at = (day: number, hour = 17) => `2027-02-0${day}T${hour}:00:00Z`;
type Trade = { t: string; symbol: string; action: 'buy' | 'sell'; quantity: number };
type Snap = { symbol: string; quantity: number; entered_mid_week: boolean; week_end_price: number | null };
const start = (symbol: string, quantity: number): Snap => ({ symbol, quantity, entered_mid_week: false, week_end_price: 12 });
const mid = (symbol: string, quantity: number): Snap => ({ symbol, quantity, entered_mid_week: true, week_end_price: 12 });

/** A world that answers only what checkHoldings asks; an unknown question is an error, never an empty answer. */
async function broken(picks: Array<[string, number]>, trades: Trade[], snaps: Snap[], brokenReads: string[] = []): Promise<string[]> {
  const w = {
    prices: { readBroken: (s: string, from: number, to: number) => brokenReads.includes(s) && from === Date.parse(CLOSE) && to === from + 86_400_000 },
    sqlOwner: {
      query: (sql: string) => {
        const rows = /from drafts/.test(sql) ? picks.map(([symbol, q]) => ({ t: '2027-01-03T15:00:00Z', user_id: U, symbol, quantity: q, entry_price: 10 }))
          : /from trades/.test(sql) ? trades.map((x) => ({ ...x, user_id: U, price: 10 }))
          : /from week_snapshots/.test(sql) ? snaps
          : /select week_start, week_end from matchups/.test(sql) ? [{ week_start: OPEN, week_end: CLOSE }]
          : /from matchups, lateral/.test(sql) ? [{ u: U }] : null;
        if (rows === null) throw new Error(`unexpected query: ${sql}`);
        return Promise.resolve({ rows });
      },
    },
    as: () => ({ rpc: () => Promise.resolve({ data: { activity: [
      ...picks.map(([symbol, quantity]) => ({ user_id: U, symbol, action: null, kind: 'pick', quantity })),
      ...trades.map((x) => ({ user_id: U, symbol: x.symbol, action: x.action, kind: 'trade', quantity: x.quantity })),
    ] } }) }),
  } as unknown as World;
  const r = new Rubric();
  await checkHoldings(w, r, L, 5, [U]);
  return r.violations.map((v) => `${v.rule}: ${v.rule === 'CLOSE' ? v.what.split(' ')[0] : /mid-week/.test(v.what) ? 'mid-week' : /week-start/.test(v.what) ? 'week-start' : 'ledger'}: expected ${v.expected}, found ${v.found}`);
}

// held SBO entering the week, lost it on Monday to a claim for SBK, bought it back on Thursday (season 6)
const BACK: Trade[] = [
  { t: OPEN, symbol: 'SBO', action: 'sell', quantity: 40 }, { t: OPEN, symbol: 'SBK', action: 'buy', quantity: 46 },
  { t: at(4), symbol: 'SBO', action: 'buy', quantity: 31 },
];

Deno.test('O7: a stock sold and bought back in one week keeps its one week-start row', async () => {
  assertEquals(await broken([['SBO', 40]], BACK, [start('SBO', 40), mid('SBK', 46)]), []);
});

Deno.test('O7 still fails there when the week-start row is the one missing', async () => {
  assertEquals(await broken([['SBO', 40]], BACK, [mid('SBK', 46)]), ['O7: week-start: expected SBO x40.0000, found (nothing)']);
});

Deno.test('O7 still fails there when the real mid-week row is missing', async () => {
  assertEquals(await broken([['SBO', 40]], BACK, [start('SBO', 40)]), ['O7: mid-week: expected SBK x46.0000, found (nothing)']);
});

Deno.test('O7 fails when a stock bought back also gets a mid-week row (it would be counted twice)', async () => {
  assertEquals(await broken([['SBO', 40]], BACK, [start('SBO', 40), mid('SBK', 46), mid('SBO', 31)]),
    ['O7: mid-week: expected SBK x46.0000, found SBK x46.0000, SBO x31.0000']);
});

Deno.test('O7: a new stock bought, sold and bought again has one row for what is held at the close', async () => {
  const trades: Trade[] = [
    { t: at(2), symbol: 'SCA', action: 'buy', quantity: 10 }, { t: at(3), symbol: 'SCA', action: 'sell', quantity: 10 },
    { t: at(4), symbol: 'SCA', action: 'buy', quantity: 12 },
  ];
  assertEquals(await broken([['SBO', 40]], trades, [start('SBO', 40), mid('SCA', 12)]), []);
  assertEquals(await broken([['SBO', 40]], trades, [start('SBO', 40), mid('SCA', 22)]), ['O7: mid-week: expected SCA x12.0000, found SCA x22.0000']);
});

Deno.test('O7: a new stock bought and sold again inside the week has no row', async () => {
  const trades: Trade[] = [{ t: at(2), symbol: 'SCA', action: 'buy', quantity: 10 }, { t: at(3), symbol: 'SCA', action: 'sell', quantity: 10 }];
  assertEquals(await broken([['SBO', 40]], trades, [start('SBO', 40)]), []);
  assertEquals(await broken([['SBO', 40]], trades, [start('SBO', 40), mid('SCA', 10)]), ['O7: mid-week: expected (nothing), found SCA x10.0000']);
});

Deno.test('CLOSE: the kept week-start row of a stock bought back must carry the closing price', async () => {
  const unpriced = { ...start('SBO', 40), week_end_price: null };
  assertEquals(await broken([['SBO', 40]], BACK, [unpriced, mid('SBK', 46)]), ['CLOSE: SBO: expected a closing price above zero, found null']);
  // sold and not bought back: nothing is valued at the close
  assertEquals(await broken([['SBO', 40]], BACK.slice(0, 2), [unpriced, mid('SBK', 46)]), []);
  assertEquals(await broken([['SBO', 40]], BACK, [unpriced, mid('SBK', 46)], ['SBO']), [], "its own price request was broken after this close");
  assertEquals(await broken([['SBO', 40]], BACK, [unpriced, mid('SBK', 46)], ['SBK']), ['CLOSE: SBO: expected a closing price above zero, found null'], "another stock's broken request excuses nothing");
});

Deno.test('READ: an answer for many stocks that the run did not trust is a failure, and a run that says nothing is not counted', () => {
  const r = new Rubric(), run = { job: 'snapshot-week-end', fn: 'snapshot-week-end', at: Date.parse(CLOSE) };
  checkReadsTrusted(r, run);
  assertEquals([r.counts.get('READ'), r.violations.length], [undefined, 0]);
  checkReadsTrusted(r, { ...run, distrusted: 0 });
  assertEquals([r.counts.get('READ'), r.violations.length], [1, 0]);
  checkReadsTrusted(r, { ...run, distrusted: 2 });
  assertEquals([r.counts.get('READ'), r.violations.map((v) => `${v.rule} ${v.found}`)], [2, ['READ 2 not trusted']]);
});

Deno.test('GATE: a request the stand-in could not answer is reported once, with how often', () => {
  const r = new Rubric();
  checkGateway(r, { calls: ['a', 'b', 'c'], gaps: ['GET /x: no', 'GET /x: no', 'GET /y: no'] });
  assertEquals([r.counts.get('GATE'), r.violations.map((v) => `${v.rule} ${v.found}`)], [3, ['GATE GET /x: no (2 times)', 'GATE GET /y: no (1 time)']]);
});

Deno.test('a scheduled SQL job whose command fails is reported once per job, with how often', () => {
  const run = (job: string, note?: string): JobRun => ({ at: Date.parse(OPEN), job, kind: 'sql', note });
  const r = new Rubric();
  checkSqlJobs(r, [run('purge', 'FAILED: column j.username does not exist'), run('purge', 'FAILED: column j.username does not exist'), run('fine'), { at: 0, job: 'post', kind: 'handler', fn: 'x', status: 200 }]);
  assertEquals(r.counts.get('J6'), 4, 'every run of a scheduled job, one that posts to a handler too');
  assertEquals(r.violations.map((v) => [v.rule, v.found]), [['J6', '2 of 2 runs failed: column j.username does not exist']]);
  const ok = new Rubric();
  checkSqlJobs(ok, [run('fine')]);
  assertEquals(ok.violations, []);
});

Deno.test("O7: a deleted manager's history is still checked, read as another member sees it", async () => {
  const GONE = 'u2', readers: string[] = [];
  const check = async (kept: number) => {
    const pick = (user_id: string, symbol: string, quantity: number) => ({ t: '2027-01-03T15:00:00Z', user_id, symbol, quantity, entry_price: 10 });
    const w = {
      prices: { readBroken: () => false },
      sqlOwner: {
        query: (sql: string, p: unknown[]) => {
          const rows = /from drafts/.test(sql) ? [pick(U, 'SBO', 40), pick(GONE, 'SCA', 10)]
            : /from trades/.test(sql) ? []
            : /from week_snapshots/.test(sql) ? [p[1] === GONE ? start('SCA', kept) : start('SBO', 40)]
            : /select week_start, week_end from matchups/.test(sql) ? [{ week_start: OPEN, week_end: CLOSE }]
            : /from matchups, lateral/.test(sql) ? [{ u: U }, { u: GONE }] : null;
          if (rows === null) throw new Error(`unexpected query: ${sql}`);
          return Promise.resolve({ rows });
        },
      },
      as: (uid: string) => ({ rpc: () => {
        readers.push(uid);
        return Promise.resolve({ data: { activity: [[U, 'SBO', 40], [GONE, 'SCA', 10]].map(([user_id, symbol, quantity]) => ({ user_id, symbol, action: null, kind: 'pick', quantity })) } });
      } }),
    } as unknown as World;
    const r = new Rubric();
    await checkHoldings(w, r, L, 2, [U, GONE], [GONE]);
    return r.violations.map((v) => `${v.rule} ${v.user}: expected ${v.expected}, found ${v.found}`);
  };
  assertEquals(await check(10), []);
  assertEquals(readers, [U, U], 'a deleted account cannot sign in');
  assertEquals(await check(9), ['O7 u2: expected SCA x10.0000, found SCA x9.0000']);
});

Deno.test("S2: the final's winner must be one of its two managers, and the record must match it", async () => {
  const check = async (winner: string | null, champion: string, runnerUp: string) => {
    const w = { sqlOwner: { query: (sql: string) => Promise.resolve({ rows: /from matchups/.test(sql)
      ? [{ team1_user_id: 'a', team2_user_id: 'b', winner_user_id: winner }] : [{ champion_user_id: champion, runner_up_user_id: runnerUp }] }) } } as unknown as World;
    const r = new Rubric();
    await checkSeasonEnded(w, r, L);
    return r.violations.map((v) => v.what);
  };
  assertEquals(await check('a', 'a', 'b'), []);
  assertEquals(await check('b', 'b', 'a'), []);
  assertEquals(await check('c', 'c', 'a'), ["The final's winner did not play in it."]);
  assertEquals(await check('a', 'b', 'a'), ["The recorded champion and runner-up are not the final's winner and loser."]);
});

Deno.test('a broken price request is remembered for the stocks it asked for, at the time it was sent', () => {
  let now = Date.parse(CLOSE);
  const p = new PriceWorld(1, () => now);
  const ask = (path: string) => { try { p.alpaca(new URL(`https://data.alpaca.markets/v2${path}`)); } catch { /* the injected timeout */ } };
  p.faults.push({ kind: 'timeout', from: now, to: now + 60_000, match: /bars|clock/ });
  ask('/stocks/quotes/latest?symbols=SAA'); // the fault is not about this one
  assertEquals(p.faultHits, 0);
  ask('/stocks/bars?symbols=SBO,SCA&timeframe=1Day');
  ask('/stocks/SDD/bars?timeframe=1Day');
  const day = 86_400_000, close = now;
  assertEquals(['SBO', 'sca', 'SDD', 'SAA', 'SB'].map((s) => p.readBroken(s, close, close + day)), [true, true, true, false, false]);
  assertEquals(p.readBroken('SBO', close - 7 * day, close - 6 * day), false, 'another week');
  now += 120_000; // the fault is over
  ask('/stocks/bars?symbols=SEE&timeframe=1Day');
  assertEquals([p.faultHits, p.readBroken('SEE', close, close + day)], [2, false]);
  now = close;
  ask('/clock'); // about no stock: it could have stopped any of them
  assertEquals(p.readBroken('SEE', close, close + day), true);
});

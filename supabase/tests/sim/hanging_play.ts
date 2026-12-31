/**
 * One morning (or one Friday) on which prices hang, played and told line by line (not a test, and not a scenario of the runner yet):
 *
 *   deno run --frozen --allow-all supabase/tests/sim/hanging_play.ts claims|week|end [leagues=16] [minutes=20] [cut=150] [start=-1] [unopened=0] [figures=FILE]
 *
 * `claims`: every league has a claim for Tuesday's 9:30 opening. `week`: Monday's opening prices. `end`: Friday's closing prices and
 * the scoring. Prices hang from `start` minutes after that opening or close (-1: a minute before) until `minutes` after it. `cut`: how many seconds the
 * server lets a run live (an assumption, hanging.ts); 400 is the other number the app's notes give. minutes=-1: nothing hangs.
 * `unopened`: that many leagues, the first ones, have no opening prices when Friday closes: their rows of week 1 are taken away just
 * before (planted, no job does it), so they can be scored from latest prices only.
 * `figures`: every saved price, game score and table row of week 1 goes to this file, to compare two plays.
 */
import { clock } from './boot.ts';
import { World } from './world.ts';
import { SERVER_CUT_MS } from './hanging.ts';
import { claimEverywhere, MON, manyLeagues, TUE } from './scenario_hanging.ts';

const MIN = 60_000, HOUR = 60 * MIN;
const what = Deno.args[0], arg = (k: string, or: number) => Number(Deno.args.find((a) => a.startsWith(`${k}=`))?.split('=')[1] ?? or);
if (!['claims', 'week', 'end'].includes(what)) throw new Error('what to play: claims, week or end');
const leagues = arg('leagues', 16), minutes = arg('minutes', 20), cut = arg('cut', SERVER_CUT_MS / 1000), start = arg('start', -1), unopened = arg('unopened', 0);
const out = console.info.bind(console), et = (t: number) => new Date(t - 5 * HOUR).toISOString().slice(5, 19).replace('T', ' ');
console.log = console.warn = console.error = () => {}; // what the functions say of themselves

const w = await World.create({ seed: 1, outDir: '', include: (j) => !/enrich|movers|calendar|refresh|purge|deletion/.test(j) });
const rows = async <T>(sql: string) => (await w.sqlOwner.query<T>(sql)).rows, one = async (sql: string) => (await rows<{ n: number }>(sql))[0].n;
const job = async (name: string) => { const x = (await rows<{ status: string; m: string | null }>(`select status, error_message m from cron_job_status where job_name = '${name}' order by updated_at desc limit 1`))[0]; return `${name}: ${x?.status ?? 'nothing'}`; };
const ids = await manyLeagues(w, leagues, () => {});
const from = what === 'end' ? w.prices.regular('2027-01-08').close : w.prices.regular(what === 'week' ? MON : TUE).open;
if (what === 'claims') { await w.scheduler.runUntil(w.prices.regular(MON).open + 8 * HOUR); await claimEverywhere(w, ids); }
await w.scheduler.runUntil(from - 3 * MIN);
const without = ids.slice(0, unopened).map((id) => `'${id}'`).join(',') || 'null';
if (unopened) await w.sqlOwner.query(`delete from week_snapshots where league_id in (${without})`);
const h = w.letHang(cut * 1000), seen = w.scheduler.runs.length;
h.spells.push({ from: from + start * MIN, to: from + Math.max(start, minutes) * MIN });
out(`${leagues} leagues; prices hang from ${et(from + start * MIN)} to ${et(from + Math.max(start, minutes) * MIN)} (Eastern);${unopened ? ` ${unopened} have no opening prices;` : ''} the server stops a run after ${cut} seconds`);
let last = '';
for (let t = from; t <= from + (what === 'claims' ? (minutes + 15) * MIN : 12 * HOUR); t += MIN) {
  await w.scheduler.runUntil(t + 5_000);
  const now = what === 'claims'
    ? `claims waiting ${await one(`select count(*)::int n from claims where status = 'pending'`)}, won ${await one(`select count(*)::int n from claims where status = 'won'`)}; leagues on hold ${await one(`select count(*)::int n from leagues l where public.claims_hold_active(l.id)`)}; ${await job('claims-run')}`
    : what === 'week' ? `leagues with opening prices ${await one(`select count(distinct league_id)::int n from week_snapshots`)}; ${await job('snapshot-week-start')}`
    : `closing prices ${await one(`select count(*)::int n from week_snapshots where week_end_price is not null`)} of ${await one(`select count(*)::int n from week_snapshots`)}; games of week 1 scored ${await one(`select count(*)::int n from matchups where week_number = 1 and team1_gain is not null`)}${unopened ? ` (${await one(`select count(*)::int n from matchups where week_number = 1 and team1_gain is not null and league_id in (${without})`)} of them in leagues without opening prices)` : ''}; ${await job('snapshot-week-end')}; ${await job('process-week-results')}`;
  if (now !== last) out(`${et(clock.now())}  ${last = now}`);
}
const bad = (await rows<{ symbol: string; p: string }>(`select symbol, week_start_price p from week_snapshots where week_number = 1`)).filter((x) => Number(x.p) !== w.prices.dailyOpen(x.symbol, MON)).length;
out(`opening prices that are not Monday's open: ${bad}; bought ${await one(`select count(*)::int n from trades where action = 'buy'`)}, sold ${await one(`select count(*)::int n from trades where action = 'sell'`)}`);
for (const r of w.scheduler.runs.slice(seen)) {
  const x = r.kind === 'handler' ? h.runs.find((y) => y.no === r.no) : undefined;
  if (x) out(`  ${et(r.at)}  ${r.job}: ${r.cut ? 'STOPPED BY THE SERVER' : r.status}, ${((x.ended ?? clock.now()) - x.at) / 1000} s, ${x.hung} requests hung${x.unlimited.length ? `, ${x.unlimited.length} WITH NO LIMIT` : ''}`);
}
const file = Deno.args.find((a) => a.startsWith('figures='))?.slice(8);
if (file) {
  const say = (kind: string, xs: Array<Record<string, unknown>>) => xs.map((x) => `${kind} ${Object.values(x).map((v) => v instanceof Date ? v.toISOString() : typeof v === 'object' ? JSON.stringify(v) : String(v)).join(' ')}`);
  const lines = [
    ...say('price', await rows(`select l.name, s.user_id, s.symbol, s.quantity, s.week_start_price, s.week_end_price, s.entered_mid_week from week_snapshots s join leagues l on l.id = s.league_id where s.week_number = 1 order by 1, 2, 3`)),
    ...say('game', await rows(`select l.name, m.team1_user_id, m.team2_user_id, to_jsonb(m) - 'id' - 'league_id' - 'updated_at' - 'created_at' from matchups m join leagues l on l.id = m.league_id where m.week_number = 1 order by 1, 2, 3`)),
    ...say('table', await rows(`select l.name, to_jsonb(t) - 'id' - 'league_id' - 'updated_at' - 'created_at' from league_standings t join leagues l on l.id = t.league_id order by 1, t.user_id`)),
  ];
  await Deno.writeTextFile(file, lines.join('\n') + '\n');
  out(`${lines.length} figures written`);
}
Deno.exit(0);

/**
 * The simulator's command line (not a test).
 *   deno run --frozen --allow-all supabase/tests/sim/run.ts --seed 1               one season, replay
 *   deno run --frozen --allow-all supabase/tests/sim/run.ts --seeds 1,2,3 --kind nightly
 * Writes the report folder under local/test-reports/ (or --out DIR). Exit code 1 if any rule broke.
 */
import './boot.ts';
import { runSeason } from './run_season.ts';
import { writeRun } from './report.ts';

const arg = (k: string) => { const i = Deno.args.indexOf(`--${k}`); return i >= 0 ? Deno.args[i + 1] : undefined; };
const seeds = (arg('seeds') ?? arg('seed') ?? '1').split(',').map(Number);
const kind = arg('kind') ?? 'run';
const root = arg('out') ?? 'local/test-reports';
// The real wall clock (the sim clock replaced Date): the monotonic origin plus elapsed time.
const realNow = () => performance.timeOrigin + performance.now();
const started = realNow();
const seasons = [];
for (const seed of seeds) seasons.push(await runSeason(seed));
let code = 'unknown';
try {
  const git = async (...a: string[]) => new TextDecoder().decode((await new Deno.Command('git', { args: a }).output()).stdout).trim();
  code = `${await git('rev-parse', '--abbrev-ref', 'HEAD')} @ ${await git('rev-parse', '--short', 'HEAD')}`;
} catch { /* no git */ }
const dir = await writeRun({ kind, code, startedAtReal: started, seconds: (realNow() - started) / 1000, seasons, root, replayPrefix: 'deno run --frozen --allow-all supabase/tests/sim/run.ts' });
console.log(await Deno.readTextFile(`${dir}/report.md`));
console.log(`report folder: ${dir}`);
Deno.exit(seasons.some((s) => s.violations.length) ? 1 : 0);

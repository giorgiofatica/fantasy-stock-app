/**
 * The simulator's command line (not a test).
 *   deno run --frozen --allow-all supabase/tests/sim/run.ts --seed 1               one season, replay
 *   deno run --frozen --allow-all supabase/tests/sim/run.ts --seeds 1,2,3,4 --scenario season --kind nightly
 *       (--scenario week is the default; several seeds run in parallel processes, --jobs N)
 * Writes the report folder under local/test-reports/ (or --out DIR). Exit code 1 if any rule broke.
 */
import './boot.ts';
import { runSeason } from './run_season.ts';
import { type SeasonResult, writeRun } from './report.ts';

const arg = (k: string) => { const i = Deno.args.indexOf(`--${k}`); return i >= 0 ? Deno.args[i + 1] : undefined; };
const seeds = (arg('seeds') ?? arg('seed') ?? '1').split(',').map(Number);
const kind = arg('kind') ?? 'run';
const root = arg('out') ?? 'local/test-reports';
// The real wall clock (the sim clock replaced Date): the monotonic origin plus elapsed time.
const realNow = () => performance.timeOrigin + performance.now();
const started = realNow();
const seasons: SeasonResult[] = [];
const scenario = (arg('scenario') ?? 'week') as 'week' | 'season';
const jobs = Math.max(1, Number(arg('jobs') ?? navigator.hardwareConcurrency));
const result = arg('result');
if (result) { // a child process: one season, handed back as JSON
  await Deno.writeTextFile(result, JSON.stringify(await runSeason(seeds[0], '', undefined, scenario)));
  Deno.exit(0);
}
if (seeds.length === 1 || jobs === 1) {
  for (const seed of seeds) seasons.push(await runSeason(seed, '', undefined, scenario));
} else {
  // one process per seed, `jobs` at a time: each has its own clock, database and random stream
  const parts = `${root}/.parts-${Deno.pid}`;
  await Deno.mkdir(parts, { recursive: true });
  const queue = [...seeds];
  const done = new Map<number, SeasonResult>();
  await Promise.all(Array.from({ length: Math.min(jobs, seeds.length) }, async () => {
    for (let seed = queue.shift(); seed !== undefined; seed = queue.shift()) {
      const file = `${parts}/${seed}.json`;
      const out = await new Deno.Command('deno', {
        args: ['run', '--frozen', '--allow-read', '--allow-env', `--allow-write=${root}`, new URL(import.meta.url).pathname,
          '--seed', String(seed), '--scenario', scenario, '--out', root, '--result', file],
        stdout: 'piped', stderr: 'inherit',
      }).output();
      if (!out.success) throw new Error(`seed ${seed}: its process ended with code ${out.code}`);
      done.set(seed, JSON.parse(await Deno.readTextFile(file)));
    }
  }));
  for (const seed of seeds) seasons.push(done.get(seed)!);
  await Deno.remove(parts, { recursive: true });
}
let code = 'unknown';
try {
  const git = async (...a: string[]) => new TextDecoder().decode((await new Deno.Command('git', { args: a }).output()).stdout).trim();
  code = `${await git('rev-parse', '--abbrev-ref', 'HEAD')} @ ${await git('rev-parse', '--short', 'HEAD')}`;
} catch { /* no git */ }
const dir = await writeRun({ kind, code, startedAtReal: started, seconds: (realNow() - started) / 1000, seasons, root, replayPrefix: 'deno run --frozen --allow-all supabase/tests/sim/run.ts' });
console.log(await Deno.readTextFile(`${dir}/report.md`));
console.log(`report folder: ${dir}`);
Deno.exit(seasons.some((s) => s.violations.length) ? 1 : 0);

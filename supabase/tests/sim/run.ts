/**
 * The simulator's command line (not a test).
 *   deno run --frozen --allow-all supabase/tests/sim/run.ts --seed 1               one season, replay
 *   deno run --frozen --allow-all supabase/tests/sim/run.ts --seeds 1,2,3,4 --scenario season --kind nightly
 *       (--scenario week is the default, trading, claims, waits, outage, scoring, draft, access and faults the others; winter, spring
 *        and autumn are whole seasons on the real calendar, over holidays and clock changes; several seeds run in parallel processes, --jobs N)
 *       --with trading:5,6+claims:7,8  adds seeds of other scenarios to the same run (a seed is used once per run)
 *       --part seasons (or rest, or longer)  plays one part of the nightly run and hands it over as a file (nightly.ts)
 *       --hours extended  plays them on the 23-hour day (default: today's hours, `regular`)
 *       --supplier no-night-history | small-quotes  with it: the made-up supplier answers the other way where nobody has measured it (added_hours.ts)
 * Writes the report folder under local/test-reports/ (or --out DIR). Exit code 1 if any rule broke.
 */
import './boot.ts';
import { runSeason, type Scenario } from './run_season.ts';
import { type SeasonResult, writeRun } from './report.ts';
import { handOver, type Part, partFile, type PartName, PARTS, type Play } from './nightly.ts';
import { ANSWERS, type Answers, type Hours } from './added_hours.ts';

const arg = (k: string) => { const i = Deno.args.indexOf(`--${k}`); return i >= 0 ? Deno.args[i + 1] : undefined; };
const seeds = (arg('seeds') ?? arg('seed') ?? '1').split(',').map(Number);
const kind = arg('kind') ?? 'run';
const withArg = arg('with');
const root = arg('out') ?? 'local/test-reports';
// The real wall clock (the sim clock replaced Date): the monotonic origin plus elapsed time.
const realNow = () => performance.timeOrigin + performance.now();
const started = realNow();
const seasons: SeasonResult[] = [];
/** Name what a season broke as soon as it is over: writing it down can still fail (a trace too long for one string), and a run must never end without saying why. */
const named = (s: SeasonResult) => { for (const v of s.violations) console.error(`season ${s.seed}: ${v.rule} ${v.what} Expected: ${v.expected}. Found: ${v.found}.`); return s; };
const scenario = (arg('scenario') ?? 'week') as Scenario;
const hours = (arg('hours') ?? 'regular') as Hours;
if (!['regular', 'extended'].includes(hours)) throw new Error(`run.ts: no hours are called ${hours}`);
const answers = (arg('supplier') ?? 'usual') as Answers;
if (!ANSWERS.includes(answers) || (answers !== 'usual' && hours !== 'extended')) throw new Error(`run.ts: --supplier is one of ${ANSWERS.join(', ')}, and only with --hours extended`);
// what to play, in order: the main scenario's seeds, then --with's
const part = arg('part') as PartName | undefined;
if (Deno.args.includes('--part') && !(part && Object.hasOwn(PARTS, part))) throw new Error(`run.ts: the nightly run has no part called ${part}`);
const plays: Play[] = part ? [...PARTS[part]] : seeds.map((seed) => ({ seed, scenario }));
for (const part of withArg?.split('+') ?? []) {
  const [other, list] = part.split(':');
  for (const seed of list.split(',').map(Number)) plays.push({ seed, scenario: other as Scenario });
}
// a report names its files and its replays by seed, so two plays of one seed would overwrite each other
if (new Set(plays.map((p) => p.seed)).size !== plays.length) throw new Error('run.ts: each seed may be played once per run');
const jobs = Math.max(1, Number(arg('jobs') ?? navigator.hardwareConcurrency));
const result = arg('result');
if (result) { // a child process: one season, handed back as JSON
  await Deno.writeTextFile(result, JSON.stringify(named(await runSeason(seeds[0], '', undefined, scenario, hours, answers))));
  Deno.exit(0);
}
if (plays.length === 1 || jobs === 1) {
  for (const p of plays) seasons.push(named(await runSeason(p.seed, '', undefined, p.scenario, p.hours ?? hours, answers)));
} else {
  // one process per seed, `jobs` at a time: each has its own clock, database and random stream
  const parts = `${root}/.parts-${Deno.pid}`;
  await Deno.mkdir(parts, { recursive: true });
  const queue = [...plays];
  const done = new Map<number, SeasonResult>();
  await Promise.all(Array.from({ length: Math.min(jobs, plays.length) }, async () => {
    for (let p = queue.shift(); p !== undefined; p = queue.shift()) {
      const { seed } = p;
      const file = `${parts}/${seed}.json`;
      const out = await new Deno.Command('deno', {
        args: ['run', '--frozen', '--allow-read', '--allow-env', `--allow-write=${root}`, new URL(import.meta.url).pathname,
          '--seed', String(seed), '--scenario', p.scenario, '--hours', p.hours ?? hours, '--supplier', answers, '--out', root, '--result', file],
        stdout: 'piped', stderr: 'inherit',
      }).output();
      if (!out.success) throw new Error(`seed ${seed}: its process ended with code ${out.code}`);
      done.set(seed, JSON.parse(await Deno.readTextFile(file)));
    }
  }));
  for (const p of plays) seasons.push(done.get(p.seed)!);
  await Deno.remove(parts, { recursive: true });
}
if (part) { // no report of its own: the last job writes the one report
  const { stdout } = await new Deno.Command('git', { args: ['rev-parse', 'HEAD'] }).output();
  const done: Part = { part, commit: new TextDecoder().decode(stdout).trim(), startedAtReal: started, seconds: (realNow() - started) / 1000, seasons: handOver(part, seasons) };
  await Deno.mkdir(root, { recursive: true });
  await Deno.writeTextFile(`${root}/${partFile(part)}`, JSON.stringify(done));
  const failed = seasons.filter((s) => s.violations.length).length;
  console.log(`${seasons.length} seasons played in ${Math.round(done.seconds)} seconds, ${failed} broke a rule. The whole report is the last job's.`);
  Deno.exit(failed ? 1 : 0);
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

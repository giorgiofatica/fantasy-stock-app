/**
 * The nightly's last job (not a test): puts the parts together into the one report, and fails when one is missing,
 * a planned season was not played or a rule was checked in no season on today's hours (nightly.ts).
 *   deno run --frozen --allow-read --allow-env --allow-write=local/test-reports --allow-run=git supabase/tests/sim/nightly_report.ts --parts DIR [--out DIR]
 * Looks for part-seasons.json, part-rest.json and part-longer.json anywhere under --parts.
 */
import { PART_NAMES, partFile, type PartName, putTogether, rulesIn, TITLES } from './nightly.ts';
import { writeRun } from './report.ts';

const arg = (k: string) => { const i = Deno.args.indexOf(`--${k}`); return i >= 0 ? Deno.args[i + 1] : undefined; };
const from = arg('parts'), root = arg('out') ?? 'local/test-reports';
if (!from) throw new Error('nightly_report.ts: --parts DIR is needed');

async function find(dir: string, name: string): Promise<string[]> {
  const out: string[] = [];
  try {
    for await (const e of Deno.readDir(dir)) {
      if (e.isDirectory) out.push(...await find(`${dir}/${e.name}`, name));
      else if (e.name === name) out.push(`${dir}/${e.name}`);
    }
  } catch (e) { if (!(e instanceof Deno.errors.NotFound)) throw e; }
  return out;
}
const files = {} as Record<PartName, string | null>;
for (const name of PART_NAMES) {
  const at = await find(from, partFile(name));
  if (at.length > 1) throw new Error(`nightly_report.ts: ${partFile(name)} is there ${at.length} times`);
  files[name] = at.length ? await Deno.readTextFile(at[0]) : null;
}
const git = async (...a: string[]) => new TextDecoder().decode((await new Deno.Command('git', { args: a }).output()).stdout).trim();
const commit = await git('rev-parse', 'HEAD');
const { parts, seasons, problems } = putTogether(files, commit, rulesIn(await Deno.readTextFile(new URL('../../../docs/testing/RUBRIC.md', import.meta.url))));
const dir = await writeRun({
  kind: 'nightly', code: `${Deno.env.get('GITHUB_REF_NAME') ?? await git('rev-parse', '--abbrev-ref', 'HEAD')} @ ${commit.slice(0, 7)}`,
  startedAtReal: parts.length ? Math.min(...parts.map((p) => p.startedAtReal)) : Date.now(),
  seconds: Math.max(0, ...parts.map((p) => p.seconds)), seasons, root, problems,
  parts: parts.map((p) => ({ name: TITLES[p.part], seconds: p.seconds, seasons: p.seasons.length })),
  replayPrefix: 'deno run --frozen --allow-all supabase/tests/sim/run.ts',
});
console.log(await Deno.readTextFile(`${dir}/report.md`));
console.log(`report folder: ${dir}`);
Deno.exit(problems.length || seasons.some((s) => s.violations.length) ? 1 : 0);

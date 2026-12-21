/**
 * The reporter (not a test): plan section 5. One folder per run:
 *
 *   <root>/LATEST.md, <root>/index.md
 *   <root>/<stamp>-<kind>/report.md, summary.json, failures/<seed>-<RULE>.md,
 *                          logs/season-<seed>.txt (plain words), logs/season-<seed>.jsonl (every request and reply)
 *
 * Nothing real goes in a report: names, leagues and prices are all invented, the keys the fake ones.
 */
import { pt } from './simlog.ts';
import { RULES, type Violation } from './rubric_checks.ts';

export interface SeasonResult {
  seed: number;
  scenario: string;
  hours: string;
  violations: Violation[];
  counts: Record<string, number>;
  steps: string[];
  text: string[];
  jsonl: string[];
  /** Largest supplier requests and database requests in one job run. */
  load: { supplierPerRun: number; supplierJob: string; dbPerRun: number; dbJob: string; jobRuns: number };
  notFired: string[];
  skipped: Record<string, number>;
  seconds: number;
  notes: string[];
  /** W4: signed gaps (app minus the separate calculation), one per manager-week. */
  w4Gaps: number[];
  w4CentGaps: number[];
}

export interface RunInfo { kind: string; code: string; startedAtReal: number; seconds: number; seasons: SeasonResult[]; root: string; replayPrefix: string }

const pad = (n: number, w = 4) => String(n).padStart(w, '0');
const row = (...c: (string | number)[]) => `| ${c.join(' | ')} |`;

export function failurePage(run: RunInfo, s: SeasonResult, v: Violation): string {
  const where = [v.league && `league ${v.league}`, v.week && `week ${v.week}`, v.user && `manager ${v.user}`].filter(Boolean).join(', ');
  return [
    `# ${v.rule}: ${RULES[v.rule] ?? ''}`, '',
    `**What broke:** ${v.what}`, '',
    where ? `**Where:** ${where}${v.at ? ` (sim time ${pt(v.at)})` : ''}` : '', '',
    `**The rule expected:** ${v.expected}`, `**What was found:** ${v.found}`, '',
    '## The steps just before it', '',
    ...(v.before ?? s.steps.slice(-12)).map((l) => `- ${l}`), '',
    '## Replay', '', '```', `${run.replayPrefix} --seed ${s.seed}`, '```', '',
    `Logs: logs/season-${pad(s.seed)}.txt and logs/season-${pad(s.seed)}.jsonl`,
  ].join('\n');
}

export function reportMd(run: RunInfo): string {
  const failed = run.seasons.filter((s) => s.violations.length);
  const all = run.seasons;
  const head = failed.length
    ? `FAILED: ${failed.length} of ${all.length} season${all.length === 1 ? '' : 's'} broke a rule.`
    : `PASSED: ${all.length} of ${all.length} season${all.length === 1 ? '' : 's'}, no rule broken.`;
  const hours = [...new Set(all.map((s) => s.hours))].join(' and ');
  const out: string[] = [
    `# Simulator run: ${run.kind}, ${pt(run.startedAtReal)}`,
    head,
    `Code: ${run.code}. Hours: ${hours}. Took ${Math.max(1, Math.round(run.seconds))} second${Math.round(run.seconds) === 1 ? '' : 's'}.`, '',
  ];
  if (failed.length) {
    out.push('## What failed', '');
    let i = 1;
    for (const s of failed) {
      for (const v of s.violations) {
        out.push(`${i++}. ${v.what} (rule ${v.rule})`,
          `   Season ${pad(s.seed)} (${s.scenario}), ${s.hours} hours.${v.week ? ` Week ${v.week}.` : ''}`,
          `   Expected: ${v.expected}. Found: ${v.found}.`,
          `   Replay: ${run.replayPrefix} --seed ${s.seed}`,
          `   More: failures/${pad(s.seed)}-${v.rule}.md`, '');
      }
    }
  }
  const byScenario = new Map<string, { n: number; ok: number }>();
  for (const s of all) {
    const e = byScenario.get(s.scenario) ?? { n: 0, ok: 0 };
    e.n++; if (!s.violations.length) e.ok++;
    byScenario.set(s.scenario, e);
  }
  out.push('## What passed', '', row('Scenario', 'Seasons', 'Passed'), row('---', '---', '---'));
  for (const [k, e] of byScenario) out.push(row(k, e.n, e.ok));
  out.push('', '## Rules checked', '', row('Rule', 'Times checked', 'Broken'), row('---', '---', '---'));
  const rules = [...new Set(all.flatMap((s) => Object.keys(s.counts)))].sort();
  for (const r of rules) {
    const n = all.reduce((a, s) => a + (s.counts[r] ?? 0), 0);
    const b = all.reduce((a, s) => a + s.violations.filter((v) => v.rule === r).length, 0);
    out.push(row(`${r} ${RULES[r] ?? ''}`, n.toLocaleString('en-US'), b));
  }
  const L = all.reduce((m, s) => (s.load.supplierPerRun > m.supplierPerRun ? { ...m, supplierPerRun: s.load.supplierPerRun, supplierJob: s.load.supplierJob } : m),
    { supplierPerRun: 0, supplierJob: '', dbPerRun: 0, dbJob: '' });
  const D = all.reduce((m, s) => (s.load.dbPerRun > m.dbPerRun ? { dbPerRun: s.load.dbPerRun, dbJob: s.load.dbJob } : m), { dbPerRun: 0, dbJob: '' });
  out.push('', '## Size and load', '', row('Measure', 'Largest seen', 'Limit'), row('---', '---', '---'),
    row(`Price requests in one job run (${L.supplierJob || 'none'})`, L.supplierPerRun, '200 a minute'),
    row(`Database requests in one job run (${D.dbJob || 'none'})`, D.dbPerRun, 'none set yet'),
    row('W4 largest gap, app minus separate calculation', all.map((s) => 'seed ' + s.seed + ': $' + s.w4Gaps.reduce((m, g) => (Math.abs(g) > Math.abs(m) ? g : m), 0).toFixed(4)).join('; ') || 'none', 'half a cent (+1e-9)'),
    row('W4 largest gap with the calculation rounded to cents first', Math.max(0, ...all.flatMap((s) => s.w4CentGaps.map(Math.abs))).toFixed(6), 'the column is numeric(12,2)'),
    row('Job runs in the season', Math.max(0, ...all.map((s) => s.load.jobRuns)), 'none set yet'));
  const notFired = [...new Set(all.flatMap((s) => s.notFired))].sort();
  const skipped = [...new Set(all.flatMap((s) => Object.keys(s.skipped)))].sort();
  out.push('', '## Not covered by this run', '',
    `- Rules of RUBRIC.md not checked yet: all except ${[...new Set(rules)].join(', ')} (stage 1).`,
    notFired.length ? `- Scheduled jobs this run did not fire (or stopped firing once the draft was over): ${notFired.join(', ')}.` : '',
    skipped.length ? `- Jobs that posted to a function this run does not simulate: ${skipped.join(', ')}.` : '');
  return out.filter((l) => l !== undefined).join('\n') + '\n';
}

export async function writeRun(run: RunInfo): Promise<string> {
  const stamp = new Date(run.startedAtReal).toISOString().slice(0, 16).replace('T', '-').replace(':', '');
  const dir = `${run.root}/${stamp}-${run.kind}`;
  await Deno.mkdir(`${dir}/failures`, { recursive: true });
  await Deno.mkdir(`${dir}/logs`, { recursive: true });
  const md = reportMd(run);
  await Deno.writeTextFile(`${dir}/report.md`, md);
  for (const s of run.seasons) {
    await Deno.writeTextFile(`${dir}/logs/season-${pad(s.seed)}.txt`, s.text.join('\n') + '\n');
    // passed seasons keep the plain log; a failed season keeps the full one too
    if (s.violations.length) await Deno.writeTextFile(`${dir}/logs/season-${pad(s.seed)}.jsonl`, s.jsonl.join('\n') + '\n');
    const seen = new Set<string>();
    for (const v of s.violations) {
      const f = `${dir}/failures/${pad(s.seed)}-${v.rule}${seen.has(v.rule) ? `-${seen.size}` : ''}.md`;
      seen.add(v.rule);
      await Deno.writeTextFile(f, failurePage(run, s, v));
    }
  }
  await Deno.writeTextFile(`${dir}/summary.json`, JSON.stringify({
    kind: run.kind, code: run.code, seconds: run.seconds,
    failed: run.seasons.filter((s) => s.violations.length).length, seasons: run.seasons.map((s) => ({
      seed: s.seed, scenario: s.scenario, hours: s.hours, counts: s.counts, violations: s.violations, load: s.load, notes: s.notes, seconds: s.seconds,
    })),
  }, null, 2));
  await Deno.writeTextFile(`${run.root}/LATEST.md`, md);
  const line = `- ${stamp} ${run.kind}: ${run.seasons.some((s) => s.violations.length) ? 'FAILED' : 'passed'} (${run.seasons.length} season${run.seasons.length === 1 ? '' : 's'}) ${stamp}-${run.kind}/report.md`;
  let prev = '';
  try { prev = await Deno.readTextFile(`${run.root}/index.md`); } catch { /* first run */ }
  await Deno.writeTextFile(`${run.root}/index.md`, `# Simulator runs, newest first\n\n${line}\n${prev.replace(/^# .*\n\n/, '')}`);
  return dir;
}

/**
 * The reporter (not a test): plan section 5. One folder per run:
 *
 *   <root>/LATEST.md, <root>/index.md
 *   <root>/<stamp>-<kind>/report.md, summary.json, failures/<seed>-<RULE>.md,
 *                          logs/season-<seed>.txt (plain words), logs/season-<seed>.jsonl (every request and reply)
 *
 * Nothing real goes in a report: names, leagues and prices are all invented, the keys the fake ones.
 */
import { KNOWN } from './known_failures.ts';
import { pt } from './simlog.ts';
import type { Answers } from './added_hours.ts';
import { RULES, type Violation } from './rubric_checks.ts';

export interface SeasonResult {
  seed: number;
  scenario: string;
  /** Added to the replay command (which scenario). */
  flags?: string;
  /** What the made-up supplier answered on the 23-hour day where nobody has measured the real one. */
  answers?: Answers;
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
  /** Jobs played that J1 and J2 did not judge, and why. */
  notJudged?: Record<string, string>;
  /** Jobs J1 and J2 did judge in this season, and how many of their runs really left work undone. */
  judged?: string[];
  leftUndone?: number;
  /** Job name -> times fired. */
  fired?: Record<string, number>;
  /** Bot action kind -> how many went through and how many were refused. */
  actions?: Record<string, { ok: number; refused: number }>;
  /** W4: signed gaps (app minus the separate calculation), one per manager-week. */
  w4Gaps: number[];
  w4CentGaps: number[];
}

export interface RunInfo { kind: string; code: string; startedAtReal: number; seconds: number; seasons: SeasonResult[]; root: string; replayPrefix: string;
  /** A run put together from parts (nightly.ts): each one's name and playing time, and what is wrong with the whole. */
  parts?: Array<{ name: string; seconds: number; seasons: number }>; problems?: string[] }

const ids = (letter: string, n: number) => Array.from({ length: n }, (_, i) => `${letter}${i + 1}`);
/** Every rule id of docs/testing/RUBRIC.md (rubric_ids.test.ts holds this list to the file). */
export const RUBRIC_IDS = [...ids('D', 10), ...ids('O', 8), ...ids('C', 12), ...ids('W', 10), ...ids('S', 5), ...ids('J', 6), ...ids('P', 4)];
const pad = (n: number, w = 4) => String(n).padStart(w, '0');
const row = (...c: (string | number)[]) => `| ${c.join(' | ')} |`;

/** What of the made-up supplier's night was measured on the real one, and what nobody has: the app is shown to keep its rules against this supplier, no more. */
function supplierLines(answers: Answers[]): string[] {
  const either = (other: Answers, usual: string, instead: string) => answers.includes(other) ? (answers.length > 1 ? `${usual} in some of these seasons, and ${instead} in the others` : instead) : usual;
  return [
    '- Measured on the real supplier (free plan): overnight quotes from 8:00 PM to 4:00 AM, then one last wide quote that stays all day; how old and how wide a busy and a rare stock\'s quote is; history that is refused until it is 15 minutes old; the one-exchange feed silent from 4:00 PM to 8:00 AM.',
    `- Assumed: ${either('no-night-history', 'the history holds the trades made from 8:00 PM to 4:00 AM', 'the history holds no trade made from 8:00 PM to 4:00 AM')}; ${either('small-quotes', 'a busy stock\'s overnight quote is for 40 shares or more on each side', 'every overnight quote is for one to four shares a side')}; quotes that are fresh from 9:00 PM on; what one request for many overnight quotes answers; the one-exchange feed silent from 8:00 to 9:30 AM; 5:00 PM as the close on a half day. The real supplier was looked at for the first three on one night (2026-12-28, 9:00 to 9:05 PM): it held those trades, its busy stocks showed 40 shares or more on each side, and they were fresh from the start.`,
    '- Invented: how many stocks trade at night, and how much. How many claims or starting prices had to wait here says nothing about how many will.',
  ];
}

export function failurePage(run: RunInfo, s: SeasonResult, v: Violation): string {
  const where = [v.league && `league ${v.league}`, v.week && `week ${v.week}`, v.user && `manager ${v.user}`].filter(Boolean).join(', ');
  return [
    `# ${v.rule}: ${RULES[v.rule] ?? ''}`, '',
    `**What broke:** ${v.what}`, '',
    where ? `**Where:** ${where}${v.at ? ` (sim time ${pt(v.at)})` : ''}` : '', '',
    `**The rule expected:** ${v.expected}`, `**What was found:** ${v.found}`, '',
    '## The steps just before it', '',
    ...(v.before ?? s.steps.slice(-12)).map((l) => `- ${l}`), '',
    '## Replay', '', '```', `${run.replayPrefix} --seed ${s.seed}${s.flags ?? ''}`, '```', '',
    `Logs: logs/season-${pad(s.seed)}.txt and logs/season-${pad(s.seed)}.jsonl`,
  ].join('\n');
}

const took = (s: number) => (s < 90 ? `${Math.max(1, Math.round(s))} second${Math.round(s) === 1 ? '' : 's'}` : `${Math.floor(Math.round(s) / 60)} min ${Math.round(s) % 60} s`);

export function reportMd(run: RunInfo): string {
  const failed = run.seasons.filter((s) => s.violations.length);
  const all = run.seasons;
  const problems = run.problems ?? [];
  const head = problems.length
    ? `FAILED: this run is not complete.${failed.length ? ` ${failed.length} of the ${all.length} seasons it has broke a rule.` : ''}`
    : failed.length
    ? `FAILED: ${failed.length} of ${all.length} season${all.length === 1 ? '' : 's'} broke a rule.`
    : `PASSED: ${all.length} of ${all.length} season${all.length === 1 ? '' : 's'}, no rule broken.`;
  const hours = [...new Set(all.map((s) => s.hours))].join(' and ');
  // the 23-hour day has failures that are known and not fixed yet: they stay failures, and what is new is said first
  const known = failed.flatMap((s) => s.violations.filter((v) => v.known).map((v) => ({ s, v })));
  const fresh = failed.reduce((n, s) => n + s.violations.filter((v) => !v.known).length, 0);
  const out: string[] = [
    `# Simulator run: ${run.kind}, ${pt(run.startedAtReal)}`,
    known.length ? `${head} ${fresh ? `NEW: ${fresh} failure${fresh === 1 ? '' : 's'} not on the known list.` : 'Nothing new: every failure is on the known list.'}` : head,
    `Code: ${run.code}. Hours: ${hours}. Took ${Math.max(1, Math.round(run.seconds))} second${Math.round(run.seconds) === 1 ? '' : 's'}.`, '',
  ];
  const long = all.filter((s) => /23-hour/.test(s.hours));
  if (long.length) out.push('## The made-up price supplier on the 23-hour day', '', ...supplierLines([...new Set(long.map((s) => s.answers ?? 'usual'))]), '');
  if (problems.length) out.push('## Why this run is not complete', '', ...problems.map((p) => `- ${p}`), '');
  if (run.parts?.length) out.push('## Played side by side', '', row('Part', 'Seasons', 'Playing time'), row('---', '---', '---'), ...run.parts.map((p) => row(p.name, p.seasons, took(p.seconds))), '');
  if (known.length) {
    out.push('## Known, not fixed yet', '', row('Failure', 'Rule', 'Times', 'Seasons'), row('---', '---', '---', '---'));
    for (const k of KNOWN) for (const rule of [...new Set(known.filter((x) => x.v.known === k.id).map((x) => x.v.rule))].sort()) {
      const mine = known.filter((x) => x.v.known === k.id && x.v.rule === rule);
      out.push(row(k.name, rule, mine.length, [...new Set(mine.map((x) => pad(x.s.seed)))].join(', ')));
    }
    out.push('');
  }
  if (failed.length) {
    out.push('## What failed', '');
    let i = 1;
    for (const s of failed) {
      for (const v of [...s.violations].sort((a, b) => Number(!!a.known) - Number(!!b.known))) {
        out.push(`${i++}. ${known.length ? (v.known ? 'Known. ' : 'NEW. ') : ''}${v.what} (rule ${v.rule})`,
          `   Season ${pad(s.seed)} (${s.scenario}), ${s.hours} hours.${v.week ? ` Week ${v.week}.` : ''}`,
          `   Expected: ${v.expected}. Found: ${v.found}.`,
          `   Replay: ${run.replayPrefix} --seed ${s.seed}${s.flags ?? ''}`,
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
  const skipped = [...new Set(all.flatMap((s) => Object.keys(s.skipped)))].sort();
  const fired = new Map<string, number>(), acts = new Map<string, { ok: number; refused: number }>();
  for (const s of all) {
    for (const [k, n] of Object.entries(s.fired ?? {})) fired.set(k, (fired.get(k) ?? 0) + n);
    for (const [k, n] of Object.entries(s.actions ?? {})) {
      const e = acts.get(k) ?? { ok: 0, refused: 0 };
      acts.set(k, { ok: e.ok + n.ok, refused: e.refused + n.refused });
    }
  }
  if (acts.size) {
    out.push('', '## What the managers did', '', row('Action', 'Went through', 'Refused'), row('---', '---', '---'));
    for (const [k, e] of [...acts].sort()) out.push(row(k, e.ok, e.refused));
  }
  if (fired.size) {
    out.push('', '## Jobs fired', '', row('Job', 'Times'), row('---', '---'));
    for (const [k, n] of [...fired].sort()) out.push(row(k, n.toLocaleString('en-US')));
  }
  // a job that fired in some of the seasons is not one the run did not fire: each is named for what it is
  const left = [...new Set(all.flatMap((s) => s.notFired))].sort();
  const never = left.filter((j) => !fired.get(j)), partly = left.filter((j) => fired.get(j));
  // every rule of RUBRIC.md that was looked at zero times is named: never shown as passed
  const checked = new Set(all.flatMap((s) => Object.entries(s.counts).filter(([, n]) => n > 0).map(([k]) => k)));
  const notes = all.flatMap((s) => s.notes.map((n) => `- Season ${pad(s.seed)}: ${n}`));
  // a job one season judged is not one the run did not judge
  const judged = new Set(all.flatMap((s) => s.judged ?? []));
  const unjudged = Object.entries(Object.assign({}, ...all.map((s) => s.notJudged ?? {})) as Record<string, string>).filter(([j]) => !judged.has(j)).sort();
  const undone = all.reduce((n, s) => n + (s.leftUndone ?? 0), 0);
  const missing = RUBRIC_IDS.filter((id) => !checked.has(id));
  out.push('', '## Not covered by this run', '',
    missing.length ? `- ${missing.length} of the ${RUBRIC_IDS.length} rules of RUBRIC.md were not checked: ${missing.join(', ')}.` : `- Every one of the ${RUBRIC_IDS.length} rules of RUBRIC.md was checked at least once. What these seasons never tried is not covered by that.`,
    ...notes,
    unjudged.length ? `- Jobs J1 and J2 did not judge: ${unjudged.map(([j, why]) => `${j} (${why})`).join('; ')}.` : '',
    checked.has('J2') ? `- ${undone || 'None'} of the job runs J2 judged left work undone${undone ? '' : ', so it was not put to the test'}.` : '',
    never.length ? `- Scheduled jobs this run never fired: ${never.join(', ')}.` : '',
    partly.length ? `- Scheduled jobs fired in part of this run only (some seasons leave them out, or stop them once the draft is over): ${partly.join(', ')}.` : '',
    skipped.length ? `- Jobs that posted to a function this run does not simulate: ${skipped.join(', ')}.` : '');
  return out.filter((l) => l !== undefined).join('\n') + '\n';
}

/** index.md's name for a run, from what it played and where (the dashboard's names). */
function testName(run: RunInfo, onGitHub: boolean): string {
  if (onGitHub && run.kind === 'nightly') return 'Simulator: nightly';
  if (run.seasons.some((s) => s.scenario.includes('whole season'))) return 'Simulator: full season';
  return run.kind === 'nightly' ? 'Simulator: nightly' : 'Simulator: one week';
}

/**
 * One run's line in index.md. THE ONE FORMAT: the Test Lead's tool rebuilds the same list from the run
 * folders (local/test-reports/.tools/rebuild_index.py), so a change here is a change there too;
 * report.test.ts pins the exact line. `githubRun` is the workflow run's id, or undefined on a Mac.
 */
export function indexLine(run: RunInfo, folder: string, githubRun?: string): string {
  const t = new Date(run.startedAtReal);
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(t);
  const time = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour: 'numeric', minute: '2-digit' }).format(t).replace(/\s/g, ' ');
  const name = testName(run, githubRun !== undefined);
  const n = run.seasons.length, failed = run.seasons.filter((s) => s.violations.length).length;
  const rules = RUBRIC_IDS.filter((id) => run.seasons.some((s) => (s.counts[id] ?? 0) > 0)).length;
  const where = githubRun !== undefined ? `on GitHub, ${run.code}, run ${githubRun}`
    : `on this Mac${name === 'Simulator: one week' ? '' : ', on request'} (${run.code})`;
  return `- ${day} ${time} PT · ${name} · ${run.problems?.length ? 'FAILED (not complete)' : failed ? `FAILED (${failed} of ${n} seasons broke a rule)` : 'passed'} · ${n} season${n === 1 ? '' : 's'}, ${rules} of ${RUBRIC_IDS.length} rules · ${where} · ${folder}/report.md`;
}

export async function writeRun(run: RunInfo): Promise<string> {
  const minute = new Date(run.startedAtReal).toISOString().slice(0, 16).replace('T', '-').replace(':', '');
  const root = run.root.replace(/\/+$/, '');
  // a folder that is already there is another run's report: take the next free name
  let stamp = minute;
  for (let n = 2; await Deno.stat(`${root}/${stamp}-${run.kind}`).then(() => true, () => false); n++) stamp = `${minute}-${n}`;
  const dir = `${root}/${stamp}-${run.kind}`;
  await Deno.mkdir(`${dir}/failures`, { recursive: true });
  await Deno.mkdir(`${dir}/logs`, { recursive: true });
  const md = reportMd(run);
  await Deno.writeTextFile(`${dir}/report.md`, md);
  for (const s of run.seasons) {
    await Deno.writeTextFile(`${dir}/logs/season-${pad(s.seed)}.txt`, s.text.join('\n') + '\n');
    // every season keeps both: the plain log and the full request/reply trace (the report names both)
    await Deno.writeTextFile(`${dir}/logs/season-${pad(s.seed)}.jsonl`, s.jsonl.join('\n') + '\n');
    const seen = new Set<string>();
    for (const v of s.violations) {
      const f = `${dir}/failures/${pad(s.seed)}-${v.rule}${seen.has(v.rule) ? `-${seen.size}` : ''}.md`;
      seen.add(v.rule);
      await Deno.writeTextFile(f, failurePage(run, s, v));
    }
  }
  await Deno.writeTextFile(`${dir}/summary.json`, JSON.stringify({
    kind: run.kind, code: run.code, seconds: run.seconds, parts: run.parts, problems: run.problems,
    failed: run.seasons.filter((s) => s.violations.length).length, seasons: run.seasons.map((s) => ({
      seed: s.seed, scenario: s.scenario, hours: s.hours, counts: s.counts, violations: s.violations, load: s.load, notes: s.notes, seconds: s.seconds,
    })),
  }, null, 2));
  await Deno.writeTextFile(`${root}/LATEST.md`, md);
  const line = indexLine(run, `${stamp}-${run.kind}`, Deno.env.get('GITHUB_RUN_ID'));
  let prev = '';
  try { prev = await Deno.readTextFile(`${root}/index.md`); } catch { /* first run */ }
  await Deno.writeTextFile(`${root}/index.md`, `# Simulator runs, newest first\n\n${line}\n${prev.replace(/^# .*\n\n/, '')}`);
  return dir;
}

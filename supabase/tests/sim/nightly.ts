/**
 * The nightly run (not a test): what it plays, in three parts that GitHub plays side by side, and how they are put
 * together again (.github/workflows/simulator-nightly.yml, docs/plans/2026-12-21-league-simulator-and-rubric.md, section 6).
 *
 * Each part hands over a file, not a verdict. `putTogether` trusts none of them: a part that is missing, empty or from
 * another commit, a planned season nobody played, and a rule nobody checked are each a problem, and a problem fails the run.
 */
import type { SeasonResult } from './report.ts';
import type { Scenario } from './run_season.ts';

/** `hours`: those the season starts on; today's when nothing is said. */
export interface Play { seed: number; scenario: Scenario; hours?: 'extended' }
const of = (scenario: Scenario, ...seeds: number[]): Play[] => seeds.map((seed) => ({ seed, scenario }));
const longer = (scenario: Scenario, ...seeds: number[]): Play[] => seeds.map((seed) => ({ seed, scenario, hours: 'extended' }));

/**
 * `seasons`: four whole seasons (six managers, five weeks and playoffs, every bot action).
 * `rest`: four weeks of trading and four of claims (an equal-stakes, a budget and a price-tier league each), two plays of the
 * scoring scenario (two seasons with byes and level weeks each), two of the draft scenario (six drafts each), who can do what
 * in one league, one season where something breaks every week, two weeks of claims that wait for a price, and one
 * such week while the price supplier fails.
 * `longer`: the 23-hour day, small on purpose. A week of claims that wait, the minutes around 8:00 and 9:00 PM, the nights on
 * which something fails, a season where something breaks every week, drafts, a week of trading, the scoring scenario, and three
 * seasons in which the hours change (those start on today's). No whole `season` on that day: GitHub has needed over five times
 * a laptop's time for one, which alone would come close to the job's limit. The longest are first, so that none is left for last.
 */
export const PARTS = {
  seasons: of('season', 1, 2, 3, 4),
  rest: [...of('trading', 5, 6, 7, 8), ...of('claims', 9, 10, 11, 12), ...of('scoring', 13, 14), ...of('draft', 15, 16), ...of('access', 17), ...of('faults', 18), ...of('waits', 19, 20), ...of('outage', 21)],
  longer: [...longer('waits', 24), ...longer('evening', 51), ...of('switch-playoffs', 32), ...of('switch', 31), ...longer('faults', 27), ...longer('night', 41), ...of('switch-caught', 33),
    ...longer('draft', 22), ...longer('scoring', 26), ...longer('trading', 25)],
};
export type PartName = keyof typeof PARTS;
export const PART_NAMES = Object.keys(PARTS) as PartName[];
export const TITLES: Record<PartName, string> = { seasons: 'the whole seasons', rest: 'everything else', longer: 'the 23-hour day' };
/** The hours in force are today's: a rule that only the 23-hour day checks is not checked. */
const TODAY: PartName[] = ['seasons', 'rest'];
export const partFile = (name: PartName) => `part-${name}.json`;
/**
 * The log of every request is large on the 23-hour day (one season's: 168 MB), and the same seed on the same code plays the same
 * season again. So that part hands it over only for a season that broke a rule; the log in plain words is always there.
 */
export const handOver = (part: PartName, seasons: SeasonResult[]): SeasonResult[] => part !== 'longer' ? seasons
  : seasons.map((s) => s.violations.length ? s : { ...s, jsonl: [JSON.stringify({ note: 'no rule was broken, so the requests are not kept: replay the seed for them' })] });

/** What a playing job hands over. `commit`: the full hash of the code it played. */
export interface Part { part: PartName; commit: string; startedAtReal: number; seconds: number; seasons: SeasonResult[] }

export interface Together { parts: Part[]; seasons: SeasonResult[]; problems: string[] }

const flagsOf = (p: Play) => `${p.scenario === 'week' ? '' : ` --scenario ${p.scenario}`}${p.hours ? ` --hours ${p.hours}` : ''}`;
const named = (seed: number, flags: string) => `season ${seed} (${flags.trim() || '--scenario week'})`;

/** The files as they arrived (null: there was none), the commit the report is for, and every rule id of RUBRIC.md. */
export function putTogether(files: Record<PartName, string | null>, commit: string, rules: string[]): Together {
  const problems: string[] = [], parts: Part[] = [];
  for (const name of PART_NAMES) {
    const text = files[name], what = `The results of ${TITLES[name]}`;
    if (text === null) { problems.push(`${what} are missing: that job handed over none.`); continue; }
    let part: Part;
    try { part = JSON.parse(text); } catch { problems.push(`${what} cannot be read: the file is ${text.trim() ? 'cut short' : 'empty'}.`); continue; }
    if (part?.part !== name || !Array.isArray(part.seasons) || !part.seasons.length) { problems.push(`${what} hold no seasons.`); continue; }
    if (!commit || part.commit !== commit) { problems.push(`${what} are from other code: ${part.commit || 'no commit'}, not ${commit || 'known'}.`); continue; }
    parts.push(part);
  }
  const seasons = parts.flatMap((p) => p.seasons);
  const played = new Map<string, number>();
  for (const s of seasons) { const k = named(s.seed, s.flags ?? ''); played.set(k, (played.get(k) ?? 0) + 1); }
  const planned = PART_NAMES.flatMap((n) => PARTS[n]).map((p) => named(p.seed, flagsOf(p)));
  const absent = planned.filter((k) => !played.has(k));
  if (absent.length) problems.push(`${absent.length} of the ${planned.length} planned seasons were not played: ${absent.join(', ')}.`);
  for (const [k, n] of played) {
    if (n > 1) problems.push(`${k} was played ${n} times.`);
    if (!planned.includes(k)) problems.push(`${k} was played and is not planned.`);
  }
  if (!rules.length) problems.push('No rules could be read from RUBRIC.md.');
  const today = parts.filter((p) => TODAY.includes(p.part)).flatMap((p) => p.seasons);
  const unchecked = rules.filter((id) => !today.some((s) => (s.counts?.[id] ?? 0) > 0));
  if (unchecked.length) problems.push(`${unchecked.length} of the ${rules.length} rules were checked in no season on today's hours: ${unchecked.join(', ')}.`);
  return { parts, seasons, problems };
}

/** Every rule id in the rubric itself, not in anything the simulator says about it. */
export const rulesIn = (rubric: string): string[] => [...rubric.matchAll(/^\|\s*([A-Z]\d+)\s*\|/gm)].map((m) => m[1]);

/**
 * A season is over: name what it broke, and only then keep it. Writing it down can still fail (a trace too long for one string), and a
 * run must never end without saying why.
 */
export async function nameThenKeep(s: SeasonResult, print: (line: string) => void, keep: (s: SeasonResult) => void | Promise<void>) {
  for (const v of s.violations) print(`season ${s.seed}: ${v.rule} ${v.what} Expected: ${v.expected}. Found: ${v.found}.`);
  await keep(s);
}

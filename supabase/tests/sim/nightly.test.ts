/** The nightly run's three parts: put together again, nothing that is missing may read as "nothing wrong". */
import { assertEquals, assertRejects } from 'jsr:@std/assert';
import { handOver, nameThenKeep, type Part, PART_NAMES, type PartName, PARTS, putTogether, rulesIn } from './nightly.ts';
import { reportMd, RUBRIC_IDS, type SeasonResult } from './report.ts';

const COMMIT = 'a'.repeat(40);
/** Every season checks every rule but W3, which only the whole seasons and those on the 23-hour day check, and P1, which only season 17 checks. */
const season = (seed: number, scenario: string, hours?: string): SeasonResult => ({
  seed, scenario, flags: ` --scenario ${scenario}${hours ? ` --hours ${hours}` : ''}`, hours: "today's", violations: [], steps: [], text: [], jsonl: [], notFired: [], skipped: {}, seconds: 1, notes: [], w4Gaps: [], w4CentGaps: [],
  counts: Object.fromEntries(RUBRIC_IDS.map((id) => [id, (id === 'W3' && scenario !== 'season' && !hours) || (id === 'P1' && seed !== 17) ? 0 : 1])),
  load: { supplierPerRun: 0, supplierJob: '', dbPerRun: 0, dbJob: '', jobRuns: 0 },
});
const parts = () => Object.fromEntries(PART_NAMES.map((name) => [name, { part: name, commit: COMMIT, startedAtReal: 0, seconds: 60, seasons: PARTS[name].map((p) => season(p.seed, p.scenario, p.hours)) }])) as Record<PartName, Part>;
const texts = (p: Record<PartName, Part>) => Object.fromEntries(PART_NAMES.map((n) => [n, JSON.stringify(p[n])])) as Record<PartName, string>;
function problems(change: (p: Record<PartName, Part>) => void = () => {}, files: Partial<Record<PartName, string | null>> = {}, rules: string[] = [...RUBRIC_IDS]) {
  const p = parts();
  change(p);
  return putTogether({ ...texts(p), ...files }, COMMIT, rules).problems;
}
const lost = (n: number, which: string) => `${n} of the 31 planned seasons were not played: ${which}.`;

Deno.test('nightly: thirty-one seasons are planned, no seed twice, seven of them on the 23-hour day from the start', () => {
  const seeds = PART_NAMES.flatMap((n) => PARTS[n]).map((p) => p.seed);
  assertEquals([seeds.length, new Set(seeds).size], [31, 31]);
  assertEquals(PART_NAMES.map((n) => PARTS[n].filter((p) => p.hours).length), [0, 0, 7]);
});
Deno.test('nightly: three whole parts have no problem, and every season is in the run once', () => {
  assertEquals(problems(), []);
  const p = parts();
  assertEquals(putTogether(texts(p), COMMIT, [...RUBRIC_IDS]).seasons.length, 31);
});
Deno.test("nightly: a rule checked in no season on today's hours is named, checked on the 23-hour day or not; once on today's is enough", () => {
  assertEquals(problems((p) => { for (const s of p.seasons.seasons) s.counts.W3 = 0; }), [`1 of the ${RUBRIC_IDS.length} rules were checked in no season on today's hours: W3.`]);
  assertEquals(problems((p) => { for (const s of p.rest.seasons) delete s.counts.P1; }), [`1 of the ${RUBRIC_IDS.length} rules were checked in no season on today's hours: P1.`]);
  // a rule the seasons have never heard of is still a rule
  assertEquals(problems(undefined, {}, [...RUBRIC_IDS, 'D99']), [`1 of the ${RUBRIC_IDS.length + 1} rules were checked in no season on today's hours: D99.`]);
  assertEquals(problems(undefined, {}, []), ['No rules could be read from RUBRIC.md.']);
});
Deno.test('nightly: a part that is missing, empty, cut short, without seasons or from other code is a problem', () => {
  const first = (files: Partial<Record<PartName, string | null>>) => problems(undefined, files)[0];
  assertEquals(first({ rest: null }), 'The results of everything else are missing: that job handed over none.');
  assertEquals(first({ rest: '' }), 'The results of everything else cannot be read: the file is empty.');
  assertEquals(first({ seasons: JSON.stringify(parts().seasons).slice(0, -9) }), 'The results of the whole seasons cannot be read: the file is cut short.');
  assertEquals(['null', '{}', JSON.stringify({ ...parts().seasons, seasons: [] }), JSON.stringify(parts().rest)].map((seasons) => first({ seasons })), Array(4).fill('The results of the whole seasons hold no seasons.'));
  assertEquals(problems((p) => { p.seasons.commit = 'b'.repeat(40); }), [`The results of the whole seasons are from other code: ${'b'.repeat(40)}, not ${COMMIT}.`,
    lost(4, [1, 2, 3, 4].map((n) => `season ${n} (--scenario season)`).join(', ')), `1 of the ${RUBRIC_IDS.length} rules were checked in no season on today's hours: W3.`]);
  const p = parts();
  for (const n of PART_NAMES) p[n].commit = '';
  assertEquals(putTogether(texts(p), '', [...RUBRIC_IDS]).parts, []); // no commit is not the same commit
});
Deno.test('nightly: the 23-hour part keeps the requests of a season that broke a rule only; the others keep all', () => {
  const played = PARTS.longer.slice(0, 2).map((p) => ({ ...season(p.seed, p.scenario, p.hours), jsonl: ['a', 'b'] }));
  played[0].violations = [{ rule: 'W1' }] as unknown as SeasonResult['violations'];
  assertEquals(handOver('longer', played).map((s) => [s.jsonl.length, s.jsonl[0] === 'a']), [[2, true], [1, false]]);
  assertEquals(handOver('rest', played).map((s) => s.jsonl.length), [2, 2]);
});

Deno.test('nightly: every planned season is played, once, and as planned', () => {
  assertEquals(problems((p) => { p.rest.seasons.splice(5, 1); }), [lost(1, 'season 10 (--scenario claims)')]);
  assertEquals(problems((p) => { p.rest.seasons.push(season(2, 'season')); }), ['season 2 (--scenario season) was played 2 times.']);
  assertEquals(problems((p) => { p.rest.seasons[0].flags += ' --hours extended'; }), [lost(1, 'season 5 (--scenario trading)'), 'season 5 (--scenario trading --hours extended) was played and is not planned.']);
});
Deno.test('nightly: a report with a problem never says passed', () => {
  const page = (problems: string[], broke = false) => {
    const seasons = [season(1, 'season')];
    if (broke) seasons[0].violations.push({ rule: 'W1', what: 'x', expected: 'y', found: 'z' });
    return reportMd({ kind: 'nightly', code: 'main @ abc', startedAtReal: 0, seconds: 1360, seasons, root: '', replayPrefix: '', problems, parts: [{ name: 'the whole seasons', seconds: 1360, seasons: 1 }] }).split('\n');
  };
  assertEquals(page([])[1], 'PASSED: 1 of 1 season, no rule broken.');
  assertEquals(page(['x is missing.'])[1], 'FAILED: this run is not complete.');
  assertEquals(page(['x is missing.'], true)[1], 'FAILED: this run is not complete. 1 of the 1 seasons it has broke a rule.');
  assertEquals(page(['x is missing.']).includes('- x is missing.'), true);
  assertEquals(page([]).includes('| the whole seasons | 1 | 22 min 40 s |'), true);
  const none = reportMd({ kind: 'nightly', code: 'main @ abc', startedAtReal: 0, seconds: 0, seasons: [], root: '', replayPrefix: '', problems: ['both are missing.'], parts: [] });
  assertEquals(none.includes('PASSED'), false);
});
Deno.test('nightly: the workflow plays each part in a job of its own, and always writes the report', async () => {
  const at = (f: string) => Deno.readTextFile(new URL(`../../../${f}`, import.meta.url));
  const yml = await at('.github/workflows/simulator-nightly.yml');
  assertEquals([...yml.matchAll(/run\.ts --part (\S+)/g)].map((m) => m[1]).sort(), [...PART_NAMES].sort());
  for (const n of PART_NAMES) assertEquals([yml.includes(`path: local/test-reports/part-${n}.json`), yml.includes(`name: part-${n}\n`)], [true, true]);
  assertEquals(/\n {2}report:\n(?: {4}.*\n)*? {4}needs: \[seasons, rest, longer\]\n {4}if: always\(\)\n/.test(yml), true);
  assertEquals([...yml.matchAll(/^permissions:\n((?: {2}.*\n)+)/gm)].map((m) => m[1]), ['  contents: read\n']);
  assertEquals(rulesIn(await at('docs/testing/RUBRIC.md')).sort(), [...RUBRIC_IDS].sort());
});

Deno.test('what a season broke is named before it is kept, so also when keeping it fails', async () => {
  const said: string[] = [], broken = { ...season(7, 'week'), violations: [{ rule: 'W3', what: 'late.', expected: 'Friday', found: 'Monday', at: 0 }, { rule: 'O7', what: 'lost.', expected: 'one', found: 'none', at: 0 }] } as SeasonResult;
  const tooLong = () => { throw new RangeError('Invalid string length'); };
  await assertRejects(() => nameThenKeep(broken, (x) => said.push(x), tooLong), RangeError);
  assertEquals(said, ['season 7: W3 late. Expected: Friday. Found: Monday.', 'season 7: O7 lost. Expected: one. Found: none.']);
  await assertRejects(() => nameThenKeep(season(8, 'week'), (x) => said.push(x), tooLong), RangeError); // nothing broke: the failure itself is still heard
  assertEquals(said.length, 2);
});

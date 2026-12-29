/** index.md's one line format, exactly as local/test-reports/.tools/rebuild_index.py writes it. */
import { assertEquals } from 'jsr:@std/assert';
import { indexLine, reportMd, RUBRIC_IDS, type RunInfo, type SeasonResult } from './report.ts';

// S2 is there with nothing examined: a rule counts as checked only once something was
const season = (scenario: string, broke = false) => ({
  seed: 1, scenario, counts: { W1: 1, W4: 2, S2: 0, ACT: 9, GATE: 3 }, violations: broke ? [{ rule: 'W1', what: 'x', expected: 'x', found: 'x' }] : [],
} as unknown as SeasonResult);
const run = (kind: string, seasons: SeasonResult[]): RunInfo => ({ kind, code: 'main @ abc1234', startedAtReal: Date.parse('2026-12-23T03:57:12Z'), seconds: 1, seasons, root: '', replayPrefix: '' });
const WEEK = 'one league, one scored week', WHOLE = 'a whole season to a champion';

const N = RUBRIC_IDS.length;
import { SimLog } from './simlog.ts';

Deno.test('index.md: one line per run, in one format', () => {
  assertEquals(indexLine(run('verify', [season(WHOLE), season(WHOLE, true)]), '2026-12-23-0357-verify'),
    `- 2026-12-22 7:57 PM PT · Simulator: full season · FAILED (1 of 2 seasons broke a rule) · 2 seasons, 2 of ${N} rules · on this Mac, on request (main @ abc1234) · 2026-12-23-0357-verify/report.md`);
  assertEquals(indexLine(run('smoke', [season(WEEK)]), 'f'),
    `- 2026-12-22 7:57 PM PT · Simulator: one week · passed · 1 season, 2 of ${N} rules · on this Mac (main @ abc1234) · f/report.md`);
  assertEquals(indexLine(run('nightly', [season(WHOLE)]), 'f', '51123218774'),
    `- 2026-12-22 7:57 PM PT · Simulator: nightly · passed · 1 season, 2 of ${N} rules · on GitHub, main @ abc1234, run 51123218774 · f/report.md`);
});

Deno.test('a job one season fires and another leaves out is not listed as never fired', () => {
  const s = (notFired: string[], fired: Record<string, number>) => ({
    ...season(WEEK), notFired, fired, skipped: {}, notes: [], w4Gaps: [], w4CentGaps: [], load: { supplierPerRun: 0, supplierJob: '', dbPerRun: 0, dbJob: '', jobRuns: 0 },
  } as unknown as SeasonResult);
  const page = reportMd(run('verify', [s(['claims_run', 'rank'], { sweep: 2 }), s(['rank'], { sweep: 2, claims_run: 5 })]));
  assertEquals(page.split('\n').filter((l) => l.startsWith('- Scheduled jobs')), [
    '- Scheduled jobs this run never fired: rank.',
    '- Scheduled jobs fired in part of this run only (some seasons leave them out, or stop them once the draft is over): claims_run.',
  ]);
});
Deno.test('a run on the 23-hour day says what of its supplier was measured and what was assumed', () => {
  const s = (over: Partial<SeasonResult>) => ({ ...season(WEEK), notFired: [], fired: {}, skipped: {}, notes: [], w4Gaps: [], w4CentGaps: [], load: { supplierPerRun: 0, supplierJob: '', dbPerRun: 0, dbJob: '', jobRuns: 0 }, ...over } as unknown as SeasonResult);
  const said = (...all: SeasonResult[]) => reportMd(run('verify', all)).split('\n').filter((l) => /^- (Measured|Assumed|Invented)/.test(l));
  assertEquals(said(s({ hours: "today's" })), []);
  const [measured, usual, invented] = said(s({ hours: '23-hour', answers: 'usual' }));
  assertEquals([measured.startsWith('- Measured on the real supplier'), invented.startsWith('- Invented: ')], [true, true]);
  assertEquals([usual.includes('the history holds the trades made from'), usual.includes('is for 40 shares or more on each side;')], [true, true]);
  assertEquals(said(s({ hours: '23-hour', answers: 'no-night-history' }))[1].includes('Assumed: the history holds no trade made from 8:00 PM to 4:00 AM;'), true);
  const both = said(s({ hours: '23-hour', answers: 'usual' }), s({ hours: "today's, then 23-hour", answers: 'small-quotes' }))[1];
  assertEquals(both.includes('in some of these seasons, and every overnight quote is for one to four shares a side in the others'), true);
});
Deno.test('a job one season judged is not listed as not judged, and a J2 that saw nothing undone says so', () => {
  const s = (over: Partial<SeasonResult>) => ({
    ...season(WEEK), counts: { J2: 5 }, notFired: [], fired: {}, skipped: {}, notes: [], w4Gaps: [], w4CentGaps: [], load: { supplierPerRun: 0, supplierJob: '', dbPerRun: 0, dbJob: '', jobRuns: 0 }, ...over,
  } as unknown as SeasonResult);
  const said = (...all: SeasonResult[]) => reportMd(run('verify', all)).split('\n').filter((l) => l.includes('J2 '));
  const quiet = s({ notJudged: { heal: 'SQL', sweep: 'by effect' }, judged: ['score'], leftUndone: 0 });
  assertEquals(said(quiet).slice(-2), ['- Jobs J1 and J2 did not judge: heal (SQL); sweep (by effect).', '- None of the job runs J2 judged left work undone, so it was not put to the test.']);
  assertEquals(said(quiet, s({ notJudged: { sweep: 'by effect' }, judged: ['heal', 'score'], leftUndone: 3 })).slice(-2), ['- Jobs J1 and J2 did not judge: sweep (by effect).', '- 3 of the job runs J2 judged left work undone.']);
});
Deno.test('the rules not checked are named, and a run that checked every rule says so without calling it complete', () => {
  const s = (ids: string[]) => ({
    ...season(WEEK), counts: Object.fromEntries(ids.map((id) => [id, 1])), notFired: [], fired: {}, skipped: {}, notes: [], w4Gaps: [], w4CentGaps: [], load: { supplierPerRun: 0, supplierJob: '', dbPerRun: 0, dbJob: '', jobRuns: 0 },
  } as unknown as SeasonResult);
  const line = (ids: string[]) => reportMd(run('verify', [s(ids)])).split('\n').filter((l) => l.includes('rules of RUBRIC.md was') || l.includes('rules of RUBRIC.md were'));
  assertEquals(line(RUBRIC_IDS.slice(1)).at(-1), `- 1 of the ${N} rules of RUBRIC.md were not checked: ${RUBRIC_IDS[0]}.`);
  assertEquals(line([...RUBRIC_IDS]).at(-1), `- Every one of the ${N} rules of RUBRIC.md was checked at least once. What these seasons never tried is not covered by that.`);
});

Deno.test('the log of requests: a season that fills it says from when, and keeps what came before', () => {
  const log = new SimLog('', () => Date.parse('2027-01-04T15:00:00Z'), 300);
  for (let i = 0; i < 50; i++) log.request({ method: 'GET', url: `u${i}`, status: 200 });
  const kept = log.jsonl.map((l) => JSON.parse(l));
  assertEquals([kept[0].url, kept.length < 10, kept.at(-1).note], ['u0', true, 'the log is full: later requests are not in it']);
  assertEquals(log.lines, ['Mon Jan 4, 07:00 PT: the log of requests is full: later ones are not in it']);
});

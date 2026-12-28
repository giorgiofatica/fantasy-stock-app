import { assertEquals } from 'jsr:@std/assert';
import { type JobGame, type JobLeague, JobTape, notJudged, undoneScoring, undoneWeekEnd, undoneWeekStart } from './job_checks.ts';
import { keepsStatus, Rubric } from './rubric_checks.ts';
import type { JobRun } from './scheduler.ts';
import type { World } from './world.ts';
import { AddedHours } from './added_hours.ts';

const at = (s: string) => Date.parse(s);
// week 1 is Monday 4 January 2027 to Sunday, week 2 the next; today's hours, so 14:30Z to 21:00Z
const game = (week: number, x: Partial<JobGame> = {}): JobGame => ({
  week, playoff: false, round: null, t1: 'user-aaaa', t2: 'user-bbbb', scored: false, winner: null,
  start: at('2027-01-04T00:00:00Z') + (week - 1) * 7 * 86_400_000, end: at('2027-01-08T21:00:00Z') + (week - 1) * 7 * 86_400_000, ...x,
});
const league = (x: Partial<JobLeague> = {}): JobLeague => ({ id: 'L', status: 'active', week: 1, playoffTeams: 2, games: [game(1), game(2)], rows: [], trades: [],
  // the standings hold every scored result, unless a test says otherwise
  results: Object.fromEntries(['aaaa', 'bbbb', 'cccc', 'dddd'].map((u) => [`user-${u}`, (x.games ?? []).filter((g) => g.scored && !g.playoff && [g.t1, g.t2].includes(`user-${u}`)).length])), ...x });
const FRIDAY = at('2027-01-08T21:15:00Z'), MONDAY = at('2027-01-04T14:35:00Z');
const bought = [{ t: at('2027-01-03T15:00:00Z'), user: 'user-aaaa', symbol: 'AAA', qty: 1 }, { t: at('2027-01-03T15:01:00Z'), user: 'user-bbbb', symbol: 'BBB', qty: 1 }];
const row = (user: string, symbol: string, x = {}) => ({ user, symbol, week: 1, mid: false, start: 10, close: null, ...x });

Deno.test('J2 scoring: a closed week with one game scored and one refused is work left undone', () => {
  const l = league({ week: 1, games: [game(1, { scored: true }), game(1, { t1: 'user-cccc', t2: 'user-dddd' }), game(2)] });
  assertEquals(undoneScoring(l, FRIDAY), ['week 1: cccc against dddd is not scored']);
  assertEquals(undoneScoring(l, at('2027-01-08T20:00:00Z')), []); // the week has not closed: waiting
});
Deno.test('J2 scoring: a scored game that one manager\'s standings do not hold', () => {
  const l = league({ week: 2, games: [game(1, { scored: true }), game(2)], results: { 'user-aaaa': 0, 'user-bbbb': 1 } });
  assertEquals(undoneScoring(l, FRIDAY), ["aaaa's standings hold 0 of their 1 results"]);
});
Deno.test('J2 scoring: every season step that was due and not taken', () => {
  const done = [game(1, { scored: true }), game(2, { scored: true })];
  assertEquals(undoneScoring(league({ games: [done[0], game(2)] }), FRIDAY), ['the league is still in week 1, which is fully scored']);
  assertEquals(undoneScoring(league({ week: 2, games: done }), FRIDAY), ['the playoffs have not started']);
  assertEquals(undoneScoring(league({ week: 2, playoffTeams: 0, games: done }), FRIDAY), ['the season is not completed']);
  const semi = game(3, { playoff: true, round: 1, scored: true, winner: 'user-aaaa' }), final = game(4, { playoff: true, round: 2, t1: null, t2: null });
  assertEquals(undoneScoring(league({ week: 4, games: [...done, semi, final] }), FRIDAY), ['playoff round 1: the winner aaaa is not in the next round']);
  const played = { ...final, t1: 'user-aaaa', t2: 'user-cccc', scored: true, winner: 'user-aaaa' };
  assertEquals(undoneScoring(league({ week: 4, games: [...done, semi, played] }), FRIDAY), ['the final is scored and the season is not completed']);
  assertEquals(undoneScoring(league({ week: 4, status: 'completed', games: [...done, semi, played] }), FRIDAY), []);
});
Deno.test('J2 on the 23-hour day: a stock may wait for its first trade, and only that long; the close is due 20 minutes after it', () => {
  const g = game(1, { start: at('2027-01-04T02:00:00Z'), end: at('2027-01-09T01:00:00Z') }); // Sunday 9 PM to Friday 8 PM ET
  const l = league({ games: [g], trades: bought, rows: [row('user-aaaa', 'AAA')] });
  const world = (first: number | null) => Object.assign(new AddedHours(1, () => 50, () => true, () => 50), { firstTrade: (_s: string, from: number, to: number) => (first !== null && first >= from && first <= to ? { t: first, p: 50 } : null) });
  const four = at('2027-01-04T09:00:00Z');
  assertEquals(undoneWeekStart(l, at('2027-01-04T14:35:00Z'), () => world(null)), []);
  assertEquals(undoneWeekStart(l, at('2027-01-04T15:05:00Z'), () => world(null)).length, 1); // 9:40 AM and 20 minutes to read it
  assertEquals(undoneWeekStart(l, four + 25 * 60_000, () => world(four)).length, 1); // it traded at 4 AM, and that can be read
  assertEquals(undoneWeekStart(l, four + 10 * 60_000, () => world(four)), []);
  // the supplier leaves it out: nobody can know that it traded, until the wait is over
  const behind = Object.assign(world(four), { leftOut: () => true });
  assertEquals(undoneWeekStart(l, four + 25 * 60_000, () => behind), []);
  assertEquals(undoneWeekStart(l, at('2027-01-04T15:05:00Z'), () => behind).length, 1);
  assertEquals(undoneWeekEnd(l, at('2027-01-09T01:05:00Z'), () => world(null)), []);
  assertEquals(undoneWeekEnd(l, at('2027-01-09T01:25:00Z'), () => world(null)).length, 2);
  // the hours changed over the weekend: the week still holds today's hours' window until a run writes the new one
  const old = league({ games: [game(1, { start: at('2027-01-04T14:30:00Z'), end: at('2027-01-08T21:00:00Z') })], trades: bought, rows: [] });
  assertEquals(undoneWeekStart(old, four + 25 * 60_000, () => world(four)).length, 2);
  assertEquals(undoneWeekEnd(old, at('2027-01-08T21:30:00Z'), () => world(null)), []); // 4:30 PM: its close is at 8:00 PM now
  assertEquals(undoneWeekEnd(old, at('2027-01-09T01:25:00Z'), () => world(null)).length, 2);
  // and a week traded on today's hours is judged on them
  assertEquals(undoneWeekEnd(old, at('2027-01-08T21:30:00Z'), () => undefined).length, 2);
});
Deno.test('J2 week-start: one manager of two without an opening price', () => {
  const l = league({ trades: bought, rows: [row('user-aaaa', 'AAA')] });
  assertEquals(undoneWeekStart(l, MONDAY), ["week 1: bbbb's BBB has no week-start price"]);
  assertEquals(undoneWeekStart(l, at('2027-01-04T14:00:00Z')), []); // before the open
  assertEquals(undoneWeekStart({ ...l, games: [game(1, { scored: true })] }, MONDAY), []);
});
Deno.test('J2 week-end: a stock held at the close needs its price, one sold before it does not', () => {
  const l = league({ trades: bought, rows: [row('user-aaaa', 'AAA', { close: 11 }), row('user-bbbb', 'BBB')] });
  assertEquals(undoneWeekEnd(l, FRIDAY), ["week 1: bbbb's BBB has no closing price"]);
  assertEquals(undoneWeekEnd(l, at('2027-01-08T20:59:00Z')), []);
  assertEquals(undoneWeekEnd({ ...l, trades: [...bought, { t: at('2027-01-06T15:00:00Z'), user: 'user-bbbb', symbol: 'BBB', qty: -1 }] }, FRIDAY), []);
});
Deno.test('J2 and J3 claims: a run that left a claim it had to end is no success, and a second one is a fault of its own', async () => {
  const day = '2027-01-05', t = (m: number) => at(`${day}T14:${m}:00Z`), item = "aaaa's claim for CCC, due 2027-01-05, is still waiting";
  let status = 'success';
  const play = async (undone: number[], runs = [40, 41, 42]) => {
    const query = (sql: string) => Promise.resolve({ rows: /cron_job_status/.test(sql) ? [{ status, error_message: 'm' }] : [] });
    const r = new Rubric(), tape = new JobTape({ sqlOwner: { query }, faultOn: () => false, prices: { hours: 'regular' } } as unknown as World, r);
    for (const m of runs) await tape.after({ at: t(m), job: 'claims_run', kind: 'handler', fn: 'claims-run' });
    await tape.claims([{ leagueId: 'L', undone: new Map(undone.map((m) => [t(m), [item]])) }]);
    await tape.finish(t(43));
    return { broke: r.violations.map((v) => v.rule).join(), looked: r.counts.get('J2'), seen: tape.seen.length };
  };
  assertEquals(await play([]), { broke: '', looked: 3, seen: 0 }); // a claim that rightly waits is not in the list
  assertEquals(await play([40]), { broke: 'J2', looked: 3, seen: 1 });
  assertEquals(await play([40, 41]), { broke: 'J2,J2,J3', looked: 3, seen: 2 });
  status = 'failed';
  assertEquals(await play([40]), { broke: '', looked: 3, seen: 1 });
  assertEquals(await play([42]), { broke: 'J3', looked: 3, seen: 1 }); // the last run of the season: nothing repaired it
});
Deno.test('J2 claims: of two runs in one minute, only the one that left work undone is held to its row', async () => {
  const t = at('2027-01-05T14:50:00Z');
  const play = async (undone: number) => {
    let status = 'failed';
    const query = (sql: string) => Promise.resolve({ rows: /cron_job_status/.test(sql) ? [{ status, error_message: 'm' }] : [] });
    const r = new Rubric(), tape = new JobTape({ sqlOwner: { query }, faultOn: () => false, prices: { hours: 'regular' } } as unknown as World, r);
    await tape.after({ no: 7, at: t, job: 'claims_run_check', kind: 'handler', fn: 'claims-run' });
    status = 'success';
    await tape.after({ no: 8, at: t, job: 'claims_run', kind: 'handler', fn: 'claims-run' });
    await tape.claims([{ leagueId: 'L', undone: new Map([[undone, ['a claim is still waiting']]]) }]);
    return r.violations.map((v) => v.rule);
  };
  assertEquals([await play(7), await play(8)], [[], ['J2']]);
});

Deno.test('J3: a week caught by a change of hours is not held to its two firings until they are put back', async () => {
  const g = { week: '1', playoff: 'false', round: null, t1: 'user-aaaa', t2: 'user-bbbb', g1: null, winner: null, a: '2027-01-04T14:30:00Z', b: '2027-01-08T21:00:00Z' };
  const buy = { t: '2027-01-03T15:00:00Z', user_id: 'user-aaaa', symbol: 'AAA', quantity: '1', entry_price: '10' };
  const query = (sql: string) => Promise.resolve({ rows: /cron_job_status/.test(sql) ? [{ status: 'failed', error_message: 'm' }] : /from leagues/.test(sql) ? [{ id: 'L', status: 'active', week: 1, teams: 2 }] : /from matchups/.test(sql) ? [g]
    : /from week_snapshots/.test(sql) ? [{ u: 'user-aaaa', symbol: 'AAA', week: '1', mid: 'false', a: '10', b: null }] : /from drafts/.test(sql) ? [buy] : [] });
  const play = async (from: number, to: number, until = 14) => {
    const r = new Rubric(), t = (h: number) => at('2027-01-08T21:30:00Z') + h * 3_600_000;
    const tape = new JobTape({ sqlOwner: { query }, faultOn: (x: number) => x < t(0) + 1, prices: { hours: 'regular', addedFor: () => undefined, caught: (_s: number, x: number) => x >= t(from) && x < t(to) } } as unknown as World, r);
    for (let h = 0; h <= until; h++) await tape.after({ at: t(h), job: 'close', kind: 'handler', fn: 'snapshot-week-end' });
    assertEquals(tape.seen.length, until + 1, 'every run left the closing price undone');
    return r.violations.filter((v) => v.rule === 'J3').map((v) => (v.at! - t(0)) / 3_600_000);
  };
  assertEquals(await play(0, 0), [2]); // the fault gone: two firings
  assertEquals(await play(1, 10), [11]); // the hours wrong for nine firings, then two of its own
  assertEquals(await play(2, 10), [10]); // the first came before the change
  assertEquals(await play(1, 99), []); // still wrong: W3 calls it a week late
});
Deno.test('J1 and J2: every job played that they do not judge is named, a new one included', () => {
  const run = (job: string, fn?: string): JobRun => ({ at: 0, job, kind: fn ? 'handler' : 'sql', fn });
  const named = notJudged([run('sweep', 'draft-autopick-sweep'), run('purge'), run('score', 'process-week-results'), run('claims', 'claims-run'), run('new_job', 'brand-new')], (fn) => fn !== 'brand-new' && keepsStatus(fn));
  assertEquals(Object.keys(named), ['new_job', 'purge', 'sweep']);
  assertEquals(named.new_job, 'keeps no status row; NOT JUDGED BY ANY RULE');
});
Deno.test('J2: undone work under success fails, and so does a booked retry that never runs', async () => {
  let status = 'success';
  const league1 = { id: 'L', status: 'active', week: 1, teams: 2 };
  const g = { week: '1', playoff: 'false', round: null, t1: 'user-aaaa', t2: 'user-bbbb', g1: null, winner: null, a: '2027-01-04T00:00:00Z', b: '2027-01-08T21:00:00Z' };
  const query = (sql: string) => Promise.resolve({ rows: /cron_job_status/.test(sql) ? [{ status, error_message: 'm' }] : /schedule_in_force/.test(sql) ? [{ s: 'regular' }] : /from leagues/.test(sql) ? [league1] : /from matchups/.test(sql) ? [g] : [] });
  const play = async (...times: string[]) => {
    const r = new Rubric(), tape = new JobTape({ sqlOwner: { query }, faultOn: () => true, prices: { hours: 'regular' } } as unknown as World, r);
    for (const t of times.slice(0, -1)) await tape.after({ at: at(t), job: 'score', kind: 'handler', fn: 'process-week-results' });
    await tape.finish(at(times.at(-1)!));
    return [r.violations.map((v) => v.rule).join(), r.notes.length];
  };
  assertEquals(await play('2027-01-08T21:15:00Z', '2027-01-08T21:16:00Z'), ['J2', 0]);
  status = 'failed';
  assertEquals(await play('2027-01-08T21:15:00Z', '2027-01-08T21:16:00Z'), ['', 0]);
  status = 'retrying';
  assertEquals(await play('2027-01-08T21:15:00Z', '2027-01-20T00:00:00Z'), ['J2', 0]); // nothing ran after it
  assertEquals(await play('2027-01-08T21:15:00Z', '2027-01-15T21:15:00Z', '2027-01-15T21:16:00Z'), ['J2', 1]); // only next week's own run
  assertEquals(await play('2027-01-08T21:15:00Z', '2027-01-08T21:16:00Z'), ['', 1]); // the play stopped: not judged
});

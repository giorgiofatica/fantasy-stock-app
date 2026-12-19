/**
 * Static guard for 20261220000001_weekly_cron_window_firings.sql (trading-hours switch,
 * pull request 3). pg_cron and pg_net cannot run under PGlite, so the jobs' COMMANDS are
 * read from the migration text. Checked PER JOB, never "somewhere in the file": one good
 * block must not cover a bad one (CLAUDE.md, the partial-state family). The schedules are
 * also replayed against the whole migration chain, so a later file cannot silently
 * replace one of these jobs.
 *   deno test --allow-read supabase/tests/weekly_cron_window_firings.test.ts
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { migrationFiles, scheduledJobs } from './cron_jobs.ts';

const FILE = '20261220000001_weekly_cron_window_firings.sql';
const BASE = 'https://haiaaifjcclsvmkfqgmd.supabase.co/functions/v1/';
const APIKEY = "'apikey', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'cron_apikey' LIMIT 1)";

const EXPECTED: Record<string, { schedule: string; fn: string }> = {
  'snapshot-week-start-window': { schedule: '5 1,2 * * 1,2', fn: 'snapshot-week-start' },
  'snapshot-week-end-window': { schedule: '5 0,1 * * 6', fn: 'snapshot-week-end' },
  'process-weekly-matchups-window': { schedule: '25 0,1 * * 6', fn: 'process-week-results' },
};

const count = (s: string, needle: string | RegExp) =>
  typeof needle === 'string' ? s.split(needle).length - 1 : [...s.matchAll(new RegExp(needle, 'g'))].length;

Deno.test('each window firing: its own schedule, ONE post to its own function, the vault apikey, exactly the 180 s timeout', async () => {
  const files = await migrationFiles();
  const mine = files.find((f) => f.name === FILE);
  assert(mine, `${FILE} is not in supabase/migrations/`);
  const jobs = scheduledJobs([mine]);
  assertEquals(jobs.map((j) => j.name).sort(), Object.keys(EXPECTED).sort(), 'exactly the three jobs, each scheduled once');

  for (const job of jobs) {
    const want = EXPECTED[job.name];
    const c = job.command;
    assertEquals(job.schedule, want.schedule, `${job.name}: schedule`);
    assertEquals(count(c, 'net.http_post('), 1, `${job.name}: one post`);
    const urls = [...c.matchAll(/url\s*:=\s*'([^']*)'/g)].map((m) => m[1]);
    assertEquals(urls, [BASE + want.fn], `${job.name}: posts to ${want.fn}`);
    assertEquals([...c.matchAll(/timeout_milliseconds\s*:=\s*(\d+)/g)].map((m) => m[1]), ['180000'], `${job.name}: timeout`);
    assertEquals(count(c, APIKEY), 1, `${job.name}: apikey from vault cron_apikey`);
    assertEquals(count(c, /decrypted_secret\b/), 1, `${job.name}: one secret read`);
    assert(!/X-Retry-Attempt|Authorization|Bearer|eyJ|sb_secret_|sb_publishable_/i.test(c), `${job.name}: no retry header and no key material`);
    assertEquals(count(c, "body := '{}'::jsonb"), 1, `${job.name}: empty body`);
  }
});

Deno.test('the migration\'s own post-check names the same three schedules (it would refuse a drifted job)', async () => {
  const sql = await Deno.readTextFile(new URL(`../migrations/${FILE}`, import.meta.url));
  const values = sql.slice(sql.indexOf('FOR r IN SELECT * FROM (VALUES'));
  const tuples = [...values.matchAll(/\('([^']+)',\s*'([^']+)'\)/g)].map((m) => [m[1], m[2]]);
  assertEquals(Object.fromEntries(tuples), Object.fromEntries(Object.entries(EXPECTED).map(([k, v]) => [k, v.schedule])));
  assert(values.includes("command LIKE '%timeout_milliseconds := 180000%'"), 'the post-check checks the timeout');
});

// 20261231000000 moved all three 20 minutes later (price spec section 7: the week's edge prices are read
// 20 minutes after the instant). Nothing else may replace or drop them; its own guard is
// supabase/tests/price_cron_timing.pglite.test.ts.
const RETIMED_IN = '20261231000000_price_cron_window_timing.sql';
const RETIMED: Record<string, string> = {
  'snapshot-week-start-window': '25 1,2 * * 1,2',
  'snapshot-week-end-window': '25 0,1 * * 6',
  'process-weekly-matchups-window': '45 0,1 * * 6',
};

Deno.test('no later migration replaces or drops a window firing (the live set, replayed over the chain)', async () => {
  const live = scheduledJobs(await migrationFiles()).filter((j) => j.name in EXPECTED);
  assertEquals(live.map((j) => [j.name, j.schedule, j.file]).sort(),
    Object.keys(EXPECTED).map((k) => [k, RETIMED[k], RETIMED_IN]).sort());
});

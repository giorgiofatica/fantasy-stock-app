/**
 * Every exit of the calendar refresh yields a JobRun: an HTTP result AND a terminal
 * outcome. Driven through runJob with a recording writer, so "exactly one terminal
 * write per path" is asserted, not assumed.
 */
import { assertEquals } from 'jsr:@std/assert';
import {
  EXISTING_READ_LIMIT,
  interpretExistingRead,
  runCalendarRefresh,
  type CalendarRunDeps,
  type HttpResult,
} from './run.ts';
import { runJob, type JobStatusWriter } from '../_shared/run-job.ts';

const FROM = '2026-06-09';
const THROUGH = '2027-01-08';

// A plausible calendar: a session on every weekday in the window (what Alpaca returns).
function plausibleRaw(): unknown[] {
  const out: unknown[] = [];
  const end = new Date(THROUGH + 'T00:00:00Z');
  for (let d = new Date(FROM + 'T00:00:00Z'); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue;
    out.push({ date: d.toISOString().split('T')[0], open: '09:30', close: '16:00' });
  }
  return out;
}

function plausibleDates(): string[] {
  return (plausibleRaw() as Array<{ date: string }>).map((r) => r.date);
}

async function drive(deps: Partial<CalendarRunDeps>) {
  const writes: Array<[string, string | undefined, number | undefined]> = [];
  const write: JobStatusWriter = (s, _a, m, w) => { writes.push([s, m, w]); return Promise.resolve(); };
  const full: CalendarRunDeps = {
    fetchCalendar: () => Promise.resolve({ ok: true, raw: plausibleRaw() }),
    applyCalendar: () => Promise.resolve({ error: null }),
    // A settled calendar: every plausible day already stored, coverage == this window.
    readExisting: () => Promise.resolve({
      ok: true, existingDates: plausibleDates(), coverage: { from: FROM, through: THROUGH },
    }),
    ...deps,
  };
  const quiet = console.error; console.error = () => {};
  let http: HttpResult;
  try {
    http = await runJob<HttpResult>({
      attempt: 1, write,
      body: () => runCalendarRefresh(full, FROM, THROUGH),
      onThrow: (e) => Promise.resolve({
        outcome: { status: 'failed', attempt: 1, message: `unhandled: ${e}` },
        response: { status: 500, body: { ok: false, reason: 'unhandled' } },
      }),
    });
  } finally { console.error = quiet; }
  return { http, writes };
}

Deno.test('success: 200, running then ONE success carrying the session count', async () => {
  const { http, writes } = await drive({});
  assertEquals(http.status, 200);
  assertEquals(writes.map((w) => w[0]), ['running', 'success']);
  assertEquals(writes[1][2], (http.body.sessions as number));
  assertEquals(writes[1][2]! > 100, true);
});

Deno.test('Alpaca non-2xx: 502, ONE failed carrying the status, and nothing applied', async () => {
  let applied = 0;
  const { http, writes } = await drive({
    fetchCalendar: () => Promise.resolve({ ok: false, reason: 'alpaca_fetch_failed', status: 401 }),
    applyCalendar: () => { applied++; return Promise.resolve({ error: null }); },
  });
  assertEquals(http.status, 502);
  assertEquals(writes.map((w) => w[0]), ['running', 'failed']);
  assertEquals(writes[1][1], 'alpaca_fetch_failed status=401');
  assertEquals(applied, 0);
});

Deno.test('Alpaca fetch throws/times out: 502, ONE failed alpaca_fetch_error', async () => {
  const { http, writes } = await drive({
    fetchCalendar: () => Promise.resolve({ ok: false, reason: 'alpaca_fetch_error' }),
  });
  assertEquals(http.status, 502);
  assertEquals(writes.map((w) => w[0]), ['running', 'failed']);
  assertEquals(writes[1][1], 'alpaca_fetch_error');
});

Deno.test('an implausible 200 body is rejected by the plan: 502, ONE failed, nothing applied', async () => {
  let applied = 0;
  const { http, writes } = await drive({
    fetchCalendar: () => Promise.resolve({ ok: true, raw: [] }),
    applyCalendar: () => { applied++; return Promise.resolve({ error: null }); },
  });
  assertEquals(http.status, 502);
  assertEquals(writes.map((w) => w[0]), ['running', 'failed']);
  assertEquals(applied, 0);
});

Deno.test('apply_market_calendar returning { error } (a RESOLVED error, #5): 500, ONE failed apply_failed', async () => {
  const { http, writes } = await drive({
    applyCalendar: () => Promise.resolve({ error: { message: 'permission denied' } }),
  });
  assertEquals(http.status, 500);
  assertEquals(writes.map((w) => w[0]), ['running', 'failed']);
  assertEquals(writes[1][1], 'apply_failed');
});

Deno.test('apply_market_calendar THROWING (transport): routed to onThrow, ONE failed, 500', async () => {
  const { http, writes } = await drive({
    applyCalendar: () => Promise.reject(new Error('connection reset')),
  });
  assertEquals(http.status, 500);
  assertEquals(writes.map((w) => w[0]), ['running', 'failed']);
});

// ── Regular-session guard: a refusal fails LOUDLY and leaves the calendar alone ──

function widenedOn(dates: string[]): unknown[] {
  return plausibleRaw().map((r) => {
    const row = r as { date: string; open: string; close: string };
    return dates.includes(row.date) ? { ...row, open: '04:00', close: '20:00' } : row;
  });
}

Deno.test('a 04:00-20:00 day: 502, running then ONE failed naming the day, apply NEVER called', async () => {
  let applied = 0;
  const { http, writes } = await drive({
    fetchCalendar: () => Promise.resolve({ ok: true, raw: widenedOn(['2026-12-07']) }),
    applyCalendar: () => { applied++; return Promise.resolve({ error: null }); },
  });
  assertEquals(http.status, 502);
  assertEquals(http.body.ok, false);
  assertEquals(http.body.reason, 'non_regular_session');
  assertEquals(http.body.refused, [{ date: '2026-12-07', open: '04:00', close: '20:00' }]);
  assertEquals(writes.map((w) => w[0]), ['running', 'failed']);
  assertEquals(writes[1][1], 'non_regular_session days=1 first=2026-12-07 04:00-20:00');
  assertEquals(applied, 0, 'the existing rows and the coverage row are untouched');
});

Deno.test('the refusal is never a success: no success write and no ok:true anywhere', async () => {
  const { http, writes } = await drive({
    fetchCalendar: () => Promise.resolve({ ok: true, raw: widenedOn(['2026-12-07', '2026-12-08']) }),
  });
  assertEquals(writes.some((w) => w[0] === 'success'), false);
  assertEquals(http.body.ok, false);
  assertEquals(http.body.refused_count, 2);
});

Deno.test('the response lists at most 20 refused days but still counts them all', async () => {
  const all = plausibleRaw().map((r) => ({ ...(r as object), open: '04:00', close: '20:00' }));
  const { http, writes } = await drive({ fetchCalendar: () => Promise.resolve({ ok: true, raw: all }) });
  assertEquals((http.body.refused as unknown[]).length, 20);
  assertEquals(http.body.refused_count, all.length);
  assertEquals(writes[1][1]!.startsWith(`non_regular_session days=${all.length} first=`), true);
});

Deno.test('a real early close (13:00) among regular days is still a success', async () => {
  const raw = plausibleRaw().map((r) => {
    const row = r as { date: string; open: string; close: string };
    return row.date === '2026-11-27' ? { ...row, close: '13:00' } : row;
  });
  let sent: unknown[] = [];
  const { http, writes } = await drive({
    fetchCalendar: () => Promise.resolve({ ok: true, raw }),
    applyCalendar: (_f, _t, s) => { sent = s; return Promise.resolve({ error: null }); },
  });
  assertEquals(http.status, 200);
  assertEquals(writes.map((w) => w[0]), ['running', 'success']);
  assertEquals((sent as Array<{ session_date: string; close_et: string }>).find((s) => s.session_date === '2026-11-27')!.close_et, '13:00');
});

Deno.test('runway: while the supplier keeps sending a widened day, the calendar and coverage never advance', async () => {
  // A tiny in-memory stand-in for apply_market_calendar's effect: delete the window,
  // re-insert, move coverage. If a refusal ever reached it, rows or coverage would move.
  const calendar = new Map<string, string>(); // session_date -> "open-close"
  let coverage = { from: '2026-06-09', through: '2027-01-08' };
  for (const r of plausibleRaw() as Array<{ date: string; open: string; close: string }>) calendar.set(r.date, `${r.open}-${r.close}`);
  const before = JSON.stringify([...calendar.entries()]);
  const beforeCoverage = JSON.stringify(coverage);

  const apply: CalendarRunDeps['applyCalendar'] = (f, t, sessions) => {
    for (const d of [...calendar.keys()]) if (d >= f && d <= t) calendar.delete(d);
    for (const s of sessions) calendar.set(s.session_date, `${s.open_et}-${s.close_et}`);
    coverage = { from: f, through: t };
    return Promise.resolve({ error: null });
  };

  // Five consecutive daily runs, all refused (the same window is reused: a refusal
  // never advances coverage, so the next run's window differs only at the far end).
  for (let day = 0; day < 5; day++) {
    const writesBefore = JSON.stringify([...calendar.entries()]);
    const { http, writes } = await drive({
      fetchCalendar: () => Promise.resolve({ ok: true, raw: widenedOn(['2026-12-07']) }),
      applyCalendar: apply,
      readExisting: () => Promise.resolve({ ok: true, existingDates: [...calendar.keys()], coverage }),
    });
    assertEquals(http.status, 502);
    assertEquals(writes.map((w) => w[0]), ['running', 'failed'], `run ${day + 1} reports failed every day`);
    assertEquals(JSON.stringify([...calendar.entries()]), writesBefore);
  }
  assertEquals(JSON.stringify([...calendar.entries()]), before, 'existing rows are byte-unchanged');
  assertEquals(JSON.stringify(coverage), beforeCoverage, 'coverage did not advance');
  assertEquals(calendar.get('2026-12-07'), '09:30-16:00', 'the day was NOT widened and NOT turned into a holiday');
});

// ── No silent holiday: the read, the removals, the gaps, the success note ───────

function raw(dates: string[]): unknown[] {
  return dates.map((date) => ({ date, open: '09:30', close: '16:00' }));
}

Deno.test('the existing-rows read FAILS: 500, ONE failed existing_read_failed, apply never called (never "no existing rows")', async () => {
  let applied = 0;
  const { http, writes } = await drive({
    readExisting: () => Promise.resolve({ ok: false, reason: 'existing_read_failed', cause: 'calendar_error' }),
    applyCalendar: () => { applied++; return Promise.resolve({ error: null }); },
  });
  assertEquals(http.status, 500);
  assertEquals(http.body, { ok: false, reason: 'existing_read_failed', cause: 'calendar_error' });
  assertEquals(writes.map((w) => w[0]), ['running', 'failed']);
  assertEquals(writes[1][1], 'existing_read_failed:calendar_error');
  assertEquals(applied, 0);
});

Deno.test('an existing weekday missing from the response: 502, session_removed naming it, apply never called', async () => {
  let applied = 0;
  const gone = '2026-09-16';
  const { http, writes } = await drive({
    fetchCalendar: () => Promise.resolve({ ok: true, raw: raw(plausibleDates().filter((d) => d !== gone)) }),
    applyCalendar: () => { applied++; return Promise.resolve({ error: null }); },
  });
  assertEquals(http.status, 502);
  assertEquals(http.body.reason, 'session_removed');
  assertEquals(http.body.refused, [{ date: gone }]);
  assertEquals(writes.map((w) => w[0]), ['running', 'failed']);
  assertEquals(writes[1][1], `session_removed days=1 first=${gone}`);
  assertEquals(applied, 0);
});

Deno.test('session_removed past the cap: the response lists 20, the count and the message carry all of them', async () => {
  const keep = plausibleDates().slice(40);
  const { http, writes } = await drive({
    fetchCalendar: () => Promise.resolve({ ok: true, raw: raw(keep) }),
  });
  const removed = plausibleDates().length - keep.length;
  assertEquals((http.body.refused as unknown[]).length, 20);
  assertEquals(http.body.refused_count, removed);
  assertEquals(writes[1][1]!.startsWith(`session_removed days=${removed} first=`), true);
});

Deno.test('two consecutive newly covered closed weekdays: 502, consecutive_gap, apply never called', async () => {
  let applied = 0;
  const dates = plausibleDates();
  const gap = dates.slice(-3, -1); // two consecutive weekdays near the far end
  const { http, writes } = await drive({
    fetchCalendar: () => Promise.resolve({ ok: true, raw: raw(dates.filter((d) => !gap.includes(d))) }),
    readExisting: () => Promise.resolve({
      ok: true, existingDates: dates.filter((d) => d < gap[0]), coverage: { from: FROM, through: gap[0] },
    }),
    applyCalendar: () => { applied++; return Promise.resolve({ error: null }); },
  });
  assertEquals(http.status, 502);
  assertEquals(http.body.reason, 'consecutive_gap');
  assertEquals(writes[1][1], `consecutive_gap days=2 first=${gap[0]} dates=${gap.join(',')}`);
  assertEquals(applied, 0);
});

Deno.test('a Saturday row: 502, weekend_session, apply never called', async () => {
  let applied = 0;
  const { http, writes } = await drive({
    fetchCalendar: () => Promise.resolve({ ok: true, raw: raw([...plausibleDates(), '2026-09-12']) }),
    applyCalendar: () => { applied++; return Promise.resolve({ error: null }); },
  });
  assertEquals(http.status, 502);
  assertEquals(http.body.reason, 'weekend_session');
  assertEquals(writes[1][1], 'weekend_session days=1 first=2026-09-12 09:30-16:00');
  assertEquals(applied, 0);
});

Deno.test('ONE newly covered closed weekday: success, and the success message names it', async () => {
  const dates = plausibleDates();
  const closed = dates[dates.length - 1];
  const { http, writes } = await drive({
    fetchCalendar: () => Promise.resolve({ ok: true, raw: raw(dates.filter((d) => d !== closed)) }),
    readExisting: () => Promise.resolve({
      ok: true,
      existingDates: dates.filter((d) => d < closed),
      coverage: { from: FROM, through: dates[dates.length - 2] },
    }),
  });
  assertEquals(http.status, 200);
  assertEquals(writes.map((w) => w[0]), ['running', 'success']);
  assertEquals(writes[1][1], `sessions ${FROM}..${THROUGH}; closed weekdays added: ${closed}`);
  assertEquals(http.body.closed_weekdays_added, [closed]);
});

Deno.test('with no new closed weekday the success message is unchanged', async () => {
  const { writes } = await drive({});
  assertEquals(writes[1][1], `sessions ${FROM}..${THROUGH}`);
});

Deno.test('the first-ever run (empty set, read OK, no coverage row) succeeds', async () => {
  const { http, writes } = await drive({
    readExisting: () => Promise.resolve({ ok: true, existingDates: [], coverage: null }),
  });
  assertEquals(http.status, 200);
  assertEquals(writes.map((w) => w[0]), ['running', 'success']);
});

Deno.test('the closed-weekday note lists at most 10 dates but says how many more', async () => {
  const dates = plausibleDates();
  const closed = dates.filter((_, i) => i % 2 === 1).slice(0, 14); // alternate days: never two in a row
  const { writes } = await drive({
    fetchCalendar: () => Promise.resolve({ ok: true, raw: raw(dates.filter((d) => !closed.includes(d))) }),
    readExisting: () => Promise.resolve({ ok: true, existingDates: [], coverage: null }),
  });
  assertEquals(writes[1][0], 'success');
  assertEquals(writes[1][1]!.includes('(+4 more)'), true);
});

Deno.test('session_added: a closed weekday returning with a session → 502, named, apply never called', async () => {
  let applied = 0;
  const dates = plausibleDates();
  const closed = dates[30];
  const { http, writes } = await drive({
    // the stored calendar has no row for `closed` (it was a holiday), the supplier now sends one
    readExisting: () => Promise.resolve({
      ok: true, existingDates: dates.filter((d) => d !== closed), coverage: { from: FROM, through: THROUGH },
    }),
    applyCalendar: () => { applied++; return Promise.resolve({ error: null }); },
  });
  assertEquals(http.status, 502);
  assertEquals(http.body.reason, 'session_added');
  assertEquals(http.body.refused, [{ date: closed }]);
  assertEquals(writes[1][1], `session_added days=1 first=${closed}`);
  assertEquals(applied, 0);
});

// ── interpretExistingRead: a SHORT or wrong read is a failure, never a smaller set ───

const COV_ROW = { covered_from: '2026-06-09', covered_through: '2027-01-08' };
const CAL = (n: number) => Array.from({ length: n }, (_, i) => ({ session_date: `2026-07-${String(i % 28 + 1).padStart(2, '0')}` }));
const read = (calData: unknown, count: number | null | undefined, cov: unknown, calError: unknown = null, covError: unknown = null) =>
  interpretExistingRead({ data: calData, error: calError, count }, { data: cov, error: covError });
/** The cause a FAILED read names ('ok' when it did not fail). */
const causeOf = (r: ReturnType<typeof read>) => r.ok ? 'ok' : `${r.reason}:${r.cause}`;

Deno.test('interpretExistingRead: a complete read, with and without a coverage row', () => {
  assertEquals(read(CAL(3), 3, [COV_ROW]), {
    ok: true, existingDates: CAL(3).map((r) => r.session_date), coverage: { from: '2026-06-09', through: '2027-01-08' },
  });
  assertEquals(read([], 0, []), { ok: true, existingDates: [], coverage: null }, 'first-ever run: clean, empty reads');
});

Deno.test('interpretExistingRead: an errored calendar read fails even if it carried data', () => {
  assertEquals(causeOf(read(CAL(3), 3, [COV_ROW], { message: 'boom' })), 'existing_read_failed:calendar_error');
  assertEquals(causeOf(read(null, null, [COV_ROW], { message: 'boom' })), 'existing_read_failed:calendar_error');
});

Deno.test('interpretExistingRead: a coverage read ERROR is a failure, never "first-ever run"', () => {
  assertEquals(causeOf(read(CAL(3), 3, null, null, { message: 'boom' })), 'existing_read_failed:coverage_error');
  assertEquals(causeOf(read([], 0, [], null, { message: 'boom' })), 'existing_read_failed:coverage_error', 'an error beside an empty array is still a failure');
});

Deno.test('interpretExistingRead: stored rows with NO coverage row is refused (not a first-ever run)', () => {
  assertEquals(causeOf(read(CAL(3), 3, [])), 'existing_read_failed:coverage_missing');
});

Deno.test('interpretExistingRead: rows == the explicit limit means CUT OFF → failed', () => {
  assertEquals(causeOf(read(CAL(EXISTING_READ_LIMIT), EXISTING_READ_LIMIT, [COV_ROW])), 'existing_read_failed:calendar_limit');
  assertEquals(read(CAL(EXISTING_READ_LIMIT - 1), EXISTING_READ_LIMIT - 1, [COV_ROW]).ok, true);
});

Deno.test('interpretExistingRead: a count that differs from the rows returned → failed (server max-rows below our limit)', () => {
  assertEquals(causeOf(read(CAL(100), 150, [COV_ROW])), 'existing_read_failed:calendar_count');
  assertEquals(causeOf(read(CAL(150), 100, [COV_ROW])), 'existing_read_failed:calendar_count');
});

Deno.test('interpretExistingRead: a MISSING count → failed (no way to prove the read was complete)', () => {
  assertEquals(causeOf(read(CAL(3), null, [COV_ROW])), 'existing_read_failed:calendar_count');
  assertEquals(causeOf(read(CAL(3), undefined, [COV_ROW])), 'existing_read_failed:calendar_count');
});

Deno.test('interpretExistingRead: a body that is not an array, or a row without a real date → failed', () => {
  assertEquals(causeOf(read({ message: 'x' }, 0, [COV_ROW])), 'existing_read_failed:calendar_shape');
  assertEquals(causeOf(read([{ session_date: 20260701 }], 1, [COV_ROW])), 'existing_read_failed:calendar_row');
  assertEquals(causeOf(read([{ session_date: '2026-7-1' }], 1, [COV_ROW])), 'existing_read_failed:calendar_row');
  assertEquals(causeOf(read([{}], 1, [COV_ROW])), 'existing_read_failed:calendar_row');
});

Deno.test('interpretExistingRead: more than one coverage row, a non-array, or non-date values → failed', () => {
  assertEquals(causeOf(read(CAL(3), 3, [COV_ROW, COV_ROW])), 'existing_read_failed:coverage_rows');
  assertEquals(causeOf(read(CAL(3), 3, { covered_from: '2026-06-09' })), 'existing_read_failed:coverage_rows');
  assertEquals(causeOf(read(CAL(3), 3, [{ covered_from: 20260609, covered_through: '2027-01-08' }])), 'existing_read_failed:coverage_value');
  assertEquals(causeOf(read(CAL(3), 3, [{ covered_from: '2026-06-09' }])), 'existing_read_failed:coverage_value');
  assertEquals(causeOf(read(CAL(3), 3, [{ covered_from: 'soon', covered_through: '2027-01-08' }])), 'existing_read_failed:coverage_value');
  assertEquals(causeOf(read(CAL(3), 3, [{ covered_from: '2026-06-09', covered_through: '2027-1-8' }])), 'existing_read_failed:coverage_value');
});

Deno.test('a refusal names up to 10 dates in the status message and counts the rest', async () => {
  const keep = plausibleDates().slice(40);
  const removed = plausibleDates().slice(0, 40);
  const { writes } = await drive({ fetchCalendar: () => Promise.resolve({ ok: true, raw: raw(keep) }) });
  assertEquals(writes[1][1], `session_removed days=40 first=${removed[0]} dates=${removed.slice(0, 10).join(',')} (+30 more)`);
});

/**
 * Every exit of the calendar refresh yields a JobRun: an HTTP result AND a terminal
 * outcome. Driven through runJob with a recording writer, so "exactly one terminal
 * write per path" is asserted, not assumed.
 */
import { assertEquals } from 'jsr:@std/assert';
import { runCalendarRefresh, type CalendarRunDeps, type HttpResult } from './run.ts';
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

async function drive(deps: Partial<CalendarRunDeps>) {
  const writes: Array<[string, string | undefined, number | undefined]> = [];
  const write: JobStatusWriter = (s, _a, m, w) => { writes.push([s, m, w]); return Promise.resolve(); };
  const full: CalendarRunDeps = {
    fetchCalendar: () => Promise.resolve({ ok: true, raw: plausibleRaw() }),
    applyCalendar: () => Promise.resolve({ error: null }),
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

  // Five consecutive daily runs, each with a window one day further on, all refused.
  for (let day = 0; day < 5; day++) {
    const writesBefore = JSON.stringify([...calendar.entries()]);
    const { http, writes } = await drive({
      fetchCalendar: () => Promise.resolve({ ok: true, raw: widenedOn(['2026-12-07']) }),
      applyCalendar: apply,
    });
    assertEquals(http.status, 502);
    assertEquals(writes.map((w) => w[0]), ['running', 'failed'], `run ${day + 1} reports failed every day`);
    assertEquals(JSON.stringify([...calendar.entries()]), writesBefore);
  }
  assertEquals(JSON.stringify([...calendar.entries()]), before, 'existing rows are byte-unchanged');
  assertEquals(JSON.stringify(coverage), beforeCoverage, 'coverage did not advance');
  assertEquals(calendar.get('2026-12-07'), '09:30-16:00', 'the day was NOT widened and NOT turned into a holiday');
});

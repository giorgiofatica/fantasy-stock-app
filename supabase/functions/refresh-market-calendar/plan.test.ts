/**
 * Unit tests for ./plan.ts. Hermetic: no DB, no Alpaca, no Deno runtime
 * APIs. Run from repo root with
 *   deno test supabase/functions/refresh-market-calendar/plan.test.ts
 */

import { assertEquals } from 'jsr:@std/assert';
import { planCalendarUpdate, type PriorState } from './plan.ts';

const FROM = '2026-10-01';
// The previous run covered exactly this window and stored exactly what is sent:
// nothing is newly covered, removed or added, so the pre-existing tests judge only
// what they always did.
// "Already holds exactly what is being sent": the prior calendar is the rows under test.
function settled(rows: unknown = [], from = FROM, through = THROUGH): PriorState {
  const dates = Array.isArray(rows)
    ? rows.map((r) => (r as { date?: unknown })?.date).filter((d): d is string => typeof d === 'string' && d >= from && d <= through)
    : [];
  return { existingDates: dates, coverage: { from, through } };
}
const THROUGH = '2026-10-30'; // 30-day window; min expected = floor(30/30*15) = 15

function session(date: string, open = '09:30', close = '16:00') {
  return { date, open, close };
}

// A plausible month: ~22 weekdays minus a couple of holidays.
function plausibleMonth(): unknown[] {
  const rows: unknown[] = [];
  const start = new Date('2026-10-01T00:00:00Z');
  for (let i = 0; i < 30; i++) {
    const d = new Date(start);
    d.setUTCDate(start.getUTCDate() + i);
    const dow = d.getUTCDay();
    if (dow === 0 || dow === 6) continue; // weekend
    rows.push(session(d.toISOString().split('T')[0]));
  }
  return rows;
}

Deno.test('planCalendarUpdate: accepts a plausible month', () => {
  const result = planCalendarUpdate(plausibleMonth(), FROM, THROUGH, settled(plausibleMonth()));
  assertEquals(result.ok, true);
  if (result.ok) {
    // ~22 weekdays in a 30-day window.
    assertEquals(result.sessions.length >= 15, true);
    assertEquals(result.sessions[0].open_et, '09:30');
    assertEquals(result.sessions[0].close_et, '16:00');
  }
});

Deno.test('planCalendarUpdate: rejects an invalid window (through before from)', () => {
  const result = planCalendarUpdate(plausibleMonth(), THROUGH, FROM, settled());
  assertEquals(result, { ok: false, reason: 'invalid_window' });
});

Deno.test('planCalendarUpdate: rejects a non-array response (Alpaca error envelope)', () => {
  const result = planCalendarUpdate({ code: 40110000, message: 'invalid credentials' }, FROM, THROUGH, settled({ code: 40110000, message: 'invalid credentials' }));
  assertEquals(result, { ok: false, reason: 'non_array_response' });
});

Deno.test('planCalendarUpdate: rejects a non-array response (empty object, e.g. a 200 with no body)', () => {
  const result = planCalendarUpdate({}, FROM, THROUGH, settled({}));
  assertEquals(result, { ok: false, reason: 'non_array_response' });
});

Deno.test('planCalendarUpdate: rejects a malformed row (missing date)', () => {
  const rows = plausibleMonth();
  rows.push({ open: '09:30', close: '16:00' });
  const result = planCalendarUpdate(rows, FROM, THROUGH, settled(rows));
  assertEquals(result, { ok: false, reason: 'malformed_row_date' });
});

Deno.test('planCalendarUpdate: rejects a malformed row (bad open time format)', () => {
  const rows = plausibleMonth();
  rows.push(session('2026-10-31', '9:30am', '16:00'));
  const result = planCalendarUpdate(rows, FROM, THROUGH, settled(rows));
  assertEquals(result, { ok: false, reason: 'malformed_row_open' });
});

Deno.test('planCalendarUpdate: rejects a row whose date falls outside the requested window', () => {
  // A stray out-of-window row (wrong account, a shifted/misparsed response)
  // must never reach apply_market_calendar — its DELETE only ever targets
  // THIS run's own window, so an out-of-window write would never be cleaned
  // up by any future run.
  const rows = plausibleMonth();
  rows.push(session('2026-12-15')); // one day past THROUGH
  const result = planCalendarUpdate(rows, FROM, THROUGH, settled(rows));
  assertEquals(result, { ok: false, reason: 'row_outside_requested_window' });
});

Deno.test('planCalendarUpdate: rejects a sparse response (an outage returning only a few days)', () => {
  // Simulates the exact shape of the risk this exists for: a 200 status with
  // a body that LOOKS well-formed but is far too sparse to be real —
  // e.g. a partial/cached response during an Alpaca incident.
  const rows = [session('2026-10-01'), session('2026-10-02')];
  const result = planCalendarUpdate(rows, FROM, THROUGH, settled(rows));
  assertEquals(result.ok, false);
  if (!result.ok) {
    assertEquals(result.reason.startsWith('sparse_response:'), true);
  }
});

Deno.test('planCalendarUpdate: accepts an early-close session (Black-Friday-shaped row)', () => {
  const rows = plausibleMonth();
  // Replace one row with an early close (13:00) — a valid session, just short.
  rows[0] = session((rows[0] as { date: string }).date, '09:30', '13:00');
  const result = planCalendarUpdate(rows, FROM, THROUGH, settled(rows));
  assertEquals(result.ok, true);
});

Deno.test('planCalendarUpdate: a DST-boundary window (Nov 1, 2026 fall-back in the US) validates the same as any other window', () => {
  // This module only validates date/time STRINGS as given by Alpaca (already
  // ET wall-clock) — it does no timezone arithmetic itself, so a window that
  // crosses a DST change must not behave any differently here. The
  // instant/next-open math that DOES need DST correctness lives in SQL
  // (market_session_status, AT TIME ZONE 'America/New_York') and is covered
  // by docs/security/game-data-asks-effect-test.sql instead.
  const from = '2026-10-25';
  const through = '2026-11-23'; // 30 days, spans 2026-11-01 fall-back
  const rows: unknown[] = [];
  const start = new Date('2026-10-25T00:00:00Z');
  for (let i = 0; i < 30; i++) {
    const d = new Date(start);
    d.setUTCDate(start.getUTCDate() + i);
    const dow = d.getUTCDay();
    if (dow === 0 || dow === 6) continue;
    rows.push(session(d.toISOString().split('T')[0]));
  }
  const result = planCalendarUpdate(rows, from, through, settled(rows, from, through));
  assertEquals(result.ok, true);
});

// ── Regular-session guard ────────────────────────────────────────────────────
// Every reader of "is the market open" (server and app) follows market_calendar's
// one open/close per day. A supplier that redefined open/close (04:00-20:00,
// overnight) would widen "open" everywhere at once, so a day is written only if
// it is a regular session: open 09:30, close 16:00 or the known early close 13:00.

function refusal(rows: unknown[]) {
  const result = planCalendarUpdate(rows, FROM, THROUGH, settled(rows));
  assertEquals(result.ok, false);
  if (result.ok) throw new Error('expected a refusal');
  return result;
}

Deno.test('planCalendarUpdate: refuses a supplier answer of 04:00-20:00 (extended hours as open/close)', () => {
  const rows = plausibleMonth().map((r) => session((r as { date: string }).date, '04:00', '20:00'));
  const result = refusal(rows);
  assertEquals(result.reason, 'non_regular_session');
  assertEquals(result.refused?.length, rows.length, 'every day is listed, not just the first');
  assertEquals(result.refused?.[0], { date: (rows[0] as { date: string }).date, open: '04:00', close: '20:00' });
});

Deno.test('planCalendarUpdate: refuses an overnight window that crosses midnight (open 20:00, close 04:00)', () => {
  const rows = plausibleMonth();
  rows[3] = session((rows[3] as { date: string }).date, '20:00', '04:00');
  const result = refusal(rows);
  assertEquals(result.reason, 'non_regular_session');
  assertEquals(result.refused, [{ date: (rows[3] as { date: string }).date, open: '20:00', close: '04:00' }]);
});

Deno.test('planCalendarUpdate: refuses a row whose close is not after its open (now a non-regular session)', () => {
  const rows = plausibleMonth();
  rows[0] = session((rows[0] as { date: string }).date, '16:00', '09:30');
  assertEquals(refusal(rows).reason, 'non_regular_session');
});

Deno.test('planCalendarUpdate: accepts a normal 09:30-16:00 session and keeps it byte-for-byte', () => {
  const result = planCalendarUpdate(plausibleMonth(), FROM, THROUGH, settled(plausibleMonth()));
  assertEquals(result.ok, true);
  if (result.ok) {
    for (const s of result.sessions) {
      assertEquals([s.open_et, s.close_et], ['09:30', '16:00']);
    }
  }
});

Deno.test('planCalendarUpdate: accepts the real early close 09:30-13:00 and writes it as given', () => {
  const rows = plausibleMonth();
  rows[2] = session((rows[2] as { date: string }).date, '09:30', '13:00');
  const result = planCalendarUpdate(rows, FROM, THROUGH, settled(rows));
  assertEquals(result.ok, true);
  if (result.ok) assertEquals(result.sessions[2].close_et, '13:00');
});

Deno.test('planCalendarUpdate: ONE bad day among good days refuses the WHOLE batch and names that day', () => {
  // Not "write the good days": apply_market_calendar deletes the whole window and
  // re-inserts what it is given, so leaving one day out would turn its existing row
  // into a holiday. The batch is refused so no widened day is written AND no
  // existing day is removed.
  const rows = plausibleMonth();
  const bad = (rows[7] as { date: string }).date;
  rows[7] = session(bad, '04:00', '20:00');
  const result = refusal(rows);
  assertEquals(result.reason, 'non_regular_session');
  assertEquals(result.refused, [{ date: bad, open: '04:00', close: '20:00' }]);
});

Deno.test('planCalendarUpdate: several bad days are ALL listed', () => {
  const rows = plausibleMonth();
  const a = (rows[1] as { date: string }).date;
  const b = (rows[9] as { date: string }).date;
  rows[1] = session(a, '09:30', '20:00');
  rows[9] = session(b, '04:00', '16:00');
  assertEquals(refusal(rows).refused?.map((r) => r.date), [a, b]);
});

Deno.test('planCalendarUpdate: near misses are refused (09:31 open, 16:15 close, 12:00 close)', () => {
  for (const [open, close] of [['09:31', '16:00'], ['09:30', '16:15'], ['09:30', '12:00'], ['09:00', '16:00']]) {
    const rows = plausibleMonth();
    rows[0] = session((rows[0] as { date: string }).date, open, close);
    assertEquals(refusal(rows).reason, 'non_regular_session', `${open}-${close}`);
  }
});

Deno.test('planCalendarUpdate: a refusal is reported even when the batch is also sparse', () => {
  // The widened window is the more informative reason than "sparse".
  const result = refusal([session('2026-10-01', '04:00', '20:00')]);
  assertEquals(result.reason, 'non_regular_session');
});

// ── No silent holiday ────────────────────────────────────────────────────────
// apply_market_calendar deletes [from, through] and re-inserts what it is given,
// and a weekday with no row reads as a HOLIDAY. The window reaches 120 days BACK,
// so an omitted weekday can delete a past session the snapshot jobs' week math
// reads. These tests pin the rules that keep a day from leaving, or a closure from
// appearing, without a person deciding it.

function isoOf(d: Date): string { return d.toISOString().split('T')[0]; }
function weekdaysBetween(from: string, through: string): string[] {
  const out: string[] = [];
  const end = new Date(through + 'T00:00:00Z');
  for (let d = new Date(from + 'T00:00:00Z'); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) out.push(isoOf(d));
  }
  return out;
}
function rowsFor(dates: string[], early: string[] = []): unknown[] {
  return dates.map((d) => session(d, '09:30', early.includes(d) ? '13:00' : '16:00'));
}
function without<T>(xs: T[], drop: T[]): T[] { return xs.filter((x) => !drop.includes(x)); }
function refusedDates(r: ReturnType<typeof planCalendarUpdate>): string[] {
  if (r.ok) throw new Error('expected a refusal');
  return (r.refused ?? []).map((d) => d.date);
}

// A real 210-day window with the real US closures in it.
const W_FROM = '2026-11-01';
const W_THROUGH = '2027-05-29';
const US_HOLIDAYS = [
  '2026-11-26', // Thanksgiving
  '2026-12-25', // Christmas (a Friday)
  '2027-01-01', // New Year's Day (a Friday)
  '2027-01-18', // Martin Luther King Jr. Day
  '2027-02-15', // Presidents' Day
  '2027-03-26', // Good Friday
];
const EARLY_CLOSES = ['2026-11-27', '2026-12-24'];
const WINDOW_SESSIONS = without(weekdaysBetween(W_FROM, W_THROUGH), US_HOLIDAYS);

Deno.test('the real window is 210 days and holds all six US holidays (fixture sanity)', () => {
  assertEquals(weekdaysBetween(W_FROM, W_THROUGH).length > 140, true);
  assertEquals(Math.round((Date.parse(W_THROUGH) - Date.parse(W_FROM)) / 86_400_000) + 1, 210);
  for (const h of US_HOLIDAYS) assertEquals(weekdaysBetween(W_FROM, W_THROUGH).includes(h), true);
});

Deno.test('first-ever run (no existing rows, read OK, no coverage row): passes, every holiday named as added', () => {
  const r = planCalendarUpdate(rowsFor(WINDOW_SESSIONS, EARLY_CLOSES), W_FROM, W_THROUGH, { existingDates: [], coverage: null });
  assertEquals(r.ok, true);
  if (r.ok) assertEquals(r.closedWeekdaysAdded, US_HOLIDAYS);
});

Deno.test('a daily run with nothing new: real US holidays pass and nothing is reported added', () => {
  const r = planCalendarUpdate(rowsFor(WINDOW_SESSIONS, EARLY_CLOSES), W_FROM, W_THROUGH, {
    existingDates: WINDOW_SESSIONS, coverage: { from: W_FROM, through: W_THROUGH },
  });
  assertEquals(r.ok, true);
  if (r.ok) assertEquals(r.closedWeekdaysAdded, []);
});

Deno.test('newly covered holidays are accepted as the supplier\'s and named; older ones are not re-announced', () => {
  const prevThrough = '2027-02-14';
  const r = planCalendarUpdate(rowsFor(WINDOW_SESSIONS, EARLY_CLOSES), W_FROM, W_THROUGH, {
    existingDates: WINDOW_SESSIONS.filter((d) => d <= prevThrough),
    coverage: { from: W_FROM, through: prevThrough },
  });
  assertEquals(r.ok, true);
  if (r.ok) assertEquals(r.closedWeekdaysAdded, ['2027-02-15', '2027-03-26']);
});

function settledWindow(): PriorState {
  return { existingDates: WINDOW_SESSIONS, coverage: { from: W_FROM, through: W_THROUGH } };
}

Deno.test('an EXISTING weekday omitted from the response refuses the batch: session_removed, named', () => {
  const gone = '2026-12-09';
  const r = planCalendarUpdate(rowsFor(without(WINDOW_SESSIONS, [gone])), W_FROM, W_THROUGH, settledWindow());
  assertEquals(r.ok, false);
  if (!r.ok) assertEquals(r.reason, 'session_removed');
  assertEquals(refusedDates(r), [gone]);
});

Deno.test('session_removed names EVERY removed day, sorted', () => {
  const gone = ['2027-01-12', '2026-12-09', '2027-04-05'];
  const r = planCalendarUpdate(rowsFor(without(WINDOW_SESSIONS, gone)), W_FROM, W_THROUGH, settledWindow());
  assertEquals(refusedDates(r), ['2026-12-09', '2027-01-12', '2027-04-05']);
});

Deno.test('a date on the acknowledged list MAY leave: written without it', () => {
  const gone = '2026-12-09';
  const r = planCalendarUpdate(rowsFor(without(WINDOW_SESSIONS, [gone])), W_FROM, W_THROUGH, {
    ...settledWindow(), acknowledged: [gone],
  });
  assertEquals(r.ok, true);
  if (r.ok) assertEquals(r.sessions.some((s) => s.session_date === gone), false);
});

Deno.test('removal is compared per DAY, not by count: one day out and a different day in is still a removal', () => {
  // Same number of sessions as before. A previously-closed weekday coming back is
  // allowed in this PR (see the session_added note in plan.ts); the missing one is not.
  const gone = '2026-12-09';
  const comesBack = '2026-12-25';
  const incoming = rowsFor([...without(WINDOW_SESSIONS, [gone]), comesBack].sort());
  assertEquals(incoming.length, WINDOW_SESSIONS.length);
  const r = planCalendarUpdate(incoming, W_FROM, W_THROUGH, settledWindow());
  assertEquals(r.ok, false);
  assertEquals(refusedDates(r), [gone]);
});

Deno.test('two CONSECUTIVE missing weekdays on newly covered ground are refused: consecutive_gap, both named', () => {
  const prev = '2027-02-26';
  const gap = ['2027-03-01', '2027-03-02']; // Mon, Tue
  const r = planCalendarUpdate(rowsFor(without(WINDOW_SESSIONS, gap)), W_FROM, W_THROUGH, {
    existingDates: WINDOW_SESSIONS.filter((d) => d <= prev), coverage: { from: W_FROM, through: prev },
  });
  assertEquals(r.ok, false);
  if (!r.ok) assertEquals(r.reason, 'consecutive_gap');
  assertEquals(refusedDates(r), gap);
});

Deno.test('Friday + Monday is two consecutive WEEKDAYS: refused (the weekend does not break the run)', () => {
  const prev = '2027-04-02';
  const gap = ['2027-04-09', '2027-04-12']; // Fri, Mon
  const r = planCalendarUpdate(rowsFor(without(WINDOW_SESSIONS, gap)), W_FROM, W_THROUGH, {
    existingDates: WINDOW_SESSIONS.filter((d) => d <= prev), coverage: { from: W_FROM, through: prev },
  });
  assertEquals(refusedDates(r), gap);
});

Deno.test('the same two-day gap INSIDE prior coverage (already accepted by an earlier run) is not re-judged', () => {
  const gap = ['2027-03-01', '2027-03-02'];
  const r = planCalendarUpdate(rowsFor(without(WINDOW_SESSIONS, gap)), W_FROM, W_THROUGH, {
    existingDates: without(WINDOW_SESSIONS, gap), coverage: { from: W_FROM, through: W_THROUGH },
  });
  assertEquals(r.ok, true);
});

Deno.test('a run that STRADDLES the old coverage edge (old closed Thu + newly covered closed Fri) is refused', () => {
  const prev = '2027-04-15'; // Thursday
  const gap = ['2027-04-15', '2027-04-16'];
  const r = planCalendarUpdate(rowsFor(without(WINDOW_SESSIONS, gap)), W_FROM, W_THROUGH, {
    // the Thursday was already closed (no row) when the previous run covered it
    existingDates: WINDOW_SESSIONS.filter((d) => d <= prev && !gap.includes(d)), coverage: { from: W_FROM, through: prev },
  });
  assertEquals(r.ok, false);
  assertEquals(refusedDates(r), gap);
});

Deno.test('ONE newly covered missing weekday is accepted as a holiday and named in closedWeekdaysAdded', () => {
  const prev = '2027-04-15';
  const closed = '2027-04-16';
  const r = planCalendarUpdate(rowsFor(without(WINDOW_SESSIONS, [closed])), W_FROM, W_THROUGH, {
    existingDates: WINDOW_SESSIONS.filter((d) => d <= prev), coverage: { from: W_FROM, through: prev },
  });
  assertEquals(r.ok, true);
  if (r.ok) assertEquals(r.closedWeekdaysAdded, [closed]);
});

Deno.test('acknowledging a whole two-day run lets it through; acknowledging only one day does not', () => {
  const prev = '2027-02-26';
  const gap = ['2027-03-01', '2027-03-02'];
  const prior = (acknowledged: string[]): PriorState => ({
    existingDates: WINDOW_SESSIONS.filter((d) => d <= prev), coverage: { from: W_FROM, through: prev }, acknowledged,
  });
  const incoming = rowsFor(without(WINDOW_SESSIONS, gap));
  const both = planCalendarUpdate(incoming, W_FROM, W_THROUGH, prior(gap));
  assertEquals(both.ok, true);
  if (both.ok) assertEquals(both.closedWeekdaysAdded.includes('2027-03-01'), false, 'an acknowledged closure is not announced as new');
  const one = planCalendarUpdate(incoming, W_FROM, W_THROUGH, prior(['2027-03-01']));
  assertEquals(one.ok, false);
  assertEquals(refusedDates(one), ['2027-03-02']);
});

Deno.test('a Saturday row is refused: weekend_session (even in a regular 09:30-16:00 shape)', () => {
  const sat = '2027-03-06';
  assertEquals(new Date(sat + 'T00:00:00Z').getUTCDay(), 6);
  const r = planCalendarUpdate(rowsFor([...WINDOW_SESSIONS, sat].sort()), W_FROM, W_THROUGH, settledWindow());
  assertEquals(r.ok, false);
  if (!r.ok) assertEquals(r.reason, 'weekend_session');
  assertEquals(refusedDates(r), [sat]);
});

Deno.test('a Sunday row is refused, and every weekend row is listed', () => {
  const extra = ['2027-03-06', '2027-03-07'];
  const r = planCalendarUpdate(rowsFor([...WINDOW_SESSIONS, ...extra].sort()), W_FROM, W_THROUGH, settledWindow());
  assertEquals(refusedDates(r), extra);
});

Deno.test('an impossible calendar date (2026-02-30) is malformed, not rolled over to March', () => {
  const rows = plausibleMonth();
  rows[0] = session('2026-02-30');
  assertEquals(planCalendarUpdate(rows, FROM, THROUGH, settled(rows)), { ok: false, reason: 'malformed_row_date' });
});

Deno.test('reason order: non_regular, then weekend, then removed, then gap, then sparse', () => {
  const prev = '2027-02-26';
  const base = WINDOW_SESSIONS.filter((d) => d <= prev);
  const prior: PriorState = { existingDates: base, coverage: { from: W_FROM, through: prev } };
  const sat = '2027-03-06';

  // non_regular beats weekend, removed and gap
  let rows = rowsFor(without(WINDOW_SESSIONS, ['2026-12-09', '2027-03-01', '2027-03-02']));
  rows.push(session(sat, '04:00', '20:00'));
  assertEquals(planCalendarUpdate(rows, W_FROM, W_THROUGH, prior).ok === false && (planCalendarUpdate(rows, W_FROM, W_THROUGH, prior) as { reason: string }).reason, 'non_regular_session');

  // weekend beats removed and gap
  rows = rowsFor(without(WINDOW_SESSIONS, ['2026-12-09', '2027-03-01', '2027-03-02']));
  rows.push(session(sat));
  assertEquals((planCalendarUpdate(rows, W_FROM, W_THROUGH, prior) as { reason: string }).reason, 'weekend_session');

  // removed beats gap
  rows = rowsFor(without(WINDOW_SESSIONS, ['2026-12-09', '2027-03-01', '2027-03-02']));
  assertEquals((planCalendarUpdate(rows, W_FROM, W_THROUGH, prior) as { reason: string }).reason, 'session_removed');

  // gap beats sparse
  rows = rowsFor(without(WINDOW_SESSIONS, ['2027-03-01', '2027-03-02']));
  assertEquals((planCalendarUpdate(rows, W_FROM, W_THROUGH, prior) as { reason: string }).reason, 'consecutive_gap');
  const five = WINDOW_SESSIONS.slice(0, 5);
  const sparse = planCalendarUpdate(rowsFor(five), W_FROM, W_THROUGH, { existingDates: five, coverage: { from: W_FROM, through: W_THROUGH } });
  assertEquals(sparse.ok === false && sparse.reason.startsWith('sparse_response:'), true);
});

Deno.test('an empty supplier answer on a settled calendar is session_removed (every existing day would vanish)', () => {
  const r = planCalendarUpdate([], W_FROM, W_THROUGH, settledWindow());
  assertEquals(r.ok === false && r.reason, 'session_removed');
  assertEquals(refusedDates(r).length, WINDOW_SESSIONS.length);
});

Deno.test('coverage edges are exact: an old two-day gap ENDING on covered_through is not "newly covered"', () => {
  const prevThrough = '2027-03-02'; // Tuesday; the gap is Mon 03-01 + Tue 03-02, both inside the old coverage
  const gap = ['2027-03-01', '2027-03-02'];
  const r = planCalendarUpdate(rowsFor(without(WINDOW_SESSIONS, gap)), W_FROM, W_THROUGH, {
    existingDates: WINDOW_SESSIONS.filter((d) => d <= prevThrough && !gap.includes(d)),
    coverage: { from: W_FROM, through: prevThrough },
  });
  assertEquals(r.ok, true);
});

Deno.test('coverage edges are exact: an old two-day gap STARTING on covered_from is not "newly covered"', () => {
  const from = '2026-11-02'; // Monday
  const gap = ['2026-11-02', '2026-11-03'];
  const r = planCalendarUpdate(rowsFor(without(WINDOW_SESSIONS, gap).filter((d) => d >= from)), from, W_THROUGH, {
    existingDates: without(WINDOW_SESSIONS, gap).filter((d) => d >= from),
    coverage: { from, through: W_THROUGH },
  });
  assertEquals(r.ok, true);
});

Deno.test('reason order holds when the weekend row is REGULAR and a different weekday is not: non_regular_session first', () => {
  const rows = rowsFor(WINDOW_SESSIONS);
  rows[5] = session((rows[5] as { date: string }).date, '04:00', '20:00'); // a weekday, non-regular
  rows.push(session('2027-03-06')); // a Saturday, regular shape
  const r = planCalendarUpdate(rows, W_FROM, W_THROUGH, settledWindow());
  assertEquals(r.ok === false && r.reason, 'non_regular_session');
});

// ── session_added, duplicates and the remaining edges ────────────────────────────

Deno.test('an existing CLOSED weekday returning WITH a session is refused: session_added, named', () => {
  const holiday = '2027-01-18'; // MLK: closed in the stored calendar
  const stored = without(WINDOW_SESSIONS, []);
  assertEquals(stored.includes(holiday), false);
  const r = planCalendarUpdate(rowsFor([...WINDOW_SESSIONS, holiday].sort()), W_FROM, W_THROUGH, settledWindow());
  assertEquals(r.ok === false && r.reason, 'session_added');
  assertEquals(refusedDates(r), [holiday]);
});

Deno.test('session_added names EVERY reopened day, sorted', () => {
  const back = ['2027-02-15', '2026-11-26'];
  const r = planCalendarUpdate(rowsFor([...WINDOW_SESSIONS, ...back].sort()), W_FROM, W_THROUGH, settledWindow());
  assertEquals(refusedDates(r), ['2026-11-26', '2027-02-15']);
});

Deno.test('the same reopened date on the acknowledged list is WRITTEN', () => {
  const holiday = '2027-01-18';
  const r = planCalendarUpdate(rowsFor([...WINDOW_SESSIONS, holiday].sort()), W_FROM, W_THROUGH, {
    ...settledWindow(), acknowledged: [holiday],
  });
  assertEquals(r.ok, true);
  if (r.ok) assertEquals(r.sessions.some((s) => s.session_date === holiday), true);
});

Deno.test('a NEWLY covered weekday that gains a session is not flagged (the ordinary daily run)', () => {
  const prevThrough = '2027-05-26'; // Wednesday; Thu 05-27 and Fri 05-28 are new, with sessions
  const r = planCalendarUpdate(rowsFor(WINDOW_SESSIONS), W_FROM, W_THROUGH, {
    existingDates: WINDOW_SESSIONS.filter((d) => d <= prevThrough), coverage: { from: W_FROM, through: prevThrough },
  });
  assertEquals(r.ok, true);
});

Deno.test('a newly covered weekday at the FRONT of the window (coverage started later) is "new" too', () => {
  const covFrom = '2026-12-01';
  const stored = WINDOW_SESSIONS.filter((d) => d >= covFrom);
  const ok = planCalendarUpdate(rowsFor(WINDOW_SESSIONS), W_FROM, W_THROUGH, {
    existingDates: stored, coverage: { from: covFrom, through: W_THROUGH },
  });
  assertEquals(ok.ok, true, 'sessions on days before the old coverage are new ground, not session_added');
  const gap = ['2026-11-04', '2026-11-05'];
  const bad = planCalendarUpdate(rowsFor(without(WINDOW_SESSIONS, gap)), W_FROM, W_THROUGH, {
    existingDates: stored, coverage: { from: covFrom, through: W_THROUGH },
  });
  assertEquals(bad.ok === false && bad.reason, 'consecutive_gap');
  assertEquals(refusedDates(bad), gap);
  const one = planCalendarUpdate(rowsFor(without(WINDOW_SESSIONS, ['2026-11-04'])), W_FROM, W_THROUGH, {
    existingDates: stored, coverage: { from: covFrom, through: W_THROUGH },
  });
  assertEquals(one.ok && one.closedWeekdaysAdded.includes('2026-11-04'), true);
});

Deno.test('an old accepted two-day gap inside previous coverage plus a clean new day: success (no permanent alarm)', () => {
  const gap = ['2027-03-01', '2027-03-02'];
  const prevThrough = '2027-05-26';
  const r = planCalendarUpdate(rowsFor(without(WINDOW_SESSIONS, gap)), W_FROM, W_THROUGH, {
    existingDates: without(WINDOW_SESSIONS, gap).filter((d) => d <= prevThrough),
    coverage: { from: W_FROM, through: prevThrough },
  });
  assertEquals(r.ok, true);
  if (r.ok) assertEquals(r.closedWeekdaysAdded, [], 'the old closures are not re-announced');
});

Deno.test('a missed refresh: two SEPARATE newly covered closed weekdays are both accepted and named', () => {
  const prevThrough = '2027-02-12';
  const r = planCalendarUpdate(rowsFor(WINDOW_SESSIONS), W_FROM, W_THROUGH, {
    existingDates: WINDOW_SESSIONS.filter((d) => d <= prevThrough), coverage: { from: W_FROM, through: prevThrough },
  });
  assertEquals(r.ok, true);
  if (r.ok) assertEquals(r.closedWeekdaysAdded, ['2027-02-15', '2027-03-26']);
});

Deno.test('a coverage row that does NOT overlap this window: everything is new, so only gaps and removals judge', () => {
  const r = planCalendarUpdate(rowsFor(WINDOW_SESSIONS), W_FROM, W_THROUGH, {
    existingDates: [], coverage: { from: '2025-01-01', through: '2025-06-30' },
  });
  assertEquals(r.ok, true);
  const gap = ['2027-03-01', '2027-03-02'];
  const bad = planCalendarUpdate(rowsFor(without(WINDOW_SESSIONS, gap)), W_FROM, W_THROUGH, {
    existingDates: [], coverage: { from: '2025-01-01', through: '2025-06-30' },
  });
  assertEquals(bad.ok === false && bad.reason, 'consecutive_gap');
});

Deno.test('existing rows OUTSIDE [from, through] are ignored (apply never deletes them)', () => {
  const r = planCalendarUpdate(rowsFor(WINDOW_SESSIONS), W_FROM, W_THROUGH, {
    existingDates: [...WINDOW_SESSIONS, '2025-03-03', '2027-09-01'], coverage: { from: W_FROM, through: W_THROUGH },
  });
  assertEquals(r.ok, true);
});

Deno.test('a run clipped at the window edge: the first day of a two-day closure at `through` is accepted alone (known edge)', () => {
  // Documented in plan.ts: on this run only Thursday is covered, so it reads as ONE closed
  // weekday; the next run, with Friday joined to it, refuses. The NYSE calendar has no such run.
  const through = '2027-04-15'; // Thursday
  const r = planCalendarUpdate(rowsFor(without(WINDOW_SESSIONS.filter((d) => d <= through), [through])), W_FROM, through, {
    existingDates: WINDOW_SESSIONS.filter((d) => d < through), coverage: { from: W_FROM, through: '2027-04-14' },
  });
  assertEquals(r.ok && r.closedWeekdaysAdded, [through]);
});

Deno.test('the same date sent twice is refused by name: duplicate_session_date', () => {
  const rows = rowsFor(WINDOW_SESSIONS);
  rows.push(session('2026-12-09'));
  const r = planCalendarUpdate(rows, W_FROM, W_THROUGH, settledWindow());
  assertEquals(r.ok === false && r.reason, 'duplicate_session_date');
  assertEquals(refusedDates(r), ['2026-12-09']);
});

Deno.test('reason order: removed before added before gap', () => {
  const prev = '2027-02-26';
  const stored = WINDOW_SESSIONS.filter((d) => d <= prev);
  const prior: PriorState = { existingDates: stored, coverage: { from: W_FROM, through: prev } };
  const reopened = '2027-01-18';
  const gap = ['2027-03-01', '2027-03-02'];
  // removed + added + gap -> removed
  let rows = rowsFor([...without(WINDOW_SESSIONS, ['2026-12-09', ...gap]), reopened].sort());
  assertEquals((planCalendarUpdate(rows, W_FROM, W_THROUGH, prior) as { reason: string }).reason, 'session_removed');
  // added + gap -> added
  rows = rowsFor([...without(WINDOW_SESSIONS, gap), reopened].sort());
  assertEquals((planCalendarUpdate(rows, W_FROM, W_THROUGH, prior) as { reason: string }).reason, 'session_added');
  // duplicates come before removed
  rows = rowsFor(without(WINDOW_SESSIONS, ['2026-12-09']));
  rows.push(session('2026-12-10'));
  assertEquals((planCalendarUpdate(rows, W_FROM, W_THROUGH, prior) as { reason: string }).reason, 'duplicate_session_date');
});

Deno.test('first-ever run: no weekday is "inside previous coverage", so session_added can never fire', () => {
  const r = planCalendarUpdate(rowsFor(WINDOW_SESSIONS), W_FROM, W_THROUGH, { existingDates: [], coverage: null });
  assertEquals(r.ok, true);
});

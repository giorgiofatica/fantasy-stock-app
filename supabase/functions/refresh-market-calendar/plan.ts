/**
 * refresh-market-calendar plan.ts — pure validation of the Alpaca /v2/calendar
 * response before it is written to public.market_calendar. No DB, no Alpaca,
 * no Deno runtime APIs — same hermetic pattern as
 * ../snapshot-week-start/plan.ts and ../enrich-symbols/price-batch.ts. Run
 * from repo root with
 *   deno test supabase/functions/refresh-market-calendar/plan.test.ts
 *
 * WHY THIS EXISTS (CLAUDE.md "success signals are unreliable" #1, #7): a
 * 401/5xx/timeout from Alpaca must never be written as "no trading days in
 * this window" — that would read to market_session_status() as N straight
 * holidays. A sparse-but-200 response (Alpaca changed its shape, or
 * returned a truncated/error-envelope body with a 200 status) is the same
 * risk with no HTTP error code to catch it at all. Every response is
 * validated against a plausible session density BEFORE it ever reaches
 * apply_market_calendar; a rejection here is a no-op for the caller — the
 * previous coverage window, and therefore every previously-written date, is
 * left untouched.
 */

export interface RawCalendarDay {
  date?: unknown;
  open?: unknown;
  close?: unknown;
}

export interface CalendarSession {
  session_date: string; // YYYY-MM-DD
  open_et: string;      // HH:MM, 24h, ET wall-clock (Alpaca's own units)
  close_et: string;     // HH:MM
}

/**
 * A day a refusal names. `open`/`close` are present when the supplier SENT a window
 * for the day (non_regular_session, weekend_session) and absent when the day is one
 * the supplier did not send (session_removed, consecutive_gap).
 */
export interface RefusedDay {
  date: string;
  open?: string;
  close?: string;
}

export type PlanResult =
  | {
    ok: true;
    sessions: CalendarSession[];
    /** Newly covered weekdays the supplier sent no session for (accepted as its holidays), ascending. */
    closedWeekdaysAdded: string[];
  }
  | { ok: false; reason: string; refused?: RefusedDay[] };

/**
 * What the calendar looks like BEFORE this run writes, read by the caller. It is a
 * required argument on purpose: a planner that could be called without it would
 * skip the removal and gap guards and fail open.
 */
export interface PriorState {
  /** session_date of every market_calendar row currently inside [from, through]. */
  existingDates: readonly string[];
  /**
   * The previous run's coverage row, or null when the table has none (a first-ever
   * run). The coverage row is replaced wholesale each refresh, so it states exactly
   * what the last run vouched for: a day outside it is covered for the FIRST time.
   */
  coverage: { from: string; through: string } | null;
  /** Test seam. Production leaves it unset and ACKNOWLEDGED_CLOSURES applies. */
  acknowledged?: readonly string[];
}

/**
 * THE REGULAR-SESSION RULE. Every reader of "is the market open" (the trade gate,
 * the week-window math, market_session_status, the app) follows market_calendar's
 * one open/close per day. If the supplier ever redefined open/close (extended
 * hours such as 04:00-20:00, or an overnight window), writing it would widen
 * "open" for every reader at once with nobody deciding it. So a day is written
 * only if it is a regular session: it opens at REGULAR_OPEN and closes at one of
 * REGULAR_CLOSES.
 *
 * 13:00 is the early close (the day after Thanksgiving, Christmas Eve); it is the
 * only one this repo's code and tests know. Adding another time here is a HUMAN
 * decision — a new early-close time, or a change to what "open" means, must be a
 * deliberate edit and deploy, never something a supplier response does by itself.
 * Side effect, intended: an unscheduled late open is refused too and needs a person.
 */
export const REGULAR_OPEN = '09:30';
export const REGULAR_CLOSES: readonly string[] = ['16:00', '13:00'];

/**
 * ACKNOWLEDGED CLOSURES: dates for which a person has confirmed the supplier's CURRENT
 * answer (a national day of mourning, a storm closure, a reopened day). One list serves
 * both directions: such a date may LEAVE (a row exists and the response omits it), may
 * ARRIVE (it was closed and the response now sends a session), and may sit in a run of
 * consecutive closed weekdays. Empty, and adding a date is a deliberate edit + deploy,
 * never something a supplier response does by itself. Same pattern as REGULAR_CLOSES.
 *
 * The list has no direction and no expiry. Remove an entry once its date has aged out of
 * the 120-day lookback (a stale entry silently switches off the guards for that date);
 * nothing prompts for that.
 *
 * (A date this list does not cover refuses the whole batch: see the "WHY THE WHOLE
 * BATCH" note below. There is deliberately no holiday table; a single newly covered
 * weekday with no session is accepted as the supplier's own holiday.)
 */
export const ACKNOWLEDGED_CLOSURES: readonly string[] = [];

/** Cap on the refused days echoed in a response/log line (the count is never capped). */
export const REFUSED_LIST_CAP = 20;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{2}:\d{2}$/;

/**
 * Minimum sessions expected per 30 calendar days of the requested window. US
 * equities trade roughly 21-22 days/month; 15 leaves headroom for an
 * unusually holiday-dense month (e.g. one spanning both Thanksgiving week and
 * a year-end) without masking a truly broken/sparse response.
 */
const MIN_SESSIONS_PER_30_DAYS = 15;

/** A real calendar date: JS rolls 2026-02-30 over to March, so round-trip it. */
function isRealDate(iso: string): boolean {
  if (!DATE_RE.test(iso)) return false;
  const t = Date.parse(iso + 'T00:00:00Z');
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === iso;
}

/** Saturday or Sunday, from the ISO date alone with UTC arithmetic (no local zone). */
function isWeekend(iso: string): boolean {
  const dow = new Date(iso + 'T00:00:00Z').getUTCDay();
  return dow === 0 || dow === 6;
}

function nextDay(iso: string): string {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

function daysBetween(fromIso: string, throughIso: string): number {
  const from = new Date(fromIso + 'T00:00:00Z').getTime();
  const through = new Date(throughIso + 'T00:00:00Z').getTime();
  return Math.round((through - from) / 86_400_000) + 1;
}

/**
 * Validates and normalizes Alpaca's calendar response into the shape
 * apply_market_calendar expects. Rejects (does not write) on:
 *   - an invalid requested window;
 *   - a non-array body (an Alpaca error envelope, an HTML error page, a
 *     reshaped response, etc. — anything that isn't the documented array);
 *   - any row missing or malforming its date/open/close fields;
 *   - ANY day whose window is not a regular session (see REGULAR_OPEN /
 *     REGULAR_CLOSES), with EVERY such day listed in `refused`;
 *   - ANY Saturday/Sunday row (weekend_session);
 *   - the same date sent twice (duplicate_session_date);
 *   - ANY existing session day the response omits (session_removed), unless
 *     acknowledged;
 *   - ANY weekday inside the previous coverage that has no row and now arrives WITH a
 *     session (session_added), unless acknowledged;
 *   - a run of 2+ consecutive closed weekdays that touches newly covered ground
 *     (consecutive_gap), unless the whole run is acknowledged;
 *   - a session count implausibly low for the requested window.
 * Checked in exactly that order; each refuses before anything is written.
 *
 * WHY THE WHOLE BATCH, NOT JUST THE BAD DAY (the partial-state rule): the write
 * path, public.apply_market_calendar, DELETEs every row in [from, through],
 * re-inserts exactly what it is given, and writes ONE coverage row for the whole
 * window. So "write the good days and skip the bad one" would DELETE the bad
 * day's existing row, and a missing weekday row reads as a HOLIDAY (closed all
 * day) — the refused day would silently become a holiday. Writing the window in
 * slices around the bad day is not atomic and would leave coverage covering only
 * the last slice. Making apply merge instead of replace needs a migration, which
 * this guard deliberately does not. So one bad day refuses the batch: apply is
 * never called, every existing row and the coverage row stay exactly as they
 * were, and the run reports FAILED. Cost: while the supplier keeps sending the bad
 * window the calendar stops extending, its forward runway (~90 days) shrinks a
 * day per day, and at zero the readers fail closed (trades 503, status unknown) —
 * loud and safe, and the failed status row says so every day until then.
 */
export function planCalendarUpdate(
  raw: unknown,
  fromIso: string,
  throughIso: string,
  prior: PriorState,
): PlanResult {
  if (!isRealDate(fromIso) || !isRealDate(throughIso) || throughIso < fromIso) {
    return { ok: false, reason: 'invalid_window' };
  }
  if (!Array.isArray(raw)) {
    return { ok: false, reason: 'non_array_response' };
  }

  const sessions: CalendarSession[] = [];
  const refused: RefusedDay[] = [];
  const weekend: RefusedDay[] = [];
  for (const row of raw as RawCalendarDay[]) {
    const d = row?.date;
    const o = row?.open;
    const c = row?.close;
    if (typeof d !== 'string' || !isRealDate(d)) {
      return { ok: false, reason: 'malformed_row_date' };
    }
    if (typeof o !== 'string' || !TIME_RE.test(o)) {
      return { ok: false, reason: 'malformed_row_open' };
    }
    if (typeof c !== 'string' || !TIME_RE.test(c)) {
      return { ok: false, reason: 'malformed_row_close' };
    }
    // A row outside the window we actually asked Alpaca for (wrong account,
    // a shifted/misparsed response, etc.) must never be written — the whole
    // point of this planner is that apply_market_calendar's DELETE only ever
    // targets THIS run's own [fromIso, throughIso] slice, so a stray
    // out-of-window row would never be cleaned up by any future run.
    if (d < fromIso || d > throughIso) {
      return { ok: false, reason: 'row_outside_requested_window' };
    }
    // Collected, not returned on the first: the failure should name every day
    // (a supplier redefinition changes them all at once). A close at or before the
    // open (an overnight window crossing midnight) is never regular, so it lands
    // here too.
    if (o !== REGULAR_OPEN || !REGULAR_CLOSES.includes(c)) {
      refused.push({ date: d, open: o, close: c });
      continue;
    }
    if (isWeekend(d)) {
      weekend.push({ date: d, open: o, close: c });
      continue;
    }
    sessions.push({ session_date: d, open_et: o, close_et: c });
  }

  // Reason order is fixed (see the doc above). A widened window is the more
  // informative reason than "sparse", and a batch with a refused day is never
  // written either way.
  if (refused.length > 0) {
    return { ok: false, reason: 'non_regular_session', refused };
  }
  if (weekend.length > 0) {
    return { ok: false, reason: 'weekend_session', refused: weekend };
  }

  // The same date twice would fail apply's primary key and roll back as apply_failed;
  // say so here, by name, before anything else is compared.
  const seen = new Set<string>();
  const dupes = new Set<string>();
  for (const sess of sessions) {
    if (seen.has(sess.session_date)) dupes.add(sess.session_date);
    seen.add(sess.session_date);
  }
  if (dupes.size > 0) {
    return { ok: false, reason: 'duplicate_session_date', refused: [...dupes].sort().map((date) => ({ date })) };
  }

  const acknowledged = new Set(prior.acknowledged ?? ACKNOWLEDGED_CLOSURES);
  // The two sets every guard below compares, DAY by DAY (never by count).
  const incoming = new Set(sessions.map((s) => s.session_date));
  const existing = new Set(prior.existingDates.filter((d) => d >= fromIso && d <= throughIso));
  // "Newly covered" is defined by the previous coverage RANGE, at either end: any date in
  // this window outside [coverage.from, coverage.through], or every date when the
  // coverage read was clean and there is no row (a first-ever run). Never "the last day".
  const cov = prior.coverage;
  const isNew = (d: string) => cov === null || d < cov.from || d > cov.through;

  // (a) An EXISTING day never leaves by omission: the window reaches 120 days back,
  // and the DELETE would otherwise drop a past session the snapshot jobs' week math
  // reads, with a missing weekday then reading as a holiday.
  const removed = [...existing].filter((d) => !incoming.has(d) && !acknowledged.has(d)).sort();
  if (removed.length > 0) {
    return { ok: false, reason: 'session_removed', refused: removed.map((date) => ({ date })) };
  }

  // (a') The mirror: a weekday INSIDE the previous coverage that had no row (a closed
  // day the earlier run accepted) must not come back WITH a session unannounced; that
  // moves a past week-window cut the same way a removal does. Newly covered days have
  // no previous answer to contradict, and weekends were refused above.
  const reopened = [...incoming].filter((d) => !existing.has(d) && !isNew(d) && !acknowledged.has(d)).sort();
  if (reopened.length > 0) {
    return { ok: false, reason: 'session_added', refused: reopened.map((date) => ({ date })) };
  }

  // (b) Days covered for the FIRST time have no existing row to protect, and there is
  // no holiday table. So: a single newly covered weekday with no session is accepted
  // as the supplier's holiday; a run of 2+ consecutive missing weekdays that touches
  // newly covered ground is refused (a person overrides via ACKNOWLEDGED_CLOSURES).
  // A run lying wholly inside the previous coverage was already accepted by an
  // earlier run and is not re-judged, or it would refuse every daily run until it
  // aged out of the lookback. Weekends neither extend nor break a run.
  // Known edge: a two-day emergency closure that straddles `through` is seen clipped on
  // its first day (one closed weekday, accepted and named) and refused only on the next
  // run, when the second day joins it. The real NYSE calendar has no such run.
  const gapDays: RefusedDay[] = [];
  const closedAdded: string[] = [];
  let run: string[] = [];
  const closeRun = () => {
    // A run wholly on the acknowledged list contributes nothing here: only its
    // unacknowledged days are named, and a person must list the whole run.
    if (run.length >= 2 && run.some(isNew)) {
      for (const d of run) if (!acknowledged.has(d)) gapDays.push({ date: d });
    }
    run = [];
  };
  for (let d = fromIso; d <= throughIso; d = nextDay(d)) {
    if (isWeekend(d)) continue;
    if (incoming.has(d)) { closeRun(); continue; }
    run.push(d);
    if (isNew(d) && !acknowledged.has(d)) closedAdded.push(d);
  }
  closeRun();
  if (gapDays.length > 0) {
    return { ok: false, reason: 'consecutive_gap', refused: gapDays };
  }

  const windowDays = daysBetween(fromIso, throughIso);
  const minExpected = Math.floor((windowDays / 30) * MIN_SESSIONS_PER_30_DAYS);
  if (sessions.length < minExpected) {
    return { ok: false, reason: `sparse_response:${sessions.length}_of_min_${minExpected}` };
  }

  return { ok: true, sessions, closedWeekdaysAdded: closedAdded };
}

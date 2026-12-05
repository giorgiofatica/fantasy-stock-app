/**
 * The single-cut week window — the fix for the Monday-gap scoring defect
 * (docs/audits/2026-09-30-week-window-audit.md, "week window audit",
 * 386b0f0). Pure: no DB, no Alpaca, no Deno runtime APIs. See
 * week-window.test.ts.
 *
 * THE DEFECT THIS REPLACES: snapshot-week-start, process-week-results and
 * snapshot-week-end each drew their own line for "when does this week
 * start/end" — a fixed Tuesday 14:30Z / Friday 21:00Z nominal window
 * (_shared/schedule.ts's weekWindow), vs. "whenever the cron happened to
 * run" for the two snapshot jobs' own ledger cuts. A trade placed between
 * Monday's snapshot run and Tuesday 14:30Z fell into NEITHER cut — a sell
 * was scored as held all the way to Friday, a buy was dropped from both
 * gain and cost basis. Fixed UTC times also meant: a 9:30-10:35 EDT trade
 * was credited from the stale OPEN price instead of its own fill; a holiday
 * Monday double-counted trades in the gap; week_end (a fixed 21:00Z) was
 * wrong by an hour in EDT and wrong outright on an early-close Friday.
 *
 * THE FIX: every week has exactly ONE instant it starts at and ONE instant
 * it ends at, and every consumer (the week-start baseline, the in-week trade
 * window, the week-end close) is measured against the SAME two instants, so a
 * trade can no longer fall between two different codepaths' ideas of "the
 * week." weekCut() computes that pair.
 *
 * WHERE THE PAIR COMES FROM (the trading-hours switch, pull request 3; build
 * spec docs/plans/2026-12-02-market-hours-switch-build-spec.md section 4a).
 * Giorgio's rule: "never be a case where our scoring does not take in the
 * totality of the market hours", so scoring has NO setting of its own. The
 * week opens at the START of its first trading window and closes at the END
 * of its last, where a trading window is the one the trade gate reads:
 * public.trading_window_bounds(day) under the schedule in force
 * (20261218000000). This module does NO window arithmetic: it receives each
 * trading day's window already computed by that SQL function (through
 * public.trading_calendar_windows(), 20261220000000) and only picks the first
 * start and the last end. There is no TypeScript copy of the schedule, so
 * changing the schedule in force moves the scored week with it, and nothing
 * here can hold an older idea of the hours. Under `regular` a window is the
 * day's market_calendar open_et .. close_et, so the pair is exactly what it
 * was before this change (supabase/tests/scored_week_window.pglite.test.ts
 * compares it with the old code over 13+ months of weeks).
 *
 * WHICH CALENDAR WEEK: weekCut() takes an `anchor` instant — normally
 * matchups.week_start, whether that's still the OLD nominal Tuesday 14:30Z
 * value or an ALREADY-RECONCILED cut.open from a prior run — and derives
 * the trading week (the trading days Monday..Friday, ET) that contains it.
 * An anchor on Monday..Saturday (ET date) belongs to that date's Monday; an
 * anchor on a SUNDAY belongs to the FOLLOWING Monday. The Sunday rule is
 * what keeps weekCut a FIXPOINT under a schedule whose week opens the
 * evening before Monday (the `extended` week opens Sunday 21:00 ET): the
 * stored cut.open is then a Sunday, and it must re-derive the week whose
 * Monday window it starts, not the week before. It is right for every
 * schedule the trading_schedules table can express: a window for trading day
 * D opens no earlier than D-1 00:00 and closes on D, so a Sunday instant can
 * only ever lie in (or before) the next Monday's window, and a Saturday
 * instant only after the last window of the week that just ended. (Before
 * this change a Sunday anchor mapped to the PREVIOUS Monday; no stored
 * anchor was ever a Sunday under `regular`, where every open is 09:30 on a
 * weekday and every nominal anchor a Tuesday.) Because the reconciled
 * cut.open always falls inside the span the anchor's week covers, re-deriving
 * from either one yields the identical week and therefore the identical cut.
 * This is what lets the caller safely rewrite matchups.week_start/week_end in
 * place without ever drifting on a re-run.
 *
 * THE FLOOR: a week's cut_open is never earlier than `floor` (normally the
 * matchup row's `created_at` — the draft-completion instant). Without it, a
 * league drafted Monday at 11 AM ET would compute cut_open = that same
 * Monday's 9:30 AM open, an instant BEFORE the league existed, and "trades
 * before cut_open" would include none (correct) but "trades from cut_open to
 * cut_close" would absorb the 9:30-11:00 AM gap as if it were in-week, which
 * is meaningless (nobody could trade before the draft finished). The floor
 * bumps cut_open to the start of the first window at or after it instead — normally
 * Tuesday's, since _shared/schedule.ts's weekWindow already anchors week 1
 * to the Tuesday STRICTLY after the draft's UTC calendar day, so Monday is
 * the ONLY day of that week whose open can precede the floor. Weeks after
 * week 1 are always far enough in the future that the floor never binds.
 */

export interface CalendarSession {
  /** YYYY-MM-DD, the ET calendar date this session covers (market_calendar.session_date). */
  sessionDate: string;
  /** ET wall-clock 'HH:MM' (market_calendar.open_et): the supplier's regular-session open. NOT the window. */
  openEt: string;
  /** ET wall-clock 'HH:MM' (market_calendar.close_et): the regular-session close (13:00 on a half day). NOT the window. */
  closeEt: string;
}

/**
 * One trading day's window under the schedule in force, exactly as
 * public.trading_window_bounds(day) answered it (read through
 * public.trading_calendar_windows()). Close is EXCLUSIVE for the trade gate
 * (opens_at <= now < closes_at). Both null when SQL could not judge the day
 * (outside coverage, or no schedule in force): weekCut then refuses, never
 * guesses a time.
 */
export interface TradingWindow {
  /** YYYY-MM-DD, the trading day (market_calendar.session_date). Under a schedule
   * whose window opens the evening before, NOT the ET date of opensAt. */
  tradingDay: string;
  opensAt: Date | null;
  closesAt: Date | null;
}

export interface Coverage {
  /** YYYY-MM-DD — market_calendar_coverage.covered_from. */
  from: string;
  /** YYYY-MM-DD — market_calendar_coverage.covered_through. */
  through: string;
}

export type WeekCutRefusal = 'no_coverage' | 'no_sessions_in_week' | 'no_window' | 'floor_beyond_week' | 'invalid_calendar_data';

export type WeekCutResult =
  | {
    ok: true;
    /** The start of this week's first qualifying trading window — the ONE instant every consumer cuts the ledger and prices at. */
    open: Date;
    /** The end of this week's last trading window — the ONE instant every consumer's in-week window ends and closes at. */
    close: Date;
    /** The TRADING DAY of `open`'s window — the date to request the OPEN bar for (never "today"). Under
     * `regular` it is the ET date of `open`; under a schedule opening the evening before, it is the next day. */
    openSessionDate: string;
    /** The trading day of `close`'s window — the date to request the CLOSE bar for (never "today"). */
    closeSessionDate: string;
  }
  | {
    ok: false;
    /**
     * 'no_coverage'         — the week (Monday..Friday, ET) isn't fully inside
     *                         [coverage.from, coverage.through]. A missing
     *                         refresh-market-calendar run must never read as
     *                         "no trading days" (CLAUDE.md "success signals" #1);
     *                         refuse and retry, exactly like a missing Alpaca price.
     * 'no_sessions_in_week' — the week IS covered, but zero sessions fall in it
     *                         (a whole-week holiday — not reachable for any real
     *                         US trading week, handled defensively rather than
     *                         assumed impossible).
     * 'floor_beyond_week'   — every session's open in the week is before `floor`
     *                         (not reachable given _shared/schedule.ts's own
     *                         anchor rule, which puts the draft strictly before
     *                         the week's Tuesday — handled so this module never
     *                         assumes a caller invariant it cannot itself verify).
     * 'invalid_calendar_data' — etDateParts/etWallClockToUtc got a part set
     *                         from Intl.DateTimeFormat missing a field, or an
     *                         unrecognized weekday. Not expected on this
     *                         module's actual runtime (Deno's ICU, server
     *                         side only — never Hermes, where an incomplete
     *                         Intl part set is a real, previously-seen
     *                         failure mode elsewhere in this codebase).
     *                         Refuse and retry rather than silently default
     *                         (e.g. treating "weekday unknown" as Monday).
     *                         Also: a window whose start is not before its end.
     */
    reason: WeekCutRefusal;
  };

const ET_ZONE = 'America/New_York';
const WEEKDAY_NUM: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

/**
 * ET calendar date (YYYY-MM-DD) and ISO weekday (Mon=1..Sun=7) of an instant.
 *
 * THROWS rather than silently defaulting (`?? ''`, `?? 1`) if
 * Intl.DateTimeFormat ever returns a part set missing 'year'/'month'/'day'/
 * 'weekday', or a 'weekday' value this module doesn't recognize. Found in
 * review (2026-09-30): the runtime this actually ships on is Deno's ICU,
 * where that shouldn't happen — but a silent `?? 1` default here would mean
 * "isoWeekday unknown" reads as "it's Monday," silently mis-deriving the
 * week's Monday/Friday boundary rather than refusing. This is exactly the
 * silent-default shape that bit the mobile Home port on Hermes (a DIFFERENT
 * JS runtime, where Intl part sets can genuinely be incomplete) — this
 * module is server-only and never runs on Hermes, but the caller (weekCut)
 * already has a 'refuse' path for exactly this kind of "can't trust the
 * inputs" case, so there is no reason to default instead of using it.
 */
function etDateParts(instant: Date): { dateStr: string; isoWeekday: number } {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: ET_ZONE,
    year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short',
  });
  const parts = fmt.formatToParts(instant);
  const get = (t: string): string => {
    const v = parts.find((p) => p.type === t)?.value;
    if (v === undefined) throw new Error(`etDateParts: missing '${t}' part from Intl.DateTimeFormat`);
    return v;
  };
  const dateStr = `${get('year')}-${get('month')}-${get('day')}`;
  const weekdayStr = get('weekday');
  const isoWeekday = WEEKDAY_NUM[weekdayStr];
  if (isoWeekday === undefined) throw new Error(`etDateParts: unrecognized weekday '${weekdayStr}' from Intl.DateTimeFormat`);
  return { dateStr, isoWeekday };
}

/** Pure calendar-day arithmetic on a YYYY-MM-DD string — never represents a
 * real instant, just Gregorian date math (safe: no timezone crossed). */
function shiftDateStr(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const t = Date.UTC(y, m - 1, d) + days * 86_400_000;
  const dt = new Date(t);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

/**
 * Convert an ET wall-clock date + time into the UTC instant it denotes,
 * correct across the EST/EDT boundary. NOT used for the week's cut (weekCut
 * takes its instants from trading_window_bounds). Its one production reader
 * is snapshot-week-end's sessionOpenMs: the close session's REGULAR-session
 * open, which bounds the price lookup's live fallback (a price concern,
 * workstream 3 of the trading-hours plan, unchanged here). Standard "round-trip" technique: guess
 * the instant by treating the wall-clock components as if they were UTC, see
 * what wall-clock that guess actually shows in America/New_York, and correct
 * by the difference. Safe for this module's inputs (market open/close times,
 * always well outside the 1-3 AM DST-transition window), so there is no
 * spring-forward "this wall-clock time doesn't exist" case to handle.
 *
 * THROWS (rather than the old silent `?? '0'`) if Intl.DateTimeFormat ever
 * returns a part set missing one of year/month/day/hour/minute/second — see
 * etDateParts' doc for why a missing part must refuse, not default.
 */
export function etWallClockToUtc(dateStr: string, timeStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = timeStr.split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);

  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: ET_ZONE,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  });
  const parts = fmt.formatToParts(new Date(guess));
  const get = (t: string): number => {
    const v = parts.find((p) => p.type === t)?.value;
    if (v === undefined) throw new Error(`etWallClockToUtc: missing '${t}' part from Intl.DateTimeFormat`);
    return parseInt(v, 10);
  };
  // hour12:false can format midnight as "24"; normalize like marketHours.ts does.
  const shownAsIfUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'), get('second'));
  const offset = guess - shownAsIfUtc;
  return new Date(guess + offset);
}

/**
 * The Monday (YYYY-MM-DD) of the trading week an anchor belongs to: the ET
 * date's own Monday for Monday..Saturday, the FOLLOWING Monday for a Sunday.
 * See the module header ("WHICH CALENDAR WEEK") for why Sunday goes forward.
 */
export function weekMondayOf(anchor: Date): string {
  const { dateStr, isoWeekday } = etDateParts(anchor);
  return isoWeekday === 7 ? shiftDateStr(dateStr, 1) : shiftDateStr(dateStr, 1 - isoWeekday);
}

/**
 * An instant no window of the anchor's week can end after, under ANY schedule
 * the trading_schedules table can express: Saturday 00:00 ET after that week's
 * Friday (a window for trading day D closes on D, at a time of day). Not a cut
 * and not a window: process-week-results uses it only to recognise a week that
 * is certainly over when the cut itself cannot be read (an old week past
 * calendar coverage), so a failed read never makes it score a current week.
 */
export function weekSurelyOverAt(anchor: Date): Date {
  const saturday = shiftDateStr(weekMondayOf(anchor), 5);
  return etWallClockToUtc(saturday, '00:00');
}

/**
 * The single cut for the week containing `anchor` (the trading days Monday..
 * Friday, ET; a Sunday anchor belongs to the next Monday). See the module
 * header for the fixpoint property, the floor, and each failure reason.
 *
 * `windows` need not be pre-filtered to the week — every trading day outside
 * [monday, friday] is ignored. It SHOULD span at least [coverage.from,
 * coverage.through] for 'no_coverage' to be distinguishable from a caller
 * bug, but this function only reads what it needs. It does no window
 * arithmetic: the windows come from public.trading_window_bounds.
 */
export function weekCut(
  anchor: Date,
  floor: Date | null,
  windows: ReadonlyArray<TradingWindow>,
  coverage: Coverage | null,
): WeekCutResult {
  // Wraps the whole computation: etDateParts throws rather than silently
  // defaulting on an incomplete Intl.DateTimeFormat part set (see its doc) —
  // caught here and translated into the existing 'invalid_calendar_data'
  // refusal, so every caller's fail-closed handling of a WeekCutResult
  // (already built for 'no_coverage' etc.) covers this case too with no extra
  // plumbing. Logged, not swallowed.
  try {
    const monday = weekMondayOf(anchor);
    const friday = shiftDateStr(monday, 4);

    if (!coverage || monday < coverage.from || friday > coverage.through) {
      return { ok: false, reason: 'no_coverage' };
    }

    const weekWindows = windows
      .filter((w) => w.tradingDay >= monday && w.tradingDay <= friday)
      .slice()
      .sort((a, b) => (a.tradingDay < b.tradingDay ? -1 : a.tradingDay > b.tradingDay ? 1 : 0));

    if (weekWindows.length === 0) {
      return { ok: false, reason: 'no_sessions_in_week' };
    }

    // Every trading day of the week must have a readable window, or there is no cut.
    for (const w of weekWindows) {
      if (!w.opensAt || !w.closesAt) return { ok: false, reason: 'no_window' };
      const o = w.opensAt.getTime(), c = w.closesAt.getTime();
      if (!Number.isFinite(o) || !Number.isFinite(c) || o >= c) {
        console.error(`weekCut: refusing — trading day ${w.tradingDay} has an unusable window`, w);
        return { ok: false, reason: 'invalid_calendar_data' };
      }
    }

    // The week opens at the first window START at or after the floor.
    const openWindow = weekWindows.find((w) => !floor || w.opensAt!.getTime() >= floor.getTime());
    if (!openWindow) {
      return { ok: false, reason: 'floor_beyond_week' };
    }

    // The week closes at the last window's END.
    const closeWindow = weekWindows[weekWindows.length - 1];

    return {
      ok: true,
      open: new Date(openWindow.opensAt!.getTime()),
      close: new Date(closeWindow.closesAt!.getTime()),
      openSessionDate: openWindow.tradingDay,
      closeSessionDate: closeWindow.tradingDay,
    };
  } catch (e) {
    console.error('weekCut: refusing — Intl.DateTimeFormat returned an incomplete/unrecognized part set:', e);
    return { ok: false, reason: 'invalid_calendar_data' };
  }
}

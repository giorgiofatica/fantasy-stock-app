/**
 * local-time (server): a COPY of the pure half of apps/mobile/lib/time/localTime.ts, so a push can name a time in the
 * RECIPIENT's zone (plan docs/plans/2026-11-10-local-time-zone.md, decision 6: "A push names a time in the RECIPIENT's zone ...
 * with none on file the push says ET"). Edge functions bundle only supabase/functions/, so they cannot import the mobile file;
 * _shared/local-time.test.ts imports BOTH and fails if their label tables or any output diverge (the plan's parity test).
 * If you change a rule here, change it in the mobile file in the same commit.
 *
 * DISPLAY ONLY. Market hours, weeks, claims and scoring stay on America/New_York (_shared/market-hours.ts, week-window.ts).
 * Pure and zone-in: nothing here reads the clock or a stored value; callers pass the zone (pushZone below makes any stored
 * value safe). Each instant is converted on its own (formatToParts for THAT instant), never by adding a fixed offset, and the
 * words (weekday, month, AM/PM) come from this file's tables, so the text is identical on Hermes and Deno.
 *
 * Importers: _shared/renewal-copy.ts and draft-order-notify/ only. A change here redeploys exactly the functions that import
 * it (today: draft-order-notify).
 */

/** The market's zone: every rule runs on it, and an unreadable phone zone falls back to it (labelled "ET", as before). */
export const MARKET_ZONE = 'America/New_York';

/** IANA zone (and the old US/* and Indiana aliases a phone may still report) → the short generic name the app prints. */
export const US_ZONE_LABELS: Readonly<Record<string, string>> = {
  // Eastern
  'America/New_York': 'ET',
  'America/Detroit': 'ET',
  'America/Kentucky/Louisville': 'ET',
  'America/Kentucky/Monticello': 'ET',
  'America/Louisville': 'ET',
  'America/Indiana/Indianapolis': 'ET',
  'America/Indianapolis': 'ET',
  'America/Fort_Wayne': 'ET',
  'America/Indiana/Marengo': 'ET',
  'America/Indiana/Petersburg': 'ET',
  'America/Indiana/Vevay': 'ET',
  'America/Indiana/Vincennes': 'ET',
  'America/Indiana/Winamac': 'ET',
  'US/Eastern': 'ET',
  'US/East-Indiana': 'ET',
  'US/Michigan': 'ET',
  EST5EDT: 'ET',
  // Central
  'America/Chicago': 'CT',
  'America/Indiana/Knox': 'CT',
  'America/Knox_IN': 'CT',
  'America/Indiana/Tell_City': 'CT',
  'America/Menominee': 'CT',
  'America/North_Dakota/Center': 'CT',
  'America/North_Dakota/New_Salem': 'CT',
  'America/North_Dakota/Beulah': 'CT',
  'US/Central': 'CT',
  'US/Indiana-Starke': 'CT',
  CST6CDT: 'CT',
  // Mountain (Arizona included: Mountain time with no daylight saving)
  'America/Denver': 'MT',
  'America/Boise': 'MT',
  'America/Shiprock': 'MT',
  'America/Phoenix': 'MT',
  'US/Mountain': 'MT',
  'US/Arizona': 'MT',
  MST7MDT: 'MT',
  // Pacific
  'America/Los_Angeles': 'PT',
  'US/Pacific': 'PT',
  PST8PDT: 'PT',
  // Alaska
  'America/Anchorage': 'AKT',
  'America/Juneau': 'AKT',
  'America/Sitka': 'AKT',
  'America/Yakutat': 'AKT',
  'America/Nome': 'AKT',
  'America/Metlakatla': 'AKT',
  'US/Alaska': 'AKT',
  // Hawaii (and the Aleutians: Hawaii-Aleutian time)
  'Pacific/Honolulu': 'HT',
  'Pacific/Johnston': 'HT',
  'US/Hawaii': 'HT',
  'America/Adak': 'HT',
  'America/Atka': 'HT',
  'US/Aleutian': 'HT',
};

const WEEKDAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEKDAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY_MS = 24 * 60 * 60 * 1000;

/** An instant's wall clock in one zone. `weekday` is 0 (Sun) to 6 (Sat). */
export interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  weekday: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

/** One cached h23 formatter per zone; null when the runtime does not know the zone. */
function partsFormatter(zone: string): Intl.DateTimeFormat | null {
  const hit = formatters.get(zone);
  if (hit) return hit;
  try {
    const f = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
    formatters.set(zone, f);
    return f;
  } catch {
    return null;
  }
}

/** Is this a zone the runtime can format in? */
export function isKnownZone(zone: string | null | undefined): zone is string {
  return typeof zone === 'string' && zone.length > 0 && partsFormatter(zone) !== null;
}

/** The zone to format in: the given one when the runtime knows it, else the market's (labelled ET). Never throws. */
export function displayZone(zone: string | null | undefined): string {
  return isKnownZone(zone) ? zone : MARKET_ZONE;
}

function toMs(instant: Date | number | string): number {
  if (typeof instant === 'number') return instant;
  if (typeof instant === 'string') return Date.parse(instant);
  return instant.getTime();
}

/**
 * The instant's wall clock in `zone`, from VALIDATED formatToParts parts (each one present, typed as itself, numeric and in
 * range: Hermes without a pinned hour cycle tags hour/minute as "literal", which this refuses rather than reads as 0). Null on
 * an invalid instant, an unknown zone, or any missing or malformed part: never a guessed time.
 */
export function zonedParts(instant: Date | number | string, zone: string): ZonedParts | null {
  const ms = toMs(instant);
  if (!Number.isFinite(ms)) return null;
  const f = partsFormatter(zone);
  if (!f) return null;
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = f.formatToParts(new Date(ms));
  } catch {
    return null;
  }
  const read = (type: string, min: number, max: number): number | null => {
    const value = parts.find((p) => p.type === type)?.value;
    if (value === undefined || !/^\d+$/.test(value)) return null;
    const n = Number(value);
    return n >= min && n <= max ? n : null;
  };
  const year = read('year', 1, 9999);
  const month = read('month', 1, 12);
  const day = read('day', 1, 31);
  const rawHour = read('hour', 0, 24); // some ICU builds write midnight as "24" even under h23
  const minute = read('minute', 0, 59);
  if (year === null || month === null || day === null || rawHour === null || minute === null) return null;
  const hour = rawHour === 24 ? 0 : rawHour;
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return { year, month, day, hour, minute, weekday };
}

/** Minutes east of UTC in `zone` at that instant (-300 for New York in winter, 330 for Kolkata). Null when unreadable. */
export function zoneOffsetMinutes(zone: string, instant: Date | number | string): number | null {
  const ms = toMs(instant);
  const p = zonedParts(ms, zone);
  if (!p) return null;
  const wallAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
  const floored = Math.floor(ms / 60000) * 60000;
  return Math.round((wallAsUtc - floored) / 60000);
}

/** "GMT", "GMT+1", "GMT-3", "GMT+5:30", "GMT+5:45". */
export function gmtOffsetLabel(offsetMinutes: number): string {
  if (offsetMinutes === 0) return 'GMT';
  const sign = offsetMinutes > 0 ? '+' : '-';
  const abs = Math.abs(offsetMinutes);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  return `GMT${sign}${h}${m === 0 ? '' : `:${String(m).padStart(2, '0')}`}`;
}

/**
 * The zone's name as the app prints it after a time: ET/CT/MT/PT/AKT/HT for a US zone, else the GMT offset AT THAT INSTANT
 * (London is "GMT" in winter and "GMT+1" in summer). An unknown zone reads as the market's, "ET" (displayZone's fallback).
 */
export function zoneLabel(zone: string, instant: Date | number | string): string {
  const z = displayZone(zone);
  const us = US_ZONE_LABELS[z];
  if (us) return us;
  const offset = zoneOffsetMinutes(z, instant);
  return offset === null ? 'ET' : gmtOffsetLabel(offset);
}

/** "7:00 PM", "12:05 AM": the wall clock alone, no label. */
function clock(p: ZonedParts): string {
  const h12 = p.hour % 12 === 0 ? 12 : p.hour % 12;
  return `${h12}:${String(p.minute).padStart(2, '0')} ${p.hour < 12 ? 'AM' : 'PM'}`;
}

export interface LocalTimeOptions {
  /** Put the short weekday in front: "Mon 9:30 AM PT". */
  weekday?: boolean;
}

/**
 * "6:30 AM PT" (or "Mon 6:30 AM PT" with `weekday`): an instant's time in `zone`, always ending in its label. Null for an
 * unreadable instant. An unknown zone formats in the market's zone with "ET", never throws.
 */
export function formatLocalTime(instant: Date | number | string, zone: string, opts: LocalTimeOptions = {}): string | null {
  const z = displayZone(zone);
  const p = zonedParts(instant, z);
  if (!p) return null;
  const time = `${clock(p)} ${zoneLabel(z, instant)}`;
  return opts.weekday ? `${WEEKDAYS_SHORT[p.weekday]} ${time}` : time;
}

/**
 * "Mon 6:30 AM to Fri 1:00 PM PT": two instants as one span, the label once at the end. A span whose ends carry different labels
 * (the phone's clocks changed in between) names both. Null unless both ends can be read.
 */
export function formatLocalSpan(from: Date | number | string, to: Date | number | string, zone: string): string | null {
  const z = displayZone(zone);
  const a = zonedParts(from, z);
  const b = zonedParts(to, z);
  if (!a || !b) return null;
  const fromLabel = zoneLabel(z, from);
  const toLabel = zoneLabel(z, to);
  const start = `${WEEKDAYS_SHORT[a.weekday]} ${clock(a)}${fromLabel === toLabel ? '' : ` ${fromLabel}`}`;
  return `${start} to ${WEEKDAYS_SHORT[b.weekday]} ${clock(b)} ${toLabel}`;
}

export interface LocalDateOptions {
  /** 'short' "Sat", 'long' "Saturday", or none. Default 'short'. */
  weekday?: 'short' | 'long' | 'none';
  /** The month and day ("Oct 3"). Default true. */
  monthDay?: boolean;
}

/** "Sat, Oct 3" (default), "Oct 3", "Sat", "Saturday": the instant's LOCAL calendar day in `zone`. Null when unreadable. */
export function formatLocalDate(instant: Date | number | string, zone: string, opts: LocalDateOptions = {}): string | null {
  const p = zonedParts(instant, displayZone(zone));
  if (!p) return null;
  const weekday = opts.weekday ?? 'short';
  const wd = weekday === 'none' ? null : (weekday === 'long' ? WEEKDAYS_LONG : WEEKDAYS_SHORT)[p.weekday];
  const md = opts.monthDay === false ? null : `${MONTHS_SHORT[p.month - 1]} ${p.day}`;
  if (wd && md) return `${wd}, ${md}`;
  return wd ?? md;
}

/** "Sat, Oct 3 · 7:00 PM PT": the date and the time of a draft (the board's format), both local. */
export function formatLocalWhen(instant: Date | number | string, zone: string): string | null {
  const date = formatLocalDate(instant, zone);
  const time = formatLocalTime(instant, zone);
  return date && time ? `${date} · ${time}` : null;
}

/**
 * Calendar days from `nowMs`'s LOCAL date to `instant`'s LOCAL date in `zone` (0 today, 1 tomorrow, -1 yesterday). Null when
 * either is unreadable. 8:00 PM ET on a Monday is already Tuesday in London: the day follows the phone's date, not New York's.
 */
export function localDayDiff(instant: Date | number | string, nowMs: number, zone: string): number | null {
  const z = displayZone(zone);
  const a = zonedParts(instant, z);
  const b = zonedParts(nowMs, z);
  if (!a || !b) return null;
  return Math.round((Date.UTC(a.year, a.month - 1, a.day) - Date.UTC(b.year, b.month - 1, b.day)) / DAY_MS);
}

/** "Today" / "Tomorrow" / "Thu, Oct 1", by the phone's own calendar date. */
export function localDayWord(instant: Date | number | string, nowMs: number, zone: string): string {
  const diff = localDayDiff(instant, nowMs, zone);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  return formatLocalDate(instant, zone) ?? '';
}

/** The instant's local calendar date in `zone` as YYYY-MM-DD (for grouping rows under a day the player reads). */
export function localIsoDate(instant: Date | number | string, zone: string): string | null {
  const p = zonedParts(instant, displayZone(zone));
  if (!p) return null;
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

/**
 * A stored push_tokens.time_zone, made safe to format in: the value when it is a string the runtime can format in, else the
 * market's zone (the push then says "ET", as before local times). Null, '', a number, "Mars/Olympus" all land on ET: a zone the
 * server does not know never reaches a formatter and never fails a push (the database only checks the SHAPE of the name).
 */
export function pushZone(stored: unknown): string {
  return typeof stored === 'string' && isKnownZone(stored) ? stored : MARKET_ZONE;
}

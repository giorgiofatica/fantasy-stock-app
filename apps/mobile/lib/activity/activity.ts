/**
 * activity: League › Activity and the Claims report, as pure data (board #call-league-activity, A; Giorgio 2026-11-23).
 *
 * `get_league_activity(league, before_at, before_id, limit)` answers the league's BUYS AND SELLS only (draft picks excluded by the
 * server), newest first, to active members only. `get_claims_report_days` names the days that HAVE a report and `get_claims_report` one
 * day's FILLED claims in the order served. Nothing about a claim that did not fill is read or shown anywhere; the day picker lists only
 * the server's days.
 */
import { displayZone, zoneLabel, zonedParts } from '../time/localTime';
import { ordinal } from '../home/ordinal';
import { etDateParts } from '../time/etParts';

export const ACTIVITY_PAGE = 50;

export interface ActivityRow {
  id: string;
  userId: string;
  symbol: string;
  action: 'buy' | 'sell';
  price: number | null;
  /** The server's instant as it sent it (the page cursor), or null. */
  createdAt: string | null;
}

/** One page of rows, or null when it is not an array or any row is malformed (a half-read page is a failed read). */
export function parseActivity(data: unknown): ActivityRow[] | null {
  if (!Array.isArray(data)) return null;
  const out: ActivityRow[] = [];
  for (const raw of data) {
    if (!raw || typeof raw !== 'object') return null;
    const r = raw as { id?: unknown; user_id?: unknown; symbol?: unknown; action?: unknown; price?: unknown; created_at?: unknown };
    if (typeof r.id !== 'string' || typeof r.user_id !== 'string' || typeof r.symbol !== 'string') return null;
    if (r.action !== 'buy' && r.action !== 'sell') return null;
    const price = r.price == null ? null : Number(r.price);
    out.push({
      id: r.id,
      userId: r.user_id,
      symbol: r.symbol,
      action: r.action,
      price: price !== null && Number.isFinite(price) ? price : null,
      createdAt: typeof r.created_at === 'string' ? r.created_at : null,
    });
  }
  return out;
}

export function activityArgs(leagueId: string, cursor: ActivityRow | null): { p_league_id: string; p_before_at: string | null; p_before_id: string | null; p_limit: number } {
  return { p_league_id: leagueId, p_before_at: cursor?.createdAt ?? null, p_before_id: cursor?.id ?? null, p_limit: ACTIVITY_PAGE };
}

/** A full page means there may be more; a short one is the end. */
export function hasMoreActivity(page: readonly ActivityRow[]): boolean {
  return page.length >= ACTIVITY_PAGE;
}

/** `more` appended to what is shown, dropping any row already there (a row the cursor repeats never shows twice). */
export function appendActivity(rows: readonly ActivityRow[], more: readonly ActivityRow[]): ActivityRow[] {
  const seen = new Set(rows.map((r) => r.id));
  return [...rows, ...more.filter((r) => !seen.has(r.id))];
}

export interface TradeLine {
  symbol: string;
  price: number | null;
}

export interface ActivityCard {
  key: string;
  userId: string;
  /** "10:02 AM PT" (the phone's zone, labelled), or null when the row carries no time. */
  time: string | null;
  buy: TradeLine | null;
  sell: TradeLine | null;
}

export interface ActivityDay {
  /** YYYY-MM-DD on the phone's own calendar (its zone), or '' for rows with no time. */
  date: string;
  /** "MON, NOV 23", or null for rows with no time. */
  label: string | null;
  cards: ActivityCard[];
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n: number) => String(n).padStart(2, '0');

/** A row's local day, minute and time in the phone's zone (plan 2026-11-10-local-time-zone: the day a player reads follows the
 * phone's date; a trade at 8:30 PM ET sits under the NEXT day in London). Validated h23 parts (lib/time/localTime.ts). */
function localMoment(iso: string | null, zone: string): { date: string; minute: string; time: string } | null {
  if (!iso) return null;
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  const z = displayZone(zone);
  const p = zonedParts(at, z);
  if (!p) return null;
  const date = `${p.year}-${pad(p.month)}-${pad(p.day)}`;
  const h12 = p.hour % 12 === 0 ? 12 : p.hour % 12;
  return { date, minute: `${date}T${pad(p.hour)}:${pad(p.minute)}`, time: `${h12}:${pad(p.minute)} ${p.hour < 12 ? 'AM' : 'PM'} ${zoneLabel(z, at)}` };
}

/** "Mon, Nov 23" for a YYYY-MM-DD date (no time zone maths: it is already a calendar date). Null for anything else. */
export function dayLabel(date: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (mo < 1 || mo > 12) return null;
  return `${WEEKDAYS[new Date(Date.UTC(y, mo - 1, d)).getUTCDay()]}, ${MONTHS[mo - 1]} ${d}`;
}

/**
 * The rows (newest first) under their days on the phone's calendar. A buy and a sale by the same manager in the same minute share a card (a swap, or a
 * filled claim); two buys in one minute never share one. Grouping runs over every loaded row, so a pair split by a page boundary
 * joins once the next page lands.
 */
export function groupActivity(rows: readonly ActivityRow[], zone: string): ActivityDay[] {
  const days: ActivityDay[] = [];
  const open = new Map<string, ActivityCard[]>();
  for (const row of rows) {
    const at = localMoment(row.createdAt, zone);
    const date = at?.date ?? '';
    let day = days.find((d) => d.date === date);
    if (!day) {
      day = { date, label: at ? (dayLabel(date)?.toUpperCase() ?? null) : null, cards: [] };
      days.push(day);
    }
    const line: TradeLine = { symbol: row.symbol, price: row.price };
    // A row with no time never pairs: nothing says it happened beside another.
    const slot = at ? `${row.userId}|${at.minute}` : null;
    const partner = slot ? open.get(slot)?.find((c) => c[row.action] === null) : undefined;
    if (partner) {
      partner[row.action] = line;
      continue;
    }
    const card: ActivityCard = { key: row.id, userId: row.userId, time: at?.time ?? null, buy: null, sell: null };
    card[row.action] = line;
    day.cards.push(card);
    if (slot) open.set(slot, [...(open.get(slot) ?? []), card]);
  }
  return days;
}

// ── The Claims report ────────────────────────────────────────────────────────────

/** The days that have a report, newest first as the server sent them; null for a reply that is not one. The picker offers ONLY these. */
export function parseReportDays(data: unknown): string[] | null {
  if (!Array.isArray(data)) return null;
  const out: string[] = [];
  for (const raw of data) {
    const date = (raw as { run_date?: unknown } | null)?.run_date;
    if (typeof date !== 'string' || dayLabel(date) === null) return null;
    out.push(date);
  }
  return out;
}

export interface ReportDays {
  /** The server's run_date for each day with a fill, newest first: the key one day's report is asked for by. */
  days: string[];
  /** The date each of those days' claims filled on, where the server said: for the LABEL only. */
  filledOn: Record<string, string>;
}

/**
 * Which calendar names a fill: the MARKET's (Eastern), like "at Friday's close" (Orchestrator, 2026-12-07). This is the one place
 * that chooses. A trading day's window may open the evening before it, so Monday's claims can fill, and read, on Sunday.
 */
function marketDateOf(instant: unknown): string | null {
  if (typeof instant !== 'string' || !Number.isFinite(Date.parse(instant))) return null;
  const p = etDateParts(new Date(instant));
  return p ? `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}` : null;
}

/** "Sun, Dec 6": the day the claims filled, or the run date itself when the server did not say. */
export function reportDateLabel(filledOn: Record<string, string>, runDate: string): string | null {
  return dayLabel(filledOn[runDate] ?? runDate);
}

export interface ReportRow {
  userId: string;
  /** The place in the waiver order the manager was served from; null if the server had none. */
  position: number | null;
  buy: TradeLine;
  sell: TradeLine | null;
}

/** One day's filled claims, in the server's order (the order served). Null on any malformed row. */
export function parseReport(data: unknown): ReportRow[] | null {
  if (!Array.isArray(data)) return null;
  const out: ReportRow[] = [];
  const num = (v: unknown) => (v == null || !Number.isFinite(Number(v)) ? null : Number(v));
  for (const raw of data) {
    if (!raw || typeof raw !== 'object') return null;
    const r = raw as { user_id?: unknown; position?: unknown; symbol?: unknown; price?: unknown; sell_symbol?: unknown; sell_price?: unknown };
    if (typeof r.user_id !== 'string' || typeof r.symbol !== 'string') return null;
    out.push({
      userId: r.user_id,
      position: typeof r.position === 'number' ? r.position : null,
      buy: { symbol: r.symbol, price: num(r.price) },
      // A claim paid from cash names no stock: it has no Sold line.
      sell: typeof r.sell_symbol === 'string' && r.sell_symbol ? { symbol: r.sell_symbol, price: num(r.sell_price) } : null,
    });
  }
  return out;
}

export interface ReportCard {
  userId: string;
  /** "1st", from the manager's FIRST fill of the day; null when the server named no place. */
  place: string | null;
  fills: { buy: TradeLine; sell: TradeLine | null }[];
}

/** One card per manager, in the order they were first served; a second fill by the same manager joins their card. */
export function reportCards(rows: readonly ReportRow[]): ReportCard[] {
  const cards: ReportCard[] = [];
  for (const r of rows) {
    const fill = { buy: r.buy, sell: r.sell };
    const card = cards.find((c) => c.userId === r.userId);
    if (card) card.fills.push(fill);
    else cards.push({ userId: r.userId, place: r.position === null ? null : ordinal(r.position), fills: [fill] });
  }
  return cards;
}

/** The days listed under the date when it opens in place: every report day the server named, except the one shown (it is the list's first row). */
export function otherReportDays(days: readonly string[], shown: string | null): string[] {
  return days.filter((d) => d !== shown);
}

/** A read that carries the league it was made for, or null when it is for another league (or there is none): a result is shown only for the league on screen. */
export function readFor<T extends { leagueId: string }>(read: T | null | undefined, leagueId: string | null): T | null {
  return read && leagueId !== null && read.leagueId === leagueId ? read : null;
}

/** The room the open day card has below its top edge: the window's height, less its top, less the bottom inset and a margin. Never below `min`. */
export function dayCardMaxHeight(windowHeight: number, top: number, bottomInset: number, margin: number, min: number): number {
  return Math.max(min, windowHeight - Math.max(0, top) - bottomInset - margin);
}

/** The day the report shows: the picked one while the server still lists it, else the newest; null with no days. */
export function reportDay(days: readonly string[], picked: string | null): string | null {
  return picked && days.includes(picked) ? picked : (days[0] ?? null);
}

// ── A read's reply, and the three states a screen shows ──────────────────────────────────────

/** `{ data, error }` of a read. supabase-js does not throw on a Postgres error: an `error` is a FAILED read whatever `data` holds. */
export interface Reply {
  data: unknown;
  error: unknown;
}

/** One Activity page, or null when the read FAILED (an `error`, or a body that is not a page). An empty page is `[]`, never null. */
export const readActivityReply = (r: Reply): ActivityRow[] | null => (r.error ? null : parseActivity(r.data));
/** The days that have a report, or null when the read FAILED. No day yet is `[]`, never null. */
export function readReportDaysReply(r: Reply): ReportDays | null {
  const days = r.error ? null : parseReportDays(r.data);
  if (!days) return null;
  const filledOn: Record<string, string> = {};
  for (const raw of r.data as { run_date: string; filled_at?: unknown }[]) {
    const date = marketDateOf(raw.filled_at);
    if (date) filledOn[raw.run_date] = date;
  }
  return { days, filledOn };
}
/** One day's report, or null when the read FAILED. */
export const readReportReply = (r: Reply): ReportRow[] | null => (r.error ? null : parseReport(r.data));

export type ScreenState = 'loading' | 'failed' | 'none' | 'some';

/** League › Activity: failed (the read failed), none ("No buys or sells yet."), some. An empty answer is not a failure. */
export function activityState(read: { status: 'loading' | 'ready' | 'error'; rows: readonly unknown[] }): ScreenState {
  if (read.status === 'loading') return 'loading';
  if (read.status === 'error') return 'failed';
  return read.rows.length === 0 ? 'none' : 'some';
}

/**
 * The Claims report: `days` is undefined while reading, null when the days read FAILED, [] when the server names none. "No claims report yet."
 * is ONLY the empty answer: a failed days read is "failed", never "none", because "none yet" would tell a manager nothing went through when the
 * app does not know. `report` is the shown day's rows (null = that read failed, undefined = still reading).
 */
export function reportState(days: readonly string[] | null | undefined, report: readonly unknown[] | null | undefined): ScreenState {
  if (days === undefined) return 'loading';
  if (days === null) return 'failed';
  if (days.length === 0) return 'none';
  if (report === null) return 'failed';
  return report === undefined ? 'loading' : 'some';
}

/**
 * quoteState: the app's side of the price contract (docs/plans/2026-12-05-prices-in-the-added-hours-spec.md, sections 3 and 5). PURE.
 *
 * `quote` (single) and `ticker-quotes` add `state` (`live_trade`, `from_quotes`, `waiting`), `as_of`, `closes` and `tradable`; nothing
 * is removed. The state comes from the DATA, never the clock, and is never inferred from a price: a reply without a recognised
 * `state` reads as null, and every screen then draws what it drew before. The app shows the new lines only from a reply that
 * carries them (the server does not send them yet; PRODUCT_RULES, Trading, 2026-12-07).
 */
import { COPY } from './moneyCopy';
import { dayLabel } from '../activity/activity';
import { formatLocalTime, localIsoDate } from '../time/localTime';

export type QuoteState = 'live_trade' | 'from_quotes' | 'waiting';

/** One official daily close: its ET trading date and the price. */
export interface OfficialClose {
  date: string;
  close: number;
}

export interface QuoteFields {
  state: QuoteState;
  /** The instant of the trade or quote the price came from; null when the reply's was not an instant. */
  asOf: string | null;
  /** The two most recent official closes, newest first; [] when absent or not read whole. */
  closes: OfficialClose[];
  /** The server's word for the button, held back by the state: a waiting stock is never tradable. */
  tradable: boolean;
}

const STATES: readonly string[] = ['live_trade', 'from_quotes', 'waiting'];
const DATE = /^\d{4}-\d{2}-\d{2}$/;
// An instant: a date AND a time AND a zone. Date.parse also takes "2026-12-08" (as midnight UTC), which would draw a made-up time.
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/;

/** The closes list whole, newest first, or []: a half-read list is never used (it would fix a figure on a guess). */
function parseCloses(raw: unknown): OfficialClose[] {
  if (!Array.isArray(raw)) return [];
  const out: OfficialClose[] = [];
  for (const e of raw as unknown[]) {
    const o = e as { date?: unknown; close?: unknown } | null;
    if (!o || typeof o.date !== 'string' || !DATE.test(o.date) || typeof o.close !== 'number' || !Number.isFinite(o.close) || !(o.close > 0)) return [];
    out.push({ date: o.date, close: o.close });
  }
  for (let i = 1; i < out.length; i++) if (!(out[i - 1].date > out[i].date)) return []; // newest first, one per day
  return out;
}

/** The contract's four fields from one reply body, or null when it carries no recognised `state`. */
export function parseQuoteFields(body: unknown): QuoteFields | null {
  const d = body as Record<string, unknown> | null;
  if (!d || typeof d !== 'object') return null;
  const state = typeof d.state === 'string' && STATES.includes(d.state) ? (d.state as QuoteState) : null;
  if (state === null) return null;
  const asOf = typeof d.as_of === 'string' && INSTANT.test(d.as_of) && Number.isFinite(Date.parse(d.as_of)) ? d.as_of : null;
  // A waiting stock is never tradable, whatever the field says; the others are unless the server holds one back.
  const tradable = state !== 'waiting' && d.tradable !== false;
  return { state, asOf, closes: parseCloses(d.closes), tradable };
}

/**
 * The batch `quote`'s `states: { SYM: state }` (spec section 3) by symbol. A symbol whose value is not a recognised state is left out,
 * and so is a body that is not a plain object (an older server sends none): a missing state is never read as `waiting` or as live.
 */
export function parseQuoteStates(raw: unknown): Record<string, QuoteState> {
  const out: Record<string, QuoteState> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [sym, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'string' && STATES.includes(v)) out[sym] = v as QuoteState;
  }
  return out;
}

/**
 * The batch `quote`'s `closes: { SYM: [{ date, close }, ...] }` (spec section 3, DECIDED 2026-12-10) by symbol: each list read by the
 * single quote's rule (whole, newest first, or not at all). A symbol whose list is malformed or empty is left out, so Home prices it
 * from its bars as before; a body that is not a plain object (every server before the price work) reads as empty. Never a zero close.
 */
export function parseQuoteCloses(raw: unknown): Record<string, OfficialClose[]> {
  const out: Record<string, OfficialClose[]> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [sym, v] of Object.entries(raw as Record<string, unknown>)) {
    const closes = parseCloses(v);
    if (closes.length > 0) out[sym] = closes;
  }
  return out;
}

const DAY_MS = 86_400_000;
const dayNumber = (iso: string): number => Date.parse(`${iso}T00:00:00Z`) / DAY_MS;

/**
 * "Last trade ..." under the price of a WAITING stock, by how old the trade is, counted in calendar days in the phone's zone
 * (Giorgio, 2026-12-09): the same day is the time ("Last trade 12:58 PM PT"); the last six days add the weekday ("Last trade Fri
 * 12:58 PM PT", the app's own day-and-time form); older is the date alone ("Last trade Mon, Nov 30", the Claims report's form).
 * A trade ahead of the clock, or a clock that cannot be read, draws the time alone. Null for any other state or an unreadable time.
 */
export function lastTradeLine(fields: QuoteFields | null, zone: string, now: Date): string | null {
  if (!fields || fields.state !== 'waiting' || !fields.asOf) return null;
  const tradeDay = localIsoDate(fields.asOf, zone);
  const today = localIsoDate(now, zone);
  const age = tradeDay && today ? dayNumber(today) - dayNumber(tradeDay) : 0;
  if (age >= 7) {
    const date = tradeDay ? dayLabel(tradeDay) : null;
    if (date) return COPY.lastTrade(date);
  }
  const time = formatLocalTime(fields.asOf, zone, { weekday: age >= 1 });
  return time ? COPY.lastTrade(time) : null;
}

/** "Buying waits for a live price." / "Selling waits for a live price.": under the greyed Review button. */
export function waitLine(side: 'buy' | 'sell'): string {
  return side === 'buy' ? COPY.buyingWaits : COPY.sellingWaits;
}

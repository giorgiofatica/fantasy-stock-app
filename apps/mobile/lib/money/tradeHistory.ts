/**
 * tradeHistory: the Trade history list (3e), as pure data. The caller's own
 * trades and draft picks, newest first, filtered (All / Buys / Sells / Draft),
 * grouped by ET trading week, and paged. The UI pages the list; nothing here
 * truncates it, and a page boundary never drops or repeats a row.
 */
import { etDateParts } from '../time/etParts';
import { formatLocalDate, formatLocalTime } from '../time/localTime';
import type { LedgerActivityRow } from './portfolioLedger';

export type HistoryFilter = 'all' | 'buys' | 'sells' | 'draft';

export interface HistoryItem {
  id: string;
  kind: 'draft' | 'trade';
  action: string;
  symbol: string;
  quantity: number;
  price: number | null;
  total: number | null;
  occurredAt: string;
  /** "Thu 10:38 AM PT": the phone's own weekday, time and zone (plan 2026-11-10-local-time-zone). */
  timeLabel: string | null;
}

/** At one instant a buy lists before a sale, and both before anything else (a draft pick). */
function tieRank(action: string): number {
  return action === 'buy' ? 0 : action === 'sell' ? 1 : 2;
}

export function historyItems(activity: LedgerActivityRow[], userId: string, filter: HistoryFilter, zone: string): HistoryItem[] {
  return activity
    .filter((a) => a.user_id === userId)
    .filter((a) => {
      if (filter === 'all') return true;
      if (filter === 'draft') return a.kind === 'draft';
      if (filter === 'buys') return a.kind === 'trade' && a.action === 'buy';
      return a.kind === 'trade' && a.action === 'sell';
    })
    .map((a) => ({
      id: `${a.kind}:${a.occurred_at}:${a.symbol}:${a.quantity}:${a.action}`,
      kind: a.kind,
      action: a.action,
      symbol: a.symbol,
      quantity: a.quantity,
      price: a.price,
      total: a.total_value,
      occurredAt: a.occurred_at,
      timeLabel: formatLocalTime(a.occurred_at, zone, { weekday: true }),
    }))
    // Newest first. A swap writes its sale and its buy at one instant: the tie keeps the buy above the sale (the plan's step 10), whichever order the rows arrive in.
    .sort((x, y) => (y.occurredAt < x.occurredAt ? -1 : y.occurredAt > x.occurredAt ? 1 : tieRank(x.action) - tieRank(y.action)));
}


export interface HistoryPage<T> {
  items: T[];
  page: number;
  pageCount: number;
  hasMore: boolean;
}

/** One page of a list. Pages are contiguous: concatenating them yields the whole list, once. */
export function pageOf<T>(items: T[], page: number, size: number): HistoryPage<T> {
  const pageSize = Math.max(1, Math.floor(size));
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  const p = Math.min(Math.max(0, Math.floor(page)), pageCount - 1);
  const start = p * pageSize;
  return { items: items.slice(start, start + pageSize), page: p, pageCount, hasMore: p < pageCount - 1 };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Sep 13": the ET calendar day of an instant, from validated parts (never Intl's locale text). Null if unreadable. */
export function monthDayLabel(iso: string): string | null {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  const p = etDateParts(at);
  if (!p) return null;
  return `${MONTHS[p.month - 1]} ${p.day}`;
}

/** The Monday (ET, YYYY-MM-DD) of the trading week a timestamp falls in. */
function weekMondayEt(iso: string): string | null {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  const p = etDateParts(at);
  if (!p) return null;
  const dow = new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay();
  const back = (dow + 6) % 7;
  const monday = new Date(Date.UTC(p.year, p.month - 1, p.day - back));
  return monday.toISOString().slice(0, 10);
}

export interface HistorySection {
  key: string;
  /** "Draft · Sep 13", "This week", or "Week of Sep 29". */
  title: string;
  items: HistoryItem[];
}

/**
 * Trades grouped by ET trading week (newest first; weeks are the market's), and the draft picks in one
 * "Draft" section, named by the draft's day on the phone's own calendar (`zone`). `todayEt` is the caller's current ET date (YYYY-MM-DD).
 */
export function groupHistory(items: HistoryItem[], todayEt: string, zone: string): HistorySection[] {
  const thisWeek = weekMondayEt(`${todayEt}T12:00:00Z`);
  const sections = new Map<string, HistorySection>();
  for (const it of items) {
    if (it.kind === 'draft') {
      const key = 'draft';
      if (!sections.has(key)) {
        // An unreadable date names no day rather than inventing one.
        const day = formatLocalDate(it.occurredAt, zone, { weekday: 'none' });
        sections.set(key, { key, title: day ? `Draft · ${day}` : 'Draft', items: [] });
      }
      sections.get(key)!.items.push(it);
      continue;
    }
    const monday = weekMondayEt(it.occurredAt);
    if (!monday) continue;
    const key = `week:${monday}`;
    if (!sections.has(key)) {
      const day = monthDayLabel(`${monday}T12:00:00Z`);
      sections.set(key, { key, title: monday === thisWeek ? 'This week' : day ? `Week of ${day}` : 'Earlier', items: [] });
    }
    sections.get(key)!.items.push(it);
  }
  return [...sections.values()];
}

export type HistoryRow =
  | { kind: 'header'; key: string; title: string }
  | { kind: 'item'; item: HistoryItem };

/**
 * The list the screen renders: each section's header, then its items. Items
 * arrive newest first, and the picks are the oldest, so each section is
 * contiguous and a header is emitted once where its section starts.
 */
export function historyRows(items: HistoryItem[], todayEt: string, zone: string): HistoryRow[] {
  const rows: HistoryRow[] = [];
  for (const s of groupHistory(items, todayEt, zone)) {
    rows.push({ kind: 'header', key: s.key, title: s.title });
    for (const item of s.items) rows.push({ kind: 'item', item });
  }
  return rows;
}

/** The caller's current ET calendar date (YYYY-MM-DD), or null when the clock can't be read as ET. */
export function todayEtIso(now: Date = new Date()): string | null {
  const p = etDateParts(now);
  if (!p) return null;
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

/** A row's amount: the ledger's total when it has one, else shares × price (the same number,
 * derived — never shown as $0 when the price is unknown: null). */
export function historyTotal(item: Pick<HistoryItem, 'total' | 'quantity' | 'price'>): number | null {
  if (item.total != null) return item.total;
  if (item.price == null) return null;
  return Math.round(item.quantity * item.price * 100) / 100;
}

/** A row's shares-at-a-price detail, as shown ("1 sh at $1.23") and as VoiceOver reads it
 * ("1 share at $1.23"): read aloud, "sh" is spelled out as the letters S H. Singular only for
 * a count shown as exactly 1 ("0.5 shares", "2 shares"). */
export function historyShareDetail(quantityText: string, priceText: string | null): { text: string; spoken: string } {
  const at = priceText ? ` at ${priceText}` : '';
  return { text: `${quantityText} sh${at}`, spoken: `${quantityText} ${quantityText === '1' ? 'share' : 'shares'}${at}` };
}

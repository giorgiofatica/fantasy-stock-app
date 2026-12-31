/**
 * THE ADDED HOURS (not a test): what the market looks like outside the regular session, and what the price supplier
 * answers on every feed but `iex`, whichever schedule the app has in force (docs/plans/2026-12-05-prices-in-the-added-hours-spec.md, sections 2, 4 and 7).
 *
 * One history of trades, thinner outside the regular session, and one of overnight quotes. Everything is a pure
 * function of (seed, stock, time). The supplier's replies are made from it, and so is the simulator's own answer to
 * "what is this stock's price now, and may it be traded?" and "what are the week's first and last price?". None of it
 * reads the app's code.
 *
 * THE WINDOW. Trading day D runs from 9:00 PM ET the evening before to 8:00 PM ET on D, Monday to Friday. So the week
 * opens on Sunday at 9 PM, closes on Friday at 8 PM, and pauses from 8 to 9 PM in between. A half day's window ends at
 * 5:00 PM; a holiday has none, so the evening before it is closed too.
 *
 * WHAT EACH FEED SHOWS, as measured on the free plan (spec section 2), and what is only assumed:
 *   iex        trades and quotes of the regular session only; frozen from 4:00 PM until 9:30 AM (measured, but for
 *              8:00 to 9:30 AM, which nobody has measured).
 *   overnight  quotes from 8:00 PM to 4:00 AM ET. A busy stock's is seconds old and a fraction of a percent wide; a
 *              rarely traded one's is half an hour old or more and 30% wide. At 4:00 AM one last, wide quote, which
 *              then stays there all day (measured). Its trades are 15 minutes late. The stocks in between are invented:
 *              now and then their quote fails one test and passes the others, and not by much: 90 seconds to 5 minutes
 *              old, 1.5% to 3% wide, or with nothing at all on one side. And now and then it is for one to four shares, on
 *              one side or on both, and as good as any other: how many shares a side shows does not matter.
 *              SIZES, as measured on 2026-12-28 from 9:00 to 9:05 PM ET: stocks above $250 show 40 to 71 shares a side
 *              (40 is their round lot), stocks of about $12 103 to 144. Prices here run from $20 to $200, so half of the
 *              stocks above $100 keep a 40-share lot too, as one does that was above $250 when its lot was last set.
 *   sip        history only, every trade of every hour once it is 15 minutes old; a request that reaches into the
 *              last 15 minutes answers 403 (measured). It holds the night, 9 PM to 4 AM (measured 2026-12-28). A
 *              quote's size later in the night, and of a stock under $10, is assumed. `answers` plays
 *              both the other way.
 * So a stock has a live price from 9 PM to 4 AM if it is busy, from 9:30 AM to 4 PM as today, and never in between.
 */
import { etWallClockToUtc } from '../../functions/_shared/week-window.ts';
import { closeEt, isSession } from './market_days.ts';

const MIN = 60_000, HOUR = 3_600_000, DAY = 86_400_000;
const JSON_H = { 'content-type': 'application/json' };

export function hash(...parts: (string | number)[]): number {
  let h = 2166136261;
  for (const ch of parts.join('|')) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; }
  h ^= h >>> 15; h = Math.imul(h, 2246822519) >>> 0; h ^= h >>> 13; h = Math.imul(h, 3266489917) >>> 0; h ^= h >>> 16;
  return h >>> 0;
}

export type Hours = 'regular' | 'extended';
/** How much a stock trades outside the regular session. `day`: its exchange has no overnight session at all. */
export type Kind = 'busy' | 'middle' | 'rare' | 'day' | /** It trades in the regular session only. */ 'shut';
/** What the supplier answers where nobody has measured it: as assumed below, or the other way in one of the two things that matter most. */
export const ANSWERS = ['usual', 'no-night-history', 'small-quotes'] as const;
export type Answers = typeof ANSWERS[number];
export interface Trade { t: number; p: number }
/** What a stock's price is at a moment: `live` may be traded on, a price that is not live is its last real trade. */
export interface PriceNow { price: number; live: boolean; at: number }
/** The ways a quote is no live price: a side with no price or no shares, its age, how far apart its two sides are. */
export type QuoteTest = 'empty' | 'old' | 'wide';

const PARTS = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit' });
const REG_OPEN = 9 * 60 + 30, NIGHT_ENDS = 4 * 60, NIGHT_QUOTES = 20 * 60;
/** The rule of spec section 4, as the simulator's own numbers: a change to the app's must be a change here too. */
const QUOTE_AGE = 60_000, QUOTE_SPREAD = 0.01;
/** A trade outside the regular session is readable this long after it was made. */
export const LATE = 15 * MIN;
/** The week's edges are read this long after their moment (spec section 7). */
export const EDGE_READ = 20 * MIN;

/** An overnight quote: when it was made, and the price and the shares of its two sides. */
export interface Quote { t: number; bp: number; ap: number; bs: number; as: number }
/** The tests on a quote at `ms`: its middle, the tests it fails, and by how many times each limit (an empty side has no more or less: 2). Exactly at a limit passes. */
export function judge(q: Quote, ms: number): { price: number; at: number; fails: QuoteTest[]; past: Record<QuoteTest, number> } {
  const mid = (q.bp + q.ap) / 2;
  const past = { old: (ms - q.t) / QUOTE_AGE, wide: (q.ap - q.bp) / mid / QUOTE_SPREAD, empty: Math.min(q.bp, q.ap, q.bs, q.as) > 0 ? 0 : 2 };
  return { price: Math.round(mid * 100) / 100, at: q.t, fails: (['empty', 'old', 'wide'] as const).filter((k) => past[k] > 1), past };
}

const shift = (date: string, n: number) => new Date(Date.parse(`${date}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);

export class AddedHours {
  private windows = new Map<string, [number, number] | null>();
  private parts = new Map<number, { date: string; minute: number }>();
  private lasts = new Map<string, Trade | null>();
  constructor(
    private seed: number,
    /** The price of a stock in a minute, whatever the hour. */ private tape: (sym: string, minuteMs: number) => number,
    /** Does the stock trade at all then? (an injected spell without a price) */ private hasPrice: (sym: string, ms: number) => boolean,
    /** The regular session's last price before a day. */ private closeBefore: (sym: string, date: string) => number,
    /** Is the stock's price planned then? Every trade is at that price. */ private planned: (sym: string, minuteMs: number) => boolean = () => false,
    /** Is the supplier leaving the stock out of its answers then, though it has traded? */ readonly leftOut: (sym: string, ms: number) => boolean = () => false,
    /** The last trade on `iex` at or before a moment. */ private lastIex: (sym: string, ms: number) => Trade = (s, ms) => { const t = Math.floor(ms / MIN) * MIN; return { t, p: this.tape(s, t) }; },
    /** Is the stock in a spell without a trade on any exchange? */ private silent: (sym: string, minuteMs: number) => boolean = () => false,
    /** Is a minute's last trade a specially priced one (3% off)? The trade history has it, and no bar does. */ private odd: (sym: string, minuteMs: number) => boolean = () => false,
  ) {}

  /** Out of 20 stocks, how many are quoted all night. A scenario that needs many of them says so before anything is priced. */
  busy = 9;
  /** `no-night-history`: the all-exchange history has no trade from 8 PM to 4 AM. `small-quotes`: every overnight quote is for one to four shares, or has nothing on one side; as good as any other. Set before anything is priced. */
  answers: Answers = 'usual';
  private readonly shut = new Map<string, number>();
  /** From `ms` on the stock trades only in the regular session. Nothing before it changes, so a season may say so for a stock somebody holds. */
  shutFrom(sym: string, ms: number) { this.shut.set(sym, ms); }
  kind(sym: string, ms = Infinity): Kind {
    const from = this.shut.get(sym);
    if ((from !== undefined && ms >= from) || hash(this.seed, sym, 'shut') % 20 === 0) return 'shut';
    const k = hash(this.seed, sym, 'kind') % 20;
    return k < this.busy ? 'busy' : k < 14 ? 'middle' : k < 18 ? 'rare' : 'day';
  }

  // ── the window ────────────────────────────────────────────────────────────────────────────
  private et(ms: number) {
    const key = Math.floor(ms / MIN);
    let v = this.parts.get(key);
    if (!v) {
      const o: Record<string, string> = {};
      for (const p of PARTS.formatToParts(new Date(ms))) o[p.type] = p.value;
      v = { date: `${o.year}-${o.month}-${o.day}`, minute: Number(o.hour) * 60 + Number(o.minute) };
      if (this.parts.size > 200_000) this.parts.clear();
      this.parts.set(key, v);
    }
    return v;
  }
  /** Trading day D's window, or null when D is no trading day. */
  window(day: string): [number, number] | null {
    let w = this.windows.get(day);
    if (w === undefined) {
      w = isSession(day) ? [etWallClockToUtc(shift(day, -1), '21:00').getTime(), etWallClockToUtc(day, closeEt(day) === '13:00' ? '17:00' : '20:00').getTime()] : null;
      this.windows.set(day, w);
    }
    return w;
  }
  /** The trading day whose window is open at `ms`, or null. */
  sessionAt(ms: number): { date: string; open: number; close: number } | null {
    const d = this.et(ms).date;
    for (const day of [d, shift(d, 1)]) {
      const w = this.window(day);
      if (w && ms >= w[0] && ms < w[1]) return { date: day, open: w[0], close: w[1] };
    }
    return null;
  }
  /** The first window that opens after `ms`. */
  nextSession(ms: number): { date: string; open: number } {
    for (let i = 0, d = this.et(ms).date; i < 10; i++, d = shift(d, 1)) { const w = this.window(d); if (w && w[0] > ms) return { date: d, open: w[0] }; }
    throw new Error('added hours: no window within 10 days');
  }
  /** Inside the regular session, 9:30 AM to 4:00 PM ET. */
  regular(ms: number): boolean { const e = this.et(ms); return isSession(e.date) && e.minute >= REG_OPEN && e.minute < Number(closeEt(e.date).slice(0, 2)) * 60; }
  /** Is the overnight feed quoting? 8 PM to 4 AM, on the evenings before a trading day. */
  private night(ms: number): boolean { const e = this.et(ms); return e.minute >= NIGHT_QUOTES ? isSession(shift(e.date, 1)) : e.minute < NIGHT_ENDS && isSession(e.date); }

  // ── trades ────────────────────────────────────────────────────────────────────────────────
  /** The trades of a minute, in time order: one a minute in the regular session, as today, and a few or none outside it. */
  trades(sym: string, minuteMs: number): Trade[] {
    if (!this.hasPrice(sym, minuteMs) || this.silent(sym, minuteMs)) return [];
    if (this.regular(minuteMs)) return [{ t: minuteMs, p: this.tape(sym, minuteMs) }];
    if (!this.sessionAt(minuteMs)) return [];
    const kind = this.kind(sym, minuteMs), night = this.night(minuteMs);
    if (kind === 'shut' || (night && kind === 'day')) return [];
    // spells of three hours without a single trade
    const quiet = { busy: 5, middle: 25, rare: 60, day: 25 }[kind];
    if (hash(this.seed, sym, 'quiet', Math.floor(minuteMs / (3 * HOUR))) % 100 < quiet) return [];
    const per1000 = night ? { busy: 250, middle: 60, rare: 8, day: 0 }[kind] : { busy: 600, middle: 200, rare: 30, day: 200 }[kind];
    if (hash(this.seed, sym, 'trades', minuteMs / MIN) % 1000 >= per1000) return [];
    const base = this.tape(sym, minuteMs), n = 1 + (hash(this.seed, sym, 'n', minuteMs / MIN) % 3);
    const at = Array.from({ length: n }, (_, i) => hash(this.seed, sym, 'at', minuteMs / MIN, i) % MIN).sort((a, b) => a - b);
    if (this.planned(sym, minuteMs)) return at.map((o) => ({ t: minuteMs + o, p: base }));
    return at.map((o, i) => ({ t: minuteMs + o, p: Math.max(1, Math.round(base * (1 + ((hash(this.seed, sym, 'by', minuteMs / MIN, i) % 21) - 10) / 10_000) * 100) / 100) }));
  }
  /** What the all-exchange history has of a minute: its trades, unless this supplier leaves the night out. The week's edges are read from it. */
  private history(sym: string, minuteMs: number): Trade[] { return this.answers === 'no-night-history' && this.night(minuteMs) ? [] : this.trades(sym, minuteMs); }
  private bar(sym: string, minuteMs: number) {
    const ps = this.history(sym, minuteMs).map((x) => x.p);
    return ps.length ? { t: new Date(minuteMs).toISOString(), o: ps[0], h: Math.max(...ps), l: Math.min(...ps), c: ps[ps.length - 1], v: 100 * ps.length } : null;
  }
  /** The last trade at or before `ms`, up to nine days back. `only`: of the minutes that pass it. */
  private lastTrade(sym: string, ms: number, only: 'any' | 'night' = 'any'): Trade | null {
    const key = `${sym}|${ms}|${only}`;
    let out = this.lasts.get(key);
    if (out !== undefined) return out;
    out = null;
    for (let m = Math.floor(ms / MIN) * MIN, i = 0; i < 9 * 1440; i++, m -= MIN) {
      if (only === 'night' && !this.night(m)) continue;
      const t = (only === 'night' ? this.trades(sym, m) : this.history(sym, m)).filter((x) => x.t <= ms).pop();
      if (t) { out = t; break; }
    }
    if (this.lasts.size > 20_000) this.lasts.clear();
    this.lasts.set(key, out);
    return out;
  }
  /** The first trade in [from, to], or null. */
  firstTrade(sym: string, from: number, to: number): Trade | null {
    for (let m = Math.floor(from / MIN) * MIN; m <= to; m += MIN) { const t = this.history(sym, m).find((x) => x.t >= from && x.t <= to); if (t) return t; }
    return null;
  }

  // ── overnight quotes ──────────────────────────────────────────────────────────────────────
  /** The overnight feed's latest quote at `ms`, or null when it never had one. The two sides sit a whole number of cents either side of the price. */
  private quote(sym: string, ms: number): Quote | null {
    const kind = this.kind(sym, ms);
    if (kind === 'day' || kind === 'shut' || !this.hasPrice(sym, ms)) return null;
    let t: number, wide: number, few = false, bare = false, shares = 10; // `shares`: of a quote that is not fresh
    const roll = hash(this.seed, sym, 'quote', Math.floor(ms / MIN)) % 1000, price = this.tape(sym, Math.floor(ms / MIN) * MIN);
    const lot40 = price > 250 || (price >= 100 && hash(this.seed, sym, 'lot') % 2 === 0);
    if (this.night(ms)) {
      const tick = Math.floor(ms / 20_000);
      // a middling stock has a fresh, narrow quote about half of the time
      const fresh = kind === 'busy' || (kind === 'middle' && hash(this.seed, sym, 'awake', Math.floor(ms / HOUR)) % 2 === 0);
      // and now and then one that fails a single test: a middling stock's minutes old, a little wide or empty on one side, a rare one's 30% wide; and one for a handful of shares, which passes
      const handful = kind === 'middle' && roll % 8 === 0, emptySide = kind === 'middle' && (roll % 8 === 4 || roll % 8 === 6), minutesOld = kind === 'middle' && roll % 4 === 1, bitWide = kind === 'middle' && roll % 8 === 2, justWide = kind === 'rare' && roll % 4 === 0;
      t = fresh && minutesOld ? ms - (90 + (roll % 200)) * 1000 : fresh || justWide ? tick * 20_000 - (roll % 17) * 1000 : ms - (31 + (roll % 200)) * MIN;
      wide = fresh && bitWide ? 0.015 + (roll / 1000) * 0.015 : fresh ? (kind === 'busy' ? (lot40 ? 0.001 + (roll / 1000) * 0.0025 : 0.0001 + (roll / 1000) * 0.003) : 0.002 + (roll / 1000) * 0.006) : 0.30 + (roll % 70) / 1000;
      few = fresh && handful; bare = fresh && emptySide; shares = fresh ? 0 : justWide ? 200 : 10;
    } else {
      // stopped at 4:00 AM on one last wide quote
      let d = this.et(ms).date;
      while (!isSession(d) || etWallClockToUtc(d, '04:00').getTime() > ms) d = shift(d, -1);
      t = etWallClockToUtc(d, '04:00').getTime(); wide = 0.11; shares = 100;
    }
    const mid = this.tape(sym, Math.floor(t / MIN) * MIN), half = Math.max(1, Math.round(mid * wide * 50));
    const bp = (Math.round(mid * 100) - half) / 100, ap = (Math.round(mid * 100) + half) / 100, which = Math.floor(roll / 8) % 3; // a handful on both sides, or on one
    const all = this.answers === 'small-quotes' && this.night(ms);
    const size = (side: 'bid' | 'ask') => {
      const n = hash(this.seed, sym, side, Math.floor(ms / MIN));
      if (bare && (which === 1) === (side === 'bid')) return 0;
      if (all || (few && which !== (side === 'bid' ? 1 : 2))) return 1 + (n % 4);
      return shares || (lot40 ? 40 + (n % 32) : price < 25 ? 103 + (n % 42) : 100 * (1 + (n % 9)));
    };
    return { t, bp, ap, bs: size('bid'), as: size('ask') };
  }

  // ── the simulator's own answers ───────────────────────────────────────────────────────────
  /**
   * The stock's price at `ms` by the rule of spec section 4: the regular session's own price inside it; outside it the
   * middle of a quote that is fresh, narrow and has both sides; else its last real trade that can be read by then, which
   * is not a live price. Null: it has none.
   */
  now(sym: string, ms: number): PriceNow | null {
    if (!this.hasPrice(sym, ms)) return null;
    const live = this.live(sym, ms);
    return live ?? this.lastReal(sym, ms);
  }
  /** The stock's last real trade that can be read by `ms`: its price then without a live one. Null: it has none. */
  lastReal(sym: string, ms: number): PriceNow | null {
    const seen = [this.lastTrade(sym, ms - LATE - MIN), this.lastTrade(sym, ms - LATE, 'night'), this.lastIex(sym, ms)].filter((t): t is Trade => t !== null);
    if (!seen.length) return null;
    const last = seen.reduce((a, b) => (b.t > a.t ? b : a));
    return { price: last.p, live: false, at: last.t };
  }
  /** The stock's live price at `ms`, or null: nobody may trade on it then. */
  live(sym: string, ms: number): PriceNow | null {
    if (!this.hasPrice(sym, ms)) return null;
    if (this.regular(ms)) { const x = this.lastIex(sym, ms); return { price: x.p, live: true, at: x.t }; }
    const q = this.judged(sym, ms);
    return q && !q.fails.length ? { price: q.price, live: true, at: q.at } : null;
  }
  /** The latest overnight quote's middle, which of the tests it fails, and by how many times its limit. */
  private judged(sym: string, ms: number) {
    const q = this.quote(sym, ms);
    return q && judge(q, ms);
  }
  /** Outside the regular session: is the stock's price a live one from a quote for a handful of shares, on one side at least? */
  handful(sym: string, ms: number): boolean { const q = !this.regular(ms) && this.live(sym, ms) ? this.quote(sym, ms) : null; return !!q && Math.min(q.bs, q.as) <= 4; }
  /** Outside the regular session: the only test the stock's quote fails, by how many times the limit, and the price it would have had without that test. Null: it is live, or fails more than one. */
  failsOnly(sym: string, ms: number): { test: QuoteTest; past: number; price: number } | null {
    const q = this.hasPrice(sym, ms) && !this.regular(ms) ? this.judged(sym, ms) : null;
    return q?.fails.length === 1 ? { test: q.fails[0], past: q.past[q.fails[0]], price: q.price } : null;
  }
  /** The regular open of the week's first trading day, plus ten minutes: how long a stock may wait for its first trade. */
  startDeadline(weekOpen: number): number {
    let d = this.et(weekOpen + 3 * HOUR).date;
    while (!isSession(d)) d = shift(d, 1);
    return Math.max(weekOpen, etWallClockToUtc(d, '09:30').getTime()) + 10 * MIN;
  }
  /** The week's first price: the first trade from the window's opening, waiting no later than the deadline; else the last regular close before it. */
  weekStart(sym: string, weekOpen: number): number {
    const t = this.firstTrade(sym, weekOpen, this.startDeadline(weekOpen) + MIN - 1); // the bar of the deadline's own minute counts
    return t ? t.p : this.closeBefore(sym, this.et(weekOpen + 3 * HOUR).date);
  }
  /** The week's last price: its last trade before the window closes. NaN when it had none all week. */
  weekEnd(sym: string, weekOpen: number, weekClose: number): number {
    for (let m = Math.floor((weekClose - 1) / MIN) * MIN; m >= weekOpen; m -= MIN) { const t = this.history(sym, m).pop(); if (t) return t.p; }
    return NaN;
  }

  // ── the supplier ──────────────────────────────────────────────────────────────────────────
  /** The reply of a feed other than `iex` to a request for the latest trade or quote, of one stock or of many, or for minute history; null for anything else. */
  reply(path: string, q: URLSearchParams, now: number, feed: string, has: (s: string) => boolean, time: (v: string | null, dflt: number, edge: 'start' | 'end') => number): Response | null {
    const send = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: JSON_H });
    const names = () => [...new Set((q.get('symbols') ?? '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean))].sort();
    const m = /^\/stocks\/(?:([^/]+)\/)?(trades|quotes)\/latest$/.exec(path);
    if (m) {
      // it answers these (15 minutes late), but the app never asks and nothing plays it: an error, not "no quote"
      if (feed === 'delayed_sip') return send({ message: 'price world: the latest price of delayed_sip is not played' }, 400);
      // the paid feeds: refused on the free plan, on every measuring run
      if (feed === 'sip' || feed === 'boats') return send({ message: 'subscription does not permit querying recent SIP data' }, 403);
      const latest = (s: string) => {
        if (feed !== 'overnight' || !has(s)) return null;
        if (m[2] === 'trades') { const t = this.lastTrade(s, now - LATE, 'night'); return t && { t: new Date(t.t).toISOString(), p: t.p, s: 100, x: 'V' }; }
        const x = this.quote(s, now);
        return x && { t: new Date(x.t).toISOString(), bp: x.bp, ap: x.ap, bs: x.bs, as: x.as };
      };
      // many stocks: one that has none is left out. NOT MEASURED on this feed: it is the shape of the `iex` reply
      if (!m[1]) return send({ [m[2]]: Object.fromEntries(names().map((s) => [s, latest(s)] as const).filter(([, x]) => x)) });
      const s = decodeURIComponent(m[1]).toUpperCase(), x = latest(s), kind = m[2].slice(0, -1);
      return x ? send({ symbol: s, [kind]: x }) : send({ message: `no ${kind} found for ${s}` }, 404);
    }
    const h = /^\/stocks\/(?:([^/]+)\/)?(bars|trades)$/.exec(path);
    if (!h) return null;
    if (feed === 'delayed_sip') return send({ message: 'invalid feed: delayed_sip' }, 400);
    const from = time(q.get('start'), now - 5 * DAY, 'start');
    let to = time(q.get('end'), now, 'end');
    if (q.get('end') && to > now - LATE) return send({ message: 'subscription does not permit querying recent SIP data' }, 403);
    if (h[2] === 'bars' && (q.get('timeframe') ?? '1Day') !== '1Min') return null; // day bars: price_world.ts has them, and stops them at the same 15 minutes
    to = Math.min(to, now - LATE);
    const desc = q.get('sort') === 'desc', limit = Number(q.get('limit') ?? 10_000);
    const rows = (s: string) => {
      const out: unknown[] = [];
      if (!has(s)) return out;
      const add = (at: number) => {
        if (h[2] === 'bars') { const b = at >= from && at <= to ? this.bar(s, at) : null; if (b) out.push(b); return; }
        const ts = this.history(s, at).filter((t) => t.t >= from && t.t <= to).map((t) => ({ t: new Date(t.t).toISOString(), p: t.p, s: 100, x: 'V' }));
        if (ts.length && this.odd(s, at)) ts[ts.length - 1].p = Math.round(ts[ts.length - 1].p * 103) / 100;
        out.push(...(desc ? ts.reverse() : ts));
      };
      const first = Math.floor(from / MIN) * MIN, last = Math.floor(to / MIN) * MIN;
      if (desc) for (let at = last; at >= first && out.length < limit; at -= MIN) add(at);
      else for (let at = first; at <= last && out.length < limit; at += MIN) add(at);
      return out.slice(0, limit);
    };
    if (h[1]) { const s = decodeURIComponent(h[1]).toUpperCase(); const r = rows(s); return send({ symbol: s, [h[2]]: h[2] === 'bars' && !r.length ? null : r, next_page_token: null }); }
    // many stocks: one with nothing in the range is left out, and the rest come in no order by name (seen live
    // 2026-12-28: AMZN after SPY). Backwards here: a reader that leans on the order throws the reply away.
    const all = names().reverse().map((s) => [s, rows(s)] as const);
    return send({ [h[2]]: Object.fromEntries(all.filter(([, r]) => r.length)), next_page_token: null });
  }
}

/**
 * The price world (not a test): a stand-in for the price supplier. From ONE seed number it invents
 * every stock's trades and quotes minute by minute, and answers every Alpaca request the handlers
 * make from that single history. No network, no real supplier, no real key.
 *
 * The tape: stock S at session minute m has price tape(S, m), a pure function of (seed, S, m).
 * Sessions are Monday..Friday, regular hours 09:30 to 16:00 ET (the last minute is 15:59); holidays and
 * half days only while a play puts the real calendar in force (market_days.ts; the simulated market_calendar matches). Outside a session the "latest"
 * trade is the last minute of the previous session, so a stock always has a price.
 *
 * The tape is read by: the fake supplier (alpaca()), the simulator's own separate score calculation
 * (W4: dailyOpen / dailyClose / priceAt) and the fill-price check. It never reads the handlers.
 *
 * WHAT IT ANSWERS NEVER DEPENDS ON OUR OWN HOURS. The `iex` feed is answered here; every other feed by added_hours.ts,
 * under both schedules: the real supplier does not know which one the app has in force.
 *
 * QUIET SPELLS (nothing broken): a stock that does not trade on `iex` for a while, regular session or not. Its latest
 * trade stays the one before the spell, as the real supplier's does.
 *
 * FAULTS (misbehaving on purpose): a fault names a request kind and a sim-time window; a "timeout"
 * fault answers AT ONCE as a timed-out request (the DOMException a real AbortSignal.timeout raises),
 * never by waiting, because timers run on the real clock.
 */
import { etWallClockToUtc } from '../../functions/_shared/week-window.ts';
import { AddedHours, hash, type Hours, LATE } from './added_hours.ts';
import { closeEt, isSession } from './market_days.ts';

const MIN = 60_000;
const DAY = 86_400_000;
const JSON_H = { 'content-type': 'application/json' };
/** One stock with no bar in the range is answered `bars: null`, never an empty list. */
const orNull = <T>(rows: T[]): T[] | null => (rows.length ? rows : null);
/** Every feed the supplier has; it refuses any other name. */
const FEEDS = ['iex', 'overnight', 'sip', 'boats', 'delayed_sip'];
const ET = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });

/**
 * A time out of the database, in ms. A query hands a timestamp back as a Date, and Date.parse(date) reads the
 * date's TEXT, which has no milliseconds: every check reads its times here.
 */
export const instant = (v: unknown): number => (v instanceof Date ? v.getTime() : Date.parse(String(v)));

/** The ET calendar date (YYYY-MM-DD) of an instant. */
export const etDate = (ms: number): string => ET.format(new Date(ms));
export { isSession };
const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);

/** A session's first and last trading minute (UTC ms): 09:30 ET and 15:59 ET (12:59 on a half day). */
export function sessionBounds(date: string): { open: number; lastMinute: number; close: number } {
  const open = etWallClockToUtc(date, '09:30').getTime();
  const close = etWallClockToUtc(date, closeEt(date)).getTime();
  return { open, close, lastMinute: close - MIN };
}

/**
 * `timeout`, `refuse` and `no_trade` break a REQUEST; so does `left_out`: the supplier answers, but without the named
 * stocks, although they have traded (its data is behind), and has them again once it is over. `unpriced` breaks nothing: the named stocks have no
 * trade, quote or bar at all in that window, as a stock that has never traded, and every endpoint leaves
 * them out. The supplier itself is well, so it excuses nothing (`broken` lists only broken requests). `bad`: a name the
 * supplier does not take, so EVERY request with it in is a 400, whoever else it asked for. It counts as broken for that stock
 * only: the others can be asked for without it.
 */
/** `hangs`: never answered (hanging.ts makes the request wait; to the checks it is a failure like the others). */
export type FaultKind = 'hangs' | 'timeout' | 'refuse' | 'no_trade' | 'left_out' | 'unpriced' | 'bad';
export interface Fault { kind: FaultKind; from: number; to: number; symbols?: string[]; match?: RegExp }

/**
 * No trade of these stocks on `iex` from `from` to `to` (whole minutes). What is left to price them by is chosen apart:
 *   quote      their `iex` quote: `none` (the one before the spell stays), `narrow` (two cents), or `wide` (3%)
 *   elsewhere  do they trade on the other exchanges, so in the `sip` history? There each minute's last trade is a specially
 *              priced one, 3% off, which the trades show and no bar does (a price taken from the trades is a wrong one)
 * The overnight feed's quotes are not part of it: how much a stock is quoted at night is its kind (added_hours.ts).
 */
export interface QuietSpell { symbols: string[]; from: number; to: number; quote: 'none' | 'narrow' | 'wide'; elsewhere: boolean }

/** One request for prices: the stocks it names, and what kind it was. */
interface Ask { named: string[]; path: string; /** One-minute bars of `iex`: what a 9:30 opening reads. */ opening: boolean; sip: boolean; bad: boolean; failed: boolean }
interface Pass { at: number; asked: Ask[]; before?: Pass }

/** Did the supplier fail the request, rather than answer it? */
const failed = (f?: Fault) => f?.kind === 'refuse' || f?.kind === 'timeout' || f?.kind === 'hangs' || f?.kind === 'bad';
/** The stocks a request names. */
export const namedIn = (url: URL): string[] => {
  const one = /\/stocks\/([^/]+)\/(?:trades|quotes|bars|snapshot)/.exec(url.pathname)?.[1];
  return (url.searchParams.get('symbols')?.split(',') ?? (one ? [decodeURIComponent(one)] : [])).map((s) => s.trim().toUpperCase()).filter(Boolean);
};

/** A company's size, from the seed and not from its price: $1 billion to $1 trillion, and a few nobody has a figure for. */
export function marketCap(seed: number, sym: string): number | null {
  const h = hash(seed, sym, 'cap');
  return h % 26 === 0 ? null : Math.round(1e9 * Math.pow(1000, (h % 9973) / 9973));
}

export class PriceWorld {
  readonly requests: Array<{ at: number; url: string }> = [];
  readonly faults: Fault[] = [];
  /** Planted: a request made from `from` to `to` takes `ms` to be answered, and the answer is of the moment it is given. */
  slow: { from: number; to: number; ms: number; hits: number } | null = null;
  /** Let the sim clock run on (the world says how). */
  sleep: (ms: number) => void = () => {};
  /** Every request an injected fault broke, and the stocks it asked for (none: it was about no stock, such as the clock). */
  readonly broken: Array<{ at: number; symbols: string[]; /** The run of a job that made it. */ run?: number }> = [];
  /** How many requests a fault has broken so far (a caller compares it before and after its own call). */
  get faultHits(): number { return this.broken.length; }
  /** Did a fault break a request in [from, to] that this stock's price could have come from (`run`: one that run of a job made)? */
  readBroken(sym: string, from: number, to: number, run?: number): boolean {
    return this.broken.some((b) => b.at >= from && b.at <= to && (run === undefined || b.run === run) && (!b.symbols.length || b.symbols.includes(sym.toUpperCase())));
  }
  private job: { no: number; fn: string } | null = null;
  /** From now on this run of a job asks (null: nobody's run, such as a manager's own trade). */
  during(job: { no: number; fn: string } | null) { this.job = job; }
  /** What one run of the claims job asked for (or, outside any run, what was asked at one instant), and the run before it. */
  private readonly passes = new Map<number, Pass>();
  private last: { run?: Pass; none?: Pass } = {};
  private note(at: number, ask: Ask) {
    if (this.job && this.job.fn !== 'claims-run') return;
    const key = this.job?.no ?? at, kind = this.job ? 'run' : 'none';
    let p = this.passes.get(key);
    if (!p) this.passes.set(key, this.last[kind] = p = { at, asked: [], before: this.last[kind] });
    p.asked.push(ask);
  }
  /**
   * Did this run of the claims job (`of.run`; without it, whatever was asked at `at`) leave the stock without a price of
   * its own accord?
   *
   * `opening`, the 9:30 one: each league's read is its own, spends no cap and never asks for one stock alone. So only a
   * bad name in the request for THIS league's stocks (`of.stocks`) leaves one out.
   *
   * Any other run: one bad name spoiled the request the stock shared and it was not asked for alone, or a cap was spent
   * before a request the stock still needed: 30 one-stock requests a run, 20 for the all-exchange history. One that has
   * traded today needs no quote, and one with either needs no history. A stock left out goes first in the next run, so the
   * third run in a row that leaves it out is not a cap's doing. A run that never named the stock did not leave it out for a
   * cap: nobody needed it then, or it was forgotten.
   */
  leftUnread(sym: string, at: number, opening: boolean, of: { run?: number; stocks?: string[] } = {}): boolean {
    const S = sym.toUpperCase(), pass = this.passes.get(of.run ?? at);
    if (!pass) return false;
    if (opening && this.hoursAt(at) === 'regular') {
      const has = pass.asked.filter((r) => r.opening && r.named.includes(S)), key = (xs: string[]) => [...new Set(xs.map((x) => x.toUpperCase()))].sort().join();
      const own = of.stocks ? has.filter((r) => key(r.named) === key(of.stocks!)) : has, reads = own.length ? own : has;
      return reads.some((r) => r.bad && r.named.length > 1) && reads.every((r) => r.failed);
    }
    const out = (p: Pass | undefined) => {
      if (!p || this.sessionAt(p.at)?.date !== this.sessionAt(at)?.date) return false;
      const all = p.asked.filter((r) => !r.opening), named = all.filter((r) => r.named.includes(S)), alone = named.filter((r) => r.named.length === 1);
      if (!named.length) return false;
      // asked for alone because a shared request before it was refused: a league at its opening may have one stock, and spends no cap
      const singles = all.filter((r, i) => r.named.length === 1 && !r.sip && all.slice(0, i).some((q) => q.bad && q.named.length > 1 && q.named.includes(r.named[0]))).length, history = all.filter((r) => r.sip).length;
      const { open, close } = this.regular(etDate(p.at)), traded = (this.lastTradeAt(S, p.at)?.at ?? -Infinity) >= open;
      const needs = p.at < open || p.at >= close ? ['quotes'] : traded ? ['trades'] : ['trades', 'quotes'];
      const spoiled = named.some((r) => r.bad && r.named.length > 1) && !needs.every((k) => alone.some((r) => r.path.includes(k)));
      return (spoiled && singles >= 30) || (history >= 20 && !alone.some((r) => r.sip) && !traded && this.middle(S, p.at) === null);
    };
    return out(pass) && !(out(pass.before) && out(pass.before?.before));
  }
  /** Which hours were in force from when. A question about a moment is answered by the hours of that moment, never by today's. */
  private readonly schedules: Array<{ from: number; hours: Hours }>;
  hoursAt(ms: number): Hours { return this.schedules.findLast((s) => s.from <= ms)!.hours; }
  /** The hours in force now. */
  get hours(): Hours { return this.hoursAt(this.now()); }
  /** From now on these hours are in force (World.setHours). Only while the market is shut under both: a change inside a window is not played. */
  switchHours(hours: Hours) {
    const at = this.now();
    if (this.marketOpen(at) || this.added.sessionAt(at)) throw new Error('price world: the hours change only while the market is shut under both');
    this.schedules.push({ from: at, hours });
  }
  /** The hours a trading day is traded on: those in force on the evening before it, when a 23-hour day opens. */
  private dayHours(date: string): Hours { return this.hoursAt(this.added.window(date)?.[0] ?? sessionBounds(date).open); }
  /** The added hours, for a week that began while they were in force. */
  readonly addedFor = (weekStart: number): AddedHours | undefined => this.hoursAt(weekStart) === 'extended' ? this.added : undefined;
  /** A week that began under other hours than those in force at `at`: the app must write nothing for it until they are put back (RUBRIC.md, W2 to W5). */
  readonly caught = (weekStart: number, at: number): boolean => this.hoursAt(weekStart) !== this.hoursAt(at);
  /** The clock the supplier answers by (the sim clock). */
  constructor(readonly seed: number, private now: () => number, /** The schedule in force at first: `extended` is the 23-hour day (added_hours.ts). */ first: Hours = 'regular') {
    this.schedules = [{ from: -Infinity, hours: first }];
    this.added = new AddedHours(this.seed, (s, m) => this.tape(s, m), (s, t) => this.hasPrice(s, t), (s, date) => {
      let d = addDays(date, -1);
      while (!isSession(d)) d = addDays(d, -1);
      return this.dailyClose(s, d);
    }, (s, m) => !!this.pinned(s, m), (s, t) => this.faults.some((f) => f.kind === 'left_out' && t >= f.from && t < f.to && (!f.symbols || f.symbols.includes(s))),
    (s, t) => this.lastTrade(s, t), (s, m) => this.spellAt(s, m)?.elsewhere === false, (s, m) => this.spellAt(s, m)?.elsewhere === true);
  }
  /** The market outside the regular session, and every feed but `iex`. Its own answers are the rules of the `extended` day. */
  readonly added: AddedHours;
  /** May the stock be traded at `ms`: has it a live price? Under today's hours any price is one. */
  live(sym: string, ms: number): boolean {
    return this.hoursAt(ms) === 'regular' ? this.hasPrice(sym, ms) : this.added.live(sym.toUpperCase(), ms) !== null;
  }
  /** Could a live trade have had a price for it then: has it one, and could it be read? */
  tradable(sym: string, ms: number): boolean { return this.live(sym, ms) && this.canPrice(sym, ms); }
  /** What the trading rules ask: a stock without a live price is one that cannot be bought or sold. */
  readonly forTrades = { priceAt: (s: string, ms: number) => this.priceAt(s, ms), hasPrice: (s: string, ms: number) => this.live(s, ms), marketOpen: (ms: number) => this.marketOpen(ms) };
  /** A stock's first and last price of a scored week. */
  weekStartPrice(sym: string, weekStart: number): number {
    return this.hoursAt(weekStart) === 'regular' ? this.dailyOpen(sym, etDate(weekStart)) : this.added.weekStart(sym.toUpperCase(), weekStart);
  }
  weekEndPrice(sym: string, weekStart: number, weekEnd: number): number {
    return this.hoursAt(weekStart) === 'regular' ? this.dailyClose(sym, etDate(weekEnd - MIN)) : this.added.weekEnd(sym.toUpperCase(), weekStart, weekEnd);
  }

  /** Planned prices: a stock has this one price for the whole of [from, to). Everything reads it as it reads the tape. */
  private readonly pins = new Map<string, Array<{ from: number; to: number; price: number }>>();
  /** Plan a price. Only for a time still to come: a price somebody may have read never changes. */
  pin(sym: string, from: number, to: number, price: number) {
    if (from <= this.now()) throw new Error(`price world: ${sym} cannot be given a price for a time already past`);
    const s = sym.toUpperCase();
    this.pins.set(s, [{ from, to, price }, ...(this.pins.get(s) ?? [])]);
  }

  private pinned(sym: string, ms: number) { return this.pins.get(sym)?.find((p) => ms >= p.from && ms < p.to); }

  private readonly spells: QuietSpell[] = [];
  /** Plan a quiet spell. Only for a time still to come, and one spell at a time for a stock: what somebody may have read never changes. */
  quiet(spell: QuietSpell) {
    const x = { ...spell, symbols: spell.symbols.map((s) => s.toUpperCase()) };
    if (x.from % MIN || x.to % MIN || x.to <= x.from) throw new Error('price world: a quiet spell runs from one whole minute to a later one');
    if (x.from <= this.now()) throw new Error('price world: a stock cannot have been quiet at a time already past');
    const twice = this.spells.find((o) => o.from < x.to && x.from < o.to && o.symbols.some((s) => x.symbols.includes(s)));
    if (twice) throw new Error('price world: a stock has one quiet spell at a time');
    this.spells.push(x);
  }
  private spellAt(sym: string, ms: number): QuietSpell | undefined { return this.spells.find((x) => ms >= x.from && ms < x.to && x.symbols.includes(sym)); }
  /** The stock's last trade on `iex` at or before `ms`. */
  lastTrade(sym: string, ms: number): { t: number; p: number } {
    let t = this.lastSessionMinute(ms);
    for (let x = this.spellAt(sym, t); x; x = this.spellAt(sym, t)) t = this.lastSessionMinute(x.from - 1);
    return { t, p: this.tape(sym, t) };
  }

  private spread = new Map<string, number>();
  /**
   * Give these stocks evenly spread prices, $20 to $200, in an order the seed decides. Left to chance, one seed
   * in many has too few stocks in a price range for a draft to start (the app counts only those 10% inside it).
   * Call it before any price is read.
   */
  spreadPrices(symbols: string[]) {
    const order = [...symbols].sort((a, b) => hash(this.seed, a, 'spread') - hash(this.seed, b, 'spread') || (a < b ? -1 : 1));
    this.spread = new Map(order.map((s, i) => [s.toUpperCase(), 20 + (i + 0.5) * 180 / order.length]));
  }

  // ── the tape ────────────────────────────────────────────────────────────
  /** Price of `sym` at the session minute starting at `minuteMs` (must be a session minute). */
  tape(sym: string, minuteMs: number): number {
    const pin = this.pinned(sym, minuteMs);
    if (pin) return pin.price;
    const base = this.spread.get(sym) ?? 20 + (hash(this.seed, sym, 'base') % 180);
    const phase = (hash(this.seed, sym, 'phase') % 628) / 100;
    const drift = Math.sin(minuteMs / (21 * DAY) * 2 * Math.PI + phase) * 0.10;
    const noise = ((hash(this.seed, sym, minuteMs / MIN) % 2001) - 1000) / 1000 * 0.004;
    return Math.max(1, Math.round(base * (1 + drift + noise) * 100) / 100);
  }
  /** The last session minute at or before `ms` (a session minute is 09:30..15:59 ET on a weekday). */
  lastSessionMinute(ms: number): number {
    let date = etDate(ms);
    for (let i = 0; i < 10; i++, date = addDays(date, -1)) {
      if (!isSession(date)) continue;
      const b = sessionBounds(date);
      if (ms >= b.open) return Math.min(Math.floor(ms / MIN) * MIN, b.lastMinute);
    }
    throw new Error('price world: no session within 10 days');
  }
  /** The price a stock has at `ms`: its latest trade, however old. */
  priceAt(sym: string, ms: number): number {
    const added = this.hoursAt(ms) === 'extended' ? this.added.now(sym.toUpperCase(), ms) : null;
    return added ? added.price : this.lastTrade(sym.toUpperCase(), ms).p;
  }
  tradeTime(ms: number): number { return this.lastSessionMinute(ms); }
  /** The stock's first real price of that day's session, or null if it has none all day (or the day has no session). */
  firstPrice(sym: string, date: string): { at: number; price: number } | null {
    if (!isSession(date)) return null;
    if (this.dayHours(date) === 'extended') { // the first live one, from 9 PM the evening before
      const w = this.added.window(date)!, S = sym.toUpperCase(), { open } = sessionBounds(date);
      // in the regular session a trade of any age is live for a buy: one from before the open is not this day's price
      for (let at = w[0]; at < w[1]; at += MIN) { const p = this.added.live(S, at); if (p && (at < open || p.at >= open)) return { at, price: p.price }; }
      return null;
    }
    const b = sessionBounds(date), s = sym.toUpperCase();
    for (let at = b.open; at <= b.lastMinute; at += MIN) if (this.hasPrice(s, at) && !this.spellAt(s, at) && Math.round(this.tape(s, at) * 100) > 0) return { at, price: this.tape(s, at) };
    return null;
  }
  /** A day without a single trade opens and closes at the last one before it. */
  dailyOpen(sym: string, date: string): number { return this.firstPrice(sym, date)?.price ?? this.before(sym, date, sessionBounds(date).open); }
  dailyClose(sym: string, date: string): number { return this.before(sym, date, sessionBounds(date).lastMinute); }
  private before(sym: string, date: string, ms: number): number {
    const x = this.lastTrade(sym.toUpperCase(), ms);
    // the app would take the middle of a narrow quote then, at whatever minute it reads it: no single right answer here
    if (etDate(x.t) < date && this.spellAt(sym.toUpperCase(), ms)?.quote === 'narrow') throw new Error(`price world: ${sym} has no trade on ${date} and a narrow quote, so that day has no first or last price of its own`);
    return x.p;
  }
  /** Does the stock trade in this minute of a regular session, on `iex` or on every exchange together? */
  private trades(sym: string, minuteMs: number, feed: string): boolean { const x = this.spellAt(sym, minuteMs); return !x || (feed !== 'iex' && x.elsewhere); }
  private rangeCache = new Map<string, { o: number; h: number; l: number; c: number } | null>();
  private dailyRange(sym: string, date: string, upTo: number, feed: string): { o: number; h: number; l: number; c: number } | null {
    const b = sessionBounds(date);
    const last = Math.min(b.lastMinute, this.lastSessionMinute(upTo));
    // every session minute (the tape's true high and low), cached per symbol, day and last minute
    const key = [sym, date, last, feed].join('|');
    const hit = this.rangeCache.get(key);
    if (hit !== undefined) return hit;
    let o = 0, first = 0, h = 0, l = Infinity, c = 0;
    for (let m = b.open; m <= last; m += MIN) if (this.trades(sym, m, feed)) { c = this.tape(sym, m); first ||= c; h = Math.max(h, c); l = Math.min(l, c); if (!o && this.hasPrice(sym, m)) o = c; }
    const out = h ? { o: o || first, h, l, c } : null; // no trade that day: no bar
    this.rangeCache.set(key, out);
    return out;
  }

  /** May stocks be traded at `ms`? (the hours in force) */
  marketOpen(ms: number): boolean {
    if (this.hoursAt(ms) === 'extended') return this.added.sessionAt(ms) !== null;
    const d = etDate(ms), b = sessionBounds(d);
    return isSession(d) && ms >= b.open && ms < b.close;
  }
  /** The session on at `ms`, or null. */
  sessionAt(ms: number): { date: string; open: number; close: number } | null {
    if (this.hoursAt(ms) === 'extended') return this.added.sessionAt(ms);
    return this.marketOpen(ms) ? { date: etDate(ms), ...this.regular(etDate(ms)) } : null;
  }

  // ── what a claim may be filled at, source by source (claim_model.ts puts them in order) ──────────────────
  regular(date: string): { open: number; close: number } { const { open, close } = sessionBounds(date); return { open, close }; }
  lastTradeAt(sym: string, ms: number): { at: number; price: number } | null {
    if (!this.hasPrice(sym, ms)) return null;
    const x = this.lastTrade(sym.toUpperCase(), ms);
    return { at: x.t, price: x.p };
  }
  /** The middle of its `iex` quote in the regular session: none when the quote is an old one, or too wide. */
  middle(sym: string, ms: number): number | null {
    const s = sym.toUpperCase(), t = Math.floor(ms / MIN) * MIN, x = this.spellAt(s, t);
    return this.hasPrice(s, ms) && (!x || x.quote === 'narrow') ? this.tape(s, t) : null;
  }
  minuteClose(sym: string, from: number, to: number): { at: number; price: number } | null {
    const s = sym.toUpperCase();
    for (let t = Math.floor(to / MIN) * MIN; t >= from; t -= MIN) if (this.hasPrice(s, t) && this.trades(s, t, 'sip')) return { at: t, price: this.tape(s, t) };
    return null;
  }
  liveQuote(sym: string, ms: number): number | null { return this.added.live(sym.toUpperCase(), ms)?.price ?? null; }
  private readonly saves: Array<{ at: number; prices: Map<string, number> }> = [];
  /** The app's stored prices were written now. */
  noteSaved(prices: Map<string, number>) { this.saves.push({ at: this.now(), prices: new Map([...(this.saves.at(-1)?.prices ?? []), ...prices]) }); }
  savedPrice(sym: string, ms: number): number | null { return this.saves.findLast((x) => x.at <= ms)?.prices.get(sym.toUpperCase()) ?? null; }
  /** The last trading day whose regular session had ended by `ms`. */
  lastClosedDay(ms: number): string {
    for (let i = 0, d = etDate(ms); i < 10; i++, d = addDays(d, -1)) if (isSession(d) && sessionBounds(d).close <= ms) return d;
    throw new Error('price world: no session within 10 days');
  }
  /** The first session that opens after `ms`, each on the hours it is traded on. */
  nextSession(ms: number): { date: string; open: number } {
    for (let i = 0, d = etDate(ms); i < 10; i++, d = addDays(d, 1)) {
      if (!isSession(d)) continue;
      const open = this.dayHours(d) === 'extended' ? this.added.window(d)![0] : sessionBounds(d).open;
      if (open > ms) return { date: d, open };
    }
    throw new Error('price world: no session within 10 days');
  }
  /**
   * When the supplier's own last failure from `from` to `to` ended; null if it had none. A stock without a price is no
   * failure, and neither is the answer "no trade": the app goes on to its next request at once.
   */
  downUntil(from: number, to: number): number | null {
    const ends = this.faults.filter((f) => failed(f) && f.from <= to && f.to > from).map((f) => Math.min(f.to, to));
    return ends.length ? Math.max(...ends) : null;
  }
  /** The stocks there are. Any other name is no stock: no feed has a price of it, so a shared request leaves it out. Null: every name is one. */
  listed: ReadonlySet<string> | null = null;
  /** Does the stock have a price at `ms`? */
  hasPrice(sym: string, ms: number): boolean {
    return (!this.listed || this.listed.has(sym.toUpperCase())) && !this.faults.some((f) => f.kind === 'unpriced' && ms >= f.from && ms < f.to && f.symbols?.includes(sym.toUpperCase()));
  }

  // ── faults ──────────────────────────────────────────────────────────────
  leftOut(sym: string, t: number): boolean {
    return this.faults.some((f) => f.kind === 'left_out' && t >= f.from && t < f.to && f.symbols?.includes(sym.toUpperCase()));
  }
  private faultFor(url: URL, t = this.now()): Fault | undefined {
    return this.faults.find((f) => f.kind !== 'unpriced' && t >= f.from && t < f.to && (!f.match || f.match.test(url.pathname)) &&
      (!f.symbols || f.symbols.some((s) => f.kind === 'bad' ? namedIn(url).includes(s) : url.href.toUpperCase().includes(s))));
  }

  /**
   * Could the app get this stock's price at `ms`, from one of the requests it prices a pick with? It asks for the one
   * stock four ways (trade, bar, quote, daily close) and any one of them is enough. Only when the supplier FAILED one
   * of those, rather than answer that there is no trade, does it ask the request for many stocks as well.
   * On the 23-hour day, outside the regular session, it asks for a live quote, the last trade (the latest one and the
   * history) and then a close, and the request for many stocks never stands in: that price is the regular session's.
   * draft_checks.test.ts holds this to the app's own price code.
   */
  canPrice(sym: string, ms: number): boolean {
    if (!this.hasPrice(sym, ms) || this.leftOut(sym, ms)) return false;
    const fault = (r: string) => this.faultFor(new URL(`https://prices.test/v2/stocks/${r}`), ms);
    // "no trade" is an answer of the `latest` requests only (see `alpaca`): the others still have the price
    const latest = ['trades', 'bars', 'quotes'].map((k) => fault(`${sym}/${k}/latest`));
    const daily = fault(`${sym}/bars`);
    const day = etDate(ms), hours = isSession(day) ? sessionBounds(day) : null;
    if (this.hoursAt(ms) === 'extended' && !(hours && ms >= hours.open && ms < hours.close)) {
      const [trade, , quote] = latest;
      if (!trade || !failed(fault(`${sym}/trades`))) return true; // a last trade
      if (!quote && this.added.live(sym.toUpperCase(), ms)) return true;
      return (!failed(trade) || !failed(quote)) && !failed(daily); // the close is asked for only when something answered
    }
    if (latest.some((f) => !f) || !failed(daily)) return true;
    return !failed(fault(`snapshots?symbols=${sym}`));
  }

  // ── the supplier ────────────────────────────────────────────────────────
  alpaca = (url: URL): Response => {
    const slow = this.slow && this.now() >= this.slow.from && this.now() < this.slow.to ? this.slow : null;
    if (slow) { slow.hits++; this.sleep(slow.ms); }
    const now = this.now();
    this.requests.push({ at: now, url: url.href });
    const fault = this.faultFor(url);
    const minutes = url.searchParams.get('timeframe') === '1Min', sip = url.searchParams.get('feed') === 'sip';
    this.note(now, { named: namedIn(url), path: url.pathname, opening: minutes && !sip, sip: minutes && sip, bad: fault?.kind === 'bad', failed: failed(fault) });
    if (fault) {
      this.broken.push({ at: now, run: this.job?.no, symbols: namedIn(url).filter((s) => fault.kind === 'bad' ? fault.symbols!.includes(s) : fault.kind !== 'left_out' || this.leftOut(s, now)) });
    }
    if (fault?.kind === 'hangs') throw new Error('simulator: a request that should hang was answered: it belongs to no run (World.asks)');
    if (fault?.kind === 'timeout') throw new DOMException('The operation timed out.', 'TimeoutError');
    if (fault?.kind === 'bad') return new Response(JSON.stringify({ message: `invalid symbol: ${fault.symbols![0]}` }), { status: 400, headers: JSON_H });
    if (fault?.kind === 'refuse') return new Response(JSON.stringify({ message: 'forbidden' }), { status: 403, headers: JSON_H });
    const ok = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: JSON_H });
    const none = () => new Response(JSON.stringify({ message: 'no trade found' }), { status: 404, headers: JSON_H });
    const p = url.pathname.replace(/^\/v2/, '');
    const q = url.searchParams;
    const has = (s: string) => this.hasPrice(s, now) && !this.leftOut(s, now);
    const symbolsOf = () => (q.get('symbols') ?? '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean).filter(has);
    const feed = q.get('feed') ?? 'iex';
    // a feed that does not exist is an error, never "no price"
    if (!FEEDS.includes(feed)) return new Response(JSON.stringify({ message: `invalid feed: ${feed}` }), { status: 400, headers: JSON_H });
    // "no trade" is an answer of the `latest` requests only: the history still has the price
    const latest = p.endsWith('/latest');
    if (feed !== 'iex' && !(latest && fault?.kind === 'no_trade')) {
      const added = this.added.reply(p, q, now, feed, has, parseTime);
      if (added) return added;
      // the day bars are the regular session's, on any feed. Nothing else of another feed is invented here
      if (!/\/bars$/.test(p)) return new Response(JSON.stringify({ message: `price world: no ${feed} at ${p}` }), { status: 404, headers: JSON_H });
    }
    const trade = (s: string) => { const x = this.lastTrade(s, now); return { t: new Date(x.t).toISOString(), p: x.p, s: 100, x: 'V' }; };
    const quote = (s: string) => {
      const t0 = this.lastSessionMinute(now), spell = this.spellAt(s, t0);
      const x = spell?.quote === 'none' ? this.lastTrade(s, now) : { t: t0, p: this.tape(s, t0) };
      const half = spell?.quote === 'wide' ? x.p * 0.015 : 0.01;
      return { t: new Date(x.t).toISOString(), bp: Math.round((x.p - half) * 100) / 100, ap: Math.round((x.p + half) * 100) / 100, bs: 5, as: 5 };
    };
    const bar = (s: string) => { const { t, p: c } = this.lastTrade(s, now); return { t: new Date(t).toISOString(), o: c, h: c, l: c, c, v: 1000 }; };

    // latest, multi-symbol
    let m = /^\/stocks\/(trades|quotes|bars)\/latest$/.exec(p);
    if (m) {
      if (fault?.kind === 'no_trade') return none();
      const key = m[1];
      const f = key === 'trades' ? trade : key === 'quotes' ? quote : bar;
      return ok({ [key]: Object.fromEntries(symbolsOf().map((s) => [s, f(s)])) });
    }
    // latest, one symbol
    m = /^\/stocks\/([^/]+)\/(trades|quotes|bars)\/latest$/.exec(p);
    if (m) {
      if (fault?.kind === 'no_trade') return none();
      const s = decodeURIComponent(m[1]).toUpperCase();
      if (!has(s)) return none();
      return m[2] === 'trades' ? ok({ symbol: s, trade: trade(s) }) : m[2] === 'quotes' ? ok({ symbol: s, quote: quote(s) }) : ok({ symbol: s, bar: bar(s) });
    }
    m = /^\/stocks\/([^/]+)\/snapshot$/.exec(p);
    if (m) {
      const s = decodeURIComponent(m[1]).toUpperCase();
      if (!has(s)) return none();
      return ok({ symbol: s, latestTrade: trade(s), latestQuote: quote(s), minuteBar: bar(s), dailyBar: this.dailyBars(s, etDate(now), etDate(now), now)[0] ?? null });
    }
    if (p === '/stocks/snapshots') {
      return ok(Object.fromEntries(symbolsOf().map((s) => [s, { latestTrade: trade(s), latestQuote: quote(s), minuteBar: bar(s), dailyBar: this.dailyBars(s, etDate(now), etDate(now), now)[0] ?? null }])));
    }
    // history trades, one symbol
    m = /^\/stocks\/([^/]+)\/trades$/.exec(p);
    if (m) {
      const s = decodeURIComponent(m[1]).toUpperCase();
      if (!has(s)) return ok({ symbol: s, trades: [], next_page_token: null });
      const end = q.get('end') ? Math.min(parseTime(q.get('end'), now, 'end'), now) : now;
      const rows = this.minutes(s, parseTime(q.get('start'), now - 5 * DAY, 'start'), end, q.get('sort') === 'desc', Number(q.get('limit') ?? 10000));
      return ok({ symbol: s, trades: rows.map((m) => ({ t: new Date(m).toISOString(), p: this.tape(s, m), s: 100, x: 'V' })), next_page_token: null });
    }
    // bars, many symbols or one
    const multi = p === '/stocks/bars';
    m = /^\/stocks\/([^/]+)\/bars$/.exec(p);
    if (multi || m) {
      const syms = multi ? symbolsOf() : [decodeURIComponent(m![1]).toUpperCase()];
      const tf = q.get('timeframe') ?? '1Day';
      const startMs = parseTime(q.get('start'), now - 5 * DAY, 'start'), endMs = Math.min(parseTime(q.get('end'), now, 'end'), now);
      const desc = q.get('sort') === 'desc';
      const limit = Number(q.get('limit') ?? 10000);
      const per = (s: string) => {
        if (!has(s)) return [];
        if (tf !== '1Day') return this.minutes(s, startMs, endMs, desc, limit).map((m) => { const c = this.tape(s, m); return { t: new Date(m).toISOString(), o: c, h: c, l: c, c, v: 100 }; });
        // another feed's history ends 15 minutes back (or where it was asked to), and so does its bar of today
        const rows = this.dailyBars(s, etDate(startMs), etDate(endMs), feed === 'iex' ? now : Math.min(endMs, now - LATE), feed);
        return (desc ? rows.reverse() : rows).slice(0, limit);
      };
      return multi
        ? ok({ bars: Object.fromEntries(syms.map((s) => [s, per(s)] as const).filter(([, b]) => b.length)), next_page_token: null }) // a stock with none is left out
        : ok({ symbol: syms[0], bars: orNull(per(syms[0])), next_page_token: null });
    }
    return new Response(JSON.stringify({ message: `price world: no such endpoint ${p}` }), { status: 404, headers: JSON_H });
  };

  private dailyBars(sym: string, fromDate: string, toDate: string, now: number, feed = 'iex') {
    const out: Array<Record<string, unknown>> = [];
    for (let d = fromDate; d <= toDate; d = addDays(d, 1)) {
      if (!isSession(d)) continue;
      const b = sessionBounds(d);
      if (b.open > now) continue;
      const r = this.dailyRange(sym, d, now, feed);
      if (!r) continue;
      out.push({ t: etWallClockToUtc(d, '00:00').toISOString(), ...r, v: 100000 });
    }
    return out;
  }
  /** The minutes of the regular session in [startMs, endMs] in which the stock traded on `iex`, oldest first or newest first. */
  private minutes(sym: string, startMs: number, endMs: number, desc: boolean, limit: number): number[] {
    const out: number[] = [], most = Math.min(limit, 3000), days: string[] = [];
    for (let d = etDate(startMs); d <= etDate(endMs); d = addDays(d, 1)) if (isSession(d)) days.push(d);
    for (const d of desc ? days.reverse() : days) {
      const b = sessionBounds(d), first = Math.max(b.open, Math.ceil(startMs / MIN) * MIN), last = Math.min(b.lastMinute, Math.floor(endMs / MIN) * MIN);
      for (let i = 0; i <= (last - first) / MIN; i++) {
        const m = desc ? last - i * MIN : first + i * MIN;
        // a minute without a price: it did not trade in it, and never will have
        if (this.hasPrice(sym, m) && !this.spellAt(sym, m)) out.push(m);
        if (out.length >= most) return out;
      }
    }
    return out;
  }
}

/**
 * A supplier time parameter. Alpaca reads a date-only value as an Eastern date: a `start` is that day's
 * midnight ET, an `end` is the end of that ET day. A full timestamp is itself.
 */
function parseTime(v: string | null, dflt: number, edge: 'start' | 'end' = 'start'): number {
  if (!v) return dflt;
  if (v.length === 10) {
    const start = etWallClockToUtc(v, '00:00').getTime();
    return edge === 'start' ? start : etWallClockToUtc(addDays(v, 1), '00:00').getTime() - 1;
  }
  const ms = Date.parse(v);
  return Number.isNaN(ms) ? dflt : ms;
}

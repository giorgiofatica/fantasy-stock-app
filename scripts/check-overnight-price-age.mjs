#!/usr/bin/env node
// =====================================================================================================
// KEY WARNING. Use ONLY an Alpaca key pair you ALREADY HAVE SAVED. NEVER regenerate the app's (prod)
// key in Alpaca's dashboard to run this: regenerating rotates the key every edge function uses, and
// prod pricing breaks until the new one is set. Type the key at the hidden prompts below; never put it
// in a file, a command line, shell history or a chat. This script never prints it, never puts it in a
// URL (it travels in two request headers only) and never writes it anywhere.
// =====================================================================================================
//
// HOW OLD IS THE PRICE, in the hours the exchanges are adding? (read-only measurement)
//
// WHY. Every price the app reads is pinned to feed=iex (IEX, one small exchange). The exchanges'
// longer trading day (planned for Sun 2026-12-06 9:00 PM ET) only helps the app if SOME feed we can read
// has a CURRENT price in the added hours. This script asks, for ten stocks, what price each feed returns
// right now and HOW OLD that price is. It judges nothing: it prints a table and a summary of ages.
//   docs/plans/2026-12-02-follow-the-markets-hours.md (workstream 0), docs/research/2026-12-01-23-hour-trading.md
//
// WHAT IT READS. GET requests only, https://data.alpaca.markets/v2, one symbol per request so every row
// has its own HTTP status. For each stock and each feed (default: iex, overnight, boats; the feed names
// are the ones Alpaca's public docs list for the latest-trade, latest-quote and snapshot endpoints):
//   GET /stocks/{sym}/trades/latest   -> the latest trade
//   GET /stocks/{sym}/quotes/latest   -> the latest quote (price shown = bid/ask midpoint)
//   GET /stocks/{sym}/snapshot        -> its latestTrade, latestQuote, minuteBar and dailyBar
// Nothing is written to Alpaca, to the repo or to a file. ~90 requests, paced under the free plan's limit.
//
// THE TABLE (one row per answer):  symbol (H = heavily traded, T = thin) | feed | endpoint | price |
//   the price's own timestamp in ET | its AGE in minutes AT THE MOMENT THE ANSWER ARRIVED | HTTP status.
//   An empty answer prints "NO DATA", a 4xx/5xx prints "HTTP <code>" in the price column, a quote with
//   no bid or no ask prints "ONE-SIDED": none of these is ever a price and none is counted as one.
//   A bar's timestamp is its START, so a minute bar is already up to 1 minute old when it closes.
//
// FIRST LINE OF THE OUTPUT names the run, worked out from the New York clock:
//   RUN 1 of 3 = after 4:00 PM ET (and before 8:00 PM); RUN 2 of 3 = after 8:00 PM ET (until midnight);
//   RUN 3 of 3 = before 9:30 AM ET (after midnight). Any other time it says NOT ONE OF THE THREE RUNS.
//   The script has no holiday calendar: on a market holiday ages are old BY DESIGN and it cannot tell. On a
//   weekend (Fri 8 PM to Sun 8 PM ET) it says so and the run does not count.
//
// HOW TO RUN (from the repo root, in YOUR OWN terminal; Node 18+). Read the KEY WARNING above first.
//   1. Set the key pair for this shell only, at hidden prompts (nothing echoes; press Enter after each):
//        read -rs ALPACA_API_KEY && export ALPACA_API_KEY
//        read -rs ALPACA_API_SECRET && export ALPACA_API_SECRET
//   2. Run it (about 40 seconds), three times: after 4:00 PM ET, after 8:00 PM ET, before 9:30 AM ET:
//        node scripts/check-overnight-price-age.mjs
//   3. Close the terminal (or `unset ALPACA_API_KEY ALPACA_API_SECRET`) when done, and send the whole
//      output of each run to the Orchestrator.
//   Options: --heavy AAPL,MSFT,...   --thin NATH,UTMD,...   --feeds iex,overnight,boats
//            (add sip and delayed_sip to see what the plan allows; a 403 there is a plan answer, not a bug)
//   The default thin four (NATH, UTMD, PLPC, PSCU) are the Researcher's pick of small, quiet US listings
//   that would pass the app's draftable floor (price >= $1, market cap >= $250M or an ETF, primary
//   exchange; supabase/functions/_shared/symbol-eligibility.ts). They are NOT checked against the app's
//   symbols table (no database access here): pass --thin with names taken from it if you can.

import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const DEFAULT_BASE = 'https://data.alpaca.markets/v2';
const TZ = 'America/New_York';
const TIMEOUT_MS = 10_000;
const PACE_MS = Number(process.env.CHECK_PACE_MS ?? 320); // ~190 requests a minute at most, under the free plan's 200
const DEFAULT_HEAVY = ['AAPL', 'MSFT', 'NVDA', 'SPY', 'TSLA', 'AMZN'];
const DEFAULT_THIN = ['NATH', 'UTMD', 'PLPC', 'PSCU'];
const DEFAULT_FEEDS = ['iex', 'overnight', 'boats'];
// The values Alpaca's public docs list for the `feed` parameter of these three endpoints.
const DOC_FEEDS = ['sip', 'iex', 'delayed_sip', 'boats', 'overnight', 'otc'];

// The base URL is fixed. A test may point it at THIS machine only (a loopback mock); anything else is
// ignored so the key can never be sent to another host by a stray environment variable.
const BASE = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(process.env.CHECK_BASE_URL ?? '')
  ? process.env.CHECK_BASE_URL.replace(/\/$/, '')
  : DEFAULT_BASE;

function fail(msg, code = 2) {
  console.error(`error: ${msg}`);
  process.exit(code);
}

const symList = (s, what) => {
  const out = String(s ?? '').split(',').map((x) => x.trim().toUpperCase()).filter(Boolean);
  if (out.length === 0 || out.some((x) => !/^[A-Z][A-Z0-9.]{0,9}$/.test(x))) fail(`bad ${what}`);
  return out;
};

function args(argv) {
  const out = { heavy: DEFAULT_HEAVY, thin: DEFAULT_THIN, feeds: DEFAULT_FEEDS, now: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--heavy') out.heavy = symList(argv[++i], '--heavy');
    else if (a === '--thin') out.thin = symList(argv[++i], '--thin');
    else if (a === '--feeds') {
      out.feeds = String(argv[++i] ?? '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
      if (out.feeds.length === 0 || out.feeds.some((f) => !DOC_FEEDS.includes(f))) fail(`--feeds takes any of: ${DOC_FEEDS.join(', ')}`);
    } else if (a === '--now') { // testing only: pretend the clock is this instant (the output says so)
      out.now = Date.parse(String(argv[++i] ?? ''));
      if (!Number.isFinite(out.now)) fail('--now takes an ISO instant, e.g. 2026-12-02T01:30:00Z');
    } else if (a === '-h' || a === '--help') {
      console.log('usage: node scripts/check-overnight-price-age.mjs [--heavy A,B] [--thin C,D] [--feeds iex,overnight,boats]');
      process.exit(0);
    } else fail(`unknown argument ${a}`);
  }
  return out;
}

// ---- New York clock ------------------------------------------------------------------------------------

const etFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: TZ, weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
function etParts(ms) {
  const o = {};
  for (const p of etFmt.formatToParts(new Date(ms))) o[p.type] = p.value;
  return o;
}
/** "Wed 2026-12-02 20:14:07 ET" */
function etLabel(ms) {
  const p = etParts(ms);
  return `${p.weekday} ${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second} ET`;
}

/** Which of the three runs is `ms`? Worked out from the New York clock alone (no holiday calendar). */
export function runLabel(ms) {
  const p = etParts(ms);
  const min = Number(p.hour) * 60 + Number(p.minute);
  const day = p.weekday;
  // Closed weekend: Fri 8 PM ET to Sun 8 PM ET (the supplier's overnight session resumes Sunday 8 PM; the exchanges' from 9 PM on 2026-12-06).
  const weekend = day === 'Sat' || (day === 'Fri' && min >= 20 * 60) || (day === 'Sun' && min < 20 * 60);
  if (weekend) return 'NOT ONE OF THE THREE RUNS: closed weekend (Fri 8 PM to Sun 8 PM ET). Prices are old by design; the ages say nothing about overnight.';
  if (min >= 16 * 60 && min < 20 * 60) return 'RUN 1 of 3: after 4:00 PM ET (after-hours, before 8:00 PM).';
  if (min >= 20 * 60) return 'RUN 2 of 3: after 8:00 PM ET (overnight, until midnight).';
  if (min < 9 * 60 + 30) return `RUN 3 of 3: before 9:30 AM ET (${min < 4 * 60 ? 'overnight, after midnight' : 'pre-market, after 4:00 AM'}).`;
  return 'NOT ONE OF THE THREE RUNS: the regular session hours (9:30 AM to 4:00 PM ET); this script does not know market holidays.';
}

// ---- HTTP ----------------------------------------------------------------------------------------------

const KEY = process.env.ALPACA_API_KEY ?? '';
const SECRET = process.env.ALPACA_API_SECRET ?? '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * GET and return { status, body, message, at } without throwing on an HTTP error: a refusal is a data
 * point here, not a failure. `status` is 'ERR' when no answer arrived (network, timeout). Only the status
 * and Alpaca's own short message are kept; no header is ever read back or printed.
 */
async function get(path, attempt = 0) {
  await sleep(PACE_MS);
  let res;
  try {
    res = await fetch(`${BASE}${path}`, {
      headers: { 'APCA-API-KEY-ID': KEY, 'APCA-API-SECRET-KEY': SECRET, accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    return { status: 'ERR', body: null, message: `request failed (${e?.name ?? 'error'})`, at: Date.now() };
  }
  const at = Date.now(); // the moment the answer arrived: the age is measured against this
  if (res.status === 429 && attempt === 0) {
    await sleep(6000);
    return get(path, 1);
  }
  let body = null;
  try { body = await res.json(); } catch { /* not JSON */ }
  const message = res.ok ? '' : String(body?.message ?? '').slice(0, 100);
  return { status: res.status, body: res.ok ? body : null, message, at };
}

// ---- Rows ----------------------------------------------------------------------------------------------

const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
const price2 = (v) => Number(v).toFixed(2);

/** One table row. `kind` is how the row's price reads: 'trade' | 'quote' | 'bar'. */
function rowFrom(base, kind, obj) {
  if (obj === null || obj === undefined || typeof obj !== 'object') {
    return { ...base, price: null, shown: 'NO DATA', note: 'HTTP 200, empty' };
  }
  const t = Date.parse(obj.t);
  if (kind === 'trade') {
    const p = num(obj.p);
    if (!(p > 0) || !Number.isFinite(t)) return { ...base, price: null, shown: 'NO DATA', note: 'trade without a price or time' };
    return { ...base, price: p, shown: price2(p), ts: t, note: `size ${obj.s ?? '?'} exch ${obj.x ?? '?'}` };
  }
  if (kind === 'quote') {
    const bid = num(obj.bp);
    const ask = num(obj.ap);
    const sides = `bid ${bid ?? '?'} x ask ${ask ?? '?'}`;
    if (!Number.isFinite(t)) return { ...base, price: null, shown: 'NO DATA', note: `quote without a time (${sides})` };
    if (!(bid > 0) || !(ask > 0)) return { ...base, price: null, shown: 'ONE-SIDED', ts: t, note: sides };
    return { ...base, price: (bid + ask) / 2, shown: price2((bid + ask) / 2), ts: t, note: `${sides} (midpoint)` };
  }
  const c = num(obj.c);
  if (!(c > 0) || !Number.isFinite(t)) return { ...base, price: null, shown: 'NO DATA', note: 'bar without a close or time' };
  return { ...base, price: c, shown: price2(c), ts: t, note: `bar close; time = bar START; ${obj.n ?? '?'} trades` };
}

async function measure(sym, group, feed) {
  const rows = [];
  const mk = (endpoint, status) => ({ sym, group, feed, endpoint, status });
  const fail_ = (endpoint, r) => ({
    ...mk(endpoint, r.status), price: null, shown: r.status === 'ERR' ? 'NO ANSWER' : `HTTP ${r.status}`,
    note: r.message, at: r.at,
  });
  const q = `feed=${encodeURIComponent(feed)}`;

  const tr = await get(`/stocks/${encodeURIComponent(sym)}/trades/latest?${q}`);
  rows.push(tr.body ? { ...rowFrom(mk('trade', tr.status), 'trade', tr.body.trade), at: tr.at } : fail_('trade', tr));

  const qu = await get(`/stocks/${encodeURIComponent(sym)}/quotes/latest?${q}`);
  rows.push(qu.body ? { ...rowFrom(mk('quote', qu.status), 'quote', qu.body.quote), at: qu.at } : fail_('quote', qu));

  const sn = await get(`/stocks/${encodeURIComponent(sym)}/snapshot?${q}`);
  if (!sn.body) {
    rows.push(fail_('snap', sn));
  } else {
    const b = sn.body;
    for (const [key, endpoint, kind] of [
      ['latestTrade', 'snap.trade', 'trade'], ['latestQuote', 'snap.quote', 'quote'],
      ['minuteBar', 'snap.minuteBar', 'bar'], ['dailyBar', 'snap.dailyBar', 'bar'],
    ]) rows.push({ ...rowFrom(mk(endpoint, sn.status), kind, b[key]), at: sn.at });
  }
  return rows;
}

// ---- Output --------------------------------------------------------------------------------------------

const ageMin = (r) => (r.price !== null && r.ts ? (r.at - r.ts) / 60_000 : null);
function fmtAge(m) {
  if (m === null) return '';
  const s = (Math.abs(m) < 10 ? m.toFixed(2) : m.toFixed(1));
  if (m < 0) return `${s} (clock?)`;
  return m >= 1440 ? `${s} (${(m / 1440).toFixed(1)} d)` : m >= 120 ? `${s} (${(m / 60).toFixed(1)} h)` : s;
}

function printTable(rows) {
  const cols = ['sym', 'feed', 'endpoint', 'price', 'price time (ET)', 'age (min)', 'HTTP', 'note'];
  const lines = rows.map((r) => [
    `${r.sym} ${r.group}`, r.feed, r.endpoint, r.shown,
    r.ts ? etLabel(r.ts).replace(/ ET$/, '') : '', fmtAge(ageMin(r)), String(r.status), r.note ?? '',
  ]);
  const w = cols.map((c, i) => Math.max(c.length, ...lines.map((l) => l[i].length)));
  const fmt = (l) => l.map((c, i) => (i === 3 || i === 5 ? c.padStart(w[i]) : c.padEnd(w[i]))).join('  ').trimEnd();
  console.log(fmt(cols));
  console.log(w.map((n) => '-'.repeat(n)).join('  '));
  let last = '';
  for (const l of lines) {
    const g = `${l[0]}|${l[1]}`;
    if (last && g !== last) console.log('');
    last = g;
    console.log(fmt(l));
  }
}

const med = (a) => { const s = [...a].sort((x, y) => x - y); const n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
const span = (a) => (a.length === 0 ? 'none priced' : `min ${fmtAge(Math.min(...a))} / median ${fmtAge(med(a))} / max ${fmtAge(Math.max(...a))}`);

function printSummary(rows, feeds) {
  console.log('\nSUMMARY: price age in minutes, per feed and endpoint. "priced" counts only rows that carry a real price.');
  console.log('         (the Researcher draws no conclusion here: read the table; the Orchestrator and Planner judge.)');
  for (const feed of feeds) {
    console.log(`\n  feed=${feed}`);
    const eps = [...new Set(rows.filter((r) => r.feed === feed).map((r) => r.endpoint))];
    for (const ep of eps) {
      for (const [g, name] of [['H', 'heavy'], ['T', 'thin']]) {
        const rs = rows.filter((r) => r.feed === feed && r.endpoint === ep && r.group === g);
        if (rs.length === 0) continue;
        const priced = rs.filter((r) => r.price !== null);
        const refused = rs.filter((r) => typeof r.status === 'number' && r.status >= 400).length;
        const none = rs.length - priced.length;
        console.log(`    ${ep.padEnd(14)} ${name.padEnd(5)} priced ${priced.length}/${rs.length}` +
          `${none ? ` (${none} without a price${refused ? `, ${refused} refused` : ''})` : ''}  ${span(priced.map(ageMin))}`);
      }
    }
  }
}

async function main() {
  const { heavy, thin, feeds, now } = args(process.argv.slice(2));
  const nowMs = now ?? Date.now();
  console.log(runLabel(nowMs));
  console.log(`Now: ${etLabel(nowMs)} (${new Date(nowMs).toISOString()})${now ? '  ** CLOCK OVERRIDDEN with --now: for a test, not a real run **' : ''}`);
  console.log('KEY WARNING: this run uses the Alpaca key pair in ALPACA_API_KEY / ALPACA_API_SECRET.');
  console.log('             Use ONLY a pair you already have saved. NEVER regenerate the prod key for this.');
  if (!KEY || !SECRET) fail('set ALPACA_API_KEY and ALPACA_API_SECRET in this shell first, at hidden prompts (see the header)');
  console.log(`Read-only: GET only. ${heavy.length} heavy (H) + ${thin.length} thin (T) stocks x feeds ${feeds.join(', ')}; ${BASE}\n`);

  const rows = [];
  let first = true;
  for (const feed of feeds) {
    for (const [group, list] of [['H', heavy], ['T', thin]]) {
      for (const sym of list) {
        const r = await measure(sym, group, feed);
        // The very first answer being a 401 means the key itself is wrong: stop instead of printing 90 refusals.
        if (first && r.every((x) => x.status === 401)) fail('Alpaca refused the key pair (HTTP 401). Check it is a saved pair, typed at the prompts.');
        first = false;
        rows.push(...r);
      }
    }
  }
  printTable(rows);
  printSummary(rows, feeds);
  const priced = rows.filter((r) => r.price !== null).length;
  console.log(`\nDone: ${rows.length} answers, ${priced} with a price, ${rows.length - priced} without (NO DATA / ONE-SIDED / HTTP error / NO ANSWER).`);
  console.log('No key was printed or stored. Close this terminal or `unset ALPACA_API_KEY ALPACA_API_SECRET`.');
  process.exit(priced === 0 ? 2 : 0);
}

// Run only when executed directly (so the run-label logic can be imported by a test).
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main().catch((e) => fail(e?.message ?? String(e)));

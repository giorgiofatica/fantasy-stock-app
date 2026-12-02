#!/usr/bin/env node
// =====================================================================================================
// KEY WARNING. Use ONLY an Alpaca key pair you ALREADY HAVE SAVED. NEVER regenerate the app's (prod)
// key in Alpaca's dashboard to run this: regenerating rotates the key every edge function uses, and
// prod pricing breaks until the new one is set. Type the key at the hidden prompts below; never put it
// in a file, a command line, shell history or a chat. This script never prints it.
// =====================================================================================================
//
// Is Alpaca's DAILY bar built from the REGULAR session (9:30-16:00 ET) only? (read-only check)
//
// WHY. claims-run fills claims at the session's 1Day bar OPEN, and snapshot-week-end scores from the
// 1Day bar CLOSE (_shared/week-price.ts, feed=iex). Exchanges add an overnight session from Sun
// 2026-12-06 9:00 PM ET (docs/research/2026-12-01-23-hour-trading.md), and pre-market (4:00-9:30) and
// after-hours (16:00-20:00) prints already exist. Alpaca does not document whether a daily bar's open
// and close count those prints. If they do, a claim fills at a pre-market price and a week ends on an
// after-hours price.
//
// WHAT IT READS, with the SAME endpoints and feed as the code (https://data.alpaca.markets/v2,
// feed=iex). GETs only; nothing is written anywhere.
//   OPEN mode (default), per stock and date, three prices:
//     daily   the 1Day bar's OPEN (what claims-run uses);
//     9:30    the OPEN of the first 1Min bar at or after 9:30 ET (the regular session's first print);
//     before  the LAST trade before 9:30 ET (from 8 PM ET the evening before: overnight + pre-market);
//   and says which one the daily open equals. To explain a mismatch it also looks at every 1Min bar
//   from 8 PM the evening before to 10:00 ET.
//   CLOSE mode (--close), per stock and date, three prices:
//     daily   the 1Day bar's CLOSE (what snapshot-week-end uses);
//     16:00   the CLOSE of the last 1Min bar before the regular close (16:00 ET, or a half day's);
//     after   the LAST trade after the close, up to 8 PM ET;
//   and the 1Min bars from 15:30 to 20:00 ET to explain a mismatch.
//
// VERDICTS, per stock and date (to the cent):
//   regular session  the daily price equals the regular session's print (the 9:30 bar open / the last
//                    bar close before 16:00), or a bar up to 10 minutes LATER (open) / EARLIER (close)
//                    inside the session (an IEX-only feed can miss the first or last print: innocent).
//                    The line says which.
//   pre-market       (open) the daily open equals a print from BEFORE 9:30, which is named; "overnight"
//                    when it is from 8 PM to 4 AM. Claims would fill at that earlier price.
//   after-hours      (close) the daily close equals a print from AFTER the close, which is named. Week
//                    ends would be scored on that later price.
//   neither          equal to none of them. The line shows all three and whose bar range it falls in;
//                    read it by eye.
//   CAN'T TELL       a bar is missing (a quiet stock, a holiday, no session).
// "(ambiguous)" is added when the regular and the extended price are the SAME number: such a stock
// proves nothing either way. That is why a day with a real after-hours move matters (below).
// Exit code: 0 all judged stocks regular session; 1 any pre-market or after-hours; 3 any "neither"
// (and none extended); 2 errors or nothing judged.
//
// HOW TO RUN (from the repo root, in YOUR OWN terminal; Node 18+). Read the KEY WARNING above first.
//   1. Set the key pair for this shell only, at hidden prompts (nothing echoes; press Enter after each):
//        read -rs ALPACA_API_KEY && export ALPACA_API_KEY
//        read -rs ALPACA_API_SECRET && export ALPACA_API_SECRET
//   2. The suggested runs (each takes about a minute; it paces itself under Alpaca's free-plan limit):
//        node scripts/check-claims-open-price.mjs --dates 2026-11-18,2026-12-04,2026-12-07
//        node scripts/check-claims-open-price.mjs --close --dates 2026-11-17,2026-12-04,2026-12-07
//      Why those dates. NVIDIA (NVDA, one of the ten) reported earnings after the close on Tue
//      2026-11-17 and traded well above its regular close after hours (closed $155.39, as high as
//      ~$161 after hours, per press reports), so on 11-17 (close) and the morning of 11-18 (open) its
//      extended prices really differ from the regular ones: a daily bar that counts extended prints
//      shows it there. 12-04 is the last session before overnight trading starts (the baseline);
//      12-07 is the first after it. A quiet day can match by chance and proves nothing on its own.
//      Run the open mode after 9:45 AM ET and the close mode after 8:05 PM ET on the latest date; a
//      date that is too recent is skipped with a note.
//   Options: --symbols AAPL,MSFT (default: the ten below); a half day's close as DATE@HH:MM, e.g.
//   --close --dates 2026-11-27@13:00 (or --close-at 13:00 for every date).
//   3. Close the terminal (or `unset ALPACA_API_KEY ALPACA_API_SECRET`) when done, and send the whole
//      output to the Orchestrator.

const BASE = 'https://data.alpaca.markets/v2';
const FEED = 'iex';
const TZ = 'America/New_York';
const TIMEOUT_MS = 10_000;
const PACE_MS = Number(process.env.CHECK_PACE_MS ?? 320); // ~190 requests a minute at most, under the free plan's 200
const DEFAULT_SYMBOLS = ['AAPL', 'MSFT', 'NVDA', 'AMZN', 'GOOGL', 'META', 'TSLA', 'SPY', 'JPM', 'KO'];

function fail(msg, code = 2) {
  console.error(`error: ${msg}`);
  process.exit(code);
}

function parseHHMM(s, what) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s ?? ''));
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) fail(`${what} takes HH:MM (ET), e.g. 13:00`);
  return [Number(m[1]), Number(m[2])];
}

function args(argv) {
  const out = { dates: [], symbols: DEFAULT_SYMBOLS, close: false, closeAt: [16, 0] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--date' || a === '--dates') out.dates.push(...String(argv[++i] ?? '').split(',').map((s) => s.trim()).filter(Boolean));
    else if (a === '--close') out.close = true;
    else if (a === '--close-at') out.closeAt = parseHHMM(argv[++i], '--close-at');
    else if (a === '--symbols') out.symbols = String(argv[++i] ?? '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
    else if (a === '-h' || a === '--help') {
      console.log('usage: node scripts/check-claims-open-price.mjs [--close [--close-at HH:MM]] --dates YYYY-MM-DD[@HH:MM],... [--symbols AAPL,MSFT]');
      process.exit(0);
    } else fail(`unknown argument ${a}`);
  }
  if (out.dates.length === 0) fail('pass --dates YYYY-MM-DD[,YYYY-MM-DD...] (the sessions to check)');
  out.dates = out.dates.map((d) => {
    const [date, at] = d.split('@');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) fail(`bad date ${d}`);
    return { date, closeAt: at ? parseHHMM(at, `${d}`) : out.closeAt };
  });
  if (out.symbols.length === 0 || out.symbols.some((s) => !/^[A-Z][A-Z0-9.]{0,9}$/.test(s))) fail('bad --symbols');
  return out;
}

/** Minutes east of UTC for New York at a given instant (e.g. -300 in winter). */
function nyOffsetMinutes(ms) {
  const part = new Intl.DateTimeFormat('en-US', { timeZone: TZ, timeZoneName: 'shortOffset' })
    .formatToParts(new Date(ms)).find((p) => p.type === 'timeZoneName')?.value ?? '';
  const m = /GMT([+-])(\d{1,2})(?::(\d{2}))?/.exec(part);
  if (!m) return 0; // "GMT" alone
  return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0));
}

/** The instant of a New York wall-clock time on a date (DST-correct). */
function nyInstant(date, hh, mm) {
  const [y, mo, d] = date.split('-').map(Number);
  const wall = Date.UTC(y, mo - 1, d, hh, mm);
  let ms = wall - nyOffsetMinutes(wall) * 60_000;
  ms = wall - nyOffsetMinutes(ms) * 60_000; // once more, for a date on a DST boundary
  return ms;
}

function nyParts(t) {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  return f.format(new Date(t));
}
const nyLabel = (t) => `${nyParts(t)} ET`;
const nyHour = (t) => Number(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: '2-digit', hourCycle: 'h23' }).format(new Date(t)));

const KEY = process.env.ALPACA_API_KEY ?? '';
const SECRET = process.env.ALPACA_API_SECRET ?? '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** GET a JSON body. Errors are reported by status and Alpaca's message only, never a header. */
async function get(path) {
  await sleep(PACE_MS);
  let res;
  try {
    res = await fetch(`${BASE}${path}`, {
      headers: { 'APCA-API-KEY-ID': KEY, 'APCA-API-SECRET-KEY': SECRET, accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    throw new Error(`request failed (${e?.name ?? 'error'})`);
  }
  if (!res.ok) {
    let msg = '';
    try { msg = String((await res.json())?.message ?? ''); } catch { /* not JSON */ }
    throw new Error(`HTTP ${res.status}${msg ? `: ${msg.slice(0, 120)}` : ''}`);
  }
  return res.json();
}

const iso = (ms) => new Date(ms).toISOString();
const q = (o) => Object.entries(o).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
const eq = (a, b) => a != null && b != null && Math.abs(Number(a) - Number(b)) < 0.005;
const fmt = (v) => (v == null ? '     n/a' : Number(v).toFixed(2).padStart(8));
const off = (v, ref, what) => `${(Math.round((Number(v) - Number(ref)) * 100) / 100).toFixed(2)} off ${what}`;
const inRange = (v, b) => b && Number(b.l) - 0.005 <= v && v <= Number(b.h) + 0.005;

async function bars(sym, timeframe, start, end) {
  const body = await get(`/stocks/bars?${q({
    symbols: sym, timeframe, start: typeof start === 'string' ? start : iso(start),
    end: typeof end === 'string' ? end : iso(end), feed: FEED, limit: 10000,
  })}`);
  return Array.isArray(body?.bars?.[sym]) ? body.bars[sym] : [];
}

/** The LAST trade in [startMs, endMs], or null. */
async function lastTrade(sym, startMs, endMs) {
  const body = await get(`/stocks/${encodeURIComponent(sym)}/trades?${q({ start: iso(startMs), end: iso(endMs), feed: FEED, limit: 1, sort: 'desc' })}`);
  return Array.isArray(body?.trades) && body.trades.length > 0 ? body.trades[0] : null;
}

const extendedWord = (t) => (nyHour(t) >= 20 || nyHour(t) < 4 ? 'overnight' : null);

async function checkOpen(sym, date) {
  const openMs = nyInstant(date, 9, 30);
  const prevEvening = nyInstant(date, 20, 0) - 86_400_000; // 8 PM ET the calendar day before
  const daily = (await bars(sym, '1Day', date, date))[0] ?? null;
  const session = await bars(sym, '1Min', openMs, openMs + 30 * 60_000 - 1);
  const early = await bars(sym, '1Min', prevEvening, openMs - 1);
  const before = await lastTrade(sym, prevEvening, openMs - 1);
  const first = session.find((b) => Date.parse(b.t) >= openMs) ?? null;
  const D = daily?.o;
  const cols = `daily open ${fmt(D)} | 9:30 bar open ${fmt(first?.o)}${first ? ` (${nyParts(first.t)})` : ''}` +
    ` | last before 9:30 ${fmt(before?.p)}${before ? ` (${nyParts(before.t)})` : ''}`;
  if (!daily || !first) return { verdict: "CAN'T TELL", line: `${cols}  [${!daily ? 'no daily bar' : 'no bar after 9:30'}]` };

  const earlyMatch = eq(D, before?.p) ? { t: before.t, what: 'the last price before 9:30' }
    : (() => { const b = early.find((x) => eq(x.o, D)); return b ? { t: b.t, what: `the ${nyLabel(b.t)} bar open` } : null; })();
  if (eq(D, first.o)) {
    return { verdict: 'regular session', line: `${cols}  [= the 9:30 bar open${earlyMatch ? `; ALSO = ${earlyMatch.what} (ambiguous)` : ''}]` };
  }
  const later = session.find((b) => b !== first && Date.parse(b.t) < openMs + 10 * 60_000 && eq(b.o, D));
  if (later && !earlyMatch) return { verdict: 'regular session', line: `${cols}  [= the ${nyLabel(later.t)} bar open: a later in-session print]` };
  if (earlyMatch) {
    const night = extendedWord(earlyMatch.t);
    return { verdict: 'pre-market', line: `${cols}  [= ${earlyMatch.what}, BEFORE the regular open${night ? `: ${night}` : ''}${later ? '; also = a later in-session bar (ambiguous)' : ''}]` };
  }
  const hint = [...early, ...session].find((b) => inRange(D, b));
  return { verdict: 'neither', line: `${cols}  [${off(D, first.o, 'the 9:30 bar open')}; ${hint ? `inside the ${nyLabel(hint.t)} bar's range` : 'inside no 1Min bar from 8 PM the evening before to 10:00'}]` };
}

async function checkClose(sym, date, closeAt) {
  const closeMs = nyInstant(date, closeAt[0], closeAt[1]);
  const endMs = nyInstant(date, 20, 0);
  const daily = (await bars(sym, '1Day', date, date))[0] ?? null;
  const regular = await bars(sym, '1Min', closeMs - 30 * 60_000, closeMs - 1);
  const late = await bars(sym, '1Min', closeMs, endMs);
  const after = await lastTrade(sym, closeMs, endMs);
  const last = regular.length > 0 ? regular[regular.length - 1] : null;
  const C = daily?.c;
  const cols = `daily close ${fmt(C)} | last bar close ${fmt(last?.c)}${last ? ` (${nyParts(last.t)})` : ''}` +
    ` | last after close ${fmt(after?.p)}${after ? ` (${nyParts(after.t)})` : ''}`;
  if (!daily || !last) return { verdict: "CAN'T TELL", line: `${cols}  [${!daily ? 'no daily bar' : 'no bar in the 30 min before the close'}]` };

  const lateMatch = eq(C, after?.p) ? { what: 'the last price after the close' }
    : (() => { const b = [...late].reverse().find((x) => eq(x.c, C)); return b ? { what: `the ${nyLabel(b.t)} bar close` } : null; })();
  if (eq(C, last.c)) {
    return { verdict: 'regular session', line: `${cols}  [= the last regular bar close${lateMatch ? `; ALSO = ${lateMatch.what} (ambiguous)` : ''}]` };
  }
  const earlier = [...regular].reverse().find((b) => b !== last && Date.parse(b.t) >= closeMs - 10 * 60_000 && eq(b.c, C));
  if (earlier && !lateMatch) return { verdict: 'regular session', line: `${cols}  [= the ${nyLabel(earlier.t)} bar close: an earlier in-session print]` };
  if (lateMatch) return { verdict: 'after-hours', line: `${cols}  [= ${lateMatch.what}, AFTER the regular close${earlier ? '; also = an earlier in-session bar (ambiguous)' : ''}]` };
  const hint = [...regular, ...late].find((b) => inRange(C, b));
  return { verdict: 'neither', line: `${cols}  [${off(C, last.c, 'the last bar close')}; ${hint ? `inside the ${nyLabel(hint.t)} bar's range` : 'inside no 1Min bar from 15:30 to 20:00'}]` };
}

async function main() {
  const { dates, symbols, close } = args(process.argv.slice(2));
  console.log('KEY WARNING: this run uses the Alpaca key pair in ALPACA_API_KEY / ALPACA_API_SECRET.');
  console.log('             Use ONLY a pair you already have saved. NEVER regenerate the prod key for this.');
  if (!KEY || !SECRET) fail('set ALPACA_API_KEY and ALPACA_API_SECRET in this shell first, at hidden prompts (see the header)');
  console.log(`Mode: ${close ? 'CLOSE (the week-end price)' : 'OPEN (the claims price)'}; feed=${FEED}; ${symbols.length} stocks x ${dates.length} dates\n`);

  const tally = { 'regular session': 0, 'pre-market': 0, 'after-hours': 0, neither: 0, "CAN'T TELL": 0, ERROR: 0, SKIPPED: 0 };
  for (const { date, closeAt } of dates) {
    const ready = close ? nyInstant(date, 20, 5) : nyInstant(date, 9, 45);
    if (Date.now() < ready) {
      console.log(`== ${date}: SKIPPED (too early: run ${close ? 'after 8:05 PM' : 'after 9:45 AM'} ET on that date)\n`);
      tally.SKIPPED++;
      continue;
    }
    const ref = close ? nyInstant(date, closeAt[0], closeAt[1]) : nyInstant(date, 9, 30);
    console.log(`== ${date}: regular ${close ? 'close' : 'open'} ${nyLabel(ref)}`);
    for (const sym of symbols) {
      try {
        const r = close ? await checkClose(sym, date, closeAt) : await checkOpen(sym, date);
        tally[r.verdict]++;
        console.log(`  ${r.verdict.padEnd(15)} ${sym.padEnd(6)} ${r.line}`);
      } catch (e) {
        tally.ERROR++;
        console.log(`  ${'ERROR'.padEnd(15)} ${sym.padEnd(6)} ${e.message}`);
      }
    }
    console.log('');
  }

  const ext = close ? 'after-hours' : 'pre-market';
  console.log(`SUMMARY: ${tally['regular session']} regular session, ${tally[ext]} ${ext}, ${tally.neither} neither, ` +
    `${tally["CAN'T TELL"]} can't tell, ${tally.ERROR} errors, ${tally.SKIPPED} dates skipped`);
  if (tally[ext] > 0) {
    console.log(close
      ? 'VERDICT: the daily bar CLOSE took an AFTER-HOURS print for at least one stock: week ends would be scored on it.'
      : 'VERDICT: the daily bar OPEN took a PRE-MARKET print for at least one stock: claims would fill at it.');
    process.exit(1);
  }
  if (tally.neither > 0) {
    console.log('VERDICT: at least one "neither": read those lines by eye (no regular or extended print matched).');
    process.exit(3);
  }
  if (tally['regular session'] === 0) {
    console.log('VERDICT: nothing could be judged (skipped dates, missing bars or errors).');
    process.exit(2);
  }
  console.log(`VERDICT: regular session. The daily bar ${close ? 'close' : 'open'} matched the regular session for every stock judged.` +
    ' Check the "(ambiguous)" lines: those prove nothing either way.');
  process.exit(tally.ERROR > 0 ? 2 : 0);
}

main().catch((e) => fail(e?.message ?? String(e)));

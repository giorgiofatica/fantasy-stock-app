#!/usr/bin/env node
// Does Alpaca's DAILY bar open equal the REGULAR SESSION's first print? (read-only check)
//
// WHY. claims-run fills every claim at the session's 1Day bar OPEN (supabase/functions/claims-run/
// deps.ts -> _shared/week-price.ts fetchWeekPrices, feed=iex). Exchanges add an overnight session
// from Sun 2026-12-06 9:00 PM ET (docs/research/2026-12-01-23-hour-trading.md). Alpaca does not say
// whether a daily bar's open counts prints from before 9:30 AM ET (overnight or pre-market). If it
// does, a claim would fill at an overnight price, not "at the opening price".
//
// WHAT IT DOES, per stock, for ONE session date, with the SAME endpoints and feed as the code
// (https://data.alpaca.markets/v2, feed=iex). Everything is a GET; nothing is written anywhere.
//   1. the 1Day bar's open for that date (what claims-run uses today);
//   2. the first 1Min bar at or after 9:30 AM ET (the regular session's first print, as a bar);
//   3. the first trade at or after 9:30 AM ET (shown for reference);
//   4. the 1Min bars from 8:00 PM ET the evening before up to 9:30 AM ET (overnight + pre-market),
//      to find WHICH early print the daily open came from when it differs.
// Then a verdict per stock:
//   SAME       the daily open equals the 9:30 minute bar's open (to the cent): the daily bar starts at
//              the regular session, and claims fill at the regular open. Nothing to do.
//   DIFFERENT  the daily open is NOT the regular session's first print. If the daily open matches an
//              earlier print, the line says when ("matches the 04:00 ET bar" = pre-market; a time
//              between 20:00 and 04:00 = OVERNIGHT). That means claims would fill at that earlier
//              price, and claims-run should take its price from the 9:30 minute bar instead (the
//              change is scoped in the worker's report: claims-run's own files, one deploy).
//   CAN'T TELL a bar is missing (a quiet stock, a holiday, a date with no session yet). Not a verdict.
// The last line sums it up. Exit code 0 when every stock is SAME, 1 when any is DIFFERENT, 2 on an
// error or when nothing could be judged.
//
// HOW TO RUN (from the repo root, in YOUR OWN terminal; needs Node 18+):
//   1. Put the Alpaca market-data key pair in this shell only, typed at hidden prompts, so it never
//      lands in shell history, a file or a chat:
//        read -rs ALPACA_API_KEY && export ALPACA_API_KEY
//        read -rs ALPACA_API_SECRET && export ALPACA_API_SECRET
//      Use a pair you already hold. Do NOT regenerate the app's key in Alpaca's dashboard to get one:
//      that rotates the key prod uses. A key of the same Alpaca account and data plan gives the same
//      iex data. The script never prints either value.
//   2. Run it for the session you want, after 9:45 AM ET on that day (or any later day):
//        node scripts/check-claims-open-price.mjs --date 2026-12-07
//      Optional: --symbols AAPL,MSFT,NVDA   (default: ten liquid names below)
//   3. Close the terminal (or `unset ALPACA_API_KEY ALPACA_API_SECRET`) when done.
// A useful baseline: run it once for a session BEFORE 2026-12-06 too (e.g. --date 2026-12-04).
//
// --close MODE (the same question for the week-END price; snapshot-week-end scores from the 1Day bar
// CLOSE via _shared/week-price.ts): compares the daily bar's close with the close of the LAST 1Min
// bar before the regular close (16:00 ET, or --close-at HH:MM on a half day, e.g. 13:00), and, when
// they differ, names the LATER print (after-hours, 16:00-20:00 ET) the daily close matches.
//   node scripts/check-claims-open-price.mjs --close --date 2026-12-07
// Run it after 8:05 PM ET on that date, so the after-hours session is over. Same verdicts and exit
// codes: DIFFERENT means a week-end price would be an after-hours print, not the regular close.
// Pre-market prints (4:00-9:30 AM ET) already exist, so a DIFFERENT there means the daily bar was
// never regular-session-only, overnight or not.

const BASE = 'https://data.alpaca.markets/v2';
const FEED = 'iex';
const TZ = 'America/New_York';
const TIMEOUT_MS = 10_000;
const DEFAULT_SYMBOLS = ['AAPL', 'MSFT', 'NVDA', 'AMZN', 'GOOGL', 'META', 'TSLA', 'SPY', 'JPM', 'KO'];

function fail(msg, code = 2) {
  console.error(`error: ${msg}`);
  process.exit(code);
}

function args(argv) {
  const out = { date: null, symbols: DEFAULT_SYMBOLS, close: false, closeAt: [16, 0] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--date') out.date = argv[++i];
    else if (a === '--close') out.close = true;
    else if (a === '--close-at') {
      const m = /^(\d{1,2}):(\d{2})$/.exec(String(argv[++i] ?? ''));
      if (!m) fail('--close-at takes HH:MM (ET), e.g. 13:00');
      out.closeAt = [Number(m[1]), Number(m[2])];
    }
    else if (a === '--symbols') out.symbols = String(argv[++i] ?? '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
    else if (a === '-h' || a === '--help') {
      console.log('usage: node scripts/check-claims-open-price.mjs [--close [--close-at HH:MM]] --date YYYY-MM-DD [--symbols AAPL,MSFT]');
      process.exit(0);
    } else fail(`unknown argument ${a}`);
  }
  if (!out.date || !/^\d{4}-\d{2}-\d{2}$/.test(out.date)) fail('pass --date YYYY-MM-DD (the session to check)');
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

function nyLabel(iso) {
  const t = new Date(iso);
  const f = new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  return `${f.format(t)} ET`;
}

const KEY = process.env.ALPACA_API_KEY ?? '';
const SECRET = process.env.ALPACA_API_SECRET ?? '';

/** GET a JSON body. Errors are reported by status and Alpaca's message only, never a header. */
async function get(path) {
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
const sameCent = (a, b) => Math.abs(Number(a) - Number(b)) < 0.005;

async function bars(sym, timeframe, startMs, endMsOrDate, limit) {
  const body = await get(`/stocks/bars?${q({
    symbols: sym, timeframe, start: typeof startMs === 'string' ? startMs : iso(startMs),
    end: typeof endMsOrDate === 'string' ? endMsOrDate : iso(endMsOrDate), feed: FEED, limit,
  })}`);
  return Array.isArray(body?.bars?.[sym]) ? body.bars[sym] : [];
}

async function firstTrade(sym, startMs, endMs) {
  const body = await get(`/stocks/${encodeURIComponent(sym)}/trades?${q({ start: iso(startMs), end: iso(endMs), feed: FEED, limit: 1 })}`);
  return Array.isArray(body?.trades) && body.trades.length > 0 ? body.trades[0] : null;
}

async function checkOne(sym, date, openMs) {
  const prevEvening = nyInstant(date, 20, 0) - 86_400_000; // 8:00 PM ET the calendar day before
  const daily = (await bars(sym, '1Day', date, date, 5))[0] ?? null;
  const minute = (await bars(sym, '1Min', openMs, openMs + 10 * 60_000, 1))[0] ?? null;
  const trade = await firstTrade(sym, openMs, openMs + 10 * 60_000);
  const early = await bars(sym, '1Min', prevEvening, openMs - 1, 10000);

  const fmt = (v) => (v == null ? '   n/a' : Number(v).toFixed(2).padStart(8));
  const cols = `daily open ${fmt(daily?.o)} | 9:30 bar open ${fmt(minute?.o)}` +
    (minute && Date.parse(minute.t) !== openMs ? ` (first bar ${nyLabel(minute.t)})` : '') +
    ` | first trade ${fmt(trade?.p)} | pre-9:30 bars ${String(early.length).padStart(4)}`;
  if (!daily || !minute) return { sym, verdict: "CAN'T TELL", line: `${cols}  (${!daily ? 'no daily bar' : 'no bar after 9:30 yet'})` };
  if (sameCent(daily.o, minute.o)) return { sym, verdict: 'SAME', line: cols };
  const match = early.find((b) => sameCent(b.o, daily.o));
  const why = match
    ? `daily open matches the ${nyLabel(match.t)} bar, BEFORE the regular open`
    : 'daily open matches no 1Min bar from 8 PM the evening before to 9:30';
  return { sym, verdict: 'DIFFERENT', line: `${cols}  (${why})` };
}

async function checkClose(sym, date, closeMs) {
  const daily = (await bars(sym, '1Day', date, date, 5))[0] ?? null;
  const regular = await bars(sym, '1Min', closeMs - 30 * 60_000, closeMs - 1, 10000);
  const last = regular.length > 0 ? regular[regular.length - 1] : null;
  const late = await bars(sym, '1Min', closeMs, nyInstant(date, 20, 0), 10000);
  const fmt = (v) => (v == null ? '   n/a' : Number(v).toFixed(2).padStart(8));
  const cols = `daily close ${fmt(daily?.c)} | last regular bar close ${fmt(last?.c)}` +
    (last ? ` (${nyLabel(last.t)} bar)` : '') + ` | after-close bars ${String(late.length).padStart(4)}`;
  if (!daily || !last) return { sym, verdict: "CAN'T TELL", line: `${cols}  (${!daily ? 'no daily bar' : 'no bar in the last 30 min before the close'})` };
  if (sameCent(daily.c, last.c)) return { sym, verdict: 'SAME', line: cols };
  const match = [...late].reverse().find((b) => sameCent(b.c, daily.c));
  const why = match
    ? `daily close matches the ${nyLabel(match.t)} bar, AFTER the regular close`
    : 'daily close matches no 1Min bar from the close to 8 PM';
  return { sym, verdict: 'DIFFERENT', line: `${cols}  (${why})` };
}

async function main() {
  const { date, symbols, close, closeAt } = args(process.argv.slice(2));
  if (!KEY || !SECRET) fail('set ALPACA_API_KEY and ALPACA_API_SECRET in this shell first (see the header)');
  const openMs = nyInstant(date, 9, 30);
  const closeMs = nyInstant(date, closeAt[0], closeAt[1]);
  if (!close && Date.now() < openMs + 11 * 60_000) fail(`the ${date} session has not run 10 minutes yet; run after 9:45 AM ET`);
  if (close && Date.now() < nyInstant(date, 20, 5)) fail(`the ${date} after-hours session is not over yet; run --close after 8:05 PM ET`);

  console.log(close
    ? `Session ${date}: regular close ${nyLabel(iso(closeMs))} (${iso(closeMs)}), feed=${FEED}, mode=close`
    : `Session ${date}: regular open ${nyLabel(iso(openMs))} (${iso(openMs)}), feed=${FEED}`);
  const what = close ? 'close' : 'open';
  const results = [];
  for (const sym of symbols) {
    try {
      const r = close ? await checkClose(sym, date, closeMs) : await checkOne(sym, date, openMs);
      results.push(r);
      console.log(`${r.verdict.padEnd(10)} ${sym.padEnd(6)} ${r.line}`);
    } catch (e) {
      results.push({ sym, verdict: 'ERROR' });
      console.log(`${'ERROR'.padEnd(10)} ${sym.padEnd(6)} ${e.message}`);
    }
  }
  const n = (v) => results.filter((r) => r.verdict === v).length;
  console.log(`\nSUMMARY: ${n('SAME')} same, ${n('DIFFERENT')} different, ${n("CAN'T TELL")} can't tell, ${n('ERROR')} errors`);
  if (n('DIFFERENT') > 0) {
    console.log(close
      ? 'VERDICT: the daily bar close is NOT the regular session\'s last print for at least one stock.\n' +
        '         A week-end price would be an after-hours print. Send this output to the Orchestrator.'
      : 'VERDICT: the daily bar open is NOT the regular session\'s first print for at least one stock.\n' +
        '         Claims would fill at an earlier (pre-market or overnight) price. Send this output to the Orchestrator.');
    process.exit(1);
  }
  if (n('SAME') === 0) {
    console.log('VERDICT: nothing could be judged (missing bars or errors). Re-run later in the session or for another date.');
    process.exit(2);
  }
  console.log(`VERDICT: SAME. The daily bar ${what} is the regular session's ${close ? 'last' : 'first'} print for every stock judged.`);
  process.exit(n('ERROR') > 0 ? 2 : 0);
}

main().catch((e) => fail(e?.message ?? String(e)));

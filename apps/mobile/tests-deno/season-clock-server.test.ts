// season-clock-server (hours plan, workstream 4, part 2, item 5): every season check (isSeasonOver / getSeasonPhase) reads the SERVER's
// clock, all of them together. Part 1 left them on the phone's clock beside a league switcher on the server's, so a phone a minute
// fast showed the switcher's "finished" chip and a sheet that still traded. Promised to Copilot on #701.
//
// What stays on the PHONE's clock: decideTradeGate(now, market). It adds the market row's offset itself, so giving it the server's
// time would count the offset twice (the part 1 double-offset bug).
import { assert, assertEquals } from 'jsr:@std/assert';

import { serverNow } from '../lib/market/marketWatch.ts';
import { SOURCES } from './sourceManifest.generated.ts';

/** The text between the parentheses of the call that starts at `open` (the index of its "("), split at top-level commas. */
function callArguments(text: string, open: number): string[] {
  const args: string[] = [];
  let depth = 0;
  let start = open + 1;
  for (let i = open; i < text.length; i++) {
    const ch = text[i];
    if (ch === '(' || ch === '[' || ch === '{') depth++;
    else if (ch === ')' || ch === ']' || ch === '}') {
      depth--;
      if (depth === 0) {
        args.push(text.slice(start, i).trim());
        return args;
      }
    } else if (ch === ',' && depth === 1) {
      args.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  return args;
}

/** Every call of `name(` in the app's source, outside its own definition: file, line and the second argument (the clock). */
function seasonChecks(name: string): { file: string; line: number; clock: string }[] {
  const out: { file: string; line: number; clock: string }[] = [];
  for (const [file, text] of Object.entries(SOURCES)) {
    if (file === 'lib/weekStatus.ts') continue; // the definitions, and getSeasonPhase's own use inside isSeasonOver
    const pattern = new RegExp(`(?<![\\w.])${name}\\(`, 'g');
    for (const m of text.matchAll(pattern)) {
      const open = m.index! + name.length;
      // A comment that mentions the call, or an import line, is not a call.
      const lineStart = text.lastIndexOf('\n', m.index!) + 1;
      if (/^\s*(\/\/|\*|\/\*)/.test(text.slice(lineStart, m.index!))) continue;
      const args = callArguments(text, open);
      out.push({ file, line: text.slice(0, m.index!).split('\n').length, clock: args[1] ?? '' });
    }
  }
  return out;
}

const CLOCK_OK = /^seasonNow$|^serverNow\(/;

Deno.test('every isSeasonOver and getSeasonPhase call in the app is given the server clock', () => {
  const calls = [...seasonChecks('isSeasonOver'), ...seasonChecks('getSeasonPhase')];
  // The nine sites the review of #701 named, plus the Matchup roster's own: if the scan found fewer, it is reading nothing.
  assert(calls.length >= 10, `only ${calls.length} season checks found`);
  const wrong = calls.filter((c) => !CLOCK_OK.test(c.clock)).map((c) => `${c.file}:${c.line} passes "${c.clock}"`);
  assertEquals(wrong, [], 'a season check on the phone clock (new Date(), now, env.now) is the bug');
});

Deno.test('a file that names seasonNow defines it from serverNow, never from the phone clock', () => {
  const offenders: string[] = [];
  for (const [file, text] of Object.entries(SOURCES)) {
    if (!/\bconst seasonNow\b/.test(text)) continue;
    const m = text.match(/\bconst seasonNow\b[^;]*;/s);
    if (!m || !/serverNow\(/.test(m[0])) offenders.push(file);
  }
  assertEquals(offenders, []);
});

Deno.test('decideTradeGate keeps the PHONE clock where it is called with a market row (it adds the offset itself)', () => {
  const calls: string[] = [];
  for (const [file, text] of Object.entries(SOURCES)) {
    if (file === 'lib/money/tradeGate.ts') continue;
    for (const m of text.matchAll(/(?<![\w.])decideTradeGate\(/g)) {
      const args = callArguments(text, m.index! + 'decideTradeGate'.length);
      if (/seasonNow|serverNow/.test(args[0] ?? '')) calls.push(`${file}: ${args[0]}`);
    }
  }
  assertEquals(calls, [], 'the gate would count the offset twice');
});

Deno.test('serverNow is the phone clock plus the offset, and the phone clock for a row with no offset', () => {
  const phone = new Date('2026-12-09T12:00:00.000Z');
  assertEquals(serverNow({ skew_ms: 90_000 }, phone).toISOString(), '2026-12-09T12:01:30.000Z');
  assertEquals(serverNow({}, phone).toISOString(), phone.toISOString());
  assertEquals(serverNow(null, phone).toISOString(), phone.toISOString());
});

Deno.test('the league switcher\'s first read takes its offset from the market row\'s own as_of, against the middle of that request', () => {
  const src = SOURCES['lib/LeagueContext.tsx'];
  assert(src.includes('const marketSentAt = Date.now();'), 'the request\'s start');
  assert(src.includes('serverNow({ skew_ms: serverSkewMs(marketRow?.as_of, marketSentAt, marketReceivedAt) })'), 'a row with no as_of is the phone clock, never an invented offset');
});

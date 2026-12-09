// market-watch: the ONE market-only read at the open and the close (hours plan, workstream 4, item 1). The watch is pure:
// the server, the clock and the timers are injected, so a whole day of boundaries runs in a test.
import { assert, assertEquals } from 'jsr:@std/assert';

import { createMarketWatch, MIN_GAP_MS, RETRY_MS, serverSkewMs, type WatchedRow } from '../lib/market/marketWatch.ts';
import { decideTradeGate } from '../lib/money/tradeGate.ts';

const MON_OPEN = Date.parse('2026-12-07T14:30:00Z'); // 9:30 ET
const MON_CLOSE = Date.parse('2026-12-07T21:00:00Z'); // 16:00 ET
const TUE_OPEN = Date.parse('2026-12-08T14:30:00Z');
const iso = (ms: number) => new Date(ms).toISOString();

/** The server's answer at `at` (its own clock): Monday's session, then Tuesday's. */
function serverRow(at: number) {
  const open = at >= MON_OPEN && at < MON_CLOSE;
  const next = at < MON_OPEN ? MON_OPEN : TUE_OPEN;
  return {
    status: open ? 'open' : 'closed',
    reason: open ? 'regular_session' : at < MON_OPEN ? 'pre_market' : 'after_hours',
    session_open_at: open ? iso(MON_OPEN) : null,
    session_close_at: open ? iso(MON_CLOSE) : null,
    next_open_at: open ? null : iso(next),
    as_of: iso(at),
  };
}

/** A phone whose clock is `skew` ms away from the server's, with hand-driven timers. */
function rig(start: number, opts: { phoneAheadMs?: number } = {}) {
  const ahead = opts.phoneAheadMs ?? 0;
  let server = start;
  let nextId = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const published: (WatchedRow | null)[] = [];
  let reads = 0;
  let mode: 'ok' | 'fail' | 'throw' = 'ok';
  let hold: ((v: unknown) => void)[] | null = null;
  let override: (() => unknown) | null = null;
  const watch = createMarketWatch({
    read: () => {
      reads += 1;
      const row = override ? override() : serverRow(server);
      if (hold) return new Promise((resolve) => hold!.push(() => resolve(row as never)));
      if (mode === 'throw') return Promise.reject(new Error('offline'));
      return Promise.resolve((mode === 'fail' ? null : row) as never);
    },
    publish: (row) => published.push(row),
    now: () => server + ahead,
    setTimer: (fn, ms) => {
      const id = nextId++;
      timers.set(id, { at: server + ms, fn });
      return id;
    },
    clearTimer: (id) => void timers.delete(id as number),
  });
  const flush = async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  };
  /** Moves the server clock on, running every timer that falls due, in order. */
  async function advance(ms: number) {
    const end = server + ms;
    for (let guard = 0; guard < 10_000; guard++) {
      const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]);
      server = Math.max(server, due[1].at);
      due[1].fn();
      await flush();
    }
    server = end;
  }
  return {
    watch,
    published,
    advance,
    flush,
    timers,
    reads: () => reads,
    last: () => published[published.length - 1] ?? null,
    server: () => server,
    phoneNow: () => new Date(server + ahead),
    setMode: (m: 'ok' | 'fail' | 'throw') => (mode = m),
    answerWith: (f: (() => unknown) | null) => (override = f),
    holdReads: () => (hold = []),
    releaseRead: async (i: number) => {
      hold![i](undefined);
      await flush();
    },
    stopHolding: () => (hold = null),
  };
}

Deno.test('one read at the close and one at the open, nothing in between', async () => {
  const r = rig(MON_OPEN + 60_000);
  await r.watch.reread();
  assertEquals(r.last()?.status, 'open');
  assertEquals(r.reads(), 1);
  await r.advance(MON_CLOSE - r.server() - 1000);
  assertEquals(r.reads(), 1, 'no polling before the close');
  await r.advance(5000);
  assertEquals(r.last()?.status, 'closed');
  assertEquals(r.reads(), 2);
  await r.advance(TUE_OPEN - r.server() - 1000);
  assert(r.reads() <= 4, `a long closed stretch is not polled: ${r.reads()}`);
});

Deno.test('the closed row turns open at the next opening, by itself', async () => {
  const r = rig(MON_OPEN - 120_000);
  await r.watch.reread();
  assertEquals(r.last()?.status, 'closed');
  await r.advance(125_000);
  assertEquals(r.last()?.status, 'open');
});

for (const [name, ahead] of [['10 minutes fast', 600_000], ['10 minutes slow', -600_000]] as const) {
  Deno.test(`a phone ${name}: the re-read lands at the SERVER's close, and the gate follows the server`, async () => {
    const r = rig(MON_CLOSE - 60_000, { phoneAheadMs: ahead });
    await r.watch.reread();
    assertEquals(decideTradeGate(r.phoneNow(), r.last()).open, true, 'open by the server, whatever the phone says');
    await r.advance(55_000);
    assertEquals(r.reads(), 1);
    assertEquals(decideTradeGate(r.phoneNow(), r.last()).open, true);
    await r.advance(10_000);
    assertEquals(r.reads(), 2);
    assertEquals(r.last()?.status, 'closed');
    assertEquals(decideTradeGate(r.phoneNow(), r.last()).open, false);
  });
}

Deno.test('serverSkewMs: as_of against the middle of the request; unreadable is no correction', () => {
  assertEquals(serverSkewMs(iso(1_000_000), 399_000, 401_000), 600_000);
  assertEquals(serverSkewMs(null, 0, 0), 0);
  assertEquals(serverSkewMs('soon', 0, 0), 0);
});

for (const mode of ['fail', 'throw'] as const) {
  Deno.test(`a re-read that ${mode === 'fail' ? 'answers nothing' : 'throws'} at the close: unknown, never open, retried with backoff`, async () => {
    const r = rig(MON_CLOSE - 30_000);
    await r.watch.reread();
    r.setMode(mode);
    await r.advance(32_000);
    assertEquals(r.last()?.status, 'unknown');
    assertEquals(decideTradeGate(r.phoneNow(), r.last()).open, false);
    const afterFirst = r.reads();
    await r.advance(10 * 60_000);
    const tries = r.reads() - afterFirst;
    assert(tries >= 3, `it keeps trying: ${tries}`);
    assert(tries <= RETRY_MS.length + 2, `and it does not loop: ${tries}`);
    r.setMode('ok');
    await r.advance(RETRY_MS[RETRY_MS.length - 1] + 1000);
    assertEquals(r.last()?.status, 'closed', 'recovers by itself');
  });
}

Deno.test('a failed re-read while the row is still good keeps the row (it is not stale yet)', async () => {
  const r = rig(MON_OPEN + 60_000);
  await r.watch.reread();
  r.setMode('fail');
  await r.watch.reread(); // a return to the foreground, offline
  assertEquals(r.last()?.status, 'open');
  assert(r.timers.size === 1, 'a retry is waiting');
});

Deno.test('a late answer from an older read is dropped', async () => {
  const r = rig(MON_CLOSE - 60_000);
  r.holdReads();
  const older = r.watch.reread(); // asks while open
  await r.advance(120_000);
  const newer = r.watch.reread(); // asks after the close
  await r.releaseRead(1);
  assertEquals(r.last()?.status, 'closed');
  await r.releaseRead(0);
  assertEquals(r.last()?.status, 'closed', 'the older "open" never lands on top');
  await Promise.all([older, newer]);
});

Deno.test('sign-out: a read in flight is ignored, no timer is left, and nothing more is read', async () => {
  const r = rig(MON_OPEN + 60_000);
  await r.watch.reread();
  r.holdReads();
  const pending = r.watch.reread();
  r.watch.reset();
  assertEquals(r.timers.size, 0);
  const publishedBefore = r.published.length;
  await r.releaseRead(0);
  await pending;
  assertEquals(r.published.length, publishedBefore);
  assertEquals(r.timers.size, 0);
});

Deno.test('background: the timer is put down; foreground: one read at once', async () => {
  const r = rig(MON_OPEN + 60_000);
  await r.watch.reread();
  r.watch.pause();
  assertEquals(r.timers.size, 0);
  await r.advance(MON_CLOSE - r.server() + 60_000);
  assertEquals(r.reads(), 1);
  assertEquals(decideTradeGate(r.phoneNow(), r.last()).open, false, 'a stale open row never opens the gate');
  await r.watch.resume();
  assertEquals(r.reads(), 2);
  assertEquals(r.last()?.status, 'closed');
});

Deno.test('a server that keeps answering the same stale row is backed off, not looped', async () => {
  const r = rig(MON_CLOSE - 10_000);
  const stuck = serverRow(r.server());
  r.answerWith(() => ({ ...stuck, as_of: iso(r.server()) }));
  await r.watch.reread();
  await r.advance(10 * 60_000);
  assert(r.reads() <= RETRY_MS.length + 3, `${r.reads()} reads in ten minutes`);
  assert(r.reads() >= 3);
  assert(MIN_GAP_MS >= 1000);
});

// Copilot on #701: the row itself was published, so Home and the league sheet (which read `status`) stayed Live after the close.
for (const [name, start] of [['close', MON_CLOSE - 10_000], ['opening', MON_OPEN - 10_000]] as const) {
  Deno.test(`a row already past its own ${name} when it arrives is evidence of nothing: unknown, retried, then right`, async () => {
    const r = rig(start);
    const stuck = serverRow(r.server());
    r.answerWith(() => ({ ...stuck, as_of: iso(r.server()) }));
    await r.watch.reread();
    assertEquals(r.last()?.status, stuck.status, 'still good');
    await r.advance(12_000);
    assertEquals(r.last()?.status, 'unknown');
    assertEquals([r.last()?.session_close_at, r.last()?.next_open_at], [null, null]);
    await r.advance(60_000);
    assertEquals(r.last()?.status, 'unknown');
    assertEquals(r.timers.size, 1, 'it keeps asking');
    r.answerWith(null);
    await r.advance(RETRY_MS[RETRY_MS.length - 1] + 1000);
    assertEquals(r.last()?.status, name === 'close' ? 'closed' : 'open', 'recovers by itself');
  });
}

Deno.test('a slow first read that lands after the close never shows Live, and asks again at once', async () => {
  const r = rig(MON_CLOSE - 5000);
  const slow = r.watch.begin();
  const asked = serverRow(r.server());
  await r.advance(20_000);
  slow.settle({ ...asked, as_of: iso(r.server()) } as never);
  assertEquals(r.last()?.status, 'unknown');
  await r.advance(RETRY_MS[0] + 100);
  assertEquals(r.last()?.status, 'closed');
});

Deno.test('the full league read feeds the same watch: its older market row never overwrites a newer one', async () => {
  const r = rig(MON_CLOSE - 60_000);
  const full = r.watch.begin(); // the full league read starts while open
  const early = serverRow(r.server());
  await r.advance(120_000);
  await r.watch.reread(); // the market-only read, after the close
  full.settle(early as never);
  assertEquals(r.last()?.status, 'closed');
});

Deno.test('an unknown status or a closed row with no next open schedules nothing', async () => {
  for (const status of ['unknown', 'closed']) {
    const r = rig(MON_OPEN + 60_000);
    r.answerWith(() => ({ status, reason: 'no_coverage', session_open_at: null, session_close_at: null, next_open_at: null, as_of: iso(r.server()) }));
    await r.watch.reread();
    assertEquals(r.timers.size, 0);
  }
});

Deno.test('coming back to the app reads only when there is something to watch: never signed out, and a pause never sticks', async () => {
  let reads = 0;
  const timers: number[] = [];
  const watch = createMarketWatch({
    read: () => {
      reads += 1;
      return Promise.resolve(serverRow(MON_OPEN + 1000));
    },
    publish: () => {},
    now: () => MON_OPEN + 1000,
    setTimer: (_fn, ms) => timers.push(ms),
    clearTimer: () => {},
  });
  // Signed out (or the fixtures): nothing was ever asked, so nothing is.
  watch.pause();
  await watch.resume();
  assertEquals(reads, 0);
  // After a read, a return to the app reads again; after sign-out it does not.
  await watch.reread();
  watch.pause();
  await watch.resume();
  assertEquals(reads, 2);
  watch.pause();
  watch.reset();
  await watch.resume();
  assertEquals(reads, 2);
  // The pause did not stick: the next sign-in's read schedules its boundary.
  timers.length = 0;
  await watch.reread();
  assertEquals(timers.length, 1);
});

// decideTradeGate moves the time it is given onto the server's clock itself, so a caller that hands it serverNow() counts the
// offset twice: a phone five minutes out would judge the open and the close ten minutes out.
Deno.test('every caller gives the trade gate the phone\'s clock, never one already moved to the server\'s', () => {
  const root = new URL('..', import.meta.url).pathname;
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const e of Deno.readDirSync(`${root}${dir}`)) {
      if (e.isDirectory) walk(`${dir}/${e.name}`);
      else if (/\.tsx?$/.test(e.name)) files.push(`${dir}/${e.name}`);
    }
  };
  for (const dir of ['app', 'components', 'lib']) walk(dir);

  let calls = 0;
  const twice: string[] = [];
  for (const file of files) {
    const src = Deno.readTextFileSync(`${root}${file}`);
    for (const [, arg] of src.matchAll(/(?<!function )decideTradeGate\(\s*(new Date\(\)|[A-Za-z_$][\w$]*|serverNow\([^)]*\))\s*,/g)) {
      calls++;
      if (arg.startsWith('serverNow(') || new RegExp(`\\b${arg.replace(/[()]/g, '\\$&')}\\s*=\\s*serverNow\\(`).test(src)) twice.push(`${file}: ${arg}`);
    }
    assertEquals(src.match(/(?<!function )decideTradeGate\(/g)?.length ?? 0, [...src.matchAll(/(?<!function )decideTradeGate\(\s*(new Date\(\)|[A-Za-z_$][\w$]*|serverNow\([^)]*\))\s*,/g)].length, `${file}: a call this check cannot read`);
  }
  assert(calls >= 5, `expected the gate's five callers, saw ${calls}`);
  assertEquals(twice, []);
});

// On Stocks the "+" (useClaimRows), the list around it and the stock sheet it opens must agree about whether the season is over,
// so all of them read the same clock: the SERVER's (hours WS4 part 2, item 5; season-clock-server.test.ts guards every site).
Deno.test('the season checks beside the claim "+" read the same clock as the screen and the sheet', () => {
  const root = new URL('..', import.meta.url).pathname;
  for (const file of ['lib/claims/useClaimRows.ts', 'components/stocks/StocksScreen.tsx', 'components/money/StockSheetBody.tsx']) {
    const src = Deno.readTextFileSync(`${root}${file}`);
    const calls = [...src.matchAll(/(?:isSeasonOver|getSeasonPhase)\(\s*\w+,\s*(new Date\(\)|\w+)\s*,/g)];
    assert(calls.length > 0, `${file}: no season check found`);
    for (const [, arg] of calls) {
      assert(arg === 'seasonNow' && /const seasonNow = serverNow\(market/.test(src), `${file}: "${arg}" is not the server's clock`);
    }
  }
});

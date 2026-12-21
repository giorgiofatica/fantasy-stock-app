/**
 * STAGE 1 CHECK (Planner, 2026-12-21): two worlds at different simulated times never read each
 * other's cached price. The clock goes in once, before any handler loads, so module-level caches live
 * across the whole process. The quote handler keeps a 30-second cache keyed by symbol alone, stamped
 * with Date.now(); a world that starts EARLIER than the previous world's last read sees a negative age
 * (`now - timestamp < TTL` is true for any negative number) and would be served the OTHER world's
 * price. Two seeds in one process is exactly the nightly run's shape.
 *
 * THE CONTROL (first test) shows the hazard is real with shared handler instances; the second shows
 * that loading each world's handlers under its own tag (harness.load) removes it. Anything still shared
 * (the `_shared` modules the handlers import) is listed by the third test: it reads their module-level
 * state for caches keyed by symbol.
 *
 * Run: SIM_RUN=1 deno test --frozen --allow-read --allow-env supabase/tests/sim/world_isolation.test.ts
 */
import { assert, assertEquals, assertNotEquals } from 'jsr:@std/assert';
import { clock } from './boot.ts';
import { World, SYMBOLS } from './world.ts';

const OPTS = { sanitizeResources: false, sanitizeOps: false };
const U = '00000000-0000-4000-8000-0000000000c1';
const SYM = SYMBOLS[3];

async function quoteIn(seed: number, at: string, shared: boolean): Promise<{ got: number; own: number }> {
  const w = await World.create({ seed, outDir: '', sharedHandlers: shared });
  try {
    clock.set(at);
    await w.seedMarket('2026-12-01', '2027-03-31');
    await w.signUp(U, 'quoter');
    const r = await w.as(U).functions.invoke('quote', { body: { symbol: SYM } });
    const body = r.data as { price?: number; currentPrice?: number } | null;
    const got = Number(body?.price ?? body?.currentPrice);
    return { got, own: w.prices.priceAt(SYM, clock.now()) };
  } finally {
    await w.close();
  }
}

Deno.test({ ...OPTS, ignore: !Deno.env.get('SIM_RUN'), name: 'control: shared handler instances DO leak a cached price from an earlier world (clock goes back)' }, async () => {
  const a = await quoteIn(1, '2027-01-06T16:00:00Z', true); // world A reads, caching SYM
  const b = await quoteIn(2, '2027-01-04T16:00:00Z', true); // world B starts EARLIER (age is negative) and reads the same symbol
  assertNotEquals(a.own, b.own, 'the two seeds price the stock differently (else the test proves nothing)');
  assertEquals(a.got, a.own);
  assertEquals(b.got, a.got, 'B was served A\'s cached price: the hazard the tag removes');
});

Deno.test({ ...OPTS, ignore: !Deno.env.get('SIM_RUN'), name: 'each world loads its own handler instance: a second world, earlier in time, reads ITS price' }, async () => {
  const a = await quoteIn(3, '2027-01-06T16:00:00Z', false);
  const b = await quoteIn(4, '2027-01-04T16:00:00Z', false);
  assertNotEquals(a.own, b.own);
  assertEquals(a.got, a.own);
  assertEquals(b.got, b.own, "B read its own world's price, not A's cached one");
});

Deno.test({ ...OPTS, ignore: !Deno.env.get('SIM_RUN'), name: 'later in time, within the TTL: a second world is not served the first world\'s cached price' }, async () => {
  const a = await quoteIn(5, '2027-01-04T16:00:00Z', false);
  const b = await quoteIn(6, '2027-01-04T16:00:10Z', false); // 10 simulated seconds later: inside the 30 s TTL
  assertNotEquals(a.own, b.own);
  assertEquals(b.got, b.own);
});

Deno.test('what is still shared across worlds: _shared modules with module-level caches keyed by symbol', async () => {
  // Entry modules are per world (above). The `_shared` modules they import are not. List every
  // module-level Map/Set/cache instance in _shared so a new one is noticed; each one listed here is
  // either keyed by something a world never repeats, or holds no price.
  const dir = new URL('../../functions/_shared/', import.meta.url);
  const hits: string[] = [];
  for await (const e of Deno.readDir(dir)) {
    if (!e.name.endsWith('.ts') || e.name.endsWith('.test.ts')) continue;
    const text = await Deno.readTextFile(new URL(e.name, dir));
    text.split('\n').forEach((l, i) => {
      if (/^(export )?(const|let) \w+\s*(:[^=]+)?=\s*new (Map|Set|WeakMap)\b/.test(l) || /^(export )?(const|let) \w*[cC]ache\w*\s*=/.test(l)) hits.push(`${e.name}:${i + 1}: ${l.trim().slice(0, 100)}`);
    });
  }
  console.log(`module-level state in _shared (shared by every world):\n  ${hits.join('\n  ') || '(none)'}`);
  // Today's list, pinned: a NEW cache here needs a human look.
  assert(hits.length <= 6, `new module-level cache in _shared: ${hits.join(' | ')}`);
});

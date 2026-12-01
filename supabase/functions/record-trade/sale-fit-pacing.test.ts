// Hermetic tests for sale-fit-pacing.ts: k from the slot rows, and the all-or-nothing spend
// (handler-level pacing tests are in supabase/tests/record_trade_list_preview.test.ts, section 6).
//   deno test supabase/functions/record-trade/sale-fit-pacing.test.ts
import { assertEquals } from 'jsr:@std/assert';
import { paceSaleFitPreview, saleFitPacingUnits } from './sale-fit-pacing.ts';

/** A limiter that counts bumps per bucket and allows `allow` hits per bucket. */
function limiter(allow = Infinity) {
  const hits = new Map<string, number>();
  const admin = {
    rpc: (_fn: string, a: { p_bucket: string }) => {
      const n = (hits.get(a.p_bucket) ?? 0) + 1;
      hits.set(a.p_bucket, n);
      return Promise.resolve({ data: n <= allow, error: null });
    },
  };
  return { admin, hits };
}

Deno.test('k: distinct categories among the slots, flex none, never less than 1', () => {
  const s = (category_id: string | null) => ({ category_id });
  assertEquals(saleFitPacingUnits([s('t'), s('t'), s('e'), s('h'), s('h'), s(null)]), 3);
  assertEquals(saleFitPacingUnits([s('t'), s(null), s(null)]), 1);
  assertEquals(saleFitPacingUnits([s(null)]), 1);
  assertEquals(saleFitPacingUnits([]), 1);
});

Deno.test('spends exactly k units (both windows each), and stops at the first refusal', async () => {
  const ok = limiter();
  assertEquals((await paceSaleFitPreview(ok.admin, 'u', 3)).ok, true);
  assertEquals([...ok.hits.values()], [3, 3]);
  const capped = limiter(1);
  const r = await paceSaleFitPreview(capped.admin, 'u', 3);
  assertEquals(r.ok ? null : r.reply.body, { ok: false, reason: 'preview_limited' });
  assertEquals([...capped.hits.values()], [2, 2], 'unit 2 refused; unit 3 never spent');
});

Deno.test('fail-closed on a unit count that is not a finite number: a 500, nothing spent', async () => {
  for (const units of [NaN, Infinity, -Infinity]) {
    const l = limiter();
    const r = await paceSaleFitPreview(l.admin, 'u', units);
    assertEquals(r.ok ? null : r.reply.status, 500, String(units));
    assertEquals(l.hits.size, 0);
  }
});

// The 9:30 opening is unchanged when every claimed stock has a price: 600 random leagues, planned by the
// plan.ts of a0073f79 (before claims could wait) and recorded, must get the same plan today: the same
// steps, prices, placeholder ids, outcomes, reasons, details and order.
//
// opening_baseline.json holds one digest per league (its line number is the seed). It was written by
// running THIS file's `digest` over the old plan.ts; to see what a differing seed used to give:
//   git show a0073f79:supabase/functions/claims-run/plan.ts
//   deno test --allow-read supabase/functions/claims-run/opening.test.ts
import { assert, assertEquals } from 'jsr:@std/assert';
import { planLeague, type PlanResult } from './plan.ts';
import { randomLeague } from './random_leagues.ts';

/** Every key a plan had at a0073f79, in one fixed order. */
export async function digest(r: PlanResult): Promise<string> {
  if (r.kind !== 'plan') return r.kind;
  const { claim_ids, claim_orders, order, steps, outcomes } = r.plan;
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([claim_ids, claim_orders, order, steps, outcomes])));
  return [...new Uint8Array(bytes)].slice(0, 8).map((b) => b.toString(16).padStart(2, '0')).join('');
}

Deno.test('the 9:30 opening with every price present: the same plan as before claims could wait, for 600 leagues', async () => {
  const baseline: string[] = JSON.parse(Deno.readTextFileSync(new URL('./opening_baseline.json', import.meta.url)));
  assertEquals(baseline.length, 600);
  const seen: Record<string, number> = {};
  for (const [seed, want] of baseline.entries()) {
    const l = randomLeague(seed);
    const r = planLeague(l.input);
    assertEquals(await digest(r), want, `seed ${seed} (${l.mode}, ${l.slotKind}): the opening's plan changed`);
    assert(r.kind === 'plan');
    for (const o of r.plan.outcomes) seen[o.reason ?? o.status] = (seen[o.reason ?? o.status] ?? 0) + 1;
  }
  // The leagues are worth comparing: every ending the opening can give is among them.
  for (const k of ['won', 'waiver_order', 'sale_used', 'not_draftable', 'symbol_owned', 'roster_full', 'no_eligible_slot', 'over_budget', 'no_proceeds', 'not_owned']) {
    assert((seen[k] ?? 0) >= 5, `only ${seen[k] ?? 0} claims ended ${k}: ${JSON.stringify(seen)}`);
  }
});

// THE FIRST CHOICE COMES FIRST, over random leagues: whenever a pass fills a manager's later claim while
// an earlier one of theirs still waits, the earlier one fills afterwards at every price at which it would
// have filled without it (in a budget league where only the "clearly room" step let it run: at every price
// up to twice the saved one, which is that step's margin). The plans come from planLeague; the replays use the buy path (simulateClaim).
//   deno test supabase/functions/claims-run/own-claims.test.ts
import { assert, assertEquals } from 'jsr:@std/assert';
import { unattributedHeldSymbols } from '../_shared/draft-validation.ts';
import { slotsFromRows } from '../record-trade/commit.ts';
import { type Ledger, leavesTheSame } from './own-claims.ts';
import { type ClaimRow, type CommitPlan, type PlanInput, planLeague, type SimContext, simulateClaim } from './plan.ts';
import { randomLeague, rng, roomyLeague } from './random_leagues.ts';

const SEED = 20261225;
const LEAGUES = 100_000;
const REPLAYS = 24;

interface Fill { later: ClaimRow; earlier: ClaimRow[]; before: Ledger; after: Ledger }

/** Every fill of the plan made while an earlier claim of its manager was left waiting, with the ledgers around it. */
export function fillsPastAWaitingClaim(input: PlanInput, plan: CommitPlan): { fills: Fill[]; refused: number } {
  const claim = (id: string) => input.claims.find((c) => c.id === id)!;
  const waits = plan.outcomes.filter((o) => o.status === 'wait').map((o) => claim(o.claim_id));
  const ctx = { ...input, createdAt: new Date(input.nowMs).toISOString() };
  const fills: Fill[] = [];
  let trades = input.trades;
  for (const o of plan.outcomes.filter((x) => x.status === 'won')) {
    const later = claim(o.claim_id);
    const steps = plan.steps.filter((s) => s.claim_id === later.id);
    const sim = simulateClaim(ctx, later, trades, input.prices, Number(steps[0].ref.slice('ref:'.length)) - 1);
    assert(sim.ok, 'a fill of the plan replays');
    assertEquals(sim.steps, steps);
    const earlier = waits.filter((w) => w.user_id === later.user_id && w.claim_order < later.claim_order);
    if (earlier.length) fills.push({ later, earlier, before: { ...input, trades }, after: { ...input, trades: sim.trades } });
    trades = sim.trades;
  }
  return { fills, refused: plan.outcomes.filter((o) => o.why === 'own_claim').length };
}

const cents = (x: number) => Math.round(x * 100) / 100;

Deno.test('PROPERTY: running a later claim never costs an earlier waiting claim its fill, at any price', () => {
  const ran: Record<string, number> = {}, waited: Record<string, number> = {}, filled: Record<string, number> = {};
  let withSlots = 0, derivedWaits = 0;
  for (let i = 0; i < LEAGUES; i++) {
    const seed = SEED + i, r = rng(seed ^ 0x5bd1e995);
    const { mode, input, claimed } = i % 2 ? roomyLeague(seed) : randomLeague(seed, { managers: 1, claims: [2, 5] });
    if (input.claims.length < 2) continue;
    const prices = new Map([...input.prices].filter(() => r() < 0.65));
    const savedPrices = new Map(claimed.filter(() => r() < 0.9).map((s) => [s, cents(1 + r() ** 2 * 150)]));
    const planned: PlanInput = { ...input, pass: 'wait', rule: 'today', prices, savedPrices };
    const result = planLeague(planned);
    assert(result.kind === 'plan');
    const { fills, refused } = fillsPastAWaitingClaim(planned, result.plan);
    waited[mode] = (waited[mode] ?? 0) + refused;
    if (input.slots.length && unattributedHeldSymbols(input.claims[0].user_id, slotsFromRows(input.slots), input.picks, input.trades).length) derivedWaits += refused;
    const ctx: SimContext = { ...input, createdAt: new Date(input.nowMs + 60_000).toISOString() }; // a pass later

    for (const f of fills) {
      const same = leavesTheSame(f.later, f.before, f.after);
      const step = `${mode} ${same ? 'same' : 'room'}`;
      ran[step] = (ran[step] ?? 0) + 1;
      const roof = (s: string) => (mode === 'budget_cap' && !same ? 2 * savedPrices.get(s)! : Infinity);
      if (input.slots.length) withSlots++;
      for (let k = 0; k < REPLAYS; k++) {
        // The earlier claims fill in their own order, or in any other: whichever finds its price first.
        const line = [...f.earlier];
        if (k % 2) for (let a = line.length - 1; a > 0; a--) { const b = Math.floor(r() * (a + 1)); [line[a], line[b]] = [line[b], line[a]]; }
        let without = f.before.trades, withLater = f.after.trades, n = 1000; // rows of its own
        for (const e of line) {
          const at = new Map(claimed.map((s) => [s, cents(r() < 0.2 ? 0.01 + r() * 5 : r() < 0.8 ? 5 + r() * 215 : 200 + r() * 900)]));
          if (Number.isFinite(roof(e.symbol))) at.set(e.symbol, Math.max(0.01, Math.floor(roof(e.symbol) * (r() < 0.3 ? 1 : r()) * 100) / 100));
          const x = simulateClaim(ctx, e, without, at, n), y = simulateClaim(ctx, e, withLater, at, n);
          n += 2;
          const say = () => `seed ${seed}, replay ${k}, ${mode}: ${JSON.stringify({ later: f.later, earlier: e, at: [...at], x, y, input: { league: input.league, slots: input.slots, picks: input.picks, trades: input.trades } })}`;
          if (x.ok && !y.ok) throw new Error(`the first choice lost its fill. ${say()}`);
          if (x.ok !== y.ok) break; // it fills only BECAUSE the later one ran: what follows is another history
          if (!x.ok || !y.ok) continue;
          filled[step] = (filled[step] ?? 0) + 1;
          const what = (s: typeof x) => s.steps.map((q) => [q.action, q.quantity, q.price, q.total_value, same ? q.slot_id : null]);
          assertEquals(what(y), what(x), `it fills with the same money${same ? ' and in the same slot' : ''}. ${say()}`);
          without = x.trades;
          withLater = y.trades;
        }
      }
    }
  }
  console.log(`first choice first, seed ${SEED}, ${LEAGUES} leagues: run ${JSON.stringify(ran)} (${withSlots} with slots); wait ${JSON.stringify(waited)} (${derivedWaits} with a derived position); replayed fills ${JSON.stringify(filled)}`);
  for (const step of ['fixed_notional same', 'fixed_notional room', 'budget_cap same', 'budget_cap room', 'price_tiers same']) {
    assert((ran[step] ?? 0) >= 100 && (filled[step] ?? 0) >= 100, `${step}: only ${ran[step]} runs, ${filled[step]} replayed fills`);
  }
  assertEquals(ran['price_tiers room'], undefined, 'a slot with a price range is never clearly room');
  assert(withSlots > 200 && derivedWaits > 200);
});

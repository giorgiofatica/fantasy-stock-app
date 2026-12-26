// THE FIRST CHOICE COMES FIRST, over random leagues: whenever a pass fills a manager's later claim while
// an earlier one of theirs still waits, the earlier one fills afterwards at every price at which it would
// have filled without it (in a budget league where only the "clearly room" step let it run: at every price
// up to twice the saved one, which is that step's margin). The plans come from planLeague; the replays use the buy path (simulateClaim).
// The second property plays whole days, so it also sees what a WAIT costs: the first one cannot, since its
// replays do not wait.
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

// ---- whole days ------------------------------------------------------------------------------------

const DAYS = 40_000; // league 31,237 is the first where asking a later swap for a spare stake costs a claim its fill
const PASSES = 7;

interface Ending { status: string; pass: number; money: string }

/** One manager's day, pass by pass through planLeague: each pass's fills are in the next one's ledger. `priceAt[p]`: the prices of pass p. */
function playDay(input: PlanInput, claims: ClaimRow[], priceAt: Array<Map<string, number>>, savedPrices: Map<string, number>): Map<string, Ending> {
  const ended = new Map<string, Ending>();
  let left = claims, trades = input.trades;
  for (const [pass, prices] of priceAt.entries()) {
    if (left.length === 0) break;
    const nowMs = input.sessionOpenMs + (20 + pass) * 60_000;
    const r = planLeague({ ...input, pass: 'wait', rule: 'today', nowMs, claims: left, trades, prices, savedPrices });
    assert(r.kind === 'plan');
    const real = (id: string | null) => (id?.startsWith('ref:') ? `${id}@${pass}` : id);
    const claim = (id: string) => left.find((c) => c.id === id)!;
    trades = [...trades, ...r.plan.steps.map((s) => ({
      id: real(s.ref)!, user_id: claim(s.claim_id).user_id, symbol: s.action === 'buy' ? claim(s.claim_id).symbol : claim(s.claim_id).sell_symbol!, action: s.action, quantity: s.quantity,
      price: s.price, total_value: s.total_value, created_at: new Date(nowMs).toISOString(), funded_by_trade_id: real(s.funded_by), slot_id: s.slot_id,
    }))];
    for (const o of r.plan.outcomes.filter((x) => x.status !== 'wait')) {
      const steps = r.plan.steps.filter((s) => s.claim_id === o.claim_id);
      ended.set(o.claim_id, { status: o.status, pass, money: JSON.stringify(steps.map((s) => [s.action, s.quantity, s.price])) });
    }
    left = left.filter((c) => !ended.has(c.id));
  }
  return ended;
}

Deno.test('PROPERTY, whole days: a claim that fills without the later ones fills with them too, in the same pass and with the same money', () => {
  const kept: Record<string, number> = {}, better: Record<string, number> = {}, instead: Record<string, number> = {}, ran: Record<string, number> = {};
  for (let i = 0; i < DAYS; i++) {
    const seed = SEED + 5_000_000 + i, r = rng(seed ^ 0x3c6ef372);
    const { mode, input, claimed } = i % 2 ? roomyLeague(seed) : randomLeague(seed, { managers: 1, claims: [2, 5] });
    if (input.claims.length < 2) continue;
    const savedPrices = new Map(claimed.filter(() => r() < 0.9).map((s) => [s, cents(1 + r() ** 2 * 150)]));
    const bought = new Set(input.claims.map((c) => c.symbol));
    // Each stock's first price comes at a pass of its own, or never; then it stays, moves, or goes missing for a pass.
    const draw = (s: string) => {
      const roof = mode === 'budget_cap' && bought.has(s) ? 2 * (savedPrices.get(s) ?? Infinity) : Infinity; // "clearly room"'s stated margin
      const p = r() < 0.8 ? 5 + r() * 215 : 200 + r() * 900;
      return Math.max(0.01, Number.isFinite(roof) ? Math.floor(roof * (r() < 0.3 ? 1 : r()) * 100) / 100 : cents(p));
    };
    const priceAt = Array.from({ length: PASSES }, () => new Map<string, number>());
    for (const s of claimed) {
      const steady = r() < 0.6;
      let p = draw(s);
      for (let k = Math.floor(r() * r() * (PASSES + 2)); k < PASSES; k++) {
        if (!steady) p = draw(s);
        if (steady || r() < 0.85) priceAt[k].set(s, p);
      }
    }
    const claims = [...input.claims].sort((a, b) => a.claim_order - b.claim_order);
    const days = claims.map((_, n) => playDay(input, claims.slice(0, n + 1), priceAt, savedPrices));
    const wins = (e: Ending | undefined) => e?.status === 'won';
    for (let n = 1; n < claims.length; n++) {
      const without = days[n - 1], withLater = days[n];
      if (wins(withLater.get(claims[n].id)) && claims.slice(0, n).some((c) => !(withLater.get(c.id)?.pass! <= withLater.get(claims[n].id)!.pass))) ran[mode] = (ran[mode] ?? 0) + 1;
      let higherFilled = false; // a higher choice that fills, or fills sooner, only with the later claim there: what follows is another history
      for (const c of claims.slice(0, n)) {
        const a = without.get(c.id), b = withLater.get(c.id);
        if (wins(b) && !(wins(a) && a!.pass <= b!.pass)) { // it fills, or fills sooner
          higherFilled = true;
          better[mode] = (better[mode] ?? 0) + 1;
        } else if (wins(a) && !(wins(b) && b!.pass === a!.pass && b!.money === a!.money)) {
          if (!higherFilled) {
            throw new Error(`a later claim changed an earlier one's fill. seed ${seed}, ${mode}: ${JSON.stringify({ later: claims[n], earlier: c, without: [...without], withLater: [...withLater], prices: priceAt.map((m) => [...m]), saved: [...savedPrices], claims, league: input.league, slots: input.slots, picks: input.picks, trades: input.trades })}`);
          }
          instead[mode] = (instead[mode] ?? 0) + 1;
        } else if (wins(a)) kept[mode] = (kept[mode] ?? 0) + 1;
      }
    }
  }
  console.log(`whole days, seed ${SEED + 5_000_000}, ${DAYS} leagues: a later claim filled past a waiting one ${JSON.stringify(ran)}; earlier fills unchanged ${JSON.stringify(kept)}; an earlier claim filled, or filled sooner, because of the later one ${JSON.stringify(better)}; a claim that then lost its fill to that higher choice ${JSON.stringify(instead)}`);
  for (const mode of ['fixed_notional', 'budget_cap', 'price_tiers']) assert((ran[mode] ?? 0) >= 100 && (kept[mode] ?? 0) >= 1000, `${mode}: only ${ran[mode]} runs, ${kept[mode]} fills`);
  // A later claim can leave MORE room than it found: money in a budget, or an any-slot when its stock goes into a category slot. Never in price tiers.
  assertEquals([better.price_tiers, instead.price_tiers], [undefined, undefined]);
});

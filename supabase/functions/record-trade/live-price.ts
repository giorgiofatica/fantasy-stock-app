// The price a buy or a sale fills at, by the price state (docs/plans/2026-12-05-prices-in-the-added-hours-spec.md
// section 5; _shared/price-state.ts section 4's function):
//   - live_trade or from_quotes: fills at that price, rounded to cents as before;
//   - waiting: 200 { ok: false, reason: 'no_live_price', symbol, last_trade_at }, and nothing is written;
//   - no price at all (or a failed read): 200 { ok: false, reason: 'no_price', symbol }, as before.
//
// FILL AT THE PRICE READ RIGHT BEFORE THE WRITE (security review F1, 2026-12-18). Whenever the schedule in
// force is not `regular`, every symbol of the write is read AGAIN right before EACH write attempt (atWritePrice):
// not tradable -> refused, nothing written; tradable -> the write fills at THAT read's price and records THAT
// read's source, and the plan (slot, budget, quantity) is decided again at that price on the same ledger read,
// so what is validated is what is written. A lost race (ledger_changed) re-reads again before the next attempt:
// an older price is never reused. Under `regular` no second read is made (today's method has no age limit:
// HELD), and the first read's price, plan and reply are written exactly as before.
//
// Private to record-trade on purpose: commit.ts is imported by claims-run, so the re-read rides on the
// decide/commit closures here instead of a new CommitDeps hook there.
//
// Pure apart from the reads it is handed.
import { type LedgerState, type Reply, slotBody, slotsFromRows, type Step } from './commit.ts';
import type { PriceRead, PriceState } from '../_shared/price-state.ts';

export interface FillPriceOk {
  /** Rounded to cents (trades.price is NUMERIC(10,2)). */
  price: number;
  source: string;
  state: PriceState;
  asOf: string | null;
}

/** A read -> the fill price, or the refusal. The vendor's error detail is logged by the caller, never returned. */
export function tradePriceStep(symbol: string, read: PriceRead): Step<FillPriceOk> {
  if (!read.ok) return { ok: false, reply: { status: 200, body: { ok: false, reason: 'no_price', symbol } } };
  const v = read.value;
  // A waiting stock is never filled, whatever its `tradable` says, and nothing not tradable is either.
  if (v.state === 'waiting' || v.tradable !== true) {
    return { ok: false, reply: { status: 200, body: { ok: false, reason: 'no_live_price', symbol, last_trade_at: v.asOf } } };
  }
  const price = Math.round(v.price * 100) / 100;
  if (!(price > 0)) return { ok: false, reply: { status: 200, body: { ok: false, reason: 'no_price', symbol } } };
  return { ok: true, value: { price, source: v.source, state: v.state, asOf: v.asOf } };
}

/** Thrown from inside a commit closure to end commitWithRetry with a reply before anything is written. */
export class PriceRefused extends Error {
  constructor(readonly reply: Reply) {
    super('refused before the write');
  }
}

/** Runs a commit loop whose commits may refuse (PriceRefused becomes its reply); anything else is rethrown. */
export async function guardedRun(run: () => Promise<Reply>): Promise<Reply> {
  try {
    return await run();
  } catch (e) {
    if (e instanceof PriceRefused) return e.reply;
    throw e;
  }
}

/**
 * The price each write fills at. `decide` is the validator at given fills (one per symbol, in `symbols`
 * order) on a ledger state; hand `decide` and `commit(...)` to commitWithRetry in place of its own.
 *  - `reread` null (`regular` in force): no read; the plan commitWithRetry decided at the first fills is
 *    written at the first fills, as before.
 *  - otherwise, right before EACH write: every symbol is read again; any not tradable -> PriceRefused
 *    (nothing written); else the plan is decided again at the NEW fills on the same ledger read (a refusal
 *    there, e.g. no longer within budget, is that game reply), and the write gets the new plan and fills.
 */
export function atWritePrice<P>(o: {
  symbols: string[];
  first: FillPriceOk[];
  reread: ((symbol: string) => Promise<PriceRead>) | null;
  /** Market hours, decided again AFTER the re-read (the re-read is a supplier round trip, so the
   *  check commitWithRetry made before this closure can be stale by the time the RPC runs; Copilot, #759).
   *  Only consulted when a re-read happened; under `regular` there is none and nothing changes. */
  marketRecheck?: () => Reply | null;
  log: (msg: string, detail?: unknown) => void;
  decide(fills: FillPriceOk[], state: LedgerState): Step<P>;
}) {
  let state: LedgerState | null = null;
  let used: { plan: P | null; fills: FillPriceOk[]; state: LedgerState | null } = { plan: null, fills: o.first, state: null };
  return {
    /** commitWithRetry's decide: the plan at the first fills (remembering the ledger read it is decided on). */
    decide(s: LedgerState): Step<P> {
      state = s;
      return o.decide(o.first, s);
    },
    /** commitWithRetry's commit: the write, at the price read right before it. */
    commit<E, R>(write: (plan: P, expect: E, fills: FillPriceOk[]) => PromiseLike<R>): (plan: P, expect: E) => Promise<R> {
      return async (plan: P, expect: E): Promise<R> => {
        let fills = o.first;
        if (o.reread) {
          const reread = o.reread;
          const reads = await Promise.all(o.symbols.map((sym) => reread(sym)));
          fills = [];
          for (let i = 0; i < o.symbols.length; i++) {
            const step = tradePriceStep(o.symbols[i], reads[i]);
            if (!step.ok) {
              o.log(`price re-read refused ${o.symbols[i]}`, reads[i].ok ? reads[i] : (reads[i] as { error: unknown }).error);
              throw new PriceRefused(step.reply);
            }
            fills.push(step.value);
          }
          const again = o.decide(fills, state as LedgerState);
          if (!again.ok) throw new PriceRefused(again.reply);
          plan = again.value;
          const closed = o.marketRecheck?.() ?? null;
          if (closed) throw new PriceRefused(closed);
        }
        used = { plan, fills, state };
        return await write(plan, expect, fills);
      };
    },
    /** The fills the last write used (the first read's until a write ran). */
    fills: (): FillPriceOk[] => used.fills,
    /**
     * A success reply's `slot`, for the plan actually written: commitWithRetry names the slot of the plan IT
     * decided, at the first price; after a re-read at a new price the written plan may sit in another slot.
     * Under `regular` (no re-read) the body is returned unchanged.
     */
    finish(body: Record<string, unknown>, slotIdOf: (plan: P) => string | null): Record<string, unknown> {
      if (!o.reread || used.plan === null || !used.state) return body;
      const id = slotIdOf(used.plan);
      const filled = id ? slotsFromRows(used.state.slots ?? []).find((x) => x.id === id) : undefined;
      const { slot: _old, ...rest } = body;
      return filled ? { ...rest, slot: slotBody(filled) } : rest;
    },
  };
}

/** The atWritePrice a write is handed (fillAtState): bound to the symbol, its first fill and the re-read. */
export type AtWrite = <P>(decide: (fill: FillPriceOk, state: LedgerState) => Step<P>) => ReturnType<typeof atWritePrice<P>>;

export interface FillDeps {
  /** Section 4's function for one symbol. */
  readPrice(symbol: string): Promise<PriceRead>;
  /** The same read again right before each write; null = none (`regular` in force). */
  reread: ((symbol: string) => Promise<PriceRead>) | null;
  /** Market hours again after the re-read, right before the write (atWritePrice). */
  marketRecheck?: () => Reply | null;
  /** A failed first read, for the log only (the reply never carries vendor detail). */
  onNoPrice(error: unknown): void;
  log(msg: string, detail?: unknown): void;
}

/**
 * A buy's or a sale's price, then its write (index.ts): the state is read; waiting or no price refuses
 * here and `write` is never called; otherwise `write` gets the first fill and `atWrite`, which wraps its
 * decide and commit so each write fills at the price read right before it (atWritePrice).
 */
export async function fillAtState(
  symbol: string,
  deps: FillDeps,
  write: (fill: FillPriceOk, atWrite: AtWrite) => Promise<Reply>,
): Promise<Reply> {
  const first = await deps.readPrice(symbol);
  if (!first.ok) deps.onNoPrice(first.error);
  const step = tradePriceStep(symbol, first);
  if (!step.ok) return step.reply;
  const atWrite: AtWrite = (decide) =>
    atWritePrice({ symbols: [symbol], first: [step.value], reread: deps.reread, marketRecheck: deps.marketRecheck, log: deps.log, decide: (fills, state) => decide(fills[0], state) });
  return await guardedRun(() => write(step.value, atWrite));
}

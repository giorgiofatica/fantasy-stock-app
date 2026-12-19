// The price a buy or a sale fills at, by the price state (docs/plans/2026-12-05-prices-in-the-added-hours-spec.md
// section 5; _shared/price-state.ts section 4's function):
//   - live_trade or from_quotes: fills at that price, rounded to cents as before;
//   - waiting: 200 { ok: false, reason: 'no_live_price', symbol, last_trade_at }, and nothing is written;
//   - no price at all (or a failed read): 200 { ok: false, reason: 'no_price', symbol }, as before.
// The state is read AGAIN right before each write (guardedCommit), whenever the schedule in force is not
// `regular`: a quote that was live at the first read can age past Q_AGE while the ledger is read and
// validated. Under `regular` no second read is made (today's method has no age limit: HELD), so the
// functions behave exactly as before.
//
// Private to record-trade on purpose: commit.ts is imported by claims-run, so the re-check rides on the
// commit closure here instead of a new CommitDeps hook there.
//
// Pure apart from the reads it is handed.
import type { Reply, Step } from './commit.ts';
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

/** Thrown from inside a commit closure to end commitWithRetry with a price refusal before anything is written. */
export class PriceRefused extends Error {
  constructor(readonly reply: Reply) {
    super('price refused before the write');
  }
}

/**
 * The re-check: each symbol's state read again; the first that is no longer tradable refuses. `reread` is
 * null when no re-check applies (`regular` in force): then nothing is read.
 */
export async function recheckPrices(
  symbols: string[],
  reread: ((symbol: string) => Promise<PriceRead>) | null,
  log: (msg: string, detail?: unknown) => void,
): Promise<Reply | null> {
  if (!reread) return null;
  const reads = await Promise.all(symbols.map((s) => reread(s)));
  for (let i = 0; i < symbols.length; i++) {
    const step = tradePriceStep(symbols[i], reads[i]);
    if (!step.ok) {
      log(`price re-check refused ${symbols[i]}`, reads[i].ok ? reads[i] : (reads[i] as { error: unknown }).error);
      return step.reply;
    }
  }
  return null;
}

/**
 * A commit with the re-check run right before it: refused -> PriceRefused (caught by guardedRun), else the
 * real commit. `recheck` null = no re-check (the commit is called as before).
 */
export function guardCommit<A extends unknown[], R>(
  recheck: (() => Promise<Reply | null>) | null,
  commit: (...args: A) => PromiseLike<R>,
): (...args: A) => Promise<R> {
  return async (...args: A) => {
    if (recheck) {
      const refused = await recheck();
      if (refused) throw new PriceRefused(refused);
    }
    return await commit(...args);
  };
}

/** Runs a commit loop whose commits are guarded: a PriceRefused becomes its reply; anything else is rethrown. */
export async function guardedRun(run: () => Promise<Reply>): Promise<Reply> {
  try {
    return await run();
  } catch (e) {
    if (e instanceof PriceRefused) return e.reply;
    throw e;
  }
}

/** Wraps a commit so the price re-check runs right before it (see guardCommit). */
export type CommitGuard = <A extends unknown[], R>(commit: (...args: A) => PromiseLike<R>) => (...args: A) => Promise<R>;

export interface FillDeps {
  /** Section 4's function for one symbol. */
  readPrice(symbol: string): Promise<PriceRead>;
  /** The same read for the re-check before each write; null = none (`regular` in force). */
  reread: ((symbol: string) => Promise<PriceRead>) | null;
  /** A failed first read, for the log only (the reply never carries vendor detail). */
  onNoPrice(error: unknown): void;
  log(msg: string, detail?: unknown): void;
}

/**
 * A buy's or a sale's price, then its write (index.ts): the state is read; waiting or no price refuses
 * here and `write` is never called; otherwise `write` gets the fill price and a guard to wrap its commit
 * with, so the state is read again right before each write and a refusal there ends the loop unwritten.
 */
export async function fillAtState(
  symbol: string,
  deps: FillDeps,
  write: (fill: FillPriceOk, guard: CommitGuard) => Promise<Reply>,
): Promise<Reply> {
  const first = await deps.readPrice(symbol);
  if (!first.ok) deps.onNoPrice(first.error);
  const step = tradePriceStep(symbol, first);
  if (!step.ok) return step.reply;
  const reread = deps.reread;
  const recheck = reread ? () => recheckPrices([symbol], reread, deps.log) : null;
  const guard: CommitGuard = (commit) => guardCommit(recheck, commit);
  return await guardedRun(() => write(step.value, guard));
}

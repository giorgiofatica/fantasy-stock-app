/**
 * claimFit: the claim composer's questions to the server (feat/preview-sale-fit: record-trade's single preview with `sale_fit` and
 * `budget_fit`), as pure mappers. The server decides; the app never works a fit out. Answers are judged at the LAST CLOSE we send and are
 * NEVER worded as a guarantee: the run judges the real open, plus the same manager's earlier claims.
 *
 * What an answer means for the composer (the Orchestrator's relay of the server's contract):
 *   sale_fit   an entry per held stock: offer ONLY `fits: true`. `null` = the league has no slots, so any sale may pay.
 *   budget_fit false -> the existing "That's more than your budget left." at that drop. null (not a budget league) and any answer we could
 *              not get (a 400 "can't be worked out", not_owned, invalid_price, a failed call) are UNKNOWN: the claim is neither blocked nor
 *              shown as fitting, and the manager may place it.
 *   preview_limited / rate_limited -> the existing "Too many tries" lines.
 */
import { TOO_MANY_TRIES_LATER, TOO_MANY_TRIES_WAIT } from '../tooManyTries';
import { pacedPreviewLine, type PreviewAnswer } from '../money/previewAnswer';
import { COPY } from '../money/moneyCopy';
import { OPEN_SPOT_KEY, fundingKey, type ClaimFit, type ClaimFunding } from './composer';

export { SERVER_FIT_LIVE } from './composer';

export type FitReply =
  | { kind: 'answered'; saleFits?: Record<string, boolean> | null; budgetFit?: boolean | null; freeSlotFits?: boolean }
  /** Too many previews: the line to show. The fit is unknown meanwhile. */
  | { kind: 'paced'; line: string }
  /** Anything else (a 400, a transport error, a refusal we have no words for): unknown. */
  | { kind: 'unknown' };

/** A preview's reply as one verdict. */
export function readFitReply(answer: PreviewAnswer | null): FitReply {
  if (!answer) return { kind: 'unknown' };
  if (answer.kind === 'refused') {
    const line = pacedPreviewLine(answer.reason);
    return line ? { kind: 'paced', line } : { kind: 'unknown' };
  }
  const p = answer.preview;
  const out: FitReply = { kind: 'answered' };
  if (p.saleFit !== undefined) out.saleFits = p.saleFit === null ? null : Object.fromEntries(p.saleFit.map((e) => [e.symbol, e.fits]));
  if (p.budgetFit !== undefined) out.budgetFit = p.budgetFit;
  // The same reply carries the slot a buy would take when it was asked at a price: a free slot that fits means no drop is needed.
  if (p.wouldFill !== undefined) out.freeSlotFits = p.wouldFill !== null;
  return out;
}

/** The composer's accumulated answers, and the "Too many tries" line while one is being refused. */
export interface FitState {
  /** undefined = not asked / unknown; null = no slots (any sale may pay). */
  saleFits?: Record<string, boolean> | null;
  freeSlotFits?: boolean;
  /** By choice key (OPEN_SPOT_KEY or `sale:SYM`); a key that is absent is unknown. */
  budgetFits: Record<string, boolean>;
  /** Keys whose question has come back with ANY outcome (an answer, "can't be worked out", a failure): the composer waits for these and no longer. */
  settled: string[];
  paced: string | null;
}

export const emptyFit: FitState = { budgetFits: {}, settled: [], paced: null };

/** The key of the one sale_fit question. */
export const SALE_FIT_KEY = 'sale_fit';

/** One reply folded in. `key` is the question it answers: SALE_FIT_KEY, OPEN_SPOT_KEY or a drop's key. */
export function foldFit(state: FitState, reply: FitReply, key: string): FitState {
  const settled = state.settled.includes(key) ? state.settled : [...state.settled, key];
  if (reply.kind === 'paced') return { ...state, settled, paced: reply.line };
  if (reply.kind === 'unknown') return { ...state, settled };
  const next: FitState = { ...state, settled, paced: null };
  if (reply.saleFits !== undefined) next.saleFits = reply.saleFits;
  if (reply.freeSlotFits !== undefined) next.freeSlotFits = reply.freeSlotFits;
  // budget_fit null (not a budget league) and a missing answer both leave the key unknown.
  if (key !== SALE_FIT_KEY && typeof reply.budgetFit === 'boolean') next.budgetFits = { ...state.budgetFits, [key]: reply.budgetFit };
  return next;
}

/** What eligibleSales takes: nothing until at least one answer is in. */
export function fitFrom(state: FitState): ClaimFit | null {
  const hasBudget = Object.keys(state.budgetFits).length > 0;
  if (state.saleFits === undefined && state.freeSlotFits === undefined && !hasBudget) return null;
  return {
    ...(state.saleFits !== undefined ? { saleFits: state.saleFits } : {}),
    ...(state.freeSlotFits !== undefined ? { freeSlotFits: state.freeSlotFits } : {}),
    ...(hasBudget ? { budgetFits: state.budgetFits } : {}),
  };
}

/**
 * The composer's one dead end, and what it says. A tier or category league offers nothing on a guess, so when its sale_fit question has come
 * back with NO answer (a network error, a 5xx, a refusal we have no words for, a price we could not send) the composer would be empty and
 * silent, against Giorgio's rule that words appear exactly when you cannot. It then says the existing "couldn't reach" line (or the "Too many
 * tries" line when the server is pacing) with Try again, which asks again. A budget league has no dead end: an unknown fit lets the claim
 * go, and the server judges it at the open.
 */
export function fitDeadEnd(input: { gated: boolean; settled: readonly string[]; hasAnswer: boolean; paced: string | null }): { line: string } | null {
  if (!input.gated || !input.settled.includes(SALE_FIT_KEY) || input.hasAnswer) return null;
  return { line: input.paced ?? COPY.cantReach };
}

/** Asking again: the question is open once more and the pacing line is cleared. */
export function reopenSaleFit(state: FitState): FitState {
  return { ...state, settled: state.settled.filter((k) => k !== SALE_FIT_KEY), paced: null };
}

/**
 * Whether the drop in view has a budget_fit question that is in flight or about to be: Claim waits for it, so a fast tap cannot send a claim
 * before the answer says the drop does not cover. A question that will NEVER be sent is not waited for: the claimed stock's price or the drop's
 * close is unusable (the server then decides at review: "unknown" lets the claim go), and a settled answer of any kind (even "unknown") ends the wait.
 * The conditions mirror budgetAsks and the composer's ask exactly.
 */
export function dropFitPending(input: {
  budgetLeague: boolean;
  serverFitLive: boolean;
  rosterFull: boolean;
  openSpotFits: boolean | undefined;
  chosenKey: string | null;
  settled: readonly string[];
  /** The claimed stock's last close can be sent. */
  claimedPriceUsable: boolean;
  /** The picked drop's last close: not read yet, read and usable, or read and unusable (never sent). */
  dropQuote: 'unread' | 'usable' | 'unusable';
}): boolean {
  if (!input.budgetLeague || !input.serverFitLive || input.chosenKey === null) return false;
  if (!input.rosterFull && input.openSpotFits !== false) return false;
  if (!input.claimedPriceUsable || input.dropQuote === 'unusable') return false;
  return !input.settled.includes(input.chosenKey);
}

/** A budget_fit question still to be asked: for the open spot (no sale), or for a drop (with its sale). */
export interface BudgetAsk {
  key: string;
  sell: ClaimFunding | null;
}

/**
 * The budget questions still to ask, each once. A budget league with a spot open asks about the spot first (does the stock fit with no
 * drop?). A drop is asked about once it is the one in view: the picked one, or a lone one. With the spot open and fitting, no drop is asked.
 */
export function budgetAsks(input: { rosterFull: boolean; openSpotFits: boolean | undefined; chosen: ClaimFunding | null; asked: ReadonlySet<string> }): BudgetAsk[] {
  const asks: BudgetAsk[] = [];
  if (!input.rosterFull && !input.asked.has(OPEN_SPOT_KEY)) asks.push({ key: OPEN_SPOT_KEY, sell: null });
  if (input.chosen && (input.rosterFull || input.openSpotFits === false) && !input.asked.has(fundingKey(input.chosen))) {
    asks.push({ key: fundingKey(input.chosen), sell: input.chosen });
  }
  return asks;
}

export { TOO_MANY_TRIES_LATER, TOO_MANY_TRIES_WAIT };

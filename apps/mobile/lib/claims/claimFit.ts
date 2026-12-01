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
import { fundingKey, type ClaimFit, type ClaimFunding } from './composer';

export { SERVER_FIT_LIVE } from './composer';

export type FitReply =
  | { kind: 'answered'; saleFits?: Record<string, boolean> | null; budgetFit?: boolean | null }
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
  return out;
}

/** The composer's accumulated answers, and the "Too many tries" line while one is being refused. */
export interface FitState {
  /** undefined = not asked / unknown; null = no slots (any sale may pay). */
  saleFits?: Record<string, boolean> | null;
  /** By choice key (fundingKey); a key that is absent is unknown. */
  budgetFits: Record<string, boolean>;
  paced: string | null;
}

export const emptyFit: FitState = { budgetFits: {}, paced: null };

/** One reply folded in. `key` is the choice a budget_fit answer is about. */
export function foldFit(state: FitState, reply: FitReply, key: string | null): FitState {
  if (reply.kind === 'paced') return { ...state, paced: reply.line };
  if (reply.kind === 'unknown') return state;
  const next: FitState = { ...state, paced: null };
  if (reply.saleFits !== undefined) next.saleFits = reply.saleFits;
  // budget_fit null (not a budget league) and a missing answer both leave the key unknown.
  if (key !== null && typeof reply.budgetFit === 'boolean') next.budgetFits = { ...state.budgetFits, [key]: reply.budgetFit };
  return next;
}

/** What eligibleSales takes: nothing until at least one answer is in. */
export function fitFrom(state: FitState): ClaimFit | null {
  const hasBudget = Object.keys(state.budgetFits).length > 0;
  if (state.saleFits === undefined && !hasBudget) return null;
  return { ...(state.saleFits !== undefined ? { saleFits: state.saleFits } : {}), ...(hasBudget ? { budgetFits: state.budgetFits } : {}) };
}

/** The sells whose budget_fit still has to be asked: the choice shown as chosen, and the budget itself. A key already answered is not asked again. */
export function budgetAsks(chosen: ClaimFunding | null, asked: ReadonlySet<string>): ClaimFunding[] {
  const wanted: ClaimFunding[] = [{ kind: 'budget' }];
  if (chosen && chosen.kind === 'sale') wanted.push(chosen);
  return wanted.filter((c) => !asked.has(fundingKey(c)));
}

export { TOO_MANY_TRIES_LATER, TOO_MANY_TRIES_WAIT };

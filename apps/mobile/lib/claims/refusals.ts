/**
 * Claim refusals: every reason the three writes answer, as the line to show and whether the list must be re-read. Approved words are
 * reused where the app already has them; the rest are CLAIM_COPY_PENDING (G6). There is deliberately NOTHING here for how a claim ENDED:
 * the app never tells anyone a claim did not fill.
 */
import { COPY } from '../money/moneyCopy';
import { refusalCopy } from '../money/refusals';
import { TOO_MANY_TRIES_WAIT } from '../tooManyTries';
import { CLAIM_COPY, CLAIM_COPY_PENDING } from './copy';

export interface ClaimRefusal {
  /** The line to show, or null when the re-read says it better. */
  line: string | null;
  /** The pending list no longer matches the server: read it again. */
  reload: boolean;
}

export function placeRefusal(reason: string, ctx: { symbol: string; sellSymbol: string | null }): ClaimRefusal {
  const say = (line: string | null, reload = false): ClaimRefusal => ({ line, reload });
  switch (reason) {
    case 'claim_limit':
      return say(CLAIM_COPY.fivePending, true);
    case 'claim_market_open':
      return say(CLAIM_COPY.marketOpenJustBuy);
    case 'already_claimed':
      // The row and the sheet read "Claimed · fills ..." once the list is read again.
      return say(null, true);
    case 'not_draftable':
      return say(COPY.notDraftableSymbol(ctx.symbol));
    case 'symbol_owned':
      return say(refusalCopy('symbol_owned', { symbol: ctx.symbol }).message);
    case 'not_owned':
      return say(ctx.sellSymbol ? COPY.notHeldSymbol(ctx.sellSymbol) : COPY.notHeld);
    case 'draft_not_completed':
    case 'not_a_member':
    case 'not_authenticated':
    case 'calendar_unavailable':
      return say(refusalCopy(reason, { symbol: ctx.symbol }).message);
    case 'rate_limited':
      return say(TOO_MANY_TRIES_WAIT);
    case 'transport':
      return say(COPY.cantReach, true);
    default:
      // season_completed, unknown_symbol, invalid, anything new.
      return say(CLAIM_COPY_PENDING.g6Failed, true);
  }
}

/** A refused cancel or reorder. Every one re-reads the list: what is shown must be what the server has. */
export function writeRefusal(reason: string): ClaimRefusal {
  switch (reason) {
    case 'claim_locked':
      return { line: CLAIM_COPY_PENDING.g6Locked, reload: true };
    case 'claims_changed':
      return { line: null, reload: true };
    case 'rate_limited':
      return { line: TOO_MANY_TRIES_WAIT, reload: true };
    case 'transport':
      return { line: COPY.cantReach, reload: true };
    case 'not_a_member':
      return { line: COPY.notAMember, reload: true };
    default:
      return { line: CLAIM_COPY_PENDING.g6Failed, reload: true };
  }
}

/** A write's `{ data, error }` as ok or a reason. An `error` or anything that is not a literal `ok: true` is a refusal. */
export function parseClaimReply(result: { data: unknown; error: unknown }): { ok: true } | { ok: false; reason: string } {
  if (result.error) return { ok: false, reason: 'transport' };
  const d = result.data;
  if (!d || typeof d !== 'object' || Array.isArray(d)) return { ok: false, reason: 'transport' };
  const o = d as { ok?: unknown; reason?: unknown };
  if (o.ok === true) return { ok: true };
  return { ok: false, reason: typeof o.reason === 'string' ? o.reason : 'unknown' };
}

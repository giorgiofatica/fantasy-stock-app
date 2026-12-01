/**
 * Claim refusals: every reason the three writes answer, as the line to show and whether the list must be re-read. NO new words (the
 * Planner, 2026-12-01, plan part 3 point 13): approved words where the app has them; the states the screen should not offer a claim
 * in at all (calendar unreadable, season over, draft not done, a sale no longer held) read the existing "couldn't reach" line, which
 * the composer pairs with Try again. There is deliberately NOTHING here for how a claim ENDED:
 * the app never tells anyone a claim did not fill.
 */
import { COPY } from '../money/moneyCopy';
import { refusalCopy } from '../money/refusals';
import { TOO_MANY_TRIES_WAIT } from '../tooManyTries';
import { CLAIM_COPY } from './copy';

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
    case 'rate_limited':
      // The short line: the per-minute and the per-day buckets both answer 'rate_limited', so the long wait cannot be told apart here.
      return say(TOO_MANY_TRIES_WAIT);
    default:
      // transport, calendar_unavailable, season_completed, draft_not_completed, not_a_member, not_authenticated, unknown_symbol, invalid, anything new.
      return say(COPY.cantReach, true);
  }
}

/** A refused cancel or reorder. Every one re-reads the list: what is shown must be what the server has. */
export function writeRefusal(reason: string): ClaimRefusal {
  switch (reason) {
    case 'claim_locked':
      // Only a tap that raced the lock gets here: the screen stops offering the drag and Cancel once the run's open has passed.
      return { line: CLAIM_COPY.claimsProcessing, reload: true };
    case 'claims_changed':
      return { line: null, reload: true };
    case 'rate_limited':
      return { line: TOO_MANY_TRIES_WAIT, reload: true };
    default:
      // transport, not_a_member, anything new: the existing "couldn't reach" line.
      return { line: COPY.cantReach, reload: true };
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

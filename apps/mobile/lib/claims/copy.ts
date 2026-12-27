/**
 * claims copy: every word the claim screens show, in ONE place (plan docs/plans/2026-11-18-stocks-tab.md part 3, workstream 7).
 *
 * APPROVED words are Giorgio's, verbatim: the October plan (approved 2026-10-09), the board `#call-stocks-tab-lists` ("yes to all the
 * words", 2026-11-22), `#call-league-activity` ("A, and yes to the words", 2026-11-23) and `#call-claims-order` (A; "Move up" /
 * "Move down" are VoiceOver's, treated as approved with the pick). Do not reword them.
 *
 * PENDING words are NOT approved. They are neutral placeholders, grouped at the bottom, each tagged with its gap number (G1..G7) so the
 * Planner's answers land in one place. A CLAIM THAT DID NOT FILL HAS NO WORDS AT ALL (Giorgio, 2026-11-23: "we dont need to notify or
 * have messages for claims that didnt go through"): there is no lost, failed or void line here, and none may be added.
 */

import { keepSentences } from '../game/keepDots';

export const CLAIM_COPY = {
  // The switch and the lists.
  claim: 'Claim',
  claims: 'Claims',
  /** The row's line, and the sheet's, for a stock you have a claim on. `when` is "Mon 9:30 AM ET". */
  claimedFills: (when: string) => `Claimed · fills ${when}`,
  /** `when` from the evening opening to the regular open (the longer hours): "by Mon 6:30 AM PT". */
  byTime: (time: string) => `by ${time}`,
  /** A cut of the line above: when nothing names the time, and the Available row's whole line (2026-12-12). */
  claimedNoTime: 'Claimed',
  noClaimsPending: 'No claims pending.',
  /** The red block a pending claim is swiped left to, and VoiceOver's action (board #call-claims-swipe, Giorgio's new word, 2026-12-09). */
  delete: 'Delete',
  pendingTitle: (symbol: string) => `Buy ${symbol}`,
  sellLine: (symbol: string) => `Sell ${symbol}`,
  /** The waiver card's first row (2026-12-12): when claims fill, said once. */
  fills: 'Fills',
  fromBudget: 'From your budget',
  fillsShort: (when: string) => `fills ${when}`,
  waiverOrder: 'Waiver order',
  waiverPlace: (place: string, total: number) => `${place} of ${total}`,
  moveUp: 'Move up',
  moveDown: 'Move down',
  // The composer (Giorgio, 2026-12-01, "yes, C"): a pick-up row, the drops only when one is needed, "Claim"; words only when nothing works.
  // The composer's can't-do lines (Giorgio's picks, 2026-12-01: #call-claims-short = B, #call-tier-line = A). Where the composer says the live buy's
  // "{symbol} costs more than your remaining budget." (#call-budget-noun = A) it reads COPY.costsMoreThanBudget itself.
  /** A budget league: no drop on its own would cover the stock. */
  noDropCovers: (symbol: string) => `Selling any one stock won't cover ${symbol}.`,
  /** Under the drop picked, when the server's budget_fit at review says that sale would not cover the stock (the rare fallback). */
  dropWontCover: (drop: string, symbol: string) => `Selling ${drop} won't cover ${symbol}.`,
  /** A tier or category league where no drop makes room: true whatever blocked it (a price range, a category, both). */
  noDropMakesRoom: (symbol: string) => `None of your stocks is in a slot ${symbol} fits.`,
  /** The slot that pays an Equal stakes claim: the live trade review's own words ("TSLA slot"). */
  freedSlot: (symbol: string) => `${symbol} slot`,
  fivePending: '5 claims pending. Cancel one to claim another.',
  /** The October plan's approved sentence for the hold while the claims run; also what a cancel or reorder that raced the run reads. */
  claimsProcessing: 'Claims are being processed. Try again in a minute.',
  /** `claim_locked`: the same line without its second sentence, since this lock can last past a minute (2026-12-25). */
  claimsLocked: 'Claims are being processed.',
  marketOpenJustBuy: "Market's open: just buy it",
  // League › Activity and the Claims report.
  activity: 'Activity',
  claimsReport: 'Claims report',
  bought: 'Bought',
  sold: 'Sold',
  priority: (place: string) => `Priority: ${place}`,
  noBuysOrSells: 'No buys or sells yet.',
  // Settled by the Planner, 2026-12-01 (no board): a failed read says so and offers Try again; none yet says only that.
  activityLoadFailed: "Your league's activity didn't load.",
  reportLoadFailed: "The claims report didn't load.",
  noReportYet: 'No claims report yet.',
} as const;

/** The claims app has no pending words: every string above is Giorgio's, or the Planner's settled reading of his rulings. Kept so a new unapproved word has one place to go. */
export const CLAIM_COPY_PENDING = {} as const;

/** "Claims are being processed. Try again in a minute." breaks between its sentences, never inside (sell-to-buy BUILD 8). Every other line is returned as it came. */
export function keepClaimsProcessing(text: string): string {
  return text === CLAIM_COPY.claimsProcessing ? keepSentences(text) : text;
}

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

import { COPY } from '../money/moneyCopy';

export const CLAIM_COPY = {
  // The switch and the lists.
  claim: 'Claim',
  claims: 'Claims',
  /** The row's line, and the sheet's, for a stock you have a claim on. `when` is "Mon 9:30 AM ET". */
  claimedFills: (when: string) => `Claimed · fills ${when}`,
  /** A cut of the line above, only when no calendar or next open names the time. */
  claimedNoTime: 'Claimed',
  pendingLabel: 'PENDING',
  noClaimsPending: 'No claims pending.',
  cancel: 'Cancel',
  pendingTitle: (symbol: string) => `Buy ${symbol}`,
  sellingLine: (symbol: string) => `Selling ${symbol}`,
  fromBudget: 'From your budget',
  fillsShort: (when: string) => `fills ${when}`,
  waiverOrder: 'Waiver order',
  waiverRowBefore: "You're ",
  waiverRowAfter: (total: number) => ` of ${total} in the waiver order`,
  moveUp: 'Move up',
  moveDown: 'Move down',
  // The composer (Giorgio, 2026-12-01, "yes, C"): a pick-up row, the drops only when one is needed, "Claim"; words only when nothing works.
  fivePending: '5 claims pending. Cancel one to claim another.',
  /** The October plan's approved sentence for the hold while the claims run; also what a cancel or reorder that raced the run reads. */
  claimsProcessing: 'Claims are being processed. Try again in a minute.',
  marketOpenJustBuy: "Market's open: just buy it",
  // League › Activity and the Claims report.
  activity: 'Activity',
  claimsReport: 'Claims report',
  bought: 'Bought',
  sold: 'Sold',
  priority: (place: string) => `Priority: ${place}`,
  noBuysOrSells: 'No buys or sells yet.',
} as const;

/** NOT APPROVED. Placeholders only; the words are the Planner's and the Design Lead's to settle with Giorgio. */
export const CLAIM_COPY_PENDING = {
  // The composer's three can't-do lines, REOPENED by Giorgio (2026-12-01): "budget left" reads wrong to him (he suggests "remaining balance");
  // the line under a drop does not say that selling THAT stock won't cover the claim; and the tier line must say WHY. The strings below are
  // placeholders (the live buy's own words, and the earlier proposal); the new words come from a board. COPY.costsMoreThanBudget and
  // COPY.overBudget themselves, and the live Buy screen, are untouched: the Planner decides whether the new wording goes app-wide.
  /** Case 3, and nothing to drop: a spot is open (or there is no spot) but the stock does not fit the budget. Plain ink above the drops, or the can't-red when nothing can pay. */
  pendingCase3: (symbol: string) => COPY.costsMoreThanBudget(symbol),
  /** Under the drop picked when selling THAT stock would not cover the claim. */
  pendingUnderDrop: COPY.overBudget,
  /** A tier or category league where no drop makes room: it must say why (e.g. no stocks to drop in that tier). At the choice, with Claim greyed. */
  g2NoRoom: (symbol: string) => `None of your stocks can make room for ${symbol}.`,
  /** League › Activity did not load (the app's own "... didn't load." shape, for League's retry card). */
  g6ActivityLoadFailed: "Your league's activity didn't load.",
  /** G6: the Claims report did not load. */
  g6ReportLoadFailed: "The claims report didn't load.",
  /** G7: the report opened with no day to show (the server lists none). */
  g7NoReportDays: 'No claims report yet.',
} as const;

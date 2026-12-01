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

export const CLAIM_COPY = {
  // The switch and the lists.
  claim: 'Claim',
  claims: 'Claims',
  /** The row's line, and the sheet's, for a stock you have a claim on. `when` is "Mon 9:30 AM ET". */
  claimedFills: (when: string) => `Claimed · fills ${when}`,
  /** A cut of the line above, only when no calendar or next open names the time. */
  claimedNoTime: 'Claimed',
  /** The composer's button. */
  claimFills: (when: string) => `Claim · fills ${when}`,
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
  // The composer (the trade review, re-labelled).
  composerTitle: (symbol: string) => `Claim ${symbol}`,
  buyRow: 'Buy',
  priceRow: 'Price',
  openingPrice: (weekday: string) => `${weekday}’s opening price`,
  lastCloseRow: 'Last close',
  paidByLabel: 'PAID BY',
  holdingAtClose: (shares: string, value: string, day: string) => `${shares} sh · ${value} at ${day} close`,
  asOfRow: 'As of',
  asOfClose: (weekday: string) => `${weekday}’s close`,
  fivePending: '5 claims pending. Cancel one to claim another.',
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
  /** G1: a tier or category league, where the server cannot yet say which sale frees a fitting slot. No "+" or Claim opens the composer there; this is the composer's fallback if it is reached. */
  g1Unavailable: 'Claims are not available in this league yet.',
  /** G2: nothing can pay for this claim. */
  g2NothingToPay: 'Nothing can pay for this claim.',
  /** G4: a fixed-stake claim paid from open sale proceeds or an empty slot, naming no stock to sell. */
  g4OpenProceeds: 'From open proceeds',
  /** G6: a reorder or cancel refused because that day's run has started. */
  g6Locked: 'This claim can no longer be changed.',
  /** G6: any other refusal with no approved words. */
  g6Failed: 'That did not go through.',
  /** G6: League › Activity did not load (the app's own "... didn't load." shape, for League's retry card). */
  g6ActivityLoadFailed: "Your league's activity didn't load.",
  /** G6: the Claims report did not load. */
  g6ReportLoadFailed: "The claims report didn't load.",
  /** G7: the report opened with no day to show (the server lists none). */
  g7NoReportDays: 'No claims report yet.',
  /** G5: how the pending count sits beside "Claims" on the switch (PRODUCT_RULES: "Claims (with the number pending)"). */
  g5SwitchLabel: (count: number) => (count > 0 ? `${CLAIM_COPY.claims} (${count})` : CLAIM_COPY.claims),
} as const;

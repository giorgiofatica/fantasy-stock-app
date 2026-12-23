/**
 * rosterHold: what the Matchup tab draws while the league ledger is re-read for the week's open (usePortfolioLedger.useLedgerOpen's
 * `pending`). The Design Lead's condition (2026-12-22): the loading placeholder goes up only when the roster LOADS; it never replaces a
 * roster the person is already looking at.
 *  - Pending with nothing drawn yet for this league and week: the placeholder.
 *  - Pending with a roster drawn for the same league and week: THAT roster stays, until the re-read lands. Not just its rows: the
 *    whole live view it was drawn from (the folded totals and lineups, Home's prices and bars, this week's ledgers), so the rows still
 *    add up to the scoreboard above them, the notice reads the same stocks, and a tap opens a card built from the same numbers. Drawing
 *    the fresh view instead would show the opponent's waiting stock as an "Empty" slot (the re-read is what knows it).
 *  - Not pending: the fresh view, recorded as the last one drawn when its roster is on screen.
 * The key is the league and week: another league or week (or a final week, which is not live) never shows a held view.
 */
export interface RosterHold<T> {
  key: string;
  value: T;
}

/** The league and week a live roster belongs to; null when either is unknown (nothing is held). */
export function rosterHoldKey(leagueId: string | null, week: number | null | undefined, weekEnd: string | null | undefined): string | null {
  if (!leagueId || week == null || !weekEnd) return null;
  return `${leagueId}|${week}|${weekEnd}`;
}

export function rosterHold<T>(
  held: RosterHold<T> | null,
  input: { key: string | null; live: boolean; pending: boolean; drawn: boolean; value: T },
): { held: RosterHold<T> | null; value: T; placeholder: boolean } {
  const { key, live, pending, drawn, value } = input;
  if (!key || !live) return { held: null, value, placeholder: false };
  if (!pending) return { held: drawn ? { key, value } : null, value, placeholder: false };
  if (held && held.key === key) return { held, value: held.value, placeholder: false };
  return { held: null, value, placeholder: true };
}

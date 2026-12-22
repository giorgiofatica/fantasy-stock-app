/**
 * A league's whole trade ledger up to a week's close, read in pages so it is never cut short.
 *
 * WHY: PostgREST caps one response at max-rows (1000 here). The old read was one unpaged, unordered
 * request, so a league past 1000 trades got an ARBITRARY subset. That read feeds the all-cash ledger
 * proof (./scoring-eligibility.ts ledgerPositionState) and the per-stock start gate
 * (./start-coverage.ts), and a subset breaks both:
 *   - a missing SELL makes a stock look held with no starting row: the manager is refused on every
 *     run, forever (an unrecoverable refusal; CLAUDE.md, the partial-state family);
 *   - a missing BUY drops a held stock from the expected set: the gate passes a partial portfolio.
 *
 * HOW: a copy of snapshot-week-start/index.ts readAllTrades (also in snapshot-week-end/index.ts),
 * kept in this private file so process-week-results imports nothing from those functions' folders
 * and nothing in _shared changes. Keyset paging on id (not offset, so an insert cannot shift a page),
 * TRADE_PAGE_ROWS per page, until an EMPTY page. FAIL CLOSED, stricter than the copy: the rows read
 * must equal the first page's exact count, and a missing count is a failure too. A failed or short
 * read returns `data: null` and an error, so the handler skips the batch as
 * scoring_inputs_fetch_failed: nothing written, the matchups stay pending, the next run reads again.
 * Never scored on a partial ledger, never refused for good because of one.
 */

/** PostgREST's max-rows on this project; one page. */
export const TRADE_PAGE_ROWS = 1000;

export const LEDGER_TRADE_COLUMNS = 'user_id, symbol, action, quantity, price, created_at';

export interface TradesRead {
  // deno-lint-ignore no-explicit-any
  data: any[] | null;
  error: { message: string } | null;
  /** The first page's exact count (null when the read failed before it). */
  count: number | null;
}

/**
 * Every trade of `leagueId` created at or before `throughIso` (all of them when it is null, as the
 * old read did with no week_end), with LEDGER_TRADE_COLUMNS plus id.
 */
export async function readLeagueTradesThrough(
  // deno-lint-ignore no-explicit-any
  supabase: any,
  leagueId: string,
  throughIso: string | null,
  pageRows: number = TRADE_PAGE_ROWS,
): Promise<TradesRead> {
  // deno-lint-ignore no-explicit-any
  const rows: any[] = [];
  let total: number | null = null;
  let lastId: string | null = null;
  for (;;) {
    // The exact count is only asked on the first page (the expected total).
    // deno-lint-ignore no-explicit-any
    const countOpt: any = lastId === null ? { count: 'exact' } : {};
    // deno-lint-ignore no-explicit-any
    let q: any = supabase.from('trades').select(`${LEDGER_TRADE_COLUMNS}, id`, countOpt).eq('league_id', leagueId);
    if (throughIso) q = q.lte('created_at', throughIso);
    if (lastId !== null) q = q.gt('id', lastId);
    const { data, error, count } = await q.order('id').limit(pageRows);
    if (error) {
      const message = typeof error === 'object' && error !== null && 'message' in error ? String(error.message) : String(error);
      return { data: null, error: { message }, count: total };
    }
    // supabase-js turns a missing count ('*') into NaN: only a whole number is a count.
    if (lastId === null) total = Number.isInteger(count) && count >= 0 ? count : null;
    const page = data ?? [];
    rows.push(...page);
    if (page.length === 0) break;
    lastId = String(page[page.length - 1].id);
  }
  if (total === null) {
    return { data: null, error: { message: `trades read returned no exact count (${rows.length} rows read)` }, count: null };
  }
  if (rows.length !== total) {
    return { data: null, error: { message: `trades read incomplete: ${rows.length} read, ${total} counted` }, count: total };
  }
  return { data: rows, error: null, count: total };
}

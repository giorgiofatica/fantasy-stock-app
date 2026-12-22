/**
 * A league's trades (its whole ledger up to a week's close, or the week's own trades), read in pages
 * so they are never cut short.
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
 *
 * THE WEEK'S OWN TRADES go through the same reader (readLeagueTrades with `from`): that read feeds the
 * scores themselves (./user-score.ts calculateUserScore, scoreCashOnlyUser), so a short read there
 * would mis-score silently, which is worse than a refusal.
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
 * The paging core: keyset on `id` (every table read here has a uuid primary key `id`), `pageRows` a
 * page, until an EMPTY page, with the exact count asked on the first page. FAIL CLOSED: the rows read
 * must equal that count, and a missing count is a failure. `label` names the read in the error.
 */
async function readAllById(
  // deno-lint-ignore no-explicit-any
  page: (countOpt: any, afterId: string | null, pageRows: number) => PromiseLike<{ data: any[] | null; error: unknown; count: number | null }>,
  label: string,
  pageRows: number,
): Promise<TradesRead> {
  // deno-lint-ignore no-explicit-any
  const rows: any[] = [];
  let total: number | null = null;
  let lastId: string | null = null;
  for (;;) {
    // The exact count is only asked on the first page (the expected total).
    const { data, error, count } = await page(lastId === null ? { count: 'exact' } : {}, lastId, pageRows);
    if (error) {
      const message = typeof error === 'object' && error !== null && 'message' in error ? String((error as { message: unknown }).message) : String(error);
      return { data: null, error: { message }, count: total };
    }
    // supabase-js turns a missing count ('*') into NaN: only a whole number is a count.
    if (lastId === null) total = Number.isInteger(count) && (count as number) >= 0 ? count : null;
    const got = data ?? [];
    rows.push(...got);
    if (got.length === 0) break;
    lastId = String(got[got.length - 1].id);
  }
  if (total === null) {
    return { data: null, error: { message: `${label} read returned no exact count (${rows.length} rows read)` }, count: null };
  }
  if (rows.length !== total) {
    return { data: null, error: { message: `${label} read incomplete: ${rows.length} read, ${total} counted` }, count: total };
  }
  return { data: rows, error: null, count: total };
}

/**
 * Every trade of `leagueId` created at or after `from` (when given) and at or before `through` (when
 * given; the ledger read passes week_end, or null for no bound, as the old read did), with
 * LEDGER_TRADE_COLUMNS plus id.
 */
export function readLeagueTrades(
  // deno-lint-ignore no-explicit-any
  supabase: any,
  leagueId: string,
  bounds: { from?: string | null; through: string | null },
  pageRows: number = TRADE_PAGE_ROWS,
): Promise<TradesRead> {
  // deno-lint-ignore no-explicit-any
  return readAllById((countOpt: any, afterId, n) => {
    // deno-lint-ignore no-explicit-any
    let q: any = supabase.from('trades').select(`${LEDGER_TRADE_COLUMNS}, id`, countOpt).eq('league_id', leagueId);
    if (bounds.from) q = q.gte('created_at', bounds.from);
    if (bounds.through) q = q.lte('created_at', bounds.through);
    if (afterId !== null) q = q.gt('id', afterId);
    return q.order('id').limit(n);
  }, 'trades', pageRows);
}

export const WEEK_SNAPSHOT_COLUMNS = 'user_id, symbol, quantity, week_start_price, week_end_price, entered_mid_week';

/**
 * One league-week's week_snapshots rows (WEEK_SNAPSHOT_COLUMNS plus id), paged on the table's uuid
 * primary key exactly as the trades are. Far below the cap today, but the per-stock start gate
 * (./start-coverage.ts) and the close check now trust this read, so a short one must never pass:
 * a missing row would read as a missing start (a manager refused) or hide a missing close.
 */
export function readWeekSnapshots(
  // deno-lint-ignore no-explicit-any
  supabase: any,
  leagueId: string,
  weekNumber: number,
  pageRows: number = TRADE_PAGE_ROWS,
): Promise<TradesRead> {
  // deno-lint-ignore no-explicit-any
  return readAllById((countOpt: any, afterId, n) => {
    // deno-lint-ignore no-explicit-any
    let q: any = supabase.from('week_snapshots').select(`${WEEK_SNAPSHOT_COLUMNS}, id`, countOpt)
      .eq('league_id', leagueId).eq('week_number', weekNumber);
    if (afterId !== null) q = q.gt('id', afterId);
    return q.order('id').limit(n);
  }, 'week_snapshots', pageRows);
}

/**
 * coverage: which drops would cover a claim's stock in a BUDGET league (Giorgio, 2026-12-01, #call-claims-short = B: "only the drops that
 * would cover it are offered"). ONE pure rule that mirrors the server's budgetFit (supabase/functions/record-trade/budget-fit.ts) step for
 * step, so the list and the server's budget_fit at review can never disagree. tests-deno/claims-coverage.test.ts imports the SERVER's
 * budgetFit() and runs both over a grid of cases (cents rounding, fractional positions, the limit to the cent, a $0 cap); that test is a
 * normal failing test: it fails the build.
 *
 * The server's steps, and where each is mirrored here:
 *   1. the sale is decided at its price rounded to CENTS once, for the WHOLE position (validateTradeDrop: net holding rounded to 6 dp);
 *   2. the cash spent is userCashSpent over the ledger WITH that sale appended: spent - round2(salePrice) x quantity (not total_value),
 *      and `spent` is the raw sum, never rounded to cents first;
 *   3. the claimed stock is bought at its price rounded to cents, one share (budget_cap's fillQuantity), and is over budget exactly when
 *      spent + price x 1 > cap + 1e-9 (validateTradeAdd), the cap being `Number(budget_amount) || 0`.
 *
 * UNKNOWN IS NEVER "DOES NOT COVER" AND NEVER HIDDEN. A drop (or the claimed stock) with no usable last-close price in the app gets no
 * answer here: the composer still offers it, and the server decides at review (budget_fit, asked once for the drop picked).
 */

const round2 = (n: number) => Math.round(n * 100) / 100;

/** A price the server would accept in a preview: finite, and at least a cent. */
export function usableClose(p: number | null | undefined): p is number {
  return typeof p === 'number' && Number.isFinite(p) && p >= 0.01;
}

export interface CoverageInput {
  /** The league's budget cap as the server enforces it: `Number(budget_amount) || 0` (effectiveBudgetCap). */
  cap: number;
  /** The caller's cash spent: draft costs plus buys minus sale proceeds, the RAW sum (never rounded to cents first). */
  spent: number;
  /** The claimed stock's last close; null = unknown. */
  claimedPrice: number | null | undefined;
  /** The drops: each held stock's net quantity and last close (null = unknown). */
  drops: readonly { symbol: string; quantity: number; price: number | null | undefined }[];
}

/**
 * For each drop, whether selling it would let the claim fit the budget, keyed `sale:SYMBOL` (fundingKey). A drop with an unknown price (or
 * an unknown claimed price) is ABSENT from the result: unknown, offered, decided by the server at review.
 */
export function dropsThatCover(input: CoverageInput): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  if (!usableClose(input.claimedPrice)) return out;
  const buy = round2(input.claimedPrice);
  for (const d of input.drops) {
    if (!usableClose(d.price)) continue;
    // validateTradeDrop: the whole position, rounded to the 6 dp written; a residual below 5e-7 is not a droppable position.
    const quantity = Math.round(d.quantity * 1e6) / 1e6;
    if (!(quantity > 0)) continue;
    const spentAfter = input.spent - round2(d.price) * quantity;
    out[`sale:${d.symbol.toUpperCase()}`] = !(spentAfter + buy * 1 > input.cap + 1e-9);
  }
  return out;
}

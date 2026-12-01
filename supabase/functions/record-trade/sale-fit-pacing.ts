// record-trade's preview: how a SALE-FIT preview is paced (plan part 3 point 13, the Planner's
// ruling of 2026-12-01, on the security review of sale_fit).
//
// WHY MORE THAN ONE UNIT. Told whether a free slot fits (would_fill), a caller learns at most one fact
// about the named stock's category per counted call. Told which sales would make room (sale_fit,
// sale-fit.ts), they learn one for every category among their slots, in one call. So in a league with
// category slots, a sale-fit preview spends one unit of the preview's hourly and daily pacing
// (preview-gate.ts PREVIEW_PACING) for each DISTINCT category among the caller's slots, flex slots
// counting none, never less than one: the rate for any one (stock, category) pair is then exactly
// what point 7 allows. A league with no category slot reads no category and is not counted at all,
// as for would_fill (index.ts readLedger runs the pacing only beside that read).
//
// ALL OR NOTHING. Units are spent one at a time through the unchanged paceCategoryPreview (one unit =
// both windows bumped). The first unit refused stops with its preview_limited reply, and the first
// limiter error with its 500, so no category is read and no answer is given; units already spent
// stay spent (the limiter has no refund). k comes from the league's slot rows the server read, never
// from the request.
//
// A FILE OF ITS OWN, not a change to preview-gate.ts: claims-run imports preview-gate.ts, and a
// change there would make main's copy differ from claims-run's deployed bundle (one deploy, not two).
import { paceCategoryPreview } from './preview-gate.ts';
import { type SlotRow, type Step, unhandled } from './commit.ts';

/** One unit per distinct category among the league's slots (every member's slots); flex counts none; min 1. */
export function saleFitPacingUnits(slots: Array<Pick<SlotRow, 'category_id'>>): number {
  const categories = new Set(slots.filter((s) => s.category_id != null).map((s) => String(s.category_id)));
  return Math.max(1, categories.size);
}

/** Spends `units` of the caller's preview pacing, one at a time; stops at the first refusal or error.
 * FAIL-CLOSED on a unit count that is not a finite number (a 500, nothing spent): NaN must never
 * mean "spend nothing and answer", nor Infinity "spend forever". */
export async function paceSaleFitPreview(
  // deno-lint-ignore no-explicit-any
  admin: any,
  userId: string,
  units: number,
): Promise<Step<null>> {
  if (!Number.isFinite(units)) {
    console.error('record-trade: sale-fit pacing units not finite');
    return { ok: false, reply: unhandled() };
  }
  for (let u = 0; u < Math.max(1, Math.floor(units)); u++) {
    const step = await paceCategoryPreview(admin, userId);
    if (!step.ok) return step;
  }
  return { ok: true, value: null };
}

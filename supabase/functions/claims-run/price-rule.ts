// Which price rule a pass uses, from claims_run_day's one reply (plan section 2.2). PURE.
//
//   opening_print  the open pass while `regular` is in force (the 9:30 opening): open-price.ts
//   today          any other pass inside the trading day's regular session: a price from today's session
//   night          any other pass outside it: the live quote a live buy needs there
//
// `today` and `night` are the two sides of the test a live buy uses (_shared/price-state.ts
// decidePriceRule); price-rule.test.ts holds them equal. A reply without the schedule or the regular
// session's instants is an error for the caller: no rule is guessed.

export type Pass = 'open' | 'wait';
export type PriceRule = 'opening_print' | 'today' | 'night';

export interface RunSchedule {
  /** The schedule in force ('regular', 'extended'). */
  schedule: string;
  /** The trading day's REGULAR session, whatever the schedule. */
  regularOpenMs: number;
  regularCloseMs: number;
}

/** The schedule and session of an open day's claims_run_day reply, or null when any part is unreadable. */
export function readRunSchedule(reply: Record<string, unknown>): RunSchedule | null {
  const at = (v: unknown) => (typeof v === 'string' ? Date.parse(v) : NaN);
  const regularOpenMs = at(reply.regular_open_at), regularCloseMs = at(reply.regular_close_at);
  if (typeof reply.schedule !== 'string' || reply.schedule === '' || !(regularOpenMs < regularCloseMs)) return null;
  return { schedule: reply.schedule, regularOpenMs, regularCloseMs };
}

/** The current price's rule at an instant: every pass but the 9:30 opening. */
export function currentPriceRule(s: RunSchedule, nowMs: number): 'today' | 'night' {
  return s.schedule === 'regular' || (nowMs >= s.regularOpenMs && nowMs < s.regularCloseMs) ? 'today' : 'night';
}

export function priceRule(pass: Pass, s: RunSchedule, nowMs: number): PriceRule {
  return pass === 'open' && s.schedule === 'regular' ? 'opening_print' : currentPriceRule(s, nowMs);
}

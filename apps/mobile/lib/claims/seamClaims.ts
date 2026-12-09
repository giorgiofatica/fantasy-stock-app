/**
 * seamClaims: the capture seam's answers for claims, Activity and the Claims report (DEV captures only; SEAM_ON). Pure: the knob is
 * passed in. A release build never reaches this (seamCalls gates on SEAM_ON). The data is the boards' (#call-claims-order,
 * #call-league-activity).
 *
 * EXPO_PUBLIC_CLAIMS_FIXTURE:
 *   (unset)     three pending claims (AMGN and SHOP both selling DIS; LOW from the budget)
 *   empty       nothing pending
 *   fail        the pending read and the Activity read fail
 *   locked      a cancel or a reorder answers claim_locked
 *   full        five pending (the composer's 6th-claim panel)
 *   noactivity  Activity is empty and there is no report
 *   sunday      the newest report's claims filled Sunday evening (the longer hours)
 *   one         a single pending claim (no grip; the swipe board's first phone)
 *   lockedrow   the FIRST claim reads as locked (its run's open has passed): no swipe, no grip (the screen's check, not the server's)
 *   peekreset   forget on launch that the swipe's one-time peek has played, so a capture sees it once (it then plays once, as on a phone)
 *   holdslow    the press-and-hold lift waits 1500 ms, not 250: the simulator tool's touches can stall past 250 ms before they move, and a
 *               stalled swipe would lift the row. For captures of the swipe only; a real finger moves at once.
 */
import type { ReadResult } from '../stocks/seamStocks';

export interface ClaimsKnob {
  empty: boolean;
  fail: boolean;
  locked: boolean;
  full: boolean;
  noActivity: boolean;
  sunday: boolean;
  one: boolean;
  lockedRow: boolean;
  peekReset: boolean;
  holdSlow: boolean;
}

export function parseClaimsKnob(raw: string | null | undefined): ClaimsKnob {
  const on = new Set((raw ?? '').split(',').map((x) => x.trim()));
  return { empty: on.has('empty'), fail: on.has('fail'), locked: on.has('locked'), full: on.has('full'), noActivity: on.has('noactivity'), sunday: on.has('sunday'), one: on.has('one'), lockedRow: on.has('lockedrow'), peekReset: on.has('peekreset'), holdSlow: on.has('holdslow') };
}

export const SEAM_RUN_DATE = '2026-11-23';
/** The open the `marketclosed` capture's claims fill at (Mon Nov 23, 9:30 ET). */
export const SEAM_NEXT_OPEN_AT = '2026-11-23T14:30:00.000Z';
type Claim = { symbol: string; sell_symbol: string | null; run_date: string; claim_order: number };

const seed = (knob: ClaimsKnob): Claim[] => {
  if (knob.empty) return [];
  const base: [string, string | null][] = knob.one ? [['AMGN', 'NVDA']] : [['AMGN', 'NVDA'], ['SHOP', 'NVDA'], ['LOW', null]];
  if (knob.full) base.push(['TGT', null], ['INTC', null]);
  return base.map(([symbol, sell], i) => ({ symbol, sell_symbol: sell, run_date: SEAM_RUN_DATE, claim_order: i + 1 }));
};

let pending: Claim[] | null = null;
const list = (knob: ClaimsKnob) => (pending ??= seed(knob));
const renumber = (rows: Claim[]) => rows.map((r, i) => ({ ...r, claim_order: i + 1 }));
const fail = (): ReadResult => ({ data: null, error: { message: 'fixture: the read failed', code: 'FIXTURE' } });
const ok = (data: unknown): ReadResult => ({ data, error: null });

/** Test hook: forget the in-memory list. */
export function resetSeamClaims(): void {
  pending = null;
}

export function seamPendingClaims(knob: ClaimsKnob): ReadResult {
  return knob.fail ? fail() : ok(list(knob).map((c) => ({ ...c })));
}

export function seamClaimsRpc(name: string, args: Record<string, unknown>, knob: ClaimsKnob, me: string): ReadResult | null {
  const symbol = String(args.p_symbol ?? '').toUpperCase();
  switch (name) {
    case 'place_claim': {
      const rows = list(knob);
      if (rows.length >= 5) return ok({ ok: false, reason: 'claim_limit', max: 5 });
      if (rows.some((r) => r.symbol === symbol)) return ok({ ok: false, reason: 'already_claimed' });
      const sell = typeof args.p_sell_symbol === 'string' ? args.p_sell_symbol : null;
      pending = [...rows, { symbol, sell_symbol: sell, run_date: SEAM_RUN_DATE, claim_order: rows.length + 1 }];
      return ok({ ok: true, pending: pending.length });
    }
    case 'cancel_claim':
      if (knob.locked) return ok({ ok: false, reason: 'claim_locked', run_date: SEAM_RUN_DATE });
      pending = renumber(list(knob).filter((r) => r.symbol !== symbol));
      return ok({ ok: true, cancelled: true, pending: pending.length });
    case 'set_claim_order': {
      if (knob.locked) return ok({ ok: false, reason: 'claim_locked', run_date: SEAM_RUN_DATE });
      const want = (args.p_symbols as string[]) ?? [];
      pending = renumber(want.flatMap((s) => list(knob).filter((r) => r.symbol === s)));
      return ok({ ok: true, order: want });
    }
    case 'get_league_activity': {
      if (knob.fail) return fail();
      if (knob.noActivity || args.p_before_at) return ok([]);
      const row = (id: string, user: string, sym: string, action: string, price: number, at: string) => ({ id, user_id: user, symbol: sym, action, quantity: 1, price, total_value: price, created_at: at });
      return ok([
        row('a1', 'gianluigi', 'TGT', 'buy', 142.1, '2026-11-23T15:02:10Z'),
        row('a2', 'gianluigi', 'UPS', 'sell', 131.75, '2026-11-23T15:02:00Z'),
        row('a3', 'luca', 'ABNB', 'buy', 131.55, '2026-11-23T14:30:03Z'),
        row('a4', 'luca', 'TGT', 'sell', 142.1, '2026-11-23T14:30:02Z'),
        row('a5', me, 'AMGN', 'buy', 187.2, '2026-11-23T14:30:01Z'),
        row('a6', me, 'DIS', 'sell', 112.4, '2026-11-23T14:30:00Z'),
        row('a7', 'chiara', 'NKE', 'sell', 104.8, '2026-11-20T20:48:00Z'),
        row('a8', 'marco', 'ORCL', 'buy', 168, '2026-11-20T16:20:00Z'),
      ]);
    }
    case 'get_claims_report_days':
      return knob.fail ? fail() : ok(knob.noActivity ? [] : [{ run_date: SEAM_RUN_DATE, ...(knob.sunday ? { filled_at: '2026-11-23T02:00:00.000Z' } : null) }, { run_date: '2026-11-19' }]);
    case 'get_claims_report': {
      if (knob.fail) return fail();
      const fill = (served: number, position: number, user: string, sym: string, price: number, sell: string | null, sellPrice: number | null) => ({ served, position, user_id: user, symbol: sym, quantity: 1, price, sell_symbol: sell, sell_quantity: sell ? 1 : null, sell_price: sellPrice });
      return ok([fill(1, 1, 'paolo', 'AMD', 152.3, 'QCOM', 158.4), fill(2, 3, me, 'AMGN', 187.2, 'DIS', 112.4), fill(3, 4, 'luca', 'ABNB', 131.55, 'TGT', 142.1)]);
    }
    default:
      return null;
  }
}

export function seamWaiverOrder(me: string): ReadResult {
  return ok(['chiara', 'marco', me, 'luca', 'paolo', 'gianluigi'].map((user_id, i) => ({ user_id, position: i + 1 })));
}

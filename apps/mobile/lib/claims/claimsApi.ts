/**
 * claimsApi: the server calls the claim screens make (all live since 20261211000000 / 20261212300000 / 20261212500000). RPCs go
 * through the capture seam (seamRpc); the three table reads answer from the seam's fixtures in a capture. supabase-js does not throw on
 * a Postgres error, so every caller reads `{ data, error }`; the parsers refuse anything else. Nothing here decides a claim.
 */
import { supabase } from '../supabase';
import { seamRpc } from '../game/seamCalls';
import { SEAM_ON, PORTFOLIO_STAKE_VARIANT } from '../game/devSeam';
import { SEAM_ME } from '../game/seamTables';
import type { SlotRule } from './composer';
import type { ClaimsIo } from './claimsStore';
import { parseClaimsKnob, seamPendingClaims, seamWaiverOrder } from './seamClaims';

const CLAIMS_FIXTURE = SEAM_ON ? process.env.EXPO_PUBLIC_CLAIMS_FIXTURE : undefined;
const KNOB = parseClaimsKnob(CLAIMS_FIXTURE);

async function answer(call: PromiseLike<{ data: unknown; error: unknown }>): Promise<{ data: unknown; error: unknown }> {
  const { data, error } = await call;
  return { data, error };
}

/** The caller's PENDING claims in a league: RLS answers only their own rows, so no filter on the user is needed or trusted. */
export function readPendingClaims(leagueId: string): Promise<{ data: unknown; error: unknown }> {
  if (SEAM_ON) return Promise.resolve(seamPendingClaims(KNOB));
  return answer(
    supabase.from('claims').select('symbol, sell_symbol, run_date, claim_order').eq('league_id', leagueId).eq('status', 'pending').order('claim_order', { ascending: true }),
  );
}

export function readWaiverOrder(leagueId: string): Promise<{ data: unknown; error: unknown }> {
  if (SEAM_ON) return Promise.resolve(seamWaiverOrder(SEAM_ME));
  return answer(supabase.from('waiver_order').select('user_id, position').eq('league_id', leagueId).order('position', { ascending: true }));
}

/** The league's slot rules, or null when the read failed. (categoryData.loadLeagueSlots reads an error as "no slots", which would offer claims in a category league.) */
export async function readSlotRules(leagueId: string): Promise<SlotRule[] | null> {
  // The capture's budget and fixed leagues have no slot rules; its price-tier league is gated by its stake mode anyway.
  if (SEAM_ON) return PORTFOLIO_STAKE_VARIANT === 'price_tiers' ? [{ priceMin: 100, priceMax: 200, categoryId: null }] : [];
  const { data, error } = await supabase.from('league_draft_slots').select('price_min, price_max, category_id').eq('league_id', leagueId);
  if (error || !Array.isArray(data)) return null;
  return data.map((r) => ({
    priceMin: r.price_min == null ? null : Number(r.price_min),
    priceMax: r.price_max == null ? null : Number(r.price_max),
    categoryId: (r.category_id as string | null) ?? null,
  }));
}

export const claimsIo: ClaimsIo = {
  read: (leagueId) => readPendingClaims(leagueId),
  place: (leagueId, symbol, sellSymbol) => answer(seamRpc('place_claim', { p_league_id: leagueId, p_symbol: symbol, p_sell_symbol: sellSymbol })),
  cancel: (leagueId, symbol) => answer(seamRpc('cancel_claim', { p_league_id: leagueId, p_symbol: symbol })),
  setOrder: (leagueId, symbols) => answer(seamRpc('set_claim_order', { p_league_id: leagueId, p_symbols: symbols })),
};

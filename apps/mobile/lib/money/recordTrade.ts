/**
 * recordTrade: the one place the app calls record-trade (3e). Every result goes
 * through readRecordTradeOutcome, so a 200 refusal, a 503, a 5xx and a dropped
 * network each reach the review as the right state. Nothing here decides a
 * trade: the server does.
 */
import { supabase } from '@/lib/supabase';

import { readRecordTradeOutcome, type RecordTradeOutcome } from './recordTradeOutcome';
import { MONEY_FIXTURE_CONFIG } from './devFixture';
import { fixturePreview, fixtureSubmitOutcome } from './fixtureMode';
import { buildStressMarket } from './stressFixture';
import type { PreviewBody, BuyBody, SellBody, SwapBody } from './tradeBodies';
import { ownedByStandIn, soldByStandIn, standInClosed, standInOutcome, standInOwned, standInSold, swapFitAnswer, withStandInSale } from './swapStandIn';
import { CAPTURE_REFUSAL, MATCHUP_FIXTURE_VARIANT, PORTFOLIO_STAKE_VARIANT, SEAM_ON, SWAP_FIXTURE } from '../game/devSeam';
import { SEAM_LEAGUE, SEAM_ME } from '../game/seamTables';
import { HOME_FIXTURE } from '../home/devFixture';
import { seamOpenSales, seamPortfolioLedger } from './portfolioSeam';
import { parseStocksKnob } from '../stocks/seamStocks';
import { readPreviewAnswer, type PreviewAnswer, type PreviewResult } from './previewAnswer';
import type { SlotShape } from './tierContract';

export type TradeBody = SellBody | BuyBody | SwapBody;

export async function callRecordTrade(body: TradeBody): Promise<RecordTradeOutcome> {
  // DEV fixture: answered here, and the function is NEVER invoked, so the fixture can't write a trade.
  if (MONEY_FIXTURE_CONFIG) {
    const price = buildStressMarket().prices[body.symbol] ?? 211.42;
    return withStandInSale(body, fixtureSubmitOutcome(MONEY_FIXTURE_CONFIG, price));
  }
  // The game capture seam: answered here and NEVER invoked (a capture can't write a trade):
  // success, or the refusal EXPO_PUBLIC_CAPTURE_REFUSAL names (the refusal captures).
  if (SEAM_ON) {
    const outcome = withStandInSale(body, standInOutcome(CAPTURE_REFUSAL));
    // A swap changes the seam's ledger like a real one: the sold stock is gone from the ledger the sheet reloads, so a capture can catch a Done
    // (or a not_owned line) that depended on it.
    const sold = soldByStandIn(body, outcome);
    if (sold) standInSold.add(sold);
    const owned = ownedByStandIn(body, outcome);
    if (owned) standInOwned.add(owned);
    if (outcome.kind === 'refused' && outcome.reason === 'market_closed') standInClosed.set(true);
    return outcome;
  }
  const result = await supabase.functions.invoke('record-trade', { body });
  return readRecordTradeOutcome(result);
}

export type { PreviewResult } from './previewAnswer';

/** DEV capture only (EXPO_PUBLIC_STOCKS_FIXTURE=proceeds, seam on): the fixed-notional preview names ONE open sale, so a buy is possible and the
 * sheet / the "+" reach a clean buy review. Without it the seam league has every slot held and no proceeds. */
const STOCKS_FIXTURE_KNOB = SEAM_ON ? process.env.EXPO_PUBLIC_STOCKS_FIXTURE : undefined;
const SEAM_PROCEEDS = parseStocksKnob(STOCKS_FIXTURE_KNOB).proceeds;
/** DEV capture only (EXPO_PUBLIC_STOCKS_FIXTURE=previewfail): the preview cannot be read (null), so the claim composer shows its "couldn't reach" state. */
const SEAM_PREVIEW_FAIL = parseStocksKnob(STOCKS_FIXTURE_KNOB).previewFail;
/** DEV capture only (EXPO_PUBLIC_STOCKS_FIXTURE=proceeds,proceedsmany): THREE freed slots, oldest first, so the claim composer's paying-slot row shows the oldest of several. */
const SEAM_PROCEEDS_MANY = (STOCKS_FIXTURE_KNOB ?? '').split(',').some((s: string) => s.trim().toLowerCase() === 'proceedsmany');

/** The preview, with the one refusal the app words kept apart (previewAnswer.ts): a stock the buy would refuse as
 * not_draftable. The buy sheet's check uses this; every other caller wants fetchPreview. */
export async function fetchPreviewAnswer(body: PreviewBody): Promise<PreviewAnswer | null> {
  // DEV fixture: the preview is answered from the fixture, with no network call.
  if (MONEY_FIXTURE_CONFIG) {
    const jpm = Math.round(2.916472 * 333.25 * 100) / 100;
    return { kind: 'ok', preview: fixturePreview(MONEY_FIXTURE_CONFIG, [{ tradeId: 'fixture-sale-jpm', symbol: 'JPM', amount: jpm }]) };
  }
  // The game capture seam: the seam ledger's open sale (fixed_notional) and, for a budget or tier
  // buy, a Flex slot that fits; no network call.
  if (SEAM_ON) {
    if (SEAM_PREVIEW_FAIL) return null;
    const ledger = seamPortfolioLedger(MATCHUP_FIXTURE_VARIANT, HOME_FIXTURE, SEAM_ME, SEAM_LEAGUE.gianluigi);
    const sales = seamOpenSales(ledger, SEAM_ME);
    const stakeMode = PORTFOLIO_STAKE_VARIANT === 'budget_null' ? 'budget_cap' : PORTFOLIO_STAKE_VARIANT;
    const flex: SlotShape = { slot_id: 'seam-flex', slot_index: 0, slot_count: 1, price_min: null, price_max: null, category_id: null };
    const preview: PreviewResult = {
      stakeMode,
      stake: null,
      unfilledSlots: 0,
      sources: stakeMode === 'fixed_notional'
        ? (SEAM_PROCEEDS ? (SEAM_PROCEEDS_MANY ? [{ trade_id: 'seam-sale-proceeds', symbol: 'JPM', amount: 2012.4 }, { trade_id: 'seam-sale-proceeds-2', symbol: 'KO', amount: 1987.65 }, { trade_id: 'seam-sale-proceeds-3', symbol: 'PFE', amount: 2104.1 }] : [{ trade_id: 'seam-sale-proceeds', symbol: 'JPM', amount: 2012.4 }]) : sales.map((x, i) => ({ trade_id: `seam-sale-${i}`, symbol: x.symbol, amount: x.amount })))
        : [],
      slots: [],
      ...('price' in body && body.price != null ? { wouldFill: flex, openSlots: [] } : {}),
    };
    // The sell-to-buy captures' fit answers (nothing unless EXPO_PUBLIC_SWAP_FIXTURE names one).
    const held = [...new Set(ledger.activity.filter((a) => a.user_id === SEAM_ME).map((a) => a.symbol.toUpperCase()))];
    return { kind: 'ok', preview: { ...preview, ...swapFitAnswer(SWAP_FIXTURE, body, held) } };
  }
  return readPreviewAnswer(await supabase.functions.invoke('record-trade', { body }));
}

/** The read-only preview: the sale proceeds that can pay for a buy. Null when it can't be read, or refused. */
export async function fetchPreview(body: PreviewBody): Promise<PreviewResult | null> {
  const answer = await fetchPreviewAnswer(body);
  return answer?.kind === 'ok' ? answer.preview : null;
}

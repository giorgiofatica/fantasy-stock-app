/* eslint-disable @typescript-eslint/no-use-before-define -- RN styles-at-bottom idiom: `styles` is declared below and only referenced inside the render, which runs after module init, so there is no TDZ. See CLAUDE.md ("ESLint (mobile)"). */
/**
 * ClaimComposer: the claim, inside the stock sheet. Giorgio's pick, 2026-12-01 ("yes, C"; board #call-claims-app): a fantasy manager knows
 * you drop one to pick up another, and the roster size is fixed, so the composer asks for a DROP ONLY WHEN ONE IS NEEDED and offers nothing
 * beside it. "From your budget" is never a choice.
 *
 *   the league and the close button
 *   the PICK-UP row: a "+" in the claim's colour, the disc, the symbol and the company
 *   the DROPS, only when needed: your own holdings; the one picked carries a "−" in the loss colour, the others an empty circle, a tap picks another
 *   "Claim"
 *
 * Budget league: a full roster shows the drops. A spot open and the stock fits: NO list, just the stock and Claim. A spot open but it does
 * not fit: the drops, with one line in plain ink above them (the live buy's "costs more than your remaining budget"). Price tiers: a free slot
 * it fits: no list; none: the drops sale_fit allows. Equal stakes (fixed_notional): a full roster shows the drops; one OR several freed
 * slots: no list, and the server pays from the OLDEST (no slot picker in build 18).
 *
 * Words only when nothing works, at the choice with Claim greyed: "{symbol} costs more than your remaining budget." (nothing to drop), "Selling any
 * one stock won't cover {symbol}." (a budget league where no drop covers it), "Selling {drop} won't cover {symbol}." (the server's budget_fit at
 * review says the drop picked falls short: the rare fallback), and "None of your stocks is in a slot {symbol} fits." (a tier or category league).
 * A budget league lists ONLY the drops that would cover the stock (coverage.ts, held to the server's rule by a parity test). No title, no Buy / Price /
 * Last close / PAID BY / As-of rows, no amounts, no "fills ..." on the button, no "1 AMGN". WHAT CAN PAY comes from ONE function
 * (lib/claims/composer.ts `eligibleSales`). Two claims may name the same drop: nothing here blocks it. A tier or category league stays
 * unavailable until the server's fit answers are live (SERVER_FIT_LIVE).
 *
 * LIVE MODE (`live`, sell-to-buy, plan 2026-12-17-sell-and-buy-in-one-go; board #call-sell-to-buy, approved "yes to all"): the same sheet with the market OPEN.
 * The buy colour and "Review" (which opens the confirm step) instead of the claim colour and "Claim"; prices are live (the held stocks are asked again
 * every 20 s) and no budget_fit is asked: the open spot's answer is the price against the budget left, the covering drops come from coverage.ts, and the
 * swap itself is the final check. WHENEVER A LIST SHOWS (live or after the close) the top of the sheet is ONE statement (swapStatement.ts) in an alert
 * row, replacing the incoming stock's row and the plain line under it: never a title with a line under it, no heading over the list. When nothing
 * can be sold there is no list and no greyed button: the statement and "Pick another stock". A holding with no live price stays on the live list,
 * dimmed and not tappable.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';

import { Cant, Line, MARK, LEAD, AMOUNT_HOLD, Statement, ROW_TEXT_MAX_SCALE } from '@/components/money/SwapRows';
import { Button } from '@/components/sp/Button';
import { Icon } from '@/components/sp/Icon';
import { SheetBody } from '@/components/sp/Sheet';
import { Text } from '@/components/sp/Text';
import { TickerBadge } from '@/components/sp/gn/TickerBadge';
import { useTheme } from '@/components/sp/ThemeProvider';
import { WarnPanel } from '@/components/sp/WarnPanel';
import { useAmountFit } from '@/components/sp/useAmountFit';
import { space } from '@/constants/tokens';
import { CLAIM_COPY } from '@/lib/claims/copy';
import { dropsThatCover } from '@/lib/claims/coverage';
import { OPEN_SPOT_KEY, companyLine, composerGate, defaultFunding, drawnDrops, dropSpoken, eligibleSales, holdingWorth, fundingKey, readPaying, sellSymbolOf, type ClaimFunding, type PayingRead } from '@/lib/claims/composer';
import { SALE_FIT_KEY, SERVER_FIT_LIVE, budgetAsks, dropFitPending, emptyFit, fitDeadEnd, fitFrom, foldFit, readFitReply, reopenSaleFit, type FitState } from '@/lib/claims/claimFit';
import type { ClaimRows } from '@/lib/claims/useClaimRows';
import { formatMoney } from '@/components/sp/logic/money';
import { COPY } from '@/lib/money/moneyCopy';
import { fetchPreview, fetchPreviewAnswer } from '@/lib/money/recordTrade';
import { fitBody, previewBody } from '@/lib/money/tradeBodies';
import { excludeRefused, firstPickable, noLivePrice } from '@/lib/money/swapPlan';
import { budgetOver, priceUnreadable, statementKnown, swapStatement } from '@/lib/money/swapStatement';
import { useLiveSheetPrices } from '@/lib/stocks/useRowPrices';

/** The composer's text follows Dynamic Type to 1.6× (the sheet's ceiling). */
const TEXT_MAX_SCALE = ROW_TEXT_MAX_SCALE;
/** The room the ticker and company keep beside a drop's amount, at default text size. */
const NAME_MIN = 60;

export interface ClaimComposerProps {
  symbol: string;
  /** The company's name as the sheet knows it; the pick-up row's second line. */
  companyName: string | null;
  leagueId: string;
  stakeMode: string | null | undefined;
  holdings: readonly { symbol: string; quantity: number }[];
  /** Company names by symbol (the league ledger's), for the drops' second line. */
  names: Readonly<Record<string, string>>;
  rosterFull: boolean;
  /** A budget league's cap and the caller's RAW cash spent (not cents-rounded): the app's covering-drops rule needs both. Null elsewhere or unread. */
  budget: { cap: number; spent: number } | null;
  rows: ClaimRows;
  /** The stock's last close (the sheet's price): the fit questions are judged at it. Null: they are not asked. */
  price: number | null;
  /** Re-read the stock's price (the sheet's own Try again): offered beside the "can't price" statement. */
  onRetryPrice?: () => void;
  /** The sheet's facts are still loading: the rows are drawn, nothing is asked of the server and Claim waits. */
  pending?: boolean;
  /** Closes without claiming, and after a claim that went in. */
  onClose: () => void;
  /** The market is OPEN: the buy colour and "Review", live prices (see the header). Absent: the claim sheet, as before. */
  live?: boolean;
  /** budget_cap: the cap minus cash spent (the sheet's own figure), for "Sell one to afford". Null elsewhere or unread. */
  budgetLeft?: number | null;
  /** The stock kept from before (Edit from the confirm step, or the market closing): `symbol` of the holding picked. */
  initialPick?: string | null;
  onPick?: (symbol: string | null) => void;
  /** Stocks the server just refused to sell for this buy (over_budget): left out even if the phone's own price says they cover. */
  excluded?: readonly string[];
  /** The server refused the pick because the price moved: the statement says so. */
  movedBack?: boolean;
  /** The server refused the pick as no_eligible_slot and the list came back rebuilt: the statement says so. */
  movedRoom?: boolean;
  /** The market closed while a stock was picked: the statement says so. */
  closedWhilePicked?: boolean;
  /** Live: "Review" with this stock picked. */
  onReview?: (sellSymbol: string) => void;
  /** Live: the server's answer says no sale is needed after all (a slot fits): the sheet falls back to the plain buy. */
  onDirect?: () => void;
  /** Bumped when the held stocks' prices must be read fresh (a price that moved sent the manager back here). */
  refreshToken?: number;
}

export function ClaimComposer({ symbol, companyName, leagueId, stakeMode, holdings, names, rosterFull, budget, rows, price, onRetryPrice, pending = false, onClose, live = false, budgetLeft = null, initialPick = null, onPick, excluded = [], movedBack = false, movedRoom = false, closedWhilePicked = false, onReview, onDirect, refreshToken = 0 }: ClaimComposerProps) {
  const { colors } = useTheme();
  // Equal stakes (fixed_notional): the slot that pays, if any freed slot is open: no drop is needed and the server pays from the OLDEST (the preview's
  // first source). undefined = reading; 'none' = no slot open (the drops show); 'failed' = the preview could not be read, so what pays is NOT KNOWN: nothing
  // is offered and Try again asks again (a failed read is never "no freed slot": that would offer a drop, sold for nothing).
  const [paying, setPaying] = useState<PayingRead | undefined>(undefined);
  const [payingTries, setPayingTries] = useState(0);
  const equal = stakeMode === 'fixed_notional';
  const freedSlotOpen = !equal ? false : paying === undefined ? undefined : paying.kind === 'failed' ? null : paying.kind === 'slot';
  const slotRead = paying?.kind === 'slot' ? paying.slot : null;
  useEffect(() => {
    if (!equal) return;
    let live = true;
    setPaying(undefined);
    void fetchPreview(previewBody(leagueId)).then((p) => {
      if (live) setPaying(readPaying(p));
    });
    return () => {
      live = false;
    };
  }, [leagueId, equal, payingTries]);
  const fundingUnknown = freedSlotOpen === null;
  const retryPaying = () => setPayingTries((n) => n + 1);

  // The server's answers (sale_fit, budget_fit), judged at the last close and never a guarantee. Not asked until SERVER_FIT_LIVE.
  const [fitState, setFitState] = useState<FitState>(emptyFit);
  // A budget league lists only the drops that would cover the stock (coverage.ts, held to the server's budgetFit by a parity test). A held stock with
  // no last close yet is simply absent from `coverage`: it is still offered, and the server decides at review.
  // Every league format reads them: each drop says what its whole holding is worth.
  const { priceOf: heldQuotes, refreshNow } = useLiveSheetPrices(holdings.map((h) => h.symbol), live);
  // A price that moved sent the manager back here: read the held stocks fresh (the store would reuse a read for 60 s).
  useEffect(() => {
    if (refreshToken > 0) refreshNow();
    // refreshNow is stable per symbol set; the token is what asks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshToken]);
  const heldCloses = holdings.map((h) => {
    const q = heldQuotes(h.symbol);
    return q?.status === 'ready' ? q.price : null;
  });
  const closesKey = heldCloses.join(',');
  const coverage = useMemo(
    () => (stakeMode === 'budget_cap' && budget
      ? dropsThatCover({ cap: budget.cap, spent: budget.spent, claimedPrice: price, drops: holdings.map((h, i) => ({ symbol: h.symbol, quantity: h.quantity, price: heldCloses[i] })) })
      : undefined),
    // The closes are read through closesKey (a string of them), so the rule is re-run exactly when one changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [stakeMode, budget, price, holdings, closesKey],
  );
  // Try again after a failed sale_fit: reopens the question and asks it again.
  const [fitTries, setFitTries] = useState(0);
  const over = budgetOver(price, budgetLeft);
  const excludedKey = excluded.join(',');
  const eligible = useMemo(
    () => {
      let fit = fitFrom(fitState);
      // Live: no budget_fit is asked. The open spot's answer is the price against the budget left (the sheet's own comparison), so a budget league
      // whose stock costs more than what is left reads "does not fit with no drop" and asks for a sale; the covering drops come from `coverage`.
      if (live && stakeMode === 'budget_cap' && !rosterFull && budgetLeft !== null && price !== null) {
        fit = { ...(fit ?? {}), budgetFits: { ...(fit?.budgetFits ?? {}), [OPEN_SPOT_KEY]: !over } };
      }
      const raw = eligibleSales({ mode: rows.mode, stakeMode, holdings, rosterFull, freedSlotOpen: freedSlotOpen === undefined ? false : freedSlotOpen, fit, coverage }, symbol);
      return excludeRefused(raw, new Set(excludedKey ? excludedKey.split(',') : []), stakeMode === 'budget_cap' ? 'cover' : 'room');
    },
    [rows.mode, stakeMode, holdings, rosterFull, freedSlotOpen, fitState, coverage, symbol, live, over, budgetLeft, price, excludedKey],
  );
  const options = eligible.kind === 'ready' ? eligible.options : [];
  // A holding with no live price cannot be sold now (live only: after the close such a stock is still offered, and the server decides).
  const noPriceKey = live ? holdings.filter((h) => noLivePrice(heldQuotes(h.symbol))).map((h) => h.symbol.toUpperCase()).join(',') : '';
  const noPriceSet = useMemo(() => new Set(noPriceKey ? noPriceKey.split(',') : []), [noPriceKey]);
  const [pickedKey, setPickedKey] = useState<string | null>(initialPick ? `sale:${initialPick.toUpperCase()}` : null);
  const chosen: ClaimFunding | null = options.find((o) => fundingKey(o) === pickedKey && !noPriceSet.has(o.symbol)) ?? (live ? firstPickable(options, noPriceSet) : defaultFunding(options));

  // sale_fit: tier and category leagues only, once, at this stock's last close. The same reply says whether a free slot fits (no drop needed).
  useEffect(() => {
    if (pending || !SERVER_FIT_LIVE || rows.mode !== 'gated') return;
    const body = fitBody(leagueId, { symbol, price, saleFit: true });
    if (!body) {
      setFitState((f) => foldFit(f, { kind: 'unknown' }, SALE_FIT_KEY));
      return;
    }
    let live = true;
    void fetchPreviewAnswer(body).then((a) => {
      if (live) setFitState((f) => foldFit(f, readFitReply(a), SALE_FIT_KEY));
    });
    return () => {
      live = false;
    };
  }, [leagueId, symbol, price, rows.mode, fitTries, pending]);

  // budget_fit: a budget league with a spot open asks whether the stock fits with no drop; a drop in view (picked, or the only one) is asked
  // about once, at last closes. Each question once; an answer that never comes is "unknown", never "fits".
  const quoteOf = heldQuotes;
  const asked = useRef(new Set<string>());
  const chosenKey = chosen ? fundingKey(chosen) : null;
  const chosenQuoteStatus = chosen ? quoteOf(chosen.symbol)?.status : undefined;
  const openSpotFits = fitState.budgetFits[OPEN_SPOT_KEY];
  useEffect(() => {
    if (pending || !SERVER_FIT_LIVE || stakeMode !== 'budget_cap' || live) return;
    for (const ask of budgetAsks({ rosterFull, openSpotFits, chosen, asked: asked.current })) {
      const quote = ask.sell ? quoteOf(ask.sell.symbol) : undefined;
      const sellPrice = quote?.status === 'ready' && typeof quote.price === 'number' && Number.isFinite(quote.price) && quote.price >= 0.01 ? quote.price : null;
      const body = fitBody(leagueId, { symbol, price, budgetFit: true, sell: ask.sell ? { symbol: ask.sell.symbol, price: sellPrice } : undefined });
      if (!body) {
        // The spot's question needs only the stock's price: without one it is unknown. A drop's waits for its quote.
        if (!ask.sell) {
          asked.current.add(ask.key);
          setFitState((f) => foldFit(f, { kind: 'unknown' }, ask.key));
        }
        continue;
      }
      asked.current.add(ask.key);
      void fetchPreviewAnswer(body).then((a) => setFitState((f) => foldFit(f, readFitReply(a), ask.key)));
    }
    // quoteOf is a fresh function each render; the values below are what the asks depend on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leagueId, symbol, price, stakeMode, rosterFull, openSpotFits, chosenKey, chosenQuoteStatus, pending, live]);

  // Waiting for the server's answer that decides whether a list is shown at all.
  const waiting =
    pending ||
    freedSlotOpen === undefined ||
    (SERVER_FIT_LIVE && rows.mode === 'gated' && !fitState.settled.includes(SALE_FIT_KEY)) ||
    // A budget league with a spot open waits for "does it fit with no drop?", slotted or not: the slot and the money are separate answers.
    (!live && SERVER_FIT_LIVE && (rows.mode === 'open' || rows.mode === 'gated') && stakeMode === 'budget_cap' && !rosterFull && !fitState.settled.includes(OPEN_SPOT_KEY));

  // A tier or category league whose sale_fit came back with no answer: words and Try again, never an empty, silent composer.
  const deadEnd = fitDeadEnd({ gated: SERVER_FIT_LIVE && rows.mode === 'gated', settled: fitState.settled, hasAnswer: eligible.kind !== 'unavailable', paced: fitState.paced });
  const retryFit = () => {
    setFitState(reopenSaleFit);
    setFitTries((n) => n + 1);
  };
  // A list rebuilt from a new preview (no_eligible_slot: the price moved the stock to another tier) asks sale_fit again: the old answer named
  // the old slots, so holdings that no longer free a fitting slot would stay pickable.
  useEffect(() => {
    if (refreshToken > 0 && SERVER_FIT_LIVE && rows.mode === 'gated') retryFit();
    // retryFit only sets state; the token is what asks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshToken]);

  const [sending, setSending] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const pendingCount = rows.claims.state.claims.length;
  const direct = eligible.kind === 'direct';
  // The drop in view (picked, or the lone one) has its own budget_fit question: Claim waits for it to settle (an unknown answer lets the claim go).
  const chosenQuote = chosen ? quoteOf(chosen.symbol) : undefined;
  const dropPending = dropFitPending({
    budgetLeague: stakeMode === 'budget_cap',
    serverFitLive: SERVER_FIT_LIVE && !live,
    rosterFull,
    openSpotFits,
    chosenKey,
    settled: fitState.settled,
    // The same test fitBody applies before it will send either price (a cent or more).
    claimedPriceUsable: typeof price === 'number' && Number.isFinite(price) && price >= 0.01,
    dropQuote: chosenQuote?.status === 'ready' ? (typeof chosenQuote.price === 'number' && Number.isFinite(chosenQuote.price) && chosenQuote.price >= 0.01 ? 'usable' : 'unusable') : 'unread',
  });
  // The sheet finished reading and has no usable price (a read that FAILED, not one still loading): Claim waits, and the sheet's own re-read is offered.
  const priceFailed = priceUnreadable({ budgetLeague: stakeMode === 'budget_cap', pending, price });
  const gate = composerGate(live ? 0 : pendingCount, { direct, chosen }, sending || waiting || dropPending || priceFailed);

  // Live: the answer says no sale is needed after all (a free slot fits, or a freed slot's cash is there): the plain buy takes over, once.
  const toldDirect = useRef(false);
  useEffect(() => {
    if (!live || waiting || eligible.kind !== 'direct' || toldDirect.current) return;
    toldDirect.current = true;
    onDirect?.();
  }, [live, waiting, eligible.kind, onDirect]);

  const submit = async () => {
    if (!gate.canSubmit) return;
    // Live: "Review" opens the confirm step with this stock picked. Nothing is sent, and nothing is sold, until the confirm step's button.
    if (live) {
      if (chosen) onReview?.(chosen.symbol);
      return;
    }
    setSending(true);
    setRefusal(null);
    // "No list" names no stock: the server pays from the open spot, the free slot or the oldest freed slot.
    const outcome = await rows.claims.place(symbol, direct ? null : sellSymbolOf(chosen));
    setSending(false);
    if (!outcome) return;
    // In: the row reads "Claimed · fills ...". A refusal with no line (already claimed) reads the same way.
    if (outcome.ok || outcome.line === null) onClose();
    else setRefusal(outcome.line);
  };

  // The rows on screen, and each one's worth. One column: one size, cents on all or none, 8 pt clear of the edge.
  const drawn = drawnDrops(eligible, holdings, symbol, waiting);
  const marked = live
    ? (drawn.find((o) => fundingKey(o) === pickedKey && !noPriceSet.has(o.symbol)) ?? firstPickable(drawn, noPriceSet))
    : (drawn.find((o) => fundingKey(o) === pickedKey) ?? defaultFunding(drawn));
  const worths = drawn.map((o) => holdingWorth(o.quantity, quoteOf(o.symbol)));
  const { fontScale } = useWindowDimensions();
  const [listWidth, setListWidth] = useState<number | null>(null);
  const fit = useAmountFit({
    variant: 'callout',
    weight: '800',
    maxScale: TEXT_MAX_SCALE,
    texts: worths.map((w) => w ?? AMOUNT_HOLD),
    room: listWidth === null ? null : listWidth - MARK - LEAD - space[4] * 3 - NAME_MIN * Math.min(fontScale, TEXT_MAX_SCALE),
  });
  const closeButton = (
    <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} hitSlop={4} style={styles.close} testID="claim-composer-close">
      <Icon name="close" size="body" tone="text2" />
    </Pressable>
  );

  // THE STATEMENT: whenever a list shows (or nothing can be sold) the top of the sheet is ONE alert row; the incoming stock's row and the plain line
  // under it are gone. When no sale is needed the claim sheet keeps the incoming stock's row and has no alert row.
  const nothingWhy = !waiting && eligible.kind === 'nothing' ? eligible.why : null;
  const nothingToSell = nothingWhy === 'cover' || nothingWhy === 'budget' || nothingWhy === 'room';
  const listShown = drawn.length > 0 || nothingToSell;
  const known = statementKnown({ waiting, budgetLeague: stakeMode === 'budget_cap', price, budgetLeft });
  // A sheet that finished reading with no usable price is a failed read, not "not known yet": the existing line says so.
  const sentences = priceFailed ? [COPY.cantPriceSymbol(symbol)] : !known ? [] : swapStatement({
    symbol,
    afterClose: !live,
    closedWhilePicked,
    nothing: nothingWhy,
    movedBack,
    movedRoom,
    budgetOver: stakeMode === 'budget_cap' && over,
    gatedNoFit: rows.mode === 'gated' && !rosterFull && stakeMode !== 'fixed_notional',
  });

  // "Too many tries" while the server is pacing the fit questions: the claim itself is never blocked by it.
  const panel = refusal ?? (gate.panel === 'five_pending' ? CLAIM_COPY.fivePending : (deadEnd?.line ?? (fundingUnknown ? COPY.cantReach : fitState.paced)));
  const footer = (
    <>
      {panel ? <WarnPanel text={panel} /> : null}
      {/* "Couldn't reach trading..." comes with Try again (plan point 13): the same claim, sent again. */}
      {refusal === COPY.cantReach ? <Button label={COPY.tryAgain} variant="secondary" fullWidth disabled={sending} onPress={() => void submit()} testID="claim-composer-retry" /> : null}
      {/* The fit question failed in a tier or category league: the same line, and Try again asks it again. */}
      {priceFailed && onRetryPrice ? <Button label={COPY.tryAgain} variant="secondary" fullWidth onPress={onRetryPrice} testID="claim-composer-price-retry" /> : null}
      {deadEnd && !refusal ? <Button label={COPY.tryAgain} variant="secondary" fullWidth onPress={retryFit} testID="claim-composer-fit-retry" /> : null}
      {/* Equal stakes: the preview that says what pays could not be read: the same line, and Try again reads it again. */}
      {fundingUnknown && !deadEnd && !refusal ? <Button label={COPY.tryAgain} variant="secondary" fullWidth onPress={retryPaying} testID="claim-composer-paying-retry" /> : null}
      {nothingToSell ? (
        // Nothing can be sold: the statement says why, and the one way on is another stock. No list and no greyed button.
        <Button label={COPY.pickAnotherStock} variant="primary" fullWidth onPress={onClose} testID="swap-pick-another" />
      ) : live ? (
        <Button label={COPY.review} variant="primary" fullWidth disabled={!gate.canSubmit} onPress={() => void submit()} testID="swap-review" />
      ) : (
        <Button label={CLAIM_COPY.claim} variant="claim" fullWidth disabled={!gate.canSubmit} status={sending ? 'loading' : 'idle'} onPress={() => void submit()} testID="claim-composer-submit" />
      )}
    </>
  );

  return (
    <SheetBody contentContainerStyle={styles.scrollContent} footerStyle={styles.footer} footer={footer}>
      <View style={styles.stack} onLayout={(e) => setListWidth(e.nativeEvent.layout.width)}>

        {/* A failed price read has its line even when there is no list to draw (an open spot): never a silent, disabled Claim. */}
        {listShown || priceFailed ? (
          <Statement sentences={sentences} onClose={onClose} />
        ) : (
          <Line
            mark="add"
            markTone={live ? 'buy' : 'claim'}
            lead={<TickerBadge symbol={symbol} />}
            title={symbol}
            sub={companyLine(companyName, symbol)}
            label={[symbol, companyLine(companyName, symbol)].filter(Boolean).join(', ')}
            action={closeButton}
            testID="claim-pickup"
          />
        )}

        {/* Equal stakes with a freed slot: the slot that pays, ticked. Information, not a choice: ONE row even with several (the oldest), its cash as recorded. */}
        {!waiting && eligible.kind === 'direct' && slotRead ? (
          <View style={styles.payGap}>
            <Line
              mark="pay"
              lead={<View style={[styles.lead, styles.dashed, { borderColor: colors.borderStrong }]}><Text variant="caption" tone="secondary" allowFontScaling={false} style={styles.leadText}>{slotRead.symbol}</Text></View>}
              title={CLAIM_COPY.freedSlot(slotRead.symbol)}
              sub={null}
              trailing={formatMoney(slotRead.amount)}
              label={`${CLAIM_COPY.freedSlot(slotRead.symbol)}, ${formatMoney(slotRead.amount)}`}
              testID="claim-paying-slot"
            />
          </View>
        ) : null}

        {drawn.map((o, i) => {
          const key = fundingKey(o);
          const selected = marked !== null && fundingKey(marked) === key;
          const worth = worths[i];
          const company = companyLine(names[o.symbol], o.symbol);
          const waits = noPriceSet.has(o.symbol.toUpperCase());
          return (
            <View key={key}>
              <Line
                mark={waits ? 'none' : selected ? 'drop' : 'other'}
                lead={<TickerBadge symbol={o.symbol} />}
                title={o.symbol}
                sub={waits ? COPY.sellingWaits : company}
                amount={{ text: worth === null ? null : fit.texts[i], fit }}
                label={waits ? `${o.symbol}, ${COPY.sellingWaits}` : dropSpoken(o.symbol, company, worth)}
                selected={selected}
                dim={waits}
                onPress={waits ? undefined : () => {
                  setPickedKey(key);
                  onPick?.(o.symbol);
                  setRefusal(null);
                }}
                testID={`claim-fund-${key}`}
              />
              {/* budget_fit says no on the drop picked: the words sit at that drop. */}
              {selected && o.fits === false ? <Cant text={CLAIM_COPY.dropWontCover(o.symbol, symbol)} /> : null}
            </View>
          );
        })}
      </View>
    </SheetBody>
  );
}

const styles = StyleSheet.create({
  scrollContent: { paddingHorizontal: space[6], paddingBottom: space[5] },
  stack: { gap: space[2] },
  footer: { gap: space[5], paddingHorizontal: space[6], paddingBottom: space[7] },
  // The x reaches into the sheet's padding, near the amounts' right edge, as on the board.
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', marginRight: -12 },
  dashed: { borderWidth: 2, borderStyle: 'dashed' },
  leadText: { fontWeight: '800', fontSize: 10.5 },
  payGap: { paddingTop: space[3] },
  lead: { width: LEAD, height: LEAD, borderRadius: LEAD / 2, alignItems: 'center', justifyContent: 'center' },
});

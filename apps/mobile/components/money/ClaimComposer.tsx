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
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';

import { Button } from '@/components/sp/Button';
import { Icon } from '@/components/sp/Icon';
import { SheetBody } from '@/components/sp/Sheet';
import { Text } from '@/components/sp/Text';
import { TickerBadge } from '@/components/sp/gn/TickerBadge';
import { useTheme } from '@/components/sp/ThemeProvider';
import { WarnPanel } from '@/components/sp/WarnPanel';
import { useAmountFit, type AmountFit } from '@/components/sp/useAmountFit';
import { space } from '@/constants/tokens';
import { CLAIM_COPY } from '@/lib/claims/copy';
import { dropsThatCover } from '@/lib/claims/coverage';
import { OPEN_SPOT_KEY, companyLine, composerGate, defaultFunding, drawnDrops, dropSpoken, eligibleSales, holdingWorth, fundingKey, readPaying, sellSymbolOf, type ClaimFunding, type PayingRead } from '@/lib/claims/composer';
import { SALE_FIT_KEY, SERVER_FIT_LIVE, budgetAsks, dropFitPending, emptyFit, fitDeadEnd, fitFrom, foldFit, readFitReply, reopenSaleFit, type FitState } from '@/lib/claims/claimFit';
import type { ClaimRows } from '@/lib/claims/useClaimRows';
import { formatMoney } from '@/components/sp/logic/money';
import { keepMoney } from '@/lib/game/keepDots';
import { COPY } from '@/lib/money/moneyCopy';
import { fetchPreview, fetchPreviewAnswer } from '@/lib/money/recordTrade';
import { fitBody, previewBody } from '@/lib/money/tradeBodies';
import { useSheetPrices } from '@/lib/stocks/useRowPrices';

/** The composer's text follows Dynamic Type to 1.6× (the sheet's ceiling). */
const TEXT_MAX_SCALE = 1.6;
/** The mark's disc and the row's lead disc (the ticker badge's own size is 40). */
const MARK = 24;
const LEAD = 40; // the ticker badge's own size
/** The room the ticker and company keep beside a drop's amount, at default text size. */
const NAME_MIN = 60;
/** Stands in for an amount still being read, unseen, so the row does not move when it lands. */
const AMOUNT_HOLD = '$000.00';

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
  /** The sheet's facts are still loading: the rows are drawn, nothing is asked of the server and Claim waits. */
  pending?: boolean;
  /** Closes without claiming, and after a claim that went in. */
  onClose: () => void;
}

export function ClaimComposer({ symbol, companyName, leagueId, stakeMode, holdings, names, rosterFull, budget, rows, price, pending = false, onClose }: ClaimComposerProps) {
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
  const heldQuotes = useSheetPrices(holdings.map((h) => h.symbol));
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
  const eligible = useMemo(
    () => eligibleSales({ mode: rows.mode, stakeMode, holdings, rosterFull, freedSlotOpen: freedSlotOpen === undefined ? false : freedSlotOpen, fit: fitFrom(fitState), coverage }, symbol),
    [rows.mode, stakeMode, holdings, rosterFull, freedSlotOpen, fitState, coverage, symbol],
  );
  const options = eligible.kind === 'ready' ? eligible.options : [];
  const [pickedKey, setPickedKey] = useState<string | null>(null);
  const chosen: ClaimFunding | null = options.find((o) => fundingKey(o) === pickedKey) ?? defaultFunding(options);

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
    if (pending || !SERVER_FIT_LIVE || stakeMode !== 'budget_cap') return;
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
  }, [leagueId, symbol, price, stakeMode, rosterFull, openSpotFits, chosenKey, chosenQuoteStatus, pending]);

  // Waiting for the server's answer that decides whether a list is shown at all.
  const waiting =
    pending ||
    freedSlotOpen === undefined ||
    (SERVER_FIT_LIVE && rows.mode === 'gated' && !fitState.settled.includes(SALE_FIT_KEY)) ||
    // A budget league with a spot open waits for "does it fit with no drop?", slotted or not: the slot and the money are separate answers.
    (SERVER_FIT_LIVE && (rows.mode === 'open' || rows.mode === 'gated') && stakeMode === 'budget_cap' && !rosterFull && !fitState.settled.includes(OPEN_SPOT_KEY));

  // A tier or category league whose sale_fit came back with no answer: words and Try again, never an empty, silent composer.
  const deadEnd = fitDeadEnd({ gated: SERVER_FIT_LIVE && rows.mode === 'gated', settled: fitState.settled, hasAnswer: eligible.kind !== 'unavailable', paced: fitState.paced });
  const retryFit = () => {
    setFitState(reopenSaleFit);
    setFitTries((n) => n + 1);
  };

  const [sending, setSending] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const pendingCount = rows.claims.state.claims.length;
  const direct = eligible.kind === 'direct';
  // The drop in view (picked, or the lone one) has its own budget_fit question: Claim waits for it to settle (an unknown answer lets the claim go).
  const chosenQuote = chosen ? quoteOf(chosen.symbol) : undefined;
  const dropPending = dropFitPending({
    budgetLeague: stakeMode === 'budget_cap',
    serverFitLive: SERVER_FIT_LIVE,
    rosterFull,
    openSpotFits,
    chosenKey,
    settled: fitState.settled,
    // The same test fitBody applies before it will send either price (a cent or more).
    claimedPriceUsable: typeof price === 'number' && Number.isFinite(price) && price >= 0.01,
    dropQuote: chosenQuote?.status === 'ready' ? (typeof chosenQuote.price === 'number' && Number.isFinite(chosenQuote.price) && chosenQuote.price >= 0.01 ? 'usable' : 'unusable') : 'unread',
  });
  const gate = composerGate(pendingCount, { direct, chosen }, sending || waiting || dropPending);

  const submit = async () => {
    if (!gate.canSubmit) return;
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

  // "Too many tries" while the server is pacing the fit questions: the claim itself is never blocked by it.
  const panel = refusal ?? (gate.panel === 'five_pending' ? CLAIM_COPY.fivePending : (deadEnd?.line ?? (fundingUnknown ? COPY.cantReach : fitState.paced)));
  const footer = (
    <>
      {panel ? <WarnPanel text={panel} /> : null}
      {/* "Couldn't reach trading..." comes with Try again (plan point 13): the same claim, sent again. */}
      {refusal === COPY.cantReach ? <Button label={COPY.tryAgain} variant="secondary" fullWidth disabled={sending} onPress={() => void submit()} testID="claim-composer-retry" /> : null}
      {/* The fit question failed in a tier or category league: the same line, and Try again asks it again. */}
      {deadEnd && !refusal ? <Button label={COPY.tryAgain} variant="secondary" fullWidth onPress={retryFit} testID="claim-composer-fit-retry" /> : null}
      {/* Equal stakes: the preview that says what pays could not be read: the same line, and Try again reads it again. */}
      {fundingUnknown && !deadEnd && !refusal ? <Button label={COPY.tryAgain} variant="secondary" fullWidth onPress={retryPaying} testID="claim-composer-paying-retry" /> : null}
      <Button label={CLAIM_COPY.claim} variant="claim" fullWidth disabled={!gate.canSubmit} status={sending ? 'loading' : 'idle'} onPress={() => void submit()} testID="claim-composer-submit" />
    </>
  );

  // The rows on screen, and each one's worth. One column: one size, cents on all or none, 8 pt clear of the edge.
  const drawn = drawnDrops(eligible, holdings, symbol, waiting);
  const marked = drawn.find((o) => fundingKey(o) === pickedKey) ?? defaultFunding(drawn);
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
  // The words, only where nothing works: the reason sits at the choice (red, with Claim greyed).
  const cant = waiting
    ? null
    : eligible.kind === 'nothing' && eligible.why === 'budget'
      ? COPY.costsMoreThanBudget(symbol)
      : eligible.kind === 'nothing' && eligible.why === 'cover'
        ? CLAIM_COPY.noDropCovers(symbol)
        : eligible.kind === 'nothing' && eligible.why === 'room'
          ? CLAIM_COPY.noDropMakesRoom(symbol)
          : null;

  return (
    <SheetBody contentContainerStyle={styles.scrollContent} footerStyle={styles.footer} footer={footer}>
      <View style={styles.stack} onLayout={(e) => setListWidth(e.nativeEvent.layout.width)}>

        <Line
          mark="add"
          lead={<TickerBadge symbol={symbol} />}
          title={symbol}
          sub={companyLine(companyName, symbol)}
          label={[symbol, companyLine(companyName, symbol)].filter(Boolean).join(', ')}
          action={closeButton}
          testID="claim-pickup"
        />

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

        {/* A spot is open but the stock does not fit the budget: why a drop is asked for, in plain ink (the live buy's own words). */}
        {!waiting && eligible.kind === 'ready' && eligible.note === 'costs_more' ? (
          <Text variant="callout" maxFontSizeMultiplier={TEXT_MAX_SCALE} style={styles.note} testID="claim-note">{COPY.costsMoreThanBudget(symbol)}</Text>
        ) : null}
        {drawn.map((o, i) => {
          const key = fundingKey(o);
          const selected = marked !== null && fundingKey(marked) === key;
          const worth = worths[i];
          const company = companyLine(names[o.symbol], o.symbol);
          return (
            <View key={key}>
              <Line
                mark={selected ? 'drop' : 'other'}
                lead={<TickerBadge symbol={o.symbol} />}
                title={o.symbol}
                sub={company}
                amount={{ text: worth === null ? null : fit.texts[i], fit }}
                label={dropSpoken(o.symbol, company, worth)}
                selected={selected}
                onPress={() => {
                  setPickedKey(key);
                  setRefusal(null);
                }}
                testID={`claim-fund-${key}`}
              />
              {/* budget_fit says no on the drop picked: the words sit at that drop. */}
              {selected && o.fits === false ? <Cant text={CLAIM_COPY.dropWontCover(o.symbol, symbol)} /> : null}
            </View>
          );
        })}
        {cant ? <Cant text={cant} /> : null}
      </View>
    </SheetBody>
  );
}

type MarkKind = 'add' | 'drop' | 'pay' | 'other';

/** One row: the mark (+ in the claim's colour, − in the loss fill for the drop picked, an empty circle for another drop), the disc, the symbol and the company. */
function Line({ mark, lead, title, sub, trailing, amount, action, label, selected, onPress, testID }: { mark: MarkKind; lead: React.ReactNode; title: string; sub: string | null; trailing?: string; amount?: { text: string | null; fit: AmountFit }; action?: React.ReactNode; label: string; selected?: boolean; onPress?: () => void; testID: string }) {
  const { colors } = useTheme();
  const body = (
    <>
      <Mark kind={mark} />
      {lead}
      <View style={styles.lineText}>
        <Text variant="callout" maxFontSizeMultiplier={TEXT_MAX_SCALE} style={styles.extraBold}>{title}</Text>
        {sub ? <Text variant="caption" tone="secondary" maxFontSizeMultiplier={TEXT_MAX_SCALE} numberOfLines={2}>{sub}</Text> : null}
      </View>
      {trailing ? <Text variant="callout" maxFontSizeMultiplier={TEXT_MAX_SCALE} style={styles.trailing}>{keepMoney(trailing)}</Text> : null}
      {/* The column's one fitted size; an amount still being read holds its width, unseen. */}
      {amount ? <Text variant="callout" {...amount.fit.textProps} style={[styles.trailing, amount.fit.textStyle, amount.text === null ? styles.unread : null]}>{amount.text ?? AMOUNT_HOLD}</Text> : null}
    </>
  );
  const style = [styles.line, { borderBottomColor: colors.border }];
  // A button on the row (the close x) stays its own element: inside an accessible group VoiceOver could not reach it.
  if (action) {
    return (
      <View style={style}>
        <View style={styles.lineBody} accessible accessibilityLabel={label} testID={testID}>{body}</View>
        {action}
      </View>
    );
  }
  if (!onPress) {
    return <View style={style} accessible accessibilityLabel={label} testID={testID}>{body}</View>;
  }
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected: !!selected }} accessibilityLabel={label} onPress={onPress} style={style} testID={testID}>
      {body}
    </Pressable>
  );
}

function Mark({ kind }: { kind: MarkKind }) {
  const { colors } = useTheme();
  if (kind === 'other') return <View style={[styles.mark, styles.ring, { borderColor: colors.borderStrong }]} />;
  // + in the claim's colour, − in the loss fill (the drop), a tick in the accent (the slot that pays).
  const fill = kind === 'add' ? colors.claim : kind === 'drop' ? colors.lossFill : colors.accent;
  const ink = kind === 'add' ? 'onClaim' : kind === 'drop' ? 'onYou' : 'onAccent';
  return (
    <View style={[styles.mark, { backgroundColor: fill }]}>
      <Icon name={kind === 'add' ? 'add' : kind === 'drop' ? 'remove' : 'check'} size="caption" tone={ink} />
    </View>
  );
}

/** A reason, in the loss colour, aligned under the row's text (the board's). */
function Cant({ text }: { text: string }) {
  const { colors } = useTheme();
  return <Text variant="callout" color={colors.loss} maxFontSizeMultiplier={TEXT_MAX_SCALE} accessibilityRole="alert" style={styles.cant}>{text}</Text>;
}

const styles = StyleSheet.create({
  scrollContent: { paddingHorizontal: space[6], paddingBottom: space[5] },
  stack: { gap: space[2] },
  footer: { gap: space[5], paddingHorizontal: space[6], paddingBottom: space[7] },
  // The x reaches into the sheet's padding, near the amounts' right edge, as on the board.
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', marginRight: -12 },
  lineBody: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: space[4] },
  unread: { opacity: 0 },
  line: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: space[4], paddingVertical: space[3], borderBottomWidth: StyleSheet.hairlineWidth },
  lineText: { flex: 1, minWidth: 0, gap: space[1] },
  mark: { width: MARK, height: MARK, borderRadius: MARK / 2, alignItems: 'center', justifyContent: 'center' },
  ring: { borderWidth: 2 },
  dashed: { borderWidth: 2, borderStyle: 'dashed' },
  leadText: { fontWeight: '800', fontSize: 10.5 },
  payGap: { paddingTop: space[3] },
  trailing: { fontWeight: '800', fontVariant: ['tabular-nums'] },
  lead: { width: LEAD, height: LEAD, borderRadius: LEAD / 2, alignItems: 'center', justifyContent: 'center' },
  // The one plain-ink line above a drop list (a spot is open but the stock does not fit): aligned with the row's text, not the can't-red.
  note: { fontWeight: '600', paddingVertical: space[3], paddingLeft: MARK + LEAD + space[4] * 2 },
  // Aligned with the row's text: the mark, the gap, the disc and the gap before it.
  cant: { fontWeight: '600', paddingVertical: space[3], paddingLeft: MARK + LEAD + space[4] * 2, borderBottomWidth: 0 },
  extraBold: { fontWeight: '800' },
});

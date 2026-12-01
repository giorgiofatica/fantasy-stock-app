/* eslint-disable @typescript-eslint/no-use-before-define -- RN styles-at-bottom idiom: `styles` is declared below and only referenced inside the render, which runs after module init, so there is no TDZ. See CLAUDE.md ("ESLint (mobile)"). */
/**
 * ClaimComposer: the claim, inside the stock sheet. REDRAWN 2026-12-01 on Giorgio's ruling ("far too many words": a fantasy manager knows
 * you drop one to pick up another; the app speaks up only where you CAN'T). Board #call-claims-app (design/claims-composer-1201):
 *
 *   the league and the close button
 *   the PICK-UP row: a "+" in the claim's colour, the disc, the symbol and the company
 *   the DROP choices: your own holdings. The one chosen carries a "−" in the loss colour, the others an empty circle, a tap picks another.
 *     "From your budget" (a budget league) is a choice too, TICKED when chosen. A freed slot (a per-slot league) reads "{symbol} slot":
 *     the ONE the server will use (the oldest open proceeds), never a list it cannot honour.
 *   "Claim"
 *
 * No title, no Buy / Price / Last close / PAID BY / As-of rows, no amounts, no "fills ..." on the button (that line lives on the claim in
 * Claims), and no "1 AMGN" anywhere. Words only where you cannot: at the choice, with Claim greyed. The ADD / DROP headers of board B sit
 * behind SHOW_ADD_DROP_TAGS (off, A, until he picks).
 *
 * WHAT CAN PAY comes from ONE function (lib/claims/composer.ts `eligibleSales`). Two claims may name the same drop: nothing here blocks it.
 * In a tier or category league it says "unavailable" (G1) and no "+" or Claim opens this screen there.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Button } from '@/components/sp/Button';
import { Icon } from '@/components/sp/Icon';
import { SheetBody } from '@/components/sp/Sheet';
import { Text } from '@/components/sp/Text';
import { TickerBadge } from '@/components/sp/gn/TickerBadge';
import { useTheme } from '@/components/sp/ThemeProvider';
import { WarnPanel } from '@/components/sp/WarnPanel';
import { space } from '@/constants/tokens';
import { Skeleton } from '@/components/Skeleton';
import { CLAIM_COPY, CLAIM_COPY_PENDING } from '@/lib/claims/copy';
import { SHOW_ADD_DROP_TAGS, composerGate, defaultFunding, eligibleSales, fundingKey, sellSymbolOf, type ClaimFunding } from '@/lib/claims/composer';
import { SERVER_FIT_LIVE, budgetAsks, emptyFit, fitFrom, foldFit, readFitReply, type FitState } from '@/lib/claims/claimFit';
import type { ClaimRows } from '@/lib/claims/useClaimRows';
import { cleanCompanyName } from '@/lib/money/cleanCompanyName';
import { COPY } from '@/lib/money/moneyCopy';
import { fetchPreview, fetchPreviewAnswer } from '@/lib/money/recordTrade';
import { fitBody, previewBody } from '@/lib/money/tradeBodies';
import { usablePrice } from '@/lib/game/queueRow';
import { useSheetPrices } from '@/lib/stocks/useRowPrices';

/** The composer's text follows Dynamic Type to 1.6× (the sheet's ceiling). */
const TEXT_MAX_SCALE = 1.6;
/** The mark's disc and the row's lead disc (the ticker badge's own size is 40). */
const MARK = 24;
const LEAD = 40;

export interface ClaimComposerProps {
  symbol: string;
  /** The company's name as the sheet knows it; the pick-up row's second line. */
  companyName: string | null;
  leagueId: string;
  leagueName: string;
  stakeMode: string | null | undefined;
  holdings: readonly { symbol: string; quantity: number }[];
  /** Company names by symbol (the league ledger's), for the drops' second line. */
  names: Readonly<Record<string, string>>;
  rosterFull: boolean;
  rows: ClaimRows;
  /** The stock's last close (the sheet's price): the fit questions are judged at it. Null: they are not asked. */
  price: number | null;
  /** Closes without claiming, and after a claim that went in. */
  onClose: () => void;
}

export function ClaimComposer({ symbol, companyName, leagueId, leagueName, stakeMode, holdings, names, rosterFull, rows, price, onClose }: ClaimComposerProps) {
  const { colors } = useTheme();
  // fixed_notional: the ONE freed slot the server will use, the oldest open proceeds (preview sources[0]). undefined = reading, null = none.
  const [freed, setFreed] = useState<string | null | undefined>(stakeMode === 'fixed_notional' ? undefined : null);
  useEffect(() => {
    if (stakeMode !== 'fixed_notional') return;
    let live = true;
    void fetchPreview(previewBody(leagueId)).then((p) => {
      if (live) setFreed(p && p.stakeMode === 'fixed_notional' ? (p.sources[0]?.symbol ?? null) : null);
    });
    return () => {
      live = false;
    };
  }, [leagueId, stakeMode]);

  // The server's answers (sale_fit, budget_fit), judged at the last close and never a guarantee. Not asked until SERVER_FIT_LIVE.
  const [fitState, setFitState] = useState<FitState>(emptyFit);
  const eligible = useMemo(
    () => eligibleSales({ mode: rows.mode, stakeMode, holdings, rosterFull, freedSlot: freed ?? null, fit: fitFrom(fitState) }, symbol),
    [rows.mode, stakeMode, holdings, rosterFull, freed, fitState, symbol],
  );
  const options = eligible.kind === 'ready' ? eligible.options : [];
  const [pickedKey, setPickedKey] = useState<string | null>(null);
  const chosen: ClaimFunding | null = options.find((o) => fundingKey(o) === pickedKey) ?? defaultFunding(options);

  // sale_fit: tier and category leagues only, once, at this stock's last close.
  useEffect(() => {
    if (!SERVER_FIT_LIVE || rows.mode !== 'gated') return;
    const body = fitBody(leagueId, { symbol, price, saleFit: true });
    if (!body) return;
    let live = true;
    void fetchPreviewAnswer(body).then((a) => {
      if (live) setFitState((f) => foldFit(f, readFitReply(a), null));
    });
    return () => {
      live = false;
    };
  }, [leagueId, symbol, price, rows.mode]);

  // budget_fit: a budget league asks about the budget, and about the drop that is chosen (each once), each at last closes.
  const quoteOf = useSheetPrices(SERVER_FIT_LIVE && stakeMode === 'budget_cap' ? holdings.map((h) => h.symbol) : []);
  const asked = useRef(new Set<string>());
  const chosenKey = chosen ? fundingKey(chosen) : null;
  useEffect(() => {
    if (!SERVER_FIT_LIVE || stakeMode !== 'budget_cap') return;
    for (const c of budgetAsks(chosen, asked.current)) {
      const quote = c.kind === 'sale' ? quoteOf(c.symbol) : undefined;
      const sellPrice = quote?.status === 'ready' && usablePrice(quote.price) ? quote.price : null;
      const body = fitBody(leagueId, { symbol, price, budgetFit: true, sell: c.kind === 'sale' ? { symbol: c.symbol, price: sellPrice } : undefined });
      // No usable price yet (the drop's quote is still loading): ask again when it lands.
      if (!body) continue;
      const key = fundingKey(c);
      asked.current.add(key);
      void fetchPreviewAnswer(body).then((a) => setFitState((f) => foldFit(f, readFitReply(a), key)));
    }
    // quoteOf is a fresh function each render; the keys below are what the asks depend on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leagueId, symbol, price, stakeMode, chosenKey, quoteOf(chosen?.kind === 'sale' ? chosen.symbol : '')?.status]);

  const [sending, setSending] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const pendingCount = rows.claims.state.claims.length;
  const gate = composerGate(pendingCount, chosen, sending || freed === undefined);

  const submit = async () => {
    if (!chosen || !gate.canSubmit) return;
    setSending(true);
    setRefusal(null);
    const outcome = await rows.claims.place(symbol, sellSymbolOf(chosen));
    setSending(false);
    if (!outcome) return;
    // In: the row reads "Claimed · fills ...". A refusal with no line (already claimed) reads the same way.
    if (outcome.ok || outcome.line === null) onClose();
    else setRefusal(outcome.line);
  };

  // "Too many tries" while the server is pacing the fit questions: the claim itself is never blocked by it.
  const panel = refusal ?? (gate.panel === 'five_pending' ? CLAIM_COPY.fivePending : fitState.paced);
  const footer = (
    <>
      {panel ? <WarnPanel text={panel} /> : null}
      {/* "Couldn't reach trading..." comes with Try again (plan point 13): the same claim, sent again. */}
      {refusal === COPY.cantReach ? <Button label={COPY.tryAgain} variant="secondary" fullWidth disabled={sending} onPress={() => void submit()} testID="claim-composer-retry" /> : null}
      <Button label={CLAIM_COPY.claim} variant="claim" fullWidth disabled={!gate.canSubmit} status={sending ? 'loading' : 'idle'} onPress={() => void submit()} testID="claim-composer-submit" />
    </>
  );

  const nameOf = (sym: string) => cleanCompanyName(names[sym]) || null;
  // The words, where you cannot: the reason sits at the choice.
  const cant =
    eligible.kind === 'nothing' && eligible.why === 'budget'
      ? COPY.costsMoreThanBudget(symbol)
      : eligible.kind === 'nothing' && eligible.why === 'room'
        ? CLAIM_COPY_PENDING.g2NoRoom(symbol)
        : null;

  return (
    <SheetBody contentContainerStyle={styles.scrollContent} footerStyle={styles.footer} footer={footer}>
      <View style={styles.stack}>
        <View style={styles.top}>
          <Text variant="callout" maxFontSizeMultiplier={TEXT_MAX_SCALE} tone="secondary" style={styles.league} numberOfLines={1}>{leagueName}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} hitSlop={4} style={styles.close} testID="claim-composer-close">
            <Icon name="close" size="body" tone="text2" />
          </Pressable>
        </View>

        {SHOW_ADD_DROP_TAGS ? <Tag text={CLAIM_COPY_PENDING.bAdd} /> : null}
        <Line
          mark="add"
          lead={<TickerBadge symbol={symbol} />}
          title={symbol}
          sub={cleanCompanyName(companyName) || null}
          label={`${symbol}${companyName ? `, ${cleanCompanyName(companyName)}` : ''}`}
          testID="claim-pickup"
        />

        {SHOW_ADD_DROP_TAGS ? <Tag text={CLAIM_COPY_PENDING.bDrop} /> : null}
        {freed === undefined ? (
          <View accessible accessibilityLabel="Loading" accessibilityState={{ busy: true }}>
            <Skeleton height={56} borderRadius={12} />
          </View>
        ) : eligible.kind === 'ready' ? (
          options.map((o) => {
            const key = fundingKey(o);
            const selected = chosen !== null && fundingKey(chosen) === key;
            const title = o.kind === 'budget' ? CLAIM_COPY.fromBudget : o.kind === 'freed' ? CLAIM_COPY.freedSlot(o.symbol) : o.symbol;
            const lead =
              o.kind === 'budget' ? (
                <View style={[styles.lead, { backgroundColor: colors.inset }]}>
                  <Icon name="wallet" size="body" tone="text" />
                </View>
              ) : o.kind === 'freed' ? (
                <View style={[styles.lead, styles.dashed, { borderColor: colors.borderStrong }]}>
                  <Text variant="caption" tone="secondary" allowFontScaling={false} style={styles.leadText}>{o.symbol}</Text>
                </View>
              ) : (
                <TickerBadge symbol={o.symbol} />
              );
            return (
              <View key={key}>
                <Line
                  mark={selected ? (o.kind === 'budget' ? 'pay' : 'drop') : 'other'}
                  lead={lead}
                  title={title}
                  sub={o.kind === 'sale' ? nameOf(o.symbol) : null}
                  label={title}
                  selected={selected}
                  onPress={() => {
                    setPickedKey(key);
                    setRefusal(null);
                  }}
                  testID={`claim-fund-${key}`}
                />
                {/* budget_fit says no on the drop chosen: the words sit at that drop. */}
                {selected && o.fits === false ? <Cant text={COPY.overBudget} /> : null}
              </View>
            );
          })
        ) : null}
        {cant ? <Cant text={cant} /> : null}
      </View>
    </SheetBody>
  );
}

type MarkKind = 'add' | 'drop' | 'pay' | 'other';

/** One row: the mark (+ in the claim's colour, − in the loss colour, a tick for the budget, an empty circle for another drop), the disc, the symbol and the company. */
function Line({ mark, lead, title, sub, label, selected, onPress, testID }: { mark: MarkKind; lead: React.ReactNode; title: string; sub: string | null; label: string; selected?: boolean; onPress?: () => void; testID: string }) {
  const { colors } = useTheme();
  const body = (
    <>
      <Mark kind={mark} />
      {lead}
      <View style={styles.lineText}>
        <Text variant="callout" maxFontSizeMultiplier={TEXT_MAX_SCALE} style={styles.extraBold}>{title}</Text>
        {sub ? <Text variant="caption" tone="secondary" maxFontSizeMultiplier={TEXT_MAX_SCALE} numberOfLines={2}>{sub}</Text> : null}
      </View>
    </>
  );
  const style = [styles.line, { borderBottomColor: colors.border }];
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
  const fill = kind === 'add' ? colors.claim : kind === 'drop' ? colors.lossFill : colors.accent;
  const ink = kind === 'add' ? 'onClaim' : kind === 'drop' ? 'onYou' : 'onAccent';
  return (
    <View style={[styles.mark, { backgroundColor: fill }]}>
      <Icon name={kind === 'add' ? 'add' : kind === 'drop' ? 'remove' : 'check'} size="caption" tone={ink} />
    </View>
  );
}

function Tag({ text }: { text: string }) {
  return <Text variant="caption" tone="secondary" maxFontSizeMultiplier={TEXT_MAX_SCALE} accessibilityRole="header" style={styles.tag}>{text}</Text>;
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
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space[4], paddingBottom: space[3] },
  league: { flex: 1 },
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  line: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: space[4], paddingVertical: space[3], borderBottomWidth: StyleSheet.hairlineWidth },
  lineText: { flex: 1, minWidth: 0, gap: space[1] },
  mark: { width: MARK, height: MARK, borderRadius: MARK / 2, alignItems: 'center', justifyContent: 'center' },
  ring: { borderWidth: 2 },
  lead: { width: LEAD, height: LEAD, borderRadius: LEAD / 2, alignItems: 'center', justifyContent: 'center' },
  dashed: { borderWidth: 2, borderStyle: 'dashed' },
  leadText: { fontWeight: '800', fontSize: 10.5 },
  tag: { fontWeight: '800', letterSpacing: 1, paddingTop: space[3] },
  // Aligned with the row's text: the mark, the gap, the disc and the gap before it.
  cant: { fontWeight: '600', paddingVertical: space[3], paddingLeft: MARK + LEAD + space[4] * 2, borderBottomWidth: 0 },
  extraBold: { fontWeight: '800' },
});

/**
 * Hermetic tests for lib/money/stockSheetModel.ts: the stock sheet's decisions
 * (3e). Run with: cd apps/mobile/tests-deno && deno test .
 *
 * Pinned rules:
 *   - held → Sell is selected, and the sell summary is "Sell all X sh ≈ $Y".
 *   - free and open → Buy is selected and enabled.
 *   - owned by another manager → Buy disabled with "Owned by {name}".
 *   - market closed → both actions disabled, with the open time.
 *   - unknown price → the action is disabled, never a $0 figure.
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { stockSheetModel, type StockSheetInput } from '../lib/money/stockSheetModel.ts';

const BASE: StockSheetInput = {
  symbol: 'NVDA',
  companyName: 'NVIDIA Corporation - Common Stock',
  price: 318.37,
  prevClose: 306.68,
  held: null,
  owner: null,
  draft: null,
  gate: { open: true },
  leagueName: 'Stock Scudetto',
  lastCloseLabel: "Friday's close",
};

Deno.test('held: Sell is pre-selected and the sell summary is the whole position', () => {
  const m = stockSheetModel({
    ...BASE,
    held: { quantity: 6.8942 },
    owner: { kind: 'me' },
    draft: { round: 1, inRoundPick: 2 },
  });
  assertEquals(m.selected, 'sell');
  assertEquals(m.sell.enabled, true);
  assertEquals(m.sell.summary, 'Sell all 6.8942 sh ≈ $2,194.91');
  assertEquals(m.ownershipLine, 'Drafted by you · Round 1, pick 2');
});

Deno.test('free and open: Buy is selected and enabled, with no owner line', () => {
  const m = stockSheetModel({ ...BASE, owner: null });
  assertEquals(m.selected, 'buy');
  assertEquals(m.buy, { enabled: true, reason: null, blockedBy: null });
  assertEquals(m.ownershipLine, 'No one in Stock Scudetto owns NVDA');
});

Deno.test('owned by another manager: Buy disabled with the owner named, blockedBy owned', () => {
  const m = stockSheetModel({ ...BASE, owner: { kind: 'other', name: 'Paolo M.', isBot: false } });
  assertEquals(m.buy.enabled, false);
  assertEquals(m.buy.reason, 'Owned by Paolo M.');
  assertEquals(m.buy.blockedBy, 'owned');
  assertEquals(m.ownershipLine, 'Owned by Paolo M.');
});

Deno.test('blockedBy names the first failing rule: closed beats owned, price beats held', () => {
  const closedAndOwned = stockSheetModel({ ...BASE, owner: { kind: 'other', name: 'X', isBot: false }, gate: { open: false, opensLabel: null } });
  assertEquals(closedAndOwned.buy.blockedBy, 'closed');
  const unpricedAndHeld = stockSheetModel({ ...BASE, price: null, held: { quantity: 1 } });
  assertEquals(unpricedAndHeld.buy.blockedBy, 'price');
});

Deno.test('owned by a bot: the badge is carried so the sheet can show it', () => {
  const m = stockSheetModel({ ...BASE, owner: { kind: 'other', name: 'Bot Rico', isBot: true } });
  assertEquals(m.ownerBadge, 'Bot');
});

Deno.test('market closed: both actions disabled, with the opening time, and the sheet still informs', () => {
  const m = stockSheetModel({ ...BASE, held: { quantity: 2 }, owner: { kind: 'me' }, gate: { open: false, opensLabel: 'Mon 9:30 AM ET' } });
  assertEquals(m.buy.enabled, false);
  assertEquals(m.sell.enabled, false);
  assertEquals(m.buy.reason, "Market's closed. Opens Mon 9:30 AM ET.");
  assertEquals(m.sell.reason, "Market's closed. Opens Mon 9:30 AM ET.");
  assertEquals(m.marketNote, "Prices show Friday's close.");
});

Deno.test('market closed with no known next open: the unavailable line, never a guessed time', () => {
  const m = stockSheetModel({ ...BASE, gate: { open: false, opensLabel: null } });
  assertEquals(m.buy.reason, 'Trading hours unavailable. Try again shortly.');
});

Deno.test('market open: no market note', () => {
  assertEquals(stockSheetModel(BASE).marketNote, null);
});

Deno.test('unknown price: the action is disabled, the sell summary is not invented', () => {
  const m = stockSheetModel({ ...BASE, price: null, held: { quantity: 3 }, owner: { kind: 'me' } });
  assertEquals(m.sell.enabled, false);
  assertEquals(m.sell.summary, null);
  assertEquals(m.sell.reason, "We can't price this stock right now. Try again shortly.");
});

Deno.test('held without a draft row (bought later): "Held by you", flagged copy', () => {
  const m = stockSheetModel({ ...BASE, held: { quantity: 1 }, owner: { kind: 'me' }, draft: null });
  assertEquals(m.ownershipLine, 'Held by you');
});

Deno.test('today change: per-share move and percent; null without a prior close', () => {
  const today = stockSheetModel(BASE).todayChange;
  assertEquals(today?.perShare.toFixed(2), '11.69');
  assertEquals(today?.pct.toFixed(2), '3.81');
  assertEquals(stockSheetModel({ ...BASE, prevClose: null }).todayChange, null);
});

// ── W4 defect (a): the buy review could offer a buy the server refused as over_budget ──
// record-trade's preview `would_fill` ignores the budget (commit.ts slotPreview: "minus the
// budget/roster checks (the client shows those itself)"), so the CLIENT must refuse first.

Deno.test('budget: a share that costs more than the budget left is refused BEFORE the review', () => {
  const m = stockSheetModel({ ...BASE, budgetLeft: 318.36 });
  assertEquals(m.buy, { enabled: false, reason: 'NVDA costs more than your remaining budget.', blockedBy: 'budget' });
});

Deno.test('budget: exactly the budget left is a legal buy (the server refuses only spent + price > cap)', () => {
  assertEquals(stockSheetModel({ ...BASE, budgetLeft: 318.37 }).buy.enabled, true);
  assertEquals(stockSheetModel({ ...BASE, budgetLeft: 5000 }).buy.enabled, true);
});

Deno.test('budget: a $0 cap (NULL budget_amount, defect d) refuses every buy; no budget (other modes) refuses none', () => {
  assertEquals(stockSheetModel({ ...BASE, budgetLeft: 0 }).buy.blockedBy, 'budget');
  assertEquals(stockSheetModel({ ...BASE, budgetLeft: -12.5 }).buy.blockedBy, 'budget');
  assertEquals(stockSheetModel({ ...BASE, budgetLeft: null }).buy.enabled, true);
});

Deno.test('budget: an earlier rule still names the block (owned beats budget; unpriced never compares)', () => {
  assertEquals(stockSheetModel({ ...BASE, budgetLeft: 1, owner: { kind: 'other', name: 'Paolo M.', isBot: false } }).buy.blockedBy, 'owned');
  assertEquals(stockSheetModel({ ...BASE, budgetLeft: 1, price: null }).buy.blockedBy, 'price');
});

Deno.test('roster full: Buy disabled with the roster reason, ahead of the budget', () => {
  const m = stockSheetModel({ ...BASE, rosterFull: true, budgetLeft: 1 });
  assertEquals(m.buy, { enabled: false, reason: 'Your roster is full. Sell a holding first.', blockedBy: 'full' });
});

// W4 DL gate: one string per state — the sheet speaks the player card's words.
Deno.test('closed: the card\'s note, word for word (one string for the closed state)', () => {
  const m = stockSheetModel({ ...BASE, held: { quantity: 1 }, gate: { open: false, opensLabel: 'Fri 9:30 AM ET' } });
  assertEquals(m.sell.reason, "Market's closed. Opens Fri 9:30 AM ET.");
});

Deno.test('held: the acquisition is the card\'s line when known, the round/pick line only as a fallback', () => {
  const card = 'Drafted 2nd overall · Aug 31 · $290.10';
  const m = stockSheetModel({ ...BASE, held: { quantity: 1 }, owner: { kind: 'me' }, draft: { round: 1, inRoundPick: 2 }, acquisition: card });
  assertEquals(m.ownershipLine, card);
  const fallback = stockSheetModel({ ...BASE, held: { quantity: 1 }, owner: { kind: 'me' }, draft: { round: 1, inRoundPick: 2 } });
  assertEquals(fallback.ownershipLine, 'Drafted by you · Round 1, pick 2');
});

import { companyLine } from '../lib/money/stockSheetModel.ts';

Deno.test('the header never repeats the ticker as its company line', () => {
  assertEquals(companyLine('AMD', 'AMD'), '');
  assertEquals(companyLine(null, 'AMD'), '');
  assertEquals(companyLine('Advanced Micro Devices', 'AMD'), 'Advanced Micro Devices');
});

// ── a season that is over is closed to buying and selling (Giorgio, 2026-11-18) ────────────

Deno.test('season over: Buy and Sell are not enabled and the controls are ABSENT: no reason line, no market note', () => {
  const free = stockSheetModel({ ...BASE, gate: { open: false, opensLabel: null, seasonOver: true } });
  assertEquals(free.buy.enabled, false);
  assertEquals(free.buy.reason, null, 'no "Trading is closed right now." line');
  assertEquals(free.controlsShown, false);
  // No "prices show Friday's close" note: a season that is over says nothing about the market's hours.
  assertEquals(free.marketNote, null);
  const held = stockSheetModel({ ...BASE, held: { quantity: 2 }, gate: { open: false, opensLabel: null, seasonOver: true } });
  assertEquals(held.sell.enabled, false);
  assertEquals(held.sell.reason, null);
  assertEquals(held.sell.summary, null, 'no sell summary either');
  assertEquals(held.controlsShown, false);
  // The ownership line stays ("No one in {league} owns {X}").
  assertEquals(free.ownershipLine.includes('owns'), true);
});

// ── before the draft: Review is disabled BEFORE the tap, with the existing line (DL gate P1, 2026-11-19) ────────────

Deno.test('pre-draft: Buy is disabled with "Trading opens after the draft." even with the market OPEN; the controls stay drawn', () => {
  const m = stockSheetModel({ ...BASE, gate: { open: true, preDraft: true } });
  assertEquals(m.buy.enabled, false);
  assertEquals(m.buy.reason, 'Trading opens after the draft.');
  assertEquals(m.buy.blockedBy, 'closed');
  assertEquals(m.controlsShown, true, 'the look of "Trading is closed right now.": a disabled button with its line under it');
  assertEquals(m.marketNote, null, 'no "Prices show Friday\'s close" note beside the draft line');
});

Deno.test('pre-draft beats a closed market\'s open time (the draft is the reason), and a held stock\'s Sell says the same', () => {
  const closed = stockSheetModel({ ...BASE, gate: { open: false, opensLabel: 'Mon 9:30 AM ET', preDraft: true }, lastCloseLabel: "Friday's close" });
  assertEquals(closed.buy.reason, 'Trading opens after the draft.');
  assertEquals(closed.marketNote, null);
  const held = stockSheetModel({ ...BASE, held: { quantity: 2 }, gate: { open: true, preDraft: true } });
  assertEquals(held.sell.enabled, false);
  assertEquals(held.sell.reason, 'Trading opens after the draft.');
});

Deno.test('a finished season wins over pre-draft (no control, no line); a drafted league is unchanged', () => {
  const over = stockSheetModel({ ...BASE, gate: { open: false, seasonOver: true, preDraft: true } });
  assertEquals(over.controlsShown, false);
  assertEquals(over.buy.reason, null);
  assertEquals(stockSheetModel({ ...BASE, gate: { open: true, preDraft: false } }).buy.enabled, true);
  assertEquals(stockSheetModel({ ...BASE, gate: { open: true } }).buy.enabled, true);
});

Deno.test('the sheet body derives preDraft from the app\'s phase check (pre_draft / drafting), never with no league', () => {
  const s = Deno.readTextFileSync(new URL('../components/money/StockSheetBody.tsx', import.meta.url));
  if (!s.includes('const seasonPhase = activeLeague ? getSeasonPhase(activeLeague, seasonNow, marketCalendar) : null;')) throw new Error('phase check');
  if (!s.includes("const preDraft = seasonPhase === 'pre_draft' || seasonPhase === 'drafting';")) throw new Error('pre_draft / drafting');
  if (!s.includes('gate: { open: gate.open, opensLabel, seasonOver, preDraft },')) throw new Error('the model is told');
  if (!s.includes('disabled={!(canReview && gate.open)}')) throw new Error('Review stays disabled by the model');
});

Deno.test('a live league draws its controls', () => {
  assertEquals(stockSheetModel({ ...BASE, gate: { open: true } }).controlsShown, true);
  assertEquals(stockSheetModel({ ...BASE, gate: { open: false, opensLabel: 'Mon 9:30 AM ET' } }).controlsShown, true);
});

Deno.test('season over beats an open-market gate: the flag, not the hours, closes it', () => {
  const m = stockSheetModel({ ...BASE, gate: { open: false, seasonOver: true, opensLabel: 'Mon 9:30 AM ET' } });
  assertEquals(m.buy.reason, null, 'not "Market\'s closed. Opens Mon 9:30 AM ET." and no line at all');
  assertEquals(m.controlsShown, false);
});

Deno.test('a live league is unchanged: open enables Buy, a closed market keeps its open time', () => {
  assertEquals(stockSheetModel({ ...BASE, gate: { open: true } }).buy.enabled, true);
  const closed = stockSheetModel({ ...BASE, gate: { open: false, opensLabel: 'Mon 9:30 AM ET' } });
  assertEquals(closed.buy.reason, "Market's closed. Opens Mon 9:30 AM ET.");
  assertEquals(closed.marketNote, "Prices show Friday's close.");
});

Deno.test('the sheet body feeds the model the one predicate (isSeasonOver), never its own season_status check', () => {
  const s = Deno.readTextFileSync(new URL('../components/money/StockSheetBody.tsx', import.meta.url));
  if (!s.includes('const seasonOver = isSeasonOver(activeLeague, seasonNow, marketCalendar);')) throw new Error('isSeasonOver is the predicate');
  if (!s.includes('const gate = seasonOver ? SEASON_OVER_GATE : decideTradeGate(now, market);')) throw new Error('a finished season is a closed gate');
  if (!s.includes('gate: { open: gate.open, opensLabel, seasonOver, preDraft },')) throw new Error('the model is told');
  if (/season_status ===/.test(s)) throw new Error('no season_status check');
  // The controls are ABSENT in a finished season: the segment, the pinned action and the warn panel all key on controlsShown.
  for (const t of ['{held && model.controlsShown ? (', '{model.controlsShown && !(claimOffered && selected === \'buy\') ? (\n      <View style={styles.actionWrap}>', '{model.controlsShown && claimOffered && selected === \'buy\' ? (', '{model.controlsShown && warnBlock ?']) {
    if (!s.includes(t)) throw new Error(`controlsShown gate missing: ${t}`);
  }
});

// ── a stock that is not in this league's list: the buy is named BEFORE the review (the Watching row's "Not in this league's list"; DL ruling, 2026-11-23) ──
import { notDraftableHere } from '../lib/money/draftable.ts';
import { COPY } from '../lib/money/moneyCopy.ts';
import { normalizeOpenOptions, shouldStartReview } from '../lib/money/stockSheetApi.ts';
import { SOURCES as SHEET_SOURCES } from './sourceManifest.generated.ts';

Deno.test('not_draftable: the buy is blocked before the review, with the server\'s own refusal words, and the sheet is otherwise unchanged', () => {
  const m = stockSheetModel({ ...BASE, notDraftable: true });
  assertEquals(m.buy, { enabled: false, reason: "NVDA isn't in this league's list of stocks.", blockedBy: 'not_draftable' });
  assertEquals(m.buy.reason, COPY.notDraftableSymbol('NVDA'));
  assertEquals(m.controlsShown, true); // the button is drawn (disabled), not removed
  assertEquals(m.todayChange, stockSheetModel(BASE).todayChange); // price and change stay
  assertEquals(stockSheetModel({ ...BASE, notDraftable: false }).buy.blockedBy, null);
});

Deno.test('not_draftable: it holds while the market is closed or the price is missing (the panel shows; Claim will sit under it), and yields to who holds it', () => {
  const closed = stockSheetModel({ ...BASE, notDraftable: true, gate: { open: false, opensLabel: 'Mon 9:30 AM ET' } });
  assertEquals(closed.buy.blockedBy, 'not_draftable');
  assertEquals(stockSheetModel({ ...BASE, notDraftable: true, price: null }).buy.blockedBy, 'not_draftable');
  assertEquals(stockSheetModel({ ...BASE, notDraftable: true, owner: { kind: 'other', name: 'Paolo M.', isBot: false } }).buy.blockedBy, 'owned');
  assertEquals(stockSheetModel({ ...BASE, notDraftable: true, held: { quantity: 2 } }).buy.blockedBy, 'held');
  // a finished season draws no control at all, as ever
  assertEquals(stockSheetModel({ ...BASE, notDraftable: true, gate: { open: true, seasonOver: true } }).controlsShown, false);
});

Deno.test('not_draftable: one shared test (is_draftable false AND allow_undraftable false); a full-universe league is never blocked', () => {
  assertEquals(notDraftableHere(false, false), true);
  assertEquals(notDraftableHere(false, true), false); // allow_undraftable true: not blocked
  assertEquals(notDraftableHere(true, false), false);
  // the Watching row opens the sheet with THAT function's verdict, and nothing copies the test
  const watching = SHEET_SOURCES['components/stocks/WatchingList.tsx'];
  assert(/notDraftable: notDraftableHere\(r\.isDraftable, allowUndraftable\)/.test(watching));
  for (const [path, src] of Object.entries(SHEET_SOURCES)) {
    if (path === 'lib/money/draftable.ts') continue;
    assert(!/!isDraftable && !allowUndraftable|!input\.isDraftable && !input\.allowUndraftable/.test(src), `${path} copies the not-draftable test`);
  }
});

Deno.test('not_draftable: the sheet shows the refusal panel above a DISABLED Review buy (the E-3 pattern), through the opener\'s option', () => {
  const body = SHEET_SOURCES['components/money/StockSheetBody.tsx'];
  assert(/model\.buy\.blockedBy === 'not_draftable'\)/.test(body), 'the panel condition includes not_draftable');
  assert(/<WarnPanel text=\{keepMoney\(warnBlock\)\} \/>/.test(body));
  assert(/disabled=\{!\(canReview && gate\.open\)\}/.test(body), 'Review buy is disabled when the model blocks it');
  assert(/stockSheetModel\(\{\s*symbol,\s*notDraftable,/.test(body));
  assert(/notDraftable=\{current\.notDraftable\}/.test(SHEET_SOURCES['components/money/MoneyHost.tsx']));
  assertEquals(normalizeOpenOptions({ notDraftable: true }).notDraftable, true);
  assertEquals(normalizeOpenOptions('stocks-row').notDraftable, false);
  assertEquals(normalizeOpenOptions(null).notDraftable, false);
  // an untradable stock never starts a review by itself (the buy is not enabled)
  assertEquals(shouldStartReview('buy', true, stockSheetModel({ ...BASE, notDraftable: true }).buy.enabled, true), false);
});

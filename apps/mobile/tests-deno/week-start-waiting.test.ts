/**
 * A stock held at the week's OPEN with no week-start row yet (price spec section 7, 2026-12-21: off
 * `regular`, snapshot-week-start writes each stock's row when its price arrives). Giorgio's rulings
 * (docs/PRODUCT_RULES.md, Prices): "A missing number never shows as zero" (2026-11-18); on Matchup "row has
 * the dash but up top accounts for total without that stock" (2026-11-19), the leads worked out from those
 * totals. The Planner's condition 3: a stock held at the open and sold before its starting price exists
 * follows the same rule. The Planner's ruling of 2026-12-21: the price notice is NOT raised for a waiting
 * stock (it can have a live price); it names only stocks with no live price, a waiting one included when it
 * has none. Every stock waiting: both totals $0.00, every row "–", no notice.
 *
 * Planted breaks this file must catch (each named where it is caught):
 *   M1  the waiting stock counted at $0.00 (a 0 where "–" belongs)
 *   M2  the waiting stock dropped from the roster (its slot lost)
 *   M3  the total including a stand-in price (a buy after selling it, priced from its purchase, as the week)
 *   M4  a sale of a waiting stock counted in the total
 *   W1  a waiting stock fed to the price notice
 *   W2  the waiting list dropped (the waiting stocks back to no row at all)
 *
 *   cd apps/mobile/tests-deno && deno test .
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { heldAtOpen, ledgerSeesOpen, firstAskForOpen, openRowsOfActivity, openRowsOfMyLedger, startWaiting, weekOpenOf, type OpenRows } from '../lib/game/weekStartWaiting.ts';
import { buildMatchupLive, dashedSymbols, withStartWaiting, type MatchupInput } from '../lib/game/buildMatchupViewModel.ts';
import { buildRosterView, rosterCardWeek, type RosterView } from '../lib/game/matchupRosterView.ts';
import { stockWeek } from '../lib/game/playerCardModel.ts';
import { missingPriceSymbols, priceNoticeText } from '../lib/game/priceNotice.ts';
import { createLedgerCache } from '../lib/money/ledgerCache.ts';
import { fixtureLedger, fixtureSlots, fixtureWaits, matchupWeekExtras, parseMatchupFixture } from '../lib/game/matchupFixture.ts';
import { fixtureRosters, GIANLUIGI_HOLDINGS, ROBERTO_HOLDINGS, XL_MILLION_ROBERTO_HOLDINGS } from '../lib/home/homeFixtureData.ts';
import { homeQuoteSymbols, toLiveSnapshots, type GetHomeLeagueResult, type HomeLedgerRow } from '../lib/home/buildHomeViewModel.ts';
import { pricedTotal } from '../lib/game/lineupLedger.ts';
import type { LedgerActivityRow } from '../lib/money/portfolioLedger.ts';
import type { SlotRow } from '../lib/game/matchupRoster.ts';
import { SOURCES } from './sourceManifest.generated.ts';

const strip = (src: string) => src.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');

const OPEN = '2026-09-28T13:30:00Z'; // Mon 9:30 AM ET
const DRAFTED = '2026-09-01T00:30:00Z';
const TUE = '2026-09-29T15:00:00Z';
const WED = '2026-09-30T15:00:00Z';

// ── heldAtOpen: the server's definition (parity: week-start-waiting-parity.test.ts) ───────────────

const rows = (drafts: OpenRows['drafts'], trades: OpenRows['trades'] = []): OpenRows => ({ drafts, trades });

Deno.test('held at the open: every draft, plus trades STRICTLY before the open, netted; SKIP is never a holding', () => {
  const r = rows(
    [{ symbol: 'NVDA', quantity: 10 }, { symbol: 'aapl', quantity: 5 }, { symbol: 'SKIP', quantity: 0 }, { symbol: 'skip', quantity: 1 }],
    [
      { symbol: 'KO', action: 'buy', quantity: 3, at: '2026-09-25T15:00:00Z' }, // last Friday: held at the open
      { symbol: 'NVDA', action: 'sell', quantity: 10, at: '2026-09-25T16:00:00Z' }, // sold out before the open
      { symbol: 'MSFT', action: 'buy', quantity: 1, at: OPEN }, // AT the open: the week's, not the open's
      { symbol: 'TSLA', action: 'buy', quantity: 1, at: TUE }, // this week
    ],
  );
  assertEquals(heldAtOpen(r, OPEN), ['AAPL', 'KO']);
  // One millisecond before the open is before it.
  assertEquals(heldAtOpen(rows([], [{ symbol: 'MSFT', action: 'buy', quantity: 1, at: '2026-09-28T13:29:59.999Z' }]), OPEN), ['MSFT']);
  // Residue under 1e-9 is no holding (the server's userNetHoldings).
  assertEquals(heldAtOpen(rows([{ symbol: 'V', quantity: 1 }], [{ symbol: 'V', action: 'sell', quantity: 1 - 1e-12, at: '2026-09-25T15:00:00Z' }]), OPEN), []);
});

Deno.test('held at the open: UNKNOWN is null, never [] (nothing is marked waiting on a guess)', () => {
  assertEquals(heldAtOpen(rows([{ symbol: 'NVDA', quantity: 1 }]), null), null, 'no week start');
  assertEquals(heldAtOpen(rows([{ symbol: 'NVDA', quantity: 1 }]), 'not a time'), null);
  assertEquals(heldAtOpen(rows([], [{ symbol: 'KO', action: 'buy', quantity: 1, at: 'garbled' }]), OPEN), null, 'a trade with no readable time');
  assertEquals(heldAtOpen(rows([{ symbol: 'NVDA', quantity: 'abc' }]), OPEN), null, 'a quantity that is not a number');
  assertEquals(heldAtOpen(rows([{ symbol: 'NVDA', quantity: '' }]), OPEN), null, 'an empty quantity');
  assertEquals(startWaiting(null, []), [], 'unknown holdings: nothing waits');
});

Deno.test('waiting = held at the open with no week-start row; a mid-week purchase row is not a start', () => {
  const snaps = toLiveSnapshots([
    { symbol: 'NVDA', quantity: 10, week_start_price: 100, entered_mid_week: false, created_at: OPEN },
    { symbol: 'aapl', quantity: 5, week_start_price: 200, entered_mid_week: true, created_at: TUE },
  ]);
  assertEquals(startWaiting(['AAPL', 'KO', 'NVDA'], snaps), ['AAPL', 'KO']);
  assertEquals(startWaiting(['NVDA'], snaps), [], 'every start in: nothing waits (`regular` always)');
});

Deno.test('the two ledgers read as the same rows: the league ledger (one manager) and get_home_league\'s my_ledger', () => {
  const activity: LedgerActivityRow[] = [
    { kind: 'draft', user_id: 'ME', symbol: 'NVDA', action: 'buy', quantity: 10, round: 1, pick_number: 2, occurred_at: DRAFTED, total_value: null, price: 100 },
    { kind: 'draft', user_id: 'opp', symbol: 'KO', action: 'buy', quantity: 2, round: 1, pick_number: 3, occurred_at: DRAFTED, total_value: null, price: 70 },
    { kind: 'trade', user_id: 'me', symbol: 'AAPL', action: 'buy', quantity: 5, round: null, pick_number: null, occurred_at: '2026-09-25T15:00:00Z', total_value: null, price: 200 },
  ];
  // Ids compare as the server compares them (trimmed, lower-cased: drafts.user_id is TEXT, trades.user_id UUID).
  assertEquals(heldAtOpen(openRowsOfActivity(activity, 'me'), OPEN), ['AAPL', 'NVDA']);
  const mine = openRowsOfMyLedger({
    drafts: [{ symbol: 'NVDA', quantity: 10 }, { symbol: 'SKIP', quantity: 0 }],
    trades: [{ symbol: 'AAPL', action: 'buy', quantity: 5, created_at: '2026-09-25T15:00:00Z' }],
  });
  assertEquals(heldAtOpen(mine, OPEN), ['AAPL', 'NVDA']);
});

// ── Matchup: the scoreboard, the roster, the notice ─────────────────────────────────────────────

const snap = (symbol: string, quantity: number, week_start_price: number): HomeLedgerRow =>
  ({ symbol, quantity, week_start_price, entered_mid_week: false, created_at: OPEN });

/** Roberto drafted NVDA 10 and AAPL 5; Gianluigi AMZN 4 and KO 2. AAPL and KO have no week-start row yet. */
function data(myTrades: HomeLedgerRow[] = [], oppTrades: HomeLedgerRow[] = []): GetHomeLeagueResult {
  return {
    my_ledger: {
      drafts: [{ symbol: 'NVDA', quantity: 10, created_at: DRAFTED }, { symbol: 'AAPL', quantity: 5, created_at: DRAFTED }],
      trades: myTrades,
    },
    current_week: {
      week_number: 6,
      my_snapshots: [snap('NVDA', 10, 100)],
      my_trades: myTrades,
      opponent_snapshots: [snap('AMZN', 4, 50)],
      opponent_trades: oppTrades,
    },
    matchups: [{ week_number: 6, week_start: OPEN, week_end: '2026-10-02T20:00:00Z', is_playoff: false, team1_user_id: 'roberto', team2_user_id: 'gianluigi', team1_gain: null, team2_gain: null }],
    standings: [
      { user_id: 'roberto', rank: 1, wins: 4, losses: 1, ties: 0, points_for: 0, display_name: 'Roberto B.', is_bot: false },
      { user_id: 'gianluigi', rank: 5, wins: 1, losses: 4, ties: 0, points_for: 0, display_name: 'Gianluigi B.', is_bot: false },
    ],
  };
}
const ACTIVITY: LedgerActivityRow[] = [
  { kind: 'draft', user_id: 'roberto', symbol: 'NVDA', action: 'buy', quantity: 10, round: 1, pick_number: 2, occurred_at: DRAFTED, total_value: null, price: 90 },
  { kind: 'draft', user_id: 'roberto', symbol: 'AAPL', action: 'buy', quantity: 5, round: 2, pick_number: 11, occurred_at: DRAFTED, total_value: null, price: 180 },
  { kind: 'draft', user_id: 'gianluigi', symbol: 'AMZN', action: 'buy', quantity: 4, round: 1, pick_number: 5, occurred_at: DRAFTED, total_value: null, price: 45 },
  { kind: 'draft', user_id: 'gianluigi', symbol: 'KO', action: 'buy', quantity: 2, round: 2, pick_number: 8, occurred_at: DRAFTED, total_value: null, price: 65 },
];
// Every stock has a live price: only the STARTING prices of AAPL and KO are missing.
const PRICES: Record<string, number> = { NVDA: 112.5, AAPL: 198, AMZN: 60, KO: 71 };
const quote = (s: string) => PRICES[s] ?? null;
const NOW = new Date('2026-09-28T15:00:00Z');

/** The screen's own steps (app/(tabs)/matchup.tsx): the live numbers, then each side's waiting stocks folded in.
 * "No live price" only for a stock Home asked `quote` about (homeQuoteSymbols), as the screen reads it. */
function screen(d: GetHomeLeagueResult, activity: LedgerActivityRow[] = ACTIVITY, q: (s: string) => number | null = quote) {
  const input: MatchupInput = { data: d, myUserId: 'roberto', quote: q, now: NOW };
  const live = buildMatchupLive(input);
  const me = startWaiting(heldAtOpen(openRowsOfMyLedger(d.my_ledger), OPEN), toLiveSnapshots(d.current_week.my_snapshots));
  const opp = startWaiting(heldAtOpen(openRowsOfActivity([...activity, ...ledgerTrades(d)], 'gianluigi'), OPEN), toLiveSnapshots(d.current_week.opponent_snapshots));
  const asked = new Set(homeQuoteSymbols(d).map((s) => s.toUpperCase()));
  return { before: live, after: withStartWaiting(live, { me, opp }, (s) => asked.has(s) && q(s) == null) };
}
/** The screen's notice (app/(tabs)/matchup.tsx): both sides' stocks with no live price. */
const noticeOf = (live: ReturnType<typeof screen>['after']) => priceNoticeText(missingPriceSymbols(live.me.unpriced, live.opp?.unpriced));
/** The opponent's trades as the league ledger carries them. */
function ledgerTrades(d: GetHomeLeagueResult): LedgerActivityRow[] {
  return d.current_week.opponent_trades.map((t) => ({ kind: 'trade', user_id: 'gianluigi', symbol: t.symbol, action: t.action!, quantity: t.quantity, round: null, pick_number: null, occurred_at: t.created_at, total_value: null, price: t.price ?? null }));
}

const SLOTS: SlotRow[] = [
  { id: 'tech', slot_index: 0, slot_count: 2, price_min: null, price_max: null, category: 'tech' },
  { id: 'flex', slot_index: 1, slot_count: 2, price_min: null, price_max: null, category: null },
];
const SLOT_OF = { roberto: { NVDA: 'tech', AAPL: 'tech' }, gianluigi: { AMZN: 'flex', KO: 'flex' } };

function roster(live: ReturnType<typeof screen>['after'], d: GetHomeLeagueResult): RosterView {
  return buildRosterView({
    me: { userId: 'roberto', lineup: live.me.lineup, snapshots: toLiveSnapshots(d.current_week.my_snapshots), trades: [], unpriced: dashedSymbols(live.me) },
    opp: { userId: 'gianluigi', lineup: live.opp!.lineup, snapshots: toLiveSnapshots(d.current_week.opponent_snapshots), trades: [], unpriced: dashedSymbols(live.opp!) },
    activity: ACTIVITY,
    names: { NVDA: 'NVIDIA', AAPL: 'Apple', AMZN: 'Amazon.com', KO: 'Coca-Cola' },
    slots: SLOTS,
    slotOf: SLOT_OF,
    closes: [],
    bars: {},
    barsAt: NOW,
  });
}
const cellsOf = (v: RosterView) => v.groups.flatMap((g) => g.rows.flatMap((r) => [r.left, r.right])).filter((c) => c !== null);
const groupOf = (v: RosterView, symbol: string) => v.groups.find((g) => g.rows.some((r) => r.left?.symbol === symbol || r.right?.symbol === symbol))?.label ?? 'MISSING';

// NVDA 10 @100 -> 112.50 = +125.00; AMZN 4 @50 -> 60 = +40.00. AAPL and KO: no start, so no figure.

Deno.test('the waiting stock is invisible to the live score on its own (what this fixes): no row, no notice', () => {
  const { before } = screen(data());
  assertEquals([before.me.unpriced, before.opp!.unpriced], [[], []]);
  assertEquals(before.me.lineup.map((r) => r.symbol), ['NVDA']);
});

Deno.test('Matchup: each total is the rest (a number, never $0.00 and never a dash); the leads are from those totals', () => {
  const { after } = screen(data());
  assertEquals([after.me.total, after.opp!.total], [125, 40]);
  assertEquals([after.leader, after.leadDollars], ['me', 85]);
  assertEquals([after.me.waiting, after.opp!.waiting], [['AAPL'], ['KO']], 'their own list');
  assertEquals([after.me.unpriced, after.opp!.unpriced], [[], []], 'never merged into the notice\'s list');
});

Deno.test('W1: a side whose only gap is a waiting stock (it HAS a live price) raises NO notice', () => {
  const { after } = screen(data());
  assertEquals(noticeOf(after), null);
  // Only mine waiting (theirs started): still no notice.
  const d = data();
  d.current_week.opponent_snapshots = [snap('AMZN', 4, 50), snap('KO', 2, 70)];
  assertEquals(noticeOf(screen(d).after), null);
});

Deno.test('W1: waiting + ONE stock with no live price: the notice names only the one with no price', () => {
  // Roberto's AAPL waits (live 198); Gianluigi's AMZN has a start but no live price right now.
  const q = (s: string) => (s === 'AMZN' ? null : quote(s));
  const { after } = screen(data(), ACTIVITY, q);
  assertEquals(after.opp!.unpriced, ['AMZN']);
  assertEquals(noticeOf(after), "The price for AMZN isn't loading right now.");
  // Both still "–" on their rows, both left out of their totals.
  assertEquals([after.me.total, after.opp!.total], [125, 0]);
  const cells = cellsOf(roster(after, data()));
  for (const sym of ['AAPL', 'AMZN', 'KO']) assertEquals(cells.find((c) => c!.symbol === sym)!.weekGain, null, sym);
});

Deno.test('a waiting stock that ALSO has no live price is named, as any stock with no live price is', () => {
  const q = (s: string) => (s === 'AAPL' ? null : quote(s));
  const { after } = screen(data(), ACTIVITY, q);
  assertEquals([after.me.unpriced, after.me.waiting], [['AAPL'], ['AAPL']]);
  assertEquals(noticeOf(after), "The price for AAPL isn't loading right now.");
  assertEquals(after.me.total, 125, 'left out once, not twice');
});

Deno.test('the opponent\'s waiting stock is never ASKED about (no row: not in Home\'s quote batch), so a null quote names nothing', () => {
  assert(!homeQuoteSymbols(data()).includes('KO'), 'KO has no row this week and is not in my ledger');
  // KO quoted null because it was never asked: not "no live price", so not named.
  const q = (s: string) => (s === 'KO' ? null : quote(s));
  const { after } = screen(data(), ACTIVITY, q);
  assertEquals([after.opp!.unpriced, after.opp!.waiting], [[], ['KO']]);
  assertEquals(noticeOf(after), null);
});

Deno.test('EVERY stock waiting (the Monday open before any start is written): both totals $0.00, every row "–", no notice', () => {
  const d = data();
  d.current_week.my_snapshots = [];
  d.current_week.opponent_snapshots = [];
  const { before, after } = screen(d);
  assertEquals([before.me.lineup.length, before.opp!.lineup.length], [0, 0], 'the live score sees nothing');
  assertEquals([after.me.waiting, after.opp!.waiting], [['AAPL', 'NVDA'], ['AMZN', 'KO']]);
  assertEquals([after.me.total, after.opp!.total], [0, 0], 'the total of no started stocks: $0.00 (the Planner\'s ruling 1)');
  assertEquals([after.leader, after.leadDollars], ['tie', 0]);
  assertEquals(noticeOf(after), null);
  const v = roster(after, d);
  const cells = cellsOf(v);
  assertEquals(cells.map((c) => c!.symbol).sort(), ['AAPL', 'AMZN', 'KO', 'NVDA'], 'every held stock keeps its row (W2)');
  for (const c of cells) assertEquals([c!.weekGain, c!.weekPct], [null, null], `${c!.symbol}: "–"`);
  assertEquals([groupOf(v, 'NVDA'), groupOf(v, 'AAPL'), groupOf(v, 'KO')], ['Tech ×2', 'Tech ×2', 'Flex ×2'], 'each in its slot');
});

Deno.test('W2: the waiting stocks are the dashed rows and the left-out total, from their own list', () => {
  const { after } = screen(data());
  assertEquals(dashedSymbols(after.me), ['AAPL']);
  assertEquals(dashedSymbols({ unpriced: ['nvda', 'AAPL'], waiting: ['aapl', 'KO'] }), ['NVDA', 'AAPL', 'KO'], 'unpriced first, each once');
  assertEquals(after.me.total, pricedTotal(after.me.lineup, dashedSymbols(after.me)));
});

Deno.test('M2: the waiting stock keeps its row IN ITS SLOT on both sides, with "–" (M1: never $0.00)', () => {
  const d = data();
  const v = roster(screen(d).after, d);
  assertEquals(groupOf(v, 'AAPL'), 'Tech ×2', 'Roberto\'s AAPL stays in Tech beside NVDA, not an "Empty" slot');
  assertEquals(groupOf(v, 'KO'), 'Flex ×2');
  const cells = cellsOf(v);
  for (const sym of ['AAPL', 'KO']) {
    const c = cells.find((x) => x!.symbol === sym)!;
    assertEquals([c.weekGain, c.weekPct], [null, null], `${sym}: unknown ("–"), never 0`);
  }
  const nvda = cells.find((x) => x!.symbol === 'NVDA')!;
  assertEquals(nvda.weekGain, 125, 'a started stock keeps its figure');
  // The rows that show a figure add up to the total exactly.
  assertEquals(cells.filter((c) => c!.weekGain !== null && v.groups.some((g) => g.rows.some((r) => r.left === c))).reduce((s, c) => s + c!.weekGain!, 0), 125);
});

Deno.test('M4: a waiting stock SOLD before its starting price exists: left out of the total, still on the roster with "–", named', () => {
  // Roberto sold all 5 AAPL on Tuesday at 210 (no week-start row: no lot to sell from).
  const sale = { symbol: 'AAPL', action: 'sell' as const, quantity: 5, price: 210, created_at: TUE };
  const d = data([sale]);
  const { before, after } = screen(d);
  assertEquals(before.me.total, 125, 'the live score never counted the sale');
  assertEquals(after.me.total, 125, 'still the rest: NVDA alone');
  assertEquals([after.me.waiting, after.me.unpriced], [['AAPL'], []], 'still held at the open, so it is waiting (live price: no notice)');
  const v = roster(after, d);
  assertEquals(groupOf(v, 'AAPL'), 'Tech ×2', 'the sold stock stays on this week\'s roster in its slot');
  assertEquals(cellsOf(v).find((c) => c!.symbol === 'AAPL')!.weekGain, null);
});

Deno.test('M3: a waiting stock sold and BOUGHT BACK: the buy (priced from its purchase, a stand-in start) is not the week, nor in the total', () => {
  const d = data([
    { symbol: 'AAPL', action: 'sell', quantity: 5, price: 210, created_at: TUE },
    { symbol: 'AAPL', action: 'buy', quantity: 5, price: 190, created_at: WED }, // live 198: +40.00 on the new lot
  ]);
  const { before, after } = screen(d);
  assertEquals(before.me.total, 165, 'without this fix the rebuy\'s +40.00 counted as AAPL\'s week');
  assertEquals(after.me.total, 125, 'the total without AAPL');
  assertEquals(after.leadDollars, 85);
  const v = roster(after, d);
  assertEquals(cellsOf(v).find((c) => c!.symbol === 'AAPL')!.weekGain, null, 'its row is "–", not +40.00');
  // The card opened from that row says the same.
  assertEquals(rosterCardWeek(after.me.lineup, dashedSymbols(after.me), 'AAPL'), { card: true, weekGain: null });
});

Deno.test('the player card from the roster: a waiting stock opens with Week gain "–" (M1); a started one with its row', () => {
  const { after } = screen(data());
  assertEquals(rosterCardWeek(after.me.lineup, dashedSymbols(after.me), 'aapl'), { card: true, weekGain: null }, 'no row at all: still a card, "–"');
  assertEquals(rosterCardWeek(after.me.lineup, dashedSymbols(after.me), 'NVDA'), { card: true, weekGain: 125 });
  assertEquals(rosterCardWeek(after.me.lineup, dashedSymbols(after.me), 'TSLA'), { card: false, weekGain: null }, 'not on this roster');
});

Deno.test('Portfolio\'s card (stockWeek): a waiting stock is "–", never $0.00 and never its rebuy as the week (M1, M3)', () => {
  const snaps = toLiveSnapshots([snap('NVDA', 10, 100)]);
  // No row, no trade: already unknown.
  assertEquals(stockWeek('AAPL', snaps, [], 198, ['AAPL']), { gain: null, pct: null });
  // Sold and bought back: the rebuy alone would read as +40.00.
  const trades = [
    { symbol: 'AAPL', action: 'sell' as const, quantity: 5, price: 210, createdAt: new Date(TUE) },
    { symbol: 'AAPL', action: 'buy' as const, quantity: 5, price: 190, createdAt: new Date(WED) },
  ];
  assertEquals(stockWeek('AAPL', snaps, trades, 198).gain, 40, 'what it read before');
  assertEquals(stockWeek('AAPL', snaps, trades, 198, ['AAPL']), { gain: null, pct: null });
  assertEquals(stockWeek('nvda', snaps, [], 112.5, ['AAPL']).gain, 125, 'a started stock is unchanged');
});

Deno.test('`regular` (every start written): nothing changes — withStartWaiting hands back the SAME view', () => {
  const d = data();
  d.current_week.my_snapshots = [snap('NVDA', 10, 100), snap('AAPL', 5, 200)];
  d.current_week.opponent_snapshots = [snap('AMZN', 4, 50), snap('KO', 2, 70)];
  const { before, after } = screen(d);
  assert(after === before, 'identity: no field recomputed');
  assertEquals([after.me.total, after.opp!.total], [115, 42]);
});

Deno.test('a stock in BOTH lists (a row with no live price, and waiting) is named once and left out once', () => {
  const q = (s: string) => (s === 'NVDA' ? null : quote(s));
  const live = buildMatchupLive({ data: data(), myUserId: 'roberto', quote: q, now: NOW });
  const w = withStartWaiting(live, { me: ['NVDA', 'aapl'], opp: [] }, (s) => q(s) == null);
  assertEquals([w.me.unpriced, w.me.waiting], [['NVDA'], ['NVDA', 'AAPL']]);
  assertEquals(dashedSymbols(w.me), ['NVDA', 'AAPL']);
  assertEquals(w.me.total, 0, 'every stock out: the empty sum, $0.00 (the Planner\'s ruling 1)');
});

Deno.test('a bye: only your side is folded; no opponent is invented', () => {
  const d = data();
  d.matchups[0].team2_user_id = null;
  const live = buildMatchupLive({ data: d, myUserId: 'roberto', quote, now: NOW });
  const w = withStartWaiting(live, { me: ['AAPL'], opp: ['KO'] }, () => false);
  assertEquals(w.opp, null);
  assertEquals([w.me.waiting, w.me.unpriced, w.me.total, w.leader], [['AAPL'], [], 125, null]);
});

// ── Which open: the week's cut, never the stored nominal Tuesday ───────────────────────────────

/** A regular week's calendar (Mon 2026-09-28 .. Fri 10-02; EDT, so 9:30 ET = 13:30Z). */
const CAL = ['2026-09-28', '2026-09-29', '2026-09-30', '2026-10-01', '2026-10-02'].map((sessionDate) => ({ sessionDate, openEt: '09:30', closeEt: '16:00' }));
const NOMINAL = { week_start: '2026-09-29T14:30:00.000Z', week_end: '2026-10-02T21:00:00.000Z' }; // schedule.ts: Tue 14:30Z .. Fri 21:00Z

Deno.test('weekOpenOf: until the week-start run rewrites the row, the open is the calendar\'s (the cut), never the nominal Tuesday', () => {
  assertEquals(Date.parse(weekOpenOf(NOMINAL, CAL)!), Date.parse(OPEN), 'Mon 9:30 ET, the instant the run will cut at');
  // Rewritten by the run: the stored instant IS the cut.
  assertEquals(weekOpenOf({ week_start: OPEN, week_end: '2026-10-02T20:00:00.000Z' }, CAL), OPEN);
  assertEquals(weekOpenOf({ week_start: OPEN, week_end: '2026-10-02T20:00:00.000Z' }, []), OPEN, 'needs no calendar once rewritten');
  // Unknown: nothing waits.
  assertEquals(weekOpenOf(NOMINAL, []), null, 'nominal and no calendar for the week: unknown, never the nominal instant');
  assertEquals(weekOpenOf(null, CAL), null);
  assertEquals(weekOpenOf({ week_start: null, week_end: NOMINAL.week_end }, CAL), null);
  assertEquals(weekOpenOf({ week_start: 'garbled', week_end: NOMINAL.week_end }, CAL), null);
});

Deno.test('weekOpenOf: a Monday-morning trade (before the run, after the open) is the week\'s, not the open\'s', () => {
  // Roberto sold all his AAPL at 10:00 ET Monday, before the 14:35Z run: he did hold it at the open.
  const r = rows([{ symbol: 'NVDA', quantity: 10 }, { symbol: 'AAPL', quantity: 5 }], [{ symbol: 'AAPL', action: 'sell', quantity: 5, at: '2026-09-28T14:00:00Z' }]);
  assertEquals(heldAtOpen(r, weekOpenOf(NOMINAL, CAL)), ['AAPL', 'NVDA']);
  assertEquals(heldAtOpen(r, NOMINAL.week_start), ['NVDA'], 'what the stored nominal instant would have said: the sale "before" the open');
});

// ── The league ledger must have been read after the open ───────────────────────────────────────

Deno.test('ledgerSeesOpen: only a ledger read at or after the open can say what was held at it', () => {
  const open = Date.parse(OPEN);
  assertEquals(ledgerSeesOpen(open, OPEN), true);
  assertEquals(ledgerSeesOpen(open + 1, OPEN), true);
  assertEquals(ledgerSeesOpen(open - 1, OPEN), false, 'read Friday: a Friday sale after the read is unseen');
  assertEquals(ledgerSeesOpen(null, OPEN), false);
  assertEquals(ledgerSeesOpen(open, null), false);
  assertEquals(ledgerSeesOpen(open, 'garbled'), false);
});

Deno.test('firstAskForOpen: one re-read per (league, open) per session, so a wrong device clock never loops', () => {
  const asked = new Set<string>();
  assertEquals(firstAskForOpen(asked, 'L1', OPEN), true);
  assertEquals(firstAskForOpen(asked, 'L1', OPEN), false);
  assertEquals(firstAskForOpen(asked, 'L2', OPEN), true, 'another league');
  assertEquals(firstAskForOpen(asked, 'L1', '2026-10-05T13:30:00Z'), true, 'next week');
});

Deno.test('ledger cache: the read time is the request\'s START, kept on a hit, dropped on invalidate', async () => {
  let clock = 1000;
  const cache = createLedgerCache(async () => {
    clock = 5000; // the answer arrives later
    return { v: 1 };
  }, () => clock);
  assertEquals(cache.readAt('L'), undefined);
  await cache.load('L');
  assertEquals(cache.readAt('L'), 1000);
  await cache.load('L');
  assertEquals(cache.readAt('L'), 1000, 'a cache hit keeps the first read\'s time');
  cache.invalidate('L');
  assertEquals(cache.readAt('L'), undefined);
  clock = 7000;
  await cache.load('L');
  assertEquals(cache.readAt('L'), 7000);
});

// ── Wiring (source) ─────────────────────────────────────────────────────────────────────────────

Deno.test('Matchup tab: the waiting stocks are folded into the LIVE views only, yours from my_ledger, theirs from a ledger read after the open', () => {
  const src = strip(SOURCES['app/(tabs)/matchup.tsx']);
  assert(src.includes("const liveKind = fv?.view.kind === 'scoreboard' || fv?.view.kind === 'bye';"));
  assert(src.includes('if (!fv || !ledgers || !homeData || !quote || !liveKind) return fv;'));
  assert(src.includes('weekOpenOf({ week_start: fv.weekStart, week_end: fv.weekEnd }, m.raw.marketCalendar)'), 'the cut, not the stored instant');
  assert(src.includes('const me = startWaiting(heldAtOpen(openRowsOfMyLedger(homeData.my_ledger), weekOpen), ledgers.me.snapshots);'));
  assert(src.includes(': oppId && roster.ledger && ledgerSeesOpen\n        ? startWaiting(heldAtOpen(openRowsOfActivity(roster.ledger.activity, oppId), weekOpen), ledgers.opp.snapshots)\n        : [];'));
  assert(src.includes('const asked = new Set(homeQuoteSymbols(homeData).map((s) => s.toUpperCase()));'));
  assert(src.includes('const noLivePrice = (s: string) => asked.has(s) && quote(s) == null;'));
  assert(src.includes('return { ...fv, live: withStartWaiting(fv.live, { me, opp }, noLivePrice) };'));
  assert(src.includes('const { sees: ledgerSeesOpen, pending: oppOpenPending } = useLedgerOpen(SEAM_ON ? null : activeLeagueId, roster.ledgerReadAt, weekOpen, openPassed);'));
  const block = src.slice(src.indexOf('const weekOpen'), src.indexOf('// The order may change'));
  assertEquals(block.match(/fv\.weekStart/g)?.length, 1, 'the stored instant is read once, only through weekOpenOf');
  assert(!block.includes(', weekStart)'), 'heldAtOpen / useLedgerSeesOpen never read the stored instant');
  assert(src.includes('<MatchupBody key={activeLeagueId ?? \'none\'} status={m.status} derived={shown.derived} '), 'the body draws the folded view (or the one held through the re-read)');
  assert(!src.includes('derived={m.derived}'));
  // W1: the notice reads ONLY the stocks with no live price; W2: the roster reads the dashed list (waiting included).
  assert(src.includes('const missing = missingPriceSymbols(live.me.unpriced, live.opp?.unpriced);'));
  assertEquals(src.match(/unpriced: dashedSymbols\(live\.me\)/g)?.length, 2, 'your side on both rosters: the bye\'s and the live one');
  assertEquals(src.match(/unpriced: dashedSymbols\(live\.opp\)/g)?.length, 1);
  assert(src.includes('(live.me.lineup.length || dashedSymbols(live.me).length)'), 'a bye with only waiting stocks still draws the roster');
  assert(!/unpriced: live\.(me|opp)\.unpriced/.test(src), 'the roster never reads the notice\'s list alone');
  // Home's quote batch is the one list the "asked" test reads.
  assert(strip(SOURCES['lib/home/useHomeLeague.ts']).includes('const symbols = homeQuoteSymbols(data);'));
});

Deno.test('Portfolio and a manager\'s team: the card\'s week reads the waiting stocks', () => {
  const p = strip(SOURCES['components/money/PortfolioScreen.tsx']);
  assert(p.includes('const waiting = startWaiting(heldAtOpen(openRowsOfMyLedger(raw.data.my_ledger), weekOpenOf(weekRow, raw.marketCalendar)), snapshots);'));
  const t = strip(SOURCES['components/money/PlayerPortfolioScreen.tsx']);
  assert(t.includes('const waiting = ledgerSeesOpen && !weekUnknown && scoredWeek?.weekStart'));
  assert(t.includes('startWaiting(heldAtOpen(openRowsOfActivity(ledger.activity, userId), scoredWeek.weekStart), snapshots)'));
  const r = strip(SOURCES['components/game/MatchupRoster.tsx']);
  assert(r.includes('const week = rosterCardWeek(side.lineup, side.unpriced, shown.symbol);') && r.includes('weekGain: week.weekGain,'));
});

// ── The capture fixture for the Design Lead's stills ───────────────────────────────────────────

Deno.test("capture: 'waiting' — category slots, one stock per side held at the open with NO week-start row, live prices kept", () => {
  assertEquals(parseMatchupFixture('waiting'), 'waiting');
  const x = matchupWeekExtras('waiting');
  assertEquals(x.startWaiting, { me: ['AAPL'], opp: ['JPM'] });
  assertEquals([x.unpriced, x.trades], [[], []], 'not a missing live price (so no notice), and no trade');
  assert(ROBERTO_HOLDINGS.some((h) => h.symbol === 'AAPL') && GIANLUIGI_HOLDINGS.some((h) => h.symbol === 'JPM'), 'both are held');
  assertEquals(fixtureSlots('waiting', 'me', 'gia'), fixtureSlots('category', 'me', 'gia'), 'the category board: a slot to keep');
  assertEquals(fixtureSlots('waiting', 'me', 'gia')!.bySide.gia.JPM, 'finance');
  // Both drafted before the week: held at the open by the server's rule.
  const ledger = fixtureLedger('waiting', 'me', 'gia');
  assert(heldAtOpen(openRowsOfActivity(ledger.activity, 'gia'), '2026-09-21T09:30:00-04:00')!.includes('JPM'));
  for (const v of ['unslotted', 'category', 'tiers', 'bought', 'sold', 'stress', 'unpriced', 'unpriced1', 'unpriced5'] as const) {
    assertEquals(matchupWeekExtras(v).startWaiting, { me: [], opp: [] }, v);
  }
  const home = strip(SOURCES['lib/home/useHomeLeague.ts']);
  assert(home.includes('const { rob: robRows, gia: giaRows } = fixtureRosters(fixture);'));
  assert(home.includes('const started = (waiting: WaitingSet) => (h: HoldingRow) => !fixtureWaits(waiting, h.symbol);'));
  assert(home.includes('const mySnapshots = robRows.filter(started(matchupExtras.startWaiting.me))'));
  assert(home.includes('const oppSnapshots = giaRows.filter(started(matchupExtras.startWaiting.opp))'));
  // The seam's opponent: the Home fixture's own roster, less its started rows (so 'waiting' gives JPM, 'waiting_all' all).
  assert(strip(SOURCES['app/(tabs)/matchup.tsx']).includes('? startWaiting(fixtureRosters(HOME_FIXTURE).gia.map((h) => h.symbol), ledgers.opp.snapshots)'));
  const gia = fixtureRosters(null).gia;
  const started = (w: ReturnType<typeof matchupWeekExtras>['startWaiting']['opp']) => toLiveSnapshots(gia.filter((h) => !fixtureWaits(w, h.symbol)).map((h) => snap(h.symbol, 1, h.mon)));
  assertEquals(startWaiting(gia.map((h) => h.symbol), started(x.startWaiting.opp)), ['JPM']);
  assertEquals(startWaiting(gia.map((h) => h.symbol), started(matchupWeekExtras('category').startWaiting.opp)), [], 'every other variant: nothing waits');
});

Deno.test("capture: 'waiting_all' — the Monday open before any start is written: EVERY held stock on both sides waits", () => {
  assertEquals(parseMatchupFixture('waiting_all'), 'waiting_all');
  const x = matchupWeekExtras('waiting_all');
  assertEquals(x.startWaiting, { me: 'all', opp: 'all' });
  assertEquals([x.unpriced, x.trades], [[], []], 'every stock keeps its live price: no notice');
  assertEquals(fixtureSlots('waiting_all', 'me', 'gia'), fixtureSlots('category', 'me', 'gia'), 'the same board as the two-stock case');
  const { rob, gia } = fixtureRosters(null);
  assert(rob.every((h) => fixtureWaits('all', h.symbol)) && gia.every((h) => fixtureWaits('all', h.symbol)), 'no snapshot row on either side');
  // The seam's opponent side: every stock of theirs waits (no rows at all).
  assertEquals(startWaiting(gia.map((h) => h.symbol), []), gia.map((h) => h.symbol));
  assertEquals(fixtureWaits(['AAPL'], 'aapl'), true);
  assertEquals(fixtureWaits(['AAPL'], 'JPM'), false);
  // The rosters follow the Home fixture (the stress fixture swaps the million rosters).
  assertEquals(fixtureRosters('stress').rob, fixtureRosters('xl_million').gia);
  assertEquals(fixtureRosters('xl_million').rob, XL_MILLION_ROBERTO_HOLDINGS);
  assertEquals(fixtureRosters('monday_preclose'), { rob: ROBERTO_HOLDINGS, gia: GIANLUIGI_HOLDINGS });
});

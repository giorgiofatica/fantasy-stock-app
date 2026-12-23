/**
 * The Design Lead's follow-up 3 (2026-12-22): tapping the opponent's waiting row did nothing, while your own waiting row opens its
 * card (Week gain "–"). The row opens the card only with a price (MatchupRoster.openable), and the opponent's waiting stock is in none
 * of Home's reads (homeQuoteSymbols: your ledger and this week's rows; a waiting stock has no row yet), so it never had one. Now the
 * Matchup tab reads those few prices once (waitingToPrice → useWaitingPrices → priceReads), and the row opens the same card. With no
 * price at all (the read failed, or has not landed) the row stays a plain View: no press feedback.
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { waitingToPrice } from '../lib/game/weekStartWaiting.ts';
import { rosterCardWeek } from '../lib/game/matchupRosterView.ts';
import { playerCardData } from '../lib/game/playerCardModel.ts';
import { fixtureLedger } from '../lib/game/matchupFixture.ts';
import { SOURCES } from './sourceManifest.generated.ts';

const strip = (src: string) => src.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');

Deno.test('waitingToPrice: the waiting stocks Home never asked about and has no price for (the opponent\'s), each once, upper case', () => {
  const asked = new Set(['AAPL', 'NVDA']);
  const none = () => null;
  assertEquals(waitingToPrice(['jpm', 'JPM', 'KO'], asked, none), ['JPM', 'KO']);
  assertEquals(waitingToPrice(['AAPL'], asked, none), [], 'asked and got no price: it has no live price (named as such), not re-read');
  assertEquals(waitingToPrice(['JPM'], asked, (s) => (s === 'JPM' ? 215.45 : null)), [], 'already priced (the capture seam): no read');
  assertEquals(waitingToPrice([], asked, none), []);
});

Deno.test('with that price, the opponent\'s waiting stock builds the same card as yours: Week gain "–" (null), how they got it', () => {
  const ledger = fixtureLedger('waiting', 'roberto', 'gianluigi');
  const week = rosterCardWeek([{ symbol: 'V', cents: 100 }], ['JPM'], 'JPM');
  assertEquals(week, { card: true, weekGain: null });
  const card = playerCardData({
    symbol: 'JPM', company: ledger.symbol_names.JPM, userId: 'gianluigi', activity: ledger.activity, snapshots: [], trades: [],
    weekGain: week.weekGain, hasWeeks: true, price: 215.45, bars: [{ date: '2026-12-18', close: 214.2 }], now: new Date('2026-12-21T16:00:00Z'),
  });
  assert(card !== null);
  assertEquals([card!.ticker, card!.weekGain, card!.weekPct, card!.acquisition.kind], ['JPM', null, null, 'drafted']);
});

Deno.test('wiring: the tab reads the prices once, the roster prices the row (and its card) from them; no price → not pressable', () => {
  const tab = strip(SOURCES['app/(tabs)/matchup.tsx']);
  assert(tab.includes('waitingToPrice(shown.derived.live.opp.waiting, new Set(homeQuoteSymbols(shownData).map((s) => s.toUpperCase())), shownQuote)'));
  assert(tab.includes('const waitingPrices = useWaitingPrices(toPrice);'));
  assertEquals(tab.match(/waitingPrices=\{waitingPrices\}/g)?.length, 2, 'into the body, and from the body into the live roster');
  const hook = strip(SOURCES['lib/game/useWaitingPrices.ts']);
  assert(hook.includes("if (SEAM_ON || !key) return;"), 'no network under the capture seam (its quotes price every stock)');
  assert(hook.includes("readPriceMarks(key.split(','), new Date())"));
  assert(hook.includes('return state.key === key ? state.marks : NONE;'), 'never another set\'s prices');
  const roster = strip(SOURCES['components/game/MatchupRoster.tsx']);
  assert(roster.includes(': env.quote(symbol) ?? waitingPrices?.prices[symbol] ?? null);'), 'a live row with no Home price takes the read one');
  assert(roster.includes("env.bars[shown.symbol] ?? (final ? undefined : waitingPrices?.bars[shown.symbol]) ?? []"), 'the card\'s today from the read bars');
  assert(roster.includes('openingOf(side === \'me\' ? left.userId : right?.userId ?? \'\', symbol, activity) !== null && rowPrice(symbol) != null;'));
  assert(roster.includes('onPress: openable(side, c.symbol) ? () => open(side, c.symbol) : undefined'));
  // No onPress: a plain View (no PressableScale, so no press feedback).
  const row = SOURCES['components/sp/gn/RosterRow.tsx'];
  const plain = row.slice(row.indexOf('if (!half.onPress) {'), row.indexOf('<PressableScale', row.indexOf('if (!half.onPress) {')));
  assert(plain.includes('<View testID={shaded ? \'roster-yours\' : undefined} style={[slab, layout]} accessible accessibilityLabel={a11y}'));
  assert(!/onPress|accessibilityRole/.test(plain.replace('if (!half.onPress) {', '')), 'no press, no button role');
});

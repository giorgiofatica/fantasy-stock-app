/**
 * The Design Lead's condition on follow-up 2 (2026-12-22): the placeholder goes up only when the roster LOADS. Someone sitting on
 * Matchup when the open passes keeps the roster they are looking at until the ledger's re-read lands; then it changes once.
 *
 * On 517b2c80 it did not: openPassed reads Home's fetch clock, so the first Home refresh after the open turned useLedgerOpen to
 * 'stale' and MatchupRoster's `if (!view || oppPending)` covered rows already on screen. Dropping the check alone would redraw the
 * fresh view, whose opponent waiting stock reads "Empty" (waiting-opp-loading.test.ts, PROOF). So the WHOLE live view the roster was
 * drawn from is held (rosterHold): its totals, lineups, Home's prices and bars, the week's ledgers — rows and scoreboard still agree,
 * and a tap opens a card from the same numbers.
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { rosterHold, rosterHoldKey, type RosterHold } from '../lib/game/rosterHold.ts';
import { openLedgerState } from '../lib/game/weekStartWaiting.ts';
import { SOURCES } from './sourceManifest.generated.ts';

const strip = (src: string) => src.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
const OPEN = '2026-12-21T14:30:00Z';
const FRIDAY = Date.parse('2026-12-18T20:00:00Z');
const K = rosterHoldKey('L1', 12, '2026-12-25T21:00:00Z');

/** A live view as the tab draws it: a scoreboard total and the rows it is the sum of. */
type View = { name: string; total: number; rows: number[] };
const view = (name: string, rows: number[]): View => ({ name, total: rows.reduce((a, b) => a + b, 0), rows });

/** Renders a sequence through rosterHold, as the tab does (the ref carries `held` from one render to the next). */
function play(steps: { key: string | null; live?: boolean; pending: boolean; drawn: boolean; value: View }[]) {
  let held: RosterHold<View> | null = null;
  return steps.map((s) => {
    const r = rosterHold(held, { live: true, ...s });
    held = r.held;
    return r.placeholder ? 'placeholder' : r.value.name;
  });
}

Deno.test('sitting on Matchup as the open passes: the drawn roster stays through the re-read, then changes ONCE to the fresh one', () => {
  const drawn = view('drawn', [12.5, -3, 4]);
  const shown = play([
    { key: K, pending: false, drawn: true, value: drawn },
    // Home's first refresh after the open: the ledger (read Friday) is stale; the fresh view has no opponent waiting stock.
    { key: K, pending: true, drawn: true, value: view('fresh-without-waiting', [13, -2]) },
    { key: K, pending: true, drawn: true, value: view('next-poll', [14, -1]) },
    // The re-read lands.
    { key: K, pending: false, drawn: true, value: view('re-read', [14, -1, 0]) },
  ]);
  assertEquals(shown, ['drawn', 'drawn', 'drawn', 're-read']);
});

Deno.test('the held view is whole: the totals above and the rows below are the same render\'s (they add up)', () => {
  let held: RosterHold<View> | null = null;
  held = rosterHold(held, { key: K, live: true, pending: false, drawn: true, value: view('drawn', [12.5, -3, 4]) }).held;
  const r = rosterHold(held, { key: K, live: true, pending: true, drawn: true, value: view('fresh', [99, 1]) });
  assertEquals(r.value.rows.reduce((a, b) => a + b, 0), r.value.total);
  assertEquals(r.value.total, 13.5, 'the drawn total, not the fresh one over the drawn rows');
});

Deno.test('cold load after the open (nothing drawn for this league and week): the placeholder', () => {
  assertEquals(play([{ key: K, pending: true, drawn: true, value: view('fresh', [1]) }]), ['placeholder']);
  // The roster was still loading when the open passed: nothing was drawn, so nothing is held.
  assertEquals(play([
    { key: K, pending: false, drawn: false, value: view('loading', []) },
    { key: K, pending: true, drawn: true, value: view('fresh', [1]) },
  ]), ['loading', 'placeholder']);
  // Last week's roster (a different week) never stands in for this one.
  const lastWeek = rosterHoldKey('L1', 11, '2026-12-18T21:00:00Z');
  assertEquals(play([
    { key: lastWeek, pending: false, drawn: true, value: view('last-week', [5]) },
    { key: K, pending: true, drawn: true, value: view('fresh', [1]) },
  ]), ['last-week', 'placeholder']);
});

Deno.test('switching league while pending drops the held roster: never shown for another league, nor on coming back', () => {
  const L2 = rosterHoldKey('L2', 12, '2026-12-25T21:00:00Z');
  assertEquals(play([
    { key: K, pending: false, drawn: true, value: view('L1-drawn', [1]) },
    { key: K, pending: true, drawn: true, value: view('L1-fresh', [2]) },
    { key: L2, pending: true, drawn: true, value: view('L2-fresh', [3]) },
    { key: K, pending: true, drawn: true, value: view('L1-again', [4]) },
  ]), ['L1-drawn', 'L1-drawn', 'placeholder', 'placeholder']);
});

Deno.test('a final week is never held, and an unknown league or week holds nothing', () => {
  assertEquals(play([
    { key: K, pending: false, drawn: true, value: view('live', [1]) },
    { key: K, live: false, pending: true, drawn: true, value: view('final', [2]) },
    { key: K, pending: true, drawn: true, value: view('live-again', [3]) },
  ]), ['live', 'final', 'placeholder']);
  assertEquals(rosterHoldKey(null, 12, '2026-12-25T21:00:00Z'), null);
  assertEquals(rosterHoldKey('L1', null, '2026-12-25T21:00:00Z'), null);
  assertEquals(rosterHoldKey('L1', 12, null), null);
  assert(rosterHoldKey('L1', 12, 'a') !== rosterHoldKey('L1', 13, 'a') && rosterHoldKey('L1', 12, 'a') !== rosterHoldKey('L1', 12, 'b'));
  assertEquals(play([{ key: null, pending: true, drawn: true, value: view('x', [1]) }]), ['x']);
});

Deno.test('the re-read failing over a drawn roster: the same as any failed ledger reload today — "Couldn\'t load this matchup", Try again', () => {
  // A failed read leaves no ledger and no read time: not pending any more ('none'), nothing drawn, so nothing held.
  assertEquals(openLedgerState(null, OPEN, { openPassed: true }), 'none');
  assertEquals(openLedgerState(FRIDAY, OPEN, { openPassed: true }), 'stale');
  assertEquals(play([
    { key: K, pending: false, drawn: true, value: view('drawn', [1]) },
    { key: K, pending: true, drawn: true, value: view('fresh', [2]) },
    { key: K, pending: false, drawn: false, value: view('failed', []) },
    { key: K, pending: true, drawn: true, value: view('after-retry', [3]) },
  ]), ['drawn', 'drawn', 'failed', 'placeholder']);
  // Today's reload after a trade fails the same way: status 'error' and no ledger (usePortfolioLedger), and MatchupRoster checks the
  // failure before anything else.
  assert(strip(SOURCES['lib/money/usePortfolioLedger.ts']).includes("status: ledger ? 'ready' : 'error',\n        ledger,"));
  const roster = strip(SOURCES['components/game/MatchupRoster.tsx']);
  assert(roster.indexOf("<LoadFailure title=\"Couldn't load this matchup\"") < roster.indexOf('if (!view || oppPending) return <RosterRowsSkeleton />;'));
});

Deno.test('wiring: the tab draws the held view whole (scoreboard, notice, rows, card) and the placeholder only when nothing is held', () => {
  const tab = strip(SOURCES['app/(tabs)/matchup.tsx']);
  assert(tab.includes("const rosterDrawn = roster.ledgerStatus === 'ready' && roster.slots.status === 'ready' && !!roster.ledger && derived?.view.kind === 'scoreboard' && !!derived.live.opp && !!m.raw && !!ledgers?.opp;"));
  assert(tab.includes('key: rosterHoldKey(activeLeagueId, fv?.week, fv?.weekEnd),'));
  assert(tab.includes('pending: oppOpenPending,') && tab.includes('drawn: rosterDrawn,') && tab.includes('value: { derived, raw: m.raw, ledgers },'));
  assert(tab.includes('holdRef.current = hold.held;'), 'carried render to render; gone with the screen');
  assert(tab.includes('derived={shown.derived}') && tab.includes('raw={shown.raw}') && tab.includes('ledgers={shown.ledgers}'), 'totals, rows and the card\'s prices from one view');
  assert(tab.includes('oppOpenPending={hold.placeholder}'));
  assert(tab.includes('waitingToPrice(shown.derived.live.opp.waiting'), 'a held row\'s card keeps its price read');
});

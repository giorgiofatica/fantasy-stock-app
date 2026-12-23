/**
 * The Design Lead's follow-up 2 (2026-12-22): what the opponent's half draws before the league's trades are in.
 *
 * FIRST LOAD (no ledger yet): the roster is its loading placeholder (RosterRowsSkeleton: MatchupRoster draws no rows until
 * ledgerStatus is 'ready'), so nothing false. A FAILED read: "Couldn't load this matchup" + MONEY_COPY.loadRetryMessage + Try again
 * (LoadFailure, roster.retry), never an endless wait.
 *
 * THE FALSE STATE (proved below): the league ledger is a cached read. One read before this week's open (cached since last week) cannot
 * say what the opponent held at the open, so it is re-read once (useLedgerSeesOpen) — and while that re-read was on its way the roster
 * drew from the old ledger WITHOUT the opponent's waiting stocks: their slot read "Empty" (a slotted league) or their row was missing.
 * Now that window keeps the loading placeholder (openLedgerState 'stale' → MatchupRoster oppPending), until the re-read lands.
 */
import { assert, assertEquals } from 'jsr:@std/assert';
import { askForOpen, askedAtForOpen, openLedgerState } from '../lib/game/weekStartWaiting.ts';
import { buildRosterView } from '../lib/game/matchupRosterView.ts';
import { fixtureLedger, fixtureSlots } from '../lib/game/matchupFixture.ts';
import { GIANLUIGI_HOLDINGS, ROBERTO_HOLDINGS } from '../lib/home/homeFixtureData.ts';
import { SOURCES } from './sourceManifest.generated.ts';

const strip = (src: string) => src.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
const OPEN = '2026-12-21T14:30:00Z';
const openMs = Date.parse(OPEN);
const FRIDAY = Date.parse('2026-12-18T20:00:00Z');

// The 'waiting' capture fixture's league: Gianluigi's JPM (Finance) held at the open with no week-start row yet.
const ME = 'roberto';
const OPP = 'gianluigi';
const ledger = fixtureLedger('waiting', ME, OPP);
const slots = fixtureSlots('waiting', ME, OPP)!;
const lineup = (rows: { symbol: string }[], skip: string) => rows.filter((r) => r.symbol !== skip).map((r) => ({ symbol: r.symbol, cents: 100 }));
const rosterWith = (oppDashed: string[]) => buildRosterView({
  me: { userId: ME, lineup: lineup(ROBERTO_HOLDINGS, 'AAPL'), snapshots: [], trades: [], unpriced: ['AAPL'] },
  opp: { userId: OPP, lineup: lineup(GIANLUIGI_HOLDINGS, 'JPM'), snapshots: [], trades: [], unpriced: oppDashed },
  activity: ledger.activity, names: ledger.symbol_names, slots: slots.slots, slotOf: slots.bySide, closes: [], bars: {}, barsAt: new Date(openMs + 3_600_000),
});
const finance = (v: ReturnType<typeof rosterWith>) => v.groups.find((g) => g.label?.startsWith('Finance'))!;

Deno.test('PROOF (the false state): drawn from a ledger read before the open, the opponent\'s waiting JPM is gone and its slot reads "Empty"', () => {
  // A stale ledger: matchup.tsx folds no opponent waiting stocks (opp = []), so the roster's opponent list has no JPM.
  const stale = finance(rosterWith([]));
  assertEquals(stale.rows.map((r) => r.right), [null], 'Finance, their side: an open slot (RosterRow draws it dashed, "Empty")');
  assert(stale.label !== null, 'a labelled group: markEmpty is on (MatchupRoster: markEmpty={g.label !== null})');
  // Once the fresh ledger lands, the same slot is their JPM with "–".
  const fresh = finance(rosterWith(['JPM']));
  assertEquals(fresh.rows.map((r) => r.right && [r.right.symbol, r.right.weekGain]), [['JPM', null]]);
});

Deno.test('openLedgerState: a ledger read before the open, once the open has passed, is STALE (the roster waits for the re-read)', () => {
  assertEquals(openLedgerState(FRIDAY, OPEN, { openPassed: true }), 'stale');
  assertEquals(openLedgerState(openMs, OPEN, { openPassed: true }), 'sees');
  assertEquals(openLedgerState(openMs + 1, OPEN, { openPassed: true }), 'sees');
});

Deno.test('openLedgerState: nothing to wait for before the open, with no read time, or with no readable open', () => {
  assertEquals(openLedgerState(FRIDAY, OPEN, { openPassed: false }), 'none', 'before the open nothing can be waiting for it');
  assertEquals(openLedgerState(null, OPEN, { openPassed: true }), 'none', 'still loading / failed: the roster\'s own skeleton or failure');
  assertEquals(openLedgerState(FRIDAY, null, { openPassed: true }), 'none');
  assertEquals(openLedgerState(FRIDAY, 'garbled', { openPassed: true }), 'none');
  assertEquals(openLedgerState(Number.NaN, OPEN, { openPassed: true }), 'none');
});

Deno.test('openLedgerState: never an endless wait — a ledger requested after the one re-read was asked sees the open (a slow phone clock)', () => {
  // The phone runs 3 minutes behind: the re-read lands at server 14:31, which the phone stamps 14:28 (before the open).
  const askedAt = openMs - 4 * 60_000;
  const reread = openMs - 3 * 60_000;
  assertEquals(openLedgerState(reread, OPEN, { openPassed: true, askedAtMs: askedAt }), 'sees');
  assertEquals(openLedgerState(askedAt - 1, OPEN, { openPassed: true, askedAtMs: askedAt }), 'stale', 'a read from before the ask is still the old one');
});

Deno.test('askForOpen: one re-read per (league, open) per session, and when it was asked', () => {
  const asked = new Map<string, number>();
  assertEquals(askForOpen(asked, 'L1', OPEN, 5), true);
  assertEquals(askForOpen(asked, 'L1', OPEN, 9), false);
  assertEquals(askedAtForOpen(asked, 'L1', OPEN), 5, 'the first ask\'s time stands');
  assertEquals(askForOpen(asked, 'L2', OPEN, 7), true);
  assertEquals(askedAtForOpen(asked, 'L3', OPEN), undefined);
});

Deno.test('wiring: the roster keeps its placeholder while pending; a failed re-read is the roster\'s failed read (Try again)', () => {
  const hook = strip(SOURCES['lib/money/usePortfolioLedger.ts']);
  assert(hook.includes("if (!leagueId || !weekStart || state !== 'stale') return;\n    if (askForOpen(askedForRoster, leagueId, weekStart, Date.now())) invalidatePortfolioLedger(leagueId);"));
  assert(hook.includes("return { sees: state === 'sees', pending: !!leagueId && state === 'stale' };"));
  const tab = strip(SOURCES['app/(tabs)/matchup.tsx']);
  assert(tab.includes('const openPassed = !!(weekOpen && m.raw && m.raw.now.getTime() >= Date.parse(weekOpen));'), 'the server\'s clock (Home\'s fetch)');
  assert(tab.includes('const { sees: ledgerSeesOpen, pending: oppOpenPending } = useLedgerOpen(SEAM_ON ? null : activeLeagueId, roster.ledgerReadAt, weekOpen, openPassed);'));
  assert(tab.includes('live: liveKind,') && tab.includes('oppOpenPending={hold.placeholder}'), 'live views only, and only when nothing is held (rosterHold)');
  assert(tab.includes('oppPending={oppOpenPending}'));
  const roster = strip(SOURCES['components/game/MatchupRoster.tsx']);
  const fail = roster.indexOf("if (roster.ledgerStatus === 'error' || roster.slots.status === 'error') {\n    return <LoadFailure title=\"Couldn't load this matchup\" message={MONEY_COPY.loadRetryMessage} onRetry={roster.retry} />;");
  const wait = roster.indexOf('if (!view || oppPending) return <RosterRowsSkeleton />;');
  assert(fail >= 0 && wait > fail, 'a failed read is checked first: Try again, never the placeholder forever');
  const body = roster.slice(roster.indexOf('const ready = roster.ledgerStatus'));
  assertEquals(body.match(/\boppPending\b/g)?.length, 1, 'pending is read in ONE place, after the failure check');
});

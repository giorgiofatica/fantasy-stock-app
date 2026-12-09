/**
 * The game screens' calls, through the capture seam (3c). With the seam off these
 * are exactly the real calls (supabase.rpc, functions.invoke, a leagues update).
 * With the seam on (dev build and EXPO_PUBLIC_GAME_SEAM=1), a call with a fixture
 * returns the fixture and makes NO real call. A call with no fixture is real.
 */
import { supabase } from '../supabase';
import { CAPTURE_CONFIRM_REFUSAL, CAPTURE_DRAFT_REFUSAL, CAPTURE_INVITE, DELETED_SEAT_FIXTURE, SEAM_ON, captureFailsOnce } from './devSeam';
import { INVITE_SLOW_MS } from './devSeamGate';
import { SEAM_NEW_LEAGUE_ID, fixtureFor, invokeFixtureFor } from './seamFixtures';
import { SEAM_ME, parseRecapFixture, seamTableRows, seamWeekClosed, type SeamTableName } from './seamTables';
import { markFixtureRenewed } from '../shell/devFixture';
import { markFixtureAnswer } from './renewalFixture';
import { draftRoomClockRead, parseDraftRoomVariant, roomVariantAfterAutoPick } from './seamRoom';
import { FIXTURE_TAKEOVER_CODE, parseTakeoverFixture, seatify, takeoverFixtureFor, takeoverInviteFixture } from './seamAccountDeletion';
import { pendingTakeover } from '../invite/pendingTakeoverStore';
import { crestFixtureRpc } from '../crests/crestFixture';
import { crestState, crestifyFixture } from '../crests/devCrestFixture';
import { parseStocksKnob, seamStocksRead, seamStockPrices, seamListPreview, seamTickerQuote, seamTopMoversRead, seamWatchlistRead, seamWatchlistWrite } from '../stocks/seamStocks';

/** DEV captures (account deletion): the seat reads as the label (EXPO_PUBLIC_DELETED_SEAT=1) and the takeover answers (EXPO_PUBLIC_TAKEOVER_FIXTURE). Seam only. */
const DELETED_SEAT = DELETED_SEAT_FIXTURE;
const TAKEOVER_FIXTURE = SEAM_ON ? parseTakeoverFixture(process.env.EXPO_PUBLIC_TAKEOVER_FIXTURE) : null;
// The knob raises the REAL pending-takeover store once per launch; the root layout then opens the real landing.
// The shared https link previews by itself; only 'tap' captures the SCHEME origin (a link that waits for the person's tap).
if (TAKEOVER_FIXTURE) pendingTakeover.capture(FIXTURE_TAKEOVER_CODE, TAKEOVER_FIXTURE === 'tap' ? 'scheme' : 'https');

/** DEV captures (crests): EXPO_PUBLIC_CREST_FIXTURE answers the four crest reads in memory and puts a crest beside every fixture manager
 * (lib/crests/crestFixture.ts). Seam only. */

/** EXPO_PUBLIC_DRAFT_ROOM_FIXTURE: how far the board's draft has gone (seamRoom.ts).
 * 'turn_arrives' moves on once, when the room's auto-pick backstop reaches the seam. */
const DRAFT_ROOM_FIXTURE = SEAM_ON ? process.env.EXPO_PUBLIC_DRAFT_ROOM_FIXTURE : undefined;
let roomVariant = parseDraftRoomVariant(DRAFT_ROOM_FIXTURE);

/** DEV captures (lib/game/slotFixture.ts): EXPO_PUBLIC_SLOT_FIXTURE=refuse makes the fixture server refuse check_setup (budget_infeasible). Seam only. */
const SLOT_REFUSE = SEAM_ON ? process.env.EXPO_PUBLIC_SLOT_FIXTURE === 'refuse' : false;

/** The other capture knobs the seam's fixtures read. Seam only: a release build never consults the env. */
const DRAFT_START_FIXTURE = SEAM_ON ? process.env.EXPO_PUBLIC_DRAFT_START_FIXTURE : undefined;
const LEAVE_FIXTURE = SEAM_ON ? process.env.EXPO_PUBLIC_LEAVE_FIXTURE : undefined;
const HOME_FIXTURE_KNOB = SEAM_ON ? process.env.EXPO_PUBLIC_HOME_FIXTURE : undefined;
const SCORED_OUTCOME_KNOB = SEAM_ON ? process.env.EXPO_PUBLIC_SCORED_OUTCOME : undefined;
const LEAGUE_FIXTURE_KNOB = SEAM_ON ? process.env.EXPO_PUBLIC_LEAGUE_FIXTURE : undefined;
const QUEUE_FIXTURE = SEAM_ON ? process.env.EXPO_PUBLIC_QUEUE_FIXTURE : undefined;
const RECAP_FIXTURE = SEAM_ON ? process.env.EXPO_PUBLIC_RECAP_FIXTURE : undefined;
/** The Stocks tab's captures (lib/stocks/seamStocks.ts): the list's read and the live quote. Seam only. */
const STOCKS_FIXTURE = SEAM_ON ? process.env.EXPO_PUBLIC_STOCKS_FIXTURE : undefined;
const STOCKS_KNOB = parseStocksKnob(STOCKS_FIXTURE);
/** The `marketclosed` capture knob: the Stocks tab reads the market as closed (false without the seam, so a release build never reads it). */
export const SEAM_MARKET_CLOSED = STOCKS_KNOB.marketClosed;
import { parseClaimsKnob, seamClaimsRpc } from '../claims/seamClaims';
import { saveLeagueSlots, type SlotDraft } from '../categoryData';

/** The claim screens' captures (lib/claims/seamClaims.ts). Seam only. */
const CLAIMS_FIXTURE = SEAM_ON ? process.env.EXPO_PUBLIC_CLAIMS_FIXTURE : undefined;
const CLAIMS_KNOB = parseClaimsKnob(CLAIMS_FIXTURE);
/** The `lockedrow` capture knob: the first claim reads as locked on screen (false without the seam). */
export const SEAM_CLAIM_LOCKED_ROW = CLAIMS_KNOB.lockedRow;
/** The `peekreset` capture knob: forget at launch that the swipe's one-time peek has played (false without the seam). */
export const SEAM_CLAIM_PEEK_RESET = CLAIMS_KNOB.peekReset;
/** The `holdslow` capture knob: the claims row's press-and-hold lift waits 1500 ms (false without the seam). */
export const SEAM_CLAIM_HOLD_SLOW = CLAIMS_KNOB.holdSlow;

/** The error a read answers with when EXPO_PUBLIC_CAPTURE_FAIL_ONCE names it (its first call only). */
const FAIL_ONCE_ERROR = { message: 'fixture: this read fails once (EXPO_PUBLIC_CAPTURE_FAIL_ONCE)', details: '', hint: '', code: 'FIXTURE', name: 'PostgrestError' };

/** The queue the seam's set_draft_queue last "stored", read back by the next draft_queue read (seam only). Without it
 * the fixture read answered the same three stocks after every save, so a queue that saves as you go snapped back to
 * them on the re-read that follows each save (lib/game/queueAutosave.ts). */
let seamStoredQueue: string[] | null = null;

export async function seamRpc(name: string, args: Record<string, unknown>) {
  if (SEAM_ON) {
    if (captureFailsOnce(name)) return { data: null, error: FAIL_ONCE_ERROR, count: null, status: 500, statusText: 'fixture' };
    // DRAFT_ROOM_FIXTURE=loading: the room's clock read never answers, so its skeleton stays up for the capture.
    if (name === 'get_draft_clock' && draftRoomClockRead(roomVariant) === 'pending') return new Promise<never>(() => {});
    // The member's own invite code (loading captures): never answers, or answers late; else the fixture below.
    if (name === 'my_league_invite' && CAPTURE_INVITE === 'pending') return new Promise<never>(() => {});
    if (name === 'my_league_invite' && CAPTURE_INVITE === 'slow') await new Promise((resolve) => setTimeout(resolve, INVITE_SLOW_MS));
    if (name === 'create_takeover_invite') return takeoverInviteFixture();
    if (crestState) {
      const c = crestFixtureRpc(crestState, name, args);
      if (c) return { ...c, count: null, status: c.error ? 400 : 200, statusText: 'fixture' };
    }
    if (name === 'get_league_available_stocks') {
      // The Stocks list: the catalogue's page, or (knobs) a read that never answers / fails / answers nothing.
      const read = seamStocksRead(args, STOCKS_KNOB);
      if (!read) return new Promise<never>(() => {});
      return { ...read, count: null, status: read.error ? 500 : 200, statusText: 'fixture' };
    }
    if (name === 'get_league_top_movers') {
      // Top movers: the ranking, or (knobs) a read that never answers / fails / is paced / answers nothing / is old.
      const read = seamTopMoversRead(STOCKS_KNOB, Date.now());
      if (!read) return new Promise<never>(() => {});
      return { ...read, count: null, status: read.error ? 500 : 200, statusText: 'fixture' };
    }
    if (name === 'get_league_watchlist' || name === 'set_watchlist') {
      // The watchlist: an in-memory saved set that a star changes as the server would; knobs make a read or a save fail, refuse or hang.
      const read = name === 'get_league_watchlist' ? seamWatchlistRead(STOCKS_KNOB) : seamWatchlistWrite(args, STOCKS_KNOB);
      if (!read) return new Promise<never>(() => {});
      return { ...read, count: null, status: read.error ? 500 : 200, statusText: 'fixture' };
    }
    {
      // Claims, Activity and the Claims report (lib/claims/seamClaims.ts): an in-memory pending list the writes change.
      const read = seamClaimsRpc(name, args, CLAIMS_KNOB, SEAM_ME);
      if (read) return { ...read, count: null, status: read.error ? 500 : 200, statusText: 'fixture' };
    }
    const f = fixtureFor(name, args, roomVariant, DRAFT_START_FIXTURE);
    // A renewal adds Season 2 to the fixture league list, as the real list would.
    if (f && name === 'renew_league') markFixtureRenewed();
    // An answer moves the fixture roster's caller, as the real roster would.
    if (f && name === 'respond_to_renewal') markFixtureAnswer(args.p_response);
    if (f && name === 'set_draft_queue') seamStoredQueue = Array.isArray(args.p_symbols) ? (args.p_symbols as string[]).slice() : [];
    if (f) return seatify(crestifyFixture(f), DELETED_SEAT);
  }
  return supabase.rpc(name, args);
}

export async function seamInvoke(fn: string, opts: { body: Record<string, unknown> }) {
  if (SEAM_ON) {
    if (fn === 'validate-and-record-pick' && opts.body.action === 'auto_pick') roomVariant = roomVariantAfterAutoPick(roomVariant);
    if (fn === 'join-league') {
      const t = takeoverFixtureFor(opts.body, TAKEOVER_FIXTURE);
      if (t) return t as { data: unknown; error: null };
    }
    if (SLOT_REFUSE && fn === 'draft-control' && opts.body.action === 'check_setup') return { data: { ok: false, reason: 'budget_infeasible' }, error: null };
    if (fn === 'quote' && Array.isArray(opts.body.symbols)) {
      // The Stocks list's live prices: the catalogue's example prices (or none: a row's "–"); never a stored price.
      const prices = STOCKS_KNOB.noPrice ? {} : seamStockPrices();
      const asked = (opts.body.symbols as string[]).map((x) => String(x).toUpperCase());
      if (asked.every((x) => x in seamStockPrices() || STOCKS_KNOB.noPrice)) {
        return { data: { prices: Object.fromEntries(asked.filter((x) => x in prices).map((x) => [x, (prices as Record<string, number>)[x]])) }, error: null };
      }
    }
    if (fn === 'record-trade' && opts.body.action === 'preview' && Array.isArray(opts.body.rows)) {
      // The Watching rows' slot lines: the list preview (one call per screen).
      return seamListPreview(opts.body, STOCKS_KNOB);
    }
    if (fn === 'ticker-quotes' && typeof opts.body.symbol === 'string') {
      // The Watching rows' single-symbol lookup (price and previous close): the catalogue's example prices.
      return seamTickerQuote(opts.body.symbol, STOCKS_KNOB);
    }
    const f = invokeFixtureFor(fn, opts.body, DRAFT_START_FIXTURE, LEAVE_FIXTURE, CAPTURE_CONFIRM_REFUSAL, CAPTURE_DRAFT_REFUSAL);
    if (f) return seatify(f, DELETED_SEAT);
  }
  return supabase.functions.invoke(fn, opts);
}

/** A league update (League settings, the playoff-teams stepper). It selects the
 * updated row's id, so the caller can tell a real write from a 0-row no-op (an
 * update that matches nothing resolves with no error: check it with
 * updatedOneRow). With the seam on it "updates" the one fixture row and writes nothing. */
export async function seamUpdateLeague(id: string, patch: Record<string, unknown>) {
  if (SEAM_ON) return { data: [{ id }], error: null };
  return supabase.from('leagues').update(patch).eq('id', id).select('id');
}

/** A table read through the seam: the fixture rows when the seam is on, else the real query. */
export async function seamTable<T>(
  name: SeamTableName,
  real: () => PromiseLike<{ data: T[] | null; error: unknown; count?: number | null }>,
): Promise<{ data: T[] | null; error: unknown; count?: number | null }> {
  // Week 6 closes in the Home fixtures that score it (EXPO_PUBLIC_HOME_FIXTURE=scored, …).
  if (SEAM_ON && captureFailsOnce(name)) return { data: null, error: FAIL_ONCE_ERROR, count: null };
  if (SEAM_ON && name === 'draft_queue' && seamStoredQueue) {
    const stored = seamStoredQueue.map((symbol, i) => ({ symbol, position: i + 1 }));
    return { data: stored as T[], error: null, count: stored.length };
  }
  const rows = seamTableRows(SEAM_ON, name, roomVariant, {
    weekClosed: seamWeekClosed(HOME_FIXTURE_KNOB),
    bye: HOME_FIXTURE_KNOB === 'bye',
    lost: HOME_FIXTURE_KNOB === 'scored' && SCORED_OUTCOME_KNOB === 'lost',
    // The League fixture's playoffs in progress: the Wild card scored, the Semifinals not yet.
    playoffsLive: LEAGUE_FIXTURE_KNOB === 'playoffs_live',
    // The queue row's captures: the board's queue instead of AAPL, CRM, V.
    queueRow: QUEUE_FIXTURE === 'row',
    // The Matchup recap's season (EXPO_PUBLIC_RECAP_FIXTURE, seamTables.seasonMatchups).
    recap: parseRecapFixture(RECAP_FIXTURE),
  });
  if (rows) return { data: seatify(rows, DELETED_SEAT) as T[], error: null, count: rows.length };
  return real();
}

/** The create-league insert. With the seam on it returns a fixture league and writes nothing. */
export async function seamInsertLeague(row: Record<string, unknown>) {
  if (SEAM_ON) {
    return { data: { ...row, id: SEAM_NEW_LEAGUE_ID }, error: null } as { data: Record<string, unknown> & { id: string }; error: null };
  }
  return supabase.from('leagues').insert(row).select().single();
}

/** The commissioner's membership row. With the seam on it succeeds and writes nothing. */
export async function seamInsertMember(row: Record<string, unknown>) {
  if (SEAM_ON) return { error: null };
  return supabase.from('league_members').insert(row);
}

/** Replace a league's slots. With the seam on it succeeds and writes nothing. */
export async function seamSaveLeagueSlots(leagueId: string, slots: SlotDraft[]): Promise<void> {
  if (SEAM_ON) return;
  return saveLeagueSlots(leagueId, slots);
}

/**
 * The capture seam, wired to the app's globals (3c). `SEAM_ON` is the dev build AND
 * EXPO_PUBLIC_GAME_SEAM='1'. Production never sees a fixture response. The gate
 * itself lives in devSeamGate.ts, where it is tested.
 */
import { createFailOnce, parseInviteCapture, seamActive, type InviteCapture } from './devSeamGate';
import { parseMatchupFixture, type MatchupFixtureVariant } from './matchupFixture';
import { parseLeagueFixture, type LeagueFixture } from './leagueFixture';

export const SEAM_ON: boolean = seamActive(typeof __DEV__ !== 'undefined' ? __DEV__ : false, process.env.EXPO_PUBLIC_GAME_SEAM);

/** The Matchup capture fixture's variant (EXPO_PUBLIC_MATCHUP_FIXTURE; matchupFixture.ts). Read
 * here, beside SEAM_ON, so matchupFixture.ts stays pure for tests-deno. */
export const MATCHUP_FIXTURE_VARIANT: MatchupFixtureVariant = SEAM_ON ? parseMatchupFixture(process.env.EXPO_PUBLIC_MATCHUP_FIXTURE) : parseMatchupFixture(undefined);

/** The League tab's capture fixture (EXPO_PUBLIC_LEAGUE_FIXTURE; leagueFixture.ts), seam only. */
export const LEAGUE_FIXTURE_VARIANT: LeagueFixture | null = SEAM_ON ? parseLeagueFixture(process.env.EXPO_PUBLIC_LEAGUE_FIXTURE) : null;

/** The Portfolio capture's stake mode (EXPO_PUBLIC_PORTFOLIO_STAKE: budget_cap, budget_null — a budget cap whose budget_amount is NULL, price_tiers;
 * anything else = fixed_notional, the Matchup fixture's own league). Capture only. */
const PORTFOLIO_STAKE_KNOB = SEAM_ON ? process.env.EXPO_PUBLIC_PORTFOLIO_STAKE : undefined;
export const PORTFOLIO_STAKE_VARIANT: 'fixed_notional' | 'budget_cap' | 'budget_null' | 'price_tiers' =
  PORTFOLIO_STAKE_KNOB === 'budget_cap' || PORTFOLIO_STAKE_KNOB === 'price_tiers' || PORTFOLIO_STAKE_KNOB === 'budget_null'
    ? PORTFOLIO_STAKE_KNOB
    : 'fixed_notional';

/** DEV captures (account deletion): a seat reads as the deleted-seat label (EXPO_PUBLIC_DELETED_SEAT=1). Seam only. */
export const DELETED_SEAT_FIXTURE: boolean = SEAM_ON && process.env.EXPO_PUBLIC_DELETED_SEAT === '1';

/** Capture only: hold Portfolio's seam ledger this long (its loading state) — EXPO_PUBLIC_CAPTURE_DELAY_MS. */
export const CAPTURE_DELAY_MS: number = SEAM_ON ? Number(process.env.EXPO_PUBLIC_CAPTURE_DELAY_MS) || 0 : 0;
/** Capture only: the seam ledger read fails (Portfolio's failed state) — EXPO_PUBLIC_CAPTURE_FAIL=1. */
export const CAPTURE_FAIL: boolean = SEAM_ON && process.env.EXPO_PUBLIC_CAPTURE_FAIL === '1';
/** Capture only: the named seam read fails on its FIRST call and answers after (EXPO_PUBLIC_CAPTURE_FAIL_ONCE=<read key>[,...];
 * devSeamGate.ts), so a load-failure card's Try again can be tapped and seen to recover. Seam only: inert in production. */
export const captureFailsOnce: (key: string) => boolean = createFailOnce(SEAM_ON, process.env.EXPO_PUBLIC_CAPTURE_FAIL_ONCE);
/** Capture only: how the seam answers `my_league_invite` (EXPO_PUBLIC_CAPTURE_INVITE=pending|slow; devSeamGate.ts), for the invite code's
 * loading look. Seam only: inert in production. */
export const CAPTURE_INVITE: InviteCapture | null = parseInviteCapture(SEAM_ON, process.env.EXPO_PUBLIC_CAPTURE_INVITE);
/** Capture only: record-trade's refusal for the review's refusal captures (EXPO_PUBLIC_CAPTURE_REFUSAL,
 * e.g. trade_conflict, market_closed). Unset: the seam's submit succeeds (and never writes). */
export const CAPTURE_REFUSAL: string | null = SEAM_ON ? process.env.EXPO_PUBLIC_CAPTURE_REFUSAL || null : null;
/** Capture only: the server's fit answers for the sell-to-buy captures (EXPO_PUBLIC_SWAP_FIXTURE: room | noslot | nocover; see swapStandIn.ts). */
export const SWAP_FIXTURE: string | null = SEAM_ON ? process.env.EXPO_PUBLIC_SWAP_FIXTURE || null : null;
/** Capture only: draft-control's confirm_roster is refused with this reason (EXPO_PUBLIC_CAPTURE_CONFIRM_REFUSAL, e.g.
 * playoff_teams_exceeds_members), for the blockers card's refusal capture. Seeded in the seam's response only; unset
 * (or the seam off): the reconfirm saves, and production never reads it. */
export const CAPTURE_CONFIRM_REFUSAL: string | null = SEAM_ON ? process.env.EXPO_PUBLIC_CAPTURE_CONFIRM_REFUSAL || null : null;
/** Capture only: the draft's server answers one REFUSAL (EXPO_PUBLIC_CAPTURE_DRAFT_REFUSAL; seamFixtures.captureDraftRefusal), so the draft
 * room's and the lobby's quiet states can be gated visually: `stalled` (auto-pick finds no legal stock: the stalled card),
 * `price_unavailable` (auto-pick is waiting for prices), `draft_start_retrying` (the start at 0:00 is retrying). Seeded in the seam's
 * response only; unset (or the seam off) answers as before, and production never reads it. */
export const CAPTURE_DRAFT_REFUSAL: string | null = SEAM_ON ? process.env.EXPO_PUBLIC_CAPTURE_DRAFT_REFUSAL || null : null;
/** Capture only: your draft happened today (Thu 6 PM ET, after the close) — Portfolio's one-point
 * Season line (EXPO_PUBLIC_CAPTURE_DRAFT_TODAY=1). */
export const CAPTURE_DRAFT_TODAY: boolean = SEAM_ON && process.env.EXPO_PUBLIC_CAPTURE_DRAFT_TODAY === '1';
/** Capture only: the Home excerpt's other managers (Paolo M., Luca V.) hold Gianluigi's fixture roster too, so a tap on
 * their row opens a team that loads (EXPO_PUBLIC_CAPTURE_TEAMS=1; the leaguemate team view). */
export const CAPTURE_TEAMS: boolean = SEAM_ON && process.env.EXPO_PUBLIC_CAPTURE_TEAMS === '1';

/** Capture only (EXPO_PUBLIC_CAPTURE_WAITING=1): every stock's quote reply says "waiting", the state the added hours put a rarely
 * traded stock in (the stock sheet's waiting lines). The value can instead be an ISO time, taken as the reply's last trade
 * (default 2026-09-23 12:58 PM PT), to shoot the same-day / weekday / older "Last trade" forms. Sets the REAL input, the reply's fields. */
const WAITING_RAW: string | undefined = SEAM_ON ? process.env.EXPO_PUBLIC_CAPTURE_WAITING : undefined;
export const CAPTURE_WAITING: boolean = !!WAITING_RAW && WAITING_RAW !== '0';
export const CAPTURE_WAITING_AS_OF: string = WAITING_RAW && Number.isFinite(Date.parse(WAITING_RAW)) ? WAITING_RAW : '2026-09-23T19:58:00Z';

/** Capture only: every price mirrored below its draft price — the loss stress (EXPO_PUBLIC_CAPTURE_LOSS=1). */
export const CAPTURE_LOSS: boolean = SEAM_ON && process.env.EXPO_PUBLIC_CAPTURE_LOSS === '1';

/** Capture only (finished-season Portfolio's frozen proof, EXPO_PUBLIC_CAPTURE_SEASON_LATER): the week-6 final's Thursday and Friday
 * closes are in the bars (1), and also (2) the clock moves on to Thu Oct 8 while every stock keeps trading after the season (closes and
 * live quotes 15% higher). A season that is over must read the same under 1 and 2. Unset (0): as before. Seam only: inert in production. */
export const CAPTURE_SEASON_LATER: 0 | 1 | 2 = SEAM_ON ? (process.env.EXPO_PUBLIC_CAPTURE_SEASON_LATER === '2' ? 2 : process.env.EXPO_PUBLIC_CAPTURE_SEASON_LATER === '1' ? 1 : 0) : 0;

/** Capture only (the value line with missing bars, EXPO_PUBLIC_CAPTURE_BARS; lib/money/portfolioSeam.parseBarsFault): the raw
 * knob, seam only. Production never reads it. */
export const CAPTURE_BARS: string | null = SEAM_ON ? process.env.EXPO_PUBLIC_CAPTURE_BARS || null : null;

/**
 * joinFixtureGate: the PURE half of the Join screen's dev-only fixture seam
 * (same split as lib/home/homeFixtureData.ts vs lib/home/devFixture.ts: this
 * file never mentions `__DEV__`, so Deno can import and test it; the one
 * file that reads `__DEV__` and the env var is ./devFixture.ts).
 *
 * A fixture stands in for the SERVER, not for the screen: it returns the
 * exact bodies preview-league and join-league return, so the real
 * interpretPreview / interpretJoin / previewView code and the real screen run
 * on top of it. Every join state is reachable (prefill + tap Find league)
 * without a real code and without a real join. Nothing is ever written.
 *
 *   EXPO_PUBLIC_JOIN_FIXTURE=<state>  (apps/mobile/.env.local, gitignored)
 */

export type JoinFixture =
  | 'typing'      // code entry, "SERIEA" typed, no network
  | 'checking'    // Find league never answers: the spinner holds
  | 'bad'         // no league has the code
  | 'preview'     // joinable; Join succeeds
  | 'full'
  | 'drafted'      // a completed draft (draft_started)
  | 'drafting'     // a draft under way (draft_started, status in_progress)
  | 'member'      // already_member; Open the league works
  | 'expired'
  | 'season_over'
  | 'left'        // the optional left_league reason (flag a)
  | 'offline'     // no connection
  | 'rate_limited'
  | 'join_race'   // joinable at the preview, then the league fills before Join
  | 'preview_hangs' // the FIRST preview never answers (until the short fixture deadline), then every retry answers
  | 'join_hangs'    // the FIRST join never answers (until the short fixture deadline), then the retry joins
  | 'list_late';    // the join answers at once; the league list behind "You're in" lands late (Go to the league spins)

export const JOIN_FIXTURES: readonly JoinFixture[] = [
  'typing', 'checking', 'bad', 'preview', 'full', 'drafted', 'drafting', 'member', 'expired',
  'season_over', 'left', 'offline', 'rate_limited', 'join_race', 'preview_hangs', 'join_hangs', 'list_late',
];

/**
 * The only way a fixture turns on: a development build (`isDev`) AND a
 * recognised value. Release bundles pass `isDev` false, so every input,
 * recognised or not, resolves to null.
 */
export function resolveJoinFixture(isDev: boolean, raw: string | undefined): JoinFixture | null {
  if (!isDev) return null;
  return raw && (JOIN_FIXTURES as readonly string[]).includes(raw) ? (raw as JoinFixture) : null;
}

/** The code a fixture prefills (the board's Serie A Traders code). */
export function fixturePrefill(f: JoinFixture): string {
  return f === 'typing' ? 'SERIEA' : f === 'bad' ? 'SERIAE7' : 'SERIEA7';
}

/** Long enough to see the loading state in a capture. */
export const FIXTURE_NETWORK_MS = 900;

/**
 * The hang fixtures show the RECOVERED states of workstream 2's time limits (lib/invite/joinDeadlines.ts). A hang is a request
 * that never answers, so it runs through the REAL deadline code with a short fixture deadline instead of the 15 s one: the
 * timeout, the existing error screen and the retry are the real ones. `attempt` counts from 0; only the first attempt hangs.
 */
export const FIXTURE_DEADLINE_MS = 3000;
/** How long the league list stays "late" behind "You're in" under `list_late`. */
export const FIXTURE_LIST_LATE_MS = 8000;

export function fixtureHangs(f: JoinFixture, call: 'preview' | 'join', attempt: number): boolean {
  if (attempt !== 0) return false;
  return (f === 'preview_hangs' && call === 'preview') || (f === 'join_hangs' && call === 'join');
}

/** Whether the list behind "You're in" lands late (the Go button then spins until it does). */
export function fixtureListLate(f: JoinFixture): boolean {
  return f === 'list_late';
}

/** A supabase-js-shaped failure (FunctionsHttpError / FunctionsFetchError) for the error fixtures. */
export type FixtureInvokeError = { name: string; context?: { status: number } };

const SERIE_A = {
  name: 'Serie A Traders',
  league_type: 'matchup',
  num_participants: 8,
  current_members: 6,
  budget_mode: 'no-budget',
  budget_amount: null,
  stake_mode: 'fixed_notional',
  notional_per_slot: 2000,
  duration_days: null,
  num_weeks: 10,
  // Sat Oct 10 2026, 7:00 PM ET.
  draft_date: '2026-10-10T23:00:00Z',
  draft_status: 'not_started',
};

function preview(reason: string | null, league: Partial<typeof SERIE_A> = {}) {
  return { found: true, joinable: reason === null, reason, league: { ...SERIE_A, ...league } };
}

/** What preview-league answers for a fixture. `checking` never resolves (caller's job). */
export function fixturePreviewResponse(f: JoinFixture): { data: unknown; error: FixtureInvokeError | null } {
  switch (f) {
    case 'bad': return { data: { found: false, reason: 'invalid_code' }, error: null };
    case 'full': return { data: preview('league_full', { current_members: 8 }), error: null };
    case 'drafted': return { data: preview('draft_started', { draft_status: 'completed' }), error: null };
    case 'drafting': return { data: preview('draft_started', { draft_status: 'in_progress' }), error: null };
    case 'member': return { data: preview('already_member'), error: null };
    case 'expired': return { data: preview('invite_expired'), error: null };
    case 'season_over': return { data: preview('season_completed', { draft_status: 'completed' }), error: null };
    case 'left': return { data: preview('left_league'), error: null };
    case 'offline': return { data: null, error: { name: 'FunctionsFetchError' } };
    case 'rate_limited': return { data: null, error: { name: 'FunctionsHttpError', context: { status: 429 } } };
    default: return { data: preview(null), error: null };
  }
}

/** What join-league answers. Only `preview` joins; `member` opens; `join_race` refuses. */
export function fixtureJoinResponse(f: JoinFixture): { data: unknown; error: FixtureInvokeError | null } {
  const league = { id: '00000000-0000-4000-8000-000000000001', name: SERIE_A.name };
  switch (f) {
    case 'member': return { data: { ok: false, reason: 'already_member', league }, error: null };
    case 'join_race': return { data: { ok: false, reason: 'league_full' }, error: null };
    default: return { data: { ok: true, league }, error: null };
  }
}

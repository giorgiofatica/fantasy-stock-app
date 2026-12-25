/**
 * Crests: the capture fixture (DEV only; the game seam, lib/game/seamCalls.ts). Pure, for tests-deno. EXPO_PUBLIC_CREST_FIXTURE
 * picks what the four crest reads answer, in memory, so the Design Lead can capture the collection, the sheet, the reveal and the
 * marks beside names with no server. Nothing here ships a fixture to production: the seam is dead unless a development build
 * sets EXPO_PUBLIC_GAME_SEAM=1.
 *
 *   held    the board's roberto_b: Rookie (both standard crests), Draft Day, First Win, Underdog (worn). All shown.
 *   white   as `held`, wearing Rookie in White (tap Navy for its sheet with Wear).
 *   navy    as `held`, wearing Rookie in Navy (the Crests screen, Home, Profile's count, the marks beside the viewer's name).
 *   new     a brand-new manager: Rookie only (White NOT yet shown, Navy marked shown, as the server does) (the join and "is ready" screens reveal it).
 *   earned  as `held`, plus Bull Run earned and NOT yet shown (the host reveals it on the tabs).
 *   all     every crest the collection counts, held; Champion worn.
 *   none    nothing held, nothing worn (the empty read).
 *   recruiter  as `held`, and `crests_awardable` answers ['friend_joined'] (Recruiter drawn, the collection counts 21).
 *   earned2 as `held`, plus Bull Run and Mag 7 earned and NOT yet shown (two crests: the reveal plays them one after another).
 *   wearfail  as `held`, but `set_worn_crest` fails (a returned error), so the sheet shows its refused-Wear line and the worn crest stays.
 *
 * Every other variant answers `crests_awardable` with the error a missing function gives, as build 18 will see it: Recruiter hidden.
 *
 * `withFixtureCrests` gives every fixture manager a crest in the name reads (the way the real reads carry `crest_id` beside the
 * name), so the marks beside names can be captured too. The viewer wears what the collection says they wear.
 */
import { visibleCrests, type CrestId } from './catalog';

export const CREST_FIXTURES = ['held', 'new', 'earned', 'all', 'none', 'recruiter', 'earned2', 'wearfail', 'white', 'navy'] as const;
export type CrestFixture = (typeof CREST_FIXTURES)[number];

export function parseCrestFixture(raw: string | null | undefined): CrestFixture | null {
  return (CREST_FIXTURES as readonly string[]).includes(raw ?? '') ? (raw as CrestFixture) : null;
}

interface FixtureRow {
  crest_id: string;
  earned_at: string;
  revealed_at: string | null;
}

export interface CrestFixtureState {
  held: FixtureRow[];
  worn: string | null;
  /** `set_worn_crest` answers an error (the `wearfail` capture), and the worn crest never changes. */
  wearFails?: boolean;
  /** `crests_awardable` lists Recruiter (otherwise the call errors, as a function that does not exist yet does). */
  awardable: boolean;
}

const SHOWN = '2026-11-30T09:00:00Z';
const HELD_ROWS: FixtureRow[] = [
  { crest_id: 'standard', earned_at: '2026-10-20T12:00:00Z', revealed_at: SHOWN },
  { crest_id: 'standard_navy', earned_at: '2026-10-20T12:00:00Z', revealed_at: SHOWN },
  { crest_id: 'first_draft', earned_at: '2026-11-02T20:30:00Z', revealed_at: SHOWN },
  { crest_id: 'first_week_won', earned_at: '2026-11-09T21:15:00Z', revealed_at: SHOWN },
  { crest_id: 'beat_first_place', earned_at: '2026-11-23T21:15:00Z', revealed_at: SHOWN },
];

export function createCrestFixtureState(variant: CrestFixture): CrestFixtureState {
  switch (variant) {
    case 'new':
      return {
        held: [{ crest_id: 'standard', earned_at: '2026-12-03T10:00:00Z', revealed_at: null }, { crest_id: 'standard_navy', earned_at: '2026-12-03T10:00:00Z', revealed_at: SHOWN }],
        worn: 'standard',
        awardable: false,
      };
    case 'earned':
      return { held: [...HELD_ROWS, { crest_id: 'best_week', earned_at: '2026-11-30T21:15:00Z', revealed_at: null }], worn: 'beat_first_place', awardable: false };
    case 'earned2':
      return {
        held: [...HELD_ROWS, { crest_id: 'best_week', earned_at: '2026-11-30T21:15:00Z', revealed_at: null }, { crest_id: 'mag7', earned_at: '2026-12-01T21:15:00Z', revealed_at: null }],
        worn: 'beat_first_place',
        awardable: false,
      };
    case 'white':
      return { held: HELD_ROWS.map((r) => ({ ...r })), worn: 'standard', awardable: false };
    case 'navy':
      return { held: HELD_ROWS.map((r) => ({ ...r })), worn: 'standard_navy', awardable: false };
    case 'wearfail':
      return { held: HELD_ROWS.map((r) => ({ ...r })), worn: 'beat_first_place', awardable: false, wearFails: true };
    case 'all':
      return { held: visibleCrests().map((c) => ({ crest_id: c.id, earned_at: '2026-11-23T21:15:00Z', revealed_at: SHOWN })), worn: 'champion', awardable: false };
    case 'none':
      return { held: [], worn: null, awardable: false };
    case 'recruiter':
      return { held: HELD_ROWS.map((r) => ({ ...r })), worn: 'beat_first_place', awardable: true };
    case 'held':
    default:
      return { held: HELD_ROWS.map((r) => ({ ...r })), worn: 'beat_first_place', awardable: false };
  }
}

/** What the four crest reads answer, or null for any other call. Writes change the in-memory state, as the server would. */
export function crestFixtureRpc(state: CrestFixtureState, name: string, args: Record<string, unknown>): { data: unknown; error: { message: string; code: string } | null } | null {
  switch (name) {
    case 'get_my_crests':
      return { data: state.held.map((r) => ({ ...r, is_worn: r.crest_id === state.worn })), error: null };
    case 'crests_awardable':
      return state.awardable
        ? { data: ['friend_joined'], error: null }
        : { data: null, error: { message: 'function public.crests_awardable() does not exist', code: '42883' } };
    case 'get_unrevealed_crests':
      return { data: state.held.filter((r) => r.revealed_at === null).sort((a, b) => a.earned_at.localeCompare(b.earned_at)).map((r) => ({ crest_id: r.crest_id, earned_at: r.earned_at })), error: null };
    case 'mark_crests_revealed': {
      const ids = Array.isArray(args.p_crest_ids) ? (args.p_crest_ids as string[]) : [];
      for (const r of state.held) if (ids.includes(r.crest_id) && r.revealed_at === null) r.revealed_at = new Date().toISOString();
      return { data: null, error: null };
    }
    case 'set_worn_crest': {
      const id = String(args.p_crest_id);
      if (state.wearFails) return { data: null, error: { message: 'fixture: set_worn_crest failed', code: 'P0001' } };
      if (!state.held.some((r) => r.crest_id === id)) return { data: null, error: { message: 'fixture: crest not held', code: 'P0001' } };
      state.worn = id;
      return { data: null, error: null };
    }
    default:
      return null;
  }
}

/** The other managers' worn crests in the fixture leagues, by user id. Anyone else (a bot, an unknown id) wears none. */
const OTHERS: Record<string, CrestId> = {
  paolo: 'champion',
  luca: 'first_draft',
  marco: 'best_week',
  chiara: 'mag7',
  gianluigi: 'worst_week',
  alessandro: 'top_seed',
  francesco: 'three_seasons',
  andrea: 'started_league',
};
const VIEWER_ID = '00000000-0000-4000-8000-00000000f1c5';

export function fixtureCrestOf(userId: string, state: CrestFixtureState): string | null {
  if (userId === VIEWER_ID) return state.worn;
  return OTHERS[userId] ?? null;
}

/** The column that carries the crest for a manager column: user_id -> crest_id, x_user_id -> x_crest_id, commissioner_id -> commissioner_crest_id. */
function crestKeyFor(key: string): string | null {
  if (key === 'user_id') return 'crest_id';
  if (key === 'commissioner_id') return 'commissioner_crest_id';
  const m = /^(.*)_user_id$/.exec(key);
  return m ? `${m[1]}_crest_id` : null;
}

/** Deep-adds the crest beside every manager id in a fixture answer, as the real reads do. Objects that already carry one are left. */
export function withFixtureCrests<T>(value: T, state: CrestFixtureState): T {
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) {
      const src = v as Record<string, unknown>;
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(src)) out[k] = walk(x);
      for (const [k, x] of Object.entries(src)) {
        const ck = crestKeyFor(k);
        if (ck && typeof x === 'string' && !(ck in src)) out[ck] = src.is_bot === true ? null : fixtureCrestOf(x, state);
      }
      return out;
    }
    return v;
  };
  return walk(value) as T;
}

/**
 * captureKnobs: the PURE half of W4 Onboarding's capture knobs (same split as
 * lib/join/joinFixtureGate.ts vs lib/join/devFixture.ts: this file never mentions `__DEV__`,
 * so Deno can import and test it; ./captureDev.ts is the one file that reads `__DEV__` and the
 * env vars). Captures only: each knob opens ONE state of a first-run / create / join screen on a
 * cold launch, so the gate's stills are reproducible without a tap. A release bundle compiles
 * `__DEV__` to false and never consults any of them; unset, every screen starts as it always did.
 *
 *   EXPO_PUBLIC_ONBOARDING_CARD=1|2|3      the onboarding card to open on
 *   EXPO_PUBLIC_CREATE_FIXTURE=<state>     Create league's step (or its done screen)
 *   EXPO_PUBLIC_CREATE_SEASON=<m>,<w>,<p>  Create league starts with m managers, w regular weeks, p playoff teams
 *                                          (the Season step's stills: a big league, each limit at its end)
 *   EXPO_PUBLIC_JOIN_AUTO=find|join        Join presses Find league (and then Join) by itself
 *   EXPO_PUBLIC_SIGNUP_PAUSED=1            Create account opens on the signups-paused refusal
 *   EXPO_PUBLIC_CHECK_EMAIL=mail|nomail    Create account goes to "Check your email" by itself (nothing is sent), on a phone
 *                                          that can / cannot open Mail (a simulator has no Mail app)
 *   EXPO_PUBLIC_USERNAME_PREFILL=<name>    the username picker starts with this typed in
 *   EXPO_PUBLIC_PUSH_ASK=1                 the notifications ask is due (a simulator has no push token)
 *   EXPO_PUBLIC_INVITE_FIXTURE=<state>     the signed-out invite arrival (found|solo|full|drafting|over|loading|not_found|unavailable)
 *   EXPO_PUBLIC_INVITE_WAITING=1           a stored, untried invite waits (with SHELL_FIXTURE=no-leagues: Home signed in, no leagues,
 *                                          header alone; lib/invite/inviteWaitingSeed.ts). Memory only, nothing is fetched
 *   EXPO_PUBLIC_CONFIRMED=chip|notice      the username screen shows the EMAIL CONFIRMED chip / Sign in shows
 *                                          the confirm-failed line (no email link can be opened on a simulator)
 */
import { MANAGER_SIZES, type CreateStep } from '../game/createLeagueSteps';
import { INVITE_FIXTURES, type InviteFixtureKind } from '../invite/inviteFixture';

export type CreateFixture = CreateStep | 'tiers' | 'done' | 'done_no_date';
const CREATE_FIXTURES: readonly CreateFixture[] = ['league', 'season', 'draft', 'stakes', 'tiers', 'done', 'done_no_date'];

export interface CaptureKnobs {
  /** 0-based card index. */
  onboardingCard: number | null;
  create: CreateFixture | null;
  joinAuto: 'find' | 'join' | null;
  signupPaused: boolean;
  checkEmail: 'mail' | 'nomail' | null;
  usernamePrefill: string | null;
  pushAsk: boolean;
  confirmed: 'chip' | 'notice' | null;
  invite: InviteFixtureKind | null;
  /** Seed a stored, untried invite (lib/invite/inviteWaitingSeed.ts). */
  inviteWaiting: boolean;
  /** Create league's starting Season values; null = the usual defaults. */
  createSeason: CreateSeasonFixture | null;
}

export interface CreateSeasonFixture {
  size: number;
  weeks: number;
  playoffTeams: number;
}

export const NO_KNOBS: CaptureKnobs = { onboardingCard: null, create: null, joinAuto: null, signupPaused: false, checkEmail: null, usernamePrefill: null, pushAsk: false, confirmed: null, invite: null, inviteWaiting: false, createSeason: null };

/** "16,15,16": a size create offers, at least one round robin of weeks, 2..size playoff teams. Anything else is ignored. */
export function parseCreateSeason(raw: string | undefined): CreateSeasonFixture | null {
  const parts = (raw ?? '').split(',').map((p) => Number(p.trim()));
  if (parts.length !== 3 || !parts.every(Number.isInteger)) return null;
  const [size, weeks, playoffTeams] = parts;
  if (!MANAGER_SIZES.includes(size) || weeks < size - 1 || playoffTeams < 2 || playoffTeams > size) return null;
  return { size, weeks, playoffTeams };
}

export interface CaptureEnv {
  card?: string;
  create?: string;
  joinAuto?: string;
  signupPaused?: string;
  checkEmail?: string;
  usernamePrefill?: string;
  pushAsk?: string;
  confirmed?: string;
  invite?: string;
  inviteWaiting?: string;
  createSeason?: string;
}

/** Only a development build reads anything; an unrecognised value is ignored, never guessed. */
export function parseCaptureKnobs(isDev: boolean, env: CaptureEnv): CaptureKnobs {
  if (!isDev) return NO_KNOBS;
  const card = Number(env.card);
  const create = (CREATE_FIXTURES as readonly string[]).includes(env.create ?? '') ? (env.create as CreateFixture) : null;
  const joinAuto = env.joinAuto === 'find' || env.joinAuto === 'join' ? env.joinAuto : null;
  const prefill = env.usernamePrefill?.trim() || null;
  return {
    onboardingCard: Number.isInteger(card) && card >= 1 && card <= 3 ? card - 1 : null,
    create,
    joinAuto,
    signupPaused: env.signupPaused === '1',
    checkEmail: env.checkEmail === 'mail' || env.checkEmail === 'nomail' ? env.checkEmail : null,
    usernamePrefill: prefill,
    pushAsk: env.pushAsk === '1',
    invite: (INVITE_FIXTURES as readonly string[]).includes(env.invite ?? '') ? (env.invite as InviteFixtureKind) : null,
    confirmed: env.confirmed === 'chip' || env.confirmed === 'notice' ? env.confirmed : null,
    inviteWaiting: env.inviteWaiting === '1',
    createSeason: parseCreateSeason(env.createSeason),
  };
}

/** Create league's opening step for a fixture ('tiers' is the Stakes step with price tiers chosen). */
export function createFixtureStep(f: CreateFixture | null): CreateStep {
  if (f === null || f === 'done' || f === 'done_no_date') return 'league';
  return f === 'tiers' ? 'stakes' : f;
}

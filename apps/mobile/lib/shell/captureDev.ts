/**
 * DEV-ONLY capture knobs for the W4 Onboarding gate (lib/shell/captureKnobs.ts has the pure
 * parser and the list). Same safety model as lib/shell/devFixture.ts: read only under
 * `__DEV__`, so a release bundle never consults the env vars and every knob is dead code there.
 */
import { LogBox } from 'react-native';
import { parseCaptureKnobs } from './captureKnobs';

export const CAPTURE = parseCaptureKnobs(__DEV__, {
  card: process.env.EXPO_PUBLIC_ONBOARDING_CARD,
  create: process.env.EXPO_PUBLIC_CREATE_FIXTURE,
  joinAuto: process.env.EXPO_PUBLIC_JOIN_AUTO,
  signupPaused: process.env.EXPO_PUBLIC_SIGNUP_PAUSED,
  checkEmail: process.env.EXPO_PUBLIC_CHECK_EMAIL,
  usernamePrefill: process.env.EXPO_PUBLIC_USERNAME_PREFILL,
  pushAsk: process.env.EXPO_PUBLIC_PUSH_ASK,
  confirmed: process.env.EXPO_PUBLIC_CONFIRMED,
  invite: process.env.EXPO_PUBLIC_INVITE_FIXTURE,
  inviteWaiting: process.env.EXPO_PUBLIC_INVITE_WAITING,
  createSeason: process.env.EXPO_PUBLIC_CREATE_SEASON,
});

// Account deletion (W4): the delete screen's state for a capture (lib/account/deleteCapture.ts), and the Sign in
// line raised once (EXPO_PUBLIC_DELETED_NOTICE=1). Dev builds only, like the knobs above.
import { parseDeleteFixture } from '../account/deleteCapture';

export const DELETE_FIXTURE = parseDeleteFixture(__DEV__, process.env.EXPO_PUBLIC_DELETE_FIXTURE);
export const DELETED_NOTICE_FIXTURE = __DEV__ && process.env.EXPO_PUBLIC_DELETED_NOTICE === '1';

// Create account (build 13): a mocked sign-up error and dummy pre-filled values (lib/auth/signupCapture.ts). Dev builds only.
import { parseSignupCapture } from '../auth/signupCapture';

export const SIGNUP_CAPTURE = parseSignupCapture(__DEV__, { error: process.env.EXPO_PUBLIC_SIGNUP_ERROR, prefill: process.env.EXPO_PUBLIC_SIGNUP_PREFILL });

// The slot check's stills (lib/game/slotFixture.ts): seeds price-tier slots and feeds the check's count read. Dev builds only.
import { parseSlotFixture } from '../game/slotFixture';

export const SLOT_FIXTURE = parseSlotFixture(__DEV__, process.env.EXPO_PUBLIC_SLOT_FIXTURE);
// A capture runs against a dead server, whose unhandled fetch rejections raise a dev LogBox toast over the footer (Create league): hide them.
if (SLOT_FIXTURE) LogBox.ignoreAllLogs();

// The "i" popup (UX rule 13): EXPO_PUBLIC_INFO_FIXTURE=<key>[:<page>] opens it once on launch (lib/game/infoPopups.ts). Dev builds only.
import { parseInfoFixture } from '../game/infoPopups';

export const INFO_FIXTURE = parseInfoFixture(__DEV__, process.env.EXPO_PUBLIC_INFO_FIXTURE);

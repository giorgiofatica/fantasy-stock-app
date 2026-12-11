/**
 * "Open Mail" on "Check your email" (Giorgio, 2026-12-10, "A", board #call-open-mail; plan 2026-11-25, Part 2 item 1).
 * With Mail: "Open Mail" first, "Didn't receive it? Send again" under it, and the card's own "Back to sign in" goes (the
 * scaffold's top-left row stays). Without Mail: the screen exactly as before. The helper's own rules are open-mail.test.ts.
 *
 *   cd apps/mobile && node tests-deno/gen-source-manifest.mjs && cd tests-deno && deno test open-mail-wiring.test.ts
 */
import { assert, assertEquals, assertFalse } from 'jsr:@std/assert';
import { SOURCES } from './sourceManifest.generated.ts';
import { checkEmailActions } from '../lib/shell/openMail.ts';
import { parseCaptureKnobs } from '../lib/shell/captureKnobs.ts';
import appJson from '../app.json' with { type: 'json' };
import APP_CONFIG_SRC from '../app.config.js' with { type: 'text' };

const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
const src = (p: string) => {
  const text = SOURCES[p];
  assert(typeof text === 'string', `${p} is not in the source manifest: re-run gen-source-manifest.mjs`);
  return strip(text);
};

Deno.test('with Mail: Open Mail first, Send again under it, and no second Back to sign in', () => {
  const [first, second, ...rest] = checkEmailActions(true);
  assertEquals(rest, []);
  assertEquals(first, { kind: 'openMail', label: 'Open Mail' });
  assertEquals(second, { kind: 'resend', label: "Didn't receive it? Send again" });
});

Deno.test('without Mail: the pair is exactly what it was before the button existed', () => {
  assertEquals(checkEmailActions(false), [
    { kind: 'back', label: 'Back to sign in' },
    { kind: 'resend', label: "Didn't receive it? Send again" },
  ]);
});

Deno.test('the card draws that pair, in that order, each label with its own action', () => {
  const s = src('components/shell/ConfirmEmailSent.tsx');
  assert(s.includes('const [first, second] = checkEmailActions(openMailShown);'));
  assert(s.includes('actionLabel={first.label}') && s.includes('onAction={run[first.kind]}'));
  assert(s.includes('secondaryActionLabel={second.label}') && s.includes('onSecondaryAction={run[second.kind]}'));
  assert(/openMail: \(\) => void openMail\(\(u\) => Linking\.openURL\(u\)\)/.test(s), 'Open Mail opens Mail');
  assert(/back: onBack,/.test(s) && /resend,/.test(s));
  // The top-left back row is the way back in both states.
  assert(s.includes('<AuthScaffold back={{ label: COPY.back, onPress: onBack }}>'));
});

Deno.test('no flash: the answer is frozen at the first paint, so a late one can never swap the button', () => {
  const s = src('components/shell/ConfirmEmailSent.tsx');
  assert(s.includes('const [openMailShown] = useState(() => canOpenMail);'));
  assertFalse(s.includes('canOpenURL'), 'the card must not ask for itself: it would paint before the answer');
  assertFalse(s.includes('useEffect'), 'nothing in the card may change the pair after the first paint');
});

Deno.test('no flash: both screens that can show the card ask while their form is up, before the card exists', () => {
  for (const f of ['app/create-account.tsx', 'app/login.tsx']) {
    const s = src(f);
    const asked = s.indexOf('const canOpenMail = useCanOpenMail();');
    const card = s.indexOf('if (sentTo) {');
    assert(asked > -1, `${f} must ask whether Mail can open`);
    assert(card > -1 && asked < card, `${f}: the hook runs above the early return (also the rules of hooks)`);
    assert(/<ConfirmEmailSent[\s\S]*?canOpenMail=\{canOpenMail\}/.test(s), `${f} passes the answer down`);
  }
  const callers = Object.keys(SOURCES).filter((f) => strip(SOURCES[f]).includes('<ConfirmEmailSent')).sort();
  assertEquals(callers, ['app/create-account.tsx', 'app/login.tsx'], 'a new caller must ask too: add it above');
});

Deno.test('hidden without Mail: not shown until the phone has said yes, and asked through the tested helper', () => {
  const s = src('components/shell/useCanOpenMail.ts');
  assert(s.includes('useState(false)'), 'hidden until the phone says it can');
  assert(s.includes('canShowOpenMail(') && s.includes('Linking.canOpenURL(u)'));
});

Deno.test('capture knob: EXPO_PUBLIC_CHECK_EMAIL is dev-only and takes exactly mail | nomail', () => {
  assert(src('app/create-account.tsx').includes('if (!CAPTURE.checkEmail) return;'), 'unset, Create account starts as it always did');
  assert(src('components/shell/useCanOpenMail.ts').includes("CAPTURE.checkEmail === 'mail'"));
  assertEquals(parseCaptureKnobs(true, { checkEmail: 'mail' }).checkEmail, 'mail');
  assertEquals(parseCaptureKnobs(true, { checkEmail: 'nomail' }).checkEmail, 'nomail');
  assertEquals(parseCaptureKnobs(true, { checkEmail: '1' }).checkEmail, null);
  assertEquals(parseCaptureKnobs(true, {}).checkEmail, null);
  assertEquals(parseCaptureKnobs(false, { checkEmail: 'mail' }).checkEmail, null);
  assert(src('lib/shell/captureDev.ts').includes('checkEmail: process.env.EXPO_PUBLIC_CHECK_EMAIL'));
});

// Native config: it ships only in a new build. Without 'message' here canOpenURL answers false and the button never shows.
Deno.test('the plist lists the scheme canOpenURL asks about, and keeps the key it already had', () => {
  assertEquals(appJson.expo.ios.infoPlist.LSApplicationQueriesSchemes, ['message']);
  assertEquals(appJson.expo.ios.infoPlist.ITSAppUsesNonExemptEncryption, false);
});

Deno.test('the plist entry survives app.config.js, with and without the Google plugin', () => {
  // Loaded as onboarding-w2-auth.test.ts loads it: the CommonJS file Expo itself calls.
  const module = { exports: {} as Record<string, unknown> };
  new Function('module', 'exports', 'process', APP_CONFIG_SRC)(module, module.exports, { env: {} });
  // deno-lint-ignore no-explicit-any
  const appConfig = module.exports as any;
  for (const id of [undefined, '123-abc.apps.googleusercontent.com']) {
    const out = appConfig.withGoogleSignIn(appJson.expo, id);
    assertEquals(out.ios.infoPlist.LSApplicationQueriesSchemes, ['message']);
  }
});

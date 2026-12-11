/**
 * WS2 follow-ups from the Design Lead's pass at cd717fe3 (2026-12-09):
 *   P2 (b) "Go to the league" no longer jumps when the rows arrive: they fade in and the button glides (Reduce Motion: appear);
 *   P2 (f) Home header-only while an invite waits shows the centred spinner after ~1 s, no words;
 *   (e)    the join's timeout notice can sit under the fold at AX5: the failure never resets the scroll, and it is announced.
 *
 *   cd apps/mobile/tests-deno && deno test ws2-followups.test.ts
 */
import { assert, assertEquals, assertFalse } from 'jsr:@std/assert';
import { JOINED_ROWS_MS, joinedRowsMotion } from '../lib/invite/joinRowsMotion.ts';
import { WAITING_SPINNER_AFTER_MS, waitingSpinnerDelayMs, waitingSpinnerShown } from '../lib/invite/waitingSpinner.ts';
import { noticeToAnnounce } from '../lib/shell/announceNotice.ts';
import { SOURCES } from './sourceManifest.generated.ts';

const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
const src = (p: string) => strip(SOURCES[p]);

// ── (f) the 1 s rule ─────────────────────────────────────────────────────────────────────────────────────────

Deno.test('the waiting spinner: none for the first second, then on; off state never shows', () => {
  assertEquals(WAITING_SPINNER_AFTER_MS, 1000);
  assertEquals(waitingSpinnerShown(null), false);
  assertEquals(waitingSpinnerShown(0), false);
  assertEquals(waitingSpinnerShown(999), false);
  assertEquals(waitingSpinnerShown(1000), true);
  assertEquals(waitingSpinnerShown(60_000), true);
});

Deno.test('the waiting spinner: the delay left counts down to the flip and never goes negative', () => {
  assertEquals(waitingSpinnerDelayMs(null), null);
  assertEquals(waitingSpinnerDelayMs(0), 1000);
  assertEquals(waitingSpinnerDelayMs(400), 600);
  assertEquals(waitingSpinnerDelayMs(1000), 0);
  assertEquals(waitingSpinnerDelayMs(5000), 0);
  assertEquals(waitingSpinnerDelayMs(-50), 1000, 'a clock that stepped back waits the full second');
  for (const e of [0, 250, 999, 1000, 2500]) assertEquals(waitingSpinnerShown(e), waitingSpinnerDelayMs(e) === 0, `consistent at ${e}`);
});

Deno.test('Home header-only: the spinner lives only inside the header-only branch, with no words, and goes with it', () => {
  const s = src('components/shell/PhasePlaceholder.tsx');
  const headerOnly = s.slice(s.indexOf('if (headerOnly) {'), s.indexOf('BarsRefresh onRefresh'));
  assert(headerOnly.includes('<WaitingSpinner />'), 'mounted by the header-only state alone (so it unmounts when an invite sheet or "You\'re in" takes over)');
  assert(s.includes('waitingSpinnerDelayMs(0)') && s.includes('setTimeout(() => setShown(true), delay)') && s.includes('return () => clearTimeout(id);'));
  const comp = s.slice(s.indexOf('function WaitingSpinner'), s.indexOf('const styles'));
  assert(comp.includes('<ActivityIndicator />'));
  assertFalse(/<Text/.test(comp), 'no words');
  assertFalse(s.slice(s.indexOf('const body'), s.indexOf('if (embedded)')).includes('Spinner'), 'the other states are untouched');
});

// ── (b) the rows glide in ────────────────────────────────────────────────────────────────────────────────────

Deno.test('the joined rows: a ~250 ms fade, the button glides the same beat; Reduce Motion has no motion at all', () => {
  assertEquals(JOINED_ROWS_MS, 250);
  assertEquals(joinedRowsMotion(false), { enterMs: 250, glideMs: 250 });
  assertEquals(joinedRowsMotion(true), null);
});

Deno.test('"You\'re in": the rows enter by the pure motion and the button glides to its place; the layout itself is unchanged', () => {
  const s = src('app/join-league.tsx');
  assert(s.includes('const rowsMotion = joinedRowsMotion(reduced);'));
  assert(s.includes('entering={rowsMotion ? FadeIn.duration(rowsMotion.enterMs) : undefined}'));
  assert(s.includes('layout={rowsMotion ? LinearTransition.duration(rowsMotion.glideMs) : undefined} style={styles.centerButton}'));
  assert(s.includes('<Card style={[styles.rows, styles.joinedRows]}>'), 'the same card');
  assert(s.includes('<Button label="Go to the league" status={tapped && !listSettled ? \'loading\' : \'idle\'} onPress={() => setTapped(true)} />'), 'the same button');
});

// ── (e) the join timeout at AX5 ──────────────────────────────────────────────────────────────────────────────

Deno.test('announce: a new notice once, never a repeat, never the clearing', () => {
  assertEquals(noticeToAnnounce(null, 'Something went wrong. Please try again.'), 'Something went wrong. Please try again.');
  assertEquals(noticeToAnnounce('A', 'A'), null);
  assertEquals(noticeToAnnounce('A ', ' A'), null, 'whitespace is not a change');
  assertEquals(noticeToAnnounce('A', 'B'), 'B');
  assertEquals(noticeToAnnounce('A', null), null);
  assertEquals(noticeToAnnounce(undefined, undefined), null);
  assertEquals(noticeToAnnounce(null, '   '), null);
  // retried and failed again: the notice was cleared in between (setActionError(null) on the tap), so it is said again
  assertEquals(noticeToAnnounce(noticeToAnnounce(null, 'X') && 'X', null), null);
  assertEquals(noticeToAnnounce(null, 'X'), 'X');
});

Deno.test('the join screen announces its notice to VoiceOver when it arrives (it can be under the fold at AX5)', () => {
  const s = src('app/join-league.tsx');
  assert(s.includes("import { AccessibilityInfo,"));
  assert(s.includes("const notice = step === 'preview' ? actionError ?? view?.message ?? null : null;"));
  assert(s.includes('const say = noticeToAnnounce(announced.current, notice);'));
  assert(s.includes('if (say) AccessibilityInfo.announceForAccessibility(say);'));
  assert(s.includes('}, [notice]);'));
});

Deno.test('a failure never resets the scroll: no key on the scaffold, no scroll call, and the failure paths set the notice only', () => {
  const s = src('app/join-league.tsx');
  assertFalse(/<AuthScaffold[^>]*\bkey=/.test(s), 'no key: the same ScrollView instance across the failure');
  assertFalse(/scrollTo|scrollToEnd|contentOffset|ref=\{scroll/.test(s), 'the join screen never moves the scroll itself');
  // join() / open(): a failed call sets actionError and goes back to idle; it does not change the step (which would swap the screen).
  for (const name of ['async function join()', 'async function open()']) {
    const body = s.slice(s.indexOf(name), s.indexOf('\n  }\n', s.indexOf(name)));
    const err = body.slice(body.indexOf("outcome.kind === 'error'"), body.indexOf('return;', body.indexOf("outcome.kind === 'error'")));
    assert(err.includes('setActionError(errorMessage(outcome.error))'), `${name}: the notice`);
    assertFalse(err.includes('setStep('), `${name}: a failure stays on the same screen`);
  }
  // The scaffold itself resets the scroll only for its own field reveals (authFieldReveal), never on a child change.
  const scaffold = src('components/shell/AuthScaffold.tsx');
  assertFalse(/key=\{/.test(scaffold.slice(scaffold.indexOf('<ScrollView'), scaffold.indexOf('</ScrollView>'))), 'its ScrollView is never re-keyed by content');
});

/**
 * Onboarding finish-and-feel, workstream 2 (plan 2026-11-25, "Settled during the build" 1 and 2): every request behind the
 * invite's join has a time limit, and "You're in" does not wait for the league list.
 *
 * The effect these tests pin: a request that NEVER answers ends in a recoverable state (the existing error screen with its
 * retry tap, or "You're in" with the rows arriving late), never an endless spinner. The clock is a fake, so "hung" is a
 * promise that never settles and a timer the test fires by hand.
 *
 *   cd apps/mobile/tests-deno && deno test join-deadlines.test.ts
 */
import { assert, assertEquals, assertFalse } from 'jsr:@std/assert';
import { errorMessage, JOIN_COPY, previewView } from '../lib/join/joinPreview.ts';
import {
  FUNCTION_CALL_DEADLINE_MS,
  invokeWithDeadline,
  POST_JOIN_REFRESH_DEADLINE_MS,
  shouldOpenLeague,
  type Timers,
  timedOutInvoke,
  waitForList,
  withDeadline,
} from '../lib/invite/joinDeadlines.ts';
import { inviteWaitingToJoin, shouldClearOnDismiss } from '../lib/invite/autoJoin.ts';
import { completeInviteJoin, runInviteJoin, runInvitePreviewOnly, type InviteJoinDeps } from '../lib/invite/inviteJoin.ts';
import { SOURCES } from './sourceManifest.generated.ts';

/** A clock the test drives: nothing fires until fire(). */
function fakeTimers() {
  let next = 1;
  const pending = new Map<number, () => void>();
  const timers: Timers = {
    set: (fn) => {
      const id = next++;
      pending.set(id, fn);
      return id;
    },
    clear: (id) => {
      pending.delete(id as number);
    },
  };
  return {
    timers,
    pendingCount: () => pending.size,
    fire: () => {
      const all = [...pending.values()];
      pending.clear();
      all.forEach((f) => f());
    },
  };
}
const never = <T>() => new Promise<T>(() => {});
const tick = () => new Promise((r) => setTimeout(r, 0));

// ── withDeadline ─────────────────────────────────────────────────────────

Deno.test('withDeadline: an answer before the deadline wins, and the timer is cleared', async () => {
  const c = fakeTimers();
  assertEquals(await withDeadline(Promise.resolve('answer'), 1000, () => 'deadline', c.timers), 'answer');
  assertEquals(c.pendingCount(), 0);
});

Deno.test('withDeadline: work that never settles ends at the deadline with the deadline value', async () => {
  const c = fakeTimers();
  const p = withDeadline(never<string>(), 1000, () => 'deadline', c.timers);
  c.fire();
  assertEquals(await p, 'deadline');
});

Deno.test('withDeadline: a late answer after the deadline is dropped (the deadline value stands)', async () => {
  const c = fakeTimers();
  let late!: (v: string) => void;
  const p = withDeadline(new Promise<string>((r) => (late = r)), 1000, () => 'deadline', c.timers);
  c.fire();
  late('too late');
  assertEquals(await p, 'deadline');
});

Deno.test('withDeadline: a rejection BEFORE the deadline passes through; one AFTER it is swallowed (no unhandled rejection)', async () => {
  const c = fakeTimers();
  let threw = false;
  await withDeadline(Promise.reject(new Error('boom')), 1000, () => 'x', c.timers).catch(() => (threw = true));
  assert(threw);
  assertEquals(c.pendingCount(), 0);
  const c2 = fakeTimers();
  let rejectLate!: (e: Error) => void;
  const p = withDeadline(new Promise<string>((_, rej) => (rejectLate = rej)), 1000, () => 'deadline', c2.timers);
  c2.fire();
  rejectLate(new Error('late boom'));
  assertEquals(await p, 'deadline');
  await tick(); // an unhandled rejection would fail the test run here
});

// ── the two requests BEFORE the join ─────────────────────────────────────

Deno.test('a preview that never answers ends as a lookup error with the invite KEPT: the existing retry screen, not a spinner', async () => {
  const c = fakeTimers();
  let cleared = 0;
  const deps: InviteJoinDeps = {
    preview: () => invokeWithDeadline(() => never(), FUNCTION_CALL_DEADLINE_MS, c.timers),
    join: () => Promise.reject(new Error('the join must not run')),
    triedJoin: () => false,
    markTried: () => Promise.reject(new Error('nothing to mark: the person was never offered a join')),
    clear: () => {
      cleared++;
      return Promise.resolve();
    },
    isCurrent: () => true,
  };
  const run = runInviteJoin(deps, 'ABC123');
  c.fire();
  const result = await run;
  assertEquals(result?.kind, 'lookup_error');
  assertEquals((result as { error: string }).error, 'unreachable');
  assertEquals(cleared, 0, 'a transport failure keeps the invite (Find league is the retry tap)');
});

Deno.test('the same hung preview in TAP mode ends as a lookup error too', async () => {
  const c = fakeTimers();
  const deps: InviteJoinDeps = {
    preview: () => invokeWithDeadline(() => never(), FUNCTION_CALL_DEADLINE_MS, c.timers),
    join: () => Promise.reject(new Error('no')),
    triedJoin: () => false,
    markTried: () => Promise.resolve(),
    clear: () => Promise.resolve(),
    isCurrent: () => true,
  };
  const run = runInvitePreviewOnly(deps, 'ABC123');
  c.fire();
  assertEquals((await run)?.kind, 'lookup_error');
});

const LEAGUE = {
  name: 'Stock Scudetto', draftStatus: 'not_started', draftDate: null, members: 3, maxMembers: 8, startingCash: 100000, numWeeks: 10, minPlayers: 4, isFull: false,
} as never;

Deno.test('a join that never answers ends as a join error: the invite is KEPT, triedJoin stays set, Join is the retry tap', async () => {
  const c = fakeTimers();
  let cleared = 0;
  const deps: InviteJoinDeps = {
    preview: () => Promise.resolve({ data: null, error: null }),
    join: () => invokeWithDeadline(() => never(), FUNCTION_CALL_DEADLINE_MS, c.timers),
    triedJoin: () => true, // markTried ran BEFORE the join call
    markTried: () => Promise.resolve(),
    clear: () => {
      cleared++;
      return Promise.resolve();
    },
    isCurrent: () => true,
  };
  const run = completeInviteJoin(deps, 'ABC123', LEAGUE, 'join');
  c.fire();
  const result = await run;
  assertEquals(result?.kind, 'join_error');
  assertEquals(cleared, 0);
});

// ── what the screen does at a timeout, and the stale-answer guard ──────────

/** A request the test answers by hand, after the deadline has already fired. */
function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

Deno.test('a preview timeout lands on the screen as the existing unreachable line under the field, with Find league as the retry', () => {
  // showInviteResult: 'lookup_error' -> setFieldError(errorMessage(error)) and the find button goes back to idle.
  const line = errorMessage('unreachable');
  assertEquals(line, JOIN_COPY.unreachable);
  assert(line.length > 0, 'a real sentence, never a silent no-op');
  const s = src('app/join-league.tsx');
  assert(/case 'lookup_error':\s*setFieldError\(errorMessage\(result\.error\)\)/.test(s));
  assert(/setFindStatus\('idle'\);\s*setActionStatus\('idle'\);\s*switch \(result\.kind\)/.test(s), 'the spinner is released BEFORE the result is drawn');
});

Deno.test('a join timeout lands on the preview card: the unreachable line, and the Join button still there as the retry', () => {
  const view = previewView(LEAGUE as never, null, 'America/New_York', { invited: true });
  assertEquals(view.action, 'join');
  assertEquals(view.message, null);
  assert(errorMessage('unreachable').length > 0);
  const s = src('app/join-league.tsx');
  assert(/case 'join_error':[\s\S]{0,200}setActionError\(errorMessage\(result\.error\)\)[\s\S]{0,80}setStep\('preview'\)/.test(s));
});

Deno.test('STALE GUARD: a preview answer that arrives AFTER the deadline changes nothing (no join, no mark, no clear)', async () => {
  const c = fakeTimers();
  const late = deferred<{ data: unknown; error: unknown }>();
  const calls: string[] = [];
  const deps: InviteJoinDeps = {
    preview: () => invokeWithDeadline(() => late.promise, FUNCTION_CALL_DEADLINE_MS, c.timers),
    join: () => { calls.push('join'); return Promise.resolve({ data: null, error: null }); },
    triedJoin: () => false,
    markTried: () => { calls.push('markTried'); return Promise.resolve(); },
    clear: () => { calls.push('clear'); return Promise.resolve(); },
    isCurrent: () => true,
  };
  const run = runInviteJoin(deps, 'ABC123');
  c.fire();
  const result = await run;
  assertEquals(result?.kind, 'lookup_error'); // the recovered state
  // The real, joinable answer finally comes in:
  late.resolve({ data: { found: true, joinable: true, league: { name: 'Stock Scudetto' } }, error: null });
  await tick();
  await tick();
  assertEquals(calls, [], 'nothing ran behind the recovered state: the person taps Find league to try again');
});

Deno.test('STALE GUARD: a join answer that arrives AFTER the deadline does not clear the invite or flip join_error to joined', async () => {
  const c = fakeTimers();
  const late = deferred<{ data: unknown; error: unknown }>();
  const calls: string[] = [];
  const deps: InviteJoinDeps = {
    preview: () => Promise.resolve({ data: null, error: null }),
    join: () => invokeWithDeadline(() => late.promise, FUNCTION_CALL_DEADLINE_MS, c.timers),
    triedJoin: () => true,
    markTried: () => Promise.resolve(),
    clear: () => { calls.push('clear'); return Promise.resolve(); },
    isCurrent: () => true,
  };
  const run = completeInviteJoin(deps, 'ABC123', LEAGUE, 'join');
  c.fire();
  assertEquals((await run)?.kind, 'join_error');
  late.resolve({ data: { ok: true, league: { id: 'L1', name: 'Stock Scudetto' } }, error: null });
  await tick();
  await tick();
  assertEquals(calls, [], 'the invite stays for the Join retry, which reads "already a member" and says You are in');
});

Deno.test('STALE GUARD: a list read that lands after its deadline cannot re-open the wait or re-fire the button', async () => {
  const c = fakeTimers();
  const late = deferred<void>();
  const p = waitForList(() => late.promise, 10, c.timers);
  c.fire();
  assertEquals(await p, 'late');
  late.resolve();
  await tick();
  assertEquals(await p, 'late', 'a settled wait never changes its answer');
  // The screen opens the league at most once, however the tap and the settle interleave (wiring below).
  assert(/opened\.current \|\| !shouldOpenLeague/.test(src('app/join-league.tsx')));
  assert(/if \(mountedRef\.current\) setListSettled\(true\)/.test(src('app/join-league.tsx')), 'a list that lands after the screen is gone touches no state');
});

Deno.test('the retry after a timed-out join answers "already a member" and reads as "You\'re in", never a silent open', async () => {
  // join-league had succeeded on the server; only its answer was lost. The retry (Join tap, mode 'join') is told already_member.
  const deps: InviteJoinDeps = {
    preview: () => Promise.resolve({ data: null, error: null }),
    join: () => Promise.resolve({ data: { ok: false, reason: 'already_member', league: { id: 'L1', name: 'Stock Scudetto' } }, error: null }),
    triedJoin: () => true,
    markTried: () => Promise.resolve(),
    clear: () => Promise.resolve(),
    isCurrent: () => true,
  };
  const result = await completeInviteJoin(deps, 'ABC123', LEAGUE, 'join');
  assertEquals(result?.kind, 'joined');
});

Deno.test('a timeout looks, to the interpreters, like any other transport failure', () => {
  const t = timedOutInvoke();
  assertEquals(t.data, null);
  assert(t.error instanceof Error);
});

Deno.test('deadlines are real numbers inside the 30-second budget (one call each, with room for the other)', () => {
  assert(FUNCTION_CALL_DEADLINE_MS > 5_000 && FUNCTION_CALL_DEADLINE_MS * 2 <= 60_000);
  assert(POST_JOIN_REFRESH_DEADLINE_MS > 0 && POST_JOIN_REFRESH_DEADLINE_MS <= FUNCTION_CALL_DEADLINE_MS);
});

// ── the reads AFTER the join: never an error ─────────────────────────────

Deno.test('waitForList: a read that lands is "done"', async () => {
  const c = fakeTimers();
  assertEquals(await waitForList(() => Promise.resolve(), 10, c.timers), 'done');
  assertEquals(c.pendingCount(), 0);
});

Deno.test('waitForList: a read that never lands is "late" at the deadline, never an error or a hang', async () => {
  const c = fakeTimers();
  const p = waitForList(() => never(), 10, c.timers);
  c.fire();
  assertEquals(await p, 'late');
});

Deno.test('waitForList: a read that FAILS (rejects or throws) is "done": the person has joined, Home shows its own load-failed state', async () => {
  assertEquals(await waitForList(() => Promise.reject(new Error('rls')), 10, fakeTimers().timers), 'done');
  assertEquals(
    await waitForList(() => {
      throw new Error('sync');
    }, 10, fakeTimers().timers),
    'done'
  );
});

Deno.test('waitForList: the read keeps going after the deadline (it fills the rows in when it lands)', async () => {
  const c = fakeTimers();
  let land!: () => void;
  let landed = false;
  const p = waitForList(() => new Promise<void>((r) => (land = () => { landed = true; r(); })), 10, c.timers);
  c.fire();
  assertEquals(await p, 'late');
  assertFalse(landed);
  land();
  assert(landed);
});

// ── "Go to the league" ───────────────────────────────────────────────────

Deno.test('shouldOpenLeague: opens only when the person has tapped AND the list has settled', () => {
  assertFalse(shouldOpenLeague({ tapped: false, listSettled: true }));
  assertFalse(shouldOpenLeague({ tapped: false, listSettled: false }));
  assertFalse(shouldOpenLeague({ tapped: true, listSettled: false })); // the button spins until the list lands or times out
  assert(shouldOpenLeague({ tapped: true, listSettled: true }));
});

// ── "No leagues yet" while an invite waits ───────────────────────────────

Deno.test('inviteWaitingToJoin: a stored, untried invite waits; nothing else does', () => {
  assert(inviteWaitingToJoin({ loaded: true, code: 'ABC123', triedJoin: false }));
  assertFalse(inviteWaitingToJoin({ loaded: true, code: null, triedJoin: false }), 'no invite: the plain empty state');
  assertFalse(inviteWaitingToJoin({ loaded: false, code: 'ABC123', triedJoin: false }), 'not read yet');
  assertFalse(inviteWaitingToJoin({ loaded: true, code: 'ABC123', triedJoin: true }), 'a join was attempted and the person is back on Home: it failed, so the empty state is honest');
});

Deno.test('an invite that was dismissed, refused or failed on the lookup reaches "No leagues yet": none of them is still waiting', () => {
  // Dismissed before any attempt: the screen's own cleanup clears it (shouldClearOnDismiss), so the store is empty.
  assert(shouldClearOnDismiss({ code: 'ABC123', triedJoin: false }, 'ABC123'));
  assertFalse(inviteWaitingToJoin({ loaded: true, code: null, triedJoin: false }));
  // A refusal (full, started, bad code) clears it in the sequence itself (inviteJoin.ts), so the store is empty then too.
  // A failed join keeps it WITH triedJoin set: waiting is false, so Home shows its honest empty state on dismissal.
  assertFalse(inviteWaitingToJoin({ loaded: true, code: 'ABC123', triedJoin: true }));
});

// ── wiring: the screen uses them, and nothing waits unbounded any more ───────

const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
const src = (p: string) => strip(SOURCES[p]);

Deno.test('wiring: both join-screen requests go through the deadline, and no league-list read is awaited bare', () => {
  const s = src('app/join-league.tsx');
  // (the needles are split so the architecture map's call-site scanner does not read this test as a call)
  const invoke = 'supabase.functions' + '.invoke(';
  assert(s.includes(`invokeWithDeadline(() => ${invoke}'preview-league'`));
  assert(s.includes(`invokeWithDeadline(() => ${invoke}'join-league'`));
  assertFalse(/await refresh\(\)/.test(s), 'every post-join read is bounded by waitForList');
});

Deno.test('wiring: "You\'re in" does not wait for the list; the Go button does', () => {
  const s = src('app/join-league.tsx');
  assert(/result\.kind === 'joined'\)\s*\{\s*setListSettled\(false\);\s*void waitForList\(refresh\)/.test(s), 'the joined branch starts the read without awaiting it');
  assert(/result\.kind === 'opened'\)\s*\{\s*await waitForList\(refresh\)/.test(s), 'an already-a-member open still waits (bounded) for its list');
  assert(s.includes("status={tapped && !listSettled ? 'loading' : 'idle'}"));
  assert(s.includes('shouldOpenLeague({ tapped, listSettled })'));
});

Deno.test('wiring: the no-league state yields to a waiting invite', () => {
  const s = src('components/shell/NoLeagueState.tsx');
  assert(s.includes('headerOnly={inviteWaitingToJoin(invite)}'), 'it draws the header alone, as while the list loads');
  assert(src('components/shell/PhasePlaceholder.tsx').includes('if (headerOnly)'));
});

Deno.test('wiring: a fixture\'s Managers / Stakes / Season rows wait for the list too, so list_late shows the real pending state', () => {
  assert(src('app/join-league.tsx').includes('fixtureLeague && listSettled ? fixtureJoinedRows(fixtureLeague)'));
});

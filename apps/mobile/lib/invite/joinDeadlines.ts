// Onboarding finish-and-feel, workstream 2 (plan 2026-11-25, "Settled during the build" 1): every request behind the invite's
// join gets a time limit, so a hung request ends in a state the person can act on and never an endless spinner.
//
// There is no app-side timeout on database reads, database functions or edge functions (docs/research/2026-11-25-onboarding-
// waits.md, "No app deadline on any of these calls"), and the join screen has no back control, so a stalled request left a
// person who HAD joined on a spinner with only "close the app" as the way out.
//
//   - The two requests BEFORE the join (preview-league, join-league) fall to the error screens that already exist, with their
//     words and their retry tap. A timeout is a transport failure like any other: the invite is KEPT, `triedJoin` stays set, and
//     the retry on a lost join answers "already a member", which `triedJoin` reads as "your join worked".
//   - The three reads AFTER the join (the league list) never lead to an error: the person is already in. The deadline simply
//     stops WAITING for them ('late'); the read itself keeps going and fills the rows in when it lands.
//
// Pure (no React Native imports): the timer is injectable so tests-deno drives every branch without waiting.

/** One edge-function call (preview-league, join-league). A cold start is a couple of seconds; the weak-signal estimate is about 4. */
export const FUNCTION_CALL_DEADLINE_MS = 15_000;
/** The league-list read after the join. Only the wait for "Go to the league" depends on it. */
export const POST_JOIN_REFRESH_DEADLINE_MS = 10_000;

export interface Timers {
  set(fn: () => void, ms: number): unknown;
  clear(id: unknown): void;
}

const REAL_TIMERS: Timers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
};

/**
 * Settles with `work`'s result, or with `onDeadline()` once `ms` have passed, whichever is first. Exactly one of them wins: a
 * late answer is dropped, a late rejection is swallowed (it must not become an unhandled rejection), and the timer is always
 * cleared. A rejection BEFORE the deadline passes through, so callers keep their own try/catch.
 */
export function withDeadline<T>(work: Promise<T>, ms: number, onDeadline: () => T, timers: Timers = REAL_TIMERS): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let done = false;
    const id = timers.set(() => {
      if (done) return;
      done = true;
      resolve(onDeadline());
    }, ms);
    work.then(
      (value) => {
        if (done) return;
        done = true;
        timers.clear(id);
        resolve(value);
      },
      (err) => {
        if (done) return; // the deadline already answered; nothing is listening for this
        done = true;
        timers.clear(id);
        reject(err);
      }
    );
  });
}

/** What a timed-out invoke looks like to the interpreters: a transport failure ("unreachable"), the same as a dropped connection. */
export function timedOutInvoke(): { data: null; error: Error } {
  return { data: null, error: new Error('timeout') };
}

/** The invoke, with its deadline. A timeout resolves as a transport failure; the real request is left to finish unheard. */
export function invokeWithDeadline(
  invoke: () => Promise<{ data: unknown; error: unknown }>,
  ms: number = FUNCTION_CALL_DEADLINE_MS,
  timers?: Timers
): Promise<{ data: unknown; error: unknown }> {
  return withDeadline(invoke(), ms, timedOutInvoke, timers);
}

export type ListWait = 'done' | 'late';

/**
 * Waits for the league-list read after a join, for at most `ms`. NEVER rejects and never errors: the person has already
 * joined, so a failed or stalled read changes only whether the facts rows are there yet ('late' = stopped waiting).
 */
export function waitForList(refresh: () => Promise<unknown>, ms: number = POST_JOIN_REFRESH_DEADLINE_MS, timers?: Timers): Promise<ListWait> {
  let work: Promise<ListWait>;
  try {
    work = refresh().then(
      () => 'done' as const,
      () => 'done' as const // a failed read is not a reason to hold the person: Home shows its own load-failed state
    );
  } catch {
    work = Promise.resolve('done' as const);
  }
  return withDeadline<ListWait>(work, ms, () => 'late', timers);
}

/**
 * "Go to the league" on "You're in": the league list is read AFTER the card shows, so a tap made before it lands waits for it
 * (the button shows its spinner), capped by waitForList's deadline. Home must not open on a list that is still empty, or it
 * would read as "No leagues yet" to someone who just joined.
 */
export function shouldOpenLeague(state: { tapped: boolean; listSettled: boolean }): boolean {
  return state.tapped && state.listSettled;
}

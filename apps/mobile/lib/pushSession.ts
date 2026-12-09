/**
 * The push token's life across sign-in and sign-out (local time W2, PR #703 review). Three async paths write the token:
 * the setup after sign-in, the re-save when the phone's zone changes, and the delete at sign-out. Without an order between
 * them, a setup or re-save still awaiting the token when the user signs out could write it AFTER the delete, leaving a live
 * token (a bearer capability for this device's pushes) on an account the user just left, and a watcher that keeps
 * re-saving it.
 *
 * The rule: sign-out starts a new generation. A write is sent only if its generation is still the current one, checked in the
 * same synchronous step that records it as in flight. Sign-out waits for every write already sent before it deletes, so the
 * delete is always the last word. Pure: the four effects are passed in, so Deno tests it with fakes (no React Native import).
 */
export interface PushSessionDeps {
  /** Get this device's push token, or null. `prompt` false never raises the iOS permission prompt. */
  register: (prompt: boolean) => Promise<string | null>;
  /** Write the token (and the phone's zone now) for this user. */
  save: (userId: string, token: string) => Promise<boolean>;
  /** Delete this user's token. */
  remove: (userId: string) => Promise<boolean>;
  /** Start watching the phone's zone; `resave` runs on a change. Returns the stop function. */
  watch: (resave: () => void) => () => void;
}

export interface PushSession {
  /** After sign-in: register, save, then watch the zone. Does nothing past a sign-out that happened meanwhile. */
  setup: (userId: string, prompt: boolean) => Promise<void>;
  /** At sign-out: no later write is sent, the watch stops, writes already sent finish, then the token is deleted. */
  signOut: (userId: string) => Promise<void>;
}

export function createPushSession(deps: PushSessionDeps): PushSession {
  let generation = 0;
  let stopWatch: (() => void) | null = null;
  const inFlight = new Set<Promise<unknown>>();

  const stop = () => {
    stopWatch?.();
    stopWatch = null;
  };

  /** Send the save only if `gen` is still current; the check and the in-flight record happen in one synchronous step. */
  const saveIfCurrent = (gen: number, userId: string, token: string): Promise<boolean> => {
    if (gen !== generation) return Promise.resolve(false);
    const p = deps.save(userId, token);
    inFlight.add(p);
    const done = () => { inFlight.delete(p); };
    p.then(done, done);
    return p;
  };

  return {
    async setup(userId, prompt) {
      const gen = generation;
      const token = await deps.register(prompt);
      if (!token) return;
      await saveIfCurrent(gen, userId, token);
      if (gen !== generation) return; // signed out while saving: no watch for an account that is gone
      stop();
      stopWatch = deps.watch(() => {
        if (gen !== generation) return;
        void deps.register(false).then((t) => (t ? saveIfCurrent(gen, userId, t) : false));
      });
    },
    async signOut(userId) {
      generation++;
      stop();
      await Promise.allSettled([...inFlight]);
      await deps.remove(userId);
    },
  };
}

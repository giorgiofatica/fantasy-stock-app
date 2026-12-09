/**
 * The push token's life across sign-in and sign-out (local time W2, PR #703 review). Three async paths write the token:
 * the setup after sign-in, the re-save when the phone's zone changes, and the delete at sign-out. Without an order between
 * them, a setup or re-save still awaiting the token when the user signs out could write it AFTER the delete, leaving a live
 * token (a bearer capability for this device's pushes) on an account the user just left, and a watcher that keeps
 * re-saving it.
 *
 * The rules:
 * - Sign-out (or an account deletion, `end`) starts a new generation and stops the zone watch. A save is sent only if its
 *   generation is still current, checked at the moment it is sent.
 * - Saves go out ONE AT A TIME, in order, so a re-save with a newer zone can never be overtaken by an older one.
 * - The zone watch starts BEFORE the first save, so a zone change while that save is in flight queues a re-save behind it
 *   (the watch's baseline and the save both read the zone in the same tick).
 * - Sign-out waits for saves already sent, but at most SIGN_OUT_SAVE_WAIT_MS: a hung request must never keep the person
 *   signed in. Past that the delete runs anyway; a request the server already holds cannot be recalled by any client, and
 *   is no worse than before this ordering existed.
 * Pure: the effects are passed in, so Deno tests it with fakes (no React Native import).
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
  /** How long sign-out waits for saves already sent; default SIGN_OUT_SAVE_WAIT_MS. */
  signOutWaitMs?: number;
}

export interface PushSession {
  /** After sign-in: register, watch the zone, save. Does nothing past a sign-out that happened meanwhile. */
  setup: (userId: string, prompt: boolean) => Promise<void>;
  /** At sign-out: no later save is sent, the watch stops, saves already sent finish (bounded), then the token is deleted. */
  signOut: (userId: string) => Promise<void>;
  /** The account is gone (deletion: the server scrubbed the token): no later save, the watch stops, no delete call. */
  end: () => void;
}

export const SIGN_OUT_SAVE_WAIT_MS = 5000;

export function createPushSession(deps: PushSessionDeps): PushSession {
  let generation = 0;
  let stopWatch: (() => void) | null = null;
  /** The tail of the save queue: every save runs after the one before it has settled. */
  let queue: Promise<unknown> = Promise.resolve();

  const stop = () => {
    stopWatch?.();
    stopWatch = null;
  };
  const invalidate = () => {
    generation++;
    stop();
  };

  /** Queue a save; when its turn comes it is sent only if `gen` is still current. */
  const enqueueSave = (gen: number, userId: string, token: string): Promise<boolean> => {
    const p = queue.then(() => (gen === generation ? deps.save(userId, token) : false));
    queue = p.then(() => undefined, () => undefined);
    return p;
  };

  return {
    async setup(userId, prompt) {
      const gen = generation;
      const token = await deps.register(prompt);
      if (!token || gen !== generation) return;
      stop();
      stopWatch = deps.watch(() => {
        if (gen !== generation) return;
        void deps.register(false).then((t) => (t ? enqueueSave(gen, userId, t) : false));
      });
      await enqueueSave(gen, userId, token);
    },
    async signOut(userId) {
      invalidate();
      const waitMs = deps.signOutWaitMs ?? SIGN_OUT_SAVE_WAIT_MS;
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([queue, new Promise((r) => { timer = setTimeout(r, waitMs); })]);
      clearTimeout(timer);
      await deps.remove(userId);
    },
    end() {
      invalidate();
    },
  };
}

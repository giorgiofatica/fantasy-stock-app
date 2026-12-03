/**
 * Crests: who is revealing right now. Pure (no React), for tests-deno.
 *
 * A new manager's standard crest is revealed INLINE, on "You're in {league}" / "{name} is ready", in place of the tick. The
 * tab host (components/crests/CrestRevealHost.tsx) reveals crests earned later. Both read the same "unshown" list, so while an
 * inline reveal is on screen (and until its "shown" mark has settled) the host must stand down, or the same crest would play
 * twice: once on the join screen, once on the tabs behind it. Each inline reveal takes a hold and gives it back; the host
 * waits for zero holds and re-checks when they clear.
 */
let holds = 0;
const listeners = new Set<() => void>();

function emit(): void {
  listeners.forEach((l) => l());
}

export function inlineRevealActive(): boolean {
  return holds > 0;
}

export function subscribeInlineReveal(l: () => void): () => void {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

/** Takes a hold. Returns the release, which is safe to call more than once. */
export function holdInlineReveal(): () => void {
  holds += 1;
  emit();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holds -= 1;
    emit();
  };
}

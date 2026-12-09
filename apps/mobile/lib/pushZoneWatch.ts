/**
 * Re-save the push token when the phone's time zone changes (local-time W2). A push names a time in the zone stored beside
 * the token; a traveller who lands in another zone would otherwise keep getting the old one until the next sign-in. The zone
 * store (lib/time/useDeviceTimeZone.ts) re-reads the phone whenever the app returns to the foreground and tells its listeners
 * only when the zone really changed; this wires that feed to the re-save.
 *
 * Pure: the feed, the zone reader and the re-save are passed in, so Deno tests it with fakes (no React Native import).
 */
export interface ZoneWatchDeps {
  /** Register a "the zone may have changed" listener; returns its unsubscribe (useDeviceTimeZone's subscribeDeviceTimeZone). */
  subscribe: (listener: () => void) => () => void;
  /** The phone's zone now. */
  readZone: () => string;
  /** Write the token with the new zone again. Never awaited here: a failed save is logged by the store and retried at the next change or sign-in. */
  resave: () => void;
}

/** Start watching; the returned function stops it. The listener fires only when the zone differs from the last one saved or seen. */
export function watchZoneForPush(deps: ZoneWatchDeps): () => void {
  let last = deps.readZone();
  return deps.subscribe(() => {
    const now = deps.readZone();
    if (now === last) return;
    last = now;
    deps.resave();
  });
}

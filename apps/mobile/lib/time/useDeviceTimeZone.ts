/**
 * useDeviceTimeZone: the phone's current IANA zone, for every time a player reads (lib/time/localTime.ts formats it). One shared
 * store: it is read once at start and again whenever the app comes back to the foreground (a traveller who landed in another
 * zone; changing the zone in Settings also leaves the app). Every component that uses the hook re-renders when the zone changes.
 *
 * Display only: market and scoring logic never read this (they stay on America/New_York).
 */
import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { pickDeviceZone, type DeviceZoneRead } from './deviceZone';

type LocalizationModule = typeof import('expo-localization');

let localization: LocalizationModule | null | undefined;

/** expo-localization, or null on a build without its native module (then the Intl zone alone is used). */
function loadLocalization(): LocalizationModule | null {
  if (localization !== undefined) return localization;
  try {
    localization = require('expo-localization') as LocalizationModule;
  } catch {
    localization = null;
  }
  return localization;
}

function readZoneFull(): DeviceZoneRead {
  let calendarZone: string | null = null;
  try {
    calendarZone = loadLocalization()?.getCalendars()[0]?.timeZone ?? null;
  } catch {
    calendarZone = null;
  }
  let intlZone: string | null = null;
  try {
    intlZone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? null;
  } catch {
    intlZone = null;
  }
  const read = pickDeviceZone(calendarZone, intlZone);
  if (__DEV__ && read.disagree) console.warn(`[time zone] calendar says ${calendarZone}, Intl says ${intlZone}; using ${read.zone}`);
  return read;
}

function readZone(): string {
  return readZoneFull().zone;
}

/**
 * The phone's zone AND where it came from, read fresh (no store change, no listener fired). The push-token write needs the
 * source: a 'fallback' read (neither the calendar nor Intl gave a usable zone) is "America/New_York" only because the app
 * must show something, so it is NOT stored as the phone's zone (lib/pushTokenStore.ts pushTokenRow).
 */
export function readDeviceZoneRead(): DeviceZoneRead {
  return readZoneFull();
}

let current: string | null = null;
const listeners = new Set<() => void>();
let unsubscribeNative: (() => void) | null = null;

function refresh(): void {
  const next = readZone();
  if (next === current) return;
  current = next;
  for (const l of listeners) l();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) {
    const appState = AppState.addEventListener('change', (s) => {
      if (s === 'active') refresh();
    });
    unsubscribeNative = () => {
      appState.remove();
    };
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      unsubscribeNative?.();
      unsubscribeNative = null;
    }
  };
}

function getSnapshot(): string {
  if (current === null) current = readZone();
  return current;
}

/** The zone's change feed for code outside React (the push-token re-save, lib/pushZoneWatch.ts): fires after a foreground read finds a new zone. */
export { subscribe as subscribeDeviceTimeZone };

/** The phone's current zone ("America/Los_Angeles"), or America/New_York when it cannot be read. */
export function useDeviceTimeZone(): string {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/** The same zone outside React (a callback, a reducer's event). Re-reads the phone. */
export function readDeviceTimeZone(): string {
  refresh();
  return getSnapshot();
}

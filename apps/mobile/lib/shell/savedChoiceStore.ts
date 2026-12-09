import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';

import { pendingRoute } from './pendingRoute';
import { parseSavedChoice, SAVED_CHOICE_KEY, serializeChoice } from './savedChoice';

// The saved cold-install choice (lib/shell/savedChoice.ts has the reasoning), bound to AsyncStorage and the app-wide
// pendingRoute. Imported once by app/_layout.tsx, which holds the splash until `loaded` so the saved choice is back in the
// pendingRoute BEFORE the first auth phase is reported (a later restore could miss the replay at 'ready').

let loadedFlag = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

pendingRoute.attachPersistence({
  save: (route) => {
    AsyncStorage.setItem(SAVED_CHOICE_KEY, serializeChoice(route, Date.now())).catch(() => {});
  },
  clear: () => {
    AsyncStorage.removeItem(SAVED_CHOICE_KEY).catch(() => {});
  },
});

AsyncStorage.getItem(SAVED_CHOICE_KEY)
  .then((raw) => {
    const route = parseSavedChoice(raw, Date.now());
    if (route) pendingRoute.restoreChoice(route);
    else if (raw) AsyncStorage.removeItem(SAVED_CHOICE_KEY).catch(() => {}); // expired or unreadable: gone
  })
  .catch(() => {})
  .finally(() => {
    loadedFlag = true;
    emit();
  });

/** True once the saved choice has been read back (or there was none, or storage failed). */
export function useSavedChoiceLoaded(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => loadedFlag
  );
}

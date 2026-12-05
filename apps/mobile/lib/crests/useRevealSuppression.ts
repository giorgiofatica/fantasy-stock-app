import { useEffect } from 'react';

import { holdRevealSuppression } from './revealPlacement';

/** While `active`, no crest reveal plays (the draft room, a sheet, a popup: lib/crests/revealPlacement.ts). */
export function useRevealSuppression(active: boolean): void {
  useEffect(() => {
    if (!active) return undefined;
    return holdRevealSuppression();
  }, [active]);
}

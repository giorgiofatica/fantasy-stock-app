/**
 * useWaitingPrices: the live price and recent daily bars of the waiting stocks Home never asked about (weekStartWaiting
 * .waitingToPrice: the opponent's), so their rows open the same player card your own waiting row does (Week gain "–"). One read
 * (priceReads: the quote batch and the bars) per set of symbols. Until it lands, or if it fails, there is no price: the row is not
 * pressable (no press feedback), as any row whose card cannot be built. Under the capture seam the fixture quotes already price
 * every stock: no network.
 */
import { useEffect, useState } from 'react';

import { readPriceMarks } from '../money/priceReads';
import type { DailyBar } from '../money/prevClose';
import { SEAM_ON } from './devSeam';

export interface WaitingPrices {
  prices: Readonly<Record<string, number>>;
  bars: Readonly<Record<string, readonly DailyBar[]>>;
}

const NONE: WaitingPrices = { prices: {}, bars: {} };

export function useWaitingPrices(symbols: readonly string[]): WaitingPrices {
  const key = symbols.join(',');
  const [state, setState] = useState<{ key: string; marks: WaitingPrices }>({ key: '', marks: NONE });
  useEffect(() => {
    if (SEAM_ON || !key) return;
    let cancelled = false;
    readPriceMarks(key.split(','), new Date())
      .then((m) => {
        if (!cancelled) setState({ key, marks: { prices: m.prices, bars: m.bars } });
      })
      .catch((err: Error) => console.warn('[matchup] waiting prices failed', err.message));
    return () => {
      cancelled = true;
    };
  }, [key]);
  // Only the read for THESE symbols: a new set has no prices until its own read lands.
  return state.key === key ? state.marks : NONE;
}

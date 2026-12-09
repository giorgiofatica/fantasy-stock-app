/**
 * marketFacts: what follows from a new market row (hours plan, workstream 4). PURE.
 */
import type { SheetLeague } from '../shell/leagueSheet';
import type { MarketCalendarSession } from '../time/marketWeek';
import { getSeasonLabel, getSeasonPhase } from '../weekStatus';

type Facts = {
  status?: string | null;
  reason?: string | null;
  session_open_at?: string | null;
  session_close_at?: string | null;
  next_open_at?: string | null;
  schedule?: string | null;
  trading_day?: string | null;
  next_trading_day?: string | null;
  skew_ms?: number;
};

const KEYS = ['status', 'reason', 'session_open_at', 'session_close_at', 'next_open_at', 'schedule', 'trading_day', 'next_trading_day'] as const;
/** A different clock offset this large means the phone's clock was changed; smaller is network timing. */
const SKEW_TOLERANCE_MS = 5000;

/** The same answer a second time: nothing on screen would change, so the row in hand is kept and nothing reloads. */
export function sameMarketFacts<T extends Facts>(a: T | null, b: T | null): boolean {
  if (!a || !b) return a === b;
  return KEYS.every((k) => (a[k] ?? null) === (b[k] ?? null)) && Math.abs((a.skew_ms ?? 0) - (b.skew_ms ?? 0)) < SKEW_TOLERANCE_MS;
}

type SheetFacts = Parameters<typeof getSeasonPhase>[0];

/**
 * The sheet rows at this market row and this instant (server's clock): live or closed, and a season that has started since the
 * rows were read. Returns the SAME array when nothing differs.
 */
export function sheetForMarket(
  sheet: SheetLeague[],
  leagues: (NonNullable<SheetFacts> & { id: string })[],
  market: { status: string } | null,
  calendar: MarketCalendarSession[],
  seasonNow: Date,
): SheetLeague[] {
  if (!market) return sheet;
  const marketOpen = market.status === 'open';
  let changed = false;
  const next = sheet.map((row) => {
    const league = leagues.find((l) => l.id === row.id);
    if (!league) return row;
    const seasonPhase = getSeasonPhase(league, seasonNow, calendar);
    const seasonLabel = getSeasonLabel(seasonPhase, league, calendar);
    if (row.marketOpen === marketOpen && row.seasonPhase === seasonPhase && row.seasonLabel === seasonLabel) return row;
    changed = true;
    return { ...row, marketOpen, seasonPhase, seasonLabel };
  });
  return changed ? next : sheet;
}

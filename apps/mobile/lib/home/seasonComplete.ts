// The season-over card's one headline (Giorgio, 2026-12-12, #call-lean-home-more): "Champion" or your place, and "Season complete"
// only when no place is proved. The words that left the screen ("Season complete", "You won …", the record) are still spoken.
// Pure, for tests-deno.
import { CHAMPION_LABEL, SEASON_COMPLETE_TITLE, placeLabel } from './homeCopy';

export function seasonCompleteHead({ champion, place, detail }: {
  champion: boolean;
  /** Your final place, null until the playoff result proves it (GS-4). */
  place: number | null;
  /** The dropped subtitle: "You won League B", or "League B · 8–3". */
  detail: string;
}): { headline: string; spoken: string } {
  const proved = champion ? CHAMPION_LABEL : place !== null ? placeLabel(place) : null;
  return {
    headline: proved ?? SEASON_COMPLETE_TITLE,
    spoken: [SEASON_COMPLETE_TITLE, proved, detail].filter(Boolean).join('. ') + '.',
  };
}

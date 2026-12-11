// DEV capture only (EXPO_PUBLIC_CAPTURE_SEASON_GAIN, never read in a release bundle): a JSON {"season": n, "best": n} that overrides the
// season-over card's Season gain and Best week amounts, so the number-fit gate can shoot a seven-figure gain. Read in ONE place, under __DEV__.
const RAW: string | undefined = __DEV__ ? process.env.EXPO_PUBLIC_CAPTURE_SEASON_GAIN || undefined : undefined;

function parse(raw: string | undefined): { season?: number; best?: number } | undefined {
  try {
    return raw ? (JSON.parse(raw) as { season?: number; best?: number }) : undefined;
  } catch {
    return undefined;
  }
}

export const CAPTURE_SEASON_GAIN: { season?: number; best?: number } | undefined = parse(RAW);

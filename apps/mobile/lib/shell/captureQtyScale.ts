// DEV capture only (EXPO_PUBLIC_CAPTURE_QTY_SCALE, never read in a release bundle): a JSON map of fixture user id to a multiplier on that
// manager's snapshot quantities, with "me" for your own seat, so the number-fit gate can shoot All matchups with five-digit totals and a
// near-tie game. Read in ONE place, under __DEV__.
const RAW: string | undefined = __DEV__ ? process.env.EXPO_PUBLIC_CAPTURE_QTY_SCALE || undefined : undefined;

function parse(raw: string | undefined): Record<string, number> | undefined {
  try {
    return raw ? (JSON.parse(raw) as Record<string, number>) : undefined;
  } catch {
    return undefined;
  }
}

export const CAPTURE_QTY_SCALE: Record<string, number> | undefined = parse(RAW);

/** The multiplier for one manager (1 when the knob is off or names nobody). */
export function captureQtyScaleFor(userId: string, myUserId: string): number {
  if (!CAPTURE_QTY_SCALE) return 1;
  return CAPTURE_QTY_SCALE[userId] ?? (userId === myUserId ? CAPTURE_QTY_SCALE.me : undefined) ?? 1;
}

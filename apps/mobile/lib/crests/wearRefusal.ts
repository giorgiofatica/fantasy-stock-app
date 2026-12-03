/**
 * Crests: what the sheet does when a Wear does not save. Pure, for tests-deno.
 *
 * Giorgio picked "A" (2026-12-03, planner/crests-in-build-18): when a Wear tap does not save, the sheet shows exactly
 * "Couldn't wear this crest. Try again." The Wear button stays so he can tap again, and the worn crest does not change.
 * It is shown on ANY failure of set_worn_crest: a returned error (crestApi.wearCrest resolves false), a refused status, or a
 * throw. It clears on the next tap and when the sheet closes (or shows another crest).
 */
export const WEAR_REFUSED_LINE = "Couldn't wear this crest. Try again.";

const NBSP = ' ';

/** The line for the screen: "Try again." can never sit alone on a last line (the space inside it is a no-break space). */
export function wearRefusedDisplay(line: string = WEAR_REFUSED_LINE): string {
  return line.replace('Try again.', 'Try' + NBSP + 'again.');
}

/** Wears the crest and answers true only if the server accepted it. A throw is a failure, never an unhandled rejection. */
export async function runWear(wear: () => Promise<boolean>): Promise<boolean> {
  try {
    return (await wear()) === true;
  } catch {
    return false;
  }
}

export interface WearLineState {
  refused: boolean;
}
export type WearLineEvent = 'tap' | 'failed' | 'succeeded' | 'closed' | 'crest-changed';

export const WEAR_LINE_INITIAL: WearLineState = { refused: false };

/** The line is on only between a failure and the next tap, close or crest change. */
export function wearLineReduce(state: WearLineState, event: WearLineEvent): WearLineState {
  switch (event) {
    case 'failed':
      return state.refused ? state : { refused: true };
    case 'tap':
    case 'succeeded':
    case 'closed':
    case 'crest-changed':
      return state.refused ? { refused: false } : state;
    default:
      return state;
  }
}

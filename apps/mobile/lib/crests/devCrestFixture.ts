/**
 * Crests: the ONE in-memory crest fixture state of a DEV capture build (the game seam), shared by every fixture that answers a
 * read in the seam's place. Seam only: with EXPO_PUBLIC_GAME_SEAM off this is null and `crestifyFixture` returns its input as it
 * came, so nothing here reaches a release build's data.
 *
 * Why it is its own module: lib/game/seamCalls.ts answers the crest RPCs from this state, but Home and League read their fixture
 * data DIRECTLY (useHomeLeague's fixtureHomeLeague, useLeagueStandings), not through seamRpc, so the crest beside a manager's name
 * never reached them (the Home cards showed initials while the header avatar showed the crest). They now take their crests from
 * the same state, so a Wear on the sheet changes the crest everywhere on the next read.
 */
import { SEAM_ON } from '../game/devSeam';
import { createCrestFixtureState, parseCrestFixture, withFixtureCrests, type CrestFixtureState } from './crestFixture';

/** EXPO_PUBLIC_CREST_FIXTURE, seam only. */
export const CREST_FIXTURE = SEAM_ON ? parseCrestFixture(process.env.EXPO_PUBLIC_CREST_FIXTURE) : null;

/** The in-memory state the four crest reads and writes answer from; null when the knob is off. */
export const crestState: CrestFixtureState | null = CREST_FIXTURE ? createCrestFixtureState(CREST_FIXTURE) : null;

/** Puts the crest beside every manager id in a fixture answer (as the real reads carry `crest_id`); unchanged when the knob is off. */
export function crestifyFixture<T>(value: T): T {
  return crestState ? withFixtureCrests(value, crestState) : value;
}

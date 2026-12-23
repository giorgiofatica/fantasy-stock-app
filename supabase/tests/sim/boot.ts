/**
 * Import this FIRST (before anything that loads a handler). It puts the one sim clock in place, once
 * (sim_clock.ts); the run moves it with clock.set(). Handlers read module-level time references
 * (symbols-search's PriceCache binds Date.now at import), so the clock must exist before any of them
 * is imported and must never be restored and reinstalled mid-run.
 */
import { installSimClock, type SimClock } from './sim_clock.ts';
import { setFakeEnv } from './harness.ts';

export const START = '2027-01-01T12:00:00Z'; // Friday; the sim moves from here
export const clock: SimClock = installSimClock(START, { deterministic: true });
setFakeEnv();

/**
 * Math.random, crypto.getRandomValues and crypto.randomUUID, seeded (mulberry32), so a run replays from its
 * seed: the handlers' shuffles use Math.random, the database's random draft order uses gen_random_uuid(),
 * and an auto-pick signs its turn with randomUUID().
 * World.create calls this with the run's seed and World.close puts the real ones back.
 */
const realRandom = Math.random;
const realGetRandomValues = crypto.getRandomValues.bind(crypto);
const realRandomUUID = crypto.randomUUID.bind(crypto);
export function seedRandom(seed: number | null) {
  if (seed === null) { Math.random = realRandom; (crypto as { getRandomValues: unknown }).getRandomValues = realGetRandomValues; (crypto as { randomUUID: unknown }).randomUUID = realRandomUUID; return; }
  const stream = (a: number) => () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  };
  const next = stream(seed >>> 0), ids = stream((seed ^ 0x9e3779b9) >>> 0);
  Math.random = () => next() / 4294967296;
  // PGlite's gen_random_uuid() (the draft's random order draws on it) takes its bytes from
  // crypto.getRandomValues, so seeding it makes the database's own randomness replayable too.
  (crypto as { getRandomValues: unknown }).getRandomValues = (view: ArrayBufferView) => {
    const u = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
    for (let i = 0; i < u.length; i++) u[i] = next() & 255;
    return view;
  };
  // its own stream: an id a handler draws must not move the draws the season is made of
  (crypto as { randomUUID: unknown }).randomUUID = () => {
    const h = Array.from({ length: 4 }, () => ids().toString(16).padStart(8, '0')).join('');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20)}`;
  };
}

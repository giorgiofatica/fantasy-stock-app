/**
 * Crests (workstream 4): reading what the server returns about the CALLER'S OWN crests, and deciding what the collection
 * and the reveal do with it. Pure, for tests-deno. The calls themselves live in crestApi.ts.
 *
 * The server's reads (migration 20261216000005): `get_my_crests()` returns every crest the caller holds (locked ones are
 * not returned; the app knows the set), with `is_worn` and `revealed_at`; `get_unrevealed_crests()` returns the held
 * crests not yet shown, oldest first; `mark_crests_revealed(ids)` marks them; `set_worn_crest(id)` wears one.
 */
import { countedAs, crestGroups, crestTotal, drawableCrest, isHiddenCrest, visibleCrests, type CrestDef, type CrestGroup, type CrestId } from './catalog';

export interface HeldCrest {
  id: CrestId;
  /** ISO timestamp the crest was earned. */
  earnedAt: string;
  /** Null until the reveal has shown it. */
  revealedAt: string | null;
}

export interface MyCrests {
  held: readonly HeldCrest[];
  /** The crest the caller wears, or null (wearing none, or one this build cannot draw). */
  worn: CrestId | null;
}

export const NO_CRESTS: MyCrests = { held: [], worn: null };

/**
 * The store's state with these crests stamped as shown, FOR `userId` (the person the mark was sent for). Pure, so the guard is
 * tested as a function. A mark that resolves after a sign-out or a switch to someone else returns `state` itself, unchanged
 * (same object: the caller can tell nothing happened), so it never stamps the next person's crests. A crest already stamped keeps
 * its first date.
 */
export function stampRevealed<S extends { userId: string | null; mine: MyCrests }>(state: S, ids: readonly CrestId[], userId: string, stamp: string): S {
  if (state.userId !== userId) return state;
  return {
    ...state,
    mine: { ...state.mine, held: state.mine.held.map((h) => (ids.includes(h.id) && h.revealedAt === null ? { ...h, revealedAt: stamp } : h)) },
  };
}

function asRows(data: unknown): Record<string, unknown>[] {
  return Array.isArray(data) ? data.filter((r): r is Record<string, unknown> => typeof r === 'object' && r !== null) : [];
}

/** `get_my_crests` rows as the caller's collection. A row whose slug this build does not know is left out (a newer server). */
export function parseMyCrests(data: unknown): MyCrests {
  const held: HeldCrest[] = [];
  let worn: CrestId | null = null;
  for (const row of asRows(data)) {
    const id = drawableCrest(row.crest_id);
    if (!id) continue;
    held.push({
      id,
      earnedAt: typeof row.earned_at === 'string' ? row.earned_at : '',
      revealedAt: typeof row.revealed_at === 'string' ? row.revealed_at : null,
    });
    if (row.is_worn === true) worn = id;
  }
  return { held, worn };
}

export interface UnrevealedCrest {
  id: CrestId;
  earnedAt: string;
}

/** `get_unrevealed_crests` rows, oldest first (the server's order is kept). Unknown slugs are left out here and, because
 * they are never passed to `mark_crests_revealed`, stay unshown for a build that knows them. */
export function parseUnrevealed(data: unknown): UnrevealedCrest[] {
  const out: UnrevealedCrest[] = [];
  for (const row of asRows(data)) {
    const id = drawableCrest(row.crest_id);
    if (id) out.push({ id, earnedAt: typeof row.earned_at === 'string' ? row.earned_at : '' });
  }
  return out;
}

/**
 * Which unshown crests the reveal plays NOW, in order (two earned together are shown one after the other).
 *
 *  - A crest that is hidden (Recruiter, unless the server says it is awardable) is never revealed here.
 *  - Navy is never revealed: it is not earned (the server marks it shown; this holds even if a row is not).
 *  - The standard crest is revealed on "You're in {league}" (or "{name} is ready"), the manager's first league, so it is
 *    held back while the manager is in no league; an account that already has one gets it on its next open (the plan,
 *    "Settled during the build" 6: one reveal, not a queue).
 */
export function crestsToRevealNow(unrevealed: readonly UnrevealedCrest[], inLeague: boolean, showRecruiter = false): CrestId[] {
  return unrevealed.filter((c) => c.id !== 'standard_navy' && !isHiddenCrest(c.id, showRecruiter) && (inLeague || c.id !== 'standard')).map((c) => c.id);
}

/** The standard crest, if the join/created screen should reveal it in place of the tick: true only while it is unshown. */
export function standardRevealPending(unrevealed: readonly UnrevealedCrest[]): boolean {
  return unrevealed.some((c) => c.id === 'standard');
}

export interface CrestTile {
  def: CrestDef;
  held: boolean;
  worn: boolean;
  /** ISO earned date for a held crest, else null. */
  earnedAt: string | null;
}

export interface CrestTileGroup extends Omit<CrestGroup, 'crests'> {
  tiles: readonly CrestTile[];
}

/** The Crests screen: the visible crests by kind, each held (colour) or locked (grey), the worn one marked. Navy is shown
 * only when held (a server without its row yet): it is never drawn locked. */
export function collectionGroups(mine: MyCrests, showRecruiter = false): CrestTileGroup[] {
  const byId = new Map(mine.held.map((h) => [h.id, h]));
  return crestGroups(showRecruiter).map(({ crests, ...group }) => ({
    ...group,
    tiles: crests.filter((def) => def.id !== 'standard_navy' || byId.has(def.id)).map((def) => {
      const h = byId.get(def.id);
      return { def, held: h !== undefined, worn: mine.worn === def.id && h !== undefined, earnedAt: h ? h.earnedAt || null : null };
    }),
  }));
}

/** How many of the collection's crests the manager holds (a held crest the app hides does not count toward the total). */
export function heldCount(mine: MyCrests, showRecruiter = false): number {
  const shown = new Set(visibleCrests(showRecruiter).map((c) => c.id));
  return new Set(mine.held.filter((h) => shown.has(h.id)).map((h) => countedAs(h.id))).size;
}

/** The collection's total: 20, or 21 when the server says Recruiter can be earned. */
export function collectionTotal(showRecruiter = false): number {
  return crestTotal(showRecruiter);
}

const NBSP = '\u00a0';

/**
 * The count beside the collection's name, "3 of 20" (his "A", 2026-12-03, planner/crests-in-build-18): the number held, "of",
 * then the total that can be earned. The spaces are no-break spaces, so "N of M" never splits across lines at AX5. The TOTAL is
 * never a literal: it is `collectionTotal`, the same list the Crests screen draws (20, or 21 when `crests_awardable` lists
 * friend_joined).
 */
export function crestCountText(held: number, total: number): string {
  return held + NBSP + 'of' + NBSP + total;
}

/** The count beside the collection's name: the held count over the screen's own total. */
export function crestCountLabel(mine: MyCrests, showRecruiter = false): string {
  return crestCountText(heldCount(mine, showRecruiter), collectionTotal(showRecruiter));
}

/** The worn crest as a tile, for the big one at the top of the Crests screen. Null: wearing none. */
export function wornTile(mine: MyCrests, showRecruiter = false): CrestTile | null {
  for (const g of collectionGroups(mine, showRecruiter)) {
    const t = g.tiles.find((x) => x.worn);
    if (t) return t;
  }
  return null;
}

/** True when `id` is a crest the caller holds and does not already wear, i.e. the sheet shows "Wear". */
export function canWear(mine: MyCrests, id: CrestId): boolean {
  return mine.held.some((h) => h.id === id) && mine.worn !== id;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DATE_SHAPE = /^[A-Z][a-z]{2} \d{1,2}, \d{4}$/;

/**
 * The date part of the earned line: "Nov 9, 2026", short month, day, comma, four-digit year. The year is ALWAYS shown, this
 * year included (Giorgio, 2026-12-03, "C"). In the manager's OWN time zone: `timeZone` is a test seam and is the device's
 * zone when omitted, so an `earned_at` near midnight UTC reads as the manager's local day. Explicit Intl options and `format`
 * (never formatToParts: Hermes mis-tags parts without explicit options, docs "Hermes formatToParts gap"); if an engine ever
 * answers in another shape, it is built by hand from the device's own date. Null for a date that cannot be read.
 */
export function earnedDateText(iso: string | null | undefined, timeZone?: string): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  try {
    const text = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone }).format(d);
    if (DATE_SHAPE.test(text)) return text;
  } catch {
    // An engine without this option set: build it by hand below.
  }
  return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
}

/** "Earned Nov 9, 2026" for a HELD crest; a LOCKED crest has NO date (null). One string, plain spaces (for VoiceOver and tests). */
export function earnedLine(tile: Pick<CrestTile, 'held' | 'earnedAt'>, timeZone?: string): string | null {
  if (!tile.held) return null;
  const date = earnedDateText(tile.earnedAt, timeZone);
  return date === null ? null : `Earned ${date}`;
}

/**
 * The same line for the screen: every space is a no-break space, so "Earned" never sits alone on a line and the date never
 * splits between "Nov 9," and "2026" at XXXL/AX5. (The line is short, about 18 characters, and the sheet is wider.)
 */
export function earnedLineDisplay(line: string): string {
  return line.replace(/ /g, NBSP);
}

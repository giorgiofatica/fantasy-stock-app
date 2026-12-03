/**
 * Crests (workstream 4, the app): the catalogue the app KNOWS, as pure data. For tests-deno.
 *
 * The server holds the catalogue as data keyed by a stable slug (`crests.id`, migration 20261216000000) and returns only
 * what a manager HOLDS; locked crests are not returned, so this file is where the app learns the whole set, draws the
 * locked ones in grey and says what earns each (PRODUCT_RULES: "Every crest is visible from the first day").
 *
 * EVERY WORD below is verbatim from docs/PRODUCT_RULES.md (Onboarding, "The 21 names", "The lines, approved", and
 * "Recruiter is earned through a personal invite", 2026-12-03). Nothing is filled in per manager: a crest's line is the
 * same for everyone (his words: "i dont want examples, it should be the same for everyone"). The board that drew them is
 * docs/design/screens/crest-set-1125.jsx (window.KSCrestNames / KSCrestLines / KSCrestHidden).
 *
 * RECRUITER (the Planner's personal-invites spec, section 10): the first build that reads crests must already KNOW it, its
 * name, icon and both approved lines, but must NOT SHOW it. The server lists it (`awardable = false`) and never gives it
 * until personal invites ship, so a crest nobody can earn stays out of the collection and out of its count (the plan, "A
 * friend joined while it waits for his ruling"). SHOW_RECRUITER is the ONE switch: flipping it to true is the whole change.
 */

/** The server's `crests.kind` values. */
export type CrestKind = 'standard' | 'first' | 'in_season' | 'end_of_season' | 'across_seasons';

/** Which drawing a crest carries (the board's icon keys; one icon each, none shared). */
export type CrestIconKey =
  | 'mark' | 'gavel' | 'flag' | 'hook' | 'whistle' | 'rings'
  | 'bull' | 'bolt' | 'dog' | 'bearFace'
  | 'cup' | 'medal' | 'ladder' | 'seed' | 'summit' | 'diamond' | 'spoon'
  | 'repeat' | 'chevrons' | 'globe' | 'star7';

export interface CrestDef {
  /** The server's slug (`crests.id`). */
  id: CrestId;
  kind: CrestKind;
  icon: CrestIconKey;
  /** The approved name. */
  name: string;
  /** The approved line for a crest the manager holds. */
  held: string;
  /** The approved line for a locked crest (what earns it); null where it can never be locked (Rookie). */
  locked: string | null;
}

/** THE switch for Recruiter (see the header). False until personal invites ship. */
export const SHOW_RECRUITER = false;

/** The server's slugs, in the server's own order (`crests.sort`): the order the collection draws them in. */
export const CREST_IDS = [
  'standard',
  'first_draft', 'first_week_won', 'first_claim_won', 'started_league', 'friend_joined',
  'best_week', 'biggest_margin', 'beat_first_place', 'worst_week',
  'champion', 'runner_up', 'made_playoffs', 'top_seed', 'top_scorer', 'unbeaten', 'last_place',
  'back_to_back', 'three_seasons', 'two_leagues', 'mag7',
] as const;

export type CrestId = (typeof CREST_IDS)[number];

/** All 21 the app knows, Recruiter included. Use `visibleCrests()` for anything a person sees. */
export const CRESTS: readonly CrestDef[] = [
  { id: 'standard', kind: 'standard', icon: 'mark', name: 'Rookie', held: 'You made your account.', locked: null },

  { id: 'first_draft', kind: 'first', icon: 'gavel', name: 'Draft Day', held: 'You finished your first draft.', locked: 'Finish a draft.' },
  { id: 'first_week_won', kind: 'first', icon: 'flag', name: 'First Win', held: 'You won your first week.', locked: 'Win a week.' },
  { id: 'first_claim_won', kind: 'first', icon: 'hook', name: 'Off the Wire', held: 'You won your first claim.', locked: 'Win a claim.' },
  { id: 'started_league', kind: 'first', icon: 'whistle', name: 'Founder', held: 'You started a league.', locked: 'Start a league.' },
  { id: 'friend_joined', kind: 'first', icon: 'rings', name: 'Recruiter', held: 'A friend joined from your invite.', locked: 'Have a friend join from your invite.' },

  { id: 'best_week', kind: 'in_season', icon: 'bull', name: 'Bull Run', held: 'You had the best week in your league.', locked: 'Have the best week in your league.' },
  { id: 'biggest_margin', kind: 'in_season', icon: 'bolt', name: 'Blowout', held: 'You won by the biggest margin of the week.', locked: 'Win by the biggest margin of the week.' },
  { id: 'beat_first_place', kind: 'in_season', icon: 'dog', name: 'Underdog', held: 'You beat the manager in first place.', locked: 'Beat the manager in first place.' },
  { id: 'worst_week', kind: 'in_season', icon: 'bearFace', name: 'Bear Week', held: 'You had the worst week in your league.', locked: 'Have the worst week in your league.' },

  { id: 'champion', kind: 'end_of_season', icon: 'cup', name: 'Champion', held: 'You won a league.', locked: 'Win a league.' },
  { id: 'runner_up', kind: 'end_of_season', icon: 'medal', name: 'Runner-Up', held: 'You finished second in a league.', locked: 'Finish second in a league.' },
  { id: 'made_playoffs', kind: 'end_of_season', icon: 'ladder', name: 'Playoff Bound', held: 'You made the playoffs.', locked: 'Make the playoffs.' },
  { id: 'top_seed', kind: 'end_of_season', icon: 'seed', name: 'Top Seed', held: 'You had the best regular-season record.', locked: 'Finish the regular season with the best record.' },
  { id: 'top_scorer', kind: 'end_of_season', icon: 'summit', name: 'Top Scorer', held: 'You had the biggest total gain of a season.', locked: 'Have the biggest total gain of a season.' },
  { id: 'unbeaten', kind: 'end_of_season', icon: 'diamond', name: 'Unbeaten', held: 'You went a regular season without a loss.', locked: 'Go a regular season without a loss.' },
  { id: 'last_place', kind: 'end_of_season', icon: 'spoon', name: 'Wooden Spoon', held: 'You finished last in a league.', locked: 'Finish last in a league.' },

  { id: 'back_to_back', kind: 'across_seasons', icon: 'repeat', name: 'Back to Back', held: 'You won the same league two seasons running.', locked: 'Win the same league two seasons running.' },
  { id: 'three_seasons', kind: 'across_seasons', icon: 'chevrons', name: 'Veteran', held: 'You finished three seasons.', locked: 'Finish three seasons.' },
  { id: 'two_leagues', kind: 'across_seasons', icon: 'globe', name: 'Globetrotter', held: 'You won a title in two different leagues.', locked: 'Win a title in two different leagues.' },
  { id: 'mag7', kind: 'across_seasons', icon: 'star7', name: 'Mag 7', held: "You've held every Mag 7 stock.", locked: 'Hold all seven: Apple, Microsoft, Alphabet, Amazon, Nvidia, Meta, Tesla.' },
];

const BY_ID: ReadonlyMap<string, CrestDef> = new Map(CRESTS.map((c) => [c.id, c]));

/** The crest hidden from every list and count in this build (see SHOW_RECRUITER). */
export function isHiddenCrest(id: CrestId): boolean {
  return id === 'friend_joined' && !SHOW_RECRUITER;
}

/** True for a slug this build knows. A crest a NEWER build adds is unknown here and must be left alone (not drawn,
 * never marked revealed), so the build that knows it can still show it. */
export function isCrestId(value: unknown): value is CrestId {
  return typeof value === 'string' && BY_ID.has(value);
}

export function crestDef(id: CrestId): CrestDef {
  return BY_ID.get(id) as CrestDef;
}

/** The crests a person can see in the collection, in the server's order. Recruiter is not among them yet. */
export function visibleCrests(): readonly CrestDef[] {
  return CRESTS.filter((c) => !isHiddenCrest(c.id));
}

/** How many crests the collection counts. 20 until personal invites ship. */
export function crestTotal(): number {
  return visibleCrests().length;
}

/** The kind's word on the Crests screen. The four headings are approved ("Yes to both", 2026-12-03); "Standard" is how the
 * board draws the standard crest's own row and was NOT asked, so it is not approved yet (PRODUCT_RULES, "Not asked"). */
export const KIND_HEADING: Record<CrestKind, string> = {
  standard: 'Standard',
  first: 'Firsts',
  in_season: 'In season',
  end_of_season: 'End of season',
  across_seasons: 'Across seasons',
};

export interface CrestGroup {
  kind: CrestKind;
  heading: string;
  crests: readonly CrestDef[];
}

/** The collection's rows: the visible crests grouped by kind, in order. A kind with nothing to show is left out. */
export function crestGroups(): readonly CrestGroup[] {
  const order: CrestKind[] = [];
  const byKind = new Map<CrestKind, CrestDef[]>();
  for (const crest of visibleCrests()) {
    let list = byKind.get(crest.kind);
    if (!list) {
      list = [];
      byKind.set(crest.kind, list);
      order.push(crest.kind);
    }
    list.push(crest);
  }
  return order.map((kind) => ({ kind, heading: KIND_HEADING[kind], crests: byKind.get(kind) ?? [] }));
}

/**
 * The line under a crest's name: what it is, in fixed words. HELD says why the manager has it; LOCKED says what earns it.
 * Null where there is no such line (the standard crest is never locked: everyone has it).
 */
export function crestLine(id: CrestId, held: boolean): string | null {
  const def = crestDef(id);
  return held ? def.held : def.locked;
}

/** A crest id off the wire (a name read's `crest_id`, a holding row) as a crest this build can draw, else null: the
 * caller then keeps today's mark. Anything unknown, empty or not a string is null, so a newer server never breaks a screen. */
export function drawableCrest(value: unknown): CrestId | null {
  return isCrestId(value) ? value : null;
}

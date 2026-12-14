/**
 * A calm Home (Giorgio, option A, 2026-10-12; PRODUCT_RULES "A calm Home"): the rules
 * the build spec states as rules, pure so they're tested under Deno
 * (tests-deno/home-calm.test.ts). Team value is the ONE standout number; This week and
 * Standings are two quiet cards that open Matchup and League › Standings; sections never
 * touch (24pt between blocks); one primary action per screen.
 */

// ── Tap through ────────────────────────────────────────────────────────────
/** This week opens Matchup, in every state the card shows. */
export const THIS_WEEK_HREF = '/(tabs)/matchup' as const;
export const OPENS_MATCHUP_HINT = 'Opens Matchup';
/** Standings opens League on Standings, even if League was left on another segment. */
export const STANDINGS_HREF = { pathname: '/(tabs)/league', params: { segment: 'standings' } } as const;
/** "Your season"'s title, and every tile but this week's, open League on Schedule (interim for a tile: Matchup shows
 * only the current week, so there is no past-week matchup screen to open). */
export const SCHEDULE_HREF = { pathname: '/(tabs)/league', params: { segment: 'schedule' } } as const;

export type LeagueSegment = 'standings' | 'schedule' | 'playoffs' | 'history';
const LEAGUE_SEGMENTS: readonly LeagueSegment[] = ['standings', 'schedule', 'playoffs', 'history'];

/** League's `?segment=` route param (Home's Standings card sends 'standings'), as
 * Matchup reads 'all'. Anything else, or no param, changes nothing. */
export function leagueSegmentFromParam(param: string | string[] | undefined): LeagueSegment | null {
  const v = Array.isArray(param) ? param[0] : param;
  return (LEAGUE_SEGMENTS as readonly string[]).includes(v ?? '') ? (v as LeagueSegment) : null;
}

// ── Season over: one primary ───────────────────────────────────────────────
/**
 * The season-over screen's one primary: Run it back for the commissioner, the ask for a
 * member of a renewed league, or none. "See the final standings" is a row in the result
 * card, never a filled button, so it never competes with either.
 */
export function seasonOverPrimary(args: { runItBackOn: boolean; isCommissioner: boolean; hasSuccessor: boolean }): 'run_it_back' | 'renewal_ask' | null {
  if (!args.runItBackOn) return null;
  if (args.isCommissioner) return 'run_it_back';
  return args.hasSuccessor ? 'renewal_ask' : null;
}

export type PreDraftBlock = 'postponedTitle' | 'noDate' | 'countdown' | 'date' | 'starting' | 'buttons';

export interface PreDraftFlags {
  memberPostponed: boolean;
  /** No draft time, and the card has to say so in words (no "Set draft time" button under it). */
  noDate: boolean;
  countdown: boolean;
  date: boolean;
  starting: boolean;
  buttons: boolean;
}

/**
 * The draft card's blocks, top to bottom. With a draft time the countdown leads (score.xl,
 * the screen's one big number), then the date and the button(s). Home without the small
 * lines (Giorgio, 2026-12-12): no tag above them, no "Draft order" box, no "You pick 4th".
 * An empty list draws no card.
 */
export function preDraftBlocks(f: PreDraftFlags): PreDraftBlock[] {
  const out: PreDraftBlock[] = [];
  if (f.memberPostponed) out.push('postponedTitle');
  else if (f.noDate) out.push('noDate');
  else {
    if (f.countdown) out.push('countdown');
    if (f.date) out.push('date');
    if (f.starting) out.push('starting');
  }
  if (f.buttons) out.push('buttons');
  return out;
}

/** "Through Week N" names the last completed week; in Week 1 there is none yet (N = 0), so the
 * label is hidden (no new copy); the chevron and the card still open Standings (W4 gate). */
export function throughWeekShown(throughWeek: number): boolean {
  return throughWeek > 0;
}

// ── The hero's lines in a league without weeks ─────────────────────────────
/**
 * Which of the hero's lines are drawn. A league without weeks (leagueHasWeeks false: a Duration
 * league, which Home can only read as pre-season, since it has no matchups) has no meta line
 * ("Week 1 of ?") and no gain line (the pre-season "$0.00 · Starts …", a stand-in zero): both
 * are simply absent, nothing in their place, no new words. The value and "Your team" stay. A
 * stop-gap (2026-11-18), not a design of what a Duration hero should say.
 */
export function heroLines(hasWeeks: boolean): { meta: boolean; gainLine: boolean } {
  return { meta: hasWeeks, gainLine: hasWeeks };
}

// ── The hero's meta line ───────────────────────────────────────────────────
const NBSP = ' ';
/** "2nd of 6 · 4–1 · Week 6 of 14", wrapping only BETWEEN segments at large text: each
 * segment's own spaces are non-breaking ("Week 6 of 14" stays together) and each " · "
 * keeps its dot with the segment before it (Design Lead, W4 gate P3, 2026-10-13). Empty
 * segments drop out with their separator. */
export function heroMetaLine(segments: (string | null | undefined)[]): string {
  return segments
    .filter((s): s is string => !!s)
    .map((s) => s.replace(/ /g, NBSP))
    .join(`${NBSP}· `);
}

/** The same segments for VoiceOver: "2nd of 6, 4–1, Week 6 of 14". Plain spaces and commas, so the
 * drawn line's non-breaking spaces and dots never reach speech. Empty segments drop out. */
export function heroMetaSpoken(segments: (string | null | undefined)[]): string {
  return segments.filter((s): s is string => !!s).join(', ');
}

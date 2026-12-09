/**
 * Home's visible strings, in one module (Phase 3b-2 spec: "Keep the hero's
 * labels in one string module ... so copy review has one place to look").
 *
 * Every export is tagged with its provenance, for the copy audit in the
 * worker's DONE report:
 *   verbatim-existing  already shipped elsewhere in the app, unchanged.
 *   verbatim-giorgio    Giorgio's own words, from the spec/board, unchanged.
 *   board               the design board's copy (docs/design/screens/), verbatim.
 *   new-flagged         proposed by this worker; the spec says "flag it" —
 *                       these are NOT final until the Design Lead approves.
 *   giorgio             Giorgio's approved copy (approved 2026-10-04); tagged `giorgio` in code.
 */

import { formatSignedCurrency } from '../weekStatus';
import type { PhaseResult } from './homePhase';
import { ordinal } from './ordinal';
import { byResult, type WeekResult } from '../game/weekResult';
import { tiedWeekLine } from '../game/finalBanner';
import { formatLocalTime } from '../time/localTime';
import { sinceCloseLabel } from './sinceClose';


// ── D1 hero (Concept A, decided 2026-09-29) — board, verbatim ─────────────
// "+$343.59 · +2.86% season gain · +$121.26 today"
export const HERO_SEASON_GAIN_LABEL = 'season gain'; // board
export const HERO_TODAY_LABEL = 'today'; // board
/** The second figure on the longer hours, after the regular close (Giorgio, 2026-12-05, "B"): one phrase, owned by sinceClose.ts. */
export const HERO_SINCE_CLOSE_LABEL = sinceCloseLabel;
/** The chart's zero-baseline label (S4, Design Lead, 2026-09-30) — board
 * verbatim: `<text ...>$0</text>` at the dashed zero line, screens.jsx's
 * GainChart. Always the literal string, never formatMoney(0): the axis
 * label names the LINE's value (zero), not a computed figure. */
export const CHART_ZERO_LABEL = '$0'; // board
export const STANDINGS_CARD_TITLE = 'Standings'; // board
/** The season strip's title and tile labels (Giorgio, approved as written, 2026-11-03). */
export const YOUR_SEASON_TITLE = 'Your season'; // giorgio
export function seasonTileWeekLabel(week: number): string {
  return `Wk ${week}`; // giorgio
}
/** The bye tile's word (the chart's old glyph string; "Bye" in League › Schedule too). */
export const SEASON_TILE_BYE = 'Bye';
/** A past week with no score yet is a dash, never a W or an L. */
export const SEASON_TILE_UNSCORED = '–';
/** `throughWeek` is the already-resolved "last completed week" (week - 1
 * for a live week), NOT the league's total week count — code review
 * (2026-09-29) found the caller passing `numWeeks`, so this always read
 * "Through Week 14" regardless of which week was actually live. */
export function standingsThroughWeekCaption(throughWeek: number): string {
  // board: "Through Week N−1"
  return `Through Week ${throughWeek}`;
}

/** Which week the Standings caption should say "through" (Design Lead
 * ruling, 2026-09-30, B2): during the regular season that's `week - 1`
 * (the last COMPLETED week), but once the playoffs start the entire
 * regular season is already complete, so every playoff-family state
 * (and any live/scored/scoring week that's itself a playoff round) reads
 * "Through Week {numWeeks}" instead — never a stale `week - 1` computed
 * from a playoff week number far past `numWeeks` ("Through Week 15"),
 * and never 0 (found reaching the screen as "Through Week 0"). Callers
 * must not show the Standings card at all for `pre_season` (B2, B3) —
 * this function is never reached for it in practice, but still returns 0
 * rather than a negative number if it ever is. */
export function standingsThroughWeek(phase: PhaseResult): number {
  const isPlayoffPhase =
    phase.kind === 'playoff_bye' || phase.kind === 'eliminated' || phase.kind === 'missed_playoffs' || phase.kind === 'playoff_pending' ||
    ('isPlayoff' in phase && phase.isPlayoff);
  if (isPlayoffPhase) return phase.numWeeks ?? 0;
  const week = 'week' in phase ? phase.week : 0;
  return Math.max(0, week - 1);
}

// ── This-week card (state 1/2/3/4) — board, verbatim ───────────────────────
export const THIS_WEEK_TAG = 'This week'; // board
/** The live chip reads just "Live" with the dot (a calm Home, 2026-10-12; first ruled
 * for playoff weeks as B7, 2026-09-30): the week (or round) is already in the hero's
 * meta and the card's tag, so "Week 6 · Live" said it a second time. */
export const LIVE_CHIP = 'Live'; // board
export const YOU_LABEL = 'You'; // board
export function vsOpponentLabel(oppName: string): string {
  return `vs ${oppName}`; // board
}
export function leadLabel(ahead: boolean): string {
  return ahead ? 'You lead by' : 'You trail by'; // board
}
/** "Mon 9:30 AM PT": an instant's weekday and time in the phone's zone, labelled (lib/time/localTime.ts). Null when unreadable. */
function weekdayTime(iso: string, zone: string): string | null {
  return formatLocalTime(iso, zone, { weekday: true });
}

/** "Ends Fri 1:00 PM PT" from the matchup's real `week_end`, in the phone's own zone (board: "Ends Fri 4:00 PM ET"; local times,
 * plan 2026-11-10). Fixed in code review (2026-09-29): this used to be a hardcoded literal ("Ends Fri 4:00 PM ET" every week),
 * wrong on any holiday-shifted week. */
export function endsAtLabel(weekEndIso: string, zone: string): string {
  const formatted = weekdayTime(weekEndIso, zone);
  return formatted ? `Ends ${formatted}` : '';
}

// ── State 2: market closed — board, verbatim ────────────────────────────────
export const MARKET_CLOSED_CHIP = 'Market closed'; // board
/** "at Thursday's close" from the last closed session's close instant, in
 * ET. It is the tail of the lead line ("You lead by $X at Thursday's
 * close"), never a standalone label, so it carries no leading ellipsis
 * (Design Lead, 2026-09-30, R2: one sentence, like the board). */
export function marketClosedAt(closeIso: string): string {
  const d = new Date(closeIso);
  if (Number.isNaN(d.getTime())) return '';
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'long' }).format(d);
  return `at ${weekday}'s close`;
}
/** "Resumes Fri 6:30 AM PT" from market_session_status's own next-open
 * timestamp — never a hardcoded weekday (board: "Resumes Fri 9:30 AM ET"), in the phone's zone. */
export function marketResumesAt(resumesAtIso: string | null, zone: string): string {
  if (!resumesAtIso) return '';
  const formatted = weekdayTime(resumesAtIso, zone);
  return formatted ? `Resumes ${formatted}` : '';
}

// ── State 3: scoring — board, verbatim ──────────────────────────────────────
export const SCORING_CHIP = 'Scoring…'; // board
export const SCORING_MESSAGE = "Results post a few minutes after Friday's close."; // board

/** The week card's line where it shows no score: the caller's; none at all for null; the Friday message only when none was given. */
export function cardMessage(given: string | null | undefined): string | null {
  return given === undefined ? SCORING_MESSAGE : given;
}

/** Whether the week card draws its body. A card that shows no score (`bare`: scoring or before the season) holds only the line above;
 * with none, the empty body would still cost the card's gap, so it ends 28 pt under the header instead of its own 16. A card with
 * scores always has its tug bar or footer row. */
export function cardBodyShown(card: { bare: boolean; message: string | null }): boolean {
  return !card.bare || card.message !== null;
}

// ── State 4: week final, scored — NOT on the board. new-flagged. ───────────
export const SCORED_CHIP = 'Final'; // giorgio (approved 2026-10-04)
export function scoredResultLine(result: WeekResult, week: number, opponentName?: string): string {
  // spec: "You win Week 6" / "{opponent} wins Week 6" — board copy pattern
  // (onboarding card 3), reused verbatim; the subject swap was approved by Giorgio 2026-10-04.
  // A tie names nobody: Matchup's own "Tied in Week 6" (finalBanner), reused, never a winner.
  return byResult(result, {
    W: `You win Week ${week}`,
    L: `${opponentName ?? 'Your opponent'} wins Week ${week}`,
    T: tiedWeekLine(week),
  });
}
/** `when` is the next week's real `week_start` ISO timestamp, or null when
 * it isn't known yet (formats to "" rather than leaking a raw ISO string
 * — fixed in code review, 2026-09-29, which found the raw timestamp
 * reaching the screen: "Week 7 starts 2026-09-28T13:30:00+00:00"). */
export function nextWeekStartsLabel(week: number, when: string | null, zone: string): string {
  if (!when) return `Week ${week} starts soon`; // giorgio
  const formatted = weekdayTime(when, zone);
  if (!formatted) return `Week ${week} starts soon`;
  return `Week ${week} starts ${formatted}`; // giorgio (the phone's zone, labelled)
}

// ── State 5: before the season — board, verbatim ───────────────────────────
// Rule 12 (the sweep, "Swept the same way"): "No leader yet." is cut (0 to 0 says it); the time stays.
/** "Scoring starts Sun 6:00 PM PT." (Giorgio, 2026-12-05, "A"): week 1's first opening as the server gives it, in the phone's
 * zone. Null when it cannot be read: the line is then not drawn. */
export function scoringStartsLine(opensAt: string | null, zone: string): string | null {
  const when = opensAt ? weekdayTime(opensAt, zone) : null;
  return when ? `Scoring starts ${when}.` : null;
}
export const PRE_SEASON_TAG = 'Week 1'; // board
export const PRE_SEASON_CHIP = 'Pre-season'; // board
/** "Season starts Mon 6:30 AM PT" (board, in the phone's zone) from the REAL market-open
 * instant -- `startsAtIso` must already be resolved (buildHomeViewModel's
 * B3 fix), never schedule.ts's nominal leagueStartDate directly, or this
 * repeats B1's bug for the season start instead of a week boundary. */
export function preSeasonStartsLabel(startsAtIso: string | null, zone: string): string {
  if (!startsAtIso) return 'Season starts soon'; // giorgio
  const formatted = weekdayTime(startsAtIso, zone);
  if (!formatted) return 'Season starts soon';
  return `Season starts ${formatted}`; // board
}


// ── States 6/7: pre-draft / drafting — board, verbatim where noted ─────────
// CORRECTION (Design Lead, 2026-09-30, B4): "Before the draft"/"Draft in
// progress" are the BOARD'S OWN FIGURE CAPTIONS (docs/design/screens/
// inventory-board.jsx's <Fit caption="...">), not on-screen copy -- an
// earlier pass here wrongly accepted them as such. The real on-screen
// copy is the card's tag + chip pair, below.
export const PRE_DRAFT_TAG = 'Draft'; // board
export const DRAFTING_TAG = 'Draft is live'; // board
export const DRAFTING_CHIP = 'Drafting'; // board
export const BUILD_YOUR_QUEUE = 'Build your queue'; // board
export const YOURE_ON_THE_CLOCK = "You're on the clock"; // board
// ── Members / invite / note cards (board, B4) ───────────────────────────────
export const MEMBERS_TITLE = 'Members'; // board
/** "6 of 8 joined" (board) -- `capacity` is the league's full roster size
 * (league.num_participants), never the draft-order minimum (see
 * membersNeededCaption for that number, used only while waiting). */
export function membersJoinedCaption(count: number, capacity: number): string {
  return `${count} of ${capacity} joined`; // board
}
/** "3 joined · 4 needed to draft" (board, WAITING variant) -- `needed` is
 * the draft-order minimum (DraftOrderInfo.minMembers), a different number
 * from the league's full capacity. */
export function membersNeededCaption(count: number, needed: number): string {
  return `${count} joined · ${needed} needed to draft`; // board
}
export const INVITE_CODE_LABEL = 'Invite code'; // board
// ── OrderWaiting (board, B4) ─────────────────────────────────────────────
export const DRAFT_ORDER_WAITING_TAG = 'Draft order · waiting'; // board
/** "3 of 4 managers" (board) -- the OrderWaiting progress bar's own caption. */
export function managersProgressCaption(count: number, min: number): string {
  return `${count} of ${min} managers`; // board
}
export function onTheClockLine(round: number, pick: number, secondsLeft: number): string {
  const m = Math.floor(secondsLeft / 60);
  const s = secondsLeft % 60;
  return `Round ${round} · Pick ${pick} · ${m}:${String(s).padStart(2, '0')} left`; // board
}
/** "Round 2 of 6 · Pick 11 · you're up in 3 picks" (Design Lead, UX rule 10: the round says "of" the total). */
export function upNextLine(round: number, rounds: number, pick: number, picksAway: number): string {
  return `Round ${round} of ${rounds} · Pick ${pick} · you're up in ${picksAway} ${picksAway === 1 ? 'pick' : 'picks'}`;
}
export const GO_TO_DRAFT_ROOM = 'Go to the draft room'; // board
export const YOUR_TEAM_SO_FAR = 'Your team so far'; // board
/** "1 of 6" (board) -- the slot-grid card's own header caption. */
export function teamSoFarCaption(count: number, total: number): string {
  return `${count} of ${total}`; // board
}
/** "Rd 2" (board) -- an EMPTY slot's own label, by its position (1-indexed)
 * in the caller's personal round order, never a global pick number. */
export function roundSlotLabel(round: number): string {
  return `Rd ${round}`; // board
}

// ── State 9: bye week — NOT on the board. new-flagged. ──────────────────────
export const BYE_MESSAGE = 'No matchup this week'; // giorgio
/** Same formatting/null-handling as {@link nextWeekStartsLabel} — a bye's
 * `nextStart` is null whenever there's no schedule row after it yet. */
export function byeNextWeekLabel(week: number, when: string | null, zone: string): string {
  return nextWeekStartsLabel(week, when, zone); // giorgio (same pattern as scored -> next)
}

// ── State 10: playoffs — NOT on the board. new-flagged. ─────────────────────
export function byeToRoundLabel(round: string | null): string {
  return round ? `Bye to the ${round}` : 'Bye this round'; // giorgio
}
/** S3 (Design Lead ruling, 2026-09-30): a round-1 elimination reads "Out
 * in the Wild card round" (NEW COPY, flagged) -- "round" is added ONLY
 * for the Wild card round, since "Out in the Wild card" alone reads oddly
 * next to "Out in the Semifinals"/"Out in the Final" for every other
 * round, which already end in a proper round-name noun. */
export function eliminatedLabel(round: string | null): string {
  if (!round) return 'Out of the playoffs'; // giorgio
  if (round === 'Wild card') return 'Out in the Wild card round'; // giorgio
  return `Out in the ${round}`; // giorgio
}
export const SEE_THE_BRACKET = 'See the bracket'; // giorgio
export const MISSED_PLAYOFFS_MESSAGE = 'Missed the playoffs'; // giorgio
/** A current-week playoff row with no opponent yet — the previous round
 * hasn't posted its results (Design Lead ruling, 2026-09-30). NEW COPY,
 * not on the board — flagged for review. */
export function playoffPendingLine(previousRound: string | null): string {
  return `Your opponent is set when the ${previousRound ?? 'previous round'} results post.`; // giorgio
}

// ── State 8: season complete — mapping rules from the RPC author, relayed
// by the Orchestrator (2026-09-29); render only fields get_season_result
// actually returns. ───────────────────────────────────────────────────────
export const SEASON_COMPLETE_TITLE = 'Season complete'; // board
export function playoffTileLine(
  result: 'champion' | 'runner_up' | 'eliminated' | 'missed' | null,
  exitRoundLabel: string | null,
): string | null {
  switch (result) {
    case 'champion': return 'won the Final';
    case 'runner_up': return 'lost in the Final';
    case 'eliminated': return exitRoundLabel ? `lost in the ${exitRoundLabel}` : null;
    case 'missed': return 'missed the playoffs';
    default: return null; // unknown (standings_only, or absent) — hide the tile, never guess
  }
}
export const REGULAR_SEASON_TILE_TITLE = 'Regular season'; // giorgio
export const PLAYOFFS_TILE_TITLE = 'Playoffs'; // giorgio
export const BEST_WEEK_TILE_TITLE = 'Best week'; // giorgio
export const SEASON_GAIN_TILE_TITLE = 'Season gain'; // board, reused

// ── B6 (Design Lead, 2026-09-30): the board's HomeComplete, on real
// get_season_result data (#77 merged) -- a trophy medallion, champion/
// non-champion headline, four tiles, and two buttons. ──────────────────────
export const CHAMPION_LABEL = 'Champion'; // board
export function wonLeagueLine(leagueName: string): string {
  return `You won ${leagueName}`; // giorgio (approved 2026-10-04)
}
/** "2nd place" (board's non-champion variant). NEW COPY -- flagged. */
export function placeLabel(rank: number): string {
  return `${ordinal(rank)} place`; // giorgio
}
export function nonChampionLine(leagueName: string, record: string): string {
  return `${leagueName} · ${record}`; // board
}
/** "Won {league}" -- Orchestrator ruling, 2026-09-30, B6 edge case: a
 * league member who did not participate this season (caller_participated
 * = false) still sees who won, just never "You won" (they didn't play).
 * NEW COPY, flagged -- no board reference for this case. */
export function championAnnounceLine(leagueName: string): string {
  return `Won ${leagueName}`; // giorgio
}
/** "1st of 6" (S6, Design Lead ruling, 2026-09-30: ordinals, never "1 of 6"). */
export function regularSeasonTileLine(rank: number, standingsCount: number, record: string): string {
  return `${ordinal(rank)} of ${standingsCount} · ${record}`; // board
}
/** "2–0 · won the Final" -- `resultLine` is playoffTileLine's own suffix;
 * the record prefix is dropped (never "undefined–undefined") when the RPC
 * didn't supply playoff_wins/playoff_losses (detail_scope='standings_only'). */
export function playoffRecordLine(wins: number | null, losses: number | null, resultLine: string): string {
  return wins != null && losses != null ? `${wins}–${losses} · ${resultLine}` : resultLine; // board
}
/** "Week 11 · +$412.08" -- board's Best week tile is one line, not two. */
export function bestWeekLine(week: number): string {
  return `Week ${week}`; // board (paired with a separate Money element for the gain)
}

/** Orchestrator ruling (2026-09-30): the two tiles that DON'T need
 * get_season_result (Season gain, Regular season) must show the SAME
 * number and the SAME label whether or not that RPC succeeded -- the
 * "honest minimum" fallback is real data from get_home_summary, not a
 * degraded guess. Computed by ONE function, used by both
 * SeasonCompleteCard render paths, so the two can't drift apart: there is
 * no second formula to keep in sync. */
export interface CoreCompleteTiles {
  seasonGainTitle: string;
  seasonGain: number;
  regularSeasonTitle: string;
  regularSeasonLine: string;
}
export function coreCompleteTiles(seasonGain: number, finalRank: number, standingsCount: number, record: string): CoreCompleteTiles {
  return {
    seasonGainTitle: SEASON_GAIN_TILE_TITLE,
    seasonGain,
    regularSeasonTitle: REGULAR_SEASON_TILE_TITLE,
    regularSeasonLine: regularSeasonTileLine(finalRank, standingsCount, record),
  };
}
export const SEE_FINAL_STANDINGS = 'See the final standings'; // board
export const START_NEXT_SEASON = 'Start next season'; // board

// ── Money-side helpers (existing formatters live in weekStatus.ts /
// components/sp/logic/money.ts — Home reuses them, does not redefine them). ─
export { formatSignedCurrency };

// ── Hero meta row's week/round segment (Design Lead ruling, 2026-09-30) ────
// "Week N of M" only means something during the regular season. During
// playoffs it's replaced by the round name (e.g. "Semifinals"), and once
// the season is past playing entirely (missed the playoffs, complete) the
// segment is dropped rather than showing a stale or meaningless week
// number ("Week 0 of 14", "Week 15 of 14") -- found in code review,
// 2026-09-30, during the capture pass.
export function heroWeekOrRoundLabel(phase: PhaseResult): string | null {
  switch (phase.kind) {
    case 'pre_season':
      return `Week 1 of ${phase.numWeeks ?? '?'}`;
    case 'bye':
      return `Week ${phase.week} of ${phase.numWeeks ?? '?'}`;
    case 'scoring':
    case 'scored':
    case 'live_open':
    case 'live_closed':
      return phase.isPlayoff ? phase.round : `Week ${phase.week} of ${phase.numWeeks ?? '?'}`;
    case 'playoff_bye':
    case 'playoff_pending':
    case 'eliminated':
      return phase.round;
    default:
      // missed_playoffs, complete: the season is past playing entirely --
      // drop the segment. pre_draft/drafting never reach the hero at all.
      return null;
  }
}

// ── Unpriced-symbol captions (Design Lead ruling, 2026-09-29, I12) ─────────
// Reuses plCoverage.ts's `unpricedNote` wording (already approved, already
// on main via fix/mobile-home-pl-partial-basis) rather than authoring new
// copy: "N holding(s) counted at cost (no live price yet)".
import { unpricedNote } from '../plCoverage';

function distinctSymbolCount(...lists: string[][]): number {
  return new Set(lists.flat().map((s) => s.toUpperCase())).size;
}

/** Hero caption: one line under the gain row when the hero's value and/or
 * today segment assumed a cost basis for any symbol. Counts each symbol
 * once even when it appears in both lists (a missing price affects both). */
export function heroUnpricedCaption(unpricedValue: string[], unpricedToday: string[]): string | null {
  return unpricedNote(distinctSymbolCount(unpricedValue, unpricedToday));
}

/** ThisWeekCard caption: "{name}: N holding(s) counted at cost (no live
 * price yet)" for one side. `name` is new-flagged copy (the prefix) — the
 * note itself is not. */
export function sideUnpricedCaption(name: string, unpriced: string[]): string | null {
  const note = unpricedNote(distinctSymbolCount(unpriced));
  return note ? `${name}: ${note}` : null;
}

// ── VoiceOver strings (spec §Accessibility) — new-flagged ──────────────────
/** The hero's WHOLE-element VoiceOver label (Design Lead ruling,
 * 2026-09-29, Blocking 2, code review): the value, the season-gain row,
 * today's segment and the unpriced caption were four separately
 * focusable elements, and RollingMoney renders one Text per character,
 * so VoiceOver could land on a single digit. `todayText`/`caption` are
 * both null when that segment is hidden — the label then simply omits
 * that sentence rather than reading "null" or an empty one. */
export function heroAccessibilityLabel(
  valueText: string,
  /** The season-gain pair as VoiceOver says it: formatGainPair(...).spoken ("+$481.78, +4.01%"). */
  gainSpoken: string,
  todayText: string | null,
  caption: string | null,
  /** The longer hours' second figure ("+$8.40"), spoken after today's. */
  sinceText: string | null = null,
): string {
  const parts = [
    `Your team, ${valueText}.`,
    `${gainSpoken} ${HERO_SEASON_GAIN_LABEL}.`,
  ];
  if (todayText) parts.push(`${todayText} ${HERO_TODAY_LABEL}.`);
  if (todayText && sinceText) parts.push(`${sinceText} ${HERO_SINCE_CLOSE_LABEL}.`);
  if (caption) parts.push(caption);
  return parts.join(' ');
}
export function thisWeekAccessibilityLabel(
  week: number,
  isLive: boolean,
  yourScore: string,
  opponentName: string,
  opponentScore: string,
  marginText: string,
  ahead: boolean,
  endsText: string,
  /** A scored week's result line (scoredResultLine), which the card shows in place of the
   * lead line: VoiceOver says it too, never "You lead by $0.00" on a tie. */
  resultLine?: string,
): string {
  const liveWord = isLive ? 'live' : 'final';
  const middle = resultLine ?? `${ahead ? 'You lead by' : 'You trail by'} ${marginText}`;
  return (
    `Week ${week}, ${liveWord}. You ${yourScore}, ${opponentName} ${opponentScore}. ` +
    `${middle}. ${endsText}.`
  );
}

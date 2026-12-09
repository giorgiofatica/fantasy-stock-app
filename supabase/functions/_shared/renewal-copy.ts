/**
 * Run it back: every push and notice string, in ONE module, so a copy change is
 * one edit (Orchestrator, 2026-10-04). Source of truth: the 3c prompt,
 * docs/design/prompts/phase3c-mobile-game.md "Run it back" section (design
 * branch @ 3244d02). The strings are used VERBATIM.
 *
 * Pure: no DB, no network. Tested hermetically in renewal-copy.test.ts.
 *
 * renewalRemovedBody and seasonSetBody were NEW COPY; Giorgio APPROVED both
 * verbatim on 2026-10-05.
 */

import { formatLocalDate, formatLocalTime, MARKET_ZONE } from './local-time.ts';

/** "{commissioner} is running it back. Are you in for Season 2?" */
export function renewalInviteBody(i: { commissioner: string; season: number }): string {
  return `${i.commissioner} is running it back. Are you in for Season ${i.season}?`;
}

/** "{name} is running back for Season 2. {n} running back · {n} out · {n} no reply yet."
 * For an out answer: "{name} is out for Season 2. …" with the same counts tail. */
export function renewalReplyBody(i: {
  name: string;
  response: 'in' | 'out';
  season: number;
  running: number;
  out: number;
  noReply: number;
}): string {
  const lead = i.response === 'in'
    ? `${i.name} is running back for Season ${i.season}.`
    : `${i.name} is out for Season ${i.season}.`;
  return `${lead} ${i.running} running back · ${i.out} out · ${i.noReply} no reply yet.`;
}

/** APPROVED (Giorgio, 2026-10-05): "{commissioner} set up Season 2 of {league} without you." */
export function renewalRemovedBody(i: { commissioner: string; season: number; league: string }): string {
  return `${i.commissioner} set up Season ${i.season} of ${i.league} without you.`;
}

/** APPROVED (Giorgio, 2026-10-05): "Season 2 of {league} is set. The draft is {Sat, Jan 23 · 7:00 PM ET}."
 * The date is shown only when stored (and readable); a TBD date drops the second sentence.
 * The time is the RECIPIENT's: `zone` is their stored zone (Eastern, "ET", when none is on file; local time W2). */
export function seasonSetBody(i: { league: string; season: number; draftDate: string | null; zone?: string }): string {
  const head = `Season ${i.season} of ${i.league} is set.`;
  const when = i.draftDate ? formatDraftWhen(i.draftDate, i.zone) : null;
  return when ? `${head} The draft is ${when}.` : head;
}

/** "Sat, Jan 23 · 7:00 PM ET" (or "... 4:00 PM PT"): the date and time in `zone`, always ending in the zone's label, assembled
 * from named parts by _shared/local-time.ts so the separators are ours and not the locale's (ASCII spaces, h23 pinned, the
 * label table). Default: Eastern. Null when the instant cannot be read. */
export function formatDraftWhen(iso: string, zone: string = MARKET_ZONE): string | null {
  const date = formatLocalDate(iso, zone);
  const time = formatLocalTime(iso, zone);
  return date && time ? `${date} · ${time}` : null;
}

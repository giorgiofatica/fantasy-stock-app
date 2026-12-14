/**
 * The pre-draft Members row (UX final sweep S-3). The list comes in the server's
 * order, so "you" is never assumed to be the first member: you are found by your
 * own user id, marked, and placed first; everyone else keeps the server's order.
 * Pure, so Deno tests it.
 */
import { MEMBERS_TITLE, membersJoinedCaption, membersNeededCaption, neededToDraftLine } from './homeCopy';
import type { ShareSlot } from '../game/myInvite';

export interface MemberRow<M> {
  member: M;
  isYou: boolean;
}

export function membersYouFirst<M extends { userId: string }>(members: readonly M[], myUserId: string | null | undefined): MemberRow<M>[] {
  const mine = myUserId ? members.filter((m) => m.userId === myUserId) : [];
  const rest = myUserId ? members.filter((m) => m.userId !== myUserId) : [...members];
  return [...mine.map((member) => ({ member, isYou: true })), ...rest.map((member) => ({ member, isYou: false }))];
}

export interface MembersFacts {
  loading: boolean;
  /** Fewer managers than the draft needs. */
  waiting: boolean;
  joined: number;
  minMembers: number;
  capacity: number;
  /** A seat can still be taken: false from the hour before the draft (the Share rule). */
  seatOpenable: boolean;
}

/**
 * The Members card without its header (Giorgio, 2026-12-12): a dashed circle per open seat
 * (counting to the draft's minimum while waiting, to the league's size after), and one line
 * only while managers are missing. VoiceOver keeps the words the screen drops.
 */
export function preDraftMembersPlan(f: MembersFacts): { openSeats: number; line: string | null; spoken: string; spokenLine: string | null } {
  const waiting = !f.loading && f.waiting;
  const target = waiting ? f.minMembers : f.capacity;
  return {
    openSeats: f.loading || !f.seatOpenable ? 0 : Math.max(0, target - f.joined),
    line: waiting ? neededToDraftLine(f.minMembers) : null,
    spoken: f.loading || waiting ? MEMBERS_TITLE : `${MEMBERS_TITLE}, ${membersJoinedCaption(f.joined, f.capacity)}`,
    spokenLine: waiting ? membersNeededCaption(f.joined, f.minMembers) : null,
  };
}

/**
 * Is the invite code on Home, and does it need its label? Beside Share it stands alone;
 * with no Share the whole row goes (League settings still shows it). A code that could not
 * be read keeps the label, or "Try again" would name nothing.
 */
export function preDraftCodeRow(slot: ShareSlot, shareShown: boolean): { row: boolean; label: boolean } {
  const row = shareShown && slot !== 'none';
  return { row, label: row && slot === 'try_again' };
}

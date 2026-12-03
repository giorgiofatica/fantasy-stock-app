/**
 * Crests: the host's book of crests it has SHOWN whose "shown" mark the server has not accepted yet. Pure, for tests-deno.
 *
 * Why it exists (Copilot review of #686, comment 4789867937): the host dequeued a crest the moment its sheet left, whether or not
 * `mark_crests_revealed` worked. After a failed mark the server row stayed unrevealed, nothing re-ran the check (its inputs had not
 * changed), so the crest was silently skipped until an unrelated app-state change. That is the success-signal family: a
 * dismissal was treated as proof of a write.
 *
 * The rules:
 *   - A crest is recorded here as soon as its sheet is dismissed (BEFORE the write is sent) and leaves only on a clean `true`.
 *     So a check that runs while the write is in flight, or after it failed, never replays the crest the person already saw
 *     (no replay loop), and a crest whose write failed is never lost.
 *   - The next queued crest still plays (the person saw this one); only the MARK is retried, never the sheet.
 *   - A retry sends only crests with no write in flight, one call, and never two at once, so a crest is marked once.
 */
import type { CrestId } from './catalog';

export interface RevealMarks {
  /** Shown to the person, mark not accepted by the server yet. */
  unmarked: Set<CrestId>;
  /** A write for this crest is out right now. */
  inFlight: Set<CrestId>;
  /** A retry call is out right now. */
  retrying: boolean;
}

export function createRevealMarks(): RevealMarks {
  return { unmarked: new Set(), inFlight: new Set(), retrying: false };
}

/** The book of whoever is signed in. One holder per host; `marksForUser` swaps in a fresh book when the person changes. */
export interface MarksHolder {
  userId: string | null;
  marks: RevealMarks;
}

export function createMarksHolder(userId: string | null): MarksHolder {
  return { userId, marks: createRevealMarks() };
}

/**
 * The book for `userId`. A different person (sign out, sign in as someone else) starts from an empty book, so one person's unsent
 * marks are never sent, or filtered, for the next. Read at the moment of use (not in an effect), so there is no render in between.
 */
export function marksForUser(holder: MarksHolder, userId: string | null): RevealMarks {
  if (holder.userId !== userId) {
    holder.userId = userId;
    holder.marks = createRevealMarks();
  }
  return holder.marks;
}

/** The crest was just shown and its write is about to go out. */
export function beginMark(m: RevealMarks, id: CrestId): void {
  m.unmarked.add(id);
  m.inFlight.add(id);
}

/** The write for this crest finished; only a clean `true` takes it off the book. */
export function endMark(m: RevealMarks, id: CrestId, ok: boolean): void {
  m.inFlight.delete(id);
  if (ok === true) m.unmarked.delete(id);
}

/** Shows nothing the person has already seen: drops every crest still on the book (a failed or in-flight mark) from a list. */
export function withoutUnmarked<T extends { id?: CrestId } | CrestId>(m: RevealMarks, items: readonly T[]): T[] {
  return items.filter((x) => !m.unmarked.has(typeof x === 'string' ? x : (x as { id: CrestId }).id));
}

type Mark = (ids: readonly CrestId[]) => Promise<boolean>;

/** Sends the write for a crest just shown. True only if the server accepted it; a throw or any non-true answer is a failure. */
export async function markShown(m: RevealMarks, id: CrestId, mark: Mark): Promise<boolean> {
  beginMark(m, id);
  let ok = false;
  try {
    ok = (await mark([id])) === true;
  } catch {
    ok = false;
  }
  endMark(m, id, ok);
  return ok;
}

/**
 * Re-sends the marks that failed, in one call. Returns the crests the server accepted now (empty when nothing was due, a retry
 * is already out, or the call failed, in which case they stay on the book for the next try).
 */
export async function retryUnmarked(m: RevealMarks, mark: Mark): Promise<CrestId[]> {
  if (m.retrying) return [];
  const due = [...m.unmarked].filter((id) => !m.inFlight.has(id));
  if (due.length === 0) return [];
  m.retrying = true;
  for (const id of due) m.inFlight.add(id);
  let ok = false;
  try {
    ok = (await mark(due)) === true;
  } catch {
    ok = false;
  }
  for (const id of due) endMark(m, id, ok);
  m.retrying = false;
  return ok ? due : [];
}

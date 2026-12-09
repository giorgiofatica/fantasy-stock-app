// A notice that can appear OFF-SCREEN (the join screen's timeout line at the largest text size sits under the fold) must be
// said aloud, not only drawn: a screen-reader user cannot see it arrive, and iOS does not announce an alert-role Text that
// mounts by itself. Pure: which text, if any, to announce when a notice changes.

/** The text to announce when the notice goes from `previous` to `next`: a NEW non-empty notice, once; clearing says nothing. */
export function noticeToAnnounce(previous: string | null | undefined, next: string | null | undefined): string | null {
  const text = next?.trim();
  if (!text) return null;
  return text === previous?.trim() ? null : text;
}

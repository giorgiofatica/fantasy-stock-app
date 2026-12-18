/**
 * keepDots (W4 gate, "Wrapping at XL"): a "·" line wraps only BETWEEN its segments. Each " · "
 * keeps its dot with the segment before it (a non-breaking space before the dot), so no line
 * ever starts with "·"; and a short segment keeps its own words together ("Round 2 of 6",
 * "Pick 11", "7:00 PM ET"), as Home's heroMetaLine does for "Week 6 of 14". A long segment
 * still wraps inside itself rather than run off the screen. Display only: the copy is unchanged
 * (VoiceOver reads the same words). Pure, so tests-deno pins it.
 */
export const NBSP = '\u00a0';
/** A segment this short never breaks inside (the longest the room draws whole is
 * "Auto-picked AAPL for you", 24). */
export const KEEP_WHOLE = 24;

/** U+2060 WORD JOINER: zero-width, no glyph of its own (so no font fallback), forbids a break. */
export const WORD_JOINER = '\u2060';

/** A hyphenated word never splits at its hyphen ("first-" / "round byes", W4 Onboarding gate P3):
 * a word joiner after each hyphen between letters. Display only (VoiceOver reads the same
 * words; the copy, shared with the web, is unchanged). */
export function keepHyphens(line: string): string {
  return line.replace(/(\p{L})-(?=\p{L})/gu, `$1-${WORD_JOINER}`);
}

export function keepDots(line: string, keepWhole = KEEP_WHOLE): string {
  if (!line.includes(' · ')) return line;
  return line
    .split(' · ')
    .map((s) => (s.length <= keepWhole ? s.replace(/ /g, NBSP) : s))
    .join(`${NBSP}· `);
}

/**
 * keepDash (Giorgio, 2026-11-22, "yes add both"; the dot rule's twin for "—"): a dash may END a line and NEVER start one.
 * At AX5 League settings' stake note wrapped as "…no stake mode yet / — drafting is blocked…". The space BEFORE each " — "
 * becomes a no-break space, so the dash stays with the word before it and the line breaks AFTER the dash. Display only (the
 * words are unchanged; the copy, shared and tested verbatim, keeps its plain space). Idempotent.
 */
export function keepDash(line: string): string {
  return line.replace(/ — /g, `${NBSP}— `);
}

/**
 * keepDots for ONE phrase inside a longer sentence ("The draft is {when}. The draft order is set an hour
 * before."): only the phrase gets the no-break spaces, so the sentence's own words wrap freely around it.
 * keepDots on the whole sentence would glue its 24-character first segment ("The draft is Sat, Oct 10")
 * into one unbreakable run and leave "7:00 PM ET" free to split. (Onboarding W8, the one dot rule: a "·"
 * may END a line, never start one.)
 */
export function keepDotsIn(sentence: string, phrase: string): string {
  return phrase && sentence.includes(phrase) ? sentence.replace(phrase, () => keepDots(phrase)) : sentence;
}

/**
 * keepMoney (W8 follow-up, Design Lead ruling 2026-10-16; the gate rule: "a money amount never breaks inside
 * itself"): a money amount or signed percent in WRAPPING text is one unbreakable run. At XXXL the Renewal review's
 * Stakes value broke as "$1,000. / 00 a / slot". A word joiner (U+2060, zero-width, no glyph of its own) goes
 * between every glyph of the amount, so no line can end inside it; the unit after it ("a slot", "per slot") still
 * wraps. Matches what the app's formatters emit: "$2,000", "$1,000.00", "−$12.34", "+$1.2K", "$1.23M", "+9.74%".
 * Display only (the copy, and every accessibilityLabel, keep their plain text). Apply at the render, never to the
 * string a width estimate or a test compares. Single-line money (the hero numbers, `numberOfLines={1}` cells)
 * needs no help and is left alone.
 */
const AMOUNT = '[+\\u2212]?\\$\\d[\\d,]*(?:\\.\\d+)?[KMBT]?';
const PERCENT = '[+\\u2212]?\\d[\\d,]*(?:\\.\\d+)?%';
/**
 * keepSentences: a line of short sentences breaks only BETWEEN them ("Claims are being processed. / Try again in a minute."), never inside one
 * ("Try / again in a minute."). Each sentence's words are joined by no-break spaces; the space after its full stop stays breakable. Display only.
 * For a line whose sentences each fit a line at the largest text; a longer sentence would be forced past the edge, so it is applied to named lines.
 */
export function keepSentences(text: string): string {
  return text.split(/(?<=[.!?]) /).map((s) => s.replace(/ /g, NBSP)).join(' ');
}

/** No lone last word: the last two words of a line wrap together. Display only. */
export function keepLastPair(line: string): string {
  return line.replace(/ (\S+)$/, `${NBSP}$1`);
}

/**
 * keepOutcomeLine (Design Lead P2, 2026-11-20, on the "why a week was won" lines): two break rules for the line
 * under a finished week's card, and nothing else about it.
 *  1. No orphan: the LAST TWO words are joined by a no-break space, so "…advances as the higher seed" breaks
 *     "…advances as the / higher seed", never "…higher / seed".
 *  2. The percent pair is one phrase: "+1.76% to +0.74%" keeps no-break spaces around "to", so it breaks
 *     "won the tiebreak, / +1.76% to +0.74%", never "+1.76% to / +0.74%".
 * Display only (the words, and every accessibilityLabel, stay plain), applied at the render in Scoreboard
 * for the new reason lines only, never to the string a test or width estimate compares. Run it BEFORE keepMoney:
 * keepMoney puts word joiners inside each percent, which this pattern would no longer match.
 */
const SIGNED_PERCENT = '[+\\u2212]?\\d[\\d,]*(?:\\.\\d+)?%';
const PERCENT_PAIR = new RegExp(`(${SIGNED_PERCENT}) to (${SIGNED_PERCENT})`);
export function keepOutcomeLine(line: string): string {
  return keepLastPair(line.replace(PERCENT_PAIR, `$1${NBSP}to${NBSP}$2`));
}

/** An amount, then optionally its short unit ("a slot", "per slot", "a share", "per share"). */
const MONEY_OR_PERCENT = new RegExp(`(${AMOUNT})( (?:a|per) (?:slot|share)(?![A-Za-z]))?|${PERCENT}`, 'g');
/**
 * The short unit stays whole, the way keepDots keeps short segments: "a slot" / "per share" never split into "a" and
 * "slot". The space BETWEEN the amount and its unit stays breakable, so "$1,000.00" / "a slot" when the line is
 * narrow and "$1,000.00 a slot" on one line when it fits.
 */
export function keepMoney(text: string): string {
  return text.replace(MONEY_OR_PERCENT, (match, amount?: string, unit?: string) => {
    if (amount === undefined) return Array.from(match).join(WORD_JOINER); // a percent
    return Array.from(amount).join(WORD_JOINER) + (unit ? unit.replace(/^( (?:a|per)) /, `$1${NBSP}`) : '');
  });
}

/**
 * keepShares (Design Lead P3, 2026-11-22; at AX5 Trade history's detail line broke "10.0705" / "sh"): a share count and its
 * unit "sh" are ONE phrase, like keepMoney's amount and unit. A no-break space goes between the count's last digit and "sh",
 * so a line breaks BEFORE the count, never between it and its unit. Matches a digit, one plain space, then "sh" as a whole
 * word ("10.0705 sh", "1,234 sh", "Sell all 6.8942 sh ≈ $2,194.91"), so "5 shares" and "5 shy" are untouched. Display only:
 * the copy and every accessibilityLabel keep the plain space (and VoiceOver's spoken "shares", see historyShareDetail).
 * Apply at the render, never to the string a width estimate or a test compares. Idempotent.
 */
export function keepShares(text: string): string {
  return text.replace(/(\d) sh(?![A-Za-z])/g, `$1${NBSP}sh`);
}

/**
 * keepWeek (Design Lead P2, 2026-11-03; checklist §5): "Week 10" is ONE phrase. At AX5 Home's Standings header broke
 * "Through Week" / "10", which reads as two things; a no-break space between the word and its number keeps them on
 * one line, wherever the rest of the sentence wraps ("Through Week 10", "You win Week 6", "Week 7 starts Mon 9:30 AM
 * ET", "playoff week 2"). Display only, like keepDots (the copy, and every accessibilityLabel, keep their plain
 * space). Matches "Week"/"week" + one space + a digit, so "Weekly 5" and "Week of" are untouched. Idempotent.
 * Also "Wk N", the short form under Create league's season strip ("Wk 1", "Wk 14"; SeasonStrip.tsx).
 */
export function keepWeek(text: string): string {
  return text.replace(/\b([Ww]eek|Wk) (?=\d)/g, `$1${NBSP}`);
}

/**
 * keepCode (Design Lead ruling 2026-11-01; at XXXL "ASC-0fc85d9d" wrapped a lone "d" onto its own line): an invite code is
 * ONE token. A word joiner goes between every glyph, its hyphen included, so no line can end inside it. Display only: the
 * code the person copies, shares or hears (Share's message, every accessibilityLabel, the join field) stays plain. A code
 * on its own line also fits itself to one line (components/game/InviteCodeText.tsx); `keepCodeIn` is for a code inside a
 * sentence, where the sentence's own words still wrap around it.
 */
export function keepCode(code: string): string {
  return Array.from(code).join(WORD_JOINER);
}

/** keepCode for the code inside a longer line ("More can join with SCUD26 until the draft."). */
export function keepCodeIn(sentence: string, code: string): string {
  return code && sentence.includes(code) ? sentence.replace(code, () => keepCode(code)) : sentence;
}

/**
 * keepTime (Design Lead ruling 2026-11-03; at AX5 "Week 7 starts Mon 9:30 AM ET" broke as "Week 7 starts / Mon 9:30 AM / ET"):
 * a clock time is ONE phrase with its AM/PM and its zone, like keepMoney's amount and unit. A no-break space goes between the
 * digits and AM/PM and between AM/PM and the zone, so a line breaks BEFORE the time, never inside it ("Week 7 starts /
 * Mon / 9:30 AM ET" is allowed; "9:30 AM / ET" is not). The weekday before the time stays breakable. A separator ICU already
 * made non-breaking (U+202F, U+00A0) is left as it is. Display only: the copy, and every accessibilityLabel, keep their plain
 * text. Apply at the render, never to the string a width estimate or a test compares. A one-line surface (`numberOfLines={1}`)
 * can't wrap and is left alone.
 *
 * Local times (plan 2026-11-10-local-time-zone, build 18): the zone is any label lib/time/localTime.ts prints, ET/CT/MT/PT/AKT/HT
 * or a GMT offset ("GMT", "GMT+1", "GMT-3", "GMT+5:30"), and the older EST/EDT. A GMT offset is also one unbreakable run (a word
 * joiner between its glyphs), so "GMT+5:30" never splits at its sign or its colon.
 *
 * A glued run can be wider than a line (at AX5 "3:30 AM GMT+5:30." is about 17 characters). Seen on iOS 27: the line then breaks at
 * the no-break space between AM/PM and the label ("3:30 AM" / "GMT+5:30."), never inside the offset and never clipped (stills in
 * local/design-review/local-time-b3efe2a6-gmt/). Nothing here relies on that beyond the word joiners; whoever re-shoots on a
 * later iOS should check that the offset still stays whole.
 */
const ZONE_LABEL = '(?:E[SD]?T|CT|MT|PT|AKT|HT|GMT(?:[+\\-\u2212]\\d{1,2}(?::\\d{2})?)?)(?![A-Za-z0-9]|:\\d|[+\\-\u2212]\\d)';
const CLOCK_TIME = new RegExp(`(\\d{1,2}:\\d{2})([ \u202f\u00a0])(AM|PM)(?:([ \u00a0])(${ZONE_LABEL}))?`, 'g');
export function keepTime(text: string): string {
  const glue = (sep: string) => (sep === ' ' ? NBSP : sep);
  const whole = (zone: string) => (zone.startsWith('GMT') ? Array.from(zone).join(WORD_JOINER) : zone);
  return text.replace(CLOCK_TIME, (_m, clock: string, sep1: string, meridiem: string, sep2?: string, zone?: string) =>
    zone === undefined ? `${clock}${glue(sep1)}${meridiem}` : `${clock}${glue(sep1)}${meridiem}${glue(sep2 as string)}${whole(zone)}`);
}

/** A weekday stays with its time ("Mon 2:30 PM"), so a line never ends on the day. Display only; the words are the same. */
export function keepDayTime(text: string): string {
  return text.replace(/\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun) (?=\d{1,2}:\d{2})/g, `$1${NBSP}`);
}

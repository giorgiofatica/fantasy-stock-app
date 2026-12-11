/**
 * The "i" popups (UX rule 13; PRODUCT_RULES, "Optional context for a choice we defined", "The 'i'
 * popup has two pages", "No button in the 'i' popup: just the dots", "The 'i' popup lines,
 * approved as written"). Pure, so tests-deno pins every word and every rule about which option
 * gets one. Spec: the Design Lead's board, docs/design/screens/info-i.jsx (POPS).
 *
 *   Page 1: the option's name and its one line. Page 2: the name and a picture. Two dots under the
 *   card are the page control (tap to turn, "Page 1 of 2" to VoiceOver); a swipe turns the page.
 *   No "See an example", no "Back". The x closes from either page; it always opens on page 1.
 *
 * Two kinds of words live here, and they are NOT the same:
 *   - the LINES are Giorgio's, approved as written ("the popup lines are approved", 2026-11-11).
 *     Straight apostrophes, as PRODUCT_RULES writes them. Never reword one.
 *   - the VOICEOVER descriptions of each picture are the Design Lead's, drawn on the board and
 *     approved as written by Giorgio (the Orchestrator relayed his yes). Each is ONE constant
 *     (VO_*), so a wording change is a one-line edit.
 */

export type InfoKey = 'matchup' | 'equal' | 'tiers' | 'cap' | 'order' | 'playoffs' | 'draftable';

// ── The lines: approved as written (PRODUCT_RULES). ─────────────────────────────────────────
export const LINE_MATCHUP = 'Each week you play one team, and the bigger dollar gain wins. The best records make the playoffs.';
export const LINE_EQUAL = 'Every pick is the same dollar amount, so a cheap stock counts as much as an expensive one.';
export const LINE_TIERS = 'One share per pick. Each slot takes stocks in its own price range.';
export const LINE_CAP = "One share per pick. Your shares together can't cost more than the cap.";
export const LINE_ORDER = 'Random shuffles it an hour before the draft; Manual lets you set it. Either way, it reverses each round.';
export const LINE_PLAYOFFS = "The top teams in the standings play a bracket. When it doesn't fill evenly, the top seeds skip the first round.";
export const LINE_DRAFTABLE =
  'Off: stocks at $1 or more, on a major US exchange, from companies worth $250 million or more. On: every US stock, penny stocks too.';

// ── The picture's VoiceOver description: ONE constant per popup. Approved as written by Giorgio. ──
export const VO_MATCHUP =
  'Example: in week 3 you gain $24.10 and Marco R. loses $8.30, so you win the week. After the regular season, the top 4 play off.';
export const VO_EQUAL = 'Example: $1,000 buys 89.29 shares of F, 5.36 of NVDA, or 1.09 of COST.';
export const VO_TIERS =
  'Example: slot 1 takes stocks under $50, like F. Slot 2, $50 to $300, like NVDA. Slot 3, $300 and up, like COST.';
export const VO_CAP = 'Example: one share each of F, NVDA, MSFT and COST costs $1,628.10, under a $2,500 cap.';
export const VO_ORDER =
  'Example: in round 1 Marco R. picks first and Elena M. fourth. In round 2 it runs back: Elena M. picks fifth and Marco R. eighth.';
export const VO_PLAYOFFS =
  'Example with 6 teams: seeds 1 and 2 skip the wild card round, 3 plays 6 and 4 plays 5, then the semifinals and the final.';
export const VO_DRAFTABLE =
  'Off, only draftable stocks like AAPL, NVDA, COST and F. On, every US stock, including a $0.40 stock or a $90 million company.';

export interface InfoPopupCopy {
  /** The option's name: page 1 and page 2's heading, and the dialog's VoiceOver label. */
  title: string;
  line: string;
  /** What VoiceOver says for the picture on page 2. */
  voice: string;
}

export const INFO_POPUPS: Record<InfoKey, InfoPopupCopy> = {
  matchup: { title: 'Matchup', line: LINE_MATCHUP, voice: VO_MATCHUP },
  equal: { title: 'Equal stakes', line: LINE_EQUAL, voice: VO_EQUAL },
  tiers: { title: 'Price tiers', line: LINE_TIERS, voice: VO_TIERS },
  cap: { title: 'Budget cap', line: LINE_CAP, voice: VO_CAP },
  order: { title: 'Draft order', line: LINE_ORDER, voice: VO_ORDER },
  playoffs: { title: 'Playoff teams', line: LINE_PLAYOFFS, voice: VO_PLAYOFFS },
  draftable: { title: 'Non-draftable stocks', line: LINE_DRAFTABLE, voice: VO_DRAFTABLE },
};

export const INFO_KEYS = Object.keys(INFO_POPUPS) as InfoKey[];

// ── Which options get an "i" (board: "Which options get an i" / "Which don't, and why"). ────────
// Duration has NO entry while it is hidden: it has no row to sit on (PRODUCT_RULES, "Duration is
// hidden in Create league until it is built"). Its approved line stays in createLeagueSteps.ts
// (DURATION_TYPE_OPTION.infoLine) for when it comes back.

/** The League type card's options. Matchup alone for now, and it still gets its "i" (PRODUCT_RULES,
 * "The League type card stays, with Matchup alone"). */
export const LEAGUE_TYPE_INFO: Readonly<Record<string, InfoKey>> = { matchup: 'matchup' };

/** The Stakes step's three modes (keyed by leagues.stake_mode). */
export const STAKE_MODE_INFO: Readonly<Record<string, InfoKey>> = {
  fixed_notional: 'equal',
  price_tiers: 'tiers',
  budget_cap: 'cap',
};

/** The controls that are not option rows: ONE "i" each (Draft order's covers Random and Manual). */
export const CONTROL_INFO = {
  draftOrder: 'order',
  playoffTeams: 'playoffs',
  nonDraftable: 'draftable',
} as const satisfies Record<string, InfoKey>;

/** Choices that get NO "i", and why (the board's list). Rounds is Giorgio's "1a": "no i on Rounds".
 * Any limit never gets one either: it shows as the reason beside a control that cannot act. */
export const NO_INFO: readonly string[] = [
  'Pick clock',
  'Managers',
  'Regular season',
  'Rounds',
  'Draft time',
  'Stake per slot',
  'Budget cap amount',
];

export function infoForLeagueType(type: string): InfoKey | null {
  return LEAGUE_TYPE_INFO[type] ?? null;
}

export function infoForStakeMode(mode: string): InfoKey | null {
  return STAKE_MODE_INFO[mode] ?? null;
}

// ── The popup's accessibility words (spoken only). ──────────────────────────────────────────
/** The "i"'s VoiceOver label: "About Matchup". */
export function aboutLabel(title: string): string {
  return `About ${title}`;
}
export const CLOSE_LABEL = 'Close';
export const PAGES = 2;

/**
 * How tall the pager is, from how tall the page showing is and how much room the screen leaves it (the card's maximum
 * height, less the dots). The card FITS ITS CONTENT at every text size and scrolls only when a page is longer than the
 * room (Giorgio, 2026-12-01: "the first stocks pop-up window is super long"; the old large-text branch pinned the card to
 * the bottom of the screen, so a short page sat in a tall empty card). `height` is null until a page has been measured
 * (let it size itself; the card's maximum height still holds).
 */
export function popupFit({ pageHeight, available }: { pageHeight: number | undefined; available: number }): { height: number | null; scrolls: boolean } {
  if (!(typeof pageHeight === 'number' && pageHeight > 0) || !Number.isFinite(pageHeight)) return { height: null, scrolls: false };
  if (!(available > 0) || !Number.isFinite(available)) return { height: pageHeight, scrolls: false };
  // A rounding pixel of overflow is not worth a scroll.
  if (pageHeight <= available + 1) return { height: pageHeight, scrolls: false };
  return { height: available, scrolls: true };
}

/**
 * Whether a page that has just appeared (the popup opening, or a turn to it) flashes its scroll indicator: exactly when it is
 * longer than the room, i.e. when it scrolls (popupFit). That is the native signal that there is more below (DL verdict on #667,
 * 2026-12-05: at AX5 nothing said a page scrolled). A page that fits flashes nothing; an unmeasured page (the first frame) flashes
 * nothing yet, and the flash comes the moment its height is known.
 */
export function arrivalCue({ pageHeight, available }: { pageHeight: number | undefined; available: number }): { flash: boolean } {
  return { flash: popupFit({ pageHeight, available }).scrolls };
}

/**
 * How long after the cue the indicator is flashed, in ms: the card's fade-in and a page's slide are both under this. A flash sent in
 * the same commit that gives the page its bound reaches the native scroll view before it has anything to scroll, and shows nothing
 * (the first re-shoot of #667 recorded no flash on open). It must stay short enough to read as part of the arrival.
 */
export const FLASH_DELAY_MS = 450;

/**
 * The pages to put back at their top while another page shows (1-based, in order): every page but `showing`. Each page is its
 * own vertical scroll view, so a page scrolled down on a visit would otherwise come back at that offset; a page always begins at
 * its top, never at where a page (or its own last visit) left off. Done when a turn starts, while the pages that are not showing
 * are off screen, so nothing snaps in view.
 */
export function pagesToRewind(showing: number, total: number): number[] {
  const n = Number.isFinite(total) ? Math.max(0, Math.floor(total)) : 0;
  return Array.from({ length: n }, (_, i) => i + 1).filter((p) => p !== showing);
}

/**
 * The room a page has inside the card: the card's maximum height, less the PINNED header (the title row, which no longer scrolls
 * with the page: DL verdict on #667, 2026-12-05, "the text runs under the x" at AX5) and the dots. An unmeasured header (0 on the
 * first frame) takes nothing off; the next layout corrects it. Header + page + dots therefore never exceed `maxCard`.
 */
export function pageRoom({ maxCard, headerHeight, dotsRow }: { maxCard: number; headerHeight: number; dotsRow: number }): number {
  const header = Number.isFinite(headerHeight) && headerHeight > 0 ? headerHeight : 0;
  return maxCard - header - dotsRow;
}

// ── The square card (walkthroughs) ───────────────────────────────────────────────────────────
/**
 * Giorgio, 2026-12-10, from his build 18 recording: "we should have it be one consistent square pop up and not shift ssizes".
 * Then, on the Design Lead's boards the same day, the size he approved (PRODUCT_RULES, "The redrawn pages, approved"): a square,
 * the screen's width less 16 pt each side and as tall as it is wide (370 pt on his phone), in the middle of the screen, the same
 * on every page of all four walkthroughs. It is sized from the SCREEN alone: never from a page, a text size or which
 * walkthrough it is. What does not fit scrolls inside it, softly (scrollFades).
 *
 * This is the ONE switch. He has since said the "i" pop-ups take the same card; that is its own change (their pages become one),
 * and until it is made they stay as they are. To put them in this card, return true here.
 */
export function usesFixedSquare(kind: 'info' | 'walkthrough'): boolean {
  return kind === 'walkthrough';
}

/** A safety net for a screen too short for a full-width square (no iPhone is): the card never passes this share of its height. */
export const SQUARE_MAX_SHARE = 0.55;

/** The square card's box: as wide as the side margins leave, as tall as it is wide, centred. */
export function squareFrame({ screenWidth, screenHeight, gutter }: { screenWidth: number; screenHeight: number; gutter: number }): {
  width: number;
  height: number;
  top: number;
  left: number;
} {
  const side = Math.min(screenWidth - gutter * 2, Math.round(screenHeight * SQUARE_MAX_SHARE));
  return { width: side, height: side, top: Math.round((screenHeight - side) / 2), left: Math.round((screenWidth - side) / 2) };
}

/**
 * A narrow phone's card (375 pt wide: 343) has no height to spare: measured there, Matchup 2 ran 32 pt over and two Stocks pages
 * about 10, so it is drawn tighter (less around the picture, shorter score rows). 390 pt phones and up are not.
 */
export function squareIsTight(side: number): boolean {
  return side < 350;
}

/** Under 370 pt (390 and 393 pt phones: 358 and 361) Matchup 2 alone still ran over, by 17 pt: its score rows are shorter there. */
export function squareIsSnug(side: number): boolean {
  return side < 370;
}

/** The pager's height: the square card's whole room whatever the page holds, or (the "i") the page's own (popupFit). */
export function popupPagerHeight({ fixedSquare, fit, room }: { fixedSquare: boolean; fit: { height: number | null }; room: number }): number | null {
  return fixedSquare ? room : fit.height;
}

/**
 * Which edges of the square card's page are soft (PRODUCT_RULES 2026-11-12, "A sheet's top must not be a stuck block that cuts
 * text": no hard line slices content as it passes under the title and the x). The top fades once the page is scrolled; the bottom
 * fades while there is more below. A page that fits has neither, so nothing on it is dimmed. No picture is shrunk to avoid the
 * scroll: their labels are 11 to 13 pt, and 11 pt is the floor.
 */
export function scrollFades({ offset, pageHeight, room }: { offset: number | undefined; pageHeight: number | undefined; room: number }): { top: boolean; bottom: boolean } {
  if (!popupFit({ pageHeight, available: room }).scrolls) return { top: false, bottom: false };
  const y = Number.isFinite(offset) ? (offset as number) : 0;
  return { top: y > 1, bottom: y + room < (pageHeight as number) - 1 };
}

/** The page dots' VoiceOver label: "Page 1 of 2" (a swipe up or down turns the page). */
export function pageLabel(page: number, total: number = PAGES): string {
  return `Page ${page} of ${total}`;
}

/** Clamp a page to 1..total. */
export function clampPage(page: number, total: number = PAGES): number {
  if (!Number.isFinite(page)) return 1;
  return Math.min(total, Math.max(1, Math.round(page)));
}

/** The page a horizontal scroll offset rests on, 1-based: a swipe settles on the nearer page. */
export function pageAtOffset(offsetX: number, pageWidth: number, total: number = PAGES): number {
  if (!(pageWidth > 0) || !Number.isFinite(offsetX)) return 1;
  return clampPage(Math.round(offsetX / pageWidth) + 1, total);
}

/** The offset a tap on a dot scrolls to. */
export function offsetForPage(page: number, pageWidth: number, total: number = PAGES): number {
  return (clampPage(page, total) - 1) * Math.max(0, pageWidth);
}

/** VoiceOver's swipe up/down on the dots: the next or previous page, held at the ends. */
export function turnPage(page: number, direction: 1 | -1, total: number = PAGES): number {
  return clampPage(page + direction, total);
}

// ── The pictures' example numbers: ONE source for what is drawn and what VoiceOver says. ─────────
export const EXAMPLE_PRICES = { F: 11.2, NVDA: 186.42, MSFT: 512.18, COST: 918.3 } as const;
export type ExampleTicker = keyof typeof EXAMPLE_PRICES;
export const EXAMPLE_STAKE = 1000;
export const EXAMPLE_CAP = 2500;
/** Shares a dollar stake buys at a price, as the Equal stakes picture prints them. */
export function exampleShares(ticker: ExampleTicker, stake: number = EXAMPLE_STAKE): number {
  return stake / EXAMPLE_PRICES[ticker];
}
/** One share of each ticker, added up (the Budget cap picture's total). */
export function exampleCapTotal(tickers: readonly ExampleTicker[]): number {
  return tickers.reduce((sum, t) => sum + EXAMPLE_PRICES[t], 0);
}
export function exampleMoney(n: number): string {
  return `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

// ── DEV captures only ────────────────────────────────────────────────────────────────────────
/** EXPO_PUBLIC_INFO_FIXTURE=<key>[:<page>] opens that popup once, on a cold launch, through the real `open()` (so a close acts
 * like production): the gate's stills need no tap. A release bundle never reads it (the caller passes `__DEV__`), and an
 * unrecognised value is ignored, never guessed. */
export function parseInfoFixture(isDev: boolean, raw: string | undefined): { info: InfoKey; page: number } | null {
  if (!isDev || !raw) return null;
  const [key, page] = raw.split(':');
  if (!(INFO_KEYS as readonly string[]).includes(key)) return null;
  return { info: key as InfoKey, page: page === '2' ? 2 : 1 };
}

/**
 * Whether the square card's title is part of each page, so it scrolls away with it, instead of sitting above the pages. Above the
 * default text size a page can be longer than the card, and a title held there sliced the words passing under it (Design Lead
 * gate, 2026-12-10; Giorgio's 11-12 rule: nothing pinned but the x). At the default size no page scrolls, so the title holds
 * still while the pages turn.
 */
export function titleScrollsWithPage({ fixedSquare, fontScale }: { fixedSquare: boolean; fontScale: number }): boolean {
  return fixedSquare && fontScale > 1;
}

/** How far a page scrolls before the fade under the x is fully there: it comes in with the scroll, never all at once. */
const FADE_IN = 24;

export function topFadeOpacity(offset: number | undefined): number {
  return Math.min(1, Math.max(0, offset ?? 0) / FADE_IN);
}

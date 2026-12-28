/**
 * The first-visit walkthroughs (plan docs/plans/2026-12-01-first-visit-walkthroughs.md, "all four, approved";
 * PRODUCT_RULES, Onboarding, "A short walkthrough the first time you open a screen"). Pure, so tests-deno pins
 * every page, every version and every gate. Spec: the Design Lead's boards, docs/design/screens/walkthroughs-1201.jsx.
 *
 * A walkthrough is the existing "i" popup with more pages: one line (or two) and one picture per page. It opens by
 * itself ONCE per (screen, version) on this phone, and the "i" in the top bar brings it back at page 1.
 *
 *   - The VERSION is picked from the league's own settings by ONE function (pickWalkthroughVersion). When it is not
 *     sure it returns null and nothing opens by itself: a budget explained to a tier league is worse than nothing.
 *   - SHOWN ONCE is per FORMAT, not per league (walkthroughKey): a second league in the same format shows nothing.
 *   - The GATE (walkthroughGate) decides open / wait / never. A failed read is "never", an unread one is "wait".
 *
 * Words: every APPROVED line is IMPORTED from where it lives (infoPopups LINE_*, the two tips, moneyCopy), so it is
 * the same string by reference and cannot drift. The NINE new lines are written once, here, as on the board (NEW_LINES).
 * Three of them say "open" and "the close" (buy, claim, sellOpen): they name no clock time, so they mean the trading window
 * whatever its hours are (the Planner's ruling, 2026-12-02: they stand as written).
 */
import { LINE_CAP, LINE_EQUAL, LINE_MATCHUP, LINE_TIERS, type InfoKey } from './infoPopups';
import { COPY } from '../money/moneyCopy';
import { BEST_PERFORMANCE_WINS, TIPS, tipVisible, type TipStored } from '../shell/firstTimeTipPolicy';

export type WalkthroughScreen = 'stocks' | 'draft' | 'matchup' | 'portfolio';

/** The three ways a league pays for a stock, with the tier league's category slots as their own version where a screen says more. */
export type WalkthroughVersion = 'budget' | 'tiers' | 'tiers-cat' | 'equal' | 'all';

/** The pictures drawn on the board (components/game/WalkthroughVisuals.tsx draws each). */
export type WalkthroughPicture =
  | 'buy'
  | 'sell'
  | 'claim'
  | 'drop'
  /** Equal stakes' drop: the whole sale goes into the new stock, so the picture shows the amount moving. */
  | 'dropEqual'
  | 'budget'
  | 'tiers'
  | 'tiersCat'
  | 'equal'
  | 'clock'
  | 'week'
  | 'match'
  | 'saleBudget'
  | 'saleTiers'
  | 'saleEqual';

/**
 * The pictures that ARE a Create league format picture: the page shows that popup's own picture and VoiceOver reads its approved
 * description (infoPopups.ts, VO_*), so a VoiceOver user learns what a sighted one does (the Planner's condition, with the Design
 * Lead's picture-by-picture pass, 2026-12-01). The tier picture also serves the category version (its extra category chips need
 * no description of their own). Every OTHER picture is drawn for the eye and hidden from VoiceOver: the page's line covers it.
 * ZERO new spoken descriptions.
 */
export const PICTURE_INFO = {
  budget: 'cap',
  tiers: 'tiers',
  tiersCat: 'tiers',
  equal: 'equal',
  match: 'matchup',
} as const satisfies Partial<Record<WalkthroughPicture, InfoKey>>;

/** The pictures drawn here and hidden from VoiceOver (components/game/WalkthroughVisuals.tsx draws each). */
export type HiddenPicture = Exclude<WalkthroughPicture, keyof typeof PICTURE_INFO>;

/** The Create league popup whose picture and spoken description a page reuses, or null when the picture is hidden from VoiceOver. */
export function pictureInfo(picture: WalkthroughPicture): InfoKey | null {
  return (PICTURE_INFO as Partial<Record<WalkthroughPicture, InfoKey>>)[picture] ?? null;
}

/** One page: one or two lines and one picture. */
export interface WalkthroughPage {
  lines: readonly string[];
  picture: WalkthroughPicture;
}

// ── The words ───────────────────────────────────────────────────────────────────────────────────────────────────
/** The popup's heading for each screen: the screen's own name, and the "i"'s VoiceOver label is aboutLabel(title). */
export const WALKTHROUGH_TITLE: Record<WalkthroughScreen, string> = {
  stocks: 'Stocks',
  draft: 'Draft',
  matchup: 'Matchup',
  portfolio: 'Portfolio',
};

/** The nine new lines, as on the board (Giorgio strikes any he dislikes in the next copy summary). buy, claim and sellOpen name no
 * clock time: "open" and "closed" mean the trading window whatever its hours are (the Planner's ruling, 2026-12-02). claim was
 * reworded by Giorgio's pick of 2026-12-28 ("B"): "After the close" read wrong on the longer hours, where + still buys after 4 PM ET. */
export const NEW_LINES = {
  /** Stocks page 1. */
  buy: 'While the market’s open, tap + to buy.',
  /** Stocks page 2. */
  claim: 'While the market’s closed, + makes a claim. Claims fill when it opens, in waiver order.',
  /** Portfolio page 2. */
  sellOpen: 'Sell any time the market’s open.',
  dropBudget: 'Not enough budget? Drop a stock to free its cash.',
  dropTiers: 'No free slot it fits? Drop a stock from one it fits.',
  dropEqual: 'Every slot full? Drop a stock. Its whole sale goes into the new one.',
  category: 'Some slots also take only one category.',
  saleBudget: 'A sale puts its cash back in your budget.',
  saleTiers: 'A sale frees its slot for another stock in that range.',
} as const;

/** The approved lines reused as they stand (PRODUCT_RULES): the out-of-time line (a tip that folds in) and the Equal stakes sale
 * line (the sell review's own, moneyCopy). The other tip, the week line, carries the week's times, so it is passed in. */
const OUT_OF_TIME_LINE = TIPS.outOfTime.text;
const SALE_EQUAL_LINE = COPY.aSlotHoldsOneStock;

// ── The pages ───────────────────────────────────────────────────────────────────────────────────────────────────
const p = (picture: WalkthroughPicture, ...lines: string[]): WalkthroughPage => ({ lines, picture });

const BUY = p('buy', NEW_LINES.buy);
const CLAIM = p('claim', NEW_LINES.claim);

/** Stocks: pages 1 and 2 are the same in every format; page 3 (what you drop) and page 4 (your league's rule) differ. */
const STOCKS: Record<Exclude<WalkthroughVersion, 'all'>, readonly WalkthroughPage[]> = {
  budget: [BUY, CLAIM, p('drop', NEW_LINES.dropBudget), p('budget', LINE_CAP)],
  tiers: [BUY, CLAIM, p('drop', NEW_LINES.dropTiers), p('tiers', LINE_TIERS)],
  'tiers-cat': [BUY, CLAIM, p('drop', NEW_LINES.dropTiers), p('tiersCat', LINE_TIERS, NEW_LINES.category)],
  equal: [BUY, CLAIM, p('dropEqual', NEW_LINES.dropEqual), p('equal', LINE_EQUAL)],
};

/** The draft room: your format's line, then the out-of-time line (the tip that folds in). Never on your own turn. */
const DRAFT: Record<Exclude<WalkthroughVersion, 'all'>, readonly WalkthroughPage[]> = {
  budget: [p('budget', LINE_CAP), p('clock', OUT_OF_TIME_LINE)],
  tiers: [p('tiers', LINE_TIERS), p('clock', OUT_OF_TIME_LINE)],
  'tiers-cat': [p('tiersCat', LINE_TIERS, NEW_LINES.category), p('clock', OUT_OF_TIME_LINE)],
  equal: [p('equal', LINE_EQUAL), p('clock', OUT_OF_TIME_LINE)],
};

/** Matchup: one version, the same in every format. Page 1 is the week line (the tip that folds in), with that week's times. */
const matchupPages = (weekLine: string): readonly WalkthroughPage[] => [p('week', weekLine), p('match', LINE_MATCHUP)];

/** Portfolio: page 1 is what a sale does in your format (it differs); page 2 is only about when you can sell. Category slots do not change it. */
// Page 2's picture is the SELL mark: the buy row with the red "−" in place of the "+" (Giorgio picked B, 2026-12-05). It was the
// buy picture, a "+" under a sell line.
const SELL = p('sell', NEW_LINES.sellOpen);
const PORTFOLIO: Record<'budget' | 'tiers' | 'equal', readonly WalkthroughPage[]> = {
  budget: [p('saleBudget', NEW_LINES.saleBudget), SELL],
  tiers: [p('saleTiers', NEW_LINES.saleTiers), SELL],
  equal: [p('saleEqual', SALE_EQUAL_LINE), SELL],
};

// ── The version picker ──────────────────────────────────────────────────────────────────────────────────────────
export interface LeagueFormat {
  /** leagues.stake_mode; null on a league that predates it. */
  stakeMode: string | null | undefined;
  /** Whether any of the league's slots takes only one category: true / false, or null while it has not been read. */
  hasCategorySlots: boolean | null;
}

/**
 * The version of a screen's walkthrough for a league, from the league's own settings. ONE function, so the wrong version
 * is one bug in one place. Returns null when it is not sure (an unknown or missing stake mode; a tier league whose slots
 * have not been read yet), and then nothing opens by itself. Matchup does not depend on the format.
 */
export function pickWalkthroughVersion(screen: WalkthroughScreen, league: LeagueFormat): WalkthroughVersion | null {
  if (screen === 'matchup') return 'all';
  switch (league.stakeMode) {
    case 'budget_cap':
      return 'budget';
    case 'fixed_notional':
      return 'equal';
    case 'price_tiers':
      // Portfolio's page 1 is the same with or without category slots.
      if (screen === 'portfolio') return 'tiers';
      if (league.hasCategorySlots === null) return null;
      return league.hasCategorySlots ? 'tiers-cat' : 'tiers';
    default:
      return null;
  }
}

/** Whether the version needs the league's slots read before it can be picked (only a tier league's Stocks and draft room). */
export function needsSlotRead(screen: WalkthroughScreen, stakeMode: string | null | undefined): boolean {
  return stakeMode === 'price_tiers' && (screen === 'stocks' || screen === 'draft');
}

/**
 * Whether the slot read should be running right now: only for a tier league's Stocks and draft room (`needsSlotRead`) AND only
 * while the screen is on screen. A League settings change happens on another screen, so the read is dropped when this one loses
 * focus and asked again when it comes back: the version is never picked from a read made before the slots changed.
 */
export function slotReadWanted(needed: boolean, focused: boolean): boolean {
  return needed && focused;
}

/**
 * What the stored flag becomes when the phone's answer arrives. A "seen" the manager already made on this run (the "i" tapped
 * before the first read came back) is final: a late read of `null` must not undo it, or closing the popup would open it again.
 */
export function settleStored(current: TipStored, answer: TipStored): TipStored {
  return current === '1' ? '1' : answer;
}

/** What the top bar's "i" is, as the design lead ruled (2026-12-05, option 3: no blink, always the right version). */
export type InfoPlan =
  /** No "i": this league has no walkthrough on this screen. */
  | { kind: 'none' }
  /** A tier league whose slots have never been read: the slot is held (invisible, not tappable) so the league pill never moves. */
  | { kind: 'reserved' }
  /** The "i" shows `version`. `marksSeen` only when that version rests on an answer from THIS focus: a tap on a stale answer opens
   * the last known version and marks nothing seen, so the version the fresh answer picks is still shown once by itself. */
  | { kind: 'open'; version: WalkthroughVersion; marksSeen: boolean };

/**
 * `shown` is the latest answer to "does any slot take one category?" whenever it was read (it stays across a return to the tab, so
 * the "i" never disappears while the read is asked again); `fresh` is the answer read since this screen came back into focus (null
 * until it answers, or when it failed). The automatic open uses `fresh` alone (walkthroughGate via pickWalkthroughVersion).
 */
export function infoPlan(
  screen: WalkthroughScreen,
  stakeMode: string | null | undefined,
  shown: boolean | null,
  fresh: boolean | null,
): InfoPlan {
  const version = pickWalkthroughVersion(screen, { stakeMode, hasCategorySlots: shown });
  if (version) return { kind: 'open', version, marksSeen: pickWalkthroughVersion(screen, { stakeMode, hasCategorySlots: fresh }) === version };
  return needsSlotRead(screen, stakeMode) ? { kind: 'reserved' } : { kind: 'none' };
}

/** The pages of a version, or [] when the pair does not exist (Matchup has 'all' only; Portfolio has no 'tiers-cat'). */
export function walkthroughPages(screen: WalkthroughScreen, version: WalkthroughVersion | null, weekLine: string = BEST_PERFORMANCE_WINS): readonly WalkthroughPage[] {
  if (version === null) return [];
  switch (screen) {
    case 'matchup':
      return version === 'all' ? matchupPages(weekLine) : [];
    case 'stocks':
      return version === 'all' ? [] : STOCKS[version];
    case 'draft':
      return version === 'all' ? [] : DRAFT[version];
    case 'portfolio':
      return version === 'budget' || version === 'tiers' || version === 'equal' ? PORTFOLIO[version] : [];
  }
}

// ── Shown once, per format, on this phone ──────────────────────────────────────────────────────────────────────
/** The stored flag's key: per screen and per FORMAT (not per league), like the tips' keys. */
export function walkthroughKey(screen: WalkthroughScreen, version: WalkthroughVersion): string {
  return `sp.wt.${screen}.${version}.v1`;
}

// ── The gate ────────────────────────────────────────────────────────────────────────────────────────────────────
export interface WalkthroughGateInput {
  /** The stored flag for this (screen, version): see TipStored (undefined = not read yet, 'error' = the read failed). */
  stored: TipStored;
  /** The picked version, or null when the picker was not sure. */
  version: WalkthroughVersion | null;
  /** The screen has loaded what it shows (never over a spinner). */
  loaded: boolean;
  /** The tab is the one on screen. Tabs stay mounted, so mounted is not on screen. */
  focused: boolean;
  /** An action is in progress on the screen: a buy or a sale being reviewed or sent, a pick being sent, another popup up. */
  busy: boolean;
  /** The draft room only: it is the manager's own turn (their clock is running; nothing covers it). */
  myTurn: boolean;
}

/** The three things a screen's gates say; a child that reports some of them (the draft room's turn, the roster's open card) may report only those. */
export type GateFlags = { loaded: boolean; busy: boolean; myTurn: boolean };

/**
 * The gates at the moment of OPENING: what the screen rendered, together with whatever its children have reported since. A child
 * reports from an effect, which only schedules the parent's update, so the parent's render can be one commit behind (an unseen flag
 * landing in the same commit as your turn starting, or a card opening). The automatic open asks again against the latest, and each
 * flag can only HOLD BACK: a turn or a busy screen in either source waits; loaded needs both. (Hard rule: never on your own turn.)
 */
export function effectiveGates(rendered: GateFlags, reported?: Partial<GateFlags> | null): GateFlags {
  return {
    loaded: rendered.loaded && (reported?.loaded ?? true),
    busy: rendered.busy || reported?.busy === true,
    myTurn: rendered.myTurn || reported?.myTurn === true,
  };
}

/**
 * 'open': open it now, once. 'wait': not yet, ask again when an input changes. 'never': never by itself on this phone
 * (already seen, or the read failed: never nag because storage failed, as the tips do).
 */
export function walkthroughGate(i: WalkthroughGateInput): 'open' | 'wait' | 'never' {
  if (i.stored === 'error' || i.stored === '1') return 'never';
  if (!tipVisible(i.stored)) return 'wait'; // not read yet (or any other stored value): never flash it
  if (i.version === null) return 'wait';
  if (!i.loaded || !i.focused || i.busy || i.myTurn) return 'wait';
  return 'open';
}

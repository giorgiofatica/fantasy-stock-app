// Stockpile — pure logic for <Icon> (DESIGN_DIRECTION §9B, "one drawn icon set").
// Dependency-free, so tests-deno can import it without RN. The semantic names
// are the ONLY names a screen may use; a raw Ionicons glyph name never leaks.

export type IconName =
  | 'chevronRight' | 'chevronLeft' | 'chevronDown' | 'chevronUp'
  // The walkthrough pictures' "this pays for that" (the filled card, 2026-12-10): a chevron there read as a menu.
  | 'arrowDown'
  | 'check' | 'circle' | 'info' | 'close' | 'search' | 'add' | 'remove' | 'share'
  // The rename pencil after a league's name in the sheet bar (components/shell/SheetBar.tsx): decorative, the title is the button.
  | 'edit'
  | 'trophy' | 'lock' | 'mail' | 'alert' | 'star' | 'starFilled'
  | 'checkCircle' | 'pending'
  // The notifications ask's bell (onboarding W4).
  | 'bell'
  // Claims: the grip a pending claim is dragged by, and the Claims report row's page (board #call-claims-order, #call-league-activity).
  | 'grip' | 'report'
  // The red block a pending claim is swiped left to (board #call-claims-swipe, 2026-12-09).
  | 'trash'
  // The deleted manager's default avatar (account deletion W4): a person glyph on a neutral disc.
  | 'person'
  // The dead-end screens (RefusalScreen): a broken link, the league's trophy (outline: `trophy` is the filled one and `tabLeague*` the tab bar's), a wait, no connection.
  | 'unlink' | 'league' | 'clock' | 'offline'
  // A password field's show / hide toggle (components/shell/PasswordReveal.tsx): the action it takes.
  | 'eye' | 'eyeOff'
  // The tab bar's five tabs: outline when idle, filled when selected (TabIcon).
  | 'tabHome' | 'tabHomeSelected' | 'tabMatchup' | 'tabMatchupSelected'
  | 'tabLeague' | 'tabLeagueSelected' | 'tabPortfolio' | 'tabPortfolioSelected'
  // The fifth tab (Stocks, 2026-11-18): the storefront (Giorgio's pick on board #548).
  | 'tabStocks' | 'tabStocksSelected';

/**
 * The Stocks tab's icon, in ONE place (Giorgio may pick the storefront later: change these two strings and the tab bar
 * follows). The Ionicons storefront pair, drawn like the other four tabs: outline when idle, filled when selected.
 */
export const STOCKS_TAB_ICON = { outline: 'storefront-outline', filled: 'storefront' } as const;

/** The text roles an icon sits beside, plus the medallion (a 36 pt glyph in a
 * 72 pt disc, used only by the season-complete trophy and the Run it back card). */
export type IconRole = 'caption' | 'callout' | 'body' | 'headline' | 'title' | 'medallion' | 'tab';

/** The Ionicons glyph for each semantic name (outline by default). */
export const ICON_GLYPHS: Record<IconName, string> = {
  chevronRight: 'chevron-forward',
  chevronLeft: 'chevron-back',
  chevronDown: 'chevron-down',
  chevronUp: 'chevron-up',
  arrowDown: 'arrow-down',
  check: 'checkmark',
  circle: 'ellipse-outline',
  info: 'information-circle-outline',
  close: 'close',
  search: 'search',
  add: 'add',
  remove: 'remove',
  share: 'share-outline',
  // The one filled glyph besides the selected tab: at the title's size an outline pencil read as a slash (DL gate, 2026-11-12).
  edit: 'pencil',
  trophy: 'trophy',
  lock: 'lock-closed-outline',
  mail: 'mail-outline',
  alert: 'alert-circle-outline',
  // The player card's Save (outline) and Saved (filled) — §9C, the W3 gate (2026-10-12).
  star: 'star-outline',
  starFilled: 'star',
  // A done state (reset-password's "Password updated") and a wait ("One moment"; gn-sweep).
  checkCircle: 'checkmark-circle-outline',
  pending: 'hourglass-outline',
  // The notifications ask (W4): the bell on its disc.
  bell: 'notifications-outline',
  grip: 'reorder-three-outline',
  report: 'clipboard-outline',
  trash: 'trash-outline',
  person: 'person-outline',
  unlink: 'unlink-outline',
  league: 'trophy-outline',
  clock: 'time-outline',
  offline: 'cloud-offline-outline',
  // The password toggle: an open eye while the password is hidden ("Show password"), the struck-through
  // eye while it is shown ("Hide password").
  eye: 'eye-outline',
  eyeOff: 'eye-off-outline',
  // The tab bar (Design Lead ruling 2026-09-29): home, the line chart, the trophy, the bars.
  // The filled glyph is the selected state only, the one exception to "outline by default".
  tabHome: 'home-outline',
  tabHomeSelected: 'home',
  tabMatchup: 'trending-up-outline',
  tabMatchupSelected: 'trending-up',
  tabLeague: 'trophy-outline',
  tabLeagueSelected: 'trophy',
  tabPortfolio: 'bar-chart-outline',
  tabPortfolioSelected: 'bar-chart',
  tabStocks: STOCKS_TAB_ICON.outline,
  tabStocksSelected: STOCKS_TAB_ICON.filled,
};

/** Icon size (pt) by the text role it sits with (the board's scale). */
export const ICON_SIZE: Record<IconRole, number> = {
  caption: 14,
  callout: 16,
  body: 18,
  headline: 20,
  title: 24,
  // The medallion's glyph; its disc is MEDALLION_DISC_PT.
  medallion: 36,
  // The tab bar's glyph: 24, and it never scales (the tab bar keeps its height at every
  // text size, as iOS's does; its labels carry Dynamic Type within their own cap).
  tab: 24,
};

/** The medallion's disc (pt) at standard Dynamic Type. */
export const MEDALLION_DISC_PT = 72;

/** The medallion's Dynamic Type ceiling (the heading beneath it caps at 1.3×). */
export const MEDALLION_MAX_SCALE = 1.3;

/** The Dynamic Type ceiling per role, matching the paired text role's maxScale. */
export const ICON_MAX_SCALE: Record<IconRole, number> = {
  caption: 1.4,
  callout: 1.6,
  body: 1.6,
  headline: 1.6,
  title: 1.6,
  medallion: MEDALLION_MAX_SCALE,
  tab: 1,
};

/** The icon's point size at a given Dynamic Type scale: it scales, up to the role's ceiling. */
export function iconPointSize(role: IconRole, fontScale: number): number {
  const scale = Math.min(Math.max(fontScale, 1), ICON_MAX_SCALE[role]);
  if (role === 'medallion') return Math.round(ICON_SIZE.medallion * scale);
  return Math.round(ICON_SIZE[role] * scale * 10) / 10;
}

/** The medallion's disc at a given Dynamic Type scale, scaled with its glyph (the heading's factor, capped).
 * `basePt` is the disc at standard size (72 by default; Home's season-over card is 60). */
export function medallionDiscPt(fontScale: number, basePt: number = MEDALLION_DISC_PT): number {
  const scale = Math.min(Math.max(fontScale, 1), MEDALLION_MAX_SCALE);
  return Math.round(basePt * scale);
}

/** The medallion's glyph for a disc of `basePt`: half the disc, as the 36-in-72 default. */
export function medallionGlyphPt(fontScale: number, basePt: number = MEDALLION_DISC_PT): number {
  const scale = Math.min(Math.max(fontScale, 1), MEDALLION_MAX_SCALE);
  return Math.round(ICON_SIZE.medallion * (basePt / MEDALLION_DISC_PT) * scale);
}

/** Accessibility for an icon: decorative (hidden from VoiceOver) unless it has a label. */
export function iconAccessibility(label: string | undefined): { accessible: boolean; hidden: boolean; label: string | undefined } {
  if (label === undefined || label.trim() === '') return { accessible: false, hidden: true, label: undefined };
  return { accessible: true, hidden: false, label };
}

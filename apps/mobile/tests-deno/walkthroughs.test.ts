/**
 * The four first-visit walkthroughs (plan docs/plans/2026-12-01-first-visit-walkthroughs.md; PRODUCT_RULES, Onboarding):
 * the version picker over every format, the pages and their words, the shown-once keys, the open/wait/never gate, the
 * popup's fit-content sizing, and the wiring (which screens have an "i", the two tips folded in).
 *
 *   deno test apps/mobile/tests-deno/walkthroughs.test.ts --allow-read
 */
import { assert, assertEquals, assertFalse, assertNotEquals } from 'jsr:@std/assert';
import {
  FLASH_DELAY_MS,
  INFO_POPUPS,
  LINE_CAP,
  LINE_EQUAL,
  LINE_MATCHUP,
  LINE_TIERS,
  arrivalCue,
  offsetForPage,
  pageAtOffset,
  pageLabel,
  pageRoom,
  pagesToRewind,
  popupFit,
  turnPage,
} from '../lib/game/infoPopups.ts';
import { COPY } from '../lib/money/moneyCopy.ts';
import { TIPS, weekWindowLine, type TipStored } from '../lib/shell/firstTimeTipPolicy.ts';
import {
  NEW_LINES,
  PICTURE_INFO,
  WALKTHROUGH_TITLE,
  needsSlotRead,
  pickWalkthroughVersion,
  pictureInfo,
  effectiveGates,
  infoPlan,
  settleStored,
  slotReadWanted,
  walkthroughGate,
  walkthroughKey,
  walkthroughPages,
  type WalkthroughGateInput,
  type WalkthroughPicture,
  type WalkthroughScreen,
  type WalkthroughVersion,
} from '../lib/game/walkthroughs.ts';
import { SOURCES } from './sourceManifest.generated.ts';

/** Source without comments, so a guard never passes on a comment that names the thing. */
function code(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"])\/\/.*$/gm, '$1');
}

const SCREENS: WalkthroughScreen[] = ['stocks', 'draft', 'matchup', 'portfolio'];
const MODES = ['budget_cap', 'price_tiers', 'fixed_notional'] as const;

// ── The version picker: one function, every format ────────────────────────────────────────────

Deno.test('picker: Stocks and the draft room, every format (a tier league splits on its category slots)', () => {
  for (const screen of ['stocks', 'draft'] as const) {
    assertEquals(pickWalkthroughVersion(screen, { stakeMode: 'budget_cap', hasCategorySlots: false }), 'budget');
    assertEquals(pickWalkthroughVersion(screen, { stakeMode: 'budget_cap', hasCategorySlots: true }), 'budget', 'slots do not matter outside tiers');
    assertEquals(pickWalkthroughVersion(screen, { stakeMode: 'fixed_notional', hasCategorySlots: false }), 'equal');
    assertEquals(pickWalkthroughVersion(screen, { stakeMode: 'price_tiers', hasCategorySlots: false }), 'tiers');
    assertEquals(pickWalkthroughVersion(screen, { stakeMode: 'price_tiers', hasCategorySlots: true }), 'tiers-cat');
  }
});

Deno.test('picker: Portfolio is the same with or without category slots; Matchup is one version for every format', () => {
  for (const hasCategorySlots of [true, false, null]) {
    assertEquals(pickWalkthroughVersion('portfolio', { stakeMode: 'price_tiers', hasCategorySlots }), 'tiers');
    assertEquals(pickWalkthroughVersion('portfolio', { stakeMode: 'budget_cap', hasCategorySlots }), 'budget');
    assertEquals(pickWalkthroughVersion('portfolio', { stakeMode: 'fixed_notional', hasCategorySlots }), 'equal');
    for (const stakeMode of [...MODES, null, undefined, 'something_new']) {
      assertEquals(pickWalkthroughVersion('matchup', { stakeMode, hasCategorySlots }), 'all');
    }
  }
});

Deno.test('picker: when it is not sure it returns null, so nothing opens by itself (a wrong version is worse than none)', () => {
  for (const screen of ['stocks', 'draft', 'portfolio'] as const) {
    for (const stakeMode of [null, undefined, '', 'something_new', 'duration']) {
      for (const hasCategorySlots of [true, false, null]) {
        assertEquals(pickWalkthroughVersion(screen, { stakeMode, hasCategorySlots }), null, `${screen} ${String(stakeMode)}`);
      }
    }
  }
  // A tier league whose slots have not been read yet: Stocks and the draft room wait for the read.
  assertEquals(pickWalkthroughVersion('stocks', { stakeMode: 'price_tiers', hasCategorySlots: null }), null);
  assertEquals(pickWalkthroughVersion('draft', { stakeMode: 'price_tiers', hasCategorySlots: null }), null);
});

Deno.test('picker: only a tier league\'s Stocks and draft room need the slots read', () => {
  for (const screen of SCREENS) {
    for (const stakeMode of [...MODES, null, undefined]) {
      assertEquals(needsSlotRead(screen, stakeMode), stakeMode === 'price_tiers' && (screen === 'stocks' || screen === 'draft'), `${screen} ${String(stakeMode)}`);
    }
  }
});

Deno.test('every version the picker can return has pages on its screen (and an impossible pair has none)', () => {
  for (const screen of SCREENS) {
    for (const stakeMode of MODES) {
      for (const hasCategorySlots of [true, false]) {
        const v = pickWalkthroughVersion(screen, { stakeMode, hasCategorySlots });
        assert(v !== null);
        const pages = walkthroughPages(screen, v);
        assert(pages.length >= 2 && pages.length <= 4, `${screen}/${v}: two to four pages, got ${pages.length}`);
      }
    }
  }
  assertEquals(walkthroughPages('matchup', 'budget').length, 0);
  assertEquals(walkthroughPages('stocks', 'all').length, 0);
  assertEquals(walkthroughPages('portfolio', 'tiers-cat').length, 0);
  assertEquals(walkthroughPages('stocks', null).length, 0);
});

// ── The pages and their words ────────────────────────────────────────────────────────────────

const STOCKS_BUY = 'While the market’s open, tap + to buy.';
const STOCKS_CLAIM = 'After the close, + makes a claim. Claims fill at the next open, in waiver order.';
const SELL_OPEN = 'Sell any time the market’s open.';

Deno.test('the nine new lines are exactly as on the board', () => {
  assertEquals(NEW_LINES.buy, STOCKS_BUY);
  assertEquals(NEW_LINES.claim, STOCKS_CLAIM);
  assertEquals(NEW_LINES.sellOpen, SELL_OPEN);
  assertEquals(NEW_LINES.dropBudget, 'Not enough budget? Drop a stock to free its cash.');
  assertEquals(NEW_LINES.dropTiers, 'No free slot it fits? Drop a stock from one it fits.');
  assertEquals(NEW_LINES.dropEqual, 'Every slot full? Drop a stock. Its whole sale goes into the new one.');
  assertEquals(NEW_LINES.category, 'Some slots also take only one category.');
  assertEquals(NEW_LINES.saleBudget, 'A sale puts its cash back in your budget.');
  assertEquals(NEW_LINES.saleTiers, 'A sale frees its slot for another stock in that range.');
  assertEquals(Object.keys(NEW_LINES).length, 9);
});

Deno.test('the three lines that name the market being open are written once, in NEW_LINES, and name no clock time', () => {
  const src = SOURCES['lib/game/walkthroughs.ts'];
  assertFalse(/PENDING|trading-hours decision/i.test(src), 'no pending flag is left');
  for (const line of [STOCKS_BUY, STOCKS_CLAIM, SELL_OPEN]) {
    assertEquals(src.split(line).length - 1, 1, `"${line}" is written once in walkthroughs.ts`);
    assertFalse(/\d:\d\d|\b(AM|PM|ET)\b/.test(line), `"${line}" names no clock time`);
    // And nowhere else in the app's source.
    for (const [path, text] of Object.entries(SOURCES)) {
      if (path === 'lib/game/walkthroughs.ts') continue;
      assertFalse(text.includes(line), `${path} repeats a walkthrough line`);
    }
  }
});

Deno.test('Stocks: four pages, the same first two in every format, then what you drop and your league\'s rule', () => {
  const pageLines = (v: WalkthroughVersion) => walkthroughPages('stocks', v).map((p) => p.lines);
  assertEquals(pageLines('budget'), [[STOCKS_BUY], [STOCKS_CLAIM], [NEW_LINES.dropBudget], [LINE_CAP]]);
  assertEquals(pageLines('tiers'), [[STOCKS_BUY], [STOCKS_CLAIM], [NEW_LINES.dropTiers], [LINE_TIERS]]);
  assertEquals(pageLines('tiers-cat'), [[STOCKS_BUY], [STOCKS_CLAIM], [NEW_LINES.dropTiers], [LINE_TIERS, NEW_LINES.category]]);
  assertEquals(pageLines('equal'), [[STOCKS_BUY], [STOCKS_CLAIM], [NEW_LINES.dropEqual], [LINE_EQUAL]]);
});

Deno.test('the draft room: your format\'s line, then the out-of-time tip (it folded in, word for word)', () => {
  const pageLines = (v: WalkthroughVersion) => walkthroughPages('draft', v).map((p) => p.lines);
  assertEquals(pageLines('budget'), [[LINE_CAP], [TIPS.outOfTime.text]]);
  assertEquals(pageLines('tiers'), [[LINE_TIERS], [TIPS.outOfTime.text]]);
  assertEquals(pageLines('tiers-cat'), [[LINE_TIERS, NEW_LINES.category], [TIPS.outOfTime.text]]);
  assertEquals(pageLines('equal'), [[LINE_EQUAL], [TIPS.outOfTime.text]]);
  assertEquals(TIPS.outOfTime.text, "Out of time? We pick for you: your queue first, then the best stock that fits your league's rules.");
});

Deno.test('Matchup: the week tip (folded in) then the matchup line, one version', () => {
  const week = weekWindowLine('Mon 6:30 AM to Fri 1:00 PM PT');
  assertEquals(walkthroughPages('matchup', 'all', week).map((p) => p.lines), [[week], [LINE_MATCHUP]]);
  assertEquals(week, 'Your week runs Mon 6:30 AM to Fri 1:00 PM PT. Best performance wins.');
});

Deno.test('Portfolio: what a sale does in your format, then when you can sell', () => {
  const pageLines = (v: WalkthroughVersion) => walkthroughPages('portfolio', v).map((p) => p.lines);
  assertEquals(pageLines('budget'), [[NEW_LINES.saleBudget], [SELL_OPEN]]);
  assertEquals(pageLines('tiers'), [[NEW_LINES.saleTiers], [SELL_OPEN]]);
  // The Equal stakes line is the sell review's own, already approved.
  assertEquals(pageLines('equal'), [[COPY.aSlotHoldsOneStock], [SELL_OPEN]]);
  assertEquals(COPY.aSlotHoldsOneStock, 'A slot holds one stock, so you sell the whole position. The cash stays in this slot to reinvest.');
});

Deno.test('every page has one picture and at least one line; the pictures match the board', () => {
  for (const screen of SCREENS) {
    for (const v of ['budget', 'tiers', 'tiers-cat', 'equal', 'all'] as const) {
      for (const page of walkthroughPages(screen, v)) {
        assert(page.lines.length >= 1 && page.lines.length <= 2);
        assert(page.lines.every((l) => l.trim().length > 0));
      }
    }
  }
  const pics = (s: WalkthroughScreen, v: WalkthroughVersion) => walkthroughPages(s, v).map((p) => p.picture);
  assertEquals(pics('stocks', 'budget'), ['buy', 'claim', 'drop', 'budget']);
  assertEquals(pics('stocks', 'tiers-cat'), ['buy', 'claim', 'drop', 'tiersCat']);
  assertEquals(pics('draft', 'equal'), ['equal', 'clock']);
  assertEquals(pics('matchup', 'all'), ['week', 'match']);
  assertEquals(pics('portfolio', 'equal'), ['saleEqual', 'sell']);
});

Deno.test("Portfolio page 2 (\"Sell any time the market's open.\") shows the SELL mark, never the buy picture (Giorgio picked B, 2026-12-05)", () => {
  // The picture under a sell line is the buy row with the red "−": the same mark Portfolio page 1 and the Stocks drop page use.
  for (const v of ['budget', 'tiers', 'equal'] as const) {
    const page2 = walkthroughPages('portfolio', v)[1];
    assertEquals(page2.lines, [SELL_OPEN]);
    assertEquals(page2.picture, 'sell', `${v}: page 2's picture is the sell mark`);
    assertFalse(page2.picture === 'buy', `${v}: a "+" under a sell line`);
  }
  // And the drawing: 'sell' is the buy LIST (same stocks and prices) led by the minus, never the plus; 'buy' stays the plus.
  const visuals = code(SOURCES['components/game/WalkthroughVisuals.tsx']);
  const draw = (pic: string) => visuals.match(new RegExp(`case '${pic}':\\s*return <>\\{(list\\([a-z]+\\))\\}</>;`))?.[1] ?? '';
  assertEquals(draw('sell'), 'list(minus)');
  assertEquals(draw('buy'), 'list(plus)');
  // Nothing else on the Portfolio page changes: still no words of its own and no spoken description.
  assertEquals(NEW_LINES.sellOpen, SELL_OPEN);
});

Deno.test('VoiceOver: the four format pictures REUSE Create league\'s own picture and its approved description; the other ten are hidden', () => {
  // The Planner\'s condition and the Design Lead\'s picture-by-picture pass (2026-12-01): a VoiceOver user learns what a sighted one does.
  assertEquals({ ...PICTURE_INFO }, { budget: 'cap', tiers: 'tiers', tiersCat: 'tiers', equal: 'equal', match: 'matchup' });
  const all: WalkthroughPicture[] = ['buy', 'sell', 'claim', 'drop', 'dropEqual', 'budget', 'tiers', 'tiersCat', 'equal', 'clock', 'week', 'match', 'saleBudget', 'saleTiers', 'saleEqual'];
  const reused = all.filter((p) => pictureInfo(p) !== null).sort();
  const hidden = all.filter((p) => pictureInfo(p) === null).sort();
  assertEquals(reused, ['budget', 'equal', 'match', 'tiers', 'tiersCat']);
  assertEquals(hidden, ['buy', 'claim', 'clock', 'drop', 'dropEqual', 'saleBudget', 'saleEqual', 'saleTiers', 'sell', 'week']);
  // The description is the approved VO_* line of that popup, by reference: zero new spoken copy.
  assertEquals(INFO_POPUPS[PICTURE_INFO.budget].voice, 'Example: one share each of F, NVDA, MSFT and COST costs $1,628.10, under a $2,500 cap.');
  assertEquals(INFO_POPUPS[PICTURE_INFO.tiers].voice, 'Example: slot 1 takes stocks under $50, like F. Slot 2, $50 to $300, like NVDA. Slot 3, $300 and up, like COST.');
  assertEquals(INFO_POPUPS[PICTURE_INFO.equal].voice, 'Example: $1,000 buys 89.29 shares of F, 5.36 of NVDA, or 1.09 of COST.');
  assertEquals(INFO_POPUPS[PICTURE_INFO.match].voice, 'Example: in week 3 you gain $24.10 and Marco R. loses $8.30, so you win the week. After the regular season, the top 4 play off.');
  // The popup reads that description for a reused picture, and hides every other picture.
  const popup = code(SOURCES['components/game/InfoPopup.tsx']);
  assert(popup.includes('accessibilityLabel={INFO_POPUPS[info].voice}') && popup.includes('<InfoPicture info={info} walkthrough snug={snug} />'), 'a format picture is the real one, with its approved words');
  assert(/accessibilityElementsHidden importantForAccessibility="no-hide-descendants"\s*>\s*<WalkthroughPictureView picture=\{picture as HiddenPicture\}/.test(popup), 'the rest are hidden');
  // No picture has a spoken description of its own in the new files.
  for (const path of ['lib/game/walkthroughs.ts', 'components/game/WalkthroughVisuals.tsx']) assertFalse(/accessibilityLabel/.test(code(SOURCES[path])), `${path} adds a spoken description`);
});

Deno.test('every picture drawn for the eye has a case (and the four format pictures are not drawn twice)', () => {
  const visuals = SOURCES['components/game/WalkthroughVisuals.tsx'];
  for (const pic of ['buy', 'sell', 'claim', 'drop', 'dropEqual', 'clock', 'week', 'saleBudget', 'saleTiers', 'saleEqual'] as const) assert(new RegExp(`case '${pic}'`).test(visuals), `no picture drawn for ${pic}`);
  for (const pic of Object.keys(PICTURE_INFO)) assertFalse(new RegExp(`case '${pic}'`).test(visuals), `${pic} is Create league's picture, not a second drawing`);
});

Deno.test('the claim picture has no numbers: every row leads with the claim\'s plus (Giorgio, "remove numbers")', () => {
  const visuals = code(SOURCES['components/game/WalkthroughVisuals.tsx']);
  const claim = visuals.slice(visuals.indexOf("case 'claim':"), visuals.indexOf("case 'drop':"));
  assert(/CLAIM_SYMBOLS\.map\(\(sym\) => \(\s*<Row key=\{sym\} lead=\{claimPlus\}/.test(claim), 'one row shape for all three claims');
  assertFalse(/num\(/.test(claim), 'no 1 or 2 in the claim picture');
});

Deno.test('Equal stakes, never "per-slot": not in the new files\' code or comments, nor in a line', () => {
  for (const path of ['lib/game/walkthroughs.ts', 'lib/game/useWalkthrough.ts', 'lib/shell/shellBarLayout.ts', 'components/game/WalkthroughVisuals.tsx']) {
    assertFalse(/per[- ]slot/i.test(SOURCES[path]), `${path} says per-slot`);
  }
  assertEquals(WALKTHROUGH_TITLE, { stocks: 'Stocks', draft: 'Draft', matchup: 'Matchup', portfolio: 'Portfolio' });
});

// ── Shown once, per format ────────────────────────────────────────────────────────────────────

Deno.test('the stored flag is per screen and per FORMAT (never per league), one key each', () => {
  assertEquals(walkthroughKey('stocks', 'budget'), 'sp.wt.stocks.budget.v1');
  assertEquals(walkthroughKey('stocks', 'tiers-cat'), 'sp.wt.stocks.tiers-cat.v1');
  assertEquals(walkthroughKey('draft', 'equal'), 'sp.wt.draft.equal.v1');
  assertEquals(walkthroughKey('matchup', 'all'), 'sp.wt.matchup.all.v1');
  assertEquals(walkthroughKey('portfolio', 'tiers'), 'sp.wt.portfolio.tiers.v1');
  const keys = new Set<string>();
  for (const screen of SCREENS) for (const v of ['budget', 'tiers', 'tiers-cat', 'equal', 'all'] as const) if (walkthroughPages(screen, v).length) keys.add(walkthroughKey(screen, v));
  // 3 screens x 4 or 3 versions + matchup: stocks 4, draft 4, portfolio 3, matchup 1.
  assertEquals(keys.size, 12);
  // A second league with the same format and a first one with another format: the key does not carry the league.
  assertEquals(walkthroughKey('stocks', 'budget'), walkthroughKey('stocks', 'budget'));
  assertNotEquals(walkthroughKey('stocks', 'budget'), walkthroughKey('stocks', 'tiers'));
});

// ── The gate: open, wait, never ───────────────────────────────────────────────────────────────

const READY: WalkthroughGateInput = { stored: null, version: 'budget', loaded: true, focused: true, busy: false, myTurn: false };

Deno.test('gate: opens only when never seen, version known, loaded, focused, not busy and not your turn', () => {
  assertEquals(walkthroughGate(READY), 'open');
  assertEquals(walkthroughGate({ ...READY, loaded: false }), 'wait', 'never over a spinner');
  assertEquals(walkthroughGate({ ...READY, focused: false }), 'wait', 'a tab that is not on screen');
  assertEquals(walkthroughGate({ ...READY, busy: true }), 'wait', 'never over an action in progress');
  assertEquals(walkthroughGate({ ...READY, myTurn: true }), 'wait', 'never on your own turn in the draft room');
  assertEquals(walkthroughGate({ ...READY, version: null }), 'wait', 'the picker was not sure');
});

Deno.test('gate: seen is never, and a failed read is never (not a repeat); an unread flag waits', () => {
  assertEquals(walkthroughGate({ ...READY, stored: '1' }), 'never');
  assertEquals(walkthroughGate({ ...READY, stored: 'error' }), 'never');
  assertEquals(walkthroughGate({ ...READY, stored: undefined }), 'wait', 'a read in flight never flashes it');
  // Seen wins over everything else: even with every other input clear.
  assertEquals(walkthroughGate({ ...READY, stored: 'error', loaded: false, busy: true }), 'never');
});

Deno.test('gate: over EVERY input combination it opens only for (never seen AND all clear), and nothing else opens', () => {
  const storeds = [undefined, null, '1', 'error', '0', ''] as const;
  const versions: (WalkthroughVersion | null)[] = [null, 'tiers'];
  const bools = [true, false];
  let opened = 0;
  for (const stored of storeds) for (const version of versions) for (const loaded of bools) for (const focused of bools) for (const busy of bools) for (const myTurn of bools) {
    const r = walkthroughGate({ stored: stored as never, version, loaded, focused, busy, myTurn });
    const shouldOpen = stored === null && version !== null && loaded && focused && !busy && !myTurn;
    assertEquals(r === 'open', shouldOpen, JSON.stringify({ stored, version, loaded, focused, busy, myTurn }));
    if (r === 'never') assert(stored === '1' || stored === 'error');
    if (shouldOpen) opened++;
  }
  assertEquals(opened, 1);
});

Deno.test('the draft room waits until your pick is in: your turn blocks, and it opens on the first clear render after', () => {
  const onYourTurn = walkthroughGate({ ...READY, myTurn: true });
  const afterYourPick = walkthroughGate({ ...READY, myTurn: false });
  assertEquals([onYourTurn, afterYourPick], ['wait', 'open']);
});

// ── The hook and the screens ──────────────────────────────────────────────────────────────────

Deno.test('hook: marks seen the moment it opens (by itself or by the "i"), reads once, and a failed read stores "error"', () => {
  const src = code(SOURCES['lib/game/useWalkthrough.ts']);
  assert(src.indexOf('markSeen(key);') > -1 && src.indexOf('markSeen(key);') < src.indexOf('openWalkthrough(screen, version);'), 'marked seen before it opens');
  assert(/if \(plan\.marksSeen\) markSeen\(walkthroughKey\(screen, plan\.version\)\);\s*openWalkthrough\(screen, plan\.version\);/.test(src), 'the "i" marks it seen too, when it rests on a fresh answer');
  assert(src.includes("AsyncStorage.getItem(key)") && src.includes(".catch(() => values.set(key, settleStored(values.get(key), 'error')))"), 'a failed read stores "error"');
  assert(src.includes("AsyncStorage.setItem(key, '1')"), 'persisted: a relaunch reads the flag');
  assert(src.includes('if (values.has(key)) return;'), 'read once per key');
  assert(src.includes('useIsFocused()') && src.includes('busy: busy || visible'), 'tab focus and the popup already being up both hold it back');
  assert(src.includes("{ data, error }") && src.includes('!error'), 'the slot read checks its resolved { error } (a Postgres error does not throw)');
});

// Copilot's first review of #667 (2026-12-05), findings 2, 3 and 4.

Deno.test('a "seen" made before the first read answers is final: a late null or error never undoes it (the popup would open again)', () => {
  for (const answer of [null, 'error', '1'] as TipStored[]) assertEquals(settleStored('1', answer), '1', `answer ${answer}`);
  // Nothing marked yet: the phone's answer stands, exactly as it was.
  for (const answer of [null, 'error', '1'] as TipStored[]) assertEquals(settleStored(undefined, answer), answer, `answer ${answer}`);
  const src = code(SOURCES['lib/game/useWalkthrough.ts']);
  assert(src.includes('.then((v) => values.set(key, settleStored(values.get(key), v)))'), 'the read\'s success handler settles through settleStored');
  assert(src.includes(".catch(() => values.set(key, settleStored(values.get(key), 'error')))"), 'and so does its failure handler');
});

Deno.test('the slot read runs only while the screen is on screen, and is dropped on leaving so it is asked again on return', () => {
  assertEquals(slotReadWanted(true, true), true);
  assertEquals(slotReadWanted(true, false), false, 'League settings is open over it: no read');
  assertEquals(slotReadWanted(false, true), false, 'not a tier league\'s Stocks or draft room');
  assertEquals(slotReadWanted(false, false), false);
  const src = code(SOURCES['lib/game/useWalkthrough.ts']);
  const hook = src.slice(src.indexOf('function useHasCategorySlots'), src.indexOf('export interface WalkthroughGates'));
  assert(hook.includes('slotReadWanted(enabled, focused)') && hook.includes('}, [leagueId, wanted]);'), 'the effect re-runs whenever the read becomes wanted or unwanted');
  assert(/return \(\) => \{\s*live = false;\s*setRead\(\(r\) => \(r \? \{ \.\.\.r, fresh: false \} : r\)\);\s*\};/.test(hook), 'leaving makes the answer stale (kept for the "i", no longer fresh for the automatic open)');
  assert(src.indexOf('const focused = useIsFocused();') < src.indexOf('useHasCategorySlots(activeLeague'), 'focus is known before the read is asked for');
  assert(src.includes('useHasCategorySlots(activeLeague?.id ?? null, needsSlotRead(screen, stakeMode), focused)'));
});

Deno.test('the "i" never blinks (Design Lead, option 3): held before the first answer, the last answer after it, the fresh one when it comes', () => {
  for (const screen of ['stocks', 'draft'] as const) {
    // 1. First read pending: the place is held (reserved), never an "i", never nothing.
    assertEquals(infoPlan(screen, 'price_tiers', null, null), { kind: 'reserved' }, `${screen}: first read pending`);
    // 2 + 3. Answered once: it shows on every return, whether the re-read is out (fresh null) or answered; and follows the answer.
    assertEquals(infoPlan(screen, 'price_tiers', true, null), { kind: 'open', version: 'tiers-cat', marksSeen: false }, `${screen}: re-read pending, last answer true`);
    assertEquals(infoPlan(screen, 'price_tiers', false, null), { kind: 'open', version: 'tiers', marksSeen: false }, `${screen}: re-read pending, last answer false`);
    assertEquals(infoPlan(screen, 'price_tiers', false, false), { kind: 'open', version: 'tiers', marksSeen: true });
    assertEquals(infoPlan(screen, 'price_tiers', true, true), { kind: 'open', version: 'tiers-cat', marksSeen: true });
  }
  // The "i" never goes from open back to reserved or none for any answer pair that has an answer in it (no blink).
  for (const shown of [true, false]) for (const fresh of [true, false, null]) {
    assertEquals(infoPlan('stocks', 'price_tiers', shown, fresh).kind, 'open', `shown ${shown}, fresh ${fresh}`);
  }
});

Deno.test('a tap on a stale answer opens the last known version but marks nothing seen; only a fresh answer marks it', () => {
  for (const screen of ['stocks', 'draft'] as const) {
    for (const shown of [true, false]) {
      const stale = infoPlan(screen, 'price_tiers', shown, null);
      assertEquals(stale.kind === 'open' && stale.marksSeen, false, `${screen} stale ${shown}`);
      const fresh = infoPlan(screen, 'price_tiers', shown, shown);
      assertEquals(fresh.kind === 'open' && fresh.marksSeen, true, `${screen} fresh ${shown}`);
    }
  }
  // An answer that differs from the one shown (the slots changed): what the tap opens rests on the stale one, so nothing is marked.
  const changed = infoPlan('stocks', 'price_tiers', true, false);
  assertEquals(changed.kind === 'open' && changed.marksSeen, false);
});

Deno.test('every other format and screen is unchanged: the "i" is there at once, nothing is held, unknown formats have none', () => {
  for (const screen of SCREENS) {
    for (const mode of ['budget_cap', 'fixed_notional'] as const) {
      const plan = infoPlan(screen, mode, false, false);
      assertEquals(plan.kind, 'open', `${screen}/${mode}`);
      assertEquals(plan.kind === 'open' && plan.marksSeen, true, `${screen}/${mode}: always fresh (no read)`);
    }
    for (const stakeMode of [null, undefined, 'something_else']) {
      const plan = infoPlan(screen, stakeMode, null, null);
      assertEquals(plan.kind, screen === 'matchup' ? 'open' : 'none', `${screen}/${stakeMode}`);
    }
  }
  // Portfolio and Matchup need no slot read, even for a tier league: nothing is held there.
  assertEquals(infoPlan('portfolio', 'price_tiers', false, false), { kind: 'open', version: 'tiers', marksSeen: true });
  assertEquals(infoPlan('matchup', 'price_tiers', false, false), { kind: 'open', version: 'all', marksSeen: true });
});

Deno.test('the hook: the automatic open waits for a fresh answer, the "i" shows the last one, a failed re-read keeps it', () => {
  const src = code(SOURCES['lib/game/useWalkthrough.ts']);
  // 5. The gate's version comes from the FRESH answer alone.
  assert(src.includes('pickWalkthroughVersion(screen, { stakeMode, hasCategorySlots: slots.fresh })'), 'the automatic open: fresh answer only');
  assertFalse(/pickWalkthroughVersion\(screen, \{ stakeMode, hasCategorySlots: slots\.shown/.test(src), 'never from the stale one');
  // The button: the last answer, and only a fresh one marks seen.
  assert(src.includes('infoPlan(screen, stakeMode, slots.shown, slots.fresh)'));
  assert(src.includes('if (plan.marksSeen) markSeen('), 'a stale tap marks nothing');
  // The answer is kept across leaving and a failed re-read (only `fresh` goes false); an answer from another league is ignored.
  assert(src.includes('return { fresh: mine && mine.fresh ? mine.has : null, shown: mine ? mine.has : null };'));
  assert(src.includes('if (!enabled) return { fresh: false, shown: false };'));
  assert(src.includes('const mine = read && read.leagueId === leagueId ? read : null;'));
  assert(src.includes("fresh: true });"), 'an answer is fresh');
  // The held place carries no handler and no label (nothing to tap or to speak).
  assert(src.includes('{ reserved: true as const }'));
});

Deno.test('the held "i" place is the "i"\'s own box, invisible, not tappable, and silent to VoiceOver, so the pill never moves', () => {
  const src = code(SOURCES['components/shell/ShellHeader.tsx']);
  const held = src.slice(src.indexOf("{info && 'reserved' in info ? ("), src.indexOf(') : info ? ('));
  assert(held.includes('style={[styles.info, styles.reserved]}'), 'the same box as the "i" (width and height)');
  assert(held.includes('pointerEvents="none"'), 'not tappable');
  assert(held.includes('accessibilityElementsHidden') && held.includes('importantForAccessibility="no-hide-descendants"'), 'silent to VoiceOver');
  assertFalse(/onPress|accessibilityLabel|accessibilityRole/.test(held), 'no handler, no label, no role');
  assert(/reserved:\s*\{\s*opacity:\s*0,?\s*\}/.test(src), 'opacity 0');
  // It sits in the trailing cluster, in the "i"'s own place, before the mark.
  assert(src.indexOf("'reserved' in info") < src.indexOf('accessibilityLabel="Profile"'));
  assert(src.indexOf("'reserved' in info") > src.indexOf('<View style={styles.trailing}>'));
});

// Copilot's second review of #667 (2026-12-05), findings 1 and 2.

Deno.test('the gates at the moment of opening: a turn or a busy screen in EITHER source holds it back; loaded needs both', () => {
  const rendered = { loaded: true, busy: false, myTurn: false };
  // Nothing reported: exactly what was rendered.
  assertEquals(effectiveGates(rendered), rendered);
  assertEquals(effectiveGates(rendered, null), rendered);
  assertEquals(effectiveGates(rendered, {}), rendered);
  // A report newer than the render can only hold it back.
  assertEquals(effectiveGates(rendered, { myTurn: true }).myTurn, true);
  assertEquals(effectiveGates(rendered, { busy: true }).busy, true);
  assertEquals(effectiveGates(rendered, { loaded: false }).loaded, false);
  assertEquals(effectiveGates({ ...rendered, myTurn: true }, { myTurn: false }).myTurn, true, 'a rendered turn is never cleared by a report: the render catches up');
  assertEquals(effectiveGates({ ...rendered, busy: true }, { busy: false }).busy, true);
  assertEquals(effectiveGates({ ...rendered, loaded: false }, { loaded: true }).loaded, false);
  // The race, in the order the hook lives it: the render says open; the room then reports your turn; the decision says wait.
  const staleRender: WalkthroughGateInput = { stored: null, version: 'tiers', loaded: true, focused: true, busy: false, myTurn: false };
  assertEquals(walkthroughGate(staleRender), 'open');
  const now = effectiveGates({ loaded: true, busy: false, myTurn: false }, { loaded: true, busy: false, myTurn: true });
  assertEquals(walkthroughGate({ ...staleRender, ...now }), 'wait', 'never on your own turn');
  // Same for the Matchup card: the render says open, the card then opens.
  const cardNow = effectiveGates({ loaded: true, busy: false, myTurn: false }, { busy: true });
  assertEquals(walkthroughGate({ ...staleRender, ...cardNow }), 'wait', 'never over the card');
  // Nothing in the way: it opens.
  assertEquals(walkthroughGate({ ...staleRender, ...effectiveGates({ loaded: true, busy: false, myTurn: false }, { busy: false, myTurn: false }) }), 'open');
});

Deno.test('the hook decides AGAIN when it opens, against the latest reported gates and the stored flag as it is now', () => {
  const src = code(SOURCES['lib/game/useWalkthrough.ts']);
  const effect = src.slice(src.indexOf('const reported = live?.current;'), src.indexOf('// The "i" (option 3'));
  assert(effect.includes('effectiveGates({ loaded, busy: busy || visible, myTurn }, live?.current)'), 'the latest the children reported');
  assert(effect.includes('walkthroughGate({ stored: values.get(key), version, loaded: now.loaded, focused, busy: now.busy, myTurn: now.myTurn }) !== \'open\'') , 'the flag as it is now, and the latest gates');
  assert(effect.includes("myTurn: now.myTurn }) !== 'open') return;"), 'the second decision returns unless it says open (nothing else in that condition)');
  assert(effect.indexOf("!== 'open') return;") > -1 && effect.indexOf("!== 'open') return;") < effect.indexOf('markSeen(key);'), 'marked seen only after the second decision says open');
  assert(effect.indexOf('markSeen(key);') < effect.indexOf('openWalkthrough(screen, version);'));
  // A new report is a new object, so a decision that said wait is asked again once the report that caused it has moved on.
  assert(effect.includes('live, reported]);'), 'asked again when the reports change');
  assert(src.includes('const live = useRef<Partial<WalkthroughGates>>(initial);'));
  assert(/const report = useCallback\(\(g: Partial<WalkthroughGates>\) => \{\s*live\.current = g;\s*setGates\(g\);\s*\}, \[\]\);/.test(src), 'a report reaches the decision at once and the render after it, from a stable function');
});

Deno.test('Matchup never opens it over the roster\'s player card (open or leaving) or the Sell stock sheet (MoneyHost\'s, as Stocks and Portfolio read it)', () => {
  const tab = code(SOURCES['app/(tabs)/matchup.tsx']);
  assert(tab.includes("import { useStockSheet } from '@/components/money/MoneyHost';"));
  assert(tab.includes('const sheetOpen = useStockSheet().symbol !== null;'), 'the same app-wide sheet state as Stocks and Portfolio');
  assert(tab.includes('const card = useReportedGates({ busy: false });'));
  assert(tab.includes('const onCardBusy = useCallback((busy: boolean) => report({ busy }), [report]);'), 'a STABLE callback (a new one each render would loop through the roster\'s effect)');
  assertEquals((tab.match(/onCardBusy=\{onCardBusy\}/g) ?? []).length, 3, 'the body, and both rosters (your bye-week one and the matchup\'s)');
  const roster = code(SOURCES['components/game/MatchupRoster.tsx']);
  assert(roster.includes('const cardOpen = selected !== null || shown !== null;'), 'open, or still leaving');
  assert(roster.includes('onCardBusy?.(cardOpen);') && roster.includes('useEffect(() => () => onCardBusy?.(false), [onCardBusy]);'), 'reported on every change, and cleared when the roster goes');
  // The card hands over to the Sell sheet in ONE handler, so the sheet's state takes over with no gap in between.
  assert(/onClosed=\{\(\) => \{\s*setShown\(null\);[\s\S]*?stockSheet\.open\(sell\.symbol/.test(roster));
});

Deno.test('the "i" is on Stocks, Matchup, Portfolio and the draft room ONLY; Home and the League tab have none', () => {
  const withInfo = Object.entries(SOURCES)
    .filter(([path, text]) => /<ShellHeader\b[^>]*\binfo=/.test(code(text)) && !path.startsWith('tests-deno'))
    .map(([path]) => path)
    .sort();
  assertEquals(withInfo, ['app/(tabs)/league.tsx', 'app/(tabs)/matchup.tsx', 'components/money/PortfolioScreen.tsx', 'components/stocks/StocksScreen.tsx']);

  // League: the "i" is in the DRAFT ROOM and the PRE-DRAFT LOBBY only (the Planner, 2026-12-01); the standings, the empty state and the
  // renewed pre-draft handover have none.
  const league = code(SOURCES['app/(tabs)/league.tsx']);
  const room = league.slice(league.indexOf('function LeagueDraftRoom'), league.indexOf('function LeagueLobby'));
  const lobby = league.slice(league.indexOf('function LeagueLobby'), league.indexOf('const styles = StyleSheet.create'));
  assertEquals((room.match(/<ShellHeader\b[^>]*\binfo=/g) ?? []).length, 1);
  assertEquals((lobby.match(/<ShellHeader\b[^>]*\binfo=/g) ?? []).length, 1, 'the lobby has the "i" too');
  assertEquals((league.match(/<ShellHeader\b[^>]*\binfo=/g) ?? []).length, 2, 'no other League header (no draft, the standings, the empty state) carries one');
  assertEquals((league.match(/<ShellHeader\b/g) ?? []).length > 2, true, 'the other League headers exist and have none');

  // Home: none.
  assertFalse(/<ShellHeader\b[^>]*\binfo=/.test(code(SOURCES['app/(tabs)/index.tsx'])));
  // Matchup: none for a league without weeks (nothing to explain).
  assert(code(SOURCES['app/(tabs)/matchup.tsx']).includes('info={blank ? undefined : walkthrough.info}'));
});

Deno.test('each screen mounts its walkthrough once, waits for what it shows, and renders the popup', () => {
  const stocks = code(SOURCES['components/stocks/StocksScreen.tsx']);
  assert(stocks.includes("useWalkthrough('stocks', { loaded: list.state.status === 'ready', busy: sheetOpen })"), 'Stocks: once the list is ready, never over a stock sheet (a buy or claim)');
  assert(stocks.includes('{walkthrough.popup}'));
  const portfolio = code(SOURCES['components/money/PortfolioScreen.tsx']);
  assert(/useWalkthrough\('portfolio', \{ loaded: data\.status === 'ready' && !!data\.view && !finished, busy: selected !== null \|\| shown !== null \|\| stockSheet\.symbol !== null \}\)/.test(portfolio), 'Portfolio: holdings loaded, never over a card or a sale');
  assert(portfolio.includes('{walkthrough.popup}'));
  const matchup = code(SOURCES['app/(tabs)/matchup.tsx']);
  assert(matchup.includes("useWalkthrough('matchup', { loaded: m.status === 'ready' && !blank, busy: sheetOpen || card.gates.busy === true }, card.live, weekLine)"), 'Matchup: once the scores have loaded, never over a card or a sale');
  assert(matchup.includes('{walkthrough.popup}'));
});

Deno.test('the draft room: the host owns the walkthrough, the room reports loaded / your turn / a pick being made', () => {
  const league = code(SOURCES['app/(tabs)/league.tsx']);
  const host = league.slice(league.indexOf('function LeagueDraftRoom'), league.indexOf('function LeagueLobby'));
  assert(host.includes("useWalkthrough('draft', gates, live)") && host.includes('onWalkthroughGates={report}') && host.includes('{walkthrough.popup}'));
  assert(host.includes('const { gates, live, report } = useReportedGates({ loaded: false });'), 'the room\'s reports reach the decision at once (live) and the render (gates)');
  const room = code(SOURCES['components/game/DraftRoom.tsx']);
  assert(room.includes("room.status === 'ready' && !draftDone"), 'loaded');
  assert(room.includes('onWalkthroughGates?.({ loaded: walkthroughLoaded, busy: walkthroughBusy, myTurn: isMyTurn })'), 'your own turn is reported');
  assert(room.includes('pending || selected !== null'), 'a pick being made (sent, or chosen and not yet sent) is busy');
});

Deno.test('the two tips are folded in: no line on Home or in the draft room, and the old store is gone', () => {
  assertFalse(code(SOURCES['components/home/PreDraftCard.tsx']).includes('FirstTimeTip'));
  assertFalse(code(SOURCES['components/game/DraftRoom.tsx']).includes('FirstTimeTip'));
  assertEquals(SOURCES['components/shell/FirstTimeTip.tsx'], undefined, 'no caller left: removed');
  assertEquals(SOURCES['lib/shell/firstTimeTip.ts'], undefined, 'no caller left: removed');
});

// ── The popup: N pages, and the card fits its content ─────────────────────────────────────────

Deno.test('popup: the page control takes any page count ("Page 3 of 4"), and the default stays two', () => {
  assertEquals(pageLabel(3, 4), 'Page 3 of 4');
  assertEquals(pageLabel(1), 'Page 1 of 2');
  assertEquals(turnPage(4, 1, 4), 4, 'held at the end');
  assertEquals(turnPage(1, -1, 4), 1, 'held at the start');
  assertEquals(turnPage(2, 1, 4), 3);
  assertEquals(offsetForPage(4, 300, 4), 900);
  assertEquals(offsetForPage(9, 300, 4), 900, 'clamped to the last page');
  assertEquals(pageAtOffset(600, 300, 4), 3);
  assertEquals(pageAtOffset(5000, 300, 4), 4);
});

Deno.test('popup fit: a SHORT page at the largest text size is its own height, never the full height (Giorgio: "super long")', () => {
  // A phone 874 tall at AX5: top inset ~59 + 8, bottom 34; the pager gets what is left after the dots.
  const available = 874 - 67 - 34 - 56;
  // A walkthrough page (one line and a short picture) and an existing 2-page popup's first page (name and line).
  for (const pageHeight of [220, 330, 420]) {
    const fit = popupFit({ pageHeight, available });
    assertEquals(fit, { height: pageHeight, scrolls: false });
    assert(fit.height! < available / 1.5, `a ${pageHeight} pt page does not fill ${available} pt`);
  }
});

Deno.test('popup fit: a page longer than the room is as tall as the room and scrolls; unmeasured and degenerate inputs are safe', () => {
  assertEquals(popupFit({ pageHeight: 900, available: 700 }), { height: 700, scrolls: true });
  assertEquals(popupFit({ pageHeight: 700, available: 700 }), { height: 700, scrolls: false });
  assertEquals(popupFit({ pageHeight: 700.5, available: 700 }), { height: 700.5, scrolls: false }, 'a rounding pixel is not worth a scroll');
  assertEquals(popupFit({ pageHeight: undefined, available: 700 }), { height: null, scrolls: false }, 'unmeasured: let it size itself');
  assertEquals(popupFit({ pageHeight: 0, available: 700 }), { height: null, scrolls: false });
  assertEquals(popupFit({ pageHeight: NaN, available: 700 }), { height: null, scrolls: false });
  assertEquals(popupFit({ pageHeight: 300, available: 0 }), { height: 300, scrolls: false }, 'no room known: never collapse the page');
});

Deno.test('popup: ONE card for every popup, with no pinned bottom and no filled pager at any text size', () => {
  const src = code(SOURCES['components/game/InfoPopup.tsx']);
  assertFalse(/\bbottom:\s*Math\.max/.test(src), 'the large-text branch no longer pins the card to the bottom');
  assertFalse(src.includes('pagerFill'), 'the pager never fills the card');
  assert(/maxHeight:\s*maxCard/.test(src), 'the card is capped to the room instead');
  assert(src.includes('const room = pageRoom({ maxCard, headerHeight, dotsRow });') && src.includes('popupFit({ pageHeight: heights[page - 1], available: room })'), 'the page gets the room left after the pinned header and the dots');
  // An option's popup and a walkthrough go through the SAME card, so one rule fits both.
  assertEquals((src.match(/function PopupCard/g) ?? []).length, 1);
  assert(src.includes("spec.kind === 'info'") && src.includes('walkthroughPages(spec.screen, spec.version, week?.text)'));
});

Deno.test('popup header: the room a page gets is what the pinned header and the dots leave, so header + page + dots never exceed the card', () => {
  // The numbers: an 874 pt phone at AX5 (card top 59 + 12, bottom 34), a 100 pt header (the title at its 1.6x cap), the 56 pt dots row.
  const maxCard = 874 - 71 - 34;
  assertEquals(pageRoom({ maxCard, headerHeight: 100, dotsRow: 56 }), maxCard - 156);
  assertEquals(pageRoom({ maxCard, headerHeight: 0, dotsRow: 56 }), maxCard - 56, 'unmeasured header (first frame): takes nothing off');
  assertEquals(pageRoom({ maxCard, headerHeight: NaN, dotsRow: 56 }), maxCard - 56);
  // The invariant, over every page height from a short line to a very long one: the card (header + pager + dots) fits its room.
  for (let pageHeight = 80; pageHeight <= 2400; pageHeight += 37) {
    const fit = popupFit({ pageHeight, available: pageRoom({ maxCard, headerHeight: 100, dotsRow: 56 }) });
    assert(100 + (fit.height ?? pageHeight) + 56 <= maxCard + 1, `a ${pageHeight} pt page pushes the dots off the card`);
  }
  // A page that fit without a header and no longer does with one is what scrolls, never what overflows.
  assertEquals(popupFit({ pageHeight: 700, available: pageRoom({ maxCard, headerHeight: 0, dotsRow: 56 }) }).scrolls, false);
  assertEquals(popupFit({ pageHeight: 700, available: pageRoom({ maxCard, headerHeight: 100, dotsRow: 56 }) }).scrolls, true);
});

Deno.test('popup header: the title is written once; where it is held above the pages it has no fill of its own, and the x is pinned', () => {
  const src = code(SOURCES['components/game/InfoPopup.tsx']);
  // ONE title, written before the pager (above the default size a walkthrough puts it atop each page: walkthrough-fill.test.ts).
  assertEquals((src.match(/variant="title"/g) ?? []).length, 1, 'the title is drawn once');
  const headerAt = src.indexOf('testID="info-header"');
  const pagerAt = src.indexOf('ref={pager}');
  const titleAt = src.indexOf('variant="title"');
  assert(headerAt > 0 && titleAt > 0 && pagerAt > titleAt, 'the title sits above the pager');
  assertFalse(/\{head\}/.test(src), 'no page repeats a title (the old per-page head is gone)');
  // The header has NO fill: the card is already the surface, the pager clips below the header, and an opaque fill on the header painted
  // over the card's 1 px hairline rim along the title row (DL re-gate on #667, Light and Dark). It is measured so the pager gets what it leaves.
  assert(/<View\s*style=\{\[styles\.header, fixedSquare && styles\.headerSquare\]\}\s*onLayout=\{\(e\) => setHeaderHeight\(Math\.ceil\(e\.nativeEvent\.layout\.height\)\)\}\s*testID="info-header"/.test(src), 'the header is styles.header (tightened on the square card), measured');
  const headerOpen = src.lastIndexOf('<View', headerAt);
  const headerTag = src.slice(headerOpen, src.indexOf('>', headerAt));
  assertFalse(/backgroundColor|colors\.surface|colors\.inset/.test(headerTag), 'no fill on the header: an opaque one hides the card\'s rim');
  assertFalse(/header: \{[^}]*backgroundColor/.test(src), 'nor in its style');
  // The x stays pinned in the corner (a sibling of the header, above it), so the title row is title + x at every size.
  assert(/close: \{\s*position: 'absolute',\s*top: space\[3\],\s*right: space\[4\],/.test(src));
  assert(/zIndex: 2/.test(src), 'the x is above the header');
  // Nothing moves at the sizes where nothing scrolls: the header carries the padding the page's content used to have above the
  // title AND the gap (space[5]) that used to follow it, as its bottom padding. The gap is on the HEADER, not the body: a scrolled page
  // clips at the header's bottom edge, so with the gap on the body the cut-off tops of the text touched the title at AX5 (DL re-gate, #667).
  assert(/header: \{\s*paddingTop: PAGE_PADDING,\s*paddingHorizontal: PAGE_PADDING,\s*paddingBottom: space\[5\],\s*\}/.test(src), 'the header has the page\'s old top and side padding and the title-to-text gap below the title');
  assert(/pageContent: \{\s*paddingHorizontal: PAGE_PADDING,\s*paddingBottom: space\[3\],\s*\}/.test(src), 'the body starts at its first line');
  const pageContentStyle = src.slice(src.indexOf('pageContent: {'), src.indexOf('pageStack: {'));
  assertFalse(/paddingTop|marginTop/.test(pageContentStyle), 'the gap is not on the body: put back there it would clip against the title');
  const headerStyle = src.slice(src.indexOf('header: {'), src.indexOf('pageContent: {'));
  assertEquals((headerStyle.match(/space\[5\]/g) ?? []).length, 1, 'the title-to-text gap is the old one (space[5]), moved once, not a new value');
  assert(/pageStack: \{\s*gap: space\[5\],\s*\}/.test(src), 'and the lines still gap by the same 20 pt');
});

Deno.test('scroll cue: a page flashes its scroll indicator exactly when it is longer than the card (and never before it is measured)', () => {
  const available = 700;
  assertEquals(arrivalCue({ pageHeight: 900, available }), { flash: true }, 'taller than the room: there is more below, so flash');
  assertEquals(arrivalCue({ pageHeight: 701, available }), { flash: false }, 'a rounding pixel is not a scroll, so no flash');
  assertEquals(arrivalCue({ pageHeight: 702, available }), { flash: true }, 'two pixels over is');
  assertEquals(arrivalCue({ pageHeight: 700, available }), { flash: false });
  assertEquals(arrivalCue({ pageHeight: 330, available }), { flash: false }, 'a page that fits (every page at Large) flashes nothing');
  assertEquals(arrivalCue({ pageHeight: undefined, available }), { flash: false }, 'unmeasured (the first frame): nothing yet, the flash comes with the measurement');
  assertEquals(arrivalCue({ pageHeight: 900, available: 0 }), { flash: false }, 'no room known: never a flash for a scroll that is not set up');
  // It is the SAME decision as "this page scrolls", so the flash can never disagree with scrollEnabled.
  for (const pageHeight of [100, 699, 700, 701, 702, 1500]) {
    assertEquals(arrivalCue({ pageHeight, available }).flash, popupFit({ pageHeight, available }).scrolls);
  }
});

Deno.test('scroll cue: the flash waits for the arrival (past the card fade and the page slide) but stays part of it', () => {
  // The card fades in (Modal "fade") and a page slides in over a few hundred ms; a flash before the page has its bound shows nothing.
  assert(FLASH_DELAY_MS >= 300, 'long enough that the scroll view has its final frame, or the flash shows nothing');
  assert(FLASH_DELAY_MS <= 700, 'short enough to read as part of the arrival, not as something that happened later');
  assert(Number.isInteger(FLASH_DELAY_MS));
});

Deno.test('scroll cue: every page but the one showing goes back to its top as a turn begins', () => {
  assertEquals(pagesToRewind(1, 2), [2]);
  assertEquals(pagesToRewind(2, 2), [1]);
  assertEquals(pagesToRewind(2, 4), [1, 3, 4], "1-based, in order, never the page on screen");
  assertEquals(pagesToRewind(1, 1), [], 'a single page has nothing to put back');
  assertEquals(pagesToRewind(3, 0), []);
  assertEquals(pagesToRewind(2, NaN), [], 'a bad count is safe');
  assertFalse(pagesToRewind(2, 4).includes(2), 'the page showing keeps its place until the turn leaves it');
});

Deno.test('scroll cue: the popup flashes on open and on each page change, rewinds pages to their top, and keeps the indicator on', () => {
  const src = code(SOURCES['components/game/InfoPopup.tsx']);
  // The flash: an effect on the page AND on whether it scrolls (so it fires when a page appears, and again when the first layout
  // reports that it scrolls), calling the showing page's own scroll view.
  assert(/const cue = arrivalCue\(\{ pageHeight: heights\[page - 1\], available: room \}\);/.test(src), 'the cue comes from the page showing and the same room popupFit uses');
  // The flash is DELAYED (FLASH_DELAY_MS), never sent in the commit that gives the page its bound: a flash that early reaches the native
  // scroll view before it has anything to scroll and shows nothing (the first re-shoot recorded no flash on open). The timer is cleared
  // when the page or the cue changes, so a quick turn never flashes the wrong page.
  assert(
    /useEffect\(\(\) => \{\s*if \(!cue\.flash\) return undefined;\s*const t = setTimeout\(\(\) => bodies\.current\[page - 1\]\?\.flashScrollIndicators\(\), FLASH_DELAY_MS\);\s*return \(\) => clearTimeout\(t\);\s*\}, \[page, cue\.flash\]\);/.test(src),
    'flash the showing page after the arrival, on open and on each page change, and cancel it if the page changes first',
  );
  assertFalse(/\{\s*if \(cue\.flash\) bodies\.current\[page - 1\]\?\.flashScrollIndicators\(\);/.test(src), 'never flash in the same commit that sizes the page');
  // The indicator stays on for the page showing (a flash needs it), and only a scrolling page shows it.
  assert(src.includes('showsVerticalScrollIndicator={page === i + 1 && fit.scrolls}'), 'the vertical indicator stays on');
  // Each page is its own scroll view, reachable by index.
  assert(/ref=\{\(r\) => \{\s*bodies\.current\[i\] = r;\s*\}\}/.test(src), 'each page body registers its scroll view');
  // Rewind: a dot tap puts the page coming in at its top before it slides in; a swipe puts every other page at its top as the drag begins.
  assert(/const goTo = \(next: number\) => \{\s*[^}]*bodies\.current\[next - 1\]\?\.scrollTo\(\{ y: 0, animated: false \}\);\s*setPage\(next\);/.test(src), 'a dot tap: the page coming in starts at its top');
  assert(/for \(const n of pagesToRewind\(page, total\)\) bodies\.current\[n - 1\]\?\.scrollTo\(\{ y: 0, animated: false \}\);/.test(src), 'every page but the one showing goes back to its top');
  assert(src.includes('onScrollBeginDrag={rewindOthers}'), 'a swipe: as the drag begins');
  // Native signal only: no new design, no new words.
  assertFalse(/accessibilityLabel=.*scroll|Scroll for more|scroll down/i.test(src), 'no scroll hint of our own');
});

Deno.test('the lobby mounts the SAME draft walkthrough as the live room: one key, waits for the lobby to load, renders the popup', () => {
  const league = code(SOURCES['app/(tabs)/league.tsx']);
  const lobby = league.slice(league.indexOf('function LeagueLobby'), league.indexOf('const styles = StyleSheet.create'));
  assert(lobby.includes("useWalkthrough('draft', { loaded: ds.status === 'ready' && !data.loading })"), 'screen "draft": the same store key as the room; never over a loading or failed lobby');
  assert(lobby.includes('info={walkthrough.info}') && lobby.includes('{walkthrough.popup}'));
  assertFalse(/myTurn/.test(lobby), 'there is no clock to wait out in the lobby');
});

// The store is one module-level map keyed by walkthroughKey(screen, version): the lobby and the live room are different components,
// but the same ('draft', version) key. This replays the memory the way the hook does (markSeen when it opens, gate on the stored value).
function replay(steps: { where: 'lobby' | 'live'; myTurn?: boolean; tap?: boolean }[], version: WalkthroughVersion = 'tiers'): string[] {
  const store = new Map<string, TipStored>([[walkthroughKey('draft', version), null]]);
  const key = walkthroughKey('draft', version);
  const log: string[] = [];
  for (const s of steps) {
    if (s.tap) {
      store.set(key, '1'); // the "i": marks seen and opens, in either place
      log.push(`${s.where}:i`);
      continue;
    }
    const g = walkthroughGate({ stored: store.get(key), version, loaded: true, focused: true, busy: false, myTurn: s.myTurn ?? false });
    if (g === 'open') {
      store.set(key, '1');
      log.push(`${s.where}:open`);
    } else log.push(`${s.where}:${g}`);
  }
  return log;
}

Deno.test('the lobby first, then the live room: shown ONCE, in the lobby', () => {
  assertEquals(replay([{ where: 'lobby' }, { where: 'live' }]), ['lobby:open', 'live:never']);
});

Deno.test('straight into the live room: shown there once', () => {
  assertEquals(replay([{ where: 'live' }, { where: 'live' }]), ['live:open', 'live:never']);
});

Deno.test('the live room on your own turn waits; it opens when your pick is in, once', () => {
  assertEquals(replay([{ where: 'live', myTurn: true }, { where: 'live', myTurn: true }, { where: 'live' }, { where: 'live' }]), ['live:wait', 'live:wait', 'live:open', 'live:never']);
});

Deno.test('the "i" reopens it in both places, after it was seen', () => {
  assertEquals(replay([{ where: 'lobby' }, { where: 'lobby', tap: true }, { where: 'live' }, { where: 'live', tap: true }]), ['lobby:open', 'lobby:i', 'live:never', 'live:i']);
});

Deno.test('a second format is its own memory: a tier lobby seen does not silence a budget lobby', () => {
  assertEquals(replay([{ where: 'lobby' }], 'tiers'), ['lobby:open']);
  assertEquals(replay([{ where: 'lobby' }], 'budget'), ['lobby:open']);
});

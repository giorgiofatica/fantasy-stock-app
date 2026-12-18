// Stockpile key-screens board — two calls from Giorgio's build 18 notes (2026-12-11, 4:38/4:39 PM London, his phone at
// the default size). His words, verbatim:
//   1. "the numbers in the weekly results need to be resized. this should be an audit for all boxes or cards like this. if
//      the number is big like one that is 5 digits and then a +/-, the number is too close to the border and is weird. there
//      should be a set formatting rule for the app about how much distance there is between a number or text inside of a
//      card/box and the border."
//   2. "for the matchup tab, i dont like that fact that my username is along side the badge and the opponents is below. it
//      looks weird that the score and name can be on different lines"
//
// #call-number-fit (note 1): DECIDED 2026-12-11, his whole reply: "B". He named no other gap, so the 8 pt stands.
// BUILD:
// - The gap: nothing inside a box (card, tile, row, pill, chip, a scoreboard half) comes closer than 8 pt to the box's
//   edge, measured from the LETTERS to the border (glyph to border, from pixels), on every side. Cards keep their 16 pt.
// - One size per group: amounts side by side in like boxes are drawn at ONE size, the size the widest of them needs (the
//   season tiles; a game's two totals, on Matchup, All matchups and Home's This week; a column of rows).
// - Money is one line, never wraps and is never cut with "…". The ladder for an amount that does not fit (B):
//   1. its own size; 2. smaller, down to 80% of its size (never below 11 pt); 3. still too wide: drop the cents, rounded
//   to the dollar (formatMoney: a whole-dollar form, "−$12,793", "+$1,128"), and fit again (steps 1-2). The box never
//   grows. VoiceOver and the week's own screen keep the full
//   amount with cents. (A, "keep the cents, tiles widen", was not picked.)
// - Rule 2, cents ALL or NONE in a group (his "yes", 2026-12-11): if one amount in a group drops its cents, the whole
//   group does: a row of season tiles reads "−$12,793 · −$1,128 · +$59", never "−$12,793" beside "+$59.42". The
//   Planner recorded it as ruled for the row of season tiles; "every group of like boxes" (a game's two totals, a column
//   of rows) is the reading this note builds to. The group is fitted as one: one size, one cents/no-cents choice.
//   Gate ruling (DL, 2026-12-11, build 42099c7f): a COLUMN is the group, not a row. All matchups' cards in a week are one
//   group (every total on the list); Matchup's stock rows are two groups (your column, their column). A list where the
//   first card drops its cents and the next keep them is the mix rule 2 rules out.
//   Nested groups (DL, 2026-12-11): when a group holds pairs (All matchups' list holds each game's two totals), a near tie
//   in ANY pair keeps the cents for the WHOLE group, which then shrinks together toward 11 pt (then the 8 -> 4 pt gap).
//   No pair is exempted: one close game changes every card, by design, so the list never mixes. Gate still: All
//   matchups at AX5 with one near-tie game among 5-digit totals.
// - Pills and badges ("+3", the claims count): the 8 pt holds on the left and right; top and bottom are the text's own
//   line height (an 8 pt top and bottom would make an 18 pt badge 30 pt tall).
// - Rule 1, a near tie keeps its cents (the Planner's reading, his to overrule): a game's two totals never read as a tie
//   they aren't. If dropping the cents would make the two rounded totals equal while the amounts differ (−$12,128.10 vs
//   −$12,128.40), the pair keeps its cents, both of them, and step 2 continues below 80%, down to 11 pt.
// - The last step (derived, DL 2026-12-11): if a near-tie pair still does not fit at 11 pt with its cents, the box's
//   inner gap gives way, 8 pt down to 4 pt; the amount is still never cut and never wraps. Measured: at 11 pt
//   "−$123,456.78" is 75.5 pt and the narrowest game box (the scoreboard beside its crest, #call-score-sides-c) gives
//   109 pt, so it cannot fire below a million dollars there; All matchups' compact rows are the one box to measure at build.
//   Checked on the archived board's two near-tie phones (This week at AX5) and the B tile still (no mixing).
// - The season tile: 54 -> 72 pt wide (x the existing tileScale at larger text), paddingHorizontal 8 (was 2). At 72 the
//   week's amount fits at 12 pt with its cents up to "−$793.32"; "−$12,793.32" becomes "−$12,793".
// - Where it lands (the audit, main @ 8bdddd5b; file:line = the cause):
//   1. Home > Your season tiles: components/home/YourSeason.tsx:223 paddingHorizontal 2; :125-133 the score fits alone
//      (SCORE_MIN_FONT_SCALE 0.7, lib/home/yourSeason.ts:182); TILE_WIDTH 54 at lib/home/yourSeason.ts:164.
//   2. Matchup > My matchup scoreboard: components/sp/gn/Scoreboard.tsx:226-228, each total fits alone (min 0.6) and is
//      cut above about 1.05x text size; the two totals take one size.
//   3. League > All matchups (and the recap's games): the same component at size compact (SeasonRecap.tsx:80-100).
//   4. Home > This week: components/home/ThisWeekCard.tsx:192-194, 213-215 via components/sp/game/ScoreDigits.tsx:146-166
//      (each character fits on its own, so the total is never fitted as a whole); one size for both totals.
//   5. Home > Standings rows and League > Standings: components/sp/gn/ManagerRow.tsx:139/155 (score.sm, numberOfLines 1,
//      no fit: cut at larger sizes).
//   6. League > Schedule rows: components/game/ScheduleList.tsx:105-106; League > Bracket: components/game/BracketView.tsx:96
//      (no fit).
//   7. Matchup > the stock rows: components/sp/gn/RosterRow.tsx:149/151 (fits); the percent line :156 has no fit.
//   8. Player card figures: components/sp/gn/PlayerCard.tsx:216 (fits), its small line :217 (no fit); the stock sheet's
//      figures: components/money/StockSheetBody.tsx:855 (wraps today; becomes one line, fitted).
//   9. Portfolio rows and the cash-from-sales line: components/money/HoldingRow.tsx:73 (measured fit), :75 (wraps);
//      components/money/PortfolioScreen.tsx:357 (no fit); Trade history: components/money/TradeHistoryScreen.tsx:74.
//   10. Season complete tiles: components/home/SeasonCompleteCard.tsx:220, 227 via <Money> (components/sp/Money.tsx:34-84,
//      no maxFontSizeMultiplier): give it the app's cap.
//   11. Stocks rows, claims, the sale picker (MoversList.tsx:170-178, WatchingList.tsx:194-197, SalePicker.tsx:93,
//      ClaimComposer.tsx:333): prices are 4 digits at most; check the 8 pt, no other change.
//   12. The league pill "+18" (components/shell/LeaguePill.tsx:72-77) and the claims badge
//      (components/sp/SegmentedControl.tsx:111-114, a fixed 18 pt height): counts, not money; check the 8 pt and let the
//      badge's height grow with the text.
// - The common cause: components/sp/Text.tsx:38,69 forces numberOfLines 1 on money / score variants but does not add
//   shrink-to-fit, so a bare score Text is cut instead of shrunk; and <Money> has no size cap. Fix it there once.
// - Also: lib/weekStatus.ts:191 formatSignedCurrency uses an ASCII hyphen and toLocaleString (used by lib/home/homeCopy.ts
//   and lib/game/lineupLedger.ts); move it onto formatMoney's U+2212 minus while in there.
// - Gate: each surface with a 5-digit signed amount at L, XXXL and AX5; the gap measured glyph to border from pixels.
//
// #call-score-sides-c (note 2, second round): he answered A/B with neither, sending ESPN's Matchup screen: "this is espn
//   look, lets emulate this. badge and score then the longer username below". Drawn: each half row 1 = crest 32 + total
//   (yours crest then total; theirs total then crest), row 2 = the username across the half on its outer edge; padding 12;
//   totals start at score.lg 28 and follow #call-number-fit B (room 109 pt at 402 wide: $1,000+ shows whole dollars).
//   The name shrinks to fit its row down to 11 pt and only then splits into two even lines at the middle letter (wide 20-capital names); never "…".
//   DECIDED 2026-12-11 (the layout yes) with two CUTS, his words: "almost, i dont like the "ordered by wednesday closed" or
//   "blank leads by X amount". once again these are instances of trying to overexplain and adding in these small exttra
//   sentences everywhere. no more of that". BUILD: remove "Ordered by Wednesday's close" and "{name} leads by $X" from
//   under the Matchup scoreboard (and their spacing). The near-tie rule (#call-number-fit rule 1) is unchanged: with no
//   lead line, it simply keeps both scores' cents. ESPN's grey manager/record line is NOT added. Home's This week: the same
//   layout (crest 24 + total, then "You" / the opponent's name; "vs" goes) is a separate yes/no; its name follows the
//   same rule (shrink to 11 pt, then two even lines, never "…"). Lists (Standings, stock names) keep today's "…".
//
// #call-score-sides (note 2): the Matchup scoreboard's two halves always share one structure.
//   A, crest above the name on both sides, the total under it (today's "stacked" side, made the only layout).
//   B, crest beside the name on both sides; a name that will not fit shrinks to 75%, then is cut with "…".
//
// Every amount here is fitted by measuring Archivo in the page (fit() below), not by eye.
(function () {
  const { useEffect, useState } = React;
  const { Icon, ICON } = window.KSKit;
  const { Fit } = window.KSGN;
  const Th = ({ t, children }) => <div className={`dr dir-a${t === 'light' ? ' dir-a-light' : ''}`}>{children}</div>;
  const AX5 = 3.1;
  const DEV = { w: 402, h: 874 };
  const MINUS = '−';
  const GAP = 8; // the rule: letters to the box's edge
  const FLOOR = 11; // the app's smallest text

  // ── Measuring: one hidden span, Archivo with tabular figures, as the app draws money. ──
  let span = null;
  function tw(s, px, wt) {
    if (!span) {
      span = document.createElement('span');
      Object.assign(span.style, { position: 'absolute', visibility: 'hidden', whiteSpace: 'pre', left: '-9999px', top: '0', fontFamily: 'Archivo, sans-serif', fontVariantNumeric: 'tabular-nums' });
      document.body.appendChild(span);
    }
    span.style.fontSize = `${px}px`;
    span.style.fontWeight = String(wt);
    span.textContent = s;
    return span.getBoundingClientRect().width;
  }
  function useFonts() {
    const [, set] = useState(0);
    useEffect(() => { let on = true; document.fonts.ready.then(() => on && set(1)); return () => { on = false; }; }, []);
  }
  const money = (v, cents = true) => {
    const a = Math.abs(v);
    const body = cents ? a.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : Math.round(a).toLocaleString('en-US');
    return `${v < 0 ? MINUS : v > 0 ? '+' : ''}$${body}`;
  };
  const tone = (v) => (v < 0 ? 'var(--c-loss)' : v > 0 ? 'var(--c-gain)' : 'var(--c-text-2)');

  /** A group of amounts that share one size. `inner` is each box's room for the letters. Returns { size, texts }.
   * A: shrink to the 11 pt floor. B: shrink to 80% (>= 11 pt), then drop the cents of any amount that still won't fit. */
  function fit(values, inner, base, wt, opt) {
    const floorA = FLOOR;
    const floorB = Math.max(FLOOR, base * 0.8);
    let texts = values.map((v) => money(v));
    const need = (ts) => Math.min(base, ...ts.map((s) => (base * inner) / tw(s, base, wt)));
    let size = need(texts);
    if (opt === 'B' && size < floorB) {
      // Rule 2 (his "yes", 2026-12-11): cents are all or none in a group, so the whole group drops them together.
      // Rule 1: a game's two totals that would then read equal while the amounts differ keep their cents, both of them,
      // at the smaller size (down to 11 pt), so no false tie sits beside a W and an L.
      const falseTie = values.length === 2 && values[0] !== values[1] && money(values[0], false) === money(values[1], false);
      if (!falseTie) texts = values.map((v) => money(v, false));
      size = need(texts);
    }
    return { size: Math.max(size, opt === 'B' ? FLOOR : floorA), texts };
  }

  // ── Crests: yours (violet, ladder-like candle) ringed; theirs the plain default mark. ──
  function Crest({ size, you }) {
    if (you) {
      return (
        <span style={{ width: size + 8, height: size + 8, borderRadius: '50%', boxShadow: '0 0 0 2px var(--c-you)', display: 'grid', placeItems: 'center', flex: `0 0 ${size + 8}px`, background: 'var(--c-bg)' }}>
          <window.KSShield tone="violet" sym="candle" part="plain" size={size * 0.9} />
        </span>
      );
    }
    return (
      <span style={{ width: size + 8, height: size + 8, display: 'grid', placeItems: 'center', flex: `0 0 ${size + 8}px` }}>
        <svg width={size * 0.9} height={size * 0.9} viewBox="0 0 24 24"><path d={window.KSShieldOutline} fill="#F4F5F8" stroke="rgba(0,0,0,.28)" strokeWidth="0.8" /><rect x="7.2" y="12" width="2.4" height="5" rx="1" fill="#1E9E6A" /><rect x="10.8" y="9.5" width="2.4" height="7.5" rx="1" fill="#1E9E6A" /><rect x="14.4" y="7" width="2.4" height="10" rx="1" fill="#1E9E6A" /></svg>
      </span>
    );
  }

  const OS = ({ time = '4:38' }) => <div className="ks-os"><span>{time}</span><span className="ks-os__island" /><span className="ks-os__icons"><span className="ks-os__bars"><i /><i /><i /><i /></span><span className="ks-os__batt"><i /></span></span></div>;
  function TabBar({ on }) {
    const STORE = 'M4.5 4h15l1.5 5H3z M5 11.5V20h14v-8.5';
    const tb = (d, l) => <span key={l} style={{ display: 'grid', justifyItems: 'center', gap: 2, color: l === on ? 'var(--c-accent)' : 'var(--c-text-2)', fontSize: 10, fontWeight: 600 }}><Icon d={d} size={22} width={2} />{l}</span>;
    return <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 78, background: 'var(--c-bg)', borderTop: '1px solid var(--c-border)', display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', paddingTop: 8, zIndex: 3 }}>{tb(ICON.home, 'Home')}{tb(ICON.matchup, 'Matchup')}{tb(ICON.league, 'League')}{tb(ICON.portfolio, 'Portfolio')}{tb(STORE, 'Stocks')}</div>;
  }
  const sc = (px, x, cap) => px * Math.min(x, cap ?? x);
  function Header({ x, info, name = 'League B' }) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 0 14px' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '6px 12px', borderRadius: 22, boxShadow: 'inset 0 0 0 1.5px var(--c-border)', background: 'var(--c-surface)' }}>
          <b style={{ fontSize: sc(17, x, 1.3), fontWeight: 700 }}>{name}</b>
          <span style={{ fontSize: sc(12, x, 1.3), fontWeight: 600, padding: '1px 8px', borderRadius: 10, background: 'var(--c-accent-tint)', color: 'var(--c-accent)' }}>+18</span>
          <Icon d={ICON.chevron} size={16} width={2} />
        </span>
        <span style={{ flex: 1 }} />
        {info ? <span style={{ color: 'var(--c-text-2)' }}><Icon d={ICON.info} size={22} width={1.8} /></span> : null}
        <window.KSShield tone="violet" sym="candle" part="plain" size={34} />
      </div>
    );
  }
  function Phone({ t = 'light', grey, label, tab, top = 0, time, over, children }) {
    return (
      <Th t={t}>
        <div className="ks-device" role="img" aria-label={label} style={{ filter: grey ? 'grayscale(1)' : 'none' }}>
          <OS time={time} />
          <div style={{ position: 'absolute', top: 54, left: 0, right: 0, bottom: 78, overflow: 'hidden' }}>
            <div style={{ position: 'absolute', top: -top, left: 20, right: 20 }}>{children}</div>
          </div>
          <TabBar on={tab} />
          {over || null}
          <span className="ks-home-ind" style={{ zIndex: 10 }} />
        </div>
      </Th>
    );
  }

  // ── Home (build 18's look) with a 5-digit week ──
  const HOME = {
    you: -12345.67, opp: -1102.54, opponent: 'SavvyCondor997',
    tiles: [{ wk: 1, r: 'L', g: -12793.32 }, { wk: 2, r: 'L', g: -1127.84 }, { wk: 3, r: 'L', g: 59.42 }, { wk: 4, live: true }, { wk: 5, opp: 'LuckyZebra895' }, { wk: 6, opp: 'SnappyOtter12' }, { wk: 7, opp: 'SavvyCondor997' }],
    standings: [['1', 'SavvyCondor997', '3–0', -10607.2], ['2', 'LuckyZebra895', '2–1', -622.82]],
  };
  const CARD_W = DEV.w - 40;
  const HALF = CARD_W / 2;

  function ThisWeek({ x, opt, today, youG = HOME.you, oppG = HOME.opp, espn, noLead }) {
    const base = sc(28, x, 1.2);
    // Today: each half's own fit, 16 + 12 pt padding; the rule: the same paddings (already over 8), one shared size.
    // espn (#call-score-sides-c): the crest (24, ringed footprint 32) shares row 1 with the total; padding 16 outer / 12 inner.
    const inner = espn ? HALF - 28 - 32 - 8 : HALF - 28;
    const shared = fit([youG, oppG], inner, base, 800, opt);
    const own = (v) => Math.max(base * 0.6, Math.min(base, (base * inner) / tw(money(v), base, 800)));
    const sizes = today ? [own(youG), own(oppG)] : [shared.size, shared.size];
    const texts = today ? [money(youG), money(oppG)] : shared.texts;
    const nm = sc(15, x, 1.6);
    return (
      <div style={{ borderRadius: 14, background: 'var(--c-surface)', boxShadow: 'inset 0 0 0 1px var(--d-rim)', overflow: 'hidden', marginBottom: 28 }}>
        <div style={{ display: 'flex', alignItems: 'center', padding: '16px 16px 12px' }}>
          <span className="dr-tag" style={{ color: 'var(--c-accent)', fontSize: sc(11, x, 1.4) }}>This week</span>
          <span style={{ flex: 1 }} />
          <span className="dr-tag" style={{ color: 'var(--c-live-text)', background: 'var(--c-accent-tint)', padding: '6px 12px', borderRadius: 16, fontSize: sc(11, x, 1.4) }}>● Live</span>
          <Icon d={ICON.right} size={18} width={2} />
        </div>
        {espn ? (
          <div style={{ display: 'flex' }}>
            <div style={{ flex: 1, minWidth: 0, background: 'var(--c-you-tint)', padding: '12px 12px 14px 16px', display: 'grid', gap: 8, justifyItems: 'start' }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}><Crest size={24} you /><span className="dr-num" style={{ fontSize: sizes[0], fontWeight: 800, whiteSpace: 'nowrap', lineHeight: 1.15 }}>{texts[0]}</span></span>
              <b style={{ fontSize: nm, fontWeight: 700 }}>You</b>
            </div>
            <div style={{ flex: 1, minWidth: 0, padding: '12px 16px 14px 12px', display: 'grid', gap: 8, justifyItems: 'end' }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}><span className="dr-num" style={{ fontSize: sizes[1], fontWeight: 800, whiteSpace: 'nowrap', lineHeight: 1.15 }}>{texts[1]}</span><Crest size={24} /></span>
              {(() => {
                // The same name rule as the scoreboard: shrink to fit down to 11 pt, then two even lines; never "…".
                const room = HALF - 28;
                const px = Math.max(FLOOR, Math.min(nm, (nm * room) / tw(HOME.opponent, nm, 400)));
                const split = tw(HOME.opponent, px, 400) > room;
                const h = Math.ceil(HOME.opponent.length / 2);
                return <span style={{ fontSize: px, color: 'var(--c-text-2)', whiteSpace: 'nowrap', textAlign: 'right' }}>{split ? <>{HOME.opponent.slice(0, h)}<br />{HOME.opponent.slice(h)}</> : HOME.opponent}</span>;
              })()}
            </div>
          </div>
        ) : (
        <div style={{ display: 'flex' }}>
          <div style={{ flex: 1, minWidth: 0, background: 'var(--c-you-tint)', padding: '12px 12px 14px 16px', display: 'grid', gap: 8, justifyItems: 'start' }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}><Crest size={28} you /><b style={{ fontSize: nm, fontWeight: 700 }}>You</b></span>
            <span className="dr-num" style={{ fontSize: sizes[0], fontWeight: 800, whiteSpace: 'nowrap', lineHeight: 1.15 }}>{texts[0]}</span>
          </div>
          <div style={{ flex: 1, minWidth: 0, padding: '12px 16px 14px 12px', display: 'grid', gap: 8, justifyItems: 'end' }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 8, maxWidth: '100%', minWidth: 0 }}><span style={{ textAlign: 'right', fontSize: nm, color: 'var(--c-text-2)', lineHeight: 1.25, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>vs<br />{HOME.opponent}</span><Crest size={28} /></span>
            <span className="dr-num" style={{ fontSize: sizes[1], fontWeight: 800, whiteSpace: 'nowrap', lineHeight: 1.15 }}>{texts[1]}</span>
          </div>
        </div>
        )}
        <div style={{ padding: '14px 16px 16px' }}>
          <div style={{ height: 8, borderRadius: 4, background: 'var(--c-opp)', overflow: 'hidden' }}><div style={{ width: '31%', height: '100%', background: 'var(--c-you)' }} /></div>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 12, fontSize: sc(13, x, 1.3), flexWrap: 'wrap', gap: 4 }}>{noLead ? null : <span>{youG < oppG ? 'You trail by ' : 'You lead by '}<b>{money(Math.abs(youG - oppG)).replace(/^[+\u2212]/, '')}</b></span>}<span style={{ color: 'var(--c-text-2)' }}>Ends Fri 9:00 PM GMT</span></div>
        </div>
      </div>
    );
  }

  function Tiles({ x, opt, today }) {
    const k = Math.min(Math.max(x, 1), 2.1);
    const amtPx = sc(12, x, 1.4);
    const played = HOME.tiles.filter((t) => t.r);
    let w; let texts; let size;
    if (today) {
      w = 54 * k;
      const inner = w - 4;
      texts = played.map((t) => money(t.g));
      size = null; // each fits on its own, to 0.7
      var own = (s) => Math.max(amtPx * 0.7, Math.min(amtPx, (amtPx * inner) / tw(s, amtPx, 700)));
    } else if (opt === 'A') {
      texts = played.map((t) => money(t.g));
      size = amtPx;
      w = Math.max(72 * k, Math.ceil(Math.max(...texts.map((s) => tw(s, amtPx, 700)))) + 2 * GAP);
    } else {
      w = 72 * k;
      const f = fit(played.map((t) => t.g), w - 2 * GAP, amtPx, 700, 'B');
      texts = f.texts; size = f.size;
    }
    const pad = today ? 2 : GAP;
    const tile = (t, i) => {
      const isLive = t.live; const up = !!t.opp;
      const edge = isLive ? '0 0 0 1.5px var(--c-you)' : 'inset 0 0 0 1px var(--d-rim)';
      let mid; let bottom;
      if (t.r) {
        const s = texts[played.indexOf(t)];
        mid = <b style={{ fontSize: sc(22, x, 2.0), lineHeight: 1.15, fontWeight: 800 }}>{t.r}</b>;
        bottom = <span className="dr-num" style={{ fontSize: today ? own(s) : size, fontWeight: 700, color: tone(t.g), whiteSpace: 'nowrap' }}>{s}</span>;
      } else if (isLive) {
        mid = <span style={{ width: 9 * k, height: 9 * k, borderRadius: '50%', background: 'var(--c-live)' }} />;
        bottom = <span style={{ fontSize: sc(12, x, 1.4), fontWeight: 600, color: 'var(--c-live-text)' }}>Live</span>;
      } else {
        mid = <Crest size={22 * k} />;
        bottom = <span style={{ fontSize: sc(12, x, 1.4), color: 'var(--c-text-2)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '100%' }}>{t.opp}</span>;
      }
      return (
        <div key={i} style={{ width: w, flex: `0 0 ${w}px`, minHeight: 76 * k, borderRadius: 12, background: isLive ? 'var(--c-you-tint)' : up ? 'transparent' : 'var(--c-surface)', boxShadow: edge, display: 'grid', justifyItems: 'center', alignContent: 'space-between', padding: `4px ${pad}px`, boxSizing: 'border-box' }}>
          <span style={{ fontSize: sc(12, x, 1.4), color: 'var(--c-text-2)' }}>Wk {t.wk}</span>
          {mid}{bottom}
        </div>
      );
    };
    return (
      <div style={{ marginBottom: 28 }}>
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: 12 }}><b style={{ fontSize: sc(17, x, 1.6), fontWeight: 600, flex: 1 }}>Your season</b><Icon d={ICON.right} size={18} width={2} /></div>
        <div style={{ display: 'flex', gap: 6, width: 700 }}>{HOME.tiles.map(tile)}</div>
      </div>
    );
  }

  function Standings({ x }) {
    return (
      <div style={{ borderRadius: 14, background: 'var(--c-surface)', boxShadow: 'inset 0 0 0 1px var(--d-rim)', padding: '16px 20px' }}>
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: 10 }}><b style={{ fontSize: sc(22, x, 1.6), flex: 1 }}>Standings</b><span style={{ color: 'var(--c-text-2)', fontSize: sc(13, x, 1.3) }}>Through Week 3</span></div>
        {HOME.standings.map(([r, n, rec, g]) => (
          <div key={r} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 0' }}>
            <b style={{ width: 16, fontSize: sc(17, x, 1.3) }}>{r}</b><Crest size={22} />
            <span style={{ flex: 1, minWidth: 0, fontSize: sc(15, x, 1.3), whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{n}</span>
            <span style={{ color: 'var(--c-text-2)', fontSize: sc(15, x, 1.3) }}>{rec}</span>
            <b className="dr-num" style={{ color: tone(g), fontSize: sc(15, x, 1.3), fontWeight: 800 }}>{money(g)}</b>
          </div>
        ))}
      </div>
    );
  }

  function Home({ x = 1, opt, today, t, grey, top, youG, oppG, espn, label, noLead }) {
    useFonts();
    return (
      <Phone t={t} grey={grey} tab="Home" top={top} label={label || `Home, ${today ? 'today' : `option ${opt}`}`}>
        <Header x={x} />
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: sc(13, x, 1.3), color: 'var(--c-text-2)' }}><span>Your team</span><span>4th of 4 · 0–3 · Week 4 of 11</span></div>
        <div className="dr-num" style={{ fontSize: sc(46, x, 1.2), lineHeight: 1.1, fontWeight: 800, letterSpacing: '-0.01em', margin: '4px 0 6px' }}>$54,879.52</div>
        <div style={{ fontSize: sc(15, x, 1.3), marginBottom: 22 }}><b style={{ color: 'var(--c-loss)' }}>{MINUS}$12,084.90 ({MINUS}18.05%)</b> season gain</div>
        <ThisWeek x={x} opt={opt} today={today} youG={youG} oppG={oppG} espn={espn} noLead={noLead} />
        <Tiles x={x} opt={opt} today={today} />
        <Standings x={x} />
      </Phone>
    );
  }

  // ── Matchup (call 2) ──
  const ROWS = [['KEP', 'Korea Electri…', 1129.95, 3.42, 55.18, 5.46, 'PKX', 'POSCO HO…'], ['AMZN', 'Amazon.co…', -2214.66, -1.56, -33.63, -4.44, 'AVAL', 'Grupo Aval…'], ['TEM', 'Tempus AI, I…', -4062.49, -7.95, -37.43, -4.31, 'TSM', 'Taiwan Semi…'], ['MS', 'Morgan Stan…', -1023.51, -2.62, -21.64, -2.34, 'MUFG', 'Mitsubishi U…']];
  function Rows({ x }) {
    return ROWS.map(([t1, n1, g1, p1, g2, p2, t2, n2]) => (
      <div key={t1} style={{ display: 'flex', margin: '0 -20px 10px', minHeight: 64 }}>
        <div style={{ flex: 1, minWidth: 0, background: 'var(--c-you-tint)', borderRadius: '0 12px 12px 0', padding: '12px 12px 12px 20px', display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ flex: 1, minWidth: 0 }}><b style={{ fontSize: sc(17, x, 1.3), display: 'block' }}>{t1}</b><span style={{ fontSize: sc(13, x, 1.3), color: 'var(--c-text-2)', whiteSpace: 'nowrap' }}>{n1}</span></span>
          <span style={{ textAlign: 'right' }}><b className="dr-num" style={{ display: 'block', color: tone(g1), fontSize: sc(17, x, 1.3) * Math.min(1, 96 / tw(money(g1), 17, 800)), fontWeight: 800, whiteSpace: 'nowrap' }}>{money(g1)}</b><span className="dr-num" style={{ color: tone(g1), fontSize: sc(13, x, 1.3), fontWeight: 700 }}>{p1 > 0 ? '+' : MINUS}{Math.abs(p1).toFixed(2)}%</span></span>
        </div>
        <div style={{ flex: 1, minWidth: 0, padding: '12px 20px 12px 12px', display: 'flex', alignItems: 'center', gap: 8 }}>
          <span><b className="dr-num" style={{ display: 'block', color: tone(g2), fontSize: sc(17, x, 1.3), fontWeight: 800 }}>{money(g2)}</b><span className="dr-num" style={{ color: tone(g2), fontSize: sc(13, x, 1.3), fontWeight: 700 }}>{p2 > 0 ? '+' : MINUS}{Math.abs(p2).toFixed(2)}%</span></span>
          <span style={{ flex: 1, minWidth: 0, textAlign: 'right' }}><b style={{ fontSize: sc(17, x, 1.3), display: 'block' }}>{t2}</b><span style={{ fontSize: sc(13, x, 1.3), color: 'var(--c-text-2)', whiteSpace: 'nowrap' }}>{n2}</span></span>
        </div>
      </div>
    ));
  }

  /** One half. layout 'stack' (A) / 'beside' (B) / 'today' (each side picks its own, as build 18). */
  function Half({ x, name, you, text, totalPx, layout, mirror }) {
    const crest = 44;
    const inner = HALF - 32;
    const nmBase = 15 * Math.min(x, layout === 'stack' ? 1.3 : 1.6);
    const wt = you ? 700 : 600;
    const besideRoom = inner - (crest + 8) - 8;
    const fitsBeside = tw(name, nmBase, wt) * 0.75 <= besideRoom;
    const stacked = layout === 'stack' || (layout === 'today' && !fitsBeside);
    const room = stacked ? inner : besideRoom;
    let nmPx = Math.min(nmBase, (nmBase * room) / tw(name, nmBase, wt));
    let shown = name;
    if (nmPx < nmBase * 0.75) {
      nmPx = nmBase * 0.75;
      while (shown.length > 1 && tw(`${shown}…`, nmPx, wt) > room) shown = shown.slice(0, -1);
      shown = `${shown}…`;
    }
    const nameEl = <span style={{ fontSize: nmPx, fontWeight: wt, whiteSpace: 'nowrap', color: 'var(--c-text)' }}>{shown}</span>;
    const who = stacked
      ? <div style={{ display: 'grid', gap: 8, justifyItems: mirror ? 'end' : 'start' }}><Crest size={crest} you={you} />{nameEl}</div>
      : <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexDirection: mirror ? 'row-reverse' : 'row' }}><Crest size={crest} you={you} />{nameEl}</div>;
    return (
      <div style={{ flex: 1, minWidth: 0, padding: 16, display: 'grid', gap: 8, alignContent: 'start', justifyItems: mirror ? 'end' : 'start', background: you ? 'var(--c-you-tint)' : 'transparent' }}>
        {who}
        <span className="dr-num" style={{ fontSize: totalPx, fontWeight: 800, whiteSpace: 'nowrap', lineHeight: 1.15 }}>{text}</span>
      </div>
    );
  }
  /** #call-score-sides-c (his ESPN reference): row 1 the crest and the total (yours crest then total, theirs total then
   * crest), row 2 the name across the half, on its outer edge. Crest 32 (ringed footprint 40), half padding 12, so the
   * total's room is HALF - 24 - 40 - 8; the totals start at score.lg 28 and follow #call-number-fit's B. */
  const C = { crest: 32, pad: 12 };
  const roomC = HALF - 2 * C.pad - (C.crest + 8) - 8;
  function HalfC({ x, name, you, text, totalPx, mirror }) {
    const inner = HALF - 2 * C.pad;
    const nmBase = 15 * Math.min(x, 1.3);
    const wt = you ? 700 : 600;
    // The name: shrinks to fit its row down to 11 pt; a name still too wide wraps onto a second line. Never "…".
    const nmPx = Math.max(FLOOR, Math.min(nmBase, (nmBase * inner) / tw(name, nmBase, wt)));
    const wraps = tw(name, nmPx, wt) > inner;
    // Two even lines, so no lone letter is left on the second ("MAMMOTHWOMB / ATWARLORD", not "…WARLOR / D").
    const half = Math.ceil(name.length / 2);
    const shown = wraps ? <>{name.slice(0, half)}<br />{name.slice(half)}</> : name;
    return (
      <div style={{ flex: 1, minWidth: 0, padding: `16px ${C.pad}px`, display: 'grid', gap: 10, alignContent: 'start', justifyItems: mirror ? 'end' : 'start', background: you ? 'var(--c-you-tint)' : 'transparent' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexDirection: mirror ? 'row-reverse' : 'row' }}>
          <Crest size={C.crest} you={you} />
          <span className="dr-num" style={{ fontSize: totalPx, fontWeight: 800, whiteSpace: 'nowrap', lineHeight: 1.1 }}>{text}</span>
        </div>
        <span style={{ fontSize: nmPx, fontWeight: wt, whiteSpace: 'nowrap', lineHeight: 1.25, maxWidth: '100%', textAlign: mirror ? 'right' : 'left' }}>{shown}</span>
      </div>
    );
  }
  function Board({ x, layout, you, opp, cents = true }) {
    if (layout === 'espn') {
      const f = fit([you.g, opp.g], roomC, 28 * Math.min(x, 1.2), 800, 'B');
      return (
        <div style={{ marginBottom: 14 }}>
          <div style={{ display: 'flex', borderRadius: 14, overflow: 'hidden', background: 'var(--c-surface)', boxShadow: 'inset 0 0 0 1px var(--d-rim)' }}>
            <HalfC x={x} name={you.n} you text={f.texts[0]} totalPx={f.size} />
            <HalfC x={x} name={opp.n} text={f.texts[1]} totalPx={f.size} mirror />
          </div>
        </div>
      );
    }
    const base = 32 * Math.min(x, 1.2);
    const f = fit([you.g, opp.g], HALF - 32, base, 800, cents ? 'A' : 'B');
    return (
      <div style={{ marginBottom: 14 }}>
        <div style={{ display: 'flex', borderRadius: 14, overflow: 'hidden', background: 'var(--c-surface)', boxShadow: 'inset 0 0 0 1px var(--d-rim)' }}>
          <Half x={x} name={you.n} you text={f.texts[0]} totalPx={f.size} layout={layout} />
          <Half x={x} name={opp.n} text={f.texts[1]} totalPx={f.size} layout={layout} mirror />
        </div>
      </div>
    );
  }
  function Matchup({ x = 1, layout, you, opp, line, t, grey, label, top, cut }) {
    useFonts();
    return (
      <Phone t={t} grey={grey} tab="Matchup" top={top} label={label}>
        <Header x={x} info />
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', padding: 3, borderRadius: 12, background: 'var(--c-inset)', marginBottom: 20, fontSize: sc(15, x, 1.3) }}><span style={{ textAlign: 'center', padding: 8, borderRadius: 10, background: 'var(--c-surface)', fontWeight: 600 }}>My matchup</span><span style={{ textAlign: 'center', padding: 8, color: 'var(--c-text-2)' }}>All matchups</span></div>
        <Board x={x} layout={layout} you={you} opp={opp} />
        {cut ? <div style={{ height: 8 }} /> : (
          <>
            <div style={{ textAlign: 'center', color: 'var(--c-text-2)', fontSize: sc(13, x, 1.3), marginBottom: 22 }}>{line}</div>
            <div style={{ textAlign: 'center', color: 'var(--c-text-2)', fontSize: sc(13, x, 1.3), marginBottom: 12 }}>Ordered by Wednesday’s close</div>
          </>
        )}
        {x === 1 ? <Rows x={x} /> : null}
      </Phone>
    );
  }

  const fig = (key, cap, node, note) => (
    <figure key={key} className="b-fig b-fig--inv" style={{ margin: 0 }}><Fit>{node}</Fit><figcaption><b>{cap}</b>{note ? <span className="b-annot">Review note: {note}</span> : null}</figcaption></figure>
  );
  const Sub = ({ children }) => <h3 className="b-sub">{children}</h3>;

  // The audit: every box this rule touches (the explorer pass, 2026-12-11, file:line in the BUILD list of the decision).
  const AUDIT = [
    ['Home › Your season tiles', 'the week’s amount runs into the tile’s edges (2 pt today). Tiles 54 → 72 pt, 8 pt each side.'],
    ['Matchup › My matchup scoreboard', 'a 5-digit total shrinks to about 20 pt, and is cut at larger text sizes. The two totals become one size.'],
    ['League › All matchups games', 'the same, at the smaller size, beside the chevron.'],
    ['Home › This week card', 'the two totals fit on their own today (different sizes); they become one size.'],
    ['Home › Standings rows, League › Standings', 'a 5-digit season total is cut at larger text sizes; it shrinks instead.'],
    ['League › Schedule rows, League › Bracket', 'the result’s amount is cut at larger text sizes; it shrinks instead.'],
    ['Matchup › your and their stock rows', 'a 5-digit week’s gain fits by shrinking; its percent line is cut today; it shrinks instead.'],
    ['Player card figures, stock sheet figures', 'the figure fits; its small line under it is cut today; it shrinks instead.'],
    ['Portfolio rows and cash line, Trade history', 'amounts fit or wrap today; they keep one line and shrink.'],
    ['Season complete tiles', 'the amount has no size limit at large text today; it gets the app’s cap.'],
    ['Stocks rows, claims, sale picker', 'prices are 4 digits at most; already inside the gap.'],
    ['League pill “+18”, the claims count badge', 'counts, not money; already inside the gap (the badge’s height grows with the text).'],
  ];

  function CallNumberFit({ archived = false, decidedNote }) {
    return (
      <section className="b-sec" id="call-number-fit" aria-labelledby="call-number-fit-h">
        <header className="b-sec__head">
          <span className="b-sec__n b-sec__n--code">Numbers</span>
          <div>
            <h2 id="call-number-fit-h">{archived ? 'Decided: the gap inside a box, and a number too big for it' : 'Your call: the gap inside a box, and a number too big for it'}</h2>
            <p className="b-job">Every card, tile and row with an amount in it. Shown with a 5-digit week.</p>
          </div>
        </header>
        <ul className="b-inv__notes">
          <li><b>The rule, in both options:</b> nothing in a box comes closer than <b>8 pt</b> to its edge (our proposal: say another number if you want one). Cards keep their 16 pt. Amounts side by side (the season tiles, a game’s two totals) are <b>one size</b>. Money never goes onto two lines and is never cut with “…”.</li>
          <li><b>The season tiles get wider in both,</b> 54 → 72 pt: at 54 even “−$793.32” can’t keep 8 pt each side. About 5 tiles show instead of 6.</li>
          <li><b>A, keep the cents:</b> a big amount gets smaller. Tiles widen together rather than shrink their amounts.</li>
          <li><b>B, drop the cents when it won’t fit:</b> a big amount gets a little smaller, then loses its cents (−$12,793). Boxes keep their size. The week’s own screen shows the full amount.</li>
          <li>{archived ? decidedNote : <><b>Answer with:</b> A or B.</>}</li>
        </ul>
        <Sub>Today, with a 5-digit week (for reference)</Sub>
        <div className="b-concepts b-concepts--three">{[
          fig('today', 'Today', <Home today />, 'The week amounts touch the tiles’ edges (2 pt from the letters to the border).'),
        ]}</div>
        <Sub>A or B, at your text size</Sub>
        <div className="b-concepts">{[
          fig('a', 'A · keep the cents', <Home opt="A" />, 'Tiles 91 pt wide this season (Week 1’s amount needs it); about 4 show.'),
          fig('b', 'B · drop the cents when it won’t fit', <Home opt="B" />, 'Tiles 72 pt; Weeks 1 to 3 read −$12,793, −$1,128 and +$59: cents all or none in the row (your “yes”, re-shot 12-11).'),
        ]}</div>
        <Sub>The largest text size (the tiles and This week)</Sub>
        <div className="b-concepts">{[
          fig('ax-a', 'A · largest text size', <Home opt="A" x={AX5} top={250} />),
          fig('ax-b', 'B · largest text size', <Home opt="B" x={AX5} top={250} />),
        ]}</div>
        <Sub>The whole screen grey</Sub>
        <div className="b-concepts">{[
          fig('g-a', 'A · grey', <Home opt="A" grey />),
          fig('g-b', 'B · grey', <Home opt="B" grey />),
        ]}</div>
        {archived ? (
          <>
            <Sub>A build rule, checked: a near tie keeps its cents</Sub>
            <div className="b-concepts">{[
              fig('tie', 'This week, the largest text size, 30 cents apart', <Home opt="B" x={AX5} top={250} youG={-12128.1} oppG={-12128.4} />, 'Rounded, both would read −$12,128, a tie that isn’t one; so both keep their cents, a size smaller.'),
              fig('notie', 'The same size, $1,140 apart', <Home opt="B" x={AX5} top={250} youG={-12128.1} oppG={-10988.4} />, 'Apart, the one that won’t fit drops its cents as picked.'),
            ]}</div>
          </>
        ) : null}
        <details style={{ margin: '18px 0 0' }}>
          <summary><b>Every box the rule touches ({AUDIT.length})</b></summary>
          <ul className="b-inv__notes">{AUDIT.map(([w, d]) => <li key={w}><b>{w}:</b> {d}</li>)}</ul>
        </details>
      </section>
    );
  }

  const PAIR = { you: { n: 'stockpile', g: -223.16 }, opp: { n: 'SavvyCondor997', g: -102.54 } };
  const LONG = { you: { n: 'stockpile', g: -12345.67 }, opp: { n: 'FearlessMongoose999', g: -1102.54 } };
  const lead = (p) => `${p.opp.n} leads by ${money(p.you.g - p.opp.g).replace(MINUS, '')}`;

  function CallScoreSides({ archived = false, decidedNote }) {
    const M = (key, cap, layout, p, extra = {}, note) => fig(key, cap, <Matchup layout={layout} you={p.you} opp={p.opp} line={lead(p)} label={cap} {...extra} />, note);
    return (
      <section className="b-sec" id="call-score-sides" aria-labelledby="call-score-sides-h">
        <header className="b-sec__head">
          <span className="b-sec__n b-sec__n--code">Matchup</span>
          <div>
            <h2 id="call-score-sides-h">{archived ? 'Decided: both sides of the scoreboard built the same' : 'Your call: both sides of the scoreboard built the same'}</h2>
            <p className="b-job">The score at the top of Matchup. The name and the score always sit on the same lines on both sides.</p>
          </div>
        </header>
        <ul className="b-inv__notes">
          <li><b>A, crest above the name, on both sides.</b> The name gets the whole half, so long names fit.</li>
          <li><b>B, crest beside the name, on both sides.</b> Shorter, but a long name gets smaller, then is cut with “…”.</li>
          <li><b>The totals</b> are one size and follow your answer on the call above (shown keeping the cents).</li>
          <li>{archived ? decidedNote : <><b>Answer with:</b> A or B.</>}</li>
        </ul>
        <Sub>Today (for reference)</Sub>
        <div className="b-concepts b-concepts--three">{[M('t', 'Today', 'today', PAIR, {}, 'Your name fits beside your crest, theirs doesn’t, so their side stacks.')]}</div>
        <Sub>A or B, your game this week</Sub>
        <div className="b-concepts">{[M('a1', 'A · crest above', 'stack', PAIR), M('b1', 'B · crest beside', 'beside', PAIR, {}, '“SavvyCondor997” is cut to fit beside the crest.')]}</div>
        <Sub>A or B, the longest name and a 5-digit total</Sub>
        <div className="b-concepts">{[M('a2', 'A · crest above', 'stack', LONG), M('b2', 'B · crest beside', 'beside', LONG)]}</div>
        <Sub>The largest text size</Sub>
        <div className="b-concepts">{[M('a3', 'A · largest text size', 'stack', PAIR, { x: AX5 }, 'The stock rows below aren’t drawn at this size; they follow the number rule above, whichever you pick.'), M('b3', 'B · largest text size', 'beside', PAIR, { x: AX5 }, 'The same: the stock rows follow the number rule above.')]}</div>
        <Sub>The whole screen grey</Sub>
        <div className="b-concepts">{[M('a4', 'A · grey', 'stack', PAIR, { grey: true }), M('b4', 'B · grey', 'beside', PAIR, { grey: true })]}</div>
      </section>
    );
  }

  window.KSNumberFit = () => null;
  window.KSNumberFitArchived = () => <CallNumberFit archived decidedNote={<><b>Decided (2026-12-11):</b> “B”. The cents go when an amount won’t fit; boxes keep their size. He named no other gap, so the 8 pt stands. A (keep the cents, tiles widen) was not picked.</>} />;
  window.KSScoreSides = () => null;
  window.KSScoreSidesArchived = () => <CallScoreSides archived decidedNote={<><b>Answered (2026-12-11): neither.</b> He sent ESPN’s Matchup screen: “this is espn look, lets emulate this. badge and score then the longer username below”. Redrawn on #call-score-sides-c.</>} />;

  function CallScoreSidesC({ archived = false, decidedNote }) {
    const M = (key, cap, p, extra = {}, note) => fig(key, cap, <Matchup layout="espn" you={p.you} opp={p.opp} line={lead(p)} label={cap} cut={archived} {...extra} />, note);
    const H = (key, cap, extra = {}, note) => fig(key, cap, <Home opt="B" youG={-223.16} oppG={-102.54} label={cap} {...extra} />, note);
    return (
      <section className="b-sec" id="call-score-sides-c" aria-labelledby="call-score-sides-c-h">
        <header className="b-sec__head">
          <span className="b-sec__n b-sec__n--code">Matchup</span>
          <div>
            <h2 id="call-score-sides-c-h">{archived ? 'Decided: crest and score, then the name' : 'Your call: crest and score, then the name'}</h2>
            <p className="b-job">The score at the top of Matchup, the way your ESPN screen does it, in our style.</p>
          </div>
        </header>
        <ul className="b-inv__notes">
          <li><b>Each side:</b> your crest and score on one line (theirs mirrored: score, then crest), and the name under them, across the whole half. The two sides always line up.</li>
          <li><b>The scores are a size smaller than today</b> so they fit beside the crest. That leaves less room: a score of $1,000 or more shows whole dollars here (your “B”). Two scores that would then look equal keep their cents.</li>
          {archived ? <li><b>Cut, his words:</b> “Ordered by Wednesday’s close” and “… leads by …” under the card. ESPN’s grey line under the name isn’t added.</li> : <li><b>No new words.</b> “… leads by …” stays under the card. ESPN’s grey line under the name (manager and record) isn’t added.</li>}
          <li>{archived ? decidedNote : <><b>Answer with:</b> yes or no, and the same for Home below.</>}</li>
        </ul>
        <Sub>Matchup, your game this week</Sub>
        <div className="b-concepts">{[M('c1', 'Your game', PAIR), M('c2', 'The longest name, a 5-digit score', LONG, {}, 'Both scores have lost their cents (your “B”): beside the crest, a score of $1,000 or more shows whole dollars.')]}</div>
        <Sub>A name too long for its side</Sub>
        <ul className="b-inv__notes">
          <li><b>A long name gets smaller</b> to fit its side, down to 11 pt. It’s never cut with “…”.</li>
          <li><b>Only a name of wide capitals can still be too long</b> at 11 pt (20 letters is the most). It goes onto two even lines.</li>
        </ul>
        <div className="b-concepts">{[M('n1', 'The longest name, largest text size', LONG, { x: AX5 }, '“FearlessMongoose999” has got smaller to fit its side; the score has lost its cents.'), M('n2', 'A 20-capital name', { you: LONG.you, opp: { n: 'MAMMOTHWOMBATWARLORD', g: LONG.opp.g } }, {}, 'Too wide even at 11 pt, so it splits into two even lines.')]}</div>
        <Sub>The largest text size · grey</Sub>
        <div className="b-concepts">{[M('c3', 'Largest text size', PAIR, { x: AX5 }, 'Both scores lose their cents at this size; the stock rows below aren’t drawn and follow the number rule.'), M('c4', 'Grey', PAIR, { grey: true })]}</div>
        {archived ? null : <>
        <Sub>Home’s This week card the same way? (yes or no)</Sub>
        <ul className="b-inv__notes">
          <li><b>The same split is on Home:</b> “You” beside your crest, “vs SavvyCondor997” on two lines beside theirs. The same layout fixes it: crest and score, then the name.</li>
          <li><b>One word goes:</b> “vs” (the two sides already read as a game). Nothing is added.</li>
          <li><b>Names in the score card are never cut</b>, here or on Matchup: they get smaller to fit, the same as there. Lists (Standings, stock names) keep today’s “…”.</li>
        </ul>
        <div className="b-concepts">{[H('h0', 'Home today', { espn: false }), H('h1', 'Home, the same layout', { espn: true }), H('h2', 'Home, largest text size', { espn: true, x: AX5, top: 250 }, '“SavvyCondor997” gets smaller to fit, whole. The season tiles grow with the text, so at this size the whole row fits with its cents. Standings below isn’t part of this: its rows follow the number rule and today’s list names.')]}</div>
        </>}
      </section>
    );
  }
  window.KSScoreSidesC = () => null;
  window.KSScoreSidesCArchived = () => <CallScoreSidesC archived decidedNote={<><b>Decided (2026-12-11):</b> “almost, i dont like the "ordered by wednesday closed" or "blank leads by X amount". once again these are instances of trying to overexplain and adding in these small exttra sentences everywhere. no more of that”. The layout is a yes; both lines under the card are cut. Home’s card is its own call.</>} />;

  /** #call-home-thisweek: Home's This week card in Matchup's decided layout, without its "You trail by" line. */
  function CallHomeThisWeek({ archived = false, decidedNote }) {
    const H = (key, cap, extra = {}, note) => fig(key, cap, <Home opt="B" youG={-223.16} oppG={-102.54} label={cap} {...extra} />, note);
    return (
      <section className="b-sec" id="call-home-thisweek" aria-labelledby="call-home-thisweek-h">
        <header className="b-sec__head">
          <span className="b-sec__n b-sec__n--code">Home</span>
          <div>
            <h2 id="call-home-thisweek-h">{archived ? 'Decided: This week like Matchup' : 'Your call: This week like Matchup'}</h2>
            <p className="b-job">Home’s This week card, built the way you picked for Matchup.</p>
          </div>
        </header>
        <ul className="b-inv__notes">
          <li><b>Each side:</b> crest and score on one line, the name under it. “vs” goes.</li>
          <li><b>Cut:</b> “You trail by $120.62”, the same kind of line you cut on Matchup.</li>
          <li><b>“Ends Fri 9:00 PM GMT” stays for now.</b> It’s on the cut list below with the rest.</li>
          <li>{archived ? decidedNote : <><b>Answer with:</b> yes or no.</>}</li>
        </ul>
        <div className="b-concepts">{[H('t0', 'Today', { espn: false }), H('t1', 'Like Matchup', { espn: true, noLead: true })]}</div>
        <Sub>The largest text size · grey</Sub>
        <div className="b-concepts">{[H('t2', 'Largest text size', { espn: true, noLead: true, x: AX5, top: 250 }, 'Standings below isn’t part of this.'), H('t3', 'Grey', { espn: true, noLead: true, grey: true })]}</div>
      </section>
    );
  }
  window.KSHomeThisWeek = () => null;
  window.KSHomeThisWeekArchived = () => <CallHomeThisWeek archived decidedNote={<><b>Withdrawn (2026-12-12), not answered.</b> Folded into the finished screens (#call-lean-screens).</>} />;
  // The parts the finished-screens board (lean-screens-1212.jsx) draws with.
  window.KSNF = { Phone, Header, Crest, HalfC, Rows, useFonts, fit, money, tone, tw, sc, fig, AX5, FLOOR, GAP, MINUS, CARD_W, HALF, C, roomC };
})();

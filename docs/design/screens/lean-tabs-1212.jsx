// ══════════════ #call-lean-league, #call-lean-portfolio, #call-lean-stocks (2026-12-12) ══════════════
// The last three tabs of the finished screens (#call-lean-screens has his words; the default is "cut").
//
// APPROVED: League (Giorgio, 2026-12-12, "yes to league"), Portfolio ("yes") and Stocks ("yes", as drawn, with no price
// on the stock being claimed), all on the same day.
//
// BUILD, League:
// - StandingsTable.tsx: the whole column head goes ("#", "Through Week N", "W–L", "SEASON GAIN"); the rows start under the tabs.
//   "Through Week N" was also one week behind on a scored week (leagueThroughWeek); the cut removes the bug here. VoiceOver keeps
//   "record" and "season gain" on each row.
// - ScheduleList.tsx: "Then the playoffs: …" goes (League settings has "Playoff teams"), and so do "vs" and "Next".
// BUILD, Portfolio:
// - PortfolioScreen.tsx: the value label ("Portfolio value · includes cash") goes, spoken only; "$X per slot at the draft" goes;
//   "N of M slots invested" shows only while a slot is open; the Holdings title and "Value · today" go.
// - TWO SCREENS STAY AS THEY ARE (not on this board; they go on the last one). Both share the code above, so the cuts must be
//   conditional, not a delete:
//     Portfolio in a finished season (PortfolioScreen.tsx, `over`): its value label, the "Final" chip and the "Holdings" / "Value" row.
//     A leaguemate's team (PlayerPortfolioScreen.tsx): its value label and its "Holdings" row, in a live and a finished season.
// - KEPT by earlier rulings: the Alpaca credit, the period words of the two gain lines (2026-11-17).
// BUILD, Stocks:
// - Available rows: the company alone. "· Category" stays only in a league whose slots have a category (it decides what fits).
// - ClaimsList.tsx: "PENDING" goes (he kept it on 2026-12-09, #call-pending-label A; the board says so). The waiver row reads
//   "Waiver order" and "3rd of 6" at the right, still the button to the order. A claim's row: "Buy AMGN" over "Sell NVDA" in the
//   same ink; no grey line. When they fill is said ONCE, in the waiver card's first row ("Fills", "Mon 2:30 PM GMT", the zone always
//   named, 2026-11-10): every claim is placed for the next open (place_claim), and a missing price holds the whole league's run.
//   Run dates differ only after a missed run or a calendar change: then that row goes and each claim shows its own time at the right. "Sell NVDA" replaces "Selling NVDA"; the word "fills" moves to the card.
//   In a budget league "From your budget" goes. A claimed stock on the Available list
//   reads "Claimed" alone.
// - ClaimComposer.tsx, the list of drops: each stock shows what the WHOLE holding is worth (shares x last close) at the right, where
//   the freed-slot row already shows its cash (`Line`'s `trailing`). Every league format: today useSheetPrices is asked only in a
//   budget league, so it must be asked for the drops everywhere. No price: the app's dash. VoiceOver: the symbol, then the amount.
//   The stock being claimed shows NO price (2026-12-12). The league's name goes, and the x moves onto the claimed stock's row. The
//   red reasons, "costs more than your budget" and the freed-slot row are unchanged.
// - Names: cleanCompanyName.ts must also drop the feed's tails with no dash ("Common Stock", "American Depositary Shares",
//   "Class A Common Stock") and "Limited" / "Holding"; the Available rows don't call it at all today. KEP and HIMS show it too. When the cleaned name IS the ticker ("KT"), there is no second line.
// - DEFECT (his recording): the waiver row arrives half a second late and pushes the list down. Hold its place from the first frame.
// - NOT drawn (not covered by a yes): Watching, Top movers, search, empty states, loading and failure screens.
(function () {
  const { Phone, Header, Crest, useFonts, money, tone, sc, fig, MINUS, AX5 } = window.KSNF;
  const { Icon, ICON } = window.KSKit;
  const X = /[?&]ax5\b/.test(window.location.search) ? AX5 : 1;
  const CHECKS = /[?&]checks\b/.test(window.location.search);
  const TOP = Number((window.location.search.match(/[?&]top=(\d+)/) || [])[1] || 0);
  const grey = 'var(--c-text-2)';
  // The claim colour isn't in the board's .dr palette (same values as claims-app-1201.jsx and the app's tokens).
  const CLAIM = { light: '#A34C1B', dark: '#F9A781' }; const INK = { light: '#FDFEFF', dark: '#080D25' };
  const s = (px, cap = 1.3) => sc(px, X, cap);
  const big = X > 1.3;
  const tileBox = (me) => ({ borderRadius: 12, background: me ? 'var(--c-you-tint)' : 'var(--c-surface)', boxShadow: me ? 'inset 0 0 0 1.5px var(--c-you)' : 'none', marginBottom: 6, padding: '0 12px', minHeight: 56, display: 'flex', alignItems: 'center', gap: 8 });
  const MyCrest = ({ size }) => <span style={{ width: size + 8, display: 'grid', placeItems: 'center', flex: `0 0 ${size + 8}px` }}><window.KSShield tone="violet" sym="candle" part="plain" size={size} /></span>;

  // ── League ──
  const Tabs = ({ on }) => <div style={{ display: 'flex', gap: 24, margin: '8px 0 20px', fontSize: s(15) }}>{['Standings', 'Schedule', 'History'].map((x) => <span key={x} style={{ paddingBottom: 6, fontWeight: x === on ? 800 : 500, color: x === on ? 'var(--c-text)' : grey, boxShadow: x === on ? 'inset 0 -2px 0 var(--c-accent)' : 'none' }}>{x}</span>)}</div>;
  const ROWS = [['1', null, 'SavvyCondor997', '4–0', -738.53], ['2', null, 'LuckyZebra895', '3–1', -730.35], ['3', null, 'SnappyOtter12', '1–3', -964.15], ['4', null, 'stockpile', '0–4', -1207.42]];
  const Settings = () => <div style={{ borderRadius: 14, background: 'var(--c-surface)', boxShadow: 'inset 0 0 0 1px var(--d-rim)', padding: '16px', display: 'flex', alignItems: 'center', marginTop: 18 }}><b style={{ flex: 1, fontSize: s(15), fontWeight: 600 }}>League settings</b><Icon d={ICON.right} size={18} width={2} /></div>;
  function Standings({ clean }) {
    const cap = { fontSize: 12, fontWeight: 800, letterSpacing: '0.04em', color: grey };
    return (
      <>
        {clean ? null : <div style={{ display: 'flex', alignItems: 'flex-end', gap: 8, padding: '0 12px', marginBottom: 8 }}><span style={{ ...cap, width: 22 }}>#</span><span style={{ width: 26 }} /><span style={{ flex: 1, fontSize: 12, color: grey }}>Through Week 3</span><span style={cap}>W–L</span><span style={{ ...cap, marginLeft: 6 }}>SEASON GAIN</span></div>}
        {ROWS.map(([r, mv, n, rec, g]) => {
          const me = n === 'stockpile';
          const name = <span style={{ flex: 1, minWidth: 0, fontSize: s(15, 1.5), fontWeight: me ? 700 : 400, whiteSpace: 'nowrap' }}>{n}</span>;
          const nums = <><span style={{ color: grey, fontSize: s(14, 1.5) }}>{rec}</span><b className="dr-num" style={{ color: tone(g), fontSize: s(15, 1.5), fontWeight: 800, marginLeft: 6 }}>{money(g)}</b></>;
          return (
            <div key={r} style={{ ...tileBox(me), padding: big ? '10px 12px' : '0 12px' }}>
              <b style={{ width: 22, fontSize: s(17), color: r === '1' ? 'var(--c-text)' : grey }}>{r}</b>
              <span style={{ width: 26, fontSize: s(12), fontWeight: 700, color: mv === null ? grey : mv > 0 ? 'var(--c-gain)' : 'var(--c-loss)', whiteSpace: 'nowrap' }}>{mv === null ? '–' : `${mv > 0 ? '↑' : '↓'}${Math.abs(mv)}`}</span>
              {me ? <MyCrest size={26} /> : <Crest size={26} />}
              {big ? <span style={{ flex: 1, display: 'grid' }}>{name}<span style={{ display: 'flex', justifyContent: 'space-between' }}>{nums}</span></span> : <>{name}{nums}</>}
            </div>
          );
        })}
        <Settings />
      </>
    );
  }
  const WEEKS = [['1', 'LuckyZebra895', 'L', -793.32], ['2', 'SnappyOtter12', 'L', -127.84], ['3', 'SavvyCondor997', 'L', 59.42], ['4', 'SavvyCondor997', 'live'], ['5', 'LuckyZebra895', 'next'], ['6', 'SnappyOtter12'], ['7', 'SavvyCondor997'], ['8', 'LuckyZebra895'], ['9', 'SnappyOtter12'], ['10', 'SavvyCondor997'], ['11', 'LuckyZebra895']];
  function Schedule({ clean }) {
    return (
      <>
        {WEEKS.map(([w, opp, r, g]) => (
          <div key={w} style={{ ...tileBox(false), minHeight: 50 }}>
            <span className="dr-tag" style={{ width: s(32), fontSize: s(12), color: grey }}>W{w}</span>
            <Crest size={22} />
            <span style={{ flex: 1, minWidth: 0, fontSize: s(15), fontWeight: r === 'live' ? 700 : 400, color: g === undefined && r !== 'live' ? grey : 'var(--c-text)', whiteSpace: 'nowrap' }}>{clean ? '' : 'vs '}{opp}</span>
            {r === 'live' ? <span className="dr-tag" style={{ color: 'var(--c-live-text)', background: 'var(--c-accent-tint)', padding: '5px 10px', borderRadius: 14, fontSize: s(11) }}>● Live</span>
              : r === 'next' ? (clean ? null : <span style={{ color: grey, fontSize: 14 }}>Next</span>)
              : r ? <span style={{ display: 'flex', gap: 8, fontSize: s(15) }}><b style={{ fontWeight: 800 }}>{r}</b><b className="dr-num" style={{ color: tone(g), fontWeight: 800 }}>{money(g)}</b></span> : null}
          </div>
        ))}
        {clean ? null : <div style={{ fontSize: 12, color: grey, marginTop: 10 }}>Then the playoffs: 4 teams · 2 weeks of playoffs · no byes.</div>}
        <Settings />
      </>
    );
  }

  // ── Portfolio ──
  const HOLD = [['AMZN', 'Amazon.com', '4.1207', 986.4, -0.84], ['ORCL', 'Oracle', '3.9021', 941.15, -1.12], ['MS', 'Morgan Stanley', '6.0318', 918.22, 0.36], ['KEP', 'Korea Electric', '61.22', 902.6, 1.94], ['NFLX', 'Netflix', '7.4406', 801.07, -2.2], ['TEM', 'Tempus AI', '11.08', 329.46, -3.4]];
  const Disc = ({ tk, size = 40 }) => <span style={{ width: size, height: size, flex: `0 0 ${size}px`, borderRadius: '50%', background: 'var(--c-inset)', display: 'grid', placeItems: 'center', fontSize: tk.length > 4 ? 9 : 12, fontWeight: 800 }}>{tk}</span>;
  function Chart() {
    const pts = [[0, 20], [30, 34], [58, 26], [92, 52], [128, 46], [160, 78], [196, 70], [232, 98], [262, 92], [300, 124], [338, 116], [372, 138], [390, 134]];
    return (
      <div style={{ margin: '0 -20px' }}>
        <svg width="402" height="160" viewBox="0 0 402 160" style={{ display: 'block' }}><path d={pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${y}`).join(' ')} fill="none" stroke="var(--c-loss)" strokeWidth="2.5" strokeLinejoin="round" /><circle cx="390" cy="134" r="5" fill="var(--c-accent)" /></svg>
        <div style={{ display: 'flex', justifyContent: 'space-between', padding: '0 20px', fontSize: s(12), color: grey }}>{(big ? ['Nov 16', 'Dec 9'] : ['Nov 16', 'Nov 22', 'Nov 28', 'Dec 4', 'Dec 9']).map((d) => <span key={d}>{d}</span>)}</div>
      </div>
    );
  }
  function Portfolio({ clean, open }) {
    const pill = (p) => <span key={p} style={{ fontSize: s(13, 1.2), fontWeight: 700, padding: '7px 9px', borderRadius: 16, color: p === 'Season' ? 'var(--c-bg)' : p === '1W' ? 'var(--c-text)' : grey, opacity: p === 'Season' || p === '1W' ? 1 : 0.55, background: p === 'Season' ? 'var(--c-accent)' : 'transparent' }}>{p}</span>;
    const gain = (v, pct, w) => <div style={{ fontSize: s(15), marginBottom: 4 }}><b className="dr-num" style={{ color: 'var(--c-loss)' }}>{money(v)} ({MINUS}{pct}%)</b> <span style={{ color: grey }}>{w}</span></div>;
    const slots = open ? '5 of 6 slots invested' : '6 of 6 slots invested';
    return (
      <>
        {clean ? null : <div style={{ fontSize: 13, color: grey, marginTop: 2 }}>Portfolio value · includes cash</div>}
        <div className="dr-num" style={{ fontSize: s(44, 1.2), fontWeight: 600, lineHeight: 1.1, margin: clean ? '0 0 4px' : '2px 0 4px' }}>$4,878.90</div>
        {gain(-54.2, '1.10', 'today')}{gain(-1087.28, '18.12', 'since the draft')}
        <Chart />
        <div style={{ display: 'flex', gap: 2, margin: '12px 0 20px', whiteSpace: 'nowrap' }}>{['1W', '1M', '3M', '6M', 'Season', 'YTD'].map(pill)}</div>
        {clean && !open ? null : <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: clean ? 12 : 24 }}><b style={{ fontSize: s(14) }}>{slots}</b>{clean ? null : <span style={{ fontSize: 13, color: grey }}>$1,000 per slot at the draft</span>}</div>}
        {clean ? null : <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 4 }}><b style={{ fontSize: 17, fontWeight: 800 }}>Holdings</b><span style={{ fontSize: 13, color: grey }}>Value · today</span></div>}
        {HOLD.slice(0, open ? 5 : 6).map(([tk, n, sh, v, p]) => (
          <div key={tk} style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 56 }}>
            <Disc tk={tk} /><span style={{ flex: 1, minWidth: 0 }}><b style={{ display: 'block', fontSize: s(16), fontWeight: 800 }}>{tk}</b><span style={{ fontSize: s(13), color: grey, whiteSpace: 'nowrap' }}>{n} · {sh} sh</span></span>
            <span style={{ textAlign: 'right' }}><b className="dr-num" style={{ display: 'block', fontSize: s(15) }}>${v.toFixed(2)}</b><b className="dr-num" style={{ fontSize: s(13), color: tone(p) }}>{p > 0 ? '+' : MINUS}{Math.abs(p).toFixed(2)}%</b></span>
          </div>
        ))}
      </>
    );
  }

  // ── Stocks ──
  const Seg = ({ on }) => <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', padding: 3, borderRadius: 12, background: 'var(--c-inset)', margin: '4px 0 12px', fontSize: s(15, 1.15) }}>{['Available', 'Watching', 'Claims'].map((x) => <span key={x} style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 5, padding: 8, borderRadius: 10, background: x === on ? 'var(--c-surface)' : 'transparent', fontWeight: x === on ? 600 : 400, color: x === on ? 'var(--c-text)' : grey }}>{x}{x === 'Claims' ? <b style={{ fontSize: 12, minWidth: 18, height: 18, borderRadius: 9, background: 'var(--c-text-2)', color: 'var(--c-bg)', display: 'grid', placeItems: 'center' }}>3</b> : null}</span>)}</div>;
  // His phone, 2026-12-12 11:38, Technology: [ticker, the feed's name as it shows today, the name a person says, price].
  const AV = [['KT', 'KT Corporation Common Stock', 'KT', 17.43], ['INFY', 'Infosys Limited American Depositary Shares', 'Infosys', 12.89], ['AAPL', 'Apple Inc. - Common Stock', 'Apple', 339.27], ['GOOG', 'Alphabet Inc. - Class C Capital Stock', 'Alphabet', 264.74], ['GOOGL', 'Alphabet Inc. - Class A Common Stock', 'Alphabet', 269.55], ['MSFT', 'Microsoft Corporation - Common Stock', 'Microsoft', 439.48], ['NVDA', 'NVIDIA Corporation - Common Stock', 'NVIDIA', 127.97], ['ASX', 'ASE Technology Holding Co., Ltd. American Depositary Shares', 'ASE Technology', 31.19]];
  const Star = ({ on }) => <svg width="20" height="20" viewBox="0 0 24 24" fill={on ? 'var(--c-accent)' : 'none'} stroke={on ? 'var(--c-accent)' : 'var(--c-text-2)'} strokeWidth="2" strokeLinejoin="round"><path d="M12 3l2.7 5.8 6.3.8-4.6 4.3 1.2 6.2L12 17l-5.600 3.100 1.200-6.200L3 9.600l6.300-.8z" /></svg>;
  function Available({ clean, t = 'light', before }) {
    const chip = (l, on) => <span key={l} style={{ padding: '11px 15px', borderRadius: 22, whiteSpace: 'nowrap', fontSize: s(14), fontWeight: 700, background: on ? 'var(--c-accent-tint)' : 'var(--c-inset)', color: on ? 'var(--c-accent)' : grey }}>{l}</span>;
    return (
      <>
        <Seg on="Available" />
        <div style={{ display: 'flex', gap: 8, width: 700, marginBottom: 10 }}><span style={{ width: 44, height: 44, borderRadius: 22, background: 'var(--c-inset)', display: 'grid', placeItems: 'center' }}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><circle cx="10.500" cy="10.500" r="6.500" /><path d="M15.500 15.500L21 21" /></svg></span>{chip('All')}{chip('Top movers')}{chip('Technology', true)}{chip('Financials')}</div>
        {AV.map(([tk, raw, n, p], i) => { const claimed = tk === 'INFY' && !before; return (
          <div key={tk} style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 56, padding: '3px 4px' }}>
            <span style={{ width: 26, height: 26, flex: '0 0 26px', borderRadius: 13, background: claimed ? 'transparent' : CLAIM[t], color: INK[t], display: 'grid', placeItems: 'center', fontSize: 18, lineHeight: 1 }}>{claimed ? '' : '+'}</span>
            <Disc tk={tk} />
            <span style={{ flex: 1, minWidth: 0 }}><b style={{ display: 'block', fontSize: s(16), fontWeight: 800 }}>{tk}</b><span style={{ fontSize: s(13), color: claimed ? 'var(--c-text)' : grey, fontWeight: claimed ? 600 : 400, lineHeight: 1.25, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{clean && !claimed && n === tk ? null : claimed ? (clean ? 'Claimed' : 'Claimed · fills Mon 2:30 PM GMT') : clean ? n : `${raw} · Technology`}</span></span>
            <b className="dr-num" style={{ fontSize: s(15) }}>${p.toFixed(2)}</b><Star on={i === 2} />
          </div>
        ); })}
      </>
    );
  }
  const CL = [['INFY', 'TEM'], ['SHOP', 'DNUT'], ['LOW', null]];
  function Claims({ clean }) {
    return (
      <>
        <Seg on="Claims" />
        {clean ? (
          <div style={{ borderRadius: 14, background: 'var(--c-surface)', boxShadow: 'inset 0 0 0 1px var(--d-rim)', padding: '0 16px', fontSize: s(15), marginBottom: 8 }}>
            {[['Fills', 'Mon 2:30 PM GMT'], ['Waiver order', '1st of 4', true]].map(([k, v, go]) => <div key={k} style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 50, boxShadow: go ? 'inset 0 1px 0 var(--d-rim)' : 'none' }}><b style={{ flex: 1, fontWeight: 600 }}>{k}</b><b style={{ fontWeight: 800, whiteSpace: 'nowrap' }}>{v}</b>{go ? <Icon d={ICON.right} size={18} width={2} /> : null}</div>)}
          </div>
        ) : (
          <div style={{ borderRadius: 14, background: 'var(--c-surface)', boxShadow: 'inset 0 0 0 1px var(--d-rim)', padding: 16, display: 'flex', alignItems: 'center', gap: 8, fontSize: s(15), marginBottom: 18 }}>
            <span style={{ flex: 1 }}>You’re <b>1st</b> of 4 in the waiver order</span><Icon d={ICON.right} size={18} width={2} />
          </div>
        )}
        {clean ? null : <div style={{ fontSize: 12, fontWeight: 800, letterSpacing: '0.08em', color: grey }}>PENDING</div>}
        {CL.map(([b, sell], i) => (
          <div key={b} style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 68, boxShadow: 'inset 0 -1px 0 var(--d-rim)' }}>
            <span style={{ width: 16, color: grey, fontSize: s(14), textAlign: 'center' }}>{i + 1}</span><Disc tk={b} />
            <span style={{ flex: 1, minWidth: 0 }}><b style={{ display: 'block', fontSize: s(15), fontWeight: 800, whiteSpace: 'nowrap' }}>Buy {b}</b>
              {clean ? (sell ? <b style={{ display: 'block', fontSize: s(15), fontWeight: 800, marginTop: 2, whiteSpace: 'nowrap' }}>Sell {sell}</b> : null) : <span style={{ fontSize: 13, color: grey }}>{sell ? `Selling ${sell} · ` : ''}fills Mon 2:30 PM GMT</span>}</span>
            <svg width="18" height="12" viewBox="0 0 18 12" stroke="var(--c-text-2)" strokeWidth="2" strokeLinecap="round"><path d="M1 1h16M1 6h16M1 11h16" /></svg>
          </div>
        ))}
      </>
    );
  }

  // ── The claim sheet (his words, 2026-12-12: "there is no pricing there so it is hard to figure out what i need to drop") ──
  // BUILD, ClaimComposer.tsx. Since 2026-12-17 (#call-sell-to-buy) a claim that needs a sale opens with one statement in place of the claimed
  // stock's row: BUILD 2 to 5 in sell-to-buy-1217.jsx win wherever the two differ.
  // - Each drop row's `trailing` = quantity × last price, what the whole holding is worth; "–" while there is no price, never $0.00.
  //   Reverses the file's "no amounts" note (12-01). VoiceOver: "Tempus AI, $593.06".
  // - No amount on the stock being claimed: in an equal-stakes league that would be ONE share's price over whole holdings.
  // - The league's name above the rows goes; the close button moves onto the claimed stock's row, so there is no empty line.
  // - Two defects from his recording, 15 frames a second: "+" opens the stock sheet's grey blocks (0.6 s), then its full page for
  //   one frame, then this sheet. It must open here at once. Then a grey block stands in for the list for about 2 s and the sheet
  //   jumps taller. The holdings are known: draw their rows at once, at full height, and let only the amounts arrive.
  //   When no drop turns out to be needed (a freed slot pays), the server's answer replaces them.
  const DROPS = [['AMZN', 'Amazon.com', 'Amazon', 986.4], ['DNUT', 'Krispy Kreme', 'Krispy Kreme', 512.18], ['HIMS', 'Hims & Hers Health, Inc. Class A Common Stock', 'Hims & Hers Health', 846.3], ['KEP', 'Korea Electric Power Corporation Common Stock', 'Korea Electric Power', 902.6], ['MS', 'Morgan Stanley Common Stock', 'Morgan Stanley', 918.22], ['TEM', 'Tempus AI', 'Tempus AI', 593.06]];
  function Sheet({ clean, t = 'light', grey: g, label }) {
    useFonts();
    const mark = (k) => <span style={{ width: 24, height: 24, flex: '0 0 24px', borderRadius: 12, display: 'grid', placeItems: 'center', fontSize: 17, fontWeight: 700, lineHeight: 1, ...(k === '+' ? { background: CLAIM[t], color: INK[t] } : k === '−' ? { background: 'var(--c-loss-fill)', color: 'var(--c-on-you)' } : { boxShadow: 'inset 0 0 0 2px var(--c-border-strong)' }) }}>{k}</span>;
    const X_ = <span style={{ width: 44, height: 44, display: 'grid', placeItems: 'center', marginRight: -10 }}><Icon d={ICON.close} size={20} width={2.2} /></span>;
    const row = (k, tk, n, right) => <div key={tk} style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 60, padding: big ? '8px 0' : 0, boxSizing: 'border-box', boxShadow: 'inset 0 -1px 0 var(--d-rim)' }}>{mark(k)}<Disc tk={tk} /><span style={{ flex: 1, minWidth: 0 }}><b style={{ display: 'block', fontSize: s(15, 1.6), fontWeight: 800 }}>{tk}</b><span style={{ display: 'block', fontSize: s(13, 1.6), color: grey, lineHeight: 1.25 }}>{n}</span></span>{right}</div>;
    return (
      <Screen at="available" time="11:38" before clean={clean} t={t} grey={g} label={label} over={<>
          <div style={{ position: 'absolute', inset: 0, background: 'rgba(8,13,37,0.45)', zIndex: 8 }} />
          <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, zIndex: 9, background: 'var(--c-surface)', borderRadius: '24px 24px 0 0', padding: '8px 20px 40px', color: 'var(--c-text)' }}>
            <div style={{ width: 36, height: 4, borderRadius: 2, background: 'var(--c-border-strong)', margin: `0 auto ${clean ? 8 : 12}px` }} />
            {clean ? null : <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 14, color: grey, marginBottom: 4 }}>League B{X_}</div>}
            {row('+', 'INFY', clean ? 'Infosys' : 'Infosys Limited American Depositary Shares', clean ? X_ : null)}
            {DROPS.map(([tk, raw, n, v]) => row(tk === 'TEM' ? '−' : '', tk, clean ? n : raw, clean ? <b className="dr-num" style={{ fontSize: s(15, 1.6), fontWeight: 800 }}>${v.toFixed(2)}</b> : null))}
            <div style={{ marginTop: 18, minHeight: 52, borderRadius: 26, background: CLAIM[t], color: INK[t], display: 'grid', placeItems: 'center', fontSize: s(17), fontWeight: 700 }}>Claim</div>
          </div>
      </>} />
    );
  }

  const BODY = {
    standings: ['League', () => null, (p) => <><Tabs on="Standings" /><Standings {...p} /></>],
    schedule: ['League', () => null, (p) => <><Tabs on="Schedule" /><Schedule {...p} /></>],
    portfolio: ['Portfolio', null, (p) => <Portfolio {...p} />],
    available: ['Stocks', null, (p) => <Available {...p} />],
    claims: ['Stocks', null, (p) => <Claims {...p} />],
  };
  function Screen({ at, clean, open, t, grey: g, time, label, top = 0, over, before }) {
    useFonts();
    const [tab, , body] = BODY[at];
    return <Phone t={t} grey={g} tab={tab} time={time} top={TOP || top} label={label} over={over}><Header x={X} info={tab !== 'League'} />{body({ clean, open, t, before })}</Phone>;
  }

  const Kept = ({ rows }) => <div style={{ marginTop: 14, maxWidth: 820 }}><b>Small words still on the clean one, and why</b><ul className="b-inv__notes" style={{ marginTop: 6 }}>{rows.map(([k, why]) => <li key={k}><b>{k}:</b> {why}</li>)}</ul></div>;
  const pair = (key, title, props, rows, third) => (
    <React.Fragment key={key}>
      <h3 className="b-sub">{title}</h3>
      <div className="b-concepts">{[fig(`${key}0`, 'Today', <Screen {...props} label={`${title}, today`} />), fig(`${key}1`, 'Clean', <Screen {...props} clean label={`${title}, cleaned`} />), third ? fig(`${key}2`, third[0], <Screen {...props} {...third[1]} clean label={`${title}, ${third[0]}`} />) : null].filter(Boolean)}</div>
      <Kept rows={rows} />
      {CHECKS ? <div className="b-concepts">{[fig(`${key}g`, 'Check grey', <Screen {...props} clean grey label="grey" />), fig(`${key}d`, 'Check dark', <Screen {...props} clean t="dark" label="dark" />)]}</div> : null}
    </React.Fragment>
  );
  const Call = ({ id, tab, job, children, decided }) => (
    <section className="b-sec" id={id} aria-labelledby={`${id}-h`}>
      <header className="b-sec__head"><span className="b-sec__n b-sec__n--code">{tab}</span><div><h2 id={`${id}-h`}>Your call: {tab} without the small lines</h2><p className="b-job">{job}</p></div></header>
      {children}
      <p style={{ marginTop: 18 }}>{decided ? <><b>Decided (2026-12-12):</b> {decided} Build follows the BUILD block in lean-tabs-1212.jsx.</> : <><b>Answer with:</b> yes, or name what to change.</>}</p>
    </section>
  );
  // The parts, for #call-sell-to-buy.
  window.KSLT = { Disc, Star, CLAIM, INK };
  window.KSLeanLeagueArchived = () => (
    <Call decided="“yes to league”." id="call-lean-league" tab="League" job="The column labels, “Through Week 3” and the playoffs line are gone.">
      {pair('st', 'Standings', { at: 'standings', time: '11:31' }, [['None', 'place, crest, name, record and season gain, the same as on Home.']])}
      {pair('sc', 'Schedule, scrolled down', { at: 'schedule', time: '4:38', top: 170 }, [['“W4”, “Live”', 'which week it is, and which one is being played now.'], ['Not kept: the playoffs line', 'the number of playoff teams is in League settings.']])}
    </Call>
  );
  window.KSLeanPortfolioArchived = () => (
    <Call decided="“yes”." id="call-lean-portfolio" tab="Portfolio" job="The labels over the value and over the list are gone.">
      {pair('pf', 'Portfolio', { at: 'portfolio', time: '10:12' }, [
        ['“today”, “since the draft”', 'two amounts, one over the other; the words tell them apart.'],
        ['Company and shares', 'how much of each stock you own.'],
        ['“5 of 6 slots invested”', 'only when a slot is empty (the last phone). With every slot filled, it’s gone.'],
        ['“Market data provided by Alpaca”', 'at the very bottom, below this picture. It credits where our prices come from.'],
      ], ['Clean, one slot empty', { open: true }])}
    </Call>
  );
  window.KSLeanStocksArchived = () => (
    <Call decided="“yes”, with no price on the stock being claimed." id="call-lean-stocks" tab="Stocks" job="Every stock gets one short line, a claim gets none, and the stocks you could drop now show what they’re worth.">
      {pair('av', 'Available (your recording)', { at: 'available', time: '11:38' }, [
        ['Company name', 'what the ticker is, as people say it: “Microsoft”, not “Microsoft Corporation - Common Stock”.'],
        ['GOOG and GOOGL both say “Alphabet”', 'they’re two kinds of share in the same company; the ticker tells them apart.'],
        ['Not kept: the category', 'the buttons on top already sort by it. You picked this row with the category on it in November.'],
        ['“Claimed”', 'that you already asked for it. When it goes through is on the Claims tab.'],
        ['The category, in leagues with category slots', 'there it decides which slot a stock can fill.'],
      ])}
      <h3 className="b-sub">Picking what to drop</h3>
      <div className="b-concepts">{[fig('dr0', 'Today', <Sheet label="Claim sheet today" />), fig('dr1', 'Clean', <Sheet clean label="Claim sheet with stock values" />)]}</div>
      <Kept rows={[
        ['The amounts', 'what you asked for: what your whole holding is worth, so what dropping it frees up.'],
        ['No amount on INFY', '$12.89 is one share. Beside whole holdings it would look like a bargain.'],
      ]} />
      {CHECKS ? <div className="b-concepts">{[fig('drg', 'Check grey', <Sheet clean grey label="grey" />), fig('drd', 'Check dark', <Sheet clean t="dark" label="dark" />)]}</div> : null}
      {pair('cl', 'Claims', { at: 'claims', time: '11:39' }, [
        ['“Fills, Mon 2:30 PM GMT”', 'when your claims go through, said once for all of them. “GMT” stays because you asked for the time zone to always be named.'],
        ['Not kept: “PENDING”', 'you chose to keep it on December 9. It’s a sub header, so it’s gone here; say so if you still want it.'],
      ])}
    </Call>
  );
})();

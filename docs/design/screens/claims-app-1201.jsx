// Stockpile key-screens board — "Your call: the claim composer and the report's days" (2026-12-01).
// Stocks tab part 3, workstream 7 (the claims app). From the Planner's answers, point 13 of
// docs/plans/2026-11-18-stocks-tab.md (PR #655). Extends #call-stocks-tab-lists (the composer: the trade review
// re-labelled), #call-claims-order and #call-league-activity (the Claims report). One label per option; every new
// word is a PROPOSAL for his yes. Four calls (G2, G3, G4, G7) and two checks with no call (G5, G8).
//   G2 · tier/category league, nothing held can pay: the reason where the choice would be.
//   G3 · per-slot league, a named sale: the Buy line says what will happen, no shares or dollars from the last close.
//   G4 · per-slot league, paid from a slot already freed: the live trade review's own words fit; no new line.
//   G7 · the Claims report's day picker, opened: only the days the server says have a report.
//   G5 · the pending number in "Claims" (his pick: "Claims (with the number pending)").
//   G8 · Standings, Schedule, Playoffs, Activity, History at his text size.
// Review notes sit under the phones.
(function () {
  const { Icon, ICON } = window.KSKit;
  const GN = window.KSGN;
  const { Fit } = GN;
  const Th = ({ t, children }) => <div className={`dr dir-a${t === 'light' ? ' dir-a-light' : ''}`}>{children}</div>;
  const k = (x, cap) => Math.min(x, cap || x);
  const fs = (px, x, cap = 1.3, lh = 1.28) => ({ fontSize: Math.round(px * k(x, cap)), lineHeight: `${Math.round(px * lh * k(x, cap))}px` });
  const AX5 = 3.1;
  const CLAIM = { light: '#A34C1B', dark: '#F9A781' };
  const FILLS = 'fills Mon 9:30 AM ET';
  const NW = ({ children }) => <span style={{ whiteSpace: 'nowrap' }}>{children}</span>;
  const STORE = 'M4.5 4h15l1.5 5H3z M3 9c0 1.5 1.1 2.5 2.5 2.5S8 10.5 8 9c0 1.5 1.1 2.5 2.5 2.5S13 10.5 13 9c0 1.5 1.1 2.5 2.5 2.5S18 10.5 18 9c0 1.5 1.1 2.5 2.5 2.5 M5 11.5V20h14v-8.5 M10 20v-5h4v5';

  function OS() {
    return <div className="ks-os"><span>9:41</span><span className="ks-os__island" /><span className="ks-os__icons"><span className="ks-os__bars"><i /><i /><i /><i /></span><span className="ks-os__batt"><i /></span></span></div>;
  }
  function Phone({ t = 'light', label, grey, tab, children }) {
    return (
      <Th t={t}>
        <div className="ks-device" role="img" aria-label={label} style={{ filter: grey ? 'grayscale(1)' : 'none' }}>
          <OS />
          <div style={{ position: 'absolute', top: 54, left: 0, right: 0, bottom: tab ? 78 : 0, padding: '0 16px', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>{children}</div>
          {tab ? <TabBar on={tab} /> : null}
          <span className="ks-home-ind" style={{ zIndex: 6 }} />
        </div>
      </Th>
    );
  }
  function TabBar({ on }) {
    const tb = (d, l) => <span key={l} style={{ display: 'grid', justifyItems: 'center', gap: 2, color: l === on ? 'var(--c-accent)' : 'var(--c-text-2)', fontSize: 10, fontWeight: 600 }}><Icon d={d} size={22} width={2} />{l}</span>;
    return <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 78, background: 'var(--c-bg)', borderTop: '1px solid var(--c-border)', display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', paddingTop: 8, zIndex: 3 }}>{tb(ICON.home, 'Home')}{tb(ICON.matchup, 'Matchup')}{tb(ICON.league, 'League')}{tb(ICON.portfolio, 'Portfolio')}{tb(STORE, 'Stocks')}</div>;
  }
  const Disc = ({ sym }) => <span style={{ width: 40, height: 40, flex: '0 0 40px', borderRadius: 20, background: 'var(--c-inset)', display: 'grid', placeItems: 'center', fontSize: sym.length > 3 ? 9.5 : 10.5, fontWeight: 800, color: 'var(--c-text)' }}>{sym}</span>;
  const Row = ({ x, a, b }) => <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '10px 0', borderBottom: '1px solid var(--c-border)', ...fs(15, x) }}><span style={{ color: 'var(--c-text-2)', flex: '0 0 auto' }}>{a}</span><span style={{ color: 'var(--c-text)', fontWeight: 600, textAlign: 'right' }}>{b}</span></div>;
  const Label = ({ x, children }) => <span style={{ ...fs(11, x), fontWeight: 800, letterSpacing: 1, color: 'var(--c-text-2)', margin: '14px 0 4px' }}>{children}</span>;
  function ClaimBtn({ t, x, off }) {
    return <span style={{ display: 'grid', placeItems: 'center', minHeight: 50, borderRadius: 25, background: CLAIM[t], color: t === 'light' ? '#fff' : '#080D25', opacity: off ? 0.4 : 1, ...fs(17, x), fontWeight: 800, marginBottom: 26, textAlign: 'center', padding: '0 12px' }}><span>Claim · <NW>{FILLS}</NW></span></span>;
  }
  function Top({ x, league, sym }) {
    return (
      <>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 0 6px' }}>
          <span style={{ ...fs(15, x), color: 'var(--c-text-2)' }}>{league}</span>
          <span style={{ color: 'var(--c-text-2)', display: 'grid' }}><Icon d={ICON.close} size={22} width={2.2} /></span>
        </div>
        <b style={{ ...fs(28, x, 1.2), color: 'var(--c-text)', margin: '4px 0 8px' }}>Claim {sym}</b>
      </>
    );
  }
  const Sale = ({ x, sym, line }) => (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 0', borderBottom: '1px solid var(--c-border)' }}>
      <Disc sym={sym} />
      <span style={{ flex: 1, display: 'grid' }}><b style={{ ...fs(15, x), color: 'var(--c-text)' }}>Selling {sym}</b><span className="dr-num" style={{ ...fs(13, x), color: 'var(--c-text-2)' }}>{line}</span></span>
      <span style={{ color: 'var(--c-text-2)', display: 'grid' }}><Icon d={ICON.right} size={14} width={2.4} /></span>
    </div>
  );

  // ── G2 · nothing held can pay (Tier Cup, a price-tier league). ──
  const G2_LINE = {
    a: 'None of your sales would make room for AMGN.',
    b: <>AMGN needs a <NW>$100–$200 slot</NW>. None of yours is.</>,
  };
  function G2({ t = 'light', x = 1, v, grey, label }) {
    return (
      <Phone t={t} grey={grey} label={label}>
        <Top x={x} league="Tier Cup" sym="AMGN" />
        <Row x={x} a="Buy" b="1 AMGN" />
        <Row x={x} a="Price" b="Monday’s opening price" />
        <Row x={x} a="Last close" b="$187.20 · Fri" />
        <Label x={x}>PAID BY</Label>
        <div style={{ padding: '12px 2px', ...fs(15, x), color: 'var(--c-text)', fontWeight: 600, borderBottom: '1px solid var(--c-border)' }}>{G2_LINE[v]}</div>
        <div style={{ flex: 1 }} />
        <ClaimBtn t={t} x={x} off />
      </Phone>
    );
  }

  // ── G3 · per-slot (Stock Scudetto, $2,000 a slot), a named sale. ──
  const G3_BUY = { a: 'AMGN, with all of the NVDA sale', b: 'As much AMGN as the NVDA sale buys' };
  function G3({ t = 'light', x = 1, v, grey, label }) {
    return (
      <Phone t={t} grey={grey} label={label}>
        <Top x={x} league="Stock Scudetto" sym="AMGN" />
        <Row x={x} a="Buy" b={G3_BUY[v]} />
        <Row x={x} a="Price" b="Monday’s opening price" />
        <Row x={x} a="Last close" b="$187.20 · Fri" />
        <Label x={x}>PAID BY</Label>
        <Sale x={x} sym="NVDA" line="All you hold · $1,492.40 at Fri close" />
        <div style={{ flex: 1 }} />
        <ClaimBtn t={t} x={x} />
      </Phone>
    );
  }
  // ── G4 · per-slot, paid from a slot already freed (the NVDA sale already done, its cash in the slot). ──
  function G4({ t = 'light', x = 1, grey, label }) {
    return (
      <Phone t={t} grey={grey} label={label}>
        <Top x={x} league="Stock Scudetto" sym="AMGN" />
        <Row x={x} a="Buy" b="$1,492.40 of AMGN" />
        <Row x={x} a="Price" b="Monday’s opening price" />
        <Row x={x} a="Last close" b="$187.20 · Fri" />
        <Row x={x} a="Paid from" b="NVDA slot · $1,492.40" />
        <div style={{ flex: 1 }} />
        <ClaimBtn t={t} x={x} />
      </Phone>
    );
  }

  // ── G7 · the Claims report's day picker, opened. Only report days: no Tue Nov 24, no Thu Nov 26. ──
  const DAYS = ['Mon, Nov 30', 'Fri, Nov 27', 'Wed, Nov 25', 'Mon, Nov 23', 'Fri, Nov 20', 'Thu, Nov 19'];
  function Report({ x }) {
    const card = (who, place, buy, sell) => (
      <div style={{ display: 'grid', gap: 6, padding: '10px 12px', borderRadius: 12, background: 'var(--c-surface)', boxShadow: 'inset 0 0 0 1px var(--c-rim)', marginBottom: 8 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between' }}><b style={{ ...fs(15, x), color: 'var(--c-text)' }}>{who}</b><span style={{ ...fs(13, x), color: 'var(--c-text-2)', fontWeight: 600 }}>{place}</span></div>
        <span style={{ ...fs(14, x), color: 'var(--c-text-2)' }}><b style={{ color: 'var(--c-accent)' }}>+</b> Bought <b style={{ color: 'var(--c-text)' }}>{buy}</b></span>
        <span style={{ ...fs(14, x), color: 'var(--c-text-2)' }}>− Sold <b style={{ color: 'var(--c-text)' }}>{sell}</b></span>
      </div>
    );
    return (
      <>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr auto 1fr', alignItems: 'center', padding: '8px 0 10px' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2, color: 'var(--c-accent)', ...fs(16, x), fontWeight: 600 }}><Icon d={ICON.left} size={18} width={2.4} />League</span>
          <b style={{ ...fs(17, x), color: 'var(--c-text)', whiteSpace: 'nowrap' }}>Claims report</b><span />
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 12 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--c-accent)', ...fs(15, x), fontWeight: 700 }}><NW>Mon, Nov 30</NW><span style={{ display: 'grid', transform: 'rotate(90deg)' }}><Icon d={ICON.right} size={13} width={2.6} /></span></span>
        </div>
        {card('Paolo M.', 'Priority: 1st', 'AMD', 'QCOM')}
        {card('Roberto B.', 'Priority: 3rd', 'AMGN', 'DIS')}
      </>
    );
  }
  function G7({ t = 'light', x = 1, v, grey, label }) {
    const item = (d, i) => (
      <div key={d} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: v === 'a' ? '11px 14px' : '14px 4px', borderTop: i ? '1px solid var(--c-border)' : 'none', ...fs(16, x), color: 'var(--c-text)' }}>
        <span style={{ width: 18, color: 'var(--c-accent)', display: 'grid' }}>{i === 0 ? <Icon d={ICON.check} size={16} width={2.6} /> : null}</span><NW>{d}</NW>
      </div>
    );
    return (
      <Phone t={t} grey={grey} label={label}>
        <Report x={x} />
        <div style={{ position: 'absolute', inset: 0, background: v === 'a' ? 'rgba(8,12,28,.12)' : 'rgba(8,12,28,.42)' }} />
        {v === 'a' ? (
          <div style={{ position: 'absolute', right: 16, top: x > 1 ? 100 : 92, width: x > 1 ? 300 : 230, borderRadius: 14, background: 'var(--c-surface)', boxShadow: '0 14px 40px rgba(0,0,0,.28), inset 0 0 0 1px var(--c-rim)', overflow: 'hidden' }}>
            {DAYS.map(item)}
          </div>
        ) : (
          <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, borderRadius: '22px 22px 0 0', background: 'var(--c-bg)', padding: '10px 20px 40px', boxShadow: '0 -8px 30px rgba(0,0,0,.25)' }}>
            <div style={{ display: 'flex', justifyContent: 'center' }}><span style={{ width: 38, height: 5, borderRadius: 3, background: 'var(--c-border-strong)' }} /></div>
            <div style={{ display: 'flex', margin: '6px 0 4px' }}><span style={{ width: 32, height: 32, borderRadius: 16, background: 'var(--c-inset)', display: 'grid', placeItems: 'center', color: 'var(--c-text)' }}><Icon d={ICON.close} size={15} width={2.6} /></span></div>
            {DAYS.map(item)}
          </div>
        )}
      </Phone>
    );
  }

  // ── G5 · the pending number in "Claims". ──
  function G5({ t = 'light', x = 1, n = 3, label }) {
    return (
      <Phone t={t} label={label} tab="Stocks">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px 0 10px' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 12px', borderRadius: 20, boxShadow: 'inset 0 0 0 1.5px var(--c-border-strong)', ...fs(16, x), fontWeight: 600, color: 'var(--c-text)' }}>Tier Cup<Icon d={ICON.chevron} size={13} width={2.4} /></span>
          <span style={{ width: 36, height: 36, borderRadius: 18, background: 'var(--c-you)', color: '#fff', display: 'grid', placeItems: 'center', fontSize: 13, fontWeight: 700 }}>RB</span>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', padding: 3, borderRadius: 10, background: 'var(--c-inset)', ...fs(14, x), fontWeight: 600 }}>
          {['Available', 'Watching', 'Claims'].map((l) => (
            <span key={l} style={{ textAlign: 'center', padding: '7px 2px', borderRadius: 8, background: l === 'Available' ? 'var(--c-surface)' : 'transparent', color: l === 'Available' ? 'var(--c-text)' : 'var(--c-text-2)', whiteSpace: 'nowrap', display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 5 }}>
              {l}{l === 'Claims' && n ? <span className="dr-num" style={{ minWidth: Math.round(18 * k(x, 1.3)), padding: '0 5px', borderRadius: 9, background: 'var(--c-text-2)', color: 'var(--c-bg)', ...fs(12, x), fontWeight: 800, textAlign: 'center' }}>{n}</span> : null}
            </span>
          ))}
        </div>
      </Phone>
    );
  }
  // ── G8 · five League tabs: measured on the page; the row scrolls sideways when it doesn't fit (SegmentTabs). ──
  function G8({ t = 'light', x = 1, label }) {
    return (
      <Phone t={t} label={label} tab="League">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px 0 10px' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 12px', borderRadius: 20, boxShadow: 'inset 0 0 0 1.5px var(--c-border-strong)', ...fs(16, x), fontWeight: 600, color: 'var(--c-text)' }}>Tier Cup<Icon d={ICON.chevron} size={13} width={2.4} /></span>
        </div>
        <div className="g8-row" style={{ display: 'flex', gap: 22, whiteSpace: 'nowrap', overflow: 'hidden', padding: '0 2px' }}>
          {['Standings', 'Schedule', 'Playoffs', 'Activity', 'History'].map((l) => (
            <span key={l} style={{ ...fs(15, x), fontWeight: l === 'Playoffs' ? 800 : 700, color: l === 'Playoffs' ? 'var(--c-text)' : 'var(--c-text-2)', paddingBottom: 6, position: 'relative', flexShrink: 0 }}>{l}{l === 'Playoffs' ? <span style={{ position: 'absolute', left: '50%', bottom: 0, width: 18, height: 3, marginLeft: -9, borderRadius: 2, background: 'var(--c-accent)' }} /> : null}</span>
          ))}
        </div>
      </Phone>
    );
  }

  const fig = (key, cap, node, note) => (
    <figure key={key} className="b-fig b-fig--inv" style={{ margin: 0 }}><Fit>{node}</Fit><figcaption><b>{cap}</b>{note ? <span className="b-annot">Review note: {note}</span> : null}</figcaption></figure>
  );
  const Grid = ({ children }) => <div className="b-concepts b-concepts--three">{children}</div>;
  const Sub = ({ children }) => <h3 className="b-sub">{children}</h3>;

  function CallClaimsApp({ archived = false, decidedNote }) {
    return (
      <section className="b-sec" id="call-claims-app" aria-labelledby="call-claims-app-h">
        <header className="b-sec__head">
          <span className="b-sec__n b-sec__n--code">Claims</span>
          <div>
            <h2 id="call-claims-app-h">{archived ? 'Decided: the claim composer and the report’s days' : 'Your call: the claim composer and the report’s days'}</h2>
            <p className="b-job">Four small calls on claiming, and two checks. Every new word is a proposal for your yes.</p>
          </div>
        </header>
        <ul className="b-inv__notes">
          <li><b>G2 · when none of your stocks can pay.</b> In a tier or category league, only a sale that frees a slot the stock fits can pay. When none does, the reason sits where the sales would be, and Claim stays grey. <b>A:</b> “None of your sales would make room for AMGN.” <b>B:</b> “AMGN needs a $100–$200 slot. None of yours is.” (in a category league, “a Tech slot”). <b>Recommended: B</b>: it says why, so you know what to sell first.</li>
          <li><b>G3 · how much you buy, per-slot leagues.</b> The whole sale buys the stock at the open, and both prices are Monday’s, so no number is shown (a number from Friday’s close would pass yesterday’s price off as today’s). The Buy line: <b>A:</b> “AMGN, with all of the NVDA sale”. <b>B:</b> “As much AMGN as the NVDA sale buys”. <b>Recommended: A</b>, shorter, and it names both halves of the swap. Budget and tier leagues keep “1 AMGN”.</li>
          <li><b>G4 · paid from a slot already freed.</b> The live trade review already says it, and fits: Buy “$1,492.40 of AMGN” (the cash is known, the shares aren’t, so no share count) and “Paid from · NVDA slot · $1,492.40”. No new words, nothing to pick.</li>
          <li><b>G7 · the report’s day picker, opened.</b> It lists only the days with a report (here no Tuesday or Thursday: nothing went through), newest first, the shown day ticked. <b>A:</b> a menu dropping from the date. <b>B:</b> a sheet from the bottom. <b>Recommended: A</b>: it’s the iPhone’s own pick-one control, and the report stays in view. No new words.</li>
          <li><b>G5 · check:</b> “Claims” carries the number pending as a small count beside the word, as your pick said; with none it is plain “Claims”. It fits at your text size.</li>
          <li><b>G8 · check:</b> five don’t fit on one line at either size, measured on this page: the labels need 399pt in a 370pt row at the default size, and 502pt at your text size. The row already scrolls sideways when it’s wider than the screen (four do at XL today), so no label is cut or squeezed; History sits just past the right edge until you swipe. One thing for the build to confirm: when a tab off the edge is chosen, the row scrolls it into view.</li>
          <li><b>New words, for your yes:</b> G2’s line (A or B), G3’s Buy line (A or B). Everything else is words that already exist.</li>
          <li>{archived ? decidedNote : <><b>Answer with:</b> G2 A or B, G3 A or B, G7 A or B, and yes to the words.</>}</li>
        </ul>

        <Sub>G2 · when none of your stocks can pay</Sub>
        <Grid>{[
          fig('g2a', 'G2 · A', <G2 v="a" label="Claim composer, no sale can pay, line A" />),
          fig('g2b', 'G2 · B', <G2 v="b" label="Claim composer, no sale can pay, line B" />, 'Claim stays grey: there is nothing to claim with.'),
          fig('g2bx', 'G2 · B, your text size', <G2 v="b" x={AX5} label="Claim composer, line B, largest text size" />),
          fig('g2bd', 'G2 · B, Dark', <G2 v="b" t="dark" label="Claim composer, line B, Dark" />),
          fig('g2bg', 'G2 · B, the whole screen grey', <G2 v="b" grey label="Claim composer, line B, greyscale" />, 'The grey Claim still reads as off by its faded fill.'),
        ]}</Grid>

        <Sub>G3 · how much you buy, per-slot leagues</Sub>
        <Grid>{[
          fig('g3a', 'G3 · A', <G3 v="a" label="Claim composer, per-slot league, Buy line A" />),
          fig('g3b', 'G3 · B', <G3 v="b" label="Claim composer, per-slot league, Buy line B" />),
          fig('g3ax', 'G3 · A, your text size', <G3 v="a" x={AX5} label="Buy line A, largest text size" />),
          fig('g3ad', 'G3 · A, Dark', <G3 v="a" t="dark" label="Buy line A, Dark" />),
          fig('g3ag', 'G3 · A, the whole screen grey', <G3 v="a" grey label="Buy line A, greyscale" />),
        ]}</Grid>

        <Sub>G4 · paid from a slot already freed</Sub>
        <Grid>{[
          fig('g4', 'G4 · the live review’s words', <G4 label="Claim composer, paid from a freed slot" />, '“$1,492.40 of AMGN” and “Paid from · NVDA slot” are the trade review’s own.'),
          fig('g4x', 'G4 · your text size', <G4 x={AX5} label="Paid from a freed slot, largest text size" />),
          fig('g4d', 'G4 · Dark', <G4 t="dark" label="Paid from a freed slot, Dark" />),
        ]}</Grid>

        <Sub>G7 · the report’s day picker, opened</Sub>
        <Grid>{[
          fig('g7a', 'G7 · A, a menu', <G7 v="a" label="Claims report, day menu open: only report days" />, 'Six report days; Tue Nov 24 and Thu Nov 26 had none, so they aren’t there.'),
          fig('g7b', 'G7 · B, a sheet', <G7 v="b" label="Claims report, day sheet open" />),
          fig('g7ax', 'G7 · A, your text size', <G7 v="a" x={AX5} label="Day menu, largest text size" />),
          fig('g7ad', 'G7 · A, Dark', <G7 v="a" t="dark" label="Day menu, Dark" />),
          fig('g7ag', 'G7 · A, the whole screen grey', <G7 v="a" grey label="Day menu, greyscale" />, 'The shown day is marked by its tick, not by colour.'),
        ]}</Grid>

        <Sub>G5 · check: the number in “Claims”</Sub>
        <Grid>{[
          fig('g5', 'Three pending', <G5 label="The switch: Available, Watching, Claims with 3" />),
          fig('g5x', 'Three pending, your text size', <G5 x={AX5} label="The switch with the count, largest text size" />),
          fig('g5n', 'None pending', <G5 n={0} label="The switch, no claims pending" />),
        ]}</Grid>

        <Sub>G8 · check: five League tabs</Sub>
        <Grid>{[
          fig('g8', 'Default size', <G8 label="League tabs with Playoffs, default size" />, 'Measured: 399pt of tabs in a 370pt row, so the row scrolls.'),
          fig('g8x', 'Your text size', <G8 x={AX5} label="League tabs with Playoffs, largest text size" />, 'Measured: 502pt in 370pt; two and a half tabs past the edge.'),
        ]}</Grid>
      </section>
    );
  }

  window.KSClaimsApp = () => <CallClaimsApp />;
  window.KSClaimsAppArchived = () => null;
})();

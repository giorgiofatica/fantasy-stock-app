// Stockpile key-screens board — the four first-visit walkthroughs (2026-12-01). Four calls: Stocks, the draft room,
// Matchup, Portfolio. Plan docs/plans/2026-12-01-first-visit-walkthroughs.md ("all four, approved"), in the form he
// picked on #call-walkthrough-form: "pop up A, info C" (the info popup; the "i" in the top bar, left of his mark).
// Each walkthrough has a version only where its screen truly behaves differently by format (a budget, price tiers,
// Equal stakes; category slots exist only with price tiers today). His approved lines are reused word for
// word (lib/game/infoPopups.ts LINE_*, lib/shell/firstTimeTipPolicy.ts); every other line is NEW and counted. The Stocks
// walkthrough holds what left the claim composer (#call-claims-app), and says none of what the composer shows.
// Pictures are drawn from the app's own pieces. Review notes sit under the phones.
(function () {
  const { Icon, ICON } = window.KSKit;
  const GN = window.KSGN;
  const { Fit } = GN;
  const Th = ({ t, children }) => <div className={`dr dir-a${t === 'light' ? ' dir-a-light' : ''}`}>{children}</div>;
  const k = (x, cap) => Math.min(x, cap || x);
  const fs = (px, x, cap = 1.3, lh = 1.3) => ({ fontSize: Math.round(px * k(x, cap)), lineHeight: `${Math.round(px * lh * k(x, cap))}px` });
  const AX5 = 3.1;
  const CLAIM = { light: '#A34C1B', dark: '#F9A781' };
  const STORE = 'M4.5 4h15l1.5 5H3z M3 9c0 1.5 1.1 2.5 2.5 2.5S8 10.5 8 9c0 1.5 1.1 2.5 2.5 2.5S13 10.5 13 9c0 1.5 1.1 2.5 2.5 2.5S18 10.5 18 9c0 1.5 1.1 2.5 2.5 2.5 M5 11.5V20h14v-8.5 M10 20v-5h4v5';
  const INFO = 'M12 3a9 9 0 1 1 0 18a9 9 0 0 1 0-18z M12 10.5v6 M12 7.4v.2';
  const NW = ({ children }) => <span style={{ whiteSpace: 'nowrap' }}>{children}</span>;

  // ── His approved lines, word for word ──
  const LINE_MATCHUP = 'Each week you play one team, and the bigger dollar gain wins. The best records make the playoffs.';
  const LINE_EQUAL = 'Every pick is the same dollar amount, so a cheap stock counts as much as an expensive one.';
  const LINE_TIERS = 'One share per pick. Each slot takes stocks in its own price range.';
  const LINE_CAP = "One share per pick. Your shares together can't cost more than the cap.";
  const TIP_WEEK = "Your week runs Monday's open to Friday's close. Best performance wins.";
  const TIP_TIME = "Out of time? We pick for you: your queue first, then the best stock that fits your league's rules.";
  const RULE = { budget: LINE_CAP, tiers: LINE_TIERS, equal: LINE_EQUAL };
  // ── NEW lines (proposals) ──
  const NEW = {
    buy: 'While the market’s open, tap + to buy.',
    claim: 'After the close, + makes a claim. Claims fill at the next open, in waiver order.',
    dropBudget: 'Not enough budget? Drop a stock to free its cash.',
    dropTiers: 'No free slot it fits? Drop a stock from one it fits.',
    dropEqual: 'Every slot full? Drop a stock. Its whole sale goes into the new one.',
    category: 'Some slots also take only one category.',
    saleBudget: 'A sale puts its cash back in your budget.',
    saleTiers: 'A sale frees its slot for another stock in that range.',
    sellOpen: 'Sell any time the market’s open.',
  };
  // An existing approved line (moneyCopy aSlotHoldsOneStock), reused for an equal-dollars Portfolio.
  const SALE_EQUAL = 'A slot holds one stock, so you sell the whole position. The cash stays in this slot to reinvest.';
  const words = (s) => s.replace(/[.,?:;’']/g, ' ').split(/\s+/).filter(Boolean).length;

  // ── Pictures: small, built from the app's own pieces ──
  const Box = ({ children }) => <div style={{ borderRadius: 16, background: 'var(--c-inset)', padding: '14px 14px', display: 'grid', gap: 8 }} role="img" aria-label="Picture">{children}</div>;
  const Chip = ({ children, tone }) => <span style={{ padding: '6px 10px', borderRadius: 10, background: tone || 'var(--c-surface)', boxShadow: 'inset 0 0 0 1px var(--c-rim)', fontSize: 13, fontWeight: 700, color: 'var(--c-text)', whiteSpace: 'nowrap' }}>{children}</span>;
  const Dot = ({ c, ink, ch }) => <span style={{ width: 26, height: 26, flex: '0 0 26px', borderRadius: 13, background: c, color: ink || '#fff', display: 'grid', placeItems: 'center', fontWeight: 800, fontSize: 16 }}>{ch}</span>;
  const Line = ({ lead, sym, right, faded }) => (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px', borderRadius: 12, background: 'var(--c-surface)', boxShadow: 'inset 0 0 0 1px var(--c-rim)', opacity: faded ? 0.5 : 1 }}>
      {lead}<b style={{ color: 'var(--c-text)', fontSize: 15 }}>{sym}</b><span style={{ flex: 1 }} />{right}
    </div>
  );
  function Pic({ kind, t = 'light' }) {
    const plus = <Dot c="var(--c-accent)" ink="var(--c-on-accent)" ch="+" />;
    const claimPlus = <Dot c={CLAIM[t]} ink={t === 'light' ? '#fff' : '#080D25'} ch="+" />;
    const minus = <Dot c="var(--c-loss-fill)" ink="var(--c-on-you)" ch="−" />;
    const muted = (s) => <span style={{ fontSize: 13, color: 'var(--c-text-2)', fontWeight: 600 }}>{s}</span>;
    switch (kind) {
      case 'buy': return <Box><Line lead={plus} sym="AMGN" right={<b className="dr-num" style={{ fontSize: 14, color: 'var(--c-text)' }}>$187.20</b>} /></Box>;
      // The sell page's picture: the same row led by the sale's red − (Giorgio, 2026-12-05, #call-walkthrough-sell "B";
      // the 12-01 board first drew the buy picture here).
      case 'sell': return <Box><Line lead={minus} sym="AMGN" right={<b className="dr-num" style={{ fontSize: 14, color: 'var(--c-text)' }}>$187.20</b>} /></Box>;
      // No 1/2 numbers (the Planner, 12-01): the line covers the picture, so it is hidden from VoiceOver; ordering your own
      // claims is taught on Claims itself.
      // The fill time is the app's own next opening in the phone's zone (the Planner, 12-05; hours WS4), drawn as his phone shows it.
      case 'claim': return <Box><Line lead={claimPlus} sym="AMGN" right={muted(<NW>fills Mon 6:30 AM PT</NW>)} /><Line lead={claimPlus} sym="SHOP" right={muted(<NW>fills Mon 6:30 AM PT</NW>)} /></Box>;
      case 'drop': return <Box><Line lead={claimPlus} sym="AMGN" /><Line lead={minus} sym="DIS" /></Box>;
      case 'budget': return <Box><div style={{ height: 14, borderRadius: 7, background: 'var(--c-surface)', boxShadow: 'inset 0 0 0 1px var(--c-rim)', overflow: 'hidden' }}><div style={{ width: '72%', height: '100%', background: 'var(--c-accent)' }} /></div><div style={{ display: 'flex', gap: 6 }}><Chip>AMGN</Chip><Chip>DIS</Chip><Chip>KO</Chip><Chip>PYPL</Chip></div></Box>;
      case 'tiers': return <Box><div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}><Chip>$0–$100</Chip><Chip tone="var(--c-accent-tint)">$100–$200 · AMGN</Chip><Chip>$200+</Chip></div></Box>;
      case 'tiersCat': return <Box><div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}><Chip>$0–$100</Chip><Chip tone="var(--c-accent-tint)">$100–$200 · AMGN</Chip><Chip>Health</Chip><Chip>Tech</Chip></div></Box>;
      case 'equal': return <Box><div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>{['NVDA', 'KO', 'AMGN'].map((s) => <div key={s} style={{ display: 'grid', gap: 6, justifyItems: 'center' }}><div style={{ width: '100%', height: 44, borderRadius: 8, background: 'var(--c-accent)' }} /><b style={{ fontSize: 13, color: 'var(--c-text)' }}>{s}</b></div>)}</div></Box>;
      case 'clock': return <Box><div style={{ display: 'flex', alignItems: 'center', gap: 12 }}><span style={{ width: 52, height: 52, borderRadius: 26, boxShadow: 'inset 0 0 0 4px var(--c-loss-fill)', display: 'grid', placeItems: 'center', fontWeight: 800, color: 'var(--c-text)' }} className="dr-num">0:00</span><div style={{ flex: 1, display: 'grid', gap: 6 }}><Line lead={<Dot c="var(--c-inset)" ink="var(--c-text)" ch="1" />} sym="NVDA" /><Line lead={<Dot c="var(--c-inset)" ink="var(--c-text)" ch="2" />} sym="AMD" faded /></div></div></Box>;
      case 'week': return <Box><div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 6 }}>{['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].map((d) => <div key={d} style={{ display: 'grid', gap: 4, justifyItems: 'center' }}><div style={{ width: '100%', height: 28, borderRadius: 6, background: 'var(--c-accent)' }} /><b style={{ fontSize: 12, color: 'var(--c-text)' }}>{d}</b></div>)}</div></Box>;
      case 'match': return <Box><Line lead={<Dot c="var(--c-you)" ch="RB" />} sym="You" right={<b className="dr-num" style={{ fontSize: 14, color: 'var(--c-gain)' }}>+$412.30</b>} /><Line lead={<Dot c="var(--c-inset)" ink="var(--c-text)" ch="PM" />} sym="Paolo M." right={<b className="dr-num" style={{ fontSize: 14, color: 'var(--c-gain)' }}>+$268.10</b>} faded /></Box>;
      case 'saleBudget': return <Box><Line lead={minus} sym="DIS" /><div style={{ height: 14, borderRadius: 7, background: 'var(--c-surface)', boxShadow: 'inset 0 0 0 1px var(--c-rim)', overflow: 'hidden' }}><div style={{ width: '58%', height: '100%', background: 'var(--c-accent)' }} /></div></Box>;
      case 'saleTiers': return <Box><Line lead={minus} sym="DIS" /><div style={{ display: 'flex', gap: 6 }}><Chip>$0–$100 · KO</Chip><span style={{ padding: '6px 10px', borderRadius: 10, boxShadow: 'inset 0 0 0 1.5px var(--c-border-strong)', borderStyle: 'dashed', fontSize: 13, fontWeight: 700, color: 'var(--c-text-2)', whiteSpace: 'nowrap' }}>$100–$200</span></div></Box>;
      case 'saleEqual': return <Box><Line lead={minus} sym="NVDA" /><div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px', borderRadius: 12, boxShadow: 'inset 0 0 0 1.5px var(--c-border-strong)', borderStyle: 'dashed' }}><b style={{ fontSize: 15, color: 'var(--c-text-2)' }}>NVDA slot</b></div></Box>;
      default: return <Box><Line lead={plus} sym="AMGN" /></Box>;
    }
  }

  function OS() {
    return <div className="ks-os"><span>9:41</span><span className="ks-os__island" /><span className="ks-os__icons"><span className="ks-os__bars"><i /><i /><i /><i /></span><span className="ks-os__batt"><i /></span></span></div>;
  }
  function TabBar({ on }) {
    const tb = (d, l) => <span key={l} style={{ display: 'grid', justifyItems: 'center', gap: 2, color: l === on ? 'var(--c-accent)' : 'var(--c-text-2)', fontSize: 10, fontWeight: 600 }}><Icon d={d} size={22} width={2} />{l}</span>;
    return <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 78, background: 'var(--c-bg)', borderTop: '1px solid var(--c-border)', display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', paddingTop: 8, zIndex: 3 }}>{tb(ICON.home, 'Home')}{tb(ICON.matchup, 'Matchup')}{tb(ICON.league, 'League')}{tb(ICON.portfolio, 'Portfolio')}{tb(STORE, 'Stocks')}</div>;
  }
  const IBtn = ({ x }) => <span style={{ width: 36, height: 36, flex: '0 0 36px', display: 'grid', placeItems: 'center', color: 'var(--c-text-2)' }}><Icon d={INFO} size={Math.round(22 * k(x, 1.2))} width={2} /></span>;
  /** The bar he picked (C): league left, the "i" then his mark right. */
  // The bar (settled by the Planner): league left and mark right in the same place on every tab; the "i" only on a tab
  // with a walkthrough, taking space to the mark's LEFT; the league pill gives up width (it shrinks), the mark never moves.
  const Bar = ({ x, i = true, name = 'Tier Cup' }) => (
    <div className="wt-bar" style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 0 10px' }}>
      <span className="wt-pill" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 12px', borderRadius: 20, boxShadow: 'inset 0 0 0 1.5px var(--c-border-strong)', ...fs(16, x), fontWeight: 600, color: 'var(--c-text)', minWidth: 0, flexShrink: 1 }}><span className="wt-name" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 }}>{name}</span><Icon d={ICON.chevron} size={13} width={2.4} /></span>
      <span style={{ flex: 1 }} />{i ? <IBtn x={x} /> : null}
      <span className="wt-mark" style={{ width: 36, height: 36, flex: '0 0 36px', borderRadius: 18, background: 'var(--c-you)', color: '#fff', display: 'grid', placeItems: 'center', fontSize: 13, fontWeight: 700 }}>RB</span>
    </div>
  );
  const card = (children) => <div className="dr-a-card" style={{ padding: 16, display: 'grid', gap: 8, marginBottom: 12 }}>{children}</div>;
  function Backdrop({ screen, x, turn }) {
    if (screen === 'stocks') return window.KSWFStocks({ x, btn: 'c' });
    const area = (children) => <div style={{ position: 'absolute', top: 54, left: 0, right: 0, bottom: screen === 'draft' ? 0 : 78, padding: '0 16px', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>{children}</div>;
    if (screen === 'home') return area(<><Bar x={x} i={false} />{card(<><span className="dr-tag" style={{ color: 'var(--c-text-2)' }}>THIS WEEK</span><b style={{ ...fs(18, x), color: 'var(--c-text)' }}>You vs Paolo M.</b></>)}{card(<span style={{ ...fs(14, x), color: 'var(--c-text-2)' }}>Your season</span>)}</>);
    if (screen === 'matchup') return area(<><Bar x={x} />{card(<><span className="dr-tag" style={{ color: 'var(--c-text-2)' }}>WEEK 7</span><div style={{ display: 'flex', justifyContent: 'space-between' }}><b style={{ ...fs(16, x), color: 'var(--c-text)' }}>You</b><b className="dr-num" style={{ ...fs(22, x), color: 'var(--c-gain)' }}>+$412.30</b></div><div style={{ display: 'flex', justifyContent: 'space-between' }}><b style={{ ...fs(16, x), color: 'var(--c-text-2)' }}>Paolo M.</b><b className="dr-num" style={{ ...fs(22, x), color: 'var(--c-gain)' }}>+$268.10</b></div></>)}{card(<span style={{ ...fs(14, x), color: 'var(--c-text-2)' }}>NVDA · AMGN · DIS · KO</span>)}</>);
    if (screen === 'portfolio') return area(<><Bar x={x} /><b className="dr-num" style={{ ...fs(34, x), color: 'var(--c-text)', margin: '6px 0 2px' }}>$10,412.30</b><span className="dr-num" style={{ ...fs(15, x), color: 'var(--c-gain)', fontWeight: 700, marginBottom: 14 }}>+$412.30 (+4.12%)</span>{['NVDA', 'AMGN', 'DIS', 'KO'].map((s) => <div key={s} style={{ display: 'flex', justifyContent: 'space-between', padding: '12px 0', borderBottom: '1px solid var(--c-border)', ...fs(16, x) }}><b style={{ color: 'var(--c-text)' }}>{s}</b><span className="dr-num" style={{ color: 'var(--c-text-2)' }}>$2,104.10</span></div>)}</>);
    // the draft room: no tab bar; its own top row. The "i" spot is a PROPOSAL: the right end of that row.
    return area(<>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr auto 1fr', alignItems: 'center', padding: '8px 0 12px' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2, color: 'var(--c-accent)', ...fs(16, x), fontWeight: 600 }}><Icon d={ICON.left} size={18} width={2.4} />Tier Cup</span>
        <b style={{ ...fs(17, x), color: 'var(--c-text)' }}>Draft</b>
        <span style={{ justifySelf: 'end', display: 'grid', borderRadius: 18, boxShadow: '0 0 0 2px var(--c-accent)' }}><IBtn x={x} /></span>
      </div>
      {card(<>
        <span className="dr-tag" style={{ color: 'var(--c-text-2)' }}>ROUND 2 OF 6 · PICK 11</span>
        <b style={{ ...fs(22, x), color: turn === 'mine' ? 'var(--c-accent)' : 'var(--c-text)' }}>{turn === 'mine' ? 'Your pick' : 'Sofia is up'}</b>
        {turn === 'mine' ? <span className="dr-num" style={{ ...fs(28, x), fontWeight: 800, color: 'var(--c-text)' }}>0:47</span> : null}
      </>)}
      {card(<span style={{ ...fs(14, x), color: 'var(--c-text-2)' }}>NVDA · AMD · AMGN · COST · KO · DIS</span>)}
    </>);
  }
  function Popup({ x, title, lines, pic, n, at, t }) {
    return (
      <>
        <div style={{ position: 'absolute', inset: 0, background: 'rgba(8,12,28,.42)', zIndex: 4 }} />
        {/* At large sizes the card fits its content (it no longer stretches to the bottom) and scrolls only past the screen. */}
        <div style={{ position: 'absolute', left: 16, right: 16, top: x > 1 ? 62 : 150, maxHeight: x > 1 ? 'calc(100% - 92px)' : undefined, overflow: 'auto', zIndex: 5, borderRadius: 22, background: 'var(--c-surface)', boxShadow: '0 18px 50px rgba(0,0,0,.3)', padding: 18, display: 'grid', alignContent: 'start', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}><b style={{ ...fs(20, x), color: 'var(--c-text)' }}>{title}</b><span style={{ width: 32, height: 32, borderRadius: 16, background: 'var(--c-inset)', display: 'grid', placeItems: 'center', color: 'var(--c-text)' }}><Icon d={ICON.close} size={15} width={2.6} /></span></div>
          {lines.map((l, i) => <span key={i} style={{ ...fs(16, x), color: 'var(--c-text)' }}>{l}</span>)}
          <Pic kind={pic} t={t} />
          <div style={{ display: 'flex', justifyContent: 'center', gap: 7 }}>{Array.from({ length: n }, (_, i) => <span key={i} style={{ width: 7, height: 7, borderRadius: 4, background: i === at ? 'var(--c-text)' : 'var(--c-border-strong)' }} />)}</div>
        </div>
      </>
    );
  }
  function Phone({ t = 'light', x = 1, screen, page, grey, turn, label }) {
    return (
      <Th t={t}>
        <div className="ks-device" role="img" aria-label={label} style={{ filter: grey ? 'grayscale(1)' : 'none' }}>
          <OS />
          <Backdrop screen={screen} x={x} turn={turn} />
          {screen === 'draft' ? null : <TabBar on={{ stocks: 'Stocks', matchup: 'Matchup', portfolio: 'Portfolio', home: 'Home' }[screen]} />}
          {page ? <Popup x={x} t={t} {...page} /> : null}
          <span className="ks-home-ind" style={{ zIndex: 6 }} />
        </div>
      </Th>
    );
  }

  // ── The pages ──
  const STOCKS = {
    budget: [{ lines: [NEW.buy], pic: 'buy' }, { lines: [NEW.claim], pic: 'claim' }, { lines: [NEW.dropBudget], pic: 'drop' }, { lines: [LINE_CAP], pic: 'budget' }],
    tiers: [{ lines: [NEW.buy], pic: 'buy' }, { lines: [NEW.claim], pic: 'claim' }, { lines: [NEW.dropTiers], pic: 'drop' }, { lines: [LINE_TIERS], pic: 'tiers' }],
    equal: [{ lines: [NEW.buy], pic: 'buy' }, { lines: [NEW.claim], pic: 'claim' }, { lines: [NEW.dropEqual], pic: 'drop' }, { lines: [LINE_EQUAL], pic: 'equal' }],
  };
  const DRAFT = {
    budget: [{ lines: [LINE_CAP], pic: 'budget' }, { lines: [TIP_TIME], pic: 'clock' }],
    tiers: [{ lines: [LINE_TIERS], pic: 'tiers' }, { lines: [TIP_TIME], pic: 'clock' }],
    equal: [{ lines: [LINE_EQUAL], pic: 'equal' }, { lines: [TIP_TIME], pic: 'clock' }],
  };
  const MATCHUP = [{ lines: [TIP_WEEK], pic: 'week' }, { lines: [LINE_MATCHUP], pic: 'match' }];
  const PORTFOLIO = {
    budget: [{ lines: [NEW.saleBudget], pic: 'saleBudget' }, { lines: [NEW.sellOpen], pic: 'sell' }],
    tiers: [{ lines: [NEW.saleTiers], pic: 'saleTiers' }, { lines: [NEW.sellOpen], pic: 'sell' }],
    equal: [{ lines: [SALE_EQUAL], pic: 'saleEqual' }, { lines: [NEW.sellOpen], pic: 'sell' }],
  };
  const FMT = { budget: 'Budget cap', tiers: 'Price tiers', equal: 'Equal stakes' };
  const pageOf = (title, list, i) => ({ title, ...list[i], n: list.length, at: i });

  const fig = (key, cap, node, note) => (
    <figure key={key} className="b-fig b-fig--inv" style={{ margin: 0 }}><Fit>{node}</Fit><figcaption><b>{cap}</b>{note ? <span className="b-annot">Review note: {note}</span> : null}</figcaption></figure>
  );
  const Grid = ({ children }) => <div className="b-concepts b-concepts--three">{children}</div>;
  const Sub = ({ children }) => <h3 className="b-sub">{children}</h3>;
  const Head = ({ id, title, job }) => (
    <header className="b-sec__head">
      <span className="b-sec__n b-sec__n--code">Walkthroughs</span>
      <div><h2 id={`${id}-h`}>{title}</h2><p className="b-job">{job}</p></div>
    </header>
  );
  const Count = ({ items }) => {
    const total = items.reduce((a, s) => a + words(s), 0);
    return <li><b>New words: {total}</b>, in {items.length} line{items.length === 1 ? '' : 's'}, for your yes: {items.map((s, i) => <React.Fragment key={i}>{i ? '; ' : ''}“{s}” ({words(s)})</React.Fragment>)}.</li>;
  };
  const versions = (title, set, screen) => Object.keys(set).map((f) => (
    <React.Fragment key={f}>
      <Sub>{`${title} · ${FMT[f]}`}</Sub>
      <Grid>{set[f].map((_, i) => fig(`${screen}-${f}-${i}`, `${FMT[f]} · page ${i + 1} of ${set[f].length}`, <Phone screen={screen} page={pageOf(title, set[f], i)} label={`${title} walkthrough, ${FMT[f]}, page ${i + 1}`} />))}</Grid>
    </React.Fragment>
  ));
  const looks = (title, list, screen) => (
    <>
      <Sub>{`${title} · your text size, Dark, grey`}</Sub>
      <Grid>{[
        fig(`${screen}-x`, 'Your text size', <Phone x={AX5} screen={screen} page={pageOf(title, list, 0)} label={`${title} walkthrough, largest text size`} />, 'The card fits its words and picture; it grows to the full height, and scrolls, only when a page is longer than the screen. (Today’s info popup always stretches to the bottom at this size, which left a short page in a tall empty card; the build changes that.)'),
        fig(`${screen}-d`, 'Dark', <Phone t="dark" screen={screen} page={pageOf(title, list, 0)} label={`${title} walkthrough, Dark`} />),
        fig(`${screen}-g`, 'The whole screen grey', <Phone grey screen={screen} page={pageOf(title, list, 0)} label={`${title} walkthrough, greyscale`} />),
      ]}</Grid>
    </>
  );

  function Strip({ x = AX5, i, name, label }) {
    return (
      <Th t="light">
        <div role="img" aria-label={label} className="wt-strip" style={{ width: 375, boxSizing: 'border-box', padding: '0 16px', background: 'var(--c-bg)', borderRadius: 14, boxShadow: '0 0 0 1px var(--c-rim)' }}>
          <Bar x={x} i={i} name={name} />
        </div>
      </Th>
    );
  }
  const figPlain = (key, cap, node, note) => (
    <figure key={key} className="b-fig b-fig--inv" style={{ margin: 0, alignContent: 'start' }}>{node}<figcaption><b>{cap}</b>{note ? <span className="b-annot">Review note: {note}</span> : null}</figcaption></figure>
  );

  // ── Stocks ──
  function CallStocks() {
    return (
      <section className="b-sec" id="call-wt-stocks" aria-labelledby="call-wt-stocks-h">
        <Head id="call-wt-stocks" title="Your call: the Stocks walkthrough" job="Four pages, the first time you open Stocks in a league. One version for each way a league pays for a stock." />
        <ul className="b-inv__notes">
          <li><b>Three versions</b> (Budget cap, Price tiers, Equal stakes): pages 1 and 2 are the same in all three; page 3 (what you drop to make room) and page 4 (your league’s rule) differ. A price-tier league with category slots adds one line to page 4: “{NEW.category}”.</li>
          <li><b>What it covers:</b> buying while the market’s open; claiming while it’s closed, filled at the next open in waiver order; what you drop to make room; your league’s rule (your approved Create league line, word for word).</li>
          <li><b>Two halves of one thing with the claim screen:</b> the claim screen shows what you pick up and what you drop, and nothing else; this walkthrough says once what happens to the cash and when a claim fills. Nothing is said in both.</li>
          <li><b>When it opens:</b> the first time you open Stocks in a league, once its list has loaded; never over a buy or claim you’re in the middle of. The “i” in the bar brings it back at page 1.</li>
          <li><b>The bar</b> (settled with the Planner): the “i” only on Stocks, Matchup and Portfolio, the tabs with a walkthrough; Home and League have none, since a button that opens nothing is a dead control. Your league name stays left and your mark right, in the same place on every tab; where the “i” appears it takes room to your mark’s left. Measured on the narrowest phone (375pt) at your text size: your mark sits at exactly the same spot with or without the “i” (307pt from the left). “Tier Cup” fits whole beside the “i”. A very long name ends in “…” either way: 257pt of it shows on Home and 216pt on Stocks, so the “i” costs the name 41pt and nothing else.</li>
          <Count items={[NEW.buy, NEW.claim, NEW.dropBudget, NEW.dropTiers, NEW.dropEqual, NEW.category]} />
          <li><b>Reused, word for word:</b> your Budget cap, Price tiers and Equal stakes lines from Create league.</li>
          <li><b>Answer with:</b> yes to the pages, or the lines to change.</li>
        </ul>
        <Sub>The bar with and without the “i”</Sub>
        <Grid>{[
          fig('bar-home', 'Home: no walkthrough, no “i”', <Phone screen="home" label="Home: league left, mark right, no info button" />),
          fig('bar-stocks', 'Stocks: the “i” left of your mark', <Phone screen="stocks" label="Stocks: the info button sits left of the mark" />, 'Your mark is in exactly the same place on both; the “i” takes room from the league name’s side, never from the mark.'),
          fig('bar-home-x', 'Home · your text size', <Phone x={AX5} screen="home" label="Home, largest text size" />),
          fig('bar-stocks-x', 'Stocks · your text size', <Phone x={AX5} screen="stocks" label="Stocks, largest text size" />),
        ]}</Grid>
        <div style={{ display: 'grid', gap: 14, margin: '0 0 28px' }}>
          {figPlain('strip1', 'Narrowest phone (375pt), your text size · Stocks, “Tier Cup”', <Strip i name="Tier Cup" label="Bar at 375 points, largest text size, with the info button" />)}
          {figPlain('strip2', 'Narrowest phone, your text size · Stocks, a long league name', <Strip i name="The Friday Night Stock Pickers Club of Milan" label="Bar at 375 points, largest text size, long league name, with the info button" />, 'Measured: 216pt of a 423pt name shows, then “…”. Without the “i” (below), 257pt shows; it ends in “…” on any tab.')}
          {figPlain('strip3', 'Narrowest phone, your text size · Home, the same long name', <Strip i={false} name="The Friday Night Stock Pickers Club of Milan" label="Bar at 375 points, largest text size, long league name, no info button" />)}
        </div>
        {versions('Stocks', STOCKS, 'stocks')}
        <Sub>Stocks · a price-tier league with category slots, page 4</Sub>
        <Grid>{[fig('stocks-cat', 'Price tiers with category slots · page 4 of 4', <Phone screen="stocks" page={{ title: 'Stocks', lines: [LINE_TIERS, NEW.category], pic: 'tiersCat', n: 4, at: 3 }} label="Stocks walkthrough, tiers with categories, page 4" />)]}</Grid>
        {looks('Stocks', STOCKS.tiers, 'stocks')}
      </section>
    );
  }
  // ── Draft room ──
  function CallDraft() {
    return (
      <section className="b-sec" id="call-wt-draft" aria-labelledby="call-wt-draft-h">
        <Head id="call-wt-draft" title="Your call: the draft room walkthrough" job="Two pages, the first time you’re in a draft room, never on your own turn." />
        <ul className="b-inv__notes">
          <li><b>Three versions</b>, one per format: page 1 is your format’s Create league line, page 2 is your “Out of time?” line (it was the first-draft tip; it moves in here and stops showing on its own). A price-tier league with category slots adds “{NEW.category}” to page 1.</li>
          <li><b>When it opens:</b> as you enter the room when it isn’t your turn (before the draft, or while someone else picks). If you walk in on your own turn, it waits: your clock is running and nothing covers it. It opens after your pick is in. It never opens over a pick being made.</li>
          <li><b>The “i”, a PROPOSAL:</b> the draft room has no tab bar, so its “i” sits at the right end of its own top row, opposite the back arrow (drawn ringed here to point it out). Where it goes is with the Planner alongside your C.</li>
          <li><b>New words: 0.</b> Everything here is your approved words (the category line is counted on Stocks).</li>
          <li><b>Answer with:</b> yes to the pages and the moment, and to the “i” spot.</li>
        </ul>
        <Sub>The moment it opens</Sub>
        <Grid>{[
          fig('draft-m1', 'You walk in while Sofia picks: it opens', <Phone screen="draft" page={pageOf('Draft', DRAFT.tiers, 0)} label="Draft room, someone else's turn, walkthrough open" />),
          fig('draft-m2', 'You walk in on your turn: it waits', <Phone screen="draft" turn="mine" label="Draft room, your turn, no walkthrough" />, 'Your clock runs and nothing covers it.'),
          fig('draft-m3', 'Your pick is in: now it opens', <Phone screen="draft" page={pageOf('Draft', DRAFT.tiers, 0)} label="Draft room after your pick, walkthrough open" />),
        ]}</Grid>
        {versions('Draft', DRAFT, 'draft')}
        {looks('Draft', DRAFT.tiers, 'draft')}
      </section>
    );
  }
  // ── Matchup ──
  function CallMatchup() {
    return (
      <section className="b-sec" id="call-wt-matchup" aria-labelledby="call-wt-matchup-h">
        <Head id="call-wt-matchup" title="Your call: the Matchup walkthrough" job="Two pages, the first time you open Matchup in a league. The same in every format." />
        <ul className="b-inv__notes">
          <li><b>One version:</b> a matchup works the same whatever the format. Page 1 is your week line (it was the first pre-draft Home’s tip; it moves in here and stops showing on its own); page 2 is your matchup line from Create league.</li>
          <li><b>When it opens:</b> the first time you open Matchup in a league, once the scores have loaded.</li>
          <li><b>New words: 0.</b> Both lines are yours, word for word.</li>
          <li><b>Answer with:</b> yes, or the page to change.</li>
        </ul>
        <Sub>Matchup · every format</Sub>
        <Grid>{MATCHUP.map((_, i) => fig(`matchup-${i}`, `Page ${i + 1} of ${MATCHUP.length}`, <Phone screen="matchup" page={pageOf('Matchup', MATCHUP, i)} label={`Matchup walkthrough, page ${i + 1}`} />))}</Grid>
        {looks('Matchup', MATCHUP, 'matchup')}
      </section>
    );
  }
  // ── Portfolio ──
  function CallPortfolio() {
    return (
      <section className="b-sec" id="call-wt-portfolio" aria-labelledby="call-wt-portfolio-h">
        <Head id="call-wt-portfolio" title="Your call: the Portfolio walkthrough" job="Two pages, the first time you open Portfolio in a league: what a sale does in your format." />
        <ul className="b-inv__notes">
          <li><b>Three versions:</b> page 1 is what a sale does, and it differs in each format: cash back to the budget, a freed slot, or the cash staying in the slot (the Equal stakes line is the sell review’s own, already approved). Page 2 is the same in all three.</li>
          <li><b>Nothing said twice:</b> Stocks says how a stock comes in; Portfolio says what a sale does. Page 2 is only about when you can sell.</li>
          <li><b>When it opens:</b> the first time you open Portfolio in a league, once your holdings have loaded; never over a sale you’re reviewing.</li>
          <Count items={[NEW.saleBudget, NEW.saleTiers, NEW.sellOpen]} />
          <li><b>Answer with:</b> yes to the pages, or the lines to change.</li>
        </ul>
        {versions('Portfolio', PORTFOLIO, 'portfolio')}
        {looks('Portfolio', PORTFOLIO.tiers, 'portfolio')}
      </section>
    );
  }

  window.KSWtStocks = () => <CallStocks />;
  window.KSWtDraft = () => <CallDraft />;
  window.KSWtMatchup = () => <CallMatchup />;
  window.KSWtPortfolio = () => <CallPortfolio />;
})();

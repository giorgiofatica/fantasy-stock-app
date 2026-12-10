// Stockpile key-screens board — the walkthrough pages redrawn to fill one fixed card (2026-12-10). On #call-walkthrough-size
// Giorgio rejected both A and B: "there shouldnt be weird white space. we need to design and fit these cards so all of take
// up roughly the same amount of space on the card. the second card is basically all white space, cant happen". With his first
// ruling the same day ("one consistent square pop up and not shift ssizes ... more square and take up the middle third of
// the screen"), the card is ONE fixed square, and every page is redrawn so it fills it about equally: no page scrolls at the
// default size, and none leaves an empty area.
// BUILD (approved 2026-12-10, "yes, ok to drop the headings"; the pictures are drawn below in Pic, one case per page):
// - The card: 370 x 370 pt (the screen's width less 16 pt each side, and as tall as it is wide), centred on the screen. The
//   same size on every page of all four walkthroughs; nothing resizes on a swipe.
// - Inside, top to bottom: the title (20 pt bold) with the floating x in the corner (his 11-12 "b"), the line (15 pt), the
//   picture, the dots. The PICTURE takes all the height left (flex 1): its panel always reaches the dots, and each picture is
//   drawn to fill a panel of 190-250 pt (rows 52 pt, gaps 10; see each kind below). One-line pages get the taller pictures.
// - Words: his approved lines unchanged, word for word. Picture labels: Matchup 2 drops "WEEK 3" and "AFTER THE REGULAR
//   SEASON" (approved). Matchup 1's picture is the week as a race (case 'week'), never bars.
// - His phone measured at the DEFAULT size in his 2026-12-10 recording (the 10 pages are at it). The largest size: the words grow, the card does not. The content scrolls inside under the floating x and fades, and the
//   picture keeps its natural height under the words (it no longer stretches).
// Pages are the Equal stakes league's (the build's fixture); a Budget cap or Price tiers page uses the same frame.
(function () {
  const { Icon, ICON } = window.KSKit;
  const { Fit } = window.KSGN;
  const Th = ({ t, children }) => <div className={`dr dir-a${t === 'light' ? ' dir-a-light' : ''}`}>{children}</div>;
  const AX5 = 3.1;
  const sz = (px, x, cap) => Math.round(px * Math.min(x, cap || x));
  const fs = (px, x, cap, lh = 1.4) => ({ fontSize: sz(px, x, cap), lineHeight: `${Math.round(px * lh * Math.min(x, cap || x))}px` });
  const DEV = { w: 402, h: 874 };
  const CARD = { w: DEV.w - 32, h: DEV.w - 32 };
  const CLAIM = { light: '#A34C1B', dark: '#F9A781' };

  // ── The words, verbatim (lib/game/infoPopups.ts, lib/shell/firstTimeTipPolicy.ts, and the #667 lines he approved) ──
  const L = {
    buy: 'While the market’s open, tap + to buy.',
    claim: 'After the close, + makes a claim. Claims fill at the next open, in waiver order.',
    drop: 'Every slot full? Drop a stock. Its whole sale goes into the new one.',
    equal: 'Every pick is the same dollar amount, so a cheap stock counts as much as an expensive one.',
    time: "Out of time? We pick for you: your queue first, then the best stock that fits your league's rules.",
    // As his phone shows it (London; hours WS4 put the times in the phone's zone), from his 2026-12-10 recording.
    week: 'Your week runs Mon 2:30 PM to Fri 9:00 PM GMT. Best performance wins.',
    match: 'Each week you play one team, and the bigger dollar gain wins. The best records make the playoffs.',
    sale: 'A slot holds one stock, so you sell the whole position. The cash stays in this slot to reinvest.',
    sell: 'Sell any time the market’s open.',
  };

  // ── Picture pieces (sizes for the default text size; x scales them at his size, capped 1.6) ──
  const Dot = ({ c, ink, ch, x, d = 28 }) => <span style={{ width: sz(d, x, 1.6), height: sz(d, x, 1.6), flex: 'none', borderRadius: 99, background: c, color: ink || '#fff', display: 'grid', placeItems: 'center', fontWeight: 800, fontSize: sz(d * 0.55, x, 1.6) }}>{ch}</span>;
  const Row = ({ x, lead, sym, name, right, faded, dashed, h = 52 }) => (
    <div style={{ minHeight: sz(h, x, 1.6), display: 'flex', alignItems: 'center', gap: 12, padding: '0 14px', borderRadius: 14, background: dashed ? 'transparent' : 'var(--c-surface)', boxShadow: dashed ? 'none' : 'inset 0 0 0 1px var(--c-rim)', border: dashed ? '1.5px dashed var(--c-border-strong)' : 'none', opacity: faded ? 0.5 : 1 }}>
      {lead}
      <span style={{ display: 'grid', minWidth: 0 }}><b style={{ color: dashed ? 'var(--c-text-2)' : 'var(--c-text)', fontSize: sz(16, x, 1.6) }}>{sym}</b>{name ? <span style={{ color: 'var(--c-text-2)', fontSize: sz(12, x, 1.6) }}>{name}</span> : null}</span>
      <span style={{ flex: 1 }} />{right}
    </div>
  );
  const Num = ({ x, children, tone }) => <b className="dr-num" style={{ fontSize: sz(15, x, 1.6), color: tone || 'var(--c-text)' }}>{children}</b>;
  const Muted = ({ x, children }) => <span style={{ fontSize: sz(13, x, 1.6), color: 'var(--c-text-2)', fontWeight: 600, whiteSpace: 'nowrap' }}>{children}</span>;
  const Down = () => <span style={{ justifySelf: 'center', color: 'var(--c-text-2)', display: 'grid', placeItems: 'center', height: 18 }}><Icon d="M12 4v15 M6 13l6 6 6-6" size={18} width={2.4} /></span>;

  function Pic({ kind, x, t }) {
    const plus = <Dot x={x} c="var(--c-accent)" ink="var(--c-on-accent)" ch="+" />;
    const claimPlus = <Dot x={x} c={CLAIM[t]} ink={t === 'light' ? '#fff' : '#080D25'} ch="+" />;
    const minus = <Dot x={x} c="var(--c-loss-fill)" ink="var(--c-on-you)" ch="−" />;
    switch (kind) {
      // One line of words, so three rows of the list it describes (was one row).
      case 'buy': return <>{[['AMGN', 'Amgen', '$187.20'], ['KO', 'Coca-Cola', '$62.14'], ['NVDA', 'NVIDIA', '$186.42']].map(([s, n, p], i) => <Row key={s} x={x} lead={plus} sym={s} name={n} right={<Num x={x}>{p}</Num>} faded={i > 0} />)}</>;
      case 'sell': return <>{[['AMGN', 'Amgen', '$187.20'], ['KO', 'Coca-Cola', '$62.14'], ['NVDA', 'NVIDIA', '$186.42']].map(([s, n, p], i) => <Row key={s} x={x} lead={minus} sym={s} name={n} right={<Num x={x}>{p}</Num>} faded={i > 0} />)}</>;
      case 'claim': return <>{['AMGN', 'SHOP', 'KO'].map((s) => <Row key={s} x={x} lead={claimPlus} sym={s} right={<Muted x={x}>fills Mon 2:30 PM GMT</Muted>} />)}</>;
      // The sale flows into the new stock: the drop first, an arrow, then the claim (was the claim above the drop).
      case 'drop': return <><Row x={x} lead={minus} sym="DIS" name="Walt Disney" right={<Num x={x}>$2,012.40</Num>} /><Down /><Row x={x} lead={claimPlus} sym="AMGN" name="Amgen" right={<Num x={x}>$2,012.40</Num>} /></>;
      // The sale, an arrow, the slot keeping its cash.
      case 'sale': return <><Row x={x} lead={minus} sym="NVDA" name="NVIDIA" right={<Num x={x}>$2,194.91</Num>} /><Down /><Row x={x} dashed lead={<span style={{ width: sz(28, x, 1.6) }} />} sym="NVDA slot" right={<Num x={x} tone="var(--c-text-2)">$2,194.91</Num>} /></>;
      case 'equal': return <>{[['F', '$11.20', '89.29'], ['NVDA', '$186.42', '5.36'], ['COST', '$918.30', '1.09']].map(([s, p, n]) => (
        <div key={s} style={{ display: 'grid', gap: 5 }}>
          <div style={{ display: 'flex', fontSize: sz(13, x, 1.6), color: 'var(--c-text-2)' }}><b style={{ color: 'var(--c-text)', marginRight: 8 }}>{s}</b><span className="dr-num">{p}</span><span style={{ flex: 1 }} /><span className="dr-num">{n} shares</span></div>
          <div className="dr-num" style={{ height: sz(24, x, 1.6), borderRadius: 7, background: 'var(--c-accent)', color: 'var(--c-on-accent)', display: 'flex', justifyContent: 'flex-end', alignItems: 'center', padding: '0 10px', fontWeight: 700, fontSize: sz(12, x, 1.6) }}>$1,000</div>
        </div>))}</>;
      case 'clock': return (
        <div style={{ display: 'flex', alignItems: 'center', gap: 16, flex: 1 }}>
          <span className="dr-num" style={{ width: sz(84, x, 1.6), height: sz(84, x, 1.6), flex: 'none', borderRadius: 99, boxShadow: 'inset 0 0 0 5px var(--c-loss-fill)', display: 'grid', placeItems: 'center', fontWeight: 800, fontSize: sz(20, x, 1.6), color: 'var(--c-text)' }}>0:00</span>
          <div style={{ flex: 1, display: 'grid', gap: 10 }}>{['NVDA', 'AMD', 'AMGN'].map((s, i) => <Row key={s} x={x} h={44} lead={<Dot x={x} d={24} c="var(--c-inset)" ink="var(--c-text)" ch={i + 1} />} sym={s} faded={i > 0} />)}</div>
        </div>);
      // The week as a race (his "i dont get why the matchup card is the bars like that", 12-10): the week's five days as the
      // pitch, both lines start together at Monday's open and run to the chequered line at Friday's close; yours ends higher
      // and wins (W). The same marks as the intro cards he picked (#call-intro-cards B). No bars, nothing that reads as data.
      case 'week': {
        const VW = 322, VH = 176, X0 = 4, X1 = 300, Y0 = 84, PH = VH - 24;
        const col = (X1 - X0) / 5;
        const you = `M${X0} ${Y0} C ${X0 + 40} ${Y0 - 4}, ${X0 + 60} ${Y0 + 18}, ${X0 + 100} ${Y0 + 6} S ${X0 + 160} ${Y0 - 30}, ${X0 + 200} ${Y0 - 26} S ${X1 - 40} ${Y0 - 52}, ${X1} ${Y0 - 58}`;
        const opp = `M${X0} ${Y0} C ${X0 + 40} ${Y0 + 6}, ${X0 + 70} ${Y0 - 14}, ${X0 + 110} ${Y0 - 6} S ${X0 + 170} ${Y0 + 22}, ${X0 + 210} ${Y0 + 16} S ${X1 - 30} ${Y0 + 30}, ${X1} ${Y0 + 34}`;
        const chq = [];
        for (let r = 0; r < PH / 8; r++) for (let c = 0; c < 2; c++) if ((r + c) % 2 === 0) chq.push(<rect key={`${r}-${c}`} x={X1 - 4 + c * 4} y={r * 8} width={4} height={8} fill="var(--c-text)" />);
        const disc = (cx, cy, fill, ink, ch, ring) => <g><circle cx={cx} cy={cy} r={13} fill={fill} stroke={ring} strokeWidth={2.5} /><text x={cx} y={cy + 4} textAnchor="middle" fontSize={10} fontWeight={800} fill={ink}>{ch}</text></g>;
        return (
          <div style={{ display: 'grid', flex: 1, minHeight: 0 }}>
            <svg viewBox={`0 0 ${VW} ${VH}`} preserveAspectRatio="xMidYMid meet" style={{ width: '100%', height: '100%', minHeight: sz(130, x, 1.6), overflow: 'visible' }} aria-hidden="true">
              {[0, 1, 2, 3, 4].map((d) => <rect key={d} x={X0 + d * col} y={0} width={col} height={PH} fill={d % 2 ? 'var(--c-surface)' : 'transparent'} opacity={0.7} />)}
              {chq}
              <path d={opp} fill="none" stroke="var(--c-text-2)" strokeWidth={2.5} strokeLinecap="round" />
              <path d={you} fill="none" stroke="var(--c-you)" strokeWidth={4} strokeLinecap="round" />
              {disc(X1, Y0 + 34, 'var(--c-surface)', 'var(--c-text)', 'MR', 'var(--c-text-2)')}
              {disc(X1, Y0 - 58, 'var(--c-you)', '#fff', 'RB', 'var(--c-surface)')}
              <g><circle cx={X1 + 14} cy={Y0 - 72} r={9} fill="var(--c-gain)" /><text x={X1 + 14} y={Y0 - 68.5} textAnchor="middle" fontSize={10} fontWeight={800} fill="#fff">W</text></g>
              {['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].map((d, i) => <text key={d} x={X0 + (i + 0.5) * col} y={VH - 4} textAnchor="middle" fontSize={13} fontWeight={700} fill="var(--c-text)">{d}</text>)}
            </svg>
          </div>);
      }
      // Condensed: one score row each, and the bracket as one row of two seed pairs into the final.
      default: {
        const score = (ch, c, ink, who, amt, tone, w) => <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}><Dot x={x} d={28} c={c} ink={ink} ch={ch} /><b style={{ color: 'var(--c-text)', fontSize: sz(15, x, 1.6) }}>{who}</b><span style={{ flex: 1 }} /><Num x={x} tone={tone}>{amt}</Num><b style={{ width: 20, textAlign: 'right', color: 'var(--c-text)', fontSize: sz(13, x, 1.6) }}>{w}</b></div>;
        const seed = (a, b) => <div style={{ flex: 1, borderRadius: 10, background: 'var(--c-surface)', boxShadow: 'inset 0 0 0 1px var(--c-rim)', padding: '6px 10px', display: 'grid', fontSize: sz(13, x, 1.6), lineHeight: 1.35, color: 'var(--c-text)' }}><span>{a}</span><span style={{ color: 'var(--c-text-2)' }}>{b}</span></div>;
        return (
          <>
            <div style={{ display: 'grid', gap: 8, padding: '10px 12px', borderRadius: 14, background: 'var(--c-surface)', boxShadow: 'inset 0 0 0 1px var(--c-rim)' }}>
              {score('RB', 'var(--c-you)', '#fff', 'You', '+$24.10', 'var(--c-gain)', 'W')}
              {score('MR', 'var(--c-border-strong)', 'var(--c-text)', 'Marco R.', '−$8.30', 'var(--c-loss)', '')}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              {seed('1 You', '4 Elena M.')}{seed('2 Luca C.', '3 Marco R.')}
              <Icon d="m9 6 6 6-6 6" size={16} width={2.4} />
              <b style={{ padding: '10px 10px', borderRadius: 10, background: 'var(--c-accent-tint)', color: 'var(--c-text)', fontSize: sz(13, x, 1.6) }}>Final</b>
            </div>
          </>);
      }
    }
  }

  function Card({ x = 1, t, title, line, pic, n, at }) {
    const big = x > 1;
    const fade = (dir) => <div style={{ position: 'absolute', left: 0, right: 0, [dir]: 0, height: 28, background: `linear-gradient(to ${dir === 'top' ? 'bottom' : 'top'}, var(--c-surface), transparent)`, pointerEvents: 'none', zIndex: 2 }} />;
    return (
      <>
        <div style={{ position: 'absolute', inset: 0, background: 'rgba(8,12,28,.42)', zIndex: 4 }} />
        <div data-wfill={title + at} style={{ position: 'absolute', left: (DEV.w - CARD.w) / 2, top: Math.round((DEV.h - CARD.h) / 2), width: CARD.w, height: CARD.h, zIndex: 5, borderRadius: 26, background: 'var(--c-surface)', boxShadow: '0 18px 50px rgba(0,0,0,.3)', overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
          <span style={{ position: 'absolute', top: 16, right: 16, zIndex: 3, width: 32, height: 32, borderRadius: 16, background: 'var(--c-inset)', display: 'grid', placeItems: 'center', color: 'var(--c-text)' }}><Icon d={ICON.close} size={15} width={2.6} /></span>
          <div style={{ position: 'relative', flex: 1, minHeight: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
            <div className="wfill-body" style={{ flex: big ? 'none' : 1, minHeight: 0, padding: '20px 20px 0', display: 'flex', flexDirection: 'column', gap: 10 }}>
              <b style={{ ...fs(20, x, 1.6, 1.3), color: 'var(--c-text)', paddingRight: 40 }}>{title}</b>
              <span style={{ ...fs(15, x, null, 1.45), color: 'var(--c-text)' }}>{line}</span>
              <div className="wfill-pic" role="img" aria-label="Picture" style={{ flex: big ? 'none' : 1, minHeight: 0, marginTop: 4, borderRadius: 18, background: 'var(--c-inset)', padding: 12, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 10 }}><Pic kind={pic} x={x} t={t} /></div>
            </div>
            {big ? fade('bottom') : null}
          </div>
          <div style={{ display: 'flex', justifyContent: 'center', gap: 9, padding: '14px 0 16px' }}>{Array.from({ length: n }, (_, i) => <span key={i} style={{ width: 7, height: 7, borderRadius: 4, background: i === at ? 'var(--c-text)' : 'var(--c-border-strong)' }} />)}</div>
        </div>
      </>
    );
  }

  const OS = () => <div className="ks-os"><span>9:41</span><span className="ks-os__island" /><span className="ks-os__icons"><span className="ks-os__bars"><i /><i /><i /><i /></span><span className="ks-os__batt"><i /></span></span></div>;
  function TabBar({ on }) {
    const STORE = 'M4.5 4h15l1.5 5H3z M5 11.5V20h14v-8.5';
    const tb = (d, l) => <span key={l} style={{ display: 'grid', justifyItems: 'center', gap: 2, color: l === on ? 'var(--c-accent)' : 'var(--c-text-2)', fontSize: 10, fontWeight: 600 }}><Icon d={d} size={22} width={2} />{l}</span>;
    return <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 78, background: 'var(--c-bg)', borderTop: '1px solid var(--c-border)', display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', paddingTop: 8, zIndex: 3 }}>{tb(ICON.home, 'Home')}{tb(ICON.matchup, 'Matchup')}{tb(ICON.league, 'League')}{tb(ICON.portfolio, 'Portfolio')}{tb(STORE, 'Stocks')}</div>;
  }
  function Backdrop({ screen }) {
    const lines = Array.from({ length: 8 }, (_, i) => <div key={i} style={{ height: 56, marginBottom: 10, borderRadius: 12, background: 'var(--c-inset)' }} />);
    return (
      <div style={{ position: 'absolute', top: 54, left: 16, right: 16, bottom: screen === 'draft' ? 0 : 78, overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', padding: '6px 0 12px', gap: 8 }}><span style={{ padding: '6px 12px', borderRadius: 20, boxShadow: 'inset 0 0 0 1.5px var(--c-border-strong)', fontWeight: 600, color: 'var(--c-text)' }}>{screen === 'draft' ? 'Draft' : 'Stock Scudetto'}</span><span style={{ flex: 1 }} /><span style={{ width: 36, height: 36, borderRadius: 18, background: 'var(--c-you)' }} /></div>
        {lines}
      </div>
    );
  }
  const TAB = { stocks: 'Stocks', matchup: 'Matchup', portfolio: 'Portfolio' };
  function Phone(p) {
    return (
      <Th t={p.t || 'light'}>
        <div className="ks-device" role="img" aria-label={p.label} style={{ filter: p.grey ? 'grayscale(1)' : 'none' }}>
          <OS /><Backdrop screen={p.screen} />
          {p.screen === 'draft' ? null : <TabBar on={TAB[p.screen]} />}
          <Card x={p.x} t={p.t || 'light'} title={p.title} line={p.line} pic={p.pic} n={p.n} at={p.at} />
          <span className="ks-home-ind" style={{ zIndex: 6 }} />
        </div>
      </Th>
    );
  }

  const W = {
    Stocks: { screen: 'stocks', pages: [['buy', 'buy'], ['claim', 'claim'], ['drop', 'drop'], ['equal', 'equal']] },
    Matchup: { screen: 'matchup', pages: [['week', 'week'], ['match', 'match']] },
    Portfolio: { screen: 'portfolio', pages: [['sale', 'drop2'], ['sell', 'sell']] },
    Draft: { screen: 'draft', pages: [['equal', 'equal'], ['time', 'clock']] },
  };
  const page = (name, i, extra = {}) => {
    const w = W[name]; const [lk, pk] = w.pages[i];
    return { screen: w.screen, title: name, line: L[lk], pic: pk === 'drop2' ? 'sale' : pk, n: w.pages.length, at: i, ...extra };
  };
  const fig = (key, cap, node, note) => (
    <figure key={key} className="b-fig b-fig--inv" style={{ margin: 0 }}><Fit>{node}</Fit><figcaption><b>{cap}</b>{note ? <span className="b-annot">Review note: {note}</span> : null}</figcaption></figure>
  );
  const Sub = ({ children }) => <h3 className="b-sub">{children}</h3>;
  const row = (name, notes = {}) => (
    <div className={`b-concepts${W[name].pages.length > 2 ? ' b-concepts--four' : ''}`} style={W[name].pages.length > 2 ? { gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' } : undefined}>
      {W[name].pages.map((_, i) => fig(`${name}-${i}`, `${name} ${i + 1}`, <Phone {...page(name, i)} label={`${name}, page ${i + 1}`} />, notes[i]))}
    </div>
  );

  function CallFill({ archived = false, decidedNote }) {
    return (
      <section className="b-sec" id="call-walkthrough-fill" aria-labelledby="call-walkthrough-fill-h">
        <header className="b-sec__head">
          <span className="b-sec__n b-sec__n--code">Walkthroughs</span>
          <div>
            <h2 id="call-walkthrough-fill-h">{archived ? 'Decided: one square card, every page filling it' : 'Your call: one square card, every page filling it'}</h2>
            <p className="b-job">The first-visit pop-ups for Stocks, Matchup, Portfolio and the draft, every page, as you swipe through them.</p>
          </div>
        </header>
        <ul className="b-inv__notes">
          <li><b>Shown at your phone’s text size</b> (the standard size, measured from your recording today), with one example at the largest size at the end.</li>
          <li><b>The card:</b> a square, {CARD.w} × {CARD.h} pt, in the middle of the screen. The same on every page, so nothing changes size when you swipe.</li>
          <li><b>Every page fills it:</b> the picture takes the space the words leave, so short pages get bigger pictures (three rows instead of one, taller day blocks) and long ones are drawn tighter (Matchup’s score and bracket). Nothing scrolls, and no page is mostly empty.</li>
          <li><b>Words:</b> your lines are unchanged. Only pictures changed, listed under each phone.</li>
          <li>{archived ? decidedNote : <><b>Answer with:</b> yes or no.</>}</li>
        </ul>
        <Sub>Stocks</Sub>
        {row('Stocks', { 0: 'Picture: three stocks with + (was one).', 1: 'Picture: three claims (was two).', 2: 'Picture: the stock you drop, an arrow, the one it pays for (was the other way up, no arrow).', 3: 'Picture: as today, the bars a little taller.' })}
        <Sub>Matchup</Sub>
        {row('Matchup', { 0: 'Picture: your week as a race. Both lines start at Monday’s open and run to the chequered line at Friday’s close; yours finishes higher and wins (W), as on the intro cards. No new words.', 1: 'Picture, drawn tighter: the score in one box, the bracket in one row. Its two small headings, “WEEK 3” and “AFTER THE REGULAR SEASON”, are cut.' })}
        <Sub>Portfolio</Sub>
        {row('Portfolio', { 0: 'Picture: the sale, an arrow, the slot keeping its cash (was no arrow, no amount).', 1: 'Picture: three stocks with − (was one).' })}
        <Sub>Draft</Sub>
        {row('Draft', { 0: 'Picture: as Stocks 4.', 1: 'Picture: a bigger clock, three in the queue (was two).' })}
        <Sub>The largest text size · Dark · the whole screen grey</Sub>
        <div className="b-concepts b-concepts--three">{[
          fig('x', 'Stocks 1 · largest text size', <Phone {...page('Stocks', 0, { x: AX5 })} label="Stocks page 1, largest text size" />, 'The card keeps its size; the words and picture scroll inside it.'),
          fig('d', 'Matchup 2 · Dark', <Phone {...page('Matchup', 1, { t: 'dark' })} label="Matchup page 2, Dark" />),
          fig('g', 'Stocks 3 · grey', <Phone {...page('Stocks', 2, { grey: true })} label="Stocks page 3, greyscale" />),
          fig('m1d', 'Matchup 1 · Dark', <Phone {...page('Matchup', 0, { t: 'dark' })} label="Matchup page 1, Dark" />),
          fig('m1g', 'Matchup 1 · grey', <Phone {...page('Matchup', 0, { grey: true })} label="Matchup page 1, greyscale" />),
        ]}</div>
      </section>
    );
  }
  window.KSWtFill = () => null;
  window.KSWtFillArchived = () => <CallFill archived decidedNote={<><b>Decided (2026-12-10):</b> “yes, ok to drop the headings”. Yes to the whole board: one 370 × 370 card, centred, the same on every page; each picture fills the space the words leave; Matchup 1 is the week as a race (after “i dont get why the matchup card is the bars like that. dooesnt make sense to me”); Matchup 2 drops its headings “WEEK 3” and “AFTER THE REGULAR SEASON”.</>} />;
})();

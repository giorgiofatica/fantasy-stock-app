// Stockpile key-screens board — the walkthrough card's one size (2026-12-10). Giorgio, 2026-12-10: "one glaring thing is
// the intro cards look weird when you swipe and the size changes. we should have it be one consistent square pop up and
// not shift ssizes. i want the cards to be more square and take up the middle third of the screen" ("intro cards" = the
// first-visit walkthrough pop-ups, #667). Rule recorded by the Planner at 240b3d77. The worker (feat/walkthrough-square-card)
// found the conflict: a third of the height (291 pt on this 402 x 874 phone) is shorter than most pages (Stocks p4 about
// 355 pt, Matchup p2 about 460 pt today). He asked for "mockups of a and b":
//   A = his words as written: the card is a third of the screen's height, 1.1x as wide (320 x 291), centred. A page that
//       does not fit scrolls inside the card.
//   B = the smallest one size that fits every page at the default text size with no scrolling: full width (370) and as tall
//       as the tallest page (Matchup p2), centred.
// Both: one size on every page of every walkthrough, centred, no resize on a swipe. The close button floats in the top
// corner and the content fades under it (his 2026-11-12 "b"); the dots stay at the bottom of the card. At his text size
// the content scrolls inside the card in both. Pages are drawn from the build's (#667 stills, walkthroughs-cd0ed5a8).
// Review notes sit under the phones.
(function () {
  const { Icon, ICON } = window.KSKit;
  const { Fit } = window.KSGN;
  const Th = ({ t, children }) => <div className={`dr dir-a${t === 'light' ? ' dir-a-light' : ''}`}>{children}</div>;
  const AX5 = 3.1;
  const sz = (px, x, cap) => Math.round(px * Math.min(x, cap || x));
  const fs = (px, x, cap, lh = 1.4) => ({ fontSize: sz(px, x, cap), lineHeight: `${Math.round(px * lh * Math.min(x, cap || x))}px` });
  const DEV = { w: 402, h: 874 };
  // A: a third of the height, 1.1x as wide (capped at the screen less 16 pt each side).
  const A = { h: Math.round(DEV.h / 3), w: Math.min(Math.round(1.1 * Math.round(DEV.h / 3)), DEV.w - 32) };
  // B: full width; the height is the tallest page's (Matchup p2) at the default size: 460 pt in the build (the worker's
  // measure), 443 pt as drawn here (KSWtSizeMeasure: s1 201, s4 333, m1 232, m2 443). 460 = 53% of the screen's height.
  const B_H = 460;
  const B = { h: B_H, w: DEV.w - 32 };

  // ── The words, as in the build (his approved lines and the approved NEW lines of #667) ──
  const BUY = 'While the market’s open, tap + to buy.';
  const EQUAL = 'Every pick is the same dollar amount, so a cheap stock counts as much as an expensive one.';
  const WEEK = "Your week runs Monday's open to Friday's close. Best performance wins.";
  const MATCH = 'Each week you play one team, and the bigger dollar gain wins. The best records make the playoffs.';

  const Box = ({ children, x }) => <div style={{ borderRadius: 16, background: 'var(--c-inset)', padding: 14, display: 'grid', gap: 10, fontSize: sz(13, x, 1.6) }} role="img" aria-label="Picture">{children}</div>;
  const Dot = ({ c, ink, ch, x, d = 26 }) => <span style={{ width: sz(d, x, 1.6), height: sz(d, x, 1.6), flex: 'none', borderRadius: 99, background: c, color: ink || '#fff', display: 'grid', placeItems: 'center', fontWeight: 800, fontSize: sz(d * 0.5, x, 1.6) }}>{ch}</span>;
  function Pic({ kind, x }) {
    const t13 = { fontSize: sz(13, x, 1.6) };
    if (kind === 'buy') return <Box x={x}><div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px', borderRadius: 12, background: 'var(--c-surface)', boxShadow: 'inset 0 0 0 1px var(--c-rim)' }}><Dot x={x} c="var(--c-accent)" ink="var(--c-on-accent)" ch="+" /><b style={{ color: 'var(--c-text)', fontSize: sz(15, x, 1.6) }}>AMGN</b><span style={{ flex: 1 }} /><b className="dr-num" style={{ color: 'var(--c-text)', fontSize: sz(14, x, 1.6) }}>$187.20</b></div></Box>;
    if (kind === 'equal') return <Box x={x}>{[['F', '$11.20', '89.29'], ['NVDA', '$186.42', '5.36'], ['COST', '$918.30', '1.09']].map(([s, p, n]) => (
      <div key={s} style={{ display: 'grid', gap: 4 }}>
        <div style={{ display: 'flex', ...t13, color: 'var(--c-text-2)' }}><b style={{ color: 'var(--c-text)', marginRight: 8 }}>{s}</b><span className="dr-num">{p}</span><span style={{ flex: 1 }} /><span className="dr-num">{n} shares</span></div>
        <div style={{ height: 20, borderRadius: 6, background: 'var(--c-accent)', color: 'var(--c-on-accent)', display: 'flex', justifyContent: 'flex-end', alignItems: 'center', padding: '0 8px', fontWeight: 700, fontSize: 12 }} className="dr-num">$1,000</div>
      </div>))}</Box>;
    if (kind === 'week') return <Box x={x}><div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 6 }}>{['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].map((d) => <div key={d} style={{ display: 'grid', gap: 4, justifyItems: 'center' }}><div style={{ width: '100%', height: 28, borderRadius: 6, background: 'var(--c-accent)' }} /><b style={{ fontSize: sz(12, x, 1.6), color: 'var(--c-text)' }}>{d}</b></div>)}</div></Box>;
    // Matchup p2: this week's score, then the playoff picture (as the build draws it).
    const row = (ch, c, ink, who, amt, tone, w) => <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}><Dot x={x} d={22} c={c} ink={ink} ch={ch} /><b style={{ color: 'var(--c-text)', fontSize: sz(14, x, 1.6) }}>{who}</b><span style={{ flex: 1 }} /><b className="dr-num" style={{ color: tone, fontSize: sz(14, x, 1.6) }}>{amt}</b><b style={{ width: 22, textAlign: 'right', color: 'var(--c-text)', fontSize: sz(13, x, 1.6) }}>{w}</b></div>;
    const seed = (a, b) => <div style={{ borderRadius: 10, background: 'var(--c-surface)', boxShadow: 'inset 0 0 0 1px var(--c-rim)', padding: '6px 10px', display: 'grid', ...t13, color: 'var(--c-text)' }}><span>{a}</span><span style={{ color: 'var(--c-text-2)' }}>{b}</span></div>;
    return (
      <Box x={x}>
        <span className="dr-tag" style={{ color: 'var(--c-text-2)' }}>WEEK 3</span>
        {row('RB', 'var(--c-you)', '#fff', 'You', '+$24.10', 'var(--c-gain)', 'W')}
        {row('MR', 'var(--c-border-strong)', 'var(--c-text)', 'Marco R.', '−$8.30', 'var(--c-loss)', '')}
        <div style={{ height: 1, background: 'var(--c-border)', margin: '2px 0' }} />
        <span className="dr-tag" style={{ color: 'var(--c-text-2)' }}>AFTER THE REGULAR SEASON</span>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr auto auto', gap: 10, alignItems: 'center' }}>
          <div style={{ display: 'grid', gap: 8 }}>{seed('1 You', '4 Elena M.')}{seed('2 Luca C.', '3 Marco R.')}</div>
          <Icon d="m9 6 6 6-6 6" size={16} width={2.4} />
          <b style={{ padding: '8px 12px', borderRadius: 10, background: 'var(--c-accent-tint)', color: 'var(--c-text)', ...t13 }}>Final</b>
        </div>
      </Box>
    );
  }

  /** The card. size = {w,h} (fixed) or null (fits its content: the measuring copy). scroll = how far the content is scrolled. */
  function Card({ x = 1, size, title, line, pic, n, at, scroll = 0 }) {
    const fixed = !!size;
    const top = fixed ? Math.round((DEV.h - size.h) / 2) : 150;
    const fade = (dir) => <div style={{ position: 'absolute', left: 0, right: 0, [dir]: 0, height: 28, background: `linear-gradient(to ${dir === 'top' ? 'bottom' : 'top'}, var(--c-surface), transparent)`, pointerEvents: 'none', zIndex: 2 }} />;
    return (
      <>
        <div style={{ position: 'absolute', inset: 0, background: 'rgba(8,12,28,.42)', zIndex: 4 }} />
        <div style={{ position: 'absolute', left: fixed ? Math.round((DEV.w - size.w) / 2) : 16, width: fixed ? size.w : DEV.w - 32, top, height: fixed ? size.h : undefined, zIndex: 5, borderRadius: 24, background: 'var(--c-surface)', boxShadow: '0 18px 50px rgba(0,0,0,.3)', overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
          {/* the floating close (his 11-12 "b"): it stays in the corner and the content passes under it */}
          <span style={{ position: 'absolute', top: 14, right: 14, zIndex: 3, width: 32, height: 32, borderRadius: 16, background: 'var(--c-inset)', display: 'grid', placeItems: 'center', color: 'var(--c-text)' }}><Icon d={ICON.close} size={15} width={2.6} /></span>
          <div style={{ position: 'relative', flex: 1, minHeight: 0, overflow: 'hidden' }}>
            {scroll > 0 ? fade('top') : null}
            <div className="wsq-body" style={{ padding: '18px 20px 8px', display: 'grid', gap: 12, transform: `translateY(${-scroll}px)` }}>
              <b style={{ ...fs(20, x, 1.6, 1.3), color: 'var(--c-text)', paddingRight: 40 }}>{title}</b>
              <span style={{ ...fs(15, x, null, 1.45), color: 'var(--c-text)' }}>{line}</span>
              <Pic kind={pic} x={x} />
            </div>
            {fixed ? fade('bottom') : null}
          </div>
          <div style={{ display: 'flex', justifyContent: 'center', gap: 9, padding: '10px 0 16px' }}>{Array.from({ length: n }, (_, i) => <span key={i} style={{ width: 7, height: 7, borderRadius: 4, background: i === at ? 'var(--c-text)' : 'var(--c-border-strong)' }} />)}</div>
        </div>
      </>
    );
  }

  function Backdrop({ screen }) {
    const rows = screen === 'stocks'
      ? ['AVGO', 'BRK.B', 'JPM', 'LLY', 'WMT', 'XOM', 'V'].map((s) => <div key={s} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '14px 0', borderBottom: '1px solid var(--c-border)' }}><span style={{ width: 26, height: 26, borderRadius: 13, background: 'var(--c-accent)' }} /><b style={{ color: 'var(--c-text)', fontSize: 17 }}>{s}</b><span style={{ flex: 1 }} /><span className="dr-num" style={{ color: 'var(--c-text)', fontSize: 16 }}>$301.55</span></div>)
      : [['COST', '+$12.59', 'DIS'], ['V', '+$13.50', 'KO'], ['TSLA', '−$26.94', 'BA'], ['NVDA', '+$9.20', 'AMGN']].map(([a, g, b]) => <div key={a} style={{ display: 'flex', justifyContent: 'space-between', padding: '18px 12px', marginBottom: 8, borderRadius: 12, background: 'var(--c-inset)', fontSize: 17 }}><b style={{ color: 'var(--c-text)' }}>{a}</b><b className="dr-num" style={{ color: 'var(--c-gain)' }}>{g}</b><b style={{ color: 'var(--c-text)' }}>{b}</b></div>);
    return (
      <div style={{ position: 'absolute', top: 54, left: 16, right: 16, bottom: 78, overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', padding: '6px 0 12px', gap: 8 }}><span style={{ padding: '6px 12px', borderRadius: 20, boxShadow: 'inset 0 0 0 1.5px var(--c-border-strong)', fontWeight: 600, color: 'var(--c-text)' }}>Stock Scudetto</span><span style={{ flex: 1 }} /><span style={{ width: 36, height: 36, borderRadius: 18, background: 'var(--c-you)' }} /></div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', padding: 4, borderRadius: 12, background: 'var(--c-inset)', marginBottom: 12, fontSize: 14, color: 'var(--c-text-2)', textAlign: 'center' }}><span style={{ padding: 6, borderRadius: 9, background: 'var(--c-surface)', color: 'var(--c-text)' }}>{screen === 'stocks' ? 'Available' : 'My matchup'}</span><span style={{ padding: 6 }}>{screen === 'stocks' ? 'Watching' : 'All matchups'}</span></div>
        {rows}
      </div>
    );
  }
  function TabBar({ on }) {
    const STORE = 'M4.5 4h15l1.5 5H3z M5 11.5V20h14v-8.5';
    const tb = (d, l) => <span key={l} style={{ display: 'grid', justifyItems: 'center', gap: 2, color: l === on ? 'var(--c-accent)' : 'var(--c-text-2)', fontSize: 10, fontWeight: 600 }}><Icon d={d} size={22} width={2} />{l}</span>;
    return <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 78, background: 'var(--c-bg)', borderTop: '1px solid var(--c-border)', display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', paddingTop: 8, zIndex: 3 }}>{tb(ICON.home, 'Home')}{tb(ICON.matchup, 'Matchup')}{tb(ICON.league, 'League')}{tb(ICON.portfolio, 'Portfolio')}{tb(STORE, 'Stocks')}</div>;
  }
  const OS = () => <div className="ks-os"><span>9:41</span><span className="ks-os__island" /><span className="ks-os__icons"><span className="ks-os__bars"><i /><i /><i /><i /></span><span className="ks-os__batt"><i /></span></span></div>;
  function Phone(card) {
    const { t = 'light', grey, label, screen } = card;
    return (
      <Th t={t}>
        <div className="ks-device" role="img" aria-label={label} style={{ filter: grey ? 'grayscale(1)' : 'none' }}>
          <OS />
          <Backdrop screen={screen} />
          <TabBar on={screen === 'stocks' ? 'Stocks' : 'Matchup'} />
          <Card {...card} />
          <span className="ks-home-ind" style={{ zIndex: 6 }} />
        </div>
      </Th>
    );
  }

  const P = {
    s1: { screen: 'stocks', title: 'Stocks', line: BUY, pic: 'buy', n: 4, at: 0 },
    s4: { screen: 'stocks', title: 'Stocks', line: EQUAL, pic: 'equal', n: 4, at: 3 },
    m1: { screen: 'matchup', title: 'Matchup', line: WEEK, pic: 'week', n: 2, at: 0 },
    m2: { screen: 'matchup', title: 'Matchup', line: MATCH, pic: 'match', n: 2, at: 1 },
  };
  const NAME = { s1: 'Stocks 1', s4: 'Stocks 4', m1: 'Matchup 1', m2: 'Matchup 2' };
  const fig = (key, cap, node, note) => (
    <figure key={key} className="b-fig b-fig--inv" style={{ margin: 0 }}><Fit>{node}</Fit><figcaption><b>{cap}</b>{note ? <span className="b-annot">Review note: {note}</span> : null}</figcaption></figure>
  );
  const Sub = ({ children }) => <h3 className="b-sub">{children}</h3>;
  const pair = (key, page, extra = {}, notes = []) => (
    <div className="b-concepts">{[
      fig(`${key}-a`, `A · ${NAME[page]}${extra.cap || ''}`, <Phone {...P[page]} size={A} {...extra} label={`A, ${page}`} />, notes[0]),
      fig(`${key}-b`, `B · ${NAME[page]}${extra.cap || ''}`, <Phone {...P[page]} size={B} {...extra} label={`B, ${page}`} />, notes[1]),
    ]}</div>
  );

  function CallSquare({ archived = false, decidedNote }) {
    return (
      <section className="b-sec" id="call-walkthrough-size" aria-labelledby="call-walkthrough-size-h">
        <header className="b-sec__head">
          <span className="b-sec__n b-sec__n--code">Walkthroughs</span>
          <div>
            <h2 id="call-walkthrough-size-h">{archived ? 'Decided: neither size as drawn' : 'Your call: the walkthrough card’s one size'}</h2>
            <p className="b-job">The pop-up that explains Stocks, Matchup, Portfolio and the draft the first time. Today it changes size from page to page.</p>
          </div>
        </header>
        <ul className="b-inv__notes">
          <li><b>A · a third of the screen:</b> {A.w} × {A.h} pt, centred, as you described. Most pages don’t fit, so you scroll inside the card to read the rest.</li>
          <li><b>B · fits every page:</b> {B.w} × {B.h} pt, centred: the width of the screen less a margin, and as tall as the tallest page (Matchup’s second). Nothing scrolls at the normal text size. It’s taller than it is wide.</li>
          <li><b>The same in both:</b> one size for every page of every walkthrough, so nothing jumps when you swipe. The × stays in the corner and the dots stay at the bottom.</li>
          <li><b>The Design Lead recommends B.</b> Its size never changes and no page hides half its picture. A square card is only possible if pages get shorter.</li>
          <li>{archived ? decidedNote : <><b>Answer with:</b> A or B.</>}</li>
        </ul>
        <Sub>Matchup, first page</Sub>
        {pair('m1', 'm1')}
        <Sub>Matchup, second page</Sub>
        {pair('m2', 'm2', {}, ['The playoff picture is below: scroll inside the card to see it.', 'The tallest page sets B’s height.'])}
        <Sub>Stocks, first page</Sub>
        {pair('s1', 's1', {}, [null, 'The short pages leave room at the bottom: the card keeps its size.'])}
        <Sub>Stocks, last page</Sub>
        {pair('s4', 's4', {}, ['Scroll inside the card to see the last stock.'])}
        <Sub>Your text size · Stocks, first page</Sub>
        {pair('x', 's1', { x: AX5, cap: ' · your text size' }, ['Scroll inside the card to read the rest and see the picture.', 'This page still fits; a longer one scrolls inside the card.'])}
        <Sub>Dark · Matchup, second page</Sub>
        {pair('d', 'm2', { t: 'dark', cap: ' · Dark' })}
        <Sub>The whole screen grey · Stocks, last page</Sub>
        {pair('g', 's4', { grey: true, cap: ' · grey' })}
      </section>
    );
  }
  /** The measuring copy: every page at the default size, the card fitting its content (B's width). Not on the board. */
  window.KSWtSizeMeasure = () => <div style={{ position: 'absolute', left: -5000, top: 0 }}>{Object.keys(P).map((k) => <div key={k} data-wsq={k} style={{ position: 'relative', width: DEV.w, height: DEV.h }}><Th t="light"><Card {...P[k]} size={null} /></Th></div>)}</div>;
  window.KSWtSize = () => null;
  window.KSWtSizeArchived = () => <CallSquare archived decidedNote={<><b>Decided (2026-12-10):</b> neither. “there shouldnt be weird white space. we need to design and fit these cards so all of take up roughly the same amount of space on the card. the second card is basically all white space, cant happen”. The card stays one fixed, more square size; the pages are redrawn to fill it evenly: #call-walkthrough-fill.</>} />;
})();

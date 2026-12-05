// Stockpile key-screens board — "Your call: the picture under 'Sell any time the market's open.'" (2026-12-05).
// The Portfolio walkthrough's page 2 (approved 12-01, #call-walkthroughs) drew the BUY picture (an AMGN line with a +)
// under a SELL line; the build (#667) shows it as drawn. Two options, only the mark changes:
//   A · as built: the + line (the Stocks walkthrough's buy picture).
//   B · a sell line: the same row with the red −, the mark the Portfolio page 1 and the Stocks drop page already use.
// Drawn as the build shows it: the walkthrough's words follow the phone's text size (they are not capped), the picture
// keeps its size. No new words. Review notes sit under the phones.
(function () {
  const { Icon, ICON } = window.KSKit;
  const { Fit } = window.KSGN;
  const Th = ({ t, children }) => <div className={`dr dir-a${t === 'light' ? ' dir-a-light' : ''}`}>{children}</div>;
  const k = (x, cap) => Math.min(x, cap || x);
  const fs = (px, x, cap, lh = 1.3) => ({ fontSize: Math.round(px * k(x, cap)), lineHeight: `${Math.round(px * lh * k(x, cap))}px` });
  const AX5 = 3.1;
  const STORE = 'M4.5 4h15l1.5 5H3z M3 9c0 1.5 1.1 2.5 2.5 2.5S8 10.5 8 9c0 1.5 1.1 2.5 2.5 2.5S13 10.5 13 9c0 1.5 1.1 2.5 2.5 2.5S18 10.5 18 9c0 1.5 1.1 2.5 2.5 2.5 M5 11.5V20h14v-8.5 M10 20v-5h4v5';
  const INFO = 'M12 3a9 9 0 1 1 0 18a9 9 0 0 1 0-18z M12 10.5v6 M12 7.4v.2';
  const SELL_OPEN = 'Sell any time the market’s open.'; // approved 12-01

  const Dot = ({ c, ink, ch }) => <span style={{ width: 26, height: 26, flex: '0 0 26px', borderRadius: 13, background: c, color: ink, display: 'grid', placeItems: 'center', fontWeight: 800, fontSize: 16 }}>{ch}</span>;
  function Pic({ v }) {
    const lead = v === 'a' ? <Dot c="var(--c-accent)" ink="var(--c-on-accent)" ch="+" /> : <Dot c="var(--c-loss-fill)" ink="var(--c-on-you)" ch="−" />;
    return (
      <div style={{ borderRadius: 16, background: 'var(--c-inset)', padding: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px', borderRadius: 12, background: 'var(--c-surface)', boxShadow: 'inset 0 0 0 1px var(--c-rim)' }}>
          {lead}<b style={{ color: 'var(--c-text)', fontSize: 15 }}>AMGN</b><span style={{ flex: 1 }} /><b className="dr-num" style={{ fontSize: 14, color: 'var(--c-text)' }}>$187.20</b>
        </div>
      </div>
    );
  }

  function OS() {
    return <div className="ks-os"><span>1:07</span><span className="ks-os__island" /><span className="ks-os__icons"><span className="ks-os__bars"><i /><i /><i /><i /></span><span className="ks-os__batt"><i /></span></span></div>;
  }
  function TabBar() {
    const tb = (d, l) => <span key={l} style={{ display: 'grid', justifyItems: 'center', gap: 2, color: l === 'Portfolio' ? 'var(--c-accent)' : 'var(--c-text-2)', fontSize: 10, fontWeight: 600 }}><Icon d={d} size={22} width={2} />{l}</span>;
    return <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 78, background: 'var(--c-bg)', borderTop: '1px solid var(--c-border)', display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', paddingTop: 8, zIndex: 3 }}>{tb(ICON.home, 'Home')}{tb(ICON.matchup, 'Matchup')}{tb(ICON.league, 'League')}{tb(ICON.portfolio, 'Portfolio')}{tb(STORE, 'Stocks')}</div>;
  }
  function Backdrop({ x }) {
    return (
      <div style={{ position: 'absolute', top: 54, left: 0, right: 0, bottom: 78, padding: '0 16px', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 0 10px' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 12px', borderRadius: 20, boxShadow: 'inset 0 0 0 1.5px var(--c-border-strong)', ...fs(16, x, 1.3), fontWeight: 600, color: 'var(--c-text)' }}>Stock Scudetto<Icon d={ICON.chevron} size={13} width={2.4} /></span>
          <span style={{ flex: 1 }} />
          <span style={{ width: 36, height: 36, display: 'grid', placeItems: 'center', color: 'var(--c-text-2)' }}><Icon d={INFO} size={22} width={2} /></span>
          <span style={{ width: 36, height: 36, borderRadius: 18, background: 'var(--c-you)', color: '#fff', display: 'grid', placeItems: 'center', fontSize: 13, fontWeight: 700 }}>RB</span>
        </div>
        <span style={{ ...fs(12, x, 1.3), color: 'var(--c-text-2)' }}>Portfolio value</span>
        <b className="dr-num" style={{ ...fs(34, x, 1.3), color: 'var(--c-text)', margin: '2px 0 14px' }}>$12,416.78</b>
        <b style={{ ...fs(17, x, 1.3), color: 'var(--c-text)', margin: '120px 0 4px' }}>Holdings</b>
        {['NVDA', 'AAPL', 'CRM', 'V', 'COST', 'KO', 'DIS', 'AMGN'].map((s) => <div key={s} style={{ display: 'flex', justifyContent: 'space-between', padding: '12px 0', borderBottom: '1px solid var(--c-border)', ...fs(16, x, 1.3) }}><b style={{ color: 'var(--c-text)' }}>{s}</b><span className="dr-num" style={{ color: 'var(--c-text-2)' }}>$2,104.10</span></div>)}
      </div>
    );
  }
  // As the build draws it: the card hugs its content below the bar; the title is capped, the words follow the text size.
  function Popup({ x, v }) {
    return (
      <>
        <div style={{ position: 'absolute', inset: 0, background: 'rgba(8,12,28,.42)', zIndex: 4 }} />
        <div style={{ position: 'absolute', left: 16, right: 16, top: x > 1 ? 62 : 150, zIndex: 5, borderRadius: 22, background: 'var(--c-surface)', boxShadow: '0 18px 50px rgba(0,0,0,.3)', padding: 18, display: 'grid', alignContent: 'start', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}><b style={{ ...fs(20, x, 1.6), color: 'var(--c-text)' }}>Portfolio</b><span style={{ width: 32, height: 32, borderRadius: 16, background: 'var(--c-inset)', display: 'grid', placeItems: 'center', color: 'var(--c-text)' }}><Icon d={ICON.close} size={15} width={2.6} /></span></div>
          <span style={{ ...fs(16, x), color: 'var(--c-text)', textWrap: 'pretty' }}>{SELL_OPEN}</span>
          <Pic v={v} />
          <div style={{ display: 'flex', justifyContent: 'center', gap: 7 }}>{[0, 1].map((i) => <span key={i} style={{ width: 7, height: 7, borderRadius: 4, background: i === 1 ? 'var(--c-text)' : 'var(--c-border-strong)' }} />)}</div>
        </div>
      </>
    );
  }
  function Phone({ t = 'light', x = 1, v, grey, label }) {
    return (
      <Th t={t}>
        <div className="ks-device" role="img" aria-label={label} style={{ filter: grey ? 'grayscale(1)' : 'none' }}>
          <OS /><Backdrop x={x} /><TabBar /><Popup x={x} v={v} />
          <span className="ks-home-ind" style={{ zIndex: 6 }} />
        </div>
      </Th>
    );
  }

  const fig = (key, cap, node, note) => (
    <figure key={key} className="b-fig b-fig--inv" style={{ margin: 0 }}><Fit>{node}</Fit><figcaption><b>{cap}</b>{note ? <span className="b-annot">Review note: {note}</span> : null}</figcaption></figure>
  );
  const Sub = ({ children }) => <h3 className="b-sub">{children}</h3>;
  const pair = (key, props, labelA, labelB, noteA, noteB) => (
    <div className="b-concepts">{[
      fig(`a-${key}`, `A · as built (+) · ${labelA}`, <Phone v="a" {...props} label={`A, ${labelA}`} />, noteA),
      fig(`b-${key}`, `B · a sell line (−) · ${labelB}`, <Phone v="b" {...props} label={`B, ${labelB}`} />, noteB),
    ]}</div>
  );

  function CallWalkSell({ archived = false, decidedNote }) {
    return (
      <section className="b-sec" id="call-walkthrough-sell" aria-labelledby="call-walkthrough-sell-h">
        <header className="b-sec__head">
          <span className="b-sec__n b-sec__n--code">Walkthroughs</span>
          <div>
            <h2 id="call-walkthrough-sell-h">{archived ? 'Decided: the picture under “Sell any time”' : 'Your call: the picture under “Sell any time”'}</h2>
            <p className="b-job">Portfolio walkthrough, page 2 of 2. Only the mark on the stock changes.</p>
          </div>
        </header>
        <ul className="b-inv__notes">
          <li><b>Why this is back:</b> the board you approved on Dec 1 drew this page with the buy picture (a + on AMGN), and the build shows it that way. Under a line about selling, a + reads as buying.</li>
          <li><b>A · as built:</b> the + line, the same picture as the Stocks walkthrough’s first page.</li>
          <li><b>B · a sell line:</b> the same row with the red −, the mark Portfolio’s first page and the Stocks drop page already use for a sale.</li>
          <li><b>The Design Lead recommends B.</b> The picture then says what the words say, and the − means “sell” on every page that shows one.</li>
          <li><b>New words:</b> none.</li>
          <li>{archived ? decidedNote : <><b>Answer with:</b> A or B.</>}</li>
        </ul>
        <Sub>Light</Sub>
        {pair('l', {}, 'Light', 'Light', null, null)}
        <Sub>Your text size</Sub>
        {pair('x', { x: AX5 }, 'your text size', 'your text size', 'As the build shows it at your size: the words grow, the picture keeps its size.', null)}
        <Sub>Dark</Sub>
        {pair('d', { t: 'dark' }, 'Dark', 'Dark', null, null)}
        <Sub>The whole screen grey</Sub>
        {pair('g', { grey: true }, 'grey', 'grey', null, 'In grey the two marks differ by their sign, + or −, not their colour.')}
      </section>
    );
  }
  window.KSWalkSell = () => null;
  window.KSWalkSellArchived = () => <CallWalkSell archived decidedNote={<><b>Decided (2026-12-05):</b> “B”, the sell line: the AMGN row with the red −, the mark the other sale pages use. A (the + as built) not picked. Recorded in PRODUCT_RULES by the Planner (planner/walkthrough-sell-picture); the build (#667) changes the picture.</>} />;
})();

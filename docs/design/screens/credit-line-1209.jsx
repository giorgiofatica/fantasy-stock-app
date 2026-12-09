// Stockpile key-screens board — "Your call: the Alpaca line on a stock" (2026-12-09).
// Every stock sheet whose button is greyed shows two small grey lines under it: the reason ("Buying waits for a live price.",
// "Market's closed…", the budget line) and the data credit "Market data provided by Alpaca". He picked that shape on the 12-05
// waiting board and main ships it for every reason; on 12-09 he objected to the same shape on Claims ("filling the screen with
// so much text"). The Planner asked for the A/B (same state in both phones; last in his queue; not for build 18).
// A: as today. B: the credit moves up to sit with the chart (under the 1W…YTD row), so the reason stands alone under the button;
// at the largest text size the credit scrolls with the chart instead of being pinned, which frees room. Same words in both; the
// rule "credit Alpaca on price surfaces" holds in both. The state drawn: a stock waiting for a live price at night (hours part 2),
// with "Last trade" as the part 2 gate asked (semibold, tight under the price). Review notes sit under the phones.
(function () {
  const { Icon, ICON } = window.KSKit;
  const { Fit } = window.KSGN;
  const Th = ({ t, children }) => <div className={`dr dir-a${t === 'light' ? ' dir-a-light' : ''}`}>{children}</div>;
  const CAP = 1.6; // SHEET_TEXT_MAX_SCALE
  const k = (x) => Math.min(x, CAP);
  const fs = (px, x, lh = 1.3) => ({ fontSize: Math.round(px * k(x)), lineHeight: `${Math.round(px * lh * k(x))}px` });
  const AX5 = 3.1;
  const STAR = 'm12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z';
  const CREDIT = 'Market data provided by Alpaca';

  function Sheet({ t = 'light', x = 1, v, grey, label }) {
    const big = x > 1;
    const credit = <span style={{ display: 'block', textAlign: 'center', ...fs(12, x), color: 'var(--c-text-2)' }}>{CREDIT}</span>;
    return (
      <Th t={t}>
        <div className="ks-device" role="img" aria-label={label} style={{ filter: grey ? 'grayscale(1)' : 'none' }}>
          <div className="ks-os"><span>11:00</span><span className="ks-os__island" /><span className="ks-os__icons"><span className="ks-os__bars"><i /><i /><i /><i /></span><span className="ks-os__batt"><i /></span></span></div>
          <div style={{ position: 'absolute', top: 54, left: 16, right: 16, display: 'flex', alignItems: 'center' }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 12px', borderRadius: 20, boxShadow: 'inset 0 0 0 1.5px var(--c-border-strong)', fontSize: 16, fontWeight: 700, color: 'var(--c-text)' }}>Stock Scudetto<Icon d={ICON.chevron} size={13} width={2.4} /></span>
          </div>
          <div style={{ position: 'absolute', inset: 0, background: 'rgba(8,12,28,.32)' }} />
          <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, ...(big ? { top: 150 } : {}), background: 'var(--c-bg)', borderRadius: '22px 22px 0 0', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
            <span style={{ alignSelf: 'center', width: 36, height: 5, borderRadius: 3, background: 'var(--c-border-strong)', margin: '8px 0 10px' }} />
            {/* the scroll */}
            <div style={{ flex: big ? 1 : 'none', minHeight: 0, overflow: 'hidden', padding: '0 20px', display: 'flex', flexDirection: 'column', gap: 20 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <span style={{ width: 48, height: 48, flex: '0 0 48px', borderRadius: 24, background: 'var(--c-inset)', display: 'grid', placeItems: 'center', fontSize: 12, fontWeight: 800, color: 'var(--c-text)' }}>AMD</span>
                <span style={{ flex: 1, minWidth: 0, display: 'grid', gap: 2 }}>
                  <b style={{ ...fs(24, x, 1.15), fontWeight: 800, color: 'var(--c-text)' }}>AMD</b>
                  <span style={{ ...fs(14, x), color: 'var(--c-text-2)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>Advanced Micro Devices</span>
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '0 14px', minHeight: 40, borderRadius: 22, boxShadow: 'inset 0 0 0 1.5px var(--c-border-strong)', ...fs(15, x), fontWeight: 700, color: 'var(--c-text)' }}><Icon d={STAR} size={Math.round(16 * k(x))} width={2} />Save</span>
                <span style={{ color: 'var(--c-text-2)', display: 'grid' }}><Icon d={ICON.close} size={big ? 26 : 20} width={2.2} /></span>
              </div>
              <div style={{ display: 'grid', gap: 4 }}>
                <b className="dr-num" style={{ ...fs(40, x, 1.1), fontWeight: 800, color: 'var(--c-text)' }}>$160.00</b>
                <span style={{ ...fs(14, x), fontWeight: 600, color: 'var(--c-text-2)' }}>Last trade 12:58 PM PT</span>
                <span style={{ ...fs(14, x), color: 'var(--c-text-2)', marginTop: 6 }}><b style={{ color: 'var(--c-gain)' }}>+$3.33 (+2.13%)</b> past week</span>
              </div>
              <div>
                <svg viewBox="0 0 100 60" preserveAspectRatio="none" style={{ display: 'block', width: 'calc(100% + 40px)', margin: '0 -20px', height: big ? 110 : 120 }}>
                  <polyline points="0,32 25,34 52,50 76,20 100,6" fill="none" stroke="var(--c-gain)" strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
                </svg>
                <div style={{ display: 'flex', justifyContent: 'space-between', ...fs(12, x), color: 'var(--c-text-2)', marginTop: 8 }}>{['Fri', 'Mon', 'Tue', 'Wed', 'Thu'].map((d) => <span key={d}>{d}</span>)}</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: big ? 10 : 6, marginTop: 14, ...fs(13, x), fontWeight: 700 }}>
                  {['1W', '1M', '3M', '6M', 'Season', 'YTD'].map((r) => <span key={r} style={{ padding: '6px 12px', borderRadius: 16, background: r === '1W' ? 'var(--c-accent)' : 'transparent', color: r === '1W' ? 'var(--c-bg)' : 'var(--c-text-2)' }}>{r}</span>)}
                </div>
                {v === 'b' ? <div style={{ marginTop: 14 }}>{credit}</div> : null}
              </div>
              <span style={{ ...fs(14, x), color: 'var(--c-text-2)' }}>No one in Stock Scudetto owns AMD</span>
            </div>
            {/* pinned under the scroll */}
            <div style={{ padding: '20px 20px 30px', display: 'grid', gap: 14, background: 'var(--c-bg)' }}>
              <span style={{ display: 'grid', placeItems: 'center', minHeight: Math.round(50 * Math.max(1, k(x) * 0.85)), borderRadius: 30, background: 'var(--c-accent)', color: 'var(--c-bg)', opacity: 0.45, ...fs(17, x), fontWeight: 800 }}>Review buy</span>
              <span style={{ textAlign: 'center', ...fs(13, x), color: 'var(--c-text-2)' }}>Buying waits for a live price.</span>
              {v === 'a' ? credit : null}
            </div>
          </div>
          <span className="ks-home-ind" style={{ zIndex: 6 }} />
        </div>
      </Th>
    );
  }

  const fig = (key, cap, node, note) => (
    <figure key={key} className="b-fig b-fig--inv" style={{ margin: 0 }}><Fit>{node}</Fit><figcaption><b>{cap}</b>{note ? <span className="b-annot">Review note: {note}</span> : null}</figcaption></figure>
  );
  const Sub = ({ children }) => <h3 className="b-sub">{children}</h3>;
  const pair = (key, p, capA, capB, noteA, noteB) => (
    <div className="b-concepts">{[
      fig(`${key}-a`, capA, <Sheet v="a" {...p} label={`A: ${capA}`} />, noteA),
      fig(`${key}-b`, capB, <Sheet v="b" {...p} label={`B: ${capB}`} />, noteB),
    ]}</div>
  );

  function CallCreditLine({ archived = false, decidedNote }) {
    return (
      <section className="b-sec" id="call-credit-line" aria-labelledby="call-credit-line-h">
        <header className="b-sec__head">
          <span className="b-sec__n b-sec__n--code">Stocks</span>
          <div>
            <h2 id="call-credit-line-h">{archived ? 'Decided: where “Market data provided by Alpaca” sits' : 'Your call: where “Market data provided by Alpaca” sits'}</h2>
            <p className="b-job">A stock you can’t buy right now. Under the grey button, two small lines today.</p>
          </div>
        </header>
        <ul className="b-inv__notes">
          <li><b>A:</b> as today. The reason, then the Alpaca line, both under the button.</li>
          <li><b>B:</b> the Alpaca line moves up to the chart. Only the reason stays under the button.</li>
          <li>The same words and the same number of lines in both. Every greyed button in the app follows the pick.</li>
          <li>{archived ? decidedNote : <><b>Answer with:</b> A or B.</>}</li>
        </ul>
        <Sub>Light</Sub>
        {pair('l', {}, 'A · under the button', 'B · with the chart')}
        <Sub>Your text size</Sub>
        {pair('x', { x: AX5 }, 'A · under the button · your text size', 'B · with the chart · your text size', null, 'The Alpaca line scrolls with the chart, so the bottom holds one line less.')}
        <Sub>Dark and grey</Sub>
        {pair('d', { t: 'dark' }, 'A · Dark', 'B · Dark')}
        {pair('g', { grey: true }, 'A · grey', 'B · grey')}
      </section>
    );
  }
  window.KSCreditLine = () => null;
  window.KSCreditLineArchived = () => <CallCreditLine archived decidedNote={<><b>Decided (2026-12-09), not for build 18:</b> “B”: “Market data provided by Alpaca” sits with the chart, under the 1W…YTD row; only the reason stays under a greyed button, and at large text sizes the credit scrolls with the chart. Applies to every stock sheet. A (as today) not picked. Recorded in PRODUCT_RULES by the Planner.</>} />;
})();

// Stockpile key-screens board — two calls on prices at night (2026-12-03). The hours plan (§6 decision 3) and his price
// pick of 2026-12-03 (A, "start on what we have"). The Planner's states for the price spec (2026-12-03), sent as a field:
//   live trade (regular hours) · from quotes (added hours, heavily traded: worked out from the live buy and sell quotes;
//   buy and sell allowed) · waiting (added hours, no good live quote: the price is the last real trade, with its time;
//   buy and sell wait). A tap that races a stock turning "waiting" is refused by the server with a reason.
//   #call-hours-waiting: where a waiting stock says so (A at the price / B at the button).
//   #call-hours-quotes:  whether a price worked out from quotes is labelled (A no label / B a label).
// Monday 11:00 PM on his phone (Pacific, his 11-10 rule). No thresholds on screen. Every new line is a PROPOSAL.
// Review notes sit under the phones.
(function () {
  const { Icon, ICON } = window.KSKit;
  const { Fit } = window.KSGN;
  const Th = ({ t, children }) => <div className={`dr dir-a${t === 'light' ? ' dir-a-light' : ''}`}>{children}</div>;
  const k = (x, cap) => Math.min(x, cap || x);
  const fs = (px, x, cap, lh = 1.28) => ({ fontSize: Math.round(px * k(x, cap)), lineHeight: `${Math.round(px * lh * k(x, cap))}px` });
  const AX5 = 3.1;
  const NW = ({ children }) => <span style={{ whiteSpace: 'nowrap' }}>{children}</span>;
  const W = {
    lastTrade: <>Last trade <NW>12:58 PM</NW> PT</>,
    waitsBuy: 'Buying waits for a live price.',
    bLine: <>No live price now. Last trade <NW>12:58 PM</NW> PT.</>,
    refused: 'WDFC has no live price right now.',
    quotes: 'From live buy and sell quotes',
  };
  const STOCKS = {
    WDFC: { name: 'WD-40', price: '$211.42', week: '+$4.10 (+1.98%)', pts: '0,70 25,64 50,60 75,52 100,55' },
    NVDA: { name: 'NVIDIA', price: '$318.37', week: '+$11.92 (+3.89%)', pts: '0,78 25,66 50,70 75,48 100,30' },
  };

  function OS() {
    return <div className="ks-os"><span>11:00</span><span className="ks-os__island" /><span className="ks-os__icons"><span className="ks-os__bars"><i /><i /><i /><i /></span><span className="ks-os__batt"><i /></span></span></div>;
  }
  /** The stock sheet over Stocks. sym; atPrice: a line under the price; below: the line under the button; live: the button is live. */
  function Sheet({ t = 'light', x = 1, sym, atPrice, below, live, reviewing, grey, label }) {
    const s = STOCKS[sym];
    const muted = atPrice != null;
    return (
      <Th t={t}>
        <div className="ks-device" role="img" aria-label={label} style={{ filter: grey ? 'grayscale(1)' : 'none' }}>
          <OS />
          <div style={{ position: 'absolute', top: 54, left: 16, right: 16, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 12px', borderRadius: 20, boxShadow: 'inset 0 0 0 1.5px var(--c-border-strong)', fontSize: 16, fontWeight: 700, color: 'var(--c-text)' }}>Stock Scudetto<Icon d={ICON.chevron} size={13} width={2.4} /></span>
          </div>
          <div style={{ position: 'absolute', inset: 0, background: 'rgba(8,12,28,.32)' }} />
          <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, top: 150, background: 'var(--c-bg)', borderRadius: '22px 22px 0 0', padding: '10px 20px 0', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
            <span style={{ alignSelf: 'center', width: 36, height: 5, borderRadius: 3, background: 'var(--c-border-strong)', marginBottom: 10 }} />
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <span style={{ width: 48, height: 48, flex: '0 0 48px', borderRadius: 24, background: 'var(--c-inset)', display: 'grid', placeItems: 'center', fontSize: 11, fontWeight: 800, color: 'var(--c-text)' }}>{sym}</span>
              <span style={{ flex: 1, minWidth: 0, display: 'grid' }}>
                <b style={{ ...fs(24, x, 1.3, 1.15), color: 'var(--c-text)' }}>{sym}</b>
                <span style={{ ...fs(14, x, 1.3), color: 'var(--c-text-2)' }}>{s.name}</span>
              </span>
              <span style={{ color: 'var(--c-text-2)', display: 'grid' }}><Icon d={ICON.close} size={20} width={2.2} /></span>
            </div>
            <b className="dr-num" style={{ ...fs(38, x, 1.3, 1.15), color: 'var(--c-text)', marginTop: 12 }}>{s.price}</b>
            {atPrice ? <span style={{ ...fs(14, x), fontWeight: 600, color: 'var(--c-text-2)', marginTop: 2 }}>{atPrice}</span> : null}
            <span style={{ ...fs(13, x), color: 'var(--c-text-2)', marginTop: 6 }}><b style={{ color: 'var(--c-gain)' }}>{s.week}</b> past week</span>
            <svg viewBox="0 0 100 90" preserveAspectRatio="none" style={{ width: '100%', height: Math.max(60, 150 - (x - 1) * 60), margin: '10px 0' }}>
              <polyline points={s.pts} fill="none" stroke="var(--c-gain)" strokeWidth="1.4" vectorEffect="non-scaling-stroke" style={{ opacity: muted ? 0.9 : 1 }} />
            </svg>
            <div style={{ flex: 1 }} />
            <span style={{ display: 'grid', placeItems: 'center', minHeight: 50, borderRadius: 25, background: 'var(--c-accent)', color: 'var(--c-on-accent)', opacity: live ? 1 : 0.45, ...fs(17, x, 1.3), fontWeight: 800 }}>{reviewing ? 'Buy' : 'Review buy'}</span>
            <div style={{ minHeight: 20, margin: '8px 0 0', textAlign: 'center', textWrap: 'pretty', ...fs(13, x), color: below && below.danger ? 'var(--c-loss)' : 'var(--c-text-2)', fontWeight: below && below.danger ? 600 : 400 }}>{below ? below.text : null}</div>
            <div style={{ textAlign: 'center', ...fs(12, x, 1.3), color: 'var(--c-text-2)', margin: '6px 0 30px' }}>Market data provided by Alpaca</div>
          </div>
          <span className="ks-home-ind" style={{ zIndex: 6 }} />
        </div>
      </Th>
    );
  }
  // The two waiting options, and the raced tap (the same in both).
  const WAIT = {
    a: { atPrice: W.lastTrade, below: { text: W.waitsBuy } },
    b: { atPrice: null, below: { text: W.bLine } },
  };
  const Wait = ({ v, ...p }) => <Sheet sym="WDFC" {...WAIT[v]} {...p} />;
  const Raced = (p) => <Sheet sym="WDFC" below={{ text: W.refused, danger: true }} {...p} />;
  const Quote = ({ v, ...p }) => <Sheet sym="NVDA" live atPrice={v === 'b' ? W.quotes : undefined} {...p} />;

  const fig = (key, cap, node, note) => (
    <figure key={key} className="b-fig b-fig--inv" style={{ margin: 0 }}><Fit>{node}</Fit><figcaption><b>{cap}</b>{note ? <span className="b-annot">Review note: {note}</span> : null}</figcaption></figure>
  );
  const Sub = ({ children }) => <h3 className="b-sub">{children}</h3>;
  const Head = ({ id, title, job }) => (
    <header className="b-sec__head">
      <span className="b-sec__n b-sec__n--code">Hours</span>
      <div><h2 id={`${id}-h`}>{title}</h2><p className="b-job">{job}</p></div>
    </header>
  );

  function CallWaiting({ archived = false, decidedNote }) {
    return (
      <section className="b-sec" id="call-hours-waiting" aria-labelledby="call-hours-waiting-h">
        <Head id="call-hours-waiting" title={archived ? 'Decided: a stock waiting for a price at night' : 'Your call: a stock waiting for a price at night'} job="At night a rarely traded stock shows its last real trade, and buying and selling it wait (your pick today). Where the stock says so." />
        <ul className="b-inv__notes">
          <li><b>When this applies:</b> once the longer hours are on, outside 6:30 AM to 1:00 PM your time, for a stock with no live price. The price shown is its last real trade, never blank. A busy stock (NVDA) has a live price all night and isn’t affected.</li>
          <li><b>A · at the price:</b> under the price, “Last trade 12:58 PM PT”; under the grey button, “Buying waits for a live price.” <b>B · at the button:</b> the price looks as it does by day; one line under the grey button: “No live price now. Last trade 12:58 PM PT.”</li>
          <li><b>The Design Lead recommends A.</b> Your rule is that a price shown is the current one; A marks this one as the last trade right where you read it, so it can’t pass for live. B says it only if you look at the button.</li>
          <li><b>The same in both:</b> if the stock loses its live price between opening the sheet and tapping Buy, the server says no, and the line at the button reads “WDFC has no live price right now.” Selling reads the same way as buying (“Selling waits …”).</li>
          <li><b>New words, for your yes:</b> every line in quotes above.</li>
          <li>{archived ? decidedNote : <><b>Answer with:</b> A or B.</>}</li>
        </ul>
        <Sub>Light</Sub>
        <div className="b-concepts b-concepts--three">{[
          fig('a-l', 'A · at the price', <Wait v="a" label="A: Last trade 12:58 PM PT under the price; Buying waits for a live price under the button" />),
          fig('b-l', 'B · at the button', <Wait v="b" label="B: the price as by day; No live price now, last trade 12:58 PM PT under the button" />),
          fig('r-l', 'The same in both · the tap that races', <Raced label="The server refused the buy: WDFC has no live price right now" />, 'Shown after tapping Review buy a moment before the stock lost its live price.'),
        ]}</div>
        <Sub>Dark</Sub>
        <div className="b-concepts b-concepts--three">{[
          fig('a-d', 'A · Dark', <Wait t="dark" v="a" label="A, Dark" />),
          fig('b-d', 'B · Dark', <Wait t="dark" v="b" label="B, Dark" />),
          fig('r-d', 'The same in both · Dark', <Raced t="dark" label="Refused, Dark" />),
        ]}</div>
        <Sub>Your text size</Sub>
        <div className="b-concepts b-concepts--three">{[
          fig('a-x', 'A · your text size', <Wait x={AX5} v="a" label="A, largest text size" />),
          fig('b-x', 'B · your text size', <Wait x={AX5} v="b" label="B, largest text size" />),
          fig('r-x', 'The same in both · your text size', <Raced x={AX5} label="Refused, largest text size" />),
        ]}</div>
        <Sub>The whole screen grey</Sub>
        <div className="b-concepts b-concepts--three">{[
          fig('a-g', 'A · grey', <Wait v="a" grey label="A, greyscale" />),
          fig('b-g', 'B · grey', <Wait v="b" grey label="B, greyscale" />),
          fig('r-g', 'The same in both · grey', <Raced grey label="Refused, greyscale" />, 'The refusal reads by being the only line at the button with weight, not only by its red.'),
        ]}</div>
      </section>
    );
  }

  function CallQuotes({ archived = false, decidedNote }) {
    return (
      <section className="b-sec" id="call-hours-quotes" aria-labelledby="call-hours-quotes-h">
        <Head id="call-hours-quotes" title={archived ? 'Decided: a price worked out from quotes' : 'Your call: a price worked out from quotes'} job="At night a busy stock’s price is worked out from its live buy and sell quotes (your pick today), and you can buy and sell it. Whether the price says so." />
        <ul className="b-inv__notes">
          <li><b>When this applies:</b> once the longer hours are on, outside 6:30 AM to 1:00 PM your time, for a stock with live quotes (NVDA here). By day every price is the last trade, as now.</li>
          <li><b>A · no label:</b> the price looks like any live price. <b>B · a label:</b> under the price, “From live buy and sell quotes”.</li>
          <li><b>The Design Lead recommends A.</b> It is a live price and you can trade at it; a label under it reads like a warning on a price that is fine, and it is one more line to explain.</li>
          <li><b>New words, for your yes:</b> B’s label. A has none.</li>
          <li>{archived ? decidedNote : <><b>Answer with:</b> A or B.</>}</li>
        </ul>
        <Sub>Light</Sub>
        <div className="b-concepts">{[
          fig('a-l', 'A · no label', <Quote v="a" label="A: NVDA's price with no label" />),
          fig('b-l', 'B · a label', <Quote v="b" label="B: NVDA's price with From live buy and sell quotes under it" />),
        ]}</div>
        <Sub>Dark</Sub>
        <div className="b-concepts">{[
          fig('a-d', 'A · Dark', <Quote t="dark" v="a" label="A, Dark" />),
          fig('b-d', 'B · Dark', <Quote t="dark" v="b" label="B, Dark" />),
        ]}</div>
        <Sub>Your text size</Sub>
        <div className="b-concepts">{[
          fig('a-x', 'A · your text size', <Quote x={AX5} v="a" label="A, largest text size" />),
          fig('b-x', 'B · your text size', <Quote x={AX5} v="b" label="B, largest text size" />),
        ]}</div>
        <Sub>The whole screen grey</Sub>
        <div className="b-concepts">{[
          fig('a-g', 'A · grey', <Quote v="a" grey label="A, greyscale" />),
          fig('b-g', 'B · grey', <Quote v="b" grey label="B, greyscale" />),
        ]}</div>
      </section>
    );
  }
  window.KSHoursWaiting = () => null;
  window.KSHoursQuotes = () => null;
  window.KSHoursWaitingArchived = () => <CallWaiting archived decidedNote={<><b>Decided (2026-12-05):</b> “A”, at the price: “Last trade 12:58 PM PT” under the price, and “Buying waits for a live price.” under the button. All lines approved as drawn, including the raced-tap refusal “WDFC has no live price right now.” B (at the button) not picked. Recorded in PRODUCT_RULES by the Planner (planner/hours-night-words).</>} />;
  window.KSHoursQuotesArchived = () => <CallQuotes archived decidedNote={<><b>Decided (2026-12-05):</b> “A”, no label: a price worked out from quotes looks like any live price. “From live buy and sell quotes” is not approved. B (a label) not picked. Recorded in PRODUCT_RULES by the Planner (planner/hours-night-words).</>} />;
})();

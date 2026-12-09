// Stockpile key-screens board — "Your call: a claim on a stock with no live price yet" (2026-12-09).
// The price spec (docs/plans/2026-12-05-prices-in-the-added-hours-spec.md, section 6, OPEN). On the longer hours claims
// fill on Sunday when trading first opens (his ruling of 2026-12-05), 6:00 PM on a Pacific phone. A rarely traded
// stock often has no live price yet at that hour (the measuring runs). A claim buys one stock and sells another, so it
// needs both prices. The one call: A, the claim waits (still pending, keeps its place, fills the first moment both
// stocks have a live price, at the latest the 6:30 AM PT open); B, the claim fails, as today's rule would.
// B has no words at all: a claim that did not fill is simply gone from the list (Giorgio, 2026-11-23, "we dont need to
// notify or have messages for claims that didnt go through"; ClaimsList.tsx). A's row keeps one grey line, only "by" new
// (redrawn 12-09 after his "we're just filling the screen with so much text"; the no-live-price line is cut). A separate
// keep/remove question under it: the PENDING label, which is on build 18's screen.
// The Claims view is drawn as built (ClaimsList.tsx: waiver row, PENDING, rows capped at 1.3x; a claim past its
// fill time is locked, so no Cancel and no grip). Times in the phone's zone. Review notes sit under the phones.
(function () {
  const { Icon, ICON } = window.KSKit;
  const { Fit } = window.KSGN;
  const Th = ({ t, children }) => <div className={`dr dir-a${t === 'light' ? ' dir-a-light' : ''}`}>{children}</div>;
  const k = (x, cap) => Math.min(x, cap || x);
  const fs = (px, x, cap = 1.3, lh = 1.28) => ({ fontSize: Math.round(px * k(x, cap)), lineHeight: `${Math.round(px * lh * k(x, cap))}px` });
  const AX5 = 3.1;
  const NW = ({ children }) => <span style={{ whiteSpace: 'nowrap' }}>{children}</span>;
  const STORE = 'M4.5 4h15l1.5 5H3z M3 9c0 1.5 1.1 2.5 2.5 2.5S8 10.5 8 9c0 1.5 1.1 2.5 2.5 2.5S13 10.5 13 9c0 1.5 1.1 2.5 2.5 2.5S18 10.5 18 9c0 1.5 1.1 2.5 2.5 2.5 M5 11.5V20h14v-8.5 M10 20v-5h4v5';
  const RIGHT = 'm9 6 6 6-6 6';
  const GRIP = 'M5 9h14M5 12h14M5 15h14';
  // The stock with no live price yet, and the one that pays for it.
  const BUY = 'WDFC';
  const SELL = 'KO';

  function OS({ time }) {
    return <div className="ks-os"><span>{time}</span><span className="ks-os__island" /><span className="ks-os__icons"><span className="ks-os__bars"><i /><i /><i /><i /></span><span className="ks-os__batt"><i /></span></span></div>;
  }
  function TabBar() {
    const tb = (d, l) => <span key={l} style={{ display: 'grid', justifyItems: 'center', gap: 2, color: l === 'Stocks' ? 'var(--c-accent)' : 'var(--c-text-2)', fontSize: 10, fontWeight: 600 }}><Icon d={d} size={22} width={2} />{l}</span>;
    return <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 78, background: 'var(--c-bg)', borderTop: '1px solid var(--c-border)', display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', paddingTop: 8, zIndex: 3 }}>{tb(ICON.home, 'Home')}{tb(ICON.matchup, 'Matchup')}{tb(ICON.league, 'League')}{tb(ICON.portfolio, 'Portfolio')}{tb(STORE, 'Stocks')}</div>;
  }
  const Disc = ({ sym }) => <span style={{ width: 40, height: 40, flex: '0 0 40px', borderRadius: 20, background: 'var(--c-inset)', display: 'grid', placeItems: 'center', fontSize: 10.5, fontWeight: 800, color: 'var(--c-text)' }}>{sym}</span>;

  // ── Stocks › Claims. v: 'before' (Saturday, the claim pending), 'a' (Sunday 6:10 PM PT, the claim waits), 'b' (it failed). ──
  // Flip to true once he says yes to #call-claims-swipe: the PENDING pair is then shot on the new row (one claim: no Cancel, no grip).
  const NEW_ROW = true; // his yes to #call-claims-swipe, 2026-12-09
  function Claims({ t = 'light', x = 1, v, grey, label, bare }) {
    const pending = v !== 'b';
    const locked = v === 'a';
    const bareRow = locked || (v === 'before' && NEW_ROW);
    return (
      <Th t={t}>
        <div className="ks-device" role="img" aria-label={label} style={{ filter: grey ? 'grayscale(1)' : 'none' }}>
          <OS time={v === 'before' ? '11:02' : '6:10'} />
          <div style={{ position: 'absolute', top: 54, left: 0, right: 0, bottom: 78, padding: '0 16px', display: 'flex', flexDirection: 'column', gap: 14, overflow: 'hidden' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 0 0' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '7px 12px', borderRadius: 22, boxShadow: 'inset 0 0 0 1.5px var(--c-border-strong)', ...fs(17, x, 1.15), fontWeight: 800, color: 'var(--c-text)', whiteSpace: 'nowrap' }}>Stock Scudetto<Icon d={ICON.chevron} size={14} width={2.4} /></span>
              <span style={{ flex: 1 }} />
              <span style={{ color: 'var(--c-text-2)', display: 'grid' }}><Icon d={ICON.info} size={24} width={2} /></span>
              <span style={{ width: 36, height: 36, borderRadius: 18, background: 'var(--c-accent)', color: 'var(--c-bg)', display: 'grid', placeItems: 'center', fontSize: 13, fontWeight: 700 }}>RB</span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', padding: 3, borderRadius: 10, background: 'var(--c-inset)', ...fs(14, x), fontWeight: 600 }}>
              {['Available', 'Watching', 'Claims'].map((l) => (
                <span key={l} style={{ textAlign: 'center', padding: '7px 2px', borderRadius: 8, background: l === 'Claims' ? 'var(--c-surface)' : 'transparent', color: l === 'Claims' ? 'var(--c-text)' : 'var(--c-text-2)', whiteSpace: 'nowrap', display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 5 }}>
                  {l}{l === 'Claims' && pending ? <span className="dr-num" style={{ minWidth: Math.round(18 * k(x, 1.3)), padding: '0 5px', borderRadius: 9, background: 'var(--c-text-2)', color: 'var(--c-bg)', ...fs(12, x), fontWeight: 800, textAlign: 'center' }}>1</span> : null}
                </span>
              ))}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '14px 14px', borderRadius: 14, background: 'var(--c-surface)', boxShadow: 'inset 0 0 0 1px var(--c-border-strong)' }}>
              <span style={{ flex: 1, minWidth: 0, ...fs(15, x), color: 'var(--c-text)' }}>You’re <b style={{ fontWeight: 800 }}>3rd</b> of 6 in the waiver order</span>
              <span style={{ color: 'var(--c-text-2)', display: 'grid' }}><Icon d={RIGHT} size={16} width={2.4} /></span>
            </div>
            {pending ? (
              <div>
                {bare ? null : <span style={{ display: 'block', ...fs(12, x), fontWeight: 800, letterSpacing: 1, color: 'var(--c-text-2)', paddingBottom: 6 }}>PENDING</span>}
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 0', borderBottom: '1px solid var(--c-border)' }}>
                  <b className="dr-num" style={{ ...fs(15, x), color: 'var(--c-text-2)', width: 16, textAlign: 'center' }}>1</b>
                  <Disc sym={BUY} />
                  <span style={{ flex: 1, minWidth: 0, display: 'grid', gap: 3, letterSpacing: -0.1 }}>
                    <b style={{ ...fs(16, x), fontWeight: 800, color: 'var(--c-text)' }}>Buy {BUY}</b>
                    <span style={{ ...fs(13, x), color: 'var(--c-text-2)' }}>Selling {SELL} · <NW>{locked ? 'fills by Mon 6:30 AM PT' : 'fills Sun 6:00 PM PT'}</NW></span>
                  </span>
                  {bareRow ? null : <span style={{ ...fs(16, x), fontWeight: 700, color: 'var(--c-accent)' }}>Cancel</span>}
                  {bareRow ? null : <span style={{ color: 'var(--c-text-2)', display: 'grid', width: 26, placeItems: 'center' }}><Icon d={GRIP} size={20} width={1.8} /></span>}
                </div>
              </div>
            ) : (
              <div style={{ padding: '48px 0', textAlign: 'center', ...fs(17, x, 1.6), fontWeight: 800, color: 'var(--c-text)' }}>No claims pending.</div>
            )}
          </div>
          <TabBar />
          <span className="ks-home-ind" style={{ zIndex: 6 }} />
        </div>
      </Th>
    );
  }

  const fig = (key, cap, node, note) => (
    <figure key={key} className="b-fig b-fig--inv" style={{ margin: 0 }}><Fit>{node}</Fit><figcaption><b>{cap}</b>{note ? <span className="b-annot">Review note: {note}</span> : null}</figcaption></figure>
  );
  const Sub = ({ children }) => <h3 className="b-sub">{children}</h3>;
  const NOTE_A = `Sunday 6:10 PM. ${BUY} hasn’t traded yet.`;
  const NOTE_B = `Sunday 6:10 PM. The claim is gone.`;

  function CallClaimsWaiting({ archived = false, decidedNote }) {
    return (
      <section className="b-sec" id="call-claims-waiting" aria-labelledby="call-claims-waiting-h">
        <header className="b-sec__head">
          <span className="b-sec__n b-sec__n--code">Longer hours</span>
          <div>
            <h2 id="call-claims-waiting-h">{archived ? 'Decided: a claim on a stock with no live price yet' : 'Your call: a claim on a stock with no live price yet'}</h2>
            <p className="b-job">Stocks › Claims, Sunday evening on the longer hours, just after claims fill. One of the claim’s two stocks hasn’t traded yet.</p>
          </div>
        </header>
        <ul className="b-inv__notes">
          <li><b>Why you’re seeing this:</b> once the longer hours are on, claims fill Sunday at 6:00 PM your time. A rarely traded stock may have no live price yet then, and a claim needs a price for both its stocks.</li>
          <li><b>A · the claim waits:</b> it keeps its place and fills once both stocks have a live price, at the latest Monday 6:30 AM.</li>
          <li><b>B · the claim fails:</b> it’s gone, with no message, as today.</li>
          <li><b>The Planner and the Design Lead recommend A.</b> In B you lose a stock you were first in line for.</li>
          <li><b>New words:</b> “by”, in “fills by Mon 6:30 AM PT”.</li>
          <li>{archived ? decidedNote : <><b>Answer with:</b> A or B.</>}</li>
        </ul>
        <Sub>Light</Sub>
        <div className="b-concepts">{[
          fig('a-l', 'A · the claim waits', <Claims v="a" label={`A: Sunday 6:10 PM, Buy ${BUY}, selling ${SELL}, fills by Monday 6:30 AM PT`} />, NOTE_A),
          fig('b-l', 'B · the claim fails', <Claims v="b" label="B: Sunday 6:10 PM, no claims pending" />, NOTE_B),
        ]}</div>
        <Sub>Your text size</Sub>
        <div className="b-concepts">{[
          fig('a-x', 'A · your text size', <Claims x={AX5} v="a" label="A, largest text size" />),
          fig('b-x', 'B · your text size', <Claims x={AX5} v="b" label="B, largest text size" />),
        ]}</div>
        <Sub>Dark</Sub>
        <div className="b-concepts">{[
          fig('a-d', 'A · Dark', <Claims t="dark" v="a" label="A, Dark" />),
          fig('b-d', 'B · Dark', <Claims t="dark" v="b" label="B, Dark" />),
        ]}</div>
        <Sub>The whole screen grey</Sub>
        <div className="b-concepts">{[
          fig('a-g', 'A · grey', <Claims v="a" grey label="A, greyscale" />),
          fig('b-g', 'B · grey', <Claims v="b" grey label="B, greyscale" />),
        ]}</div>
      </section>
    );
  }
  function CallPendingLabel({ archived = false, decidedNote }) {
    return (
      <section className="b-sec" id="call-pending-label" aria-labelledby="call-pending-label-h">
        <header className="b-sec__head">
          <span className="b-sec__n b-sec__n--code">Claims</span>
          <div>
            <h2 id="call-pending-label-h">{archived ? 'Decided: the “PENDING” label' : 'Your call: keep or remove the “PENDING” label'}</h2>
            <p className="b-job">Stocks › Claims, a claim waiting to fill.</p>
          </div>
        </header>
        <ul className="b-inv__notes">
          <li>Claims are all this view holds, and the tab already says “Claims 1”. The Design Lead would remove the label. It is on today’s screen, so nothing changes unless you say remove.</li>
          <li>{archived ? decidedNote : <><b>Answer with:</b> keep or remove.</>}</li>
        </ul>
        <div className="b-concepts">{[
          fig('k-l', NEW_ROW ? 'Keep' : 'Keep · as today', <Claims v="before" label={`Claims with the PENDING label: Buy ${BUY}, selling ${SELL}, fills Sunday 6:00 PM PT`} />),
          fig('r-l', 'Remove', <Claims v="before" bare label={`Claims without the PENDING label: Buy ${BUY}, selling ${SELL}, fills Sunday 6:00 PM PT`} />),
        ]}</div>
        <div className="b-concepts">{[
          fig('k-x', 'Keep · your text size', <Claims x={AX5} v="before" label="With the label, largest text size" />),
          fig('r-x', 'Remove · your text size', <Claims x={AX5} v="before" bare label="Without the label, largest text size" />),
        ]}</div>
      </section>
    );
  }
  window.KSClaimsWaiting = () => null;
  window.KSClaimsWaitingArchived = () => <CallClaimsWaiting archived decidedNote={<><b>Decided (2026-12-09):</b> A, the claim waits: “yes that’s the rule”. It fills the minute a real price appears, at the latest the Monday 6:30 AM PT open. The look is the one-line row, “Selling KO · fills by Mon 6:30 AM PT” (“by” approved). B (the claim fails) not picked. Recorded in PRODUCT_RULES by the Planner.</>} />;
  window.KSPendingLabel = () => null;
  window.KSPendingLabelArchived = () => <CallPendingLabel archived decidedNote={<><b>Decided (2026-12-09):</b> “A”, keep the label, as today. Remove not picked. No change to the build. Recorded in PRODUCT_RULES by the Planner.</>} />;
})();

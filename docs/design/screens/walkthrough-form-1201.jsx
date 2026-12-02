// Stockpile key-screens board — "Your call: how a walkthrough looks, and where its button sits" (2026-12-01).
// Plan docs/plans/2026-12-01-first-visit-walkthroughs.md (approved: "all four, approved"), open question 2: the form,
// and the information button. Drawn on Stocks. Two questions, one call, separate labels:
//   the FORM:   A · the info popup as it is (components/game/InfoPopup.tsx), a line and a picture on each page;
//               B · a taller sheet from the bottom, a bigger picture.
//   the BUTTON: C · an "i" in the bar, beside your mark (the bar stays league left, mark right);
//               D · an "i" in the screen's own first row; the bar is untouched on every tab.
// The words on the pages are STAND-INS (the Stocks call writes them); the pictures too. AX5, Reduce Motion, Dark, grey.
// Review notes sit under the phones.
(function () {
  const { Icon, ICON } = window.KSKit;
  const GN = window.KSGN;
  const { Fit } = GN;
  const Th = ({ t, children }) => <div className={`dr dir-a${t === 'light' ? ' dir-a-light' : ''}`}>{children}</div>;
  const k = (x, cap) => Math.min(x, cap || x);
  const fs = (px, x, cap = 1.3, lh = 1.3) => ({ fontSize: Math.round(px * k(x, cap)), lineHeight: `${Math.round(px * lh * k(x, cap))}px` });
  const AX5 = 3.1;
  const STORE = 'M4.5 4h15l1.5 5H3z M3 9c0 1.5 1.1 2.5 2.5 2.5S8 10.5 8 9c0 1.5 1.1 2.5 2.5 2.5S13 10.5 13 9c0 1.5 1.1 2.5 2.5 2.5S18 10.5 18 9c0 1.5 1.1 2.5 2.5 2.5 M5 11.5V20h14v-8.5 M10 20v-5h4v5';
  const INFO = 'M12 3a9 9 0 1 1 0 18a9 9 0 0 1 0-18z M12 10.5v6 M12 7.4v.2';

  function OS() {
    return <div className="ks-os"><span>9:41</span><span className="ks-os__island" /><span className="ks-os__icons"><span className="ks-os__bars"><i /><i /><i /><i /></span><span className="ks-os__batt"><i /></span></span></div>;
  }
  function TabBar() {
    const tb = (d, l, on) => <span key={l} style={{ display: 'grid', justifyItems: 'center', gap: 2, color: on ? 'var(--c-accent)' : 'var(--c-text-2)', fontSize: 10, fontWeight: 600 }}><Icon d={d} size={22} width={2} />{l}</span>;
    return <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 78, background: 'var(--c-bg)', borderTop: '1px solid var(--c-border)', display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', paddingTop: 8, zIndex: 3 }}>{tb(ICON.home, 'Home')}{tb(ICON.matchup, 'Matchup')}{tb(ICON.league, 'League')}{tb(ICON.portfolio, 'Portfolio')}{tb(STORE, 'Stocks', true)}</div>;
  }
  const InfoBtn = ({ x }) => <span aria-label="About Stocks" style={{ width: 36, height: 36, flex: '0 0 36px', display: 'grid', placeItems: 'center', color: 'var(--c-text-2)' }}><Icon d={INFO} size={Math.round(22 * k(x, 1.2))} width={2} /></span>;

  /** The Stocks tab behind the walkthrough. btn: 'c' (in the bar) | 'd' (in the first row). */
  function Stocks({ x = 1, btn = 'd' }) {
    const row = (sym, name, price, chg) => (
      <div key={sym} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 0', borderBottom: '1px solid var(--c-border)' }}>
        <span style={{ width: 28, height: 28, borderRadius: 14, background: 'var(--c-accent)', color: 'var(--c-on-accent)', display: 'grid', placeItems: 'center', fontWeight: 800 }}>+</span>
        <span style={{ width: 40, height: 40, borderRadius: 20, background: 'var(--c-inset)', display: 'grid', placeItems: 'center', fontSize: 10.5, fontWeight: 800, color: 'var(--c-text)' }}>{sym}</span>
        <span style={{ flex: 1, display: 'grid' }}><b style={{ ...fs(16, x), color: 'var(--c-text)' }}>{sym}</b><span style={{ ...fs(13, x), color: 'var(--c-text-2)' }}>{name}</span></span>
        <span style={{ display: 'grid', justifyItems: 'end' }}><b className="dr-num" style={{ ...fs(15, x), color: 'var(--c-text)' }}>{price}</b><span className="dr-num" style={{ ...fs(13, x), color: 'var(--c-gain)', fontWeight: 700 }}>{chg}</span></span>
      </div>
    );
    return (
      <div style={{ position: 'absolute', top: 54, left: 0, right: 0, bottom: 78, padding: '0 16px', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 0 10px' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 12px', borderRadius: 20, boxShadow: 'inset 0 0 0 1.5px var(--c-border-strong)', ...fs(16, x), fontWeight: 600, color: 'var(--c-text)' }}>Tier Cup<Icon d={ICON.chevron} size={13} width={2.4} /></span>
          <span style={{ flex: 1 }} />
          {btn === 'c' ? <InfoBtn x={x} /> : null}
          <span style={{ width: 36, height: 36, borderRadius: 18, background: 'var(--c-you)', color: '#fff', display: 'grid', placeItems: 'center', fontSize: 13, fontWeight: 700 }}>RB</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 10 }}>
          <div style={{ flex: 1, display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', padding: 3, borderRadius: 10, background: 'var(--c-inset)', ...fs(14, x), fontWeight: 600 }}>
            {['Available', 'Watching', 'Claims'].map((l) => <span key={l} style={{ textAlign: 'center', padding: '7px 2px', borderRadius: 8, background: l === 'Available' ? 'var(--c-surface)' : 'transparent', color: l === 'Available' ? 'var(--c-text)' : 'var(--c-text-2)', whiteSpace: 'nowrap' }}>{l}</span>)}
          </div>
          {btn === 'd' ? <InfoBtn x={x} /> : null}
        </div>
        {row('AMGN', 'Amgen', '$187.20', '+1.4%')}{row('SHOP', 'Shopify', '$142.80', '+2.1%')}{row('LOW', 'Lowe’s', '$203.10', '+0.6%')}{row('ABNB', 'Airbnb', '$131.55', '+0.9%')}
      </div>
    );
  }

  /** The stand-in picture: a stock row whose "+" is the thing the page is about. */
  function Picture({ big }) {
    return (
      <div style={{ borderRadius: 16, background: 'var(--c-inset)', padding: big ? '26px 18px' : '16px 14px', display: 'grid', gap: 10, justifyItems: 'stretch' }} role="img" aria-label="A stock row with its plus">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', borderRadius: 12, background: 'var(--c-surface)', boxShadow: 'inset 0 0 0 1px var(--c-rim)' }}>
          <span style={{ width: big ? 34 : 28, height: big ? 34 : 28, borderRadius: 17, background: 'var(--c-accent)', color: 'var(--c-on-accent)', display: 'grid', placeItems: 'center', fontWeight: 800, fontSize: big ? 20 : 17, boxShadow: '0 0 0 5px color-mix(in srgb, var(--c-accent) 25%, transparent)' }}>+</span>
          <b style={{ color: 'var(--c-text)', fontSize: big ? 18 : 15 }}>AMGN</b>
          <span style={{ flex: 1 }} />
          <b className="dr-num" style={{ color: 'var(--c-text)', fontSize: big ? 16 : 14 }}>$187.20</b>
        </div>
        {big ? <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', borderRadius: 12, background: 'var(--c-surface)', boxShadow: 'inset 0 0 0 1px var(--c-rim)', opacity: 0.55 }}>
          <span style={{ width: 34, height: 34, borderRadius: 17, background: 'var(--c-accent)', color: 'var(--c-on-accent)', display: 'grid', placeItems: 'center', fontWeight: 800, fontSize: 20 }}>+</span>
          <b style={{ color: 'var(--c-text)', fontSize: 18 }}>SHOP</b><span style={{ flex: 1 }} /><b className="dr-num" style={{ color: 'var(--c-text)', fontSize: 16 }}>$142.80</b>
        </div> : null}
      </div>
    );
  }
  const LINE = 'While the market’s open, tap + to buy.'; // stand-in for the Stocks call
  const Dots = ({ n = 3, at = 0 }) => <div style={{ display: 'flex', justifyContent: 'center', gap: 7 }}>{Array.from({ length: n }, (_, i) => <span key={i} style={{ width: 7, height: 7, borderRadius: 4, background: i === at ? 'var(--c-text)' : 'var(--c-border-strong)' }} />)}</div>;
  const Close = () => <span aria-label="Close" style={{ width: 32, height: 32, borderRadius: 16, background: 'var(--c-inset)', display: 'grid', placeItems: 'center', color: 'var(--c-text)' }}><Icon d={ICON.close} size={15} width={2.6} /></span>;

  /** A · the popup as it is: a card from 150pt down, the title, then a line and a picture on the page, dots, ×. */
  function FormA({ x }) {
    return (
      <>
        <div style={{ position: 'absolute', inset: 0, background: 'rgba(8,12,28,.42)', zIndex: 4 }} />
        <div style={{ position: 'absolute', left: 16, right: 16, top: x > 1 ? 62 : 150, bottom: x > 1 ? 30 : undefined, zIndex: 5, borderRadius: 22, background: 'var(--c-surface)', boxShadow: '0 18px 50px rgba(0,0,0,.3)', padding: '16px 18px 16px', display: 'grid', alignContent: 'start', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}><b style={{ ...fs(20, x), color: 'var(--c-text)' }}>Stocks</b><Close /></div>
          <span style={{ ...fs(16, x), color: 'var(--c-text)' }}>{LINE}</span>
          <Picture />
          <Dots />
        </div>
      </>
    );
  }
  /** B · a taller sheet from the bottom: × top left, a bigger picture, the line under it, dots. */
  function FormB({ x }) {
    return (
      <>
        <div style={{ position: 'absolute', inset: 0, background: 'rgba(8,12,28,.42)', zIndex: 4 }} />
        <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, top: x > 1 ? 70 : 250, zIndex: 5, borderRadius: '22px 22px 0 0', background: 'var(--c-bg)', boxShadow: '0 -8px 30px rgba(0,0,0,.25)', padding: '10px 20px 44px', display: 'grid', alignContent: 'start', gap: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'center' }}><span style={{ width: 38, height: 5, borderRadius: 3, background: 'var(--c-border-strong)' }} /></div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}><Close /><b style={{ ...fs(20, x), color: 'var(--c-text)' }}>Stocks</b></div>
          <Picture big />
          <span style={{ ...fs(18, x), color: 'var(--c-text)', fontWeight: 600 }}>{LINE}</span>
          <Dots />
        </div>
      </>
    );
  }
  function Phone({ t = 'light', x = 1, form, btn = 'd', grey, label }) {
    return (
      <Th t={t}>
        <div className="ks-device" role="img" aria-label={label} style={{ filter: grey ? 'grayscale(1)' : 'none' }}>
          <OS />
          <Stocks x={x} btn={btn} />
          <TabBar />
          {form === 'a' ? <FormA x={x} /> : form === 'b' ? <FormB x={x} /> : null}
          <span className="ks-home-ind" style={{ zIndex: 6 }} />
        </div>
      </Th>
    );
  }

  const fig = (key, cap, node, note) => (
    <figure key={key} className="b-fig b-fig--inv" style={{ margin: 0 }}><Fit>{node}</Fit><figcaption><b>{cap}</b>{note ? <span className="b-annot">Review note: {note}</span> : null}</figcaption></figure>
  );
  const Grid = ({ children }) => <div className="b-concepts b-concepts--three">{children}</div>;
  const Sub = ({ children }) => <h3 className="b-sub">{children}</h3>;

  function CallWalkthroughForm({ archived = false, decidedNote }) {
    return (
      <section className="b-sec" id="call-walkthrough-form" aria-labelledby="call-walkthrough-form-h">
        <header className="b-sec__head">
          <span className="b-sec__n b-sec__n--code">Walkthroughs</span>
          <div>
            <h2 id="call-walkthrough-form-h">{archived ? 'Decided: how a walkthrough looks, and where its button sits' : 'Your call: how a walkthrough looks, and where its button sits'}</h2>
            <p className="b-job">Two questions before any walkthrough is written, both drawn on Stocks: the walkthrough’s form, and where the button that brings it back sits.</p>
          </div>
        </header>
        <ul className="b-inv__notes">
          <li><b>The form.</b> <b>A:</b> the info popup the app already has (Create league uses it): a card near the top, a title, and on each page one line and one picture, dots to turn, × to close. <b>B:</b> a taller sheet from the bottom with a bigger picture, the line under it, dots, × at the top left (it also closes with a swipe down, at once, like every sheet).</li>
          <li><b>Recommended: A.</b> It already exists and you approved its lines and pictures in Create league, so the walkthroughs read as the same family; it covers less of the screen, and the screen it explains stays in view behind it. B shows the picture bigger but hides the screen.</li>
          <li><b>The button.</b> <b>C:</b> an “i” in the bar, just left of your mark. <b>D:</b> an “i” at the end of the screen’s own first row (on Stocks, beside the switch); the bar stays exactly as it is on every tab.</li>
          <li><b>Recommended: D.</b> Your rule is that every tab has the same bar, league left and your mark right. Only four screens have a walkthrough, so C would put an “i” in the bar on four tabs and not on Home or League, and the bar would no longer be the same everywhere. D keeps the bar identical and puts the “i” by the thing it explains.</li>
          <li><b>Your text size:</b> the popup grows to the full height and its page scrolls inside it (as it does today); the sheet rises to near the top. The “i” keeps its 44pt target. <b>Reduce Motion:</b> either form appears at once, and pages change without sliding; nothing else changes.</li>
          <li><b>Words:</b> none here. The line on the page is a stand-in, and so is the picture: the Stocks call writes them. VoiceOver reads the “i” as “About Stocks”, the form the app’s other “i” buttons use.</li>
          <li>{archived ? decidedNote : <><b>Answer with:</b> A or B for the form, and C or D for the button.</>}</li>
        </ul>

        <Sub>{archived ? 'The form: A picked, B not picked' : 'The form: A beside B'}</Sub>
        <Grid>{[
          fig('fa', 'A · the popup as it is', <Phone form="a" label="Stocks with the walkthrough as the info popup" />),
          fig('fb', 'B · a taller sheet', <Phone form="b" label="Stocks with the walkthrough as a sheet" />),
        ]}</Grid>

        <Sub>{archived ? 'The button: C picked, D not picked' : 'The button: C beside D'}</Sub>
        <Grid>{[
          fig('bc', 'C · in the bar, beside your mark', <Phone btn="c" label="Stocks with the info button in the bar" />, 'The bar on Stocks would differ from Home’s and League’s.'),
          fig('bd', 'D · in the screen’s first row', <Phone btn="d" label="Stocks with the info button beside the switch" />, 'The bar stays the same on every tab.'),
        ]}</Grid>

        <Sub>At your text size</Sub>
        <Grid>{[
          fig('xa', 'A · your text size', <Phone x={AX5} form="a" label="The popup, largest text size" />, 'The card takes the full height; the page scrolls inside it.'),
          fig('xb', 'B · your text size', <Phone x={AX5} form="b" label="The sheet, largest text size" />),
          fig('xc', 'C · your text size', <Phone x={AX5} btn="c" label="Info button in the bar, largest text size" />),
          fig('xd', 'D · your text size', <Phone x={AX5} btn="d" label="Info button beside the switch, largest text size" />),
        ]}</Grid>

        <Sub>Reduce Motion, Dark, grey</Sub>
        <Grid>{[
          fig('ra', 'A · Reduce Motion on', <Phone form="a" label="The popup with Reduce Motion: there at once" />, 'There at once, no slide; the dots change pages without sliding. It looks the same still.'),
          fig('rb', 'B · Reduce Motion on', <Phone form="b" label="The sheet with Reduce Motion: there at once" />, 'There at once, no rise from the bottom.'),
          fig('da', 'A · Dark', <Phone t="dark" form="a" label="The popup, Dark" />),
          fig('db', 'B · Dark', <Phone t="dark" form="b" label="The sheet, Dark" />),
          fig('ga', 'A · the whole screen grey', <Phone grey form="a" label="The popup, greyscale" />, 'The page’s dot and the × read by shape, not colour.'),
          fig('gd', 'D · the whole screen grey', <Phone grey btn="d" label="Info button beside the switch, greyscale" />),
        ]}</Grid>
      </section>
    );
  }

  window.KSWalkthroughForm = () => null;
  window.KSWalkthroughFormArchived = () => <CallWalkthroughForm archived decidedNote={<><b>Decided 2026-12-01, in his words:</b> “pop up A, info C”. A: the walkthrough is the existing info popup. C: the “i” sits in the top bar, left of his mark, over the recommended D. How C squares with his same-bar rule (whether the “i” shows only on tabs that have a walkthrough, and where the draft room’s sits) is with the Planner.</>} />;
  // Shared with the per-screen walkthrough calls.
  window.KSWFStocks = Stocks;
  window.KSWFPicture = Picture;
})();

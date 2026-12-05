// Stockpile key-screens board — "Your call: the day a Sunday-evening claim is listed under" (2026-12-03).
// The hours plan (docs/plans/2026-12-02-follow-the-markets-hours.md, §6 decision 3, the claim labels) and the build
// spec's §3 (claims on instants). On the longer hours a claim placed over the weekend fills when the window opens,
// Sunday 9:00 PM ET, and the server files it under its TRADING day, Monday (run_date), as the exchanges date that
// evening's trades. The fill line takes the server's opening instant, so it reads "fills Sun 9:00 PM ET" with no call.
// The one call: which day the Claims report lists that run under. A: the day it happened (Sun, Dec 6), as Activity
// lists the same buys. B: the trading day (Mon, Dec 7). No new words: day names, dates and approved lines only.
// Review notes sit under the phones.
(function () {
  const { Icon, ICON } = window.KSKit;
  const { Fit } = window.KSGN;
  const Th = ({ t, children }) => <div className={`dr dir-a${t === 'light' ? ' dir-a-light' : ''}`}>{children}</div>;
  const k = (x, cap) => Math.min(x, cap || x);
  const fs = (px, x, cap = 1.3, lh = 1.28) => ({ fontSize: Math.round(px * k(x, cap)), lineHeight: `${Math.round(px * lh * k(x, cap))}px` });
  const AX5 = 3.1;
  const NW = ({ children }) => <span style={{ whiteSpace: 'nowrap' }}>{children}</span>;
  const STORE = 'M4.5 4h15l1.5 5H3z M3 9c0 1.5 1.1 2.5 2.5 2.5S8 10.5 8 9c0 1.5 1.1 2.5 2.5 2.5S13 10.5 13 9c0 1.5 1.1 2.5 2.5 2.5S18 10.5 18 9c0 1.5 1.1 2.5 2.5 2.5 M5 11.5V20h14v-8.5 M10 20v-5h4v5';
  const FILLS = 'fills Sun 6:00 PM PT'; // his phone is on Pacific: times show in the phone's zone (PRODUCT_RULES 2026-11-10)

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
  const Disc = ({ sym }) => <span style={{ width: 40, height: 40, flex: '0 0 40px', borderRadius: 20, background: 'var(--c-inset)', display: 'grid', placeItems: 'center', fontSize: 10.5, fontWeight: 800, color: 'var(--c-text)' }}>{sym}</span>;

  // ── Stocks › Claims on Saturday: the pending claim and its fill time (the same in A and B). ──
  function Pending({ t = 'light', x = 1, grey, label }) {
    const row = (n, sym, sell) => (
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 0', borderBottom: '1px solid var(--c-border)' }}>
        <b className="dr-num" style={{ ...fs(15, x), color: 'var(--c-text-2)', width: 16, textAlign: 'center' }}>{n}</b>
        <Disc sym={sym} />
        <span style={{ flex: 1, minWidth: 0, display: 'grid' }}>
          <b style={{ ...fs(16, x), color: 'var(--c-text)' }}>Buy {sym}</b>
          <span style={{ ...fs(13, x), color: 'var(--c-text-2)' }}>Selling {sell} · <NW>{FILLS}</NW></span>
        </span>
        <span style={{ ...fs(15, x), fontWeight: 700, color: 'var(--c-accent)' }}>Cancel</span>
      </div>
    );
    return (
      <Phone t={t} grey={grey} label={label} tab="Stocks">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px 0 10px' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 12px', borderRadius: 20, boxShadow: 'inset 0 0 0 1.5px var(--c-border-strong)', ...fs(16, x), fontWeight: 600, color: 'var(--c-text)' }}>Stock Scudetto<Icon d={ICON.chevron} size={13} width={2.4} /></span>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', padding: 3, borderRadius: 10, background: 'var(--c-inset)', ...fs(14, x), fontWeight: 600 }}>
          {['Available', 'Watching', 'Claims'].map((l) => (
            <span key={l} style={{ textAlign: 'center', padding: '7px 2px', borderRadius: 8, background: l === 'Claims' ? 'var(--c-surface)' : 'transparent', color: l === 'Claims' ? 'var(--c-text)' : 'var(--c-text-2)', whiteSpace: 'nowrap', display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 5 }}>
              {l}{l === 'Claims' ? <span className="dr-num" style={{ minWidth: Math.round(18 * k(x, 1.3)), padding: '0 5px', borderRadius: 9, background: 'var(--c-text-2)', color: 'var(--c-bg)', ...fs(12, x), fontWeight: 800, textAlign: 'center' }}>2</span> : null}
            </span>
          ))}
        </div>
        <span style={{ ...fs(12, x), fontWeight: 800, letterSpacing: 1, color: 'var(--c-text-2)', margin: '16px 0 2px' }}>PENDING</span>
        {row(1, 'AMGN', 'DIS')}
        {row(2, 'COST', 'KO')}
      </Phone>
    );
  }

  // ── The Claims report for Sunday evening's run. date: the shown day; days: the list it opens into (newest first). ──
  const DAYS = {
    a: ['Sun, Dec 6', 'Thu, Dec 3', 'Wed, Dec 2', 'Tue, Dec 1', 'Mon, Nov 30', 'Sun, Nov 29'],
    b: ['Mon, Dec 7', 'Fri, Dec 4', 'Thu, Dec 3', 'Wed, Dec 2', 'Tue, Dec 1', 'Mon, Nov 30'],
  };
  function Report({ t = 'light', x = 1, v, open, grey, label }) {
    const days = DAYS[v];
    const card = (who, place, buy, sell) => (
      <div style={{ display: 'grid', gap: 6, padding: '10px 12px', borderRadius: 12, background: 'var(--c-surface)', boxShadow: 'inset 0 0 0 1px var(--c-rim)', marginBottom: 8 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}><b style={{ ...fs(15, x), color: 'var(--c-text)' }}>{who}</b><span style={{ ...fs(13, x), color: 'var(--c-text-2)', fontWeight: 600 }}>{place}</span></div>
        <span style={{ ...fs(14, x), color: 'var(--c-text-2)' }}><b style={{ color: 'var(--c-accent)' }}>+</b> Bought <b style={{ color: 'var(--c-text)' }}>{buy}</b></span>
        <span style={{ ...fs(14, x), color: 'var(--c-text-2)' }}>− Sold <b style={{ color: 'var(--c-text)' }}>{sell}</b></span>
      </div>
    );
    const chev = (deg) => <span style={{ display: 'grid', transform: `rotate(${deg}deg)` }}><Icon d={ICON.right} size={13} width={2.6} /></span>;
    return (
      <Phone t={t} grey={grey} label={label}>
        {open ? <div style={{ position: 'absolute', inset: 0, background: 'rgba(8,12,28,.10)', zIndex: 4, pointerEvents: 'none' }} /> : null}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr auto 1fr', alignItems: 'center', padding: '8px 0 10px' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2, color: 'var(--c-accent)', ...fs(16, x), fontWeight: 600 }}><Icon d={ICON.left} size={18} width={2.4} />League</span>
          <b style={{ ...fs(17, x), color: 'var(--c-text)', whiteSpace: 'nowrap' }}>Claims report</b><span />
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 12, position: 'relative', zIndex: 5 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--c-accent)', ...fs(15, x), fontWeight: 700, visibility: open ? 'hidden' : 'visible' }}><NW>{days[0]}</NW>{chev(90)}</span>
          {open ? (
            <div style={{ position: 'absolute', top: -8, right: -12, width: x > 1 ? 300 : 220, borderRadius: 14, background: 'var(--c-surface)', boxShadow: '0 14px 40px rgba(0,0,0,.22), inset 0 0 0 1px var(--c-rim)', overflow: 'hidden' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 6, padding: '8px 12px', color: 'var(--c-accent)', ...fs(15, x), fontWeight: 700 }}><NW>{days[0]}</NW>{chev(-90)}</div>
              {days.slice(1).map((d) => <div key={d} style={{ padding: '10px 12px', borderTop: '1px solid var(--c-border)', textAlign: 'right', ...fs(16, x), color: 'var(--c-text)' }}><NW>{d}</NW></div>)}
            </div>
          ) : null}
        </div>
        {card('Paolo M.', 'Priority: 1st', 'NFLX', 'PEP')}
        {card('Roberto B.', 'Priority: 3rd', 'AMGN', 'DIS')}
        {card('Luca V.', 'Priority: 4th', 'COST', 'KO')}
      </Phone>
    );
  }

  const fig = (key, cap, node, note) => (
    <figure key={key} className="b-fig b-fig--inv" style={{ margin: 0 }}><Fit>{node}</Fit><figcaption><b>{cap}</b>{note ? <span className="b-annot">Review note: {note}</span> : null}</figcaption></figure>
  );
  const Sub = ({ children }) => <h3 className="b-sub">{children}</h3>;
  const NOTE_A = 'Listed under the day it happened. Activity lists the same buys under Sun, Dec 6 too. A week’s reports: Sun, Mon, Tue, Wed, Thu.';
  const NOTE_B = 'Listed under the trading day: the exchanges count Sunday evening’s trades as Monday’s. Activity still lists the same buys under Sun, Dec 6. A week’s reports: Mon to Fri.';
  const NOTE_P = 'The time is the server’s, so it follows whichever hours are on: today it reads “fills Mon 6:30 AM PT”. Cancel and the drag stay until Sun 6:00 PM, then the claim locks. Shown in Pacific, as your phone will show it once times follow the phone’s zone (your 11-10 rule; the app still prints ET until that is built).';

  function CallHoursClaims({ archived = false, decidedNote }) {
    return (
      <section className="b-sec" id="call-hours-claims" aria-labelledby="call-hours-claims-h">
        <header className="b-sec__head">
          <span className="b-sec__n b-sec__n--code">Hours</span>
          <div>
            <h2 id="call-hours-claims-h">{archived ? 'Decided: the day a Sunday-evening claim is listed under' : 'Your call: the day a Sunday-evening claim is listed under'}</h2>
            <p className="b-job">On the longer hours, claims made over the weekend fill on Sunday at 6:00 PM your time. Which day the Claims report lists them under.</p>
          </div>
        </header>
        <ul className="b-inv__notes">
          <li><b>When this applies:</b> only once the longer hours are switched on (for you, the market trades from Sunday 6:00 PM to Friday 5:00 PM, closed 5:00 to 6:00 PM each evening; Eastern: 9:00 PM to 8:00 PM). Until then everything reads as today.</li>
          <li><b>Not a choice, the same in A and B:</b> a claim’s line takes its time from the server, so a weekend claim reads “Selling DIS · fills Sun 6:00 PM PT”, and Cancel stays until then.</li>
          <li><b>A · the day it happened:</b> the report for Sunday evening’s claims is “Sun, Dec 6”, the day on your phone when they filled, and the day Activity lists the same buys. <b>B · the trading day:</b> it is “Mon, Dec 7”, because the exchanges count Sunday evening’s trades as Monday’s.</li>
          <li><b>The Design Lead recommends A.</b> The claim said “fills Sun 6:00 PM”, and Activity shows the buys on Sunday, so the report should say Sunday too. In B you look for Sunday’s claims under Monday.</li>
          <li><b>No new words:</b> day names, dates and lines you approved.</li>
          <li>{archived ? decidedNote : <><b>Answer with:</b> A or B.</>}</li>
        </ul>
        <Sub>Light</Sub>
        <div className="b-concepts b-concepts--three">{[
          fig('p-l', 'The same in both · Saturday, the claims pending', <Pending label="Stocks, Claims: two pending claims that fill Sunday 6:00 PM PT" />, NOTE_P),
          fig('a-l', 'A · the day it happened', <Report v="a" label="A: the Claims report for Sun, Dec 6" />, NOTE_A),
          fig('b-l', 'B · the trading day', <Report v="b" label="B: the Claims report for Mon, Dec 7" />, NOTE_B),
        ]}</div>
        <Sub>The report’s days, opened</Sub>
        <div className="b-concepts">{[
          fig('a-o', 'A · the days', <Report v="a" open label="A: the report's days, Sunday to Thursday" />, 'Each evening’s claims under that evening’s date.'),
          fig('b-o', 'B · the days', <Report v="b" open label="B: the report's days, Monday to Friday" />, 'Each evening’s claims under the next day’s date.'),
        ]}</div>
        <Sub>Dark</Sub>
        <div className="b-concepts">{[
          fig('a-d', 'A · Dark', <Report t="dark" v="a" label="A, Dark" />),
          fig('b-d', 'B · Dark', <Report t="dark" v="b" label="B, Dark" />),
        ]}</div>
        <Sub>Your text size</Sub>
        <div className="b-concepts b-concepts--three">{[
          fig('p-x', 'The same in both · your text size', <Pending x={AX5} label="Pending claims, largest text size" />),
          fig('a-x', 'A · your text size', <Report x={AX5} v="a" label="A, largest text size" />),
          fig('b-x', 'B · your text size', <Report x={AX5} v="b" label="B, largest text size" />),
        ]}</div>
        <Sub>The whole screen grey</Sub>
        <div className="b-concepts">{[
          fig('a-g', 'A · grey', <Report v="a" grey label="A, greyscale" />),
          fig('b-g', 'B · grey', <Report v="b" grey label="B, greyscale" />),
        ]}</div>
      </section>
    );
  }
  window.KSHoursClaims = () => null;
  window.KSHoursClaimsArchived = () => <CallHoursClaims archived decidedNote={<><b>Decided (2026-12-05):</b> “A”, the day it happened. A Sunday-evening claim is listed under Sunday, so on the longer hours the claims report runs Sun–Thu. He also ruled that claims fill on Sunday, when trading first opens for the week. B (the trading day) not picked. Recorded in PRODUCT_RULES by the Planner (planner/hours-report-day).</>} />;
})();

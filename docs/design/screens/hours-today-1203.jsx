// Stockpile key-screens board — "Your call: what 'today' counts once the market trades at night" (2026-12-03).
// The hours plan (§6 decision 3: "what 'today's change' means then"). The Planner's facts (2026-12-03): the server names
// the trading day (a Sunday-evening or Monday-night trade is the NEXT day's, as the exchanges date it) and can give, for
// every stock, the official 4:00 PM ET close before the trading day (i) and the latest finished one (ii); never an 8:00 PM
// price (a rarely traded stock has none). So two buildable options:
//   A · one line that follows the trading day: "today" counts from the last official close before the trading day.
//   B · the brokers' two lines: "today" is the last regular session's change, and outside regular hours a second line
//       counts from that close ("since the close", a PROPOSED new phrase).
// Shown at two moments on his phone (Pacific, his 11-10 rule): Mon 3:00 PM (after the close, before the evening pause)
// and Mon 11:00 PM (the window open overnight; Tuesday's trading day). Review notes sit under the phones.
(function () {
  const { Icon, ICON } = window.KSKit;
  const { Fit } = window.KSGN;
  const Th = ({ t, children }) => <div className={`dr dir-a${t === 'light' ? ' dir-a-light' : ''}`}>{children}</div>;
  const k = (x, cap) => Math.min(x, cap || x);
  const fs = (px, x, cap, lh = 1.28) => ({ fontSize: Math.round(px * k(x, cap)), lineHeight: `${Math.round(px * lh * k(x, cap))}px` });
  const AX5 = 3.1;
  const NW = ({ children }) => <span style={{ whiteSpace: 'nowrap' }}>{children}</span>;

  // The numbers: Monday's regular session +$96.10; +$8.40 more by 3:00 PM PT; +$25.17 since Monday's close by 11:00 PM PT.
  const MOMENTS = {
    pm3: { clock: '3:00', value: '$12,326.74', season: '+$326.82', pct: '(+2.72%)', a: [['+$104.50', 'today']], b: [['+$96.10', 'today'], ['+$8.40', 'since the close']] },
    pm11: { clock: '11:00', value: '$12,343.51', season: '+$343.59', pct: '(+2.86%)', a: [['+$25.17', 'today']], b: [['+$96.10', 'today'], ['+$25.17', 'since the close']] },
  };

  function OS({ clock }) {
    return <div className="ks-os"><span>{clock}</span><span className="ks-os__island" /><span className="ks-os__icons"><span className="ks-os__bars"><i /><i /><i /><i /></span><span className="ks-os__batt"><i /></span></span></div>;
  }
  function TabBar() {
    const tb = (d, l) => <span key={l} style={{ display: 'grid', justifyItems: 'center', gap: 2, color: l === 'Home' ? 'var(--c-accent)' : 'var(--c-text-2)', fontSize: 10, fontWeight: 600 }}><Icon d={d} size={22} width={2} />{l}</span>;
    return <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 78, background: 'var(--c-bg)', borderTop: '1px solid var(--c-border)', display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', paddingTop: 8, zIndex: 3 }}>{tb(ICON.home, 'Home')}{tb(ICON.matchup, 'Matchup')}{tb(ICON.league, 'League')}{tb(ICON.portfolio, 'Portfolio')}</div>;
  }

  function Home({ t = 'light', x = 1, v, at, grey, label }) {
    const m = MOMENTS[at];
    const parts = m[v];
    return (
      <Th t={t}>
        <div className="ks-device" role="img" aria-label={label} style={{ filter: grey ? 'grayscale(1)' : 'none' }}>
          <OS clock={m.clock} />
          <div style={{ position: 'absolute', top: 54, left: 0, right: 0, bottom: 78, padding: '0 16px', display: 'flex', flexDirection: 'column', gap: 12, overflow: 'hidden' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px 0 0' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 12px', borderRadius: 20, boxShadow: 'inset 0 0 0 1.5px var(--c-border-strong)', ...fs(16, x, 1.3), fontWeight: 700, color: 'var(--c-text)' }}>Stock Scudetto<Icon d={ICON.chevron} size={13} width={2.4} /></span>
              <span style={{ width: 36, height: 36, borderRadius: 18, background: 'var(--c-you)', color: '#fff', display: 'grid', placeItems: 'center', fontSize: 13, fontWeight: 700 }}>RB</span>
            </div>
            <div style={{ display: 'grid', gap: 2 }}>
              <div style={{ display: 'flex', flexDirection: x > 1.5 ? 'column' : 'row', justifyContent: 'space-between', gap: x > 1.5 ? 0 : 8, ...fs(12, x), color: 'var(--c-text-2)' }}><span>Your team</span><span style={{ textAlign: 'right', alignSelf: x > 1.5 ? 'flex-end' : 'auto' }}>2nd of 6 · 4–1 · Week 6 of 14</span></div>
              <b className="dr-num" style={{ ...fs(40, x, 1.3, 1.1), color: 'var(--c-text)' }}>{m.value}</b>
              <span style={{ ...fs(15, x), color: 'var(--c-text-2)', textWrap: 'pretty' }}>
                <NW><b style={{ color: 'var(--c-gain)' }}>{m.season}</b></NW> <NW>{m.pct}</NW> season gain
                {/* As the app's gain row: an amount keeps its first word (gainGap); the rest may wrap. */}
                {parts.map(([amt, words]) => { const [w0, ...rest] = words.split(' '); return <React.Fragment key={words}> · <NW><b style={{ color: 'var(--c-gain)' }}>{amt}</b> {w0}</NW>{rest.length ? ` ${rest.join(' ')}` : ''}</React.Fragment>; })}
              </span>
            </div>
            <div style={{ background: 'var(--c-surface)', borderRadius: 16, boxShadow: 'inset 0 0 0 1px var(--c-rim)', padding: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <span style={{ ...fs(12, x, 1.3), fontWeight: 800, letterSpacing: 1, color: 'var(--c-accent)' }}>THIS WEEK</span>
                <span style={{ ...fs(12, x, 1.3), fontWeight: 800, padding: '3px 10px', borderRadius: 12, background: 'var(--c-you-tint)', color: 'var(--c-you-text)' }}>● LIVE</span>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <div style={{ flex: 1, padding: 12, borderRadius: 12, background: 'var(--c-you-tint)', display: 'grid', gap: 4 }}><b style={{ ...fs(14, x, 1.3), color: 'var(--c-text)' }}>You</b><b className="dr-num" style={{ ...fs(24, x, 1.3), color: 'var(--c-text)' }}>+$213.60</b></div>
                <div style={{ flex: 1, padding: 12, display: 'grid', gap: 4, textAlign: 'right' }}><span style={{ ...fs(14, x, 1.3), color: 'var(--c-text-2)' }}>vs Gianluigi B.</span><b className="dr-num" style={{ ...fs(24, x, 1.3), color: 'var(--c-text)' }}>+$90.45</b></div>
              </div>
            </div>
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
  const N = {
    a3: 'Monday’s change so far, counted from Friday’s close: the day’s +$96.10 and +$8.40 since.',
    b3: 'Monday’s change, fixed at the 1:00 PM close; the second line counts from that close.',
    a11: 'A new trading day began at 6:00 PM: “today” now counts from Monday’s 1:00 PM close.',
    b11: '“today” stays Monday’s change until the 6:30 AM open; the second line counts from Monday’s close.',
  };

  function CallHoursToday({ archived = false, decidedNote }) {
    return (
      <section className="b-sec" id="call-hours-today" aria-labelledby="call-hours-today-h">
        <header className="b-sec__head">
          <span className="b-sec__n b-sec__n--code">Hours</span>
          <div>
            <h2 id="call-hours-today-h">{archived ? 'Decided: what “today” counts at night' : 'Your call: what “today” counts at night'}</h2>
            <p className="b-job">Once the market trades into the evening and overnight, what “+$ today” counts from.</p>
          </div>
        </header>
        <ul className="b-inv__notes">
          <li><b>When this applies:</b> only once the longer hours are on. Your times: the regular session is 6:30 AM to 1:00 PM; trading goes on to 5:00 PM, pauses an hour, and starts the next trading day at 6:00 PM. During the regular session both options read as today.</li>
          <li><b>A · one line that follows the trading day:</b> “today” counts from the last 1:00 PM close before the trading day, all day and night. At 6:00 PM a new trading day starts, so at 11:00 PM “today” is how you’ve done since Monday’s close.</li>
          <li><b>B · two lines, as brokers show it:</b> “today” is the regular session’s change, fixed at the 1:00 PM close; after the close a second line counts from it, until the next 6:30 AM open.</li>
          <li><b>The Design Lead recommends B.</b> It is how your broker shows a stock after hours, and “today” keeps meaning the day on your phone: at 11:00 PM Monday, A’s “today” is already Tuesday’s trading.</li>
          <li><b>New words, for your yes:</b> “since the close” (B). A has none.</li>
          <li>{archived ? decidedNote : <><b>Answer with:</b> A or B.</>}</li>
        </ul>
        <Sub>Light · Monday 3:00 PM, after the close</Sub>
        <div className="b-concepts">{[
          fig('a-3', 'A · one line · 3:00 PM', <Home v="a" at="pm3" label="A at 3 PM: one today line" />, N.a3),
          fig('b-3', 'B · two lines · 3:00 PM', <Home v="b" at="pm3" label="B at 3 PM: today and since the close" />, N.b3),
        ]}</div>
        <Sub>Light · Monday 11:00 PM, trading overnight</Sub>
        <div className="b-concepts">{[
          fig('a-11', 'A · one line · 11:00 PM', <Home v="a" at="pm11" label="A at 11 PM: today since Monday's close" />, N.a11),
          fig('b-11', 'B · two lines · 11:00 PM', <Home v="b" at="pm11" label="B at 11 PM: Monday's today and since the close" />, N.b11),
        ]}</div>
        <Sub>Dark · 11:00 PM</Sub>
        <div className="b-concepts">{[
          fig('a-d', 'A · Dark', <Home t="dark" v="a" at="pm11" label="A, Dark" />),
          fig('b-d', 'B · Dark', <Home t="dark" v="b" at="pm11" label="B, Dark" />),
        ]}</div>
        <Sub>Your text size · 11:00 PM</Sub>
        <div className="b-concepts">{[
          fig('a-x', 'A · your text size', <Home x={AX5} v="a" at="pm11" label="A, largest text size" />),
          fig('b-x', 'B · your text size', <Home x={AX5} v="b" at="pm11" label="B, largest text size" />, 'At your size B takes two more lines, and the This week card moves down by them.'),
        ]}</div>
        <Sub>The whole screen grey · 11:00 PM</Sub>
        <div className="b-concepts">{[
          fig('a-g', 'A · grey', <Home v="a" at="pm11" grey label="A, greyscale" />),
          fig('b-g', 'B · grey', <Home v="b" at="pm11" grey label="B, greyscale" />),
        ]}</div>
      </section>
    );
  }
  window.KSHoursToday = () => null;
  window.KSHoursTodayArchived = () => <CallHoursToday archived decidedNote={<><b>Decided (2026-12-05):</b> “B”, two lines, as brokers show it: “today” is the regular session’s change, and after the close a second line counts from it. “since the close” approved. A (one line by trading day) not picked. Recorded in PRODUCT_RULES by the Planner (planner/hours-night-words).</>} />;
})();

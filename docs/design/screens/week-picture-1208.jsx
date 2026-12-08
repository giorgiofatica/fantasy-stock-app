// Stockpile key-screens board — "Your call: the week picture when the week starts on Sunday" (2026-12-08).
// The Matchup walkthrough's page 1 (approved 12-01) draws Mon to Fri. On the longer hours its line reads "Your week runs Sun
// 6:00 PM to Fri 5:00 PM PT." (approved 12-05, #call-hours-week "A"), so the words start on Sunday and the picture on Monday.
//   A · as it is: five days, Mon to Fri.
//   B · a short Sunday piece before Monday, drawn only when the line's own first day is Sunday.
// Drawn as the build shows it (feat/hours-app-ws4 stills): the words follow the phone's text size, the picture stops at 1.4x.
// Decided 2026-12-08: B ("B since it opens on sunday").
// The same file holds the follow-up, #call-week-picture-end: a London phone prints "Mon 2:00 AM to Sat 1:00 AM GMT", so there the
// words end on Saturday. A ends on Friday; B adds a short "Sat" piece, drawn only when the line's own last day is Saturday.
// Decided 2026-12-08: B ("it just needs to reflect the week window").
// On today's hours both are the same picture. No new sentence; B adds the label "Sun". Review notes sit under the phones.
(function () {
  const { Icon, ICON } = window.KSKit;
  const { Fit } = window.KSGN;
  const Th = ({ t, children }) => <div className={`dr dir-a${t === 'light' ? ' dir-a-light' : ''}`}>{children}</div>;
  const k = (x, cap) => Math.min(x, cap || x);
  const fs = (px, x, cap, lh = 1.3) => ({ fontSize: Math.round(px * k(x, cap)), lineHeight: `${Math.round(px * lh * k(x, cap))}px` });
  const AX5 = 3.1;
  const STORE = 'M4.5 4h15l1.5 5H3z M3 9c0 1.5 1.1 2.5 2.5 2.5S8 10.5 8 9c0 1.5 1.1 2.5 2.5 2.5S13 10.5 13 9c0 1.5 1.1 2.5 2.5 2.5S18 10.5 18 9c0 1.5 1.1 2.5 2.5 2.5 M5 11.5V20h14v-8.5 M10 20v-5h4v5';
  const INFO = 'M12 3a9 9 0 1 1 0 18a9 9 0 0 1 0-18z M12 10.5v6 M12 7.4v.2';
  const NW = ({ children }) => <span style={{ whiteSpace: 'nowrap' }}>{children}</span>;

  function Week({ v, x, london }) {
    const days = [['Mon', 1], ['Tue', 1], ['Wed', 1], ['Thu', 1], ['Fri', 1]];
    const cols = v !== 'b' ? days : london ? [...days, ['Sat', 0.7]] : [['Sun', 0.7], ...days];
    return (
      <div style={{ borderRadius: 16, background: 'var(--c-inset)', padding: 12 }}>
        <div style={{ display: 'grid', gridTemplateColumns: cols.map(([, w]) => `minmax(0, ${w}fr)`).join(' '), gap: 8 }}>
          {cols.map(([d]) => (
            <div key={d} className={`wp-col wp-${d}`} style={{ display: 'grid', gap: 5, justifyItems: 'center', minWidth: 0, gridTemplateColumns: 'minmax(0, 1fr)' }}>
              <div style={{ width: '100%', height: 28, borderRadius: 6, background: 'var(--c-accent)' }} />
              <b className="wp-lab" style={{ ...fs(12, x, 1.4), color: 'var(--c-text)', whiteSpace: 'nowrap' }}>{d}</b>
            </div>
          ))}
        </div>
      </div>
    );
  }

  function OS() {
    return <div className="ks-os"><span>1:07</span><span className="ks-os__island" /><span className="ks-os__icons"><span className="ks-os__bars"><i /><i /><i /><i /></span><span className="ks-os__batt"><i /></span></span></div>;
  }
  function TabBar() {
    const tb = (d, l) => <span key={l} style={{ display: 'grid', justifyItems: 'center', gap: 2, color: l === 'Matchup' ? 'var(--c-accent)' : 'var(--c-text-2)', fontSize: 10, fontWeight: 600 }}><Icon d={d} size={22} width={2} />{l}</span>;
    return <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 78, background: 'var(--c-bg)', borderTop: '1px solid var(--c-border)', display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', paddingTop: 8, zIndex: 3 }}>{tb(ICON.home, 'Home')}{tb(ICON.matchup, 'Matchup')}{tb(ICON.league, 'League')}{tb(ICON.portfolio, 'Portfolio')}{tb(STORE, 'Stocks')}</div>;
  }
  // Matchup before the draft, as the build's stills show it behind the card.
  function Backdrop({ x }) {
    return (
      <div style={{ position: 'absolute', top: 54, left: 0, right: 0, bottom: 78, padding: '0 16px', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 0 10px' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 12px', borderRadius: 20, boxShadow: 'inset 0 0 0 1.5px var(--c-border-strong)', ...fs(16, x, 1.3), fontWeight: 600, color: 'var(--c-text)' }}>Serie A Traders<Icon d={ICON.chevron} size={13} width={2.4} /></span>
          <span style={{ flex: 1 }} />
          <span style={{ width: 36, height: 36, display: 'grid', placeItems: 'center', color: 'var(--c-text-2)' }}><Icon d={INFO} size={22} width={2} /></span>
          <span style={{ width: 36, height: 36, borderRadius: 18, background: 'var(--c-you)', color: '#fff', display: 'grid', placeItems: 'center', fontSize: 13, fontWeight: 700 }}>RB</span>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', padding: 3, borderRadius: 12, background: 'var(--c-inset)', textAlign: 'center', ...fs(14, x, 1.3), color: 'var(--c-text)' }}><span style={{ padding: 8, borderRadius: 10, background: 'var(--c-surface)' }}>My matchup</span><span style={{ padding: 8, color: 'var(--c-text-2)' }}>All matchups</span></div>
        <div style={{ marginTop: 290, textAlign: 'center', display: 'grid', gap: 8 }}><b style={{ ...fs(22, x, 1.3), color: 'var(--c-text)' }}>Not started yet</b><span style={{ ...fs(15, x, 1.3), color: 'var(--c-text-2)' }}>Your matchups start when the draft is done.</span></div>
      </div>
    );
  }
  // At his text size the card fills the screen and its body scrolls; drawn scrolled to the picture, as the still shows it.
  function Popup({ x, v, london }) {
    const big = x > 1;
    return (
      <>
        <div style={{ position: 'absolute', inset: 0, background: 'rgba(8,12,28,.42)', zIndex: 4 }} />
        <div style={{ position: 'absolute', left: 16, right: 16, top: big ? 66 : 138, bottom: big ? 34 : 'auto', zIndex: 5, borderRadius: 22, background: 'var(--c-surface)', boxShadow: '0 18px 50px rgba(0,0,0,.3)', padding: 18, display: 'flex', flexDirection: 'column', gap: 12, overflow: 'hidden' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flex: 'none' }}><b style={{ ...fs(20, x, 1.6), color: 'var(--c-text)' }}>Matchup</b><span style={{ width: 32, height: 32, borderRadius: 16, background: 'var(--c-inset)', display: 'grid', placeItems: 'center', color: 'var(--c-text)' }}><Icon d={ICON.close} size={15} width={2.6} /></span></div>
          <div style={{ flex: big ? 1 : 'none', minHeight: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', gap: 16 }}>
            <span style={{ ...(big ? { fontSize: 54, lineHeight: '78px' } : fs(16, x)), color: 'var(--c-text)', flex: 'none' }}>{london
              // At his text size the GMT label breaks off the time, as the build's GMT stills show (local-time-b3efe2a6-gmt).
              ? <>Your week runs Mon <NW>2:00 AM</NW> to Sat {big ? <><NW>1:00 AM</NW><br /><NW>GMT.</NW></> : <NW>1:00 AM GMT.</NW>} Best performance wins.</>
              : <>Your week runs Sun <NW>6:00 PM</NW> to Fri <NW>5:00 PM PT.</NW> Best performance wins.</>}</span>
            <div style={{ flex: 'none' }}><Week v={v} x={x} london={london} /></div>
          </div>
          <div style={{ display: 'flex', justifyContent: 'center', gap: 36, padding: '10px 0 4px', flex: 'none' }}>{[0, 1].map((i) => <span key={i} style={{ width: 7, height: 7, borderRadius: 4, background: i === 0 ? 'var(--c-text)' : 'var(--c-border-strong)' }} />)}</div>
        </div>
      </>
    );
  }
  function Phone({ t = 'light', x = 1, v, grey, london, label }) {
    return (
      <Th t={t}>
        <div className="ks-device" role="img" aria-label={label} style={{ filter: grey ? 'grayscale(1)' : 'none' }}>
          <OS /><Backdrop x={x} /><TabBar /><Popup x={x} v={v} london={london} />
          <span className="ks-home-ind" style={{ zIndex: 6 }} />
        </div>
      </Th>
    );
  }

  const fig = (key, cap, node, note) => (
    <figure key={key} className="b-fig b-fig--inv" style={{ margin: 0 }}><Fit>{node}</Fit><figcaption><b>{cap}</b>{note ? <span className="b-annot">Review note: {note}</span> : null}</figcaption></figure>
  );
  const Sub = ({ children }) => <h3 className="b-sub">{children}</h3>;
  const pair = (key, props, name, noteA, noteB) => (
    <div className="b-concepts">{[
      fig(`a-${key}`, `A · ${props.london ? 'ends on Friday' : 'Monday to Friday'} · ${name}`, <Phone v="a" {...props} label={`A, ${name}`} />, noteA),
      fig(`b-${key}`, `B · ${props.london ? 'with early Saturday' : 'with Sunday evening'} · ${name}`, <Phone v="b" {...props} label={`B, ${name}`} />, noteB),
    ]}</div>
  );

  function CallWeekPicture({ archived = false, decidedNote }) {
    return (
      <section className="b-sec" id="call-week-picture" aria-labelledby="call-week-picture-h">
        <header className="b-sec__head">
          <span className="b-sec__n b-sec__n--code">Longer hours</span>
          <div>
            <h2 id="call-week-picture-h">{archived ? 'Decided: the week picture when the week starts on Sunday' : 'Your call: the week picture when the week starts on Sunday'}</h2>
            <p className="b-job">Matchup walkthrough, page 1 of 2, on the longer hours. Only the picture changes.</p>
          </div>
        </header>
        <ul className="b-inv__notes">
          <li><b>Why you’re seeing this:</b> you approved this picture on Dec 1, when the week started on Monday. On the longer hours the line above it says Sunday.</li>
          <li><b>A · Monday to Friday:</b> the picture as it is.</li>
          <li><b>B · with Sunday evening:</b> a short Sunday piece before Monday. It’s short because only Sunday evening counts.</li>
          <li><b>On today’s hours nothing changes:</b> both show Monday to Friday.</li>
          <li><b>The Design Lead recommends B.</b> The picture then starts on the day the words say.</li>
          <li><b>New words:</b> none in the line. B adds the label “Sun” to the picture.</li>
          <li>{archived ? decidedNote : <><b>Answer with:</b> A or B.</>}</li>
        </ul>
        <Sub>Light</Sub>
        {pair('l', {}, 'Light', null, null)}
        <Sub>Your text size</Sub>
        {pair('x', { x: AX5 }, 'your text size', 'Scrolled down to the picture. At your size the words fill the card first, as they do today.', null)}
        <Sub>Dark</Sub>
        {pair('d', { t: 'dark' }, 'Dark', null, null)}
        <Sub>The whole screen grey</Sub>
        {pair('g', { grey: true }, 'grey', null, 'In grey, Sunday still reads by its label and its shorter width.')}
      </section>
    );
  }
  // For the build, one rule (Giorgio, 2026-12-08: "it needs to be dynamic to reflect the correct time depending on where you are in
  // that local time"): one column per day from the first day the line prints to the last, in the phone's zone. Mon to Fri are full
  // width, Sat and Sun 0.7. So a holiday Monday on today's hours gives Tue to Fri (by the rule; not drawn here).
  window.KSWeekPicture = () => null;
  window.KSWeekPictureArchived = () => <CallWeekPicture archived decidedNote={<><b>Decided (2026-12-08):</b> “B since it opens on sunday”: the shorter “Sun” piece before Monday, shown when the first day the line prints is Sunday, in the phone’s own time zone. The label “Sun” is approved with it. A (Monday to Friday) not picked. Recorded in PRODUCT_RULES by the Planner.</>} />;

  function CallWeekPictureEnd({ archived = false, decidedNote }) {
    const L = { london: true };
    return (
      <section className="b-sec" id="call-week-picture-end" aria-labelledby="call-week-picture-end-h">
        <header className="b-sec__head">
          <span className="b-sec__n b-sec__n--code">Longer hours</span>
          <div>
            <h2 id="call-week-picture-end-h">{archived ? 'Decided: the week picture on a London phone' : 'Your call: the week picture on a London phone'}</h2>
            <p className="b-job">Matchup walkthrough, page 1 of 2, on the longer hours. Only the picture changes.</p>
          </div>
        </header>
        <ul className="b-inv__notes">
          <li><b>Why you’re seeing this:</b> you picked the short Sunday piece for a week that starts on Sunday. In London the same week starts on Monday and ends early on Saturday.</li>
          <li><b>A · ends on Friday:</b> the picture stops a day before the words do.</li>
          <li><b>B · with early Saturday:</b> a short Saturday piece after Friday, like the Sunday one.</li>
          <li><b>The Design Lead recommends B.</b> The picture then ends on the day the words say.</li>
          <li><b>New words:</b> none in the line. B adds the label “Sat” to the picture.</li>
          <li>{archived ? decidedNote : <><b>Answer with:</b> A or B.</>}</li>
        </ul>
        <Sub>Light</Sub>
        {pair('el', L, 'Light', null, null)}
        <Sub>Your text size</Sub>
        {pair('ex', { ...L, x: AX5 }, 'your text size', 'Scrolled down to the picture.', null)}
        <Sub>Dark</Sub>
        {pair('ed', { ...L, t: 'dark' }, 'Dark', null, null)}
        <Sub>The whole screen grey</Sub>
        {pair('eg', { ...L, grey: true }, 'grey', null, null)}
      </section>
    );
  }
  window.KSWeekPictureEnd = () => null;
  window.KSWeekPictureEndArchived = () => <CallWeekPictureEnd archived decidedNote={<><b>Decided (2026-12-08):</b> B, in your words: “so then if you are in london (even though for now its US only), then it would be mon to sat. it just needs to reflect the week window”. The shorter “Sat” piece after Friday, shown when the last day the line prints is Saturday, in the phone’s own time zone. The label “Sat” is approved with it. A (ends on Friday) not picked. Then, as one rule for both: “if im in a place where it would mon to sat then it shows that, if im in a place where the timezone amkes it sun to friday then that. it needs to be dynamic to reflect the correct time depending on where you are in that local time”. Recorded in PRODUCT_RULES by the Planner.</>} />;
})();

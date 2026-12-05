// Stockpile key-screens board — "Your call: the two lines that name Monday's open" (2026-12-03).
// The hours plan (docs/plans/2026-12-02-follow-the-markets-hours.md, §6 decision 3) and his ruling B (the scored week is
// the trading hours). On the longer hours the week starts Sunday 9:00 PM ET, so two lines typed into the app go wrong
// (audit W6, W13): the pre-season card's "Scoring starts at Monday's open." and the pre-draft tip's "Your week runs
// Monday's open to Friday's close. Best performance wins." Lines that name only Friday's close stay true (Friday 8:00 PM
// is Friday's close) and are not on this board. A: the server's times (today: Mon 9:30 AM / Fri 4:00 PM). B: no day or
// time at the start. Every changed line is a PROPOSAL for his yes. Review notes sit under the phones.
(function () {
  const { Icon, ICON } = window.KSKit;
  const { Fit } = window.KSGN;
  const Th = ({ t, children }) => <div className={`dr dir-a${t === 'light' ? ' dir-a-light' : ''}`}>{children}</div>;
  const k = (x, cap) => Math.min(x, cap || x);
  const fs = (px, x, cap, lh = 1.28) => ({ fontSize: Math.round(px * k(x, cap)), lineHeight: `${Math.round(px * lh * k(x, cap))}px` });
  const AX5 = 3.1;
  // keepTime's rule in the app: a time stays whole with its AM/PM; the day and the zone may wrap. Times in Pacific: his phone's zone (PRODUCT_RULES 2026-11-10).
  const NW = ({ children }) => <span style={{ whiteSpace: 'nowrap' }}>{children}</span>;
  const INFO = 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18z M12 11v6 M12 7.6v.4';

  const WORDS = {
    a: { tip: <>Your week runs Sun <NW>6:00 PM</NW> to Fri <NW>5:00 PM</NW> PT. Best performance wins.</>, card: <>Scoring starts Sun <NW>6:00 PM</NW> PT.</> },
    b: { tip: <>Your week runs from the market’s open to Friday’s close. Best performance wins.</>, card: <>Scoring starts when the market opens.</> },
  };

  function OS() {
    return <div className="ks-os"><span>9:41</span><span className="ks-os__island" /><span className="ks-os__icons"><span className="ks-os__bars"><i /><i /><i /><i /></span><span className="ks-os__batt"><i /></span></span></div>;
  }
  function TabBar() {
    const tb = (d, l) => <span key={l} style={{ display: 'grid', justifyItems: 'center', gap: 2, color: l === 'Home' ? 'var(--c-accent)' : 'var(--c-text-2)', fontSize: 10, fontWeight: 600 }}><Icon d={d} size={22} width={2} />{l}</span>;
    return <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 78, background: 'var(--c-bg)', borderTop: '1px solid var(--c-border)', display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', paddingTop: 8, zIndex: 3 }}>{tb(ICON.home, 'Home')}{tb(ICON.matchup, 'Matchup')}{tb(ICON.league, 'League')}{tb(ICON.portfolio, 'Portfolio')}</div>;
  }
  function Phone({ t = 'light', label, grey, children }) {
    return (
      <Th t={t}>
        <div className="ks-device" role="img" aria-label={label} style={{ filter: grey ? 'grayscale(1)' : 'none' }}>
          <OS />
          <div style={{ position: 'absolute', top: 54, left: 0, right: 0, bottom: 78, padding: '0 16px', display: 'flex', flexDirection: 'column', gap: 12, overflow: 'hidden' }}>{children}</div>
          <TabBar />
          <span className="ks-home-ind" style={{ zIndex: 6 }} />
        </div>
      </Th>
    );
  }
  const Head = ({ x }) => (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px 0 0' }}>
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 12px', borderRadius: 20, boxShadow: 'inset 0 0 0 1.5px var(--c-border-strong)', ...fs(16, x, 1.3), fontWeight: 700, color: 'var(--c-text)' }}>Serie A Traders<Icon d={ICON.chevron} size={13} width={2.4} /></span>
      <span style={{ width: 36, height: 36, borderRadius: 18, background: 'var(--c-you)', color: '#fff', display: 'grid', placeItems: 'center', fontSize: 13, fontWeight: 700 }}>RB</span>
    </div>
  );
  const Card = ({ children, pad = 16 }) => <div style={{ background: 'var(--c-surface)', borderRadius: 16, boxShadow: 'inset 0 0 0 1px var(--c-rim)', padding: pad }}>{children}</div>;

  // ── The first pre-draft Home: the tip, once, above the draft card. ──
  function PreDraft({ t = 'light', x = 1, v, grey, label }) {
    return (
      <Phone t={t} grey={grey} label={label}>
        <Head x={x} />
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, padding: '12px 14px', borderRadius: 14, background: 'var(--c-surface)', boxShadow: 'inset 0 0 0 1px var(--c-rim)' }}>
          <span style={{ color: 'var(--c-accent)', display: 'grid', marginTop: 1 }}><Icon d={INFO} size={18} width={2} /></span>
          <span style={{ flex: 1, minWidth: 0, ...fs(16, x), color: 'var(--c-text)', textWrap: 'pretty' }}>{WORDS[v].tip}</span>
          <span style={{ color: 'var(--c-text-2)', display: 'grid' }}><Icon d={ICON.close} size={18} width={2.2} /></span>
        </div>
        <Card>
          <span style={{ ...fs(12, x, 1.3), fontWeight: 800, letterSpacing: 1, color: 'var(--c-accent)' }}>DRAFT</span>
          <div className="dr-num" style={{ ...fs(34, x, 1.3, 1.15), fontWeight: 800, color: 'var(--c-text)', margin: '4px 0' }}>2d 06h 40m</div>
          <b style={{ ...fs(14, x, 1.3), color: 'var(--c-text)' }}>Sat, Dec 5 · 3:13 PM PT</b>
          <div style={{ display: 'grid', placeItems: 'center', minHeight: 50, borderRadius: 25, background: 'var(--c-accent)', color: 'var(--c-on-accent)', ...fs(17, x, 1.3), fontWeight: 800, marginTop: 14 }}>Build your queue</div>
        </Card>
      </Phone>
    );
  }
  // ── Pre-season Home: the hero says when the season starts; the This week card's caption is the second line. ──
  function PreSeason({ t = 'light', x = 1, v, grey, label }) {
    const side = (name, you) => (
      <div style={{ flex: 1, minWidth: 0, display: 'grid', gap: 4, padding: 12, borderRadius: 12, background: you ? 'var(--c-you-tint)' : 'transparent', textAlign: you ? 'left' : 'right' }}>
        <span style={{ ...fs(14, x, 1.3), color: you ? 'var(--c-text)' : 'var(--c-text-2)', fontWeight: you ? 700 : 500 }}>{name}</span>
        <b className="dr-num" style={{ ...fs(24, x, 1.3), color: 'var(--c-text-2)' }}>$0.00</b>
      </div>
    );
    return (
      <Phone t={t} grey={grey} label={label}>
        <Head x={x} />
        <div style={{ display: 'grid', gap: 2 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', ...fs(12, x, 1.3), color: 'var(--c-text-2)' }}><span>Your team</span><span>Week 1 of 14 · 0–0</span></div>
          <b className="dr-num" style={{ ...fs(40, x, 1.3, 1.1), color: 'var(--c-text)' }}>$10,000.00</b>
          <span style={{ ...fs(15, x), color: 'var(--c-text-2)' }}><b style={{ color: 'var(--c-text-2)' }}>+$0.00</b> · Season starts Sun <NW>6:00 PM</NW> PT</span>
        </div>
        <Card pad={12}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <span style={{ ...fs(12, x, 1.3), fontWeight: 800, letterSpacing: 1, color: 'var(--c-accent)' }}>WEEK 1</span>
            <span style={{ ...fs(12, x, 1.3), fontWeight: 700, padding: '3px 10px', borderRadius: 12, background: 'var(--c-inset)', color: 'var(--c-text-2)' }}>Pre-season</span>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>{side('You', true)}{side('vs Gianluigi B.', false)}</div>
          <div style={{ ...fs(13, x), color: 'var(--c-text-2)', marginTop: 10, textWrap: 'pretty' }}>{WORDS[v].card}</div>
        </Card>
      </Phone>
    );
  }

  const fig = (key, cap, node, note) => (
    <figure key={key} className="b-fig b-fig--inv" style={{ margin: 0 }}><Fit>{node}</Fit><figcaption><b>{cap}</b>{note ? <span className="b-annot">Review note: {note}</span> : null}</figcaption></figure>
  );
  const Sub = ({ children }) => <h3 className="b-sub">{children}</h3>;
  const NOTE_A = 'The times are the server’s: on today’s hours these read “Mon 6:30 AM” and “Fri 1:00 PM PT”. Shown in Pacific, as your phone will show them once times follow the phone’s zone (your 11-10 rule; it ships in build 18, your call of Dec 5).';
  const NOTE_B = 'The same words on today’s hours and the longer ones; “the market’s open” means Sunday 6:00 PM (your time) on the longer hours.';

  function CallHoursWeek({ archived = false, decidedNote }) {
    return (
      <section className="b-sec" id="call-hours-week" aria-labelledby="call-hours-week-h">
        <header className="b-sec__head">
          <span className="b-sec__n b-sec__n--code">Hours</span>
          <div>
            <h2 id="call-hours-week-h">{archived ? 'Decided: the two lines that name Monday’s open' : 'Your call: the two lines that name Monday’s open'}</h2>
            <p className="b-job">On the longer hours the week starts Sunday at 6:00 PM your time, so two lines that say “Monday’s open” would be wrong. What they say instead.</p>
          </div>
        </header>
        <ul className="b-inv__notes">
          <li><b>The two lines:</b> the tip on your first pre-draft Home (“Your week runs Monday’s open to Friday’s close. Best performance wins.”) and the line under the This week card before the season (“Scoring starts at Monday’s open.”). Lines that name only Friday’s close stay as they are: the close at 5:00 PM Friday, your time, is still Friday’s close.</li>
          <li><b>A · say the times:</b> the line gives the day and time, as “Season starts Sun 6:00 PM PT” already does above it. <b>B · no day or time:</b> the line says “the market’s open”, the same on any hours, as the walkthroughs do.</li>
          <li><b>The Design Lead recommends A.</b> Most people read “the market’s open” as Monday morning (6:30 AM for you), and on the longer hours that is exactly the wrong time; A can’t be misread, and it matches the line above it.</li>
          <li><b>New words, for your yes:</b> both lines in A and both lines in B.</li>
          <li>{archived ? decidedNote : <><b>Answer with:</b> A or B.</>}</li>
        </ul>
        <Sub>Light</Sub>
        <div className="b-concepts">{[
          fig('a-l1', 'A · say the times · before the draft', <PreDraft v="a" label="A: the pre-draft tip with the times" />, NOTE_A),
          fig('b-l1', 'B · no day or time · before the draft', <PreDraft v="b" label="B: the pre-draft tip without times" />, NOTE_B),
          fig('a-l2', 'A · say the times · before the season', <PreSeason v="a" label="A: the pre-season card with the time" />),
          fig('b-l2', 'B · no day or time · before the season', <PreSeason v="b" label="B: the pre-season card without a time" />),
        ]}</div>
        <Sub>Dark</Sub>
        <div className="b-concepts">{[
          fig('a-d1', 'A · Dark', <PreDraft t="dark" v="a" label="A, Dark, pre-draft" />),
          fig('b-d1', 'B · Dark', <PreDraft t="dark" v="b" label="B, Dark, pre-draft" />),
          fig('a-d2', 'A · Dark', <PreSeason t="dark" v="a" label="A, Dark, pre-season" />),
          fig('b-d2', 'B · Dark', <PreSeason t="dark" v="b" label="B, Dark, pre-season" />),
        ]}</div>
        <Sub>Your text size</Sub>
        <div className="b-concepts">{[
          fig('a-x1', 'A · your text size', <PreDraft x={AX5} v="a" label="A, largest text size, pre-draft" />, 'At this size “wins.” sits alone in both: “performance” fills a line by itself, as in today’s tip.'),
          fig('b-x1', 'B · your text size', <PreDraft x={AX5} v="b" label="B, largest text size, pre-draft" />, 'At this size “wins.” sits alone in both: “performance” fills a line by itself, as in today’s tip.'),
          fig('a-x2', 'A · your text size', <PreSeason x={AX5} v="a" label="A, largest text size, pre-season" />),
          fig('b-x2', 'B · your text size', <PreSeason x={AX5} v="b" label="B, largest text size, pre-season" />),
        ]}</div>
        <Sub>The whole screen grey</Sub>
        <div className="b-concepts">{[
          fig('a-g', 'A · grey', <PreDraft v="a" grey label="A, greyscale" />),
          fig('b-g', 'B · grey', <PreDraft v="b" grey label="B, greyscale" />),
        ]}</div>
      </section>
    );
  }
  window.KSHoursWeek = () => null;
  window.KSHoursWeekArchived = () => <CallHoursWeek archived decidedNote={<><b>Decided (2026-12-05):</b> “A”, say the times. Both lines approved as drawn: “Your week runs Sun 6:00 PM to Fri 5:00 PM PT. Best performance wins.” and “Scoring starts Sun 6:00 PM PT.” He also ruled that times follow the phone’s own time zone in build 18, so these Pacific stills are how it ships. B (no day or time) not picked. Recorded in PRODUCT_RULES by the Planner (planner/hours-week-lines).</>} />;
})();

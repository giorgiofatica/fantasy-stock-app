// Stockpile key-screens board — "Your call: tap a crest to see what it means" (2026-11-30).
// Giorgio, 2026-11-30: "in the like crest screen thing that we do, you should be able to like click on it and see the
// name of the crest and then like why you got it also. So there should be some sort of information for the user to
// know what these crests mean." His standing rule: anything that needs explaining gets an info view with words AND a
// picture and a clear way to close it, never a grey line under a heading.
// This changes the picked collection (B, the Crests screen): a tap used to wear a crest at once; now a tap opens its
// info, and wearing is a step inside it. Two ways to open it: A, a sheet from the bottom; B, the crest opening in place.
// Each shows a HELD crest, the WORN one and a LOCKED one. Names and lines are PLACEHOLDERS in ‹ › (none approved; the
// Planner is proposing the 21 names). Crests coloured by kind (#call-crest-set). Review notes sit under the phones.
(function () {
  const { Icon, ICON } = window.KSKit;
  const GN = window.KSGN;
  const { Fit } = GN;
  const Th = ({ t, children }) => <div className={`dr dir-a${t === 'light' ? ' dir-a-light' : ''}`}>{children}</div>;
  const k = (x, cap) => Math.min(x, cap || x);
  const fs = (px, x, cap = 1.3, lh = 1.28) => ({ fontSize: Math.round(px * k(x, cap)), lineHeight: `${Math.round(px * lh * k(x, cap))}px` });
  const AX5 = 3.1;
  const Crest = ({ id, size, locked }) => (
    <span style={{ display: 'grid', filter: locked ? 'grayscale(1)' : 'none', opacity: locked ? 0.4 : 1 }}>{id === 'mark' && window.KSStandardCrest ? window.KSStandardCrest({ size }) : window.KSCrest21({ k: id, size })}</span>
  );

  // roberto_b holds the standard crest, first draft, first week won and beat first place (worn).
  const HELD = ['mark', 'gavel', 'flag', 'dog'];
  const WORN = 'dog';
  // Lines: the approved fixed words (window.KSCrestLines), the same for every manager. Date: "Earned Nov 9, 2026" (C, 2026-12-03).
  const KIND_NAME = (id) => (window.KSCrestKinds.find(([, list]) => list.some(([k]) => k === id)) || [''])[0];
  const info = (id, when) => ({ kind: KIND_NAME(id), name: window.KSCrestNames[id], why: window.KSCrestLines[id][0], earn: window.KSCrestLines[id][1], when });
  const INFO = {
    get dog() { return info('dog', 'Earned Nov 23, 2026'); },
    get flag() { return info('flag', 'Earned Nov 9, 2026'); },
    get cup() { return info('cup'); },
  };

  function OS() {
    return <div className="ks-os"><span>9:41</span><span className="ks-os__island" /><span className="ks-os__icons"><span className="ks-os__bars"><i /><i /><i /><i /></span><span className="ks-os__batt"><i /></span></span></div>;
  }
  const Btn = ({ x, children, line }) => <span className={line ? 'dr-btn dr-btn--line' : 'dr-btn'} style={{ height: 50, ...fs(16, x), display: 'grid', placeItems: 'center' }}>{children}</span>;
  const Close = () => <span style={{ width: 32, height: 32, borderRadius: 16, background: 'var(--c-inset)', display: 'grid', placeItems: 'center', color: 'var(--c-text)' }}><Icon d={ICON.close} size={15} width={2.6} /></span>;

  /** The Crests screen (his pick B), quieter: crests only, by kind; the worn one large on top. */
  function Grid({ x = 1 }) {
    const kinds = window.KSCrestKinds;
    const cell = 50;
    return (
      <div style={{ position: 'absolute', inset: 0, padding: '8px 16px 30px', display: 'grid', alignContent: 'start', gap: 10, overflow: 'hidden' }}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr auto 1fr', alignItems: 'center' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2, color: 'var(--c-accent)', ...fs(16, x), fontWeight: 600 }}><Icon d={ICON.left} size={18} width={2.4} />Profile</span>
          <b style={{ ...fs(17, x), color: 'var(--c-text)' }}>Crests</b><span />
        </div>
        <div style={{ display: 'grid', justifyItems: 'center', gap: 2 }}>
          <Crest id={WORN} size={78} />
          <span style={{ ...fs(12, x), fontWeight: 800, letterSpacing: 0.4, color: 'var(--c-accent)' }}>Wearing</span>
        </div>
        {kinds.map(([kind, list]) => (
          <div key={kind} style={{ display: 'grid', gap: 6 }}>
            <span style={{ ...fs(11, x), fontWeight: 800, letterSpacing: 0.8, color: 'var(--c-text-2)' }}>{kind.toUpperCase()}</span>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {list.filter(([id]) => !(window.KSCrestHidden || []).includes(id)).map(([id]) => (
                <span key={id} style={{ width: cell, height: cell, borderRadius: 12, display: 'grid', placeItems: 'center', background: 'var(--c-surface)', boxShadow: id === WORN ? 'inset 0 0 0 2px var(--c-accent)' : 'inset 0 0 0 1px var(--c-rim)' }}>
                  <Crest id={id} size={cell - 16} locked={!HELD.includes(id)} />
                </span>
              ))}
            </div>
          </div>
        ))}
      </div>
    );
  }

  /** What the info view says about one crest. */
  function Body({ x, id, center }) {
    const held = HELD.includes(id);
    const worn = id === WORN;
    const i = INFO[id];
    return (
      <div style={{ display: 'grid', justifyItems: center ? 'center' : 'stretch', textAlign: 'center', gap: 10 }}>
        <span style={{ justifySelf: 'center' }}><Crest id={id} size={104} locked={!held} /></span>
        <span style={{ ...fs(11, x), fontWeight: 800, letterSpacing: 0.8, color: 'var(--c-text-2)' }}>{i.kind.toUpperCase()}</span>
        <b style={{ ...fs(22, x), color: 'var(--c-text)' }}>{i.name}</b>
        <span style={{ ...fs(15, x), color: 'var(--c-text)', textWrap: 'pretty' }}>{held ? i.why : i.earn}</span>
        {held && i.when ? <span style={{ ...fs(13, x), color: 'var(--c-text-2)' }}>{i.when}</span> : null}
        <div style={{ marginTop: 6, justifySelf: 'stretch' }}>
          {worn ? <span style={{ display: 'grid', placeItems: 'center', height: 50, ...fs(15, x), fontWeight: 800, color: 'var(--c-accent)' }}>Wearing</span>
            : held ? <Btn x={x}>Wear</Btn> : null}
        </div>
      </div>
    );
  }

  /** A · a sheet from the bottom, over the dimmed Crests screen. */
  function SheetView({ t = 'light', x = 1, id, label, grey }) {
    return (
      <Th t={t}>
        <div className="ks-device" role="img" aria-label={label} style={{ filter: grey ? 'grayscale(1)' : 'none' }}>
          <OS />
          <div style={{ position: 'absolute', top: 54, left: 0, right: 0, bottom: 0 }}><Grid x={x} /></div>
          <div style={{ position: 'absolute', inset: 0, background: 'rgba(8,12,28,.42)' }} />
          <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, borderRadius: '22px 22px 0 0', background: 'var(--c-bg)', padding: '10px 20px 40px', display: 'grid', gap: 6, boxShadow: '0 -8px 30px rgba(0,0,0,.25)' }}>
            <span style={{ justifySelf: 'center', width: 38, height: 5, borderRadius: 3, background: 'var(--c-border-strong)' }} />
            <div style={{ display: 'flex' }}><Close /></div>
            <Body x={x} id={id} />
          </div>
          <span className="ks-home-ind" style={{ zIndex: 6 }} />
        </div>
      </Th>
    );
  }
  /** B · the crest opens in place: its tile grows into a card in the middle of the screen. */
  function PopView({ t = 'light', x = 1, id, label, grey }) {
    return (
      <Th t={t}>
        <div className="ks-device" role="img" aria-label={label} style={{ filter: grey ? 'grayscale(1)' : 'none' }}>
          <OS />
          <div style={{ position: 'absolute', top: 54, left: 0, right: 0, bottom: 0 }}><Grid x={x} /></div>
          <div style={{ position: 'absolute', inset: 0, background: 'rgba(8,12,28,.42)', backdropFilter: 'blur(2px)' }} />
          <div style={{ position: 'absolute', left: 22, right: 22, top: x > 1 ? 120 : 190, borderRadius: 22, background: 'var(--c-bg)', padding: '14px 18px 18px', display: 'grid', gap: 4, boxShadow: '0 18px 50px rgba(0,0,0,.35)' }}>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}><Close /></div>
            <Body x={x} id={id} center />
          </div>
          <span className="ks-home-ind" style={{ zIndex: 6 }} />
        </div>
      </Th>
    );
  }
  function GridPhone({ t = 'light', x = 1, label }) {
    return (
      <Th t={t}>
        <div className="ks-device" role="img" aria-label={label}>
          <OS />
          <div style={{ position: 'absolute', top: 54, left: 0, right: 0, bottom: 0 }}><Grid x={x} /></div>
          <span className="ks-home-ind" style={{ zIndex: 6 }} />
        </div>
      </Th>
    );
  }

  /** Every approved line as the sheet (A) sets it: the sheet's own text column (phone width less its 20pt sides), the
   *  same type and caps as Body. Board check, not a screen: "held" / "locked" sit outside the column. */
  const XXXL = 1.35;
  function LineCheck({ t = 'light', x = 1 }) {
    const shown = window.KSCrestKinds.flatMap(([, list]) => list.map(([k]) => k)).filter((k) => !(window.KSCrestHidden || []).includes(k));
    const tag = { fontSize: 10, fontWeight: 800, letterSpacing: 0.6, color: 'var(--c-text-2)', width: 44, paddingTop: 3, flex: '0 0 44px', textAlign: 'right' };
    const row = (label, text) => (
      <div style={{ display: 'flex', gap: 8, alignItems: 'start' }}>
        <span style={tag}>{label}</span>
        <span data-linecheck="" style={{ width: 362, flex: "0 0 362px", textAlign: 'center', ...fs(15, x), color: 'var(--c-text)', overflow: 'hidden', textWrap: 'pretty' }}>{text}</span>
      </div>
    );
    return (
      <Th t={t}>
        <div role="img" aria-label={`Every crest line at text size ${x}`} style={{ background: 'var(--c-bg)', padding: '16px 18px 16px 6px', borderRadius: 16, display: 'grid', gap: 14, width: 'max-content' }}>
          {shown.map((k) => {
            const [held, locked] = window.KSCrestLines[k];
            return (
              <div key={k} style={{ display: 'grid', gap: 4 }}>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <span style={{ ...tag, paddingTop: 0 }}><span style={{ display: 'inline-block' }}>{window.KSCrest21({ k, size: 30 })}</span></span>
                  <b style={{ width: 362, textAlign: 'center', ...fs(22, x), color: 'var(--c-text)' }}>{window.KSCrestNames[k]}</b>
                </div>
                {row('HELD', held)}
                {locked ? row('LOCKED', locked) : row('LOCKED', <span style={{ color: 'var(--c-text-2)' }}>never locked</span>)}
              </div>
            );
          })}
        </div>
      </Th>
    );
  }

  const fig = (key, cap, node, note) => (
    <figure key={key} className="b-fig b-fig--inv" style={{ margin: 0 }}><Fit>{node}</Fit><figcaption><b>{cap}</b>{note ? <span className="b-annot">Review note: {note}</span> : null}</figcaption></figure>
  );
  const Grid3 = ({ children }) => <div className="b-concepts b-concepts--three">{children}</div>;
  const Sub = ({ children }) => <h3 className="b-sub">{children}</h3>;

  function CallCrestInfo({ archived = false, decidedNote }) {
    return (
      <section className="b-sec" id="call-crest-info" aria-labelledby="call-crest-info-h">
        <header className="b-sec__head">
          <span className="b-sec__n b-sec__n--code">Crests</span>
          <div>
            <h2 id="call-crest-info-h">{archived ? 'Decided: tap a crest to see what it means' : 'Your call: tap a crest to see what it means'}</h2>
            <p className="b-job">On the Crests screen, a tap on any crest opens what it is: the crest large, its name, and why you got it, or what earns it. Two ways for it to open.</p>
          </div>
        </header>
        <ul className="b-inv__notes">
          <li><b>What it shows:</b> the crest large (the picture), its kind, its name, and one line. For a crest you hold, <b>why you got it</b> (in which league and week) and when; for a locked one, <b>what earns it</b>. A crest you hold has <b>Wear</b>; the one you wear says <b>Wearing</b>; a locked one has no button.</li>
          <li><b>A change to the Crests screen you picked:</b> a tap used to wear a crest at once. Now a tap opens its info, and you wear it from there, so nobody changes their crest by accident while looking.</li>
          <li><b>A · a sheet from the bottom</b> over the dimmed screen; close with × at the top left, a swipe down, or a tap above it (as every sheet in the app closes, at once). <b>B · the crest opens in place:</b> its tile grows into a card in the middle; close with × or a tap outside.</li>
          <li><b>Recommended: A.</b> It is how every other detail opens in the app (a stock, League settings), the thumb is already there for Wear, and at your text size it has the whole width and height to grow into. B looks lovely for a moment but has less room at your size.</li>
          <li><b>The grid can be quieter:</b> with the name and the reason one tap away, the screen no longer needs a name and a line under every crest. It shows the crests only, by kind, held ones in colour and locked ones in grey, and the one you wear outlined and large on top.</li>
          <li><b>Words, all proposals or placeholders:</b> the names and the fixed lines are the ones approved on 2026-12-03 (“yes to all”), the same words for every manager; the date reads “Earned Nov 9, 2026” (C, ruled 2026-12-03); Recruiter is not shown until personal invites; new for your yes: <b>Wear</b>, and the four kind headings <b>Firsts, In season, End of season, Across seasons</b>. <b>Wearing</b> stands. VoiceOver reads the close button as “Close”.</li>
          <li>{archived ? decidedNote : <><b>Answer with:</b> A or B, quieter grid yes or no, and yes to Wear and the headings.</>}</li>
        </ul>

        <Sub>The Crests screen, quieter</Sub>
        <Grid3>{[
          fig('g1', 'Crests · Light', <GridPhone label="Crests screen: the worn crest large on top, then crests by kind, locked in grey" />, 'Held in colour, locked in grey, the worn one outlined. Tap any of them.'),
          fig('g2', 'Crests · Dark', <GridPhone t="dark" label="Crests screen, Dark" />),
          fig('g3', 'Crests · your text size', <GridPhone x={AX5} label="Crests screen, largest text size" />, 'The headings grow; the crests are a fixed size.'),
        ]}</Grid3>

        <Sub>A · a sheet from the bottom</Sub>
        <Grid3>{[
          fig('a1', 'A · a crest you hold', <SheetView id="flag" label="Sheet: a held crest, why you got it, and Wear" />, 'Why you got it, when, and Wear.'),
          fig('a2', 'A · the one you wear', <SheetView id="dog" label="Sheet: the worn crest, marked Wearing" />),
          fig('a3', 'A · a locked one', <SheetView id="cup" label="Sheet: a locked crest and what earns it" />, 'In grey, with what earns it; no button.'),
          fig('a4', 'A · Dark', <SheetView t="dark" id="flag" label="Sheet, a held crest, Dark" />),
          fig('a5', 'A · your text size', <SheetView x={AX5} id="flag" label="Sheet, a held crest, largest text size" />),
          fig('a6', 'A · the whole screen grey', <SheetView id="dog" grey label="Sheet, the worn crest, greyscale" />),
        ]}</Grid3>

        <Sub>Every line, as the sheet sets it</Sub>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 28, margin: '6px 0 28px', alignItems: 'start' }}>{[
          ['ln-1', 'Default text size', 1, 'The sheet’s text column: phone width less its sides. No line ends on one word alone: build note, lineBreakStrategyIOS="push-out" on the line.'],
          ['ln-x', 'XXXL', XXXL, 'The sheet caps its words at 1.3×, so XXXL and AX5 set the same.'],
          ['ln-a', 'AX5, your text size', AX5, null],
        ].map(([key, cap, x, note]) => (
          <figure key={key} className="b-fig b-fig--inv" style={{ margin: 0, maxWidth: 'none' }}><LineCheck x={x} /><figcaption><b>{cap}</b>{note ? <span className="b-annot">Review note: {note}</span> : null}</figcaption></figure>
        ))}</div>

        <Sub>B · the crest opens in place</Sub>
        <Grid3>{[
          fig('b1', 'B · a crest you hold', <PopView id="flag" label="Card: a held crest, why you got it, and Wear" />),
          fig('b2', 'B · the one you wear', <PopView id="dog" label="Card: the worn crest, marked Wearing" />),
          fig('b3', 'B · a locked one', <PopView id="cup" label="Card: a locked crest and what earns it" />),
          fig('b4', 'B · Dark', <PopView t="dark" id="flag" label="Card, a held crest, Dark" />),
          fig('b5', 'B · your text size', <PopView x={AX5} id="flag" label="Card, a held crest, largest text size" />),
          fig('b6', 'B · the whole screen grey', <PopView id="dog" grey label="Card, the worn crest, greyscale" />),
        ]}</Grid3>
      </section>
    );
  }

  // Decided 2026-12-03: "A" and "should say wear", then "Yes to both" (quieter screen, four headings).
  window.KSCrestInfo = () => null;
  window.KSCrestInfoArchived = () => (
    <CallCrestInfo archived decidedNote={<><b>Decided:</b> “A” and “should say wear”, then “Yes to both”. A: a tapped crest opens as a sheet from the bottom; B (opens in place) not picked. <b>Wear</b> approved as drawn; <b>Wearing</b> stands. The quieter Crests screen approved: crests only, by kind, no name or line under each. The four headings <b>Firsts, In season, End of season, Across seasons</b> approved. Later the same day: the standard crest’s row is headed <b>“Standard”</b> (A), and the date reads <b>“Earned Nov 9, 2026”</b> (C).</>} />
  );
})();

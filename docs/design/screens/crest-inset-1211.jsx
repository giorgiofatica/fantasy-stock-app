// Stockpile key-screens board — every crest symbol fully inside its shield (2026-12-11). Giorgio on build 18's Crests,
// verbatim: "top scorer badge has the mountaing overlapping the crest. all symbols need to be properly inside of the
// borders of the crest".
// MEASURED (headless Chrome, each icon rasterised alone at 20 px per grid unit against the gold rim's inner edge; the
// standard crest against its outline): on the 24 grid, clearance from the symbol's ink to the rim's inner edge.
//   Top Scorer (summit) crosses it (24 px of ink on the rim); Draft Day (gavel) 0.10; Wooden Spoon (spoon) 0.35;
//   Veteran (chevrons) 0.42; First Win (flag) 0.92; Playoff Bound (ladder) 1.29. The other 15 clear it by 1.7 to 2.8
//   (Back to Back 1.70, Globetrotter 1.91, Mag 7 1.99, the rest 2.0+). Every offender's closest point is low in the
//   shield, where it narrows.
// DECIDED 2026-12-11, his whole reply: "yes".
// BUILD:
// - The rule: a symbol's ink stays at least 1.5 grid units inside the gold rim's inner edge (the standard crest: inside its
//   outline). That is 1.25 pt at the smallest crest (20 pt, Profile's row) and 6.5 pt at the largest (104 pt, the sheet).
// - The six offenders keep their drawings; each is drawn smaller and a little higher, the largest scale that meets the
//   rule (apps/mobile/lib/crests/crestArt.ts ICON_TRANSFORM becomes per icon: translate(12, 12.3 + dy) scale(s)):
//   summit s 0.47 dy −1 (1.61 clear; 0.48 measured exactly 1.50, on the line, corrected 12-11); gavel 0.49 −1; spoon 0.52 −1; chevrons 0.52 −1; flag 0.55 −0.75; ladder 0.56 −0.5.
//   The other 15 are unchanged (0.56 at 12.3).
// - A test: tests-deno measures nothing visual, so pin the table (FIT) and the 1.5 rule's numbers next to the paths.
(function () {
  const { Fit } = window.KSGN;
  const Crest = window.KSCrest21;
  const Th = ({ t, children }) => <div className={`dr dir-a${t === 'light' ? ' dir-a-light' : ''}`}>{children}</div>;
  const FIT = { summit: { s: 0.47, dy: -1 }, gavel: { s: 0.49, dy: -1 }, spoon: { s: 0.52, dy: -1 }, chevrons: { s: 0.52, dy: -1 }, flag: { s: 0.55, dy: -0.75 }, ladder: { s: 0.56, dy: -0.5 } };
  const OFFENDERS = [['summit', 'crosses the border'], ['gavel', 'touches the border'], ['spoon', 'almost touches'], ['chevrons', 'almost touches'], ['flag', 'close'], ['ladder', 'close']];
  const names = () => window.KSCrestNames || {};
  const groups = () => (window.KSCrestKinds || []).map(([kind, list]) => [kind, list.map(([k]) => k).filter((k) => !(window.KSCrestHidden || []).includes(k))]);

  const OS = () => <div className="ks-os"><span>4:41</span><span className="ks-os__island" /><span className="ks-os__icons"><span className="ks-os__bars"><i /><i /><i /><i /></span><span className="ks-os__batt"><i /></span></span></div>;
  /** Profile › Crests (CrestsScreen.tsx: the worn crest 78 pt with "Wearing", then each kind's tiles, 50 pt cells, crest 34). */
  function CrestsPhone({ fixed, grey, label }) {
    const f = (k) => (fixed ? FIT[k] : undefined);
    return (
      <Th t="light">
        <div className="ks-device" role="img" aria-label={label} style={{ filter: grey ? 'grayscale(1)' : 'none' }}>
          <OS />
          <div style={{ position: 'absolute', top: 54, left: 20, right: 20 }}>
            <div style={{ display: 'flex', alignItems: 'center', height: 44, fontSize: 17 }}><span style={{ color: 'var(--c-accent)' }}>‹ Profile</span><b style={{ position: 'absolute', left: 0, right: 0, textAlign: 'center', pointerEvents: 'none' }}>Crests</b></div>
            <div style={{ display: 'grid', justifyItems: 'center', gap: 2, margin: '10px 0 12px' }}>
              <Crest k="summit" size={78} fit={f('summit')} />
              <span className="dr-tag" style={{ color: 'var(--c-you-text)' }}>Wearing</span>
            </div>
            {groups().map(([kind, keys]) => (
              <div key={kind} style={{ display: 'grid', gap: 4, marginBottom: 12 }}>
                <span className="dr-tag" style={{ color: 'var(--c-text-2)' }}>{kind}</span>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                  {keys.map((k) => (
                    <span key={k} style={{ width: 50, height: 50, borderRadius: 12, background: 'var(--c-surface)', boxShadow: k === 'summit' ? 'inset 0 0 0 2px var(--c-you)' : 'inset 0 0 0 1px var(--d-rim)', display: 'grid', placeItems: 'center' }}>
                      <Crest k={k} size={34} fit={f(k)} />
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
          <span className="ks-home-ind" style={{ zIndex: 6 }} />
        </div>
      </Th>
    );
  }

  /** The six, today beside fixed, large (a diagram, not a screen). */
  function Six({ size, grey }) {
    return (
      <Th t="light">
        <div role="img" aria-label={`The six crests, today and fixed, at ${size} points`} style={{ background: 'var(--c-bg)', padding: 18, borderRadius: 16, display: 'grid', gridTemplateColumns: `140px repeat(6, ${size + 12}px)`, gap: '10px 8px', alignItems: 'center', width: 'max-content', filter: grey ? 'grayscale(1)' : 'none' }}>
          <span />
          {OFFENDERS.map(([k]) => <b key={k} style={{ fontSize: 12.5, textAlign: 'center' }}>{names()[k]}</b>)}
          <b style={{ fontSize: 13, color: 'var(--c-text-2)' }}>Today</b>
          {OFFENDERS.map(([k]) => <span key={k} style={{ display: 'grid', placeItems: 'center' }}><Crest k={k} size={size} /></span>)}
          <b style={{ fontSize: 13 }}>Fixed</b>
          {OFFENDERS.map(([k]) => <span key={k} style={{ display: 'grid', placeItems: 'center' }}><Crest k={k} size={size} fit={FIT[k]} /></span>)}
          <span />
          {OFFENDERS.map(([k, w]) => <span key={k} style={{ fontSize: 11.5, textAlign: 'center', color: 'var(--c-text-2)' }}>Today: {w}</span>)}
        </div>
      </Th>
    );
  }
  /** All 20, fixed, at one size. */
  function All({ size }) {
    return (
      <Th t="light">
        <div role="img" aria-label={`All 20 crests fixed at ${size} points`} style={{ background: 'var(--c-bg)', padding: 14, borderRadius: 14, display: 'flex', flexWrap: 'wrap', gap: size > 30 ? 10 : 8, maxWidth: size > 30 ? 10 * (size + 10) : 'none', width: 'max-content' }}>
          {groups().flatMap(([, keys]) => keys).map((k) => <Crest key={k} k={k} size={size} fit={FIT[k]} />)}
        </div>
      </Th>
    );
  }

  const fig = (key, cap, node, note) => (
    <figure key={key} className="b-fig b-fig--inv" style={{ margin: 0 }}><Fit>{node}</Fit><figcaption><b>{cap}</b>{note ? <span className="b-annot">Review note: {note}</span> : null}</figcaption></figure>
  );
  const Sub = ({ children }) => <h3 className="b-sub">{children}</h3>;

  function CallCrestInset({ archived = false, decidedNote }) {
    return (
      <section className="b-sec" id="call-crest-inset" aria-labelledby="call-crest-inset-h">
        <header className="b-sec__head">
          <span className="b-sec__n b-sec__n--code">Crests</span>
          <div>
            <h2 id="call-crest-inset-h">{archived ? 'Decided: every symbol inside its crest' : 'Your call: every symbol inside its crest'}</h2>
            <p className="b-job">All 20 crests, everywhere they’re drawn. Top Scorer’s mountain crosses the gold border today.</p>
          </div>
        </header>
        <ul className="b-inv__notes">
          <li><b>The rule:</b> every symbol keeps a clear gap inside the gold border, the same for all 20.</li>
          <li><b>Six break it today,</b> all at the bottom, where the shield narrows: Top Scorer crosses the border, Draft Day touches it, and Wooden Spoon, Veteran, First Win and Playoff Bound come too close.</li>
          <li><b>The fix:</b> those six are drawn a little smaller and a little higher. The drawings don’t change. The other 14 stay as they are.</li>
          <li>{archived ? decidedNote : <><b>Answer with:</b> yes or no.</>}</li>
        </ul>
        <Sub>Profile › Crests, today and fixed</Sub>
        <div className="b-concepts">{[
          fig('t', 'Today', <CrestsPhone label="Crests, today" />, 'Top Scorer’s mountain runs over the gold border, in the big crest and its tile.'),
          fig('f', 'Fixed', <CrestsPhone fixed label="Crests, fixed" />),
        ]}</div>
        <Sub>The six that change, large</Sub>
        <div className="b-concepts" style={{ gridTemplateColumns: "minmax(0, 1fr)" }}>{[fig('six', 'Today and fixed, at the crest sheet’s size (104 pt)', <Six size={104} />)]}</div>
        <Sub>All 20 fixed, at the sizes the app draws them</Sub>
        <div className="b-concepts" style={{ gridTemplateColumns: "minmax(0, 1fr)" }}>{[
          fig('a104', 'The crest sheet (104 pt)', <All size={104} />),
          fig('a44', 'The Matchup scoreboard (44 pt)', <All size={44} />),
          fig('a20', 'Profile’s Crests row (20 pt), the smallest', <All size={20} />),
        ]}</div>
        <Sub>The whole screen grey</Sub>
        <div className="b-concepts">{[fig('g', 'Fixed · grey', <CrestsPhone fixed grey label="Crests, fixed, greyscale" />), fig('g6', 'The six · grey', <Six size={72} grey />)]}</div>
      </section>
    );
  }
  window.KSCrestInset = () => null;
  window.KSCrestInsetArchived = () => <CallCrestInset archived decidedNote={<><b>Decided (2026-12-11):</b> “yes”. Every symbol stays 1.5 grid units inside the border; the six are drawn smaller and higher.</>} />;
})();

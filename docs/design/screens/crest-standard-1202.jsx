// Stockpile key-screens board — "Your call: the standard crest in the logo's colours" (2026-12-02).
// Giorgio, on #call-crest-set: "the standard crest should be in our logo colors, our brand logo. approve the rest". The 20
// earned crests are approved as drawn (coloured by kind). Only the standard crest changes: its icon stays the three bars
// (the logo); only its colours change, and it still has no gold rim. He didn't say which logo colouring, so:
//   A · the app icon: three green-to-teal bars on white (apps/mobile/assets/images/icon.png, sampled #10b881 → #0ea288)
//   B · the in-app mark: two grey bars, the tallest in the accent (components/sp/BrandMark.tsx: text2 + accent)
// Checked on the board: the icon's green against the Firsts teal, and the rule that no crest uses the "you" blue.
(function () {
  const Th = ({ t, children }) => <div className={`dr dir-a${t === 'light' ? ' dir-a-light' : ''}`}>{children}</div>;
  const BARS = [[3.5, 12, 8], [10, 8, 12], [16.5, 4, 16]]; // x, y, height on a 24 grid (the BrandBars geometry)
  const ICON_GREEN = ['#10b881', '#0faf84', '#0ea288']; // the app icon, short to tall
  function Standard({ v, size }) {
    const SH = window.KSShieldOutline;
    const field = v === 'a' ? '#FFFFFF' : 'var(--c-surface)';
    const bar = (i) => (v === 'a' ? ICON_GREEN[i] : i === 2 ? 'var(--c-accent)' : 'var(--c-text-2)');
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" style={{ display: 'block', flex: `0 0 ${size}px` }}>
        <path d={SH} fill={field} />
        <g transform="translate(12 12.3) scale(0.56) translate(-12 -12)">
          {BARS.map(([x, y, h], i) => <rect key={i} x={x} y={y} width="4" height={h} rx="1.5" fill={bar(i)} />)}
        </g>
        <path d={SH} fill="none" stroke={v === 'a' ? 'rgba(0,0,0,.28)' : 'var(--c-border-strong)'} strokeWidth="0.9" />
      </svg>
    );
  }
  const KINDS = ['flag', 'dog', 'cup', 'repeat']; // one of each earned kind: Firsts, In season, End of season, Across seasons
  function Panel({ t, v, grey, label }) {
    return (
      <Th t={t}>
        <div role="img" aria-label={label} style={{ background: 'var(--c-bg)', padding: 18, borderRadius: 16, display: 'grid', gap: 14, filter: grey ? 'grayscale(1)' : 'none', width: 'max-content' }}>
          <div style={{ display: 'flex', gap: 16, alignItems: 'end' }}>
            <Standard v={v} size={96} />
            {KINDS.map((k) => <span key={k}>{window.KSCrest21({ k, size: 64 })}</span>)}
          </div>
          <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
            <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--c-text-2)', width: 58 }}>20pt</span>
            <Standard v={v} size={20} />{KINDS.map((k) => <span key={k}>{window.KSCrest21({ k, size: 20 })}</span>)}
          </div>
          <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
            <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--c-text-2)', width: 58 }}>20pt, 3×</span>
            <Standard v={v} size={60} />{KINDS.map((k) => <span key={k}>{window.KSCrest21({ k, size: 60 })}</span>)}
          </div>
        </div>
      </Th>
    );
  }
  const figPlain = (key, cap, node, note) => (
    <figure key={key} className="b-fig b-fig--inv" style={{ margin: 0, alignContent: 'start', maxWidth: 'none' }}>{node}<figcaption><b>{cap}</b>{note ? <span className="b-annot">Review note: {note}</span> : null}</figcaption></figure>
  );
  const Row = ({ children }) => <div style={{ display: 'flex', flexWrap: 'wrap', gap: 32, margin: '6px 0 28px' }}>{children}</div>;
  const Sub = ({ children }) => <h3 className="b-sub">{children}</h3>;

  function CallCrestStandard({ archived = false, decidedNote }) {
    return (
      <section className="b-sec" id="call-crest-standard" aria-labelledby="call-crest-standard-h">
        <header className="b-sec__head">
          <span className="b-sec__n b-sec__n--code">Crests</span>
          <div>
            <h2 id="call-crest-standard-h">{archived ? 'Decided: the standard crest in the logo’s colours' : 'Your call: the standard crest in the logo’s colours'}</h2>
            <p className="b-job">The crest everybody gets, in your logo’s colours. The other 20 are approved as drawn; the three bars stay, only the colours change, and it still has no gold rim.</p>
          </div>
        </header>
        <ul className="b-inv__notes">
          <li><b>A · the app icon’s colours:</b> three green-to-teal bars on a white shield, as on your home-screen icon. <b>B · the in-app mark’s colours:</b> two grey bars and the tallest in the app’s accent, as at the top of the sign-in screens; it follows Light and Dark.</li>
          <li><b>Against the Firsts teal:</b> the icon’s green is close in hue to the Firsts shield (160–169° against 178°), but A’s shield is white and the Firsts shield is dark teal: 5.9 to 1 apart, so they don’t mix, in colour or in grey.</li>
          <li><b>Against your blue:</b> no crest uses it. But B’s tallest bar is the accent, and in Light the accent (#00708E) has the very same lightness as your blue (#0064DC, 1.04 to 1) and is only 20° from it in hue: in grey the two can’t be told apart, and in colour they’re close. In Dark they’re clearly apart (3.7 to 1). A has no such problem.</li>
          <li><b>One thing about A:</b> on white, the shortest (greenest) bar is 2.6 to 1, under the 3 to 1 a shape should have; the tallest (teal) is 3.2 to 1. The bars still read together as the logo, but if you want each bar to stand on its own, the green would need to be a touch darker than the icon’s.</li>
          <li><b>Recommended: A.</b> It’s the logo people see on their phone, it can’t be mistaken for any kind’s colour or for you, and a white shield marks the one crest everybody has.</li>
          <li><b>No new words.</b> {archived ? decidedNote : <><b>Answer with:</b> A or B.</>}</li>
        </ul>

        <Sub>A beside B</Sub>
        <Row>{[
          figPlain('a-l', 'A · the app icon · Light', <Panel t="light" v="a" label="Standard crest A beside the four kinds, Light" />),
          figPlain('b-l', 'B · the in-app mark · Light', <Panel t="light" v="b" label="Standard crest B beside the four kinds, Light" />),
        ]}</Row>
        <Sub>Dark</Sub>
        <Row>{[
          figPlain('a-d', 'A · Dark', <Panel t="dark" v="a" label="Standard crest A, Dark" />),
          figPlain('b-d', 'B · Dark', <Panel t="dark" v="b" label="Standard crest B, Dark" />),
        ]}</Row>
        <Sub>The whole screen grey</Sub>
        <Row>{[
          figPlain('a-g', 'A · grey', <Panel t="light" v="a" grey label="Standard crest A, greyscale" />, 'A white shield: nothing else is white.'),
          figPlain('b-g', 'B · grey', <Panel t="light" v="b" grey label="Standard crest B, greyscale" />, 'The tallest bar keeps its place; its colour says nothing here.'),
        ]}</Row>
      </section>
    );
  }

  // Decided 2026-12-03: "A". The app icon's colours, as drawn (bars not darkened; see the note).
  window.KSStandardCrest = ({ size }) => <Standard v="a" size={size} />;
  window.KSCrestStandard = () => null;
  window.KSCrestStandardArchived = () => (
    <CallCrestStandard archived decidedNote={<><b>Decided:</b> “A”. The standard crest is the app icon’s colours: three green-to-teal bars on a white shield, no gold rim. B (the in-app mark) not picked. The bars stand <b>as drawn</b>, the icon’s own green, not darkened: he was shown A as drawn, and the bars read together as the logo.</>} />
  );
})();

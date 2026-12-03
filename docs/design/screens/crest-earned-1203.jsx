// Stockpile key-screens board — "Your call: a crest earned later" (2026-12-03). MOVING.
// Only the animation was picked (#call-crest-reveal 1: the tick turns over). For a crest earned later there is no tick, so
// the locked (grey) crest turns over into the earned one, the same motion. What frames it is the call:
//   A · its own moment: the screen dims, the crest turns in the middle, then its name and line; Wear below.
//   B · the crest sheet (#call-crest-info A, approved) opens by itself and the crest turns in its crest slot.
// Approved words only: the kind heading, the name, the held line, Wear, and the date "Earned Nov 9, 2026" (C), all 2026-12-03.
// Framing agreed with the Planner 2026-12-03 (A own moment / B the sheet); the timing strip is a separate later question.
// Under it: the screen you were on (a plain stand-in). The phones loop every 4 s; tap one to skip to the end.
(function () {
  const { useState } = React;
  const { Icon, ICON } = window.KSKit;
  const Th = ({ t, children }) => <div className={`dr dir-a${t === 'light' ? ' dir-a-light' : ''}`}>{children}</div>;
  const k = (x, cap) => Math.min(x, cap || x);
  const fs = (px, x, cap = 1.3, lh = 1.28) => ({ fontSize: Math.round(px * k(x, cap)), lineHeight: `${Math.round(px * lh * k(x, cap))}px` });
  const AX5 = 3.1;
  const CYCLE = 4;
  const ID = 'flag'; // First Win
  const pc = (s) => `${((s / CYCLE) * 100).toFixed(2)}%`;
  const P3 = 'perspective(420px)';
  // The reveal's own curve and segments (#call-crest-reveal 1): the front turns away 0.35→0.6, the back turns in 0.601→0.9,
  // each face darkening to brightness .55 edge-on. Here the front is the locked crest. The words fade in after the turn.
  const CSS = `
  @keyframes cel-front {
    0% { opacity: 0; transform: ${P3} rotateY(0deg) scale(.8); filter: grayscale(1) brightness(1); }
    ${pc(0.35)} { opacity: .45; transform: ${P3} rotateY(0deg) scale(1); filter: grayscale(1) brightness(1); }
    ${pc(0.6)} { opacity: .45; transform: ${P3} rotateY(90deg) scale(1); filter: grayscale(1) brightness(.55); }
    ${pc(0.601)}, 100% { opacity: 0; transform: ${P3} rotateY(90deg) scale(1); }
  }
  @keyframes cel-back {
    0%, ${pc(0.6)} { opacity: 0; transform: ${P3} rotateY(-90deg) scale(1); filter: brightness(.55); }
    ${pc(0.601)} { opacity: 1; transform: ${P3} rotateY(-90deg) scale(1); filter: brightness(.55); }
    ${pc(0.9)} { opacity: 1; transform: ${P3} rotateY(0deg) scale(1); filter: brightness(1); }
    ${pc(1.0)} { transform: ${P3} rotateY(0deg) scale(1.06); }
    ${pc(1.15)}, 100% { opacity: 1; transform: ${P3} rotateY(0deg) scale(1); filter: brightness(1); }
  }
  @keyframes cel-words {
    0%, ${pc(0.9)} { opacity: 0; transform: translateY(6px); }
    ${pc(1.25)}, 100% { opacity: 1; transform: translateY(0); }
  }
  @keyframes cel-scrim { 0% { opacity: 0; } ${pc(0.3)}, 100% { opacity: 1; } }
  @keyframes cel-sheet { 0% { transform: translateY(100%); } ${pc(0.3)}, 100% { transform: translateY(0); } }
  `;
  const anim = (name, ease = 'cubic-bezier(.2,.8,.2,1)') => ({ animation: `${name} ${CYCLE}s infinite`, animationTimingFunction: ease, animationDelay: 'var(--cel-delay, 0s)', animationPlayState: 'var(--cel-play, running)', animationFillMode: 'both' });
  const endVars = (end) => (end ? { '--cel-delay': `-${CYCLE - 0.01}s`, '--cel-play': 'paused' } : null);

  function Turn({ size }) {
    const C = (s) => window.KSCrest21({ k: ID, size: s });
    return (
      <div style={{ position: 'relative', width: size, height: size, justifySelf: 'center' }}>
        <span style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', ...anim('cel-front') }}>{C(size)}</span>
        <span style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', ...anim('cel-back') }}>{C(size)}</span>
      </div>
    );
  }
  const Btn = ({ x, children }) => <span className="dr-btn" style={{ height: 50, ...fs(16, x), display: 'grid', placeItems: 'center' }}>{children}</span>;
  const Close = () => <span style={{ width: 32, height: 32, borderRadius: 16, background: 'var(--c-inset)', display: 'grid', placeItems: 'center', color: 'var(--c-text)' }}><Icon d={ICON.close} size={15} width={2.6} /></span>;
  function OS() {
    return <div className="ks-os"><span>9:41</span><span className="ks-os__island" /><span className="ks-os__icons"><span className="ks-os__bars"><i /><i /><i /><i /></span><span className="ks-os__batt"><i /></span></span></div>;
  }
  /** The screen you were on: a plain stand-in (blocks, no words), so the frame is what you look at. */
  function Under() {
    const b = (h, w = '100%') => <span style={{ height: h, width: w, borderRadius: 14, background: 'var(--c-surface)', boxShadow: 'inset 0 0 0 1px var(--c-rim)' }} />;
    return <div style={{ position: 'absolute', top: 54, left: 0, right: 0, bottom: 0, padding: '14px 16px', display: 'grid', alignContent: 'start', gap: 12 }}>{b(30, '40%')}{b(150)}{b(96)}{b(96)}{b(96)}</div>;
  }
  function Words({ x }) {
    const [held] = window.KSCrestLines[ID];
    return (
      <div style={{ display: 'grid', gap: 10, textAlign: 'center', ...anim('cel-words') }}>
        <span style={{ ...fs(11, x), fontWeight: 800, letterSpacing: 0.8, color: 'var(--c-text-2)' }}>FIRSTS</span>
        <b style={{ ...fs(22, x), color: 'var(--c-text)' }}>{window.KSCrestNames[ID]}</b>
        <span style={{ ...fs(15, x), color: 'var(--c-text)', textWrap: 'pretty' }}>{held}</span>
        <span style={{ ...fs(13, x), color: 'var(--c-text-2)' }}>Earned Nov 9, 2026</span>
        <div style={{ marginTop: 6 }}><Btn x={x}>Wear</Btn></div>
      </div>
    );
  }
  function Phone({ t = 'light', x = 1, v, end, label, grey, live, busy }) {
    const [n, setN] = useState(0);
    const [skip, setSkip] = useState(false);
    const isEnd = end || skip;
    return (
      <Th t={t}>
        <div key={n} className="ks-device" role="img" aria-label={label} onClick={live ? () => setSkip(true) : undefined} style={{ cursor: live ? 'pointer' : 'default', filter: grey ? 'grayscale(1)' : 'none', ...endVars(isEnd) }}>
          <OS />
          <Under />
          {busy ? (
            <>
              <div style={{ position: 'absolute', inset: 0, background: 'rgba(8,12,28,.42)' }} />
              <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 430, borderRadius: '22px 22px 0 0', background: 'var(--c-bg)', padding: '10px 20px', display: 'grid', alignContent: 'start', gap: 14 }}>
                <span style={{ justifySelf: 'center', width: 38, height: 5, borderRadius: 3, background: 'var(--c-border-strong)' }} />
                {[60, 44, 44, 50].map((h, i) => <span key={i} style={{ height: h, borderRadius: 12, background: 'var(--c-surface)', boxShadow: 'inset 0 0 0 1px var(--c-rim)' }} />)}
              </div>
            </>
          ) : null}
          {!v ? null : v === 'a' ? (
            <>
              <div style={{ position: 'absolute', inset: 0, background: 'rgba(8,12,28,.62)', ...anim('cel-scrim', 'linear') }} />
              <div style={{ position: 'absolute', inset: 0, background: 'var(--c-bg)', opacity: 0.94, ...anim('cel-scrim', 'linear') }} />
              <div style={{ position: 'absolute', top: 62, left: 20 }}><Close /></div>
              <div style={{ position: 'absolute', left: 24, right: 24, top: x > 1 ? 150 : 210, display: 'grid', gap: 18 }}>
                <Turn size={132} />
                <Words x={x} />
              </div>
            </>
          ) : (
            <>
              <div style={{ position: 'absolute', inset: 0, background: 'rgba(8,12,28,.42)', ...anim('cel-scrim', 'linear') }} />
              <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, borderRadius: '22px 22px 0 0', background: 'var(--c-bg)', padding: '10px 20px 40px', display: 'grid', gap: 6, boxShadow: '0 -8px 30px rgba(0,0,0,.25)', ...anim('cel-sheet') }}>
                <span style={{ justifySelf: 'center', width: 38, height: 5, borderRadius: 3, background: 'var(--c-border-strong)' }} />
                <div style={{ display: 'flex' }}><Close /></div>
                <div style={{ display: 'grid', gap: 10 }}><Turn size={104} /><Words x={x} /></div>
              </div>
            </>
          )}
          <span className="ks-home-ind" style={{ zIndex: 6 }} />
        </div>
        {live ? <button type="button" className="b-replay" onClick={() => { setSkip(false); setN(n + 1); }} style={{ marginTop: 8, font: 'inherit', fontSize: 13, fontWeight: 700, padding: '6px 12px', borderRadius: 8, border: '1px solid var(--c-border-strong)', background: 'var(--c-surface)', color: 'var(--c-text)', cursor: 'pointer' }}>Replay</button> : null}
      </Th>
    );
  }
  const fig = (key, cap, node, note) => (
    <figure key={key} className="b-fig b-fig--inv" style={{ margin: 0 }}><window.KSGN.Fit>{node}</window.KSGN.Fit><figcaption><b>{cap}</b>{note ? <span className="b-annot">Review note: {note}</span> : null}</figcaption></figure>
  );
  const Grid3 = ({ children }) => <div className="b-concepts b-concepts--three">{children}</div>;
  const Sub = ({ children }) => <h3 className="b-sub">{children}</h3>;
  const NOTE_A = 'While it turns, a tap anywhere skips to the end. Then Wear wears it; × or a tap anywhere else closes it, at once.';
  const NOTE_B = 'While it turns, a tap anywhere skips to the end. Then Wear wears it; ×, a swipe down or a tap above the sheet closes it, at once, like every sheet.';

  function CallCrestEarned({ archived = false, decidedNote }) {
    return (
      <section className="b-sec" id="call-crest-earned" aria-labelledby="call-crest-earned-h">
        <style dangerouslySetInnerHTML={{ __html: CSS }} />
        <header className="b-sec__head">
          <span className="b-sec__n b-sec__n--code">Crests</span>
          <div>
            <h2 id="call-crest-earned-h">{archived ? 'Decided: a crest earned later' : 'Your call: a crest earned later'}</h2>
            <p className="b-job">When you earn a crest during the season, how it shows up. The motion is the one you picked: here the grey crest turns over into the earned one.</p>
          </div>
        </header>
        <ul className="b-inv__notes">
          <li><b>What turns.</b> The animation you picked (“the tick turns over”) was drawn for your first crest, where a tick is there to turn. A crest earned later has no tick, so in both options <b>the crest’s own grey, locked face turns over into its colours</b>, the same turn, speed and shading. <b>In A</b> it turns in the middle of the dimmed screen. <b>In B</b> it turns in the crest’s place at the top of the crest sheet.</li>
          <li><b>A · its own moment:</b> the screen dims almost to the background; the crest turns in the middle, then its kind, name, line, the date it was earned and Wear. <b>B · the crest sheet opens by itself:</b> the sheet you picked for a tapped crest slides up, the crest turns in it, then the same words and Wear.</li>
          <li><b>Both:</b> with Reduce Motion on the crest is simply there; one tap on the phone as it lands; two crests at once come one after the other. What a tap does and how it closes is under each phone.</li>
          <li><b>The Design Lead recommends B.</b> It is the same sheet as a tapped crest, with Wear where your thumb is, so a new crest and an old one look and close the same; A is bigger for the moment but is one more screen to learn.</li>
          <li><b>No new words:</b> the kind, the name, the line, Wear and “Earned Nov 9, 2026” are all approved.</li>
          <li>{archived ? decidedNote : <><b>Answer with:</b> A or B.</>}</li>
        </ul>
        <Sub>A beside B (moving: tap a phone to skip, Replay to run it again)</Sub>
        <div className="b-concepts">{[
          fig('a', 'A · its own moment', <Phone v="a" live label="A: the screen dims and First Win turns over in the middle, then its name, line, date and Wear" />, NOTE_A),
          fig('b', 'B · the crest sheet opens by itself', <Phone v="b" live label="B: the crest sheet slides up and First Win turns over in its place, then its name, line, date and Wear" />, NOTE_B),
        ]}</div>
        <Sub>Light, where it ends</Sub>
        <div className="b-concepts">{[
          fig('a-l', 'A · Light', <Phone v="a" end label="A, Light, the end" />, NOTE_A),
          fig('b-l', 'B · Light', <Phone v="b" end label="B, Light, the end" />, NOTE_B),
        ]}</div>
        <Sub>Dark</Sub>
        <div className="b-concepts">{[
          fig('a-d', 'A · Dark', <Phone t="dark" v="a" end label="A, Dark, the end" />, NOTE_A),
          fig('b-d', 'B · Dark', <Phone t="dark" v="b" end label="B, Dark, the end" />, NOTE_B),
        ]}</div>
        <Sub>Your text size</Sub>
        <div className="b-concepts">{[
          fig('a-x', 'A · your text size', <Phone x={AX5} v="a" end label="A, largest text size, the end" />, NOTE_A),
          fig('b-x', 'B · your text size', <Phone x={AX5} v="b" end label="B, largest text size, the end" />, NOTE_B),
        ]}</div>
        <Sub>The whole screen grey</Sub>
        <div className="b-concepts">{[
          fig('a-g', 'A · grey', <Phone v="a" end grey label="A, greyscale, the end" />),
          fig('b-g', 'B · grey', <Phone v="b" end grey label="B, greyscale, the end" />),
        ]}</div>

        <Sub>{archived ? 'When it plays (decided: yes)' : 'When it plays (a separate question, after A or B)'}</Sub>
        <ul className="b-inv__notes">
          <li>Never over the draft room, an open sheet, or a trade or claim in progress. A crest earned there waits until you are next on Home, League or Profile, then plays once. Shown here with B; A waits the same way.</li>
        </ul>
        <Grid3>{[
          fig('t1', 'Held: in the draft room', <Phone label="The draft room: nothing plays" />, 'Nothing plays here; the crest waits.'),
          fig('t2', 'Held: a sheet is open', <Phone busy label="A sheet is open: nothing plays" />, 'Nothing plays over a sheet, a trade or a claim.'),
          fig('t3', 'Plays: back on Home', <Phone v="b" end label="Home: the crest sheet plays once" />, 'Next time you are on Home, League or Profile, it plays once.'),
        ]}</Grid3>
      </section>
    );
  }
  // Decided 2026-12-03: "B" (the crest sheet opens by itself); timing "yes" (waits, then opens once on Home/League/Profile).
  window.KSCrestEarned = () => null;
  window.KSCrestEarnedArchived = () => (
    <CallCrestEarned archived decidedNote={<><b>Decided:</b> “B”. A crest earned later is shown by the crest sheet opening by itself, the crest turning over in its place from the locked grey crest to the earned one; it closes like every sheet. A (its own moment) not picked. The words, the earned date and Wear are the same as a tapped crest; a tap skips the turn. <b>When it opens</b> (“yes”, the same day): never by itself over the draft room, an open sheet, or a trade or claim in progress; it waits until you are next on Home, League or Profile, then opens once. Opening right away was not picked.</>} />
  );
})();

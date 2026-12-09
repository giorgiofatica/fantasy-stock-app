// Stockpile key-screens board — "For your yes: swipe left to remove a claim" (2026-12-09). Partly MOVING.
// Giorgio, 12-09, on the claims redraw (PRODUCT_RULES via the Planner): the reorder grip only with two or more pending
// claims; and "if you like swipe towards the left, there's like a delete or a trash that will get rid of the claim", in
// place of the "Cancel" button. His direction, so this is one design for a yes, not an A/B. The look:
// - At rest: no Cancel. One claim: no grip. Two or more: the grip at the right, as today.
// - Swiped left: the row slides 88 pt and shows a red block with a trash mark and "Delete" (NEW word, his). A tap on it,
//   or a full swipe, removes the claim at once, as Cancel does today; the rows below close up and renumber.
// - Build (DL, under his 12-09 yes, "the trash icon needs to be centered and the whole operation needs to be formatted and
//   work cleanly"): the red block is always exactly as wide as the row has moved (it grows from the right edge, it is never a
//   fixed panel uncovered), full row height, its top and bottom meeting the row's dividers; the trash mark (22) and "Delete"
//   (12, semibold, capped 1.3x) are ONE group centred in the block both ways, at every width; the row's own content moves
//   with the finger, 1:1, and settles open at 88 pt or shut with the system spring; a full swipe past half the row deletes;
//   the rows below close up over 250 ms; one light haptic at the delete threshold. Gated on a recording at L and AX5.
// - The first time a claim is in the list, the row peeks once: it slides 64 pt, shows the trash mark, and springs back. No
//   words. Never again after that (kept on the phone, like the intro cards' Skip).
// - A claim past its fill time (locked) does not move when swiped, and has no grip, as it has no Cancel today.
// - VoiceOver: the row's actions are "Delete" (and "Move up" / "Move down" with two or more), the same way it reaches the
//   reorder today; nothing visible changes.
// Built with what the app has (react-native-gesture-handler's Swipeable / ReanimatedSwipeable). Review notes under phones.
(function () {
  const { Icon, ICON } = window.KSKit;
  const { Fit } = window.KSGN;
  const Th = ({ t, children }) => <div className={`dr dir-a${t === 'light' ? ' dir-a-light' : ''}`}>{children}</div>;
  const k = (x, cap) => Math.min(x, cap || x);
  const fs = (px, x, cap = 1.3, lh = 1.28) => ({ fontSize: Math.round(px * k(x, cap)), lineHeight: `${Math.round(px * lh * k(x, cap))}px` });
  const AX5 = 3.1;
  const STORE = 'M4.5 4h15l1.5 5H3z M3 9c0 1.5 1.1 2.5 2.5 2.5S8 10.5 8 9c0 1.5 1.1 2.5 2.5 2.5S13 10.5 13 9c0 1.5 1.1 2.5 2.5 2.5S18 10.5 18 9c0 1.5 1.1 2.5 2.5 2.5 M5 11.5V20h14v-8.5 M10 20v-5h4v5';
  const RIGHT = 'm9 6 6 6-6 6';
  const GRIP = 'M5 9h14M5 12h14M5 15h14';
  const TRASH = 'M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13M10 11v6M14 11v6';
  const NW = ({ children }) => <span style={{ whiteSpace: 'nowrap' }}>{children}</span>;
  const CLAIMS = [['WDFC', 'KO'], ['AMGN', 'DIS']];
  const CSS = `@keyframes cs-peek { 0%, 18% { transform: translateX(0); } 30% { transform: translateX(-64px); } 40% { transform: translateX(-64px); } 52%, 100% { transform: translateX(0); } } @keyframes cs-peek-w { 0%, 18% { width: 0; } 30% { width: 64px; } 40% { width: 64px; } 52%, 100% { width: 0; } }`;

  function Phone({ t = 'light', x = 1, grey, label, n = 1, swiped = -1, peek }) {
    const rowH = Math.round(68 * k(x, 1.3)) + (x > 1 ? 18 : 0);
    const row = (i) => {
      const [sym, sell] = CLAIMS[i];
      const open = swiped === i;
      return (
        <div key={sym} style={{ position: 'relative', overflow: 'hidden', borderBottom: '1px solid var(--c-border)' }}>
          {/* the action under the row */}
          <div style={{ position: 'absolute', top: 0, bottom: 0, right: 0, width: open ? 88 : 0, overflow: 'hidden', background: 'var(--c-loss-fill)', color: 'var(--c-on-you)', display: 'flex', alignItems: 'center', justifyContent: 'center', ...(peek ? { animation: 'cs-peek-w 3.2s cubic-bezier(.3,.7,.2,1) infinite' } : {}) }}>
            <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, flex: '0 0 auto' }}>
              <span style={{ display: 'block', width: 22, height: 22 }}><Icon d={TRASH} size={22} width={2} /></span>
              <b style={{ display: 'block', ...fs(12, x, 1.3, 1.2), fontWeight: 700, textAlign: 'center' }}>Delete</b>
            </span>
          </div>
          <div style={{ position: 'relative', minHeight: rowH, background: 'var(--c-bg)', display: 'flex', alignItems: 'center', gap: 10, padding: '12px 0', transform: open ? 'translateX(-88px)' : 'none', ...(peek ? { animation: 'cs-peek 3.2s cubic-bezier(.3,.7,.2,1) infinite' } : {}) }}>
            <b className="dr-num" style={{ ...fs(15, x), color: 'var(--c-text-2)', width: 16, textAlign: 'center', flex: '0 0 16px' }}>{i + 1}</b>
            <span style={{ width: 40, height: 40, flex: '0 0 40px', borderRadius: 20, background: 'var(--c-inset)', display: 'grid', placeItems: 'center', fontSize: 10.5, fontWeight: 800, color: 'var(--c-text)' }}>{sym}</span>
            <span style={{ flex: 1, minWidth: 0, display: 'grid', gap: 3 }}>
              <b style={{ ...fs(16, x), fontWeight: 800, color: 'var(--c-text)' }}>Buy {sym}</b>
              <span style={{ ...fs(13, x), color: 'var(--c-text-2)' }}>Selling {sell} · <NW>fills Mon 6:30 AM PT</NW></span>
            </span>
            {n > 1 ? <span style={{ color: 'var(--c-text-2)', display: 'grid', width: 32, placeItems: 'center', flex: '0 0 32px' }}><Icon d={GRIP} size={20} width={1.8} /></span> : null}
          </div>
        </div>
      );
    };
    return (
      <Th t={t}>
        <div className="ks-device" role="img" aria-label={label} style={{ filter: grey ? 'grayscale(1)' : 'none' }}>
          <div className="ks-os"><span>11:02</span><span className="ks-os__island" /><span className="ks-os__icons"><span className="ks-os__bars"><i /><i /><i /><i /></span><span className="ks-os__batt"><i /></span></span></div>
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
                  {l}{l === 'Claims' ? <span className="dr-num" style={{ minWidth: Math.round(18 * k(x, 1.3)), padding: '0 5px', borderRadius: 9, background: 'var(--c-text-2)', color: 'var(--c-bg)', ...fs(12, x), fontWeight: 800, textAlign: 'center' }}>{n}</span> : null}
                </span>
              ))}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '14px 14px', borderRadius: 14, background: 'var(--c-surface)', boxShadow: 'inset 0 0 0 1px var(--c-border-strong)' }}>
              <span style={{ flex: 1, minWidth: 0, ...fs(15, x), color: 'var(--c-text)' }}>You’re <b style={{ fontWeight: 800 }}>3rd</b> of 6 in the waiver order</span>
              <span style={{ color: 'var(--c-text-2)', display: 'grid' }}><Icon d={RIGHT} size={16} width={2.4} /></span>
            </div>
            <div>
              <span style={{ display: 'block', ...fs(12, x), fontWeight: 800, letterSpacing: 1, color: 'var(--c-text-2)', paddingBottom: 6 }}>PENDING</span>
              {Array.from({ length: n }, (_, i) => row(i))}
            </div>
          </div>
          <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 78, background: 'var(--c-bg)', borderTop: '1px solid var(--c-border)', display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', paddingTop: 8, zIndex: 3 }}>
            {[[ICON.home, 'Home'], [ICON.matchup, 'Matchup'], [ICON.league, 'League'], [ICON.portfolio, 'Portfolio'], [STORE, 'Stocks']].map(([d, l]) => <span key={l} style={{ display: 'grid', justifyItems: 'center', gap: 2, color: l === 'Stocks' ? 'var(--c-accent)' : 'var(--c-text-2)', fontSize: 10, fontWeight: 600 }}><Icon d={d} size={22} width={2} />{l}</span>)}
          </div>
          <span className="ks-home-ind" style={{ zIndex: 6 }} />
        </div>
      </Th>
    );
  }

  const fig = (key, cap, node, note) => (
    <figure key={key} className="b-fig b-fig--inv" style={{ margin: 0 }}><Fit>{node}</Fit><figcaption><b>{cap}</b>{note ? <span className="b-annot">Review note: {note}</span> : null}</figcaption></figure>
  );
  const Sub = ({ children }) => <h3 className="b-sub">{children}</h3>;

  function CallClaimsSwipe({ archived = false, decidedNote }) {
    return (
      <section className="b-sec" id="call-claims-swipe" aria-labelledby="call-claims-swipe-h">
        <style dangerouslySetInnerHTML={{ __html: CSS }} />
        <header className="b-sec__head">
          <span className="b-sec__n b-sec__n--code">Claims</span>
          <div>
            <h2 id="call-claims-swipe-h">{archived ? 'Decided: swipe left to remove a claim' : 'For your yes: swipe left to remove a claim'}</h2>
            <p className="b-job">Stocks › Claims, as you asked: no Cancel button, swipe the claim left instead. The drag lines only when there are two or more.</p>
          </div>
        </header>
        <ul className="b-inv__notes">
          <li><b>Swipe left:</b> a red Delete with a trash mark. Tap it, or swipe all the way, and the claim is gone, as Cancel does today.</li>
          <li><b>So people find it:</b> the first time a claim is in the list, the row slides a little and springs back, once. No words.</li>
          <li><b>Once claims start filling,</b> a claim can’t be swiped, as it can’t be cancelled today.</li>
          <li><b>New word:</b> “Delete”.</li>
          <li>{archived ? decidedNote : <><b>Answer with:</b> yes, or what to change.</>}</li>
        </ul>
        <Sub>Light</Sub>
        <div className="b-concepts">{[
          fig('one', 'One claim', <Phone n={1} label="One pending claim, no Cancel, no drag lines" />, 'No Cancel, and no drag lines with only one.'),
          fig('one-s', 'One claim · swiped left', <Phone n={1} swiped={0} label="One pending claim swiped left, red Delete with a trash mark" />),
        ]}</div>
        <div className="b-concepts">{[
          fig('two', 'Two claims', <Phone n={2} label="Two pending claims with drag lines" />, 'The drag lines come back with two or more.'),
          fig('two-s', 'Two claims · the first swiped', <Phone n={2} swiped={0} label="Two pending claims, the first swiped left" />),
        ]}</div>
        <Sub>Moving · the first time only</Sub>
        <div className="b-concepts">{[
          fig('peek', 'The row peeks once', <Phone n={1} peek label="The first time: the row slides a little to show the red, then back" />, 'Plays on a loop here; on the phone it happens once.'),
          fig('peek-x', 'The row peeks once · your text size', <Phone n={1} x={AX5} peek label="The peek, largest text size" />),
        ]}</div>
        <Sub>Your text size</Sub>
        <div className="b-concepts">{[
          fig('one-x', 'One claim · swiped left · your text size', <Phone n={1} x={AX5} swiped={0} label="One claim swiped, largest text size" />),
          fig('two-x', 'Two claims · the first swiped · your text size', <Phone n={2} x={AX5} swiped={0} label="Two claims, the first swiped, largest text size" />),
        ]}</div>
        <Sub>Dark and grey</Sub>
        <div className="b-concepts">{[
          fig('two-d', 'Two claims · swiped · Dark', <Phone t="dark" n={2} swiped={0} label="Two claims swiped, Dark" />),
          fig('two-g', 'Two claims · swiped · grey', <Phone grey n={2} swiped={0} label="Two claims swiped, greyscale" />),
        ]}</div>
      </section>
    );
  }
  window.KSClaimsSwipe = () => null;
  window.KSClaimsSwipeArchived = () => <CallClaimsSwipe archived decidedNote={<><b>Decided (2026-12-09), for build 18:</b> “yes, put it in build 18. but the swipe should be more clean, i know that is a mockup bu the trash icon needs to be centered and the whole operation needs to be formatted and work cleanly”. Drawn again with the mark and word as one centred group in a block as wide as the swipe. Recorded in PRODUCT_RULES by the Planner.</>} />;
})();

// Stockpile key-screens board — "Your call: the three intro cards, two directions" (2026-12-09). MOVING.
// The Planner's brief (12-09): Giorgio rejected the look of the cold-install cards on seeing card 3 ("so bland and so bad
// and so bleh"). Still standing: three cards, cold install only, Skip remembered, "How it works" in Profile, the three
// titles (sampleData.ts), the "Next" button on every card (#call-one-get-started, A). His bar: Apple / Stripe / Linear for
// craft, Robinhood / Sleeper for the game feel; no stacked grey text; judged in motion; whole with Reduce Motion; greyscale.
//
// The diagnosis (why today's cards are bland): each scene is a shrunken copy of an app screen (six ticker tiles, a
// scoreboard) inside a pale box inside the screen. At card size that is a spreadsheet: many small rectangles of equal
// weight, small type, nothing to look at first, and nothing happens. A box in a screen also halves the stage.
//
// A · Stage: one big object per card, full bleed, and one move each (stock cards dealt like a hand; you and a friend meet;
//     your number lands and the win pops). Sleeper's feel.
// B · One line: one chart line runs through all three cards across a striped pitch. Turning the page moves along the
//     same scene: card 1 it draws, card 2 it splits into you and a friend, card 3 both race to the chequered line at
//     Friday's close and yours wins. Robinhood's object, drawn with Stripe/Linear restraint.
// Both: the titles as today; NEW marks only: a "W" badge (both) and "VS" (A). Tickers/initials are sample data; build with what the app has (Reanimated + react-native-svg, both in
// package.json), no new library. The board turns the pages itself every 4 s; on the phone it is Next or a swipe, and
// every card's button is live from the first frame (nothing waits on the motion).
//
// ── BUILD (B picked, build 18, 2026-12-09: "B, put it in build 18"). This header rules where the plan note differs. ──
// - Scene: full bleed under Skip, no box. Scene space 393 x 470 pt; at large text sizes the scene scales down (330 pt tall at AX5)
//   and the title gets the room. The pitch is three screens wide (stripes + hash marks, the tokens drawn here); it PANS one
//   screen per card, and the pan follows the pager: a swipe drags it with the finger, Next runs it over 0.75 s on
//   cubic-bezier(.3,.7,.2,1). Never a timer on the phone.
// - The lines: YOU (var(--c-you), a soft blurred glow under it) and FRIEND (var(--c-opp)), the paths YOU/FRIEND below. After a
//   card lands, each line draws on to its share for that card over 1.9 s: YOU 30% / 64% / 100%, FRIEND 0% / 40% / 100%
//   (FRIEND leaves YOUR line at x 460, which YOU reaches during card 2, between its 30% and 64% stops: the split happens on card 2, as drawn). A head rides each line's tip: card 1 an "NVDA" chip that turns into
//   your initials disc on card 2; the friend's disc appears on card 2. Head positions come from a precomputed table of
//   points along each path (no runtime path measuring, no new library: Reanimated + react-native-svg animatedProps).
// - CORRECTION (DL gate, 2026-12-09, from the first build's recording; rules over the timers above and over the board's own
//   animation): panning one full screen per card carries YOUR head off the left at every page turn, so card 2 opened on an
//   empty pitch with the friend's disc alone at the split, before your line reached it. The idea of B is ONE line the camera
//   follows. So the scene is a function of one number, the pager position s (0 = card 1, 1 = card 2, 2 = card 3):
//   YOU's drawn share d(s) runs 30% -> 64% -> 100% (linear between cards on path length); the camera keeps YOUR head at the
//   screen x it has at the end of card 1 (camera(s) = headX(d(s)) - headX(30%), which lands near 2 screens at s = 2);
//   FRIEND stays hidden until YOUR head passes the split (x 460), then its disc scales in AT the split and its line peels
//   away behind it, reaching 40% at s = 1 and 100% at s = 2. A swipe scrubs s with the finger; Next runs s to the next
//   card over 0.75 s; going back runs it back (so a card always shows its finished frame). Only card 1's first arrival
//   draws on a timer (0 -> 30%, 1.9 s). The finish (ring, W, dim) plays when s lands on 2 and clears if it leaves.
// - Card 3: both reach the chequered line at Friday's close (x 1104). Your head gets a ring burst (1 s, to 2.6x, fading)
//   and the "W" badge pops (0.5 s, overshoot to 1.15x); the friend dims to 40% over 0.5 s on a solid disc so no line shows
//   through it. "W" is the one new mark; "VS" is not used.
// - Titles: the three as today, a 0.45 s fade + 44 pt slide in with the page. Dots and Next as today; Next and Skip are
//   live from the first frame, nothing waits on the motion. Going back shows that card's finished frame (no replay).
// - Reduce Motion: no pan, no drawing, no pop: each card is its finished frame (stills 11-13), cross-faded.
// - Gate: a recording at L and AX5, Light and Dark, and once with Reduce Motion.
(function () {
  const { Fit } = window.KSGN;
  const Th = ({ t, children }) => <div className={`dr dir-a${t === 'light' ? ' dir-a-light' : ''}`}>{children}</div>;
  const k = (x, cap) => Math.min(x, cap || x);
  const AX5 = 3.1;
  const TITLES = ['Fantasy football, but with stocks.', 'Draft real stocks. Face one friend each week.', "Best performance by Friday's close wins."];
  const C = 12; // the loop: three cards of 4 s
  const p = (s) => `${((s / C) * 100).toFixed(2)}%`;
  const EASE = 'cubic-bezier(.3,.7,.2,1)';
  const W = 393, H = 470; // the scene's own coordinates

  // ── B's geometry: one wide pitch, three screens wide. ──
  const YOU = 'M 0 318 C 40 306, 70 334, 110 304 S 170 262, 214 280 S 290 226, 340 214 S 410 196, 460 204 S 560 156, 620 168 S 690 138, 730 146 S 830 112, 910 118 S 1030 82, 1104 88';
  const FRIEND = 'M 460 204 C 520 228, 566 252, 620 244 S 692 272, 730 262 S 830 300, 910 288 S 1030 312, 1104 302';
  const YOU_D = [30, 64, 100]; // % of the line drawn at the end of each card
  const FRIEND_D = [0, 40, 100];

  const CSS = `
  ${[0, 1, 2].map((i) => {
    const s = 4 * i;
    return `@keyframes ic-card${i} { 0%${s ? `, ${p(s)}` : ''} { opacity: 0; transform: translateX(44px); } ${p(s + 0.45)}, ${p(s + 3.65)} { opacity: 1; transform: none; } ${p(s + 4)}${i === 2 ? '' : ', 100%'} { opacity: 0; transform: translateX(-44px); } ${i === 2 ? '' : ''}}
  @keyframes ic-dot${i} { 0%${s ? `, ${p(s)}` : ''} { width: 6px; } ${p(s + 0.3)}, ${p(s + 3.8)} { width: 22px; } ${p(s + 4.1)}${i === 2 ? '' : ', 100%'} { width: 6px; } }`;
  }).join('\n')}
  /* A · card 1: three stock cards dealt into a fan */
  ${[-1, 0, 1].map((d, j) => `@keyframes ica-deal${j} { 0%, ${p(0.35 + j * 0.18)} { opacity: 0; transform: translate(${-d * 40}px, 260px) rotate(${d * 40}deg); } ${p(1.15 + j * 0.18)} { opacity: 1; transform: translate(${d * 106}px, -6px) rotate(${d * 12}deg); } ${p(1.45 + j * 0.18)}, 100% { opacity: 1; transform: translate(${d * 100}px, 0) rotate(${d * 9}deg); } }`).join('\n')}
  @keyframes ica-spark { 0%, ${p(1.5)} { stroke-dashoffset: 100; } ${p(2.4)}, 100% { stroke-dashoffset: 0; } }
  /* A · card 2: you and a friend meet, VS lands */
  @keyframes ica-you { 0%, ${p(4.35)} { opacity: 0; transform: translateX(-180px); } ${p(5.05)} { opacity: 1; transform: translateX(8px); } ${p(5.3)}, 100% { opacity: 1; transform: none; } }
  @keyframes ica-opp { 0%, ${p(4.5)} { opacity: 0; transform: translateX(180px); } ${p(5.2)} { opacity: 1; transform: translateX(-8px); } ${p(5.45)}, 100% { opacity: 1; transform: none; } }
  @keyframes ica-vs { 0%, ${p(5.4)} { opacity: 0; transform: scale(2.4); } ${p(5.7)} { opacity: 1; transform: scale(.9); } ${p(5.9)}, 100% { opacity: 1; transform: none; } }
  @keyframes ica-fans { 0%, ${p(5.6)} { opacity: 0; transform: translateY(18px); } ${p(6.2)}, 100% { opacity: 1; transform: none; } }
  /* A · card 3: your number rolls up and lands, the win pops */
  @keyframes ica-reel { 0%, ${p(8.5)} { transform: translateY(0); } ${p(9.9)}, 100% { transform: translateY(-80%); } }
  @keyframes ica-ring { 0%, ${p(9.9)} { opacity: 0; transform: scale(1); } ${p(10)} { opacity: .55; transform: scale(1); } ${p(11)}, 100% { opacity: 0; transform: scale(2.3); } }
  @keyframes ica-w { 0%, ${p(9.95)} { opacity: 0; transform: scale(.3); } ${p(10.25)} { opacity: 1; transform: scale(1.15); } ${p(10.45)}, 100% { opacity: 1; transform: none; } }
  @keyframes ica-dim { 0%, ${p(9.9)} { opacity: 1; } ${p(10.4)}, 100% { opacity: .35; } }
  /* B · the pitch pans one screen per card; the lines draw; the heads ride them */
  @keyframes icb-pan { 0%, ${p(3.6)} { transform: translateX(0); } ${p(4.35)}, ${p(7.6)} { transform: translateX(-${W}px); } ${p(8.35)}, 100% { transform: translateX(-${2 * W}px); } }
  @keyframes icb-fade { 0% { opacity: 0; } ${p(0.3)}, ${p(11.7)} { opacity: 1; } 100% { opacity: 0; } }
  @keyframes icb-you { 0%, ${p(0.4)} { stroke-dashoffset: 100; } ${p(2.3)}, ${p(4.4)} { stroke-dashoffset: ${100 - YOU_D[0]}; } ${p(6.3)}, ${p(8.4)} { stroke-dashoffset: ${100 - YOU_D[1]}; } ${p(10.3)}, 100% { stroke-dashoffset: 0; } }
  @keyframes icb-friend { 0%, ${p(4.4)} { stroke-dashoffset: 100; } ${p(6.3)}, ${p(8.4)} { stroke-dashoffset: ${100 - FRIEND_D[1]}; } ${p(10.3)}, 100% { stroke-dashoffset: 0; } }
  @keyframes icb-youhead { 0%, ${p(0.4)} { offset-distance: 0%; } ${p(2.3)}, ${p(4.4)} { offset-distance: ${YOU_D[0]}%; } ${p(6.3)}, ${p(8.4)} { offset-distance: ${YOU_D[1]}%; } ${p(10.3)}, 100% { offset-distance: 100%; } }
  @keyframes icb-friendhead { 0%, ${p(4.4)} { offset-distance: 0%; opacity: 0; } ${p(4.6)} { opacity: 1; } ${p(6.3)}, ${p(8.4)} { offset-distance: ${FRIEND_D[1]}%; opacity: 1; } ${p(10.3)}, 100% { offset-distance: 100%; opacity: 1; } }
  @keyframes icb-chip { 0%, ${p(0.5)} { opacity: 0; transform: scale(.6); } ${p(0.8)}, ${p(4.2)} { opacity: 1; transform: none; } ${p(4.5)}, 100% { opacity: 0; transform: scale(.6); } }
  @keyframes icb-disc { 0%, ${p(4.2)} { opacity: 0; transform: scale(.6); } ${p(4.55)}, 100% { opacity: 1; transform: none; } }
  @keyframes icb-ring { 0%, ${p(10.25)} { opacity: 0; transform: scale(1); } ${p(10.35)} { opacity: .55; transform: scale(1); } ${p(11.3)}, 100% { opacity: 0; transform: scale(2.6); } }
  @keyframes icb-w { 0%, ${p(10.3)} { opacity: 0; transform: scale(.3); } ${p(10.6)} { opacity: 1; transform: scale(1.15); } ${p(10.8)}, 100% { opacity: 1; transform: none; } }
  @keyframes icb-dim { 0%, ${p(10.3)} { opacity: 1; } ${p(10.8)}, 100% { opacity: .4; } }
  `;
  // still: null = moving; 0..2 = that card's last frame (Reduce Motion).
  const mv = (still, name, end, ease = EASE) => (still == null ? { animation: `${name} ${C}s ${ease} infinite both` } : end);

  // ── Shared chrome: Skip, the title, dots, Next. ──
  function Shell({ t, x, grey, label, still, scene }) {
    const sceneH = x > 1 ? 330 : H;
    return (
      <Th t={t}>
        <div className="ks-device" role="img" aria-label={label} style={{ filter: grey ? 'grayscale(1)' : 'none' }}>
          <div className="ks-os" style={{ position: 'relative', zIndex: 4 }}><span>9:41</span><span className="ks-os__island" /><span className="ks-os__icons"><span className="ks-os__bars"><i /><i /><i /><i /></span><span className="ks-os__batt"><i /></span></span></div>
          <span style={{ position: 'absolute', top: 58, right: 20, zIndex: 4, fontSize: Math.round(15 * k(x, 1.6)), fontWeight: 600, color: 'var(--c-text-2)' }}>Skip</span>
          <div style={{ position: 'absolute', top: 96, left: 0, right: 0, height: sceneH, overflow: 'hidden' }}>
            <div style={{ position: 'absolute', left: '50%', top: 0, width: W, height: H, transform: `translateX(-50%) scale(${sceneH / H})`, transformOrigin: 'top center' }}>{scene}</div>
          </div>
          <div style={{ position: 'absolute', top: 96 + sceneH + 22, left: 20, right: 20 }}>
            {[0, 1, 2].map((i) => (
              <span key={i} style={{ position: 'absolute', inset: 0, fontSize: Math.round(32 * k(x, 1.6)), lineHeight: `${Math.round(36 * k(x, 1.6))}px`, fontWeight: 800, letterSpacing: -0.5, color: 'var(--c-text)', ...(still == null ? mv(null, `ic-card${i}`) : { opacity: still === i ? 1 : 0 }) }}>{TITLES[i]}</span>
            ))}
          </div>
          <div style={{ position: 'absolute', left: 20, right: 20, bottom: 34, display: 'grid', gap: 14 }}>
            <span style={{ display: 'flex', gap: 5 }}>{[0, 1, 2].map((i) => <i key={i} style={{ height: 6, borderRadius: 3, width: still === i ? 22 : 6, background: 'var(--c-text)', opacity: 0.85, ...(still == null ? { animation: `ic-dot${i} ${C}s ${EASE} infinite both` } : {}) }} />)}</span>
            <span className="dr-btn" style={{ width: '100%', height: 'auto', minHeight: 52, padding: '13px 16px', fontSize: Math.round(17 * k(x, 1.6)), fontWeight: 700 }}>Next</span>
          </div>
          <span className="ks-home-ind" style={{ zIndex: 6 }} />
        </div>
      </Th>
    );
  }

  // ── A · Stage ──
  const Disc = ({ you, size, children }) => (
    <span style={{ width: size, height: size, borderRadius: '50%', display: 'grid', placeItems: 'center', fontSize: Math.round(size * 0.34), fontWeight: 800, background: you ? 'var(--c-you)' : 'var(--c-surface)', color: you ? 'var(--c-on-you)' : 'var(--c-text)', boxShadow: you ? '0 10px 30px -8px var(--c-you)' : 'inset 0 0 0 4px var(--c-opp)' }}>{children}</span>
  );
  function StockCard({ sym, band, spark, still }) {
    return (
      <div style={{ width: 116, height: 164, borderRadius: 18, background: 'var(--c-surface)', boxShadow: '0 18px 40px -16px rgba(0,0,0,.35), inset 0 0 0 1px var(--c-border)', overflow: 'hidden', display: 'grid', gridTemplateRows: '26px 1fr' }}>
        <span style={{ background: band }} />
        <span style={{ display: 'grid', alignContent: 'center', justifyItems: 'center', gap: 14 }}>
          <b style={{ fontSize: 27, fontWeight: 800, letterSpacing: 0.3, color: 'var(--c-text)' }}>{sym}</b>
          <svg width="84" height="30" viewBox="0 0 84 30" aria-hidden="true"><path d={spark} pathLength="100" fill="none" stroke="var(--c-gain)" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" style={{ strokeDasharray: 100, ...mv(still, 'ica-spark', { strokeDashoffset: 0 }) }} /></svg>
        </span>
      </div>
    );
  }
  function SceneA({ still }) {
    const layer = (i) => ({ position: 'absolute', inset: 0, ...(still == null ? mv(null, `ic-card${i}`) : { opacity: still === i ? 1 : 0 }) });
    const deal = [
      ['AAPL', 'var(--c-accent)', 'M2 22 L18 18 L30 24 L46 12 L60 16 L82 6'],
      ['NVDA', 'var(--c-you)', 'M2 26 L16 20 L30 22 L44 10 L62 12 L82 3'],
      ['TSLA', 'var(--c-gain)', 'M2 18 L18 24 L32 14 L50 18 L64 8 L82 10'],
    ];
    const fanEnd = (j) => ({ opacity: 1, transform: `translate(${(j - 1) * 100}px, 0) rotate(${(j - 1) * 9}deg)` });
    return (
      <div style={{ position: 'absolute', inset: 0, background: 'radial-gradient(60% 55% at 50% 46%, var(--c-accent-tint), transparent 72%)' }}>
        <span style={{ position: 'absolute', left: 60, right: 60, bottom: 52, height: 26, borderRadius: '50%', background: 'radial-gradient(closest-side, rgba(0,0,0,.16), transparent)' }} />
        {/* card 1 */}
        <div style={layer(0)}>
          {[0, 2, 1].map((j) => (
            <div key={j} style={{ position: 'absolute', left: W / 2 - 58, top: 138, zIndex: j === 1 ? 2 : 1, ...mv(still, `ica-deal${j}`, fanEnd(j)) }}>
              <StockCard sym={deal[j][0]} band={deal[j][1]} spark={deal[j][2]} still={still} />
            </div>
          ))}
        </div>
        {/* card 2 */}
        <div style={layer(1)}>
          <div style={{ position: 'absolute', left: 36, top: 150, ...mv(still, 'ica-you', { opacity: 1 }) }}><Disc you size={124}>RB</Disc></div>
          <div style={{ position: 'absolute', right: 36, top: 150, ...mv(still, 'ica-opp', { opacity: 1 }) }}><Disc size={124}>GB</Disc></div>
          <b style={{ position: 'absolute', left: 0, right: 0, top: 190, textAlign: 'center', fontSize: 40, fontWeight: 900, letterSpacing: 1, color: 'var(--c-accent)', ...mv(still, 'ica-vs', { opacity: 1 }) }}>VS</b>
          <div style={{ position: 'absolute', left: 0, right: 0, top: 298, display: 'flex', justifyContent: 'space-between', padding: '0 48px', ...mv(still, 'ica-fans', { opacity: 1 }) }}>
            {[['var(--c-you)', 'var(--c-accent)', 'var(--c-gain)'], ['var(--c-opp)', 'var(--c-loss)', 'var(--c-zero)']].map((cols, s) => (
              <span key={s} style={{ position: 'relative', width: 100, height: 70 }}>
                {cols.map((c, j) => <i key={j} style={{ position: 'absolute', left: 28 + (j - 1) * 22, top: Math.abs(j - 1) * 4, width: 44, height: 60, borderRadius: 9, background: 'var(--c-surface)', boxShadow: `inset 0 12px 0 ${c}, inset 0 0 0 1px var(--c-border), 0 8px 18px -10px rgba(0,0,0,.4)`, transform: `rotate(${(j - 1) * 10}deg)` }} />)}
              </span>
            ))}
          </div>
        </div>
        {/* card 3 */}
        <div style={layer(2)}>
          <div style={{ position: 'absolute', right: 40, top: 112, ...mv(still, 'ica-dim', { opacity: 0.35 }) }}><Disc size={64}>GB</Disc></div>
          <div style={{ position: 'absolute', left: W / 2 - 58, top: 90 }}>
            <span style={{ position: 'absolute', inset: 0, borderRadius: '50%', boxShadow: '0 0 0 6px var(--c-gain)', ...mv(still, 'ica-ring', { opacity: 0 }) }} />
            <Disc you size={116}>RB</Disc>
            <span style={{ position: 'absolute', right: -14, bottom: -6, width: 50, height: 50, borderRadius: 25, background: 'var(--c-gain)', color: 'var(--c-bg)', display: 'grid', placeItems: 'center', fontSize: 26, fontWeight: 900, boxShadow: '0 0 0 4px var(--c-bg)', ...mv(still, 'ica-w', { opacity: 1 }) }}>W</span>
          </div>
          <div style={{ position: 'absolute', left: 0, right: 0, top: 256, height: 64, overflow: 'hidden', textAlign: 'center' }}>
            <div style={still == null ? mv(null, 'ica-reel') : { transform: 'translateY(-80%)' }}>
              {['+$0.00', '+$84.12', '+$171.40', '+$262.05', '+$351.77'].map((v) => <b key={v} className="dr-num" style={{ display: 'block', height: 64, lineHeight: '64px', fontSize: 54, fontWeight: 800, letterSpacing: -1, color: 'var(--c-gain)' }}>{v}</b>)}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ── B · One line ──
  function Head({ path, name, still, end, children, z = 3 }) {
    return <div style={{ position: 'absolute', left: 0, top: 0, offsetPath: `path('${path}')`, offsetRotate: '0deg', zIndex: z, ...(still == null ? { animation: `${name} ${C}s ${EASE} infinite both` } : { offsetDistance: `${end}%`, opacity: end === 0 && name === 'icb-friendhead' ? 0 : 1 }) }}>{children}</div>;
  }
  function SceneB({ still }) {
    const bands = Array.from({ length: 15 }, (_, i) => i);
    const dot = (you, label, extra) => (
      <span style={{ position: 'absolute', left: you ? -24 : -18, top: you ? -24 : -18, width: you ? 48 : 36, height: you ? 48 : 36, borderRadius: '50%', display: 'grid', placeItems: 'center', fontSize: you ? 16 : 13, fontWeight: 800, background: you ? 'var(--c-you)' : 'var(--c-surface)', color: you ? 'var(--c-on-you)' : 'var(--c-text)', boxShadow: you ? '0 0 0 4px var(--c-bg), 0 8px 22px -6px var(--c-you)' : '0 0 0 4px var(--c-bg), inset 0 0 0 3px var(--c-opp)', ...extra }}>{label}</span>
    );
    return (
      <div style={{ position: 'absolute', inset: 0, ...mv(still, 'icb-fade', { opacity: 1 }) }}>
        <div style={{ position: 'absolute', left: 0, top: 0, width: 3 * W, height: H, ...(still == null ? mv(null, 'icb-pan', null, 'cubic-bezier(.65,0,.35,1)') : { transform: `translateX(-${still * W}px)` }) }}>
          {/* the pitch: mown stripes */}
          {bands.map((i) => <span key={i} style={{ position: 'absolute', top: 28, bottom: 28, left: i * (3 * W / 15), width: 3 * W / 15, background: i % 2 ? 'var(--c-inset)' : 'transparent', opacity: 0.7, borderLeft: '1px solid var(--c-border)' }} />)}
          {bands.map((i) => [0, 1].map((e) => <span key={`${i}-${e}`} style={{ position: 'absolute', left: i * (3 * W / 15) - 1, top: e ? undefined : 28, bottom: e ? 28 : undefined, width: 3, height: 12, background: 'var(--c-border-strong)' }} />))}
          {/* the chequered line at Friday's close */}
          <span style={{ position: 'absolute', left: 1104 - 8, top: 28, bottom: 28, width: 16, backgroundImage: 'conic-gradient(var(--c-text) 25%, transparent 0 50%, var(--c-text) 0 75%, transparent 0)', backgroundSize: '16px 16px', opacity: 0.85 }} />
          <svg width={3 * W} height={H} viewBox={`0 0 ${3 * W} ${H}`} style={{ position: 'absolute', inset: 0 }} aria-hidden="true">
            <path d={FRIEND} pathLength="100" fill="none" stroke="var(--c-opp)" strokeWidth="4" strokeLinecap="round" strokeDasharray="100" style={{ ...mv(still, 'icb-friend', { strokeDashoffset: 100 - FRIEND_D[still ?? 0] }), ...(still == null ? {} : {}) }} />
            <path d={YOU} pathLength="100" fill="none" stroke="var(--c-you)" strokeWidth="18" strokeLinecap="round" strokeDasharray="100" opacity="0.18" style={{ filter: 'blur(6px)', ...mv(still, 'icb-you', { strokeDashoffset: 100 - YOU_D[still ?? 0] }) }} />
            <path d={YOU} pathLength="100" fill="none" stroke="var(--c-you)" strokeWidth="6" strokeLinecap="round" strokeDasharray="100" style={mv(still, 'icb-you', { strokeDashoffset: 100 - YOU_D[still ?? 0] })} />
          </svg>
          <Head path={FRIEND} name="icb-friendhead" still={still} end={FRIEND_D[still ?? 0]} z={2}>
            <span style={{ position: 'absolute', left: -18, top: -18, width: 36, height: 36, borderRadius: '50%', background: 'var(--c-bg)' }} />
            <span style={{ position: 'relative', display: 'block', ...mv(still, 'icb-dim', { opacity: still === 2 ? 0.4 : 1 }) }}>{dot(false, 'GB')}</span>
          </Head>
          <Head path={YOU} name="icb-youhead" still={still} end={YOU_D[still ?? 0]}>
            <span style={{ position: 'absolute', left: -24, top: -24, width: 48, height: 48, borderRadius: '50%', boxShadow: '0 0 0 6px var(--c-gain)', ...mv(still, 'icb-ring', { opacity: 0 }) }} />
            {/* card 1: the stock is the player */}
            <span style={{ position: 'absolute', left: -38, top: -19, height: 38, padding: '0 14px', borderRadius: 19, display: 'grid', placeItems: 'center', background: 'var(--c-you)', color: 'var(--c-on-you)', fontSize: 16, fontWeight: 800, letterSpacing: 0.3, boxShadow: '0 0 0 4px var(--c-bg), 0 8px 22px -6px var(--c-you)', ...mv(still, 'icb-chip', { opacity: still === 0 ? 1 : 0 }) }}>NVDA</span>
            {dot(true, 'RB', mv(still, 'icb-disc', { opacity: still === 0 ? 0 : 1 }))}
            <span style={{ position: 'absolute', left: 10, top: -44, width: 34, height: 34, borderRadius: 17, background: 'var(--c-gain)', color: 'var(--c-bg)', display: 'grid', placeItems: 'center', fontSize: 18, fontWeight: 900, boxShadow: '0 0 0 3px var(--c-bg)', ...mv(still, 'icb-w', { opacity: still === 2 ? 1 : 0 }) }}>W</span>
          </Head>
        </div>
      </div>
    );
  }

  const Phone = ({ v, t = 'light', x = 1, grey, still = null, label }) => (
    <Shell t={t} x={x} grey={grey} still={still} label={label} scene={v === 'a' ? <SceneA still={still} /> : <SceneB still={still} />} />
  );
  const fig = (key, cap, node, note) => (
    <figure key={key} className="b-fig b-fig--inv" style={{ margin: 0 }}><Fit>{node}</Fit><figcaption><b>{cap}</b>{note ? <span className="b-annot">Review note: {note}</span> : null}</figcaption></figure>
  );
  const Sub = ({ children }) => <h3 className="b-sub">{children}</h3>;
  const pair = (key, props, name) => (
    <div className="b-concepts">{[
      fig(`a-${key}`, `A · Stage · ${name}`, <Phone v="a" {...props} label={`A, Stage, ${name}`} />),
      fig(`b-${key}`, `B · One line · ${name}`, <Phone v="b" {...props} label={`B, One line, ${name}`} />),
    ]}</div>
  );

  function CallIntroCards({ archived = false, decidedNote }) {
    return (
      <section className="b-sec" id="call-intro-cards" aria-labelledby="call-intro-cards-h">
        <style dangerouslySetInnerHTML={{ __html: CSS }} />
        <header className="b-sec__head">
          <span className="b-sec__n b-sec__n--code">Onboarding</span>
          <div>
            <h2 id="call-intro-cards-h">{archived ? 'Decided: the three intro cards' : 'Your call: the three intro cards, two directions'}</h2>
            <p className="b-job">A new install, before signing up. The phones play all three cards on a loop.</p>
          </div>
        </header>
        <ul className="b-inv__notes">
          <li><b>Why today’s cards are bland:</b> each picture is a shrunken app screen in a pale box. At that size it reads as a spreadsheet: lots of small boxes, nothing to look at first, and nothing happens.</li>
          <li><b>A · Stage:</b> one big thing per card, and one move. Stocks dealt like a hand; you and a friend face off; your number lands and you win.</li>
          <li><b>B · One line:</b> one chart line runs through all three cards across a striped pitch. It draws, splits into you and a friend, and races to the chequered line at Friday’s close.</li>
          <li><b>The same in both:</b> the three titles as today, and “Next”. You can tap Next or swipe at any moment; nothing waits for the motion.</li>
          <li><b>New:</b> a “W” badge on the winner in both; “VS” between the two players in A. Tickers and initials are sample data.</li>
          <li><b>The Design Lead recommends B.</b> Turning the page moves along one scene, so the cards feel like one story, and the line is the thing the game is about.</li>
          <li><b>Build:</b> both can be built with what the app has today. Neither needs a new library.</li>
          <li>{archived ? decidedNote : <><b>Answer with:</b> A or B.</>}</li>
        </ul>
        <Sub>Moving · Light</Sub>
        {pair('l', {}, 'Light')}
        <Sub>Moving · your text size</Sub>
        {pair('x', { x: AX5 }, 'your text size')}
        <Sub>Moving · Dark</Sub>
        {pair('d', { t: 'dark' }, 'Dark')}
        <Sub>Moving · the whole screen grey</Sub>
        {pair('g', { grey: true }, 'grey')}
        <Sub>With Reduce Motion: each card as it rests</Sub>
        <div className="b-concepts b-concepts--three">{[0, 1, 2].map((i) => fig(`a-r${i}`, `A · card ${i + 1}`, <Phone v="a" still={i} label={`A, card ${i + 1}, still`} />))}</div>
        <div className="b-concepts b-concepts--three">{[0, 1, 2].map((i) => fig(`b-r${i}`, `B · card ${i + 1}`, <Phone v="b" still={i} label={`B, card ${i + 1}, still`} />))}</div>
      </section>
    );
  }
  window.KSIntroCards = () => null;
  window.KSIntroCardsArchived = () => <CallIntroCards archived decidedNote={<><b>Decided (2026-12-09), for build 18:</b> “B, put it in build 18”: One line. A (Stage) not picked. “W” is the one new mark; “VS” is not used. Build notes in this board’s file header. Recorded in PRODUCT_RULES by the Planner.</>} />;
})();

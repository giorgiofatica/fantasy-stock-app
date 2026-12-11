// Stockpile key-screens board — the "i" pop-ups in the fixed square card (2026-12-10). Giorgio said "yes" to the Planner:
// the "i" pop-ups of Create league and League settings take the same 370 x 370 card as the walkthroughs (#call-walkthrough-fill,
// "yes, ok to drop the headings"). Today each "i" pop-up has two pages (2026-11-11, "The 'i' popup has two pages"): page 1 the
// name and the line, page 2 the name and the picture. In a fixed square, page 1 is a line alone, which is the white space he
// rejected ("there shouldnt be weird white space ... cant happen"). So there is a real choice:
//   A = ONE page: the name, the line, then the picture filling the rest, as the walkthrough pages do. No dots. (Changes his
//       11-11 "two pages" rule, so it is asked.)
//   B = TWO pages kept: page 1's line set large (24 pt) to fill the card; page 2's picture fills the card.
// The lines are his, approved 2026-11-11, word for word (lib/game/infoPopups.ts). The pictures are the 11-11 board's
// (info-i.jsx), redrawn larger to fill; their labels are unchanged except where listed under a phone.
// Review notes sit under the phones.
// ── BUILD (A picked 2026-12-10: "A, i hate the fact that B is just all words"). This header rules where the 11-11 notes differ. ──
// - Replaces "The 'i' popup has two pages" and "just the dots" (2026-11-11): ONE page, no dots, nothing to swipe.
// - The card: the walkthroughs' (#call-walkthrough-fill): 370 x 370 pt, centred, the floating x in the top corner (11-12 "b").
// - Inside, top to bottom: the option's name (20 pt bold), its line (15 pt, his 11-11 words verbatim, infoPopups.ts LINE_*),
//   then the picture panel taking ALL the height left (flex 1), down to 20 pt above the card's bottom edge. Each picture is
//   drawn to fill it (Pic below, one case per pop-up): Matchup = the walkthrough's Matchup 2 picture (no "Week 3" / "After
//   the regular season"); Equal stakes = the three $1,000 bars (24 pt); Price tiers = three 52 pt slot rows; Budget cap = the
//   total at 20 pt, a 28 pt bar, the 2 x 2 key, the amount left; Draft order = two rounds of 38 pt discs with a rule between;
//   Playoff teams = the three-column bracket; Non-draftable = the dashed On box holding the Off box and its chips (14 pt).
// - Seven pop-ups, not eight: Duration has no "i" while Duration is hidden (PRODUCT_RULES 2026-11-11, "Duration is hidden in
//   Create league until it is built"; infoPopups.ts has no entry). When it returns it takes this same one-page card, its
//   11-11 line verbatim and the 11-11 board's picture (info-i.jsx VisFinal) redrawn to fill, with a gate then.
// - VoiceOver: the dialog keeps its name; the picture keeps its approved VO_* description (no "Page 1 of 2" any more).
// - The largest text size: the card keeps its size; the words and the picture (at its natural height) scroll inside under
//   the floating x and fade at the bottom.
// - Gate: all seven at L (Light), one Dark, one grey, Playoff teams at the largest size top and scrolled.
(function () {
  const { Icon, ICON } = window.KSKit;
  const { Fit } = window.KSGN;
  const Th = ({ t, children }) => <div className={`dr dir-a${t === 'light' ? ' dir-a-light' : ''}`}>{children}</div>;
  const AX5 = 3.1;
  const sz = (px, x, cap) => Math.round(px * Math.min(x, cap || x));
  const fs = (px, x, cap, lh = 1.4) => ({ fontSize: sz(px, x, cap), lineHeight: `${Math.round(px * lh * Math.min(x, cap || x))}px` });
  const DEV = { w: 402, h: 874 };
  const CARD = { w: DEV.w - 32, h: DEV.w - 32 };
  const grey = { color: 'var(--c-text-2)' };

  // ── His lines, approved as written (2026-11-11) ──
  const POPS = {
    matchup: { title: 'Matchup', line: 'Each week you play one team, and the bigger dollar gain wins. The best records make the playoffs.' },
    equal: { title: 'Equal stakes', line: 'Every pick is the same dollar amount, so a cheap stock counts as much as an expensive one.' },
    tiers: { title: 'Price tiers', line: 'One share per pick. Each slot takes stocks in its own price range.' },
    cap: { title: 'Budget cap', line: "One share per pick. Your shares together can't cost more than the cap." },
    order: { title: 'Draft order', line: 'Random shuffles it an hour before the draft; Manual lets you set it. Either way, it reverses each round.' },
    playoffs: { title: 'Playoff teams', line: "The top teams in the standings play a bracket. When it doesn't fill evenly, the top seeds skip the first round." },
    draftable: { title: 'Non-draftable stocks', line: 'Off: stocks at $1 or more, on a major US exchange, from companies worth $250 million or more. On: every US stock, penny stocks too.' },
  };
  const KEYS = Object.keys(POPS);
  const PRICE = { F: 11.2, NVDA: 186.42, MSFT: 512.18, COST: 918.3 };
  const $ = (n) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  // ── Picture pieces ──
  const Av = ({ ch, you, x, d = 32 }) => <span style={{ width: sz(d, x, 1.6), height: sz(d, x, 1.6), flex: 'none', borderRadius: 99, background: you ? 'var(--c-you)' : 'var(--c-surface)', boxShadow: you ? 'none' : 'inset 0 0 0 1.5px var(--c-border-strong)', color: you ? '#fff' : 'var(--c-text)', display: 'grid', placeItems: 'center', fontWeight: 800, fontSize: sz(d * 0.38, x, 1.6) }}>{ch}</span>;
  const Tile = ({ children, tint, style }) => <div style={{ borderRadius: 12, background: tint ? 'var(--c-accent-tint)' : 'var(--c-surface)', boxShadow: 'inset 0 0 0 1px var(--c-rim)', ...style }}>{children}</div>;
  const Tag = ({ x, children, ink }) => <span className="dr-tag" style={{ fontSize: sz(11, x, 1.6), color: ink || 'var(--c-text-2)' }}>{children}</span>;

  function Pic({ k, x }) {
    const t13 = { fontSize: sz(13, x, 1.6) };
    const t15 = { fontSize: sz(15, x, 1.6) };
    if (k === 'matchup') {
      // As approved for the walkthrough's Matchup 2 (12-10): the score in one box, the bracket in one row, no headings.
      const score = (ch, you, who, amt, tone, w) => <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}><Av x={x} d={28} ch={ch} you={you} /><b style={{ color: 'var(--c-text)', ...t15 }}>{who}</b><span style={{ flex: 1 }} /><b className="dr-num" style={{ ...t15, color: tone }}>{amt}</b><b style={{ width: 20, textAlign: 'right', color: 'var(--c-gain)', ...t13 }}>{w}</b></div>;
      const seed = (a, b) => <Tile style={{ flex: 1, padding: '6px 10px', display: 'grid', ...t13, lineHeight: 1.35, color: 'var(--c-text)' }}><span>{a}</span><span style={grey}>{b}</span></Tile>;
      return (<>
        <Tile style={{ display: 'grid', gap: 8, padding: '10px 12px' }}>{score('RB', true, 'You', '+$24.10', 'var(--c-gain)', 'W')}{score('MR', false, 'Marco R.', '−$8.30', 'var(--c-loss)', '')}</Tile>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>{seed('1 You', '4 Elena M.')}{seed('2 Luca C.', '3 Marco R.')}<Icon d="m9 6 6 6-6 6" size={16} width={2.4} /><b style={{ padding: '10px', borderRadius: 10, background: 'var(--c-accent-tint)', color: 'var(--c-text)', ...t13 }}>Final</b></div>
      </>);
    }
    if (k === 'equal') return <>{['F', 'NVDA', 'COST'].map((s) => (
      <div key={s} style={{ display: 'grid', gap: 5 }}>
        <div style={{ display: 'flex', ...t13, ...grey }}><b style={{ color: 'var(--c-text)', marginRight: 8 }}>{s}</b><span className="dr-num">{$(PRICE[s])}</span><span style={{ flex: 1 }} /><span className="dr-num">{(1000 / PRICE[s]).toFixed(2)} shares</span></div>
        <div className="dr-num" style={{ height: sz(24, x, 1.6), borderRadius: 7, background: 'var(--c-accent)', color: 'var(--c-on-accent)', display: 'flex', justifyContent: 'flex-end', alignItems: 'center', padding: '0 10px', fontWeight: 700, fontSize: sz(12, x, 1.6) }}>$1,000</div>
      </div>))}</>;
    if (k === 'tiers') return <>{[['Slot 1', 'Under $50', 'F'], ['Slot 2', '$50 to $300', 'NVDA'], ['Slot 3', '$300 and up', 'COST']].map(([s, r, t]) => (
      <Tile key={s} style={{ minHeight: sz(52, x, 1.6), display: 'flex', alignItems: 'center', gap: 10, padding: '0 14px' }}>
        <span style={{ display: 'grid', flex: 1 }}><b style={{ ...t15, color: 'var(--c-text)' }}>{s}</b><span className="dr-num" style={{ ...t13, ...grey }}>{r}</span></span>
        <span style={{ display: 'grid', textAlign: 'right' }}><b style={{ ...t15, color: 'var(--c-text)' }}>{t}</b><span className="dr-num" style={{ ...t13, ...grey }}>{$(PRICE[t])} · 1 share</span></span>
      </Tile>))}</>;
    if (k === 'cap') {
      const ks = ['F', 'NVDA', 'MSFT', 'COST'];
      const total = ks.reduce((a, s) => a + PRICE[s], 0);
      const tone = ['var(--c-text-2)', 'var(--c-accent)', 'var(--c-you-text)', 'var(--c-gain)'];
      return (<>
        <div style={{ display: 'flex', alignItems: 'baseline' }}><b className="dr-num" style={{ fontSize: sz(20, x, 1.6), color: 'var(--c-text)' }}>{$(total)}</b><span style={{ flex: 1 }} /><span className="dr-num" style={{ ...t13, ...grey }}>Cap $2,500</span></div>
        <div style={{ height: sz(28, x, 1.6), borderRadius: 8, background: 'var(--c-surface)', boxShadow: 'inset 0 0 0 1px var(--c-rim)', display: 'flex', overflow: 'hidden' }}>{ks.map((s, i) => <span key={s} style={{ width: `${(PRICE[s] / 2500) * 100}%`, background: tone[i], borderRight: '2px solid var(--c-surface)' }} />)}</div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px 16px' }}>{ks.map((s, i) => <span key={s} style={{ display: 'flex', alignItems: 'center', gap: 8, ...t13 }}><span style={{ width: 12, height: 12, borderRadius: 3, background: tone[i], flex: 'none' }} /><b style={{ color: 'var(--c-text)' }}>{s}</b><span className="dr-num" style={{ ...grey, marginLeft: 'auto' }}>{$(PRICE[s])}</span></span>)}</div>
        <span className="dr-num" style={{ ...t13, ...grey }}>{$(2500 - total)} left under the cap</span>
      </>);
    }
    if (k === 'order') {
      const P = [['MR', false], ['LC', false], ['RB', true], ['EM', false]];
      const round = (label, dir) => (
        <div style={{ display: 'grid', gap: 8 }}>
          <Tag x={x}>{label}</Tag>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>{P.map(([ch, you], i) => (
            <React.Fragment key={ch}>{i ? <span style={{ ...grey, display: 'grid' }}><Icon d={dir > 0 ? 'm9 6 6 6-6 6' : 'm15 6-6 6 6 6'} size={16} width={2.4} /></span> : null}
              <span style={{ display: 'grid', justifyItems: 'center', gap: 4 }}><Av x={x} d={38} ch={ch} you={you} /><b className="dr-num" style={{ fontSize: sz(12, x, 1.6), color: 'var(--c-text)' }}>Pick {dir > 0 ? i + 1 : 8 - i}</b></span></React.Fragment>))}</div>
        </div>);
      return <>{round('Round 1', 1)}<div style={{ height: 1, background: 'var(--c-border)' }} />{round('Round 2', -1)}</>;
    }
    if (k === 'playoffs') {
      const box = (a, b, hi) => <Tile tint={hi} style={{ padding: '6px 8px', display: 'grid', fontSize: sz(12, x, 1.6), lineHeight: 1.3, color: 'var(--c-text)', minWidth: 0 }}><span style={{ whiteSpace: 'nowrap' }}>{a}</span>{b ? <span style={{ whiteSpace: 'nowrap', ...grey }}>{b}</span> : null}</Tile>;
      const col = (label, items) => <div style={{ display: 'grid', gap: 6, alignContent: 'center' }}><Tag x={x}>{label}</Tag>{items}</div>;
      return (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8, alignItems: 'center', flex: 1 }}>
          {col('Wild card', <>{box(<b>1 · bye</b>)}{box('4 Elena M.', '5 Sara T.')}{box(<b>2 · bye</b>)}{box('3 Marco R.', '6 Dario N.')}</>)}
          {col('Semifinals', <>{box('1 You', '4 or 5')}{box('2 Luca C.', '3 or 6')}</>)}
          {col('Final', box(<b>The two</b>, 'winners', true))}
        </div>);
    }
    // draftable
    const chip = (t, muted) => <span style={{ fontSize: sz(14, x, 1.6), fontWeight: muted ? 600 : 800, padding: '6px 10px', borderRadius: 8, background: 'var(--c-surface)', boxShadow: 'inset 0 0 0 1px var(--c-rim)', whiteSpace: 'nowrap', color: muted ? 'var(--c-text-2)' : 'var(--c-text)' }}>{t}</span>;
    return (
      <div style={{ flex: 1, borderRadius: 14, border: '2px dashed var(--c-border-strong)', padding: 10, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 10 }}>
        <Tag x={x}>On · every US stock</Tag>
        <div style={{ borderRadius: 10, background: 'var(--c-accent-tint)', padding: 10, display: 'grid', gap: 8 }}><Tag x={x} ink="var(--c-text)">Off · draftable stocks only</Tag><span style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>{chip('AAPL')}{chip('NVDA')}{chip('COST')}{chip('F')}</span></div>
        <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>{chip('a $0.40 stock', true)}{chip('a $90 million company', true)}</span>
      </div>);
  }

  /** v: 'one' (A: line + picture) | 'p1' (B page 1: the line, large) | 'p2' (B page 2: the picture). */
  function Card({ k, v, x = 1 }) {
    const big = x > 1;
    const p = POPS[k];
    const fade = <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 28, background: 'linear-gradient(to top, var(--c-surface), transparent)', pointerEvents: 'none', zIndex: 2 }} />;
    const n = v === 'one' ? 0 : 2;
    return (
      <>
        <div style={{ position: 'absolute', inset: 0, background: 'rgba(8,12,28,.42)', zIndex: 4 }} />
        <div style={{ position: 'absolute', left: (DEV.w - CARD.w) / 2, top: Math.round((DEV.h - CARD.h) / 2), width: CARD.w, height: CARD.h, zIndex: 5, borderRadius: 26, background: 'var(--c-surface)', boxShadow: '0 18px 50px rgba(0,0,0,.3)', overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
          <span style={{ position: 'absolute', top: 16, right: 16, zIndex: 3, width: 32, height: 32, borderRadius: 16, background: 'var(--c-inset)', display: 'grid', placeItems: 'center', color: 'var(--c-text)' }}><Icon d={ICON.close} size={15} width={2.6} /></span>
          <div style={{ position: 'relative', flex: 1, minHeight: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
            <div style={{ flex: big ? 'none' : 1, minHeight: 0, padding: `20px 20px ${n ? 0 : 20}px`, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <b style={{ ...fs(20, x, 1.6, 1.3), color: 'var(--c-text)', paddingRight: 40 }}>{p.title}</b>
              {v === 'p1'
                ? <span style={{ ...fs(24, x, null, 1.32), fontWeight: 600, color: 'var(--c-text)', marginTop: 6 }}>{p.line}</span>
                : v === 'one' ? <span style={{ ...fs(15, x, null, 1.45), color: 'var(--c-text)' }}>{p.line}</span> : null}
              {v === 'p1' ? null : <div role="img" aria-label="Picture" style={{ flex: big ? 'none' : 1, minHeight: 0, marginTop: 4, borderRadius: 18, background: 'var(--c-inset)', padding: 12, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 10 }}><Pic k={k} x={x} /></div>}
            </div>
            {big ? fade : null}
          </div>
          {n ? <div style={{ display: 'flex', justifyContent: 'center', gap: 9, padding: '14px 0 16px' }}>{[0, 1].map((i) => <span key={i} style={{ width: 7, height: 7, borderRadius: 4, background: (v === 'p1' ? 0 : 1) === i ? 'var(--c-text)' : 'var(--c-border-strong)' }} />)}</div> : null}
        </div>
      </>
    );
  }

  const OS = () => <div className="ks-os"><span>9:41</span><span className="ks-os__island" /><span className="ks-os__icons"><span className="ks-os__bars"><i /><i /><i /><i /></span><span className="ks-os__batt"><i /></span></span></div>;
  function Backdrop() {
    return (
      <div style={{ position: 'absolute', top: 54, left: 16, right: 16, bottom: 0, overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', padding: '10px 0 14px' }}><b style={{ fontSize: 17, color: 'var(--c-text)' }}>Create league</b></div>
        {Array.from({ length: 7 }, (_, i) => <div key={i} style={{ height: 64, marginBottom: 12, borderRadius: 14, background: 'var(--c-inset)' }} />)}
      </div>
    );
  }
  function Phone({ t = 'light', grey: g, k, v, x, label }) {
    return (
      <Th t={t}>
        <div className="ks-device" role="img" aria-label={label} style={{ filter: g ? 'grayscale(1)' : 'none' }}>
          <OS /><Backdrop /><Card k={k} v={v} x={x} />
          <span className="ks-home-ind" style={{ zIndex: 6 }} />
        </div>
      </Th>
    );
  }

  const fig = (key, cap, node, note) => (
    <figure key={key} className="b-fig b-fig--inv" style={{ margin: 0 }}><Fit>{node}</Fit><figcaption><b>{cap}</b>{note ? <span className="b-annot">Review note: {note}</span> : null}</figcaption></figure>
  );
  const Sub = ({ children }) => <h3 className="b-sub">{children}</h3>;
  const NOTE = {
    matchup: 'Picture as approved for the walkthrough on 12-10: the headings “Week 3” and “After the regular season” are dropped here too.',
    cap: 'Picture: the total is larger, and the bar and key are bigger.',
    order: 'Picture: bigger discs, a line between the two rounds.',
  };
  const grid4 = { gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' };

  function CallInfoFill({ archived = false, decidedNote }) {
    return (
      <section className="b-sec" id="call-info-fill" aria-labelledby="call-info-fill-h">
        <header className="b-sec__head">
          <span className="b-sec__n b-sec__n--code">Create league</span>
          <div>
            <h2 id="call-info-fill-h">{archived ? 'Decided: the “i” pop-ups in the square card' : 'Your call: the “i” pop-ups in the square card'}</h2>
            <p className="b-job">The pop-up behind each “i” in Create league and League settings, now in the same square card as the walkthroughs.</p>
          </div>
        </header>
        <ul className="b-inv__notes">
          <li><b>Today each has two pages:</b> the line, then a swipe to the picture. In a square card, a line on its own leaves the card mostly empty.</li>
          <li><b>A · one page:</b> the line with the picture under it, filling the card, as on the walkthrough pages. No dots, nothing to swipe.</li>
          <li><b>B · two pages, as today:</b> page 1 sets the line large to fill the card; page 2 is the picture.</li>
          <li><b>The same in both:</b> your lines, word for word. The pictures are the ones you approved, drawn larger to fill the card.</li>
          <li><b>The Design Lead recommends A.</b> Every card is full, and the example is right under the words. B’s first pages still fill unevenly, because the lines are different lengths.</li>
          <li>{archived ? decidedNote : <><b>Answer with:</b> A or B.</>}</li>
        </ul>
        <Sub>A · one page</Sub>
        <div className="b-concepts" style={grid4}>{KEYS.map((k) => fig(`a-${k}`, `A · ${POPS[k].title}`, <Phone k={k} v="one" label={`A, ${POPS[k].title}`} />, NOTE[k]))}</div>
        <Sub>B · two pages</Sub>
        {KEYS.map((k) => (
          <div key={k} className="b-concepts" style={grid4}>
            {fig(`b1-${k}`, `B · ${POPS[k].title} · page 1`, <Phone k={k} v="p1" label={`B, ${POPS[k].title}, page 1`} />)}
            {fig(`b2-${k}`, `B · ${POPS[k].title} · page 2`, <Phone k={k} v="p2" label={`B, ${POPS[k].title}, page 2`} />, NOTE[k])}
          </div>
        ))}
        <Sub>The largest text size · Dark · the whole screen grey</Sub>
        <div className="b-concepts" style={grid4}>{[
          fig('ax-a', 'A · Playoff teams · largest text size', <Phone k="playoffs" v="one" x={AX5} label="A, Playoff teams, largest text size" />, 'The card keeps its size; the words and picture scroll inside it.'),
          fig('ax-b', 'B · Playoff teams · page 1 · largest text size', <Phone k="playoffs" v="p1" x={AX5} label="B, Playoff teams page 1, largest text size" />, 'The card keeps its size; the words scroll inside it.'),
          fig('d-a', 'A · Budget cap · Dark', <Phone t="dark" k="cap" v="one" label="A, Budget cap, Dark" />),
          fig('g-a', 'A · Draft order · grey', <Phone grey k="order" v="one" label="A, Draft order, greyscale" />),
        ]}</div>
      </section>
    );
  }
  window.KSInfoFill = () => null;
  window.KSInfoFillArchived = () => <CallInfoFill archived decidedNote={<><b>Decided (2026-12-10):</b> “A, i hate the fact that B is just all words”. One page: the line with the picture filling the square card, no dots; it replaces the 11-11 two pages. B (two pages, the line large) not picked.</>} />;
})();

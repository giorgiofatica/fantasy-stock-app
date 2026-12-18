// The review board around the key screens: one section per screen, each
// with the live component, what it shows, its motion moments (playable),
// and the questions only Giorgio can answer. Then the ledger, computed
// from data.js, proving the numbers tie out.

(function () {
  const { useState, useEffect, useLayoutEffect, useRef } = React;
  const K = window.KS;
  const S = window.KSScreens;
  const $ = (v, o) => K.formatMoney(v, o);
  const $s = (v) => K.formatMoney(v, { sign: 'always' });
  const pct = (v) => K.formatPct(v, { sign: 'always' });

  /** Scales a 402×874 device to its column (never above 1:1). */
  function Fit({ children, caption }) {
    const ref = useRef(null);
    const [k, setK] = useState(1);
    useLayoutEffect(() => {
      const el = ref.current;
      const ro = new ResizeObserver(() => setK(Math.min(1, el.clientWidth / 402)));
      ro.observe(el);
      return () => ro.disconnect();
    }, []);
    return (
      <figure className="b-fig">
        <div className="b-fit" ref={ref} style={{ height: 874 * k }}>
          <div className="b-fit__in" style={{ transform: `scale(${k})` }}>{children}</div>
        </div>
        {caption ? <figcaption>{caption}</figcaption> : null}
      </figure>
    );
  }

  function Play({ label, onPlay, playing }) {
    return (
      <button type="button" className="b-play" onClick={onPlay} aria-pressed={playing}>
        <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5v14l12-7z" fill="currentColor" /></svg>
        {label}
      </button>
    );
  }

  function Section({ id, n, name, job, phones, notes }) {
    return (
      <section className="b-sec" id={id} aria-labelledby={`${id}-h`}>
        <header className="b-sec__head">
          <span className="b-sec__n">{n}</span>
          <div>
            <h2 id={`${id}-h`}>{name}</h2>
            <p className="b-job">{job}</p>
          </div>
        </header>
        <div className={phones.length > 1 ? 'b-sec__grid b-sec__grid--two' : 'b-sec__grid'}>
          <div className="b-phones">{phones}</div>
          <div className="b-notes">{notes}</div>
        </div>
      </section>
    );
  }

  function Notes({ shows, motion, reduced, ask }) {
    return (
      <>
        <h3>On screen</h3>
        <ul>{shows.map((s, i) => <li key={i}>{s}</li>)}</ul>
        <h3>Motion</h3>
        <ul className="b-motion">{motion}</ul>
        <p className="b-reduced"><b>Reduce Motion:</b> {reduced}</p>
        {ask ? (
          <div className="b-ask">
            <h3>Your call</h3>
            <ul>{ask.map((s, i) => <li key={i}>{s}</li>)}</ul>
          </div>
        ) : null}
      </>
    );
  }

  // One replayable moment: toggles a boolean for `ms`, then settles.
  function useMoment(initial) {
    const [v, setV] = useState(initial);
    const [n, setN] = useState(0);
    return [v, n, (next) => { setV(next); setN((x) => x + 1); }];
  }

  // ── Themes: one design, two complete themes ───────────────────────────
  // Both tables are apps/mobile/constants/tokens/contrastPairs.ts, row for row, with each
  // ThemeColors key in the board's kebab form (`text2` → `text-2`). Keep them identical:
  // add a pair there AND here when a component puts text or a graphic on a fill.
  const TOKEN_ROWS = [
    // [token, role, min contrast vs surface (text 4.5, graphics 3, 0 = unscored)]
    ['text', 'Primary text', 4.5],
    ['text-2', 'Secondary text', 4.5],
    ['accent', 'Links, accent text', 4.5],
    ['you-text', 'Your name / score text', 4.5],
    ['opp-text', 'Opponent text', 4.5],
    ['live-text', 'Live tags', 4.5],
    ['gain', 'Money up', 4.5],
    ['loss', 'Money down', 4.5],
    ['zero', 'Money flat', 4.5],
    ['danger', 'Errors', 4.5],
    ['you', 'Your fills (tug, avatar)', 3],
    ['opp', 'Opponent fills', 3],
    ['live', 'Live dot, clock ring', 3],
    ['border-strong', 'Control borders', 3],
    // Disabled/decorative text ONLY, never information — measured, not scored.
    ['text-3', 'Disabled / decorative text ONLY, never information', 0],
    // Medals (§9A, season complete only): each disc is a graphic on the surface.
    ['medal-gold', 'Medal disc, gold, on the surface', 3],
    ['medal-silver', 'Medal disc, silver, on the surface', 3],
    ['medal-bronze', 'Medal disc, bronze, on the surface', 3],
  ];
  // Every foreground-on-fill pair the components actually render, with the
  // background it really sits on. rgba tints are composited over `over`.
  // [fg token, bg token, over (for translucent bgs), min, where it's used]
  const PAIRS = [
    // §9C: `onAccent` split — fills that take white in BOTH themes (you, loss-fill) read `onYou`.
    ['on-you', 'you', null, 4.5, 'Avatar initials, winner banner, filled roster slots'],
    ['on-opp', 'opp', null, 4.5, 'Opponent avatar initials'],
    ['on-you', 'loss-fill', null, 4.5, 'Sell button label'],
    ['primary-fg', 'primary-bg', null, 4.5, 'Primary button label'],
    ['inverse-fg', 'inverse-bg', null, 4.5, 'FINAL chip, selected toggle'],
    ['secondary-fg', 'secondary-bg', 'surface', 4.5, 'Secondary button label'],
    ['text', 'inset', null, 4.5, 'Chips, draft cells, search field, panels'],
    ['text-2', 'inset', null, 4.5, 'Chip meta, race-chart day labels'],
    ['live-text', 'inset', null, 4.5, 'LIVE chip'],
    // 3b-1 carry-over, fixed 3b-2: the header phase chip's `inset` fill was
    // nearly invisible against `bg` in Light (#F0F3F7 vs #F3F5F8) — the chip
    // sits on the PAGE background there, not a card, so it now uses
    // `surface` + a hairline instead (PhaseChip's `onPageBackground` prop,
    // ShellHeader — retrofits Matchup/League/Portfolio's header chip too).
    ['live-text', 'surface', null, 4.5, 'Broadcast tags on cards, and the header chip on the page background (3b-2 retrofit)'],
    ['text', 'surface', null, 4.5, 'Default-style header chip on the page background (3b-2 retrofit)'],
    ['text-2', 'sunken', null, 4.5, 'Segmented-control labels'],
    ['text', 'bg', null, 4.5, 'Screen text'],
    ['text-2', 'bg', null, 4.5, 'Captions on the screen background'],
    ['gain', 'bg', null, 4.5, 'Gain on the screen background (Home hero)'],
    ['loss', 'bg', null, 4.5, 'Loss on the screen background'],
    ['danger', 'bg', null, 4.5, 'Field errors on the screen background (3b-1 auth, username)'],
    ['gain', 'inset', null, 4.5, 'Gain inside panels'],
    ['loss', 'inset', null, 4.5, 'Loss inside panels (3b-1 onboarding FINAL vignette)'],
    ['accent', 'accent-tint', 'surface', 4.5, 'Selected web nav, icon tiles'],
    ['gain', 'gain-tint', 'surface', 4.5, 'Cash tile "$", done check'],
    ['text', 'you-tint', 'surface', 4.5, 'Your standings row'],
    ['accent', 'tabbar', 'bg', 4.5, 'Active tab label'],
    ['text-2', 'tabbar', 'bg', 4.5, 'Inactive tab labels'],
    ['warn-text', 'warn-tint', 'bg', 4.5, '"Your call" notes'],
    ['text', 'warn-tint', 'bg', 4.5, 'Draft blockers card: title and lines (on the page)'],
    ['text', 'warn-tint', 'surface', 4.5, 'Text on the warn tint over a surface (no current use: the signups and bye notes read warnText since W4 Onboarding)'],
    // W4 Portfolio: the money sheet's warn panel on the sheet's surface (yellow: Light 6.23, Dark 9.56; teal, pick A: Light 5.28, Dark 8.85).
    ['warn-text', 'warn-tint', 'surface', 4.5, 'Money sheet warn panel (refusals, pre-review blocks)'],
    // The yellow call, pick A (2026-11-19, #call-yellow): the warn tokens are the accent's
    // tint family. Two uses had no row: warnText straight on a card (no tint behind it), and the
    // blockers card's caption, which reads text2 on the tint.
    ['warn-text', 'surface', null, 4.5, '"TBD" on the Draft time row, and the draft search\'s NOT DRAFTABLE / owned badge (on a card)'],
    ['text-2', 'warn-tint', 'bg', 4.5, 'Draft blockers card: the caption under its title (on the page)'],
    // W4 Onboarding: the "✓ EMAIL CONFIRMED" chip above Pick a username (gain on its tint, on the page).
    ['gain', 'gain-tint', 'bg', 4.5, 'Email confirmed chip (on the page)'],
    ['live', 'inset', null, 3, 'Live dot inside a LIVE chip (graphic)'],
    ['text', 'line', null, 4.5, 'Initials on a neutral (other manager) avatar'],
    ['text-2', 'line', null, 4.5, 'Neutral "?" avatar fallback'],
    ['on-you', 'you', null, 3, 'Chevrons on the drawn draft track (graphic)'],
    ['surface', 'live', null, 3, 'Trophy icon on the champion badge (graphic)'],
    // Medals: the rank numeral on each disc (text, 4.5)...
    ['on-medal', 'medal-gold', null, 4.5, 'Medal rank numeral on the gold disc'],
    ['on-medal', 'medal-silver', null, 4.5, 'Medal rank numeral on the silver disc'],
    ['on-medal', 'medal-bronze', null, 4.5, 'Medal rank numeral on the bronze disc'],
    // ...and each disc on the caller's you-tint row, composited over the surface (graphic, 3).
    ['medal-gold', 'you-tint', 'surface', 3, 'Medal disc, gold, on the you-tint row (graphic)'],
    ['medal-silver', 'you-tint', 'surface', 3, 'Medal disc, silver, on the you-tint row (graphic)'],
    ['medal-bronze', 'you-tint', 'surface', 3, 'Medal disc, bronze, on the you-tint row (graphic)'],
    // Your turn (Design Lead, 2026-10-06; board #your-turn): the flash fills the clock card with
    // live gold, text in on-live; at rest the card is warn-tint with the title in liveText.
    // W4 Draft (§9C, accent-tint = "your-turn card at rest"): the rest moved to the accent tint
    // over the page; the title there is the LIVE chip row's pair (live-text on accent-tint over
    // bg), and the round line, the captions and the last-10 s clock are these three.
    ['on-live', 'live', null, 4.5, 'Your-turn flash: text on the live fill'],
    ['text', 'accent-tint', 'bg', 4.5, 'Your-turn rest: the round line and the clock on the accent-tint card'],
    ['text-2', 'accent-tint', 'bg', 4.5, 'Your-turn rest: the captions on the accent-tint card'],
    ['loss', 'accent-tint', 'bg', 4.5, 'Your-turn rest: the clock in the last 10 seconds'],
    // Matchup's price notice (2026-11-19, Giorgio's pick A, the Design Lead's spec): the sentence in `text`
    // and the info icon in `accent` on the accent tint over the page.
    ['text', 'accent-tint', 'bg', 4.5, 'Matchup price notice: the sentence'],
    ['accent', 'accent-tint', 'bg', 3, 'Matchup price notice: the info icon (graphic)'],

    // ── Game Night, §9C v3.1 (2026-10-12): the 49 new scored pairs. §9C names them by group
    // (your side on the card surface and on the page, the clock cell, the money page, the
    // "Yours" pill, the accent fill, your ring, the owner's avatar disc, the 11 category pills
    // and the 11 category lines on the tile and on an inset); these are those groups row by
    // row. The owner's avatar disc is the existing `onOpp` on `opp` row above, and your text on
    // your card-surface half is the existing "Your standings row" row. The board's PAIRS must
    // carry the same rows.
    // Your side, shaded in your colour, win or lose (shading B): on the card surface (your
    // Scoreboard half, your Standings row)...
    ['text-2', 'you-tint', 'surface', 4.5, 'Your side on a card: secondary text (your Scoreboard half, your Standings record)'],
    ['gain', 'you-tint', 'surface', 4.5, 'Your side on a card: gain (your Standings season gain, movement up)'],
    ['loss', 'you-tint', 'surface', 4.5, 'Your side on a card: loss (your Standings season gain, movement down)'],
    // ...and on the page (your roster column, its slab off the screen edge).
    ['text', 'you-tint', 'bg', 4.5, 'Your roster column: your ticker'],
    ['text-2', 'you-tint', 'bg', 4.5, 'Your roster column: company and week %'],
    ['gain', 'you-tint', 'bg', 4.5, 'Your roster column: week gain'],
    ['loss', 'you-tint', 'bg', 4.5, 'Your roster column: week loss'],
    // The draft's on-the-clock cell.
    ['on-clock-cell', 'clock-cell', null, 4.5, 'Draft: the clock in the on-the-clock cell'],
    ['clock-cell-live', 'clock-cell', null, 4.5, 'Draft: the pick number (and its ring) in the on-the-clock cell'],
    // The money page (Portfolio, the stock sheet's screen).
    ['text', 'money-bg', null, 4.5, 'Money page: the value and rows'],
    ['text-2', 'money-bg', null, 4.5, 'Money page: captions'],
    ['gain', 'money-bg', null, 4.5, 'Money page: gain'],
    ['loss', 'money-bg', null, 4.5, 'Money page: loss'],
    // The "Yours" pill on the player card (the sheet's surface).
    ['you-text', 'you-tint', 'surface', 4.5, 'Player card: the "Yours" pill'],
    // The accent fill (the money range pills, the Draft button).
    ['on-accent', 'accent', null, 4.5, 'Filled accent pill: the money range pills, the Draft button'],
    // Your ring: the 2pt `you` ring sits across a 2pt `bg` gap, so it reads against the page.
    ['you', 'bg', null, 3, 'Your avatar ring across its bg gap (graphic)'],
    // The owner's avatar disc against the "Owned by" pill it sits in (§9C; the board draws it).
    ['opp', 'inset', null, 3, 'Owner avatar disc in the "Owned by" pill (graphic)'],
    // The 11 category pills (text on the fill)...
    ['on-cat', 'cat-tech', null, 4.5, 'Category pill: Tech'],
    ['on-cat', 'cat-finance', null, 4.5, 'Category pill: Finance'],
    ['on-cat', 'cat-health', null, 4.5, 'Category pill: Health'],
    ['on-cat', 'cat-energy', null, 4.5, 'Category pill: Energy'],
    ['on-cat', 'cat-transport', null, 4.5, 'Category pill: Autos'],
    ['on-cat', 'cat-retail', null, 4.5, 'Category pill: Retail'],
    ['on-cat', 'cat-food', null, 4.5, 'Category pill: Food'],
    ['on-cat', 'cat-media', null, 4.5, 'Category pill: Media'],
    ['on-cat', 'cat-industrials', null, 4.5, 'Category pill: Industry'],
    ['on-cat', 'cat-real-estate', null, 4.5, 'Category pill: Property'],
    ['on-cat', 'cat-misc', null, 4.5, 'Category pill: Misc'],
    // ...the 11 category lines on the draft tile's surface (graphic)...
    ['cat-tech', 'surface', null, 3, 'Draft tile: the TEC line (graphic)'],
    ['cat-finance', 'surface', null, 3, 'Draft tile: the FIN line (graphic)'],
    ['cat-health', 'surface', null, 3, 'Draft tile: the HLT line (graphic)'],
    ['cat-energy', 'surface', null, 3, 'Draft tile: the NRG line (graphic)'],
    ['cat-transport', 'surface', null, 3, 'Draft tile: the AUT line (graphic)'],
    ['cat-retail', 'surface', null, 3, 'Draft tile: the RTL line (graphic)'],
    ['cat-food', 'surface', null, 3, 'Draft tile: the F&B line (graphic)'],
    ['cat-media', 'surface', null, 3, 'Draft tile: the MED line (graphic)'],
    ['cat-industrials', 'surface', null, 3, 'Draft tile: the IND line (graphic)'],
    ['cat-real-estate', 'surface', null, 3, 'Draft tile: the PRP line (graphic)'],
    ['cat-misc', 'surface', null, 3, 'Draft tile: the MSC line (graphic)'],
    // ...and on an inset (graphic).
    ['cat-tech', 'inset', null, 3, 'The Tech line on an inset (graphic)'],
    ['cat-finance', 'inset', null, 3, 'The Finance line on an inset (graphic)'],
    ['cat-health', 'inset', null, 3, 'The Health line on an inset (graphic)'],
    ['cat-energy', 'inset', null, 3, 'The Energy line on an inset (graphic)'],
    ['cat-transport', 'inset', null, 3, 'The Autos line on an inset (graphic)'],
    ['cat-retail', 'inset', null, 3, 'The Retail line on an inset (graphic)'],
    ['cat-food', 'inset', null, 3, 'The Food line on an inset (graphic)'],
    ['cat-media', 'inset', null, 3, 'The Media line on an inset (graphic)'],
    ['cat-industrials', 'inset', null, 3, 'The Industry line on an inset (graphic)'],
    ['cat-real-estate', 'inset', null, 3, 'The Property line on an inset (graphic)'],
    ['cat-misc', 'inset', null, 3, 'The Misc line on an inset (graphic)'],

    // W3's own, beyond §9C's 49 — the Chip renders text and a dot on its tint (§9C "Chip":
    // accentTint + liveText, the dot drawn), on the page (the header) and on cards / sheets.
    ['live-text', 'accent-tint', 'bg', 4.5, 'LIVE chip on the page background'],
    ['live-text', 'accent-tint', 'surface', 4.5, 'LIVE chip on a card or sheet'],
    ['live', 'accent-tint', 'bg', 3, 'Live dot inside the LIVE chip (graphic)'],

    // A CLAIM's own colour (Giorgio, 2026-11-23, the rust, A): the Claim button and the plus after the close.
    ['on-claim', 'claim', null, 4.5, 'Claim button label and the plus on it'],
    ['claim', 'money-bg', null, 3, 'The claim plus on the Stocks page (graphic)'],
  ];
  function readTheme(theme) {
    const el = document.createElement('div');
    el.setAttribute('data-ks-theme', theme);
    el.style.display = 'none';
    document.body.appendChild(el);
    const cs = getComputedStyle(el);
    const out = {};
    const names = new Set(TOKEN_ROWS.map((r) => r[0]).concat(['surface', 'bg']));
    for (const p of PAIRS) { names.add(p[0]); names.add(p[1]); if (p[2]) names.add(p[2]); }
    for (const t of names) out[t] = cs.getPropertyValue(`--c-${t}`).trim();
    el.remove();
    return out;
  }
  /** '#RRGGBB' | 'rgba(r, g, b, a)' | 'transparent' → [r, g, b, a] (0–255, 0–1). */
  function parse(c) {
    if (c === 'transparent') return [0, 0, 0, 0];
    if (c.startsWith('#')) { const h = c.slice(1); return [0, 2, 4].map((i) => parseInt(h.substr(i, 2), 16)).concat(1); }
    const m = c.match(/[\d.]+/g).map(Number);
    return [m[0], m[1], m[2], m[3] ?? 1];
  }
  /** Composite `top` over opaque `base` → opaque [r, g, b]. */
  const over = (top, base) => { const t = parse(top), b = parse(base); return [0, 1, 2].map((i) => t[i] * t[3] + b[i] * (1 - t[3])); };
  function lumRGB(rgb) {
    return rgb.map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)))
      .reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
  }
  const ratio = (fgRGB, bgRGB) => { const x = lumRGB(fgRGB), y = lumRGB(bgRGB); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const contrast = (a, b) => ratio(over(a, b), over(b, '#FFFFFF'));
  /** A pair's real ratio: the bg composited over its base, then the fg over that. */
  function pairRatio(T, fg, bg, base) {
    const bgRGB = base ? over(T[bg], T[base]) : over(T[bg], '#FFFFFF');
    const hex = '#' + bgRGB.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
    return ratio(over(T[fg], hex), bgRGB);
  }

  function ThemesSection() {
    const [vals, setVals] = useState(null);
    useEffect(() => { setVals({ light: readTheme('light'), dark: readTheme('dark') }); }, []);
    const cell = (t, tok, min) => {
      const v = vals[t][tok], c = contrast(v, vals[t].surface);
      return <td><span className="b-swatch" style={{ background: v }} />{v} <span className={min === 0 ? '' : c >= min ? 'b-pass' : 'b-fail'}>{c.toFixed(2)}</span></td>;
    };
    const pairCell = (t, [fg, bg, base, min]) => {
      const T = vals[t], c = pairRatio(T, fg, bg, base);
      return <td><span className="b-swatch" style={{ background: T[fg], outline: `3px solid ${T[bg]}` }} /><span className={c >= min ? 'b-pass' : 'b-fail'}>{c.toFixed(2)}</span></td>;
    };
    const scored = vals ? ['light', 'dark'].flatMap((t) => [
      ...TOKEN_ROWS.filter((r) => r[2] > 0).map(([tok, , min]) => contrast(vals[t][tok], vals[t].surface) >= min),
      ...PAIRS.map((p) => pairRatio(vals[t], p[0], p[1], p[2]) >= p[3]),
    ]) : [];
    const passed = scored.filter(Boolean).length;
    return (
      <section className="b-sec" id="themes" aria-labelledby="themes-h">
        <header className="b-sec__head">
          <span className="b-sec__n">◐</span>
          <div>
            <h2 id="themes-h">One design, two themes</h2>
            <p className="b-job">Every screen is entirely Light or entirely Dark. Same layout, same components, same names; only the values change. Use the switch at the top right to see every screen in either theme.</p>
          </div>
        </header>
        <div className="b-tokens">
          <ul className="b-inv__notes" style={{ margin: 0 }}>
            <li><b>The values are Game Night v3.1</b> (DESIGN_DIRECTION §9C, 2026-10-12): the app's <code>color.ts</code> key for key, and the table below is the app's <code>contrastPairs.ts</code> row for row. The 1.2.0 screens on this board now take these colours but keep their 1.2.0 shapes until W4 redraws them; the Game Night frames are under Approved screens.</li>
            <li><b>Never a dark card inside a light screen, or the reverse.</b> Money screens (Portfolio, the stock sheet) have their own page, <code>--c-money-bg</code>: near-black in Dark, the white surface in Light.</li>
            <li><b>Emphasis:</b> ExtraBold 800 game numbers, your side shaded in your colour win or lose (<code>--c-you-tint</code>), the cyan accent (deep teal in Light) for live and your turn, and motion. Depth: in Dark, lightness steps of one hue and no shadows; in Light, white cards with a 1pt rim on the tinted page, and only the sheet casts a shadow.</li>
            <li><b>Every fill has its own ink:</b> <code>--c-on-accent</code> is dark in Dark and white in Light; <code>--c-on-you</code> is white in both; the 11 category pills read <code>--c-on-cat</code>; the on-the-clock cell reads <code>--c-on-clock-cell</code>.</li>
            <li><b>Rules that still hold:</b> you are blue; the opponent is marked by position (the right-hand side) on a slate, not by colour; data colours mark money (gain green, loss red, zero grey, never green).</li>
            <li><b>Settings:</b> Profile › Appearance, with System, Light and Dark; System is the default and the choice is saved on the device. All three options stay (your call).</li>
          </ul>
          {vals ? (
            <p className="b-changed" style={{ margin: 0 }}>
              <b>{passed} of {scored.length} checks pass</b>: {TOKEN_ROWS.filter((r) => r[2] > 0).length} tokens against the card surface, and {PAIRS.length} foreground-on-fill pairs exactly as the components render them, each in both themes. Translucent tints are measured composited over what they sit on. <code>--c-text-3</code> is measured but not scored: it is for disabled or decorative text only, never information.
            </p>
          ) : null}
          {vals ? (
            <div className="b-table-wrap">
              <table className="b-table">
                <thead><tr><th scope="col">Token</th><th scope="col">Role</th><th scope="col">Light (contrast on surface)</th><th scope="col">Dark (contrast on surface)</th><th scope="col">Needs</th></tr></thead>
                <tbody>
                  {TOKEN_ROWS.map(([tok, role, min]) => (
                    <tr key={tok}><th scope="row">--c-{tok}</th><td>{role}</td>{cell('light', tok, min)}{cell('dark', tok, min)}<td>{min ? `${min}:1` : 'n/a (disabled only)'}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          {vals ? (
            <div className="b-table-wrap">
              <table className="b-table">
                <thead><tr><th scope="col">Text or icon</th><th scope="col">On</th><th scope="col">Where</th><th scope="col">Light</th><th scope="col">Dark</th><th scope="col">Needs</th></tr></thead>
                <tbody>
                  {PAIRS.map((p, i) => (
                    <tr key={i}><th scope="row">--c-{p[0]}</th><td>--c-{p[1]}{p[2] ? ` over ${p[2]}` : ''}</td><td>{p[4]}</td>{pairCell('light', p)}{pairCell('dark', p)}<td>{p[3]}:1</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          <div>
            <h3 style={{ margin: '0 0 8px', fontSize: 12, fontWeight: 800, fontStretch: '125%', letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--c-text-2)' }}>Component API changes (foundation, PR #53 + web)</h3>
            <ul className="b-inv__notes" style={{ margin: 0 }}>
              <li><code>&lt;Surface kind="money" | "game"&gt;</code> → removed. A <code>ThemeProvider</code> at the root supplies <code>theme: 'light' | 'dark'</code> (System resolves via <code>useColorScheme()</code> on mobile and <code>prefers-color-scheme</code> on web). Cards use one <code>&lt;Card&gt;</code> (with a <code>variant="scoreboard"</code> that adds the accent wash).</li>
              <li>Tokens: every <code>*.onGame</code> leaf is deleted (<code>text.onGame.*</code>, <code>team.you.onGame</code>, <code>data.gain/loss/zero.onGame</code>, <code>action.*.onGame</code>, <code>surface.game.*</code>, <code>surface.money.*</code>). They are replaced by the semantic set in this table, one value per theme. New leaves: <code>*-text</code> cuts, <code>inset</code>, <code>track</code>, <code>scrim</code>, <code>tabbar</code>, <code>inverse</code>.</li>
              <li><code>Button</code>: drop the on-game variant; <code>primary</code> reads <code>primary.bg/fg</code> from the theme (navy on Light, white on Dark).</li>
              <li><code>ScoreDigits</code>, <code>Scoreboard</code>/<code>TeamRow</code>, <code>TugBar</code>, <code>Chyron</code>, <code>LiveDot</code>, <code>PhaseChip</code>, <code>SegmentedControl</code>, <code>Sheet</code>, <code>EmptyState</code>, <code>Money</code>: any prop or style that picks an <code>onGame</code> colour or checks <code>surface === 'game'</code> goes; they read theme tokens only. <code>Money</code>'s gain/loss/zero colours come from the theme.</li>
              <li>Web: <code>tokens.css</code> gains <code>[data-theme="light"]</code> / <code>[data-theme="dark"]</code> blocks with these values (the app sets the attribute from Settings; System uses the media query). <code>tokens.parity.test.ts</code> checks both themes leaf by leaf.</li>
              <li>Tests to add: a contrast test that asserts BOTH tables for both themes, token-on-surface and every foreground-on-fill pair above (same pair list, tints composited over their base), so a token edit can't silently fail AA. A new component that puts text on a fill adds its pair to the list.</li>
            </ul>
          </div>
        </div>
      </section>
    );
  }

  function ThemeBar({ theme, setTheme }) {
    return (
      <div className="b-themebar">
        <div className="b-themebar__in" role="group" aria-label="Board theme">
          <span>Theme</span>
          {['light', 'dark'].map((t) => (
            <button key={t} type="button" aria-pressed={theme === t} onClick={() => setTheme(t)}>{t === 'light' ? 'Light' : 'Dark'}</button>
          ))}
        </div>
      </div>
    );
  }

  // ── Waiting on you: ONLY the open calls, newest first (Giorgio, 2026-10-12). ──
  // Each entry: [id, title, () => the component to mount]. The board mounts ONE view at a time
  // (the URL's #id), because every board at once is ~70,000 elements and the tab runs out of
  // memory and reloads blank (Giorgio's report, 2026-11-11). An entry with no component falls
  // back to mounting the whole calls block.
  const OPEN = [
    ['call-open-mail', 'Where “Open Mail” goes', () => window.KSOpenMail],
    ['call-wt-stocks', 'The Stocks walkthrough', () => window.KSWtStocks],
    ['call-wt-draft', 'The draft room walkthrough', () => window.KSWtDraft],
    ['call-wt-matchup', 'The Matchup walkthrough', () => window.KSWtMatchup],
    ['call-wt-portfolio', 'The Portfolio walkthrough', () => window.KSWtPortfolio],
    ['call-ob-moments', 'Four moments in onboarding', () => window.KSOnboardingMoments],
  ];
  // A section drawn inside another call's view: its #id opens that call, then scrolls to it.
  const ALIAS = { 'rule12-questions': 'rule12-info', 'rule12-copy-call': 'rule12-info' };
  // ── The Archive: every decided call, newest first, stamped. A call moves here the moment
  // its decision is recorded in PRODUCT_RULES. `render` resolves to the section's component. ──
  const ARCHIVE = [
    { id: 'call-sell-to-buy', title: 'Sell one, buy one, from the +', decision: '"yes to all": + asks what to sell, with one statement at the top and circles on the rows; one confirm step with both stocks and "Leftover cash" when there is some; the claim sheet says it the same way; every state in the way. Build follows the BUILD notes in sell-to-buy-1217.jsx.', date: '2026-12-17', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSSellToBuyArchived },
    { id: 'call-sell-to-buy-top', title: 'Selling one to buy another: the top of the list', decision: '"B": one statement, "Slots full. Sell one to buy TEO.", then straight to your stocks. A (the same line, then the incoming stock in its own box) not picked.', date: '2026-12-17', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSSellToBuyTopArchived },
    { id: 'call-lean-home-last', title: 'Home around the draft and the next season', decision: '"yes": no draft time, waiting for managers, the hour before the draft, a draft at risk or postponed, and the next season. Build follows the BUILD block in lean-home-last-1212.jsx.', date: '2026-12-12', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSLeanHomeLastArchived },
    { id: 'call-lean-matchup-more', title: 'The rest of Matchup, the same way', decision: '"yes", the shorter missing-price notice included: before the draft and the season, scoring, a week off, and the playoffs. Build follows the BUILD block in lean-matchup-more-1212.jsx.', date: '2026-12-12', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSLeanMatchupMoreArchived },
    { id: 'call-lean-stocks', title: 'Stocks without the small lines', decision: '"yes", with no price on the stock being claimed: the company alone on each row, claims with no grey line and no "PENDING", and what each holding is worth when you pick what to drop. Build follows the BUILD block in lean-tabs-1212.jsx.', date: '2026-12-12', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSLeanStocksArchived },
    { id: 'call-lean-portfolio', title: 'Portfolio without the small lines', decision: '"yes": the label over the value, "$X per slot at the draft", the Holdings title and "Value · today" go; "N of M slots invested" shows only while a slot is open. Build follows the BUILD block in lean-tabs-1212.jsx.', date: '2026-12-12', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSLeanPortfolioArchived },
    { id: 'call-lean-league', title: 'League without the small lines', decision: '"yes to league": the standings column labels and "Through Week N" go; Schedule loses the playoffs line, "vs" and "Next". Build follows the BUILD block in lean-tabs-1212.jsx.', date: '2026-12-12', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSLeanLeagueArchived },
    { id: 'call-lean-home-more', title: 'The rest of Home, the same way', decision: '"yes to the rest of home": before and during the draft, scoring, a missing price, a week off, opponent not known, out of or missed the playoffs, season over. On a week off and after a playoff loss the card goes and the week tile says it. Build follows the BUILD block in lean-home-more-1212.jsx.', date: '2026-12-12', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSLeanHomeMoreArchived },
    { id: 'call-lean-matchup', title: 'Matchup without the small lines', decision: '"i liked the cleaned up version presented": a finished game shows W or L by each name; the winner band and every "leads by" and "won by" line go; the four tiebreak lines stay. Build follows the BUILD block in lean-matchup-1212.jsx.', date: '2026-12-12', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSLeanMatchupArchived },
    { id: 'call-lean-screens', title: 'Home without the small lines', decision: '"yes to home": no meta line, card header, card lines or section titles; this week\'s tile says the state, the result or the round; before the season the start time stands on the week card. Build follows the BUILD block in lean-screens-1212.jsx.', date: '2026-12-12', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSLeanScreensArchived },
    { id: 'call-cut-list', title: 'Cut every small sentence?', decision: 'Withdrawn, not answered: the default is now cut, so there is no list to judge. Folded into #call-lean-screens.', date: '2026-12-12', rec: null, render: () => window.KSCutListArchived },
    { id: 'call-home-thisweek', title: 'Home’s This week like Matchup', decision: 'Withdrawn, not answered: folded into #call-lean-screens.', date: '2026-12-12', rec: null, render: () => window.KSHomeThisWeekArchived },
    { id: 'call-score-sides-c', title: 'Crest and score, then the name', decision: 'Yes to the layout, with two lines cut: "almost, i dont like the \"ordered by wednesday closed\" or \"blank leads by X amount\" ... no more of that". Build follows the BUILD block in number-fit-1211.jsx.', date: '2026-12-11', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSScoreSidesCArchived },
    { id: 'call-crest-inset', title: 'Every symbol inside its crest', decision: '"yes": a symbol\'s ink stays at least 1.5 grid units inside the gold border; Top Scorer, Draft Day, Wooden Spoon, Veteran, First Win and Playoff Bound drawn smaller and higher (drawings unchanged); the other 14 unchanged. Build follows the BUILD block in crest-inset-1211.jsx.', date: '2026-12-11', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSCrestInsetArchived },
    { id: 'call-score-sides', title: 'Both sides of the scoreboard built the same', decision: 'Neither A nor B: he sent ESPN\'s Matchup, "this is espn look, lets emulate this. badge and score then the longer username below". Redrawn as #call-score-sides-c.', date: '2026-12-11', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSScoreSidesArchived },
    { id: 'call-number-fit', title: 'The gap inside a box, and a number too big for it', decision: '"B": nothing in a box within 8 pt of its edge (letters to border); amounts side by side are one size; an amount that won\'t fit at 80% of its size loses its cents (−$12,793); boxes keep their size; season tiles 54 -> 72 pt. Build follows the BUILD block in number-fit-1211.jsx. A not picked.', date: '2026-12-11', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSNumberFitArchived },
    { id: 'call-info-fill', title: 'The “i” pop-ups in the square card', decision: '"A, i hate the fact that B is just all words": one page, the line with the picture filling the 370 x 370 card, no dots (replaces the 11-11 two pages). Build follows the BUILD block in info-fill-1210.jsx. B not picked.', date: '2026-12-10', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSInfoFillArchived },
    { id: 'call-walkthrough-fill', title: 'One square card, every page filling it', decision: '"yes, ok to drop the headings": one 370 x 370 card, centred, the same on every page of all four walkthroughs; each picture fills what the words leave; Matchup 1 = the week as a race; Matchup 2 drops "WEEK 3" and "AFTER THE REGULAR SEASON". Build follows the BUILD block in walkthrough-fill-1210.jsx.', date: '2026-12-10', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSWtFillArchived },
    { id: 'call-walkthrough-size', title: 'The walkthrough card’s one size', decision: 'Neither: "there shouldnt be weird white space ... the second card is basically all white space, cant happen". One fixed, more square card stays; every page is redrawn to fill it evenly (#call-walkthrough-fill). A (a third, pages scroll) and B (fits the tallest page) not picked.', date: '2026-12-10', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSWtSizeArchived },
    { id: 'call-credit-line', title: 'Where “Market data provided by Alpaca” sits', decision: '"B": with the chart, under the 1W…YTD row; only the reason under a greyed button; the credit scrolls at large sizes. Every stock sheet. Not build 18. A (as today) not picked.', date: '2026-12-09', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSCreditLineArchived },
    { id: 'call-intro-cards', title: 'The three intro cards', decision: '"B, put it in build 18": One line, a chart line running through all three cards (you and a friend race to Friday\'s close, yours wins). A (Stage) not picked; "W" the one new mark, "VS" not used.', date: '2026-12-09', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSIntroCardsArchived },
    { id: 'call-pending-label', title: 'The “PENDING” label on Claims', decision: '"A": keep it, as today. Remove not picked; no change to the build.', date: '2026-12-09', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSPendingLabelArchived },
    { id: 'call-claims-swipe', title: 'Swipe left to remove a claim', decision: '"yes, put it in build 18", with "the trash icon needs to be centered and the whole operation needs to be formatted and work cleanly": no Cancel; swipe left for a red Delete with a trash mark, centred; drag lines only with two or more claims; a one-time peek (REMOVED 2026-12-12: "yes remove it"; the swipe stays).', date: '2026-12-09', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSClaimsSwipeArchived },
    { id: 'call-claims-waiting', title: 'A claim on a stock with no live price yet', decision: '"yes that\'s the rule": the claim waits and fills the minute a real price appears, at the latest the Monday 6:30 AM PT open; one grey line, "Selling KO · fills by Mon 6:30 AM PT" ("by" approved). B (fails) not picked.', date: '2026-12-09', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSClaimsWaitingArchived },
    { id: 'call-one-get-started', title: 'One “Get started”', decision: '"A", "We can use the word next": the last intro card\'s button says "Next"; the next screen keeps its "Get started" heading. B (drop the heading) not picked.', date: '2026-12-09', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSOneGetStartedArchived },
    { id: 'call-week-picture-end', title: 'The week picture on a London phone', decision: 'B: "it just needs to reflect the week window". A shorter "Sat" piece after Friday, when the last day the line prints is Saturday. A (ends on Friday) not picked.', date: '2026-12-08', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSWeekPictureEndArchived },
    { id: 'call-week-picture', title: 'The week picture when the week starts on Sunday', decision: '"B since it opens on sunday": a shorter "Sun" piece before Monday, when the first day the line prints is Sunday. A (Monday to Friday) not picked.', date: '2026-12-08', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSWeekPictureArchived },
    { id: 'call-hours-quotes', title: 'A price worked out from quotes', decision: '"A": no label; it looks like any live price. "From live buy and sell quotes" not approved. B (a label) not picked.', date: '2026-12-05', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSHoursQuotesArchived },
    { id: 'call-hours-waiting', title: 'A stock waiting for a price at night', decision: '"A": at the price, "Last trade 12:58 PM PT"; "Buying waits for a live price." under the button; the raced-tap refusal "WDFC has no live price right now." All approved as drawn. B (at the button) not picked.', date: '2026-12-05', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSHoursWaitingArchived },
    { id: 'call-hours-today', title: 'What \u201ctoday\u201d counts at night', decision: '"B": two lines, as brokers show it; "today" is the regular session\u2019s change and a second line counts "since the close" (approved). A (one line by trading day) not picked.', date: '2026-12-05', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSHoursTodayArchived },
    { id: 'call-hours-week', title: 'The two lines that name the week\u2019s open', decision: '"A": say the times, both lines as drawn ("Your week runs Sun 6:00 PM to Fri 5:00 PM PT. Best performance wins." / "Scoring starts Sun 6:00 PM PT."). Times follow the phone\u2019s time zone in build 18. B (no day or time) not picked.', date: '2026-12-05', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSHoursWeekArchived },
    { id: 'call-walkthrough-sell', title: 'The picture under \u201cSell any time\u201d', decision: '"B": the sell line, the AMGN row with the red \u2212 (the mark the other sale pages use). A (the + as built in #667) not picked.', date: '2026-12-05', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSWalkSellArchived },
    { id: 'call-hours-claims', title: 'The day a Sunday-evening claim is listed under', decision: '"A": the day it happened (Sunday); on the longer hours the claims report runs Sun\u2013Thu. Claims fill on Sunday, when trading first opens for the week. B (the trading day) not picked.', date: '2026-12-05', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSHoursClaimsArchived },
    { id: 'call-crest-earned', title: 'A crest earned later', decision: '"B": the crest sheet opens by itself and the crest turns over in its place (locked grey to earned); it closes like every sheet. A (its own moment) not picked. Same words, date and Wear as a tapped crest. Timing, "yes": never over the draft room, an open sheet, or a trade or claim in progress; it waits until Home, League or Profile, then opens once.', date: '2026-12-03', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSCrestEarnedArchived },
    { id: 'call-crest-standard', title: 'The standard crest in the logo\u2019s colours', decision: '"A": the app icon\u2019s colours, three green-to-teal bars on a white shield, no gold rim. B (the in-app mark, tallest bar in the accent) not picked. The bars stand as drawn (the icon\u2019s own green, not darkened).', date: '2026-12-03', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSCrestStandardArchived },
    { id: 'call-crest-set', title: 'The 21 crest icons', decision: '"the standard crest should be in our logo colors, our brand logo. approve the rest". The 20 earned icons approved as drawn (coloured by kind, gold rim; no redraw). The standard crest: the logo\u2019s colours, settled as A on #call-crest-standard. Names approved separately ("yes to all"); the lines under them still open.', date: '2026-12-03', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSCrestSetArchived },
    { id: 'call-crest-info', title: 'Tap a crest to see what it means', decision: '"A" and "should say wear", then "Yes to both". A: a tapped crest opens as a bottom sheet (B, opens in place, not picked). "Wear" approved as drawn. The quieter Crests screen (crests only, by kind) and the four headings "Firsts", "In season", "End of season", "Across seasons" approved. Later the same day: the standard row\u2019s heading "Standard" (A) and the date "Earned Nov 9, 2026" (C).', date: '2026-12-03', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSCrestInfoArchived },
    { id: 'call-equal-open', title: 'Equal stakes at a glance', decision: 'Yes: each phone reads alone \u2014 the stock, the slot that pays as a ticked row ("TSLA slot" and its cash; the oldest when there are several in build 18), Claim; a full roster shows the drops.', date: '2026-12-01', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSEqualOpenArchived },
    { id: 'call-claims-app', title: 'The claim composer and the report\u2019s days', decision: 'Composer: "yes, C." (a drop only when needed, no "From your budget", case 3\u2019s line above the drops). Day picker: "A" (opens in place; C not picked). Words settled on #call-claims-short, #call-budget-noun, #call-tier-line, #call-equal-open.', date: '2026-12-01', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSClaimsAppArchived },
    { id: 'call-claims-short', title: 'A drop that doesn\u2019t cover the stock', decision: 'B: only the drops whose sale would cover the stock are offered; "Selling any one stock won\u2019t cover AMGN." when none does; A\u2019s "Selling {drop} won\u2019t cover {symbol}." only as the rare fallback when the server says no at review; a stock with no last close still offered. A not picked.', date: '2026-12-01', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSClaimsShortArchived },
    { id: 'call-budget-noun', title: 'What replaces \u201cbudget left\u201d', decision: 'A: "remaining budget", in all four places on main (costsMoreThanBudget, overBudget, draftRoom over_budget, budgetLeftAfter: "Remaining budget after") and case 3\u2019s line. B ("remaining balance") not picked.', date: '2026-12-01', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSBudgetNounArchived },
    { id: 'call-tier-line', title: 'The line when no drop makes room', decision: 'A: "None of your stocks is in a slot {symbol} fits." in every league with slot rules (true whatever blocked it). B (naming the category) not picked.', date: '2026-12-01', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSTierLineArchived },
    { id: 'call-walkthrough-form', title: 'How a walkthrough looks, and where its button sits', decision: '"pop up A, info C". A: the walkthrough is the existing info popup (a line and a picture per page, dots, x). C: the "i" in the top bar, left of his mark (over the recommended D). How C fits the same-bar rule (only on tabs with a walkthrough? the draft room\u2019s spot) is with the Planner.', date: '2026-12-01', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSWalkthroughFormArchived },
    { id: 'call-crest-bear', title: 'The worst-week bear', decision: '"B". The worst-week bear is the friendly face, drawn new for us in our honey and dark brown (his picture was a reference for the character only). A, the walking bear, not picked.', date: '2026-11-26', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSCrestBearArchived },
    { id: 'call-crest-nameless', title: 'Crests where no name is beside them', decision: '"crests where no name is beside them B with names". B: Members on the pre-draft Home shows each crest with the manager\u2019s first name under it (yours first, in your colour). A (crests alone) not picked. Your mark top right takes your crest; the invite arrival and takeover landing keep today\u2019s mark; the draft-order "i" picture keeps example initials. No new words.', date: '2026-11-25', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSCrestNamelessArchived },
    { id: 'call-crest-collection', title: 'Your crests in Profile, and their words', decision: '"your crests in Profile, and their words 2", then "let me clear that up, B crest row and A crest reveal". B: a "Crests" row on Profile opening its own screen (the worn crest large on top, the eight below, locked in grey). A not picked. The WORDS are not approved: every word on the board is still a proposal, open for his yes.', date: '2026-11-25', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSCrestCollectionArchived },
    { id: 'call-crest-reveal', title: 'The crest reveal', decision: '"crest reveal 1", then "let me clear that up, B crest row and A crest reveal" (A = the first version). 1: on "You\u2019re in" today\u2019s tick turns over like a coin into your crest (1.4 s), a haptic as it lands; tap to skip; Reduce Motion shows the crest simply there. No sound unless he asks. 2 (the crest rising in light) not picked.', date: '2026-11-25', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSCrestRevealArchived },
    { id: 'call-crest-look', title: 'What a crest looks like', decision: '"i like A the most". A, the shield (one outline for all, the field split, a symbol on top), over the recommended C. B (Roundel) and C (Patch) not picked. The full set must still differ by more than colour (split, symbol, light against dark), mark earned crests inside the shield, and pass a greyscale check; your mark keeps the blue ring.', date: '2026-11-25', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSCrestLookArchived },
    { id: 'call-league-activity', title: 'What went through, the way ESPN shows it', decision: '"A, and yes to the words". ESPN\u2019s two screens: a new Activity tab on League (every buy and sell, newest first, under its day) with a "Claims report" row opening a day picker and one card per manager in the order served, "Priority: 1st", Bought and Sold. Approved words: Activity; Bought, Sold; "Priority: 1st"; Claims report; "No buys or sells yet." B\u2019s "Claims" heading is not used.', date: '2026-11-23', rec: 'PRODUCT_RULES (the Planner, e71ed163)', render: () => window.KSLeagueActivityArchived },
    { id: 'call-claims-order', title: 'Ordering your claims, and the claim that can\u2019t run', decision: '"A", then "we dont need to notify or have messages for claims that didnt go through. here is the espn league activity and waiver report screens." Reorder A: the grip (drag it, or press and hold the row), "Move up"/"Move down" for VoiceOver. Sections 3 (the endings) and 4 (the notifications) overruled as drawn: no notification and no message for any claim that didn\u2019t go through; "SHOP not bought", "Your DIS was already sold for AMGN." and "Your DIS paid for SHOP instead." not approved. Only "AMGN is yours" / "$187.20 at the open \u00b7 paid by selling DIS" stays. What went through is shown the ESPN way (#call-league-activity).', date: '2026-11-23', rec: 'PRODUCT_RULES (the Planner, 109d8d24)', render: () => window.KSClaimsOrderArchived },
    { id: 'call-search-star', title: 'The star in search results', decision: '"no star for something you own. its in your portfolio so shouldnt need to be in the watchlist too". A star on a free stock, "Owned by \u2026" and "No free slot"; none on "You own this" (overruling the board\u2019s star on it) or "Not in this league\u2019s list". It holds everywhere: no Save on the sheet of a stock you own; Watching never lists one.', date: '2026-11-23', rec: 'PRODUCT_RULES (the Planner, planner/rules-1123-own-star)', render: () => window.KSSearchStarArchived },
    { id: 'call-stocks-tab-lists', title: 'The Stocks tab\u2019s lists', decision: '"yes to all the words": Available, Watching, Top movers, "Star a stock to watch it here.", "No claims pending.", "+11.2% Fri" and "MON 9:30 AM ET", on the board as drawn (the switch, the star, Watching, claiming after the close in the palette\u2019s rust brown, Claims with the waiver order on its first row, Top movers). Later the same day (2026-11-23, "ok then b"): a Watching row for a stock that can\u2019t be bought reads "Not in this league\u2019s list" (search\u2019s line), not the drawn "No longer tradable"; a stock you own gets no star and never appears in Watching (#call-search-star).', date: '2026-11-22', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSStocksTabListsArchived },
    { id: 'call-result-colour', title: 'W, L and T colours outside the recap', decision: '"A and keep blue". Letters A: W, L and T bold in the normal ink on Home\u2019s season tiles, League \u203a Schedule and the Matchup \u201ci\u201d popup, as in the recap; the money keeps its sign colour. Banner 1: a week you won stays blue (your colour). No new words.', date: '2026-11-20', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSResultColourArchived },
    { id: 'call-tiebreak-words', title: 'The words when dollars don\u2019t decide a week', decision: 'The line: A, the winner first ("Paolo M. won the tiebreak, +1.76% to +0.74%"); the words wait on the server storing why a week was decided. The recap row: his own option, neither 1 nor 2: W, L and T in bold neutral ink, the figure keeps its sign colour, no reason word on the row (built, #574).', date: '2026-11-19', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSTiebreakWordsArchived },
    { id: 'call-yellow', title: 'The yellow warnings', decision: 'A: the teal tint, in all five kinds of place (the refusal panel, Home\u2019s \u201ccan\u2019t start yet\u201d card and its stepper ring, the stake-mode note, a TBD draft time, the draft search\u2019s badge). Only the three warning colours change, both themes. The gold medal and the Property colour stay. No new words.', date: '2026-11-19', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSYellowArchived },
    { id: 'call-ticker-disc', title: 'A long ticker in its round badge', decision: 'A: the badge stays the same round size on every row and only its text shrinks to fit a long ticker (about 9pt for GOOGL), written in full; the one exception to the 11pt smallest-text rule. Holdings, the Stocks list and search. No new words.', date: '2026-11-19', rec: 'PRODUCT_RULES (#562, the Planner)', render: () => window.KSTickerDiscArchived },
    { id: 'call-matchup-after', title: 'The Matchup tab after the season', decision: 'Superseded: neither A nor B. He wants a season recap (the weeks listed, each opening that week\u2019s matchup); the Planner is mocking it with him as its own call.', date: '2026-11-18', rec: 'PRODUCT_RULES (#551, the Planner)', render: () => window.KSMatchupAfterArchived },
    { id: 'call-stocks-finished', title: 'The Stocks tab in a finished season', decision: 'A: no "+" on the rows and no Buy (and no line) on a stock\u2019s sheet; the list stays to browse.', date: '2026-11-18', rec: 'PRODUCT_RULES (#551, the Planner)', render: () => window.KSStocksFinishedArchived },
    { id: 'call-stocks-icon', title: 'The Stocks tab\u2019s icon', decision: 'B: the storefront (Ionicons storefront-outline / storefront).', date: '2026-11-18', rec: 'PRODUCT_RULES (#551, the Planner)', render: () => window.KSStocksIconArchived },
    { id: 'call-stocks-list', title: 'The Stocks tab\u2019s list', decision: 'A + C: the "+" at the left of each row (opens the sheet and its review), search as the first icon in the chip row. The star and claims wait for the October plan.', date: '2026-11-18', rec: 'docs/plans/2026-11-18-stocks-tab.md (part 2)', render: () => window.KSStocksListArchived },
    { id: 'call-slot-check', title: "A slot that can't be filled", decision: 'B: the check runs by itself ("Check availability" goes); a short slot shows its line in red on the slot and Create league (and League settings\u2019 Save) stays grey until it can be filled; a failed check never blocks.', date: '2026-11-17', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSSlotCheckArchived },
    { id: 'call-create-close', title: 'Closing Create league from any step', decision: 'A: a \u00d7 at the top right of every step closes the whole flow at once, no question; "\u2039 Back" stays top left, "Step N of 4" moves to the centre; step 1\u2019s "Cancel" becomes the \u00d7 (VoiceOver "Close").', date: '2026-11-17', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSCreateCloseArchived },
    { id: 'call-range-gain', title: 'The gain beside each chart', decision: 'Words A ("past week" \u2026 "since the draft", "this year"); player card B: two figures (Price, Week gain) and the range\u2019s gain above the chart, "+$54.60 (+41.42%) past 6 months".', date: '2026-11-17', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSRangeGainArchived },
    { id: 'call-season-predraft', title: 'Season on a stock before the draft', decision: 'B and D: before the draft Season is greyed in its place on the stock sheet (not hidden); a stock chart greys any range longer than its trading history (a recent IPO\u2019s 3M, 6M, YTD).', date: '2026-11-17', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSSeasonPredraftArchived },
    { id: 'call-chart-default', title: 'Which range each chart opens on', decision: 'B: "go with B". Portfolio and the player card open on Season; the stock sheet (a stock you\u2019re shopping for) opens on 1W.', date: '2026-11-17', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSChartDefaultArchived },
    { id: 'call-gain-format', title: 'One number or two beside a chart', decision: 'A: both, the percent in brackets, "+$54.60 (+41.42%) past 6 months", on every chart; with the period words he liked (Words A of #call-range-gain).', date: '2026-11-17', rec: 'PRODUCT_RULES (the Planner)', render: () => window.KSGainFormatArchived },
    { id: 'call-range-too-long', title: 'Portfolio ranges longer than the league', decision: 'B, ruled before the board reached him: "grey out the ranges longer than the league has existed". The Portfolio graph only; stock charts were not asked.', date: '2026-11-17', rec: 'PRODUCT_RULES (#495, the Planner)', render: () => window.KSRangeTooLongArchived },
    { id: 'call-dead-links', title: 'The dead password link and the “Nothing here” page', decision: 'B: both in the dead-end family\u2019s form with one short line each: "This link didn\u2019t work." + "It may have been opened on a different device." (new words, approved), and "Nothing here." + "This link is old or incomplete."', date: '2026-11-16', rec: 'PRODUCT_RULES (the Planner\u2019s 11-16 batch)', render: () => window.KSDeadLinksArchived },
    { id: 'call-blockers-card', title: 'The commissioner\u2019s “can\u2019t start yet” card', decision: 'A: no line under "The draft can\u2019t start yet"; both sentences go, the consequence included. The tag, the heading and the blocker rows stay. Removal only.', date: '2026-11-16', rec: 'PRODUCT_RULES (the Planner\u2019s 11-16 batch)', render: () => window.KSBlockersCardArchived },
    { id: 'call-draft-turn', title: 'The turn card while someone else picks', decision: 'B: "Round 2 of 6 \u00b7 Pick 11" as the card\u2019s small label above "Sofia is up", one line about you under it; after your pick "You took NVDA \u00b7 you\u2019re up in 3 picks" in your colour. No new words.', date: '2026-11-16', rec: 'PRODUCT_RULES (the Planner\u2019s 11-16 batch)', render: () => window.KSDraftTurnArchived },
    { id: 'call-queue-card', title: 'The queue card', decision: 'B: the search becomes the queue list\u2019s last row, "+ Search by ticker or name" in the accent colour, no box; a tap turns it into the field in place, with the same results. No new words.', date: '2026-11-16', rec: 'PRODUCT_RULES (the Planner\u2019s 11-16 batch)', render: () => window.KSQueueCardArchived },
    { id: 'call-draft-card', title: 'The draft card before the draft', decision: 'B: the time folds into the label, nothing under the countdown: "Draft \u00b7 Sat, Nov 14 \u00b7 6:44 PM ET", then once the room opens "Draft room open \u00b7 12:48 PM ET". Both labels approved as copy.', date: '2026-11-16', rec: 'PRODUCT_RULES (the Planner\u2019s 11-16 batch)', render: () => window.KSDraftCardArchived },
    { id: 'call-buy-top', title: 'The top of Buy a stock', decision: 'B: the back arrow and the search field on one top row; no "Buy a stock" title and no league pill on this page; VoiceOver keeps "Portfolio". The empty field\u2019s words may end in "\u2026" at his size (accepted). No new words.', date: '2026-11-16', rec: 'PRODUCT_RULES (Buy a stock: the top of the screen is too crowded)', render: () => window.KSBuyTopArchived },
    { id: 'call-refusal-family', title: 'The other dead-end screens, in the taken screen\u2019s form', decision: 'Signed off ("all screens look good"): every dead end on a takeover or invite link is a picture, the sentence as the heading, at most one line under it (a two-sentence refusal split at its full stop; the line capped at 2x), and the way out docked; no yellow panel. Words unchanged.', date: '2026-11-12', rec: 'PRODUCT_RULES (Every dead end on a takeover or invite link takes the same form)', render: () => window.KSRefusalFamilyArchived },
    { id: 'call-sheet-bar', title: 'The top bar on League settings (and every tall sheet)', decision: 'B, "and no, hitting back or x just closes it": a solid bar, \u00d7 at the left, the league\u2019s name with the pencil as the title, Save at the right (grey until a change); no pinned Save at the bottom. Closing never asks; unsaved changes are dropped. Read-only sheets get \u00d7 only. No new words.', date: '2026-11-12', rec: 'PRODUCT_RULES (A sheet\u2019s top must not be a stuck block that cuts text, the top-bar amendment; League settings opens on the league\u2019s own name)', render: () => window.KSSheetBarArchived },
    { id: 'call-sheet-top', title: 'The floating close on tall sheets (never signed off)', decision: 'Superseded: Giorgio sent the ESPN league-manager screens instead ("i like the idea of having the top left being a back or close button and the top right being the save button. it is greyed out until you make a change and then you click save when it populates"). The top bar is the open call #call-sheet-bar.', date: '2026-11-12', rec: 'PRODUCT_RULES records it when the bar is decided', render: () => window.KSSheetTop },
    { id: 'call-settings-top', title: 'The top of League settings', decision: 'C: the league\u2019s own name is the title, beside the floating close; no "League settings" heading or "League name" label at the top. The commissioner (before the draft) gets a pencil and renames in place, saved by the one "Save changes"; a member sees the name with no pencil. No new words.', date: '2026-11-12', rec: 'PRODUCT_RULES (League settings opens on the league\u2019s own name)', render: () => window.KSSettingsTopArchived },
    { id: 'call-leave-below-four', title: 'The Leave sheet in a league of four', decision: 'B: when your leave takes the league below four, the sheet drops "{commissioner} chooses whether to go ahead with one fewer team or invite someone new." and keeps only the rejoin line; with no draft time, the title and the two buttons. Five or more unchanged. No new words.', date: '2026-11-12', rec: 'PRODUCT_RULES (The Leave sheet when your leave takes the league below four)', render: () => window.KSLeaveBelowFourArchived },
    { id: 'call-waiting-card', title: 'The draft order card while it waits, at 4 or more managers', decision: 'B: no card until the order exists; the countdown, then your queue. The order card appears when the order is set; below 4 the card keeps "N of 4 managers" (it has no bar). No new words.', date: '2026-11-11', rec: 'PRODUCT_RULES (No draft order card while it waits, at 4 or more)', render: () => window.KSWaitingCardArchived },
    { id: 'call-limit-lines', title: 'The Season step\u2019s two limit lines: keep them or drop them too', decision: 'B: both go ("2 to 6, up to your expected managers", "At least 5 weeks, so every team plays every other team once."). A stepper at its end just greys out, with nothing beside it and nothing added to the Playoff teams i; this overrides "disabled with the reason beside it" for steppers at their ends.', date: '2026-11-11', rec: 'PRODUCT_RULES (The Season step: Steppers at their ends, no line; Nothing tappable does nothing)', render: () => window.KSLimitLinesArchived },
    { id: 'call-managers-limit', title: 'The line under Managers at 4 and at 16', decision: 'Neither: no line. \u2212 greys out at 4 and + at 16, with nothing beside them ("no one wants to run something as a bunch of tiny little subheaders"; extra explanation belongs behind a tap).', date: '2026-11-11', rec: 'PRODUCT_RULES (The Season step: Managers at 4 and 16, no line)', render: () => window.KSManagersLimitArchived },
    { id: 'call-queue-save', title: 'Your queue: a Save button, or saves as you go', decision: 'B: every add, remove or reorder saves on its own; no "Save queue", no "Not saved yet."; a failed save shows "Your queue couldn\u2019t be saved." in place with "Try again". No new words.', date: '2026-11-11', rec: 'PRODUCT_RULES (Your queue saves as you go)', render: () => window.KSQueueSaveArchived },
    { id: 'rule12-info', title: 'The i: a popup for a choice we defined (your tweak to the sweep)', decision: 'Two pages (B), just the dots; the popup lines and the pictures\u2019 spoken descriptions approved as written; Rounds gets no i (1A); the league-name line cut (3B); the lines name what decides the winner (4A), Duration by dollars; Duration\u2019s i on hold until Duration is built.', date: '2026-11-11', rec: 'PRODUCT_RULES (the "i" popup entries under rule 12)', render: () => window.KSRule12InfoArchived },
    { id: 'rule12-sweep', title: 'Every heading in the app, without the lines that explain it (rule 12)', decision: 'All of it, screen by screen as drawn, with the i for a choice we defined. Later corrections: the queue keeps "Save queue" until it saves as you go; the at-risk card keeps "Fix these before \u2026" (step 25).', date: '2026-11-10', rec: 'PRODUCT_RULES (rule 12; Optional context for a choice we defined)', render: () => window.KSRule12SweepArchived },
    { id: 'call-deleted-leaver', title: 'Two lines on the "draft can\u2019t start yet" card: who left, and the deadline\u2019s day', decision: '(a) A: a deleted account that leaves before the draft reads "A manager left the league". (b) B, over the recommended A: the deadline always names its day, today included ("before 6:30 PM ET today / tomorrow / on Tue, Nov 17"), in the tag and the line.', date: '2026-11-11', rec: 'PRODUCT_RULES (A deleted account that leaves before the draft is "A manager"; A draft deadline always names its day), plan #355', render: () => window.KSDeletedLeaverArchived },
    { id: 'call-type-step', title: 'The League type, now that only Matchup is offered', decision: 'A: the card stays, with Matchup as its one option, already selected, and its i; Duration rejoins it when it comes back. No new words.', date: '2026-11-11', rec: 'PRODUCT_RULES (The League type card stays, with Matchup alone)', render: () => window.KSTypeStepArchived },
    { id: 'call-season-step', title: 'The Season step in Create league', decision: 'B: three identical steppers ("11 wks"), no line under any label; a season strip (one tile per week, the playoff weeks named WC / SF / F, "Wk 1" to the last week) and the bye line; a limit\'s reason shows only at the limit. The sweep of the other screens is not yet decided.', date: '2026-11-10', rec: 'PRODUCT_RULES (The Season step in Create league)', render: () => window.KSSeasonStepArchived },
    { id: 'call-below-four', title: 'When a league drops below 4 before its draft', decision: 'B: below 4, one card (who left, "Fewer than 4 teams have joined.", the invite code and Share), no "Move forward"; at 4 or more, unchanged. "Invite someone to take their place" approved.', date: '2026-11-10', rec: 'PRODUCT_RULES (Below 4, there is nothing to move forward with)', render: () => window.KSBelowFourArchived },
    { id: 'call-draft-clock', title: 'The clock while you search', decision: 'A: while it is your pick and the clock card is off the screen, a small clock pinned at the top (the ring, the seconds, "Your pick"). "Your pick" approved with A.', date: '2026-11-06', rec: 'PRODUCT_RULES (The clock while you search)', render: () => window.KSDraftClockArchived },
    { id: 'call-top-bar', title: 'The top bar', decision: 'A and A: the avatar on every tab (Portfolio too), no phase chip in the bar; the bar scrolls away with the page, with a short fade behind the clock once scrolled. No new words.', date: '2026-11-06', rec: 'PRODUCT_RULES (The top bar)', render: () => window.KSTopBarArchived },
    { id: 'call-queue-row', title: 'The queue row', decision: 'A: like the draft room\'s search. The ticker over the company name (cut with "…" when long), the price on the ticker\'s line; the ticker is never cut; "–" when a price is missing. "Prices at Wednesday\'s close." approved (copy, 2026-11-05).', date: '2026-11-05', rec: 'PRODUCT_RULES (The queue row)', render: () => window.KSQueueRowArchived },
    { id: 'call-home-chart', title: 'The chart on Home', decision: 'A: no chart. This week moves up under the hero; then "Your season", one tile per week (W / L and your score, this week outlined, the weeks ahead with who you play); then Standings. "Your season" and "Wk N" approved as written.', date: '2026-11-03', rec: 'PRODUCT_RULES (No chart on Home) · PR #320', render: () => window.KSHomeChartArchived },
    { id: 'call-del-label', title: 'A deleted manager\'s seat label', decision: 'B, "Open team" (changed 2026-11-06; it was A, "Former manager", from 2026-10-21), with the default avatar (never initials), in the secondary text colour, everywhere a name would be, past seasons included. The takeover question and push say "the open team".', date: '2026-10-21', rec: 'PRODUCT_RULES (Account deletion)', render: () => window.KSDelLabelArchived },
    { id: 'call-del-screen', title: 'How the delete screen explains what happens', decision: 'B: "This deletes your account right away." then one line per league (including the one before its draft); the new strings "Use as written".', date: '2026-10-21', rec: 'PRODUCT_RULES (Account deletion)', render: () => window.KSDelScreenArchived },
    { id: 'call-del-find', title: 'Where "Find a new manager" sits', decision: 'B: a pill on the seat\'s Members row; the standings row stays uniform and opens the seat\'s team view, where it is the commissioner\'s button.', date: '2026-10-21', rec: 'PRODUCT_RULES (Account deletion)', render: () => window.KSDelFindArchived },
    { id: 'call-ob-arrival', title: 'The invite arrival before sign-in', decision: 'B with C1: before sign-in, only "{inviter} invited you to {league}" and the three sign-ins (the no-sign-in preview returns only the name, the inviter and the refusal reason); the facts (Managers, Stakes, Season; the web adds Draft) move to "You\'re in {league}". A dead link shows only the panel and "Sign in".', date: '2026-10-14', rec: 'PRODUCT_RULES (Onboarding)', render: () => window.KSObArrivalArchived },
    { id: 'call-ob-cards', title: 'The three onboarding cards\' scenes', decision: 'B: the real screens (the draft squares, the Matchup scoreboard with the lead changing, FINAL with the real scoreboard). The titles stay as approved on 2026-09-29.', date: '2026-10-14', rec: 'PRODUCT_RULES (Onboarding)', render: () => window.KSObCardsArchived },
    { id: 'call-ob-username', title: 'The suggested username\'s style', decision: 'None of the three drawn: an Xbox-style gamertag, an adjective or word + an animal + digits ("HelpfulHornet151"), never a first name or anything from Apple, Google or the email. "You can change it later in Profile." approved.', date: '2026-10-14', rec: 'PRODUCT_RULES (Onboarding)', render: () => window.KSObUsernameArchived },
    { id: 'call-share-locked', title: 'The invite code\'s Share while teams are locked', decision: 'B: Share is hidden while teams are locked (from an hour before the draft until the season ends); the code stays visible; Share is back at renewal and before the draft. The commissioner too.', date: '2026-10-13', rec: 'PRODUCT_RULES (on feat/gn-w4-league)', render: () => window.KSShareLockedArchived('B', <li><b>Decided by Giorgio (2026-10-13): B</b>, from this image: Share hidden while teams are locked, the code still shown, for the commissioner as for everyone.</li>) },
    { id: 'call-draft-auto', title: 'Marking an auto-pick on the draft board', decision: 'A, as built: no tag on an auto-picked square ("no auto tag"). The card, the pick log and VoiceOver still say it.', date: '2026-10-13', rec: 'PRODUCT_RULES (on feat/gn-w4-draft)', render: () => window.KSDraftAutoArchived },
    { id: 'call-mx-order', title: 'Saying why the Matchup rows are in this order', decision: 'B: one small line over the rows, "Ordered by Wednesday\'s close" (the last close whose trading has ended; "Thursday\'s close" from that evening).', date: '2026-10-13', rec: 'PRODUCT_RULES (Matchup: four states)', render: () => window.KSMxCalls.order },
    { id: 'call-mx-empty', title: 'How an empty slot reads', decision: 'B: the empty half keeps its row, with a dashed edge and "Empty"; yours keeps your shade.', date: '2026-10-13', rec: 'PRODUCT_RULES (Matchup: four states)', render: () => window.KSMxCalls.empty },
    { id: 'call-mx-bye', title: 'The bye week', decision: 'B: your half of the scoreboard, "Bye week" in the opponent\'s half, the shipped "Bye week · no result" line, then your stocks in one column.', date: '2026-10-13', rec: 'PRODUCT_RULES (Matchup: four states)', render: () => window.KSMxCalls.bye },
    { id: 'call-mx-withheld', title: 'A final whose stock-by-stock results can\'t be shown', decision: 'B: "Stock-by-stock results aren\'t available for this week." and both lineups as ticker and company, no figures, draft order, your side shaded.', date: '2026-10-13', rec: 'PRODUCT_RULES (Matchup: four states)', render: () => window.KSMxCalls.withheld },
    { id: 'call-shading', title: 'The Matchup shading, and the 11 category names', decision: 'B: your side is always shaded in your colour, win or lose ("it\'s you … Not whoever\'s winning"); no row-winner lighting. The 11 categories with their short names and 3-letter codes as drawn.', date: '2026-10-12', rec: 'docs/rules-redesign-decisions', render: () => window.KSShadingArchived },
    { id: 'call-redesign-answers', title: 'The redesign\'s open questions', decision: '"Go with your recommendations": cyan your turn; "Since the draft"; the Portfolio chart; two end dates on Home; price per share; the navy clock cell; the owner\'s avatar on the card; 1.3, one build.', date: '2026-10-12', rec: 'docs/rules-redesign-decisions', render: () => window.KSRedesignAnswers },
    { id: 'call-direction', title: 'The direction', decision: 'A, Game Night, for Home, Matchup, Standings and Portfolio; the draft tiles take Broadcast\'s line at the bottom; no small lines on rows; the centre column empty. B closed ("doing a little too much"), C closed ("a little too robotic").', date: '2026-10-12', rec: 'docs/rules-direction-game-night', render: () => window.KSDirectionsArchived },
    { id: 'call-row-order', title: 'The order of the Matchup rows', decision: 'Best week first; slotted leagues (categories and price tiers) grouped by slot; re-ordered at each market close, never live.', date: '2026-10-12', rec: 'PR #229 (rules) · #230 (board)', render: () => window.KSRowOrder },
    { id: 'call-calm-home', title: 'A calmer Home', decision: 'A, same content, calmer, in every state as drawn.', date: '2026-10-12', rec: 'PR #218 (rules) · #219 (board) · #222 (build)', render: () => window.KSHomeCalm },
    { id: 'call-leaver-names', title: 'Managers who left, in past seasons', decision: 'A with frozen names: they stay named in the seasons they played, frozen as they were when they left.', date: '2026-10-11', rec: 'PR #203 (rules) · #204 (board)' },
    { id: 'call-join-commissioner', title: "The commissioner's name before you join", decision: 'A: the Join preview names nobody, not even the commissioner.', date: '2026-10-11', rec: 'PR #202' },
    { id: 'call-medals', title: 'Who gets the gold once the season is over', decision: 'A: medals follow the playoffs; records stay the regular season\'s.', date: '2026-10-10', rec: 'PR #191' },
    { id: 'call-sell-from-search', title: 'Selling a stock you own, found through search', decision: 'A: a stock you hold can be sold from any sheet, search included.', date: '2026-10-10', rec: 'PR #188 (rules) · #190 (board)' },
    { id: 'call-watchlist', title: 'The watchlist and daily claims', decision: 'C, plus rulings (a)–(d): a Watchlist tab in Buy a stock and "Watching" on Portfolio; claims while the market is closed.', date: '2026-10-09', rec: 'PR #185 (plan) · #193 (board)' },
    { id: 'call-manager-row', title: 'One manager row everywhere', decision: 'S-10: your name bold with the blue tint; no "(you)"; movement arrows on League only.', date: '2026-10-08', rec: 'PR #179 · #180' },
    { id: 'call-ux-pass1', title: 'Two fixes from the UX audit', decision: 'B and B: the draft time commits on a full-width button; "Set draft time" is Home\'s primary when no time is set.', date: '2026-10-06', rec: 'PR #140' },
    { id: 'your-turn', title: 'Your turn must be unmissable', decision: 'The top flashes, a buzz and a chime, once per turn; the gold rest state.', date: '2026-10-06', rec: 'PR #156' },
    { id: 'call-auto-start', title: 'The draft starts by itself', decision: 'The room opens at T−1h; not ready then means postponed, never a late start.', date: '2026-10-06', rec: 'PR #128' },
    { id: 'call-leave', title: 'Leaving a league', decision: 'Only before the season (until T−1h) or after it; the commissioner reconfirms; Stay stays a button.', date: '2026-10-06', rec: 'PRODUCT_RULES · League lifecycle' },
    { id: 'call-tier-trades', title: 'Which tier a traded stock fills', decision: 'A: replace in the same tier ("Fills your $100–$200 slot").', date: '2026-10-06', rec: 'PR #114' },
    { id: 'run-it-back', title: 'Run it back', decision: 'Opt-in: every Season 1 player answers; the commissioner reconciles; always a new draft.', date: '2026-10-04', rec: 'commit 4538f60f' },
  ];
  function ArchItem({ a, calls, startOpen }) {
    const [open, setOpen] = useState(!!startOpen);
    const C = open ? (a.render ? a.render() : calls[a.id]) : null;
    return (
      <details className="b-arch" id={`arch-${a.id}`} open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>
          <span className="b-arch__t">{a.title}</span>
          <span className="b-arch__d">{a.decision}</span>
          <span className="b-arch__m">Decided {a.date} · {a.rec}</span>
        </summary>
        {open ? <div className="b-arch__body">{C ? <C /> : <p className="b-job">Section not found.</p>}</div> : null}
      </details>
    );
  }
  function Archive({ only }) {
    const calls = window.KSArchivedCalls || {};
    const list = only ? ARCHIVE.filter((a) => a.id === only) : ARCHIVE;
    return (
      <section className="b-sec b-archive" id="archive" aria-labelledby="archive-h">
        <header className="b-sec__head">
          <span className="b-sec__n">✓</span>
          <div>
            <h2 id="archive-h">Archive: calls you've made</h2>
            <p className="b-job">Newest first. Each one is closed; open it to see the mockups as you decided them. The decision itself lives in PRODUCT_RULES.md.</p>
          </div>
        </header>
        <div className="b-archive__list">
          {list.map((a) => <ArchItem key={a.id} a={a} calls={calls} startOpen={!!only} />)}
        </div>
      </section>
    );
  }

  function useHashView() {
    const read = () => { try { return decodeURIComponent(window.location.hash.slice(1)); } catch (e) { return ''; } };
    const [v, setV] = useState(read);
    useEffect(() => {
      const on = () => setV(read());
      window.addEventListener('hashchange', on);
      return () => window.removeEventListener('hashchange', on);
    }, []);
    return v;
  }

  function Board() {
    const view = useHashView();
    const [theme, setThemeState] = useState(() => document.documentElement.dataset.ksTheme || 'light');
    const setTheme = (t) => {
      setThemeState(t);
      document.documentElement.dataset.ksTheme = t;
      try { localStorage.setItem('ks-theme', t); } catch (e) { /* private mode: board still switches */ }
    };
    const [homeRun, homeN, setHome] = useMoment(false);
    const [final, finalN, setFinal] = useMoment(false);
    const [after, afterN, setAfter] = useMoment(true);
    const [landed, landedN, setLanded] = useMoment(false);
    const [sheet, sheetN, setSheet] = useMoment(false);
    const L = K.MATCHUP.live, F = K.MATCHUP.final;

    const target = ALIAS[view] || view;
    const openHit = OPEN.find(([id]) => id === target);
    const archHit = ARCHIVE.find((a) => a.id === target || `arch-${a.id}` === target);
    // After the view mounts: a sub-section or an approved-screens anchor scrolls into place;
    // anything else starts at the top.
    useEffect(() => {
      const el = view && document.getElementById(view);
      if (el && (ALIAS[view] || (!openHit && !archHit && view !== 'archive'))) el.scrollIntoView();
      else window.scrollTo(0, 0);
    }, [view]);
    const back = <nav className="b-open__more" style={{ padding: '12px 0' }}><a href="#">‹ Every call</a> · <a href="#approved">Approved screens</a> · <a href="#archive">Archive</a></nav>;
    const heroEl = (
          <header className="b-hero">
            <div className="b-brand">
              <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="13" width="4.5" height="8" rx="1" fill="var(--c-text-2)" /><rect x="9.75" y="9" width="4.5" height="12" rx="1" fill="var(--c-text-2)" /><rect x="16.5" y="4" width="4.5" height="17" rx="1" fill="var(--c-you)" /></svg>
              <span>Stockpile</span>
              <span className="b-brand__meta">Design board · updated 12 Oct 2026</span>
            </div>
            <h1>Your calls, then the app.</h1>
            <p className="b-lead">
              The board in three parts. <b>Waiting on you</b> comes first: only the calls you
              haven't made yet, newest first. Then the <b>approved screens</b>, the reference the app
              is built from. Every call you've already made is in the <b>Archive</b> at the end,
              closed, with what you decided, when, and where it was recorded.
            </p>
            <dl className="b-canon">
              <div><dt>League</dt><dd>{K.LEAGUE.name} · 6 managers</dd></div>
              <div><dt>Moment</dt><dd>Week 6 of 14 · Thu 1:37 PM ET</dd></div>
              <div><dt>You</dt><dd>Roberto B. vs Gianluigi B.</dd></div>
              <div><dt>Stakes</dt><dd>$2,000 per slot · 6 slots</dd></div>
            </dl>
            <div className="b-open" aria-label="Waiting on you">
              <span className="b-open__lbl">Waiting on you ({OPEN.length})</span>
              {OPEN.length ? (
                <nav className="b-toc" aria-label="Open calls">
                  {OPEN.map(([id, t]) => <a key={id} href={`#${id}`}>{t}</a>)}
                </nav>
              ) : <p className="b-open__more" style={{ color: 'var(--c-text)' }}>Nothing right now. Game Night is approved: <a href="#game-night">see it under Approved screens</a>.</p>}
              <p className="b-open__more"><a href="#approved">Approved screens</a> · <a href="#archive">Archive ({ARCHIVE.length} decided)</a></p>
            </div>
          </header>
    );
    const callsEl = (
      <>
          {window.KSRule12Sweep ? <window.KSRule12Sweep /> : null}
          {window.KSRule12Info ? <window.KSRule12Info /> : null}
          {window.KSSeasonStep ? <window.KSSeasonStep /> : null}
          {window.KSBelowFour ? <window.KSBelowFour /> : null}
          {window.KSChartDefault ? <window.KSChartDefault /> : null}
          {window.KSSeasonPredraft ? <window.KSSeasonPredraft /> : null}
          {window.KSRangeTooLong ? <window.KSRangeTooLong /> : null}
          {window.KSRangeGain ? <window.KSRangeGain /> : null}
          {window.KSGainFormat ? <window.KSGainFormat /> : null}
          {window.KSCreateClose ? <window.KSCreateClose /> : null}
          {window.KSSlotCheck ? <window.KSSlotCheck /> : null}
          {window.KSStocksList ? <window.KSStocksList /> : null}
          {window.KSMatchupAfter ? <window.KSMatchupAfter /> : null}
          {window.KSStocksFinished ? <window.KSStocksFinished /> : null}
          {window.KSStocksIcon ? <window.KSStocksIcon /> : null}
          {window.KSTickerDisc ? <window.KSTickerDisc /> : null}
          {window.KSYellow ? <window.KSYellow /> : null}
          {window.KSTiebreakWords ? <window.KSTiebreakWords /> : null}
          {window.KSResultColour ? <window.KSResultColour /> : null}
          {window.KSStocksTabLists ? <window.KSStocksTabLists /> : null}
          {window.KSSearchStar ? <window.KSSearchStar /> : null}
          {window.KSClaimsOrder ? <window.KSClaimsOrder /> : null}
          {window.KSLeagueActivity ? <window.KSLeagueActivity /> : null}
          {window.KSCrestLook ? <window.KSCrestLook /> : null}
          {window.KSCrestReveal ? <window.KSCrestReveal /> : null}
          {window.KSCrestCollection ? <window.KSCrestCollection /> : null}
          {window.KSCrestNameless ? <window.KSCrestNameless /> : null}
          {window.KSOnboardingMoments ? <window.KSOnboardingMoments /> : null}
          {window.KSCrestBear ? <window.KSCrestBear /> : null}
          {window.KSCrestSet ? <window.KSCrestSet /> : null}
          {window.KSCrestInfo ? <window.KSCrestInfo /> : null}
          {window.KSCrestStandard ? <window.KSCrestStandard /> : null}
          {window.KSCrestEarned ? <window.KSCrestEarned /> : null}
          {window.KSHoursClaims ? <window.KSHoursClaims /> : null}
          {window.KSHoursWeek ? <window.KSHoursWeek /> : null}
          {window.KSHoursToday ? <window.KSHoursToday /> : null}
          {window.KSHoursWaiting ? <window.KSHoursWaiting /> : null}
          {window.KSHoursQuotes ? <window.KSHoursQuotes /> : null}
          {window.KSClaimsSwipe ? <window.KSClaimsSwipe /> : null}
          {window.KSCreditLine ? <window.KSCreditLine /> : null}
          {window.KSIntroCards ? <window.KSIntroCards /> : null}
          {window.KSOneGetStarted ? <window.KSOneGetStarted /> : null}
          {window.KSNumberFit ? <window.KSNumberFit /> : null}
          {window.KSScoreSides ? <window.KSScoreSides /> : null}
          {window.KSScoreSidesC ? <window.KSScoreSidesC /> : null}
          {window.KSCrestInset ? <window.KSCrestInset /> : null}
          {window.KSOpenMail ? <window.KSOpenMail /> : null}
          {window.KSClaimsWaiting ? <window.KSClaimsWaiting /> : null}
          {window.KSPendingLabel ? <window.KSPendingLabel /> : null}
          {window.KSWeekPictureEnd ? <window.KSWeekPictureEnd /> : null}
          {window.KSWeekPicture ? <window.KSWeekPicture /> : null}
          {window.KSWalkSell ? <window.KSWalkSell /> : null}
          {window.KSClaimsApp ? <window.KSClaimsApp /> : null}
          {window.KSClaimsShort ? <window.KSClaimsShort /> : null}
          {window.KSBudgetNoun ? <window.KSBudgetNoun /> : null}
          {window.KSTierLine ? <window.KSTierLine /> : null}
          {window.KSEqualOpen ? <window.KSEqualOpen /> : null}
          {window.KSWalkthroughForm ? <window.KSWalkthroughForm /> : null}
          {window.KSWtStocks ? <window.KSWtStocks /> : null}
          {window.KSWtDraft ? <window.KSWtDraft /> : null}
          {window.KSWtMatchup ? <window.KSWtMatchup /> : null}
          {window.KSWtPortfolio ? <window.KSWtPortfolio /> : null}
          {window.KSBuyTop ? <window.KSBuyTop /> : null}
          {window.KSDraftCard ? <window.KSDraftCard /> : null}
          {window.KSQueueCard ? <window.KSQueueCard /> : null}
          {window.KSDraftTurn ? <window.KSDraftTurn /> : null}
          {window.KSBlockersCard ? <window.KSBlockersCard /> : null}
          {window.KSDeadLinks ? <window.KSDeadLinks /> : null}
          {window.KSRefusalFamily ? <window.KSRefusalFamily /> : null}
          {window.KSSheetBar ? <window.KSSheetBar /> : null}
          {window.KSSettingsTop ? <window.KSSettingsTop /> : null}
          {window.KSSheetTop ? <window.KSSheetTop /> : null}
          {window.KSLeaveBelowFour ? <window.KSLeaveBelowFour /> : null}
          {window.KSDraftClock ? <window.KSDraftClock /> : null}
          {window.KSTopBar ? <window.KSTopBar /> : null}
          {window.KSQueueRow ? <window.KSQueueRow /> : null}
          {window.KSHomeChart ? <window.KSHomeChart /> : null}
          {window.KSDirections ? <window.KSDirections /> : null}
          {window.KSAccountDeletion ? <window.KSAccountDeletion /> : null}
          {window.KSOnboarding ? <window.KSOnboarding /> : null}
      </>
    );
    const approvedEl = (
      <>
          <header className="b-part" id="approved">
            <span className="b-part__eyebrow">Reference</span>
            <h2>Approved screens</h2>
            <p>What the app is built from. First Game Night, the new look (approved 2026-10-12, both themes); then the five key screens and every other screen, which show the STRUCTURE on the 1.2.0 skin until each is rebuilt in Game Night.</p>
          </header>

          {window.KSGameNight ? <window.KSGameNight /> : null}

          <ThemesSection />

          <Section
            id="home" n="1" name="Home" job="How is my team doing in this league, and how is this week going?"
            phones={<Fit key={homeN}><S.HomeScreen run={homeRun} /></Fit>}
            notes={<Notes
              shows={[
                <><b>One league at a time</b> (your call, v1.1). The league pill picks it; switching swaps everything on Home. No cross-league totals.</>,
                <>Your team in this league: value {$(K.HOME.value)} as the big number, then <b>season gain</b> {$s(K.HOME.gain)} (the scored weeks plus this week live), today {$s(K.HOME.today)}, and rank and record (2nd of 6, {K.HOME.record}).</>,
                <><b>The Home hero</b> (your call: Concept A). Team value is the big number; the line under it is the season gain, the same words as the Standings column. It is not value − $12,000: the value also moves between the draft and Week 1's open and over every Friday close → Monday open, when no matchup is scoring. Portfolio keeps its own gain, value − cost, labelled "since the draft".</>,
                <>This week's matchup comes first: the live scoreboard card, with the lead in the metric that decides the matchup.</>,
                <>The season chart ("Season gain, week by week") plots the same season gain against $0, with week ticks and each week's result (W/L) underneath. It ends at the hero's season gain, and this week's rise equals this week's matchup score. <b>Past weeks are one point each</b> (that week's scored result, at Friday's close) joined by straight lines; only this week has day-by-day points. Time stays to scale: every week is five trading days wide. Scrubbing a past week reads that week's own result ("Week 3 · {$s(K.ROBERTO_WEEKS[2].gain)}"); this week reads the day and the running total.</>,
                <>Top of the standings with your row tinted and your name bold. The avatar opens Profile.</>,
                <><b>Other leagues</b> (your call: Concept B, pill only): there is no list on Home. The league pill shows "+2" (two more leagues) on every tab and opens the league sheet with every league grouped by phase.</>,
              ]}
              motion={<>
                <li><Play label="Open Home" playing={homeRun} onPlay={() => setHome(true)} /> The week card rises in (slow, 380ms); the season line draws on (feature, 700ms).</li>
                <li>Switching league in the pill: the sheet closes (spring.snappy) and Home crossfades to the new league (quick, 160ms). Numbers roll only where the value changed.</li>
              </>}
              reduced="the line and cards appear in place; digits swap without rolling."
              ask={null}
            />}
          />

          <Section
            id="matchup" n="2" name="Matchup" job="Am I winning this week, by how much, and why?"
            phones={<>
              <Fit caption={final ? 'Final (played from Live)' : 'Live · Thu 1:37 PM ET'}><S.MatchupScreen final={final} /></Fit>
              <Fit caption="Final · Fri close"><S.MatchupScreen final /></Fit>
            </>}
            notes={<Notes
              shows={[
                <>A broadcast scoreboard: both managers, both scores in the condensed 62% cut, and the tug bar. Live: {$s(L.you.gain)} vs {$s(L.opp.gain)}.</>,
                <><b>Dollars decide</b> (your call, v1.2): the scores and the lead are in dollars ({$(L.you.gain - L.opp.gain)} lead), with the tiebreak beside it, small ({pct(L.you.pct)} vs {pct(L.opp.pct)}). Every score on every screen comes from one helper, so if you change what decides, it changes everywhere at once.</>,
                <>A chyron names what just moved the game. The race chart replaces the Mon–Fri bars and is the same chart as the landing's /03.</>,
                <>Both lineups, each stock's dollar contribution this week. They add up to the score exactly.</>,
                <>Final: the winner banner, the new record, and next week's opponent.</>,
              ]}
              motion={<>
                <li><Play label={final ? 'Back to Live' : 'Final whistle'} playing={final} onPlay={() => setFinal(!final)} /> Scores roll to the close, the chip flips Live → Final, the tug settles, and the winner banner rises (slow, 380ms).</li>
                <li>Lead change (live): the chyron slides in (base), the tug crosses centre with the lively spring, one light haptic.</li>
              </>}
              reduced="scores swap, the tug jumps to its split, the banner and chyron fade in place."
              ask={null}
            />}
          />

          <Section
            id="league" n="3" name="League standings" job="Where do I stand, and what changed this week?"
            phones={<Fit><S.LeagueScreen after={after} /></Fit>}
            notes={<Notes
              shows={[
                <><b>One order, also the playoff seeding</b> (your call): win percentage, then head-to-head, then <b>season gain</b> (the sum of your weekly matchup gains). Paolo M. and Roberto B. are both 5–1 and haven't played each other, so season gain decides: Roberto's {$s(K.STANDINGS_FINAL[0].pf)} beats Paolo's {$s(K.STANDINGS_FINAL[1].pf)}. A bye is no result: it counts as neither a win nor a loss and is left out of win percentage. Records read W–L, with –T only when there are ties.</>,
                <>▲/▼ show the move since last week. Your row is tinted and your name bold wherever you land.</>,
                <>Week 6 results underneath: every matchup, both scores.</>,
              ]}
              motion={<>
                <li><Play label="Replay Friday's re-sort" playing={false} onPlay={() => { setAfter(false); setTimeout(() => setAfter(true), 700); }} /> Rows slide to their new ranks (FLIP, slow 380ms, settle), then the ▲/▼ badges pop.</li>
              </>}
              reduced="rows jump to their new order; the badges appear without scaling."
              ask={null}
            />}
          />

          <Section
            id="draft" n="4" name="Draft room" job="Whose pick is it, what's left, and how does the snake run?"
            phones={<>
              <Fit caption={landed ? 'After the pick' : 'On the clock · Round 2, pick 11'}><S.DraftScreen landed={landed} /></Fit>
              <Fit caption="Create league · Draft step (also in League settings)"><S.DraftSettingsScreen /></Fit>
            </>}
            notes={<Notes
              shows={[
                <>The on-the-clock ring counts down; the card says what the snake means for you right now ("Then Paolo M. picks twice").</>,
                <>The snake board: a track runs through every pick in order, with chevrons in the gaps and a half-loop at every row end, so the reversal reads without the labels. Your picks are outlined in team blue.</>,
                <>Search with your queue; Draft is one tap. Your roster fills slot by slot at $2,000 each.</>,
                <><b>When the clock runs out</b> (your call): the server auto-picks a good stock, never a random one: the manager's queue first, then the best available: the largest market cap that fits the league's rules (price brackets, category slots, budget). An auto-pick never breaks them.</>,
                <><b>Pick clock</b> (your call, v1.1): 60 seconds by default; the commissioner sets 30–90s when creating the league or in League settings before the draft. The draft room shows the league's clock.</>,
              ]}
              motion={<>
                <li><Play label={landed ? 'Reset' : 'Make the pick'} playing={landed} onPlay={() => setLanded(!landed)} /> AAPL lands in pick 11, the blue track extends to 12, the ring hands over to Paolo M., and the roster slot fills.</li>
                <li>The clock ring pulses its outline at 1.2s; the last 10 seconds turn the ring to loss red.</li>
              </>}
              reduced="the ticker appears in place; the track extends without drawing; no pulse."
              ask={null}
            />}
          />

          <Section
            id="portfolio" n="5" name="Portfolio and stock sheet" job="What do I own, how is it doing, and how do I act on one stock?"
            phones={<>
              <Fit caption={sheet ? 'NVDA tapped' : 'Portfolio · live'}><S.PortfolioScreen sheet={sheet} /></Fit>
              <Fit caption="Stock sheet · Sell pre-selected"><S.PortfolioScreen sheet /></Fit>
              <Fit caption="After selling TSLA · the slot holds the proceeds"><S.PortfolioScreen variant="cash" /></Fit>
              <Fit caption="Buying with the proceeds"><S.PortfolioScreen variant="buy" /></Fit>
            </>}
            notes={<Notes
              shows={[
                <>Value {$(K.PORTFOLIO_LIVE.value)}; gain since the draft {$s(K.PORTFOLIO_LIVE.gain)} against a $12,000.00 basis; today {$s(K.PORTFOLIO_LIVE.today)}.</>,
                <>Six holdings, each with value and today's move. Trade history includes the draft picks.</>,
                <>Any ticker row opens the stock sheet: price and today's change, a chart of daily closes (1W by default; 1W, 1M, 3M, 1Y, no 1D, because the price history is daily only: Giorgio's ruling), your position, who in the league owns it, and <b>Sell pre-selected</b> because you hold it.</>,
                <><b>Trading</b> (your call, v1.2): buy and sell freely, whole positions only, but a slot you sell out of can only reinvest what the sale brought in ({$(K.SALE.proceeds)} from TSLA), never a fresh $2,000. The freed slot shows as a Cash row ready to invest; cash earns nothing but counts in value, so the portfolio value doesn't change on the sale. The buy sheet says "You have {$(K.SALE.proceeds)} from selling TSLA to invest" and lets you pick which freed slot pays.</>,
              ]}
              motion={<>
                <li><Play label={sheet ? 'Close sheet' : 'Tap NVDA'} playing={sheet} onPlay={() => setSheet(!sheet)} /> The sheet springs up (spring.snappy, no overshoot) while the scrim fades in (base).</li>
              </>}
              reduced="the sheet fades in place."
              ask={null}
            />}
          />

          {window.KSInventoryBoard ? <window.KSInventoryBoard /> : null}

          <Ledger />
      </>
    );
    let body;
    if (!view) body = heroEl;
    else if (openHit) {
      const C = openHit[2] ? openHit[2]() : null;
      body = <>{back}{C ? <C /> : callsEl}</>;
    } else if (view === 'archive') body = <>{back}<Archive key="all" /></>;
    else if (archHit) body = <>{back}<Archive key={`only-${archHit.id}`} only={archHit.id} /></>;
    else body = <>{back}{approvedEl}</>;

    return (
      <main className="b-page">
        <ThemeBar theme={theme} setTheme={setTheme} />
        {body}
      </main>
    );
  }

  function Ledger() {
    const L = K.MATCHUP.live, F = K.MATCHUP.final, P = K.PORTFOLIO_LIVE, H = K.HOME;
    const rowsSum = (rows) => rows.map((r) => $s(r.weekGain)).join(' ');
    const wins = K.STANDINGS_FINAL.reduce((a, r) => a + r.w, 0);
    const losses = K.STANDINGS_FINAL.reduce((a, r) => a + r.l, 0);
    const lines = [
      ['Matchup, live', `Roberto B.: ${rowsSum(L.you.rows)} = ${$s(L.you.gain)}`, `Gianluigi B.: ${rowsSum(L.opp.rows)} = ${$s(L.opp.gain)}`, `Lead ${$(L.you.gain - L.opp.gain)}`],
      ['Matchup, final', `Roberto B. = ${$s(F.you.gain)} (${pct(F.you.pct)} of ${$(F.you.startValue)})`, `Gianluigi B. = ${$s(F.opp.gain)} (${pct(F.opp.pct)} of ${$(F.opp.startValue)})`, `Margin ${$(F.you.gain - F.opp.gain)}`],
      ['Portfolio', `Σ 6 holdings = ${$(P.value)}`, `Basis 6 × $2,000.00 = ${$(P.cost)}`, `Gain ${$s(P.gain)} (${pct(P.gainPct)})`],
      ['Home (this league)', `Value = Portfolio = ${$(H.value)}`, `Season gain ${$s(H.gain)} = weeks 1–5 ${$s(H.throughW5)} + this week ${$s(K.MATCHUP.live.you.gain)}`, `Chart ends at ${$s(H.series[H.series.length - 1])}`],
      ['Trade (fixed per slot)', `Sell TSLA: ${K.SALE.buy && K.lineup('roberto', 'thu').find((r) => r.t === 'TSLA').qty} sh × ${$(248.36)} = ${$(K.SALE.proceeds)}`, `Realized vs the $2,000.00 slot: ${$s(K.SALE.realized)}`, `Buy SHOP with exactly ${$(K.SALE.proceeds)} ≈ ${K.SALE.buy.qty.toFixed(4)} sh; value unchanged`],
      ['Standings', `After Week 6: ${wins} wins = ${losses} losses`, 'Ranked: win %, then head-to-head, then season gain (= playoff seeds); byes excluded', `Roberto B. ${$s(K.STANDINGS_FINAL[0].pf)} > Paolo M. ${$s(K.STANDINGS_FINAL[1].pf)}`],
      ['Draft', 'Seat on the clock at pick n: odd rounds 1→6, even rounds 6→1', 'Roberto B. (seat 2): picks 2, 11, 14, 23, 26, 35', 'Gianluigi B. (seat 5): picks 5, 8, 17, 20, 29, 32'],
    ];
    return (
      <section className="b-sec b-ledger" id="ledger" aria-labelledby="ledger-h">
        <header className="b-sec__head">
          <span className="b-sec__n">$</span>
          <div>
            <h2 id="ledger-h">The ledger</h2>
            <p className="b-job">Computed live from the same data the screens use, so it cannot drift from them.</p>
          </div>
        </header>
        <div className="b-table-wrap">
          <table className="b-table">
            <tbody>
              {lines.map(([k, ...v]) => (
                <tr key={k}><th scope="row">{k}</th>{v.map((x, i) => <td key={i}>{x}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
        <h3>Changes from the landing's current sample data</h3>
        <ol className="b-changes">
          <li>Records: the landing's 5–0, 4–1, 4–1, 3–2, 2–3, 1–4 add up to 19 wins against 11 losses, which no league can produce. Now 5–0, 4–1, 3–2, 2–3, 1–4, 0–5 after Week 5.</li>
          <li>Standings rank by win percentage, then head-to-head, then season gain in dollars (one order, also the playoff seeding), not by season percent.</li>
          <li>Pick 12 was TSLA for Paolo M., but TSLA is in Roberto B.'s lineup. Paolo M. now takes LLY; Roberto B. took TSLA in round 4.</li>
          <li>The hero phone's matchup (+$322.45 vs −$71.20, "3d 4h left") contradicted the week's daily closes. The live moment is now Thu 1:37 PM ET: {$s(L.you.gain)} vs {$s(L.opp.gain)}.</li>
          <li>Thursday's close for Gianluigi B. is +$71.35 (was −$12.55), so the live game is close enough for the tug bar to move. Friday is derived from the holdings: {$s(F.you.gain)} vs {$s(F.opp.gain)} (was +$351.80 vs −$40.25).</li>
          <li>Lineups are six stocks (the landing showed four); the portfolio is {$(P.value)} across six holdings.</li>
        </ol>
      </section>
    );
  }

  ReactDOM.createRoot(document.getElementById('root')).render(<Board />);
})();

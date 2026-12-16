// ══════════════ #call-lean-home-more: Home's other states, the same way (2026-12-12) ══════════════
// He approved Home without the small lines (#call-lean-screens, "yes to home"). These are the states that board didn't show.
//
// APPROVED (Giorgio, 2026-12-12): "yes to the rest of home".
// BUILD:
// - Scoring (phase 'scoring'): the card keeps its two names and grey blocks; "Results post a few minutes after Friday's close."
//   goes; this week's tile reads "Scoring" under its ring (the chip's word without the dots).
// - playoff_pending: the other half is a dashed circle and "To be decided" (BracketView's own words), no grey blocks, no line; the
//   tile has the round's name and the ring, no word. Never the "Live" chip.
// - The strip opens with this week's tile (or the last one played) in view at every text size: in a bye or after a loss, that
//   tile is the only thing that says so. The same rule as #call-lean-screens; here it is a condition, not a nicety.
// - Past playoff weeks: their tile carries the round's name too, not "Wk 12".
// - A missing price: ONE line, under the gain, in the app's words (unpricedNote): it says the total holds a stand-in. The card's
//   own line shows only when the OPPONENT's stock has no price and yours all do; never both.
// - bye, playoff_bye, eliminated: no card. The tile says it ("Bye"; "Wild card" + "Bye"; "Semifinals" + L). "See the bracket"
//   goes: League › Playoffs is the bracket. missed_playoffs keeps its headline, because no tile says it.
//   (This replaces the bye and bracket notes in #call-lean-screens' BUILD block.)
// - PreDraftCard.tsx: the "Draft" tag goes and the word joins the date ("Draft Mon, Dec 14 · 5:40 PM GMT"), under the countdown.
//   "Members" and "4 of 6 joined" go: each open seat is a dashed circle (the crests' own limit still holds; then the "+N" disc, as today).
//   "Invite code" goes while Share sits beside the code; with no Share the whole code row goes
//   (#call-lean-home-last, approved later the same day; it replaces "the label stays").
// - DraftingCard.tsx: the tag and the chip go. On your turn: the headline and the clock alone, big. Otherwise "You're up in
//   3 picks" is the headline. "Your team so far", "1 of 6" and the "Rd N" labels go: filled and empty slots say it.
// - SeasonCompleteCard.tsx: "Season complete", "You won …" and the four labelled tiles go; the season gain stays as Home's own gain
//   line. Record and place are in the final standings; every week and playoff game is in Matchup's season recap. If the place isn't
//   proved yet (no headline), "Season complete" IS the headline. RunItBackCard: the button alone.
// - PreDraftCard.tsx, your own name under your crest: `colors.youText`, not `colors.you` (3.47:1 on Dark). A plain defect.
// - VoiceOver keeps the cut facts: the round, the seats, "Season complete", "Invite code".
// - NOT drawn: the postponed draft, no draft time, the draft order card, the renewal cards, loading and failure screens.
(function () {
  const { Phone, Header, useFonts, money, tone, sc, fig, Crest } = window.KSNF;
  const { Icon, ICON } = window.KSKit;
  const H = window.KSLH;
  const { X, CHECKS, WEEK, card, Gain, CardToday, CardClean, Tiles, Standings, Kept } = H;
  const s = (px, cap = 1.3) => sc(px, X, cap);
  const grey = 'var(--c-text-2)';
  const F = WEEK.final;
  const P = WEEK.playoff;
  const FIVE = [['1', 'SavvyCondor997', '3–0', -607.2], ['2', 'LuckyZebra895', '2–1', -622.82], ['3', 'SnappyOtter12', '1–2', -818.4], ['4', 'QuietHeron44', '1–2', -840.15], ['5', 'stockpile', '0–3', -861.74]];
  const LAST = [['1', 'SavvyCondor997', '9–2', 412.6], ['2', 'LuckyZebra895', '6–5', -220.1], ['3', 'QuietHeron44', '6–5', -310.75], ['4', 'SnappyOtter12', '5–6', -640.4], ['5', 'stockpile', '4–7', -1102.33]];
  const ST = {
    scoring: { ...F, time: '9:02', msg: 'Results post a few minutes after Friday’s close.', skel: true, chip: 'Scoring…', rows: H.THROUGH3, rec: '0–3', tile: { mid: 'ring', word: 'Scoring' } },
    pending: { ...P, time: '2:31', value: '$4,897.67', today: null, msg: 'Your opponent is set when the Semifinals results post.', tbd: true, tag: 'Final', round: 'Final', opponent: 'Opponent', meta: '3rd of 4 · 4–7 · Final', past: P.past.slice(1).concat([[12, 'W', 64.2, 'Semifinals']]), cur: 13, tile: { mid: 'ring' } },
    price: { ...WEEK.live, note: true },
    bye: { ...WEEK.live, season: -902.8, pct: '15.05', value: '$5,097.20', rows: FIVE, meta: '5th of 5 · 0–3 · Week 4 of 11', msgCard: ['No matchup this week', 'Week 5 starts Mon 2:30 PM GMT'], tile: { mid: 'Bye' } },
    out: { ...P, time: '2:31', meta: '3rd of 4 · 4–7 · Final', value: '$4,897.67', today: -22.4, past: P.past.slice(1).concat([[12, 'L', -88.45, 'Semifinals']]), noThis: true, msgCard: ['Out in the Semifinals', null, 'See the bracket'] },
    missed: { ...P, time: '2:31', rows: LAST, meta: '5th of 5 · 4–7', value: '$4,897.67', today: -22.4, noThis: true, msgCard: ['Missed the playoffs'] },
  };
  const box = { ...card, padding: 20, marginBottom: 24 };
  const Btn = ({ children, second }) => <div style={{ minHeight: 52, borderRadius: 26, background: second ? 'transparent' : 'var(--c-accent)', boxShadow: second ? 'inset 0 0 0 1.5px var(--c-border-strong)' : 'none', color: second ? 'var(--c-text)' : 'var(--c-bg)', display: 'grid', placeItems: 'center', fontSize: s(17), fontWeight: 600 }}>{children}</div>;
  const tag = (t, c = 'var(--c-accent)') => <span className="dr-tag" style={{ color: c, fontSize: 12 }}>{t}</span>;
  const NOTE = '1 holding counted at cost (no live price yet)';

  function InSeason({ w, clean, keepCard }) {
    const m = w.msgCard;
    let middle;
    if (m) {
      middle = clean && !keepCard ? null : (
        <div style={box}>
          <b style={{ display: 'block', fontSize: s(17, 1.6), fontWeight: 600 }}>{m[0]}</b>
          {!clean && m[1] ? <span style={{ display: 'block', fontSize: 15, color: grey, marginTop: 4 }}>{m[1]}</span> : null}
          {!clean && m[2] ? <div style={{ width: 180, marginTop: 14 }}><Btn second>{m[2]}</Btn></div> : null}
        </div>
      );
    } else if (clean) {
      middle = <CardClean w={w.tbd ? { ...w, opponent: 'To be decided' } : w} />;
    } else {
      middle = <CardToday w={w} />;
    }
    return (
      <>
        {clean ? null : <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, color: grey }}><span>Your team</span><span>{w.meta || `4th of 4 · ${w.rec} · Week 4 of 11`}</span></div>}
        <div className="dr-num" style={{ fontSize: s(46, 1.2), lineHeight: 1.1, fontWeight: 800, letterSpacing: '-0.01em', margin: clean ? '0 0 4px' : '4px 0 6px' }}>{w.value}</div>
        <Gain w={w} />
        {w.note ? <div style={{ fontSize: s(13), color: grey, marginTop: -18, marginBottom: 24 }}>{NOTE}</div> : null}
        {middle}
        <Tiles w={w} clean={clean} />
        <Standings w={w} clean={clean} />
      </>
    );
  }

  function Seat({ name, you, open }) {
    const face = open ? <span style={{ width: 36, height: 36, borderRadius: 18, boxSizing: 'border-box', border: '1.5px dashed var(--c-text-2)' }} /> : you ? <window.KSShield tone="violet" sym="candle" part="plain" size={34} /> : <Crest size={34} />;
    return (
      <span style={{ width: X > 1.3 ? 76 : 50, display: 'grid', justifyItems: 'center', gap: 4 }}>
        <span style={{ width: 40, height: 44, display: 'grid', placeItems: 'center' }}>{face}</span>
        <span style={{ fontSize: s(12, 1.2), fontWeight: you ? 700 : 400, color: you ? 'var(--c-you)' : grey, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: X > 1.3 ? 76 : 56 }}>{open ? ' ' : name}</span>
      </span>
    );
  }
  function PreDraft({ clean }) {
    return (
      <>
        <div style={{ ...box, marginTop: 4 }}>
          {clean ? null : <div style={{ marginBottom: 6 }}>{tag('Draft')}</div>}
          <div className="dr-num" style={{ fontSize: s(40, 1.2), fontWeight: 800, lineHeight: 1.1 }}>2d 06h 40m</div>
          <b style={{ display: 'block', fontSize: s(15, 1.6), margin: '8px 0 16px' }}>{clean ? 'Draft ' : ''}Mon, Dec 14 · 5:40{'\u00A0'}PM{'\u00A0'}GMT</b>
          <Btn>Build your queue</Btn>
        </div>
        <div style={box}>
          {clean ? null : <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 10 }}><b style={{ fontSize: 17, fontWeight: 600 }}>Members</b><span style={{ fontSize: 13, color: grey }}>4 of 6 joined</span></div>}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: X > 1.3 ? '8px 4px' : 4, justifyContent: X > 1.3 ? 'flex-start' : 'space-between' }}>
            <Seat you name="stockpile" /><Seat name="Savvy" /><Seat name="Lucky" /><Seat name="Snappy" />
            {clean ? <Seat open /> : <span style={{ width: 50, height: 44, display: 'grid', placeItems: 'center' }}><span style={{ width: 36, height: 36, borderRadius: 18, boxSizing: 'border-box', border: '1.5px dashed var(--c-text-2)', display: 'grid', placeItems: 'center', fontSize: 13, color: grey }}>+2</span></span>}{clean ? <Seat open /> : <span style={{ width: 50 }} />}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', background: 'var(--c-inset)', borderRadius: 10, padding: '8px 8px 8px 14px', marginTop: 14, minHeight: 44 }}>
            <span style={{ flex: 1 }}>{clean ? null : <span style={{ display: 'block', fontSize: 13, color: grey }}>Invite code</span>}<b style={{ fontSize: s(15), letterSpacing: 2 }}>ABC123</b></span>
            <span style={{ padding: '10px 18px', borderRadius: 22, background: 'var(--c-surface)', boxShadow: 'inset 0 0 0 1.5px var(--c-border-strong)', fontSize: s(15), fontWeight: 600 }}>Share</span>
          </div>
        </div>
      </>
    );
  }
  function Drafting({ clean, mine }) {
    const picks = mine ? ['AMZN'] : ['AMZN', 'KEP'];
    const head = { display: 'block', fontSize: s(22, 1.4), fontWeight: 700 };
    return (
      <>
        <div style={{ ...box, marginTop: 4 }}>
          {clean ? null : <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>{tag('Draft is live')}<span className="dr-tag" style={{ color: 'var(--c-live-text)', background: 'var(--c-accent-tint)', padding: '6px 12px', borderRadius: 16, fontSize: 12 }}>● Drafting</span></div>}
          {mine ? <b style={{ ...head, color: 'var(--c-live-text)' }}>You’re on the clock</b> : clean ? <b style={head}>You’re up in 3 picks</b> : null}
          {clean && mine ? <div className="dr-num" style={{ fontSize: s(40, 1.2), fontWeight: 800, lineHeight: 1.15 }}>0:34</div> : null}
          {clean ? null : <span style={{ display: 'block', fontSize: 15, color: grey, marginTop: 4 }}>{mine ? 'Round 2 · Pick 5 · 0:34 left' : 'Round 3 of 6 · Pick 9 · you’re up in 3 picks'}</span>}
          <div style={{ marginTop: 16 }}><Btn>Go to the draft room</Btn></div>
        </div>
        <div style={box}>
          {clean ? null : <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 12 }}><b style={{ fontSize: 17, fontWeight: 600 }}>Your team so far</b><span style={{ fontSize: 13, color: grey }}>{picks.length} of 6</span></div>}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8 }}>
            {[0, 1, 2, 3, 4, 5].map((i) => <span key={i} style={{ minHeight: 44, borderRadius: 10, display: 'grid', placeItems: 'center', fontSize: s(15), fontWeight: picks[i] ? 700 : 400, background: picks[i] ? 'var(--c-you)' : 'var(--c-inset)', color: picks[i] ? 'var(--c-on-you)' : grey }}>{picks[i] || (clean ? '' : `Rd ${i + 1}`)}</span>)}
          </div>
        </div>
      </>
    );
  }
  const TROPHY = 'M8 4h8v5a4 4 0 0 1-8 0z M8 5.5H5c0 3 1.2 4.5 3.2 4.8 M16 5.5h3c0 3-1.2 4.5-3.2 4.8 M12 13v4 M8.5 20h7 M9.5 17h5';
  function Complete({ clean, t, tail }) {
    const gold = t === 'dark' ? '#ECAE30' : '#AD7300';
    const cell = (l, v) => <span><span style={{ display: 'block', fontSize: 13, color: grey }}>{l}</span><b style={{ fontSize: 16, fontWeight: 600 }}>{v}</b></span>;
    const g = (v) => <span className="dr-num" style={{ color: tone(v) }}>{money(v)}</span>;
    return (
      <>
        <div style={{ ...card, marginTop: 4 }}>
          <div style={{ padding: '24px 16px 20px', display: 'grid', justifyItems: 'center', gap: 8, background: `linear-gradient(${gold}55, ${gold}00)` }}>
            <span style={{ width: 60, height: 60, borderRadius: 30, background: gold, color: t === 'dark' ? '#080D25' : '#FDFEFF', display: 'grid', placeItems: 'center' }}><Icon d={TROPHY} size={30} width={2} /></span>
            {clean ? null : tag('Season complete')}
            <b style={{ fontSize: s(clean ? 34 : 28), fontWeight: 800, lineHeight: 1.15 }}>Champion</b>
            {clean ? <span style={{ fontSize: s(15, 1.6), textAlign: 'center' }}><b>{g(481.78)} <span style={{ color: tone(1) }}>(+8.03%)</span></b> <span style={{ color: grey }}>season{'\u00A0'}gain</span></span> : <span style={{ fontSize: 15 }}>You won League B</span>}
          </div>
          {clean ? null : <div style={{ margin: '0 16px', padding: 14, borderRadius: 12, background: 'var(--c-inset)', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>{cell('Season gain', g(481.78))}{cell('Best week', <>Week 6 · {g(351.79)}</>)}{cell('Regular season', '1st of 4 · 8–3')}{cell('Playoffs', '2–0 · won the Final')}</div>}
          <div style={{ display: 'flex', alignItems: 'center', minHeight: 56, padding: '0 16px', marginTop: clean ? 0 : 6, boxShadow: clean ? 'inset 0 1px 0 var(--d-rim)' : 'none', fontSize: s(15, 1.6) }}><span style={{ flex: 1 }}>See the final standings</span><Icon d={ICON.right} size={18} width={2} /></div>
        </div>
        {tail ? tail : clean ? <Btn>Run it back</Btn> : <div style={box}>{tag('Season 2', grey)}<b style={{ display: 'block', fontSize: 17, fontWeight: 600, margin: '6px 0 14px' }}>Run it back?</b><Btn>Run it back</Btn></div>}
      </>
    );
  }

  const CLOCK = { predraft: '11:00', drafting: '5:46', complete: '2:31' };
  function Home({ at, clean, t, grey: g, label, mine }) {
    useFonts();
    const w = ST[at] ? { ...ST[at], open: true } : null;
    let body;
    if (at === 'predraft') body = <PreDraft clean={clean} />;
    else if (at === 'drafting') body = <Drafting clean={clean} mine={mine} />;
    else if (at === 'complete') body = <Complete clean={clean} t={t} />;
    else body = <InSeason w={w} clean={clean} keepCard={at === 'missed'} />;
    return <Phone t={t} grey={g} tab="Home" time={w ? w.time : CLOCK[at]} top={H.TOP} label={label}><Header x={X} />{body}</Phone>;
  }
  const pair = (key, at, title, rows, props) => (
    <React.Fragment key={key}>
      <h3 className="b-sub">{title}</h3>
      <div className="b-concepts">{[fig(`${key}0`, 'Today', <Home at={at} {...props} label={`${title}, today`} />), fig(`${key}1`, 'Clean', <Home at={at} {...props} clean label={`${title}, cleaned`} />)]}</div>
      <Kept rows={rows} />
      {CHECKS ? <div className="b-concepts">{[fig(`${key}g`, 'Check grey', <Home at={at} {...props} clean grey label="grey" />), fig(`${key}d`, 'Check dark', <Home at={at} {...props} clean t="dark" label="dark" />)]}</div> : null}
    </React.Fragment>
  );
  // The parts, for #call-lean-home-last.
  window.KSLHM = { Seat, Btn, Complete, box, tag };
  const Board = ({ archived }) => (
    <section className="b-sec" id="call-lean-home-more" aria-labelledby="call-lean-home-more-h">
      <header className="b-sec__head"><span className="b-sec__n b-sec__n--code">Home</span><div><h2 id="call-lean-home-more-h">Your call: the rest of Home, the same way</h2><p className="b-job">You said yes to Home. These are the moments that board didn’t show.</p></div></header>
      {pair('pd', 'predraft', 'Before the draft', [['“Draft”', 'what the countdown is counting to. It moved onto the date.'], ['The dashed circles', 'two seats still open. They replace “4 of 6 joined”.']])}
      {pair('dm', 'drafting', 'During the draft, your turn', [['“You’re on the clock”', 'it’s your pick, with the time you have left.'], ['Not on Home any more', 'the round and pick number. They’re in the draft room.']], { mine: true })}
      {pair('dw', 'drafting', 'During the draft, someone else’s turn', [['“You’re up in 3 picks”', 'how long you have.']])}
      {pair('sc', 'scoring', 'Friday, scores being counted', [['“Scoring”', 'why the totals are blank.']])}
      {pair('pr', 'price', 'One of your stocks has no price', [['“1 holding counted at cost”', 'your total isn’t exact until the price is back.']])}
      {pair('by', 'bye', 'A week off', [['“Bye”', 'no matchup this week. The box says it, so the card goes.']])}
      {pair('op', 'pending', 'In the playoffs, opponent not known yet', [['“To be decided”', 'the bracket’s own words, where the name will go.']])}
      {pair('ou', 'out', 'Out of the playoffs', [['The L under “Semifinals”', 'where your run ended.'], ['Not on Home any more', 'the “See the bracket” button. The bracket is on the League tab.']])}
      {pair('mi', 'missed', 'Missed the playoffs', [['“Missed the playoffs”', 'nothing else on Home says it.']])}
      {pair('co', 'complete', 'The season is over', [['“season gain”', 'which number it is, the same words as during the season.'], ['Not on Home any more', 'best week, your record and the playoff games. The final standings and Matchup’s list of weeks have them.']])}
      <p style={{ marginTop: 18 }}>{archived ? <><b>Decided (2026-12-12):</b> “yes to the rest of home”. Build follows the BUILD block in lean-home-more-1212.jsx.</> : <><b>Answer with:</b> yes, or name what to change.</>}</p>
    </section>
  );
  window.KSLeanHomeMoreArchived = () => <Board archived />;
})();

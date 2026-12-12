// ══════════════ #call-lean-matchup-more: Matchup's other states, the same way (2026-12-12) ══════════════
// He approved Matchup without the small lines (#call-lean-matchup). These are the states that board didn't show.
//
// APPROVED (Giorgio, 2026-12-12): "yes", the shorter missing-price notice included.
// BUILD (app/(tabs)/matchup.tsx):
// - bye: the card keeps "Bye week" in the other half; the line under it ("Bye week · no result") goes. The stocks stay, one column.
//   Reverses the line half of his 2026-10-12 pick (#call-mx-bye, B). ByeGame.tsx (All matchups): the same card, "Bye week" in the half.
// - pre_season: the two crests and names, no "$0.00"; the opening time stands in the card's foot ("Mon 2:30 PM GMT"), exactly as on
//   Home. "Season starts …" under the card goes. If the time can't be read, names only.
// - scoring (and a final not posted yet): today the tab is one grey word. It becomes the card: crests, names, grey blocks, and
//   "Scoring…" in the card's foot, once. No stock rows until the result is in, as today.
// - playoff_pending: the card, with a dashed circle and "To be decided" (BracketView's words). The sentence goes.
// - playoff_bye: the card, with "Bye week" in the other half. "Bye to the {round}" goes; the bracket shows the round.
// - KEPT: the "i" in the header, and page 1 of what it opens. Once Home is built that page is the only place the app gives the
//   week's hours ("Your week runs Mon 2:30 PM to Fri 9:00 PM GMT. Best performance wins."), so neither may go.
// - eliminated / missed_playoffs: the line stays, because the tab is empty without it, but as a headline in a card, the same words as
//   Home ("Missed the playoffs", not "You didn't make the playoffs.").
// - A missing price (PriceNotice.tsx): the first sentence stays, the second goes. Cuts his 2026-11-19 wording ("We're working on it,
//   and the totals will update when it's back."). One, two, and three or more stocks: the first sentence of each, word for word.
// - not_started (before the draft): the icon and one line; "Not started yet" goes.
// - VoiceOver keeps the cut facts: no result on a bye, the round, "Season starts".
// - NOT drawn: the season recap (a list of weeks, no small lines), loading and failure screens (left as they are).
(function () {
  const { Phone, Header, Crest, useFonts, fit, money, tone, tw, sc, fig, FLOOR, MINUS, HALF, C, roomC } = window.KSNF;
  const { Icon } = window.KSKit;
  const { Kept, X, CHECKS } = window.KSLH;
  const grey = 'var(--c-text-2)';
  const ME = 'stockpile';
  const block = (you) => <span style={{ width: 104, height: 26, borderRadius: 8, background: you ? 'color-mix(in srgb, var(--c-you) 18%, transparent)' : 'var(--c-inset)' }} />;

  // One card: your half shaded, theirs plain. b: { n, g } | { bye } | { tbd }.
  function CardM({ a, b, skel, foot, f, at = 0, mine = true }) {
    const half = (s, you, text) => {
      const inner = HALF - 2 * C.pad;
      const base = 15 * Math.min(X, 1.3);
      const wt = you ? 700 : 600;
      const name = s.tbd ? 'To be decided' : s.n;
      const box = { flex: 1, minWidth: 0, padding: `16px ${C.pad}px`, background: you && mine ? 'var(--c-you-tint)' : 'transparent' };
      if (s.bye) return <div style={{ ...box, display: 'grid', placeItems: 'center', fontSize: base, color: grey }}>Bye week</div>;
      const px = Math.max(FLOOR, Math.min(base, (base * inner) / tw(name, base, wt)));
      return (
        <div style={{ ...box, display: 'grid', gap: 10, alignContent: 'start', justifyItems: you ? 'start' : 'end' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 40, flexDirection: you ? 'row' : 'row-reverse' }}>
            {s.tbd ? <span style={{ width: 32, height: 32, margin: 4, borderRadius: 16, boxSizing: 'border-box', border: '1.5px dashed var(--c-text-2)' }} /> : <Crest size={C.crest} you={you && mine} />}
            {skel ? block(you) : text ? <span className="dr-num" style={{ fontSize: f.size, fontWeight: 800, whiteSpace: 'nowrap', lineHeight: 1.1 }}>{text}</span> : null}
          </div>
          <span style={{ fontSize: px, fontWeight: wt, whiteSpace: 'nowrap', lineHeight: 1.25 }}>{name}</span>
        </div>
      );
    };
    return (
      <div style={{ borderRadius: 14, overflow: 'hidden', background: 'var(--c-surface)', boxShadow: 'inset 0 0 0 1px var(--d-rim)', marginBottom: 12 }}>
        <div style={{ display: 'flex' }}>{half(a, true, f && a.g !== undefined ? f.texts[at] : null)}{half(b, false, f && b.g !== undefined ? f.texts[at + 1] : null)}</div>
        {foot ? <div style={{ padding: 12, textAlign: 'center', fontSize: sc(17, X, 1.6), fontWeight: 700, boxShadow: 'inset 0 1px 0 var(--d-rim)' }}>{foot}</div> : null}
      </div>
    );
  }
  const totals = (gs) => fit(gs, roomC, 28 * Math.min(X, 1.2), 800, 'B');

  // Best first. Yours add up to −$212.40, theirs to −$88.15.
  const A = [['KEP', 'Korea Ele…', 24.42, 2.1], ['MS', 'Morgan St…', -14.55, -1.42], ['ORCL', 'Oracle', -22.65, -2.18], ['AMZN', 'Amazon.com', -31.1, -3.02], ['NFLX', 'Netflix', -48.22, -4.75], ['TEM', 'Tempus AI', -120.3, -9.64]];
  const B = [['NKE', 'Nike', 31.2, 3.04], ['PKX', 'POSCO', 12.4, 1.22], ['TSM', 'Taiwan Se…', -18.75, -1.81], ['AVAL', 'Grupo Aval', -27.6, -2.7], ['BABA', 'Alibaba', -38.9, -3.9], ['MUFG', 'Mitsubishi…', -46.5, -4.58]];
  function Stocks({ left, right, missing }) {
    const cell = (s, you) => {
      const gone = s[0] === missing;
      const who = <span key="w" style={{ flex: 1, minWidth: 0, textAlign: you ? 'left' : 'right' }}><b style={{ fontSize: sc(17, X, 1.3), display: 'block' }}>{s[0]}</b><span style={{ fontSize: sc(13, X, 1.3), color: grey, whiteSpace: 'nowrap', display: 'block', overflow: 'hidden', textOverflow: 'ellipsis' }}>{s[1]}</span></span>;
      const val = gone ? <b key="v" style={{ fontSize: sc(16, X, 1.2), color: grey }}>–</b>
        : <span key="v" style={{ textAlign: you ? 'right' : 'left' }}><b className="dr-num" style={{ display: 'block', color: tone(s[2]), fontSize: sc(16, X, 1.2), fontWeight: 800, whiteSpace: 'nowrap' }}>{money(s[2], X === 1 || !right)}</b><span className="dr-num" style={{ color: tone(s[2]), fontSize: sc(13, X, 1.3), fontWeight: 700 }}>{s[3] > 0 ? '+' : MINUS}{Math.abs(s[3]).toFixed(2)}%</span></span>;
      return <div style={{ flex: 1, minWidth: 0, minHeight: 44, display: 'flex', alignItems: 'center', gap: 8, padding: you ? '12px 12px 12px 20px' : '12px 20px 12px 12px', background: you ? 'var(--c-you-tint)' : 'transparent', borderRadius: you ? '0 12px 12px 0' : 0 }}>{you ? [who, val] : [val, who]}</div>;
    };
    return <div style={{ marginTop: 4 }}>{left.map((s, i) => <div key={s[0]} style={{ display: 'flex', margin: right ? '0 -20px 8px' : '0 0 8px -20px' }}>{cell(s, true)}{right ? cell(right[i], false) : null}</div>)}</div>;
  }
  const lone = (s) => <div style={{ fontSize: sc(13, X, 1.3), color: grey }}>{s}</div>;
  const under = (s) => <div style={{ textAlign: 'center', fontSize: sc(13, X, 1.3), color: grey, margin: '4px 0 16px' }}>{s}</div>;
  const Head = ({ children }) => <div style={{ borderRadius: 14, background: 'var(--c-surface)', boxShadow: 'inset 0 0 0 1px var(--d-rim)', padding: 20, fontSize: sc(17, X, 1.6), fontWeight: 600 }}>{children}</div>;
  const INFO = 'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18z M12 11v5 M12 7.8v.2';
  const TROPHY = 'M8 4h8v5a4 4 0 0 1-8 0z M8 5.5H5c0 3 1.2 4.5 3.2 4.8 M16 5.5h3c0 3-1.2 4.5-3.2 4.8 M12 13v4 M8.5 20h7 M9.5 17h5';

  const me = { n: ME };
  const foe = { n: 'SavvyCondor997' };
  const BODY = {
    bye: (clean) => { const f = totals([-212.4]); return <><CardM a={{ ...me, g: -212.4 }} b={{ bye: true }} f={f} />{clean ? null : under('Bye week · no result')}<Stocks left={A} /></>; },
    byeall: (clean) => {
      const f = totals([-212.4, -88.15, -64.1, -102.73]);
      return (
        <>
          <CardM a={{ ...me, g: -212.4 }} b={{ ...foe, g: -88.15 }} f={f} />
          <CardM mine={false} a={{ n: 'LuckyZebra895', g: -64.1 }} b={{ n: 'SnappyOtter12', g: -102.73 }} f={f} at={2} />
          {clean ? <CardM mine={false} a={{ n: 'QuietHeron44' }} b={{ bye: true }} />
            : <div style={{ display: 'flex', alignItems: 'center', gap: 12, borderRadius: 14, background: 'var(--c-surface)', boxShadow: 'inset 0 0 0 1px var(--d-rim)', padding: '16px 20px' }}><Crest size={28} /><b style={{ flex: 1, fontSize: 14, fontWeight: 600 }}>QuietHeron44</b><span style={{ fontSize: 13, color: grey }}>Bye week · no result</span></div>}
        </>
      );
    },
    pre: (clean) => clean ? <CardM a={me} b={foe} foot="Mon 2:30 PM GMT" />
      : <><CardM a={{ ...me, g: 0 }} b={{ ...foe, g: 0 }} f={{ size: 28, texts: ['$0.00', '$0.00'] }} />{under('Season starts Mon 2:30 PM GMT')}</>,
    scoring: (clean) => clean ? <CardM a={me} b={foe} skel foot="Scoring…" /> : lone('Scoring…'),
    pending: (clean) => clean ? <CardM a={me} b={{ tbd: true }} /> : lone('Your opponent is set when the Semifinals results post.'),
    pbye: (clean) => clean ? <CardM a={me} b={{ bye: true }} /> : lone('Bye to the Semifinals'),
    out: (clean) => clean ? <Head>Out in the Semifinals</Head> : lone('Out in the Semifinals'),
    missed: (clean) => clean ? <Head>Missed the playoffs</Head> : lone('You didn’t make the playoffs.'),
    price: (clean) => {
      const f = totals([-92.1, -88.15]);
      return (
        <>
          <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', borderRadius: 14, background: 'var(--c-accent-tint)', padding: '12px 14px', marginBottom: 16, fontSize: sc(13, X, 1.3), lineHeight: 1.4 }}>
            <span style={{ color: 'var(--c-accent)', display: 'grid', marginTop: 2 }}><Icon d={INFO} size={sc(14, X, 1.3)} width={2} /></span>
            <span style={{ textWrap: 'pretty' }}>The price for TEM isn’t loading right now.{clean ? null : ' We’re working on it, and the totals will update when it’s back.'}</span>
          </div>
          <CardM a={{ ...me, g: -92.1 }} b={{ ...foe, g: -88.15 }} f={f} />
          <Stocks left={A} right={B} missing="TEM" />
        </>
      );
    },
    none: (clean) => (
      <div style={{ display: 'grid', justifyItems: 'center', gap: 12, paddingTop: 180, textAlign: 'center' }}>
        <span style={{ color: grey }}><Icon d={TROPHY} size={28} width={1.8} /></span>
        {clean ? <span style={{ fontSize: sc(17, X, 1.6), fontWeight: 600, maxWidth: 280, textWrap: 'balance' }}>Your matchups start when the draft is done.</span>
          : <><b style={{ fontSize: 20 }}>Not started yet</b><span style={{ fontSize: 15, color: grey }}>Your matchups start when the draft is done.</span></>}
      </div>
    ),
  };
  const TIME = { bye: '4:38', byeall: '4:38', pre: '11:31', scoring: '9:02', price: '4:38', none: '11:00' };
  function Screen({ at, clean, t, grey: g, label }) {
    useFonts();
    const all = at === 'byeall';
    const seg = (on, s) => <span style={{ textAlign: 'center', padding: 8, borderRadius: 10, background: on ? 'var(--c-surface)' : 'transparent', fontWeight: on ? 600 : 400, color: on ? 'var(--c-text)' : grey }}>{s}</span>;
    return (
      <Phone t={t} grey={g} tab="Matchup" time={TIME[at] || '2:31'} label={label}>
        <Header x={X} info />
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', padding: 3, borderRadius: 12, background: 'var(--c-inset)', marginBottom: 16, fontSize: sc(15, X, 1.3) }}>{seg(!all, 'My matchup')}{seg(all, 'All matchups')}</div>
        {BODY[at](clean)}
      </Phone>
    );
  }
  const pair = (at, title, rows) => (
    <React.Fragment key={at}>
      <h3 className="b-sub">{title}</h3>
      <div className="b-concepts">{[fig(`${at}0`, 'Today', <Screen at={at} label={`Matchup today, ${title}`} />), fig(`${at}1`, 'Clean', <Screen at={at} clean label={`Matchup cleaned, ${title}`} />)]}</div>
      <Kept rows={rows} />
      {CHECKS ? <div className="b-concepts">{[fig(`${at}g`, 'Check grey', <Screen at={at} clean grey label="grey" />), fig(`${at}d`, 'Check dark', <Screen at={at} clean t="dark" label="dark" />)]}</div> : null}
    </React.Fragment>
  );
  const CO = ['Company names', 'a ticker like PKX doesn’t say what it is.'];
  window.KSLeanMatchupMoreArchived = () => (
    <section className="b-sec" id="call-lean-matchup-more" aria-labelledby="call-lean-matchup-more-h">
      <header className="b-sec__head"><span className="b-sec__n b-sec__n--code">Matchup</span><div><h2 id="call-lean-matchup-more-h">Your call: the rest of Matchup, the same way</h2><p className="b-job">You liked the cleaned-up Matchup. These are the moments that board didn’t show.</p></div></header>
      {pair('none', 'Before the draft', [['“Your matchups start when the draft is done.”', 'why the screen is empty. The heading above it went.']])}
      {pair('pre', 'Before the season', [['The start time', 'when the scores begin. The same card as Home.']])}
      {pair('scoring', 'Friday, scores being counted', [['“Scoring…”', 'why the totals are blank.']])}
      {pair('price', 'One of the stocks has no price', [['“The price for TEM isn’t loading right now.”', 'the totals leave TEM out until it’s back.'], ['This changes your pick from 19 November', '“We’re working on it, and the totals will update when it’s back” goes.'], CO])}
      {pair('bye', 'A week off', [['“Bye week”', 'why there’s no opponent.'], ['This changes your pick from 12 October', 'the line under the card said it a second time.'], CO])}
      {pair('byeall', 'All matchups, one team has the week off', [['“Bye week”', 'the same card as every other game.']])}
      {pair('pbye', 'In the playoffs, first round off', [['“Bye week”', 'why there’s no opponent.']])}
      {pair('pending', 'In the playoffs, opponent not known yet', [['“To be decided”', 'the bracket’s own words, where the name will go.']])}
      {pair('out', 'Out of the playoffs', [['“Out in the Semifinals”', 'the screen would be empty without it.']])}
      {pair('missed', 'Missed the playoffs', [['“Missed the playoffs”', 'the screen would be empty without it. Now the same words as Home.']])}
      <p style={{ marginTop: 18 }}><b>Decided (2026-12-12):</b> “yes”, the shorter missing-price notice included. Build follows the BUILD block in lean-matchup-more-1212.jsx.</p>
    </section>
  );
})();

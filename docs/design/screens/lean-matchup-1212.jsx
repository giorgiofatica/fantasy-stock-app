// ══════════════ #call-lean-matchup: Matchup without the small lines (2026-12-12) ══════════════
// The second tab of the finished screens (#call-lean-screens has his words and the rule: the default is "cut"). During a week
// My matchup is already his 12-11 pick (crest + score, name below, nothing under the card), so it isn't drawn again.
//
// APPROVED (Giorgio, 2026-12-12): "i liked the cleaned up version presented".
// BUILD:
// - FinalBanner.tsx goes ("{name} wins Week N", "L · 0–4"), and Scoreboard's line goes everywhere ("{name} won by $X",
//   "{name} leads by $X", "Dead even"). Both are still said by VoiceOver.
// - A finished game carries its result on the card: a W / L / T badge beside each name (yours after the name, theirs before
//   it). 11/800, 8 pt left and right, 20 pt tall, radius 6. The winner's badge is filled (your blue when you won: his
//   "stays blue" of 2026-11-20, pick 1; `text` ink otherwise); the loser's and a tie's are a 1.5 pt outline. Fill, not only
//   colour, so it reads in grey. The result comes from the one decider (lib/game/weekResult), never from the two totals.
// - The once-only reveal (G3) plays on the badges: they rise in where the band did. Reduce Motion: simply there.
// - The name's room is the half less 24, less the badge and its 8 pt gap; then the same name rule (11 pt, two even lines).
// - KEPT: the four tiebreak lines (2026-11-19, "A"), only when dollars didn't decide the week:
//     "{winner} won the tiebreak, +1.76% to +0.74%"
//     "{winner} won. {loser} had no stocks"
//     "Tied. {winner} advances as the higher seed" (playoffs)
//     "No stocks on either side. {winner} advances as the higher seed" (playoffs)
// - KEPT: the "i" in the header, and page 1 of what it opens. Once Home is built that page is the only place the app gives the
//   week's hours ("Your week runs Mon 2:30 PM to Fri 9:00 PM GMT. Best performance wins."), so neither may go.
// - The states not drawn here (bye, pre-season, scoring, a missing price) are on #call-lean-matchup-more, and so are the only
//   playoff words this board leaves out, the ones My matchup shows when there is no game to draw: "Your opponent is set when the
//   {round} results post.", "Bye to the {round}" / "Bye this round", "Out in the {round}" / "Out of the playoffs", and
//   "You didn't make the playoffs." A playoff game that is live or finished follows this board, two tiebreak lines included.
(function () {
  const { Phone, Header, Crest, useFonts, fit, money, tone, tw, sc, fig, FLOOR, MINUS, HALF, C, roomC } = window.KSNF;
  const X = /[?&]ax5\b/.test(window.location.search) ? window.KSNF.AX5 : 1;
  const CHECKS = /[?&]checks\b/.test(window.location.search);

  const T1 = [['TEM', 'Tempus AI'], ['NFLX', 'Netflix'], ['AMZN', 'Amazon.com'], ['ORCL', 'Oracle'], ['MS', 'Morgan St…'], ['KEP', 'Korea Ele…']];
  const T2 = [['NKE', 'Nike'], ['PKX', 'POSCO'], ['TSM', 'Taiwan Se…'], ['AVAL', 'Grupo Aval'], ['BABA', 'Alibaba'], ['MUFG', 'Mitsubishi…']];
  // Each column adds up to the total above it.
  const LOST = [[-162.49, -11.95, -71.21, -5.2], [-98.3, -7.1, 55.18, 5.46], [-41.66, -3.56, -37.43, -4.31], [-37.96, -3.02, -33.63, -4.44], [-23.51, -2.62, -22.6, -1.9], [18.24, 2.1, -21.64, -2.34]];
  const WON = [[141.66, 10.4, 55.18, 5.46], [88.24, 6.95, 37.43, 4.31], [62.49, 5.1, 33.63, 4.44], [58.94, 4.7, 22.6, 1.9], [37.96, 3.02, 21.64, 2.34], [23.51, 2.62, 19.67, 1.75]];

  function Badge({ r, you }) {
    const win = r === 'W';
    return <b style={{ flex: '0 0 auto', fontSize: sc(11, X, 1.4), fontWeight: 800, lineHeight: 1, padding: '4.5px 8px', borderRadius: 6, boxSizing: 'border-box',
      color: win ? 'var(--c-bg)' : 'var(--c-text)', background: win ? (you ? 'var(--c-you)' : 'var(--c-text)') : 'transparent', boxShadow: win ? 'none' : 'inset 0 0 0 1.5px var(--c-text-2)' }}>{r}</b>;
  }
  // One half: crest + total, then the name (and, once the week is over, its badge).
  function Half({ team, you, size, text, mirror, compact }) {
    const inner = HALF - 2 * C.pad;
    const bpx = sc(11, X, 1.4);
    const room = inner - (team.r ? tw(team.r, bpx, 800) + 16 + 8 : 0);
    const base = (compact ? 14 : 15) * Math.min(X, 1.3);
    const wt = you ? 700 : 600;
    const px = Math.max(FLOOR, Math.min(base, (base * room) / tw(team.n, base, wt)));
    const split = tw(team.n, px, wt) > room;
    const h = Math.ceil(team.n.length / 2);
    const dir = mirror ? 'row-reverse' : 'row';
    return (
      <div style={{ flex: 1, minWidth: 0, padding: `${compact ? 12 : 16}px ${C.pad}px`, display: 'grid', gap: compact ? 8 : 10, alignContent: 'start', justifyItems: mirror ? 'end' : 'start', background: you ? 'var(--c-you-tint)' : 'transparent' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexDirection: dir }}><Crest size={compact ? 24 : C.crest} you={you} /><span className="dr-num" style={{ fontSize: size, fontWeight: 800, whiteSpace: 'nowrap', lineHeight: 1.1 }}>{text}</span></div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexDirection: dir, minHeight: 20 }}>
          <span style={{ fontSize: px, fontWeight: wt, whiteSpace: 'nowrap', lineHeight: 1.25, textAlign: mirror ? 'right' : 'left' }}>{split ? <>{team.n.slice(0, h)}<br />{team.n.slice(h)}</> : team.n}</span>
          {team.r ? <Badge r={team.r} you={you} /> : null}
        </div>
      </div>
    );
  }
  // A list of games is one number group: one size, cents all or none.
  function Games({ games, compact, clean }) {
    const f = fit(games.flatMap(([a, b]) => [a.g, b.g]), compact ? roomC + 8 : roomC, (compact ? 24 : 28) * Math.min(X, 1.2), 800, 'B');
    return games.map(([a, b, line, mine], i) => (
      <div key={i} style={{ marginBottom: clean ? 12 : 16 }}>
        <div style={{ display: 'flex', borderRadius: 14, overflow: 'hidden', background: 'var(--c-surface)', boxShadow: 'inset 0 0 0 1px var(--d-rim)' }}>
          <Half team={clean ? a : { ...a, r: null }} you={mine} size={f.size} text={f.texts[2 * i]} compact={compact} />
          <Half team={clean ? b : { ...b, r: null }} size={f.size} text={f.texts[2 * i + 1]} mirror compact={compact} />
        </div>
        {clean ? null : <div style={{ textAlign: 'center', color: 'var(--c-text-2)', fontSize: 14, marginTop: 12 }}>{line}</div>}
      </div>
    ));
  }
  function StockRows({ rows }) {
    const cell = (tk, nm, g, p, you) => {
      const who = <span key="w" style={{ flex: 1, minWidth: 0, textAlign: you ? 'left' : 'right' }}><b style={{ fontSize: sc(17, X, 1.3), display: 'block' }}>{tk}</b><span style={{ fontSize: sc(13, X, 1.3), color: 'var(--c-text-2)', whiteSpace: 'nowrap', display: 'block', overflow: 'hidden', textOverflow: 'ellipsis' }}>{nm}</span></span>;
      const val = <span key="v" style={{ textAlign: you ? 'right' : 'left' }}><b className="dr-num" style={{ display: 'block', color: tone(g), fontSize: sc(16, X, 1.2), fontWeight: 800, whiteSpace: 'nowrap' }}>{money(g, X === 1)}</b><span className="dr-num" style={{ color: tone(g), fontSize: sc(13, X, 1.3), fontWeight: 700 }}>{p > 0 ? '+' : MINUS}{Math.abs(p).toFixed(2)}%</span></span>;
      return <div style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 8, padding: you ? '12px 12px 12px 20px' : '12px 20px 12px 12px', background: you ? 'var(--c-you-tint)' : 'transparent', borderRadius: you ? '0 12px 12px 0' : 0 }}>{you ? [who, val] : [val, who]}</div>;
    };
    return rows.map(([g1, p1, g2, p2], i) => <div key={i} style={{ display: 'flex', margin: '0 -20px 8px' }}>{cell(T1[i][0], T1[i][1], g1, p1, true)}{cell(T2[i][0], T2[i][1], g2, p2, false)}</div>);
  }
  const Band = ({ won, text, rec }) => <div style={{ display: 'flex', justifyContent: 'space-between', padding: '12px 14px', borderRadius: 10, marginBottom: 16, fontSize: 14, fontWeight: 800, color: won ? 'var(--c-bg)' : 'var(--c-text)', background: won ? 'var(--c-you)' : 'var(--c-inset)' }}><span>{text}</span><span>{rec}</span></div>;

  const me = 'stockpile';
  const MINE = {
    lost: { band: { won: false, text: 'SavvyCondor997 wins Week 4', rec: 'L · 0–4' }, game: [{ n: me, g: -345.68, r: 'L' }, { n: 'SavvyCondor997', g: -131.33, r: 'W' }, 'SavvyCondor997 won by $214.35', true], rows: LOST },
    won: { band: { won: true, text: 'stockpile wins Week 5', rec: 'W · 1–4' }, game: [{ n: me, g: 412.8, r: 'W' }, { n: 'LuckyZebra895', g: 190.15, r: 'L' }, 'stockpile won by $222.65', true], rows: WON },
  };
  const ALL = {
    live: [[{ n: me, g: -212.4 }, { n: 'SavvyCondor997', g: -88.15 }, 'SavvyCondor997 leads by $124.25', true], [{ n: 'LuckyZebra895', g: -64.1 }, { n: 'SnappyOtter12', g: -102.73 }, 'LuckyZebra895 leads by $38.63']],
    final: [[{ n: me, g: -345.68, r: 'L' }, { n: 'SavvyCondor997', g: -131.33, r: 'W' }, 'SavvyCondor997 won by $214.35', true], [{ n: 'LuckyZebra895', g: -107.53, r: 'W' }, { n: 'SnappyOtter12', g: -145.75, r: 'L' }, 'LuckyZebra895 won by $38.22']],
  };
  function Screen({ at, all, clean, t, grey, time, label }) {
    useFonts();
    const seg = (on, s) => <span style={{ textAlign: 'center', padding: 8, borderRadius: 10, background: on ? 'var(--c-surface)' : 'transparent', fontWeight: on ? 600 : 400, color: on ? 'var(--c-text)' : 'var(--c-text-2)' }}>{s}</span>;
    const m = MINE[at];
    return (
      <Phone t={t} grey={grey} tab="Matchup" time={time} label={label}>
        <Header x={X} info />
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', padding: 3, borderRadius: 12, background: 'var(--c-inset)', marginBottom: 16, fontSize: sc(15, X, 1.3) }}>{seg(!all, 'My matchup')}{seg(all, 'All matchups')}</div>
        {all ? <Games games={ALL[at]} compact clean={clean} /> : <>{clean ? null : <Band {...m.band} />}<Games games={[m.game]} clean={clean} /><div style={{ height: 4 }} /><StockRows rows={m.rows} /></>}
      </Phone>
    );
  }

  const Kept = ({ rows }) => <div style={{ marginTop: 14, maxWidth: 820 }}><b>Small words still on the clean one, and why</b><ul className="b-inv__notes" style={{ marginTop: 6 }}>{rows.map(([k, why]) => <li key={k}><b>{k}:</b> {why}</li>)}</ul></div>;
  const pair = (key, title, props, rows) => (
    <React.Fragment key={key}>
      <h3 className="b-sub">{title}</h3>
      <div className="b-concepts">{[fig(`${key}0`, 'Today', <Screen {...props} label={`Matchup today, ${title}`} />), fig(`${key}1`, 'Clean', <Screen {...props} clean label={`Matchup cleaned, ${title}`} />)]}</div>
      <Kept rows={rows} />
    </React.Fragment>
  );
  const CO = ['Company names', 'a ticker like PKX doesn’t say what it is.'];
  // The parts, for #call-lean-matchup-more.
  window.KSLM = { Games };
  const Board = ({ archived }) => (
    <section className="b-sec" id="call-lean-matchup" aria-labelledby="call-lean-matchup-h">
      <header className="b-sec__head">
        <span className="b-sec__n b-sec__n--code">Matchup</span>
        <div>
          <h2 id="call-lean-matchup-h">Your call: Matchup without the small lines</h2>
          <p className="b-job">A finished game shows W or L by each name. During the week, My matchup stays as you picked it.</p>
        </div>
      </header>
      {pair('lost', 'The week is over, you lost', { at: 'lost', time: '11:31' }, [['W and L', 'who won; they replace both sentences.'], CO])}
      {pair('won', 'The week is over, you won', { at: 'won', time: '11:31' }, [['W and L', 'your W keeps the blue you picked for a win.'], CO])}
      {pair('alllive', 'All matchups, during the week', { at: 'live', all: true, time: '4:38' }, [['None', 'just names and scores.']])}
      {pair('allfinal', 'All matchups, the week is over', { at: 'final', all: true, time: '11:31' }, [['W and L', 'who won each game.'], ['The tiebreak line (not in this picture)', 'only when two scores tie, to say why one side won.']])}
      {CHECKS ? <div className="b-concepts">{[fig('g', 'Check grey won', <Screen at="won" clean grey time="11:31" label="grey" />), fig('d', 'Check dark won', <Screen at="won" clean t="dark" time="11:31" label="dark" />), fig('ga', 'Check grey all', <Screen at="final" all clean grey time="11:31" label="grey all" />)]}</div> : null}
      <p style={{ marginTop: 18 }}>{archived ? <><b>Decided (2026-12-12):</b> “i liked the cleaned up version presented”. Build follows the BUILD block in lean-matchup-1212.jsx.</> : <><b>Answer with:</b> yes, or name what to change.</>}</p>
    </section>
  );
  window.KSLeanMatchupArchived = () => <Board archived />;
})();

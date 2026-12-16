// ══════════════ #call-lean-screens: the finished screens, without the small lines (2026-12-12) ══════════════
// Giorgio, on build 18's Home (League B, week final): "this page shows something i repeatedly mention and its tiresome to
// keep doing so. there are too many extra little phrases and sub headers floating around. like "Your Team", "4th of 4...",
// "SavvyCondor wins Week 4", "Week 5 starts". I HATE THOSE. I dont want our user having to read so many little lines and the
// use of these sub headers screams AI slop."
//
// THE DEFAULT IS "CUT". A small line or sub header stays only if a person would be stuck or misled without it; a fact that is
// really needed first moves into something already on the screen. One design, not options. Replaces #call-cut-list and
// #call-home-thisweek (both withdrawn, unanswered). Tabs land here one at a time: Home first.
//
// BUILD (Home; APPROVED by Giorgio, 2026-12-12, "yes to home"):
// - HomeHero.tsx: the whole metaRow goes ("Your team" and "4th of 4 · 0–4 · Week 4 of 11"). The value sits where it was; the
//   gain line is unchanged ("season gain", "· +$Z today", "since the close").
// - ThisWeekCard.tsx: the header row goes (tag, chip, chevron); the body's footer row goes (lead line, end / resume time,
//   result line, next-week line). The halves become Matchup's: crest + total, then the name on the outer edge, no "vs".
//   Then the tug bar, 14 pt above and below, its ends on the halves' 12 pt padding (in line with the crest and the names). The card stays one button to Matchup; VoiceOver still
//   says the week, both totals, who leads or won.
// - YourSeason.tsx: the title row goes (every tile but this week's already opens League › Schedule).
// - yourSeason.ts, this week's tile now carries the week's state: live, the dot + "Live"; market closed, the ring + "Closed";
//   scoring, the ring + "Scoring"; final, the letter + your amount, like every played week. The "never a score" rule ends when
//   the week is scored; while it runs, the tile still shows no amount. The final amount joins the row's number-fit group.
//   The strip must open with this week's tile fully in view at every text size, because the tile now says the state.
// - Playoffs: a playoff tile's label is the round's name in the app's own words ("Wild card", "Semifinals", "Final"), not "Wk 12".
//   It keeps 12 pt and the 8 pt padding; the TILE widens to fit the word. The round's only other home on Home was the two lines that go.
// - A week level on dollars and decided on percent: the card shows the two equal totals; this week's tile says W or L.
// - Before the season: the hero is the value alone ("$0.00 · Season starts …" goes), and the card has no scores and no bar. The week's
//   opening stands where the bar does ("Mon 2:30 PM GMT", centred, zone named as always). One time, where today there are two lines
//   with the same moment. If the time can't be read, the card shows the two names only. Reverses his 2026-12-05 "A" wording.
// - [REPLACED by #call-lean-home-more, approved the same day: no card, the tile says "Bye"] A bye: "No matchup this week" stays (it is the card); "Week N starts …" under it goes with the one he cut.
// - [REPLACED by #call-lean-home-more: only "Missed the playoffs" keeps its card] Out of the playoffs, missed them, a bye to a later round: unchanged (one headline, plus "See the bracket").
// - APPROVED (Giorgio, 2026-12-12, "yes to home"). The bye, out-of-the-playoffs and undrawn states are on #call-lean-home-more.
// - NOT drawn, so NOT covered by a yes: "Scoring", an opponent not set yet, a missing price, before and during the draft, season complete.
// - StandingsCard.tsx: the header goes ("Standings", "Through Week N", chevron). The rows still open each team; the League tab opens the
//   table. (The caption also read one week behind once a week is scored: standingsThroughWeek.) VoiceOver: the list keeps "Standings".
// - Space: hero → card → tiles → Standings, 24 pt between each.
(function () {
  const N = window.KSNF;
  const { Phone, Header, Crest, useFonts, fit, money, tone, tw, sc, fig, FLOOR, GAP, MINUS, HALF, C, roomC } = N;
  const { Icon, ICON } = window.KSKit;
  // The largest text size, for our own checks: add ?ax5 to the address.
  const X = /[?&]ax5\b/.test(window.location.search) ? N.AX5 : 1;
  // ?checks adds grey and dark frames (ours, never his).
  const CHECKS = /[?&]checks\b/.test(window.location.search);
  const TOP = Number((window.location.search.match(/[?&]top=(\d+)/) || [])[1] || 0);

  // League B, Week 4 of 11. The final column is his screenshot; the two earlier moments work back from it.
  const PAST = [[1, 'L', -793.32], [2, 'L', -127.84], [3, 'L', 59.42]];
  const NEXT = [[5, 'LuckyZebra895'], [6, 'SnappyOtter12'], [7, 'SavvyCondor997']];
  const THROUGH3 = [['1', 'SavvyCondor997', '3–0', -607.2], ['2', 'LuckyZebra895', '2–1', -622.82], ['3', 'SnappyOtter12', '1–2', -818.4], ['4', 'stockpile', '0–3', -861.74]];
  const THROUGH4 = [['1', 'SavvyCondor997', '4–0', -738.53], ['2', 'LuckyZebra895', '3–1', -730.35], ['3', 'SnappyOtter12', '1–3', -964.15], ['4', 'stockpile', '0–4', -1207.42]];
  const WEEK = {
    live: { time: '4:38', value: '$4,892.04', season: -1074.14, pct: '17.90', today: -41.06, you: -212.4, opp: -88.15, chip: 'Live', rows: THROUGH3, rec: '0–3',
      lines: [['You trail by ', '$124.25', ''], 'Ends Fri 9:00 PM GMT'] },
    closed: { time: '10:12', value: '$4,878.90', season: -1087.28, pct: '18.12', today: -54.2, you: -225.54, opp: -96.72, chip: 'Market closed', rows: THROUGH3, rec: '0–3',
      lines: [['You trail by ', '$128.82', ' at Wednesday’s close'], 'Resumes Thu 2:30 PM GMT'] },
    final: { time: '11:31', value: '$4,758.76', season: -1207.42, pct: '20.12', today: null, you: -345.68, opp: -131.33, chip: 'Final', rows: THROUGH4, rec: '0–4',
      lines: [['SavvyCondor997 wins Week 4', '', ''], 'Week 5 starts Mon 2:30 PM GMT'] },
  };

  // The playoffs: 4 of 4 teams in, you are 3rd and play the 2nd seed.
  const R11 = [['1', 'SavvyCondor997', '9–2', 412.6], ['2', 'LuckyZebra895', '6–5', -220.1], ['3', 'stockpile', '4–7', -1102.33], ['4', 'SnappyOtter12', '3–8', -1240.4]];
  WEEK.playoff = { time: '4:38', value: '$4,961.87', season: -1102.33, pct: '18.37', today: 18.44, you: 64.2, opp: 21.75, chip: 'Live', rows: R11, rec: '4–7', tag: 'Semifinals', opponent: 'LuckyZebra895',
    meta: '3rd of 4 · 4–7 · Semifinals', through: 11, past: [[8, 'W', 42.1], [9, 'L', -118.6], [10, 'W', 96.35], [11, 'W', 23.4]], cur: 12, next: [],
    lines: [['You lead by ', '$42.45', ''], 'Ends Fri 9:00 PM GMT'] };
  WEEK.level = { ...WEEK.final, opp: -345.68, rows: [['1', 'SavvyCondor997', '4–0', -952.88]].concat(THROUGH4.slice(1)).sort((a, b) => Number(a[0]) - Number(b[0])) };
  WEEK.pre = { time: '11:31', value: '$6,000.00', pre: true, chip: 'Pre-season', tag: 'Week 1', meta: 'Week 1 of 11 · 0–0', opponent: 'SavvyCondor997', start: 'Mon 2:30 PM GMT' };

  const card = { borderRadius: 14, background: 'var(--c-surface)', boxShadow: 'inset 0 0 0 1px var(--d-rim)', overflow: 'hidden', marginBottom: 24 };
  const num = (px, extra) => ({ fontSize: px, fontWeight: 800, whiteSpace: 'nowrap', lineHeight: 1.15, ...extra });

  function Gain({ w }) {
    if (w.pre) return <div style={{ fontSize: 15, marginBottom: 24 }}><b className="dr-num" style={{ color: 'var(--c-text-2)' }}>$0.00</b> <span style={{ color: 'var(--c-text-2)' }}>· Season starts {w.start}</span></div>;
    return (
      <div style={{ fontSize: sc(15, X, 1.3), marginBottom: 24, display: 'flex', flexWrap: 'wrap', columnGap: 4 }}>
        <b className="dr-num" style={{ color: tone(w.season) }}>{money(w.season)} ({MINUS}{w.pct}%)</b>
        <span style={{ color: 'var(--c-text-2)' }}>season gain{w.today !== null ? ' ·' : ''}</span>
        {w.today !== null ? <span><b className="dr-num" style={{ color: tone(w.today) }}>{money(w.today)}</b> <span style={{ color: 'var(--c-text-2)' }}>today</span></span> : null}
      </div>
    );
  }
  const Bar = ({ w }) => <div style={{ height: 6, borderRadius: 3, background: 'var(--c-opp)', overflow: 'hidden' }}><div style={{ width: `${(100 * (w.you < 0 ? w.opp : w.you)) / (w.opp + w.you)}%`, height: '100%', background: 'var(--c-you)' }} /></div>;

  // Build 18's card, as on his phone.
  function CardToday({ w }) {
    const live = w.chip === 'Live';
    return (
      <div style={{ ...card, marginBottom: 28 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '16px 16px 12px' }}>
          <span className="dr-tag" style={{ color: 'var(--c-accent)', fontSize: 12 }}>{w.tag || 'This week'}</span>
          <span style={{ flex: 1 }} />
          <span className="dr-tag" style={{ color: live ? 'var(--c-live-text)' : 'var(--c-text)', background: live ? 'var(--c-accent-tint)' : 'var(--c-inset)', padding: '6px 12px', borderRadius: 16, fontSize: 12 }}>{live ? '● ' : ''}{w.chip}</span>
          <Icon d={ICON.right} size={18} width={2} />
        </div>
        <div style={{ display: 'flex' }}>
          <div style={{ flex: 1, minWidth: 0, background: 'var(--c-you-tint)', padding: '12px 12px 14px 16px', display: 'grid', gap: 10, justifyItems: 'start' }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}><Crest size={24} you /><b style={{ fontSize: 14, fontWeight: 600 }}>You</b></span>
            <span className="dr-num" style={num(28, w.pre ? { color: 'var(--c-text-2)' } : null)}>{w.msg ? <span style={{ display: 'block', width: 110, height: 28, borderRadius: 8, background: 'var(--c-inset)' }} /> : w.pre ? '$0.00' : money(w.you)}</span>
          </div>
          <div style={{ flex: 1, minWidth: 0, padding: '12px 16px 14px 12px', display: 'grid', gap: 10, justifyItems: 'end' }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}><span style={{ textAlign: 'right', fontSize: 14, color: 'var(--c-text-2)', lineHeight: 1.25 }}>vs<br />{w.opponent || 'SavvyCondor997'}</span><Crest size={24} /></span>
            <span className="dr-num" style={num(28, w.pre ? { color: 'var(--c-text-2)' } : null)}>{w.msg ? <span style={{ display: 'block', width: 110, height: 28, borderRadius: 8, background: 'var(--c-inset)' }} /> : w.pre ? '$0.00' : money(w.opp)}</span>
          </div>
        </div>
        {w.pre || w.msg ? <div style={{ padding: '12px 16px 16px', fontSize: 13, color: 'var(--c-text-2)' }}>{w.msg || `Scoring starts ${w.start}.`}</div> : <div style={{ padding: '12px 16px 16px' }}>
          <Bar w={w} />
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: '4px 12px', marginTop: 10, fontSize: 13 }}>
            <span>{w.lines[0][0]}<b>{w.lines[0][1]}</b>{w.lines[0][2]}</span><span style={{ color: 'var(--c-text-2)' }}>{w.lines[1]}</span>
          </div>
          {w.note ? <div style={{ marginTop: 6, fontSize: 13, color: 'var(--c-text-2)' }}>You: 1 holding counted at cost (no live price yet)</div> : null}
        </div>}
      </div>
    );
  }

  // The finished card: Matchup's two halves and the bar. No words but the two names.
  function CardClean({ w }) {
    const f = w.pre || w.msg ? { texts: [null, null] } : fit([w.you, w.opp], roomC, 28 * Math.min(X, 1.2), 800, 'B');
    const half = (name, text, you) => {
      const inner = HALF - 2 * C.pad;
      const base = 15 * Math.min(X, 1.3);
      const wt = you ? 700 : 600;
      const px = Math.max(FLOOR, Math.min(base, (base * inner) / tw(name, base, wt)));
      return (
        <div style={{ flex: 1, minWidth: 0, padding: `16px ${C.pad}px 14px`, display: 'grid', gap: 8, alignContent: 'start', justifyItems: you ? 'start' : 'end', background: you ? 'var(--c-you-tint)' : 'transparent' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexDirection: you ? 'row' : 'row-reverse' }}>{!you && w.tbd ? <span style={{ width: 32, height: 32, margin: 4, borderRadius: 16, boxSizing: 'border-box', border: '1.5px dashed var(--c-text-2)' }} /> : <Crest size={C.crest} you={you} />}{text === null ? (w.skel ? <span style={{ width: 104, height: 26, borderRadius: 8, background: you ? 'color-mix(in srgb, var(--c-you) 18%, transparent)' : 'var(--c-inset)' }} /> : null) : <span className="dr-num" style={num(f.size)}>{text}</span>}</div>
          <span style={{ fontSize: px, fontWeight: wt, whiteSpace: 'nowrap', lineHeight: 1.25 }}>{name}</span>
        </div>
      );
    };
    return (
      <div style={card}>
        <div style={{ display: 'flex' }}>{half('You', f.texts[0], true)}{half(w.opponent || 'SavvyCondor997', f.texts[1], false)}</div>
        {w.pre ? <div style={{ padding: '12px', textAlign: 'center', fontSize: sc(17, X, 1.6), fontWeight: 700, boxShadow: 'inset 0 1px 0 var(--d-rim)' }}>{w.start}</div> : w.msg ? null : <div style={{ padding: `14px ${C.pad}px` }}><Bar w={w} /></div>}
      </div>
    );
  }

  function Tiles({ w, clean }) {
    const past = w.past || PAST; const next = w.next || NEXT; const cur = w.cur || 4; const round = clean ? (w.round || (w.tag === 'Semifinals' ? w.tag : null)) : null; const tt = w.tile;
    const k = Math.min(Math.max(X, 1), 2.1);
    const small = sc(12, X, 1.4);
    const isFinal = w.chip === 'Final';
    const live = w.chip === 'Live';
    const width = (clean ? 72 : 54) * k;
    const pad = clean ? GAP : 2;
    const amounts = past.map((p) => p[2]).concat(clean && isFinal ? [w.you] : []);
    const f = fit(amounts, width - 2 * pad, small, 700, 'B');
    const amt = (v, i) => <span className="dr-num" style={{ fontSize: f.size, fontWeight: 700, color: tone(v), whiteSpace: 'nowrap' }}>{f.texts[i]}</span>;
    const letter = (l) => <b style={{ fontSize: sc(22, X, 2), lineHeight: 1.15, fontWeight: 800 }}>{l}</b>;
    const tile = (key, wk, mid, bottom, kind, lab0) => { const lab = clean ? lab0 || (kind === 'this' ? round : null) : null; return (
      <div key={key} style={{ flex: `0 0 ${lab ? Math.max(width, Math.ceil(tw(lab, small, 400)) + 2 * GAP + 2) : width}px`, minHeight: 76 * k, boxSizing: 'border-box', borderRadius: 12, padding: `4px ${pad}px`, display: 'grid', justifyItems: 'center', alignContent: 'space-between',
        background: kind === 'this' ? 'var(--c-you-tint)' : kind === 'next' ? 'transparent' : 'var(--c-surface)', boxShadow: kind === 'this' ? 'inset 0 0 0 1.5px var(--c-you)' : 'inset 0 0 0 1px var(--d-rim)' }}>
        <span style={{ fontSize: small, color: 'var(--c-text-2)', whiteSpace: 'nowrap' }}>{lab || `Wk ${wk}`}</span>{mid}{bottom}
      </div>
    ); };
    const dot = { width: 9 * Math.min(X, 2), height: 9 * Math.min(X, 2), borderRadius: '50%', boxSizing: 'border-box' };
    const word = (s, c) => <span style={{ fontSize: small, fontWeight: 600, color: c, whiteSpace: 'nowrap' }}>{s}</span>;
    const mid = tt ? (tt.mid === 'ring' ? <span style={{ ...dot, border: '1.5px solid var(--c-text-2)' }} /> : <b style={{ fontSize: sc(17, X, 2), fontWeight: 800 }}>{tt.mid}</b>) : isFinal ? letter('L') : <span style={{ ...dot, ...(live ? { background: 'var(--c-live)' } : { border: '1.5px solid var(--c-text-2)' }) }} />;
    const bottom = tt ? <span style={{ fontSize: small, fontWeight: 600, color: 'var(--c-text-2)' }}>{(clean && tt.word) || '\u00A0'}</span> : isFinal ? (clean ? amt(w.you, past.length) : <span style={{ fontSize: small }}>&nbsp;</span>)
      : live ? word('Live', 'var(--c-live-text)') : clean ? word('Closed', 'var(--c-text-2)') : <span style={{ fontSize: small }}>&nbsp;</span>;
    // #call-lean-home-more only (w.open): the strip opens with the tile that says the state in view, at every text size.
    const wide = (lab) => (clean && lab ? Math.max(width, Math.ceil(tw(lab, small, 400)) + 2 * GAP + 2) : width);
    const upTo = past.map((p) => wide(p[3])).concat(w.noThis ? [] : [wide(round)]);
    const openAt = -Math.max(0, upTo.reduce((a, b) => a + b + 6, 0) - 6 + (w.noThis ? 0 : 20) - 362);
    return (
      <div style={{ marginBottom: clean ? 24 : 28 }}>
        {clean ? null : <div style={{ display: 'flex', alignItems: 'center', marginBottom: 12 }}><b style={{ fontSize: 17, fontWeight: 800, flex: 1 }}>Your season</b><Icon d={ICON.right} size={18} width={2} /></div>}
        <div style={{ display: 'flex', gap: 6, width: 1200, marginLeft: w.open ? openAt : clean && w.past ? -(width + 6 + 14) : 0 }}>
          {past.map(([wk, r, g, lab], i) => tile(wk, wk, letter(r), amt(g, i), 'past', lab))}
          {w.noThis ? null : tile(cur, cur, mid, bottom, 'this')}
          {next.map(([wk, n]) => tile(wk, wk, <Crest size={22 * k} />, <span style={{ fontSize: small, color: 'var(--c-text-2)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '100%' }}>{n}</span>, 'next'))}
        </div>
      </div>
    );
  }

  function Standings({ w, clean }) {
    const big = X > 1.3;
    return (
      <div style={{ ...card, padding: clean ? '8px 8px 6px' : '16px 8px 8px', marginBottom: 24 }}>
        {clean ? null : <div style={{ display: 'flex', alignItems: 'center', padding: '0 12px', marginBottom: 8 }}>
          <b style={{ fontSize: 17, fontWeight: 800, flex: 1 }}>Standings</b>
          <span style={{ color: 'var(--c-text-2)', fontSize: 13, marginRight: 8 }}>Through Week {w.through || 3}</span>
          <Icon d={ICON.right} size={18} width={2} />
        </div>}
        {w.rows.map(([r, n, rec, g]) => {
          const me = n === 'stockpile';
          const name = <span style={{ flex: 1, minWidth: 0, fontSize: sc(15, X, 1.6), fontWeight: me ? 700 : 400, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{n}</span>;
          const nums = <><span style={{ color: 'var(--c-text-2)', fontSize: sc(14, X, 1.6) }}>{rec}</span><b className="dr-num" style={{ color: tone(g), fontSize: sc(15, X, 1.6), fontWeight: 800 }}>{money(g)}</b></>;
          return (
            <div key={r} style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 44, padding: big ? '8px 12px' : '0 12px', marginBottom: 2, borderRadius: 10, background: me ? 'var(--c-you-tint)' : 'transparent', boxShadow: me ? 'inset 0 0 0 1.5px var(--c-you)' : 'none' }}>
              <b style={{ width: sc(16, X, 1.3), fontSize: sc(17, X, 1.3) }}>{r}</b>{me ? <window.KSShield tone="violet" sym="candle" part="plain" size={22} /> : <span style={{ marginLeft: -4, marginRight: -4, display: 'grid' }}><Crest size={22} /></span>}
              {big ? <span style={{ flex: 1, minWidth: 0, display: 'grid', gap: 2 }}>{name}<span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>{nums}</span></span> : <>{name}{nums}</>}
            </div>
          );
        })}
      </div>
    );
  }

  function Home({ at, clean, grey, t, label }) {
    useFonts();
    const w = WEEK[at];
    return (
      <Phone t={t} grey={grey} tab="Home" time={w.time} top={TOP} label={label}>
        <Header x={X} />
        {clean ? null : <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, color: 'var(--c-text-2)' }}><span>Your team</span><span>{w.meta || `4th of 4 · ${w.rec} · Week 4 of 11`}</span></div>}
        <div className="dr-num" style={{ fontSize: sc(46, X, 1.2), lineHeight: 1.1, fontWeight: 800, letterSpacing: '-0.01em', margin: clean ? `0 0 ${w.pre ? 20 : 4}px` : '4px 0 6px' }}>{w.value}</div>
        {clean && w.pre ? null : <Gain w={w} />}
        {clean ? <CardClean w={w} /> : <CardToday w={w} />}
        {w.pre ? null : <><Tiles w={w} clean={clean} /><Standings w={w} clean={clean} /></>}
      </Phone>
    );
  }

  const Kept = ({ rows }) => (
    <div style={{ marginTop: 14, maxWidth: 820 }}>
      <b>Small words still on the clean one, and why</b>
      <ul className="b-inv__notes" style={{ marginTop: 6 }}>{rows.map(([k, why]) => <li key={k}><b>{k}:</b> {why}</li>)}</ul>
    </div>
  );
  const pair = (at, title, rows) => (
    <React.Fragment key={at}>
      <h3 className="b-sub">{title}</h3>
      <div className="b-concepts">{[
        fig(`${at}-0`, 'Today', <Home at={at} label={`Home today, ${title}`} />),
        fig(`${at}-1`, 'Clean', <Home at={at} clean label={`Home cleaned, ${title}`} />),
      ]}</div>
      <Kept rows={rows} />
    </React.Fragment>
  );

  function CallLean({ archived = false, decidedNote }) {
    return (
      <section className="b-sec" id="call-lean-screens" aria-labelledby="call-lean-screens-h">
        <header className="b-sec__head">
          <span className="b-sec__n b-sec__n--code">Home</span>
          <div>
            <h2 id="call-lean-screens-h">{archived ? 'Decided: Home without the small lines' : 'Your call: Home without the small lines'}</h2>
            <p className="b-job">Every small line and sub header is gone unless you’d be lost without it. That includes three titles: “This week”, “Your season” (you approved it on November 3) and “Standings”.</p>
          </div>
        </header>
        {archived ? <ul className="b-inv__notes"><li>{decidedNote}</li></ul> : null}
        {pair('final', 'The week is over (your screenshot)', [
          ['“season gain”', 'a red number right under your team’s value looks like today’s loss.'],
          ['“Wk 4”', 'says which week each box is. Week 4 now shows its amount like the others.'],
          ['Not on Home any more', 'when the next week opens, and how many weeks the season has (League › Schedule lists them all).'],
        ])}
        {pair('live', 'During the week', [
          ['“season gain”, “today”', 'two amounts side by side; the words tell them apart.'],
          ['“Wk 4”, “Live”', 'which week it is, and that the scores are still moving.'],
        ])}
        {pair('closed', 'Midweek, market closed', [
          ['“season gain”, “today”', 'the same two amounts.'],
          ['“Wk 4”, “Closed”', 'why the scores aren’t moving. “Closed” is a new word; it replaces “Market closed”.'],
        ])}
        {pair('playoff', 'In the playoffs', [
          ['“Semifinals”', 'which round you’re in. It takes the place of “Wk 12” on this week’s box.'],
        ])}
        {pair('level', 'The dollars are level and the percent decides', [
          ['The L on this week’s box', 'the only place on Home that says who won.'],
        ])}
        {pair('pre', 'Before the season', [
          ['“Mon 2:30 PM GMT”', 'when your first week starts. Today two lines say it; you chose one of them on December 5 (“Scoring starts…”).'],
        ])}
        {CHECKS ? <div className="b-concepts">{[
          fig('g', 'Check grey live', <Home at="live" clean grey label="Home cleaned, grey" />),
          fig('gf', 'Check grey closed', <Home at="closed" clean grey label="Home cleaned, closed, grey" />),
          fig('gp', 'Check grey playoffs', <Home at="playoff" clean grey label="grey" />), fig('dp', 'Check dark pre', <Home at="pre" clean t="dark" label="dark" />),
          fig('d', 'Check dark final', <Home at="final" clean t="dark" label="Home cleaned, dark" />)]}</div> : null}
        {archived ? null : <p style={{ marginTop: 18 }}><b>Answer with:</b> yes, or name what to change.</p>}
      </section>
    );
  }
  window.KSLeanScreensArchived = () => <CallLean archived decidedNote={<><b>Decided (2026-12-12):</b> “yes to home”. Build follows the BUILD block in lean-screens-1212.jsx. The states not drawn here are on #call-lean-home-more.</>} />;
  // The parts, for #call-lean-home-more.
  window.KSLH = { X, CHECKS, TOP, WEEK, THROUGH3, THROUGH4, NEXT, PAST, R11, card, num, Gain, CardToday, CardClean, Tiles, Standings, Kept };
})();

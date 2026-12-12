// ══════════════ #call-lean-home-last: Home around the draft and the next season (2026-12-12) ══════════════
// The last of Home: postponed draft, no draft time, waiting for managers, the draft room open, the renewal cards. Follows
// #call-lean-home-more (before the draft, season over); if he changes those, these follow.
//
// APPROVED (Giorgio, 2026-12-12): "yes".
// BUILD:
// - PreDraftCard.tsx, member, postponed: the tag's words become the headline ("Draft postponed"); "{name} will pick a new time." goes.
// - AutoStartBlockers / DraftBlockersCard.tsx (commissioner): one card, not a card in a card. Postponed: the headline, then what's
//   wrong, then the buttons. At risk: the tag's words become the headline ("Needs you before 4:40 PM GMT") and "The draft can't start
//   yet" goes: the deadline is the fact. Changes his 2026-11-16 pick (#call-blockers-card, A), which kept the tag, heading and rows.
//   Two blockers: each is its line and its control, 20 pt apart. "Invite code" goes where Share sits under the code. Nothing left to
//   fix: the headline and "Pick a new draft time", unchanged.
// - No draft time: the commissioner's card is the two buttons; "Draft" and "No draft time yet" go ("Set draft time" says it). A
//   member's card keeps "No draft time yet"; "{name} will set the draft time." goes.
// - Waiting for managers: the "Draft order · waiting" box goes whole (its bar and "3 of 4 managers" too). "4 needed to draft" stays as
//   the one line in the members card, cut from "3 joined · 4 needed to draft". The dashed circle counts to the 4, as "+1" does today.
// - Dashed circles show only while a seat can still be taken: none in the hour before the draft, as with Share.
// - Room open (the hour before): "Draft room open · starts in" and "You pick 4th" go; the button says the room is open and the order
//   is in it. With no Share, the code row goes (no one can join then, and League settings still has the code). This changes the part
//   of #call-share-locked that kept the code visible, and replaces the "label stays" note in #call-lean-home-more.
// - HomeRenewalAsk: "Season 2" goes. After "I'm out", the "You're out" chip goes: the checked button says it.
// - RenewalCountsCard: "Waiting on {names}" is the headline; "Season 2 · running back" and the counts line go ("See who's in" opens
//   the full list). With no one left to answer, the card goes. More than two names: "Waiting on 3 managers" (NEW words, for the
//   Planner).
// - PreDraftCard.tsx, your own name under your crest: `colors.youText`, not `colors.you` (a fill colour; as text on Dark it is below
//   4.5:1 at this size). The drawings still show `you`, as the app does today.
// - VoiceOver keeps every cut fact.
(function () {
  const { Phone, Header, useFonts, sc, fig } = window.KSNF;
  const { X, CHECKS, TOP, Kept } = window.KSLH;
  const { Seat, Btn, Complete, box, tag } = window.KSLHM;
  const s = (px, cap = 1.3) => sc(px, X, cap);
  const grey = 'var(--c-text-2)';
  const T = ({ children, top = 0 }) => <b style={{ display: 'block', fontSize: s(22, 1.4), fontWeight: 700, lineHeight: 1.25, marginTop: top, textWrap: 'balance' }}>{children}</b>;
  const H = ({ children }) => <b style={{ display: 'block', fontSize: s(17, 1.6), fontWeight: 600, lineHeight: 1.3, textWrap: 'balance' }}>{children}</b>;
  const big = (c) => <div className="dr-num" style={{ fontSize: s(40, 1.2), fontWeight: 800, lineHeight: 1.1 }}>{c}</div>;
  const date = (clean) => <b style={{ display: 'block', fontSize: s(15, 1.6), marginTop: 8 }}>{clean ? 'Draft ' : ''}Mon, Dec 14 · 5:40{' '}PM{' '}GMT</b>;
  const gap = (h) => <div style={{ height: h }} />;
  const first = { ...box, marginTop: 4 };
  const NAMES = ['stockpile', 'Savvy', 'Lucky', 'Snappy', 'Quiet'];

  function Members({ clean, n, seats = 6, caption, share = true, line }) {
    const open = seats - n;
    const row = { display: 'flex', flexWrap: 'wrap', gap: X > 1.3 ? '8px 4px' : 4 };
    return (
      <div style={box}>
        {clean ? null : <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 10 }}><b style={{ fontSize: 17, fontWeight: 600 }}>Members</b><span style={{ fontSize: 13, color: grey }}>{caption}</span></div>}
        <div style={row}>
          {NAMES.slice(0, n).map((m, i) => <Seat key={m} you={i === 0} name={m} />)}
          {clean ? Array.from({ length: share ? open : 0 }, (_, i) => <Seat key={i} open />)
            : open > 0 ? <span style={{ width: 50, height: 44, display: 'grid', placeItems: 'center' }}><span style={{ width: 36, height: 36, borderRadius: 18, boxSizing: 'border-box', border: '1.5px dashed var(--c-text-2)', display: 'grid', placeItems: 'center', fontSize: 13, color: grey }}>+{open}</span></span> : null}
        </div>
        {clean && line ? <div style={{ fontSize: s(15), fontWeight: 600, marginTop: 10 }}>{line}</div> : null}
        {clean && !share ? null : (
          <div style={{ display: 'flex', alignItems: 'center', background: 'var(--c-inset)', borderRadius: 10, padding: '8px 8px 8px 14px', marginTop: 14, minHeight: 44 }}>
            <span style={{ flex: 1 }}>{clean ? null : <span style={{ display: 'block', fontSize: 13, color: grey }}>Invite code</span>}<b style={{ fontSize: s(15), letterSpacing: 2 }}>ABC123</b></span>
            {share ? <span style={{ padding: '10px 18px', borderRadius: 22, background: 'var(--c-surface)', boxShadow: 'inset 0 0 0 1.5px var(--c-border-strong)', fontSize: s(15), fontWeight: 600 }}>Share</span> : null}
          </div>
        )}
      </div>
    );
  }
  const warn = { borderRadius: 14, background: 'var(--c-warn-tint)', boxShadow: 'inset 0 0 0 1px var(--c-warn-line)', padding: 16, margin: '4px 0 24px' };
  const Blocker = ({ clean, risk }) => {
    const body = <><H>BraveLynx31 left the league</H>{gap(14)}<Btn>Move forward with 5</Btn>{gap(8)}<div style={{ borderRadius: 26, background: 'var(--c-surface)' }}><Btn second>Invite someone new</Btn></div></>;
    return (
      <div style={clean ? { ...warn, padding: 20 } : warn}>
        {clean ? <><T>{risk ? <>Needs you before 4:40{' '}PM{' '}GMT</> : 'The draft is postponed'}</T>{gap(6)}{body}</>
          : <>{risk ? <div style={{ marginBottom: 6 }}>{tag('Needs you before 4:40 PM GMT', 'var(--c-warn-text)')}</div> : null}<b style={{ fontSize: 17, fontWeight: 700 }}>{risk ? 'The draft can’t start yet' : 'The draft is postponed'}</b><div style={{ borderRadius: 14, background: 'var(--c-surface)', boxShadow: 'inset 0 0 0 1px var(--d-rim)', padding: 14, marginTop: 12 }}>{body}</div></>}
      </div>
    );
  };

  const BODY = {
    postponed: (c) => <><div style={first}>{c ? <T>Draft postponed</T> : <>{tag('Draft postponed')}<T top={6}>SavvyCondor997 will pick a new time.</T></>}{gap(16)}<Btn>Build your queue</Btn></div><Members clean={c} n={5} caption="5 of 6 joined" /></>,
    postponedc: (c) => <><Blocker clean={c} /><Members clean={c} n={5} caption="5 of 6 joined" /></>,
    risk: (c) => <><Blocker clean={c} risk /><div style={box}>{c ? null : <div style={{ marginBottom: 6 }}>{tag('Draft')}</div>}{big('1h 57m')}{date(c)}{gap(16)}<Btn>Build your queue</Btn></div><Members clean={c} n={5} caption="5 of 6 joined" /></>,
    notime: (c) => <><div style={first}>{c ? null : <>{tag('Draft')}<T top={6}>No draft time yet</T>{gap(16)}</>}<Btn>Set draft time</Btn>{gap(8)}<Btn second>Build your queue</Btn></div><Members clean={c} n={5} caption="5 of 6 joined" /></>,
    notimem: (c) => <><div style={first}>{c ? null : tag('Draft')}<T top={c ? 0 : 6}>No draft time yet</T>{c ? null : <span style={{ display: 'block', fontSize: 15, color: grey, marginTop: 4 }}>SavvyCondor997 will set the draft time.</span>}{gap(16)}<Btn>Build your queue</Btn></div><Members clean={c} n={5} caption="5 of 6 joined" /></>,
    waiting: (c) => (
      <>
        <div style={first}>
          {c ? null : <div style={{ marginBottom: 6 }}>{tag('Draft')}</div>}{big('2d 06h 40m')}{date(c)}
          {c ? null : <div style={{ borderRadius: 12, background: 'var(--c-inset)', padding: 14, marginTop: 16 }}>{tag('Draft order · waiting')}<div style={{ display: 'flex', gap: 6, margin: '10px 0' }}>{[1, 1, 1, 0].map((on, i) => <span key={i} style={{ flex: 1, height: 8, borderRadius: 4, background: on ? 'var(--c-you)' : 'var(--c-track, var(--c-border-strong))' }} />)}</div><span style={{ fontSize: 13 }}>3 of 4 managers</span></div>}
        </div>
        <Members clean={c} n={3} seats={4} caption="3 joined · 4 needed to draft" line="4 needed to draft" />
      </>
    ),
    room: (c) => <><div style={first}>{c ? null : <div style={{ marginBottom: 6 }}>{tag('Draft room open · starts in')}</div>}{big('57:50')}{date(c)}{c ? null : <b style={{ display: 'block', fontSize: 15, marginTop: 8, color: 'var(--c-you-text)' }}>You pick 4th</b>}{gap(16)}<Btn>Go to the draft room</Btn></div><Members clean={c} n={5} caption="5 of 6 joined" share={false} /></>,
    ask: (c, t) => {
      const two = <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginTop: 16 }}><Btn second>I’m out</Btn><Btn>I’m in</Btn></div>;
      const card = <div style={box}>{c ? null : <div style={{ marginBottom: 6 }}>{tag('Season 2', grey)}</div>}<H>SavvyCondor997 is running{'\u00A0'}it{'\u00A0'}back. Are{'\u00A0'}you{'\u00A0'}in?</H>{two}</div>;
      return <Complete clean={c} t={t} tail={c ? <div style={{ marginTop: 24 }}>{card}</div> : card} />;
    },
    counts: (c) => (
      <>
        <div style={first}>
          {c ? <T>Waiting on BraveLynx31</T> : <>{tag('Season 2 · running back', grey)}<span style={{ display: 'block', fontSize: 15, marginTop: 8 }}>3 running back · 1 new · 1 out · 1 no reply yet</span><span style={{ display: 'block', fontSize: 13, color: grey, marginTop: 4 }}>Waiting on BraveLynx31.</span></>}
          {gap(16)}<Btn second>See who’s in</Btn>
        </div>
        {c ? <div style={{ marginBottom: 24 }}><Btn>Build your queue</Btn></div> : <div style={box}>{tag('Draft')}{gap(14)}<Btn>Build your queue</Btn></div>}
        <Members clean={c} n={4} caption="4 of 6 joined" />
      </>
    ),
  };
  const TIME = { risk: '3:43', room: '4:42', ask: '2:31' };
  function Screen({ at, clean, t, grey: g, label }) {
    useFonts();
    return <Phone t={t} grey={g} tab="Home" time={TIME[at] || '11:00'} top={TOP} label={label}><Header x={X} />{BODY[at](clean, t)}</Phone>;
  }
  const pair = (at, title, rows) => (
    <React.Fragment key={at}>
      <h3 className="b-sub">{title}</h3>
      <div className="b-concepts">{[fig(`${at}0`, 'Today', <Screen at={at} label={`Home today, ${title}`} />), fig(`${at}1`, 'Clean', <Screen at={at} clean label={`Home cleaned, ${title}`} />)]}</div>
      <Kept rows={rows} />
      {CHECKS ? <div className="b-concepts">{[fig(`${at}g`, 'Check grey', <Screen at={at} clean grey label="grey" />), fig(`${at}d`, 'Check dark', <Screen at={at} clean t="dark" label="dark" />)]}</div> : null}
    </React.Fragment>
  );
  window.KSLeanHomeLastArchived = () => (
    <section className="b-sec" id="call-lean-home-last" aria-labelledby="call-lean-home-last-h">
      <header className="b-sec__head"><span className="b-sec__n b-sec__n--code">Home</span><div><h2 id="call-lean-home-last-h">Your call: Home around the draft and the next season</h2><p className="b-job">The last of Home, cleaned the same way.</p></div></header>
      {pair('notime', 'No draft time yet, you run the league', [['None', '“Set draft time” says there isn’t one.']])}
      {pair('notimem', 'No draft time yet, someone else runs it', [['“No draft time yet”', 'why there’s no countdown.']])}
      {pair('waiting', 'Not enough managers yet', [['“4 needed to draft”', 'the draft can’t happen without one more.'], ['Not on Home any more', 'the draft order box. There’s no order until the fourth manager joins.']])}
      {pair('room', 'The hour before the draft', [['“Draft”', 'what the countdown is counting to.'], ['Not on Home any more', 'your pick number, which is in the draft room, and the invite code, which no one can use in that hour. It’s still in League settings.']])}
      {pair('risk', 'Something is stopping the draft, you run the league', [['“Needs you before 4:40 PM GMT”', 'after that, the draft is postponed.'], ['“BraveLynx31 left the league”', 'what you need to fix.'], ['This changes your pick from 16 November', '“The draft can’t start yet” goes; the time is now the heading.']])}
      {pair('postponedc', 'The draft is postponed, you run the league', [['“BraveLynx31 left the league”', 'what you need to fix.']])}
      {pair('postponed', 'The draft is postponed, someone else runs it', [['“Draft postponed”', 'why there’s no countdown.']])}
      {pair('ask', 'The season is over, the league is running it back', [['The question', 'it’s what the two buttons answer.']])}
      {pair('counts', 'Next season, not everyone has answered', [['“Waiting on BraveLynx31”', 'the draft can’t be set until they answer.'], ['Not on Home any more', 'the counts. “See who’s in” has them.']])}
      <p style={{ marginTop: 18 }}><b>Decided (2026-12-12):</b> “yes”. Build follows the BUILD block in lean-home-last-1212.jsx.</p>
    </section>
  );
})();

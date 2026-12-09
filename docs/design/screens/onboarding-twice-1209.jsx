// Stockpile key-screens board — two onboarding calls from docs/plans/2026-11-25-onboarding-finish-and-feel.md (2026-12-09).
// #call-one-get-started (Part 1, item 4): a cold install reads "Get started" twice in a row, the last intro card's button
// (OnboardingPager.tsx Footer) and the next screen's title (GetStarted.tsx). A: the card's button says "Next", as cards 1
// and 2 do; B: the button keeps "Get started" and the screen drops its title (the brand lockup is already its header).
// #call-open-mail (Part 2, item 1): "Open Mail" on "Check your email" (ConfirmEmailSent.tsx). The screen already says
// "Back to sign in" twice, the back row at the top (AuthScaffold) and the card's first button. A: "Open Mail" takes the
// first button and the repeated "Back to sign in" button goes, so the card keeps a pair; B: three buttons. Both: with no
// Mail app on the phone the button is not there, and the screen is today's.
// Sizes follow the app's type tokens and caps (display 32 / 1.6x, title 22 / 1.6x, headline 17 / 1.6x, body 15 uncapped
// but the card's message capped at the title's size). Review notes sit under the phones.
(function () {
  const { Icon } = window.KSKit;
  const { Fit } = window.KSGN;
  const Th = ({ t, children }) => <div className={`dr dir-a${t === 'light' ? ' dir-a-light' : ''}`}>{children}</div>;
  const k = (x, cap) => Math.min(x, cap || x);
  const fs = (px, x, cap, lh = 1.25) => ({ fontSize: Math.round(px * k(x, cap)), lineHeight: `${Math.round(px * lh * k(x, cap))}px` });
  const AX5 = 3.1;
  const MAIL = 'M4 6h16v12H4zM4 7l8 6 8-6';
  const BACK = 'm15 6-6 6 6 6';
  const RIGHT = 'm9 6 6 6-6 6';
  const PLUS = 'M12 5v14M5 12h14';
  const TROPHY = 'M8 4h8v5a4 4 0 0 1-8 0zM8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M9 20h6';

  function OS() {
    return <div className="ks-os"><span>9:41</span><span className="ks-os__island" /><span className="ks-os__icons"><span className="ks-os__bars"><i /><i /><i /><i /></span><span className="ks-os__batt"><i /></span></span></div>;
  }
  function Phone({ t = 'light', grey, label, children }) {
    return (
      <Th t={t}>
        <div className="ks-device" role="img" aria-label={label} style={{ filter: grey ? 'grayscale(1)' : 'none' }}>
          <OS />
          <div style={{ position: 'absolute', top: 54, left: 0, right: 0, bottom: 0, padding: '0 20px 34px', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>{children}</div>
          <span className="ks-home-ind" style={{ zIndex: 6 }} />
        </div>
      </Th>
    );
  }
  const Btn = ({ x, line, children }) => (
    <span className={line ? 'dr-btn dr-btn--line' : 'dr-btn'} style={{ width: '100%', minHeight: 52, height: 'auto', padding: '12px 16px', textAlign: 'center', ...fs(17, x, 1.6), fontWeight: 700 }}>{children}</span>
  );

  // ── 1 · The last intro card. label: its button. ──
  function Card3({ t, x = 1, grey, label, button }) {
    const art = x > 1 ? 0.78 : 1;
    return (
      <Phone t={t} grey={grey} label={label}>
        <span style={{ alignSelf: 'flex-end', minHeight: 44, display: 'grid', alignItems: 'center', ...fs(15, x, 1.6), color: 'var(--c-text-2)' }}>Skip</span>
        <div style={{ borderRadius: 18, boxShadow: 'inset 0 0 0 1px var(--c-border)', background: 'var(--c-bg)', padding: `${Math.round(40 * art)}px 14px ${Math.round(30 * art)}px`, display: 'grid', justifyItems: 'center', gap: 14 * art, marginTop: 6 }}>
          <span style={{ fontSize: 11, fontWeight: 800, letterSpacing: 1.2, padding: '3px 10px', borderRadius: 10, background: 'var(--c-inset)', color: 'var(--c-text-2)' }}>FINAL</span>
          <div style={{ width: '100%', display: 'grid', gridTemplateColumns: '1fr 1fr', borderRadius: 12, overflow: 'hidden', boxShadow: 'inset 0 0 0 1px var(--c-border)', background: 'var(--c-surface)' }}>
            {[['RB', 'Roberto B.', '+$351.77', true], ['GB', 'Gianluigi B.', '−$38.88', false]].map(([i, n, v, you]) => (
              <div key={i} style={{ padding: `${Math.round(14 * art)}px 10px`, display: 'grid', gap: 8 * art, justifyItems: you ? 'start' : 'end', background: you ? 'var(--c-you-tint, var(--c-inset))' : 'transparent' }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: 6, flexDirection: you ? 'row' : 'row-reverse' }}>
                  <span style={{ width: 34 * art, height: 34 * art, borderRadius: '50%', background: you ? 'var(--c-accent)' : 'var(--c-text-2)', color: 'var(--c-bg)', display: 'grid', placeItems: 'center', fontSize: 12, fontWeight: 700 }}>{i}</span>
                  <b style={{ fontSize: 12, color: 'var(--c-text)' }}>{n}</b>
                </span>
                <b className="dr-num" style={{ fontSize: Math.round(26 * art), color: 'var(--c-text)' }}>{v}</b>
              </div>
            ))}
          </div>
          <b style={{ fontSize: 15, color: 'var(--c-text)' }}>You win Week 6</b>
        </div>
        <span style={{ ...fs(32, x, 1.6, 1.12), fontWeight: 800, letterSpacing: -0.5, color: 'var(--c-text)', marginTop: 24 }}>Best performance by Friday's close wins.</span>
        <span style={{ flex: 1 }} />
        <span style={{ display: 'flex', gap: 5, marginBottom: 14 }}>{[0, 1, 2].map((d) => <i key={d} style={{ width: d === 2 ? 22 : 6, height: 6, borderRadius: 3, background: d === 2 ? 'var(--c-text)' : 'var(--c-border-strong)' }} />)}</span>
        <Btn x={x}>{button}</Btn>
      </Phone>
    );
  }
  // ── 1 · Get started (the two choices). titled: the screen's "Get started" heading. ──
  function Choices({ t, x = 1, grey, label, titled }) {
    const choice = (d, title) => (
      <div style={{ display: 'flex', alignItems: 'center', gap: 16, padding: '18px 16px', borderRadius: 16, background: 'var(--c-surface)', boxShadow: 'inset 0 0 0 1px var(--c-border-strong)' }}>
        <span style={{ width: 48, height: 48, flex: '0 0 48px', borderRadius: 14, background: 'var(--c-inset)', display: 'grid', placeItems: 'center', color: 'var(--c-text)' }}><Icon d={d} size={24} width={2} /></span>
        <b style={{ flex: 1, minWidth: 0, ...fs(17, x, 1.6), color: 'var(--c-text)' }}>{title}</b>
        <span style={{ color: 'var(--c-text-2)', display: 'grid' }}><Icon d={RIGHT} size={16} width={2.4} /></span>
      </div>
    );
    return (
      <Phone t={t} grey={grey} label={label}>
        <span style={{ display: 'flex', alignItems: 'flex-end', gap: 8, marginTop: 22 }}>
          <span style={{ display: 'flex', alignItems: 'flex-end', gap: 3, height: 26 }}>{[12, 18, 26].map((h, i) => <i key={i} style={{ width: 6, height: h, borderRadius: 2, background: i === 2 ? 'var(--c-accent)' : 'var(--c-text-2)' }} />)}</span>
          <b style={{ ...fs(22, x, 1.6, 1.1), color: 'var(--c-text)' }}>Stockpile</b>
        </span>
        {titled ? <b style={{ ...fs(32, x, 1.6, 1.12), fontWeight: 800, color: 'var(--c-text)', marginTop: 18 }}>Get started</b> : null}
        <div style={{ display: 'grid', gap: 18, marginTop: titled ? 22 : 30 }}>{choice(PLUS, 'Create a league')}{choice(TROPHY, 'Join with a code')}</div>
        <span style={{ textAlign: 'center', marginTop: 26, ...fs(15, x), color: 'var(--c-text-2)' }}>Already have an account? <b style={{ color: 'var(--c-accent)' }}>Sign in</b></span>
      </Phone>
    );
  }

  // ── 2 · Check your email. v: 'a' (Open Mail + Send again), 'b' (three buttons), 'today' (no Mail on the phone). ──
  function CheckEmail({ t, x = 1, grey, label, v }) {
    const first = v === 'today' ? 'Back to sign in' : 'Open Mail';
    return (
      <Phone t={t} grey={grey} label={label}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 4, minHeight: 44, color: 'var(--c-text-2)', ...fs(13, x, 2), fontWeight: 500 }}><Icon d={BACK} size={14} width={2.4} />Back to sign in</span>
        <span style={{ flex: 1 }} />
        <div style={{ borderRadius: 18, background: 'var(--c-surface)', boxShadow: 'inset 0 0 0 1px var(--c-border)', padding: '28px 20px', display: 'grid', justifyItems: 'center', gap: 12, textAlign: 'center' }}>
          <span style={{ width: 64, height: 64, borderRadius: 32, background: 'var(--c-inset)', display: 'grid', placeItems: 'center', color: 'var(--c-text-2)' }}><Icon d={MAIL} size={28} width={2} /></span>
          <b style={{ ...fs(22, x, 1.6), color: 'var(--c-text)', marginTop: 12 }}>Check your email</b>
          <span style={{ ...fs(15, x, 2.35, 1.45), color: 'var(--c-text-2)', overflowWrap: 'anywhere' }}>We sent a link to luca@example.com. Tap it to finish creating your account.</span>
          <div style={{ width: '100%', display: 'grid', gap: 12, marginTop: 8 }}>
            <Btn x={x}>{first}</Btn>
            {v === 'b' ? <Btn x={x} line>Back to sign in</Btn> : null}
            <Btn x={x} line>Didn't receive it? Send again</Btn>
          </div>
        </div>
        <span style={{ flex: 1.3 }} />
      </Phone>
    );
  }

  const fig = (key, cap, node, note) => (
    <figure key={key} className="b-fig b-fig--inv" style={{ margin: 0 }}><Fit>{node}</Fit><figcaption><b>{cap}</b>{note ? <span className="b-annot">Review note: {note}</span> : null}</figcaption></figure>
  );
  const Sub = ({ children }) => <h3 className="b-sub">{children}</h3>;

  function CallOneGetStarted({ archived = false, decidedNote }) {
    return (
      <section className="b-sec" id="call-one-get-started" aria-labelledby="call-one-get-started-h">
        <header className="b-sec__head">
          <span className="b-sec__n b-sec__n--code">Onboarding</span>
          <div>
            <h2 id="call-one-get-started-h">{archived ? 'Decided: one “Get started”' : 'Your call: one “Get started”'}</h2>
            <p className="b-job">A new install: the last intro card, then the screen after it. Today both say “Get started”, one after the other.</p>
          </div>
        </header>
        <ul className="b-inv__notes">
          <li><b>A · the card says “Next”:</b> the last card’s button reads “Next”, as the first two cards’ do. The next screen keeps its “Get started” heading.</li>
          <li><b>B · the screen drops its heading:</b> the card keeps “Get started”. The next screen starts with the Stockpile name, then the two choices.</li>
          <li><b>The Design Lead recommends A.</b> The three cards’ button then works the same way, and the screen where you choose keeps its heading.</li>
          <li><b>New words:</b> none. “Next” is already on the first two cards.</li>
          <li>{archived ? decidedNote : <><b>Answer with:</b> A or B.</>}</li>
        </ul>
        <Sub>Light · the two screens in order</Sub>
        <div className="b-concepts">{[
          fig('a1', 'A · the last card', <Card3 button="Next" label="A: the last intro card, its button says Next" />, 'The only change in A: this button.'),
          fig('a2', 'A · the next screen', <Choices titled label="A: Get started, with its heading, as today" />, 'As today.'),
        ]}</div>
        <div className="b-concepts">{[
          fig('b1', 'B · the last card', <Card3 button="Get started" label="B: the last intro card, its button says Get started, as today" />, 'As today.'),
          fig('b2', 'B · the next screen', <Choices label="B: the choices screen with no heading" />, 'The only change in B: no “Get started” heading.'),
        ]}</div>
        <Sub>Your text size · the screen that changes</Sub>
        <div className="b-concepts">{[
          fig('a-x', 'A · your text size', <Card3 x={AX5} button="Next" label="A, largest text size" />),
          fig('b-x', 'B · your text size', <Choices x={AX5} label="B, largest text size" />),
        ]}</div>
        <Sub>Dark</Sub>
        <div className="b-concepts">{[
          fig('a-d', 'A · Dark', <Card3 t="dark" button="Next" label="A, Dark" />),
          fig('b-d', 'B · Dark', <Choices t="dark" label="B, Dark" />),
        ]}</div>
        <Sub>The whole screen grey</Sub>
        <div className="b-concepts">{[
          fig('a-g', 'A · grey', <Card3 grey button="Next" label="A, greyscale" />),
          fig('b-g', 'B · grey', <Choices grey label="B, greyscale" />),
        ]}</div>
      </section>
    );
  }

  function CallOpenMail({ archived = false, decidedNote }) {
    return (
      <section className="b-sec" id="call-open-mail" aria-labelledby="call-open-mail-h">
        <header className="b-sec__head">
          <span className="b-sec__n b-sec__n--code">Onboarding</span>
          <div>
            <h2 id="call-open-mail-h">{archived ? 'Decided: where “Open Mail” goes' : 'Your call: where “Open Mail” goes'}</h2>
            <p className="b-job">“Check your email”, after signing up with email. A new button opens the Mail app.</p>
          </div>
        </header>
        <ul className="b-inv__notes">
          <li><b>Today the screen says “Back to sign in” twice:</b> at the top left, and again as the card’s first button.</li>
          <li><b>A · two buttons:</b> “Open Mail” first, “Didn’t receive it? Send again” under it. The second “Back to sign in” goes; the one at the top left stays.</li>
          <li><b>B · three buttons:</b> “Open Mail”, “Back to sign in”, “Didn’t receive it? Send again”.</li>
          <li><b>The same in both:</b> the button opens Apple’s Mail app. On a phone without Mail it isn’t shown, and the screen is as it is today.</li>
          <li><b>The Design Lead recommends A.</b> One button to go back is enough, and the card keeps two buttons.</li>
          <li><b>New words:</b> “Open Mail” (in the plan, for your yes).</li>
          <li>{archived ? decidedNote : <><b>Answer with:</b> A or B, and yes or no to “Open Mail”.</>}</li>
        </ul>
        <Sub>Light</Sub>
        <div className="b-concepts b-concepts--three">{[
          fig('a-l', 'A · two buttons', <CheckEmail v="a" label="A: Open Mail, then Didn't receive it? Send again" />),
          fig('b-l', 'B · three buttons', <CheckEmail v="b" label="B: Open Mail, Back to sign in, then Send again" />),
          fig('n-l', 'The same in both · a phone without Mail', <CheckEmail v="today" label="No Mail app: the screen as today" />, 'As today: no “Open Mail”.'),
        ]}</div>
        <Sub>Your text size</Sub>
        <div className="b-concepts">{[
          fig('a-x', 'A · your text size', <CheckEmail x={AX5} v="a" label="A, largest text size" />),
          fig('b-x', 'B · your text size', <CheckEmail x={AX5} v="b" label="B, largest text size" />),
        ]}</div>
        <Sub>Dark</Sub>
        <div className="b-concepts">{[
          fig('a-d', 'A · Dark', <CheckEmail t="dark" v="a" label="A, Dark" />),
          fig('b-d', 'B · Dark', <CheckEmail t="dark" v="b" label="B, Dark" />),
        ]}</div>
        <Sub>The whole screen grey</Sub>
        <div className="b-concepts">{[
          fig('a-g', 'A · grey', <CheckEmail grey v="a" label="A, greyscale" />),
          fig('b-g', 'B · grey', <CheckEmail grey v="b" label="B, greyscale" />),
        ]}</div>
      </section>
    );
  }

  window.KSOneGetStarted = () => null;
  window.KSOneGetStartedArchived = () => <CallOneGetStarted archived decidedNote={<><b>Decided (2026-12-09):</b> “A”, “We can use the word next”. The last intro card’s button says “Next”, as the first two do; the next screen keeps its “Get started” heading. B (drop the heading) not picked. Seeing card 3 here he also rejected the intro cards themselves (“so bland and so bad and so bleh”); their redo is new scope, framed by the Planner, and the button rule carries over to it.</>} />;
  window.KSOpenMail = () => <CallOpenMail />;
  window.KSOpenMailArchived = () => null;
})();

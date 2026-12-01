// Stockpile key-screens board — "Your call: the claim composer and the report's days" (2026-12-01).
// Stocks tab part 3, workstream 7 (the claims app). From the Planner's answers, point 13 of
// docs/plans/2026-11-18-stocks-tab.md (PR #655). Extends #call-stocks-tab-lists (the composer: the trade review
// re-labelled), #call-claims-order and #call-league-activity (the Claims report). One label per option; every new
// word is a PROPOSAL for his yes. Four calls (G2, G3, G4, G7) and two checks with no call (G5, G8).
//   The composer, REDRAWN 2026-12-01 on his ruling ("far too many words"): what you pick up (+), what you drop (−), and
//   Claim; words only where you can't. A: only words the app has. B: with ADD and DROP (new). Budget, tier, per-slot.
//   (Replaces G2, G3 and G4 of the first version; G3 is gone, not reworded.)
//   G7 · the Claims report's day picker, opened: only the days the server says have a report.
//   G5 · the pending number in "Claims" (his pick: "Claims (with the number pending)").
//   G8 · Standings, Schedule, Playoffs, Activity, History at his text size.
// Review notes sit under the phones.
(function () {
  const { Icon, ICON } = window.KSKit;
  const GN = window.KSGN;
  const { Fit } = GN;
  const Th = ({ t, children }) => <div className={`dr dir-a${t === 'light' ? ' dir-a-light' : ''}`}>{children}</div>;
  const k = (x, cap) => Math.min(x, cap || x);
  const fs = (px, x, cap = 1.3, lh = 1.28) => ({ fontSize: Math.round(px * k(x, cap)), lineHeight: `${Math.round(px * lh * k(x, cap))}px` });
  const AX5 = 3.1;
  const CLAIM = { light: '#A34C1B', dark: '#F9A781' };
  const FILLS = 'fills Mon 9:30 AM ET';
  const NW = ({ children }) => <span style={{ whiteSpace: 'nowrap' }}>{children}</span>;
  const STORE = 'M4.5 4h15l1.5 5H3z M3 9c0 1.5 1.1 2.5 2.5 2.5S8 10.5 8 9c0 1.5 1.1 2.5 2.5 2.5S13 10.5 13 9c0 1.5 1.1 2.5 2.5 2.5S18 10.5 18 9c0 1.5 1.1 2.5 2.5 2.5 M5 11.5V20h14v-8.5 M10 20v-5h4v5';

  function OS() {
    return <div className="ks-os"><span>9:41</span><span className="ks-os__island" /><span className="ks-os__icons"><span className="ks-os__bars"><i /><i /><i /><i /></span><span className="ks-os__batt"><i /></span></span></div>;
  }
  function Phone({ t = 'light', label, grey, tab, children }) {
    return (
      <Th t={t}>
        <div className="ks-device" role="img" aria-label={label} style={{ filter: grey ? 'grayscale(1)' : 'none' }}>
          <OS />
          <div style={{ position: 'absolute', top: 54, left: 0, right: 0, bottom: tab ? 78 : 0, padding: '0 16px', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>{children}</div>
          {tab ? <TabBar on={tab} /> : null}
          <span className="ks-home-ind" style={{ zIndex: 6 }} />
        </div>
      </Th>
    );
  }
  function TabBar({ on }) {
    const tb = (d, l) => <span key={l} style={{ display: 'grid', justifyItems: 'center', gap: 2, color: l === on ? 'var(--c-accent)' : 'var(--c-text-2)', fontSize: 10, fontWeight: 600 }}><Icon d={d} size={22} width={2} />{l}</span>;
    return <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 78, background: 'var(--c-bg)', borderTop: '1px solid var(--c-border)', display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', paddingTop: 8, zIndex: 3 }}>{tb(ICON.home, 'Home')}{tb(ICON.matchup, 'Matchup')}{tb(ICON.league, 'League')}{tb(ICON.portfolio, 'Portfolio')}{tb(STORE, 'Stocks')}</div>;
  }
  const Disc = ({ sym }) => <span style={{ width: 40, height: 40, flex: '0 0 40px', borderRadius: 20, background: 'var(--c-inset)', display: 'grid', placeItems: 'center', fontSize: sym.length > 3 ? 9.5 : 10.5, fontWeight: 800, color: 'var(--c-text)' }}>{sym}</span>;
  const Row = ({ x, a, b }) => <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '10px 0', borderBottom: '1px solid var(--c-border)', ...fs(15, x) }}><span style={{ color: 'var(--c-text-2)', flex: '0 0 auto' }}>{a}</span><span style={{ color: 'var(--c-text)', fontWeight: 600, textAlign: 'right' }}>{b}</span></div>;
  const Label = ({ x, children }) => <span style={{ ...fs(11, x), fontWeight: 800, letterSpacing: 1, color: 'var(--c-text-2)', margin: '14px 0 4px' }}>{children}</span>;
  // ── The composer, redrawn (his ruling 2026-12-01, "far too many words"): what you pick up, what you drop (or that it
  // comes from your budget), and Claim. Words only where you CAN'T. v: 'a' (only words the app has) | 'b' (+ "ADD"/"DROP").
  const CO = { AMGN: 'Amgen', DIS: 'Disney', KO: 'Coca-Cola', PYPL: 'PayPal', NVDA: 'Nvidia', COST: 'Costco' };
  const LEAGUE = { budget: 'Budget Bowl', tier: 'Tier Cup', slot: 'Stock Scudetto' };
  // The drop choices each league offers (tier/category: only sales that would make room, sale_fit; the rest aren't shown).
  const CHOICES = {
    budget: [['budget'], ['sale', 'DIS'], ['sale', 'KO'], ['sale', 'PYPL']],
    tier: [['sale', 'DIS']],
    slot: [['sale', 'NVDA'], ['sale', 'COST'], ['sale', 'PYPL']],
    slotFreed: [['sale', 'NVDA'], ['sale', 'COST'], ['freed', 'TSLA']],
  };
  const WALLET = 'M4 7.5h14.5a1.5 1.5 0 0 1 1.5 1.5v8a1.5 1.5 0 0 1-1.5 1.5H5.5A1.5 1.5 0 0 1 4 17V7.5z M4 7.5 15.5 4.6 M15.5 13h2';
  function Mark({ kind, t }) {
    // + (pick up, the claim colour), − (the drop you chose, the loss colour), ○ (another drop you could choose).
    const base = { width: 24, height: 24, flex: '0 0 24px', borderRadius: 12, display: 'grid', placeItems: 'center', fontSize: 17, fontWeight: 800, lineHeight: 1 };
    if (kind === 'add') return <span style={{ ...base, background: CLAIM[t], color: t === 'light' ? '#fff' : '#080D25' }}>+</span>;
    if (kind === 'drop') return <span style={{ ...base, background: 'var(--c-loss-fill)', color: 'var(--c-on-you)' }}>−</span>;
    if (kind === 'pay') return <span style={{ ...base, background: 'var(--c-accent)', color: 'var(--c-on-accent)' }}><Icon d={ICON.check} size={13} width={3} /></span>;
    return <span style={{ ...base, boxShadow: 'inset 0 0 0 2px var(--c-border-strong)' }} />;
  }
  function Item({ x, t, mark, choice, chosen }) {
    const [kind, sym] = choice;
    const lead = kind === 'budget'
      ? <span style={{ width: 40, height: 40, flex: '0 0 40px', borderRadius: 20, background: 'var(--c-inset)', display: 'grid', placeItems: 'center', color: 'var(--c-text)' }}><Icon d={WALLET} size={20} width={2} /></span>
      : kind === 'freed'
        ? <span style={{ width: 40, height: 40, flex: '0 0 40px', borderRadius: 20, boxShadow: 'inset 0 0 0 2px var(--c-border-strong)', borderStyle: 'dashed', display: 'grid', placeItems: 'center', fontSize: 10.5, fontWeight: 800, color: 'var(--c-text-2)' }}>{sym}</span>
        : <Disc sym={sym} />;
    const title = kind === 'budget' ? 'From your budget' : kind === 'freed' ? `${sym} slot` : sym;
    const sub = kind === 'sale' ? CO[sym] : null;
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 0', borderBottom: '1px solid var(--c-border)', opacity: mark === 'other' ? 0.85 : 1 }}>
        <Mark kind={mark} t={t} />
        {lead}
        <span style={{ flex: 1, minWidth: 0, display: 'grid' }}>
          <b style={{ ...fs(16, x), color: 'var(--c-text)' }}>{title}</b>
          {sub ? <span style={{ ...fs(13, x), color: 'var(--c-text-2)' }}>{sub}</span> : null}
        </span>
      </div>
    );
  }
  const Cant = ({ x, children }) => <div style={{ padding: '10px 0 10px 36px', ...fs(15, x), fontWeight: 600, color: 'var(--c-loss)', borderBottom: '1px solid var(--c-border)' }}>{children}</div>;
  const Tag = ({ x, children }) => <span style={{ ...fs(11, x), fontWeight: 800, letterSpacing: 1, color: 'var(--c-text-2)', margin: '12px 0 0' }}>{children}</span>;
  /** league: budget | tier | slot. state: ok | over (budget: the chosen sale doesn't cover) | none (nothing can pay) | freed (per-slot). */
  function Composer({ t = 'light', x = 1, v = 'a', league = 'tier', state = 'ok', grey, label }) {
    const choices = league === 'slot' && state === 'freed' ? CHOICES.slotFreed : CHOICES[league];
    // Nothing is picked for you when there are several stocks to drop and no budget or freed slot to pay with: a silent
    // default for which stock to sell is risky. Claim stays grey until you tap one.
    const chosen = league === 'budget' ? (state === 'over' ? 2 : 0) : league === 'slot' ? (state === 'freed' ? 2 : state === 'sale' ? 0 : -1) : 0;
    const cant = state === 'over' || state === 'short' || state === 'none';
    const unpicked = chosen === -1;
    return (
      <Phone t={t} grey={grey} label={label}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 0 4px' }}>
          <span style={{ ...fs(15, x), color: 'var(--c-text-2)' }}>{LEAGUE[league]}</span>
          <span style={{ color: 'var(--c-text-2)', display: 'grid' }}><Icon d={ICON.close} size={22} width={2.2} /></span>
        </div>
        {v === 'b' ? <Tag x={x}>ADD</Tag> : <div style={{ height: 8 }} />}
        <Item x={x} t={t} mark="add" choice={['sale', 'AMGN']} />
        {v === 'b' ? <Tag x={x}>DROP</Tag> : <div style={{ height: 14 }} />}
        {state === 'none'
          ? <Cant x={x}>None of your stocks can make room for AMGN.</Cant>
          : choices.map((c, i) => (
            <React.Fragment key={i}>
              <Item x={x} t={t} mark={i === chosen ? (c[0] === 'budget' ? 'pay' : 'drop') : 'other'} choice={c} />
              {state === 'over' && i === chosen ? <Cant x={x}>That’s more than your budget left.</Cant> : null}
              {state === 'short' && i === chosen ? <Cant x={x}>AMGN costs more than your budget left.</Cant> : null}
            </React.Fragment>
          ))}
        <div style={{ flex: 1 }} />
        <span style={{ display: 'grid', placeItems: 'center', minHeight: 50, borderRadius: 25, background: CLAIM[t], color: t === 'light' ? '#fff' : '#080D25', opacity: cant || unpicked ? 0.4 : 1, ...fs(17, x), fontWeight: 800, marginBottom: 26 }}>Claim</span>
      </Phone>
    );
  }

  // ── G7 · the Claims report's day picker, opened. Only report days: no Tue Nov 24, no Thu Nov 26. ──
  const DAYS = ['Mon, Nov 30', 'Fri, Nov 27', 'Wed, Nov 25', 'Mon, Nov 23', 'Fri, Nov 20', 'Thu, Nov 19'];
  function Report({ x }) {
    const card = (who, place, buy, sell) => (
      <div style={{ display: 'grid', gap: 6, padding: '10px 12px', borderRadius: 12, background: 'var(--c-surface)', boxShadow: 'inset 0 0 0 1px var(--c-rim)', marginBottom: 8 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between' }}><b style={{ ...fs(15, x), color: 'var(--c-text)' }}>{who}</b><span style={{ ...fs(13, x), color: 'var(--c-text-2)', fontWeight: 600 }}>{place}</span></div>
        <span style={{ ...fs(14, x), color: 'var(--c-text-2)' }}><b style={{ color: 'var(--c-accent)' }}>+</b> Bought <b style={{ color: 'var(--c-text)' }}>{buy}</b></span>
        <span style={{ ...fs(14, x), color: 'var(--c-text-2)' }}>− Sold <b style={{ color: 'var(--c-text)' }}>{sell}</b></span>
      </div>
    );
    return (
      <>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr auto 1fr', alignItems: 'center', padding: '8px 0 10px' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2, color: 'var(--c-accent)', ...fs(16, x), fontWeight: 600 }}><Icon d={ICON.left} size={18} width={2.4} />League</span>
          <b style={{ ...fs(17, x), color: 'var(--c-text)', whiteSpace: 'nowrap' }}>Claims report</b><span />
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 12 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--c-accent)', ...fs(15, x), fontWeight: 700 }}><NW>Mon, Nov 30</NW><span style={{ display: 'grid', transform: 'rotate(90deg)' }}><Icon d={ICON.right} size={13} width={2.6} /></span></span>
        </div>
        {card('Paolo M.', 'Priority: 1st', 'AMD', 'QCOM')}
        {card('Roberto B.', 'Priority: 3rd', 'AMGN', 'DIS')}
      </>
    );
  }
  function G7({ t = 'light', x = 1, v, grey, label }) {
    const item = (d, i) => (
      <div key={d} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: v === 'a' ? '11px 14px' : '14px 4px', borderTop: i ? '1px solid var(--c-border)' : 'none', ...fs(16, x), color: 'var(--c-text)' }}>
        <span style={{ width: 18, color: 'var(--c-accent)', display: 'grid' }}>{i === 0 ? <Icon d={ICON.check} size={16} width={2.6} /> : null}</span><NW>{d}</NW>
      </div>
    );
    return (
      <Phone t={t} grey={grey} label={label}>
        <Report x={x} />
        <div style={{ position: 'absolute', inset: 0, background: v === 'a' ? 'rgba(8,12,28,.12)' : 'rgba(8,12,28,.42)' }} />
        {v === 'a' ? (
          <div style={{ position: 'absolute', right: 16, top: x > 1 ? 100 : 92, width: x > 1 ? 300 : 230, borderRadius: 14, background: 'var(--c-surface)', boxShadow: '0 14px 40px rgba(0,0,0,.28), inset 0 0 0 1px var(--c-rim)', overflow: 'hidden' }}>
            {DAYS.map(item)}
          </div>
        ) : (
          <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, borderRadius: '22px 22px 0 0', background: 'var(--c-bg)', padding: '10px 20px 40px', boxShadow: '0 -8px 30px rgba(0,0,0,.25)' }}>
            <div style={{ display: 'flex', justifyContent: 'center' }}><span style={{ width: 38, height: 5, borderRadius: 3, background: 'var(--c-border-strong)' }} /></div>
            <div style={{ display: 'flex', margin: '6px 0 4px' }}><span style={{ width: 32, height: 32, borderRadius: 16, background: 'var(--c-inset)', display: 'grid', placeItems: 'center', color: 'var(--c-text)' }}><Icon d={ICON.close} size={15} width={2.6} /></span></div>
            {DAYS.map(item)}
          </div>
        )}
      </Phone>
    );
  }

  // ── G5 · the pending number in "Claims". ──
  function G5({ t = 'light', x = 1, n = 3, label }) {
    return (
      <Phone t={t} label={label} tab="Stocks">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px 0 10px' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 12px', borderRadius: 20, boxShadow: 'inset 0 0 0 1.5px var(--c-border-strong)', ...fs(16, x), fontWeight: 600, color: 'var(--c-text)' }}>Tier Cup<Icon d={ICON.chevron} size={13} width={2.4} /></span>
          <span style={{ width: 36, height: 36, borderRadius: 18, background: 'var(--c-you)', color: '#fff', display: 'grid', placeItems: 'center', fontSize: 13, fontWeight: 700 }}>RB</span>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', padding: 3, borderRadius: 10, background: 'var(--c-inset)', ...fs(14, x), fontWeight: 600 }}>
          {['Available', 'Watching', 'Claims'].map((l) => (
            <span key={l} style={{ textAlign: 'center', padding: '7px 2px', borderRadius: 8, background: l === 'Available' ? 'var(--c-surface)' : 'transparent', color: l === 'Available' ? 'var(--c-text)' : 'var(--c-text-2)', whiteSpace: 'nowrap', display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 5 }}>
              {l}{l === 'Claims' && n ? <span className="dr-num" style={{ minWidth: Math.round(18 * k(x, 1.3)), padding: '0 5px', borderRadius: 9, background: 'var(--c-text-2)', color: 'var(--c-bg)', ...fs(12, x), fontWeight: 800, textAlign: 'center' }}>{n}</span> : null}
            </span>
          ))}
        </div>
      </Phone>
    );
  }
  // ── G8 · five League tabs: measured on the page; the row scrolls sideways when it doesn't fit (SegmentTabs). ──
  function G8({ t = 'light', x = 1, label }) {
    return (
      <Phone t={t} label={label} tab="League">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px 0 10px' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 12px', borderRadius: 20, boxShadow: 'inset 0 0 0 1.5px var(--c-border-strong)', ...fs(16, x), fontWeight: 600, color: 'var(--c-text)' }}>Tier Cup<Icon d={ICON.chevron} size={13} width={2.4} /></span>
        </div>
        <div className="g8-row" style={{ display: 'flex', gap: 22, whiteSpace: 'nowrap', overflow: 'hidden', padding: '0 2px' }}>
          {['Standings', 'Schedule', 'Playoffs', 'Activity', 'History'].map((l) => (
            <span key={l} style={{ ...fs(15, x), fontWeight: l === 'Playoffs' ? 800 : 700, color: l === 'Playoffs' ? 'var(--c-text)' : 'var(--c-text-2)', paddingBottom: 6, position: 'relative', flexShrink: 0 }}>{l}{l === 'Playoffs' ? <span style={{ position: 'absolute', left: '50%', bottom: 0, width: 18, height: 3, marginLeft: -9, borderRadius: 2, background: 'var(--c-accent)' }} /> : null}</span>
          ))}
        </div>
      </Phone>
    );
  }

  const fig = (key, cap, node, note) => (
    <figure key={key} className="b-fig b-fig--inv" style={{ margin: 0 }}><Fit>{node}</Fit><figcaption><b>{cap}</b>{note ? <span className="b-annot">Review note: {note}</span> : null}</figcaption></figure>
  );
  const Grid = ({ children }) => <div className="b-concepts b-concepts--three">{children}</div>;
  const Sub = ({ children }) => <h3 className="b-sub">{children}</h3>;

  function CallClaimsApp({ archived = false, decidedNote }) {
    return (
      <section className="b-sec" id="call-claims-app" aria-labelledby="call-claims-app-h">
        <header className="b-sec__head">
          <span className="b-sec__n b-sec__n--code">Claims</span>
          <div>
            <h2 id="call-claims-app-h">{archived ? 'Decided: the claim composer and the report’s days' : 'Your call: the claim composer and the report’s days'}</h2>
            <p className="b-job">The claim composer, redrawn with far fewer words: what you pick up, what you drop, and Claim. Then the report’s day picker and two checks. Every new word is a proposal for your yes.</p>
          </div>
        </header>
        <ul className="b-inv__notes">
          <li><b>The composer, redrawn on your words</b> (“far too many words … these people have played fantasy football”): what you pick up, what you drop, and Claim. Picking up is marked <b>+</b>, the stock you chose to drop <b>−</b>; tap another to drop it instead. In a budget league “From your budget” is one of the choices (ticked when chosen: nothing is dropped); in a per-slot league a slot you already sold out of shows as “TSLA slot”. A tier or category league offers only the stocks whose sale would make room, so there is nothing to explain there.</li>
          <li><b>Words only where you can’t:</b> nothing you hold can pay, in a tier or category league (“None of your stocks can make room for AMGN.”, new); in a budget league, what you chose doesn’t cover it: a sale (“That’s more than your budget left.”) or your budget (“AMGN costs more than your budget left.”), both the live buy’s own. A budget league is only ever checked on the claim you’re reviewing, so it never says “nothing can pay”. The line sits where the choice would be, and Claim greys.</li>
          <li><b>A · only words the app already has.</b> <b>B · with ADD and DROP</b> over the two halves (two new words). <b>Recommended: A</b>: the + and − already say it, the way a fantasy app’s green plus and red minus do, so the two labels add words and nothing else.</li>
          <li><b>Changed in the build:</b> with several stocks you could drop and no budget or freed slot to pay with, nothing is picked for you, and Claim stays grey until you tap one, so the app never quietly chooses which stock you sell. The − is drawn in the Sell button’s red with its own ink, which holds in Dark.</li>
          <li><b>Removed since the last version:</b> the “Claim AMGN” title; the Buy, Price, Last close, Fits and As of rows; the PAID BY label; the sale’s “All you hold · $1,492.40 at Fri close” line; the per-slot Buy line (G3, both options, gone, not reworded); the freed slot’s “$1,492.40 of AMGN” and amount; “fills Mon 9:30 AM ET” on the button (it stays on the claim in Claims). “Buy 1 AMGN” survives nowhere: one share is what a budget or tier claim buys, and saying so is the explaining you ruled out.</li>
          <li><b>G7 · the report’s day picker, opened.</b> It lists only the days with a report (here no Tuesday or Thursday: nothing went through), newest first, the shown day ticked. <b>A:</b> a menu dropping from the date. <b>B:</b> a sheet from the bottom. <b>Recommended: A</b>: it’s the iPhone’s own pick-one control, and the report stays in view. No new words.</li>
          <li><b>G5 · check:</b> “Claims” carries the number pending as a small count beside the word, as your pick said; with none it is plain “Claims”. It fits at your text size.</li>
          <li><b>G8 · check:</b> five don’t fit on one line at either size, measured on this page: the labels need 399pt in a 370pt row at the default size, and 502pt at your text size. The row already scrolls sideways when it’s wider than the screen (four do at XL today), so no label is cut or squeezed; History sits just past the right edge until you swipe. One thing for the build to confirm: when a tab off the edge is chosen, the row scrolls it into view.</li>
          
          <li>{archived ? decidedNote : <><b>Answer with:</b> A or B for the composer, yes to “None of your stocks can make room for AMGN.” (and to ADD and DROP if B), and A or B for the day picker (unchanged from the last version).</>}</li>
        </ul>

        <Sub>The composer: A beside B</Sub>
        <Grid>{[
          fig('cA', 'A · only words the app has', <Composer v="a" league="budget" label="Composer A, budget league" />),
          fig('cB', 'B · with ADD and DROP (new words)', <Composer v="b" league="budget" label="Composer B, budget league" />),
        ]}</Grid>

        <Sub>A · only words the app has, every league and state</Sub>
        <Grid>{[
          fig('ab1', 'Budget league', <Composer v="a" league="budget" label="Composer, budget league: AMGN picked up, from your budget" />),
          fig('ab2', 'Budget league · the drop doesn’t cover it', <Composer v="a" league="budget" state="over" label="Composer, budget league, the chosen sale doesn't cover AMGN" />, 'The live buy’s own words, at the drop you chose; Claim greys.'),
          fig('ab3', 'Budget league · your budget doesn’t cover it', <Composer v="a" league="budget" state="short" label="Composer, budget league, from your budget doesn't cover AMGN" />, 'The live buy’s own words, at the budget you chose. The server checks only the claim you’re reviewing, so the app never says “nothing can pay” in a budget league.'),
          fig('at1', 'Tier league', <Composer v="a" league="tier" label="Composer, tier league: only DIS makes room" />, 'Only DIS is offered: its sale is the only one that makes room.'),
          fig('at2', 'Tier league · nothing can pay', <Composer v="a" league="tier" state="none" label="Composer, tier league, nothing can pay" />),
          fig('as0', 'Per-slot league · opening, nothing picked', <Composer v="a" league="slot" label="Composer, per-slot league, nothing picked yet" />, 'Several stocks could go and nothing pays without one, so nothing is picked for you; Claim is grey until you tap one.'),
          fig('as1', 'Per-slot league · after a tap', <Composer v="a" league="slot" state="sale" label="Composer, per-slot league, dropping NVDA" />),
          fig('as2', 'Per-slot league · from a freed slot', <Composer v="a" league="slot" state="freed" label="Composer, per-slot league, from the TSLA slot" />, 'The slot you already sold out of, as a thing: “TSLA slot”.'),
          fig('ad', 'Dark · budget, the drop doesn’t cover it', <Composer v="a" t="dark" league="budget" state="over" label="Composer, Dark" />),
          fig('ax', 'Your text size · budget, the drop doesn’t cover it', <Composer v="a" x={AX5} league="budget" state="over" label="Composer, largest text size" />),
          fig('ag', 'The whole screen grey · tier', <Composer v="a" grey league="tier" label="Composer, greyscale" />, 'Pick up and drop still read: + and − are shapes, not just colours.'),
        ]}</Grid>

        <Sub>B · with ADD and DROP, every league and state</Sub>
        <Grid>{[
          fig('bb1', 'Budget league', <Composer v="b" league="budget" label="Composer, budget league: AMGN picked up, from your budget" />),
          fig('bb2', 'Budget league · the drop doesn’t cover it', <Composer v="b" league="budget" state="over" label="Composer, budget league, the chosen sale doesn't cover AMGN" />, 'The live buy’s own words, at the drop you chose; Claim greys.'),
          fig('bb3', 'Budget league · your budget doesn’t cover it', <Composer v="b" league="budget" state="short" label="Composer, budget league, from your budget doesn't cover AMGN" />, 'The live buy’s own words, at the budget you chose. The server checks only the claim you’re reviewing, so the app never says “nothing can pay” in a budget league.'),
          fig('bt1', 'Tier league', <Composer v="b" league="tier" label="Composer, tier league: only DIS makes room" />, 'Only DIS is offered: its sale is the only one that makes room.'),
          fig('bt2', 'Tier league · nothing can pay', <Composer v="b" league="tier" state="none" label="Composer, tier league, nothing can pay" />),
          fig('bs0', 'Per-slot league · opening, nothing picked', <Composer v="b" league="slot" label="Composer, per-slot league, nothing picked yet" />, 'Several stocks could go and nothing pays without one, so nothing is picked for you; Claim is grey until you tap one.'),
          fig('bs1', 'Per-slot league · after a tap', <Composer v="b" league="slot" state="sale" label="Composer, per-slot league, dropping NVDA" />),
          fig('bs2', 'Per-slot league · from a freed slot', <Composer v="b" league="slot" state="freed" label="Composer, per-slot league, from the TSLA slot" />, 'The slot you already sold out of, as a thing: “TSLA slot”.'),
          fig('bd', 'Dark · budget, the drop doesn’t cover it', <Composer v="b" t="dark" league="budget" state="over" label="Composer, Dark" />),
          fig('bx', 'Your text size · budget, the drop doesn’t cover it', <Composer v="b" x={AX5} league="budget" state="over" label="Composer, largest text size" />),
          fig('bg', 'The whole screen grey · tier', <Composer v="b" grey league="tier" label="Composer, greyscale" />, 'Pick up and drop still read: + and − are shapes, not just colours.'),
        ]}</Grid>

        <Sub>G7 · the report’s day picker, opened</Sub>
        <Grid>{[
          fig('g7a', 'G7 · A, a menu', <G7 v="a" label="Claims report, day menu open: only report days" />, 'Six report days; Tue Nov 24 and Thu Nov 26 had none, so they aren’t there.'),
          fig('g7b', 'G7 · B, a sheet', <G7 v="b" label="Claims report, day sheet open" />),
          fig('g7ax', 'G7 · A, your text size', <G7 v="a" x={AX5} label="Day menu, largest text size" />),
          fig('g7ad', 'G7 · A, Dark', <G7 v="a" t="dark" label="Day menu, Dark" />),
          fig('g7ag', 'G7 · A, the whole screen grey', <G7 v="a" grey label="Day menu, greyscale" />, 'The shown day is marked by its tick, not by colour.'),
        ]}</Grid>

        <Sub>G5 · check: the number in “Claims”</Sub>
        <Grid>{[
          fig('g5', 'Three pending', <G5 label="The switch: Available, Watching, Claims with 3" />),
          fig('g5x', 'Three pending, your text size', <G5 x={AX5} label="The switch with the count, largest text size" />),
          fig('g5n', 'None pending', <G5 n={0} label="The switch, no claims pending" />),
        ]}</Grid>

        <Sub>G8 · check: five League tabs</Sub>
        <Grid>{[
          fig('g8', 'Default size', <G8 label="League tabs with Playoffs, default size" />, 'Measured: 399pt of tabs in a 370pt row, so the row scrolls.'),
          fig('g8x', 'Your text size', <G8 x={AX5} label="League tabs with Playoffs, largest text size" />, 'Measured: 502pt in 370pt; two and a half tabs past the edge.'),
        ]}</Grid>
      </section>
    );
  }

  window.KSClaimsApp = () => <CallClaimsApp />;
  window.KSClaimsAppArchived = () => null;
})();

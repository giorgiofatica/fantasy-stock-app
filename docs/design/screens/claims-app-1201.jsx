// Stockpile key-screens board — "Your call: the claim composer and the report's days" (2026-12-01).
// Stocks tab part 3, workstream 7 (the claims app). From the Planner's answers, point 13 of
// docs/plans/2026-11-18-stocks-tab.md (PR #655). Extends #call-stocks-tab-lists (the composer: the trade review
// re-labelled), #call-claims-order and #call-league-activity (the Claims report). One label per option; every new
// word is a PROPOSAL for his yes. Four calls (G2, G3, G4, G7) and two checks with no call (G5, G8).
//   The composer, REDRAWN 2026-12-01 twice: "far too many words", then no "From your budget" choice (the roster size is
//   fixed). It asks for a drop only when one is needed; words only when nothing can work. B (ADD/DROP) withdrawn.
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
    const amt = choice[2];
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 0', borderBottom: '1px solid var(--c-border)', opacity: mark === 'other' ? 0.85 : 1 }}>
        <Mark kind={mark} t={t} />
        {lead}
        <span style={{ flex: 1, minWidth: 0, display: 'grid' }}>
          <b style={{ ...fs(16, x), color: 'var(--c-text)' }}>{title}</b>
          {sub ? <span style={{ ...fs(13, x), color: 'var(--c-text-2)' }}>{sub}</span> : null}
        </span>
        {amt ? <b className="dr-num" style={{ ...fs(15, x), color: 'var(--c-text)' }}>{amt}</b> : null}
      </div>
    );
  }
  const Cant = ({ x, children }) => <div style={{ padding: '10px 0 10px 36px', ...fs(15, x), fontWeight: 600, color: 'var(--c-loss)', borderBottom: '1px solid var(--c-border)' }}>{children}</div>;
  const Tag = ({ x, children }) => <span style={{ ...fs(11, x), fontWeight: 800, letterSpacing: 1, color: 'var(--c-text-2)', margin: '12px 0 0' }}>{children}</span>;
  /** league: budget | tier | slot. state: ok | over (budget: the chosen sale doesn't cover) | none (nothing can pay) | freed (per-slot). */
  // The composer asks for a drop ONLY when one is needed, and offers nothing beside it (the Planner, 2026-12-01, on his
  // objection to "From your budget" as a choice: the roster size is fixed). list: null = no list (an open spot pays);
  // an array = the drops (or, per-slot with several freed slots, the slots). picked: -1 = nothing picked yet.
  // over: the picked drop doesn't cover it (budget_fit no). none: nothing can work (the one place words appear).
  function Composer({ t = 'light', x = 1, league = 'budget', list = null, picked = -1, over, none, why, src, grey, label }) {
    const greyBtn = !!none || !!over || (list && list.length > 1 && picked === -1);
    const shown = list && list.length === 1 && picked === -1 ? 0 : picked; // a lone choice is picked: nothing to choose between
    return (
      <Phone t={t} grey={grey} label={label}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 0 4px' }}>
          <span style={{ ...fs(15, x), color: 'var(--c-text-2)' }}>{LEAGUE[league]}</span>
          <span style={{ color: 'var(--c-text-2)', display: 'grid' }}><Icon d={ICON.close} size={22} width={2.2} /></span>
        </div>
        <div style={{ height: 8 }} />
        <Item x={x} t={t} mark="add" choice={['sale', 'AMGN']} />
        {none ? <><div style={{ height: 14 }} /><Cant x={x}>{none}</Cant></> : null}
        {!none && src ? <><div style={{ height: 14 }} /><Item x={x} t={t} mark="pay" choice={src} /></> : null}
        {!none && list ? <div style={{ height: 14 }} /> : null}
        {!none && list && why ? <div style={{ padding: '2px 0 8px', ...fs(15, x), fontWeight: 600, color: 'var(--c-text)' }}>{why}</div> : null}
        {!none && list ? list.map((c, i) => (
          <React.Fragment key={i}>
            <Item x={x} t={t} mark={i === shown ? (c[0] === 'freed' ? 'pay' : 'drop') : 'other'} choice={c} />
            {over && i === shown ? <Cant x={x}>{typeof over === 'string' ? over : 'That’s more than your budget left.'}</Cant> : null}
          </React.Fragment>
        )) : null}
        <div style={{ flex: 1 }} />
        <span style={{ display: 'grid', placeItems: 'center', minHeight: 50, borderRadius: 25, background: CLAIM[t], color: t === 'light' ? '#fff' : '#080D25', opacity: greyBtn ? 0.4 : 1, ...fs(17, x), fontWeight: 800, marginBottom: 26 }}>Claim</span>
      </Phone>
    );
  }
  const S = (sym) => ['sale', sym];
  const FULL = [S('DIS'), S('KO'), S('PYPL'), S('COST')];
  const SHORT = [S('DIS'), S('KO'), S('PYPL')];
  const SLOT_FULL = [S('NVDA'), S('COST'), S('PYPL')];
  const SLOTS = [['freed', 'TSLA', '$1,492.40'], ['freed', 'KO', '$2,104.10']];

  // ── G7 · the Claims report's day picker, opened. Only report days: no Tue Nov 24, no Thu Nov 26. ──
  const DAYS = ['Mon, Nov 30', 'Fri, Nov 27', 'Wed, Nov 25', 'Mon, Nov 23', 'Fri, Nov 20', 'Thu, Nov 19'];
  function Report({ x, open, t = 'light' }) {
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
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 12, position: 'relative', zIndex: 5 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--c-accent)', ...fs(15, x), fontWeight: 700, visibility: open ? 'hidden' : 'visible' }}><NW>Mon, Nov 30</NW><span style={{ display: 'grid', transform: 'rotate(90deg)' }}><Icon d={ICON.right} size={13} width={2.6} /></span></span>
          {open ? <DayOpen x={x} kind={open} t={t} /> : null}
        </div>
        {card('Paolo M.', 'Priority: 1st', 'AMD', 'QCOM')}
        {card('Roberto B.', 'Priority: 3rd', 'AMGN', 'DIS')}
      </>
    );
  }
  // The date opens IN PLACE: the card's first row is the date itself, at the date's own position (no gap, no float).
  const CAL = { 19: 1, 20: 1, 23: 1, 25: 1, 27: 1, 30: 1 }; // November's report days (none on Tue Nov 24 or Thu Nov 26)
  function DayOpen({ x, kind, t }) {
    const head = (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 6, padding: '8px 12px', color: 'var(--c-accent)', ...fs(15, x), fontWeight: 700 }}>
        <NW>Mon, Nov 30</NW><span style={{ display: 'grid', transform: 'rotate(-90deg)' }}><Icon d={ICON.right} size={13} width={2.6} /></span>
      </div>
    );
    const shell = { position: 'absolute', top: -8, right: -12, borderRadius: 14, background: 'var(--c-surface)', boxShadow: '0 14px 40px rgba(0,0,0,.22), inset 0 0 0 1px var(--c-rim)', overflow: 'hidden' };
    if (kind === 'a') {
      return (
        <div style={{ ...shell, width: x > 1 ? 300 : 220 }}>
          {head}
          {DAYS.slice(1).map((d) => (
            <div key={d} style={{ padding: '10px 12px', borderTop: '1px solid var(--c-border)', textAlign: 'right', ...fs(16, x), color: 'var(--c-text)' }}><NW>{d}</NW></div>
          ))}
        </div>
      );
    }
    // C: a calendar. Report days are tappable; every other day is visibly unavailable; the shown day is filled.
    const cells = [];
    for (let i = 0; i < 0; i++) cells.push(null); // Nov 1, 2026 is a Sunday: no lead-in
    for (let d = 1; d <= 30; d++) cells.push(d);
    const cell = Math.round(36 * k(x, 1.3));
    return (
      <div style={{ ...shell, width: 7 * cell + 24 }}>
        {head}
        <div style={{ borderTop: '1px solid var(--c-border)', padding: '8px 12px 12px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
            <span style={{ color: 'var(--c-accent)', display: 'grid' }}><Icon d={ICON.left} size={16} width={2.6} /></span>
            <b style={{ ...fs(15, x), color: 'var(--c-text)' }}>November 2026</b>
            <span style={{ color: 'var(--c-text-2)', display: 'grid', opacity: 0.35 }}><Icon d={ICON.right} size={16} width={2.6} /></span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: `repeat(7, ${cell}px)`, rowGap: 2 }}>
            {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((w, i) => <span key={i} style={{ textAlign: 'center', ...fs(12, x), fontWeight: 700, color: 'var(--c-text-2)' }}>{w}</span>)}
            {cells.map((d, i) => {
              const on = d && CAL[d];
              const sel = d === 30;
              return (
                <span key={i} style={{ height: cell, display: 'grid', placeItems: 'center' }}>
                  {d ? <span className="dr-num" style={{ width: cell - 4, height: cell - 4, borderRadius: '50%', display: 'grid', placeItems: 'center', ...fs(15, x), fontWeight: on ? 700 : 500,
                    background: sel ? 'var(--c-accent)' : 'transparent', color: sel ? 'var(--c-on-accent)' : on ? 'var(--c-text)' : 'var(--c-text-2)', opacity: on ? 1 : 0.35,
                    boxShadow: on && !sel ? 'inset 0 0 0 1.5px var(--c-border-strong)' : 'none' }}>{d}</span> : null}
                </span>
              );
            })}
          </div>
        </div>
      </div>
    );
  }
  function G7({ t = 'light', x = 1, v, grey, label }) {
    return (
      <Phone t={t} grey={grey} label={label}>
        <div style={{ position: 'absolute', inset: 0, background: 'rgba(8,12,28,.10)', zIndex: 4, pointerEvents: 'none' }} />
        <Report x={x} open={v} t={t} />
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

  /** "Your team": board art, NOT app UI. A tile per slot: a ticker, or a dashed slot you sold out of with its cash. */
  function Team({ slots }) {
    return (
      <div aria-label="Your team, as board art" style={{ display: 'grid', gap: 6, marginBottom: 8, padding: '8px 10px', borderRadius: 12, background: 'var(--c-inset)' }}>
        <span style={{ fontSize: 11, fontWeight: 800, letterSpacing: 0.8, color: 'var(--c-text-2)' }}>YOUR TEAM</span>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'nowrap' }}>
        {slots.map(([sym, cash], i) => (cash
          ? <span key={i} style={{ padding: '5px 8px', borderRadius: 8, border: '1.5px dashed var(--c-border-strong)', fontSize: 11.5, fontWeight: 700, color: 'var(--c-text-2)', whiteSpace: 'nowrap' }}>{sym} slot · {cash}</span>
          : <span key={i} style={{ padding: '5px 8px', borderRadius: 8, background: 'var(--c-surface)', boxShadow: 'inset 0 0 0 1px var(--c-rim)', fontSize: 12, fontWeight: 800, color: 'var(--c-text)' }}>{sym}</span>))}
        </div>
      </div>
    );
  }
  const figTeam = (key, slots, cap, node, note) => (
    <figure key={key} className="b-fig b-fig--inv" style={{ margin: 0 }}><Team slots={slots} /><Fit>{node}</Fit><figcaption><b>{cap}</b>{note ? <span className="b-annot">Review note: {note}</span> : null}</figcaption></figure>
  );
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
            <p className="b-job">The report’s day picker (A, picked) and the claim composer (yes, C), with two checks. One line is still open.</p>
          </div>
        </header>
        <ul className="b-inv__notes">
          <li><b>The composer asks for a drop only when one is needed, and offers nothing beside it</b> (your objection: “From your budget” beside the drops read as “extra cash lets me add without dropping”, and your roster size is fixed). So: <b>a full roster</b> shows the stocks you could drop; <b>an open spot the stock fits</b> shows no list at all, just the stock and Claim; <b>an open spot it doesn’t fit</b> shows the drop list again, because a drop is what pays for it (your roster stays one short, as it was), with one short line above it saying why, so an open spot asking for a drop isn’t a puzzle (your words: “insufficient balance or something like that”). <b>C:</b> “AMGN costs more than your budget left.” (the live buy’s own, no new words). <b>D:</b> “Not enough budget.” (NEW, shorter). <b>Recommended: C</b>: it costs no new words and names the stock. Only a budget league has this case: anywhere else an open spot pays.</li>
          <li><b>Each kind of league, the same way:</b> in a price-range or category league, a free slot the stock fits means no list; none means the stocks whose sale would make room. In an Equal stakes league a slot you already sold out of is the open spot: in build 18, one or several mean no list, just the stock and Claim (the oldest slot pays). Picking which slot pays comes after build 18: then several would show a list of those slots only, never mixed with drops, each with its cash (figures, not words); it’s drawn here, marked, and not asked of you now. With several to choose from, nothing is picked for you and Claim stays grey until you tap one.</li>
          <li><b>Words only when nothing can work:</b> “None of your stocks can make room for AMGN.” (new, price-range and category leagues), or the live buy’s own “That’s more than your budget left.” at a drop that doesn’t cover it, and “AMGN costs more than your budget left.” when there’s nothing to drop.</li>
          <li><b>Removed since the last version:</b> “From your budget” (gone from the composer entirely); the list when a spot is open and pays. <b>B (ADD and DROP) is withdrawn:</b> with drops shown only when needed, “ADD” would sit over a lone stock and “DROP” over a list that already wears −, so the labels add words and nothing else.</li>
          <li><b>The report’s day picker, redrawn on your words</b> (“I lean more towards A, but … a floating box appears … there’s a gap … it’s lower”; B is out). <b>A:</b> the date opens in place into the list of report days, the date itself as its first row, so nothing floats and there’s no gap. <b>C:</b> the date opens in place into a small calendar: only the days with a report can be tapped (a ring), every other day is faded, and the shown day is filled, so you never pick a day with nothing in it. <b>Recommended: A</b>: one tap, and the report days are the whole list; the calendar shows the gaps but takes more looking. No new words (month and day names only).</li>
          <li><b>Reopened 2026-12-01:</b> the can’t-claim WORDS on this board (layout and picks stand) are redrawn on their own calls: #call-claims-short, #call-budget-noun, #call-tier-line and #call-equal-open.</li>
          <li><b>Decided 2026-12-01, the day picker:</b> “A”: the date opens in place into its list of report days. C (the calendar) not picked.</li>
          <li><b>Decided 2026-12-01, the composer:</b> “yes, C.”: the composer as drawn, with case 3’s line “AMGN costs more than your budget left.” (D not picked).</li>
          <li><b>G5 · check:</b> “Claims” carries the number pending as a small count beside the word, as your pick said; with none it is plain “Claims”. It fits at your text size.</li>
          <li><b>G8 · check:</b> five don’t fit on one line at either size, measured on this page: the labels need 399pt in a 370pt row at the default size, and 502pt at your text size. The row already scrolls sideways when it’s wider than the screen (four do at XL today), so no label is cut or squeezed; History sits just past the right edge until you swipe. One thing for the build to confirm: when a tab off the edge is chosen, the row scrolls it into view.</li>
          
          <li>{archived ? decidedNote : <><b>Still open:</b> yes to “None of your stocks can make room for AMGN.” (a price-range or category league when nothing can make room).</>}</li>
        </ul>

        <Sub>The report’s day picker: A picked, C not picked</Sub>
        <Grid>{[
          fig('g7a', 'A · the date opens into its list', <G7 v="a" label="Claims report: the date opens in place into the report days" />, 'The list grows down from the date itself: its first row is the date, where the date was. Only report days.'),
          fig('g7c', 'C · the date opens into a calendar', <G7 v="c" label="Claims report: the date opens in place into a calendar" />, 'Report days have a ring and can be tapped; every other day is faded and can’t; Nov 30 is filled.'),
        ]}</Grid>
        <Sub>The day picker at your text size, Dark, grey</Sub>
        <Grid>{[
          fig('g7ax', 'A · your text size', <G7 v="a" x={AX5} label="Day list, largest text size" />),
          fig('g7cx', 'C · your text size', <G7 v="c" x={AX5} label="Calendar, largest text size" />),
          fig('g7ad', 'A · Dark', <G7 v="a" t="dark" label="Day list, Dark" />),
          fig('g7cd', 'C · Dark', <G7 v="c" t="dark" label="Calendar, Dark" />),
          fig('g7ag', 'A · the whole screen grey', <G7 v="a" grey label="Day list, greyscale" />),
          fig('g7cg', 'C · the whole screen grey', <G7 v="c" grey label="Calendar, greyscale" />, 'Report days read by their ring and weight, the shown day by its fill: not by colour.'),
        ]}</Grid>

        <Sub>A budget league: full, open and it fits, open and it doesn’t</Sub>
        <Grid>{[
          fig('c1', 'Full roster · pick a drop', <Composer list={FULL} label="Composer, full roster: the stocks you could drop, nothing picked yet" />, 'Nothing is picked for you; tap the one to drop.'),
          fig('c2', 'A spot open, AMGN fits', <Composer label="Composer, an open spot that pays: just AMGN and Claim" />, 'No list: the open spot pays.'),
          fig('c3', 'A spot open, AMGN doesn’t fit', <Composer list={SHORT} why="AMGN costs more than your budget left." label="Composer, an open spot that doesn't cover AMGN: why, then the drop list" />, 'One line says why a drop is asked for though a spot is open; the drop pays for it, and your roster stays one short, as it was.'),
        ]}</Grid>

        <Sub>Case 3’s line: C picked, D not picked</Sub>
        <Grid>{[
          fig('w-c', 'C · the live buy’s own words', <Composer list={SHORT} why="AMGN costs more than your budget left." label="Case 3 with line C" />, 'No new words: the buy screen already says this when a stock costs too much.'),
          fig('w-d', 'D · shorter (NEW)', <Composer list={SHORT} why="Not enough budget." label="Case 3 with line D" />, 'Three new words.'),
        ]}</Grid>

        <Sub>A budget league, after a tap</Sub>
        <Grid>{[
          fig('c1p', 'Full roster · KO picked', <Composer list={FULL} picked={1} label="Composer, full roster, KO picked" />),
          fig('c1o', 'Full roster · KO doesn’t cover it', <Composer list={FULL} picked={1} over label="Composer, full roster, KO doesn't cover AMGN" />, 'The live buy’s own words, at the drop you picked; Claim greys.'),
          fig('c6b', 'Nothing to drop, AMGN doesn’t fit', <Composer none="AMGN costs more than your budget left." label="Composer, nothing can work, budget league" />, 'The live buy’s own words.'),
        ]}</Grid>

        <Sub>A price-range league</Sub>
        <Grid>{[
          fig('t1', 'A free slot AMGN fits', <Composer league="tier" label="Composer, tier league, a free slot fits: just AMGN" />),
          fig('t2', 'No free slot it fits', <Composer league="tier" list={[S('DIS')]} label="Composer, tier league, only DIS makes room" />, 'Only DIS is offered: its sale is the only one that makes room.'),
          fig('t3', 'Nothing can make room', <Composer league="tier" none="None of your stocks can make room for AMGN." label="Composer, tier league, nothing can work" />),
        ]}</Grid>

        <Sub>An Equal stakes league</Sub>
        <p style={{ margin: '0 0 12px', maxWidth: 760, fontWeight: 700, color: 'var(--c-text)' }}>In Equal stakes, a slot you’ve sold out of keeps its cash; that cash is the open spot.</p>
        <Grid>{[
          figTeam('s1', [['NVDA'], ['COST'], ['PYPL']], 'You hold NVDA, COST and PYPL; every slot is full → pick one to drop', <Composer league="slot" list={SLOT_FULL} label="Composer, Equal stakes league, full: the stocks you could drop" />),
          figTeam('s2', [['NVDA'], ['COST'], ['TSLA', '$1,492.40']], 'You sold TSLA last week; its slot holds $1,492.40 → no list, just Claim', <Composer league="slot" label="Composer, Equal stakes league, one freed slot: just AMGN" />),
          figTeam('s2b', [['NVDA'], ['TSLA', '$1,492.40'], ['KO', '$2,104.10']], 'You sold TSLA and KO; two slots hold cash → still no list in build 18: the oldest (TSLA’s) pays', <Composer league="slot" label="Composer, Equal stakes league, several freed slots in build 18: just AMGN" />, 'This is the one to answer on.'),
        ]}</Grid>
        <Sub>After build 18, not asked of you now</Sub>
        <div style={{ opacity: 0.55, filter: 'grayscale(0.6)' }}>
          <Grid>{[
            figTeam('s3', [['NVDA'], ['TSLA', '$1,492.40'], ['KO', '$2,104.10']], 'AFTER BUILD 18 · you sold TSLA and KO → pick which slot’s cash pays', <Composer league="slot" list={SLOTS} label="Composer, Equal stakes league, after build 18: two freed slots with their cash" />, 'Slots only, never mixed with drops, each with its cash; a picked slot is ticked, not −.'),
          ]}</Grid>
        </div>

        <Sub>Your text size, Dark, grey</Sub>
        <Grid>{[
          fig('x3', 'A spot open, AMGN doesn’t fit · your text size', <Composer x={AX5} list={SHORT} why="AMGN costs more than your budget left." label="Composer, open spot not covering AMGN, largest text size" />),
          fig('d3', 'A spot open, AMGN doesn’t fit · Dark', <Composer t="dark" list={SHORT} why="AMGN costs more than your budget left." label="Composer, open spot not covering AMGN, Dark" />),
          fig('g1', 'Full roster, KO picked · the whole screen grey', <Composer grey list={FULL} picked={1} label="Composer, full roster, greyscale" />, '+ and − read by shape.'),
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

  window.KSComposer = Composer;
  window.KSClaimsApp = () => null;
  window.KSClaimsAppArchived = () => <CallClaimsApp archived decidedNote={<><b>Decided 2026-12-01:</b> the composer, “yes, C.” (a drop only when one is needed, no “From your budget”, case 3’s line above the drops); the day picker, “A” (the date opens in place into its list; C not picked). Its can’t-claim words were reopened and settled on #call-claims-short (B), #call-budget-noun (A, “remaining budget”), #call-tier-line (A) and #call-equal-open (yes).</>} />;
})();

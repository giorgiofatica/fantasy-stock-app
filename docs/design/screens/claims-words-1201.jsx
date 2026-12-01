// Stockpile key-screens board — the claim composer's can't-claim words, reopened (2026-12-01). Four calls:
//   #call-claims-short  · a budget drop that falls short: A (every drop, a line naming both) / B (only drops that cover)
//   #call-budget-noun   · "budget left" changes in all four places on main: "remaining budget" / "remaining balance"
//   #call-tier-line     · the tier/category line: true in every case, never a hidden category
//   #call-equal-open    · Equal stakes: each phone reads on its own (an open slot, the stock, Claim)
// From the Planner's answers (planner/composer-words-reopened). Every word his to approve; one label per option.
// The composer itself is the one on #call-claims-app (window.KSComposer). Review notes sit under the phones.
(function () {
  const GN = window.KSGN;
  const { Fit } = GN;
  const Th = ({ t, children }) => <div className={`dr dir-a${t === 'light' ? ' dir-a-light' : ''}`}>{children}</div>;
  const C = (props) => window.KSComposer(props);
  const AX5 = 3.1;
  const S = (sym) => ['sale', sym];
  const FULL = [S('DIS'), S('KO'), S('PYPL'), S('COST')];
  const COVER = [S('DIS'), S('COST')]; // only the drops whose sale would cover AMGN (B)

  const fig = (key, cap, node, note) => (
    <figure key={key} className="b-fig b-fig--inv" style={{ margin: 0 }}><Fit>{node}</Fit><figcaption><b>{cap}</b>{note ? <span className="b-annot">Review note: {note}</span> : null}</figcaption></figure>
  );
  const figPlain = (key, cap, node, note) => (
    <figure key={key} className="b-fig b-fig--inv" style={{ margin: 0, alignContent: 'start' }}>{node}<figcaption><b>{cap}</b>{note ? <span className="b-annot">Review note: {note}</span> : null}</figcaption></figure>
  );
  const Grid = ({ children }) => <div className="b-concepts b-concepts--three">{children}</div>;
  const Sub = ({ children }) => <h3 className="b-sub">{children}</h3>;
  const Head = ({ id, title, job }) => (
    <header className="b-sec__head"><span className="b-sec__n b-sec__n--code">Claims</span><div><h2 id={`${id}-h`}>{title}</h2><p className="b-job">{job}</p></div></header>
  );

  // ── 1 · A budget drop that falls short ──
  const SHORT_A = 'Selling KO won’t cover AMGN.';
  const NONE_B = 'Selling any one stock won’t cover AMGN.';
  function CallShort() {
    return (
      <section className="b-sec" id="call-claims-short" aria-labelledby="call-claims-short-h">
        <Head id="call-claims-short" title="Your call: a drop that doesn’t cover the stock" job="In a budget league, what happens when the stock you’d drop doesn’t raise enough for the one you want." />
        <ul className="b-inv__notes">
          <li><b>A:</b> every stock you hold is offered as a drop. Pick one that falls short and a line names both: “{SHORT_A}” (NEW). Claim greys until you pick one that covers it.</li>
          <li><b>B:</b> only the drops that would cover it are offered, as a price-tier league offers only the drops that make room. Nothing to explain after a tap; a line only when no single drop covers it: “{NONE_B}” (NEW). <b>Rare:</b> if the server’s check when you review says no after all (a price moved), the drop you picked shows A’s line, the same words: “Selling DIS won’t cover AMGN.” A stock you hold with no last-close price is still offered, never hidden.</li>
          <li><b>Recommended: B</b> (the Planner’s, and mine): you can’t pick a drop that fails, so there’s nothing to read in the usual case. It needs the server to say which drops cover the stock, not only the one picked: the Planner’s to arrange.</li>
          <li><b>Decided 2026-12-01:</b> B, only the drops that cover it; “Selling any one stock won’t cover AMGN.” when none does, and A’s line only as the rare fallback at review. A not picked.</li>
        </ul>
        <Sub>B picked, A not picked</Sub>
        <Grid>{[
          fig('sa', 'A · every drop; KO falls short', <C list={FULL} picked={1} over={SHORT_A} label="Composer A: KO picked, doesn't cover AMGN" />),
          fig('sb', 'B · only the drops that cover AMGN', <C list={COVER} label="Composer B: only DIS and COST offered" />, 'KO and PYPL aren’t offered: their sale wouldn’t cover AMGN.'),
        ]}</Grid>
        <Sub>The rest of each</Sub>
        <Grid>{[
          fig('sa0', 'A · opening, nothing picked', <C list={FULL} label="Composer A, opening" />),
          fig('sb1', 'B · after a tap', <C list={COVER} picked={0} label="Composer B, DIS picked" />),
          fig('sb2', 'B · no single drop covers it', <C none={NONE_B} label="Composer B, no drop covers AMGN" />),
          fig('sb3', 'B · rare: the server says no at review', <C list={COVER} picked={0} over="Selling DIS won’t cover AMGN." label="Composer B, rare: the server refuses DIS at review" />, 'Only if a price moved between the list and the review: the same words as A.'),
          fig('sax', 'A · your text size', <C x={AX5} list={FULL} picked={1} over={SHORT_A} label="Composer A, largest text size" />),
          fig('sbx', 'B · your text size', <C x={AX5} list={COVER} label="Composer B, largest text size" />),
          fig('sbd', 'B · Dark', <C t="dark" list={COVER} picked={0} label="Composer B, Dark" />),
          fig('sag', 'A · the whole screen grey', <C grey list={FULL} picked={1} over={SHORT_A} label="Composer A, greyscale" />),
        ]}</Grid>
      </section>
    );
  }

  // ── 2 · "budget left" everywhere ──
  const NOUNS = { a: 'remaining budget', b: 'remaining balance' };
  const PLACES = [
    ['A stock you can’t afford (stock sheet, Buy greyed; the composer when nothing can be dropped)', (n) => `AMGN costs more than your ${n}.`, 'AMGN costs more than your budget left.', 'moneyCopy costsMoreThanBudget'],
    ['A buy the server refuses as too dear', (n) => `That’s more than your ${n}.`, 'That’s more than your budget left.', 'moneyCopy overBudget'],
    ['A pick the draft room refuses', (n) => `AMGN costs more than your ${n}.`, 'AMGN costs more than your budget left.', 'draftRoom over_budget'],
    ['The trade review’s row', (n) => `${n[0].toUpperCase()}${n.slice(1)} after`, 'Budget left after', 'moneyCopy budgetLeftAfter'],
  ];
  function Table({ t = 'light' }) {
    const cell = (txt, strong) => <div style={{ padding: '10px 12px', borderRadius: 10, background: 'var(--c-surface)', boxShadow: 'inset 0 0 0 1px var(--c-rim)', fontSize: 14, fontWeight: strong ? 700 : 500, color: strong ? 'var(--c-text)' : 'var(--c-text-2)' }}>{txt}</div>;
    return (
      <Th t={t}>
        <div role="img" aria-label="The four places that say budget left, and their replacements" style={{ background: 'var(--c-bg)', padding: 16, borderRadius: 16, display: 'grid', gridTemplateColumns: '260px 230px 260px 260px', gap: 10, alignItems: 'center', width: 'max-content' }}>
          <b style={{ fontSize: 12, color: 'var(--c-text-2)' }}>WHERE (ON MAIN)</b><b style={{ fontSize: 12, color: 'var(--c-text-2)' }}>TODAY</b><b style={{ fontSize: 12, color: 'var(--c-text-2)' }}>A · REMAINING BUDGET</b><b style={{ fontSize: 12, color: 'var(--c-text-2)' }}>B · REMAINING BALANCE</b>
          {PLACES.map(([where, f, today, key]) => (
            <React.Fragment key={key}>
              <span style={{ fontSize: 13, color: 'var(--c-text)' }}>{where}<br /><span style={{ color: 'var(--c-text-2)', fontSize: 11.5 }}>{key}</span></span>
              {cell(today)}{cell(f(NOUNS.a), true)}{cell(f(NOUNS.b), true)}
            </React.Fragment>
          ))}
        </div>
      </Th>
    );
  }
  function CallNoun() {
    return (
      <section className="b-sec" id="call-budget-noun" aria-labelledby="call-budget-noun-h">
        <Head id="call-budget-noun" title="Your call: what replaces “budget left”" job="“Budget left” goes everywhere it appears: four places on main today. Two nouns to choose from." />
        <ul className="b-inv__notes">
          <li><b>A: “remaining budget”</b> (recommended: a budget league already calls it your budget, so the word you know stays). <b>B: “remaining balance”</b> (your example).</li>
          <li><b>Where it changes:</b> the four places in the table, each with its replacement, plus the claim screen’s line when a spot is open but the stock costs too much (case 3), which is the first sentence below.</li>
          <li><b>Not touched:</b> “{'{amount}'} of your budget is left to spend.” on Portfolio doesn’t use the phrase, so it stays unless you pull it in.</li>
          <li><b>Decided 2026-12-01:</b> A, “remaining budget”, in all four places and in case 3’s line. B (“remaining balance”) not picked.</li>
        </ul>
        <Sub>The four places: today, A (picked), B (not picked)</Sub>
        <div style={{ overflowX: 'auto', margin: '0 0 28px' }}>{figPlain('tbl', 'Every “budget left” on main', <Table />)}</div>
        <Sub>The claim screen’s case 3 with each</Sub>
        <Grid>{[
          fig('na', 'A · remaining budget', <C list={[S('DIS'), S('KO'), S('PYPL')]} why={`AMGN costs more than your ${NOUNS.a}.`} label="Case 3 with remaining budget" />, 'A spot is open, but AMGN costs more than what’s left: the line says why a drop is asked for.'),
          fig('nb', 'B · remaining balance', <C list={[S('DIS'), S('KO'), S('PYPL')]} why={`AMGN costs more than your ${NOUNS.b}.`} label="Case 3 with remaining balance" />),
          fig('nax', 'A · your text size', <C x={AX5} list={[S('DIS'), S('KO'), S('PYPL')]} why={`AMGN costs more than your ${NOUNS.a}.`} label="Case 3, remaining budget, largest text size" />),
        ]}</Grid>
      </section>
    );
  }

  // ── 3 · The tier / category line ──
  const TIER_A = 'None of your stocks is in a slot AMGN fits.';
  const TIER_B = 'AMGN is Healthcare. None of your stocks is in a Healthcare slot.';
  function CallTier() {
    return (
      <section className="b-sec" id="call-tier-line" aria-labelledby="call-tier-line-h">
        <Head id="call-tier-line" title="Your call: the line when no drop makes room" job="In a league with price ranges or categories on its slots, when no stock you hold could make room. “None of your stocks can make room for AMGN.” is gone." />
        <ul className="b-inv__notes">
          <li><b>A, one line for every league:</b> “{TIER_A}” (NEW). It is true whatever blocked the claim (a price range, a category, both, or no slot fitting AMGN at all), because it says only what the server knows: none of your stocks sits in a slot AMGN fits.</li>
          <li><b>B, naming the category, only where it’s certainly the reason:</b> “{TIER_B}” (NEW). Only in a league whose slots have categories and no price ranges, and only when AMGN is on the league’s list (its row already shows Healthcare); in every other case A shows.</li>
          <li><b>Not drawn, and why:</b> a line naming a price range (“a $100–$200 slot”) can’t be made true with what the app holds: with a full roster it doesn’t know which range AMGN needs without working the fit out itself, which it may not. It would need the server to return AMGN’s slot or the reason; that’s the Planner’s to decide. And “no slot in this league fits AMGN at all” can’t be told apart by the server today; A stays true there.</li>
          <li><b>Decided 2026-12-01:</b> A, “None of your stocks is in a slot AMGN fits.”, in every league with slot rules. B not picked.</li>
        </ul>
        <Sub>A picked, B not picked</Sub>
        <Grid>{[
          fig('ta', 'A · any league with slot rules', <C league="tier" none={TIER_A} label="Composer, no drop makes room, line A" />),
          fig('tb', 'B · a category league, AMGN on its list', <C league="tier" none={TIER_B} label="Composer, no drop makes room, line B" />),
        ]}</Grid>
        <Sub>A at your text size, Dark, grey</Sub>
        <Grid>{[
          fig('tax', 'Your text size', <C x={AX5} league="tier" none={TIER_A} label="Line A, largest text size" />),
          fig('tad', 'Dark', <C t="dark" league="tier" none={TIER_A} label="Line A, Dark" />),
          fig('tag', 'The whole screen grey', <C grey league="tier" none={TIER_A} label="Line A, greyscale" />),
        ]}</Grid>
      </section>
    );
  }

  // ── 4 · Equal stakes: each phone reads on its own ──
  function CallEqual() {
    return (
      <section className="b-sec" id="call-equal-open" aria-labelledby="call-equal-open-h">
        <Head id="call-equal-open" title="Your call: Equal stakes at a glance" job="Each screen should say it by itself: an open slot, the stock, Claim." />
        <ul className="b-inv__notes">
          <li><b>The open slot is shown, not left out.</b> Where a slot you sold out of pays, it sits under the stock as a row of its own, ticked: “TSLA slot” and its cash. It isn’t a choice, it’s what pays, so one glance reads: AMGN, from the TSLA slot, Claim. With several such slots (build 18), the one that pays (the oldest) is the row.</li>
          <li><b>A full roster</b> still shows the stocks you could drop, nothing picked until you tap.</li>
          <li><b>No new words:</b> “TSLA slot” is the trade review’s own; the cash is a figure. <b>Decided 2026-12-01:</b> yes.</li>
        </ul>
        <Grid>{[
          fig('e1', 'One slot sold out of', <C league="slot" src={['freed', 'TSLA', '$1,492.40']} label="Equal stakes: AMGN, paid from the TSLA slot, Claim" />),
          fig('e2', 'Several sold out of (build 18): the oldest pays', <C league="slot" src={['freed', 'TSLA', '$1,492.40']} label="Equal stakes, several freed slots: AMGN from the oldest, the TSLA slot" />),
          fig('e3', 'Full roster', <C league="slot" list={[S('NVDA'), S('COST'), S('PYPL')]} label="Equal stakes, full: pick a stock to drop" />),
          fig('ex', 'One slot · your text size', <C x={AX5} league="slot" src={['freed', 'TSLA', '$1,492.40']} label="Equal stakes, largest text size" />),
          fig('ed', 'One slot · Dark', <C t="dark" league="slot" src={['freed', 'TSLA', '$1,492.40']} label="Equal stakes, Dark" />),
          fig('eg', 'One slot · the whole screen grey', <C grey league="slot" src={['freed', 'TSLA', '$1,492.40']} label="Equal stakes, greyscale" />),
        ]}</Grid>
      </section>
    );
  }

  window.KSClaimsShort = () => null;
  window.KSClaimsShortArchived = () => <CallShort />;
  window.KSBudgetNoun = () => null;
  window.KSBudgetNounArchived = () => <CallNoun />;
  window.KSTierLine = () => null;
  window.KSTierLineArchived = () => <CallTier />;
  window.KSEqualOpen = () => null;
  window.KSEqualOpenArchived = () => <CallEqual />;
})();

// Stockpile key-screens board — the CUT LIST (2026-12-11). Giorgio on #call-score-sides-c, verbatim: "almost, i dont like
// the "ordered by wednesday closed" or "blank leads by X amount". once again these are instances of trying to overexplain
// and adding in these small exttra sentences everywhere. no more of that".
// Every small sentence the app shows today, one row each, for ONE yes/no: "cut all of these". Source: a read-only sweep of
// apps/mobile (main), file:line per row below; "Only here" marks a line whose cut loses something he cannot read elsewhere
// on that screen or one tap away (code reading, not a device pass). The crops are DRAWN from the code at his size (L),
// not device stills: no simulator pass was run for this board.
// Not on the list (kept, each by an earlier ruling of his): the four tiebreak lines (#call-tiebreak-words "A", the
// Planner recommends KEEP), the Alpaca credit (PRODUCT_RULES "Market-data credit line"), the one reason under a greyed
// button (12-01 / 12-09: words only when you can't do something), and failure messages (a price that isn't loading, a
// screen that didn't load). Labels of figures ("today", "season gain"), headings and button labels are not sentences.
// Code that writes a line no screen shows (leadChangeChyron, COPY.tiebreakLine, COPY.preSeasonChyron) is not listed.
// BUILD (on a yes): delete each line and the space it held; where a row is marked "Only here", the build note names what
// goes with it. Update DESIGN_DIRECTION.md (Scoreboard) and design/reviews/w4-gate-checklist.md (Matchup check) to match.
(function () {
  const { useEffect, useState } = React;
  function useFonts() {
    const [, set] = useState(0);
    useEffect(() => { let on = true; document.fonts.ready.then(() => on && set(1)); return () => { on = false; }; }, []);
  }

  // [where, when, the bold thing above it, the line, align, only-here note, file:line]
  const ROWS = [
    ['Matchup', 'Matchup › All matchups, every game', 'during a week', '−$223.16   −$102.54', 'SavvyCondor997 leads by $120.62', 'center', null, 'Scoreboard.tsx:151 (gameNight.ts:51)'],
    ['Matchup', 'Matchup and All matchups, a finished week', 'week over', '+$412.80   +$190.15', 'stockpile won by $222.65', 'center', null, 'outcomeLine.ts:152'],
    ['Matchup', 'Matchup and All matchups, a finished week', 'a true tie', '+$88.00   +$88.00', 'Dead even', 'center', null, 'outcomeLine.ts:148, 168'],
    ['Matchup', 'Matchup, a bye week', 'bye', 'stockpile   Bye week', 'Bye week · no result', 'center', null, 'gameCopy.ts:75'],
    ['Matchup', 'Matchup, a week without stock results', 'rare', '+$412.80   +$190.15', 'Stock-by-stock results aren’t available for this week.', 'center', 'the space under the scores is left empty, with nothing saying why', 'matchupRosterView.ts:173'],
    ['Matchup', 'Matchup, after a finished week’s banner', 'week over', 'You win Week 6', 'W · 3–1', 'center', null, 'finalBanner.ts:51'],
    ['Matchup', 'Matchup, before the draft', 'pre-draft', 'Not started yet', 'Your matchups start when the draft is done.', 'center', null, 'matchup.tsx:260'],
    ['Matchup', 'Matchup and Home, waiting on a playoff round', 'playoffs', 'Semifinals', 'Your opponent is set when the Wild card results post.', 'center', 'why there is no opponent yet', 'homeCopy.ts:261'],
    ['Home', 'Home › This week (in its own call above)', 'during a week', '−$223.16   −$102.54', 'You trail by $120.62 at Thursday’s close', 'left', null, 'homeCopy.ts:84'],
    ['Home', 'Home › This week, right of that line', 'during a week', '−$223.16   −$102.54', 'Ends Fri 9:00 PM GMT  ·  Resumes Fri 2:30 PM GMT  ·  Week 5 starts Mon 2:30 PM GMT', 'left', 'when the week ends, when trading resumes, when the next week starts', 'homeCopy.ts:95, 114, 152'],
    ['Home', 'Home › This week, Friday before results', 'scoring', 'This week', 'Results post a few minutes after Friday’s close.', 'left', 'when results come (Matchup says only “Scoring…”)', 'homeCopy.ts:121'],
    ['Home', 'Home › This week, before the season', 'pre-season', 'This week', 'Scoring starts Sun 11:00 PM GMT.', 'left', 'when scoring starts', 'homeCopy.ts:161'],
    ['Home', 'Home and Matchup, before the season', 'pre-season', '$0.00', 'Season starts Mon 2:30 PM GMT', 'left', 'when the season starts (on both screens; cutting both loses it)', 'homeCopy.ts:173'],
    ['Home', 'Home › top, under your value', 'always', '$54,879.52', '4th of 4 · 0–3 · Week 4 of 11', 'left', '“Week 4 of 11” (place and record are on Standings)', 'calmHome.ts:113'],
    ['Home', 'Home › top, Portfolio, This week', 'a price missing', '$54,879.52', '2 holdings counted at cost (no live price yet)', 'left', 'why a value is counted at cost', 'plCoverage.ts (homeCopy.ts:392)'],
    ['Home', 'Home › Standings and League › Standings', 'after Week 1', 'Standings', 'Through Week 3', 'right', null, 'StandingsCard.tsx:106, StandingsTable.tsx:151'],
    ['Home', 'Home › the card before the draft, and League’s lobby', 'no draft time', 'No draft time yet', 'Set a draft time in League settings.  /  Giorgio F. will set the draft time.', 'left', 'for a member: who sets the time', 'autoStart.ts:216'],
    ['Home', 'Home › the card before the draft', 'pre-draft', 'Members', '3 joined · 4 needed to draft', 'left', 'how many are needed to draft', 'homeCopy.ts:197'],
    ['Home', 'Home › waiting for the draft order', 'pre-draft', 'Draft order', '3 of 4 managers', 'left', null, 'homeCopy.ts:210'],
    ['Home', 'Home › during the draft', 'drafting', 'Your team so far', 'Round 2 of 8 · Pick 3 · you’re up in 4 picks', 'left', 'when your next pick comes', 'homeCopy.ts:219'],
    ['Home', 'Home › the season’s over', 'season complete', 'You finished 2nd', 'League B · 4–1', 'left', null, 'homeCopy.ts:290'],
    ['League', 'League › the draft lobby', 'draft time set', 'Draft room opens in 2:14:07', 'The draft starts at 6:00 PM ET.', 'left', null, 'autoStart.ts:474'],
    ['League', 'League › Schedule, after the last week', 'playoffs set', 'Week 11', 'Then the playoffs: 4 teams · 2 weeks of playoffs · no byes.', 'left', 'the playoff format', 'playoffs.ts:58'],
    ['Portfolio', 'Portfolio › above the value', 'cash on hand', '$54,879.52', 'Portfolio value · includes cash', 'left', null, 'moneyCopy.ts:23'],
    ['Portfolio', 'Portfolio › slots', 'equal-stakes leagues', '6 of 8 slots invested', '$5,000 per slot at the draft', 'left', 'the size of a slot', 'moneyCopy.ts:144'],
    ['Stocks', 'Stocks › search, nothing found', 'no match', 'No stock matches “ZZZ”.', 'Check the ticker, or try the company name.', 'center', null, 'moneyCopy.ts:60'],
    ['Stocks', 'Stocks › Watching, empty', 'nothing starred', 'Watching', 'Star a stock to watch it here.', 'center', 'how to add a stock (the list would be blank)', 'moneyCopy.ts:168'],
    ['Portfolio', 'Trade history, empty', 'no trades', 'No trades yet.', 'Your buys, sells and draft picks will show here.', 'center', null, 'moneyCopy.ts:92'],
    ['Stocks', 'The buy and sell review, above the button', 'every trade', 'Buy 12 AMD · $1,844.40', 'Prices can move before the order fills.', 'center', 'that the price can change before it fills', 'moneyCopy.ts:11'],
  ];

  function Crop({ ctx, line, align, cut }) {
    return (
      <div className="dr dir-a dir-a-light" style={{ width: 300 }}>
        <div style={{ background: 'var(--c-surface)', borderRadius: 14, boxShadow: 'inset 0 0 0 1px var(--d-rim)', padding: '12px 16px', textAlign: align, fontFamily: 'Archivo, system-ui, sans-serif' }}>
          <div className="dr-num" style={{ fontSize: 17, fontWeight: 800, color: 'var(--c-text)', whiteSpace: 'pre' }}>{ctx}</div>
          {cut ? <div style={{ height: 6 }} /> : <div style={{ fontSize: 13, color: 'var(--c-text-2)', marginTop: 6, lineHeight: 1.35 }}>{line}</div>}
        </div>
      </div>
    );
  }
  const tag = { display: 'inline-block', fontSize: 11, fontWeight: 800, letterSpacing: '0.04em', textTransform: 'uppercase', padding: '2px 6px', borderRadius: 4, boxShadow: 'inset 0 0 0 1.5px currentColor' };

  function CallCutList({ archived = false, decidedNote }) {
    useFonts();
    const only = ROWS.filter((r) => r[6]).length;
    return (
      <section className="b-sec" id="call-cut-list" aria-labelledby="call-cut-list-h">
        <header className="b-sec__head">
          <span className="b-sec__n b-sec__n--code">All</span>
          <div>
            <h2 id="call-cut-list-h">{archived ? 'Decided: the small sentences' : 'Your call: cut every small sentence?'}</h2>
            <p className="b-job">Every small extra line the app shows today, one row each.</p>
          </div>
        </header>
        <ul className="b-inv__notes">
          <li><b>{ROWS.length} lines.</b> Each row: where it shows, the line as drawn on the screen, and when.</li>
          <li><b>“Only here”</b> marks the {only} lines whose cut loses something you can’t read anywhere else nearby. It says what.</li>
          <li><b>Not on the list, kept by your earlier calls:</b> the four tiebreak lines (below), the Alpaca credit, the one reason under a greyed button, and messages when something fails.</li>
          <li><b>The pictures are drawn from the app’s code</b> at your text size, not phone screenshots.</li>
          <li>{archived ? decidedNote : <><b>Answer with:</b> yes (cut all of these), or yes except the ones you name.</>}</li>
        </ul>
        <div style={{ display: 'grid', gridTemplateColumns: '28px 230px 300px minmax(0, 1fr)', gap: '14px 18px', alignItems: 'center', marginTop: 18 }}>
          {ROWS.map((r, i) => (
            <React.Fragment key={i}>
              <span style={{ fontWeight: 700, color: 'var(--b-ink-2, #555)', fontVariantNumeric: 'tabular-nums' }}>{i + 1}</span>
              <span><b>{r[1]}</b><br /><span style={{ color: 'var(--b-ink-2, #555)', fontSize: 13 }}>{r[2]}</span></span>
              <Crop ctx={r[3]} line={r[4]} align={r[5]} />
              <span style={{ fontSize: 14 }}>{r[6] ? <><span style={tag}>Only here</span> {r[6]}</> : <span style={{ color: 'var(--b-ink-2, #555)' }}>nothing lost</span>}</span>
            </React.Fragment>
          ))}
        </div>
        <h3 className="b-sub" style={{ marginTop: 34 }}>Kept: the four tiebreak lines (your “A”, 2026-11-19)</h3>
        <ul className="b-inv__notes">
          <li><b>We’d keep these.</b> When dollars don’t decide a week, the line says who went through and why. The totals can’t: without it, two equal totals sit under a banner naming a winner.</li>
          <li>“Paolo M. won the tiebreak, +1.76% to +0.74%” · “Chiara R. won. Sofia F. had no stocks” · “Tied. Luca V. advances as the higher seed” · “No stocks on either side. Chiara R. advances as the higher seed”</li>
        </ul>
        <div style={{ display: 'flex', gap: 24, marginTop: 12 }}>
          <figure style={{ margin: 0 }}><Crop ctx={'Paolo M. wins Week 6\n+$120.00   +$120.00'} line="Paolo M. won the tiebreak, +1.76% to +0.74%" align="center" /><figcaption><b>Kept</b></figcaption></figure>
          <figure style={{ margin: 0 }}><Crop ctx={'Paolo M. wins Week 6\n+$120.00   +$120.00'} align="center" cut /><figcaption><b>Cut: a winner with equal totals, and no reason</b></figcaption></figure>
        </div>
      </section>
    );
  }
  window.KSCutList = () => null;
  window.KSCutListArchived = () => <CallCutList archived decidedNote={<><b>Withdrawn (2026-12-12), not answered.</b> The default is now “cut”, so there is no list to judge: the finished screens (#call-lean-screens) show each tab without them.</>} />;
})();

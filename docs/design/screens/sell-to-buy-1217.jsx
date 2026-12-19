// ══════════════ #call-sell-to-buy: sell one stock and buy another in one go, market open (2026-12-17) ══════════════
// Giorgio, 2026-12-17 (two recordings, relayed by the Orchestrator): "i tried to claim a stock but it wont let me bc i have no cash.
// but in fantasy football, if i dont have an open spot itll go to a window where it asks me to drop a player (second video). we need to
// recreate this, i should be able to do the sell and buy process by trying to add a new stock."
// Before (build 18, League B, market open): "+" opened the stock's page with "Every slot is invested. Sell a holding to free one." and a
// greyed Review buy.
//
// DECIDED 2026-12-17, "yes to all", after four picks:
// - the confirm step: the two stocks as rows ("i like A but it should also tell you if you will have left over cash from the transaction");
// - the list: rows with circles, not a "Sell" button on every row;
// - the claim sheet gets the same guidance;
// - the top of every list: one statement, then straight to his stocks, no box for the incoming stock (#call-sell-to-buy-top).
// NOT SHOWN TO HIM, drawn by the same pattern: a stock with no live price (the last frame). The cases marked [pattern] below were never
// drawn; they follow the same rules with words the app has.
//
// ONE STATEMENT (his words, about a title with the reason under it): "yes, we need to explain and give some guidance, but I don't like
// the format to where we have the main statement, sell a stock to buy, and then underneath there's the subheader. We need to get rid of
// this subheader stuff. [...] I don't want to see like multiple lines of text at the top, and especially with a subheader like that."
// THE RULE: one statement at the top of a sheet. Never a title with a line under it, in any size, weight or colour.
//
// BUILD 1, WHEN THE LIST OPENS: only when a sale is needed, `eligibleSales` (lib/claims/composer.ts) at live prices. A free slot it fits, a
// sale's cash, or enough budget: today's buy, no list. "+" goes straight to the list, never past the stock's page.
//
// BUILD 2, THE STATEMENT. Exactly these strings, the first row that is true. Market open:
//     the pick stopped covering it (price moved):      Sell another to afford {symbol}.
//     a budget, and it costs more than what is left
//       (slots full or not, slotted leagues too):      Sell one to afford {symbol}.
//     price tiers or category slots, no open one fits: Sell one to make room for {symbol}.
//     every slot held:                                 Slots full. Sell one to buy {symbol}.
//   Nothing can be sold for it:
//     no sale covers it ('cover'):                     No single sale covers {symbol}.
//     no slot he holds fits it ('room'):               {symbol} fits none of your slots.
//     he holds nothing to sell ('budget') [pattern]:   {symbol} costs more than your remaining budget.
//   Market closed (the claim sheet):
//     it closed while he had a pick:                   Market closed. Claim {symbol}.
//     every slot held:                                 Slots full. Sell one to claim {symbol}.
//     every other case [pattern]:                      as above, the same strings.
//   {symbol} is always the stock being bought: nothing else on the sheet names it. These replace, on these two sheets only, "{symbol} costs
//   more than your remaining budget." (unless he holds nothing), "Selling any one stock won't cover {symbol}.", "Selling {drop} won't cover
//   {symbol}." and "None of your stocks is in a slot {symbol} fits."
// - Not known yet (the server's fit, what pays): keep the statement's row empty at its height. Never show one that then changes.
// - Look: one row, 44 high. The filled "!" disc (22, ink), 8, the statement (17/800, ink, never grey or red), then the × (44 target, 10
//   past the edge). Nothing under it: the first stock follows at once (10 more space at large text).
//
// BUILD 3, WHERE IT MAY WRAP:
// - Default size, 402 wide: every string is on one line, five-letter symbols included (the widest of the fixed ones is about 294 of 298).
//   Only the [pattern] budget line takes two.
// - It grows to 1.45x. When a two-sentence statement doesn't fit (large text, narrower phones), the second sentence starts a new line;
//   no other break unless a sentence itself is too wide. A one-sentence statement wraps with its last two words together (keepLastPair).
//   Native has no balanced wrapping, so check each by screenshot at L and AX5. Never shrink it, never cut it with "...".
// - VoiceOver reads it as one element, first, as the sheet's heading; the × after it.
//
// BUILD 4, WHICH STOCKS ARE LISTED, in the composer's order, every one sellable:
//     equal stakes:                       all of them
//     budget, it costs more than is left: only those whose sale covers it (dropsThatCover)
//     budget, he can afford it, slots full: all of them
//     price tiers, category slots:        only those in a slot it fits (sale_fit); with a budget as well, those that also cover it
//   No heading over the list. While the server is answering, every holding is drawn and only the amounts load, as on the claim sheet now.
// - A row: the circle, the disc, the symbol over the company, the whole holding's worth at the right (live price open, last close closed).
//   60 high, the whole row is the tap target. The one picked is the red "−"; one at a time; a tap on another moves it.
// - Picked for him only when one stock is listed. The button is greyed until there is a pick.
// - NO LIVE PRICE (market open): the row stays, dimmed, no circle, not tappable, "Selling waits for a live price." in the company's place and
//   "–" for the amount.
// - NOTHING CAN BE SOLD: the statement and the button, no rows. The button is "Pick another stock" and returns to the stock list.
// - The button: "Review" (buy colour), market closed "Claim" (claim colour). Existing refusals (five pending, can't reach trading, too many
//   tries) stay in their panel over the button.
// - AX5: the rows grow to 1.6x as today. The statement and the rows scroll together; the button stays pinned. When the sheet changes under a pick
//   (the market closes, Edit), it scrolls so the picked row is in view.
//
// BUILD 5, THE CLAIM SHEET: with a list it is this sheet, so the claimed stock's own row goes (it was the approved 12-12 look, lean-tabs-1212.jsx)
// and the × sits with the statement. A claim that needs NO sale (an open slot, a freed slot) was not on this board and stays as it is.
//
// BUILD 6, THE CONFIRM STEP:
// - "Edit" (back to the list, the pick kept), then "Buy {symbol}" with "+", then "Sell {drop}" with "−". Equal stakes: "≈ 52.6229 sh at
//   $11.27" under the buy, "11.0790 sh at $53.53" under the sale; every other league "1 sh". The amount at the right. "≈" on every amount
//   and on the bought shares; not on the shares sold, which are known.
// - The button: "Sell {drop}, buy {symbol}". In flight "Buying…". Under it "Market data provided by Alpaca".
// - "Leftover cash" under the two rows = the sale minus the buy, to the cent. Only at a cent or more: none when they match or the buy costs more
//   (the budget pays the rest; the two amounts show it). Equal stakes never has it. It takes the place of "Remaining budget after" on this
//   step only; the plain buy and sell reviews keep theirs.
// - The leftover counts in his portfolio under "Cash from sales" (teamValue.ts), a running total since the draft, so that can rise by less. In price
//   tiers it buys nothing (a buy needs a slot, not cash): no screen may say it can be spent.
// - AX5: "52.6229 sh" and "at $11.27" never break inside. "Leftover cash" and its amount share a line, or the amount goes under it.
// - DONE: the check, "Bought {symbol}", the same two rows with bare symbols and the filled numbers, no "≈"; "Leftover cash" by the same rule;
//   "Done" returns to where he was (the list, or the stock's page).
//
// BUILD 7, THE STOCK'S OWN PAGE: the panel ("Every slot is invested. ...", "Your roster is full. Sell a holding first.", "{symbol} costs more than
// your remaining budget.") goes and Review buy is live; it opens the same list. When no sale would help, the list opens and says so.
// ONLY THAT is decided here. The frame also leaves out "past week" and "No one in League B owns TEO", shortens the name and moves the Alpaca
// line: those belong to another board he has not seen. Leave them as they are in the app.
//
// BUILD 8, WHAT CAN GO WRONG (docs/plans/2026-12-17-sell-and-buy-in-one-go.md): one tap sends ONE trade; both halves happen or neither does.
//     over_budget: back on the list without that stock, amounts refreshed, "Sell another to afford {symbol}."; none left: "No single sale covers".
//     no_eligible_slot: the same, "Sell one to make room for {symbol}." [pattern]; none left: "{symbol} fits none of your slots."
//     symbol_owned: on the confirm step, "{owner} already owns {symbol}." and "Pick another stock".
//     claims_processing: on the confirm step, "Claims are being processed. Try again in a minute." and "Try again". CLAIM_COPY.claimsProcessing holds
//       the words; refusals.ts lacks the reason. Add it there and a plain buy and sell say it too. It breaks between its sentences, never inside.
//     no_price: on the confirm step, "We can't price {symbol} right now. Try again shortly." and "Try again", naming the stock it is about.
//     the price moves, equal stakes: it goes through at the new price, and Done shows what filled.
//     THE MARKET CLOSES on any of these: it becomes the claim sheet with the pick kept, "Market closed. Claim {symbol}." Nothing picked yet: the claim
//       sheet's own statement. What the pick can pay for is checked again under the claim's rules; if it no longer can, the pick goes. Where no
//       claim can be made (no next open known, season over, five pending) the claim sheet's own rules apply. No line over the button for the close.
// TRADE HISTORY keeps two rows, the buy over the sale.
(function () {
  const { Phone, Header, useFonts, money, tone, sc, fig, MINUS, AX5 } = window.KSNF;
  const { Icon, ICON } = window.KSKit;
  const { Disc, Star, CLAIM, INK } = window.KSLT;
  const X = /[?&]ax5\b/.test(window.location.search) ? AX5 : 1;
  const CHECKS = /[?&]checks\b/.test(window.location.search);
  const grey = 'var(--c-text-2)';
  const s = (px, cap = 1.3) => sc(px, X, cap);
  const big = X > 1.3;
  const nw = { whiteSpace: 'nowrap' };
  const usd = (v) => `$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const NAME = { TEO: 'Telecom Argentina', AMD: 'Advanced Micro Devices', MSFT: 'Microsoft', AMZN: 'Amazon', DNUT: 'Krispy Kreme', HIMS: 'Hims & Hers Health', KEP: 'Korea Electric Power', MS: 'Morgan Stanley', TEM: 'Tempus AI', ORCL: 'Oracle' };

  // ── The app's sheets and the stock page's parts ──
  const Credit = ({ cap }) => <div style={{ textAlign: 'center', fontSize: s(12, cap), color: grey, padding: '14px 0 4px' }}>Market data provided by Alpaca</div>;
  const Gain = ({ v, p, w }) => <div style={{ fontSize: s(15), marginBottom: 4 }}><b className="dr-num" style={{ color: tone(v), ...nw }}>{money(v)} ({v < 0 ? MINUS : '+'}{p}%)</b>{w ? <span style={{ color: grey }}> {w}</span> : null}</div>;
  const Value = ({ v }) => <span className="dr-num" style={{ fontSize: s(44, 1.2), fontWeight: 600, lineHeight: 1.1 }}>{usd(v)}</span>;
  function Line({ pts, days, color }) {
    const end = pts[pts.length - 1];
    return (
      <div style={{ margin: '4px -20px 0' }}>
        <svg width="402" height="150" viewBox="0 0 402 150" style={{ display: 'block' }}>
          <path d={pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${y}`).join(' ')} fill="none" stroke={color} strokeWidth="2.5" strokeLinejoin="round" />
          <circle cx={end[0]} cy={end[1]} r="5" fill="var(--c-accent)" />
        </svg>
        <div style={{ display: 'flex', justifyContent: 'space-between', padding: '0 20px', fontSize: s(12), color: grey }}>{(big ? [days[0], days[days.length - 1]] : days).map((d) => <span key={d}>{d}</span>)}</div>
      </div>
    );
  }
  const Dim = () => <div style={{ position: 'absolute', inset: 0, background: 'rgba(8,13,37,0.45)', zIndex: 8 }} />;
  // A sheet from the bottom: the body scrolls, the footer is pinned (SheetBody).
  const Bottom = ({ children, footer }) => (
    <>
      <Dim />
      <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, maxHeight: 792, zIndex: 9, background: 'var(--c-surface)', borderRadius: '24px 24px 0 0', color: 'var(--c-text)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        <div style={{ width: 36, height: 4, flex: '0 0 4px', borderRadius: 2, background: 'var(--c-border-strong)', margin: '8px auto 12px' }} />
        <div style={{ padding: '0 20px 16px', overflow: 'hidden', minHeight: 0 }}>{children}</div>
        <div style={{ padding: '0 20px 36px', display: 'grid', gap: 12, flex: '0 0 auto' }}>{footer}</div>
      </div>
    </>
  );
  const note = (t) => <div style={{ textAlign: 'center', fontSize: s(13, 1.6), color: grey, textWrap: 'pretty' }}>{t}</div>;
  function Btn({ label, kind = 'buy', off, t }) {
    const bg = kind === 'claim' ? CLAIM[t] : kind === 'sell' ? 'var(--c-loss-fill)' : 'var(--c-accent)';
    const ink = kind === 'claim' ? INK[t] : kind === 'sell' ? 'var(--c-on-you)' : 'var(--c-bg)';
    return <div style={{ minHeight: 52, borderRadius: 26, display: 'grid', placeItems: 'center', fontSize: s(17), fontWeight: 700, opacity: off ? 0.5 : 1, background: bg, color: ink }}>{label}</div>;
  }
  const WEEK = [[0, 96], [96, 108], [190, 84], [292, 62], [390, 40]];
  const Head = ({ tk, n, save }) => (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
      <Disc tk={tk} size={52} />
      <span style={{ flex: 1, minWidth: 0 }}><b style={{ display: 'block', fontSize: s(24), fontWeight: 800, lineHeight: 1.15 }}>{tk}</b><span style={{ display: 'block', fontSize: s(15, 1.6), color: grey, ...nw, overflow: 'hidden', textOverflow: 'ellipsis' }}>{n}</span></span>
      {save ? <span style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '10px 14px', borderRadius: 24, boxShadow: 'inset 0 0 0 1.5px var(--c-border-strong)', fontSize: s(15), fontWeight: 700 }}><Star />Save</span> : null}
      <Shut />
    </div>
  );
  const RangeRow = () => <div style={{ display: 'flex', gap: 2, marginTop: 12, ...nw }}>{['1W', '1M', '3M', '6M', 'Season', 'YTD'].map((p, i) => <span key={p} style={{ fontSize: s(13, 1.2), fontWeight: 700, padding: '7px 9px', borderRadius: 16, color: i ? grey : 'var(--c-bg)', background: i ? 'transparent' : 'var(--c-accent)' }}>{p}</span>)}</div>;
  const Warn = ({ children }) => <div style={{ borderRadius: 14, padding: '13px 14px', background: 'var(--c-warn-tint)', boxShadow: 'inset 0 0 0 1px var(--c-warn-line)', color: 'var(--c-warn-text)', fontSize: s(15, 1.6), fontWeight: 600 }}>{children}</div>;

  // ── The list behind (his recording, 2026-12-17 10:12, Technology) ──
  const AV = [['KT', null, 17.17], ['AAPL', 'Apple', 329.8], ['GOOG', 'Alphabet', 274.26], ['GOOGL', 'Alphabet', 278.22], ['MSFT', 'Microsoft', 441.2], ['NVDA', 'NVIDIA', 137], ['TEO', 'Telecom Argentina', 11.27], ['AMD', 'Advanced Micro Devices', 160]];
  const Seg = () => <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', padding: 3, borderRadius: 12, background: 'var(--c-inset)', margin: '4px 0 12px', fontSize: s(15, 1.15) }}>{['Available', 'Watching', 'Claims'].map((x, i) => <span key={x} style={{ textAlign: 'center', padding: 8, borderRadius: 10, background: i ? 'transparent' : 'var(--c-surface)', fontWeight: i ? 400 : 600, color: i ? grey : 'var(--c-text)' }}>{x}</span>)}</div>;
  function List({ t, closed, tap }) {
    const chip = (l, on) => <span key={l} style={{ padding: '11px 15px', borderRadius: 22, ...nw, fontSize: s(14), fontWeight: 700, background: on ? 'var(--c-accent-tint)' : 'var(--c-inset)', color: on ? 'var(--c-accent)' : grey }}>{l}</span>;
    return (
      <>
        <Seg />
        <div style={{ display: 'flex', gap: 8, width: 700, marginBottom: 10 }}><span style={{ width: 44, height: 44, borderRadius: 22, background: 'var(--c-inset)', display: 'grid', placeItems: 'center' }}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><circle cx="10.5" cy="10.5" r="6.5" /><path d="M15.5 15.5L21 21" /></svg></span>{chip('All')}{chip('Top movers')}{chip('Technology', true)}{chip('Financials')}</div>
        {AV.map(([tk, n, p]) => (
          <div key={tk} style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 56, padding: '3px 4px' }}>
            <span style={{ width: 26, height: 26, flex: '0 0 26px', borderRadius: 13, background: closed ? CLAIM[t] : 'var(--c-accent)', color: closed ? INK[t] : 'var(--c-bg)', display: 'grid', placeItems: 'center', fontSize: 18, lineHeight: 1, boxShadow: tap === tk ? '0 0 0 9px var(--c-accent-tint)' : 'none' }}>+</span>
            <Disc tk={tk} />
            <span style={{ flex: 1, minWidth: 0 }}><b style={{ display: 'block', fontSize: s(16), fontWeight: 800 }}>{tk}</b>{n ? <span style={{ display: 'block', fontSize: s(13), color: grey, lineHeight: 1.25 }}>{n}</span> : null}</span>
            <b className="dr-num" style={{ fontSize: s(15) }}>{usd(p)}</b><Star />
          </div>
        ))}
      </>
    );
  }

  // ── The rows every step shares ──
  const Mark = ({ k, t, closed }) => <span style={{ width: 24, height: 24, flex: '0 0 24px', borderRadius: 12, display: 'grid', placeItems: 'center', fontSize: 17, fontWeight: 700, lineHeight: 1, ...(k === '+' ? { background: closed ? CLAIM[t] : 'var(--c-accent)', color: closed ? INK[t] : 'var(--c-bg)' } : k === '−' ? { background: 'var(--c-loss-fill)', color: 'var(--c-on-you)' } : k === 'off' ? {} : { boxShadow: 'inset 0 0 0 2px var(--c-border-strong)' }) }}>{k === 'off' ? '' : k}</span>;
  const Shut = () => <span style={{ width: 44, height: 44, display: 'grid', placeItems: 'center', marginRight: -10 }}><Icon d={ICON.close} size={20} width={2.2} /></span>;
  const Row = ({ k, tk, title, sub, right, t, closed, dim, last }) => (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 60, padding: big ? '8px 0' : 0, boxSizing: 'border-box', boxShadow: last ? 'none' : 'inset 0 -1px 0 var(--d-rim)' }}>
      <Mark k={k} t={t} closed={closed} /><span style={{ opacity: dim ? 0.45 : 1 }}><Disc tk={tk} /></span>
      <span style={{ flex: 1, minWidth: 0 }}><b style={{ display: 'block', fontSize: s(15, 1.6), fontWeight: 800, opacity: dim ? 0.55 : 1 }}>{title || tk}</b><span style={{ display: 'block', fontSize: s(13, 1.6), color: grey, lineHeight: 1.25, textWrap: 'pretty' }}>{sub}</span></span>
      {right}
    </div>
  );
  const Amt = ({ children }) => <b className="dr-num" style={{ fontSize: s(15, 1.6), fontWeight: 800, ...nw }}>{children}</b>;

  // ── Pick what to sell ──
  const EQUAL = [['AMZN', 986.4], ['DNUT', 512.18], ['HIMS', 846.3], ['KEP', 902.6], ['MS', 918.22], ['TEM', 593.06]];
  const COVER = [['AMZN', 239.38], ['MS', 152.24], ['ORCL', 148.1]];
  const TIER = [['DNUT', 3.14], ['KEP', 16.33]];
  // One holding.
  const Hold = ({ tk, v, on, no, t }) => <Row k={no ? 'off' : on ? '−' : ''} tk={tk} dim={no} sub={no ? 'Selling waits for a live price.' : NAME[tk]} right={<Amt>{no ? '–' : usd(v)}</Amt>} t={t} />;
  const Bang = () => <svg width="22" height="22" viewBox="0 0 24 24" style={{ flex: '0 0 22px' }}><circle cx="12" cy="12" r="11" fill="currentColor" /><path d="M12 6.4v6.8" stroke="var(--c-surface)" strokeWidth="2.6" strokeLinecap="round" /><circle cx="12" cy="17.2" r="1.6" fill="var(--c-surface)" /></svg>;
  function Pick({ buy = 'TEO', rows = EQUAL, look = 'B', say, dead, picked, closed, off, t }) {
    const said = dead || say || ['Slots full.', `Sell one to ${closed ? 'claim' : 'buy'} ${buy}.`];
    return (
      <Bottom footer={<Btn label={dead ? 'Pick another stock' : closed ? 'Claim' : 'Review'} kind={closed ? 'claim' : 'buy'} t={t} off={!dead && !picked} />}>
        <div style={{ display: 'flex', alignItems: 'center', minHeight: 44, paddingBottom: big ? 10 : 0 }}>
          <Bang />
          <b data-say style={{ flex: 1, marginLeft: 8, minWidth: 0, fontSize: s(17, 1.45), fontWeight: 800, lineHeight: 1.25 }}>{said.map((x, i) => <span key={x}>{i ? ' ' : ''}<span style={{ display: 'inline-block', textWrap: 'balance' }}>{x}</span></span>)}</b><Shut />
        </div>
        {look === 'A' ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 56, margin: '8px 0 6px', padding: '8px 12px', boxSizing: 'border-box', borderRadius: 14, boxShadow: `inset 0 0 0 1.5px ${closed ? CLAIM[t] : 'var(--c-accent)'}` }}>
            <Mark k="+" t={t} closed={closed} /><Disc tk={buy} /><b style={{ flex: 1, minWidth: 0, fontSize: s(15, 1.6), fontWeight: 800, lineHeight: 1.2 }}>{NAME[buy]}</b>
          </div>
        ) : null}
        {dead ? null : rows.map(([tk, v]) => <Hold key={tk} tk={tk} v={v} on={tk === picked} no={tk === off} t={t} />)}
      </Bottom>
    );
  }

  // ── Confirm, and done ──
  // TEM 11.0790 x $53.53 = $593.06; $593.06 / $11.27 = 52.6229. Leftover: $239.38 - $160.00 = $79.38; $16.33 - $11.27 = $5.06.
  const DEAL = {
    equal: { buy: 'TEO', sell: 'TEM', bs: '52.6229', bp: 11.27, ba: 593.06, ss: '11.0790', sp: 53.53, sa: 593.06 },
    budget: { buy: 'AMD', sell: 'AMZN', one: true, ba: 160, sa: 239.38 },
    short: { buy: 'AMD', sell: 'ORCL', one: true, ba: 160, sa: 148.1 },
    tier: { buy: 'TEO', sell: 'KEP', one: true, ba: 11.27, sa: 16.33 },
  };
  const Check = ({ label }) => (
    <div style={{ display: 'grid', justifyItems: 'center', gap: 10, padding: '14px 0 10px' }}>
      <span style={{ width: 56, height: 56, borderRadius: 28, background: 'var(--c-you)', color: 'var(--c-on-you)', display: 'grid', placeItems: 'center' }}><svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg></span>
      <b style={{ fontSize: s(22), fontWeight: 800 }}>{label}</b>
    </div>
  );
  function Confirm({ league = 'equal', done, refused, next, t }) {
    const d = DEAL[league];
    const about = done ? '' : '≈ ';
    const qty = (sh, p, a) => (d.one ? '1 sh' : <><span style={nw}>{a}{sh} sh</span> <span style={nw}>at {usd(p)}</span></>);
    const left = Math.round((d.sa - d.ba) * 100) / 100;
    return (
      <Bottom footer={<>{refused ? <Warn>{refused}</Warn> : null}<Btn label={next || (done ? 'Done' : `Sell ${d.sell}, buy ${d.buy}`)} />{note('Market data provided by Alpaca')}</>}>
        {done ? <Check label={`Bought ${d.buy}`} /> : <b style={{ display: 'flex', alignItems: 'center', minHeight: 44, color: 'var(--c-accent)', fontSize: s(15, 1.6), fontWeight: 700 }}>Edit</b>}
        <Row k="+" tk={d.buy} title={done ? d.buy : `Buy ${d.buy}`} sub={qty(d.bs, d.bp, about)} right={<Amt>{about}{usd(d.ba)}</Amt>} t={t} />
        <Row k="−" tk={d.sell} title={done ? d.sell : `Sell ${d.sell}`} sub={qty(d.ss, d.sp, '')} right={<Amt>{about}{usd(d.sa)}</Amt>} t={t} last={left < 0.01} />
        {left >= 0.01 ? <div style={{ display: 'flex', flexWrap: 'wrap', gap: '2px 12px', justifyContent: 'space-between', alignItems: 'center', minHeight: 52, fontSize: s(15, 1.6) }}><b style={{ fontWeight: 800 }}>Leftover cash</b><Amt>{about}{usd(left)}</Amt></div> : null}
      </Bottom>
    );
  }

  // ── The stock's own page ──
  function Page({ now }) {
    return (
      <Bottom footer={<>{now ? <Warn>Every slot is invested. Sell a holding to free one.</Warn> : null}<Btn label="Review buy" off={now} />{now ? note('Market data provided by Alpaca') : null}</>}>
        <Head tk="TEO" n={now ? 'Telecom Argentina SA' : 'Telecom Argentina'} save />
        <div style={{ margin: '10px 0 6px' }}><Value v={11.27} /></div>
        <Gain v={0.7} p="6.62" w={now ? 'past week' : null} />
        <Line pts={WEEK} days={['Fri', 'Mon', 'Tue', 'Wed', 'Thu']} color="var(--c-gain)" />
        <RangeRow />
        {now ? <div style={{ fontSize: s(15, 1.6), color: grey, marginTop: 16 }}>No one in League B owns TEO</div> : <Credit cap={1.6} />}
      </Bottom>
    );
  }

  const PART = { list: null, pick: Pick, confirm: Confirm, page: Page };
  function Screen({ at, p = {}, t = 'light', grey: g, time = '10:12', label }) {
    useFonts();
    const Part = PART[at];
    return <Phone t={t} grey={g} tab="Stocks" time={time} label={label} over={Part ? <Part {...p} t={t} /> : null}><Header x={X} info name={p.name} /><List t={t} closed={p.closed} tap={p.tap} /></Phone>;
  }
  const shot = ([key, cap, at, p, n, time]) => fig(key, cap, <Screen at={at} p={p} time={time} label={cap} />, n);
  const Group = ({ title, shots }) => (
    <>
      <h3 className="b-sub">{title}</h3>
      <div className="b-concepts">{shots.map(shot)}</div>
      {CHECKS ? <div className="b-concepts">{shots.flatMap(([key, cap, at, p, , time]) => [fig(`${key}g`, `${cap} grey`, <Screen at={at} p={p} time={time} grey label="grey" />), fig(`${key}d`, `${cap} dark`, <Screen at={at} p={p} time={time} t="dark" label="dark" />)])}</div> : null}
    </>
  );

  const BUSY = <React.Fragment><span style={nw}>Claims are being processed.</span> <span style={nw}>Try again in a minute.</span></React.Fragment>;

  window.KSSellToBuyArchived = () => (
    <section className="b-sec" id="call-sell-to-buy" aria-labelledby="call-sell-to-buy-h">
      <header className="b-sec__head"><span className="b-sec__n b-sec__n--code">Stocks</span><div><h2 id="call-sell-to-buy-h">Sell one, buy one, from the +</h2><p className="b-job">When you have no open slot, + asks what to sell, the way ESPN asks who to drop. The sale and the buy happen together.</p></div></header>
      <Group title="The claim sheet, after hours" shots={[
        ['k1', 'Every slot full', 'pick', { closed: true }, null, '2:10'],
        ['k2', 'After a tap', 'pick', { closed: true, picked: 'TEM' }, null, '2:10'],
      ]} />
      <Group title="The line in other leagues" shots={[
        ['b1', 'Budget league, AMD costs more than you have left', 'pick', { buy: 'AMD', rows: COVER, say: ['Sell one to afford AMD.'], name: 'League C' }, 'only the stocks that would pay for AMD are listed. The same line whether a slot is open or not.'],
        ['t1', 'Price tiers, no open slot fits', 'pick', { rows: TIER, say: ['Sell one to make room for TEO.'], name: 'League D' }, 'only the stocks in a slot TEO fits are listed.'],
      ]} />
      <Group title="The confirm step, with leftover cash" shots={[
        ['ca', 'Price tiers: cash left over', 'confirm', { league: 'tier', name: 'League D' }, 'shown only when the sale brings in more than the stock costs.'],
        ['cb', 'Price tiers, done', 'confirm', { league: 'tier', done: true, name: 'League D' }, 'the exact amount. It counts in your portfolio, under “Cash from sales”. You never need cash to buy in this kind of league, only a slot.'],
        ['cc', 'Budget league: cash left over', 'confirm', { league: 'budget', name: 'League C' }, 'this replaces “Remaining budget after”, so there’s one number to read. You can spend it on another stock.'],
        ['cd', 'Budget league: nothing left over', 'confirm', { league: 'short', name: 'League C' }, 'AMD costs more than the ORCL sale, so your budget pays the other $11.90. No line.'],
        ['ce', 'League B: nothing left over', 'confirm', {}, 'the whole sale always goes into the new stock. No line, ever.'],
      ]} />
      <Group title="The whole thing, in League B" shots={[
        ['s1', 'Tap + on TEO', 'list', { tap: 'TEO' }],
        ['s2', 'Your stocks open', 'pick', {}],
        ['s3', 'Tap the one to sell', 'pick', { picked: 'TEM' }],
        ['s4', 'Confirm', 'confirm', {}, '“≈” because the price can still move.'],
        ['s5', 'Done', 'confirm', { done: true }, 'the numbers it went through at. Done takes you back to the list.'],
      ]} />
      <Group title="From the stock’s own page" shots={[
        ['p0', 'Today', 'page', { now: true }, 'the dead end in your recording.'],
        ['p1', 'New', 'page', {}, 'Review buy works, and opens the same list. The other small lines missing here aren’t part of this decision.'],
      ]} />
      <Group title="When something gets in the way" shots={[
        ['x1', 'No sale covers it', 'pick', { buy: 'MSFT', dead: ['No single sale covers MSFT.'], name: 'League C' }, 'budget league.'],
        ['x2', 'No slot fits it', 'pick', { buy: 'MSFT', dead: ['MSFT fits none of your slots.'], name: 'League D' }, 'price tiers.'],
        ['x3', 'The price moved before you confirmed', 'pick', { buy: 'AMD', rows: COVER.slice(0, 2), say: ['Sell another to afford AMD.'], name: 'League C' }, 'budget league. Nothing was sold; you’re back on the list, without ORCL, to pick another. In League B it always goes through, at the new price.'],
        ['x6', 'Someone got it first', 'confirm', { refused: 'SavvyCondor997 already owns TEO.', next: 'Pick another stock' }, 'nothing was sold. Words the app has.'],
        ['x7', 'Just after the open', 'confirm', { refused: BUSY, next: 'Try again' }, 'nothing was sold. Your words from October. Today a trade in those first minutes only says “That trade didn’t go through.”', '6:31'],
        ['x4', 'The market closes halfway', 'pick', { picked: 'TEM', closed: true, say: ['Market closed.', 'Claim TEO.'] }, 'your pick is kept and it turns into a claim.', '1:00'],
        ['x5', 'A stock you can’t sell right now', 'pick', { off: 'HIMS' }, 'drawn by the same pattern; not shown to you on its own. Rare: only when a stock has no live price.'],
      ]} />
      <p style={{ marginTop: 18 }}><b>Decided (2026-12-17):</b> “yes to all”. Build follows the BUILD notes in sell-to-buy-1217.jsx. Recorded in PRODUCT_RULES by the Planner.</p>
    </section>
  );

  // The call as shown on 2026-12-17: A or B for the top of the list.
  window.KSSellToBuyTopArchived = () => (
    <section className="b-sec" id="call-sell-to-buy-top" aria-labelledby="call-sell-to-buy-top-h">
      <header className="b-sec__head"><span className="b-sec__n b-sec__n--code">Stocks</span><div><h2 id="call-sell-to-buy-top-h">Selling one to buy another: the top of the list</h2><p className="b-job">One line at the top, with or without the new stock in a box under it.</p></div></header>
      <div className="b-concepts">{[
        ['ga', 'A', 'pick', { look: 'A' }, 'the line, TEO in its own box, then your stocks.'],
        ['gb', 'B, picked', 'pick', {}, 'the line, then straight to your stocks.'],
      ].map(shot)}</div>
      <p style={{ marginTop: 18 }}><b>Decided (2026-12-17):</b> “B”.</p>
    </section>
  );
})();

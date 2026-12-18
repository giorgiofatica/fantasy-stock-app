# Sell one and buy another in one go, while the market is open

Status: Approved (the rule, the screens and their words are Giorgio's, 2026-12-17). The server is
merged (#742); the app is not started.
[Recorder 2026-12-17: the migration `20261227000000_record_swap.sql` is applied and `record-trade` is deployed with the swap (version 26, byte-verified; the Orchestrator's account); no real swap yet. The app screens are being built by a worker, nothing merged, no build has them. The app screens are merged as #745 (`207ae59f`, 2026-12-18 00:38:49Z), in no build, not checked on a phone.]
Planner session: "Planner" (Fable 5.2), read against `main` `00f62838`; the app part against `c6414cdc`.

## Goal

Today, adding a stock with no room ends at a greyed button and "Every slot is invested.
Sell a holding to free one." The manager has to leave, sell from Portfolio, and come back.
After this, adding the stock asks which holding to sell and does both on one confirm, as
ESPN's add and drop does. Claims already work this way after the close; this is the same
move while the market is open.

## Giorgio's rules

- 2026-12-17: "i tried to claim a stock but it wont let me bc i have no cash. but in fantasy
  football, if i dont have an open spot itll go to a window where it asks me to drop a player
  (second video). we need to recreate this, i should be able to do the sell and buy process
  by trying to add a new stock."
- Already standing: a sale is the whole position; a price is always a live one, never typed
  in; a sale is asked for only when one is needed (2026-12-01, "yes, C").
- 2026-12-17, on the confirm step (`#call-sell-to-buy`, A): "i like A but it should also tell
  you if you will have left over cash from the transaction".
- 2026-12-17, on the list: "for the part where they need to drop a stock to make room, look at
  how espn does it. it clearly states what this is. ours makes no mention of it and can confuse
  the user as to what is going on. this is an instance where we need to implement some
  guidance". His pick: "A", rows with circles.
- 2026-12-17, later, on the top of that drawing (a title with the reason under it): "I don't
  want to see like multiple lines of text at the top, and especially with a subheader like
  that." One statement, on the buy sheet and on the claim sheet after the close, which gets the
  same guidance ("B").
- 2026-12-17, last, of two drawings of that statement: "B". One alert row with a "!" icon,
  "Slots full. Sell one to buy TEO.", then straight to the manager's stocks with circles. No
  box for the incoming stock, no heading over the list. Claim sheet: "Slots full. Sell one to
  claim TEO."
- 2026-12-17, to the rest of the screens and words: "yes to all". Build none of the earlier
  strings.

## Decisions

Build choices by the Planner, not rulings. Each follows a rule above or today's code.

| # | Question | Decision |
|---|---|---|
| 1 | Two calls from the phone, or one? | One. Two calls can leave a sale without its buy. |
| 2 | When is a sale asked for? | Exactly when the claim sheet asks: no free slot, no freed slot to spend, or the stock costs more than the budget left. Otherwise today's buy, unchanged. |
| 3 | Which holdings are offered? | The claim sheet's rule (`eligibleSales`), judged at live prices instead of last closes. |
| 4 | At what price? | Each half at its own live price, read by the server at the confirm. The phone sends no price and no quantity, as today. |
| 5 | Which money pays? | Equal stakes: the whole of this sale, named explicitly, never an older one. Budget: the sale's cash returns to the budget, then one share is bought. Price tiers: the sale frees its slot, then one share is bought. |

## Open questions

None. The screens and the words are approved.

## Scope

In: the server's one-go trade, the app's choice and confirm, all three kinds of league,
from the "+" and from the stock's own sheet.

Out: selling more than one holding to afford one stock; the website (paused); claims, which
already do this; any change to selling on its own.

## How it works

### The player's side

1. Tap "+" on a stock nobody in the league holds, market open.
2. There is room: today's buy review. There is no room: your holdings that would make room,
   each with what the whole holding is worth now.
3. Pick one, see the sale and the buy together, confirm once.
4. Both are done, or nothing is and the sheet says why.

**Cash left over**, by kind of league (the code on `main` `00f62838`):

| League | What is left | Where it goes |
|---|---|---|
| Equal stakes | Nothing: the whole sale buys the new stock, in fractions of a share | Nowhere |
| Budget | The sale less one share, when that is more than zero | Back to the budget, and spendable there. "Remaining budget after" is a different figure: it also counts what was already unspent |
| Price tiers | The sale less one share, when that is more than zero | Kept as "Cash from sales" and counted in the team's value (Giorgio, 2026-10-05). The server never checks money in this league, so this cash is not needed to buy anything and adds no buying power. A later buy that costs more than its sale reduces it |

When the new stock costs more than the sale brings in, there is nothing left over.

### The server

**One new request** to `record-trade`: `{ action: 'swap', league_id, symbol, sell_symbol }`.
`symbol` is the stock to buy. The two must differ, or it is a 400.

It passes every gate a buy passes today, in the same order: sign-in, the per-minute limit
(counted once), market open, league and season, membership, the claims hold. Then:

1. Check the manager holds `sell_symbol`, before any price is fetched.
2. Fetch both live prices at once and round each to cents. Either one missing: `no_price`
   with the symbol it is about.
3. Decide the sale, then the buy on the ledger as it would stand after that sale. Both use
   `decideTrade`, the code that decides every trade and claim today. The claims run pairs
   them the same way (`claims-run/plan.ts`).
4. Check the market is still open, then write both in one database call.
5. If the league's trades moved in between, re-read and decide again, up to three times,
   as today.

It answers with both rows: `{ ok, trade, sale, slot? }`, where `trade` is the buy.

**A migration and a `record-trade` deploy are both needed.** `record_trade_atomic` writes
one row per call, and two calls from the function are two transactions. The migration adds
one function, `record_swap`, that calls `record_trade_atomic` twice inside one transaction:

- The sale first, with the trades the server saw. The buy second, with the same list plus
  the sale just written. In Equal stakes the buy names that sale as what paid for it.
- The first call takes the league's lock and keeps it to the end, so nobody can take the
  stock between the two halves. The lock order is the existing one.
- If the buy is refused, the sale is undone with it. A refusal of either half returns that
  half's own reason.
- Server only: execute revoked from `public`, `anon` and `authenticated` by name, granted
  to `service_role`, and checked in `proacl` after the push.
- `record_trade_atomic` itself does not change. Its name is quoted in the file, because a
  bare `atomic` breaks the push (CLAUDE.md).

**Keep it out of shared files.** The decision goes in a new `record-trade/swap.ts`.
`commit.ts`, `preview-gate.ts` and `_shared/` are imported by the claims run; editing them
would mean deploying that too. `commitWithRetry` can be used as it is: its decide step
returns the buy's plan and keeps the sale's beside it.

**The choice of holdings needs no server work.** The preview already answers `sale_fit` and
`budget_fit` at whatever price it is given; the app sends live ones.

### The app

Read against `main` `c6414cdc`. Paths are under `apps/mobile/`. The look and every state:
`docs/design/screens/sell-to-buy-1217.jsx` on `design/sell-to-buy-1217` @ `bec213bd`, its BUILD
notes included. The words are in `docs/PRODUCT_RULES.md` (Trading, "Adding a stock with no room").
If the board and this plan disagree, ask; don't choose.

**1. One sheet for buying and claiming.** `components/money/ClaimComposer.tsx` already draws the
rows, picks a default, and reads what can pay. Give it a live mode instead of copying it.

- Live: the buy colour, live prices, the button "Review", which opens the confirm step.
- `useSheetPrices` asks for the held stocks' prices once, and its store reuses a price for 60
  seconds. While the live sheet is open, ask again every 20 seconds, as `useRowPrices` does, and
  add a way to force a fresh read for the moment a moved price sends the manager back.
- After the close: the claim colour and "Claim", as today.
- When a list shows, the alert row replaces the incoming stock's row and the plain line under it
  (`claim-note`). When no sale is needed, the claim sheet keeps the incoming stock's row and has
  no alert row.
- Nothing can be sold: the statement and "Pick another stock", no list and no greyed button.
  "Pick another stock" closes the sheet, as it does today.

**2. When the list opens instead of today's buy review.** Market open, and the stock not owned,
held, outside the league's list, or without a live price (none at all, or `waiting`). Those keep
today's behaviour, and are checked first: `stockSheetModel` returns `full` before `waiting` today, and opening a list
for a stock with no live price would end in a refusal.

| League | The list opens when |
|---|---|
| Equal stakes | no sale's cash is free (`noProceedsKnown`) |
| Budget | every slot is held, or the live price is over `budgetLeft` |
| Price tiers or category slots | the preview's `would_fill` is null at the live price |

`eligibleSales` stays the one place that decides which holdings are offered; pass it live prices.
Its answer for a budget league's open slot comes from the same comparison `stockSheetModel`
already makes (`price > budgetLeft + 1e-9`), so the live sheet asks the server no `budget_fit`
question: `dropsThatCover` filters the list and the swap itself is the final check. Tiers and
category slots still need the one `sale_fit` preview, with its existing "couldn't reach" and "too
many tries" lines.

From "+", the stock's own page never shows on the way to the list. When the ledger already says
every slot is held, draw the rows from the first frame and let the amounts arrive, as the claim
sheet does. When only the preview can say, show the review's own loading state until it answers.
All three "+" lists already pass `startReview: 'buy'` and need no change. On the stock's page,
"Review buy" is enabled for `full` and `budget`, with no warning panel, and opens the list.

**3. The statement.** One pure function, tested without React Native. The first that is true:

| Case | Words |
|---|---|
| The market closed while a stock was picked | "Market closed. Claim {symbol}." |
| Nothing can be sold, budget (`why` is `cover` or `budget`) | "No single sale covers {symbol}." |
| Nothing can be sold, tiers or categories (`why` is `room`) | "{symbol} fits none of your slots." |
| Sent back because the price moved | "Sell another to afford {symbol}." |
| Budget, the stock costs more than what is left | "Sell one to afford {symbol}." |
| Tiers or categories, no open slot it fits | "Sell one to make room for {symbol}." |
| Every slot held | "Slots full. Sell one to buy {symbol}." or, after the close, "... to claim {symbol}." |

The budget row must come from the price and the budget left, not from `eligibleSales`'s
`costs_more` note: that note is null when every slot is held. Line breaks fall between sentences
first, and no word is left alone on the last line (`lib/game/keepDots.ts`). These replace, on the
claim sheet too, `CLAIM_COPY.noDropCovers`, `CLAIM_COPY.noDropMakesRoom` and the composer's use of
`COPY.costsMoreThanBudget`. `CLAIM_COPY.dropWontCover`, the rare line at a picked drop after the
close, is not on this board and stays.

**4. The confirm step and Done.** Two rows, "Buy {symbol}" and "Sell {symbol}", with amounts;
then "Leftover cash" when the sale less the buy is a cent or more. "≈" on every figure that can
still move, none on Done. No "Remaining budget after" here. The button is "Sell {drop}, buy
{symbol}", and "Buying…" in flight. "Edit" goes back to the list with the pick kept. Done is
"Bought {symbol}" with the filled figures, read from BOTH rows of the reply with `readTradeFill`:
`trade` is the buy, `sale` is the sale. In Equal stakes the estimate is the sale's amount through
`fixedNotionalShares`.

**5. The request.** Add `{ action: 'swap', league_id, symbol, sell_symbol }` to
`lib/money/tradeBodies.ts`; it carries no price and no quantity, and the key test pins that. The
confirm sends it once through `useTradeSubmit`, which already stops a double tap and reloads the
ledger. Never a sale followed by a buy. Three gaps to close:

- `recordTradeOutcome.ts` keeps only `trade` on success. Keep `sale` as well. A swap reply with
  no usable `sale` still counts as done and shows the estimates, as `trade` does today.
- It also drops the `symbol` the server sends with `no_price`. Keep it: either of the two stocks
  can be the one with no price, and the line must name the right one.
- The development stand-ins in `recordTrade.ts` answer with a single trade. Give them a sale, so
  the Done step can be captured.

**6. Refusals.** Nothing is sold in any of these.

| Reason | What the manager sees |
|---|---|
| `over_budget` | Back on the list with fresh prices, "Sell another to afford {symbol}." Leave out the stock just refused even if the phone's own price says it covers |
| `no_eligible_slot` | Back on the list, rebuilt from a new preview, with the statement that is true now |
| `symbol_owned` | On the confirm step: "{owner} already owns {symbol}." and "Pick another stock". The owner's name needs the reloaded ledger |
| `claims_processing` | On the confirm step: "Claims are being processed. Try again in a minute." and "Try again" |
| `no_price` | On the confirm step: "We can't price {symbol} right now. Try again shortly." and "Try again", naming the stock the server named |
| `not_owned` | The existing "You don't hold {symbol} anymore.", naming the stock being SOLD, not the one being bought |
| `market_closed`, or the clock reaching the close | The claim sheet with the pick kept (below) |
| No answer from the network | The existing "We couldn't confirm the trade." line, with no retry: it may have gone through |

**7. `claims_processing`, for every trade.** This also fixes a plain buy and a plain sell, and it
takes two changes:

- `lib/money/refusals.ts`: add the case, with the words from `CLAIM_COPY.claimsProcessing` and
  `retryable: true`. `lib/claims/refusals.ts` already imports this file and the copy file imports
  nothing, so importing the copy makes no cycle.
- `lib/money/reviewMachine.ts:101`: `retryable` is true there only for `trade_conflict`. The
  button is drawn from `refusals.ts`, but the tap is allowed by the machine, so with the first
  change alone "Try again" would show and do nothing. **That is already so today** for `no_price`,
  `no_live_price` and `invalid_price` refused at the confirm. Take it from `refusalCopy`, so there
  is one answer. It is safe: the server writes nothing before any of these refusals. Keep
  "unconfirmed" without a retry.

Test the tap through the reducer with each reason, not only the words: today's presentation tests
pass `retryable` in by hand, which is why they miss this.

**8. The market closes while the sheet is open.** The list or the confirm step becomes the claim
sheet with the pick kept and "Market closed. Claim {symbol}."; with nothing picked, the claim
sheet's own statement. Nothing is sent until "Claim" is tapped, and what the pick can pay for is
asked again at the last close. If a swap is in flight at the close, wait for its answer first.
Where `offersClaim` says no (no next open known, season over), keep today's closed state.

**9. A holding with no live price** stays on the list, dimmed and not tappable, with "Selling
waits for a live price." in the company's place and "–" for its amount. Only on the live sheet:
after the close such a stock is still offered, and the server decides. Today this means a read
that came back with no price; once the longer hours ship, also a stock the quote marks as waiting.
A price still loading is not a missing price.

**10. Trade history.** `lib/money/tradeHistory.ts:46` leaves equal times in any order. Break the
tie so the buy is above the sale.

## Risks and edge cases

| Case | What happens |
|---|---|
| The price moves, Equal stakes | The share count changes with it. It cannot fail for money. |
| The price moves, budget | If the sale no longer covers the stock, nothing is sold. Reason: `over_budget`. |
| The price moves, price tiers | If the stock left the freed slot's range, nothing is sold. Reason: `no_eligible_slot`. |
| Someone buys the stock first | Nothing is sold. Reason: `symbol_owned`. |
| A double tap, or a retry after a lost answer | The second is refused as `not_owned`: the holding is already sold. It can never sell or buy twice. |
| Claims being processed just after the open | Refused as `claims_processing`, like any trade, for up to 10 minutes. Today every live trade then says "That trade didn't go through." The fix is step 7 of "The app". |
| The market closes while the sheet is open | Nothing is sold. The same sheet becomes the claim sheet with the pick kept and "Market closed. Claim {symbol}." at the top. Nothing is sent until the manager taps "Claim". What the pick can pay for is checked again under the claim's rules. Where a claim can't be made (no next open known, the season over, five claims already pending), the claim sheet's own rules apply: "Claim" is not offered, or is greyed. |
| An older build | Unchanged: it never sends `swap`. A new build against the old server gets a 400, so the server goes first. |
| The longer trading hours (not switched on) | Both stocks need a live price. If either is waiting, nothing is sold. Whichever of the two pieces ships second covers this. |

**Activity needs nothing new.** It already puts a manager's sale and buy in the same minute
on one card. **Trade history** lists them as two rows with the same time, and their order is
then arbitrary; a filled claim has this today. The fix is a tie-break that keeps the buy
above the sale. Whether history should show one joined row is a design choice, not assumed.

**Scoring needs nothing new.** The rows are the same two rows a filled claim writes, and the
money walk already handles a sale and its buy sharing one time
(`fixedNotionalFunding`, the note on claims).

## Done means

Server, automated:

- In each kind of league, a swap writes exactly two rows, and the buy names the sale only in
  Equal stakes.
- For each refusal in the table, the trades table is unchanged. Test the buy's refusal after
  the sale was already written in the transaction, not only before.
- A swap and a claim with the same pair, ledger and prices decide the same quantities, slot
  and funding (a parity test against `planLeague`).
- Two managers going for one stock: one gets it, the other keeps the holding.
- `anon` and `authenticated` cannot execute `record_swap`.
- Buy, sell and preview replies are unchanged.

App, automated:

- The statement function, every row of its table, with the two budget cases (slots full and not).
- Which holdings are offered, at live prices, in each kind of league, including a budget league
  that also has price or category slots.
- The swap body has exactly its four keys.
- Every refusal in step 6: where it lands, which stock it names, and that a tap on "Try again"
  leaves the refused state.
- Leftover cash: shown at one cent, absent at zero, below zero and in Equal stakes.
- The close at each moment: nothing picked, picked, on the confirm step, and in flight.
- A stock with no live price: no list for the one being bought, a dimmed row for one that is held.
- A plain buy, a plain sell and a claim with no sale needed look and act as before.

App, on a simulator: the board's frames at the default text size and the largest, light and dark.

By hand, Giorgio, on the next build with the market open: in League B, "+" on a free stock,
pick one to sell, confirm. Portfolio shows the new stock and not the old one; Activity shows
one card with both.

## Suggested workstreams

1. **Server:** the migration, `swap.ts`, the new action, the tests. Merged in #742.
2. **Screens:** approved ("yes to all", 2026-12-17).
3. **App:** can start now. Needs a new build. "The app" above is the brief. Step 7 stands alone
   and can go first as its own small PR.

Order of release, each step Giorgio's: the migration, then `record-trade`, then the build.

## Models

Server: Opus for the migration and its review (locks, grants, partial state); Sonnet for
`swap.ts` and the tests. App: Sonnet.

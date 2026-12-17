# Sell one and buy another in one go, while the market is open

Status: Draft (the rule is Giorgio's, 2026-12-17; on the screens he has picked rows with
circles, one alert row above them when the slots are full, and the confirm step, A, with a
leftover-cash line. The row's words in other cases, "Leftover cash" and the other states are
not approved yet)
Planner session: "Planner" (Fable 5.2), read against `main` `00f62838`.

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
  claim TEO." Other cases are being redrawn; build none of the earlier strings.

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

None for Giorgio about behaviour. The screens and any new words are the Design Lead's board.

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

- `stockSheetModel` disables the buy as `full` or `budget` today. With the market open and
  at least one holding that would make room, that becomes the choice of what to sell.
- `eligibleSales` and `dropsThatCover` are reused as they are. `ClaimComposer` is the
  pattern for the list, but it sends a claim; the live one sends the swap.
- After it goes through, the league's figures reload as after any trade.

## Risks and edge cases

| Case | What happens |
|---|---|
| The price moves, Equal stakes | The share count changes with it. It cannot fail for money. |
| The price moves, budget | If the sale no longer covers the stock, nothing is sold. Reason: `over_budget`. |
| The price moves, price tiers | If the stock left the freed slot's range, nothing is sold. Reason: `no_eligible_slot`. |
| Someone buys the stock first | Nothing is sold. Reason: `symbol_owned`. |
| A double tap, or a retry after a lost answer | The second is refused as `not_owned`: the holding is already sold. It can never sell or buy twice. |
| Claims being processed just after the open | Refused as `claims_processing`, like any trade, for up to 10 minutes. The words are approved and in the app: "Claims are being processed. Try again in a minute." (`CLAIM_COPY.claimsProcessing`; the 2026-10-08 plan). But `lib/money/refusals.ts` has no case for this reason, so a live trade says "That trade didn't go through." The app workstream adds the case, which also fixes a plain buy and a plain sell. |
| The market closes while the sheet is open | Nothing is sold. The same sheet becomes the claim sheet with the pick kept and the closed-market line above "Claim". Nothing is sent until the manager taps "Claim". What the pick can pay for is checked again under the claim's rules. Where a claim can't be made (no next open known, the season over, five claims already pending), the claim sheet's own rules apply: "Claim" is not offered, or is greyed. |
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

By hand, Giorgio, on the next build with the market open: in League B, "+" on a free stock,
pick one to sell, confirm. Portfolio shows the new stock and not the old one; Activity shows
one card with both.

## Suggested workstreams

1. **Server:** the migration, `swap.ts`, the new action, the tests. Merged in #742.
2. **Screens:** the Design Lead's board, then Giorgio's yes.
3. **App:** after 2. Needs a new build. Includes the missing `claims_processing` case in
   `lib/money/refusals.ts`.

Order of release, each step Giorgio's: the migration, then `record-trade`, then the build.

## Models

Server: Opus for the migration and its review (locks, grants, partial state); Sonnet for
`swap.ts` and the tests. App: Sonnet, once the board is approved.

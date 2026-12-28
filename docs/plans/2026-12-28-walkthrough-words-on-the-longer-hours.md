# The walkthrough's words on the longer hours (draft)

Status: the Planner's draft, 2026-12-28. **He picked B for Stocks page 2 the same day**
("B", on the Design Lead's board `#call-walk-words`; recorded in `docs/PRODUCT_RULES.md`,
Onboarding). The other eight lines are still his to keep, change or cut. B has to be in the
app build that goes out before the hours switch.

## Why

- On 2026-12-01 he approved the four walkthroughs as drawn ("I like the walkthrough. It
  looks good."). He approved how they look and did not go through the words one by one.
  Nine new lines were built from those boards and are still owed to him word for word
  (`docs/PRODUCT_RULES.md`, Onboarding, "New lines, on the boards he approved").
- On 2026-12-28 the Orchestrator told him he will see all of those words together when the
  cards about the open and the close are looked at for the longer hours.
- Three of the nine name the open or the close.

## The words today

From `apps/mobile/lib/game/walkthroughs.ts` on main (`NEW_LINES`). A league sees the pages
for its own format, so nobody sees all nine.

| Screen | Page | Who sees it | The line |
|---|---|---|---|
| Stocks | 1 | everyone | "While the market's open, tap + to buy." |
| Stocks | 2 | everyone | "After the close, + makes a claim. Claims fill at the next open, in waiver order." |
| Stocks | 3 | a budget league | "Not enough budget? Drop a stock to free its cash." |
| Stocks | 3 | a slots league | "No free slot it fits? Drop a stock from one it fits." |
| Stocks | 3 | an Equal stakes league | "Every slot full? Drop a stock. Its whole sale goes into the new one." |
| Stocks | 4 | a league with category slots, under its format line | "Some slots also take only one category." |
| Portfolio | 1 | a budget league | "A sale puts its cash back in your budget." |
| Portfolio | 1 | a slots league | "A sale frees its slot for another stock in that range." |
| Portfolio | 2 | everyone | "Sell any time the market's open." |

Already his, word for word, and not asked again: the format lines on Stocks page 4 and in
the draft room, the out-of-time line, the Equal stakes sale line on Portfolio page 1, and
both Matchup pages. Matchup's first page already takes the week's times from the server
("Your week runs Sun 6:00 PM to Fri 5:00 PM PT.", his A of 2026-12-05).

## What the longer hours do to the three lines

None of the three names a clock time, and none becomes false. In the app "the market" is
the hours the app trades in, whatever they are. That was the Planner's ruling of
2026-12-02 (they stand as written), and it matches how he speaks of it: "for 23 hours of
the day, the market's open" (2026-12-18).

| Line | Today's hours | The longer hours |
|---|---|---|
| "While the market's open, tap + to buy." | 6:30 AM to 1:00 PM PT | Sun 6:00 PM to Fri 5:00 PM PT, less one hour each evening. True as written |
| "Sell any time the market's open." | the same | the same. True as written |
| "After the close, + makes a claim. Claims fill at the next open, in waiver order." | The close is 1:00 PM PT; claims fill the next morning | The market is closed for one hour on a weeknight (5:00 to 6:00 PM PT) and from Friday 5:00 PM to Sunday 6:00 PM PT. True, but "After the close" reads as the stock market's afternoon close, when + still buys for four more hours |

So one line reads wrong, and it is the middle one. A new manager who knows the stock
market closes at 1:00 PM Pacific would expect + to make a claim in the afternoon.

One build serves both sets of hours (his A of 2026-12-07: the longer hours can be turned
on with no further app build). So the words must be right before the switch and after it.

## The draft

**A, as they are.** All three lines stay.

**B, one line changed (the Planner's recommendation).** Stocks page 2 becomes:

> "While the market's closed, + makes a claim. Claims fill when it opens, in waiver order."

- It mirrors page 1 ("While the market's open, tap + to buy."), so the two pages read as a
  pair: open, + buys; closed, + makes a claim.
- It is right on both sets of hours, for the one-hour break and for the weekend alike.
- It uses only words the app already has: "Market's closed. Opens ..." is on the stock's
  sheet today.
- "Claims fill when it opens" is his own rule ("Claims are processed when the market opens,
  at the live price", 2026-12-09). A claim on a stock with no price yet at the opening
  waits and fills the minute one appears (his "yes that's the rule", the same day). The
  claim's own row says when, so the walkthrough does not.

Not drafted: a line that names the hours ("open Sun 6:00 PM to Fri 5:00 PM PT, closed 5:00
to 6:00 PM each evening"). It would be a new sentence on a page that has one, it is wrong
on a holiday or a half day, and Matchup's first page already gives the week's times.

The other two lines, and the six that do not name the open or the close, are drafted as
they are.

## For the Design Lead

One board, drawn on the longer hours, whole phones at his text size:

1. Stocks page 2, A beside B. The same state, the same picture, only the line differs.
2. Under it, every other Stocks and Portfolio card that carries one of the nine lines, one
   phone per line, with the line repeated word for word beside the phone so each can be
   read without squinting at the mock.
3. Checks: no picture carries a typed clock time (the claim picture's fill time comes from
   the app, ruled 2026-12-05, and on the longer hours it reads as that evening's opening);
   the first Stocks popup does not run long (his note of 2026-12-01); no line ends on a
   lone last word at XXXL and AX5; B's line breaks between its sentences.

What he is asked, in this order, one at a time:

1. Stocks page 2: A or B.
2. The other eight lines: keep them all, or name the ones to change or cut.

## For the build, once he has answered

- If B: one string, `NEW_LINES.claim` in `apps/mobile/lib/game/walkthroughs.ts`, and the
  tests that pin it. The comment above `NEW_LINES` names the 2026-12-02 ruling and is
  updated with it. No server change, no picture change.
- If A: nothing to build.
- Either way the answer is written into `docs/PRODUCT_RULES.md` the same day, and the nine
  lines stop being marked as owed.

## Not in this

- Matchup's and the draft room's walkthroughs: every line there is already his.
- "Waiting on 3 managers" and the bought-out notification: not built.
- The two "Last trade" forms for an earlier day (the Design Lead's ruling of 2026-12-09):
  still not shown to him; they can ride on the same board if the Orchestrator wants one
  list.

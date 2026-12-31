# The simulator's rubric

The list of things that must always be true while the league simulator plays
([`../plans/2026-12-21-league-simulator-and-rubric.md`](../plans/2026-12-21-league-simulator-and-rubric.md)).
Written by the Planner, 2026-12-21. A report names a rule by its id.

**How to read it.** Each rule is one sentence, then where it comes from. "Rules" means
[`../PRODUCT_RULES.md`](../PRODUCT_RULES.md), cited by section and by the rule's own bold
opening words, which do not move when lines do. "Repo notes" means the lessons in
`CLAUDE.md`. A rule marked *consistency* needs no ruling: it says two records of the same
fact agree.

**Who changes it.** The Planner. A worker who finds a rule that cannot be checked, a rule
the app breaks on purpose, or a gap, reports it and does not edit this file. A rule is
never loosened to make a run pass.

**Bots here stand in for real people.** No rule below is written around a bot (Rules,
League lifecycle, "League size").

## Draft

| Id | Rule | From |
|---|---|---|
| D1 | A draft whose league has at least 4 managers starts by itself at its set time. A league that is not ready when its room would open, an hour before, is postponed then: everyone is told and it does not start. | Rules, Draft, "The draft starts by itself", "When a draft can't start"; League lifecycle, "League size" |
| D2 | Every draft that starts finishes with every slot of every manager filled. A missed turn is auto-picked. | Rules, Draft, "A draft pick CAN NEVER be unused." |
| D3 | Once a manager's clock has run out (2 seconds' grace), their own pick is refused and the auto-pick takes the turn. | Rules, Draft, "No late picks" |
| D4 | An auto-pick obeys every league rule a manual pick does. | Rules, Draft, "The auto-pick always stays within the league's rules" |
| D5 | In a budget league no pick costs more than the budget left, and a draft is never stuck. | Rules, Draft, "Draft budget: no cushion, never stuck" |
| D6 | Picks are made in the order the league's draft-order mode sets, reversing each round. | Rules, Draft, "Draft order", "The order reverses each round" |
| D7 | An auto-pick takes the first stock in the manager's queue that is legal. With none, it takes the legal stock with the largest market cap. | Rules, Draft, "Auto-pick picks a good stock" |
| D8 | When a turn's clock runs out, the auto-pick is made within 4 seconds. A turn that waited on a price outage is filled within 20 seconds of prices coming back. A turn with no stock that fits waits. | Rules, Draft, "The auto-pick is instant" |
| D9 | A manager's own pick is never refused for having no price at a moment when the app can price that stock for an auto-pick. | Rules, Draft, "A manager's own pick is priced wherever the auto-pick can price it" |
| D10 | Every draft pick, a manager's own or an auto-pick, is made at the stock's price at that moment under the hours in force, never at an older price standing in for it. | Price spec, section 5, last bullet; Rules, Draft, "A manager's own pick is priced wherever the auto-pick can price it" |

## Owning and trading

| Id | Rule | From |
|---|---|---|
| O1 | A stock has at most one owner in a league, at every moment. | Rules, Trading: "a stock has one owner per league" |
| O2 | A manager can sell only a stock they hold, and a sell is the whole position. | Rules, Trading, "You can only sell what you own"; "Trades are whole positions" |
| O3 | A buy follows the league's stake rule: Equal stakes spends exactly the sold slot's proceeds; a budget league buys one share and never goes over budget; a price-tier buy fits a free slot by its price. | Rules, Trading, "Per-slot (fixed_notional) leagues", "Budget-cap and price-tier leagues", "Price-tier trades" |
| O4 | No buy or sell goes through without a current price. When the missing price is what stops it, the refusal says the stock has no live price; when another rule stops it first, the refusal is that rule's. | Rules, Scoring, "There is always a price for a stock"; Trading, "a stock without a price says it can't be traded right now" |
| O5 | A buy or sell a manager makes fills at the price world's price for that stock at the moment of the write. A claim's trades are C8's. | Price spec, section 5 |
| O6 | A buy or sell goes through only inside the trading hours in force; outside them it is refused. | Rules, Trading, "The app follows the market's hours"; "Trading window" |
| O7 | Each manager's holdings equal their draft picks plus buys minus sells. | *consistency* |
| O8 | A roster never holds more stocks than the league's slots. | *consistency* with the league's settings |

## Claims

| Id | Rule | From |
|---|---|---|
| C1 | A claim can be placed only while the market is closed. | Rules, Trading, "The waiver wire: daily claims" |
| C2 | A day's claims run when its trading window opens under the hours in force. A claim that waits is tried again every minute while that window is open, and ends in the first run in which the rules let it. No claim is settled while the market is closed. | Rules, Trading, "The waiver wire: daily claims"; "A claim whose stock has no real price at the opening waits, and fills the minute one appears"; price spec, section 6 |
| C3 | A manager cannot learn who else has claimed a stock, or how many have. | Rules, Trading, "Claims are blind", with the one exception recorded on 2026-11-23 |
| C4 | When two managers claim one stock, the one earlier in the claim order gets it. The order starts as reverse draft order, a winner goes to the back, and after each scored week it resets to reverse standings. | Rules, Trading, "The waiver wire: daily claims" |
| C5 | When a claim loses, the stock that would have paid for it is not sold. | Rules, Trading, "The waiver wire: daily claims" |
| C6 | No claim goes missing. Each one is won, lost, failed, void, cancelled, or still waiting, and it ends that way only when the rules give that ending for what was true when the run reached it. | Rules, Trading, the claim rulings of 2026-11-23 and 2026-12-18 |
| C7 | A manager has at most five claims waiting. | Rules, Trading: "Several claims are built (five at most)" |
| C8 | A claim that fills in the opening run on the regular hours fills at each stock's opening price that day, whichever minute the run writes it. Every other fill, in the evening opening run or for a claim that waited, is at each stock's price in the run that fills it, the buy and the sale from the same run: a live quote outside the regular session, and inside it a price from that day's regular session. Never a price from before that session, and never a last trade at night. | Rules, Trading, "Claims are processed when the market opens, at the live price"; "A claim whose stock has no real price at the opening waits, and fills the minute one appears" |
| C9 | While a claim waits for a price, its stock's or its sale's, nobody in its league can buy the stock it claims. While a claim waits for any reason, its manager cannot sell the stock that pays for it. A claim that waits only behind its own manager's earlier claim blocks no buy. | The claims plan (`plans/2026-12-18-claims-wait-at-regular-open-plan.md`), section 4; Rules, Trading, "Go to build claims" |
| C10 | While a manager's earlier claim waits, no later claim of theirs costs it its fill. The later one runs when it leaves the manager's holdings, slots, cash and unspent proceeds no worse for the claims that wait, or when there is clearly room for every one of them as well. Otherwise it waits, and it is not failed. | Rules, Trading, "A manager's first choice comes first"; "Go to build claims"; the claims plan, section 2.4 |
| C11 | The Claims report lists every claim that was won, once, under the New York date of the moment it filled, and lists no other claim. A date is offered only if a claim filled on it. | Rules, Trading, "What went through is shown on two screens, as ESPN does (A)" and "The Claims report lists each claim under the Eastern date it filled" |
| C12 | What the Claims report shows for a claim, the stock and shares it bought and their price, and the same for a stock it sold, is what that claim's own trades record. | *consistency* |
| C13 | The Claims report lists a date's claims in the order they were served: within one run the order the run filled them, and an earlier run before a later one. | Rules, Trading, "What went through is shown on two screens, as ESPN does (A)": "in the order they were served" |

## Weeks and scores

| Id | Rule | From |
|---|---|---|
| W1 | Every matchup is scored exactly once. | Repo notes, the all-or-nothing family |
| W2 | Every manager is scored on their whole portfolio, never on part of it. | Repo notes, the all-or-nothing family, cases 1 to 4 |
| W3 | A week's closing prices are saved by the first week-end run that can read them, and the week is scored at the first scoring run after that. Never a week late. | Price spec, section 7 |
| W4 | Each manager's weekly dollar gain, as stored in cents, is the simulator's own separate calculation rounded to the cent: the two differ by no more than half a cent. | Rules, Scoring, "Dollars decide." |
| W5 | A stock bought mid-week counts once in that week's score. | Repo notes, "Overloaded NULLs are type tags" |
| W6 | The matchup's winner is the manager with the larger dollar gain, compared in cents as a manager sees them. Level on dollars, the higher percent gain wins, compared at the two decimals the app prints. Level on both, a regular-season week is a tie and a playoff week goes to the higher seed. A manager who never had a stock in the league loses to one who has. A manager holding only cash is scored at $0.00 like any other. | Rules, Scoring, "Dollars decide.", "Level means level as shown", "A manager holding only cash is scored at $0.00, and can win"; "A finished week that dollars did not decide says who won and why" |
| W7 | Standings add up: each manager's wins, losses and ties equal their scored matchups, and a bye is no result. | Rules, Scoring, "Regular-season byes = no result" |
| W8 | The standings order equals the ranking rule worked out separately. | Rules, Scoring, "Ranking" |
| W9 | Season gain is the regular season's total and does not change in the playoffs. | Rules, Scoring, "Season gain" |
| W10 | Each manager's weekly percent gain is their dollar gain divided by the money put into that week's stocks, times 100. The stored figure and the simulator's own separate calculation differ by no more than half of one hundredth of a point. A manager who never had a stock in the league has no stored percent. | Rules, Scoring, "A week's percent gain is the dollar gain over the money put into that week's stocks" |

## Season

| Id | Rule | From |
|---|---|---|
| S1 | The playoffs are seeded from the final standings, with the number of teams the commissioner set. | Rules, Scoring, "Ranking"; League lifecycle, "Playoffs" |
| S2 | Every season ends: a champion and a runner-up are recorded, and they are the final's winner and loser. | Repo notes, success signals, case 5 |
| S3 | The finished season's order puts the champion first, the final's loser second, and the better-seeded semifinal loser third. | Rules, Scoring, "Once the season is over, medals follow the playoffs" |
| S4 | A manager cannot leave between the hour before the draft and the season's end; a commissioner cannot leave at all without handing over. | Rules, League lifecycle, "Leaving a league"; "The commissioner" |
| S5 | Only the commissioner can renew a finished league, and the finished season's results do not change when they do. | Rules, League lifecycle, "Run it back" |

## Jobs

| Id | Rule | From |
|---|---|---|
| J1 | Every job run ends with an ending status. None is left at `running`. | Repo notes, success signals, case 6 |
| J2 | A job that had work to do and left any of it undone is never recorded as a success. It ends as a failure, or as a retry that then runs. Work that is waiting, for a reason the rules name, is not undone. | Repo notes, success signals, cases 4 and 7; the all-or-nothing family |
| J3 | Nothing is refused forever: once its cause is gone, a refusal clears within two firings of the job. | Repo notes, the all-or-nothing family |
| J4 | After a fault ends, the league reaches the same scores, standings and champion as the same season with no fault. | Repo notes, the all-or-nothing family |
| J5 | No handler answers with a server error unless a fault was injected for it. | *consistency* |
| J6 | No scheduled job's own SQL fails unless a fault was injected for it. | *consistency*, J5's rule for a job's SQL |

## Who can do what

| Id | Rule | From |
|---|---|---|
| P1 | A manager cannot change another manager's picks, trades, claims or settings. | Rules, Direction, "Lock everything down; nothing scrapable" |
| P2 | Someone who is not in a league cannot read that league's data. | Rules, Direction, "Lock everything down; nothing scrapable" |
| P3 | Someone signed out can read nothing but what the invite preview shows. | Rules, Direction, "Lock everything down; nothing scrapable" |
| P4 | A commissioner-only action is refused for everyone else. | Rules, League lifecycle, "The commissioner" |

## Notes on single rules

- **W3, a scoring run that comes before the closing prices** (2026-12-24). Raised by the
  Test Lead. The first text said "at the first scoring run after it ends". On the longer
  hours a week that ends on a half day (5:00 PM Eastern; the next is Friday 2027-11-26)
  meets a scoring run at 5:00 PM, before any closing price is saved. The app skips the
  week there, saves the closing prices at 7:25 PM and scores at 7:45 PM. That is right,
  and the rule now says so. "Can read them": under the regular hours, any week-end run
  after the close; under any other schedule, a week-end run 20 minutes or more after the
  close, because the closing trades are read from history that late (price spec, section
  7). A scoring run that comes earlier must skip the week and write no score; it does not
  break W3. W3 fails when a week-end run that could read the prices does not save them,
  when a scoring run after they are saved leaves the week unscored, or when the week is
  scored a week late. No ruling says how soon after the close a week must be scored, and
  no screen promises a time. On the regular hours a half-day Friday already closes at 1:00
  PM Eastern and is scored at 4:15 PM. The Planner's reading; his to overrule.
- **W3, a week that waited for its opening prices** (2026-12-30). Raised by the Test
  Lead. A game with a manager whose opening prices are not saved is not scored; it waits
  (Rules, Trading, "A game is never scored from the draft price; it waits"). "Never a
  week late" holds for that game too. When the supplier could be read again before the
  week's last repair try and the game is still scored with the next week, W3 fails: the
  wait is the app's job times, not the supplier. Seen before the mid-week repair run, on
  both sets of hours, after a supplier that hangs from the week's opening to Tuesday's
  last retry: opening prices saved on Sunday evening, the games scored the next Friday.
  Since the mid-week repair run (15:05Z on Wednesday, Thursday and Friday) such a game
  is scored on time, so a late one is a failure and none is listed as known. Not a W3
  failure: a week whose opening prices the supplier could not give before the week's
  last repair try, on Friday morning (about 15:20Z; nothing asks for opening prices
  between then and that Friday's week-end run). The Planner's reading; his to overrule.
- **W4, why half a cent** (2026-12-21). The app stores a week's gain in cents. Measured on
  eight seasons, the largest gap between the stored figure and the unrounded separate
  calculation was $0.0046, and zero once that calculation was rounded to cents. So the
  rule is exact: the stored figure must be a correct rounding of the true one. Half a cent
  allows a figure that sits on the boundary to round either way and nothing more. A gap
  above half a cent is a finding, including one caused by rounding each stock before
  adding them up.
- **J2 and J5, a week-start run that is only waiting** (2026-12-21). Under a schedule
  other than `regular`, a stock with no trade yet has no week-start price until the
  deadline (price spec, section 7). A run that writes nothing because every unwritten
  manager is waiting had no work it could do, so J2 does not ask for a failure. J5 holds
  in full: that run must not answer with a server error. A run with a failed read is not
  waiting, and J2 applies to it as written.
- **J6, why it is a rule of its own** (2026-12-22). Raised by the Test Lead. In the
  simulator, the job that clears old job-run history failed on every firing of a season,
  and every season still passed. J1 was met, because `failed` is an ending status. J2 was
  met, because the failure was recorded. J5 did not apply, because that job is SQL with
  no handler. That time the cause was the simulator's own job table missing a column, not
  the app. The rule covers every job the schedule runs: a job that is only SQL, and the
  SQL that sends a request to a handler. What the handler then answers is J5's.
- **O5 and C8, a claim's fill price** (2026-12-22). Raised by the Test Lead. O5 was
  written for a trade a manager makes, where the price is the one at the moment of the
  write. A claim differs on purpose: the run can write a claim's trades a minute or more
  after the opening, and they still fill at the opening's price (the header of
  `supabase/functions/claims-run/open-price.ts`). Read literally, O5 would fail a correct
  claim. So O5 now names a manager's own trade and C8 holds a claim. Both sides of a claim
  are priced from the same reading. Ruled and not built yet: a claimed stock with no price
  at the opening keeps waiting and fills when one appears (2026-12-09, 2026-12-18). The
  app today ends that claim as `no_price` after three minutes, which C8 does not excuse.
- **C2, C8, C9, C10 and O4, claims that wait** (2026-12-25). Raised by the Test Lead for
  the claims build, approved to build that day ("yes start building claims"). Written
  against the claims plan, revision 10. They land with the pull request that makes claims
  wait, in one change with the checks, and not before it.
  - **C2.** The first text said "and not at any other time", which a waiting claim breaks
    on purpose: it is settled at whatever minute its price appears. "The first run in
    which the rules let it" means the first run in which its prices were read and no rule
    of C9 or C10 holds it. A stock the run could not read under the plan's request caps
    has not been let yet; five minutes unread is J2's business, not C2's. At the close a
    waiting claim is carried to the next opening. That is a move, not a settling.
  - **C8.** The first text fitted only the 9:30 opening. On the longer hours the evening
    opening run fills at the live quote of the minute it runs, so a run that starts late
    does not fill "at the open". A claim that waited fills at the price of the minute it
    fills, never at the opening price rebuilt afterwards. In the regular session that
    price is, in order: the stock's own trade that day on the exchange the app reads
    live; a tight live quote there; and last the close of the newest minute on all
    exchanges, read 16 minutes late. Not a single last trade from that data, which can
    be a specially priced print. A stock that trades only in odd lots has no such minute
    and waits.
  - **C9.** New. Without it a live buy of a busy stock, made while a claim on it waits
    for its sale's price, breaks no rule: the stock has a live price. The refusal that
    buyer gets must name no claim and no manager (C3): it is `no_price` on the regular
    hours and `no_live_price` in the added hours, the answers a stock with no price gets
    there. The block answers last. A buy that another rule refuses gets that rule's
    answer, the same one it gets when nobody has claimed the stock; otherwise a refusal
    would tell a manager the stock is claimed. The third sentence is a reading told to
    Giorgio on 2026-12-25 and not answered: a backup is not reserved. A claim that no
    price could save does not block; it ends failed in the run that reaches it (C6),
    unless an earlier claim of that manager waits. The kinds: its stock has a price
    and fits none of its manager's slots even with the sale made (`no_eligible_slot`);
    its stock has no price yet and its category fits none of the manager's free slots,
    counting the one the sale frees (the same answer);
    it sells nothing and the manager's roster is already full (`roster_full`); it sells
    nothing and, in an Equal stakes league, the manager has no unspent proceeds and no
    never-filled slot (`no_proceeds`).
  - **C10.** New. The first sentence is the rule and can be judged from results alone: at
    whatever prices the earlier claims later fill, each one that would have filled
    without the later claim still fills with it, or a claim earlier still in that
    manager's order fills where it did not before. In a budget league that is judged for
    prices up to twice each waiting stock's saved price, the plan's stated limit. The
    second sentence is how the app decides, in two steps (the plan's section 2.4). Step
    2: a later swap runs when its stock goes where the sold one was and, in a budget
    league, costs no more than its sale brings in. Step 3, the Orchestrator's addition:
    any other later claim runs when there is clearly room, which means a free place and
    an any-price slot for each earlier claim, the same Equal stakes money for each, and in
    a budget league cash for twice their saved prices. A slot with a price range is never
    "clearly", and two claims on the same sale never both run. It waits where we cannot
    tell ("If we can't tell, it waits"). Running when there is room matters as much as
    waiting when there is not: a later claim held back for no reason is a failure of C2.
    A later claim the buy would refuse at that moment waits too, where C6 alone would let
    it end as failed: the earlier claim's sale may free what it needs. Once no earlier
    claim of that manager waits, C6 judges it as before.
  - **O4.** A stock with no live price can be refused for another reason that comes
    first, and then the refusal is that reason's. Two cases exist. During the league's
    hold after an opening every trade in the league is refused as `claims_processing`,
    for at most ten minutes (the exception of 2026-11-23). And a manager who tries to
    sell the stock that pays for their own waiting claim is refused as `claim_locked`,
    the reason a cancel of that claim gets: the lock stops that sale, not the price.
    `claims_processing` there would be a failure once the hold is off, because its words
    say "Try again in a minute" and the lock can last a day. While the hold is on, the
    hold answers first. So the simulator's
    known failure `hold-reason` ends because the rule was wrong, not because the app
    changed, and a report says so.
  - **C3 with these.** Why a claim waits is never readable by its manager: "it waits
    behind someone ahead of you" says that someone else claimed the stock. The plan keeps
    that reason out of every read a manager's session can make (its section 3). What no
    rule can hide: a manager whose only claim sells nothing, on a stock that visibly
    trades, and which stays pending, can work it out. A preview of a stock that a waiting
    claim blocks answers exactly as it does when nobody has claimed it: a preview is
    free, so a block shown there would tell anyone who asked.
- **C6, the endings** (2026-12-22). Raised by the Test Lead. The first text named four
  endings and the app has six. `failed` is a claim the buy itself would refuse when its
  turn came, since the run decides each claim with the buy's own code. That covers: over
  budget; no slot takes the stock; the roster is full, as when an earlier claim of the
  same manager took the last free place; the stock to sell is no longer held; no sale is
  left to pay for the buy; the stock has an owner or has left the league's list; the
  league is not in a season. `void` is a claim whose sale had already paid for an earlier
  claim of the same manager that filled (ruled 2026-11-23). Both are allowed only when the
  facts of that run call for them: the check works the run out on its own and compares.
  `failed` for no price, or for a price of zero or less, is never allowed, because that
  claim keeps waiting (see the C8 note).
  - **A run that did not happen** (2026-12-26; this replaces "is not ruled", which was out
    of date). A claim whose day passed because our own run did not happen moves to the
    next opening by itself, as an ordinary claim there (the claims plan, sections 9 and
    10; the plan approved 2026-11-23, live since 2026-12-09). No path writes `missed_run`.
    So when no call reaches the claims function for a whole window, every claim that was
    due is still pending at the next opening, with its next trading day. One that ended,
    for any reason, or is gone, fails C6. When a call arrives late inside the window, the
    claims run then: on the regular hours at the opening's price however late, on the
    longer hours at the price of the minute the run fills them (C8). The late-run check
    is such a call (2026-12-28, seen by the Test Lead): 15 minutes after the opening it
    writes the league's late row and calls the claims function itself, so stopping the
    claims job alone gives a late run, not a carried claim. In that play a claim that
    could fill at that minute and was carried instead fails C6.
  - **A claim that waits while the claims job is stopped** (2026-12-28; seen by the Test
    Lead, and in the claims-wait plan, section 6, "the stale arm"). The check also calls
    the claims function every 5 minutes while claims wait and nobody has tried them. So
    with the claims job stopped a waiting claim is still tried, every 5 minutes and not
    every minute, and fills on its own day at the first call that finds a price, at that
    minute's price (C8). C2's "every minute" is judged only while the claims job runs.
    With it stopped: a call that found a price and did not fill the claim fails C2; so
    does a claim carried at the close when some call that day found a price for it; a
    fill up to about 5 minutes after the price first shows does not. A claim with no
    price at any call is carried at the window's close as on any day.
- **C11 and C12, the Claims report** (2026-12-30). Raised by the Test Lead once the
  server change was on main (pull request 818,
  `supabase/migrations/20270104000000_claims_report_fill_day.sql`). Owed since the
  23-hour scope plan (its section 6, point 5).
  - **The date.** The New York calendar date of the moment the run wrote the fill (the
    claim's `resolved_at`), not the claim's trading day. On the regular hours the two
    are always the same date. On the longer hours Monday's window opens Sunday at 9:00
    PM Eastern: a claim that fills Sunday evening is under Sunday, one that waits and
    fills Monday morning is under Monday, and one that fills just after midnight is
    under the new date. From his pick of 2026-12-05 ("under the day it happened") and
    the 2026-12-07 reading on Eastern time.
  - **"No other claim".** A claim that lost, failed, was void or cancelled, or still
    waits is in no date's report, its owner's included (Rules, the same entry, "What
    appears on neither screen"). A date on which nothing filled is not in the list of
    dates: listing it would tell the league that someone claimed and lost.
  - **One date can hold two runs.** On the longer hours a Monday can hold Monday
    morning's late fills and Monday evening's run. Both belong under Monday, and two
    managers can each be first in priority there. Each is true for its own run, so C11
    does not fail it.
  - **C12** judges the server's reply row by row: a won claim's bought line is its buy
    trade's stock, shares and price, and its sold line, when the claim named a sale, is
    its sell trade's. A missing line or a different figure fails it. How the app groups
    the rows into one card per manager is the screen's and is not judged here.
  - **Not in these two.** Who may read the report is P2's. Someone outside the league,
    and a manager who left it or whose account is deleted, gets no rows from either
    report read (the Planner's ruling, stocks plan point 12, in the header of
    `20261212500000_claims_order_fixes.sql`: an active seat). P2's check should try
    both reads. C4 judges who wins.
- **C13, the order of the Claims report** (2026-12-30). Raised by the Test Lead, who
  read the code and found the order can be judged without reading the report's own
  numbers. As built, it is judged against the simulator's record of the order in which
  the run saved each win. So C13 asks whether the report tells the truth about what the
  run did, and C4 stays the rule for whether the run served the right manager.
  - **What is judged.** The order of the rows the server returns for a date. Within one
    run a claim served earlier comes before one served later, and the count goes on
    through the later passes of that run, so a claim that waited and filled at 9:50
    comes after every claim that filled at 9:30. When a date holds two runs (the longer
    hours: Monday morning's late fills and Monday evening's run) the run that was due
    earlier comes first. A claim still waiting at its window's close is carried to the
    next opening and takes that run's day (the move changes only the day it is due), so
    the order of the rows is also the order in which the claims filled.
  - **A manager with two fills.** The second fill is served after the first, from the
    back of the order (C4), so its row comes later. Since his pick of 2026-12-30 (B,
    "One card per claim, as ESPN draws it") the screen draws each row as its own card,
    so the manager has two cards. Not built yet: until it is, the app joins both on the
    manager's first card. Either way the grouping is the screen's and is not judged
    here.
  - **The number beside a manager needs no rule of its own.** Settled 2026-12-30: he
    asked that the report follow ESPN's, whose number counts the day's filled claims in
    the order served, and picked one card per claim. So "Priority: 1st" (2nd, 3rd...)
    is the card's place in the date's list, which the app works out from the order of
    the rows. C13 judges that order, so nothing further is read from the server. The
    reply still carries `position`, the manager's place in the claim order at the
    moment of the fill (`claims-run/plan.ts`, `placeOf` at the win); once the app
    change is built no screen shows it, and no rule judges it.
- **W6 and W10, a manager in cash and the percent** (2026-12-23). Raised by the Test
  Lead. Two things decided games and no rule wrote them down. First, the rules said a
  manager with no stocks loses, and did not say whether a manager who sold everything is
  one. They are not: cash gained $0.00 and is compared on dollars, so it beats a loss.
  "No stocks" is a manager who never had one. Second, the percent that breaks a tie on
  dollars had no written definition, and its check sat under W2. It is W10 now, with the
  definition in the rules. Both are the Planner's readings of the app as built, not
  rulings, and the rules say so.
- **W7 to W9, while a planted outage stops the standings being saved** (2026-12-24).
  Raised by the Test Lead. A week can be scored while the standings write is refused, and
  the standings are then behind the scored games until the next run. After a run whose
  standings requests the simulator broke, each manager's row must be right, or exactly as
  it was before that run. A row that is neither fails W7 or W9. While any row is behind,
  W8's order is "not judged", and the report says so with the week. The next run that was
  not broken must leave every row right. J2 checks the outage was reported and J3 that it
  was repaired. Two things are still judged while a row is behind, because they read the
  standings and cannot be undone: no playoffs start, and no season completes. Either one
  fails W8. None of this applies to a season with no planted standings outage.
- **D1, D2 and D6 to D8, the draft** (2026-12-23). Raised by the Test Lead before it built
  the draft checks. D1 has two halves: a ready league starts at its time, and one that is
  not ready at the room-open gate is postponed there, with everyone told. A block that
  first appears after the room has opened is not ruled, and a report says it was not
  judged. D2 fails when a turn stays open while a stock fits and prices can be read. A
  turn with no stock that fits, or with prices out, is a wait the rules name. D6 checks
  the order running back each round. D7 and D8 are new, because D4 asked only that an
  auto-pick is legal and the rules also say which stock it takes and how fast. D8's
  figure is the Planner's reading of "instant" as built: the sweep fires every 2 seconds
  and a pick takes a moment, so two firings, written as 4 seconds so that a slower sweep
  fails. After an outage the app retries every 10 seconds, so two retries, 20 seconds. A
  room that is open asks at zero.
- **D5 and D7, what a budget pick must leave** (2026-12-23). Raised by the Test Lead. The
  app keeps back more than the cheapest stocks on the board would cost: it assumes the
  other managers take the cheapest first. That is the rule (Rules, Draft, "Which prices"),
  because the other reading can leave a pick unused. "Legal" in D4, D5 and D7 uses it.
- **D7, how far it looks** (2026-12-23). "The largest that fits" is judged among stocks
  whose saved price is within 10% of fitting, which the app prices live. A stock further
  out is looked for only when nothing nearer fits, so that a turn never stalls. A larger
  company missed that way is not a D7 failure. Skipping the largest companies for
  minutes after a price outage is one: the rule has no exception for our own throttle.
- **D7, a queued stock whose price did not answer** (2026-12-30). Raised by the Test
  Lead. A stock whose price did not answer during an auto-pick's search does not count
  as the first legal stock: the search goes on to the next stock in the queue and does
  not ask the first again (Rules, Draft, "A queued stock whose price did not answer is
  passed over"). So when the supplier hangs and comes back while the search is on its
  second stock, picking the second is no D7 failure. The same holds with no queue for
  the largest company. A stock whose price did answer and that is legal must still be
  taken first, and a stock passed over because of an earlier search's failure, minutes
  later, is still the throttle the note above rules out.
- **D9, one price for both kinds of pick** (2026-12-23). Raised by the Orchestrator from
  the fix for D7 after an outage. When the supplier refuses one-stock price requests and
  still answers the many-stock one, the auto-pick was priced and a manager's own pick was
  refused. D9 holds the two together. It does not cover a pick refused as late: in that
  case the slow price can arrive after the clock, and the refusal is D3's. A stock the
  supplier gives no price for at all is refused for both kinds of pick, and is no failure.
- **D10, the price a pick is made at** (2026-12-25). Raised by the Test Lead. D4 asks
  that an auto-pick is legal at its price and D9 that an own pick is not refused, and
  neither says which price. Seen in a throwaway copy with the fix of #793 taken out of
  the own-pick path: on a Sunday morning under the longer hours, with every request for
  the stock refused, a manager's own pick was made at the regular session's price, and no
  draft rule failed. D10 is that rule, for both kinds of pick, judged alike.
  - The price at that moment. In the regular hours, or while the regular hours are the
    schedule in force: the price the draft has always used. Outside them with the longer
    hours in force: the price a trade would be judged on (section 4 of the price spec),
    and a stock with no live price at its last trade, because a draft does not wait for a
    live price. There the regular session's price and the saved catalog price never stand
    in. Prices are compared to the cent.
  - When the supplier gives no price, no pick is made at an older one. A manager's own
    pick is refused, which is no D9 failure, and an auto-pick waits, which is D8's.
  - Not judged: a pick made while the app could not read which hours are in force. It
    then prices from the regular feed so that the draft does not stop (D2), and a report
    says the pick was not judged.
  - The Planner's reading, as the bullet it comes from is. D4 keeps "legal at its price".
- **O6 and C1, when the market is shut on the longer hours** (2026-12-26). Raised by the
  Orchestrator for the season on the 23-hour day. Trading day D's window runs from 9:00 PM
  Eastern the evening before to 8:00 PM on D (the switch spec, section 1). So trading is
  open from Sunday 9:00 PM to Friday 8:00 PM and shut in between from 8:00 to 9:00 PM. A
  holiday has no window: the market is shut from 8:00 PM the evening before it to 9:00 PM
  on it. A half day's window ends at 5:00 PM, a figure in the schedule's own row and not
  measured. The close is not part of the window: a trade at 8:00:00 PM is refused.
  - O6 fails when a trade goes through in a shut stretch, and when one inside the window
    is refused for the hours. Between 8:00 and 9:00 PM a busy stock already has a fresh
    overnight quote; a trade on it is still refused, and for the hours, not for the price
    (O4: a refusal names what truly stopped the trade).
  - Inside the window and outside 9:30 AM to 4:00 PM a trade also needs a live price, and
    that refusal is O4's. On the simulator's supplier no stock has one from 4:00 to 8:00
    PM or from 4:00 to 9:30 AM, so every trade then is refused for the price. That is
    right, and it is not O6's business.
  - C1's "closed" is the same stretches: a claim can be placed between 8:00 and 9:00 PM,
    and runs at 9:00 PM that evening (C2).
- **W2 to W5, W10 and J3, a change of hours with a season running** (2026-12-26). Raised
  by the Planner in the scope for the 23-hour season; the reading is the Planner's, agreed
  by the Orchestrator, and not put to Giorgio (Rules, Trading, "A week is scored on the
  hours it was traded on"). The hours are changed only while the market is shut under both
  sets, from Friday 8:00 PM to Sunday 9:00 PM Eastern.
  - **Each week is judged on the hours in force while it was traded.** Its first and last
    price, and which buys are mid-week, come from that week's own window. O6 and C1 are
    judged at each moment on the hours in force then.
  - A claim placed before the change runs at the next opening under the hours in force
    when that opening comes. One that ends for a missed day fails C6.
  - A week whose closing prices were saved before the change is scored after it from those
    prices, at the first scoring run. That is W3 as written.
  - **A week caught unsaved by the change is refused, and that is right.** Its window is
    stored with its games, the hours in force give another, and the jobs must write
    nothing for it: no row, no score. A row or a score written for that week while the
    hours differ fails W2. The run that refused it left work undone, so it must not end as
    a success (J2). For J5 and J6 the change itself is the planted fault.
  - It clears when the hours are put back. From then J3 judges it: the closing prices,
    those of the week's own hours, are written within two firings of the week-end job, and
    the week is scored within two firings of the scoring job. Put back before Sunday
    14:35Z, that is the weekend repair run and Sunday's 15:00Z scoring run, and W3 is
    judged as written: the week is not a week late. Put back after Sunday's jobs, the week
    waits for Monday's repair run and Friday's scoring. Only then is "never a week late"
    not judged for that one week, and the report says how late it was scored.
  - Not played, so not judged: a week with no saved row at all and no scored game when
    the hours change. The app moves that week to the new hours and closes it on them.
    Accepted, because the switch's checklist asks that no finished week is unscored.
- **J2, a scoring run that refused everything** (2026-12-23). Raised by the Test Lead. By
  its reading, `process-week-results` ends as `success` when a closed week had matchups
  to score and every one was refused by the eligibility guards. J2 fails that: the job
  had work and did none, and a list of refusals in the message does not make it a
  success, because an alert reads the status. This is the repo notes' case 4. The same
  exception as the week-start note holds: a week that has not closed, or a stock still
  waiting for its price inside its deadline, is not work the run could do.
- **J2, part of the work is not all of it** (2026-12-24). Raised by the Orchestrator while
  fixing the case above. The first text failed only a run that did none of its work. So a
  run that scored five matchups and refused one in a closed week was a success, and the
  one was hidden behind the five. That is the all-or-nothing test the repo notes warn
  about. J2 now fails a run that left any of its work undone. For the scoring job that
  is a refused matchup of a closed week, and equally a season step that was due and was
  refused again: moving a league to its next week, starting the playoffs, moving a winner
  on, completing a season. Either ends the run as `failed`, with the counts in its
  message, even when there was nothing else to score. A later run that finishes the rest
  ends as `success`. A week that has not closed, and a stock waiting inside its deadline,
  are still waits. The rule is the same for every job. Whether any job other than scoring
  breaks it has not been looked for.
- **J1 and J2, which jobs they judge, and `retrying`** (2026-12-24). Raised by the Test
  Lead. Both rules are about what a job records, so they judge the jobs that keep a
  status row. Of the jobs the simulator plays those are week-start, week-end, scoring,
  claims and account deletions. The 2-second draft sweep and the draft order notice keep
  none. Their `ok: true` says only that the run finished, and the code says so in both
  places, so it is not a success to hold against them. What they leave undone is judged
  by its effect: D1, D3 and D8 for the sweep, and for the notice job whichever rule
  covers each thing it does. A part no rule covers is "not judged". The report names the
  jobs J1 and J2 did not judge, every time, worked out from the full list of jobs played.
  A new job with no status row then shows up in that line instead of passing unseen.
  Neither job is asked to keep a record.
  `retrying` meets both rules: it hides nothing, and another attempt is booked. It meets
  J2 only while that attempt is real. A `retrying` that is the last word for its week,
  with no later run of that job, is undone work with nothing coming, and fails J2. The
  repo notes' cases 3 and 5 were retries that were recorded and never ran. If the
  simulator cannot see whether the booked attempt ran, that half is "not judged".
- **J3, a refusal on purpose** (2026-12-23). A week with no saved prices is refused so
  that no score is invented from today's prices. J3 allows that for as long as the prices
  are missing. It does not allow the refusal to outlive its cause: once the fault ends,
  the missing prices must be written and the week scored, within two firings of each job
  on the way. If nothing can write them after the fault ends, that is a finding.
- **J4, which seasons it compares** (2026-12-23). A fault that changes what a manager
  could do (a refused buy, a later auto-pick, a claims run that did not happen) gives a
  different season by design. J4 compares a faulted season with its clean twin only when
  every manager's action, draft turn and claims run came out the same in both. For the
  others a report says J4 was not judged, with the reason, and never counts it as passed.

## Stage 1's five

W1, W4, J1, O7 and O1. They need one league, one draft and one scored week.

# The app follows the market's hours

**Status:** Server work approved to build by Giorgio, 2026-12-02 (his words: "we can
easily start making the changes and build it out with what we have right now, to where at a
snap of a finger, we just change when the scoring window occurs"; the full quote is in
`docs/PRODUCT_RULES.md`, Trading). That covers workstream 2 (the three pull requests in the
build spec), all of which ships on today's hours. NOT approved by those words: making the
switch, the price source (workstream 3 and his decision 1), the app's words (decision 3).
Written by the Planner on 2026-12-02. Nothing was built when
that was written. **[Recorder, 2026-12-10: the server work (#675, #680, #681) is live; the
app's part is merged (#701, #710, #714), in no build; the switch is not made. See
`docs/STATUS.md` item 54.]** **[SINCE 2026-12-10: the app's part, with #718, is in build 18.]**

**The rule that must never break** (his words, same day): "never be a case where our
scoring does not take in the totality of the market hours." The scoring window and the
trading window are the same window, for these hours and for any later change.

**The ruling, in short:** when the exchanges change their trading hours, the app changes to
match, and the change must be possible "at the drop of a hat", on whatever day it happens.
This comes before the crest boards.

**Facts this plan stands on:** `docs/research/2026-12-01-23-hour-trading.md` (the
Researcher), and the Planner's own reading of the code on `main` @ `5fac4cae`. Where a line
says "not known", nobody has checked it yet.

## 1. Where we are today

- **Protected, not ready.** Three guards went in this week (the calendar refuses anything
  but a regular session; claims fill at the first regular-session minute; a trading day
  cannot quietly vanish or appear). They stop the hours changing BY ACCIDENT. Nothing yet
  lets us change them ON PURPOSE.
- **The hours are fixed in the calendar.** `market_calendar` holds one open and one close
  per day, 9:30 and 4:00, and every reader takes the day's start and end from that pair:
  the trade gate, claims, and the scored week. Nothing lets a different set of hours be put
  in their place.
- **Changing the hours today means editing code and deploying.** The session times are
  constants in `refresh-market-calendar/plan.ts`, and the readers each compute "open" for
  themselves (`_shared/market-hours.ts`, SQL `market_session_status`, the app's
  `tradeGate.ts`). That is not "at the drop of a hat".

## 2. The design

### 2a. One window (Giorgio's ruling B, 2026-12-02)

*This section replaces the draft's "two things, kept apart". The Planner had proposed
leaving the scored week on the official 9:30 open and 4:00 close while trading ran longer.
He ruled against it: "where your score comes from has to be the trading hours."*

There is **one window**: the hours the market trades. A schedule defines it. Everything
follows it:

| What | Follows the window how |
|---|---|
| Buying and selling | allowed while the window is open |
| Claims | placed while it is closed; run when it next opens |
| The scored week | starts when the window first opens that week, ends when it last closes |
| Daily calculations | done in the hour the window is closed |

`market_calendar` stays as the list of **which days are trading days** (and which are half
days), filled from the supplier and guarded as now. It no longer says when the day starts
and ends for anyone; the schedule in force does.

On the new hours that makes the week Sunday 9:00 PM to Friday 8:00 PM Eastern, with the
8:00 to 9:00 PM hour closed each evening. On today's hours it is exactly what it is today.

**What this asks of prices.** A snapshot is a price at a moment. Today the week's first and
last snapshots use the day's official opening and closing price. On the new hours they need
the price at Sunday 9:00 PM and at Friday 8:00 PM Eastern, so the price source for the
added hours (section 3) serves scoring as well as buying. It is the same condition, met
once.

### 2b. The switch

One row of data, changed by one statement Giorgio runs. No deploy, no app build.

- A **schedule** is data: a name, the weekly opening and closing instants in Eastern time,
  the daily pause, and how a holiday and a half day change it. Two schedules ship:
  `regular` (today's behaviour, exactly) and `extended` (Sunday 9:00 PM to Friday 8:00 PM,
  paused 8:00 to 9:00 PM Monday to Thursday; holiday rules from the research, section D).
  A third can be added as data if the exchanges choose something else.
- The **switch** is a row saying which schedule is in force and from when. "From when" is a
  timestamp, so the change can be set in advance for Sunday 9:00 PM and nobody has to be at
  a keyboard. Switching back is the same statement.
- One function answers for everyone: is the trading window open now, when did it open, when
  does it close, when does it next open. The server gates and the app all read that one
  answer, so they cannot disagree.
- The schedule in force is `regular` until Giorgio changes it. With `regular` in force every
  reader must return exactly what it returns today; tests compare old and new answers over
  a year of instants, holidays and half days included.

### 2c. Rules this codebase has taught us, applied here

- **Fail closed.** If the switch row or the schedule cannot be read, the window is closed
  and says why. An unreadable switch is never "regular" and never "open".
- **A failed read is not an empty answer.** Every read of the switch checks `{ error }`.
- **The verdict says what it looked at.** The status answer names the schedule it used.
- **A holiday is derived from the trading days, per day.** The extended window is built
  from the days that exist in `market_calendar`, so a missing day closes the window; it
  never opens it.

### 2d. Kept light (Giorgio, 2026-12-02, later the same day)

His steer: the app is not live and the switch has not happened, so "we don't need to stress
too much about the formalities" of the changeover; it is the same logic over a longer
window. So this plan drops the ceremony and keeps the substance:

- **Dropped:** setting the change in advance with a timestamp; a staged changeover; a
  written runbook as its own workstream (workstream 5 becomes a short checklist in the pull
  request). The switch is a row and one statement, run when he chooses.
- **Kept, because they are correctness and not ceremony:** one answer for every reader
  (2b); fail closed (2c); and the
  price condition in section 3. With `regular` in force the answers must still equal
  today's, checked by tests, since that is what lets the switch ship early.

## 3. Prices: the part the switch cannot solve by itself

This is the real gate, and Giorgio should know it before anything else.

- **Every price the app reads is pinned to one small exchange's feed** (`feed=iex`, eleven
  places in the server code). Whether that feed has any prices in the added hours is not
  known. The supplier's documented overnight source on the free plan is a different feed
  whose trades are 15 minutes late.
- **The buy path has no age limit on the price it uses.** `_shared/alpaca-price.ts` takes
  the latest trade whatever its age (its own comment: the time window "is HELD for a
  Giorgio ruling"). Today that is safe only because the market gate is closed outside
  9:30 to 4:00. If the window opened overnight on today's feed, a manager could buy all
  night at the afternoon's price after news broke. That is the off-hours exploit that was
  closed on 2026-09-30, reopened.
- **So the switch to `extended` has a hard condition:** a price source that is current in
  every hour the window is open. His rule of 2026-11-18 already says this (a price shown is
  the current one, never old, never missing), and he already picked the kind of feed that
  meets it (a calculated price for every stock; the one low-cost supplier in that research
  describes its price as running 24 hours, five days). No supplier has been contacted, by
  his instruction, and that stays his to start.
- **In code, not only in prose:** the fill path gets an age limit in the added hours, so
  that if the switch were ever made without a current source, a buy is refused instead of
  filled at an old price. This is a backstop, not the answer; his rule also forbids
  refusing for want of a price.

## 4. Claims once the window is longer

His words of 2026-12-01, taken literally: claims are still built; with a 23-hour window
"people are just going to be able to drop and buy whenever", and the waiver wire applies
only while the market is closed. So under `extended`:

- A claim can be placed only while the trading window is closed: the 8:00 to 9:00 PM hour,
  the weekend, and holidays.
- It is processed at the next opening of the trading window, in waiver order, as now.
- The 10-minute hold on live trading follows that opening.

**Ruled by him directly, 2026-12-05:** "claims fill sunday when trading first opens". He
was told the official open stays Monday 9:30 AM Eastern and that claims could wait for it;
he picked the first trading of the week. The lines above were the Planner's reading until
then. Still owed in the price spec: a claim on a stock with no live price at that opening.

The words on screens that name 9:30 ("fills Mon 9:30 AM ET", "Opens Mon 9:30 AM ET") come
from the server's next-open time, so they must be checked rather than assumed (workstream
1).

## 5. Workstreams

| # | What | Who | Needs |
|---|---|---|---|
| 0 | **Measure the price source in the added hours.** A read-only script (GETs only, his saved key, no new key) that asks today's feed and the supplier's overnight feed for a handful of stocks after 4:00 PM, after 8:00 PM and before 9:30 AM, and prints each price's age. Overnight trading already exists at the supplier, so this can be measured now. Separately the Researcher re-reads, on 12-04 to 12-06, whether the exchanges' start is confirmed, and lists from public pages what each price plan covers overnight. | Researcher writes; Giorgio runs | nothing |
| 1 | **Audit.** Every reader of "open", sorted into scored day or trading window. Every place the app or server writes a time or the words "open"/"close". The output says exactly what a server change covers and what needs an app build. | Researcher | nothing |
| 2 | **Server: the trading window and the switch** (section 2). A migration and the gates that read it. Behaviour identical while `regular` is in force. | worker | 1 |
| 3 | **Prices in the added hours** (section 3): the feed chosen per session, the age limit on fills. | worker | 0, and his decision 1 |
| 4 | **App: follow the server's window.** The gate, the labels, the walkthrough lines, the claim labels, "today's change" outside the regular session. Must be in a build that is on phones BEFORE any switch. | worker, after boards | 1, 2, his decision 3 |
| 5 | **The switch runbook.** The conditions that must be true, the one statement, how the effect is checked by data, how to switch back. | Planner writes; Giorgio runs | 2, 3, 4 |

Workstreams 0, 1 and 2 need no decision from him and can start now. 2 changes nothing a
manager sees.

### 5a. After the audit (2026-12-02, the same day)

Workstreams 0 and 1 are in: `docs/research/2026-12-02-market-hours-audit.md`,
`docs/research/2026-12-02-overnight-plan-coverage.md`, and the read-only measuring script
(Giorgio runs it tonight). What they change here:

- **Workstream 2 is specified:**
  [`2026-12-02-market-hours-switch-build-spec.md`](2026-12-02-market-hours-switch-build-spec.md).
  Three pull requests, server only (the third moves the scored week onto the window, by
  his ruling B). The existing status function becomes a wrapper over the
  new one, so the app's gate, its "Opens ..." words, Home's live or closed state, the
  claims gates and the movers job all follow the switch with no change of their own.
- **The switch cannot be made before prices are ready, by construction.** The `extended`
  schedule ships marked not ready, and the database refuses to put a schedule in force
  until it is. Workstream 3 turns that on.
- **Claims follow the trading window** (section 4 stands). The audit asked whether they
  should stay at the 9:30 open; the build spec's section 3 says why not.
- **A correction to this plan's author:** I told Giorgio the hard-coded week helper
  (`standardWeekSessions`) fed capture fixtures only. It is also the fallback on Portfolio,
  the player's Portfolio and the stock sheet when the calendar read comes back empty
  (audit A14). It joins workstream 4.
- **Workstream 4 (the app) is now a known list** (audit, "What this means"): a trading-day
  test that does not depend on a fixed list of reasons ("+$ today"); the hard-coded
  Monday-to-Friday fallbacks; a refetch when the window opens or closes (Home has no clock
  tick); claim labels built from the server's run time, not a typed "Mon 9:30".
- **Two more for that list, found when the claims screens were checked** (the Orchestrator,
  2026-12-02; `apps/mobile/lib/claims/claims.ts` on `feat/claims-app`). The fill time
  (`fillLabel`) and the lock that hides Cancel and the drag (`claimLocked`) both fall back
  to the calendar's 9:30 open for the claim's date. Right today; under the longer window a
  claim that fills Sunday 9:00 PM would read "Mon 9:30 AM ET", and Cancel would vanish at
  Monday 9:30 AM for a claim still cancellable until 9:00 PM. Both must take the claim's
  opening instant from the server (build spec, section 3). The screens can merge as they
  are; this change has to be in the app before the switch is ever made.
- **The refetch covers Stocks, not only Home** (2026-12-05; raised by the review of the
  claims screens, PR #695, finding 7). Stocks left open across the close keeps the plus in
  Buy until a refresh or a relaunch: the market row it read still says "open", the trade
  gate calls that row stale and fails closed (`apps/mobile/lib/money/tradeGate.ts`), and a
  stale row is never claim time (`apps/mobile/lib/claims/useClaimRows.ts`). No wrong trade
  can happen, because the server refuses a late buy; the screen is only behind. Every
  screen reads the same market row from `LeagueContext`, so the refetch this workstream
  already owes for Home is the same fix: one market-only read when the row goes stale, and
  the plus becomes Claim at the close and Buy at the open. Not a new decision: he ruled the
  app's part of the hours change into build 18, and "Home refreshing when trading opens or
  closes" was on the list he was given. That it also covers Stocks is the Planner's
  reading of the same item. The claims screens merge as they are; this lands with the
  rest of workstream 4, before build 18 is submitted.
- **The Stocks walkthrough's claim picture takes its fill time from the app, not from a
  typed line** (2026-12-05; raised by the review of the walkthroughs, PR #667). The
  picture on the walkthrough's second page prints "fills Mon 9:30 AM ET" on both rows,
  typed into the code (`apps/mobile/components/game/WalkthroughVisuals.tsx`), copied from
  the board. Right today. Build 18 makes it wrong twice: claims fill when trading first
  opens, Sunday evening on the longer hours (his ruling of 12-05), and times show in the
  phone's own zone (his ruling of 12-05). The picture copies the real claimed row, so it
  reads the same next-open label the app's other lines use (`marketOpensLabel`, which the
  local-time work moves to the phone's zone). No new words: "fills" and the label are
  already on screen. When the next open is not known the picture shows the row without a
  fill time; it never falls back to a typed day or hour. The Planner's ruling, from his
  two; the Design Lead may overrule how the picture looks. The walkthroughs merge as they
  are; this lands with workstream 4 and the local-time work, before build 18 is
  submitted.
- **Workstream 4 is built in two parts** (the Orchestrator, 2026-12-07).
  - **Part 1, being built** on `feat/hours-app-ws4`: the refetch when the window opens or
    closes; claim times and Cancel from the server; the Claims report's day; the two week
    lines; the trading-day test; the hard-coded week; the walkthrough's claim picture.
    It carries one migration, `20261221500000_hours_app_reads.sql`: signed-in players may
    call `trading_calendar_windows()`, and `get_claims_report_days` also returns when the
    day's claims filled. Not applied. His push of it is a gate for build 18.
  - **Part 2, not started:** "since the close", "Last trade ...", "Buying waits for a
    live price." / "Selling waits for a live price." and "{SYMBOL} has no live price
    right now." These need the price fields in section 3 of the price spec
    (`2026-12-05-prices-in-the-added-hours-spec.md`), which no server sends yet.
  - **Build 18 includes part 2 (A)** (his ruling, 2026-12-07; PRODUCT_RULES, Trading).
    He put "the app's part of the hours change" in build 18 on 12-03, but the list he
    was shown then had none of the part 2 lines; they were ruled on the boards of 12-05,
    so he was asked. Part 2 is built and tested against section 3 of the price spec
    before any server sends those fields, and its lines stay hidden until one does.
    Section 3 is therefore the contract both sides build to: a change to it after build
    18 is submitted means another app build.
- **App preconditions for putting `extended` in force** (raised by Copilot on #710, 2026-12-09; the Orchestrator's worker).
  Home's "today" and "since the close" for the longer hours are built and dormant: they run only when the calendar's window is
  longer than the session, so nothing shows until the switch. Two things must be true before it is made:
  1. **The official close has one source.** Giorgio said yes on 2026-12-10 (PRODUCT_RULES, Trading, "Home and the stock sheet
     use the same official close"; spec section 3, DECIDED): the batch `quote` carries `closes: { SYM: [{ date, close }, ...] }`,
     the same two newest-first official closes the single `quote` returns. **The app side is built (build 18,
     `feat/home-official-closes`):** `useHomeLeague` parses the batch `closes` (`parseQuoteCloses`, malformed lists dropped
     per symbol), and Home's after-close figures read them a symbol at a time: a symbol with a list reads only that list
     (the close dated exactly that day, the newest strictly before it; a date the list lacks leaves the symbol unpriced, never
     an older close or a bar standing in); a symbol with none reads `historical-bars` (`iex`) as before. Regular-hours "today"
     is untouched. **What remains is the server:** `quote` (batch) sends `closes`, by the same rule as the single `quote`
     (picked by date from daily bars), once the official-close feed is decided (spec section 2; `delayed_sip` is the
     candidate). Until then every symbol keeps its bars, and the switch must not be made: check on the day by data that the
     batch reply carries `closes` for held stocks and that Home's "today" matches the stock sheet's to the cent.
  2. **A waiting stock never feeds "since the close".** Built and tested 2026-12-09 on `fix/home-since-close-waiting`: Home reads
     the batch `states` and leaves a `waiting` stock out of "since the close", naming it as unpriced. This holds only once the
     server sends `states`; until then every quote counts, as today. Check it by data on the day of the switch: a stock the
     server calls `waiting` must not move the second figure.
- **A claim belongs to its trading day** (build spec, section 3). A claim that fills
  Sunday 9:00 PM is Monday's, as the exchanges date that evening's trades. It is what lets
  the switch be made with claims waiting. The day a claims report is listed under then
  reads "Monday" for fills on Sunday evening; whether that needs a word on screen goes
  with the words and pictures (decision 3).
- **The three walkthrough lines stand as written** (the Planner's ruling): "While the
  market's open, tap + to buy.", "After the close, + makes a claim. Claims fill at the next
  open, in waiver order.", "Sell any time the market's open." They name no clock time, and
  "open" and "the close" mean the trading window under either schedule. They no longer wait
  on this plan.
- **What the supplier's public pages say about price** (not yet measured): on the free plan,
  overnight quotes are live but "indicative" and overnight trades are 15 minutes late; a
  live trade price from every exchange is the $99-a-month plan. Its terms are personal use
  (PRODUCT_RULES, 2026-11-18), so the price is not the whole question. 4:00 to 9:30 AM is
  not documented for either plan.

## 6. Decisions that are his, one at a time, in this order

1. **The price source for the added hours**, once workstream 0 has measured what we have.
   This is a money decision and it is the same decision as the feed he picked the kind of
   on 2026-11-18.
   **Decided 2026-12-03: A, start on what we have.** Overnight, a heavily traded stock
   takes a live price from its buy and sell quotes; a rarely traded stock shows its last
   real trade and waits; the week's edges are scored from real trades on every exchange,
   read after the close. His pick and what he was told with it are in
   `docs/PRODUCT_RULES.md`, Trading. Still to come before workstream 3 is specified: one
   measuring run between 4:00 and 9:30 AM Eastern. The full-market feed of 2026-11-18 is
   still needed before launch.
2. ~~The scored week.~~ **Decided 2026-12-02: B.** The scored week is the trading hours
   (section 2a). The Planner had recommended otherwise.
3. **The words and pictures**, as boards from the Design Lead: what the app says when the
   window is open at 2:00 AM, what "today's change" means then, the claim labels.
   **Decided 2026-12-05**, five boards, one at a time: the Claims report lists a
   Sunday-evening claim under Sunday; the two Home week lines say the times; after the
   close and at night "today" is the regular day plus "since the close"; a waiting stock
   says so at the price; a price worked out from quotes gets no label. Each pick, with its
   words, is in `docs/PRODUCT_RULES.md`, Trading. The same day he ruled that the app's
   part of this plan and times in the phone's own zone both go in build 18.
4. **The day of the switch.**

## 7. What will and will not be ready by 2026-12-06

- **Will not:** trading in the added hours. It needs an app build on phones and a price
  source that is current overnight. Neither exists four days out.
- **Safe in the meantime:** until the switch is made the app keeps today's hours and
  nothing breaks, whatever the exchanges do. The cost of not being ready is that a manager
  cannot trade in our app at an hour the real market is open. It is a gap, not a fault.
- **Can be ready within days:** workstreams 0 to 2, which make the switch itself real.

## 8. Not in this plan

- Choosing or contacting a price supplier.
- Changing how a week is scored (unless decision 2 says so).
- The web app's own hard-coded hours (`apps/web/src/utils/marketHours.js`); the web app is
  paused. Its holiday list ends with 2026, which is noted for whoever unpauses it.

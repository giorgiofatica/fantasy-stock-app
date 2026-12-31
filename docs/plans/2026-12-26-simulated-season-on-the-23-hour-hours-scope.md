# Scope: the simulated season on the 23-hour hours

Written by the Planner, 2026-12-26, for the Test Lead, at the Orchestrator's request. It is
one of the things left before the hours switch. **Simulator only: the setting in production
stays `regular`.** No code is written here and nothing is approved by it; the switch is
still Giorgio's.

**Accepted by the Orchestrator, 2026-12-26** (at `53e86f81`), with its answers to section
6, which are now written in. The Test Lead's order: the morning nightly, the last claims
round (A to G), then this.

**Played and passed, 2026-12-30**, on main `98c4aebc` (pull request 823): section 8, as
built. Closed since, 2026-12-31 (pull request 832): the nightly's 23-hour part is on
main, and the one known failure found that evening (a week that waited was scored a
week late) is fixed and off the list.

Facts are from `origin/main` @ `98726e05`. The Planner read the files named and ran nothing.
Times are Eastern, the market's clock.

Rules: [`../PRODUCT_RULES.md`](../PRODUCT_RULES.md), Trading, "The app follows the market's
hours" and what sits under it. Specs: the switch
([`2026-12-02-market-hours-switch-build-spec.md`](2026-12-02-market-hours-switch-build-spec.md)),
the prices ([`2026-12-05-prices-in-the-added-hours-spec.md`](2026-12-05-prices-in-the-added-hours-spec.md)),
claims ([`2026-12-18-claims-wait-at-regular-open-plan.md`](2026-12-18-claims-wait-at-regular-open-plan.md)).

## 0. Where the simulator stands, as read

- `--hours extended` plays any scenario on the 23-hour day (`run.ts`), and `winter`,
  `spring` and `autumn` are whole seasons on the real 2027 calendar (`scenario_season.ts`,
  `market_days.ts`).
- The nightly's 21 plays are all on today's hours (`nightly.ts`, the workflow). Nothing
  plays the 23-hour day on a schedule.
- No play changes the hours with a season running. They are set once, when the market is
  seeded (`World.seedMarket`), and the price world keeps one setting for the whole run
  (`PriceWorld.hours`).
- The `outage` week times every break from 9:30 AM under both hours (`scenario_waits.ts`,
  `down`). No break is planted at an evening opening.
- The list of known 23-hour failures is empty (`known_failures.ts`).

## 1. What must be played under `extended`

Each line is a situation that has to come up in some league. One that comes up in none is
a finding, as in the claims weeks. "Seen" is what the Planner saw in a scenario file; the
Test Lead confirms from a run.

**1a. Sunday 9:00 PM, the week opens**

| | Situation | Seen on main |
|---|---|---|
| 1 | A sale at 8:59:30 PM is refused. After 9:00 PM a buy of a busy stock goes through at its live price | not seen at this minute |
| 2 | A buy made on Sunday evening counts once in the new week, as a mid-week buy | not seen |
| 3 | Starting prices: a busy stock's is its first trade from 9:00 PM; a quiet stock's arrives with its first trade, in the night or at Monday 9:30 AM; a stock with no trade by Monday 9:40 AM takes the last regular close. Each is written when it arrives, and the run that finds some still waiting does not fail | `scenario_scoring.ts` opens the week on Sunday |
| 4 | A stock held at 9:00 PM and sold at 9:00:03 PM, before its starting price is saved, still gets its starting row and its gain (the claims plan, section 2.5, "to verify") | not seen |
| 5 | Both Sundays on which the clocks change: 2027-03-14 and 2027-11-07 | `spring`, `autumn` |
| 6 | A Monday holiday: the week opens Monday 9:00 PM (2027-01-18, 2027-02-15) | `winter`, `spring` |
| 7 | A draft that is running across 9:00 PM on a Sunday | `scenario_draft.ts` restarts one at 10:00 PM; none seen crossing |

**1b. Friday 8:00 PM, the week closes**

| | Situation | Seen on main |
|---|---|---|
| 1 | A trade at 8:00:00 PM is refused for the hours | `scenario_trading.ts`, "seconds after Friday's close" |
| 2 | The week's last price is the last trade up to 8:00 PM, trades from 4:00 to 8:00 PM included, although nobody could trade in the app then | the price world's `weekEnd` |
| 3 | A scoring run before the closing prices are saved skips the week. They are saved by the 8:25 PM run and the week is scored at 8:45 PM | `scenario_faults.ts` header |
| 4 | Standings, the claim order, the playoff seeds and the champion are all in place before Sunday 9:00 PM | not seen as a check |
| 5 | A claim still waiting at 8:00 PM is carried to Sunday 9:00 PM and can be cancelled over the weekend | `scenario_waits.ts`, "carried" |
| 6 | A claims pass that starts at 7:59:58 PM fills nothing after 8:00 PM | not seen |
| 7 | A Friday holiday: the week closes Thursday 8:00 PM (2027-03-26). A half-day Friday: 5:00 PM (2027-11-26) | `spring`, `autumn` |

**1c. The hour from 8:00 to 9:00 PM, Monday to Thursday**

| | Situation | Seen on main |
|---|---|---|
| 1 | Every buy and sale is refused for the hours. The hard case: a busy stock at 8:30 PM, which already has a fresh overnight quote | `scenario_trading.ts`, "in the evening"; the 8:30 PM case not seen |
| 2 | Claims can be placed, cancelled and reordered. One placed at 8:30 PM runs at 9:00 PM the same evening | not seen |
| 3 | A claim carried at 8:00 PM runs again at 9:00 PM as an ordinary claim: the order at that run decides | not seen on a weeknight |
| 4 | No claim is settled between 8:00 and 9:00 PM | C2's check |

**1d. Claims at 9:00 PM the evening before**

| | Situation | Seen on main |
|---|---|---|
| 1 | Both stocks busy: the claim fills in the 9:00 or 9:01 PM pass at that minute's live price, the buy and the sale from the same pass | `scenario_claims.ts`, `scenario_waits.ts` |
| 2 | A quiet stock on either side: the claim waits through the night and fills after 9:30 AM at a price from that day's session. Never a last trade at night, and never the wide 4:00 AM quote that stays all day | `scenario_waits.ts` |
| 3 | A stock whose overnight quote fails one test only (old, wide, or few shares) | `scenario_waits.ts`, `scenario_trading.ts` |
| 4 | No trade all day: carried at 8:00 PM | 1b.5 |
| 5 | The league's hold lifts when the 9:00 PM pass commits; a busy claim fills in the pass that leaves a quiet one waiting | the plan's test 15; not seen in a season |
| 6 | At night, a buy of a stock that a waiting claim blocks is refused as `no_live_price`, and the sale of the stock that pays for it as `claim_locked` | `scenario_waits.ts` |
| 7 | A second choice that waits, and one that runs, at night | `scenario_waits.ts` |
| 8 | The claim order's weekly reset lands while a claim waits: it fails all weekend and is done by Friday's 21:15Z scoring run (4:15 PM Eastern in winter), with the window open. The order at the pass that fills the claim decides (corrected 2026-12-28, see below) | not seen |
| 9 | The evening before a holiday has no opening (Wednesday 2027-11-24). Claims placed then run at 9:00 PM on the holiday | `scenario_season.ts` claims on a holiday |

**Why line 8 changed** (the Test Lead's finding, 2026-12-28). It first read "the week is
scored late (a Monday heal)". No scoring run fires on a Monday: after Sunday 15:00Z the
next is Friday 21:15Z, and a week scored that late breaks W3 by itself, so that play
could only fail. What line 8 is for is the order being reset while a claim
waits, and the weekend's scoring runs all fire with the market shut, when no claim waits.
Friday's 21:15Z run is the first scoring run that fires inside a window on the longer
hours (22:00Z and Saturday 00:45Z are the others), so the reset is made to land there.
The week itself is scored on time.

**1e. Holidays and half days.** `winter`, `spring` and `autumn` hold every such day of
2027 that falls in them: the Monday holidays of January and February, Good Friday,
Thanksgiving inside a week, and the half day that ends a week. No real day through 2027 is a half day followed by an opening the same evening,
so that is not played.

**1f. A switch with a season running.** New. On a Saturday at noon, with a season in its
regular weeks, the simulator makes the two statements Giorgio would (`price_ready`, then
the schedule in force), and the season goes on to a champion.

| | Situation |
|---|---|
| 1 | The week that ended before the switch was scored before it. Its scores, standings and claim order are the same after |
| 2 | Claims placed before the switch, on Friday evening and Saturday morning, run on Sunday at 9:00 PM. None runs on Monday at 9:30 AM, and none ends for a missed day |
| 3 | Claims placed after the switch, the same weekend |
| 4 | The next week opens Sunday 9:00 PM and closes Friday 8:00 PM, and is scored once |
| 5 | A league whose draft finished before the switch plays its first week after it. A draft on the Sunday after it |
| 6 | Trades on Saturday are refused before and after the switch; one at Sunday 9:05 PM goes through |
| 7 | The switch lands in the playoffs in one play |
| 8 | **Unclean:** Friday's closing prices could not be saved before the switch (a planted break over Friday's closing runs and their retries, the last at Saturday 01:25Z). For this one play the switch is at Saturday 8:00 AM Eastern, so that Saturday's 14:35Z closing run and 15:00Z scoring run meet the week on the longer hours. Both must write nothing for it, and neither may end as a success. Then the hours are put back before Sunday 14:35Z: the week is closed by that morning's repair run on Friday 4:00 PM's prices and scored at 15:00Z, and the switch is made again that evening |
| 9 | **Back:** the hours go back to `regular`. Claims placed on Saturday run on Monday at 9:30 AM, and the week opens then. Played once, on its own and as the recovery of line 8 |
| 10 | Friday's closing prices were saved before the switch and the week was not yet scored. It is scored after the switch, from those prices |

For this the simulator's own answers have to follow the hours in force at each moment, not
the hours the run began with.

**Why 8:00 AM for the unclean play** (the Test Lead's finding, 2026-12-27, from every
`cron.schedule` in the migrations). After a noon switch no closing or scoring job fires
until Sunday 14:35Z, so with the hours put back before then nothing would ever meet the
caught week on the longer hours, and the refusal would pass without being played. The
clean switches stay at noon.

**The plays.**

1. The nightly's 21 plays, each with `--hours extended`.
2. `winter`, `spring` and `autumn` with `--hours extended`, two seeds each.
3. The switch (1f): the clean season on two seeds; the unclean one and the one that goes
   back, one seed each.
4. A week whose supplier fails at night (section 5).
5. A week in which the claims job does not fire (section 5).
6. Two seasons on a supplier that answers the other way (section 3).

## 2. The rules of `docs/testing/RUBRIC.md` under `extended`

No rule's sentence changes: the ones that depend on the hours already say "the hours in
force". What changes is the right answer at a given moment.

| Rule | The right answer on the 23-hour day |
|---|---|
| O6 | Trading from Sunday 9:00 PM to Friday 8:00 PM, shut from 8:00 to 9:00 PM. Shut from 8:00 PM the evening before a holiday to 9:00 PM on it, and from 5:00 PM on a half day |
| O4, O5 | Outside 9:30 AM to 4:00 PM a trade needs a live quote and fills at its middle. With none it is refused as `no_live_price`. On the made-up supplier no stock has one from 4:00 to 8:00 PM or from 4:00 to 9:30 AM |
| C1 | A claim can be placed only in the shut stretches above |
| C2 | The opening run is at 9:00 PM the evening before. A claim that waits is tried every minute until 8:00 PM the next day, then carried |
| C4 | The order is reset when the week is scored, on Friday evening. If the week is scored late, the order at the pass that fills a claim decides |
| C8, C9 | Already written for both hours. The evening run fills at the live price of the minute it runs, however late it runs |
| D10 | Already written for both hours. On a weekend the price is the last trade |
| W2, W4, W5, W10 | The week's first price is the first trade from Sunday 9:00 PM, waited for until Monday 9:40 AM, and its last the last trade up to Friday 8:00 PM. A buy from Sunday 9:00 PM on is a mid-week buy |
| W3 | The closing prices are saved by a run 20 minutes or more after the close, and the week is scored at the next scoring run (the note of 2026-12-24) |
| J2, J5 | A week-start run that is only waiting is no failure (the note of 2026-12-21) |
| J3 | "Two firings" are counted on the 23-hour day's firings |

**The same answer under both:** D1 to D9, O1 to O3, O7, O8, C3, C5, C6, C7, C10, W1, W6
to W9, S1 to S5, J1, J4, J6, P1 to P4. They still have to be checked on the 23-hour day:
done (section 4) asks for every rule.

**Rubric text, written:** `planner/rubric-23h-notes-1226` @ `ce8c8b92` (local; the Test
Lead merges it with the checks, never as its own pull request). Three notes:

- **C6.** Its note said a claim whose run did not happen "is not ruled". That was out of
  date: it moves to the next opening by itself (the claims plan, sections 9 and 10; the
  plan approved 2026-11-23, live since 2026-12-09). No path writes `missed_run`.
- **O6 and C1.** The shut stretches of the table above, and that a trade between 8:00 and
  9:00 PM is refused for the hours even when the stock has a fresh quote.
- **A change of hours with a season running.** Each week is judged on the hours it was
  traded on; a week caught unsaved is refused and that is right; J3 judges the recovery.

Done 2026-12-30 (this line read "Owed later"): the rule and the check for the day the
Claims report lists a fill under (question 5) are C11 and C12, with C13 for the order of
its lines. On main as pull request 826 (`28a20f9c`).

## 3. What the made-up price supplier does at night

`added_hours.ts` already holds the night as measured on the free plan (price spec, section
2). Keep it. Of every 20 stocks:

| Kind | How many | At night, 8:00 PM to 4:00 AM | The rest of the added hours |
|---|---|---|---|
| Busy | 9 | A quote seconds old and a fraction of a percent wide; trades most minutes, readable 15 minutes late | Trades, and no live price |
| Middle | 5 | A good quote about half the time. Now and then one that fails a single test, and not by much | The same |
| Rare | 4 | A quote half an hour old or more, and 30% wide. A handful of trades | The same |
| No night session | 2 | No quote and no trade | Some trades |

For every kind: one last, wide quote at 4:00 AM that then stays all day; the all-exchange
history readable once it is 15 minutes old and refused before that; the one-exchange feed
silent from 4:00 PM to 9:30 AM; spells of three hours with no trade at all.

**To add.**

- **A stock that trades only from 9:30 AM to 4:00 PM**: no quote and no trade in any added
  hour. At least one in every league's holdings in the whole seasons. Its starting price is
  its first trade on Monday morning, its closing price Friday's 4:00 PM trade, and a claim
  on it placed in the evening fills the next morning.
- **Two seasons on a supplier that answers the other way**, because these are assumed and
  not measured (price spec, section 9; the claims plan, section 11):
  1. The all-exchange history holds no trade between 8:00 PM and 4:00 AM. Every starting
     price then waits for the morning.
  2. No overnight quote shows 100 shares a side. Every stock then waits at night.

  In both nothing may break: trades are refused for the price, claims wait and fill in the
  morning, weeks are scored right and on time.
- **Every report names what is measured and what is assumed.** Also assumed: the shape of
  the many-stock overnight quote reply, quotes being fresh in the first two minutes after
  9:00 PM, the one-exchange feed staying silent from 8:00 to 9:30 AM, and 5:00 PM as the
  close on a half day.

How many stocks really wait on a Sunday night is unmeasured. The mix above is invented, and
a report must not give its share of waiting stocks as a forecast.

## 4. What counts as done

1. Every play of section 1 has run on one named commit of main, and its report is in the
   one reports place and on the dashboard.
2. Every rule of the rubric was checked at least once under `extended`, and every
   situation of section 1 came up. A rule nobody checked, or a situation that came up in no
   league, is a problem, as the nightly already counts it.
3. No rule is broken and the list of known failures is still empty. A failure is fixed in
   the app and the play is run again. No rule is loosened to make a run pass.
4. Every "not judged" and "not played" line in the reports is one that section 6 or 7,
   or a note in the rubric, names. Any other is a finding.
5. On the same commit the nightly's 21 plays on today's hours still pass.
6. Each new check is shown to fail on broken data, as the smoke set does for the others:
   the switch, the night outage, the claims job that did not fire.
7. The same seed gives the same season twice for the switch plays.
8. The Test Lead reports to the Orchestrator what was played, on which commit, and what is
   assumed about the supplier.

Done here means the app keeps its rules against the made-up supplier. It does not mean the
real supplier behaves that way: the measuring runs stay open (price spec, section 9).

## 5. The three gaps the Orchestrator named

- **Supplier outages on the long day: in this scope.** The rules exist (J2 to J4; "our
  price read failed: the claim waits and the run is recorded as failed"). One week with:
  every request failing from 8:58 to 9:12 PM across an evening opening; the overnight feed
  alone refusing for an hour in the night while a claim waits; the history failing from
  8:20 to 8:40 PM on a Friday; one stock left out of the answers for an evening. It is the
  `outage` week with its breaks timed from the opening in force.
- **A claims job that does not fire: in this scope, small.** The evening opening is the
  one nobody is awake for. Three cases (two as first written; corrected 2026-12-28 after
  the Test Lead played them, see below).
  1. All three claims jobs stopped for 20 minutes across 9:00 PM: the first pass fills at
     that minute's price and is recorded as late (the run's status row reads "late 1
     (after the hold lifted)" and `failed`, which is how the app marks a late pass). No
     `claims_run_late` row, because the check counts a league late only from 15 minutes
     after the opening.
  2. `claims_run` alone stopped for a whole window, `claims_run_check` and
     `claims_move_unrun` still firing: 15 minutes after the opening the check writes the
     league's late row and calls the claims function itself, so the claims fill at 9:15
     PM at that minute's price. Nothing is carried, and the late row ends as worked. A
     claim with no price at 9:15 PM waits, and the check goes on calling for it every 5
     minutes (a `claims_wait_stale` row, cause `no_pass`), so it fills at the first call
     that finds a price, on its own day: up to about 5 minutes after its price first
     shows, where the claims job would take a minute. Played with a price first showing
     at 11:10 PM: 23 calls, filled at 11:10 PM. With no price at any call it is carried
     at the window's close as on any day.
  3. No request reaches the claims function for a whole window: the late row is written,
     every claim is carried to the next opening, none is ended and none is lost, and the
     claims fill there.
  - **What was wrong here.** The first version had two cases and said case 2 ends as
    case 3 does. It does not: the check is a second caller of the claims function, not
    only a record (`20261224000000_claims_run_check_and_move.sql`: every minute, a post
    in a league's first late minute and every 5 minutes while it stays late; and since
    `20270103000000_claims_wait_at_open.sql`, section 7, also every 5 minutes while
    claims wait and nobody has tried them, or the price reads stay bad). Claims are
    carried only when no call arrives at all. The Planner had read the check as a
    record, and then read only its older body. No rule changes: a late run filling inside the window, and a missed window
    being carried, are both in the claims plan (sections 9 and 10) and the C6 note.
- **A price request that hangs: not in this scope.** The simulator answers a timeout at
  once, so no time passes inside a run. What a real hang adds is a run that meets its own
  time limit, or a minute's pass still going when the next one starts. That is the same on
  today's hours, and it needs the clock to move inside a request, which is a change to the
  simulator's engine. Its own piece of work, after this season, judged by J1, J2 and C2
  under both hours (agreed by the Orchestrator).

## 6. The five questions, as answered by the Orchestrator (2026-12-26)

None went to Giorgio.

1. **A week traded on today's hours and saved or scored after the switch ends at Friday
   4:00 PM, the hours it was traded on.** The Planner's reading, agreed by the
   Orchestrator, from "the scoring window and the trading window are the same window,
   always" (2026-12-02). It is in the rules (Trading, "A week is scored on the hours it
   was traded on").
   - What the app does, read by both on main `98726e05`: a week with saved rows has its
     window stored with its games. When the hours in force give another window, the
     week-start and week-end jobs write nothing for it and say a person must decide
     (`_shared/week-select.ts`, `storedWindowStale`). So that week is never scored on the
     wrong hours. It stays unscored until the hours are put back.
   - The switch's checklist has one more line: no finished week is unscored, checked by a
     query before the statement (in, by the Orchestrator's account).
   - Putting the hours back is the recovery, and situation 1f.8 proves it. Put back
     before Sunday 14:35Z, the week is closed by the weekend repair run
     (`snapshot-week-end-heal-weekend`, Saturday and Sunday 14:35Z) and scored at Sunday
     15:00Z (`process-weekly-matchups-heal-sun`), about eleven hours before the 9:00 PM
     opening, and the switch can be made again that evening. Put back after Sunday's
     jobs, it waits for Monday 15:30Z and Friday's scoring. Both jobs are from
     `20270101000000_week_end_second_chances.sql`; this is from the migration's text and
     no run was seen. By their names the simulator fires them (`WEEK_JOBS`). A first
     version of this line said "not the same weekend": the Planner had read only
     `20261231000000`, and the Orchestrator corrected it.
   - **Accepted, not fixed** (the Planner's ruling): a week with no saved row and no
     scored game is moved to the new hours and closed on them
     (`snapshot-week-end/index.ts`, the exception to the stale-window refusal). That is
     the wrong close by the reading above. It needs the switch to land on an unscored
     week, which the checklist line prevents. Not played (section 7).
2. **Going back to `regular` is played, once.** It is also the recovery above.
3. **A small 23-hour part joins the nightly once the full set has passed.** Each half of
   the nightly stays well inside its 45-minute limit.
4. **The hanging request is its own piece, after this season.** It does not hold the
   switch unless the season shows a reason.
5. **The Claims report's day gets a rule and a check** once the server change is on main,
   after the push of 2026-12-29, in its own pull request. Done 2026-12-30: C11 to C13,
   pull request 826.

## 7. Not in this scope

- A switch made while a window is open under either set of hours. No function refuses it
  (the switch is kept light, 2026-12-02); the checklist is what prevents it.
- A switch that lands on a week with no saved row and no scored game (question 1).
- A stock with no trade in a whole week, or one that stops trading. The first keeps its
  matchup pending; neither has a ruling beyond the bought-out case, and the plan is owed.
- Many leagues at once on the long day (the edge-read cap), and random seasons.
- The app's screens. The simulator plays the server.
- The real supplier, any key, and anything in production.

## 8. As built (2026-12-30)

Written by the Planner after pull request 823 (`98c4aebc`, `sim/season-23h-tighter`).
What is on main the Planner read there. What ran and what it showed is the Test Lead's
account, from its message of 2026-12-30 after a run from 1:46 to 3:36 PM Pacific; the
Planner saw no report and ran nothing.

**Against section 4, on one commit of main, `98c4aebc`.**

1. **Every play ran on that commit: 40 seasons, no rule broken.**

   | Play (section 1) | Seeds | Result |
   |---|---|---|
   | The nightly's 21 plays with `--hours extended` | season 1 to 4, trading 5 to 8, claims 9 to 12, scoring 13 and 14, draft 15 and 16, access 17, faults 18, waits 19 and 20, outage 21 | passed |
   | `winter`, `spring`, `autumn` | 61 and 62 each | passed |
   | The switch | clean 31 and 35, in the playoffs 32, caught 33, back to today's hours 34 | passed |
   | The night outages and the claims jobs that do not fire (`night`) | 41 to 43 | passed |
   | The two suppliers that answer the other way | 46 (no night history), 47 (small quotes) | passed |
   | Added: `evening` | 51, 53, 54 | passed |

   The reports are in the one reports place and on the dashboard, as four entries:
   main-23h (36 seasons), main-23h-spring, main-23h-autumn, main-todays-hours.
2. **All 53 rules were checked under `extended`, and every situation of 1a to 1f came
   up.** How the Test Lead knows: it mapped the situations in the full set of 28 and 29
   December, and the 40 season logs on main have the same lines as that set's. The
   thinnest: a starting price taken from the last regular close (1a.3) happened once
   only, in outage 21, week 1.
3. **No rule is broken and the list of known failures is empty** (read by the Planner:
   `known_failures.ts`, `KNOWN = []`).
4. **The lines the reports print that sections 6 and 7 and the rubric's notes did not
   name.** By item 4 each was a finding until named. They are named here, with the
   Planner's reading that none holds the switch:
   - Two access doors with nothing behind them to test: `check_usernames`,
     `get_real_user_ids`.
   - Four scheduled jobs that never fire in the simulator: `enrich_symbols_10min`,
     `rank_top_movers`, `refresh_market_calendar_daily`, `refresh_symbols_daily`. They
     fill the stock list and the calendar from outside; the simulator seeds both.
   - Two stocks of outage 21 (first trade at 9:31 AM; first trade as the history
     requests run out) do not exist on the longer hours, because the claims have run
     the evening before.
   - Six waiting-claim situations were missing from one kind of league in waits 19, 20
     or outage 21. Under `extended` each came up in that kind of league in another of
     the three. **On today's hours one did not:** "a second choice that waits, won by a
     manager behind" came up in no budget league, only in the other kinds. A gap of
     the plays on today's hours, not of this scope. Closed on the Test Lead's branch
     the same day (its account; not on main yet): it now comes up in the budget league
     in waits 19 and 20. The cause was the scenario, which stopped trying once another
     league had it.
   - Jobs that keep no status row are not judged by J1 and J2. The report names each
     and the rule or test that holds it. For `draft_order_notify`, sending the phone
     notices is held by its own tests only.
   - Already named by the rubric: in faults 18, J4 and W8's order after a standings
     save that failed.
5. **The nightly's 21 plays on today's hours passed on the same commit.**
6. **Each new check fails on broken data, shown on the branch and not on `98c4aebc`.**
   Ten seasons with a planted mistake on 2026-12-29: nine caught (three on the switch,
   four on the night outages and the claims job, two of three on the evening). The
   tenth is harmless: the app cuts those trades in two places and the planted mistake
   removed one. Five more were planted on 2026-12-30 and the checks tightened that
   day (`3e18ce6b`) caught all five. The older checks caught two of them as well (a
   claims function that refuses for a whole window; a Sunday scoring run that is
   skipped), so the tightening adds three. All of this ran on the branch's code before
   the merge.
7. **The same seed gave the same season twice** for all five switch plays (31 to 35)
   on `98c4aebc`, logs included.
8. **Reported** to the Orchestrator and to the Planner.

**Built differently from this plan.**

- The night outages are a play of their own, `night` (two weeks), not the `outage` week
  with its breaks moved. `outage` also runs under `extended`, with its breaks timed
  from the opening in force. `night` also holds the three cases of a claims job that
  does not fire (section 5).
- `evening` is added: three weeks at the hard minutes of 1a to 1d (7:59:58, 8:30,
  8:59:30 and 9:00:03 PM).
- **The second other-way supplier changed with his ruling on quote size** (2026-12-28,
  "yes, drop the $1,000 check"). Section 3 says "No overnight quote shows 100 shares a
  side. Every stock then waits at night." With no size floor that no longer follows.
  `--supplier small-quotes` now answers every overnight quote for one to four shares,
  or with nothing on one side, and the small ones are as good as any other
  (`added_hours.ts`). So it plays that small quotes trade, not that every stock waits.
- The three switch plays are `switch`, `switch-playoffs` and `switch-caught`; going
  back is `switch` or `switch-playoffs` started with `--hours extended`.
- Not built, as agreed: the price request that hangs (section 5).

**What the 23-hour plays changed in the app.** Three faults, all found before the
season's own branch and fixed in the app: pull request 793 (a draft pick is priced as a
trade is), 794 (the weekend repair jobs), 808 (a buy at the exact instant the week
opens). Pull request 819 came from the supplier's real reply and a review, not from a
play. The season's own plays found no fault in the app.

**Still open.**

- **The nightly holds no 23-hour play yet** (question 3 of section 6). Read by the
  Planner on main `28a20f9c`: `nightly.ts` lists the 21 plays and
  `simulator-nightly.yml` passes no `--hours extended`.
  - **Chosen by the Test Lead, 2026-12-30, not on main:** ten seasons as a third job
    with its own 45-minute limit. All ten passed on its branch at `ed3263a4` (its
    account). Seconds for each on its Mac:

    | Play | Seed | Seconds |
    |---|---|---|
    | waits | 24 | 317 |
    | evening | 51 | 247 |
    | faults | 27 | 70 |
    | draft | 22 | 63 |
    | night | 41 | 63 |
    | switch | 31 | 61 |
    | switch-playoffs | 32 | 61 |
    | switch-caught | 33 | 52 |
    | scoring | 26 | 21 |
    | trading | 25 | 17 |

    Together 5.5 minutes, three at a time. Its estimate for GitHub: about 10 minutes,
    about 18 on the slowest night so far.
  - Left out: a whole 23-hour season, because one alone could come close to the
    45-minute limit. The whole seasons on the longer hours stay a run by hand.
  - This part does not count toward "every rule is checked": every rule must still be
    checked in the nightly's plays on today's hours.
  - **On main since 2026-12-31** (pull request 832, `080d8cbd`). Read by the Planner
    there: `nightly.ts` has a third part, `longer`, with those ten seasons, and
    `simulator-nightly.yml` a third job, "Play the 23-hour day", with its own
    45-minute limit. Its first scheduled run is Friday 2027-01-01 at 10:00Z (the
    Orchestrator's account).
- **Closed 2026-12-30: the Claims report rules.** C11 to C13 are on main as pull request
  826 (`28a20f9c`), with the note that the report's number needs no rule of its own.
  They are not among the 53 rules of item 2, which was counted on `98c4aebc`; main's
  rubric now has 56.
- The price request that hangs: its own piece of work.
  - Done 2026-12-31 (pull request 832): the plays `hanging` and `hanging-opens` are on
    main. A request that never answers is played over a draft's first turns, Monday's
    open, trades and Friday's close; a run the server would stop is stopped after a
    set time, which the simulator's own notes call an assumption nobody has measured.
    It found the three app faults of 2026-12-30 (the run limit, the first week scored
    from the draft price, the week scored a week late). Neither play is in the nightly
    yet (the Orchestrator's account).
- **Added the same evening: one known failure, so item 3 is open again.** Not on
  `98c4aebc`'s plays, which stand. On the first-week fix (`079e66be`, not on main) the
  Test Lead played a supplier that hangs across the week's opening for about a day:
  the games wait, as they should, and are scored a week late (W3), on today's hours and
  on the 23-hour day (`sim/hanging-prices` @ `0969cd89`; its account). The Planner's
  reading is that "never a week late" holds, and the remedy is a week-start repair run
  mid-week (PRODUCT_RULES, Trading, "A game that waited is still not to be scored a
  week late"). The season is done again when that run is on main and the play passes
  with the list of known failures empty.
  - 2026-12-31: the first-week fix is on main (pull request 829, `81924ca5`). The
    repair run is built and reviewed on a local branch
    (`feat/week-start-midweek-repair`), not on main and not pushed.
  - 2026-12-31, later: the repair run is on main (pull request 830, `e1875962`) and
    its migration is pushed (the Orchestrator's account). Item 3 stays open until the
    play of the hanging opening is on main and passes there with the list of known
    failures empty.
  - **Closed 2026-12-31: item 3 holds again.** The play is on main with pull request
    832 (`080d8cbd`) and the list of known failures is empty (read by the Planner:
    `known_failures.ts`, `KNOWN = []`). On that commit the Orchestrator played
    `hanging` 1 on today's hours, and `hanging-opens` 2 and `waits` 24 on the 23-hour
    day: no rule broken (its account). Not done on that commit: the whole set of 40
    seasons, which passed on `98c4aebc`. From now the ten 23-hour seasons run every
    night.
    - The Test Lead's own play on that commit, the same day: `hanging-opens` seeds 1
      and 2 on today's hours and on the 23-hour day, 4 of 4 with no rule broken, and
      all 32 first-week games scored on time in each (its account). Not played: an
      outage that lasts past Friday's last repair try; the check has no allowance for
      it, and gets one only with such a play.

**What this does not show.** That the real supplier behaves at night as the made-up one
does. Every report says what is measured, what is assumed and what is invented, and the
measuring runs stay open (price spec, section 9). Nothing here is the switch: the
setting in production stays `regular`, and the day is Giorgio's.

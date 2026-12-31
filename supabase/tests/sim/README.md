# The league simulator (stage 1 and the first part of stage 2)

Plan: `docs/plans/2026-12-21-league-simulator-and-rubric.md`. Rules: `docs/testing/RUBRIC.md`.
All of this is test code. Nothing here is imported by a function or deployed.

**What it does.** Builds a throwaway database from every migration, puts ONE clock under the real
handlers and the SQL, and plays a league the way managers do: sign up, create, join with the invite
code, a draft that starts by itself, picks (one manager never shows up, so the auto-pick runs), a
mid-week swap and sale, a stock sold and bought back, Friday's close, scoring. Every action goes through a door the app uses (a
signed-in manager's own client, row rules in force); every scheduled job fires from the `cron.job`
table on the simulated clock. Then it checks W1, W4, J1, O7 and O1 and writes a report.

**Six scenarios.** `week` (the default, the pull-request smoke test): one league, one scored week.
`season` (the nightly): six managers, five weeks and a four-team playoff to a champion, then "run it
back"; every week they swap, sell, buy, claim (two on one stock), cancel, reorder and try what they
may not; one leaves and rejoins before the draft and one deletes their account mid-season. It also
checks J5, J6 and S2. `trading` (also nightly): one week in an equal-stakes, a budget and a price-tier
league, with what each must refuse (over budget, outside the slot's prices, no slot free, no price,
market closed). `claims` (also nightly): the same three leagues claiming on four nights, so that a claim
is won, lost, failed, void and cancelled at least once each, a stock opens late, and the order is reset
after week 1. `scoring` (also nightly): two whole seasons side by side, five managers with byes and a
three-team playoff, and four managers with a four-team one, where some stocks are given a week's prices so
that games end level to the cent, level on percent as shown, or on the seed. `draft` (also nightly): six drafts
on one Sunday: a saved order with a pick just inside the grace and one just past it, a budget with no room to
spare, price ranges and a category with two managers away (one left a queue), an order never saved and no prices while a missed
turn of a manager with a queue waits, three managers (postponed, then put right and started at a new time), and a price range no stock
is in (postponed, never started). `access` (also nightly): one league from before its draft to its next season, and
at seven moments someone signed out, two outsiders, a manager and the commissioner try every table, database
function and edge function there is (about 11,000 tries), for P1 to P4. `faults` (also nightly): one season where
something breaks every week (prices, or one kind of database request), played beside the same season with nothing broken,
for J2 to J4; the list of breaks is at the top of `scenario_faults.ts`. `switch`, `switch-playoffs`
and `switch-caught` (each also nightly, once) change the hours in force over a weekend with a season running, from today's hours to the 23-hour day,
or back with `--hours extended` (`switch` and `switch-playoffs`); what happens on that weekend is at the top of `scenario_switch.ts`. `night` (also nightly; only with `--hours extended`) is
two weeks of evenings on which the prices fail or the claims job stops; the list is at the top of `scenario_night.ts`. `evening` (the same) is three weeks of one league at the minutes that day shuts and
opens: 7:59:58, 8:30, 8:59:30 and 9:00:03 PM; its list is at the top of `scenario_evening.ts`. `hanging` is one week in which the supplier takes a
request and never answers: over a draft's first two turns, Monday's open, two managers' trades and Friday's close with all its retries; the list is at the top of
`scenario_hanging_week.ts`. A run the server would stop is stopped after `SERVER_CUT_MS` (`hanging.ts`), an assumption nobody has measured. `hanging-opens` is the same week
with prices gone from Monday's open until Tuesday's last retry, and two weeks more: some leagues have no opening prices until
`snapshot-week-start-heal` saves them midweek. With an even seed they stay gone until after that job's first run on Wednesday, and two managers trade before
Thursday's run saves what everybody held at the open. Neither is in the nightly run. `outage` breaks the prices from the opening of the
hours in force: 9:30 AM today, 9:00 PM the evening before on the 23-hour day. Every scenario checks the draft rules D1 to D9 on every league it has, the
trading rules O2 to O6 and O8, the claim rules C1 to C8 on whatever claims it makes, and the scoring and
season rules W2, W3, W5 to W10, S1 and S3 to S5 on whatever it scored. The report names every rule of the rubric that was not checked.

A bot action that does not end as the scenario expects is reported as `ACT`. That is an expectation
of the scenario, not a rule of the rubric. `GATE`, `CLOSE` and `READ` are the same
kind of thing. `GATE`: a request the stand-in could not answer as production would (an unknown shape or
address, or a column, table or function that is not there; `Rest.gaps` in `harness.ts`, with one named
exception). `CLOSE`: a stock held at the week's close has a closing price on its snapshot row. `READ`: on the
23-hour day a week job never gives up on an answer for many stocks and reads them one by one (the prices come out the same,
so nothing else would show it).

| File | What |
|---|---|
| `boot.ts` | Import FIRST. Installs the one clock (deterministic), the fake env, and `seedRandom`. |
| `sim_clock.ts` | Swaps `globalThis.Date` (`new Date()` and `Date.now()`); PGlite's `now()` follows it. |
| `price_world.ts` | The price supplier: every stock's trades and quotes from the seed, served as Alpaca's replies. Faults (`timeout` answers at once, never sleeps); `unpriced` stocks have no price at all for a while, and a name that is not one of the world's stocks never has one. |
| `harness.ts` | The gateway: PostgREST over PGlite (as `anon` / `authenticated` with the caller's claims / `service_role`), GoTrue's user lookup, password proof and admin delete, `/functions/v1/<name>` served in-process by the real handler. |
| `world.ts` | One world: database, clock, price world, gateway, scheduler. |
| `scheduler.ts` | Reads `cron.job` (retry jobs created at run time included) and fires it. The 2-second sweep runs on its real cadence while a draft is open, and once at every other step otherwise; the every-minute claim jobs likewise, on their real minute only while a claim is waiting at or near an open. |
| `scenario_one_league.ts`, `scenario_season.ts`, `scenario_trading.ts`, `scenario_claims.ts`, `scenario_scoring.ts`, `scenario_draft.ts`, `scenario_access.ts`, `scenario_faults.ts` | The one week; the whole season; the trading week; the claims week; the two seasons with level weeks; the six drafts; who can do what; the season where something breaks every week. |
| `rubric_checks.ts`, `trading_checks.ts`, `claim_checks.ts`, `score_checks.ts`, `draft_checks.ts`, `report_checks.ts` | The checks, worded as the rubric words them; the trading rules (O2 to O6, O8) are in the second, the claim rules (C1 to C8) in the third, the scoring and season rules in the fourth, the draft rules (D1 to D9) in the fifth, the Claims report (C11 to C13, and P2 for its two reads) in the sixth: read as every seat and as a stranger after each claims run that ended a claim, and at the end. |
| `access_rules.ts`, `access_checks.ts` | Who can do what (P1 to P4): how a try is judged and what to send; the doors, read from the database, and the trying. |
| `job_checks.ts` | J2 to J4: what each job had to do and left undone, worked out from the data and never from the job's own reply. |
| `report.ts`, `run.ts`, `run_season.ts` | The report folder and the command line. |
| `rubric_checks.test.ts`, `trading_checks.test.ts`, `claim_checks.test.ts`, `score_checks.test.ts`, `draft_checks.test.ts`, `access_rules.test.ts`, `job_checks.test.ts`, `report.test.ts` | Fast, no database: the checks on hand-made weeks, ledgers, claims, seasons and drafts, the list line. |
| `sim_smoke.test.ts` | The PR smoke set and the checker's own proof (each check fails on broken data). |

**Run.**

```
deno run --frozen --allow-read --allow-env --allow-write=local/test-reports --allow-run=git \
  supabase/tests/sim/run.ts --seed 1 --scenario season        # about 4 minutes on a laptop
deno run --frozen --allow-read --allow-env --allow-write=local/test-reports --allow-run=git,deno \
  supabase/tests/sim/run.ts --seeds 1,2,3,4 --scenario season --with trading:5,6,7,8+claims:9,10,11,12+scoring:13,14+draft:15,16+access:17+faults:18 --kind nightly   # one process per seed
SIM_RUN=1 deno test --frozen --allow-read --allow-env --allow-write=local/test-reports supabase/tests/sim/sim_smoke.test.ts
```

`--out DIR` puts the report folder somewhere else (allow writing there). A report folder that is
already there is never written over: the new run takes the next free name.

**The nightly** plays three parts side by side (`nightly.ts` lists them): `seasons` and `rest` on today's hours, and `longer`, ten
seasons on the 23-hour day or over a change of hours. `run.ts --part longer` plays that one alone. Every rule must still be checked on
today's hours; the third part does not count for that. It has no whole `season`: on GitHub one can take over five times a laptop's time.

**Replay a failure.** Every failure page ends with `deno run --frozen --allow-all supabase/tests/sim/run.ts --seed N`
(plus `--scenario season`, `trading`, `claims`, `scoring`, `draft`, `access` or `faults`).
The same seed and the same code give the same season, line for line (`SIM_DETERMINISM=1` checks it).

**Traps (each cost time once).**
- The clock goes in once, before any handler loads; never restore and reinstall mid-run.
- Timers are real. A slow supplier is a request that fails at once as a timeout, never a sleep.
- Each world loads its own copy of every handler's `index.ts` (`?sim=<tag>`): the quote handler's
  cache is stamped with `Date.now()` and a world that starts earlier would be served another world's price
  (`world_isolation.test.ts` shows the leak and the fix).
- The database carries five extra things a migration does not: `sim_audit_matchup` (a trigger that records
  every write of a matchup's score), for W1; `sim_audit_claims` (triggers that record every change to a
  claim and every state of the claim order, which the app's own tables overwrite), for C1 to C8; `sim_audit_draft_date` (every draft date a league has had: the app clears it when a
  manager leaves), for S4 and D1; `sim_audit_draft_order` (every order a league has had: the app rewrites it in
  place until it locks), for D6; and `cron.job.username` (pg_cron's own column, which the shared stand-in table lacks and
  `purge_cron_run_details` reads).
- A time read from the database comes back as a Date. Read it with `instant` (`price_world.ts`): `Date.parse` of
  a Date goes through its text and drops the milliseconds, which hid a pick made half a second past the grace.
- To pick just after a clock runs out, the scenario moves the time in steps shorter than the 2-second sweep.
  One longer step lets the sweep take the turn first, and then nothing late was tried.
- A manager is turned away after 60 pick requests in a minute (status 429). One who tried every stock from the
  dearest down met that on some seeds (905): a simulated manager tries a few, as a person would.
- D1 knows a draft cannot start from its managers (fewer than four), or because the scenario said so
  (`world.cannotStart`). Any other postponement is a finding.
- Not played: a commissioner's own draft controls, a turn with no stock that fits, and a stock whose saved price is
  far from its live one (D7 compares live prices, and in these drafts the two are the same).
- A door counts as checked for P1 to P4 only if somebody who may use it gets something from it at the same moment;
  the rest are listed under "Not played". An empty table is lent one row while the tables are tried.
- A new edge function has to be added to `EDGE` in `access_rules.ts`, and a new kind of argument to `argFor`. Until
  then the run says so (`RUN`). A new table or database function is tried by itself.
- Postgres looks at a key or a limit only after the row rules, so a write stopped by a constraint had already got in.
  `endingOf` counts it as let through.
- In `faults` every break must hit something and leave work undone, or the run says so (`RUN`). If the app changes how it
  asks the database for something, change the pattern of that break in `scenario_faults.ts`.
- While a break keeps the standings from being saved, W7 to W9 allow a manager's row to be as it was before that run,
  and nothing else. The next run that is not broken must have it right. No playoffs may start and no season may
  finish meanwhile (W8). The season plays the first; only the hand-made test has a season finishing on old standings.
- Every moment, day and week is answered by the hours in force then (`PriceWorld.hoursAt`), never by the hours a run began with. A week that
  began under other hours than those in force now is caught (`PriceWorld.caught`): J3 does not count its job's firings and W3 passes over
  its runs until the hours are put back, a closing price saved meanwhile fails W2, and a week never put back ends as a week late (W3).
- A claim whose day passed without a run (`missed_run` before 2026-12) is moved to the next opening. `night` plays it: no request reaches the claims
  function for a whole day (`Scheduler.stops`). Moving it is right only when the job tried and every try was lost; with no try at all C2 fails.
- On the 23-hour day the made-up supplier answers some things nobody has measured on the real one, or only on one night. Every such report says which. `--supplier
  no-night-history` and `--supplier small-quotes` play two of them the other way. A whole season on that day also makes one held stock, and one
  that is claimed, trade from 9:30 AM to 4:00 PM only (`AddedHours.shutFrom`).
- With `claims_run` alone stopped nothing is moved: 15 minutes after the opening `claims_run_check` calls the claims function itself.
- A stock the supplier leaves out of its answers (`left_out`) looks to the app like one with no price. Its claim may wait, and a run that leaves it
  waiting may say `success`.
- The price supplier fails twice in `order never saved`: once for everything, and once only for the requests for one
  stock at a time (`/stocks/snapshots` still answers), which is when an app that tests the supplier with a batch
  request can take a failing supplier for twenty dead stocks.
- `price ranges` has a category of only five stocks for its four managers. The commissioner takes two; an absent
  manager has queued two more, and an app that lets them have both leaves somebody with a slot nothing can fill. D7
  also looks at which slot a stock went in: the right stock in the wrong slot does the same harm.
- P4 wants a commissioner's action refused for WHO asks. "Not yet" or "already done" fails it: nobody looked at who
  asked, and the same request may go through an hour later.
- The scenario holds the sweep back to try a late pick, then runs it itself. Left to its next tick, the auto-pick
  would look slower than the app is.
- A budget pick must keep back what the manager's other slots cost AFTER the others have taken the cheapest
  stocks, not the cheapest there are now (Rules, Draft, "Which prices"). D5 and D7 work that out themselves.
- O5 is a manager's own trade; a claim's trades are C8's (its run writes a minute after the opening price).
- C3 compares everything a manager can read just before and just after someone else's claim. Some answers
  carry the time, so the clock may move before the first look, never between the two.
- Claims asked for at one instant have no "first": `scenario_claims.ts` lets three seconds go by between
  two claims, or an app that serves whoever asked first would pass C4.
- C6 asks whether a failed claim's reason was TRUE when its turn came, not only whether the claim had to fail. A
  claim that ended for a reason claim_checks.ts does not work out is reported as "not judged" and not counted; one
  that ended `missed_run` is a finding. A reason no rule names does not excuse a claim that should have won: that is a finding.
- The ranking rule is worked out once, `rank` in `score_checks.ts`; C4 and W8 both use it. A game's winner comes
  from its stored result: a week level on dollars and won on percent is a win, not a tie.
- S3's order is made on the phone, so the check runs the phone's own code (`apps/mobile/lib/game/`) on what the
  server answers. That code is loaded as one text with its imports taken out; an import it starts to need from
  anywhere else stops the check with an error.
- `PriceWorld.pin` gives a stock one price for a time still to come, never for one that has begun: a price
  somebody has read must not change.
- A live buy that a waiting claim stops may be told only what a stock nobody claimed would be told, and it has to be
  TRUE. `checkBlocks` works that out as if the trade were a claim of that moment. A new word in record-trade is a C3
  finding until it is added to `REFUSALS` with the test of its truth (`so`). One word is not fully checked: `trade_conflict`
  passes when anything at all was traded in the league within a second. The app compares every trade of the league, so
  anyone's may be the cause, but it gives up only after losing three times, or to a change of the rules, and neither is looked for.
- C9 counts blocked buys and blocked sales apart: `waits` says `RUN` when no buy, or no sale, was stopped by a claim alone.
- Not played: a claim still waiting when the season ends. By hand only (`claim_checks.test.ts`): once the last playoff
  week is over every claim ends `season_completed` at once, whatever its price, and before that none may.
- Of a run's requests for one stock, `leftUnread` counts to the cap only those made because a shared request that named
  the stock was refused. An opening's own request for a lone stock spends no cap.
- The trading and claims weeks must be playable on ANY seed. `PriceWorld.spreadPrices` gives every price range
  enough stocks (left to chance, the app rightly postpones the price-tier draft on some seeds: it counts only the
  stocks 10% inside a range). Who makes a planned move is whoever can, in the scenario's order of preference. A
  move nobody can make in one league is a "Not played" line in the report; a situation that came up in no league
  is a finding (`RUN`).
- A `waits` season on a seed picked at random often ends in such a `RUN` finding, and that is meant: who can play a part depends on
  what everyone holds, and a case nobody could play must not read as a pass. Seeds known to play every case: 19 and 20 on today's
  hours, 24 on the 23-hour day (the nightly's). Known not to, on the 23-hour day: 1 and 3, two cases each. To tell chance from a fault, look the case up in
  the season's log: `not played` means nobody could play it on this seed; `DID NOT COME UP` means it was played and ended another
  way, which can be the app. A nightly seed that stops playing a case is a check lost: find out why, or choose another seed.
- A refusal can hide a missing rule: a full roster with no cash is refused for the cash. To test one limit,
  the scenario has to make it the ONLY thing in the way (`scenario_trading.ts`, "buy a stock too many").
- `week_snapshots` has one row per manager, week and stock. A stock sold and bought back in one week
  keeps its week-start row and gets no mid-week row; that is right, its trades are scored.
- The overnight quotes made here are never crossed (the bid above the ask), dated ahead of the clock or without a time, so the simulator's
  own rule (`judge` in `added_hours.ts`) does not say what those are; the app's tests in `_shared/price-state.test.ts` do.
- `index.md` has one line format, `indexLine` in `report.ts`; the Test Lead's tool rebuilds the same list.

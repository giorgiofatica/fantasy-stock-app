# The league simulator and its rubric

**Status:** APPROVED TO BUILD by Giorgio, 2026-12-21: "yes, approved, hand it to the
Orchestrator". He asked for it that day ("write the plan for the league simulator and
rubric"; his words are in PRODUCT_RULES, "How decisions get made", "Checking is
automated"). Code facts below were read on `main` @ `c8308baf`; nothing here was run by
the Planner. The rubric is written: [`../testing/RUBRIC.md`](../testing/RUBRIC.md).

**What it is for.** Today a whole league is only ever played by hand, on a phone, in real
time. This plan builds a program that plays whole leagues by itself, checks a written list
of rules after every step, and writes a report a person can read in a minute. It runs on
every pull request and every night, with nobody watching.

**What he asked for, in his words:**

- "a lot of automated stress testing ... testing that doesn't involve me having to manually
  go in and make a league"
- "Maybe we create benchmarks, we create a rubric"
- "I don't want to have to oversee every single test"
- "have these tests running while we're working on other things"
- "I want each test to have like a report ... a testing report folder ... logs with more of
  the nitty gritty, as well as like a clear kind of report that's easy to digest."

## 1. What exists, and the gap

| What | Where | What it proves |
|---|---|---|
| About 590 test files on every pull request | `supabase/tests`, `supabase/functions`, `apps/mobile/tests-deno`, `apps/web` | One rule, one handler or one screen's layout at a time |
| Every database change loaded into a throwaway database | `supabase/tests/full_chain.ts` | The real schema, with stand-ins for the scheduler, outbound requests and the secret store |
| The real server handlers run against that database | `supabase/tests/snapshot_window_handlers.pglite.test.ts`, `cron_status_handlers.test.ts` | Two or three handlers at a time, each request as the server's own role |
| A clock that can be set | `supabase/tests/virtual_clock.ts` | SQL that reads the time, at a chosen moment |
| The old season runner | `scripts/simulation-test-runner.mjs`, `docs/testing/SEASON_SIMULATION_TEST.md` | 22 league shapes through scoring and playoffs. It runs against **production** with two secret keys, seeds snapshot rows by hand, and skips the draft, trades, claims and both snapshot jobs. Last changed 2026-09-29. |

**The gap.** Nothing plays a league the way managers do: join, draft, buy, sell, claim,
week after week, with the scheduled jobs firing at their real times. Every bug in
CLAUDE.md's two long lists (partial state; success signals that lie) lived in the space
between two steps, and that space is what a single-step test cannot see.

## 2. What gets built

One program, the simulator, made of six parts. All of it is test code under
`supabase/tests/sim/`. It is never imported by a function and never deployed.

1. **The world.** A throwaway database built from every migration (`full_chain.ts`), and
   one clock that both the handlers and the SQL read. The simulator moves the clock; a
   12-week season takes as long as the computer needs, not 12 weeks.
2. **The doors.** The real handlers from `supabase/functions/`, loaded unchanged, reached
   the way the app reaches them: a signed-in manager's request runs as that manager, with
   the row rules in force; a scheduled job's request runs as the server. Today's test
   stand-in runs everything as the server, so a permission mistake cannot show. That is
   the first thing to extend.
3. **The scheduler.** It reads the jobs the migrations leave scheduled (the `cron.job`
   table) and fires each handler when its real schedule says so on the simulator's clock.
   Job timing is therefore under test, not assumed. The "week scored a week late in
   winter" finding of 2026-12-18 is the kind of bug this catches. The real scheduler does
   not exist in the throwaway database; the test stand-in for it keeps the same table. The
   simulator reads that table as the migrations and the running code leave it, and calls
   the handlers itself. It reads the table, not the migration files, because one-time
   retry jobs are scheduled while the code runs and appear nowhere else.
4. **The price world.** A stand-in for the price supplier. For each run it invents every
   stock's trades and quotes minute by minute from the run's seed number, and answers
   every request the handlers make from that one invented history. It can also misbehave
   on purpose: a quiet stock with no trades, a refused request, a slow one, a key that
   stops working.
5. **The managers.** Bots that play through the doors: create a league, join, draft, buy,
   sell, place and cancel claims, leave, delete an account, renew. Some bots play
   normally. Some try things they are not allowed to do, and the check is that they are
   refused. Bots are test tools only, as ruled.
6. **The checker and the reporter.** After every step the checker tests the rubric
   (section 3). At the end the reporter writes the report and the logs (section 5).

**Replay.** Every run has a seed number. The same seed and the same code give the same
season, step for step. A failure names its seed and the one command that replays it.

## 3. The rubric

The rubric is the list of things that must always be true. It lives in one reviewed file,
`docs/testing/RUBRIC.md`, written by the Planner before the checks are coded. Each rule
has a short id, one plain sentence, and the ruling or code it comes from. A report names
rules by id. A rule with no ruling behind it is a question for the Planner, not a guess.

**[`../testing/RUBRIC.md`](../testing/RUBRIC.md) is the list that counts** (written
2026-12-21, 44 rules, with different ids). What follows is the sketch Giorgio read before
approving, kept for the record. The 12 checks of the old runner are carried over.

**Draft**
- D1. No stock is picked twice in a league.
- D2. Every draft that starts finishes, including when managers let the clock run out.
- D3. Picks happen in the order the league's draft mode sets.

**Money**
- M1. No buy or sell goes through without a current price, and the refusal says so
  (Giorgio, 2026-12-18).
- M2. A fill is at the price world's price for that stock at that moment.
- M3. Each manager's holdings and cash equal what their picks and trades add up to.
- M4. A roster never goes over its slots.

**Claims**
- C1. A manager cannot read another manager's claims (claims are blind).
- C2. Every claim ends: won, lost or cancelled. None is left waiting past its run.
- C3. Claims run at the times the schedule in force sets.

**Weeks and scores**
- W1. Every matchup is scored exactly once.
- W2. Every manager is scored on their whole portfolio, never on part of it.
- W3. A week is scored at the first scoring run after it ends, never a week late.
- W4. Each score equals the simulator's own separate calculation from the price world and
  the trade list.
- W5. Standings add up: wins, losses and ties match the scored matchups, league-wide.

**Season**
- S1. Playoffs are seeded from the final standings.
- S2. Every season ends with a champion and a runner-up, and they match the final.
- S3. A renewed league carries its members into the new season.

**Jobs**
- J1. Every job run ends with an ending status. None is left at `running`.
- J2. A job that had work to do and did none is reported as a failure, not a success.
- J3. Nothing is refused forever: a refusal clears within a set number of firings once
  its cause is gone.
- J4. After a fault ends, the league reaches the same result as a run with no fault.

**Who can do what**
- P1. A manager cannot change another manager's rows.
- P2. Someone outside a league cannot read its data.
- P3. Someone signed out learns only what the invite preview allows.

W4 and J4 are the two that matter most. W4 means the simulator does not trust the app's
own arithmetic. J4 is the general form of CLAUDE.md's partial-state family: whatever goes
wrong in the middle, the end result must be the same.

## 4. Scenarios, stress and benchmarks

**Scenarios** are named, fixed situations. Each one runs on today's hours and on the
23-hour hours.

- The 22 league shapes of the old runner (sizes, odd counts, playoff sizes, extra weeks).
- A plain season: 8 managers, every week has buys, sells and claims.
- A large league at the size limit, full rosters.
- Quiet stocks: rosters made mostly of stocks that rarely trade.
- A manager who only ever buys mid-week. A manager who stays in cash.
- A market holiday on a Monday. A week in which the clocks change.
- The supplier fails at the week's end; refuses requests; goes slow.
- A manager tries to leave mid-season and is refused. An account is deleted mid-season.

**Random seasons.** On top of the fixed list, a batch of seasons where the size, the
bots' choices and the supplier's faults all come from the seed. These find what nobody
thought to write down.

**Stress** means volume: many leagues in one database at the same time, so limits show
before real leagues reach them. What is measured is counts, which are exact: supplier
requests per job run against the plan's 200 a minute, database requests per job run, and
how many leagues one job run finishes. Seconds are not measured. The throwaway database
is not production's, so its speed says nothing about production's.

**Benchmarks.** Two kinds.

- *Of the app:* the stress counts above, tracked from run to run. A jump is reported.
- *Of the simulator itself:* a list of bugs this project really had, each put back on
  purpose. The simulator must fail on every one, on the rule expected. A checker that has
  never failed proves nothing (CLAUDE.md, the architecture map's own grading bug). The
  first list: the four snapshot and scoring partial-state bugs; a job status left at
  `running`; a failed season completion reported as done; job times that score a week
  late in winter; a request cap inside a league that never finishes; a buy filled at an
  old price; a lock-down that left a function callable.

## 5. Reports

Every run writes one folder. Runs on this Mac write under `local/test-reports/`, which is
never committed. Nightly runs on GitHub attach the same folder to the run and show
`report.md` on the run's page; the Orchestrator copies it into the same local folder.

```
test-reports/
  LATEST.md                       the newest report
  index.md                        every run, newest first, one line each
  2026-12-22-0200-nightly/
    report.md                     the one-minute read
    summary.json                  the same facts, for tools
    failures/0412-W3.md           one page per failure
    logs/season-0412.txt          every step, in plain words
    logs/season-0412.jsonl        every request and reply, in full
```

**`report.md`, the one-minute read.** In this order: the result in one line; what failed,
each in plain words with its replay command; what passed, by scenario; the rules checked
and how often; the stress counts. Shape:

```
# Simulator run: nightly, 2026-12-22 2:00 AM PT
FAILED: 1 of 214 seasons broke a rule.
Code: main @ c8308baf. Hours: today's and 23-hour. Took 6 minutes.

## What failed
1. Week 7 was scored a week late (rule W3)
   League "Sim 0412": 10 managers, 23-hour hours, winter clock.
   The week ended Fri 5:00 PM PT. Its closing prices were written Mon 7:30 AM PT.
   The next scoring run was the following Saturday.
   Replay: deno task sim --seed 412
   More: failures/0412-W3.md

## What passed
| Scenario | Seasons | Passed |
| Plain season | 20 | 20 |
| Quiet stocks | 20 | 19 |

## Rules checked
| Rule | Times checked | Broken |
| W1 Every matchup is scored exactly once | 9,416 | 0 |
| W3 Never scored a week late | 2,354 | 1 |

## Size and load
| Measure | Largest seen | Limit |
| Price requests in one job run | 118 | 200 a minute |
```

**A failure page** says which rule broke, for which league, week and manager; what the
rule expected and what was found; the steps just before it, in plain words; and the
replay command.

**The logs.** The `.txt` log is one line per step in plain words, with the simulator's
clock ("Mon 6:31 AM PT: Bot 3 buys 10 ABCD at 41.20: filled"). The `.jsonl` log holds
every request and reply in full. A failed season keeps both. Passed seasons keep the
`.txt` log; nightly runs keep full logs for failed seasons only, to stay small.

**Nothing real goes in a report.** Names, emails, leagues and prices are all invented,
and the keys are the fake ones the tests already use. The repository is public, so its
run pages are too.

## 6. Running by itself

Giorgio asked on 2026-12-21: "will these tests only be ran when I ask, or will they be on
a schedule?" Both. Three of the four ways below need nobody to ask.

| When | What runs | Who starts it |
|---|---|---|
| Every pull request | A short set: a few leagues, a few weeks, both hours. A failure blocks the merge. It must add no more than about three minutes. | Nobody; GitHub |
| Every night | Everything: the fixed list, the random batch, the stress run and the known-bug list, on `main`. It runs on GitHub's computers, so no Mac needs to be on. | Nobody; GitHub |
| Before every release | The same full run, on the exact code about to go out. A release step does not start until its report is clean. | Nobody; it is a step of the release |
| On request | Any of it, or one season replayed from its seed number. | Giorgio asks; the Orchestrator or a worker runs it |

- **Who looks:** nobody, while it passes. The Orchestrator reads the nightly result each
  morning and tells Giorgio in one line only when something failed.
- **A failure** is handled like any failing check: the Orchestrator replays it, a worker
  fixes the app or the rule, and the report of the fixed run closes it.
- **Changed 2026-12-22: the Test Lead has these jobs.** Giorgio asked for one chat that
  owns the automated testing ("i dont want the orchestrator bogged down with handling
  it") and approved its brief, [`../testing/TEST_LEAD.md`](../testing/TEST_LEAD.md),
  the same day. Where this section says the Orchestrator reads the nightly result, runs
  a request or replays a failure, read the Test Lead. An app fix still goes to a worker
  through the Orchestrator, and a rule question to the Planner. The Test Lead also
  builds stages 2 to 4 itself (section 8), keeps every report in one folder
  (`/Users/giorgio/fantasy-stock/local/test-reports/`), and keeps a private dashboard
  that is updated after every run of every named test.

## 7. What it does not cover

- The real scheduler, outbound requests and secret store. The simulator uses stand-ins.
- The real supplier's replies. The price world answers in the shape the code expects; a
  real reply of a different shape is invisible here. The measuring scripts stay.
- Deploys, and the difference between the throwaway database and production's.
- Two requests at the very same instant. The throwaway database handles one request at a
  time, so the simulator can order requests any way it likes but cannot truly overlap them.
- The app's screens, and anything only a phone shows. See section 9.
- Whether something looks right. Design picks stay Giorgio's.

A test-only copy of the real backend would cover the first three. Creating one is
Giorgio's alone, and it is not part of this plan.

## 8. Build order

Each stage is one pull request, test code only, unless stage 1's first task says otherwise.

1. **The world, the doors, one week, and the schedule.** First task, before anything else: prove one
   clock for the handlers and the SQL. The handlers read the time 86 times
   (`new Date()` 54 times in 20 files, `Date.now()` 32 times in 11), and `virtual_clock.ts` moves only
   `Date.now()`. This task is a short trial that **ends in a written finding** before
   anything is built on it: how the handlers' time is moved, how the SQL's time is moved,
   and any path that follows neither. Three points from the Orchestrator's review
   (2026-12-21):
   - Aim for no change to any function. Move the whole `Date` object in the test (the
     standard library's fake time does), not only `Date.now()`. A change to shared
     function code means deploying every function that imports it.
   - The SQL half is the one to prove. `virtual_clock.ts` records that the database's
     `now()` followed a replaced `Date.now()` when checked on 2026-11-24; the trial
     confirms that still holds with the whole `Date` moved, and for `current_date` and
     `clock_timestamp()`.
   - If a function change turns out to be unavoidable, it is its own small pull request,
     with today's behaviour proven unchanged and its list of functions to deploy written
     into this plan first.

   **The finding (2026-12-21; the Orchestrator's account of the worker's trial on
   `feat/sim-one-clock`, re-run by the Orchestrator, not by the Planner): one clock
   works, with no change to any function or migration.**
   - Handlers: swapping the `Date` object moves every `new Date()` and `Date.now()`.
     Timers stay on the real clock, since they measure how long something takes. The
     clock must be put in place once, before any handler is loaded.
   - SQL: `now()`, `current_date`, `clock_timestamp()`, column defaults and row rules all
     follow the swapped `Date`, including inside functions that pin their search path.
   - Jobs: the schedule table holds 22 jobs after the migrations load, and a retry job
     scheduled while the code runs shows up in it.

   Two consequences, the Planner's:
   - One job runs every 2 seconds (the draft's auto-pick sweep). Firing it for a whole
     season would be millions of runs. It fires on its real schedule while any draft is
     open, and once at each other step of the simulator outside drafts, so a sweep that
     does something it should not outside a draft still shows.
   - Because timers are real, a slow supplier is faked by answering as a timed-out
     request at once, never by actually waiting.

   Then: requests as a
   signed-in manager, the scheduler, the price world, and one league through a draft and
   one scored week with five rules checked and a first report; and the pull-request set
   and the nightly run switched on with that one league.
2. **A whole season, the whole rubric.** Every bot action, every rule in `RUBRIC.md`, the
   separate score calculation, the full report folder.
3. **Scenarios, faults, stress and the known-bug list.** Section 4 in full. The old
   runner's 22 shapes pass here.
4. **The release step.** The full run as a step before every release, section 6.

**The schedule is switched on in stage 1, not at the end.** The pull-request set and the
nightly run start with stage 1's one league and one week, and each later stage adds to
what they run. So there is a nightly report from the first stage on.

After stage 3 passes, the old runner (`scripts/simulation-test-runner.mjs`,
`scripts/simulate-season.sh`, `npm run test:simulation`) is retired: it is the only test
that writes to production and needs secret keys.

**Limits on the work.** No production access, no real keys, no real supplier requests.
No change to a function or a migration, except the clock change named above. The Planner
writes `RUBRIC.md`; workers do not add or loosen a rule on their own.

## 9. Later, each with its own plan

- **The app's screens tapped by a script**, through the phone-pass steps, saving
  screenshots. This is what removes most of the manual phone pass.
- **Bots that use the app's own request code**, so the app's side of each call is covered.
- **A test-only copy of the backend**, if Giorgio wants one.

## 10. Done means

- A whole season plays by itself on both hours and writes the report folder of section 5.
- Every rule in `RUBRIC.md` is checked, and every bug on the known-bug list fails the run
  on the expected rule.
- The same seed gives the same season twice.
- The pull-request set, the nightly run and the release step are in place, and a failing
  run names its replay command.

# Build note: the check that the claims run happened, and the move to the next open

**Status:** The first part (the move, the check and the log) is built, merged (#705) and
live since 2026-12-09 (Recorder). When written: ready for a worker. It carries out workstream 2 of an approved plan
(`docs/plans/2026-11-23-claims-fix-themselves.md`, approved by Giorgio 2026-11-23:
"approved, show me the screens"). It adds no rule of his. Every choice below that the plan
did not make is the Planner's, a build detail under that plan. Nothing here is approval of
a merge, a database push or a deploy.
Planner session: "Planner" (Fable 5.2), 2026-12-09, read against `main` `f1f2fc7d`.

## Why a note

The plan was written on 2026-11-23, when a claim ran at 9:30 AM Eastern on its Eastern
date. Since then the hours server work (pull request 2, `20261219000000`, applied) put
claims on instants: a claim's `run_date` is its **trading day**, and that day's window
comes from `trading_window_bounds(day)`. Under the regular hours nothing reads differently.
Under the longer hours Monday's window opens Sunday 9:00 PM Eastern, and Monday to
Thursday only one hour separates a close from the next open. So "the next open", "the
close" and "a few minutes after each open" are re-read here against the window, once, so
that this work is right on both sets of hours and needs no second pass at the switch.

## What the code does today (read 2026-12-09)

- The cron `claims_run` fires every minute, all day. It posts to `claims-run` only while
  `claims_run_day()` says the window is open and lists a league with a pending claim of
  `run_date <= trading_day` and no `claims_runs` row for that day. So a run that fails is
  already called again every minute until the window closes.
- A claim whose day passed with no run is **failed** as `missed_run` at the next run
  (`claims-run/plan.ts`, `onMissedDay`; counted by `commit_claims_run`). This is the fault
  fix 2 removes.
- `cancel_claim` and `set_claim_order` lock a claim at
  `trading_window_bounds(run_date).opens_at`. The lock is worked out from `run_date`, so
  a claim moved to a later day is free again until that day's window opens.
- `commit_claims_run` locks every pending claim of the league, by id, before any other
  row lock, and refuses `claims_changed` if the pending set moved between the run's read
  and its commit; the run then reads again.
- Nothing records a repair. No log exists.

## The work, in two parts

Part A is in the database only and can start now. Part B waits (see its reasons).

### Part A: the move, the check and the log (one migration, no function deploy)

**1. The log of repairs.** One table, written by the server only. Row level security on,
no policy, and execute or select granted to no role a manager can hold. One row per
repair per league: what it was, when, the league, the trading day, and whether it worked
(null until known). A unique key on (kind, league, trading day), with "do nothing" on a
repeat, is what makes each repair safe to run twice. Kinds in Part A: `claims_moved`,
`claims_run_late`.

**2. The move.** One function, callable by the server only, that takes the time as a
parameter (default `now()`, so tests can set the clock). It reads
`trading_window_status(time)` once and then:

- status `unknown`: it moves nothing and writes nothing. A calendar that cannot be read
  is never filled in.
- status `closed`: the target is `next_trading_day`. Every pending claim with `run_date`
  before the target moves to the target. If the target is null, nothing moves.
- status `open`, trading day T: a pending claim with `run_date` before T moves to T if
  its league has no `claims_runs` row for T, and to `next_trading_day` if it has one. A
  claim with `run_date` = T is never touched: it is in the run's hands.

The move changes `run_date` and nothing else. The claim stays pending, keeps its place in
its manager's order, and writes one `claims_moved` row per league and day it left, in the
same statement as the update, so the record and the move happen together or not at all.
It takes the same lock the commit takes (the league's pending claims, by id) so a move, a
cancel, a reorder and a commit queue behind each other.

Why the target is read from the status and not from `trading_window_bounds(run_date)`: a
run date whose day became a holiday, or fell outside the calendar's coverage, has no
bounds. Keyed on the status, that claim still moves to the next real trading day; keyed
on its own bounds it would wait for ever.

**3. Two callers of the move.**

- A cron of its own, every minute, database only (no post). Under the longer hours the
  gap between Monday's close and Tuesday's open is one hour; a daily job would miss it.
  This is the caller the plan means by "done in the database, so it works even when the
  run's own code is what is broken", and it is what frees a locked claim at the close.
- The run's own read, `claims_run_state(league, date)`, calls the move for that league
  before it reads. So the run can never be handed a claim from an earlier day, even if the
  cron above was down through the closed hours and both fire in the same minute. With
  that, `onMissedDay` in `plan.ts` is left as it is and becomes a guard nothing reaches:
  **after this work no path writes `missed_run`.** No file of `claims-run` changes, so
  there is no deploy.

  The worker confirms in its plan turn that `claims_run_state` can write (its volatility,
  and that the run calls it once per attempt). If it cannot, the fallback is a change in
  `plan.ts` and one `claims-run` deploy; say so before building it.

**4. The check that the run happened.** A second database cron, every minute. A league is
late when the window is open, it opened at least 15 minutes ago (the hold on live trading
lifts at 10), the league has a pending claim with `run_date` = the trading day, and it
has no `claims_runs` row for that day. For each late league it writes one
`claims_run_late` row, once per league and day. In a minute where it wrote a new row, it
posts to `claims-run` once itself, in the same shape as the `claims_run` cron: the key
from the vault, never a literal, and `timeout_milliseconds := 180000`
(`cron_timeouts.pglite.test.ts` will fail the migration without it). The every-minute
cron already calls the run again; the check's own post is for the day that cron is
unscheduled or inactive. The row's "worked" is set true when a `claims_runs` row for
that league and day exists, and false when the move takes its claims at the close.

**Known, and tied to the price spec:** under the longer hours, if Giorgio picks "the
claim waits for a live price" in section 6 of
`docs/plans/2026-12-05-prices-in-the-added-hours-spec.md`, a league can rightly have no
run recorded for hours. The check's rule is re-read when that server work is built. The
app is on the regular hours until then, so nothing is wrong meanwhile.

**5. What already holds and must stay so.**

- A claim moved from Friday runs in Monday's waiver order (the plan's risk note).
- A claim moved past its league's last day is refused by the run with the league's own
  reason (`season_completed`). That is true, not a fault of ours, and is not a repair.
- The order used is the order at the run that finally happens.
- No manager is sent or shown anything.

### Part B: the notice to him, and the other two kinds of row (later)

- The once-a-day push to his own account, named in a server setting.
- A log row from `enrich-symbols` when a refresh refuses to apply, and from `claims-run`
  when a claim fills at the fallback price.

Part B waits for two reasons. The push goes through `draft-order-notify`, which local
time W2 is changing now, and one worker at a time edits those files. And each of the
three is its own function deploy, which Part A avoids. Part B needs no new answer from
him. `league_notifications` is keyed to a league and its kinds are a fixed list, so the
worker for Part B proposes where a notice to one account lives before it builds.

## Tests (PGlite, hermetic; cron, `net` and the vault cannot be run there)

1. A league with two managers' pending claims for day D and no run: after D's close the
   move leaves every claim pending with the next trading day, one `claims_moved` row, and
   nothing bought, sold or notified. Run twice: the same state, still one row.
2. The same with the next day a holiday, and with D itself turned into a holiday after
   the claims were placed.
3. Friday to Monday, on both sets of hours (under the longer hours the target window
   opens Sunday 9:00 PM Eastern and the claim carries Monday).
4. Status `unknown`: nothing moves, nothing is written.
5. Window T open, a claim from an earlier day, no `claims_runs` row for T: it moves to T
   and the run's read returns it as due. With a `claims_runs` row for T: it moves to the
   day after.
6. A claim with `run_date` = T while T is open is never moved.
7. A moved claim can be cancelled until its new window opens, and not after.
8. A move racing a commit, a cancel and a reorder: no deadlock, and the commit refuses
   `claims_changed` and reads again (the pattern of `20261212500000`'s tests).
9. The partly done case (the plan's risk): one manager's claims moved and another's
   not is not a state the function can leave; prove it with a failure forced mid-way.
10. The check: late at 15 minutes and not at 14; one row per league and day however
    many minutes pass; no row for a league with a `claims_runs` row; "worked" set both
    ways.
11. Grants by `proacl`, for every new function, after the explicit revokes from `anon`
    and `authenticated` (a revoke from `public` alone leaves both callable).
12. `supabase/tests/migration_cli_split.test.ts` and `cron_timeouts.pglite.test.ts` pass.

"Done means" 2 of the plan is this work's line: with the run's code made to fail for a
whole session, every pending claim is pending for the next session by the end of the
day, no manager was sent anything, and nothing was bought or sold.

## Settled during the build (Part A, 2026-12-09)

Four changes from the text above, proposed by the worker, accepted by the Orchestrator
and agreed by the Planner. Where they differ from a section above, these stand.

1. **A third kind of row, `claims_move_failed`.** When the move cannot repair a league,
   it writes this row with "worked" false, outside the part of the work that is rolled
   back, so the failure leaves a trace that lasts. A refusal with no record is the fault
   this plan exists to remove. Part B's notice to him counts it.
2. **The check's "due" is `run_date` on or before the trading day**, not equal to it.
   While the move's cron works the two are the same. If that cron is down, a league left
   holding claims from an earlier day is still seen as late.
3. **The check's post runs on its own**, so a post that fails never undoes the
   `claims_run_late` row written in the same minute.
4. **A `claims_moved` row is written with "worked" true.** The move is the repair, and
   it happened.

`claims_run_state` could write, so the fallback was not needed: Part A is one migration
and no deploy.

**Left for later, found by the reviewer, not new:** `take_over_team` and
`scrub_deleted_manager` touch a league's claims in the order the table holds them, not by
id, so either can deadlock with the move, as each already can with `commit_claims_run`.
Postgres ends one side and the cron runs again a minute later, so nothing is lost. It is
a tidy-up for whoever next changes those two functions: lock the pending claims by id
first, as every other writer does.

## Model and reviewers

Opus, with `supabase-reviewer` and `security-reviewer` (the plan's table). It is the
partial-state family and it writes to the claims a run is reading.

## His steps after Part A

One `supabase db push` from the deploy checkout, while the market is closed. Then the
checks by data: both crons present and active, the grants, and an empty log. The first
real proof is by data on a morning a claim is pending: a `claims_runs` row and no log
row. Part A needs no deploy and no setting.

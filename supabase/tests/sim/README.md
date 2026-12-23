# The league simulator (stage 1 and the first part of stage 2)

Plan: `docs/plans/2026-12-21-league-simulator-and-rubric.md`. Rules: `docs/testing/RUBRIC.md`.
All of this is test code. Nothing here is imported by a function or deployed.

**What it does.** Builds a throwaway database from every migration, puts ONE clock under the real
handlers and the SQL, and plays a league the way managers do: sign up, create, join with the invite
code, a draft that starts by itself, picks (one manager never shows up, so the auto-pick runs), a
mid-week swap and sale, a stock sold and bought back, Friday's close, scoring. Every action goes through a door the app uses (a
signed-in manager's own client, row rules in force); every scheduled job fires from the `cron.job`
table on the simulated clock. Then it checks W1, W4, J1, O7 and O1 and writes a report.

**Two scenarios.** `week` (the default, the pull-request smoke test): one league, one scored week.
`season` (the nightly): six managers, five weeks and a four-team playoff to a champion, then "run it
back"; every week they swap, sell, buy, claim (two on one stock), cancel, reorder and try what they
may not; one leaves and rejoins before the draft and one deletes their account mid-season. It also
checks J5 and S2. The report names every rule of the rubric that was not checked.

A bot action that does not end as the scenario expects is reported as `ACT`. That is an expectation
of the scenario, not a rule of the rubric. `JOB` is the same kind of thing: a scheduled job whose SQL
fails with a database error fails the run, once per job. So are `GATE` (a request the stand-in could not
answer as production would: an unknown shape or address, a column, table or function that is not there;
`Rest.gaps` in `harness.ts`, with one named exception) and `CLOSE` (a stock held at the week's close has
a closing price on its snapshot row).

| File | What |
|---|---|
| `boot.ts` | Import FIRST. Installs the one clock (deterministic), the fake env, and `seedRandom`. |
| `sim_clock.ts` | Swaps `globalThis.Date` (`new Date()` and `Date.now()`); PGlite's `now()` follows it. |
| `price_world.ts` | The price supplier: every stock's trades and quotes from the seed, served as Alpaca's replies. Faults (`timeout` answers at once, never sleeps). |
| `harness.ts` | The gateway: PostgREST over PGlite (as `anon` / `authenticated` with the caller's claims / `service_role`), GoTrue's user lookup, password proof and admin delete, `/functions/v1/<name>` served in-process by the real handler. |
| `world.ts` | One world: database, clock, price world, gateway, scheduler. |
| `scheduler.ts` | Reads `cron.job` (retry jobs created at run time included) and fires it. The 2-second sweep runs on its real cadence while a draft is open, and once at every other step otherwise; the every-minute claim jobs likewise, on their real minute only while a claim is waiting at or near an open. |
| `scenario_one_league.ts`, `scenario_season.ts` | The one week; the whole season. |
| `rubric_checks.ts` | The checks, worded as the rubric words them. |
| `report.ts`, `run.ts`, `run_season.ts` | The report folder and the command line. |
| `rubric_checks.test.ts`, `report.test.ts` | Fast, no database: O7 on hand-made weeks, failed jobs, the list line. |
| `sim_smoke.test.ts` | The PR smoke set and the checker's own proof (each check fails on broken data). |

**Run.**

```
deno run --frozen --allow-read --allow-env --allow-write=local/test-reports --allow-run=git \
  supabase/tests/sim/run.ts --seed 1 --scenario season        # about 4 minutes on a laptop
deno run --frozen --allow-read --allow-env --allow-write=local/test-reports --allow-run=git,deno \
  supabase/tests/sim/run.ts --seeds 1,2,3,4 --scenario season --kind nightly   # one process per seed
SIM_RUN=1 deno test --frozen --allow-read --allow-env --allow-write=local/test-reports supabase/tests/sim/sim_smoke.test.ts
```

`--out DIR` puts the report folder somewhere else (allow writing there). A report folder that is
already there is never written over: the new run takes the next free name.

**Replay a failure.** Every failure page ends with `deno run --frozen --allow-all supabase/tests/sim/run.ts --seed N`
(plus `--scenario season` for a season).
The same seed and the same code give the same season, line for line (`SIM_DETERMINISM=1` checks it).

**Traps (each cost time once).**
- The clock goes in once, before any handler loads; never restore and reinstall mid-run.
- Timers are real. A slow supplier is a request that fails at once as a timeout, never a sleep.
- Each world loads its own copy of every handler's `index.ts` (`?sim=<tag>`): the quote handler's
  cache is stamped with `Date.now()` and a world that starts earlier would be served another world's price
  (`world_isolation.test.ts` shows the leak and the fix).
- The database carries two extra things a migration does not: `sim_audit_matchup` (a trigger that records
  every write of a matchup's score), for W1, and `cron.job.username` (pg_cron's own column, which the
  shared stand-in table lacks and `purge_cron_run_details` reads).
- `week_snapshots` has one row per manager, week and stock. A stock sold and bought back in one week
  keeps its week-start row and gets no mid-week row; that is right, its trades are scored.
- `index.md` has one line format, `indexLine` in `report.ts`; the Test Lead's tool rebuilds the same list.

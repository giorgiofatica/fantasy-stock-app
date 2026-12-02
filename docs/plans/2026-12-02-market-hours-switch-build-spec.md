# Build spec: the trading-hours switch (server)

**Status:** Approved to build by Giorgio, 2026-12-02 ("we can easily start making the
changes and build it out with what we have right now"; full quote in
`docs/PRODUCT_RULES.md`, Trading). Written by the Planner the same day. It specifies
workstream 2 of
[`2026-12-02-follow-the-markets-hours.md`](2026-12-02-follow-the-markets-hours.md).

**The rule every part of this serves** (his words): "never be a case where our scoring does
not take in the totality of the market hours." So scoring gets **no setting of its own**.
The week's start and end come from the same window the trade gate reads. Nothing in this
build may introduce a second place where scoring's hours could be set, defaulted or
hard-coded.

**Read first:** the plan above, and the Researcher's audit
`docs/research/2026-12-02-market-hours-audit.md` (row numbers such as B5 and S4 below are
the audit's). Code references are `main` @ `5fac4cae`.

**What this builds:** one window, set by a schedule, with a switch; and every reader moved
onto it, the scored week included (Giorgio's ruling B, 2026-12-02: "where your score comes
from has to be the trading hours"). It is server only, in three pull requests. With the `regular` schedule in force, which is how it ships,
nothing a manager sees changes.

**What it does not build:** prices in the added hours (workstream 3, specified after
tonight's measurements and Giorgio's decision 1); any app change (workstream 4); the switch
being made.

## 1. The model

`market_calendar` is not touched. It stays the list of **trading days** (and half days),
guarded by `refresh-market-calendar`. It stops being the answer to "when does the day start
and end": the schedule in force is.

There is **one window**. Buying, selling, claims and the scored week all follow it. Pull
requests 1 and 2 move the trade gate and claims onto it; pull request 3 moves the scored
week. Until pull request 3 the week's readers still read `market_calendar` directly, which
under `regular` is the same answer.

The window is derived from the trading days by a schedule. Each trading day `D`
(a row in `market_calendar`) has exactly one trading window:

| Schedule | Window for trading day `D` (Eastern wall clock) |
|---|---|
| `regular` | `D open_et` to `D close_et`: today's behaviour |
| `extended` | `D-1 21:00` to `D 20:00`; on a day whose `close_et` is `13:00`, to `D 17:00` |

Why one window per trading day is the whole of the exchanges' rules (research 12-01, section
D), with no special cases in code:

- The 8:00 to 9:00 PM pause is the gap between `D`'s window ending at 20:00 and `D+1`'s
  window starting at 21:00 on `D`.
- The week opens Sunday 9:00 PM because Monday's window starts at `D-1 21:00`.
- The week ends Friday 8:00 PM because Saturday has no row.
- A holiday has no row, so it has no window. Trading stops at 8:00 PM the evening before
  and resumes at 9:00 PM on the holiday, which is the start of the next day's window. A
  Friday holiday therefore has no Thursday-night session.

Close is **exclusive**: a window is open for `start <= now < end`.

The `17:00` half-day figure is from the research (D3), where the three sources do not
agree. It is data in the schedule row, to be corrected there if the exchanges publish
otherwise. Say so in the migration's header.

## 2. Pull request 1: the switch and the one answer

### 2a. Data

- `trading_schedules`: `name` (key), `follows_scored_day` boolean, `open_prev_day_et` time,
  `close_et` time, `early_close_et` time, `price_ready` boolean. Two rows: `regular`
  (`follows_scored_day = true`, times null, `price_ready = true`) and `extended` (`21:00`,
  `20:00`, `17:00`, `price_ready = false`). A CHECK makes the times required exactly when
  `follows_scored_day` is false.
- `trading_schedule_in_force`: one row (the `id boolean primary key check (id)` pattern
  `market_calendar_coverage` uses), naming the schedule in force, with `changed_at`. It
  ships naming `regular`.
- **The price condition is structural.** A schedule can be put in force only if its
  `price_ready` is true, and the in-force schedule's `price_ready` cannot be turned off.
  A composite foreign key does both with no trigger: the in-force row carries
  `price_ready boolean not null default true check (price_ready)` and references
  `trading_schedules (name, price_ready)`. `extended` ships with `price_ready = false`;
  workstream 3's migration turns it on. Until then the statement that would switch to
  `extended` fails, and the test proves it.
- Access is the same as `market_calendar`: row level security on; `SELECT` for
  `authenticated` only; no client write. Revoke from `public`, `anon` AND `authenticated`
  explicitly, then grant `SELECT` back (CLAUDE.md, Postgres function grants). The switch is
  changed by `postgres` in the SQL editor; no function writes it.

### 2b. One function answers

`public.trading_window_status(p_now timestamptz default now())`, `stable`, `security
invoker`, pinned `search_path`. It returns the columns `market_session_status` returns
today, plus `schedule text` (the name it used) so the verdict says what it looked at.

Rules:

1. Read the in-force row and its schedule. **No row, or a schedule that cannot be read:
   `status = 'unknown'`, `reason = 'no_coverage'`.** Never `regular` by default, never
   `open`.
2. Candidate trading days are today's and tomorrow's Eastern date (a window can start the
   evening before its day). Open if `p_now` is inside either day's window.
3. Coverage, per day, not for the set: a candidate day outside
   `market_calendar_coverage` cannot be judged. Under `regular` this is today's rule
   exactly (today outside coverage is `unknown`). Under `extended`, when today's window is
   over and tomorrow is past `covered_through`, the answer is `unknown`, not `closed`: we
   cannot say whether a window opens at 21:00.
4. `next_open_at` is the earliest window start after `p_now` among covered days, null if
   there is none. `next_open_et` formatted as today.
5. `reason` uses **only the values that exist today** (`regular_session`, `pre_market`,
   `after_hours`, `weekend`, `holiday`, `no_coverage`). The app in the field hides
   "+$ today" by a fixed list of reasons (audit section 3), so a new value would be read as
   a trading day. Open is `regular_session` under either schedule. Closed is named by
   where `p_now` sits relative to the trading days, as today; the evening pause is
   `after_hours`.

`public.market_session_status(p_now)` becomes a thin wrapper over it: same name, same
argument, same eight columns in the same order, `CREATE OR REPLACE` so its grants survive.
That is what lets the app, `place_claim`, `cancel_claim`, `set_claim_order`,
`claims_run_day`, `claims_hold_active` and the `rank_top_movers` cron follow the switch
with no change of their own. Do not drop and recreate it.

Grants on the new function match `market_session_status`: revoke from `public` and `anon`,
execute for `authenticated`. Verify both by `proacl`, and confirm `service_role` can still
execute (record-trade will call it).

### 2c. The one intended difference under `regular`

Today the SQL function is open at exactly the close instant (`<=`, the migration's `:215`)
and the edge gate is not (`<`, `market-hours.ts:211`). They become one rule: exclusive. So
at the single instant of the close, `market_session_status` now says `closed` where it said
`open`. That is deliberate and is the only difference. State it in the migration header and
test it.

### 2d. record-trade reads the same answer

`_shared/market-hours.ts` is imported only by `record-trade/index.ts`.

- Replace the two table reads (`market_calendar`, `market_calendar_coverage`) with one
  `rpc('trading_window_status')`. Destructure and check `{ error }`: an error, an empty
  result, or `unknown` is `calendar_unavailable` (HTTP 503), as now. It is never open.
- `decideMarketGate` keeps its name and its return type, and becomes a comparison of
  instants from that row (`start <= now < end`). The calendar arithmetic leaves the file.
- The second check on a fresh clock before the write (`commit.ts:340, 382`) stays, against
  the interval already read. Past the interval's end it refuses; it never assumes the next
  window.
- The responses do not change: `market_closed` with `market_reason` and `next_open_at`,
  `calendar_unavailable`, and the preview's `market` object. The existing tests of those
  shapes must pass unedited.

### 2e. Tests (PGlite and Deno, hermetic)

- **Same answers under `regular`.** Keep today's function body in the test file as a
  reference. Over a fixture calendar of at least thirteen months (holidays, both half
  days, both clock-change weekends, the edges of coverage), compare every column at: one
  second before, at, and one second after each open and close; midnight and noon of every
  day, weekends and holidays included. Equal everywhere except the close instant (2c).
- **`extended` truth table,** built from the research's section D: Monday to Thursday
  pause; Sunday 21:00 open; Friday 20:00 close; a mid-week holiday (closed from 20:00 the
  evening before, open again 21:00 on the holiday); a Friday holiday (no Thursday-night
  window, open Sunday 21:00); a Monday holiday; a half day (17:00); both clock-change
  weekends; the coverage edge (rule 3). No window spans a clock change, since Saturday
  night is always closed; assert it.
- **The switch.** `extended` cannot be put in force while `price_ready` is false. With
  `price_ready` set true inside the test, it can, and the wrapper, `place_claim`'s gate and
  `claims_hold_active` follow it. A missing in-force row is `unknown`.
- **record-trade.** rpc error, empty result and `unknown` each refuse with
  `calendar_unavailable`; the fresh-clock check refuses past the end; under `regular` the
  gate's answers equal the old gate's over the same fixture.
- The repo's standing checks: `migration_cli_split`, `cron_timeouts`, the architecture map
  regenerated, a checks file under `docs/security/` (ACLs by `proacl`, policies, the
  in-force row, the foreign key).
- A mutation check on each guard: rule 1's fail-closed, rule 3's per-day coverage, the
  exclusive close, the foreign key, the `{ error }` check.

### 2f. Release (Giorgio's to run)

One migration, then one `record-trade` deploy, in that order. The order is safe: after the
migration and before the deploy, the old `record-trade` still reads `market_calendar`
directly, which is untouched.

Between the two steps the two gates agree at every instant, the close included. The old
`record-trade` gate is already exclusive at the close (`market-hours.ts:211`), and the
migration makes the SQL function exclusive too, so the one-instant disagreement that
exists on `main` today ends with the migration, not with the deploy. Even so, run the two
back to back, outside trading hours, with nothing else released in between: until the
deploy, `record-trade` does not read the switch, so the switch must not be touched in that
gap.

Check by data: `trading_window_status()` and the old answer
agree at the time of the check; the in-force row says `regular`; the deploy is
byte-verified.

## 3. Pull request 2: claims on instants (after pull request 1 merges)

Under `extended` a trading day's window opens the evening before, so "the run date's
`open_et`" stops being the moment claims run.

- `cancel_claim` and `set_claim_order` (`20261212300000_claims_order.sql:403-408,
  480-485`) lock a claim at `(run_date + market_calendar.open_et)` and fall back to
  midnight when there is no row. Lock instead at the trading window's opening instant for
  that claim. Derive it from the schedule in force through one helper; do not add a second
  copy of the window arithmetic.
- `place_claim`, `claims_run_day` and `claims_hold_active` already take their date from
  `next_open_at` or `session_open_at`, so they agree with each other under either
  schedule. Test that they do: a claim placed Saturday under `extended` is due at the
  window that opens Sunday 21:00, and the 10-minute hold starts there.
- `draft-order-notify/plan.ts:296` drops a claim push unless the Eastern date equals the
  run date (audit S9). Test it against a Sunday-evening run; change it only if that test
  fails.
- Under `regular`: identical to today, by the same kind of comparison as 2e.

**Why claims follow the trading window and not the 9:30 open** (the audit's S4 asks). It
is Giorgio's rule of 2026-12-01, taken literally: with a longer window managers "drop and
buy whenever", and the waiver wire applies only while the market is closed. Claims at 9:30
with trading open from the evening before would let a manager buy ahead of the waiver
order. Running claims when the window opens, with the hold there, keeps the order. The
thin prices at an evening open are a price-source problem, and belong to workstream 3.

**Known and accepted:** a claim left pending across the moment of a switch can run a
window late. The app is not live; the pull request's checklist says to switch while no
claim is pending, with the query that shows it.

## 4. Pull request 3: the scored week follows the window (after pull request 1 merges)

His ruling: the week is scored from when trading opens for the week to when it closes for
the week, whatever the hours are. Under `regular` this pull request changes nothing.

### 4a. The cut

**The invariant, tested directly.** For every schedule and every week of the fixture
calendar: the week's open equals the start of that week's first trading window (or the
first one at or after the floor), and the week's close equals the end of its last. Assert
it by computing both sides from the two code paths (the status function and `weekCut`) and
comparing, under `regular`, under `extended`, and under a third made-up schedule added in
the test, so the test proves "any schedule", not "these two". A mutation that narrows the
scored week by one minute at either end must fail it.

- `_shared/week-window.ts` `weekCut` takes the week's first open and last close from
  `market_calendar`'s `open_et` and `close_et`. It takes them instead from the windows of
  that week's trading days under the schedule in force: **week open = the first window's
  start** (subject to the existing floor), **week close = the last window's end**.
- The week is still "the trading days Monday to Friday that contain the anchor". Under
  `extended` its first window starts on the Sunday evening. `weekCut` must stay a fixpoint
  on its own output: an anchor of Sunday 21:00 Eastern must resolve to the week of the
  Monday whose window it starts, not to the week before. Today a Sunday anchor maps to the
  previous Monday; that is the one piece of arithmetic that has to change, and it is
  tested both ways.
- One source of window arithmetic. The cut must use the same rule the status function
  uses (section 1), from one shared pure module with the SQL kept equal to it by a parity
  test. No third copy.
- Every reader in the audit's section 2a that goes through `weekCut` (A1 to A3, A5, A8,
  A9) follows without its own change. Report any that computes an open or close itself.
- `_shared/schedule.ts` writes nominal week windows at fixed 14:30Z and 21:00Z when a draft
  completes (A6), and the snapshot job reconciles them. Leave the reconcile as the
  authority; the test is that a week created under one schedule and snapshotted under
  another ends with the right cut, or refuses, and never keeps a stale one silently
  (audit S12).

**The calendar guard stays exactly as it is.** `refresh-market-calendar` accepts only a
09:30 open and a 16:00 or 13:00 close, and that is still right under ruling B:
`market_calendar` records which days are trading days and which are half days, in the
supplier's own regular-session terms, and the schedule derives the window from them. Do
not loosen the guard to accept 21:00 or 20:00 rows, and do not write window times into
`market_calendar`. A half day is still recognised by its `13:00` close.

### 4b. When the jobs run

The three weekly jobs fire at fixed UTC times built for a 9:30 open and a 4:00 close
(`snapshot-week-start` Monday 14:35Z, `snapshot-week-end` Friday 21:05Z, scoring Friday
21:15Z, and their heals). The switch must be the only thing a person changes, so:

- Each job decides from the cut whether its moment has come, and does nothing when it has
  not. The crons gain firings shortly after the `extended` moments (Sunday 21:00 and Friday
  20:00 Eastern) alongside today's, so either schedule is served with no cron edit at
  switch time. A firing that finds nothing due ends `success` with a message that says so.
- Every new cron `net.http_post` carries `timeout_milliseconds`
  (`cron_timeouts.pglite.test.ts` enforces it).
- **"Has this job done its work" is judged per participant, never by "a row exists"**
  (CLAUDE.md, guards blind to partial state). The new firings add more runs at more
  moments, so a run that wrote some of a league's rows and stopped will be met by another
  run sooner. The existing per-participant gates (`snapshot-week-start/plan.ts`,
  `snapshot-week-end/close.ts`, `decideUserScorer` / `decideMatchupScoring`) must be what
  decides, at the new moments as at the old. "Not yet due" is decided from the cut alone
  and is a different answer from "already complete".
- Weekly scoring must not run before the week's close under the schedule in force. Under
  `extended` the Friday 21:15Z run is before the 20:00 Eastern close for part of the year;
  it must refuse as "week not closed", not score early.

### 4c. The price at the cut (specified with workstream 3, not here)

`_shared/week-price.ts` step 1 is "the session's 1Day bar: its open for a week start, its
close for a week end". Under `regular` that stays. Under any other schedule the day's
official bar is not the price at the window's edge, so step 1 becomes "the first trade at
or after the week's open" and "the last trade at or before the week's close", from a feed
that covers those hours. That is the same method `claims-run/open-price.ts` already uses
for the 9:30 open. Which feed, and what counts as too thin to trust, waits on tonight's
measurements and Giorgio's price-source decision. Until it is built, `extended` stays
`price_ready = false`, which is what stops a week being scored on the wrong price.

### 4d. Tests

- Under `regular`: `weekCut` returns the same pair as today for every week of the fixture
  calendar, with and without a floor, holidays and half days included.
- Under `extended`: a normal week (Sunday 21:00 to Friday 20:00 Eastern); a Monday holiday
  (opens Monday 21:00); a Friday holiday (closes Thursday 20:00); a half-day Friday; a
  floor inside the week; the fixpoint on a Sunday-evening anchor; both clock-change
  weekends.
- A trade at each edge lands in exactly one week: one second before the open, at it, one
  second before the close, at it.
- The jobs: a firing before the week's open or close does nothing and says so; scoring
  refuses before the close.
- A rerun after a partial write, at the new moments: week start written for some
  participants and not others, then the next firing; the same for week end, with both of
  its write paths (closing a Monday row, inserting a mid-week buy). The rerun completes the
  league and does not skip it, and a league that cannot be completed is refused in a way
  the next run can still repair.
- Mutation checks on the fixpoint, the floor, the "not yet due" refusals and the
  per-participant completeness gate at the new firings.

### 4e. Release

`_shared/week-window.ts` is imported by more than one function. The list of functions to
deploy and byte-verify is made by grep on the merge commit, never from memory: every file
that imports `week-window.ts`, and every function that imports one of those through
another `_shared` file. Put the grep and its output in the pull request. Treat it as a
deliberate release of all of them, mid-week and away from a week's open and close.

## 5. Not to be done here

- No edit to `market_calendar` or `refresh-market-calendar`.
- No new `reason` value, no change to any response shape.
- No age limit on prices, no feed change, no change to how a snapshot is priced:
  workstream 3.
- No hours gate on draft picks. They have none today (audit S3) and take the last price at
  any hour. The Planner's reading: a draft is an evening event priced at the last close by
  design, and it is outside this ruling.
- Nothing that puts `extended` in force.

## 6. For the worker's hand-off

Report, do not assume: the migration stamps the Orchestrator assigned; the `proacl` of
both functions and the policies of both tables as created in PGlite; every file under
`_shared/` that changed (expected: `market-hours.ts` only) and every function that imports
it (expected: `record-trade` only); the count of instants compared in the `regular`
comparison and the count that differed (expected: the close instants and nothing else).

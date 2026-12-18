# Claims wait for a price at the regular 9:30 open: implementation plan

Status: PLAN, not built. Docs only. Base: `origin/main` @ `a8edf37b`.

## 0. The rulings this plan builds, and what set it off

- **2026-12-18, the rule** (PRODUCT_RULES, Trading, on `planner/claims-wait-at-regular-open`
  @ `7dd08ea1`): at the regular 9:30 ET open a claim whose stock has no fresh price in the
  first minutes keeps waiting and fills the minute a price appears. No `no_price` ending
  while it waits. The league's other claims still fill on time. This extends the
  2026-12-09 Sunday-open rule (PRODUCT_RULES ~:2824-2836; spec
  `docs/plans/2026-12-05-prices-in-the-added-hours-spec.md` section 6, build points 1-7).
- **2026-12-18, the cut-off (was Q1)** (@ `6277ef2a`): "stay pending and try again at the
  next morning's open. but we cannot have a stock go priceless for a whole day". A claim
  that waited all day does not end at the close; it is tried at the next open and keeps its
  place ahead of claims placed later (spec section 6 point 2).
- **2026-12-18, prices** (@ `0b3caae7`, "that reading is right"): carrying a claim over is
  the last resort. A stock that traded that day gets a price that day.
- **The trigger.** Prod, 2026-12-18: a claim on IX (thin ADR on IEX) ended `no_price` at
  14:33:02Z, the first tick at or after open + 3 min. TCOM filled in the same run.

Not ruled, and left open here: Q2 (the waiting row's words; the Design Lead's board) and
the questions in section 9.

## 1. What the code does today (file:line on `origin/main`)

| Fact | Where |
|---|---|
| A missing price defers the WHOLE league until open + 3 min (`PRICE_WAIT_MS`), or open + 10 min (`HOLD_MS`) if the price request failed; then THAT claim fails `no_price`, the rest proceed | `claims-run/plan.ts:56`, `:58`, `:86-89`, `:198-209`, `:291-296` |
| A claim from an earlier day fails `missed_run` | `plan.ts:96-98`, `:189`, `:250` |
| Price = open of the first 1Min `iex` bar in [open, min(now, open+10 min)]; after open + 2 min, an in-session trade or sane midpoint in the same window | `claims-run/open-price.ts:12-25`, `:34`, `:45`, `:188`, `:196-203` |
| `claims_runs`: one row per (league, day), written only by the commit; "a row means the whole league was resolved" | `20261211000000_claims.sql:152-164` |
| The commit refuses `already_ran` when the row exists; outcomes must be `won/lost/failed/void`, one per claim; writes the row last | `20261225000000:112-114`, `:163-170`, `:345-346` |
| `served` (the Claims report's order) restarts at 1 in each commit | `20261225000000:293-296`; report `20261212500000:435-447` |
| Winners go to the back of the order inside the commit, in win order | `20261225000000:297-298`, `:339-343`; rule PRODUCT_RULES:3316-3318 |
| `claims_run_day.due` = leagues with a pending claim `run_date <= day` and NO `claims_runs` row; the minute cron posts only if `due` is non-empty | `20261219000000:349-374`; cron `20261211000001:23-39` |
| The league hold: lifts at open + 10 min or when the `claims_runs` row exists | `20261219000000:376-403`; `record-trade/claims-hold.ts:21-37`, `record-trade/index.ts:467-472` (fail-open on read error) |
| A live buy/swap prices with `fetchFillPrice`: latest trade first, NO freshness limit, then latest bar, midpoint, last daily close | `_shared/alpaca-price.ts:116-171`; `record-trade/index.ts:600`, `:621` |
| The late check: open >= 15 min, a pending claim due, no `claims_runs` row | `20261224000000:388-403`, `:442-470`, cron `:504-528` |
| The move: closed: every pending claim with `run_date < next_trading_day` moves there; open T: `run_date < T` only; logs `claims_moved` | `20261224000000:42-55`, `:134-156`, `:180-266` |
| Claims are placed only while closed; cancel and reorder lock at the run date's opening | `20261219000000:117-119`, `:249-262`, `:317-330` |
| A status leaving `pending` clears `claim_order` (trigger) and closes the gap | `20261212300000:159-202` |
| The claim_won push reads the claim fresh; drops it if the Eastern date is after `run_date`; says "`$X` at the open" | `draft-order-notify/plan.ts:279-288`, `:296-326` (`:319`); `run.ts:165-207` |
| The app lists pending claims (`symbol, sell_symbol, run_date, claim_order`) and words "fills Mon 6:30 AM PT" from `run_date`'s opening | `apps/mobile/lib/claims/claimsApi.ts:26`; `lib/claims/claims.ts:117-168`; `lib/claims/copy.ts:31` |
| The refusal a held trade shows: "Claims are being processed. Try again in a minute." | `lib/money/refusals.ts:72-75`; `lib/claims/copy.ts:49` |
| The weekly order reset runs from process-week-results after the Friday close | `process-week-results/waiver-reset.ts:31`; `20261225000000:410-471` |

## 2. The data model (spec point 1)

**Decision: keep `status = 'pending'`; add an explicit stage column.** A new status value
would drop a waiting claim out of every `status = 'pending'` rule: the 5-claim cap
(`pending_slot`), one pending claim per stock, `claim_order`, the cancel lock, the app list
(`20261211000000:126-149`, `20261212300000:73-90`). Overloading `outcome = '{}'` or a
nullable timestamp would be the NULL-as-type-tag trap (CLAUDE.md).

New columns (migration A):

- `claims.stage text not null default 'queued'`, `check (stage in ('queued','waiting'))`,
  `check (stage = 'queued' or status = 'pending')`.
- `claims.waiting_since timestamptz`, `check ((stage = 'waiting') = (waiting_since is not null))`
  (the `pending_slot` shape pattern). It holds the FIRST moment the claim was found
  waiting and survives a carry, so it is also the carried claim's priority key.
- `claims_before_update` (`20261212300000:159-169`) gains: when `new.status <> 'pending'`,
  set `stage = 'queued'`, `waiting_since = null`. Every writer that ends a claim then
  satisfies the CHECK without knowing about stages.
- `claims_runs.claims_waiting integer not null default 0`, `claims_runs.wait_checked_at
  timestamptz`, `claims_runs.wait_detail jsonb not null default '{}'` (which symbols had
  no price and which price reads FAILED, on the last pass). The row's comment changes to:
  "the OPEN pass committed; claims still waiting are `claims.stage = 'waiting'`".
  The per-claim stage is the truth; `claims_waiting` is a report.

**Two passes, one commit function, no signature change.** `p_plan` gains `pass:
'open'|'wait'` (absent = `'open'`, so an old claims-run is unchanged during rollout).

- `open`: today's commit, plus outcome status `'wait'`: no steps, the claim stays
  pending, `stage = 'waiting'`, `waiting_since = coalesce(waiting_since, now())`. The
  `claims_runs` row is written as today, with `claims_waiting`.
- `wait`: refused `bad_plan` unless the `claims_runs` row exists AND every claim in
  `claim_ids` is `stage = 'waiting'`. CAS set = pending, `stage = 'waiting'`, `run_date <=
  day` (replaces `:130-138` for this pass); same claim-order and waiver-order CAS, same
  locks in the same order (`:106-127`). It resolves what it can, leaves the rest waiting,
  adds its counts to the row, sets `claims_waiting`, `wait_checked_at = now()`,
  `wait_detail`. A plan where every outcome is `'wait'` is legal: it is the heartbeat.
- `served` continues: `served = row.claims_won + n` in a wait pass, so the report lists a
  late fill after the open's.
- Every won outcome records `fill: 'open'|'late'` from the PASS (the commit's knowledge,
  not the plan's word) and `waited_since`; it is copied to the `claim_won` notice.

**Every reader, for a league with only waiting claims left:**

| Reader | Behaviour |
|---|---|
| `claims_run_day` | `due` unchanged (no row yet). New key `waiting`: leagues with a `claims_runs` row for the day and a pending `stage = 'waiting'` claim `run_date <= day`. |
| Minute cron `claims_run` | Re-scheduled (migration B) to post when `due` OR `waiting` is non-empty. Retries every minute all session. |
| `claims_run_state` | Adds `stage` and `waiting_since` per claim; unchanged otherwise. |
| `claims_hold_active` | Unchanged: the open pass's row lifts the league hold, so the league's other trading opens on time. The per-stock block (section 4) takes over. |
| `claims_move_unrun` | At the close it carries waiting claims to the next trading day as it carries any unrun claim (`20261224000000:149`), keeping `stage = 'waiting'` and `waiting_since`. It also writes a NEW repair_log kind `claims_carried_no_price` (worked = false): by the 2026-12-18 price rule a carry is a failure to report, not a normal repair. |
| `claims_run_check` | Not late (the row exists), which is the Planner's point 6. New arm: a league with waiting claims whose `wait_checked_at` is 5+ min old is written once as `claims_wait_stale` and posted, every 5 minutes, like a late league. Settled worked = true when `wait_checked_at` passes the row's time. |
| `cancel_claim`, `set_claim_order` | Same day: locked (run date's opening has passed). After a carry the run date moves, so both reopen overnight, as for any moved claim today (`claims_run_check_and_move` test 7). See Q7. |
| App Claims list / "fills …" | The row stays (pending). The "fills" time is computed from `run_date`, so it reads an hour already past. The app selects `stage` (the authenticated SELECT is table-wide, so no grant change); the words are Q2. |
| Claims report | Unchanged SQL; late fills sort after open fills by `served`. |
| Waiver reset | Cannot land inside a session (runs after the Friday close). It can land between a Friday wait and a Monday retry: Q8. |
| `draft-order-notify` | See section 6. |

## 3. The waiver order when a claim fills late

What the code and rules already settle:

- Priority among managers is the persisted `waiver_order`, which after the open pass IS
  the rolling queue's state (winners already sent back, `plan.ts:217-238`, `:366`;
  commit `:297-298`, `:339-343`). So a wait pass that walks the current order continues
  the open's queue exactly.
- The move to the back happens at the fill ("ANY successful claim moves you to the back",
  PRODUCT_RULES:3316-3318). Moving it "as of the open" is not a real option: other
  managers' claims were already judged with that manager in front.
- Two managers waiting on the same stock: the one ahead in the order at the moment the
  price appears wins; the other loses `waiver_order`, told who won (as today).
- A carried claim goes ahead of claims placed later (ruled 2026-12-18): at the next open
  the plan walks `stage = 'waiting'` claims first (ordered by the waiver order, then own
  order), then the new day's claims.
- A manager's own later claims wait behind their waiting claim (spec point 4: it may use
  the same sale, slot or budget). One `void` rule still applies: if the waiting claim
  fills with a named sale, a later claim of theirs on that sale is void.

Not ruled, so a seam with both branches tested, and asked (Q3): a claim waiting only for
its SALE price, versus a manager behind them who claimed the same stock with cash and has
a price. The seam is one function in `plan.ts`, `onContestedByWaiting() -> 'wait'|'run'`.

## 4. No live trade ahead of a waiting claim (spec point 3)

**Scope, decided:**

1. **A buy** (or a swap's buy leg) of stock S in league L is refused while L has a pending
   `stage = 'waiting'` claim buying S. Any manager, the claimant included. Same league
   only: each league has its own waiver wire.
2. **A sale** (or a swap's sale leg) of stock K by manager M in L is refused while M has a
   waiting claim in L that sells K. Otherwise selling K live would cancel a locked claim
   by the back door and break its fill.
3. Nothing else is blocked. The claimant's other trades may still make the claim fail at
   its fill with the buy path's own reason, exactly as a live trade before the run can
   today.

**Mechanism.** One new definer RPC `claims_trade_hold(p_league_id uuid, p_user_id text,
p_buy_symbol text, p_sell_symbol text) returns jsonb` (`{hold:bool, waiting:'buy'|'sale'|null}`),
which also evaluates today's league hold, so record-trade makes ONE call
(`record-trade/claims-hold.ts`; call site `index.ts:470-472` passes `symbol` and, for a
swap, `sell_symbol`; a plain sell passes `symbol` as the sale). The reply is the existing
`claims_processing` refusal, so the app needs no change to refuse (its words are Q6).
`claims_hold_active` stays for rollback.

**Why the edge check is enough, and its one limit.** The waiting mark is written in the
SAME transaction as the `claims_runs` row that lifts the league hold, so there is no
instant when neither applies. The block clears only when the wait commit resolves the
claim, so a live buy that passes it comes after the fill and meets the fill's trades
through `record_trade_atomic`'s CAS. Limit: like the hold it is fail-open on a read error
(`claims-hold.ts:10-16`), and enforcing it under the `record-trade:` lock would mean
editing `record_trade_atomic`, which every trade and the commit call. Not taken. A trade
that slips through on an error makes the claim fail at its fill with the ordinary reason
(`symbol_owned` and so on, `_shared/draft-validation.ts:189-223`), never as two owners: both writes go through `record_trade_atomic`'s CAS.

**`record_swap` and the league lock** (`20261226000000:177-185`, `20261227000000:104-105`):
unchanged. The block is read before either is called; both still take the league key
share, then `record-trade:L`.

## 5. The late fill

**Who retries.** The same `claims_run` minute cron, re-scheduled (migration B) to post
when `claims_run_day().waiting` is non-empty. No new cron, no new function. `run.ts`
runs, per league: no row yet -> the open pass (today's path); row exists and waiting
claims -> the wait pass with only those claims. `claims_run_check` posts too if the
heartbeat goes stale. A first print is filled within about 2 minutes (the bar is
published when its minute ends, plus the next cron tick).

**Price, by `plan.ts` seam 1, rewritten:** `onMissingPrice -> 'defer'|'wait'`. Never
`'fail'`. The league still defers as a whole until open + 3 min (open + 10 if the request
failed), so a liquid stock whose 9:30 bar is a minute late is not split off. After that,
the claim's outcome is `'wait'`. `no_price` is no longer written by the plan.

- **Open pass:** unchanged (each leg's first print in [open, open + 10 min]).
- **Wait pass:** a claim fills at its own fill moment M: the first print of its bought
  stock after the open, and for a sale-funded claim the later of the two legs' first
  prints. Each leg is priced at the open of its first bar stamped at or after M. The
  sale is priced at the same moment as the buy, not at 9:30: the two happen together,
  and in an equal-stakes league the buy is sized from that sale. If one leg has no bar
  at or after M yet, the claim waits a minute. Bars are history, so a retry or a late
  cron gives the same price. The midpoint/trade fallback is used only for a leg with no
  bar since the open at all, and only one stamped in the last 2 minutes (M = now).
- **Implementation:** `open-price.ts` gains `fetchSessionBars({symbols, fromMs: open,
  toMs: now})` returning every bar `{t, o}` (same paging, same caps, same `fetchFailed`
  rule: a failed read is never "no bar", `:23-25`). A new pure function
  `fillMomentPrices(claim, bars, fallback) -> {buy, sell, momentMs} | 'wait'` lives in
  `claims-run/fill-moment.ts`. `planLeague` takes per-claim prices in the wait pass
  (`claimPrices: Map<claimId, {buy, sell}>`) and the per-symbol map in the open pass.
- **The delayed all-exchange feed (OPTION, off; gated).** `iex` sees one exchange. The
  ruling that a stock that traded today gets a price today points at `delayed_sip`
  (every exchange, exactly 15 minutes late; spec section 2), but it was never measured
  for a thin name inside 9:30-16:00. The plan builds it as a third source in
  `open-price.ts` behind a constant `DELAYED_SIP_AFTER_MS = null` (off). It is switched on
  only after (a) the measurement below shows it helps and (b) Q4 is answered. It lives in
  claims-run's own file; `_shared/week-price.ts` is not touched.

**The measurement (spec only; Giorgio runs it, read-only, nothing deployed).** A new
script `scripts/measure-claim-feeds.mjs`, modelled on the local `check-claims-open-price.mjs`
runs. Keys from his local env, never printed; output to `local/claim-feeds-IX-2026-12-18.txt`.
- Symbol IX, plus TCOM as the control. Day 2026-12-18. Window 9:30:00-10:00:00 ET
  (14:30:00Z-15:00:00Z).
- For each of `feed=iex` and `feed=delayed_sip`: `/v2/stocks/bars` 1Min, `/v2/stocks/trades`
  and `/v2/stocks/quotes` over the window (paged to the end).
- Print per feed: bar count; first bar stamp and open; trade count; first trade stamp,
  price and exchange; for quotes, the first two-sided quote within 1% spread. Then the
  first `iex` print of the whole session (one more bars/trades read to 16:00 ET) so we
  learn how long IX actually waited.
- Answers: did `delayed_sip` have IX trades in 14:30-14:33Z when `iex` had none? How many
  minutes earlier than `iex`'s first print? Does TCOM agree between feeds within a cent
  or two at 9:30? Free-plan note: a `delayed_sip` request whose end is less than 15 min
  ago is refused; a past day is fine.

**Idempotency and concurrency.** Wait passes repeat every minute; the commit's CAS (the
waiting set, claim orders, waiver order) makes a second pass that raced the first answer
`claims_changed` and re-plan (`run.ts:166-171`, bounded by `MAX_ATTEMPTS`). A live trade
landing between read and commit answers `ledger_changed` from `record_trade_atomic`, as
today. Every RPC result in `deps.ts` stays destructured with `error` checked
(`deps.ts:61`, `:79`, `:170`); `claims-hold.ts` already does (`:28-33`).

**The Planner's design point on `onMissedDay`.** `planLeague`'s missed partition
(`plan.ts:189`) excludes `stage = 'waiting'`: a claim that waited never reaches
`onMissedDay`. A claim whose day passed because our run did not happen keeps today's path
(the move, then `onMissedDay` as a guard).

## 6. Failure honesty and the push

**Status signals** (CLAUDE.md "success signals" #4 and #6 are the shape to avoid):

- `run.ts:203-205`: "no claims due" only when `due` AND `waiting` are both empty.
- New `LeagueResult` `{result:'waiting', claims:n, since}`; the message reads
  `committed N; waiting W claims in L leagues (oldest since HH:MM); failed F …`. Waiting
  is `success`, but it is never counted as "nothing to do".
- `late` (`run.ts:162`) is computed for the open pass only. A wait-pass fill is never
  "late".
- `wait_checked_at` makes "waiting and being checked" a different row from "waiting and
  nobody checking" (the stale arm in section 2), so the check can fire correctly.
- A failed price read is kept apart from no price in `wait_detail.fetch_failed`.
- A carry at the close writes `claims_carried_no_price` (worked = false). That is the
  rule breach, and it shows.

**The push.** `decideClaimWon` (`draft-order-notify/plan.ts:296-326`) accepts a late
fill: the status is `won`, the buy row is the claim's, and the Eastern date equals
`run_date` (a carried claim's `run_date` moved with it, so `:319` holds). But
`claimWonMessage` says "`$X` at the open" (`:280`), which is false for a late fill.
`run.ts:172-176` adds `outcome` to the select, and the words branch on
`outcome->>'fill'`. The words are Q5 (copy). The service-role SELECT on `claims` that
this read needs landed in #754 (`20261228000000`).

## 7. Build list, deploy units, grants, tests

**Migrations (new files only; nothing applied is rewritten):**

- `20261229000000_claims_wait_at_open.sql`: the columns and CHECKs (section 2);
  `claims_before_update`; `commit_claims_run` re-created from `20261225000000`'s body
  byte for byte plus the marked changes; `claims_run_day` (`waiting` key);
  `claims_run_state` (two fields); `_claims_move_league` (the carry row);
  `repair_log_kind_check` as a superset (+`claims_carried_no_price`, `claims_wait_stale`);
  `_claims_run_late_leagues` unchanged, plus a new `_claims_wait_stale_leagues` and
  `claims_run_check` (both arms); new `claims_trade_hold`. Grants: every function revoked
  BY NAME from `public, anon, authenticated, service_role`; then `commit_claims_run`,
  `claims_run_day`, `claims_run_state`, `claims_trade_hold` granted to `service_role`
  only; the `_` helpers and `claims_run_check` to no role.
- `20261229000001_schedule_claims_run_waiting.sql`: unschedule/schedule `claims_run`, same
  vault key read, `timeout_milliseconds := 180000`, the guard `due` OR `waiting`.
- `docs/security/2026-12-29-claims-wait-checks.sql`: proacl EXPECT lines, the cron
  command, and an effect block that ends in RAISE.

**Function changes and deploy units** (one deploy = that function's private files):

| Unit | Files | `_shared/` edit? |
|---|---|---|
| claims-run | `plan.ts`, `run.ts`, `deps.ts`, `open-price.ts`, new `fill-moment.ts` | None. `open-price.ts` imports `_shared/week-price.ts` unchanged. `plan.ts` imports `record-trade/commit.ts` and `gate.ts` unchanged |
| record-trade | `claims-hold.ts`, `index.ts` (call site) | None |
| draft-order-notify | `plan.ts` (`claimWonMessage`), `run.ts` (select) | None. Waits on Q5 |
| mobile app | `claimsApi.ts` select, `claims.ts` row line | Waits on Q2 |

Then `node scripts/gen-architecture.mjs` (call sites + migrations change) and refresh
`docs/architecture/db-snapshot.json` after the push (grants, cron).

**Grants to verify after push** (never assume; CLAUDE.md):
`SELECT proname, proacl FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE
n.nspname='public' AND proname IN ('commit_claims_run','claims_run_day','claims_run_state',
'claims_trade_hold','claims_hold_active','claims_run_check','_claims_wait_stale_leagues',
'_claims_move_league','claims_before_update');` EXPECT `{postgres=X/postgres,service_role=X/postgres}`
for the four service functions, `{postgres=X/postgres}` for the rest, and no `anon=`,
`authenticated=` or `=X`. Table privileges unchanged:
`has_table_privilege('authenticated','public.claims','SELECT')` t,
`…('authenticated','public.claims','UPDATE')` f, `…('service_role','public.claims_runs','SELECT')` f,
`…('anon','public.claims','SELECT')` f.

**Tests, each named for the defect it pins.**

Hermetic Deno (`claims-run/plan.test.ts`, `run.test.ts`, `open-price.test.ts`, new
`fill-moment.test.ts`; `record-trade/claims-hold.test.ts`; `draft-order-notify/plan.test.ts`):

1. `a claim with no price after the wait WAITS, never no_price` (the IX defect).
2. `partial: one claim fills and one waits in the same league`: TCOM won with steps, IX
   `wait` with none, only TCOM's manager moves back.
3. `partial: two waiting claims, one gets a price`: that one fills, the other still waits.
4. `two managers waiting on one stock: the one ahead when the price appears wins, the other loses waiver_order`.
5. `a manager's later claim waits behind their own waiting claim` (spec point 4), and
   `void when the waiting claim fills with the same sale`.
6. `contested by a claim waiting on its sale price`: both branches of `onContestedByWaiting` (Q3).
7. `a waited claim from an earlier day never goes to onMissedDay` and
   `an unrun claim from an earlier day still does`.
8. `carried claims are served before claims placed later` (the Q1 ruling).
9. `a failed price read past the hold waits; it never reads as no price`.
10. `wait pass: the waiting claim's sale is no longer held -> fails with the buy path's reason, not stuck waiting`
    (reachable only around the block: fail-open read, scrub, takeover).
11. `fill moment: buy first prints 10:15, the sale is priced at its 10:15 bar`;
    `the late price is the first print after the open, not the minute the run happened`;
    `a sale leg without a bar at M waits a minute`; `delayed_sip is off by default`.
12. `run: only waiting leagues is never "no claims due"`; `a wait-pass fill is not late`;
    `an RPC error in the wait pass is a failed league, not waiting`.
13. `claims hold: a live buy of a stock with a waiting claim is refused`; `another league is not`;
    `the claimant's live sale of the claim's sale stock is refused`; `another manager's sale is not`;
    `a swap is checked on both legs`; `a read error lets the trade through and logs`.
14. Notify: `a late fill is pushed the same day`; the late wording test once Q5 is answered.

PGlite on the full chain (new `supabase/tests/claims_wait.pglite.test.ts`):

15. `open commit with a wait outcome`: claim pending + waiting, the row written with
    `claims_waiting = 1`, the league hold off, `claims_run_day` lists the league under
    `waiting` and not `due`.
16. `partial commit`: trades only for the won claim; the order moves for the winner only.
17. `wait commit`: refused without the row; `served` continues; counts added; stage cleared
    by the trigger; `claim_won` notice carries `fill = 'late'`.
18. `wait commit twice` -> the second answers `claims_changed`.
19. `an old-shape plan (no pass key) still commits as the open pass` (rollout safety).
20. `CHECK: a resolved claim cannot stay waiting` (direct UPDATE refused without the trigger path).
21. `the close carries a waiting claim`: stage and `waiting_since` kept, `claims_moved`
    plus `claims_carried_no_price` (worked = false); an ordinary unrun claim writes only
    `claims_moved`.
22. `check: a league with only waiting claims and a fresh heartbeat is not late`; a stale
    one writes `claims_wait_stale` once, posts, and settles when the heartbeat resumes.
23. `claims_trade_hold` matrix (league hold / waiting buy / waiting sale / other league).
24. Grants by proacl for every new or re-created function; `has_table_privilege` lines above.
25. The report orders a late fill after the open's; `cancel_claim` on a waiting claim the
    same day answers `claim_locked`.
26. Existing suites stay green: `claims*.pglite.test.ts`, `commit_claims_run_lock_order.test.ts`
    (the commit's lock list is unchanged), `migration_cli_split.test.ts`,
    `cron_timeouts.pglite.test.ts`.

## 8. Rollout and checking the effect

**Gates before the release:** Q5 for the notify deploy; Q2 for the app. The server may
go first: today the same claim ends `no_price`, which is worse than a row with a stale
"fills" time. The `delayed_sip` option stays off until the measurement and Q4.

**Order** (Tue-Thu only; after the 1:00 PM PT close and before 5:00 PM PT; never near the
6:30 AM PT open, the claims run, or the Friday close and Saturday heal):

1. Giorgio: `supabase db push --dry-run` from `local/deploy` (EXPECT exactly
   `20261229000000`, `20261229000001`), then `supabase db push`. Safe with the old
   functions: old claims-run sends no `pass` key and never a `wait`; the new keys are
   ignored by old readers; old record-trade still calls `claims_hold_active`.
2. Deploy record-trade (the block) BEFORE any claim can wait.
3. Deploy claims-run (produces waits). Byte-verify each deploy (download + `cmp`).
4. Later: draft-order-notify after Q5; the app build after Q2.
5. Run the checks SQL; refresh `db-snapshot.json`; run `gen-architecture.mjs`.

**Verify the effect** at the next open with claims (by data, never by status):

```sql
-- No no_price endings after the release:
SELECT count(*) FROM claims WHERE reason = 'no_price' AND resolved_at > '<release ts>';   -- 0
-- Waiting claims and their heartbeat:
SELECT c.league_id, c.symbol, c.stage, c.waiting_since, r.claims_waiting, r.wait_checked_at, r.wait_detail
  FROM claims c JOIN claims_runs r ON r.league_id = c.league_id AND r.run_date = c.run_date
 WHERE c.status = 'pending' AND c.stage = 'waiting';          -- wait_checked_at within 2 min
-- Late fills, and their trades:
SELECT c.symbol, c.outcome->>'fill', c.resolved_at, t.price, t.created_at
  FROM claims c JOIN trades t ON t.id = c.buy_trade_id WHERE c.outcome->>'fill' = 'late';
-- The cron posts for waiting leagues:
SELECT command FROM cron.job WHERE jobname = 'claims_run';   -- contains 'waiting'
-- Rule breaches and stalls:
SELECT kind, league_id, trading_day, worked, detail FROM repair_log
 WHERE kind IN ('claims_carried_no_price','claims_wait_stale') ORDER BY happened_at DESC;
```

## 9. Open questions

**For Giorgio (product), one sentence each:**

- **Q1: ANSWERED 2026-12-18.** No price all day: the claim stays and is tried again at the
  next morning's open, ahead of claims placed later; and a stock that traded that day
  must get a price that day.
- **Q2 (Design Lead's board):** what a waiting claim's row says. The only approved row is
  the Sunday one, "Selling KO · fills by Mon 6:30 AM PT".
- **Q3:** If my claim is waiting only because the stock I'm selling has no price yet, and a
  manager behind me in the waiver order claimed the same stock paying cash, should they
  wait for my claim, or get the stock at the open?
- **Q4 (only if the measurement says the delayed data helps):** When a claim fills from
  data that reaches us 15 minutes late, should it fill at the first trade of the day as
  seen 15 minutes late, or at the price at the minute we read it?
- **Q5 (words):** The "IX is yours" notification says "$X at the open". For a claim that
  filled later, what should it say instead?
- **Q6 (words):** Someone trying to buy a stock that a waiting claim is due to get today is
  told "Claims are being processed. Try again in a minute." That can be untrue for hours.
  What should it say?
- **Q7:** Overnight, may a manager cancel or reorder a claim that waited all day and is being
  tried again in the morning? Today any claim carried to the next day can be.
- **Q8:** If a claim waits from Friday to Monday, the waiver order resets after Friday's
  scoring. If two such claims want the same stock on Monday, should Friday's order decide,
  or the new one?

**For the Design Lead to draw:**

- D1: the waiting row, same day (Q2).
- D2: the row of a claim carried to the next morning.
- D3: the Claims report line for a claim that filled after the open (its time and price).
- D4: wherever the refusal in Q6 shows, once the words exist.

**Out of scope here, flagged by the 2026-12-18 price rule:** live buys and the price
screens also accept an old `iex` print (`_shared/alpaca-price.ts:125-130`). Making "a
stock that traded today has today's price" true everywhere is its own plan. This one
covers claims only.

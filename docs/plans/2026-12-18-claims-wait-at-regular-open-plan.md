# Claims wait for a price, at both openings: implementation plan

Status: PLAN, not built. Docs only. **Revision 5 (2026-12-24, the Planner): one design for
the regular 9:30 opening and the evening opening under `extended`.** Base for revision 5:
`origin/main` @ `d5e525ed`. Revisions 1 to 4 (2026-12-18) covered the regular opening only,
on base `a8edf37b`; their rulings were read from `planner/claims-wait-at-regular-open` @
`e8a63d0b` and are on main in `docs/PRODUCT_RULES.md` now.

**Held.** He asked for a discussion of "when things should fail and when not" before this
is built (PRODUCT_RULES, Trading, 2026-12-18, "A discussion he asked for is still owed").
Nothing here is built before it. Section D is the table for that discussion. Section 9
holds the one question his rulings do not answer.

**Reading order.** 0 (the rulings), 1 (the code today), A (the two openings and the price
at each), B (the long wait), 2 to 8 (the build: written for the regular opening in
revision 4, changed where marked "revision 5"), C (what moved on main), D (wait or end), E
(the first pull request), 9 (questions).

**Line references.** Those into `claims-run/` and into migrations hold on `d5e525ed`:
none of those files changed since `a8edf37b`. Those into `record-trade/index.ts` moved;
section C gives the new ones.

## 0. The rulings this plan builds, and what set it off

His words, verbatim, as PRODUCT_RULES records them on that branch:

- **The rule** (@ `7dd08ea1`). Asked "At the normal 9:30 open, when a claimed stock has no
  fresh price in the first few minutes, should the claim keep waiting and fill the minute
  a price appears, as you ruled for the Sunday evening open?": "yes, the claim should keep
  waiting". It extends the 2026-12-09 Sunday-open rule (PRODUCT_RULES ~:2824-2836; spec
  `docs/plans/2026-12-05-prices-in-the-added-hours-spec.md` section 6). Told to him with
  the question: a claim that waits fills at the price when it appears.
- **No price all day** (@ `6277ef2a`). Asked "If no price appears all day, should the
  claim stay pending and try again at the next morning's open, or end at the close?":
  "stay pending and try again at the next morning's open. but we cannot have a stock go
  priceless for a whole day". Nothing else was ruled about the carried claim, so it is an
  ordinary pending claim the next morning (section 2).
- **Carrying over is the last resort** (@ `0b3caae7`). Put to him as "Carrying the claim
  over is the last resort. The work is to make sure a stock that traded that day gets a
  price that day.": "that reading is right".
- **The 11-23 reading is replaced** (@ `e8a63d0b`): the Planner's 2026-11-23 reading (fill
  at the last known price after the hold) was "Replaced 2026-12-18 by his own words: the
  claim keeps waiting and fills the minute a price appears". It was never built.
- **The trigger.** Prod, 2026-12-18: a claim on IX (thin ADR on IEX) ended `no_price` at
  14:33:02Z, the first tick at or after open + 3 min. TCOM filled in the same run.

**The rulings for the evening opening (added in revision 5; PRODUCT_RULES, Trading):**

- **At the live price, when the market opens** (2026-12-09): "If the market opens at 6
  p.m., that is when all claims should be processed ... There should be the live price
  right as it opens, and then the claim should be processed. It should be that simple."
- **A claim with no real price waits** (2026-12-09). Shown "Claims are processed the moment
  the market opens. A claim whose stock has no real price yet is retried every minute, and
  fills the minute a price appears", for a quiet stock "whenever real trading in it starts,
  and never later than the Monday 6:30 AM open": "yes that's the rule". Not picked, both
  told to him: filling at Friday's last trade, and cancelling the claim.
- **What a live price is at night** (2026-12-03, pick A): a heavily traded stock shows a
  live price worked out from its buy and sell quotes and can be traded; a rarely traded
  stock shows its last real trade and waits.
- **On the longer hours claims fill on Sunday when trading first opens** (2026-12-05).
- **His view of the longer hours** (2026-12-18): "for 23 hours of the day, the market's
  open. So claims dropping and buying and selling should happen, instantaneously." And on
  2026-12-09: "they shouldnt sit for hours".
- **Order and fallbacks** (2026-11-23): "someone else with a higher waiver priority claimed
  AMD. I don't get it."; "I should get to reorder them to whatever I choose to be my top
  priority"; two claims on one sale: "if that first one goes through, obviously the second
  one can't ... it's like void. But if that first one doesn't go through ... it should go
  through."

Open: one question for him (section 9), and three items of words and rows for the Design
Lead.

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
| The league hold: lifts at open + 10 min or when the `claims_runs` row exists | `20261219000000:376-403`; `record-trade/claims-hold.ts:21-37`, `record-trade/index.ts:490` (fail-open on read error) |
| A live buy/swap prices by the price state (revision 5). `regular` in force or inside the regular session: latest `iex` trade first, NO freshness limit, then latest bar, midpoint, last daily close. Otherwise the data rule (next rows) | `_shared/price-state.ts:228-244`, `:346-393`; `record-trade/index.ts:629-630`, `:673-680` |
| The late check: open >= 15 min, a pending claim due, no `claims_runs` row | `20261224000000:388-403`, `:442-470`, cron `:504-528` |
| The move: closed: every pending claim with `run_date < next_trading_day` moves there; open T: `run_date < T` only; logs `claims_moved` | `20261224000000:42-55`, `:134-156`, `:180-266` |
| Claims are placed only while closed; cancel and reorder lock at the run date's opening | `20261219000000:117-119`, `:249-262`, `:317-330` |
| A status leaving `pending` clears `claim_order` (trigger) and closes the gap | `20261212300000:159-202` |
| The claim_won push reads the claim fresh; drops it if the Eastern date is after `run_date`; says "`$X` at the open" | `draft-order-notify/plan.ts:279-288`, `:296-326` (`:319`); `run.ts:165-207` |
| The app lists pending claims (`symbol, sell_symbol, run_date, claim_order`) and words "fills Mon 6:30 AM PT" from `run_date`'s opening | `apps/mobile/lib/claims/claimsApi.ts:26`; `lib/claims/claims.ts:117-168`; `lib/claims/copy.ts:31` |
| The refusal a held trade shows: "Claims are being processed. Try again in a minute." | `lib/money/refusals.ts:72-75`; `lib/claims/copy.ts:49` |
| The weekly order reset is called on EVERY scoring run, heals included (revision 5: not only after the Friday close) | `process-week-results/waiver-reset.ts:5-10`, `index.ts:571-573`, `:1304-1308`; `20261225000000:410-471` |
| (revision 5) Outside the regular session a live price is the latest two-sided quote, `overnight` then `iex`: no older than 60 s, no wider than 1%, each side at least 100 shares. Otherwise the stock is `waiting` and a buy or sale is refused `no_live_price` | `price-state.ts:66-85`, `:409-424`, `:573-612`; `record-trade/live-price.ts:31-42` |
| (revision 5) `claims-run` asks only `iex`, in both steps. On a Sunday evening `iex` has nothing, so every claim would end `no_price` | `open-price.ts:128`; `:199-204` through `_shared/week-price.ts` |
| (revision 5) All-exchange history (`sip`) is read 16 or 20 minutes late; the recent-data 403 is "not yet", never a failed read; many stocks' one-minute bars in one request | `price-state.ts:89`, `:440-444`; `_shared/week-edge-price.ts` (`EDGE_READ_DELAY_MS`, `isRecentDataRefusal`, `readEdgeBatch`) |
| (revision 5) Under `extended` trading day D's window is D-1 9:00 PM to D 8:00 PM Eastern; a claim's `run_date` is its trading day | `docs/plans/2026-12-02-market-hours-switch-build-spec.md` section 1; `20261219000000:8-14` |
| (revision 5) The job's status is ONE row per job per day; `failed` is always written, and a later success that did work is always written over it | `_shared/job-status.ts:9-22`, `:49-57` |

## A. The two openings, and the price at each (revision 5)

**When claims run.** There is one window per trading day (`trading_window_bounds`), and
claims run when the window of their `run_date` opens (`claims_run_day`, `20261219000000`).

| Schedule in force | Window of trading day D (Eastern) | Claims run at | Claims can be placed |
|---|---|---|---|
| `regular` | D 9:30 AM to 4:00 PM | 9:30 AM | 4:00 PM to 9:30 AM, and weekends |
| `extended` | D-1 9:00 PM to D 8:00 PM (5:00 PM on a half day) | 9:00 PM the evening before, Sunday to Thursday | 8:00 to 9:00 PM Monday to Thursday; Friday 8:00 PM to Sunday 9:00 PM |

Under `extended` no claims run starts at 9:30 AM. The 9:30 open matters there only as the
moment a claim still waiting since the evening gets the regular session's opening price.

**Which price wins is decided by where the pass's moment sits, not by which opening it
was.** The test is the one a live buy uses (`_shared/price-state.ts` `decidePriceRule`):
inside the trading day's regular session, or outside it.

| The pass runs | Each leg's price | His words |
|---|---|---|
| Outside the regular session: the evening opening, the night, 4:00 to 9:30 AM, 4:00 to 8:00 PM | **The live price.** The latest two-sided quote that passes section 4 of the price spec (`judgeQuote`: age, gap and size; `overnight` first, then `iex`), at its midpoint. No such quote: the claim waits. Never a last trade, never a bar, never a close | 2026-12-09: "There should be the live price right as it opens". 2026-12-03, A: a rarely traded stock "shows its last real trade and waits" |
| Inside the regular session, the first 3 minutes after its open (the anchor A) | **The opening print, as built** (`open-price.ts`, unchanged): the open of the first `iex` one-minute bar in [A, A + 10 min]; after A + 2 min an in-session `iex` trade or midpoint in that window | 2026-11-23: "it picks up AMD at that opening price" |
| Inside the regular session, after those 3 minutes | **The first all-exchange print.** The open of the first `sip` one-minute bar at or after the claim's fill moment M (section 5), read from history once it is 16 minutes old. `iex` only when `sip` reads have failed for the whole hold | 2026-12-18: "yes, the claim should keep waiting"; "we cannot have a stock go priceless for a whole day" |

- **Why the live price does not win inside the regular session.** There the live rule on
  main is today's method with no age limit (held for his ruling; `price-state.ts:12-15`).
  At 9:30:03 it would hand a claim yesterday's last trade. The opening print is the
  session's real first price, and it is what prod does today.
- **Why the opening print does not win in the evening.** Reading it means waiting 16
  minutes for history, at every evening opening, for every claim. That is against "should
  happen, instantaneously" and against section 6 of the price spec, decided by him on
  2026-12-09: "the same price a buy at that moment would get".
- **Where the rule comes from in code.** `claims_run_day` gains three keys: `schedule`,
  `regular_open_at`, `regular_close_at` (the trading day's row in `market_calendar`, as
  instants; null when it has none). `claims-run` decides the rule from that one reply, the
  same reply that said the window is open. It makes no second read of the window. A reply
  it cannot read fails the run ("run day read failed"): no rule is guessed. A test holds
  claims' rule equal to `decidePriceRule` over a fixture of instants under both schedules.

**Why a retry gives the same fill.**

- **The two bar rules.** A bar is history. The first bar at or after an instant is the
  same bar whenever it is read, so a retry, a late cron and a second pass read the same
  price. The one exception is the `iex` trade or midpoint fallback, which depends on the
  minute it is read: it is used inside the first 10 minutes as today, and after that only
  when `sip` has failed for the whole hold (section 5).
- **The live price.** A later pass is a later moment and may read a different quote. That
  is the rule and not a fault ("fills the minute a price appears"; a live buy "reads again
  right before the write", price spec section 5). What is guaranteed is one fill, not one
  price:
  1. A claim is written at most once. The commit is one transaction, and its
     compare-and-swap takes only claims that are still pending (in a wait pass: still
     waiting). A second pass that raced the first answers `claims_changed` and plans again
     without that claim.
  2. A pass that committed nothing wrote nothing. There is no earlier fill for a later
     price to disagree with.
  3. Inside one pass every league, and both legs of a claim, use one read (below). Two
     claims never fill one stock at two prices in the same minute, and a sale is priced at
     the same moment as its buy.
  4. Inside one league's attempts (`run.ts` `MAX_ATTEMPTS`) the pass's prices are reused
     while their quotes are still inside Q_AGE. If a retry outlives them the stock is read
     again and that read is the fill. An older quote is never written
     (`record-trade/live-price.ts` `atWritePrice` does the same for a live buy).

**One price read per pass, shared by every league.** Today `runLeague` asks for prices
league by league. A wait pass runs every minute for as long as any claim waits, up to 23
hours, so the pass reads prices once for every league's stocks together:

- Live rule: one many-stock latest-quotes request per feed
  (`/v2/stocks/quotes/latest?symbols=...&feed=overnight`, then `iex` for the stocks the
  first left without a live quote). Two requests a minute however many claims wait. The
  single-stock `fetchDataPrice` makes five or six requests for each waiting stock and is
  not used. The verdict is `judgeQuote`, imported, so the numbers cannot drift from a live
  buy's; a parity test feeds both the same quote bodies and compares state and price.
- First all-exchange print: one many-stock bars read (the request shape and the
  recent-data rule of `_shared/week-edge-price.ts`, imported).
- A failed or malformed many-stock read is a failed read for its stocks, which wait a
  minute. It is never "no quote".
- Not measured: the many-stock latest-quotes reply on `overnight` (section 9).

**The league-wide wait for a missing price (`plan.ts` seam 1) is kept only where a bar can
be late.** `onMissingPrice({ pass, rule, nowMs, anchorMs, requestFailed })` returns
`'defer'` or `'wait'`, never `'fail'`.

- The open pass under the opening-print rule (the 9:30 opening under `regular`): as
  today. The whole league defers until A + 3 min (A + 10 min if the read failed), because
  at 9:30:05 no stock has its bar yet. After that the claim waits.
- Everything else (the evening open pass, every wait pass): no league-wide wait. A quote
  is there or it is not. A claim without both prices waits by itself, and the rest of the
  league is processed at once.

At the evening opening the open pass therefore runs at the first cron tick, seconds after
9:00:00 PM, and the league hold lifts when it commits. If the `overnight` quotes are not
yet fresh in that first second (not measured for the opening minute; section 9), those
claims are marked waiting and fill at 9:01 PM. Nothing is lost but the word "open" on the
fill (section 6).

## B. The long wait under `extended` (revision 5)

**How long.** A stock with no live quote at 9:00 PM waits until it has one. On the free
data a live quote exists from 8:00 PM to 4:00 AM Eastern, for heavily traded stocks only
(price spec, section 2). So a claim on any other stock fills from the opening print after
9:30 AM, 12.5 hours later. With no print all day it waits until the window closes at 8:00
PM, 23 hours, and is carried. He was told the usual case on 2026-12-09 ("never later than
the Monday 6:30 AM open") and answered "yes that's the rule".

| | What happens | Standing |
|---|---|---|
| The day it belongs to | `run_date`, its trading day, does not change while it waits. The window is one piece from 9:00 PM to 8:00 PM, so "due", the lock, the hold and the late check all use that one day. The "is yours" push is sent for a fill on or before `run_date`'s Eastern date (`draft-order-notify/plan.ts`), which covers Sunday 9:05 PM and Monday 9:46 AM alike | built |
| Cancel and reorder | Locked from the window's opening instant until the claim is resolved or carried (`cancel_claim`, `set_claim_order`). A waiting claim cannot be cancelled for up to 23 hours. This is the row he approved ("Selling KO · fills by Mon 6:30 AM PT", no Cancel). Changing it needs his word and a drawing (price spec section 6, point 5). Not proposed here. After a carry both work again until the next opening, one hour later on a weeknight | built; his row |
| The late-run check | A league is late when its window has been open 15 minutes with a due claim and no `claims_runs` row. The open pass writes that row even when every claim waits, so a waiting league is never late. The new stale arm (section 2) watches the heartbeat. Both key on the window's opening instant, so the evening needs no change | section 2 |
| The window's close (8:00 PM; Friday's ends the week) | `claims_move_unrun` carries every pending claim to the next trading day and returns it to `stage = 'queued'`. On a weeknight that window opens one hour later; on a Friday, Sunday 9:00 PM. It is an ordinary claim there: the waiver order at that run decides. Its row reads the new time through unchanged code | section 2 |
| The weekly order reset | It CAN land inside an open window, under either schedule: it is called on every scoring run, and a week scored late (a Monday heal) resets the order on Monday. Revision 4 said it could not. Rule: the order used is the order as it stands at the pass that fills the claim ("The waiver order used is the order at the run that finally happens", the plan he approved on 2026-11-23). The wait commit's compare-and-swap on the waiver order answers `order_changed` and the pass plans again on the new order. Nothing new is built; one test pins it | the Planner's reading |
| A switch of schedule | Made only while the market is closed under both schedules (`20261219000000`, header). Every waiting claim has been carried and is `queued` by then. No claim waits across a switch | built |
| The scored week | A claim's sale at Sunday 9:00:03 PM sells a stock that was held at the week's opening instant, and whose starting price is read from history 20 minutes later. "A stock held at the open and sold before its starting price exists follows the same rule, with no case of its own" (price spec section 7). The worker shows by test that such a stock gets its starting row and its gain for those seconds, and that the bought stock is a mid-week purchase at its fill price. The same shape exists today at Monday 9:30 | to verify |

**Who waits behind a waiting claim** (changed from revision 4, because the wait is now
hours and not minutes). A claim waits for exactly two reasons:

1. One of its own two stocks has no price under the rule in force.
2. It sells the same stock as an earlier claim of the same manager that is still waiting.
   That is his own example of a first choice and a fallback on one drop. The fallback
   cannot run before the first choice is decided.

A manager's other claims do not wait. Revision 4 held all of them back. At 9:30 that cost
minutes. At night it would hold a manager's claim on a busy stock for 12.5 hours because
their first choice is a quiet one, hold every manager behind them who claimed that busy
stock, and refuse live buys of it all night with "has no live price right now" while its
live price is on screen. What the new rule costs: a claim that fills sends its manager to
the back of the order ("ANY successful claim moves you to the back"), so another manager
who also wants the waiting first choice is then ahead for it. The rule sits in one
function, `plan.ts` `onOwnEarlierClaimWaiting(c, earlier) -> 'run' | 'wait'`. **It is the
Planner's recommendation and question 1 in section 9.**

If the waiting first choice later fills after another claim of theirs used its slot or
budget, it fails with the buy path's own reason (rubric C6). Rare, accepted.

**A manager behind, on a contested stock.** As section 3: a manager waits for a stock only
while a claim ahead of them on that same stock is itself waiting for a price (the stock's,
or its sale's). They do not wait behind a fallback (reason 2). If the first choice ahead
of the fallback fills, the fallback is void and was never competing. If it fails, the
fallback runs against the ledger as it stands and can fail `symbol_owned`. Rare, accepted,
the Planner's reading.

**The per-stock block at night** (section 4). While a stock has no live price a live buy
is refused by `record-trade` anyway, truthfully, with the same `no_live_price` reply the
block gives. So at night the block adds only the minute between the first live quote and
the wait pass that fills the claim. One long case remains: a busy stock claimed with a
quiet stock as its sale. That claim waits on the sale's price, a manager behind who
claimed the same busy stock waits too, and live buys of it in that league are refused
until 9:30 AM with words that are not true of it. Kept, because otherwise a lower place in
the order takes the stock. No new sentence is written for it. He was shown this trade on
2026-11-23 (waiting "needs that stock frozen for everyone else, which tells them it was
claimed") before he ruled that the claim waits.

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
  (the `pending_slot` shape pattern): the moment the open pass found the claim waiting.
  It is cleared at a carry (below); it is not a priority key.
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
  pending, `stage = 'waiting'`, `waiting_since = now()`. The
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
| `claims_run_day` | `due` unchanged (no row yet). New key `waiting`: leagues with a `claims_runs` row for the day and a pending `stage = 'waiting'` claim `run_date <= day`. Revision 5: also `schedule`, `regular_open_at`, `regular_close_at` (section A). |
| Minute cron `claims_run` | Re-scheduled (migration B) to post when `due` OR `waiting` is non-empty. Retries every minute all session. |
| `claims_run_state` | Adds `stage` and `waiting_since` per claim; unchanged otherwise. |
| `claims_hold_active` | Unchanged: the open pass's row lifts the league hold, so the league's other trading opens on time. The per-stock block (section 4) takes over. |
| `claims_move_unrun` | At the close it carries waiting claims to the next trading day as it carries any unrun claim (`20261224000000:149`), and in the SAME statement returns them to `stage = 'queued'`, `waiting_since = null`: from then on it is an ordinary pending claim for the next morning (his ruling says only "stay pending and try again at the next morning's open"). It also writes a NEW repair_log kind `claims_carried_no_price` (detail: the claims and symbols). Revision 5: `worked` is true when the league's last wait pass was fresh (`wait_checked_at` within 5 minutes of the close) and recorded no failed read, so the stock had no print we could have read and the carry is the rule working as he ruled it. Otherwise false: our reads were failing, which by the 2026-12-18 price rule is a failure to report. Known gap, written into the detail: under the bar rule the last 16 minutes before a 4:00 PM close cannot be read in time, so a stock whose first print of the day falls in them is carried. |
| `claims_run_check` | Not late (the row exists), which is the Planner's point 6. New arm: a league with waiting claims whose `wait_checked_at` is 5+ min old is written once as `claims_wait_stale` and posted, every 5 minutes, like a late league. Settled worked = true when `wait_checked_at` passes the row's time. |
| `cancel_claim`, `set_claim_order` | On the day itself: locked, because the run date's opening has passed (spec point 5, "locked", holds on that day only). After a carry the run date moves, so both work overnight as for any moved claim today (`claims_run_check_and_move` test 7). |
| App Claims list / "fills …" | Same day: the row stays (pending). The "fills" time is computed from `run_date`, so it reads an hour already past. The app selects `stage` (the authenticated SELECT is table-wide, so no grant change); the words are Q2. Overnight after a carry: the ordinary pending row, with the next morning's time, unchanged code. |
| Claims report | Unchanged SQL; late fills sort after open fills by `served`. |
| Waiver reset | Revision 5: it can land inside a session, when a week is scored late (section B). The order at the pass that fills the claim decides. After a Friday carry, the next run uses the order as it stands then, as any run does. |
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
- A claim carried to the next morning is an ordinary pending claim there: the waiver order
  at that run decides, as in any run. No special place for it, ahead or behind.
- Revision 5: a manager's later claim waits behind their waiting claim only when it sells
  the same stock (section B; revision 4 held all of them back). The `void` rule still
  applies: if the waiting claim fills with a named sale, a later claim of theirs on that
  sale is void.
- **A claim waiting only for its SALE price, against a manager behind them who claimed the
  same stock paying cash: the one behind WAITS.** The Planner's reading of his 2026-11-23
  words, "someone else with a higher waiver priority claimed AMD. I don't get it."
  (PRODUCT_RULES, the ESPN entry): the order decides who gets the stock, and a missing
  price is our fault, so it must not change who gets it. The rule sits in one function,
  `plan.ts` `onContestedByWaiting() -> 'wait'`, so it is one place if he overrules it.
  If the claim ahead later fails, the one behind runs at the next pass.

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
(`record-trade/claims-hold.ts`; call site `index.ts:490` passes `symbol` and, for a
swap, `sell_symbol`; a plain sell passes `symbol` as the sale). `claims_hold_active` stays
for rollback.

**What each refusal says (claims are blind).** PRODUCT_RULES 2026-11-23 allows ONE leak:
for at most 10 minutes after the open, "Claims are being processed. Try again in a
minute." tells a member that someone in the league has a claim that day, "not who, not
how many, not which stock". A `claims_processing` refusal on one stock, for hours, would
tell them which stock. So:

- **The buy block answers `{ok:false, reason:'no_live_price', symbol}`** (200), the
  refusal the added-hours work already gave the app. The app has the words and treats it
  as retryable: `apps/mobile/lib/money/refusals.ts:50-52`, `moneyCopy.ts:47` ("IX has no
  live price right now."), `reviewMachine.ts:106`. Revision 5: since #759 `record-trade`
  itself answers `no_live_price` for a stock that is waiting off the regular session
  (`live-price.ts` `tradePriceStep`, with `last_trade_at`). The block's reply carries the
  same keys. Under `regular` no other path sends this reply, so someone who knows how the
  app works could infer that the stock is claimed. Nobody learns by whom. Shown to the
  security reviewer with pull request 2.
  - One app fix rides along: `lib/money/recordTradeOutcome.ts:41-42` keeps `symbol` only
    for `no_price`, and `tests-deno/quote-state-hours.test.ts:111-114` pins that it drops it
    for `no_live_price`. A single buy still reads right (the review words it from its own
    `ctx.symbol`, `reviewPresentation.ts:52`); a swap needs the server's `symbol` to name
    the leg. Keep `symbol` for `no_live_price` too, and update that test.
  - The old web `TradeModal.jsx:217-246` has no entry for it and shows "Trade was refused."
    (that app is paused).
  - What remains visible: during the short stretch when IX does have a live price but its
    waiting claim has not filled yet (the claim fills about 2 minutes after the first
    print, or later if it waits on its sale), a member can see a live price on the stock
    screen and still be told it has none. That is a contradiction, but it names no claim.
    Revision 5: under `extended` one case of this lasts until the morning (section B,
    "The per-stock block at night").
- **The sale block** (the claimant's own sale) keeps `claims_processing`: it concerns
  the caller's own claim, so nothing is leaked.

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
heartbeat goes stale. Revision 5: a live quote is filled within a minute; an opening
print in the first 3 minutes within about 2 minutes; a first all-exchange print about 17
minutes after it traded (16 for the history, plus the next cron tick).

**Price inside the regular session (revision 5). Section A says which rule a pass uses;
this is the detail of the two bar rules.** `onMissingPrice` returns `'defer'` or `'wait'`,
never `'fail'`. `no_price` is no longer written by the plan.

- **The first 3 minutes after the session's open (A):** `open-price.ts`, unchanged (each
  leg's first `iex` print in [A, A + 10 min]). Under `regular` this is the league's open
  pass. Under `extended` it is the wait passes from 9:30 to 9:33 AM for claims waiting
  since the evening: such a claim fills as soon as both its legs have an opening print.
- **After that, a claim fills at its own fill moment M:** the first all-exchange print of
  its bought stock at or after A, and for a sale-funded claim the later of the two legs'
  first prints. Each leg is priced at the open of its first `sip` one-minute bar stamped at
  or after M. The sale is priced at the same moment as the buy, not at 9:30: the two happen
  together, and in an Equal stakes league the buy is sized from that sale. If one leg has
  no bar at or after M yet, the claim waits a minute.
- **Reading `sip`.** History only, never a latest endpoint (price spec section 11). A bar
  is readable once it is 16 minutes old (`price-state.ts` `SIP_HISTORY_LAG_MS`; measured:
  15). The request ends at now - 16 min. The recent-data 403 ("subscription does not permit
  querying recent SIP data") is "not yet": no price, nothing failed. Any other refusal or
  error is a failed read. Both rules are on main and are imported, not written again. For
  IX on 2026-12-18 the claim would have filled at 32.55, the market's opening print, at
  about 9:46.
- **`iex` after the first 3 minutes: only when `sip` failed.** Two cases, kept apart:
  - **(a) The `sip` read FAILED** (an outage, a 5xx, a timeout, a 403 other than the
    recent-data one, a malformed body). It is retried each minute. Once `sip` reads have
    kept failing for `HOLD_MS`, the leg takes the existing in-session `iex` fallback (a
    trade, or a two-sided midpoint within `MAX_MID_SPREAD_FRACTION`, stamped in the last 2
    minutes) and M = now. This is the one place a regular-session fill depends on the
    minute it is read. The source goes on the fill and into `wait_detail`.
  - **(b) The `sip` read WORKED and has no bar yet** (the stock has not traded on any
    exchange). The claim keeps waiting. Its first all-exchange print is its price, whenever
    it comes. `iex` does not take over.
- **The old Q4 is settled by readings and is not asked** (section 9). A claim the first 3
  minutes could not price takes the all-exchange opening print: "at that opening price"
  (2026-11-23), "a concerted effort to find that price" (2026-12-18), and the price work
  already reads `sip` history for a waiting stock's last trade, for the official closes and
  for the week's edges. Every other claim keeps today's `iex` opening print, so nothing
  that fills at 9:31 today is made to wait 16 minutes. Two sources in one run can differ
  for a stock that traded on both (TCOM 42.24 against 42.36, 0.3%). Accepted.
- **Implementation.** `open-price.ts` is not edited. New private files in `claims-run/`:
  `price-rule.ts` (which rule a pass uses, from `claims_run_day`'s reply), `live-quotes.ts`
  (the many-stock quote read and `judgeQuote`), `session-bars.ts` (the many-stock `sip`
  bars read from A to now - 16 min, every bar `{t, o}`, the same `fetchFailed` rule) and
  the pure `fill-moment.ts`, `fillMomentPrices(claim, bars) -> {buy, sell, momentMs} |
  'wait'`. `planLeague` takes per-claim prices in a wait pass under the bar rule
  (`claimPrices: Map<claimId, {buy, sell}>`) and the per-symbol map otherwise.

**The measurement: DONE 2026-12-18** (Giorgio, `local/check-ix-open-feeds.mjs`,
read-only; window 9:30-10:00 ET = 14:30-15:00Z):

| | `iex` | `sip` (historical) |
|---|---|---|
| IX bars | 0 | 15, first 09:30:00, open 32.55 |
| IX trades | 5, first 09:43:31 at 32.63 | 185, first 09:30:01 at 32.55 |
| IX quotes | 713; first two-sided within 2%: 09:39:36, 32.56 x 32.61 | (not read) |
| TCOM bars | 17, first 09:30:00, open **42.24** | 29, first 09:30:00, open **42.36** |
| TCOM trades | 117, first 09:30:07 at 42.165 | 1995, first 09:30:00 at 42.36 |

What it settles: IX traded on the other exchanges from the first second. With `sip`, the
claim would have filled at 32.55, the market's true opening print, readable from about
09:45. With `iex` alone it fills about 09:40 from a midpoint. Related (the old Q4, settled in section 5): the two feeds give
different opens for a stock that traded on both (TCOM 42.24 vs 42.36, 0.3%). If `sip` is
used, either every claim uses it (one consistent open for the whole league, read 15
minutes late) or only the claims `iex` cannot price (two sources in one run).

**Idempotency and concurrency.** Wait passes repeat every minute; the commit's CAS (the
waiting set, claim orders, waiver order) makes a second pass that raced the first answer
`claims_changed` and re-plan (`run.ts:166-171`, bounded by `MAX_ATTEMPTS`). A live trade
landing between read and commit answers `ledger_changed` from `record_trade_atomic`, as
today. Every RPC result in `deps.ts` stays destructured with `error` checked
(`deps.ts:61`, `:79`, `:170`); `claims-hold.ts` already does (`:28-33`).

**The Planner's design point on `onMissedDay`.** `planLeague`'s missed partition
(`plan.ts:189`) excludes `stage = 'waiting'`: a claim that waited never reaches
`onMissedDay`. In normal running the carry has already moved its date and returned it to
'queued'. The guard covers the case where the move failed (`claims_move_failed`) and
left it 'waiting' on an old date. Then the run treats it as due, not missed. A claim
whose day passed because our run did not happen keeps today's path (the move, then
`onMissedDay` as a guard).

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
- A carry at the close writes `claims_carried_no_price`; `worked` says whether our reads
  were clean (section 2). A carry after failed reads is the rule breach, and it shows.

**Revision 5.**

- **A failed price read is a failed run** (rubric J2, 2026-12-24). The claim waits,
  because nothing ends for a fault of ours, but the pass is recorded `failed` with `price
  reads failed: N stocks`. A pass that only waits on a missing price is `success` and says
  how many claims wait and why.
- **The job's status row cannot carry this alone.** `cron_job_status` is one row per job
  per day, and a later success that did work is written over a same-day `failed`
  (`_shared/job-status.ts`). A job that now runs every minute for up to 23 hours loses most
  of its history there. The record that counts is `claims_runs` (`wait_checked_at`,
  `wait_detail`) and `repair_log`: the stale arm writes `claims_wait_stale` with
  `detail.cause`, `no_pass` (nobody is checking) or `reads_failing` (for 5 minutes every
  pass had a failed read for that league's stocks).
- **`fill` is the pass's**, at either opening: `'open'` from the open pass, `'late'` from a
  wait pass. An evening fill one minute after the opening is `'late'`; its push leaves out
  "at the open".
- **The price's own facts go on the fill.** A won outcome records `price_rule` (`live`,
  `opening`, `first_print`), `price_source` (the feed and kind) and `priced_at` (the
  quote's or the bar's own time), so any fill can be checked against the supplier's
  history afterwards.

**The push.** `decideClaimWon` (`draft-order-notify/plan.ts:296-326`) accepts a late
fill: the status is `won`, the buy row is the claim's, and the Eastern date equals
`run_date` (a carried claim's `run_date` moved with it, so `:319` holds). But
`claimWonMessage` says "`$X` at the open" (`:280`), which is false for a late fill.
`run.ts:172-176` adds `outcome` to the select, and the words branch on
`outcome->>'fill'`. The words are Q5, for the Design Lead. The Planner's unapproved
suggestion is the same push without "at the open": "$187.20", or "$187.20 · paid by
selling KO". The service-role SELECT on `claims` that this read needs landed in #754
(`20261228000000`).

## 7. Build list, deploy units, grants, tests

**Migrations (new files only; nothing applied is rewritten). Revision 5: the stamps are
provisional and above `20261231000000`, the newest applied; the Orchestrator re-stamps.**

- `20270101000000_claims_wait_at_open.sql`: the columns and CHECKs (section 2);
  `claims_before_update`; `commit_claims_run` re-created from `20261225000000`'s body
  byte for byte plus the marked changes; `claims_run_day` (`waiting` key; `schedule`, `regular_open_at`, `regular_close_at`);
  `claims_run_state` (two fields); `_claims_move_league` (the carry row);
  `repair_log_kind_check` as a superset (+`claims_carried_no_price`, `claims_wait_stale`);
  `_claims_run_late_leagues` unchanged, plus a new `_claims_wait_stale_leagues` and
  `claims_run_check` (both arms); new `claims_trade_hold`. Grants: every function revoked
  BY NAME from `public, anon, authenticated, service_role`; then `commit_claims_run`,
  `claims_run_day`, `claims_run_state`, `claims_trade_hold` granted to `service_role`
  only; the `_` helpers and `claims_run_check` to no role.
- `20270101000001_schedule_claims_run_waiting.sql`: unschedule/schedule `claims_run`, same
  vault key read, `timeout_milliseconds := 180000`, the guard `due` OR `waiting`.
- `docs/security/2027-01-01-claims-wait-checks.sql`: proacl EXPECT lines, the cron
  command, and an effect block that ends in RAISE.

**Function changes and deploy units** (one deploy = that function's private files):

| Unit | Files | `_shared/` edit? |
|---|---|---|
| claims-run | `plan.ts`, `run.ts`, `deps.ts`; new `price-rule.ts`, `live-quotes.ts`, `session-bars.ts`, `fill-moment.ts` (revision 5; `open-price.ts` is not edited) | None. Imports, all unchanged: `_shared/week-price.ts`, `_shared/price-state.ts`, `_shared/week-edge-price.ts`, `record-trade/commit.ts`, `gate.ts`. `claims-run` is then in the deploy set of any later change to `price-state.ts` |
| record-trade | `claims-hold.ts`, `index.ts` (call site) | None |
| draft-order-notify | `plan.ts` (`claimWonMessage`), `run.ts` (select) | None. Waits on Q5 |
| mobile app | `recordTradeOutcome.ts:41-42` (keep `symbol` for `no_live_price`) + `tests-deno/quote-state-hours.test.ts:111-114`: can ship any time. `claimsApi.ts` select + `claims.ts` row line: wait on D1, the old Q2 (section 9) | n/a |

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
5. (Replaced in revision 5 by test 33.)
6. `a cash claim behind a claim waiting on its sale price WAITS; it runs once the claim ahead fails`
   (`onContestedByWaiting` returns 'wait').
7. `a waited claim left on an earlier day by a failed move never goes to onMissedDay` and
   `an unrun claim from an earlier day still does`.
8. `a carried claim is an ordinary claim next morning`: the waiver order at that run
   decides between it and a claim placed overnight, either way round.
9. `a failed price read past the hold waits; it never reads as no price`.
10. `wait pass: the waiting claim's sale is no longer held -> fails with the buy path's reason, not stuck waiting`
    (reachable only around the block: fail-open read, scrub, takeover).
11. `fill moment: buy first prints 10:15, the sale is priced at its 10:15 bar`;
    `the late price is the first print after the open, not the minute the run happened`;
    `a sale leg without a bar at M waits a minute`;
    `IX case: iex trades but no iex bars -> fills from the in-session trade/midpoint, not waiting all day`;
    `a claim priced in the first 3 minutes never reads sip`;
    `no sip read asks for data under 16 minutes old`;
    `a 403 "subscription does not permit querying recent SIP data" is not_yet, never fetchFailed and never in wait_detail.fetch_failed`;
    `any other 403 is a failed read`;
    `sip's opening print wins over an earlier iex print or midpoint, whichever read answered first`;
    `sip read OK with no print -> the claim keeps waiting, no iex fill`;
    `iex is used only after sip reads have failed for the whole hold`.
12. `run: only waiting leagues is never "no claims due"`; `a wait-pass fill is not late`;
    `an RPC error in the wait pass is a failed league, not waiting`.
13. `claims hold: a live buy of a stock with a waiting claim is refused no_live_price with its symbol, never claims_processing`
    (blindness); `another league is not`;
    `the claimant's live sale of the claim's sale stock is refused claims_processing`; `another manager's sale is not`;
    `a swap is checked on both legs, and names the leg`; `a read error lets the trade through and logs`.
    App: `recordTradeOutcome keeps symbol for no_live_price` (replaces the assertion at
    `quote-state-hours.test.ts:113`).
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
21. `the close carries a waiting claim as an ordinary claim`: run date moved, `stage` back
    to 'queued', `waiting_since` null, `claims_moved` plus `claims_carried_no_price`
    (its `worked` by test 36); an ordinary unrun claim writes only `claims_moved`; the carried claim
    can be cancelled and reordered overnight and locks again at the next opening.
22. `check: a league with only waiting claims and a fresh heartbeat is not late`; a stale
    one writes `claims_wait_stale` once, posts, and settles when the heartbeat resumes.
23. `claims_trade_hold` matrix (league hold / waiting buy / waiting sale / other league).
24. Grants by proacl for every new or re-created function; `has_table_privilege` lines above.
25. The report orders a late fill after the open's; `cancel_claim` on a waiting claim the
    same day answers `claim_locked`.
26. Existing suites stay green: `claims*.pglite.test.ts`, `commit_claims_run_lock_order.test.ts`
    (the commit's lock list is unchanged), `migration_cli_split.test.ts`,
    `cron_timeouts.pglite.test.ts`.

Added in revision 5 (hermetic Deno unless marked):

27. `price rule: outside the regular session a pass uses the live rule, inside it the bar rules; equal to decidePriceRule at every instant of the fixture, both schedules`;
    `a claims_run_day reply without the regular session's instants fails the run and guesses no rule`.
28. `evening open pass: a claim whose stocks both have a live quote fills at the midpoints`;
    `a stale, wide, thin, one-sided or crossed quote waits`; `a last trade never fills a claim`.
    Mutations to kill: dropping Q_AGE; reading a waiting stock's last trade as its price.
29. `evening open pass does not hold the league: a busy claim fills in the pass that leaves a quiet one waiting`.
30. `parity: the many-stock quote read and fetchDataPrice give the same state and price for the same quote bodies`;
    `a failed many-stock read is fetchFailed for its stocks, never "no quote"`.
31. `one read per pass: two leagues claiming one stock fill it at one price`; `a sale and its buy are priced from the same read`;
    `retry: a commit refused claims_changed plans again on the same prices while their quotes are inside Q_AGE, and reads again past it`;
    `a claim committed by an earlier pass is never filled twice`.
32. `a claim waiting since the evening fills from the opening print in the first passes after 9:30, and after 9:33 from the first sip bar`.
    Planted break: the live rule used inside the regular session (the claim fills at yesterday's last trade).
33. `own claims: a later claim with a different sale runs while the first waits`; `one with the same sale waits`;
    `when the first fills, the same-sale claim is void`; `when the first fails, it runs`;
    `a manager behind does not wait behind a fallback`.
34. `the weekly reset lands while a claim waits: the wait pass answers order_changed and the new order decides`.
35. `status: a pass whose price read failed ends failed and its claims still wait`;
    `a pass that only waits on a missing price ends success and says how many wait and why`.
36. PGlite: `claims_run_day returns the schedule and the regular session's instants, null when the day has no calendar row`;
    `under extended a claim waiting at the 8:00 PM close is carried to the window that opens at 9:00 PM and is queued`;
    `a carry after a fresh, clean last pass is worked = true; after failed reads or a stale heartbeat, false`.
37. The scored week (section B): `a stock sold by a claim seconds after the week opens gets its starting row and its gain; the bought stock is a mid-week purchase`.
38. The league simulator and the rubric (the Test Lead's branch; lands with pull request 3, never before it):
    a season under `extended` with claims at the evening opening on busy and on quiet stocks.
    Rubric C8 is reworded for a claim that waited and for an evening fill, with its line in `report.ts`.
    Planted breaks it must catch: `no_price` written again; a waiting claim filled at a last trade;
    a live buy let through ahead of a waiting claim; a fill written twice.

## 8. Rollout and checking the effect

**Gates before the release (revision 5):** first, the discussion he asked for (section
D) and his answer to question 1. Then, for the notify deploy, the Design Lead's push
words; for the app, the Design Lead's row. The server may go first: today the same claim
ends `no_price`, which is worse than a row with a stale "fills" time. Pull requests 1 to 3
(section E) are on the list of things that must be live before `price_ready` is set.

**Order** (Tue-Thu only; after the 1:00 PM PT close and before 5:00 PM PT; never near the
6:30 AM PT open, the claims run, or the Friday close and Saturday heal):

1. Giorgio: `supabase db push --dry-run` from `local/deploy` (EXPECT exactly
   `20270101000000`, `20270101000001`), then `supabase db push`. Safe with the old
   functions: old claims-run sends no `pass` key and never a `wait`; the new keys are
   ignored by old readers; old record-trade still calls `claims_hold_active`.
2. Deploy record-trade (the block) BEFORE any claim can wait.
3. Deploy claims-run (produces waits). Byte-verify each deploy (download + `cmp`).
4. Later: draft-order-notify after Q5; the app build after D1 (the old Q2).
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

## C. What moved on main since revision 4 (`a8edf37b` to `d5e525ed`), and what it changes here

| On main now | What it changes in this plan |
|---|---|
| The price state (`_shared/price-state.ts`, #759; deployed 2026-12-23 by the Recorder's note in `docs/STATUS.md`) | The live rule exists and is not written again. `claims-run` imports `judgeQuote`, `classifyLatest`, `QUOTE_FEEDS` and the three numbers. It becomes a fourth importer of that file: a later change to Q_AGE, Q_SPREAD or Q_MIN_SIZE is one deploy of `quote`, `ticker-quotes`, `record-trade` AND `claims-run` |
| `record-trade` fills by state (`live-price.ts`, `swap.ts`) and answers `no_live_price` for a waiting stock | Revision 4's "no server path returns `no_live_price`" was out of date; section 4 is corrected. The hold's call site is `index.ts:490`; the price lines are `:629-630` and `:673-680`. The app still drops `symbol` for `no_live_price` (`apps/mobile/lib/money/recordTradeOutcome.ts:42`); that fix is still owed |
| The week's edges from `sip` history (#760, #766), stock by stock (#768) | The `sip` reads this plan needs are on main: the lags, the recent-data 403, the many-stock bars read. Revision 4's own `sip` code and its `SIP_ENABLED` switch are dropped. A claim at the week's opening instant meets the per-stock week start (section B, last row) |
| The window jobs' times (`20261231000000`, applied 2026-12-21) | `20261229000000` and `20261229000001` can no longer be used: a plain `db push` does not pick up a migration stamped below an applied one. Sections 7 and 8 now say `20270101000000` and `20270101000001`, provisional. One open branch already sits below the applied line: `origin/feat/claim-names-freed-slot` holds `20261217000000_claim_names_freed_proceeds.sql` |
| The move and the late check (`20261224000000`, applied 2026-12-09) | No path writes `missed_run` (its header): the run's read moves its league's claims first, so `onMissedDay` is a guard nothing reaches. "A claim whose day passed because our own run did not happen" is answered by the plan he approved on 2026-11-23: it moves to the next opening by itself. It is not a question |
| A job that left work undone is not a success (#788; rubric J1 and J2, 2026-12-24) | Section 6: a pass whose price read failed ends `failed` although its claims only wait. Waiting for a price, a reason the rules name, is not undone work |
| Standings come from the scored games (#789) | Nothing here. The order reset reads `league_standings_ranked`, which is derived from the games |
| The league simulator and the rubric (#767 to #791) | The build lands with rubric text and simulator checks, through the Test Lead (section 7, test 38). C8 as written ("each fill at that stock's first price of the session") is not true of a claim that waited, nor of any evening fill |
| `commit_claims_run` | Still `20261225000000`'s body: no later migration re-created it. Section 2's "re-created byte for byte plus the marked changes" holds |

## D. When a claim waits and when it ends (for the discussion he asked for)

His words (2026-12-18): "we can have a discussion about when things should fail and when
not". What this design does, as one table. Every line but the one marked comes from a
ruling or from a reading already told to him.

| What is true when the pass reaches the claim | The claim | From |
|---|---|---|
| One of its stocks has no price under the rule in force | waits; tried again every minute | 2026-12-09, 2026-12-18 |
| Our price read failed | waits; the run is recorded as failed | 2026-12-18; rubric J2 |
| Our run did not happen that day | moves to the next opening | the plan approved 2026-11-23 |
| No print on any exchange all day | is carried to the next opening as an ordinary claim | 2026-12-18 |
| It sells the same stock as an earlier claim of theirs that still waits | waits | 2026-11-23, his fallback example |
| A manager ahead claimed the same stock and that claim waits for a price | waits | the Planner's reading of 2026-11-23 |
| An earlier claim of theirs waits, and this one sells a different stock | runs now | **the Planner's recommendation; question 1** |
| A manager ahead got the stock | lost | 2026-10-08 |
| An earlier claim of theirs filled with the same sale | void | 2026-11-23 |
| The buy itself would be refused at that moment: no free slot at that price, over budget, the sale stock no longer held, the stock already owned, the stock not in the league's list | failed | 2026-11-23; rubric C6 |
| The season is over, or the league's gate refuses | failed | 2026-11-18 |
| The manager cancelled it before its opening | cancelled | built |

Never written again: `no_price`, `invalid_price`, `missed_run`. A manager is told nothing
for any line but a fill (2026-11-23).

One line has no ruling behind it and is settled here by the simplest reading: a stock that
stops trading for good while a claim waits on it. The claim fails `not_draftable` at the
first pass after the stock leaves the list, which is a true message. Until then it waits
and is carried at each close, and each carry shows in the repair log.

## E. The first pull request, and what deploys together

**The smallest safe first pull request is the database, alone:** migrations A and B
(section 7), the checks file, and PGlite tests 15 to 26 and 36. No function changes and no
deploy. It is inert: nothing can wait until `claims-run` sends a `'wait'` outcome, which
the `claims-run` in prod never does. That `claims-run` sends no `pass` key and still
commits; the `record-trade` in prod still calls `claims_hold_active`; the cron's new guard
(`due` or `waiting`) posts exactly when the old one did, because `waiting` is empty. It is
also the part that most needs both reviewers and a quiet push (definer functions, grants
checked by `proacl`, the cron), so it is better alone.

Why not smaller: the commit, the trade hold, the move's carry and the check's stale arm
all read the same two new columns. Splitting them leaves a migration that adds a stage
nothing clears.

| Pull request | Contents | Giorgio's step | What a manager sees change |
|---|---|---|---|
| 1 | Migrations A and B, the checks, the PGlite tests | one `db push` while the market is closed; the checks SQL | nothing |
| 2 | `record-trade`: the per-stock block (`claims-hold.ts`, the call site) | one deploy, byte-verified | nothing until a claim waits |
| 3 | `claims-run`: waiting, the two bar rules, the live rule, one read per pass, the status | one deploy, byte-verified | under `regular`, a claim like IX fills at about 9:46 where it ended before. The live rule cannot be reached under `regular` |
| with 3 | the rubric text and the simulator's checks (the Test Lead's branch) | none | nothing |
| 4 | `draft-order-notify`: the push for a fill that waited | one deploy | after the Design Lead's words |
| 5 | the app: `symbol` kept for `no_live_price`; the waiting row | a build | after the Design Lead's row |

**What must go together, and in what order.**

- 1 before 2 and 3: they call its functions and read its reply keys.
- 2 before 3: the block must be live before any claim can wait.
- 3 is one function. It edits nothing under `_shared/`.
- From 3 on, `claims-run` is in the deploy set of any change to `_shared/price-state.ts`.
- Before `price_ready` is set: 1, 2 and 3 live; a simulated season under `extended` with
  claims at the evening opening; the two measuring lines of section 9.

## 9. Open questions

**For Giorgio: one.**

1. *When a manager's first-choice claim is still waiting for a price, should their other
   claims go through at the opening, or wait behind it?*
   The Planner recommends: they go through, unless they sell the same stock as the waiting
   one. Otherwise a claim on a busy stock sits until the next morning because the
   manager's first choice is a quiet one. The cost: a claim that fills sends its manager
   to the back of the order, so another manager who also wants the waiting first choice is
   then ahead for it (section B).

**Asked with the day of the switch, not here** (price spec, section 2): whether live
trading only from 8:00 PM to 4:00 AM Eastern, and only for busy stocks, is enough to make
the switch, or whether it waits for the full-market feed. Checked on main `d5e525ed`:
PRODUCT_RULES records it as "Still his" (2026-12-18: "the day of the switch, and whether
the hours with no live price on the present plan are acceptable for it") and records no
answer. The facts were told to him on 2026-12-07 and 2026-12-18. It was never put to him
as a question.

**Settled by readings since revision 4** (each the Planner's, each his to overrule):

- The old Q4, both halves (section 5).
- `missed_run` (section C).
- The weekly reset landing while a claim waits; cancel while waiting stays locked, as his
  approved row shows; who waits behind a fallback (section B).
- A carry after clean reads all day is not a fault; a carry after failed reads is
  (section 2).

**Settled before revision 5, unchanged:** Q1 (his words, 2026-12-18); the old Q3 (a cash
claim behind a claim waiting on its sale waits); the old Q6, Q7 and Q8.

**For the Design Lead** (words and rows; none holds pull requests 1 to 3):

- D1 (the old Q2): the row of a claim still waiting after the regular open, under either
  schedule. The approved row covers the night: "Selling KO · fills by Mon 6:30 AM PT".
  Never "Once it has a price" (2026-12-18).
- Q5: the "is yours" push for a fill that waited (today: "$X at the open"). The Planner's
  unapproved suggestion is the same push without "at the open": "$187.20", or "$187.20 ·
  paid by selling KO".
- D3: the Claims report. Its day label is the earliest fill of its `run_date`
  (`20261221500000`), so a claim that fills on Monday morning is listed under a report
  labelled Sunday. His ruling: "The Claims report lists a claim under the day it
  happened".

**To measure before `price_ready`** (his saved key, read-only, the existing scripts; they
join the price spec's section 9 list when this is built):

- The first two minutes after 9:00 PM Eastern, on a Sunday and on a weeknight: are the
  busy stocks' `overnight` quotes already fresh?
- The many-stock latest-quotes reply on `overnight`: its shape, and that it carries sizes.

**Out of scope here, flagged by the 2026-12-18 price rule:** inside the regular session
live buys and the price screens still accept an old `iex` print (`price-state.ts`
`fetchRegularPrice`, held for his ruling). Making "a stock that traded today has today's
price" true everywhere is its own plan. This one covers claims only.

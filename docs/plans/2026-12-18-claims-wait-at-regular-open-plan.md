# Claims wait for a price, at both openings: implementation plan

Status: PLAN, **approved to build 2026-12-25. The server part is LIVE since Tue
2026-12-29, 10:08 PM Pacific** (pull requests 800, 801 and 802, merged by Giorgio on
12-25; pushed and deployed by him on 12-29 from main `363c76f8`, the Orchestrator's
account, section 13). **Not proven yet:** the first real opening with it, Wed
2026-12-30 at 6:30 AM Pacific, had no claims due (the Orchestrator's account), so
nothing went wrong and nothing is proven. The app part is merged (pull request 806, `35c3bfa0`); no
build with it is recorded here. The report by fill date is on main (pull request 818,
`b18508fc`) and its migration is applied (2026-12-30, the Orchestrator's account). **Section 13
is the as-built note: read it first.** Docs only. **Revision 10
(2026-12-25, the Planner).** Base:
`origin/main` @ `d5e525ed`. One design for the regular 9:30 opening and the evening opening
under `extended`.

**What revision 6 is.** Revision 5 (`0bb83285`) was read against main by a reviewer the
Orchestrator started. It found six faults and four smaller ones; section 12 answers each.
Most of them came from one choice: pricing a claim that waited at an EARLIER moment,
rebuilt from one-minute bars. Revision 6 drops that, on the Orchestrator's proposal. A
claim that waited fills at the price of the minute it fills. That is his rule as he was
shown it: "fills the minute a price appears", and, with the 2026-12-18 question, "a claim
that waits fills at the price when it appears" (section 0).

**Revision 7** answers the same reviewer's second reading, of revision 6: two faults and
four fixes, all small (section 12, second table). The design is unchanged. **Revision 8**
is one correction to 7, from the Orchestrator's own check: which stocks a capped pass reads
first (section 5).

**Revision 9 (2026-12-25)** follows his words of that day on a manager's own claims
(section 0): the first choice comes first. A later claim of the same manager now waits
whenever filling it would take something the waiting first choice needs: the same sale, the
slot, or the money. Revision 8 waited on the same sale only and accepted the other two as
rare. Sections 2.4, 7, 10 and 11 change; section 2.2 gains a note on how early a price can
be found. The claims code it reads (`claims-run/`, `record-trade/commit.ts`,
`_shared/draft-validation.ts`) is unchanged from `d5e525ed` to `efe26524`.

**Revision 10 (2026-12-25, the same evening)** answers a fresh reviewer's reading of
revision 9, run on the real `decideTrade` and `planLeague` (section 12, third table). The
rule is unchanged: the first choice comes first. The TEST for it is replaced. Revision 9
replayed the earlier claims at a guessed price, 10% either way, and the review found prices
between its three points where it answered wrong. Revision 10 guesses no price: a later
claim runs when it leaves its manager's slots, cash and holdings no worse for the claims
that still wait, or when there is clearly room for all of them as well (the Orchestrator's
addition, the same evening, so that the rule matches the words he said yes to); otherwise
it waits (section 2.4). It also sets the order of endings and reasons, ends a
claim on a stock that left the list without waiting for a price, and takes in the Design
Lead's three items (section 11) and one finding of the Planner's on who can read
`wait_reason` (section 3). Sections 2.4, 3, 5, 6, 7, 10, 11 and 12 change.

**Approved to build (2026-12-25, about 5:20 PM Pacific).** His words, typed in the
Orchestrator's chat: "yes start building claims" (section 0; PRODUCT_RULES, Trading, "Go to
build claims"). The plan was held from 2026-12-18 for a discussion he asked for, of "when
things should fail and when not". The Orchestrator put the day's rules to him as that
discussion and he said to start. Section 10's full table was not put to him: section 10
says which of its rows he was shown and which are still readings. A go to build is not a go
to ship: every merge, `db push` and deploy is his.

**Re-stamped the same day.** The two migrations are `20270103000000` and `20270103000001`.
Revision 9's first stamps, `20270101000000` and `...0001`, were taken on main by
`20270101000000_week_end_second_chances.sql`; main's newest is
`20270102000000_standard_crest_navy.sql` (`a0073f79`). Still provisional: the Orchestrator
re-stamps if main moves again before the build's pull request.

**Line references** hold on `d5e525ed`.

## 0. The rulings this plan builds, and what set it off

His words of 2026-12-18, verbatim, as PRODUCT_RULES records them (on main now; each `@`
is the commit of `planner/claims-wait-at-regular-open` that recorded it):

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

**The rulings for the evening opening (PRODUCT_RULES, Trading):**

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

- **Every source is tried** (2026-12-18): "We should make a concerted effort to find that
  price." Recorded with it: the lookup tries every source the app can read, in order,
  before it calls a stock waiting.

- **A manager's first choice comes first** (2026-12-25, typed in the Orchestrator's chat;
  PRODUCT_RULES, Trading). Asked whether a second claim that is ready should fill now or
  wait behind a first choice with no price yet: "I only see this as an issue if IX is claim
  1 and they are dropping a stock A to get it but TCOM is claim 2 and also drops stock A.
  So they are basically saying if I can't get IX bc someone else does then drop TCOM. I
  don't see another scenario where this would be an issue, is there?" Told of one more case
  like it (one open slot, or money for only one) and shown the rule "Only one of them can
  go through (same drop, same open slot, or not enough cash for both): the second waits for
  the first. Both can go through: each one fills as soon as it has a price": "Since IX is
  the first choice, we need to make sure we can get the price ASAP and go with that."
  - The Orchestrator's reading, not a plain yes: the first choice comes first; a later
    claim that competes with it waits; one that does not compete fills on its own.
  - "Get the price ASAP" is an instruction of its own, with "a concerted effort" below.
    Section 2.2 says how early each source can answer.

- **Go to build** (2026-12-25, about 5:20 PM Pacific; typed in the Orchestrator's chat;
  PRODUCT_RULES, Trading): "yes start building claims". He was answering: "Claims still
  needs your yes or no. Your first choice goes first, a backup waits only when it competes
  with that first choice, and a claim never fails just because we couldn't find a price. Do
  you want me to start building claims this way?" The longer wordings he had been given
  that afternoon are in PRODUCT_RULES with it. Section 10's table was not put to him.

Open: nothing new for him (section 11), and three items of words and rows for the Design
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
| A live buy/swap prices by the price state. `regular` in force or inside the regular session: latest `iex` trade first, NO freshness limit, then latest bar, midpoint, last daily close. Otherwise the data rule (next rows) | `_shared/price-state.ts:228-244`, `:346-393`; `record-trade/index.ts:629-630`, `:673-680` |
| The late check: open >= 15 min, a pending claim due, no `claims_runs` row | `20261224000000:388-403`, `:442-470`, cron `:504-528` |
| The move: closed: every pending claim with `run_date < next_trading_day` moves there; open T: `run_date < T` only; logs `claims_moved` | `20261224000000:42-55`, `:134-156`, `:180-266` |
| Claims are placed only while closed; cancel and reorder lock at the run date's opening | `20261219000000:117-119`, `:249-262`, `:317-330` |
| A status leaving `pending` clears `claim_order` (trigger) and closes the gap | `20261212300000:159-202` |
| The claim_won push reads the claim fresh; drops it if the Eastern date is after `run_date`; says "`$X` at the open" | `draft-order-notify/plan.ts:279-288`, `:296-326` (`:319`); `run.ts:165-207` |
| The app lists pending claims (`symbol, sell_symbol, run_date, claim_order`) and words "fills Mon 6:30 AM PT" from `run_date`'s opening | `apps/mobile/lib/claims/claimsApi.ts:26`; `lib/claims/claims.ts:117-168`; `lib/claims/copy.ts:31` |
| The refusal a held trade shows: "Claims are being processed. Try again in a minute." | `lib/money/refusals.ts:72-75`; `lib/claims/copy.ts:49` |
| The weekly order reset is called on EVERY scoring run, heals included, not only after the Friday close | `process-week-results/waiver-reset.ts:5-10`, `index.ts:571-573`, `:1304-1308`; `20261225000000:410-471` |
| Outside the regular session a live price is the latest two-sided quote, `overnight` then `iex`: no older than 60 s, no wider than 1%, each side with a size above zero (a floor of 100 shares a side was built and then dropped by Giorgio on 2026-12-28, before it was ever in force: PRODUCT_RULES, Trading, "A night price needs a real offer on both sides"). Otherwise the stock is `waiting` and a buy or sale is refused `no_live_price` | `price-state.ts:66-85`, `:409-424`, `:573-612`; `record-trade/live-price.ts:31-42` |
| `claims-run` asks only `iex`, in both steps. On a Sunday evening `iex` has nothing, so every claim would end `no_price` | `open-price.ts:128`; `:199-204` through `_shared/week-price.ts` |
| All-exchange history (`sip`) is read 16 or 20 minutes late; the recent-data 403 is "not yet", never a failed read; many stocks' one-minute bars in one request | `price-state.ts:89`, `:440-444`; `_shared/week-edge-price.ts` (`EDGE_READ_DELAY_MS`, `isRecentDataRefusal`, `readEdgeBatch`) |
| Under `extended` trading day D's window is D-1 9:00 PM to D 8:00 PM Eastern; a claim's `run_date` is its trading day | `docs/plans/2026-12-02-market-hours-switch-build-spec.md` section 1; `20261219000000:8-14` |
| The job's status is ONE row per job per day; `failed` is always written, and a later success that did work is always written over it | `_shared/job-status.ts:9-22`, `:49-57` |
| The shared live read: a stock's latest `iex` trade if stamped inside a window, else its two-sided `iex` quote stamped inside it with sides no more than 2% apart; many stocks a request, 100 a chunk; a chunk whose request fails is a failed read for every stock in it | `_shared/week-price.ts:73`, `:82`, `:267-272`, `:281-295`, `:594-632` |
| The newest all-exchange trade at least 16 minutes old is one request per stock | `price-state.ts:547-553` (`historyTradeUrl`) |
| The commit takes its locks and checks the claim set and the two orders. It does not read the trading window | `20261225000000:109-156` |
| `repair_log` holds one row per kind, league and trading day (`on conflict ... do nothing`) | `20261224000000`, `claims_run_check` |

## 2. The design

### 2.1 When claims run

There is one window per trading day (`trading_window_bounds`). Claims run when the window
of their `run_date` opens (`claims_run_day`, `20261219000000`).

| Schedule in force | Window of trading day D (Eastern) | Claims run at | Claims can be placed |
|---|---|---|---|
| `regular` | D 9:30 AM to 4:00 PM | 9:30 AM | 4:00 PM to 9:30 AM, and weekends |
| `extended` | D-1 9:00 PM to D 8:00 PM (5:00 PM on a half day) | 9:00 PM the evening before, Sunday to Thursday | 8:00 to 9:00 PM Monday to Thursday; Friday 8:00 PM to Sunday 9:00 PM |

A league's first pass of the day is its **open pass**. It writes the league's `claims_runs`
row. Every later pass that day is a **wait pass**, for the claims the open pass left
waiting.

### 2.2 The price

Two rules.

| Pass | Each leg's price |
|---|---|
| The open pass while `regular` is in force (the 9:30 opening) | **The opening print, exactly as built.** `open-price.ts` is not edited: the open of the first `iex` one-minute bar in [open, open + 10 min], and after open + 2 min an `iex` trade or midpoint from that window. The league waits for it until open + 3 min (open + 10 min if the read failed), as today. Then a claim without both prices WAITS, where today it ends `no_price` |
| Every other pass: the open pass in the evening under `extended`, and every wait pass under either schedule | **The current price at that pass**: what a buy made that minute would get, with one condition in regular hours |

**The current price**, by where the pass's moment sits (the test a live buy uses,
`_shared/price-state.ts` `decidePriceRule`):

- **Outside the trading day's regular session** (the evening opening, the night, 4:00 to
  9:30 AM, 4:00 to 8:00 PM): the live quote. The latest two-sided quote, `overnight` then
  `iex`, that passes `judgeQuote` (no older than 60 s, sides no more than 1% apart, each
  side with a size above zero; no size floor since 2026-12-28), at its midpoint. No such quote: the claim waits. Never a
  last trade, never a close. This is the rule a live buy has there.
- **Inside the regular session: today's price.** Three sources, in order:
  1. the stock's latest `iex` trade, if it is stamped at or after the session's open;
  2. else, from open + 2 min on, its two-sided `iex` quote stamped since the open, sides
     no more than 2% apart, at the midpoint;
  3. else the close of its newest one-minute bar on all exchanges (`sip` history) that
     is wholly at least 16 minutes old and starts at or after the REGULAR open. A bar is
     stamped with the START of its minute, so the newest bar asked for starts 17 minutes
     ago (`sip-bar-close.ts` `sipBarRange`, read by the Planner at `8a370696`). A minute
     with no trade that may set a price has no bar, and the claim waits. Under `extended`
     the window is the same, and this source is asked only in passes between the regular
     open and close; outside those, live quotes only. **The minute's close, not
     the last trade** (the independent review of `claims-run`, 2026-12-25; the
     Orchestrator's account): the last trade can be an average-price or
     derivatively priced print, or one cancelled since, and it would have been a fill
     price. A trade whose conditions may not set a price never sets a minute bar's
     close. That is not a promise about cancellations: the supplier's staff say a late
     cancellation leaves the bars only overnight, so a trade cancelled minutes earlier
     may still be in the bar a claim reads. A stock that trades only in odd lots has no
     price from this source, so its claim waits. Same data, same 15 minutes behind.

  Sources 1 and 2 are one call of the shared reader `fetchWeekPrices`, with no bar and
  the window [session open, now + 5 s]. It is the read `open-price.ts` makes after open +
  2 min, without its 10-minute end. Source 3 reads one-minute bars of the all-exchange
  history from the session's open (first written as the request `historyTradeUrl` makes
  for the newest trade; changed in the build, above). It is not asked before open + 17 min
  (9:47 Eastern), when nothing it could return exists. `_shared/price-state.ts` and the
  rest of `_shared` are not edited: the bar request and its reply check are imported from
  `_shared/week-edge-price.ts`. The supplier's "recent data" 403 is "not yet", never a
  failed read (`_shared/week-edge-price.ts` `isRecentDataRefusal`, imported).

  A quote is not used before open + 2 min (`open-price.ts:45` `FALLBACK_AFTER_MS`, the
  rule the opening already has). A claim waiting since the evening must not fill on the
  first wide quote of the morning. A trade counts at once. The reader says which of the
  two it returned (`source`), so a midpoint that comes back before then is dropped and the
  claim waits a minute.

**The one condition, and how recent.** In regular hours a live buy takes the latest `iex`
trade of any age; the age limit there is held for his ruling (`price-state.ts:12-15`). A
claim takes it only if it is from today's regular session. Yesterday's trade never fills a
claim. There is no shorter limit, and that is deliberate: a shorter one would leave a
claim waiting all day when its two stocks trade an hour apart, and it would be carried
although both traded. A quiet stock's last trade today is its price until it trades again.
It is also the price the app shows for it.

**Source 3 exists for one case:** a stock that trades through the day on other exchanges
and never on IEX. Without it that claim is carried although the stock traded, against "we
cannot have a stock go priceless for a whole day" and the reading he confirmed (section
0). It reads the newest minute's close only. No first print, no earlier moment. It needs no
supplier contact: the price work on main already reads this data for a waiting stock's
last trade and for the official closes. It is one small file and ships in pull request 3,
not after it: without it a stock that never trades on IEX would wait all day, be carried
every day, and block live buys of itself, which is worse than today's ending at 9:33.

**What the simpler rule costs, stated.** On 2026-12-18 IX had no `iex` bar, a first good
`iex` quote at 9:39:36 and a first `iex` trade at 9:43:31. Under this rule its claim fills
at the 9:40 pass, at that quote's midpoint. Under revision 5 it filled at about 9:46 at
32.55, the market's 9:30 print. His 2026-11-23 words "at that opening price" are kept for
every claim the opening can price. A claim it cannot price fills at the price that
appears, which is what he was shown on 2026-12-09 and 2026-12-18. The Planner reads this
as settled and asks nothing.

**How early a price can be found** (his "get the price ASAP", 2026-12-25). Every pass asks
every source that can answer at that moment. Nothing in this plan waits longer than a
source makes it wait, with one exception that is ours and is kept.

| Source | The earliest it can price a claim | What sets that |
|---|---|---|
| The opening print (the 9:30 open pass) | the first pass after the stock's first `iex` bar | the stock must trade on the one exchange the app reads live |
| 1, an `iex` trade since the open | the pass after that trade | the same |
| 2, an `iex` quote within 2% | open + 2 min | **ours**: a quote in the first two minutes is often wide, and the opening already has this rule |
| 3, the newest all-exchange minute | **open + 17 min, and no sooner** | the supplier. On the free plan it refuses all-exchange data newer than 15 minutes (403, measured 2026-12-18; price spec, section 2). A bar is stamped with its minute's start and must be whole, so the 17th minute is the first pass that can read the 9:30 minute |
| At night, a live quote | the pass after a quote that passes the live-buy test | the stock must be quoted on `overnight` or `iex`; a quiet stock often is not until morning |

- So a stock that trades at the open on other exchanges and not on `iex`, as IX did on
  2026-12-18, is priced at about 9:47 at the latest. It was 9:40 that day, from source 2.
- **Sooner than that needs the live all-exchange feed, which is a paid plan.** No free
  source has it: `sip` and `boats` live answer 403 on every measuring run. Asked on
  2026-12-25 whether to write to a supplier, he said "No" (section 11), so the table above
  is what this plan is built on.
- At night the claim follows the rule a live buy has there (his pick A, 2026-12-03): a
  live quote, never a last trade. Whether the 15-minute-late all-exchange history carries
  trades at night at all is not measured (price spec, section 9, item 4). Until it is, a
  quiet stock claimed in the evening usually fills in the morning.

**Where the rule comes from in code.** `claims_run_day` gains three keys: `schedule`,
`regular_open_at`, `regular_close_at` (the trading day's row in `market_calendar`, as
instants; null when it has none). `claims-run` decides the rule from that one reply, the
same reply that said the window is open. A reply it cannot read fails the run. No rule is
guessed. A test holds claims' rule equal to `decidePriceRule` over a fixture of instants
under both schedules.

### 2.3 One fill, whatever the retries

A later pass is a later moment and may read a different price. That is the rule, not a
fault. What is guaranteed is one fill, not one price:

1. A claim is written at most once. The commit is one transaction, and its compare-and-swap
   takes only claims that are still pending. A second pass that raced the first answers
   `claims_changed` and plans again without that claim.
2. A pass that committed nothing wrote nothing. No earlier fill exists for a later price
   to disagree with.
3. Every pass but the 9:30 open pass reads prices ONCE, for every league's stocks
   together. Two leagues never fill one stock at two prices in the same minute, and a
   sale is priced from the same read as its buy.
4. Inside one league's attempts (`run.ts` `MAX_ATTEMPTS`) the pass's prices are reused. A
   live quote is reused only while it is inside its 60 s; past that the stock is read
   again and that read is the fill.

The 9:30 open pass is unchanged: it reads a bar, which is history and the same whenever it
is read.

### 2.4 Why a claim waits, and who waits with it

A claim waits for one of three reasons. The commit stores the reason on the claim
(`claims.wait_reason`), because the reasons do not have the same consequences.

| `wait_reason` | When | Live buys of its stock, by anyone in the league |
|---|---|---|
| `price` | One of its two stocks has no price under the rule in force | refused until the claim is resolved (section 4) |
| `claim_ahead` | A manager ahead in the order claimed the same stock, and that claim waits for a `price` | already refused, by the claim ahead |
| `own_claim` | An earlier claim of the same manager still waits, and this one cannot be shown to leave that claim everything it may need: the same sale, a slot, cash or proceeds (the test below). Also a later claim that has no price yet, or would be refused at this moment | NOT refused |

- **One reason is stored, tested in this order: `own_claim`, then `claim_ahead`, then
  `price`.** A fallback whose own stocks also have no price is `own_claim`, and blocks
  nothing. Stored as `price` it would bring back the freeze the reasons exist to prevent.
  Each pass tests every waiting claim again, so when the claim it waited behind is
  resolved, a claim that still lacks a price becomes `price` at that pass.
- **The first choice comes first** (2026-12-25, section 0). A later claim of the same
  manager waits while an earlier one waits, if filling it now would stop the earlier one
  from filling. A later claim that takes nothing the earlier one needs fills on its own,
  as soon as it has a price. Holding every later claim back would keep a claim on a busy
  stock until the next morning because the manager's first choice is a quiet one. Where
  we cannot tell whether it takes something the earlier one needs, it waits.
- **The test: is the manager's own position the same or better for the claims that still
  wait?** No price of a waiting stock is needed, and none is guessed.
  `claims-run/own-claims.ts` `onOwnEarlierClaimsWaiting(later, earlierWaiting, before,
  after, saved) -> 'run' | 'wait'`. Pure, no reads. `plan.ts` calls it when the walk reaches a
  claim whose manager has an earlier claim, in their own order, marked waiting in this
  pass, whatever that claim waits for: its stock's price, its sale's price, a claim ahead,
  or a claim of their own.
  1. **The later claim is tried first, on the ledger as it stands, at this pass's
     prices**, by the code that fills (`simulateClaim`, below).
     - One of its stocks has no price: **wait.**
     - It would be refused at this moment (no slot at that price, over budget, no
       proceeds, roster full): **wait, not failed.** It may fill once the earlier claims
       are settled: it can need the cash or the slot an earlier claim's sale frees. It is
       judged again at every pass. When no earlier claim of its manager waits any more it
       is an ordinary claim, and ends as the buy path says.
  2. **It would fill: compare the manager's position before it and after it.** Run if
     all five hold. If not, step 3. **In a league with slots, a manager who holds any
     stock whose slot is derived, not recorded (`unattributedHeldSymbols`), waits here
     too,** as at step 3. Found by the property test in the build: such a stock's slot can
     move after a LATER sale, the first choice's own, and cost the first choice its fill
     (21 times in 60,000 generated leagues). Comparing the position at the moment of the
     later claim does not see that.
     1. It does not sell a stock an earlier waiting claim sells. His own example.
     2. The manager holds no more stocks than before (`userNetHoldings`).
     3. Every slot holds as many of the manager's stocks as before, and every other stock
        they hold sits in the slot it sat in (`userSlotOccupancy`, the function the buy
        uses).
     4. In a budget league, the manager has spent no more than before (`userCashSpent`).
     5. In an Equal stakes league, the manager's unspent sale proceeds and unfilled slots
        are exactly as before (`fixedNotionalFunding`).
  3. **Clearly room for all of them: run.** (The Orchestrator's addition, 2026-12-25. His
     yes was to "a backup waits only when it competes with that first choice", and before
     it he was shown "Both can go through: each one fills as soon as it has a price". "If
     we can't tell, it waits" is for the cases we cannot tell, not for the ones we can.)
     A later claim that fails the five still runs when every line below holds for the
     ledger AFTER it. Each is judged once, with no replay, and each leans to waiting.
     1. **The same sale: never.** A claim that sells a stock an earlier waiting claim
        sells always waits.
     2. **Places.** The manager's open roster places are at least the number of earlier
        waiting claims with no sale.
     3. **Slots**, in a league that has them. Every stock the manager holds has a
        recorded slot: if any one's slot is derived (`unattributedHeldSymbols`), wait.
        And the free capacity of the slots that take any stock at any price (no price
        range, no category; capacity, since a slot can hold more than one stock) is at
        least the number of earlier waiting claims that need one. **A claim needs one
        unless its own sale's slot is itself any-price and any-category.** A sale from a
        category slot does not exempt it, even when that slot would take the claimed
        stock: the buy is first-fit by slot number (`decideBuySlot`), so it can land in
        an any-slot with a lower number and leave its own slot behind. **A slot with a
        price range is never "clearly"**, so in a price-tier league this step never says
        run.
     4. **Budget league.** The cash left is at least twice the saved prices of all the
        earlier waiting claims' stocks, added together. No money is counted from those
        claims' own sales. A stock with no saved price: wait.
     5. **Equal stakes.** With k earlier waiting claims that have no sale: before the
        later claim, the next sources of money in line (unspent sale proceeds, oldest
        first, then one stake for each never-filled slot; `fixedNotionalFunding`) exist
        and are all the same amount: **k + 1 of them when the later claim has no sale, k
        when it has one.** A swap pays with its own sale and takes nothing from the line,
        so only the earlier claims' k are needed. Then every one of them is given what it
        would have been given, in whatever order they fill. With nothing needed, nothing
        is checked. (An earlier wording asked a swap for k + 1 as well and called it
        leaning to waiting. It was not safe: the independent review found the needless
        wait costing a second choice its fill when a third claim was behind it, 4 times
        in 850,000 played days, and none with this line.)

     Otherwise **wait.**
  4. **What that comes to.**
     - A later swap runs when the stock it buys goes into the slot its sale leaves and,
       in a budget league, costs no more than its sale brings in. In an Equal stakes
       league a swap spends exactly its own sale's proceeds, so it runs unless it shares
       the sale. That is his IX and TCOM example.
     - A later claim with no sale, or a swap that fails the five, runs when there is
       clearly room: free places and any-price slots for every earlier claim, and in a
       budget league cash for all of them twice over.
     - It waits when we cannot tell: a slot with a price range, a budget nearer than
       twice the saved prices, Equal stakes money that would not be the same for the
       first choice, a stock with no saved price.
- **The saved price, and its one use.** `symbols.last_price`, up to about two trading days
  old, for the stocks the earlier waiting claims of a budget league buy. A separate read in
  `claims-run/deps.ts`: `fetchDraftableAmong` selects only `symbol` and `is_draftable` and
  lives in `record-trade/preview-gate.ts` (review, finding 5). It decides wait or run in
  step 3.4 only. It never fills a claim and is never shown. **Twice** is the Orchestrator's
  number for "clearly". **The limit, stated:** a stock that more than doubles from its
  saved price by the time it fills can still find the cash gone, and then fails at its
  fill with the buy path's own reason.
- **Why not revision 9's guess.** Revision 9 replayed the earlier claims at the saved
  price, 10% lower and 10% higher, and asked whether both fit. The review ran that on the
  real code and found prices between the points where it said "run" wrongly (section 12,
  third table). Nothing is replayed now. Steps 2 and 3 are comparisons made once, and the
  only price in them is a ceiling with a wide margin.
- **Why it is safe.** Every refusal the buy path can give an earlier claim turns on five
  things: its sale stock, the roster's size, a slot, the budget, its funding. Step 2 holds
  each one fixed or better. Step 3 leaves enough of each for every earlier waiting claim
  at once, whichever of them fill and in whatever order: a place and an any-price slot
  each, the same money each, and in a budget league cash for all of them at up to twice
  their saved prices. So if an earlier claim would have filled without the later claim,
  it fills with it. One case under step 2 is not "the same": in a budget league a swap can
  leave MORE cash, an earlier claim that would not have fit then fills, and a claim after
  it may no longer fit. The manager's higher choice won, which is the rule. **The bar is a
  property test** (section 7, test 5): over any prices at all, and in a budget league any
  prices up to twice the saved ones, "run" never costs an earlier claim its fill.
- **`simulateClaim(claim, trades, prices) -> { ok: true, steps, trades } | { ok: false,
  reason, detail }`**: the sale step, then the buy step, as `plan.ts:298-355` does them
  today, extracted so that the fill and the test are one piece of code. The stand-in sale
  row keeps the `ref:N` id the walk already gives it, which no real trade has. `before` is
  the ledger the walk holds; `after` is `simulateClaim`'s `trades`.
- **Endings come before reasons.** For each claim the walk reaches, in this order:
  1. the league's refusal; a forced ending;
  2. void: an earlier claim of theirs filled with the same sale;
  3. lost: the stock was won by another claim. When a claim wins a stock, every other
     claim on it ends `lost` in that same pass: the ones the walk reaches afterwards,
     and the ones it had already marked waiting earlier in the pass (`plan.ts` at
     `1e50823c`, "A claim already left waiting for this same stock has lost it, now";
     read by the Planner). So a fallback whose stock went to someone else ends `lost`
     at once and does not wait, and no claim on a stock won by a claim is left for a
     later pass. `symbol_owned`, under 4, is for a stock taken another way: a live buy
     while the claim waited as `own_claim`. A claim whose placing raced the open pass
     may end either way;
  4. **the endings no price can change.** The claim is tried with `simulateClaim`, with
     $1.00 standing in for any leg that has no price, and the answer is taken ONLY when
     it is `not_owned` (the sale), `not_draftable` or `symbol_owned` (the buy). Any other
     answer at a stand-in price is ignored. Today `plan.ts:293` tests the price first, so
     a claim on a stock that left the league's list with no price would wait for ever;
  5. **more refusals no price can change, for a claim with no earlier claim of
     its manager waiting.** Each is taken from the same try as 4, and the claim ends
     failed with it, as it would at the open today:
     - `no_eligible_slot`, when the stock to buy HAS a price in this pass and the sale
       has none (the sale at the $1.00 stand-in, the buy at its real price).
       `validateTradeAdd` judges the slot from the buy's price before it looks at
       money, and the sale frees the same slot at any price;
     - `no_eligible_slot` for an UNPRICED buy, in one case: the stock's category fits
       none of the manager's free slots, counting the slot its own sale frees. A slot's
       price range can turn on the price; its category cannot. A free slot that takes
       the stock's category at some other price range, or that has no category, still
       means wait: there the slot cannot be judged without the price (the re-check of
       `claims-run`, 2026-12-25; the Orchestrator's reading, taken by the Planner as a
       case of the same rule). As built (`plan.ts`, `02d9cc05`, read by the Planner): a
       stock whose categories were not read still waits;
     - `roster_full`, for a claim with no sale. The count of stocks held is no price's
       business (`validateTradeAdd`, `holdings.size >= numRounds`, before any slot or
       money). The case: one open place, the manager's first choice fills it, and the
       second has no sale. (A claim with a sale sells first, so it gets this answer
       only when its manager holds more stocks than the league has places. That claim
       WAITS, as built and pinned by a test: this ending is for claims with no sale.)
     - `no_proceeds`, in an Equal stakes league, for a claim with no sale: no unspent
       sale proceeds and no never-filled slot (`resolveFunding`). No price makes money
       appear.

     `over_budget` and `proceeds_unavailable` at a stand-in are still ignored.
     **Why:** left waiting as `price`, such a claim would keep everyone in the league
     from buying its stock, all day or until its sale stock trades, and then fail
     anyway, at no cost to its manager (the security review and the independent review,
     2026-12-25; the Orchestrator's reading, and the Planner's). It is not a claim
     failing for want of a price: no price could save it. A live sale by the manager
     later that day could have made room; the open does not wait for that today either,
     and the claim can be placed again. With an earlier claim of the manager waiting
     none of the three ends it: it waits as `own_claim`, which blocks nothing (the test
     below, step 1);
  6. then the three reasons: `own_claim`, `claim_ahead`, `price`.

  The $1.00 is never written to a step, an outcome or a fill.
- **"Ahead" is the order as the walk has it at that moment.** If A's first claim waits
  and A's second fills, A goes to the back in that pass. B, who was behind A, is then not
  behind A: B's claim on the stock A's first choice waits for is no longer `claim_ahead`.
  This is "Not protected: the manager's place in the order", below.
- **A later claim that waits behind its owner's first choice holds nothing,** whether it
  waits because it competes or because we cannot tell. Its stock can go to another
  manager's claim or to a live buy. He was told both halves on 2026-12-25 ("If we can't
  tell, it waits"; a backup is not reserved while it waits). There is no fourth reason.
- **It reads only the manager's own claims and roster.** Whether another manager claimed
  the same stock plays no part, so a wait tells the manager nothing about anyone else
  (claims are blind, 2026-11-23).
- **Not protected: the manager's place in the order.** A later claim that fills on its own
  still sends its manager to the back, so another manager who also claimed the waiting
  first choice is then ahead for it. The Orchestrator told him this with the rule
  ("getting a stock always moves you to the back") and his reply did not speak to it. It
  stands as told.
- **A fallback holds nothing.** While it waits behind its owner's first choice, other
  managers' claims on its stock run, and live buys of it go through. If the first choice
  then fails, the fallback runs against the ledger as it stands and may fail
  `symbol_owned`. Otherwise one quiet first choice with four busy fallbacks on the same
  sale would freeze four busy stocks for the whole league for hours, at no cost to the
  manager.
- **A manager behind, on a contested stock,** waits only while the claim ahead waits for a
  `price` (the stock's, or its sale's): "someone else with a higher waiver priority
  claimed AMD. I don't get it." A missing price is our fault and must not change who gets
  the stock. `plan.ts` `onContestedByWaiting() -> 'wait'`.
- **What is left of the freeze.** A claim that buys a busy stock by selling a quiet one
  waits for the sale's price. Its busy stock is refused to live buyers in that league
  until the claim fills. A manager can do this with at most five claims, each a real swap
  they are locked into, and each needs a different quiet stock they hold. Kept: otherwise a
  lower place in the order, or a live buyer with no place at all, takes the stock.
- A later claim no longer takes the slot or the money a waiting first choice needs: it
  waits (the test above). One thing still can: the manager's own live buy during the day,
  which is their own act. It is not refused, and the first choice then fails at its fill
  with the buy path's own reason (rubric C6).

### 2.5 The long wait under `extended`

A stock with no live quote at 9:00 PM waits until it has a price. On the free data a live
quote exists from 8:00 PM to 4:00 AM Eastern, for heavily traded stocks only (price spec,
section 2). A claim on any other stock fills after 9:30 AM, 12.5 hours later, in the first
pass in which both its stocks have traded that morning. With no trade all day it waits
until the window closes at 8:00 PM and is carried. He was told the usual case on
2026-12-09 ("never later than the Monday 6:30 AM open") and answered "yes that's the
rule".

| | What happens | Standing |
|---|---|---|
| The day it belongs to | `run_date`, its trading day, does not change while it waits. The window is one piece from 9:00 PM to 8:00 PM, so "due", the lock, the hold and the late check all use that one day. The "is yours" push is sent for a fill on or before `run_date`'s Eastern date (`draft-order-notify/plan.ts`), which covers Sunday 9:05 PM and Monday 9:46 AM alike | built |
| Cancel and reorder | Locked from the window's opening instant until the claim is resolved or carried (`cancel_claim`, `set_claim_order`). A waiting claim cannot be cancelled for up to 23 hours. The row he approved on 2026-12-09 had no Cancel ("Selling KO · fills by Mon 6:30 AM PT"; that grey line itself left the row on 2026-12-12, section 11). Changing it needs his word and a drawing (price spec section 6, point 5). Not proposed. After a carry both work again until the next opening, one hour later on a weeknight | built; his row |
| The late-run check | A league is late when its window has been open 15 minutes with a due claim and no `claims_runs` row. The open pass writes that row even when every claim waits, so a waiting league is never late. The stale arm (section 6) watches the wait passes | section 6 |
| The window's close (8:00 PM; Friday's ends the week) | `claims_move_unrun` carries every pending claim to the next trading day and returns it to `stage = 'queued'`. On a weeknight that window opens one hour later; on a Friday, Sunday 9:00 PM. It is an ordinary claim there: the waiver order at that run decides | section 3 |
| The weekly order reset | It can land inside an open window: it is called on every scoring run, and a week scored late (a Monday heal) resets the order on Monday. Rule: the order as it stands at the pass that fills the claim decides ("The waiver order used is the order at the run that finally happens", the plan he approved on 2026-11-23). The commit's compare-and-swap on the waiver order answers `order_changed` and the pass plans again. Nothing new is built; one test pins it | the Planner's reading |
| A switch of schedule | Made only while the market is closed under both schedules (`20261219000000`, header). Every waiting claim has been carried and is `queued` by then | built |
| The scored week | A claim's sale at Sunday 9:00:03 PM sells a stock that was held at the week's opening instant, whose starting price is read from history 20 minutes later. "A stock held at the open and sold before its starting price exists follows the same rule, with no case of its own" (price spec section 7). The worker shows by test that such a stock gets its starting row and its gain, and that the bought stock is a mid-week purchase at its fill price. The same shape exists today at Monday 9:30 | to verify |

Two stretches can carry a claim whose stock did trade. Both are accepted as rare, and
both show in the repair log: a stock that never trades on IEX and whose first trade
anywhere falls in the regular session's last 17 minutes; and, under `extended`, the hours
from 4:00 to 8:00 PM, when the free data has no live price for any stock.

## 3. The data model and the commit

**Columns (migration A).**

- `claims.stage text not null default 'queued'`, CHECK in (`'queued'`, `'waiting'`);
  `claims.waiting_since timestamptz`; `claims.wait_reason text`, CHECK in (`'price'`,
  `'claim_ahead'`, `'own_claim'`). CHECKs: `stage = 'waiting'` only while `status =
  'pending'`; `wait_reason is not null` exactly when `stage = 'waiting'`. The reason is an
  explicit column, so nothing reads a NULL as a kind (CLAUDE.md, "Overloaded NULLs").
- **No manager's session can read `wait_reason`** (the Planner's finding, 2026-12-25, made
  while recording the Design Lead's "the app does not read that column"). `authenticated`
  holds SELECT on the whole `claims` table (`20261211000000:185`) under the policy
  `claims_select_own`, so a column added to it is readable by the claim's owner through
  the API, whatever the app selects. `'claim_ahead'` on one's own claim says that a
  manager ahead claimed the same stock, which is what blind claims forbid (2026-11-23; and
  "I don't want people to be able to scrape anything", 2026-10-08). An app that does not
  ask for a column is not a boundary. So migration A revokes SELECT on `claims` from
  `authenticated` and grants it back by column: every column the table has today, plus
  `stage` and `waiting_since`, and not `wait_reason`. The app's one read of the table
  names four columns (`claimsApi.ts:26`; `git log -S` finds no other form in any build),
  so no shipped build loses a read. A later column is then closed until someone opens it.
  The requirement is fixed; the mechanism is for the builder and the security reviewer to
  confirm (the other route is a side table no manager can read).
  - What no grant hides: a manager whose only claim sells nothing, on a stock that visibly
    trades, and which stays pending, can work out that someone ahead claimed it. That
    follows from the rule itself (section 2.4, "A manager behind"), not from any column.
- The trigger `claims_before_update` (`20261212300000:159-169`) gains: when `new.status <>
  'pending'`, set `stage = 'queued'`, `waiting_since = null`, `wait_reason = null`. Every
  writer that ends a claim then satisfies the CHECKs without knowing about stages.
- `claims_runs`: `claims_waiting integer not null default 0`; `wait_checked_at
  timestamptz` (the last pass); `wait_passes` and `wait_bad_passes`, `integer not null
  default 0`; `wait_bad_since timestamptz` (the start of the present unbroken run of bad
  passes; null after a clean one); `wait_longest_gap` and `wait_longest_bad`, `interval
  not null default '0'` (the longest time between two passes, and the longest unbroken run
  of bad passes, so far that day); `wait_detail jsonb not null default '{}'` (the last
  pass: the stocks with no price, the stocks whose read failed, and the stocks not read,
  each with the time it was last read, kept apart). The per-claim stage is the truth; the
  counts are a report.
- **A bad pass, for a league:** a read of a stock its waiting claims need failed, or one
  of those stocks has gone 5 minutes without being read because of a cap (section 5).
  Every other pass is clean. A stock that was not asked is never counted as "no price",
  however short the time.

**One commit function, two passes, no signature change.** `p_plan` gains `pass:
'open'|'wait'` (absent = `'open'`, so the `claims-run` in prod is unchanged during
rollout) and the outcome status `'wait'` with its `why`.

- **Both passes compare the same set:** every pending claim of the league with `run_date
  <= day`, whatever its stage. A wait pass therefore also takes a claim that is due and
  still `queued` in a league whose row exists (a claim whose placing raced the open pass).
  It is processed at the next pass, not stranded, and it cannot make every pass answer
  `claims_changed`.
- `open`: today's commit, plus `'wait'` outcomes: no steps, the claim stays pending with
  `stage = 'waiting'`, `waiting_since = now()` and its reason. The row is written as
  today, with `claims_waiting`, and with `wait_checked_at = now()` when any claim waits,
  so the stale arm works even if no wait pass ever runs.
- `wait`: refused `bad_plan` unless the row exists. Refused `window_closed`, with nothing
  written, unless `trading_window_status(clock_timestamp())` is open for `p_run_date`
  (as built: `clock_timestamp()`, the real moment, where `now()` is the moment the
  transaction began, which can be before the wait for the locks). That is read
  under the commit's locks: without it a pass that began at 7:59:58 PM could fill after
  the close and before the carry. Same locks in the same order (`:106-127`), same
  claim-order and waiver-order checks. It resolves what it can, rewrites each still
  waiting claim's reason, adds its counts to the row, and sets `claims_waiting`,
  `wait_passes + 1`, `wait_longest_gap` (the greater of itself and `now() -
  wait_checked_at`), `wait_checked_at`, the bad-pass fields and `wait_detail`. A plan in
  which every outcome is `'wait'` is legal: it is the heartbeat.
- `served` continues (`row.claims_won + n` in a wait pass), so the Claims report lists a
  late fill after the open's.
- Every won outcome records `fill: 'open'|'late'` from the PASS (the commit's knowledge,
  not the plan's word): `'late'` from a wait pass, and from an open pass under `extended`
  that commits 10 minutes or more after the window's opening (section 6), `waited_since`, and the price's own facts: `price_source`
  (`bar_open`, `last_trade`, `midpoint`, `quote_mid`, `sip_bar_close`) and `priced_at` (the
  bar's, trade's or quote's own time; for `sip_bar_close` the bar's stamp, which is the
  START of its minute, so the trade is from the minute that follows it), so any fill can be checked against the supplier's
  history afterwards. A claim with a sale records the same two facts for the sale's price
  (as built).

**Every reader, for a league with claims still waiting:**

| Reader | Behaviour |
|---|---|
| `claims_run_day` | `due` unchanged (no row yet). New key `waiting`: leagues with a row for the day and any pending claim with `run_date <= day`. New keys `schedule`, `regular_open_at`, `regular_close_at` |
| Minute cron `claims_run` | Re-scheduled (migration B) to post when `due` OR `waiting` is non-empty |
| `claims_run_state` | Adds `stage`, `waiting_since`, `wait_reason` per claim |
| `claims_hold_active` | Unchanged. The open pass's row lifts the league hold, so the league's other trading opens on time. The per-stock block (section 4) takes over |
| `claims_move_unrun` | At the close it carries waiting claims as it carries any unrun claim (`20261224000000:149`) and in the SAME statement returns them to `stage = 'queued'` with no reason. It writes a new `repair_log` kind, `claims_carried_no_price`, with the claims, the stocks and the row's counters in `detail`. `worked` is false only when we stopped looking, or our reads were bad, for more than 5 minutes at a stretch: `wait_longest_gap` or `wait_longest_bad` above 5 minutes, each counted up to the window's close (the time from the last pass to the close is a gap; a run of bad passes still open at the close is counted to the close). So a job dead from 10:00 to 3:50 reads false although its last pass was fresh, and one failed read among hundreds of passes reads true |
| `claims_run_check` | The late arm is unchanged (the row exists, so the league is not late). New stale arm, section 6 |
| `cancel_claim`, `set_claim_order` | Locked on the day (the opening has passed). After a carry the run date moves, so both work again until the next opening |
| The app's Claims list | The row stays (pending). What it shows is settled in section 11: the card's "Fills" row changes with the time, the claim's own row does not. The app never reads `wait_reason` |
| Claims report | Unchanged SQL in this build; late fills sort after the open's by `served`. Before the switch its grouping changes to the Eastern date of each fill, in its own pull request (section 11) |
| `onMissedDay` (`plan.ts:189`) | A guard nothing reaches: the run's read moves the league's claims first (`20261224000000`). A claim left on an old date by a failed move is treated as due, never ended |

## 4. No live buy ahead of a claim that waits for a price

1. **A buy** (or a swap's buy leg) of stock S in league L is refused while L has a pending
   claim buying S with `wait_reason = 'price'`. Any manager, the claimant included. Same
   league only. A claim waiting as `own_claim` blocks nothing. One waiting as
   `claim_ahead` needs no block of its own: the claim ahead of it has one.
2. **A sale** (or a swap's sale leg) of stock K by manager M in L is refused while M has a
   waiting claim in L that sells K, whatever its reason. Otherwise selling K live would
   cancel a locked claim by the back door.
3. **Only today's claims block.** The block counts a claim only if its `run_date` is the
   trading day of the window open now. A claim left `waiting` on an old date by a failed
   move blocks nothing.
4. Nothing else is blocked.

**Mechanism.** One new definer RPC `claims_trade_hold(p_league_id uuid, p_user_id text,
p_buy_symbol text, p_sell_symbol text) returns jsonb` (`{hold, waiting:'buy'|'sale'|null}`).
**When both are true it answers `'sale'`** (as built): otherwise a manager with a locked
sale could offer it in swap after swap and learn from the answers which stocks are claimed.
It also evaluates today's league hold, so `record-trade` makes ONE call
(`record-trade/claims-hold.ts`; the call site `index.ts:490` passes `symbol` and, for a
swap, `sell_symbol`). `claims_hold_active` stays, with its grant, for the `record-trade`
in prod and for a rollback.

**What each refusal says (claims are blind).** PRODUCT_RULES 2026-11-23 allows one leak:
for at most 10 minutes after the open, "Claims are being processed. Try again in a
minute." A `claims_processing` refusal on one stock for hours would say which stock. So:

- **The buy block answers LAST, right before the write** (the security review of pull
  request 2, 2026-12-25; the Orchestrator's account; the server is being built so).
  Revision 10 first had it answer before every other check. Then anyone could ask for
  free whether a stock is claimed, for example with a swap naming a stock they do not
  own: the block's answer came back in place of the refusal they should have got. Now
  every other refusal reads the same whether or not the stock is claimed, and the block
  shows only on a buy that would otherwise have gone through. The league's hold still
  answers where it does today.
- **A preview never shows the block.** A preview writes nothing and costs nothing, so a
  block that showed there would be the same free test. `record-trade`'s preview is never
  held today (`index.ts:487-488`, "The preview is never held"); the per-stock block
  follows it. The single preview, the list preview and `price_state` answer exactly as
  they do when nobody has claimed the stock (raised by the Test Lead, 2026-12-25; it
  checks this under rubric C3).
- **Its reason follows the price rule in force:** `no_price` while `regular` is in force
  (a real price read there never answers `no_live_price`, so that reason would itself be
  a tell), and `no_live_price`, with `symbol` and `last_trade_at`, in the added hours.
  As built (`claims-hold.ts` `claimedBuyReply`, read by the Planner on main): the rule
  is the one a real price read would use at that moment (`decidePriceRule`), so inside
  the regular hours it is `no_price` under either schedule; and `last_trade_at` is sent
  as null, because no trade time is invented.
  Both are replies `record-trade` already gives for a stock with no price, and the app
  has the words for both. When the claim waits for its own stock's price, the words are
  true. When it waits for its SALE's price, a member can see a live price on the stock
  and still be told it has none: a contradiction that names no claim and no manager.
  Someone who knows how the app works could infer the stock is claimed. The security
  reviewer has seen this and it stands.
- **The sale block answers `{ok:false, reason:'claim_locked'}`** (200), for a sale and for
  the sale leg of a swap. Not `claims_processing` (the Design Lead, 2026-12-25, taken by the
  Orchestrator; the server is built so). `claims_processing`'s approved words end "Try again
  in a minute.", which his 2026-11-23 exception bounds to ten minutes after the open; this
  lock can last 23 hours. `claim_locked` is what `cancel_claim` already answers for the same
  claim at the same time, so one reason means one thing, and only the claim's owner can get
  it. It is a 200 like the other refusals: a 5xx makes the app say it could not confirm the
  trade.
  - **The league's hold answers first.** While it is on, every trade in the league is
    refused `claims_processing`, as today, for at most ten minutes.
  - **What a phone shows.** Build 18, and any build before pull request 4, knows neither
    reason on its trade screens and says "That trade didn't go through." with no Try again
    (the Design Lead's reading of build 18's code, `f1f11424`; not run). True, and less
    exact, so the server changes first. From pull request 4: "Claims are being processed."
    alone, with no Try again (section 11).
- One app fix rides along: `apps/mobile/lib/money/recordTradeOutcome.ts:41-42` keeps
  `symbol` only for `no_price`, and `tests-deno/quote-state-hours.test.ts:111-114` pins
  that it is dropped for `no_live_price`. A swap needs the server's `symbol` to name the
  leg.

**Why the edge check is enough, and its two limits.** The waiting mark is written in the
same transaction as the `claims_runs` row that lifts the league hold, so there is no
instant when neither applies. Limit one: like the hold, the block is fail-open on a read
error (`claims-hold.ts:10-16`). Limit two: the check is read before the trade's write, not
under its lock, so a live buy that passed the check seconds before a commit marked a
claim waiting can still go through. Rare, accepted. In both cases the trade that slips through makes the claim fail at its fill with
the ordinary reason, never two owners: both writes go through `record_trade_atomic`'s
compare-and-swap. `record_swap` and the league lock (`20261226000000:177-185`,
`20261227000000:104-105`) are unchanged.

## 5. The passes in `claims-run`

- **Who retries.** The same `claims_run` minute cron, re-scheduled to post when `due` or
  `waiting` is non-empty. No new cron, no new function. `claims_run_check` posts too when
  the wait passes go stale.
- **Per league.** No row yet: the open pass. Row exists and pending claims due: a wait
  pass over those claims, in waiver order.
- **The reads.** The 9:30 open pass calls `open-price.ts` league by league, as today.
  Every other pass reads once, before the league loop, for all the stocks of all the
  leagues it will touch:
  - night: one many-stock latest-quotes request per feed (`overnight`, then `iex` for the
    stocks the first left without a live quote), judged by `judgeQuote`, imported, so the
    numbers cannot drift from a live buy's;
  - regular session: one `fetchWeekPrices` call (sources 1 and 2), then source 3 stock by
    stock for the legs still without a price, at most 20 requests a pass.
- **One bad symbol must cost only itself.** A many-stock request that answers 4xx is asked
  again stock by stock, at most 30 single requests a pass (the `enrich-symbols` fix,
  CLAUDE.md success signals #7). This is done in `claims-run`'s own wrapper;
  `_shared/week-price.ts` is not edited. **Not for a 401, a 403 or a 429** (as built): the
  key or the rate limit is the cause, not a symbol, and thirty more requests would not
  help. The claims wait, and it is a failed read like any other (below).
- **Under a cap, the stocks left out go first next time.** A stock a cap left unread goes
  into its league's `wait_detail.not_read` with the time it was last read. The next pass
  reads the leagues' states before it reads prices, asks those stocks first, the longest
  unread first, and then the rest in sorted order. With N stocks and a cap of C every
  stock is read within `ceil(N / C)` passes, however far apart the passes are. No start is
  taken from the clock: a start worked out from the minute stops moving when passes come
  every second or third minute (40 stocks, a cap of 20, a pass every second minute: half
  are never read).
- **Unread is undone work only after 5 minutes.** With more stocks than the cap, some are
  unread in every pass while all of them are read every few minutes. That is the cap
  working, and it is noted in `wait_detail` only. A stock that has gone 5 minutes without
  being read makes its league's pass bad (section 3) and the run not a success (section
  6). Five minutes is the limit a stall already uses.
- **The window closed under the pass.** A wait commit that answers `window_closed` ends
  that league quietly, as its own result (`closed`): not a failed league and not work. The
  carry has those claims. Today `run.ts:185-186` turns any refusal it does not know into a
  failed league, so the case is added there.
- **A failed read is never "no price".** The claim waits; the stock goes into
  `wait_detail.fetch_failed`; the pass is a failed run (section 6). A 200 reply that
  comes without its map of stocks is a failed read too, not "no stock has a price" (as
  built).
- **Wait passes start from a different league each minute** (as built), so a pass that
  runs out of time does not leave the same leagues unreached every minute.
- **The missing-price seam** (`plan.ts` seam 1): `onMissingPrice({ pass, rule, nowMs,
  openMs, requestFailed })` returns `'defer'` or `'wait'`, never `'fail'`. `'defer'` (the
  whole league waits) only in the 9:30 open pass, until open + 3 min, or open + 10 min if
  the read failed, as today. Everywhere else `'wait'`: that claim waits and the rest of the
  league is processed at once. `no_price` and `invalid_price` are no longer written.
- **At the evening opening** the open pass runs at the first cron tick after 9:00:00 PM,
  and the league hold lifts when it commits. If the `overnight` quotes are not yet fresh in
  that first second (not measured; section 11), those claims are marked waiting and fill
  at 9:01 PM.
- **New private files in `claims-run/`:** `price-rule.ts` (which rule a pass uses, from
  `claims_run_day`'s reply), `current-price.ts` (the read for a pass: the night quotes,
  today's price, the stock-by-stock retry, the unread-first order), `sip-bar-close.ts` (source
  3; first planned as `sip-last-trade.ts`), and `own-claims.ts` (the first-choice test, section 2.4; pure). `simulateClaim` is
  extracted inside `plan.ts`. `deps.ts` gains one read for the test: `symbols.last_price`
  for the stocks that waiting claims buy in budget leagues (section 2.4, "The saved
  price"), with `error` checked; a failed read is "no saved price", so the claim waits. `open-price.ts` is not edited. Every RPC result in `deps.ts` stays
  destructured with `error` checked.

## 6. What is recorded, and the push

- **Work is claims resolved.** A pass's `work` counts the claims it ended (won, lost,
  failed, void). A claim still waiting, and the heartbeat, are not work. So a pass that
  resolves nothing reports `work=0`, and by the shared rule (`_shared/job-status.ts`) it is
  written only over a trivial row: it never replaces a same-day `failed` or an earlier
  "committed N".
- **A failed price read is a failed run** (rubric J2). The claims wait, because nothing
  ends for a fault of ours, but the pass is recorded `failed` with `price reads failed: N
  stocks`. A stock that has gone 5 minutes unread under a cap is undone work too: `price
  reads behind: N stocks`, also `failed`. Unread for less than that is not. A pass that only waits on a missing price is a success that says how many
  claims wait and why: `committed N; waiting W claims in L leagues (oldest since HH:MM)`.
  It is never "no claims due".
- **The status row is not the record.** `cron_job_status` is one row per job per day, and
  a later pass that fills a claim is written over a same-day `failed`. For a job that now
  runs every minute for up to 23 hours, the record is `claims_runs` (the counters of
  section 3, which add up over the day) and `repair_log`.
- **The stale arm of `claims_run_check`.** A league with claims waiting is stale when
  `wait_checked_at` is 5 or more minutes old (cause `no_pass`: nobody is checking,
  including the case where no wait pass ever ran), or when `wait_bad_since` is 5 or more
  minutes old (cause `reads_bad`: failed, or 5 minutes unread). It writes `claims_wait_stale` and
  posts, every 5 minutes, like a late league. `repair_log` keeps one row per kind, league
  and day; a second stall the same day reopens that row (`worked` back to null) and adds
  one to `detail.stalls`, so it is not lost and is counted once.
- **When a stall settles** (`worked = true`): only when a pass has run since the stall
  began AND `wait_bad_since` is null, which means that pass was clean. A pass that runs
  but is still bad does not settle it. An open `claims_wait_stale` row whose day's window
  is over is settled `worked = false` (as built): no later pass can come for it.
- **`fill` is the pass's**: `'open'` from the open pass, `'late'` from a wait pass. `late`
  (`run.ts:162`) is computed for the open pass only.
  - **One exception, under `extended`** (the Design Lead's finding, 2026-12-25, taken by
    the Orchestrator): an open pass that commits 10 minutes or more after the window's
    opening records `'late'`. Under `extended` the open pass fills at that minute's price
    (section 2.2), so "at the open" would be false for it. Under `regular` the open pass
    always fills at the opening print, however late it runs, so it is always `'open'`.
    The 10 minutes are the hold's (`HOLD_MS`, the `late` of `run.ts:162`). The commit
    decides it, from its own clock, `trading_window_bounds` and the schedule in force,
    like the rest of `fill`; nothing is passed from `run.ts`. If either cannot be read
    it records `'late'`, so a fill is never called "at the open" on a guess (the
    Orchestrator, 2026-12-25, as built).

**The push.** `decideClaimWon` (`draft-order-notify/plan.ts:296-326`) accepts a late fill.
`claimWonMessage` says "`$X` at the open" (`:280`), which is false for one. `run.ts:172-176`
adds `outcome` to the select, and a late fill's push is today's words without "at the
open": "$187.20", or "$187.20 · paid by selling KO". No new word is written. Confirmed by
the Design Lead on 2026-12-25 (section 11): the title stays "IX is yours", and "at the
open" is said only when `outcome.fill` is exactly `'open'`; anything else, a missing value
included, gets the shorter line. This change deploys BEFORE
`claims-run` (section 8), so no late fill is ever pushed as "at the open". The
service-role SELECT on `claims` it needs landed in #754 (`20261228000000`).

## 7. Build list, grants, tests

**Migrations (new files only; nothing applied is rewritten). The stamps are provisional
and above `20270102000000`, the newest on main (`a0073f79`); the Orchestrator re-stamps if
main moves first.**

- `20270103000000_claims_wait_at_open.sql`: the columns and CHECKs (section 3);
  `claims_before_update`; `commit_claims_run` re-created from `20261225000000`'s body byte
  for byte plus the marked changes; `claims_run_day` (the four keys); `claims_run_state`
  (three fields); `_claims_move_league` (the carry row); `repair_log_kind_check` as a
  superset (+`claims_carried_no_price`, `claims_wait_stale`); a new
  `_claims_wait_stale_leagues` and `claims_run_check` (both arms); new
  `claims_trade_hold`. Grants: every function revoked BY NAME from `public, anon,
  authenticated, service_role`; then `commit_claims_run`, `claims_run_day`,
  `claims_run_state`, `claims_trade_hold` granted to `service_role` only; the `_` helpers
  and `claims_run_check` to no role. `claims_hold_active` is not re-created and its grant
  is not touched. **The table's read grant changes** (section 3): `revoke select on
  public.claims from authenticated`, then `grant select (...)` on the column list without
  `wait_reason`. `service_role`'s table grant (`20261228000000`) is untouched.
- `20270103000001_schedule_claims_run_waiting.sql`: unschedule and schedule `claims_run`,
  the same vault key read, `timeout_milliseconds := 180000`, the guard `due` OR `waiting`.
- `docs/security/2027-01-03-claims-wait-checks.sql`: proacl EXPECT lines, the cron
  command, and an effect block that ends in RAISE.

**Deploy units** (one deploy = that function's private files; nothing under `_shared/` is
edited):

| Unit | Files | Imports, all unchanged |
|---|---|---|
| `record-trade` | `claims-hold.ts`, `index.ts` (call site); as built, `swap.ts` too (a swap's buy block is answered there, last) | none new |
| `draft-order-notify` | `plan.ts` (`claimWonMessage`), `run.ts` (select) | none new |
| `claims-run` | `plan.ts`, `run.ts`, `deps.ts`; new `price-rule.ts`, `current-price.ts`, `sip-bar-close.ts`, `own-claims.ts` | `_shared/week-price.ts`, `_shared/price-state.ts`, `_shared/week-edge-price.ts`, `record-trade/commit.ts`, `gate.ts`. `claims-run` is then in the deploy set of any later change to `price-state.ts` |
| the app | `recordTradeOutcome.ts:41-42` and its test (any time); `claimsApi.ts` select and the row's line (after the Design Lead's row) | n/a |

Then `node scripts/gen-architecture.mjs`, and refresh `docs/architecture/db-snapshot.json`
after the push (grants, cron).

**Grants to verify after the push** (never assume; CLAUDE.md): `SELECT proname, proacl
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND
proname IN ('commit_claims_run','claims_run_day','claims_run_state','claims_trade_hold',
'claims_hold_active','claims_run_check','_claims_wait_stale_leagues','_claims_move_league',
'claims_before_update');` EXPECT `{postgres=X/postgres,service_role=X/postgres}` for the
FIVE service functions (the first five named, `claims_hold_active` among them),
`{postgres=X/postgres}` for the rest, and no `anon=`, `authenticated=` or `=X`. Table
privileges: `has_table_privilege('authenticated','public.claims','SELECT')` f (the read is
by column now), `has_column_privilege('authenticated','public.claims','symbol','SELECT')`
t, the same for `stage`, and `...('authenticated','public.claims','wait_reason','SELECT')`
f; `...('authenticated','public.claims','UPDATE')` f,
`...('service_role','public.claims_runs','SELECT')` f, `...('anon','public.claims','SELECT')` f.

**Tests, each named for the defect it pins.**

Hermetic Deno (`claims-run/plan.test.ts`, `run.test.ts`, `open-price.test.ts`, new
`price-rule.test.ts`, `current-price.test.ts`; `record-trade/claims-hold.test.ts`;
`draft-order-notify/plan.test.ts`):

1. `a claim with no price after the opening wait WAITS, never no_price` (the IX defect).
2. `one claim fills and one waits in the same league`; only the winner moves back.
3. `two waiting claims, one gets a price`: that one fills, the other still waits.
4. `two managers waiting on one stock: the one ahead when the price appears wins, the other loses waiver_order`.
5. Own claims (`own-claims.ts`, hermetic).
   **The property:** `over generated ledgers (Equal stakes, budget, price tiers, category slots), claim lists, and ANY positive
   prices for the waiting stocks (in a budget league: any up to twice the saved price): whenever the test says run, each
   earlier claim that fills without the later claim also fills with it, or a claim earlier still in that manager's order fills
   where it did not before`. In Equal stakes and tier leagues
   the earlier claims' fills are identical, quantity and slot included.
   **The cases, each by name:**
   `a swap with a different sale into the slot its sale left: runs while the first waits`;
   `the same sale: waits as own_claim`;
   `a claim with no sale behind a waiting first choice that has no sale: one open place: waits; budget for one: waits`;
   `clearly room, budget: two open places and cash for twice the first choice's saved price after the later claim: runs`;
   `budget: cash for 1.9 times the saved price: waits`; `budget: no saved price for the first choice: waits`;
   `budget: two earlier waiting claims: the saved prices are added, and no money is counted from their sales`;
   `clearly room, slots: two open any-price slots, two claims with no sale: the second runs`;
   `slots: the open slot left for the first choice has a price range: waits`; `price tiers: never runs by step 3`;
   `slots: the first choice is a swap out of an any-price, any-category slot: it needs no open slot`;
   `slots Health (0), any (1), Tech (2, holding X); first choice sells X for a Tech stock, second choice a Health stock with
   no sale; a later Health claim with no sale: WAITS` (first-fit puts the first choice in the any-slot; the Orchestrator's case);
   `a held stock whose slot is derived, not recorded: step 3 waits`; `an any-slot with capacity two counts as two`;
   `category slots: an open slot of another category does not count`;
   `Equal stakes: two never-filled slots, two claims with no sale: the second runs and each is given one stake`;
   `Equal stakes: one earlier waiting claim with no sale, one never-filled slot, a later swap: runs (k sources, not k + 1)`;
   `whole days played pass by pass, with the later claims and without them: no claim that fills without them fails to fill with them` (the review's method; it found the swap case);
   `the same sale never runs, however much room`;
   `budget, $100 left, first choice last seen at $100, a later swap that nets -$5: waits` (review 1);
   `budget, a swap that costs no more than its sale brings in: runs`;
   `price tiers $0-95, $95.01-105, $105.01-200: a swap whose buy lands in another slot than its sale left: waits` (review 1);
   `category slots: a swap whose buy takes the flex slot and leaves a category slot: waits`;
   `IX $50 selling K waits, TCOM $290 selling K, AMD $80 cash: AMD waits` (review 2);
   `$50 left, IX $32 selling K at $300 waits, TCOM $200 cash: TCOM waits, and fills in the pass after IX fills` (review 4);
   `a swap that fits only the slot the first choice's sale frees: waits, then fills`;
   `Equal stakes, one unspent sale, two cash claims: the second waits`;
   `Equal stakes, two unspent sales of the same amount, two cash claims: the second runs`;
   `the saved price is never written to a step, an outcome or a fill`;
   `Equal stakes, unspent sales of $1,200 (older) and $800, two cash claims: the second waits; the first is funded by the $1,200` (review A);
   `the first choice waits only for its sale's price: the same answers`; `the first choice waits as claim_ahead: the same answers`;
   `a later claim with no price is stored own_claim, not price` (the order of the three reasons);
   `it becomes price at the pass after its first choice ends`;
   `when the first fills, the same-sale claim is void`; `when the first fails, it runs`;
   `a later claim refused at this moment waits; once no earlier claim waits it ends with the buy path's reason`;
   `a manager behind does not wait behind a fallback`;
   `a first choice whose stock left the list, with no price, ends not_draftable at the next pass, and the later claim then runs` (review 3);
   `a stand-in answer of over_budget or roster_full ends nothing; no_eligible_slot ends nothing when the BUY has no price`;
   `busy X paid by quiet Z, X fits no slot even with Z sold: ends failed no_eligible_slot at once, and X can be bought live`;
   `the same with an earlier claim of that manager waiting: waits`; `the same in a budget league where only the money is short: waits`;
   `an unpriced buy whose category fits no free slot, counting the slot its sale frees: ends failed no_eligible_slot, and its stock can be bought live`;
   `the same with a free slot of that category at another price range, or a free slot with no category: waits`; `the same with an earlier claim of that manager waiting: waits`;
   `one open place, the first choice fills it, the second has no sale and no price: ends failed roster_full in that pass, and its stock can be bought live`;
   `Equal stakes, no unspent proceeds and no never-filled slot, a claim with no sale and no price: ends failed no_proceeds`;
   `either of those with an earlier claim of that manager waiting: waits as own_claim`;
   `Equal stakes with price ranges, an unpriced buy answers no_eligible_slot first at the stand-in: waits`;
   `a manager holding more stocks than the league has places, an unpriced swap: waits, not ended`;
   `a fallback whose stock was won earlier in the pass ends lost, not waiting` (review 6);
   `A's first claim waits, A's second fills: B is no longer claim_ahead behind A` (review 7);
   `the $1.00 stand-in is never written to a step, an outcome or a fill`;
   `simulateClaim gives the walk the same steps as before the extraction` (the existing plan tests, unchanged).
6. `a cash claim behind a claim waiting on its sale price waits as claim_ahead; it runs once the claim ahead fails`.
7. `a claim left on an earlier day by a failed move is due, never missed`.
8. `a carried claim is an ordinary claim at the next opening`: the waiver order at that run decides, either way round.
9. `a failed price read waits, is recorded apart from no price, and never fills`.
10. `wait pass: the sale is no longer held -> the claim fails with the buy path's reason, not stuck waiting`.
11. Today's price: `yesterday's iex trade never fills a claim` (planted break: the window's start dropped);
    `a trade stamped 9:31 fills a pass at 2:00 PM`;
    `sale traded once at 9:30, buy first at 10:15: the claim fills at the 10:15 pass`;
    `a fallback released at 2:00 PM fills at the 2:00 PM prices, not the opening's`;
    `IX: no iex bar, a good quote at 9:39 -> fills at the 9:40 pass`;
    `an open pass that first reaches a league at 9:50 still takes the opening print for a stock that has one`;
    `a wait pass before open + 2 min takes a trade but not a quote: a claim waiting since the evening does not fill on the first wide quote`.
12. Source 3: `the price is the newest minute's close, not the last trade: an average-price or derivatively priced last trade does not fill a claim` (a trade cancelled minutes earlier may still be in a bar; no test claims otherwise);
    `a stock with odd-lot trades only has no bar: the claim waits`;
    `no request before open + 17 min`; `none asks for a bar that starts under 17 minutes ago`; `a minute with no bar: the claim waits`;
    `one stock a request, one bar each, at most 20 a pass` (on the many-stock address the limit counts all the stocks' bars together);
    `under extended it is asked only between the regular open and close`;
    `asked only for a leg sources 1 and 2 left without a price`; `a trade from before the open is refused`;
    `the recent-data 403 is not yet, never a failed read`; `any other 403 is a failed read`;
    `40 stocks, a cap of 20, a pass every second minute: every stock is asked within two passes` (planted break: a start taken from the minute);
    `45 stocks, a cap of 20: every stock within three passes, whatever the gaps between them`;
    `a stock the cap left unread is not_read with its last read time, and its claim waits; it is never "no price"`;
    `unread for under 5 minutes: the pass is clean and the run a success`; `unread for 5 minutes: the pass is bad and the run failed`.
13. Night: `a claim whose stocks both have a live quote fills at the midpoints`;
    `a stale, wide, one-sided or crossed quote waits` (it also listed `thin`, the size floor, dropped 2026-12-28); `a last trade never fills a claim at night`.
    Mutations to kill: dropping the 60 s limit; reading a waiting stock's last trade as its price.
14. `price rule: equal to decidePriceRule at every instant of the fixture, both schedules`;
    `a claims_run_day reply without the regular session's instants fails the run and guesses no rule`.
15. `the evening open pass does not hold the league: a busy claim fills in the pass that leaves a quiet one waiting`.
16. `parity: the many-stock quote read and fetchDataPrice give the same state and price for the same quote bodies`.
17. `a 4xx on a many-stock read is retried stock by stock; one bad symbol costs only itself`;
    `at most 30 a pass; the 31st is asked first on the next pass`.
18. `one read per pass: two leagues claiming one stock fill it at one price`; `a sale and its buy come from the same read`;
    `a retry reuses a quote inside its 60 s and reads again past it`; `a claim committed by an earlier pass is never filled twice`.
19. `the weekly reset lands while a claim waits: the pass answers order_changed and the new order decides`.
20. Status: `a pass whose price read failed ends failed and its claims still wait`;
    `a pass that only waits ends success with work=0 and says how many wait and why`;
    `a pass that resolves nothing does not replace a same-day failed, nor an earlier "committed N"`;
    `only waiting leagues is never "no claims due"`; `a wait-pass fill is not late`; `an RPC error in a wait pass is a failed league`;
    `a commit answering window_closed ends the league as closed, not failed`.
21. The block: `a live buy of a stock whose claim waits for a price is refused no_live_price with its symbol in the added hours and no_price under regular, never claims_processing`;
    `a preview of a blocked stock, single or in a list, answers byte for byte what it answers when no claim waits`;
    `the block answers last: a blocked buy that another rule also refuses (a stock not owned in a swap, no slot, over budget, not in the list) gets that rule's answer, byte for byte what it gets when no claim waits`;
    `a stock claimed only by a fallback is not blocked, and the fallback sells a QUIET stock with no price`;
    `four such fallbacks behind one quiet first choice block nothing`;
    `another league is not blocked`; `the claimant's live sale of the claim's sale stock is refused claim_locked with a 200, and so is the sale leg of a swap`;
    `while the league hold is on, the same sale is refused claims_processing: the hold answers first`;
    `a swap is checked on both legs and names the leg`; `a read error lets the trade through and logs`.
    App: `recordTradeOutcome keeps symbol for no_live_price`.
22. Notify: `a late fill is pushed the same day without "at the open"`; `an open fill's push is unchanged`.

PGlite on the full chain (new `supabase/tests/claims_wait.pglite.test.ts`):

23. `open commit with a wait outcome`: the claim pending, waiting, with its reason; the row written with `claims_waiting = 1`
    AND `wait_checked_at` set; the league hold off; `claims_run_day` lists the league under `waiting`, not `due`.
24. `partial commit`: trades only for the won claim; the order moves for the winner only.
25. `wait commit`: refused without the row; `served` continues; counters added; stage cleared by the trigger; the notice carries `fill = 'late'`.
26. `wait commit twice`: the second answers `claims_changed`.
27. `an old-shape plan (no pass key) still commits as the open pass` (rollout safety).
28. CHECKs: `a resolved claim cannot stay waiting`; `a waiting claim needs a reason`; `a queued claim has none`.
29. `a queued claim due in a league that already has its row is listed under waiting and processed by the next pass`;
    `it does not make every pass answer claims_changed`.
30. `a wait commit after the window closed answers window_closed and writes nothing`.
31. The carry: `a waiting claim is carried as an ordinary claim` (run date moved, queued, no reason, `claims_moved` plus
    `claims_carried_no_price`); `worked: a job silent from 10:00 to 3:50 with one fresh pass at the end is false`; `one failed read among hundreds of passes is true`;
    `six minutes of bad passes is false`; `the time from the last pass to the close counts as a gap`; `the counters are in detail`;
    `under extended a claim waiting at the 8:00 PM close is carried to the window that opens at 9:00 PM`;
    `it can be cancelled and reordered until then and locks again at that opening`.
32. The check: `a league with only waiting claims and a fresh heartbeat is not late and not stale`;
    `claims waiting and no wait pass ever ran -> stale after 5 minutes`; `bad passes for 5 minutes -> stale, cause reads_bad`;
    `a pass that runs but is still bad does not settle the stall; a clean pass does`;
    `a second stall the same day reopens the row and is counted once`.
33. `claims_trade_hold` matrix: league hold, a buy waiting for a price, a fallback, a waiting sale, another league,
    `a claim left waiting on an old date blocks nothing`.
34. Grants by proacl for every new or re-created function; `claims_hold_active` still granted to `service_role`.
35. `the report orders a late fill after the open's`; `cancel_claim on a waiting claim the same day answers claim_locked`.
36. `claims_run_day returns the schedule and the regular session's instants, null when the day has no calendar row`.
37. The scored week (section 2.5): `a stock sold by a claim seconds after the week opens gets its starting row and its gain; the bought stock is a mid-week purchase`.
38. Existing suites stay green: `claims*.pglite.test.ts`, `commit_claims_run_lock_order.test.ts` (the lock list is unchanged),
    `migration_cli_split.test.ts`, `cron_timeouts.pglite.test.ts`.
40. `wait_reason` is closed to managers, by effect: as an `authenticated` owner of a waiting claim, `select wait_reason from
    claims` is refused (42501), `select *` is refused, and the app's own read (`symbol, sell_symbol, run_date, claim_order`,
    filtered on `league_id` and `status`, ordered by `claim_order`) and a read of `stage` still answer with the owner's rows
    only. The checks SQL repeats it against prod in its effect block.
39. The league simulator and the rubric (the Test Lead's branch; lands with pull request 3, never before it): a season under
    `extended` with claims at the evening opening on busy and on quiet stocks. Rubric C8 ("each fill at that stock's first price
    of the session") is reworded: true for the open pass, and a claim that waited fills at each stock's price in the pass that
    fills it. Planted breaks it must catch: `no_price` written again; a claim filled at yesterday's trade; a claim filled at a
    last trade at night; a live buy let through ahead of a claim waiting for a price; a fill written twice.

## 8. Pull requests, order, rollback, checking the effect

**The smallest safe first pull request is the database, alone:** migrations A and B, the
checks file, PGlite tests 23 to 38. No function changes and no deploy. It is inert:
nothing can wait until `claims-run` sends a `'wait'` outcome, which the `claims-run` in
prod never does. That `claims-run` sends no `pass` key and still commits; the
`record-trade` in prod still calls `claims_hold_active`; the cron's new guard posts
exactly when the old one did, because `waiting` is empty. It is also the part that most
needs both reviewers and a quiet push (definer functions, grants checked by `proacl`, the
cron). Not smaller: the commit, the trade hold, the carry and the stale arm all read the
same new columns, and splitting them leaves a stage nothing clears.

| Pull request | Contents | Giorgio's step | What a manager sees change |
|---|---|---|---|
| 1 | Migrations A and B, the checks, the PGlite tests | one `db push` while the market is closed; the checks SQL | nothing |
| 2 | `record-trade`: the block for a claim waiting for a price | one deploy, byte-verified | nothing until a claim waits |
| 2b | `draft-order-notify`: a late fill's push without "at the open" (as built, 2 and 2b went up together as pull request 801; they are still two deploys) | one deploy | nothing until a claim fills late |
| 3 | `claims-run`: waiting, today's price (all three sources), the night quotes, one read per pass, the records. With it, on the Test Lead's branch: the rubric text and the simulator's checks | one deploy, byte-verified | under `regular`, a claim like IX fills at about 9:40 where it ended before, and a claim on a stock that never trades on IEX fills about 16 minutes after its first trade of the day. The night rule cannot be reached under `regular` |
| 4 | the app: `symbol` kept for `no_live_price`; the waiting row; the short line for `claim_locked` on a trade, a cancel and a reorder (section 11) | a build | after the Design Lead's row |

**Order.** 1 before everything: the functions call its RPCs and read its reply keys. 2 and
2b before 3: the block and the true push must be live before any claim can wait. Before
`price_ready` is set: 1, 2, 2b and 3 live; a simulated season
under `extended` with claims at the evening opening; the two measuring lines of section
11.

**Giorgio's steps** (Tue to Thu only, with the market closed under the schedule in
force; never near an opening, the claims run, or the Friday close and Saturday heal.
Under `regular` that is any time after the 1:00 PM PT close: no opening and no claims
run comes before 6:30 AM PT the next trading day):

- **Corrected 2026-12-29 (the Planner).** This line used to end "and before 5:00 PM
  PT". The Planner wrote that limit on 2026-12-18 and gave no reason for it. Read
  against main `363c76f8` and the cron list of the 2026-12-26 snapshot: under `regular`
  nothing happens at 5:00 PM PT. No claims pass can start (the `claims_run` job posts
  only when `claims_run_day()` says open, and it says `open: false` until the next
  9:30 ET), no week-start, week-end or scoring job runs between the close and midnight
  Pacific on a Tuesday to Thursday, and the every-minute jobs run as they do from 1 to
  5 PM. 5:00 PM PT is 8:00 PM ET, an
  edge of the trading day under `extended` only. The limit is dropped, not replaced.
  The header of `20270103000000` still carries the old wording; an applied migration
  is not rewritten.
- **One clock trap, part 2 of the checks SQL**
  (`docs/security/2027-01-03-claims-wait-checks.sql`). It makes its own "open all day"
  calendar row for today's Eastern date (00:00 to 23:59) and later sets the close to
  "one minute ago" as a time of day. Do not start it within two minutes of midnight
  Eastern (8:58 to 9:02 PM PT): just before, the setup stops with SETUP FAIL; just
  after, "one minute ago" is a time late on the day before, and it reports a false
  `FAIL g:after-close`. Any other minute is the same. It rolls back either way.

1. `supabase db push --dry-run` from `local/deploy` (EXPECT exactly `20270103000000`,
   `20270103000001`), then `supabase db push`. Run the checks SQL; refresh
   `db-snapshot.json`; run `gen-architecture.mjs`.
2. Deploy `record-trade`, then `draft-order-notify`, then `claims-run`. Byte-verify each
   (download and `cmp`).

**What a rollback leaves behind.**

- The migrations are not rolled back. They only add, and the functions in prod today run
  against them (test 27).
- `claims-run` rolled back while claims wait: the old run takes only leagues with no row,
  so those claims are not tried again that day. They stay locked, and a claim waiting for
  a price still blocks its stock, until the window closes. The carry then returns them to
  `queued`, and at the next opening the old run ends any it cannot price `no_price`, as it
  does today. Meanwhile the stale arm writes `claims_wait_stale` (`no_pass`) every 5
  minutes, so it shows.
- `record-trade` rolled back: the per-stock block is gone and the league hold remains. A
  live buy can then take a waiting claim's stock, and the claim fails `symbol_owned` at its
  fill. So roll back `claims-run` first.

**Verify the effect** at the next opening with claims (by data, never by status):

```sql
-- No no_price endings after the release:
SELECT count(*) FROM claims WHERE reason = 'no_price' AND resolved_at > '<release ts>';   -- 0
-- Waiting claims, why, and the heartbeat:
SELECT c.league_id, c.symbol, c.stage, c.wait_reason, c.waiting_since,
       r.claims_waiting, r.wait_checked_at, r.wait_passes, r.wait_bad_passes,
       r.wait_longest_gap, r.wait_longest_bad, r.wait_detail
  FROM claims c JOIN claims_runs r ON r.league_id = c.league_id AND r.run_date = c.run_date
 WHERE c.status = 'pending' AND c.stage = 'waiting';          -- wait_checked_at within 2 min
-- Late fills, their trades, and where each price came from:
SELECT c.symbol, c.outcome->>'fill', c.outcome->>'price_source', c.outcome->>'priced_at',
       c.resolved_at, t.price, t.created_at
  FROM claims c JOIN trades t ON t.id = c.buy_trade_id WHERE c.outcome->>'fill' = 'late';
-- The cron posts for waiting leagues:
SELECT command FROM cron.job WHERE jobname = 'claims_run';   -- contains 'waiting'
-- Carries and stalls:
SELECT kind, league_id, trading_day, worked, detail FROM repair_log
 WHERE kind IN ('claims_carried_no_price','claims_wait_stale') ORDER BY happened_at DESC;
```

## 9. What moved on main since revision 4 (`a8edf37b` to `d5e525ed`)

| On main now | What it changes here |
|---|---|
| The price state (`_shared/price-state.ts`, #759; deployed 2026-12-23 by the Recorder's note in `docs/STATUS.md`) | The night rule exists and is imported (`judgeQuote`, `QUOTE_FEEDS`, the three numbers). `claims-run` becomes a fourth importer: a later change to those numbers is one deploy of `quote`, `ticker-quotes`, `record-trade` AND `claims-run` |
| `record-trade` fills by state and answers `no_live_price` for a waiting stock | The block's reply already exists on the server. The hold's call site is `index.ts:490`. The app still drops `symbol` for `no_live_price` |
| The week's edges from `sip` history (#760, #766), stock by stock (#768) | The recent-data 403 rule is on main and imported. A claim at the week's opening instant meets the per-stock week start (section 2.5, last row) |
| The window jobs' times (`20261231000000`, applied 2026-12-21) | Revision 4's `20261229000000` and `...0001` cannot be used: a plain `db push` does not pick up a migration stamped below an applied one. One open branch already sits below that line: `origin/feat/claim-names-freed-slot` holds `20261217000000_claim_names_freed_proceeds.sql` |
| The move and the late check (`20261224000000`, applied 2026-12-09) | No path writes `missed_run`. "A claim whose day passed because our own run did not happen" is answered by the plan he approved on 2026-11-23: it moves to the next opening by itself |
| A job that left work undone is not a success (#788; rubric J1 and J2) | Section 6: a pass whose price read failed ends `failed` although its claims only wait |
| Standings come from the scored games (#789) | Nothing. The order reset reads `league_standings_ranked` |
| The league simulator and the rubric (#767 to #791) | The build lands with rubric text and simulator checks, through the Test Lead (test 39) |
| `commit_claims_run` | Still `20261225000000`'s body: no later migration re-created it |

## 10. When a claim waits and when it ends (for the discussion he asked for)

His words (2026-12-18): "we can have a discussion about when things should fail and when
not". What this design does, as one table. Every line comes from a ruling or from a reading,
and the readings are named.

**This table was not put to him.** On 2026-12-25 the Orchestrator gave him the rules in a
few plain lines (PRODUCT_RULES, Trading, "Go to build claims") and he said "yes start
building claims". The last column says, row by row, what those lines covered. "Shown
2026-12-25" means the row was in the words he was given before his yes. "Not shown" means
it was not: such a row is a reading, his to overrule, and his go does not approve it.

| What is true when the pass reaches the claim | The claim | From |
|---|---|---|
| One of its stocks has no price under the rule in force | waits; tried again every minute | 2026-12-09, 2026-12-18. Shown 2026-12-25 |
| Our price read failed | waits; the run is recorded as failed | 2026-12-18; rubric J2. Shown 2026-12-25 as "a claim never fails just because we couldn't find a price"; how the run is recorded is ours |
| Our run did not happen that day | moves to the next opening | the plan approved 2026-11-23; live since 2026-12-09 (section 9). Not shown 2026-12-25, and nothing here changes it |
| No price all day | is carried to the next opening as an ordinary claim | 2026-12-18. Shown 2026-12-25 |
| It sells the same stock as an earlier claim of theirs that still waits | waits | 2026-11-23, his fallback example; 2026-12-25 |
| An earlier claim of theirs waits, and only one of the two can go through: one open slot, or money for one | waits | 2026-12-25. Shown ("the drop, the slot or the cash your first choice needs"), and his yes was to building it so |
| An earlier claim of theirs waits, and this one would use an open slot, cash or unspent proceeds, and there is clearly room for every earlier claim as well (section 2.4, step 3) | runs now, and its manager goes to the back of the order | Shown 2026-12-25: "Both can go through: each one fills as soon as it has a price" |
| The same, but we cannot tell there is room: a slot with a price range, a budget nearer than twice the saved prices, Equal stakes money that would differ, no saved price | waits | Shown 2026-12-25 as "If we can't tell, it waits". **Not shown:** how "clearly" is judged; "twice" is the Orchestrator's number |
| An earlier claim of theirs waits, and this one would be refused at this moment | waits, and is judged again each pass; it ends as the buy path says once no earlier claim of theirs waits | the review of revision 9, finding 4; the Planner's reading. **Not shown 2026-12-25** |
| A manager ahead claimed the same stock and that claim waits for a price | waits | the Planner's reading of 2026-11-23. **Not shown 2026-12-25** |
| An earlier claim of theirs waits, and this one is a swap that leaves their slots, cash and proceeds as they were | runs now, and its manager goes to the back of the order | "Runs now": shown 2026-12-25 ("Claims that don't compete fill as soon as each has a price"). **The back of the order:** told to him once, at about 3:05 PM, not spoken to, and not in the lines he said yes to |
| A manager ahead got the stock | lost | 2026-10-08 |
| An earlier claim of theirs filled with the same sale | void | 2026-11-23 |
| No earlier claim of theirs waits, and the buy itself would be refused at that moment: no free slot at that price, over budget, the sale stock no longer held, the stock already owned, the stock not in the league's list. The last three end the claim even with no price and even behind a waiting claim | failed | 2026-11-23; rubric C6 |
| The season is over, or the league's gate refuses | failed | 2026-11-18 |
| The manager cancelled it before its opening | cancelled | built |

Never written again: `no_price`, `invalid_price`, `missed_run`. A manager is told nothing
for any line but a fill (2026-11-23).

One more ending, from the security review and not shown to him: a claim whose stock has a
price and fits none of its manager's slots whatever its sale brings in ends failed at
once, where it would otherwise block that stock for the whole league while its sale stock
has no price (section 2.4, "Endings come before reasons", 5). The Planner's reading: it
is the ending the open gives today, and no price could change it. The independent review
of `claims-run` added two of the same kind, for a claim with no sale: the manager's
roster is full, or (Equal stakes) there is no money in line for it. The Orchestrator's
reading, and the Planner's: both end at once, under the same condition.

One line has no ruling, was not shown to him on 2026-12-25, and is settled by the simplest
reading: a stock that stops trading for good while a claim waits on it. The claim fails `not_draftable` at the first pass
after the stock leaves the list, with or without a price (section 2.4, "Endings come
before reasons"). Until then it waits and is carried at each close, and each carry shows
in the repair log.

## 11. Open questions

**For Giorgio: nothing new.** He gave the go to build on 2026-12-25: "yes start building
claims" (section 0). Nothing is asked of him before the build. The rows of section 10
marked "Not shown" stay readings and are listed for the Orchestrator, to raise with him or
not as it judges; none of them holds the build.

Question 1 of revision 8 (*should a manager's other claims go through while their first
choice waits for a price?*) was put to him by the Orchestrator on 2026-12-25. His words
are in section 0. He did not say a plain yes to the rule he was shown then, so the rule
in section 2.4 began as the Orchestrator's reading: the first choice comes first, a later
claim that competes with it waits, one that does not compete fills on its own. The
Orchestrator told him it took his answer that way, put the rule to him again in those
words at about 5:19 PM, and his "yes start building claims" was to building it so.

Two things he was told and did not speak to. Both stand as told, and neither is asked
again here:

- A later claim that fills on its own still sends its manager to the back of the order
  (section 2.4).
- How soon a quiet stock gets a price depends on the source (section 2.2). The Orchestrator
  set the free source beside a paid one and asked whether to draft a supplier email for
  him to send. His word, the same afternoon: "No". So this plan is built on the free
  source, nobody contacts a supplier, and it is not put to him again unless he raises it.
  Whether the free source is enough to make the switch is still his.

**Asked with the day of the switch, not here** (price spec, section 2): whether live
trading only from 8:00 PM to 4:00 AM Eastern, and only for busy stocks, is enough to make
the switch, or whether it waits for the full-market feed. Checked on main `d5e525ed`:
PRODUCT_RULES records it as "Still his" (2026-12-18) and records no answer. The facts
were told to him on 2026-12-07 and 2026-12-18. It was never put to him as a question.

**Settled by readings** (each the Planner's, each his to overrule):

- A claim the opening cannot price fills at the price that appears, not at the opening
  print rebuilt later (section 2.2; the Orchestrator's proposal, taken).
- A claim takes a trade only from today's regular session, with no shorter age limit.
- The close of the newest all-exchange minute is the last source, for a stock IEX never sees.
- A fallback holds nothing: no block, and nobody waits behind it.
- "Could both go through" is judged without replaying anything (section 2.4). A later
  claim runs when it leaves its manager's slots, cash, proceeds and holdings no worse, or
  when there is clearly room for every earlier claim as well; otherwise it waits.
  "Clearly" is the Orchestrator's: an any-price slot each, the same money each, and in a
  budget league cash for twice the saved prices. Revision 9's 10% replays are gone.
- A later claim that would be refused at this moment waits while an earlier claim of its
  manager waits, and is not failed.
- The weekly reset landing while a claim waits; cancel while waiting stays locked, as his
  approved row shows.
- A carry is a fault only when we stopped looking, or our reads were bad, for more than 5
  minutes at a stretch.
- `missed_run` is not a question (section 9).

**Settled by the Design Lead, 2026-12-25** (its readings of his rulings, not his picks;
PRODUCT_RULES, Trading, "What a waiting claim shows, its push, and the report's day";
`0cc94b7a` on `design/lean-last-1212`, local, not for main). These were this plan's three
items for the Design Lead. No new words.

- **The push** for a fill that waited: confirmed as section 6 has it. One fix to this
  plan came with it: `fill` under `extended` (section 6).
- **A claim still waiting, under either schedule.** Revision 9 quoted the row "Selling KO
  · fills by Mon 6:30 AM PT". That grey line left the claim's row on 2026-12-12
  (`#call-lean-stocks`); the time is said once, in the card's "Fills" row. So:
  - "Fills", before claims run: "Mon 6:30 AM PT", as built.
  - "Fills", under `extended`, from the evening opening to the regular open: "by Mon 6:30
    AM PT".
  - From the regular open on, either schedule: the "Fills" row goes and nothing replaces
    it. The claim stays listed. Never "Once it has a price" (2026-12-18).
  - Top movers and Watching: "Claimed · fills by Mon 6:30 AM PT", then "Claimed".
    VoiceOver reads the same text.
  - Every waiting claim looks the same whatever its `wait_reason`. The app does not
    select that column: a `claim_ahead` shown differently would say that someone else
    claimed the stock, and claims are blind. `claims_run_state` still returns it, for
    the run and for our own checks.
  - The times come from what the app already reads: the calendar's window and regular
    open for each day (the Design Lead's reading of the code, not checked by the
    Planner).
  - It holds only pull request 4. Pictures for the builder are in the Design Lead's
    capture folder, `local/design-review/claims-wait-1225/`.
- **A sale refused by the manager's own waiting claim** (the fourth item, raised by the
  Planner from the rubric's O4 the same evening). The line is "Claims are being
  processed.", the approved line with "Try again in a minute." cut, and no Try again
  button. The same short line replaces today's when a cancel or a reorder is refused by
  the lock, which today also says "Try again in a minute". The Design Lead's reading; a cut
  of an approved line, owed to him in the next copy summary; it does not hold the build.
  For pull request 4:
  - `lib/claims/copy.ts`: the short line beside `claimsProcessing`.
  - `lib/money/refusals.ts`: `claim_locked` shows it, not retryable.
  - `lib/claims/refusals.ts`, `writeRefusal`: `claim_locked` shows it too.
  - A test that `claims_processing` keeps the full line with Try again, and `claim_locked`
    has neither the second sentence nor the button.
- **The Claims report: each claim under the Eastern date it filled.** His ruling: "The
  Claims report lists a claim under the day it happened". Today the report groups by
  `run_date` and labels the day by the earliest fill (`20261221500000`), so a claim that
  fills on Monday morning sits in a report labelled Sunday. A label change is not enough;
  the grouping changes on the server, in `get_claims_report_days` and `get_claims_report`.
  - A route the Design Lead offers for the server reviewer to check, not designed here:
    the app sends back whatever `run_date` the server listed, so the first function could
    return the Eastern fill date in that column and the second could filter on it,
    ordered by the real run date and then `served`. That may need no app change.
  - Under `regular` the result must be identical, proved by a test.
  - **Not in this build.** Needed only before the switch; its own small pull request.
  - **Built since, and held** (2026-12-25, late evening; read by the Planner):
    `feat/claims-report-day` @ `6e17b91e`, local,
    `20270104000000_claims_report_fill_day.sql` with its checks file and a PGlite test.
    It takes the route above: both functions keep their names, arguments and columns,
    `run_date` in the first is the fill's Eastern date, the second filters on it and
    orders by the real run date and then `served`. No app change. Reviewed (the
    Orchestrator's account). **Held off main until after the 12-29 push, so that push
    stays at two files**: its own header says that a push made while the two claims
    migrations are still pending would apply all three.
  - **On main since 2026-12-30:** pull request 818, merge `b18508fc`, the same one
    migration with its checks file and test (read on main by the Planner). It is
    applied in production: pushed by Giorgio on Wed 2026-12-30, about 8:10 AM Pacific,
    from main `b18508fc`, and its checks file answered `"pass": true` (the
    Orchestrator's account; the Planner ran nothing and saw no output). In that answer:
    4 won claims, none without a fill time, none that filled on a date other than its
    run date, so the change moved no existing report's date. The simulator's rules for it are C11 and C12, written for the Test
    Lead (`planner/rubric-c11-claims-report-1230`), not on main yet.
  - **One card per manager for a day, whatever the run** (a Design Lead reading, not a
    pick by Giorgio; relayed by the Orchestrator). When one manager has fills on Monday
    morning and on Monday evening, the report shows one card for that manager for that
    day, with the first fill's priority and every Bought and Sold line. It follows his
    2026-11-23 pick, one card per manager "in the order they were served". The app
    already does this with no change (`lib/activity/activity.ts` `reportCards`, read by
    the Planner on main: the place is "from the manager's FIRST fill of the day", and a
    second fill joins the card).
  - Accepted by the Design Lead: under `extended` one Monday can hold Monday morning's
    late fills and Monday evening's run, so two managers can each read "Priority: 1st".

**To measure before `price_ready`** (his saved key, read-only, the existing scripts; they
join the price spec's section 9 list when this is built):

- The first two minutes after 9:00 PM Eastern, on a Sunday and on a weeknight: are the
  busy stocks' `overnight` quotes already fresh?
- The many-stock latest-quotes reply on `overnight`: its shape, and that it carries sizes.

**Out of scope, flagged by the 2026-12-18 price rule:** inside the regular session live
buys and the price screens still accept an old `iex` print (`price-state.ts`
`fetchRegularPrice`, held for his ruling). Claims are covered here; that is its own plan.

## 12. The review of revision 5, finding by finding

The reviewer's labels. "Gone" means the simpler rule of section 2.2 removed the thing the
finding was about.

| | The finding | Answer |
|---|---|---|
| B1 | A fallback released at 2:00 PM filled at about 9:30's price | **Gone.** No fill moment and no first print. It fills at the 2:00 PM pass, at each stock's latest trade of the day (test 11) |
| B2 | The live-buy block covered every waiting claim, so one quiet first choice with four busy fallbacks froze four busy stocks | **Fixed.** The reason a claim waits is stored; only `price` blocks (sections 2.4 and 4; tests 21, 33). What is left, a real swap that sells a quiet stock, is stated in 2.4 |
| B3 | Sale traded once at 9:30, buy first at 10:15: carried although both traded | **Gone.** Each leg takes its latest trade since the open. This is why no shorter age limit is set (test 11) |
| B4 | The change of source at open + 3 min: a late open pass made every claim wait to 9:46; an inverted range; the fallback could fire before `sip` was readable | **Gone.** No change of source. A late open pass still reads the opening print. The all-exchange read is not asked before open + 16 min (tests 11, 12) |
| B5 | The row held only the last pass; `wait_checked_at` NULL if no wait pass ran; a second stall not logged | **Fixed.** The longest gap and the longest bad stretch of the day are kept; the open commit sets `wait_checked_at`; a second stall reopens the row (sections 3 and 6; tests 23, 31, 32). "Failed for the whole hold" is gone with the rule that needed it |
| B6 | A heartbeat counted as work overwrote a real `failed` within a minute | **Fixed.** Work is claims resolved; a heartbeat is `work=0` and is written only over a trivial row (test 20). A later pass that fills a claim still replaces `failed`, by the shared rule; the lasting record is `claims_runs` and `repair_log` |
| S1 | A wait commit could write after the close | **Fixed.** The window is read under the commit's locks; `window_closed`, nothing written (test 30) |
| S2 | One stray queued claim made every wait pass answer `claims_changed` | **Fixed, the other way round.** Neither set is filtered by stage: both are every pending claim due, so the stray is processed, not stranded (test 29) |
| S3 | Under `extended`, a stock that printed at 3:50 PM could still be carried | **Narrowed, then refused.** A stock that trades on IEX at 3:50 fills at the 3:51 pass. What is left needs a stock that never trades on IEX and whose first trade anywhere is after 3:44 PM. It is carried, and the carry shows (section 2.5) |
| S4 | One bad symbol could fail the many-stock request for every league | **Fixed.** A 4xx is asked again stock by stock, bounded (section 5; test 17) |
| Note | The grant check must keep `claims_hold_active` for `service_role` | **Fixed** (section 7: five service functions; test 34) |
| Note | Bound the block to the current trading day | **Fixed** (section 4, point 3; test 33) |
| Note | Drop "at the open" from a late fill's push in the same release | **Fixed**, and earlier: it deploys before `claims-run` (pull request 2b) |
| Note | Say what a rollback leaves behind | **Done** (section 8) |
| Note | A live buy that passed the block check seconds before a commit of only waiting outcomes can still go through | **Written, accepted as rare** (section 4, limit two). The claim then ends `symbol_owned` |

**The second reading, of revision 6** (same reviewer; all six taken, none refused):

| | The finding | Answer |
|---|---|---|
| 1 | No order between the wait reasons: a fallback selling a quiet stock was both `price` and `own_claim`, and stored as `price` it froze its stock again | **Fixed.** `own_claim`, then `claim_ahead`, then `price` (section 2.4; tests 5, 21) |
| 2 | The caps could starve the same stocks all day, and the carry still said `worked` | **Fixed, and corrected in revision 8.** Revision 7 started each pass from the minute, which the Orchestrator showed can still starve stocks when passes are not a minute apart. Now the stocks left out are read first on the next pass; an unread stock is "not read", and after 5 minutes unread its pass is bad and the run failed (sections 3, 5, 6; tests 12, 17) |
| 3 | A wait pass could fill a claim on the first wide quote of the morning | **Fixed.** No quote before open + 2 min; a trade counts at once (section 2.2; test 11) |
| 4 | `worked` misled both ways, and the stall's settling was not stated | **Fixed.** The longest gap and the longest bad stretch decide, at 5 minutes; a stall settles only on a clean pass (sections 3 and 6; tests 31, 32) |
| 5 | `window_closed` would have been a failed league | **Fixed.** Its own quiet result in `run.ts` (section 5; test 20) |
| 6 | The all-exchange read should ship with pull request 3 | **Taken.** Pull request 3b is gone (sections 2.2 and 8) |

**The reading of revision 9** (2026-12-25; a fresh reviewer the Orchestrator started, who
ran section 2.4's test as written on the real `decideTrade` and `planLeague`; findings 1,
2, 4 and 5 reproduced). Verdict: the rule can be built, the test had to change first.

| | The finding | Answer |
|---|---|---|
| 1 | The three replays miss prices between their points. Budget: $100 left, IX saved at $100, a later claim of $5; IX opens at $98 and both no longer fit. Price tiers: the middle slot is never tried | **The replays are gone.** A later claim that spends net cash, or lands in another slot than its sale left, runs only when there is clearly room: cash for twice the saved prices, and never across a slot with a price range (section 2.4, steps 2 and 3; test 5). In the finding's budget case the later claim waits: $95 left is not twice $100. In its tier case it waits: every slot has a range |
| 2 | A fallback ranked above the later claim is not protected: IX $50 selling K waits, TCOM $290 selling K, AMD $80 cash; AMD runs, IX is lost, TCOM cannot be paid for | **Fixed by the same rule.** AMD spends cash, so it runs only with cash left for twice the saved prices of IX AND TCOM together, counting nothing from the sale of K: $20 left after AMD is not that, so it waits. A swap that passes the five leaves every earlier claim's cash, slots and proceeds as they were, whichever of them end up filling |
| 3 | A dead first choice waits for ever: `plan.ts:293` tests the price before `decideTrade` | **Fixed.** The endings no price can change are tried first, at a stand-in price (section 2.4, "Endings come before reasons"; test 5) |
| 4 | A later claim that NEEDS the first one fails for good: $50 left, IX $32 selling K at $300 waits, TCOM $200 cash ends `over_budget` | **Fixed, more simply than suggested.** A later claim that would be refused now waits while an earlier claim of its manager waits. No second replay asks whether it "would fill after" |
| 5 | Saved prices are not already read: `fetchDraftableAmong` selects only `symbol` and `is_draftable`, and lives in `record-trade/preview-gate.ts` | **Taken.** The saved price is used once, in step 3.4, and is its own read in `claims-run/deps.ts` (section 5) |
| 6 | Endings come before reasons; a fallback whose stock was won earlier in the pass ends `lost` now | **Written** (section 2.4) |
| 7 | "Ahead" means the live queue at that moment | **Written** (section 2.4) |
| A | Equal stakes, unspent sales of $1,200 and $800, two cash claims: the later would take the $1,200 | **Waits.** The two sales differ, so step 3.5 fails: the first choice's money would change. The Orchestrator's view, taken |
| B | A later claim that waits only because we cannot tell holds nothing | **Stands, no fourth reason** (section 2.4). He was told both halves on 2026-12-25 |
| Wording | `own-claims.ts` missing from the file lists | **Added** (sections 5 and 7) |

The reviewer's missing tests are in test 5. One of them, "a sale stock with no saved
price", has nothing left to test: no sale's saved price is read. The buy's is, and a
missing one waits.

**After that table, the same evening:** the Orchestrator added step 3, "clearly room", so
that a later claim with no sale does not always wait. The Planner checked each of its
lines against `validateTradeAdd` and tightened two toward waiting. Slots: the Orchestrator
asked for "a slot of its own" for each earlier claim; counting open any-price, any-category
slots is simpler and safe against first-fit, which can give an earlier claim a different
slot than the one meant for it. Equal stakes: it asked for "the same money or more"; "the
same" holds in whatever order the earlier claims fill, and "or more" would need that order.
The Orchestrator then caught a hole in the Planner's count: a swap out of a CATEGORY slot
was exempted from needing an any-slot, and first-fit can still put its buy in one. Only a
swap out of an any-price, any-category slot is exempt now, capacity is counted, and a
manager with any derived slot waits at step 3 (test 5 has its example by name). Found sound and unchanged: `decideTrade` is pure and can
be replayed; no loops; the order of the reasons against the live-buy block; the database
part.

**Found in the build, 2026-12-25 evening** (the Orchestrator's account of
`feat/claims-run-waits` @ `1e50823c`; the Planner has not read that branch). The property
test of section 2.4 ran 100,000 generated leagues with no fill lost. On the way it found
one hole, fixed toward waiting: a derived slot can move after a later sale, so a manager
who holds any stock with a derived slot now waits at step 2 as well as step 3. The plan
was also made to match the build where it differed or said nothing: `lost` is for a stock
won by another claim, marked in the same pass for every other claim on it, and
`symbol_owned` for one taken another way; a 401, 403 or 429 is not retried stock by stock;
`clock_timestamp()` in the commit's window check; `claims_trade_hold` answers `'sale'`
before `'buy'`; an open stale row is settled false once its window is over; a won claim
records its sale's price source and time. Each is marked "as built" where it sits.

**The independent review of `claims-run`, 2026-12-25 late evening** (the Orchestrator's
account; no blocker). Three changes to this plan, each where it sits. Step 3's Equal
stakes line asked a later swap for k + 1 equal sources of money; a swap takes none, and
the needless wait cost a second choice its fill, so it is k for a swap. The third price
source is the close of the newest all-exchange minute, not the last trade. And two more
endings no price can change, `roster_full` and `no_proceeds` for a claim with no sale,
join `no_eligible_slot` in ending 5. The re-check added a fourth, an unpriced buy whose
category fits no free slot, and found 0 lost fills in 850,000 whole days with the
opening unchanged (the Orchestrator's account). No line Giorgio approved says a claim fills at a
"last trade": his "Last trade 12:58 PM PT" words are the screen's, for a stock with no
live price, and are read by `price-state.ts`, which this does not change.

## 13. As built (2026-12-25, main `02faa5a0`)

**The server part is built and merged.** (When this was written, nothing was pushed or
deployed. Since Tue 2026-12-29 it is live: "Live since", further down.) Giorgio merged
each pull request himself that evening: his typed lines in the Orchestrator's chat are
"merged 800", "merged 801" and "merged 802" (read by the Planner in that chat's
transcript).

| Pull request | Section 8's number | Merge on main | What it holds |
|---|---|---|---|
| 800 | 1 | `d92546ee` | `20270103000000_claims_wait_at_open.sql`, `20270103000001_schedule_claims_run_waiting.sql`, `docs/security/2027-01-03-claims-wait-checks.sql`, and the PGlite tests (`claims_wait.pglite.test.ts`, `claims_wait_checks.pglite.test.ts`, `claims_wait_harness.ts`) |
| 801 | 2 and 2b | `3039a66b` | `record-trade` (`claims-hold.ts`, `index.ts`, `swap.ts`) and `draft-order-notify` (`plan.ts`, `run.ts`), with their tests |
| 802 | 3 | `02faa5a0` | `claims-run`: `plan.ts`, `run.ts`, `deps.ts`, `index.ts`; new `price-rule.ts`, `current-price.ts`, `sip-bar-close.ts`, `own-claims.ts`; new tests `waits.test.ts`, `passes.test.ts`, `opening.test.ts` (with `opening_baseline.json`), `own-claims.test.ts`, `price-rule.test.ts`, `current-price.test.ts`, `contract.pglite.test.ts`, and their helpers `fake_supplier.ts` and `random_leagues.ts` |

**What the Planner read on main, and what it did not.** Read: the file lists of the three
merges; that no file under `supabase/functions/_shared/` differs between `14d57081` (main
before pull request 800) and `02faa5a0` (`git diff --stat`, empty); migration A's header
and its column grant; `record-trade/claims-hold.ts`; the endings in `claims-run/plan.ts`
(at `1e50823c` and `02d9cc05`); `sip-bar-close.ts`; what each `claims-run` file imports;
the app's one read of the `claims` table. Not read: everything else, the tests included.
**The Planner ran no test and no code.** Every result below is the Orchestrator's
account: 2,914 server tests, 163 simulator tests and 14 simulated seasons passed on the
merged version; the opening picked the same winners, prices and order as today's code in
20,000 generated leagues (the builder) and 80,000 (the independent reviewer); the
first-choice test lost no fill in 100,000 generated leagues, and none in 850,000 whole
days played minute by minute.

**Where the build differs from what this plan first said.** Each is corrected where it
sits; this is the list.

- Source 3 is the close of a one-minute bar, in `sip-bar-close.ts`, not the last trade
  in `sip-last-trade.ts` (section 2.2). It does not promise that a cancelled trade can
  never set a price, and a stock that trades only in odd lots gets no price from it.
- Section 8's pull requests 2 and 2b went up as one, 801. They are still two deploys.
- `record-trade/swap.ts` changed as well as `index.ts`: the buy block is answered last
  in both (section 4).
- The buy block's `no_live_price` reply carries `last_trade_at` as null, and its reason
  follows the rule a real price read would use at that moment (section 4).
- The endings no price can change grew from three to seven during the reviews (section
  2.4, endings 4 and 5). The four added ones are readings, not his rulings.
- `authenticated` now reads `claims` by column, every column but `wait_reason`, so
  `select *` on that table is refused once the push is made. The app's one read
  (`apps/mobile/lib/claims/claimsApi.ts:26`) names four columns and all four are
  granted. **A column added to `claims` later is unreadable by the app until a migration
  grants it by name.**
- `claims-run` imports more than section 7's table names. On main its files import
  `_shared/draft-validation.ts`, `price-state.ts`, `week-price.ts`, `week-edge-price.ts`,
  `category-eligibility.ts`, `run-job.ts`, `job-status-io.ts`, `respond-fast.ts`, and
  `record-trade/commit.ts`, `gate.ts`, `preview-gate.ts`. A later change to any of them
  puts `claims-run` in that change's deploy set.

**The app (section 8's pull request 4): built since, not merged.** When this section
was first written it was not built. Since 2026-12-25, late evening: pull request 806,
`feat/claims-wait-app` @ `b7aa67c8`, open, every check green (read by the Planner on
GitHub), waiting for Giorgio to merge. It is in no build yet; the Orchestrator's account
is that it ships with the next TestFlight build. Until a build carries it, a phone
answers both new refusals with "That trade didn't go through." (section 4), and a waiting
claim's "Fills" row keeps its opening time after that time has passed.

- **Built as section 11 says** (read by the Planner in the branch's diff against main
  `9bb689a2`; the tests were not read and nothing was run):
  - `lib/money/recordTradeOutcome.ts` keeps `symbol` for `no_live_price` as well as
    `no_price`.
  - `lib/claims/claims.ts` `fillLabel` now takes the server's clock: the opening time
    before the claim's window opens; "by Mon 6:30 AM PT" from there to the day's regular
    open, which only the longer hours can reach; no time from the regular open on.
    `claimedLine` follows it, so "Claimed" stands alone once the time has passed.
  - `lib/claims/copy.ts` `claimsLocked` is "Claims are being processed." alone.
    `lib/money/refusals.ts` shows it for `claim_locked` on a trade with no Try again;
    `lib/claims/refusals.ts` shows it for a cancel or a reorder the lock refuses.
  - The app's read of `claims` is unchanged: four columns, never `wait_reason`.
- **Added beyond this plan, because a claim can now wait all day** (the Orchestrator's
  addition; the Design Lead passed the pictures; not put to Giorgio, and it changes no
  words). New `lib/claims/claimWatch.ts`:
  - While a claim is past its opening and the Stocks tab is in front, the app reads the
    claims and the waiver order again once a minute, and once on return from the
    background. No timer runs when no claim is past its opening or the app is not in
    front.
  - When a read no longer holds a claim the list did, the claim filled or ended on the
    server, and what the manager holds is read again as after a trade.
  - With no read at all, the screen is drawn again at a pending claim's opening and at
    its day's regular open, because its words and its lock change at those moments.
  - A re-read of the waiver order that fails keeps the order that is showing.

**Not tested** (the Orchestrator's account, given to Giorgio with pull request 802).

- No simulated season has yet had a claim that waits. Waiting is tested only in the
  hermetic and PGlite tests. The Test Lead is building seasons with stocks that have no
  price; the rubric text for them is the Test Lead's to merge
  (`planner/rubric-claims-wait-1225`), not part of this branch.
- No real reply from the price supplier. The tests answer with invented replies made
  from its documentation. Section 11's two measuring lines and the supplier checks that
  wait on Giorgio's own runs are still open.

**Live since Tue 2026-12-29, 10:08 PM Pacific** (the Orchestrator's account; the
Planner ran nothing and saw no output). Giorgio ran all ten of the Orchestrator's steps
that evening from `local/deploy` at main `363c76f8`: both migrations pushed; the checks
SQL part 1 `"pass": true` and part 2 PASS, rolled back; the snapshot re-captured,
showing only the intended changes; `record-trade`, `draft-order-notify`, `claims-run`
and `snapshot-week-end` (pull request 808) deployed in that order, each byte-equal to
main. Before `claims-run`, the price check the Planner had read (`check.ts` sha256
`04d3aec0...b6e0cf44`, `run.sh` `7194b01c...bbab51a`) ended ALL FINE on a saved key
pair; in its real opening read, IX had no bar in the first minute of 12-29.

- **Not proven yet.** No real opening has run a claim on it. The first opening, Wed
  2026-12-30 at 6:30 AM Pacific, had no claims due (the Orchestrator's account), so
  nothing went wrong and nothing is proven. It stays "not yet proven at a real open"
  until an opening with a claim due has been read.
  - 2027-01-01: two claims are placed in one production league for the opening of
    Monday 2027-01-04 (the Orchestrator's account of his screenshot of 12-31). That
    opening is the first that can prove it; it is read after 6:35 AM Pacific that
    day, not at the open.
- It ran in the evening, not in the 1 to 5 PM window first planned. The Planner ruled
  that evening that the 5:00 PM limit had no reason under `regular` (section 8).

**The order it went live in** (Giorgio's; section 8 has the commands and the checks):

1. The database: `db push`, the checks SQL, the snapshot.
2. `record-trade`, then `draft-order-notify`.
3. `claims-run`, last.

- **`record-trade` must not be deployed before the push.** The merged `record-trade`
  asks `claims_trade_hold`, which exists only after the push, and the block lets a trade
  through when its read fails (`claims-hold.ts`, "FAIL-OPEN", read by the Planner). So
  on the old database the ten-minute hold at the open would stop working with no error
  shown (the Orchestrator's warning to Giorgio, 2026-12-25).
- `claims-run` on the old database fails every run and processes no claims until the
  push (the Orchestrator's account; not read by the Planner). That is why it goes last.
- After each step, check the effect by data, never by a status (section 8's queries),
  and again at the first opening with claims.

**A go to build and three merges are not a go to ship.** The switch to the longer hours
(`price_ready`) is a separate decision of his, after everything in section 8's "Order".
